import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, boolean } from 'drizzle-orm/pg-core'
import { institutions } from './identity.js'

export const subscriptionStatus = pgEnum('subscription_status', ['active', 'canceled'])
export const invoiceStatus = pgEnum('invoice_status', ['open', 'paid', 'void'])

/** What an institution can buy. A null limit means unlimited. Prices are in cents. */
export const plans = pgTable('plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceCents: integer('price_cents').notNull().default(0),
  currency: text('currency').notNull().default('usd'),
  maxStudents: integer('max_students'),
  maxCourses: integer('max_courses'),
  position: integer('position').notNull().default(0),
  active: boolean('active').notNull().default(true),
}).enableRLS()

/** One row per institution. An institution without a row is on the free plan. */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').notNull().references(() => plans.id),
    status: subscriptionStatus('status').notNull().default('active'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('subscriptions_institution_uq').on(t.institutionId)],
).enableRLS()

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    description: text('description').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('usd'),
    status: invoiceStatus('status').notNull().default('open'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    // When set, paying this invoice activates that plan (used when online payments are on).
    planCode: text('plan_code'),
    paymentMethod: text('payment_method'),
    paypalOrderId: text('paypal_order_id'),
    paypalCaptureId: text('paypal_capture_id'),
    // Manual payment: what the customer says they sent (bank transfer, wallet...). The super admin verifies it.
    paymentReference: text('payment_reference'),
    paymentNote: text('payment_note'),
    paymentSubmittedAt: timestamp('payment_submitted_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('invoices_number_uq').on(t.number), uniqueIndex('invoices_paypal_capture_uq').on(t.paypalCaptureId), index('invoices_institution_idx').on(t.institutionId, t.issuedAt)],
).enableRLS()

/** Small key/value store for platform-wide settings edited by the super admin (for example payment instructions). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS()
