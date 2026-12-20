import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { AppException, paginate } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { courses, enrollments, institutionUser, lessonProgress, lessons, users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { AuditService } from '../audit/audit.service.js'

type Ctx = { t: TenantContext; userId: string; ip?: string }
const notFound = (w: string) => new AppException(404, 'NOT_FOUND', `${w} not found`)
const percent = (done: number, total: number) => (total === 0 ? 0 : Math.round((done / total) * 100))

@Injectable()
export class EnrollmentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async course(t: TenantContext, id: string) {
    const [c] = await this.db.select().from(courses).where(and(eq(courses.id, id), eq(courses.institutionId, t.institution.id))).limit(1)
    return c
  }
  private async publishedCourse(t: TenantContext, id: string) {
    const c = await this.course(t, id)
    if (!c || c.status !== 'published') throw notFound('Course')
    return c
  }

  private async enrol(c: Ctx, courseId: string, userId: string) {
    const institutionId = c.t.institution.id
    const [existing] = await this.db.select().from(enrollments).where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, userId))).limit(1)
    if (existing) {
      if (existing.status === 'dropped') await this.db.update(enrollments).set({ status: 'active', enrolledAt: new Date(), completedAt: null }).where(eq(enrollments.id, existing.id))
    } else {
      // The unique index makes concurrent double-submits harmless.
      await this.db.insert(enrollments).values({ institutionId, courseId, userId }).onConflictDoNothing()
    }
    await this.recalc(institutionId, courseId, userId)
    await this.audit.log({ actorUserId: c.userId, institutionId, action: 'enrollment.created', entityType: 'course', entityId: courseId, metadata: { userId }, ip: c.ip })
  }

  async enrolSelf(c: Ctx, courseId: string) {
    await this.publishedCourse(c.t, courseId)
    await this.enrol(c, courseId, c.userId)
    return this.progress(c, courseId)
  }

  /** Admins (or the course's instructor) enrol an active student member of this institution. */
  async enrolStudent(c: Ctx, courseId: string, studentId: string) {
    const course = await this.publishedCourse(c.t, courseId)
    this.assertManages(c, course.instructorId)
    const [m] = await this.db
      .select({ id: institutionUser.id })
      .from(institutionUser)
      .where(and(eq(institutionUser.institutionId, c.t.institution.id), eq(institutionUser.userId, studentId), eq(institutionUser.role, 'student'), eq(institutionUser.status, 'active')))
      .limit(1)
    if (!m) throw new AppException(422, 'INVALID_STUDENT', 'The user must be an active student of this institution')
    await this.enrol(c, courseId, studentId)
    return this.roster(c, courseId, { page: 1, pageSize: 20 })
  }

  async drop(c: Ctx, courseId: string) {
    const [row] = await this.db
      .update(enrollments)
      .set({ status: 'dropped' })
      .where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, c.userId), eq(enrollments.institutionId, c.t.institution.id)))
      .returning({ id: enrollments.id })
    if (!row) throw notFound('Enrollment')
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'enrollment.dropped', entityType: 'course', entityId: courseId, ip: c.ip })
  }

  /** Marks the enrollment completed when every lesson is done, and reopens it if a lesson is un-done or added. */
  private async recalc(institutionId: string, courseId: string, userId: string) {
    const [[total], [done]] = await Promise.all([
      this.db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, courseId)),
      this.db.select({ n: sql<number>`count(*)::int` }).from(lessonProgress).where(and(eq(lessonProgress.courseId, courseId), eq(lessonProgress.userId, userId))),
    ])
    const complete = (total?.n ?? 0) > 0 && (done?.n ?? 0) >= (total?.n ?? 0)
    const scope = and(eq(enrollments.courseId, courseId), eq(enrollments.userId, userId), eq(enrollments.institutionId, institutionId))
    if (complete) await this.db.update(enrollments).set({ status: 'completed', completedAt: new Date() }).where(and(scope, eq(enrollments.status, 'active')))
    else await this.db.update(enrollments).set({ status: 'active', completedAt: null }).where(and(scope, eq(enrollments.status, 'completed')))
  }

  async progress(c: { t: TenantContext; userId: string }, courseId: string) {
    const course = await this.course(c.t, courseId)
    if (!course) throw notFound('Course')
    const [enrollment] = await this.db.select().from(enrollments).where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, c.userId))).limit(1)
    const [done, [total]] = await Promise.all([
      this.db.select({ id: lessonProgress.lessonId }).from(lessonProgress).where(and(eq(lessonProgress.courseId, courseId), eq(lessonProgress.userId, c.userId))),
      this.db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, courseId)),
    ])
    const enrolled = !!enrollment && enrollment.status !== 'dropped'
    return {
      enrolled,
      status: enrollment?.status ?? null,
      completedLessonIds: enrolled ? done.map((d) => d.id) : [],
      totalLessons: total?.n ?? 0,
      percent: enrolled ? percent(done.length, total?.n ?? 0) : 0,
    }
  }

  private async setLesson(c: Ctx, lessonId: string, completed: boolean) {
    const [lesson] = await this.db.select().from(lessons).where(and(eq(lessons.id, lessonId), eq(lessons.institutionId, c.t.institution.id))).limit(1)
    if (!lesson) throw notFound('Lesson')
    await this.publishedCourse(c.t, lesson.courseId)
    const [e] = await this.db.select().from(enrollments).where(and(eq(enrollments.courseId, lesson.courseId), eq(enrollments.userId, c.userId))).limit(1)
    if (!e || e.status === 'dropped') throw new AppException(403, 'NOT_ENROLLED', 'Enrol in this course first')
    if (completed) await this.db.insert(lessonProgress).values({ institutionId: c.t.institution.id, courseId: lesson.courseId, lessonId, userId: c.userId }).onConflictDoNothing()
    else await this.db.delete(lessonProgress).where(and(eq(lessonProgress.lessonId, lessonId), eq(lessonProgress.userId, c.userId)))
    await this.recalc(c.t.institution.id, lesson.courseId, c.userId)
    return this.progress(c, lesson.courseId)
  }
  complete = (c: Ctx, lessonId: string) => this.setLesson(c, lessonId, true)
  uncomplete = (c: Ctx, lessonId: string) => this.setLesson(c, lessonId, false)

  /** The caller's own enrolments with progress. */
  async mine(c: { t: TenantContext; userId: string }) {
    const rows = await this.db
      .select({
        courseId: courses.id,
        title: courses.title,
        summary: courses.summary,
        level: courses.level,
        status: enrollments.status,
        enrolledAt: enrollments.enrolledAt,
        completedAt: enrollments.completedAt,
        totalLessons: sql<number>`(select count(*)::int from lessons where lessons.course_id = ${sql.raw('"courses"."id"')})`,
        doneLessons: sql<number>`(select count(*)::int from lesson_progress lp where lp.course_id = ${sql.raw('"courses"."id"')} and lp.user_id = ${c.userId})`,
      })
      .from(enrollments)
      .innerJoin(courses, eq(courses.id, enrollments.courseId))
      .where(and(eq(enrollments.userId, c.userId), eq(enrollments.institutionId, c.t.institution.id), sql`${enrollments.status} <> 'dropped'`, eq(courses.status, 'published')))
      .orderBy(desc(enrollments.enrolledAt))
    return { data: rows.map(({ totalLessons, doneLessons, ...r }) => ({ ...r, totalLessons, percent: percent(doneLessons, totalLessons) })) }
  }

  private assertManages(c: Ctx | { t: TenantContext; userId: string }, instructorId: string | null) {
    if (c.t.membership.role !== 'institution_admin' && !(c.t.membership.role === 'instructor' && instructorId === c.userId))
      throw new AppException(403, 'FORBIDDEN', 'Only the course instructor or an administrator can do this')
  }

  /** Students enrolled in a course, with progress. Visible to admins and the course's instructor. */
  async roster(c: { t: TenantContext; userId: string }, courseId: string, q: { page: number; pageSize: number }) {
    const course = await this.course(c.t, courseId)
    if (!course) throw notFound('Course')
    this.assertManages(c, course.instructorId)
    const where = and(eq(enrollments.courseId, courseId), eq(enrollments.institutionId, c.t.institution.id), sql`${enrollments.status} <> 'dropped'`)
    const total = await this.db.select({ n: sql<number>`count(*)::int` }).from(enrollments).where(where)
    const lessonTotal = (await this.db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, courseId)))[0]?.n ?? 0
    const rows = await this.db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        status: enrollments.status,
        enrolledAt: enrollments.enrolledAt,
        done: sql<number>`(select count(*)::int from lesson_progress lp where lp.course_id = ${courseId} and lp.user_id = ${sql.raw('"users"."id"')})`,
      })
      .from(enrollments)
      .innerJoin(users, eq(users.id, enrollments.userId))
      .where(where)
      .orderBy(asc(users.name))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
    return paginate(rows.map(({ done, ...r }) => ({ ...r, percent: percent(done, lessonTotal) })), total[0]?.n ?? 0, q.page, q.pageSize)
  }
}
