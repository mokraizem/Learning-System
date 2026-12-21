import { and, eq } from 'drizzle-orm'
import { AppException } from '../../common/http.js'
import type { Database } from '../../database/database.module.js'
import { courses, enrollments } from '../../database/schema/index.js'
import { canManageCourse } from '../courses/permissions.js'
import type { TenantContext } from '../../types/fastify.js'

export type Ctx = { t: TenantContext; userId: string; ip?: string }
export const notFound = (w: string) => new AppException(404, 'NOT_FOUND', `${w} not found`)
export const isAdmin = (t: TenantContext) => t.membership.role === 'institution_admin'
export const isStaff = (t: TenantContext) => t.membership.role !== 'student'

/** The course must belong to the caller's institution. */
export async function loadCourse(db: Database, t: TenantContext, courseId: string) {
  const [c] = await db.select().from(courses).where(and(eq(courses.id, courseId), eq(courses.institutionId, t.institution.id))).limit(1)
  if (!c) throw notFound('Course')
  return c
}

/** Admins, or the instructor who teaches the course, may manage its assessments. */
export async function courseForManage(db: Database, c: Ctx, courseId: string) {
  const course = await loadCourse(db, c.t, courseId)
  if (!canManageCourse(c.t, c.userId, course))
    throw new AppException(403, 'FORBIDDEN', 'Only the course instructor or an administrator can do this')
  return course
}

/** Staff may view anything in their institution. Students need a published course and an active enrolment. */
export async function courseForView(db: Database, c: Ctx, courseId: string) {
  const course = await loadCourse(db, c.t, courseId)
  if (isStaff(c.t)) return course
  if (course.status !== 'published') throw notFound('Course')
  const [e] = await db.select({ status: enrollments.status }).from(enrollments).where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, c.userId))).limit(1)
  if (!e || e.status === 'dropped') throw new AppException(403, 'NOT_ENROLLED', 'Enrol in this course first')
  return course
}

/**
 * Authoring (creating or changing exams, quizzes and assignments) is stricter than managing: an instructor
 * may only author in courses of their own category. Administrators are not restricted.
 */
export async function courseForAuthor(db: Database, c: Ctx, courseId: string) {
  const course = await courseForManage(db, c, courseId)
  if (isAdmin(c.t)) return course
  const mine = c.t.membership.categoryId
  if (!mine)
    throw new AppException(403, 'CATEGORY_REQUIRED', 'An administrator must assign your category before you can create exams or assignments')
  if (course.categoryId !== mine)
    throw new AppException(403, 'CATEGORY_MISMATCH', 'You can only create exams and assignments for courses in your own category')
  return course
}
