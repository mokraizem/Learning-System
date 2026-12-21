import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addMember, createCategory, createInstitution, createUser, loggedIn, resetState, startApp } from './helpers.js'

let app: NestFastifyApplication
beforeAll(async () => { app = await startApp() })
afterAll(async () => { await app.close() })
beforeEach(async () => { await resetState(app) })

async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  const B = await createInstitution(app, 'Beta College')
  const science = await createCategory(app, A.id, 'Science')
  const mk = async (email: string, inst: { id: string }, role: 'institution_admin' | 'instructor' | 'student', categoryId?: string) => addMember(app, inst.id, (await createUser(app, email)).id, role, categoryId)
  await mk('admin@a.dev', A, 'institution_admin')
  await mk('teacher@a.dev', A, 'instructor', science.id)
  await mk('teacher2@a.dev', A, 'instructor')
  await mk('s1@a.dev', A, 'student')
  await mk('s2@a.dev', A, 'student')
  await mk('admin@b.dev', B, 'institution_admin')
  return {
    A, base: `/institutions/${A.id}`,
    admin: await loggedIn(app, 'admin@a.dev'), teacher: await loggedIn(app, 'teacher@a.dev'), teacher2: await loggedIn(app, 'teacher2@a.dev'),
    s1: await loggedIn(app, 's1@a.dev'), s2: await loggedIn(app, 's2@a.dev'), adminB: await loggedIn(app, 'admin@b.dev'),
  }
}
type W = Awaited<ReturnType<typeof world>>

async function twoLessonCourse(w: W, teacher: W['teacher'], title: string) {
  const id = (await teacher.post(`${w.base}/courses`, { title })).json().course.id as string
  const sec = (await teacher.post(`${w.base}/courses/${id}/sections`, { title: 'S' })).json().section.id
  await teacher.post(`${w.base}/sections/${sec}/lessons`, { title: 'Lesson one', content: 'x' })
  await teacher.post(`${w.base}/sections/${sec}/lessons`, { title: 'Lesson two', content: 'y' })
  await teacher.post(`${w.base}/courses/${id}/status`, { status: 'published' })
  const detail = (await teacher.get(`${w.base}/courses/${id}`)).json()
  return { id, lessons: detail.sections[0].lessons.map((l: { id: string }) => l.id) as string[] }
}

async function addExam(w: W, teacher: W['teacher'], courseId: string) {
  const eid = (await teacher.post(`${w.base}/courses/${courseId}/exams`, { title: 'Final', passScore: 50, maxAttempts: 3 })).json().exam.id as string
  const q = (await teacher.post(`${w.base}/exams/${eid}/questions`, { type: 'true_false', prompt: 'Is water wet?', points: 1, options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] })).json().questions[0]
  await teacher.post(`${w.base}/exams/${eid}/status`, { status: 'published' })
  return async (student: W['s1'], right: boolean) => {
    const att = (await student.post(`${w.base}/exams/${eid}/attempts`)).json().attempt
    const opt = q.options.find((o: { text: string }) => o.text === (right ? 'True' : 'False'))
    await student.post(`${w.base}/attempts/${att.id}/submit`, { answers: { [q.id]: [opt.id] } })
  }
}

describe('analytics', () => {
  it('reports enrolment, progress, completion and exam results per course', async () => {
    const w = await world()
    const c = await twoLessonCourse(w, w.teacher, 'Physics 101')
    const take = await addExam(w, w.teacher, c.id)
    await w.s1.post(`${w.base}/courses/${c.id}/enroll`)
    await w.s2.post(`${w.base}/courses/${c.id}/enroll`)
    for (const l of c.lessons) await w.s1.post(`${w.base}/lessons/${l}/complete`) // s1: 100% and completed
    await w.s2.post(`${w.base}/lessons/${c.lessons[0]}/complete`) // s2: 50%
    await take(w.s1, true) // 100
    await take(w.s2, false) // 0
    await w.s1.post(`${w.base}/courses/${c.id}/certificate`)

    const a = (await w.admin.get(`${w.base}/analytics?days=7`)).json()
    expect(a.scope).toBe('institution')
    expect(a.totals).toMatchObject({
      courses: 1, publishedCourses: 1, learners: 2, enrollments: 2, completions: 1, completionRate: 50,
      examAttempts: 2, averageExamScore: 50, examPassRate: 50, certificates: 1,
    })
    expect(a.courses).toHaveLength(1)
    expect(a.courses[0]).toMatchObject({ title: 'Physics 101', enrolled: 2, completed: 1, completionRate: 50, averageProgress: 75, examAttempts: 2, averageExamScore: 50, certificates: 1 })
    expect(a.exams[0]).toMatchObject({ title: 'Final', attempts: 2, students: 2, averageScore: 50, passRate: 50 })
    expect(a.timeline).toHaveLength(7)
    const today = a.timeline.at(-1)
    expect(today).toMatchObject({ enrollments: 2, lessons: 3, exams: 2 })
    expect(a.quietLearners).toEqual([]) // everyone enrolled today
  })

  it('shows an instructor only their own courses', async () => {
    const w = await world()
    const mine = await twoLessonCourse(w, w.teacher, 'Mine')
    const theirs = await twoLessonCourse(w, w.teacher2, 'Theirs')
    await w.s1.post(`${w.base}/courses/${mine.id}/enroll`)
    await w.s1.post(`${w.base}/courses/${theirs.id}/enroll`)
    await w.s2.post(`${w.base}/courses/${theirs.id}/enroll`)
    const t1 = (await w.teacher.get(`${w.base}/analytics`)).json()
    expect(t1.scope).toBe('own_courses')
    expect(t1.courses.map((x: { title: string }) => x.title)).toEqual(['Mine'])
    expect(t1.totals).toMatchObject({ courses: 1, learners: 1, enrollments: 1 })
    expect((await w.teacher2.get(`${w.base}/analytics`)).json().totals).toMatchObject({ courses: 1, learners: 2, enrollments: 2 })
    expect((await w.admin.get(`${w.base}/analytics`)).json().totals).toMatchObject({ courses: 2, learners: 2, enrollments: 3 })
  })

  it('is closed to students and other institutions, and validates the range', async () => {
    const w = await world()
    expect((await w.s1.get(`${w.base}/analytics`)).statusCode).toBe(403)
    expect((await w.adminB.get(`${w.base}/analytics`)).statusCode).toBe(404)
    expect((await w.admin.get(`${w.base}/analytics?days=5`)).statusCode).toBe(400)
    expect((await w.adminB.get(`/institutions/${(await createInstitution(app, 'Zeta')).id}/analytics`)).statusCode).toBeGreaterThanOrEqual(403)
    const empty = (await w.admin.get(`${w.base}/analytics`)).json()
    expect(empty.totals).toMatchObject({ courses: 0, learners: 0, completionRate: null, averageExamScore: null, examPassRate: null })
    expect(empty.timeline).toHaveLength(30)
  })
})

describe('platform analytics', () => {
  it('gives super admins totals across institutions, and nobody else', async () => {
    const w = await world()
    await createUser(app, 'root@platform.dev', { superAdmin: true })
    const root = await loggedIn(app, 'root@platform.dev')
    const c = await twoLessonCourse(w, w.teacher, 'Physics 101')
    await w.s1.post(`${w.base}/courses/${c.id}/enroll`)
    for (const l of c.lessons) await w.s1.post(`${w.base}/lessons/${l}/complete`)
    const a = (await root.get('/platform/analytics?days=7')).json()
    expect(a.totals).toMatchObject({ institutions: 2, courses: 1, enrollments: 1, completions: 1, completionRate: 100, activeLearners: 1 })
    expect(a.timeline).toHaveLength(7)
    expect(a.timeline.at(-1)).toMatchObject({ enrollments: 1, lessons: 2 })
    expect(a.institutions.map((i: { name: string }) => i.name).sort()).toEqual(['Alpha Academy', 'Beta College'])
    expect(a.institutions.find((i: { name: string }) => i.name === 'Alpha Academy')).toMatchObject({ plan: 'Free', students: 2, courses: 1, enrollments: 1, completionRate: 100 })
    expect(a.topCourses[0]).toMatchObject({ title: 'Physics 101', institutionName: 'Alpha Academy', enrolled: 1 })
    expect((await w.admin.get('/platform/analytics')).statusCode).toBe(403)
    expect((await w.s1.get('/platform/analytics')).statusCode).toBe(403)
    expect((await root.get('/platform/analytics?days=3')).statusCode).toBe(400)
  })
})
