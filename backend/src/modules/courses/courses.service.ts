import { canManageCourse } from './permissions.js'
import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import type { z } from 'zod'
import { AppException, isUniqueViolation, paginate } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { categories, courses, enrollments, institutionUser, lessons, sections, users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { AuditService } from '../audit/audit.service.js'
import { BillingService } from '../billing/billing.service.js'
import type {
  categorySchema,
  courseListQuery,
  createCourseSchema,
  createLessonSchema,
  updateCourseSchema,
  updateLessonSchema,
} from './schemas.js'

type Course = typeof courses.$inferSelect
type Ctx = { t: TenantContext; userId: string; ip?: string }

export const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item'

const notFound = (what: string) => new AppException(404, 'NOT_FOUND', `${what} not found`)

@Injectable()
export class CoursesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
  ) {}

  // ----------------------------------------------------------------- helpers

  private isAdmin(t: TenantContext) {
    return t.membership.role === 'institution_admin'
  }
  private isStaff(t: TenantContext) {
    return t.membership.role !== 'student'
  }

  /** Loads a course only if it belongs to this institution. Students can't see non-published courses. */
  private async load(c: { t: TenantContext }, id: string): Promise<Course> {
    const [course] = await this.db.select().from(courses).where(and(eq(courses.id, id), eq(courses.institutionId, c.t.institution.id))).limit(1)
    if (!course || (!this.isStaff(c.t) && course.status !== 'published')) throw notFound('Course')
    return course
  }

  /** Instructors may only change their own courses; admins may change any. */
  private async loadForEdit(c: Ctx, id: string): Promise<Course> {
    const course = await this.load(c, id)
    if (!canManageCourse(c.t, c.userId, course)) throw new AppException(403, 'FORBIDDEN', 'You can only edit courses you teach or courses in your own category')
    return course
  }

  private async assertCategory(institutionId: string, categoryId: string | null | undefined) {
    if (!categoryId) return
    const [row] = await this.db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, categoryId), eq(categories.institutionId, institutionId))).limit(1)
    if (!row) throw new AppException(422, 'INVALID_CATEGORY', 'Category does not exist in this institution')
  }

  private async assertTeacher(institutionId: string, userId: string | null | undefined) {
    if (!userId) return
    const [row] = await this.db
      .select({ id: institutionUser.id })
      .from(institutionUser)
      .where(and(eq(institutionUser.institutionId, institutionId), eq(institutionUser.userId, userId), eq(institutionUser.status, 'active'), ne(institutionUser.role, 'student')))
      .limit(1)
    if (!row) throw new AppException(422, 'INVALID_INSTRUCTOR', 'The instructor must be an active instructor or administrator of this institution')
  }

  // -------------------------------------------------------------- categories

  async listCategories(t: TenantContext) {
    const rows = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
        courseCount: sql<number>`(select count(*)::int from courses where courses.category_id = ${sql.raw('"categories"."id"')})`,
      })
      .from(categories)
      .where(eq(categories.institutionId, t.institution.id))
      .orderBy(asc(categories.name))
    return { data: rows }
  }

  async createCategory(c: Ctx, body: z.infer<typeof categorySchema>) {
    try {
      const [row] = await this.db.insert(categories).values({ institutionId: c.t.institution.id, name: body.name, slug: slugify(body.name) }).returning()
      await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'category.created', entityType: 'category', entityId: row!.id, ip: c.ip })
      return { category: row! }
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppException(409, 'CATEGORY_EXISTS', 'A category with this name already exists')
      throw e
    }
  }

  async updateCategory(c: Ctx, id: string, body: z.infer<typeof categorySchema>) {
    try {
      const [row] = await this.db
        .update(categories)
        .set({ name: body.name, slug: slugify(body.name), updatedAt: new Date() })
        .where(and(eq(categories.id, id), eq(categories.institutionId, c.t.institution.id)))
        .returning()
      if (!row) throw notFound('Category')
      return { category: row }
    } catch (e) {
      if (isUniqueViolation(e)) throw new AppException(409, 'CATEGORY_EXISTS', 'A category with this name already exists')
      throw e
    }
  }

  async deleteCategory(c: Ctx, id: string) {
    const [row] = await this.db.delete(categories).where(and(eq(categories.id, id), eq(categories.institutionId, c.t.institution.id))).returning({ id: categories.id })
    if (!row) throw notFound('Category')
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'category.deleted', entityType: 'category', entityId: id, ip: c.ip })
  }

  // ----------------------------------------------------------------- courses

  async list(c: { t: TenantContext; userId: string }, q: z.infer<typeof courseListQuery>) {
    const staff = this.isStaff(c.t)
    const conds = [eq(courses.institutionId, c.t.institution.id)]
    if (!staff) conds.push(eq(courses.status, 'published'))
    else if (q.status) conds.push(eq(courses.status, q.status))
    if (q.categoryId) conds.push(eq(courses.categoryId, q.categoryId))
    if (q.mine === 'true') conds.push(eq(courses.instructorId, c.userId))
    if (q.search) conds.push(sql`lower(${courses.title}) like ${'%' + q.search.toLowerCase().replace(/[%_\\]/g, '\\$&') + '%'}`)
    const where = and(...conds)
    const [rows, [count]] = await Promise.all([
      this.db
        .select({
          id: courses.id,
          title: courses.title,
          slug: courses.slug,
          summary: courses.summary,
          level: courses.level,
          status: courses.status,
          categoryId: courses.categoryId,
          categoryName: categories.name,
          instructorId: courses.instructorId,
          instructorName: users.name,
          publishedAt: courses.publishedAt,
          createdAt: courses.createdAt,
          lessonCount: sql<number>`(select count(*)::int from lessons where lessons.course_id = ${sql.raw('"courses"."id"')})`,
        })
        .from(courses)
        .leftJoin(categories, eq(categories.id, courses.categoryId))
        .leftJoin(users, eq(users.id, courses.instructorId))
        .where(where)
        .orderBy(desc(courses.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: sql<number>`count(*)::int` }).from(courses).where(where),
    ])
    return paginate(rows, count?.n ?? 0, q.page, q.pageSize)
  }

  async create(c: Ctx, body: z.infer<typeof createCourseSchema>) {
    const institutionId = c.t.institution.id
    // Instructors always teach what they create; only admins can assign somebody else.
    const instructorId = this.isAdmin(c.t) ? (body.instructorId === undefined ? c.userId : body.instructorId) : c.userId
    // An instructor with a category creates courses in that category only.
    const mine = this.isAdmin(c.t) ? null : c.t.membership.categoryId
    if (mine && body.categoryId && body.categoryId !== mine) throw new AppException(403, 'CATEGORY_MISMATCH', 'You can only create courses in your own category')
    const categoryId = body.categoryId ?? mine ?? null
    await this.assertCategory(institutionId, categoryId)
    await this.assertTeacher(institutionId, instructorId)
    await this.billing.assertCanAddCourse(institutionId)
    const base = slugify(body.title)
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`
      try {
        const [row] = await this.db
          .insert(courses)
          .values({ institutionId, title: body.title, slug, summary: body.summary, description: body.description, level: body.level, categoryId, instructorId })
          .returning()
        await this.audit.log({ actorUserId: c.userId, institutionId, action: 'course.created', entityType: 'course', entityId: row!.id, ip: c.ip })
        return { course: row! }
      } catch (e) {
        if (!isUniqueViolation(e)) throw e
      }
    }
    throw new AppException(409, 'SLUG_TAKEN', 'Could not generate a unique address for this course')
  }

  /** Course with its full outline. Students only get published courses. */
  async get(c: { t: TenantContext; userId: string }, id: string) {
    const course = await this.load(c, id)
    const [secs, lsns, [meta]] = await Promise.all([
      this.db.select().from(sections).where(eq(sections.courseId, id)).orderBy(asc(sections.position)),
      this.db.select().from(lessons).where(eq(lessons.courseId, id)).orderBy(asc(lessons.position)),
      this.db
        .select({ categoryName: categories.name, instructorName: users.name })
        .from(courses)
        .leftJoin(categories, eq(categories.id, courses.categoryId))
        .leftJoin(users, eq(users.id, courses.instructorId))
        .where(eq(courses.id, id)),
    ])
    const canEdit = canManageCourse(c.t, c.userId, course)
    // Exams and assignments may only be authored by an instructor whose category matches the course.
    const canAuthor = this.isAdmin(c.t) || (canEdit && !!c.t.membership.categoryId && c.t.membership.categoryId === course.categoryId)
    // Students see the outline of any published course, but lesson content only once enrolled.
    let locked = false
    if (!this.isStaff(c.t)) {
      const [e] = await this.db.select({ status: enrollments.status }).from(enrollments).where(and(eq(enrollments.courseId, id), eq(enrollments.userId, c.userId))).limit(1)
      locked = !e || e.status === 'dropped'
    }
    const view = (l: (typeof lsns)[number]) => (locked ? { ...l, content: '', url: null, locked: true } : { ...l, locked: false })
    return {
      course: { ...course, ...meta, canEdit, canAuthor },
      sections: secs.map((s) => ({ ...s, lessons: lsns.filter((l) => l.sectionId === s.id).map(view) })),
    }
  }

  async update(c: Ctx, id: string, body: z.infer<typeof updateCourseSchema>) {
    await this.loadForEdit(c, id)
    const institutionId = c.t.institution.id
    const mine = this.isAdmin(c.t) ? null : c.t.membership.categoryId
    if (mine && body.categoryId !== undefined && body.categoryId !== mine) throw new AppException(403, 'CATEGORY_MISMATCH', 'You can only keep courses in your own category')
    await this.assertCategory(institutionId, body.categoryId)
    const patch: Partial<Course> = { updatedAt: new Date() }
    for (const k of ['title', 'summary', 'description', 'level', 'categoryId'] as const) if (body[k] !== undefined) Object.assign(patch, { [k]: body[k] })
    if (body.instructorId !== undefined) {
      if (!this.isAdmin(c.t)) throw new AppException(403, 'FORBIDDEN', 'Only administrators can change the instructor')
      await this.assertTeacher(institutionId, body.instructorId)
      patch.instructorId = body.instructorId
    }
    await this.db.update(courses).set(patch).where(and(eq(courses.id, id), eq(courses.institutionId, institutionId)))
    await this.audit.log({ actorUserId: c.userId, institutionId, action: 'course.updated', entityType: 'course', entityId: id, ip: c.ip })
    return this.get(c, id)
  }

  async setStatus(c: Ctx, id: string, status: Course['status']) {
    const course = await this.loadForEdit(c, id)
    if (status === 'published') {
      const [n] = await this.db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, id))
      if (!n || n.n === 0) throw new AppException(422, 'COURSE_EMPTY', 'Add at least one lesson before publishing')
    }
    await this.db
      .update(courses)
      .set({ status, updatedAt: new Date(), publishedAt: status === 'published' ? (course.publishedAt ?? new Date()) : course.publishedAt })
      .where(and(eq(courses.id, id), eq(courses.institutionId, c.t.institution.id)))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: `course.${status}`, entityType: 'course', entityId: id, ip: c.ip })
    return this.get(c, id)
  }

  async remove(c: Ctx, id: string) {
    const course = await this.load(c, id)
    if (course.status === 'published') throw new AppException(409, 'COURSE_PUBLISHED', 'Archive a published course before deleting it')
    await this.db.delete(courses).where(and(eq(courses.id, id), eq(courses.institutionId, c.t.institution.id)))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'course.deleted', entityType: 'course', entityId: id, ip: c.ip })
  }

  // ---------------------------------------------------------------- sections

  private async nextPosition(table: typeof sections | typeof lessons, where: ReturnType<typeof eq>) {
    const [r] = await this.db.select({ m: sql<number>`coalesce(max(${table.position}), 0)::int` }).from(table).where(where)
    return (r?.m ?? 0) + 1
  }

  private async loadSection(c: Ctx, sectionId: string) {
    const [s] = await this.db.select().from(sections).where(and(eq(sections.id, sectionId), eq(sections.institutionId, c.t.institution.id))).limit(1)
    if (!s) throw notFound('Section')
    await this.loadForEdit(c, s.courseId)
    return s
  }

  async addSection(c: Ctx, courseId: string, title: string) {
    await this.loadForEdit(c, courseId)
    const position = await this.nextPosition(sections, eq(sections.courseId, courseId))
    const [row] = await this.db.insert(sections).values({ institutionId: c.t.institution.id, courseId, title, position }).returning()
    return { section: row! }
  }

  async updateSection(c: Ctx, id: string, title: string) {
    await this.loadSection(c, id)
    const [row] = await this.db.update(sections).set({ title, updatedAt: new Date() }).where(eq(sections.id, id)).returning()
    return { section: row! }
  }

  async deleteSection(c: Ctx, id: string) {
    await this.loadSection(c, id)
    await this.db.delete(sections).where(eq(sections.id, id))
  }

  async reorderSections(c: Ctx, courseId: string, ids: string[]) {
    await this.loadForEdit(c, courseId)
    await this.reorder(sections, eq(sections.courseId, courseId), ids)
  }

  // ----------------------------------------------------------------- lessons

  private async loadLesson(c: Ctx, id: string) {
    const [l] = await this.db.select().from(lessons).where(and(eq(lessons.id, id), eq(lessons.institutionId, c.t.institution.id))).limit(1)
    if (!l) throw notFound('Lesson')
    await this.loadForEdit(c, l.courseId)
    return l
  }

  private checkLesson(type: string, url: string | null | undefined) {
    if ((type === 'video' || type === 'link') && !url) throw new AppException(422, 'URL_REQUIRED', 'A video or link lesson needs a URL')
  }

  async addLesson(c: Ctx, sectionId: string, body: z.infer<typeof createLessonSchema>) {
    const s = await this.loadSection(c, sectionId)
    const type = body.type ?? 'text'
    this.checkLesson(type, body.url)
    const position = await this.nextPosition(lessons, eq(lessons.sectionId, sectionId))
    const [row] = await this.db
      .insert(lessons)
      .values({ institutionId: c.t.institution.id, courseId: s.courseId, sectionId, title: body.title, type, content: body.content ?? '', url: body.url ?? null, durationMinutes: body.durationMinutes ?? null, position })
      .returning()
    return { lesson: row! }
  }

  async updateLesson(c: Ctx, id: string, body: z.infer<typeof updateLessonSchema>) {
    const existing = await this.loadLesson(c, id)
    this.checkLesson(body.type ?? existing.type, body.url === undefined ? existing.url : body.url)
    const [row] = await this.db.update(lessons).set({ ...body, updatedAt: new Date() }).where(eq(lessons.id, id)).returning()
    return { lesson: row! }
  }

  async deleteLesson(c: Ctx, id: string) {
    const l = await this.loadLesson(c, id)
    const [{ n } = { n: 0 }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.courseId, l.courseId))
    const [course] = await this.db.select({ status: courses.status }).from(courses).where(eq(courses.id, l.courseId))
    if (course?.status === 'published' && n <= 1) throw new AppException(409, 'COURSE_EMPTY', 'A published course must keep at least one lesson')
    await this.db.delete(lessons).where(eq(lessons.id, id))
  }

  async reorderLessons(c: Ctx, sectionId: string, ids: string[]) {
    await this.loadSection(c, sectionId)
    await this.reorder(lessons, eq(lessons.sectionId, sectionId), ids)
  }

  private async reorder(table: typeof sections | typeof lessons, scope: ReturnType<typeof eq>, ids: string[]) {
    await this.db.transaction(async (tx) => {
      const current = await tx.select({ id: table.id }).from(table).where(scope).for('update')
      const have = new Set(current.map((r) => r.id))
      if (new Set(ids).size !== ids.length || ids.length !== have.size || !ids.every((i) => have.has(i)))
        throw new AppException(422, 'INVALID_ORDER', 'The list must contain every item exactly once')
      for (const [i, id] of ids.entries()) await tx.update(table).set({ position: i + 1 }).where(and(scope, inArray(table.id, [id])))
    })
  }
}
