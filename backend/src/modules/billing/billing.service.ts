import { randomBytes } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { AppException } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { courses, institutions, institutionUser, invitations, invoices, plans, subscriptions } from '../../database/schema/index.js'
import { AuditService } from '../audit/audit.service.js'

type Plan = typeof plans.$inferSelect
type Ctx = { institutionId: string; userId: string; ip?: string }
const DAY = 86_400_000
const notFound = (w: string) => new AppException(404, 'NOT_FOUND', `${w} not found`)
const planView = (p: Plan) => ({ code: p.code, name: p.name, description: p.description, priceCents: p.priceCents, currency: p.currency, maxStudents: p.maxStudents, maxCourses: p.maxCourses })
const money = (cents: number, cur: string) => `${(cents / 100).toFixed(2)} ${cur.toUpperCase()}`

/**
 * Plans, limits and invoices. There is no card processor connected: changing to a paid plan switches the plan
 * at once and issues an open invoice, which a platform administrator marks paid when the money arrives.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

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
    const [{ plan, sub }, usage, all, inv] = await Promise.all([
      this.planFor(institutionId),
      this.usage(institutionId),
      this.db.select().from(plans).where(eq(plans.active, true)).orderBy(asc(plans.position)),
      this.db.select().from(invoices).where(eq(invoices.institutionId, institutionId)).orderBy(desc(invoices.issuedAt)).limit(50),
    ])
    return { plan: planView(plan), currentPeriodEnd: sub?.currentPeriodEnd ?? null, usage, plans: all.map(planView), invoices: inv }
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
    const periodEnd = paid ? new Date(Date.now() + 30 * DAY) : null
    await this.db.transaction(async (tx) => {
      await tx
        .insert(subscriptions)
        .values({ institutionId: c.institutionId, planId: target.id, status: 'active', currentPeriodEnd: periodEnd })
        .onConflictDoUpdate({ target: subscriptions.institutionId, set: { planId: target.id, status: 'active', currentPeriodEnd: periodEnd, updatedAt: new Date() } })
      if (paid) {
        await tx.insert(invoices).values({
          institutionId: c.institutionId,
          number: `INV-${new Date().toISOString().slice(0, 7).replace('-', '')}-${randomBytes(3).toString('hex').toUpperCase()}`,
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
      summary: {
        monthlyRecurringCents: paidSubs.reduce((a, s) => a + s.price * s.count, 0),
        openCents: sums?.open ?? 0,
        collectedCents: sums?.collected ?? 0,
        byPlan: subs.map((s) => ({ code: s.code, name: s.name, count: s.code === 'free' ? onFree : s.count })),
      },
      invoices: rows.map((r) => ({ ...r.invoice, institutionName: r.institutionName })),
    }
  }

  async settleInvoice(actorId: string, id: string, to: 'paid' | 'void', ip?: string) {
    const [row] = await this.db
      .update(invoices)
      .set({ status: to, paidAt: to === 'paid' ? new Date() : null })
      .where(and(eq(invoices.id, id), eq(invoices.status, 'open')))
      .returning()
    if (!row) {
      const [exists] = await this.db.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).limit(1)
      if (!exists) throw notFound('Invoice')
      throw new AppException(409, 'INVOICE_CLOSED', `This invoice is already ${exists.status}`)
    }
    await this.audit.log({ actorUserId: actorId, institutionId: row.institutionId, action: `invoice.${to}`, entityType: 'invoice', entityId: id, metadata: { amount: money(row.amountCents, row.currency) }, ip })
    return { invoice: row }
  }
}
