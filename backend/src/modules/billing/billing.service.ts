import { randomBytes } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { AppException } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { courses, institutions, institutionUser, invitations, invoices, plans, platformSettings, subscriptions } from '../../database/schema/index.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { AuditService } from '../audit/audit.service.js'
import { PayPalService } from './paypal.service.js'

type Plan = typeof plans.$inferSelect
type Ctx = { institutionId: string; userId: string; ip?: string }
const DAY = 86_400_000
export const DEFAULT_PALPAY = '0593661876'
export interface ManualMethod { code: 'palpay' | 'bank'; label: string; instructions: string; fields: { name: string; label: string; hint?: string }[] }
const notFound = (w: string) => new AppException(404, 'NOT_FOUND', `${w} not found`)
const planView = (p: Plan) => ({ code: p.code, name: p.name, description: p.description, priceCents: p.priceCents, currency: p.currency, maxStudents: p.maxStudents, maxCourses: p.maxCourses })
const money = (cents: number, cur: string) => `${(cents / 100).toFixed(2)} ${cur.toUpperCase()}`

/**
 * Plans, limits and invoices.
 * - With PayPal configured, upgrading issues an invoice and the plan switches only once PayPal confirms the payment.
 * - Without it, changing to a paid plan switches the plan at once and issues an open invoice, which a platform
 *   administrator marks paid when the money arrives.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly paypal: PayPalService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Where manual payments go. PalPay defaults to the platform's own number and can be changed by the super admin. */
  async paymentSettings() {
    const rows = await this.db.select().from(platformSettings)
    const get = (k: string) => rows.find((r) => r.key === k)?.value
    return { palpayNumber: (get('palpay_number') ?? DEFAULT_PALPAY).trim(), bankDetails: (get('bank_details') ?? '').trim() }
  }

  async setPaymentSettings(actorId: string, input: { palpayNumber: string; bankDetails: string }, ip?: string) {
    const save = (key: string, value: string) =>
      this.db.insert(platformSettings).values({ key, value: value.trim() }).onConflictDoUpdate({ target: platformSettings.key, set: { value: value.trim(), updatedAt: new Date() } })
    await save('palpay_number', input.palpayNumber)
    await save('bank_details', input.bankDetails)
    await this.audit.log({ actorUserId: actorId, action: 'platform.payment_settings_updated', ip })
    return this.paymentSettings()
  }

  /** The ways a customer can pay by transfer, with the details we need from them for each. Empty = manual payment off. */
  async manualMethods(): Promise<ManualMethod[]> {
    const { palpayNumber, bankDetails } = await this.paymentSettings()
    const out: ManualMethod[] = []
    if (palpayNumber)
      out.push({
        code: 'palpay', label: 'PalPay', instructions: `Send the amount to PalPay number ${palpayNumber}.`,
        fields: [
          { name: 'senderPhone', label: 'Your PalPay number', hint: 'The number you paid from.' },
          { name: 'transactionId', label: 'PalPay transaction number', hint: 'Shown on the receipt or in your PalPay history.' },
        ],
      })
    if (bankDetails)
      out.push({
        code: 'bank', label: 'Bank transfer', instructions: bankDetails,
        fields: [
          { name: 'senderName', label: 'Name on the account you paid from' },
          { name: 'bankName', label: 'Your bank' },
          { name: 'transactionId', label: 'Transfer reference number' },
        ],
      })
    return out
  }

  private async freePlan() {
    const [p] = await this.db.select().from(plans).where(eq(plans.code, 'free')).limit(1)
    if (!p) throw new AppException(500, 'INTERNAL', 'The free plan is missing')
    return p
  }

  async planFor(institutionId: string) {
    const [row] = await this.db
      .select({ plan: plans, sub: subscriptions })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(and(eq(subscriptions.institutionId, institutionId), eq(subscriptions.status, 'active')))
      .limit(1)
    return row ?? { plan: await this.freePlan(), sub: null }
  }

  async usage(institutionId: string) {
    const [s] = await this.db
      .select({
        students: sql<number>`(select count(*)::int from ${institutionUser} where institution_id = ${institutionId} and role = 'student' and status = 'active')`,
        invited: sql<number>`(select count(*)::int from ${invitations} where institution_id = ${institutionId} and role = 'student' and accepted_at is null and revoked_at is null and expires_at > now())`,
      })
      .from(sql`(select 1) x`)
    const [c] = await this.db.select({ n: sql<number>`count(*)::int` }).from(courses).where(and(eq(courses.institutionId, institutionId), sql`${courses.status} <> 'archived'`))
    return { students: (s?.students ?? 0) + (s?.invited ?? 0), courses: c?.n ?? 0 }
  }

  /** Called before creating a course. */
  async assertCanAddCourse(institutionId: string) {
    const { plan } = await this.planFor(institutionId)
    if (plan.maxCourses === null) return
    const u = await this.usage(institutionId)
    if (u.courses >= plan.maxCourses) throw new AppException(402, 'PLAN_LIMIT', `The ${plan.name} plan allows ${plan.maxCourses} courses. Upgrade the plan to add more.`)
  }

  /** Called before inviting or adding a student. Counts students and pending student invitations. */
  async assertCanAddStudent(institutionId: string) {
    const { plan } = await this.planFor(institutionId)
    if (plan.maxStudents === null) return
    const u = await this.usage(institutionId)
    if (u.students >= plan.maxStudents) throw new AppException(402, 'PLAN_LIMIT', `The ${plan.name} plan allows ${plan.maxStudents} students. Upgrade the plan to add more.`)
  }

  async overview(institutionId: string) {
    const [{ plan, sub }, usage, all, inv, methods] = await Promise.all([
      this.planFor(institutionId),
      this.usage(institutionId),
      this.db.select().from(plans).where(eq(plans.active, true)).orderBy(asc(plans.position)),
      this.db.select().from(invoices).where(eq(invoices.institutionId, institutionId)).orderBy(desc(invoices.issuedAt)).limit(50),
      this.manualMethods(),
    ])
    return { plan: planView(plan), currentPeriodEnd: sub?.currentPeriodEnd ?? null, usage, plans: all.map(planView), invoices: inv, payments: { paypal: this.paypal.enabled, mode: this.paypal.mode, manual: methods.length ? { methods } : null } }
  }

  async changePlan(c: Ctx, code: string) {
    const [target] = await this.db.select().from(plans).where(and(eq(plans.code, code), eq(plans.active, true))).limit(1)
    if (!target) throw notFound('Plan')
    const { plan: current } = await this.planFor(c.institutionId)
    if (current.id === target.id) throw new AppException(409, 'SAME_PLAN', `You are already on the ${target.name} plan`)
    const usage = await this.usage(c.institutionId)
    const over: string[] = []
    if (target.maxStudents !== null && usage.students > target.maxStudents) over.push(`${usage.students} students (limit ${target.maxStudents})`)
    if (target.maxCourses !== null && usage.courses > target.maxCourses) over.push(`${usage.courses} courses (limit ${target.maxCourses})`)
    if (over.length) throw new AppException(409, 'PLAN_LIMIT', `You have ${over.join(' and ')}, which is more than the ${target.name} plan allows. Remove some first.`)

    const paid = target.priceCents > 0
    const invoiceNumber = () => `INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${randomBytes(3).toString('hex').toUpperCase()}`

    // Online or manual payments on: a paid plan is only switched on once the invoice is paid.
    if (paid && (this.paypal.enabled || (await this.manualMethods()).length > 0)) {
      const checkoutInvoiceId = await this.db.transaction(async (tx) => {
        // Replace any unpaid plan invoice from an earlier attempt.
        await tx.update(invoices).set({ status: 'void' }).where(and(eq(invoices.institutionId, c.institutionId), eq(invoices.status, 'open'), sql`${invoices.planCode} is not null`))
        const [inv] = await tx
          .insert(invoices)
          .values({ institutionId: c.institutionId, number: invoiceNumber(), description: `${target.name} plan, 30 days`, amountCents: target.priceCents, currency: target.currency, dueAt: new Date(Date.now() + 14 * DAY), planCode: target.code })
          .returning({ id: invoices.id })
        return inv!.id
      })
      await this.audit.log({ actorUserId: c.userId, institutionId: c.institutionId, action: 'subscription.checkout_started', entityType: 'plan', entityId: target.id, metadata: { from: current.code, to: target.code }, ip: c.ip })
      return { ...(await this.overview(c.institutionId)), checkoutInvoiceId }
    }

    const periodEnd = paid ? new Date(Date.now() + 30 * DAY) : null
    await this.db.transaction(async (tx) => {
      await tx
        .insert(subscriptions)
        .values({ institutionId: c.institutionId, planId: target.id, status: 'active', currentPeriodEnd: periodEnd })
        .onConflictDoUpdate({ target: subscriptions.institutionId, set: { planId: target.id, status: 'active', currentPeriodEnd: periodEnd, updatedAt: new Date() } })
      if (!paid) await tx.update(invoices).set({ status: 'void' }).where(and(eq(invoices.institutionId, c.institutionId), eq(invoices.status, 'open'), sql`${invoices.planCode} is not null`))
      if (paid) {
        await tx.insert(invoices).values({
          institutionId: c.institutionId,
          number: invoiceNumber(),
          description: `${target.name} plan, 30 days`,
          amountCents: target.priceCents,
          currency: target.currency,
          dueAt: new Date(Date.now() + 14 * DAY),
        })
      }
    })
    await this.audit.log({ actorUserId: c.userId, institutionId: c.institutionId, action: 'subscription.changed', entityType: 'plan', entityId: target.id, metadata: { from: current.code, to: target.code }, ip: c.ip })
    return this.overview(c.institutionId)
  }

  // ------------------------------------------------------------------ platform
  async platformOverview(status?: 'open' | 'paid' | 'void') {
    const subs = await this.db
      .select({ code: plans.code, name: plans.name, price: plans.priceCents, count: sql<number>`count(${institutions.id})::int` })
      .from(plans)
      .leftJoin(subscriptions, and(eq(subscriptions.planId, plans.id), eq(subscriptions.status, 'active')))
      .leftJoin(institutions, and(eq(institutions.id, subscriptions.institutionId), isNull(institutions.deletedAt)))
      .groupBy(plans.id)
      .orderBy(asc(plans.position))
    const [{ total }] = await this.db.select({ total: sql<number>`count(*)::int` }).from(institutions).where(isNull(institutions.deletedAt)) as [{ total: number }]
    const paidSubs = subs.filter((s) => s.price > 0)
    const [sums] = await this.db
      .select({
        open: sql<number>`coalesce(sum(${invoices.amountCents}) filter (where ${invoices.status} = 'open'), 0)::int`,
        collected: sql<number>`coalesce(sum(${invoices.amountCents}) filter (where ${invoices.status} = 'paid'), 0)::int`,
      })
      .from(invoices)
    const rows = await this.db
      .select({ invoice: invoices, institutionName: institutions.name })
      .from(invoices)
      .innerJoin(institutions, eq(institutions.id, invoices.institutionId))
      .where(status ? eq(invoices.status, status) : undefined)
      .orderBy(desc(invoices.issuedAt))
      .limit(100)
    const onFree = total - subs.filter((s) => s.code !== 'free').reduce((a, s) => a + s.count, 0)
    return {
      paymentSettings: await this.paymentSettings(),
      awaitingReview: rows.filter((r) => r.invoice.status === 'open' && r.invoice.paymentSubmittedAt).length,
      summary: {
        monthlyRecurringCents: paidSubs.reduce((a, s) => a + s.price * s.count, 0),
        openCents: sums?.open ?? 0,
        collectedCents: sums?.collected ?? 0,
        byPlan: subs.map((s) => ({ code: s.code, name: s.name, count: s.code === 'free' ? onFree : s.count })),
      },
      invoices: rows.map((r) => ({ ...r.invoice, institutionName: r.institutionName })),
    }
  }

  /** Marks an open invoice paid and, if it was bought as a plan upgrade, switches the plan on. Safe to call twice. */
  private async markPaid(id: string, how: { method: 'manual' | 'paypal'; captureId?: string }) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(invoices)
        .set({ status: 'paid', paidAt: new Date(), paymentMethod: how.method, paypalCaptureId: how.captureId ?? null })
        .where(and(eq(invoices.id, id), eq(invoices.status, 'open')))
        .returning()
      if (!row) return null
      if (row.planCode) {
        const [plan] = await tx.select().from(plans).where(eq(plans.code, row.planCode)).limit(1)
        if (plan) {
          const periodEnd = new Date(Date.now() + 30 * DAY)
          await tx
            .insert(subscriptions)
            .values({ institutionId: row.institutionId, planId: plan.id, status: 'active', currentPeriodEnd: periodEnd })
            .onConflictDoUpdate({ target: subscriptions.institutionId, set: { planId: plan.id, status: 'active', currentPeriodEnd: periodEnd, updatedAt: new Date() } })
        }
      }
      return row
    })
  }

  async settleInvoice(actorId: string, id: string, to: 'paid' | 'void', ip?: string) {
    const row =
      to === 'paid'
        ? await this.markPaid(id, { method: 'manual' })
        : (await this.db.update(invoices).set({ status: 'void' }).where(and(eq(invoices.id, id), eq(invoices.status, 'open'))).returning())[0]
    if (!row) {
      const [exists] = await this.db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
      if (!exists) throw notFound('Invoice')
      throw new AppException(409, 'INVOICE_CLOSED', `This invoice is already ${exists.status}`)
    }
    await this.audit.log({ actorUserId: actorId, institutionId: row.institutionId, action: `invoice.${to}`, entityType: 'invoice', entityId: id, metadata: { amount: money(row.amountCents, row.currency) }, ip })
    return { invoice: row }
  }

  // ------------------------------------------------------------- manual payment
  /** The customer says they paid by transfer. Every detail the chosen method needs is required. The invoice stays open until the super admin confirms it. */
  async submitManualPayment(c: Ctx, invoiceId: string, input: { method: string; details: Record<string, string>; note?: string }) {
    const method = (await this.manualMethods()).find((m) => m.code === input.method)
    if (!method) throw new AppException(409, 'MANUAL_PAYMENT_OFF', 'This payment method is not available')
    const given: Record<string, string> = {}
    for (const f of method.fields) {
      const v = (input.details[f.name] ?? '').trim()
      if (v.length < 3 || v.length > 120) throw new AppException(422, 'VALIDATION_FAILED', `${f.label} is required`)
      if (f.name === 'senderPhone' && !/^[0-9+\s-]{8,16}$/.test(v)) throw new AppException(422, 'VALIDATION_FAILED', 'Enter your PalPay number using digits only')
      given[f.name] = v
    }
    const inv = await this.openInvoice(c.institutionId, invoiceId)
    if (inv.status !== 'open') throw new AppException(409, 'INVOICE_CLOSED', `This invoice is already ${inv.status}`)
    const others = method.fields.filter((f) => f.name !== 'transactionId').map((f) => `${f.label}: ${given[f.name]}`)
    const note = [method.label, ...others, input.note?.trim()].filter(Boolean).join(' · ')
    await this.db
      .update(invoices)
      .set({ paymentReference: given.transactionId, paymentNote: note, paymentSubmittedAt: new Date() })
      .where(and(eq(invoices.id, inv.id), eq(invoices.status, 'open')))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.institutionId, action: 'invoice.payment_submitted', entityType: 'invoice', entityId: inv.id, metadata: { method: method.code }, ip: c.ip })
    return this.overview(c.institutionId)
  }

  /** The super admin could not find the transfer: the proof is cleared and the invoice stays open. */
  async rejectManualPayment(actorId: string, id: string, ip?: string) {
    const [row] = await this.db
      .update(invoices)
      .set({ paymentReference: null, paymentNote: null, paymentSubmittedAt: null })
      .where(and(eq(invoices.id, id), eq(invoices.status, 'open')))
      .returning()
    if (!row) throw notFound('Open invoice')
    await this.audit.log({ actorUserId: actorId, institutionId: row.institutionId, action: 'invoice.payment_rejected', entityType: 'invoice', entityId: id, ip })
    return { invoice: row }
  }

  // -------------------------------------------------------------------- PayPal
  private async openInvoice(institutionId: string, id: string) {
    const [inv] = await this.db.select().from(invoices).where(and(eq(invoices.id, id), eq(invoices.institutionId, institutionId))).limit(1)
    if (!inv) throw notFound('Invoice')
    return inv
  }

  /** Starts a PayPal checkout for one open invoice of this institution. */
  async paypalOrder(c: Ctx, invoiceId: string) {
    const inv = await this.openInvoice(c.institutionId, invoiceId)
    if (inv.status !== 'open') throw new AppException(409, 'INVOICE_CLOSED', `This invoice is already ${inv.status}`)
    const back = `${this.env.APP_URL.replace(/\/$/, '')}/i/${c.institutionId}/billing`
    const order = await this.paypal.createOrder({
      invoiceId: inv.id, invoiceNumber: inv.number, description: inv.description, amountCents: inv.amountCents, currency: inv.currency,
      returnUrl: `${back}?paypal=return&invoice=${inv.id}`, cancelUrl: `${back}?paypal=cancel&invoice=${inv.id}`,
    })
    await this.db.update(invoices).set({ paypalOrderId: order.orderId }).where(and(eq(invoices.id, inv.id), eq(invoices.status, 'open')))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.institutionId, action: 'invoice.paypal_started', entityType: 'invoice', entityId: inv.id, ip: c.ip })
    return { orderId: order.orderId, approveUrl: order.approveUrl }
  }

  /**
   * Captures the order after the payer approved it. The invoice is only marked paid when PayPal reports the
   * capture as COMPLETED for exactly this invoice, amount and currency.
   */
  async paypalCapture(c: Ctx, invoiceId: string, orderId: string) {
    const inv = await this.openInvoice(c.institutionId, invoiceId)
    if (inv.status === 'paid' && inv.paypalOrderId === orderId) return { paid: true, ...(await this.overview(c.institutionId)) }
    if (inv.status !== 'open') throw new AppException(409, 'INVOICE_CLOSED', `This invoice is already ${inv.status}`)
    if (!inv.paypalOrderId || inv.paypalOrderId !== orderId) throw new AppException(409, 'ORDER_MISMATCH', 'This PayPal payment does not belong to the invoice')
    const cap = await this.paypal.captureOrder(orderId, `capture-${inv.id}`)
    if (cap.customId !== inv.id || cap.amount !== (inv.amountCents / 100).toFixed(2) || cap.currency?.toLowerCase() !== inv.currency.toLowerCase()) {
      throw new AppException(409, 'PAYMENT_MISMATCH', 'The PayPal payment does not match this invoice. Contact support before paying again.')
    }
    if (cap.captureStatus !== 'COMPLETED' || !cap.captureId) {
      // PENDING captures (for example under review) are settled later by hand once PayPal releases them.
      throw new AppException(409, 'PAYMENT_PENDING', 'PayPal is still processing this payment. It will be confirmed once it completes.')
    }
    const row = await this.markPaid(inv.id, { method: 'paypal', captureId: cap.captureId })
    if (row) await this.audit.log({ actorUserId: c.userId, institutionId: c.institutionId, action: 'invoice.paid', entityType: 'invoice', entityId: inv.id, metadata: { amount: money(row.amountCents, row.currency), method: 'paypal' }, ip: c.ip })
    return { paid: true, ...(await this.overview(c.institutionId)) }
  }
}
