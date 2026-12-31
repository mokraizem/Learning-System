import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { courses } from './courses.js'
import { institutions, users } from './identity.js'

/**
 * A certificate is a permanent record. Names and titles are copied at issue time so it stays correct if a
 * course is renamed or deleted. The `code` is random and unguessable; anyone holding it can verify the certificate.
 */
export const certificates = pgTable(
  'certificates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').references(() => courses.id, { onDelete: 'set null' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    recipientName: text('recipient_name').notNull(),
    courseTitle: text('course_title').notNull(),
    institutionName: text('institution_name').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    uniqueIndex('certificates_code_uq').on(t.code),
    uniqueIndex('certificates_course_user_uq').on(t.courseId, t.userId),
    index('certificates_user_idx').on(t.institutionId, t.userId),
  ],
).enableRLS()
