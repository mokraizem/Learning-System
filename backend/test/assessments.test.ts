import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DB, type Database } from '../src/database/database.module.js'
import { examAttempts } from '../src/database/schema/index.js'
import { addMember, createCategory, createInstitution, createUser, loggedIn, resetState, startApp, type Client } from './helpers.js'

let app: NestFastifyApplication
beforeAll(async () => {
  app = await startApp()
})
afterAll(async () => {
  await app.close()
})
beforeEach(async () => {
  await resetState(app)
})

async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  const B = await createInstitution(app, 'Beta College')
  const science = await createCategory(app, A.id, 'Science')
  const mk = async (email: string, inst: { id: string }, role: 'institution_admin' | 'instructor' | 'student', categoryId?: string | null) => {
    const u = await createUser(app, email)
    await addMember(app, inst.id, u.id, role, categoryId)
  }
  await mk('admin@a.dev', A, 'institution_admin')
  await mk('teacher@a.dev', A, 'instructor', science.id)
  await mk('teacher2@a.dev', A, 'instructor', null)
  await mk('s1@a.dev', A, 'student')
  await mk('s2@a.dev', A, 'student')
  await mk('s3@a.dev', A, 'student') // never enrols
  await mk('admin@b.dev', B, 'institution_admin')
  await mk('sb@b.dev', B, 'student')
  return {
    A, B, science,
    admin: await loggedIn(app, 'admin@a.dev'),
    teacher: await loggedIn(app, 'teacher@a.dev'),
    teacher2: await loggedIn(app, 'teacher2@a.dev'),
    s1: await loggedIn(app, 's1@a.dev'),
    s2: await loggedIn(app, 's2@a.dev'),
    s3: await loggedIn(app, 's3@a.dev'),
    adminB: await loggedIn(app, 'admin@b.dev'),
    sB: await loggedIn(app, 'sb@b.dev'),
  }
}

/** A published course taught by `teacher`, with s1 and s2 enrolled. */
async function course(w: Awaited<ReturnType<typeof world>>) {
  const base = `/institutions/${w.A.id}`
  const id = (await w.teacher.post(`${base}/courses`, { title: 'Physics 101' })).json().course.id as string
  const sec = (await w.teacher.post(`${base}/courses/${id}/sections`, { title: 'S' })).json().section.id
  await w.teacher.post(`${base}/sections/${sec}/lessons`, { title: 'L', content: 'x' })
  await w.teacher.post(`${base}/courses/${id}/status`, { status: 'published' })
  await w.s1.post(`${base}/courses/${id}/enroll`)
  await w.s2.post(`${base}/courses/${id}/enroll`)
  return { id, base }
}

const Q = {
  single: { type: 'single', prompt: 'Speed of light?', points: 2, options: [{ text: '3e8 m/s', isCorrect: true }, { text: '3e5 m/s', isCorrect: false }, { text: '3e3 m/s', isCorrect: false }] },
  multi: { type: 'multiple', prompt: 'Which are planets?', points: 2, options: [{ text: 'Mars', isCorrect: true }, { text: 'Venus', isCorrect: true }, { text: 'Sun', isCorrect: false }] },
  tf: { type: 'true_false', prompt: 'Water boils at 100C at sea level', points: 1, options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] },
}

async function exam(w: Awaited<ReturnType<typeof world>>, c: { id: string; base: string }, extra: object = {}) {
  const id = (await w.teacher.post(`${c.base}/courses/${c.id}/exams`, { title: 'Midterm', passScore: 60, maxAttempts: 2, ...extra })).json().exam.id as string
  let last: { questions: { id: string; options: { id: string; text: string; isCorrect: boolean }[] }[] } = { questions: [] }
  for (const q of [Q.single, Q.multi, Q.tf]) last = (await w.teacher.post(`${c.base}/exams/${id}/questions`, q)).json()
  await w.teacher.post(`${c.base}/exams/${id}/status`, { status: 'published' })
  return { id, questions: last.questions }
}
const pick = (qs: Awaited<ReturnType<typeof exam>>['questions'], correct: boolean) =>
  Object.fromEntries(qs.map((q) => [q.id, q.options.filter((o) => o.isCorrect === correct).map((o) => o.id)]))

describe('exams', () => {
  it('validates questions and blocks publishing an empty exam', async () => {
    const w = await world()
    const c = await course(w)
    const id = (await w.teacher.post(`${c.base}/courses/${c.id}/exams`, { title: 'Empty exam' })).json().exam.id
    expect((await w.teacher.post(`${c.base}/exams/${id}/status`, { status: 'published' })).json().error.code).toBe('EXAM_EMPTY')
    const bad = (o: object) => w.teacher.post(`${c.base}/exams/${id}/questions`, { ...Q.single, ...o })
    expect((await bad({ options: [{ text: 'a', isCorrect: true }] })).statusCode).toBe(400)
    expect((await bad({ options: [{ text: 'a', isCorrect: true }, { text: 'b', isCorrect: true }] })).statusCode).toBe(400)
    expect((await bad({ options: [{ text: 'a', isCorrect: false }, { text: 'b', isCorrect: false }] })).statusCode).toBe(400)
    expect((await bad({ type: 'true_false', options: [{ text: 'a', isCorrect: true }, { text: 'b', isCorrect: false }, { text: 'c', isCorrect: false }] })).statusCode).toBe(400)
    expect((await w.teacher.post(`${c.base}/exams/${id}/questions`, Q.multi)).statusCode).toBe(201)
  })

  it('never shows the answer key to students and requires enrolment', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    const staff = (await w.teacher.get(`${c.base}/exams/${e.id}`)).json()
    expect(staff.questions[0].options.some((o: { isCorrect: boolean }) => o.isCorrect)).toBe(true)
    const student = await w.s1.get(`${c.base}/exams/${e.id}`)
    expect(JSON.stringify(student.json())).not.toContain('isCorrect')
    expect((await w.s3.get(`${c.base}/exams/${e.id}`)).json().error.code).toBe('NOT_ENROLLED')
    expect((await w.s3.post(`${c.base}/exams/${e.id}/attempts`)).json().error.code).toBe('NOT_ENROLLED')
    // Drafts are invisible to students.
    const draft = (await w.teacher.post(`${c.base}/courses/${c.id}/exams`, { title: 'Draft exam' })).json().exam.id
    expect((await w.s1.get(`${c.base}/exams/${draft}`)).statusCode).toBe(404)
    expect((await w.s1.get(`${c.base}/courses/${c.id}/exams`)).json().data).toHaveLength(1)
  })

  it('grades automatically, all-or-nothing per question', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    const att = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    const res = (await w.s1.post(`${c.base}/attempts/${att.id}/submit`, { answers: pick(e.questions, true) })).json()
    expect(res.attempt).toMatchObject({ score: 100, passed: true, pointsEarned: 5, pointsTotal: 5 })
    expect(res.review.every((r: { isCorrect: boolean }) => r.isCorrect)).toBe(true)

    // Partially right multiple-choice earns nothing for that question; 3/5 = 60% still passes.
    const att2 = (await w.s2.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    const answers = pick(e.questions, true)
    const multi = e.questions[1]!
    answers[multi.id] = [multi.options.find((o) => o.isCorrect)!.id]
    const r2 = (await w.s2.post(`${c.base}/attempts/${att2.id}/submit`, { answers })).json()
    expect(r2.attempt).toMatchObject({ score: 60, passed: true, pointsEarned: 3 })
    expect(r2.review[1]).toMatchObject({ isCorrect: false, earned: 0 })

    // Wrong answers and unanswered questions fail.
    const att3 = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    const r3 = (await w.s1.post(`${c.base}/attempts/${att3.id}/submit`, { answers: {} })).json()
    expect(r3.attempt).toMatchObject({ score: 0, passed: false })
  })

  it('limits attempts, reuses the open attempt and rejects double submits', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    const a1 = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    expect((await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt.id).toBe(a1.id)
    expect((await w.s1.post(`${c.base}/attempts/${a1.id}/submit`, { answers: pick(e.questions, false) })).statusCode).toBe(200)
    expect((await w.s1.post(`${c.base}/attempts/${a1.id}/submit`, { answers: pick(e.questions, true) })).json().error.code).toBe('ALREADY_SUBMITTED')
    const a2 = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    await w.s1.post(`${c.base}/attempts/${a2.id}/submit`, { answers: {} })
    expect((await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().error.code).toBe('NO_ATTEMPTS_LEFT')
    const list = (await w.s1.get(`${c.base}/courses/${c.id}/exams`)).json().data[0]
    expect(list).toMatchObject({ attemptsUsed: 2, bestScore: 0 })
  })

  it('enforces the time limit on the server', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c, { timeLimitMinutes: 10 })
    const att = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    expect(att.deadline).toBeTruthy()
    // Pretend the attempt started 11 minutes ago, past the deadline plus grace period.
    await app.get<Database>(DB).update(examAttempts).set({ startedAt: sql`now() - interval '12 minutes'` }).where(eq(examAttempts.id, att.id))
    const res = (await w.s1.post(`${c.base}/attempts/${att.id}/submit`, { answers: pick(e.questions, true) })).json()
    expect(res.attempt).toMatchObject({ score: 0, passed: false, expired: true })
  })

  it('shows results only to the owner and the managing staff', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    const att = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    expect((await w.s1.get(`${c.base}/attempts/${att.id}`)).json().error.code).toBe('NOT_SUBMITTED')
    await w.s1.post(`${c.base}/attempts/${att.id}/submit`, { answers: pick(e.questions, true) })
    expect((await w.s1.get(`${c.base}/attempts/${att.id}`)).statusCode).toBe(200)
    expect((await w.s2.get(`${c.base}/attempts/${att.id}`)).statusCode).toBe(404)
    expect((await w.teacher.get(`${c.base}/attempts/${att.id}`)).statusCode).toBe(200)
    expect((await w.teacher2.get(`${c.base}/attempts/${att.id}`)).statusCode).toBe(403)
    expect((await w.teacher.get(`${c.base}/exams/${e.id}/attempts`)).json().data).toHaveLength(1)
    expect((await w.s2.get(`${c.base}/exams/${e.id}/attempts`)).json().data).toHaveLength(0)
    expect((await w.teacher2.get(`${c.base}/exams/${e.id}/attempts`)).statusCode).toBe(403)
  })

  it('lets only the course instructor or an admin manage exams', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    expect((await w.teacher2.post(`${c.base}/courses/${c.id}/exams`, { title: 'Hijack exam' })).statusCode).toBe(403)
    expect((await w.teacher2.patch(`${c.base}/exams/${e.id}`, { title: 'Hijacked' })).statusCode).toBe(403)
    expect((await w.teacher2.post(`${c.base}/exams/${e.id}/questions`, Q.single)).statusCode).toBe(403)
    expect((await w.s1.post(`${c.base}/courses/${c.id}/exams`, { title: 'Student exam' })).statusCode).toBe(403)
    expect((await w.s1.patch(`${c.base}/questions/${e.questions[0]!.id}`, Q.single)).statusCode).toBe(403)
    expect((await w.admin.patch(`${c.base}/exams/${e.id}`, { title: 'Renamed exam' })).statusCode).toBe(200)
    expect((await w.teacher.del(`${c.base}/questions/${e.questions[0]!.id}`)).statusCode).toBe(204)
  })

  it('isolates tenants', async () => {
    const w = await world()
    const c = await course(w)
    const e = await exam(w, c)
    const att = (await w.s1.post(`${c.base}/exams/${e.id}/attempts`)).json().attempt
    const b = `/institutions/${w.B.id}`
    for (const r of [
      await w.adminB.get(`${b}/exams/${e.id}`), await w.adminB.patch(`${b}/exams/${e.id}`, { title: 'Stolen exam' }), await w.adminB.del(`${b}/exams/${e.id}`),
      await w.adminB.get(`${b}/courses/${c.id}/exams`), await w.adminB.post(`${b}/courses/${c.id}/exams`, { title: 'Cross tenant' }),
      await w.adminB.get(`${b}/exams/${e.id}/attempts`), await w.adminB.patch(`${b}/questions/${e.questions[0]!.id}`, Q.single),
      await w.sB.post(`${b}/exams/${e.id}/attempts`), await w.sB.post(`${b}/attempts/${att.id}/submit`, { answers: {} }), await w.sB.get(`${b}/attempts/${att.id}`),
      await w.sB.get(`${c.base}/exams/${e.id}`),
    ]) expect(r.statusCode).toBe(404)
  })
})

describe('assignments', () => {
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString()
  async function assignment(w: Awaited<ReturnType<typeof world>>, c: { id: string; base: string }, owner: Client = w.teacher, extra: object = {}) {
    const id = (await owner.post(`${c.base}/courses/${c.id}/assignments`, { title: 'Essay', instructions: 'Write 500 words', maxPoints: 50, ...extra })).json().assignment.id as string
    await owner.post(`${c.base}/assignments/${id}/status`, { status: 'published' })
    return id
  }

  it('runs submit, resubmit, grade and lock', async () => {
    const w = await world()
    const c = await course(w)
    const id = await assignment(w, c, w.teacher, { dueAt: tomorrow() })
    expect((await w.s1.post(`${c.base}/assignments/${id}/submission`, {})).statusCode).toBe(400)
    const first = (await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'draft one' })).json()
    expect(first.submission).toMatchObject({ text: 'draft one', status: 'submitted', late: false, grade: null })
    const again = (await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'final', linkUrl: 'https://example.com/doc' })).json()
    expect(again.submission).toMatchObject({ text: 'final', linkUrl: 'https://example.com/doc' })
    const list = (await w.teacher.get(`${c.base}/assignments/${id}/submissions`)).json().data
    expect(list).toHaveLength(1)
    expect((await w.teacher.post(`${c.base}/submissions/${list[0].id}/grade`, { grade: 51 })).json().error.code).toBe('GRADE_TOO_HIGH')
    const graded = (await w.teacher.post(`${c.base}/submissions/${list[0].id}/grade`, { grade: 45, feedback: 'Well done' })).json()
    expect(graded.submission).toMatchObject({ status: 'graded', grade: 45, feedback: 'Well done' })
    expect((await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'sneaky edit' })).json().error.code).toBe('ALREADY_GRADED')
    const mine = (await w.s1.get(`${c.base}/assignments/${id}`)).json()
    expect(mine.submission).toMatchObject({ grade: 45, feedback: 'Well done', text: 'final' })
    expect((await w.s1.get(`${c.base}/courses/${c.id}/assignments`)).json().data[0]).toMatchObject({ mySubmissionStatus: 'graded', myGrade: 45 })
  })

  it('flags late submissions', async () => {
    const w = await world()
    const c = await course(w)
    const id = await assignment(w, c, w.teacher, { dueAt: new Date(Date.now() - 3_600_000).toISOString() })
    expect((await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'late work' })).json().submission.late).toBe(true)
  })

  it('keeps drafts hidden, requires enrolment and keeps work private', async () => {
    const w = await world()
    const c = await course(w)
    const draft = (await w.teacher.post(`${c.base}/courses/${c.id}/assignments`, { title: 'Draft task' })).json().assignment.id
    expect((await w.s1.get(`${c.base}/assignments/${draft}`)).statusCode).toBe(404)
    const id = await assignment(w, c)
    expect((await w.s3.get(`${c.base}/assignments/${id}`)).json().error.code).toBe('NOT_ENROLLED')
    expect((await w.s3.post(`${c.base}/assignments/${id}/submission`, { text: 'x' })).json().error.code).toBe('NOT_ENROLLED')
    await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'mine' })
    expect((await w.s2.get(`${c.base}/assignments/${id}`)).json().submission).toBeNull()
    expect((await w.s2.get(`${c.base}/assignments/${id}/submissions`)).statusCode).toBe(403)
    expect((await w.teacher2.get(`${c.base}/assignments/${id}/submissions`)).statusCode).toBe(403)
    expect((await w.teacher.post(`${c.base}/assignments/${id}/submission`, { text: 'x' })).statusCode).toBe(403)
  })

  it('stops other staff and tenants from grading', async () => {
    const w = await world()
    const c = await course(w)
    const id = await assignment(w, c)
    await w.s1.post(`${c.base}/assignments/${id}/submission`, { text: 'work' })
    const sid = (await w.teacher.get(`${c.base}/assignments/${id}/submissions`)).json().data[0].id
    expect((await w.teacher2.post(`${c.base}/submissions/${sid}/grade`, { grade: 10 })).statusCode).toBe(403)
    expect((await w.s1.post(`${c.base}/submissions/${sid}/grade`, { grade: 50 })).statusCode).toBe(403)
    const b = `/institutions/${w.B.id}`
    expect((await w.adminB.post(`${b}/submissions/${sid}/grade`, { grade: 10 })).statusCode).toBe(404)
    expect((await w.adminB.get(`${b}/assignments/${id}/submissions`)).statusCode).toBe(404)
    expect((await w.adminB.patch(`${b}/assignments/${id}`, { title: 'Stolen task' })).statusCode).toBe(404)
    expect((await w.sB.post(`${b}/assignments/${id}/submission`, { text: 'x' })).statusCode).toBe(404)
    expect((await w.admin.post(`${c.base}/submissions/${sid}/grade`, { grade: 10 })).statusCode).toBe(200)
  })
})

describe('teacher categories', () => {
  it('lets a teacher author only in their own category', async () => {
    const w = await world()
    const c = await course(w) // created by the Science teacher, so it is a Science course
    const art = await createCategory(app, w.A.id, 'Art')
    // The course takes the teacher's category automatically.
    expect((await w.teacher.get(`${c.base}/courses/${c.id}`)).json().course.categoryId).toBe(w.science.id)
    // Moving it to another category is refused, and so is creating a course elsewhere.
    expect((await w.teacher.patch(`${c.base}/courses/${c.id}`, { categoryId: art.id })).statusCode).toBe(403)
    expect((await w.teacher.post(`${c.base}/courses`, { title: 'Painting', categoryId: art.id })).statusCode).toBe(403)
    // An administrator puts the course in Art; now the Science teacher can no longer author in it.
    expect((await w.admin.patch(`${c.base}/courses/${c.id}`, { categoryId: art.id })).statusCode).toBe(200)
    const blocked = await w.teacher.post(`${c.base}/courses/${c.id}/exams`, { title: 'Midterm' })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json().error.code).toBe('CATEGORY_MISMATCH')
    expect((await w.teacher.post(`${c.base}/courses/${c.id}/assignments`, { title: 'Homework', instructions: 'x', maxPoints: 10 })).statusCode).toBe(403)
    // Administrators are never restricted.
    expect((await w.admin.post(`${c.base}/courses/${c.id}/exams`, { title: 'Admin exam' })).statusCode).toBe(201)
  })

  it('shows a teacher or admin without a category nothing until the super admin assigns one', async () => {
    const w = await world()
    const c = await course(w)
    await w.admin.patch(`${c.base}/courses/${c.id}`, { instructorId: (await w.teacher2.get('/auth/me')).json().user.id })
    // teacher2 has no category: every content endpoint is closed, but the dashboard and people pages still work.
    for (const url of [`${c.base}/courses`, `${c.base}/courses/${c.id}`, `${c.base}/courses/${c.id}/exams`, `${c.base}/categories`, `${c.base}/analytics`]) {
      const res = await w.teacher2.get(url)
      expect(res.statusCode, url).toBe(403)
      expect(res.json().error.code).toBe('ROLE_PENDING')
    }
    expect((await w.teacher2.post(`${c.base}/courses/${c.id}/exams`, { title: 'Quiz' })).json().error.code).toBe('ROLE_PENDING')
    expect((await w.teacher2.get(`${c.base}/dashboard`)).statusCode).toBe(200)
    // An administrator without a category is held back the same way.
    const adminNoCat = await createUser(app, 'nocat@a.dev')
    await addMember(app, w.A.id, adminNoCat.id, 'institution_admin', null)
    const nc = await loggedIn(app, 'nocat@a.dev')
    expect((await nc.get(`${c.base}/courses`)).json().error.code).toBe('ROLE_PENDING')
    expect((await nc.get(`${c.base}/members`)).statusCode).toBe(200)
    // Once the super admin assigns a category, the courses appear.
    await createUser(app, 'root@platform.dev', { superAdmin: true })
    const root = await loggedIn(app, 'root@platform.dev')
    expect((await root.patch(`/platform/institutions/${w.A.id}/members/${adminNoCat.id}`, { categoryId: w.science.id })).statusCode).toBe(200)
    expect((await nc.get(`${c.base}/courses`)).statusCode).toBe(200)
    // Students are not affected.
    expect((await w.s1.get(`${c.base}/courses`)).statusCode).toBe(200)
  })

  it('lets only the super admin set a teacher category, and rejects other institutions categories', async () => {
    const w = await world()
    await createUser(app, 'root@platform.dev', { superAdmin: true })
    const root = await loggedIn(app, 'root@platform.dev')
    const art = await createCategory(app, w.A.id, 'Art')
    const foreign = await createCategory(app, w.B.id, 'Business')
    const list = async () => ((await root.get(`/platform/institutions/${w.A.id}/members?role=instructor`)).json().data as { userId: string; email: string; categoryName: string | null }[])
    const t2 = (await list()).find((m) => m.email === 'teacher2@a.dev')!
    expect(t2.categoryName).toBeNull()
    // Institution admins cannot assign categories.
    expect((await w.admin.patch(`/institutions/${w.A.id}/members/${t2.userId}`, { categoryId: art.id })).statusCode).toBe(403)
    expect((await root.patch(`/platform/institutions/${w.A.id}/members/${t2.userId}`, { categoryId: foreign.id })).statusCode).toBe(422)
    expect((await root.patch(`/platform/institutions/${w.A.id}/members/${t2.userId}`, { categoryId: art.id })).statusCode).toBe(200)
    expect((await list()).find((m) => m.email === 'teacher2@a.dev')!.categoryName).toBe('Art')
    // The super admin can also change role and status.
    expect((await root.patch(`/platform/institutions/${w.A.id}/members/${t2.userId}`, { status: 'suspended' })).statusCode).toBe(200)
    expect((await w.admin.get(`/institutions/${w.A.id}/members?role=instructor`)).json().data.find((m: { email: string }) => m.email === 'teacher2@a.dev').categoryName).toBe('Art')
  })
})
