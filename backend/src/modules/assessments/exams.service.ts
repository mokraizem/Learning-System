import { Inject, Injectable } from '@nestjs/common'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { AppException } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { examAttempts, examOptions, examQuestions, exams, users } from '../../database/schema/index.js'
import { AuditService } from '../audit/audit.service.js'
import { type Ctx, courseForAuthor, courseForManage, courseForView, isStaff, notFound } from './access.js'
import type { createExamSchema, questionSchema, submitAttemptSchema, updateExamSchema } from './schemas.js'

type Exam = typeof exams.$inferSelect
const GRACE_SECONDS = 60

@Injectable()
export class ExamsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async exam(c: Ctx, id: string): Promise<Exam> {
    const [e] = await this.db.select().from(exams).where(and(eq(exams.id, id), eq(exams.institutionId, c.t.institution.id))).limit(1)
    if (!e) throw notFound('Exam')
    return e
  }
  /** Staff who manage the course, or students who may view it (published exam only). */
  private async examForView(c: Ctx, id: string) {
    const e = await this.exam(c, id)
    await courseForView(this.db, c, e.courseId)
    if (!isStaff(c.t) && e.status !== 'published') throw notFound('Exam')
    return e
  }
  private async examForManage(c: Ctx, id: string) {
    const e = await this.exam(c, id)
    await courseForAuthor(this.db, c, e.courseId)
    return e
  }

  // ------------------------------------------------------------------ authoring
  async list(c: Ctx, courseId: string) {
    await courseForView(this.db, c, courseId)
    const where = and(eq(exams.courseId, courseId), eq(exams.institutionId, c.t.institution.id), isStaff(c.t) ? undefined : eq(exams.status, 'published'))
    const rows = await this.db
      .select({
        id: exams.id, title: exams.title, description: exams.description, status: exams.status, timeLimitMinutes: exams.timeLimitMinutes,
        passScore: exams.passScore, maxAttempts: exams.maxAttempts,
        questionCount: sql<number>`(select count(*)::int from exam_questions q where q.exam_id = ${sql.raw('"exams"."id"')})`,
        bestScore: sql<number | null>`(select max(a.score) from exam_attempts a where a.exam_id = ${sql.raw('"exams"."id"')} and a.user_id = ${c.userId} and a.status = 'submitted')`,
        attemptsUsed: sql<number>`(select count(*)::int from exam_attempts a where a.exam_id = ${sql.raw('"exams"."id"')} and a.user_id = ${c.userId})`,
      })
      .from(exams)
      .where(where)
      .orderBy(asc(exams.createdAt))
    return { data: rows }
  }

  async create(c: Ctx, courseId: string, body: z.infer<typeof createExamSchema>) {
    await courseForAuthor(this.db, c, courseId)
    const [row] = await this.db.insert(exams).values({ institutionId: c.t.institution.id, courseId, ...body }).returning()
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'exam.created', entityType: 'exam', entityId: row!.id, ip: c.ip })
    return { exam: row! }
  }

  async update(c: Ctx, id: string, body: z.infer<typeof updateExamSchema>) {
    await this.examForManage(c, id)
    await this.db.update(exams).set(body).where(eq(exams.id, id))
    return this.detail(c, id)
  }

  async setStatus(c: Ctx, id: string, status: 'draft' | 'published') {
    await this.examForManage(c, id)
    if (status === 'published') {
      const [n] = await this.db.select({ n: sql<number>`count(*)::int` }).from(examQuestions).where(eq(examQuestions.examId, id))
      if (!n || n.n === 0) throw new AppException(422, 'EXAM_EMPTY', 'Add at least one question before publishing')
    }
    await this.db.update(exams).set({ status }).where(eq(exams.id, id))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: `exam.${status}`, entityType: 'exam', entityId: id, ip: c.ip })
    return this.detail(c, id)
  }

  async remove(c: Ctx, id: string) {
    await this.examForManage(c, id)
    await this.db.delete(exams).where(eq(exams.id, id))
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'exam.deleted', entityType: 'exam', entityId: id, ip: c.ip })
  }

  private async writeQuestion(c: Ctx, examId: string, questionId: string | null, body: z.infer<typeof questionSchema>) {
    const institutionId = c.t.institution.id
    return this.db.transaction(async (tx) => {
      let id = questionId
      if (id) {
        await tx.update(examQuestions).set({ type: body.type, prompt: body.prompt, points: body.points }).where(eq(examQuestions.id, id))
        await tx.delete(examOptions).where(eq(examOptions.questionId, id))
      } else {
        const [m] = await tx.select({ m: sql<number>`coalesce(max(position), 0)::int` }).from(examQuestions).where(eq(examQuestions.examId, examId))
        const [q] = await tx.insert(examQuestions).values({ institutionId, examId, type: body.type, prompt: body.prompt, points: body.points, position: (m?.m ?? 0) + 1 }).returning()
        id = q!.id
      }
      await tx.insert(examOptions).values(body.options.map((o, i) => ({ institutionId, questionId: id!, text: o.text, isCorrect: o.isCorrect, position: i + 1 })))
      return id
    })
  }

  async addQuestion(c: Ctx, examId: string, body: z.infer<typeof questionSchema>) {
    await this.examForManage(c, examId)
    await this.writeQuestion(c, examId, null, body)
    return this.detail(c, examId)
  }

  private async questionExam(c: Ctx, questionId: string) {
    const [q] = await this.db.select().from(examQuestions).where(and(eq(examQuestions.id, questionId), eq(examQuestions.institutionId, c.t.institution.id))).limit(1)
    if (!q) throw notFound('Question')
    await this.examForManage(c, q.examId)
    return q
  }
  async updateQuestion(c: Ctx, questionId: string, body: z.infer<typeof questionSchema>) {
    const q = await this.questionExam(c, questionId)
    await this.writeQuestion(c, q.examId, questionId, body)
    return this.detail(c, q.examId)
  }
  async deleteQuestion(c: Ctx, questionId: string) {
    const q = await this.questionExam(c, questionId)
    const exam = await this.exam(c, q.examId)
    const [n] = await this.db.select({ n: sql<number>`count(*)::int` }).from(examQuestions).where(eq(examQuestions.examId, q.examId))
    if (exam.status === 'published' && (n?.n ?? 0) <= 1) throw new AppException(409, 'EXAM_EMPTY', 'A published exam must keep at least one question')
    await this.db.delete(examQuestions).where(eq(examQuestions.id, questionId))
  }

  /** Staff get the answer key. Students get questions without it. */
  async detail(c: Ctx, id: string) {
    const exam = await this.examForView(c, id)
    const staff = isStaff(c.t)
    const qs = await this.db.select().from(examQuestions).where(eq(examQuestions.examId, id)).orderBy(asc(examQuestions.position))
    const opts = qs.length ? await this.db.select().from(examOptions).where(inArray(examOptions.questionId, qs.map((q) => q.id))).orderBy(asc(examOptions.position)) : []
    return {
      exam,
      questions: qs.map((q) => ({
        id: q.id, type: q.type, prompt: q.prompt, points: q.points, position: q.position,
        options: opts.filter((o) => o.questionId === q.id).map((o) => (staff ? { id: o.id, text: o.text, isCorrect: o.isCorrect } : { id: o.id, text: o.text })),
      })),
    }
  }

  // ------------------------------------------------------------------- attempts
  private deadline(exam: Exam, startedAt: Date) {
    return exam.timeLimitMinutes ? new Date(startedAt.getTime() + exam.timeLimitMinutes * 60_000) : null
  }

  private async grade(examId: string, answers: Record<string, string[]>) {
    const qs = await this.db.select().from(examQuestions).where(eq(examQuestions.examId, examId)).orderBy(asc(examQuestions.position))
    const opts = qs.length ? await this.db.select().from(examOptions).where(inArray(examOptions.questionId, qs.map((q) => q.id))) : []
    let earned = 0
    let total = 0
    const review = qs.map((q) => {
      const own = opts.filter((o) => o.questionId === q.id)
      const correct = own.filter((o) => o.isCorrect).map((o) => o.id).sort()
      const picked = [...new Set((answers[q.id] ?? []).filter((id) => own.some((o) => o.id === id)))].sort()
      const right = picked.length === correct.length && picked.every((v, i) => v === correct[i])
      total += q.points
      if (right) earned += q.points
      return { questionId: q.id, prompt: q.prompt, points: q.points, earned: right ? q.points : 0, isCorrect: right, selected: picked, correct, options: own.map((o) => ({ id: o.id, text: o.text })) }
    })
    return { earned, total, review }
  }

  private async finalise(attemptId: string, exam: Exam, answers: Record<string, string[]>, expired: boolean) {
    const { earned, total } = await this.grade(exam.id, expired ? {} : answers)
    const score = total === 0 ? 0 : Math.round((earned / total) * 100)
    // The status guard makes a double submit harmless: only the first one wins.
    const [row] = await this.db
      .update(examAttempts)
      .set({ status: 'submitted', submittedAt: new Date(), answers: expired ? {} : answers, pointsEarned: earned, pointsTotal: total, score, passed: score >= exam.passScore, expired })
      .where(and(eq(examAttempts.id, attemptId), eq(examAttempts.status, 'in_progress')))
      .returning()
    return row
  }

  async start(c: Ctx, examId: string) {
    const exam = await this.examForView(c, examId)
    if (isStaff(c.t)) throw new AppException(403, 'FORBIDDEN', 'Only students take exams')
    const mine = await this.db.select().from(examAttempts).where(and(eq(examAttempts.examId, examId), eq(examAttempts.userId, c.userId))).orderBy(desc(examAttempts.startedAt))
    const open = mine.find((a) => a.status === 'in_progress')
    if (open) {
      const dl = this.deadline(exam, open.startedAt)
      if (!dl || dl.getTime() + GRACE_SECONDS * 1000 > Date.now()) return { attempt: this.publicAttempt(open, exam) }
      await this.finalise(open.id, exam, open.answers, true) // abandoned past its deadline
    }
    const used = mine.length
    if (exam.maxAttempts !== null && used >= exam.maxAttempts) throw new AppException(409, 'NO_ATTEMPTS_LEFT', 'You have used all attempts for this exam')
    const [row] = await this.db.insert(examAttempts).values({ institutionId: c.t.institution.id, examId, userId: c.userId }).returning()
    return { attempt: this.publicAttempt(row!, exam) }
  }

  private publicAttempt(a: typeof examAttempts.$inferSelect, exam: Exam) {
    return { id: a.id, examId: a.examId, status: a.status, startedAt: a.startedAt, deadline: this.deadline(exam, a.startedAt), submittedAt: a.submittedAt, score: a.score, passed: a.passed, pointsEarned: a.pointsEarned, pointsTotal: a.pointsTotal, expired: a.expired }
  }

  async submit(c: Ctx, attemptId: string, body: z.infer<typeof submitAttemptSchema>) {
    const [a] = await this.db.select().from(examAttempts).where(and(eq(examAttempts.id, attemptId), eq(examAttempts.institutionId, c.t.institution.id), eq(examAttempts.userId, c.userId))).limit(1)
    if (!a) throw notFound('Attempt')
    if (a.status === 'submitted') throw new AppException(409, 'ALREADY_SUBMITTED', 'This attempt was already submitted')
    const exam = await this.exam(c, a.examId)
    const dl = this.deadline(exam, a.startedAt)
    const expired = !!dl && Date.now() > dl.getTime() + GRACE_SECONDS * 1000
    const row = await this.finalise(attemptId, exam, body.answers, expired)
    if (!row) throw new AppException(409, 'ALREADY_SUBMITTED', 'This attempt was already submitted')
    return this.result(c, attemptId)
  }

  /** Own attempt with a question-by-question review. Only available once submitted. */
  async result(c: Ctx, attemptId: string) {
    const [a] = await this.db.select().from(examAttempts).where(and(eq(examAttempts.id, attemptId), eq(examAttempts.institutionId, c.t.institution.id))).limit(1)
    if (!a || (a.userId !== c.userId && !isStaff(c.t))) throw notFound('Attempt')
    const exam = await this.exam(c, a.examId)
    if (a.userId !== c.userId) await courseForManage(this.db, c, exam.courseId)
    if (a.status !== 'submitted') throw new AppException(409, 'NOT_SUBMITTED', 'Submit the attempt to see results')
    const { review } = await this.grade(exam.id, a.answers)
    return { attempt: this.publicAttempt(a, exam), review }
  }

  /** Students: their own attempts. Staff who manage the course: everyone's. */
  async attempts(c: Ctx, examId: string) {
    const exam = await this.examForView(c, examId)
    const manage = isStaff(c.t)
    if (manage) await courseForManage(this.db, c, exam.courseId)
    const rows = await this.db
      .select({ a: examAttempts, name: users.name, email: users.email })
      .from(examAttempts)
      .innerJoin(users, eq(users.id, examAttempts.userId))
      .where(and(eq(examAttempts.examId, examId), manage ? undefined : eq(examAttempts.userId, c.userId)))
      .orderBy(desc(examAttempts.startedAt))
    return { data: rows.map((r) => ({ ...this.publicAttempt(r.a, exam), userId: r.a.userId, name: r.name, email: r.email })) }
  }
}
