import { boolean, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { courses } from './courses.js'
import { institutions, users } from './identity.js'

export const publishState = pgEnum('publish_state', ['draft', 'published'])
export const questionType = pgEnum('question_type', ['single', 'multiple', 'true_false'])
export const attemptStatus = pgEnum('attempt_status', ['in_progress', 'submitted'])
export const submissionStatus = pgEnum('submission_status', ['submitted', 'graded'])

const inst = () => uuid('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' })
const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

export const exams = pgTable(
  'exams',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: publishState('status').notNull().default('draft'),
    timeLimitMinutes: integer('time_limit_minutes'),
    passScore: integer('pass_score').notNull().default(60),
    maxAttempts: integer('max_attempts'),
    createdAt: created(),
  },
  (t) => [index('exams_course_idx').on(t.courseId)],
).enableRLS()

export const examQuestions = pgTable(
  'exam_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    examId: uuid('exam_id').notNull().references(() => exams.id, { onDelete: 'cascade' }),
    type: questionType('type').notNull(),
    prompt: text('prompt').notNull(),
    points: integer('points').notNull().default(1),
    position: integer('position').notNull(),
  },
  (t) => [index('exam_questions_exam_idx').on(t.examId, t.position)],
).enableRLS()

export const examOptions = pgTable(
  'exam_options',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    questionId: uuid('question_id').notNull().references(() => examQuestions.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    isCorrect: boolean('is_correct').notNull().default(false),
    position: integer('position').notNull(),
  },
  (t) => [index('exam_options_question_idx').on(t.questionId, t.position)],
).enableRLS()

export const examAttempts = pgTable(
  'exam_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    examId: uuid('exam_id').notNull().references(() => exams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    status: attemptStatus('status').notNull().default('in_progress'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    answers: jsonb('answers').$type<Record<string, string[]>>().notNull().default({}),
    pointsEarned: integer('points_earned'),
    pointsTotal: integer('points_total'),
    score: integer('score'),
    passed: boolean('passed'),
    expired: boolean('expired').notNull().default(false),
  },
  (t) => [index('exam_attempts_exam_user_idx').on(t.examId, t.userId)],
).enableRLS()

export const assignments = pgTable(
  'assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    courseId: uuid('course_id').notNull().references(() => courses.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    instructions: text('instructions').notNull().default(''),
    status: publishState('status').notNull().default('draft'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    maxPoints: integer('max_points').notNull().default(100),
    createdAt: created(),
  },
  (t) => [index('assignments_course_idx').on(t.courseId)],
).enableRLS()

export const submissions = pgTable(
  'submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: inst(),
    assignmentId: uuid('assignment_id').notNull().references(() => assignments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    text: text('text').notNull().default(''),
    linkUrl: text('link_url'),
    status: submissionStatus('status').notNull().default('submitted'),
    late: boolean('late').notNull().default(false),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    grade: integer('grade'),
    feedback: text('feedback'),
    gradedAt: timestamp('graded_at', { withTimezone: true }),
    gradedBy: uuid('graded_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [uniqueIndex('submissions_assignment_user_uq').on(t.assignmentId, t.userId)],
).enableRLS()
