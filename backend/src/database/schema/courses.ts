import { sql } from 'drizzle-orm'
import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { institutions, users } from './identity.js'

export const courseStatus = pgEnum('course_status', ['draft', 'published', 'archived'])
export const courseLevel = pgEnum('course_level', ['beginner', 'intermediate', 'advanced'])
export const lessonType = pgEnum('lesson_type', ['text', 'video', 'link'])

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}

// Every table carries institution_id so each query can be scoped to one tenant.
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex('categories_institution_slug_uq').on(t.institutionId, t.slug)],
)

export const courses = pgTable(
  'courses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    instructorId: uuid('instructor_id').references(() => users.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    summary: text('summary').notNull().default(''),
    description: text('description').notNull().default(''),
    level: courseLevel('level').notNull().default('beginner'),
    status: courseStatus('status').notNull().default('draft'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('courses_institution_slug_uq').on(t.institutionId, t.slug),
    index('courses_institution_status_idx').on(t.institutionId, t.status),
    index('courses_title_lower_idx').on(sql`lower(${t.title})`),
  ],
)

export const sections = pgTable(
  'sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    position: integer('position').notNull(),
    ...timestamps,
  },
  (t) => [index('sections_course_idx').on(t.courseId, t.position)],
)

export const lessons = pgTable(
  'lessons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    sectionId: uuid('section_id').notNull().references(() => sections.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    type: lessonType('type').notNull().default('text'),
    content: text('content').notNull().default(''),
    url: text('url'),
    durationMinutes: integer('duration_minutes'),
    position: integer('position').notNull(),
    ...timestamps,
  },
  (t) => [index('lessons_section_idx').on(t.sectionId, t.position), index('lessons_course_idx').on(t.courseId)],
)
