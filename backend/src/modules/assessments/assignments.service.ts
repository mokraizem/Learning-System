import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { AppException } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { assignments, submissions, users } from '../../database/schema/index.js'
import { AuditService } from '../audit/audit.service.js'
import { type Ctx, courseForAuthor, courseForManage, courseForView, isStaff, notFound } from './access.js'
import type { createAssignmentSchema, gradeSchema, submissionSchema, updateAssignmentSchema } from './schemas.js'

type Assignment = typeof assignments.$inferSelect

@Injectable()
export class AssignmentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async load(c: Ctx, id: string): Promise<Assignment> {
    const [a] = await this.db.select().from(assignments).where(and(eq(assignments.id, id), eq(assignments.institutionId, c.t.institution.id))).limit(1)
    if (!a) throw notFound('Assignment')
    return a
  }
  private async forView(c: Ctx, id: string) {
    const a = await this.load(c, id)
    await courseForView(this.db, c, a.courseId)
    if (!isStaff(c.t) && a.status !== 'published') throw notFound('Assignment')
    return a
  }
  private async forManage(c: Ctx, id: string, author = true) {
    const a = await this.load(c, id)
    await (author ? courseForAuthor : courseForManage)(this.db, c, a.courseId)
    return a
  }

  async list(c: Ctx, courseId: string) {
    await courseForView(this.db, c, courseId)
    const rows = await this.db
      .select({
        id: assignments.id, title: assignments.title, status: assignments.status, dueAt: assignments.dueAt, maxPoints: assignments.maxPoints,
        mySubmissionStatus: sql<string | null>`(select s.status from submissions s where s.assignment_id = ${sql.raw('"assignments"."id"')} and s.user_id = ${c.userId})`,
        myGrade: sql<number | null>`(select s.grade from submissions s where s.assignment_id = ${sql.raw('"assignments"."id"')} and s.user_id = ${c.userId})`,
        submissionCount: sql<number>`(select count(*)::int from submissions s where s.assignment_id = ${sql.raw('"assignments"."id"')})`,
      })
      .from(assignments)
      .where(and(eq(assignments.courseId, courseId), eq(assignments.institutionId, c.t.institution.id), isStaff(c.t) ? undefined : eq(assignments.status, 'published')))
      .orderBy(asc(assignments.createdAt))
    return { data: rows.map(({ submissionCount, ...r }) => (isStaff(c.t) ? { ...r, submissionCount } : r)) }
  }

  async create(c: Ctx, courseId: string, body: z.infer<typeof createAssignmentSchema>) {
    await courseForAuthor(this.db, c, courseId)
    const [row] = await this.db.insert(assignments).values({ institutionId: c.t.institution.id, courseId, ...body, dueAt: body.dueAt ? new Date(body.dueAt) : null }).returning()
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'assignment.created', entityType: 'assignment', entityId: row!.id, ip: c.ip })
    return { assignment: row! }
  }

  async update(c: Ctx, id: string, body: z.infer<typeof updateAssignmentSchema>) {
    await this.forManage(c, id)
    const patch = { ...body, dueAt: body.dueAt === undefined ? undefined : body.dueAt ? new Date(body.dueAt) : null }
    await this.db.update(assignments).set(patch).where(eq(assignments.id, id))
    return this.detail(c, id)
  }

  async setStatus(c: Ctx, id: string, status: 'draft' | 'published') {
    await this.forManage(c, id)
    await this.db.update(assignments).set({ status }).where(eq(assignments.id, id))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: `assignment.${status}`, entityType: 'assignment', entityId: id, ip: c.ip })
    return this.detail(c, id)
  }

  async remove(c: Ctx, id: string) {
    await this.forManage(c, id)
    await this.db.delete(assignments).where(eq(assignments.id, id))
  }

  async detail(c: Ctx, id: string) {
    const assignment = await this.forView(c, id)
    const [mine] = isStaff(c.t) ? [undefined] : await this.db.select().from(submissions).where(and(eq(submissions.assignmentId, id), eq(submissions.userId, c.userId))).limit(1)
    return { assignment, submission: mine ?? null }
  }

  /** Students submit (or resubmit until it is graded). */
  async submit(c: Ctx, id: string, body: z.infer<typeof submissionSchema>) {
    if (isStaff(c.t)) throw new AppException(403, 'FORBIDDEN', 'Only students submit work')
    const a = await this.forView(c, id)
    const late = !!a.dueAt && Date.now() > a.dueAt.getTime()
    const [existing] = await this.db.select().from(submissions).where(and(eq(submissions.assignmentId, id), eq(submissions.userId, c.userId))).limit(1)
    if (existing?.status === 'graded') throw new AppException(409, 'ALREADY_GRADED', 'This work has been graded and can no longer be changed')
    const values = { text: body.text, linkUrl: body.linkUrl, late, submittedAt: new Date() }
    if (existing) await this.db.update(submissions).set(values).where(and(eq(submissions.id, existing.id), eq(submissions.status, 'submitted')))
    else await this.db.insert(submissions).values({ institutionId: c.t.institution.id, assignmentId: id, userId: c.userId, ...values }).onConflictDoNothing()
    return this.detail(c, id)
  }

  async submissionsFor(c: Ctx, id: string) {
    await this.forManage(c, id, false)
    const rows = await this.db
      .select({ s: submissions, name: users.name, email: users.email })
      .from(submissions)
      .innerJoin(users, eq(users.id, submissions.userId))
      .where(eq(submissions.assignmentId, id))
      .orderBy(desc(submissions.submittedAt))
    return { data: rows.map((r) => ({ ...r.s, name: r.name, email: r.email })) }
  }

  async grade(c: Ctx, submissionId: string, body: z.infer<typeof gradeSchema>) {
    const [s] = await this.db.select().from(submissions).where(and(eq(submissions.id, submissionId), eq(submissions.institutionId, c.t.institution.id))).limit(1)
    if (!s) throw notFound('Submission')
    const a = await this.forManage(c, s.assignmentId, false)
    if (body.grade > a.maxPoints) throw new AppException(422, 'GRADE_TOO_HIGH', `The maximum grade is ${a.maxPoints}`)
    const [row] = await this.db.update(submissions).set({ grade: body.grade, feedback: body.feedback, status: 'graded', gradedAt: new Date(), gradedBy: c.userId }).where(eq(submissions.id, submissionId)).returning()
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'submission.graded', entityType: 'submission', entityId: submissionId, ip: c.ip })
    return { submission: row! }
  }
}
