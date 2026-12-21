import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DB, type Database } from '../src/database/database.module.js'
import { courses } from '../src/database/schema/index.js'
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
    A, science, base: `/institutions/${A.id}`,
    admin: await loggedIn(app, 'admin@a.dev'), teacher: await loggedIn(app, 'teacher@a.dev'), teacher2: await loggedIn(app, 'teacher2@a.dev'),
    s1: await loggedIn(app, 's1@a.dev'), s2: await loggedIn(app, 's2@a.dev'), adminB: await loggedIn(app, 'admin@b.dev'),
  }
}
type W = Awaited<ReturnType<typeof world>>

/** Course with one lesson. s1 and s2 enrolled. Returns ids. */
async function course(w: W) {
  const id = (await w.teacher.post(`${w.base}/courses`, { title: 'Physics 101' })).json().course.id as string
  const sec = (await w.teacher.post(`${w.base}/courses/${id}/sections`, { title: 'S' })).json().section.id
  const lesson = (await w.teacher.post(`${w.base}/sections/${sec}/lessons`, { title: 'L', content: 'x' })).json().lesson?.id as string | undefined
  await w.teacher.post(`${w.base}/courses/${id}/status`, { status: 'published' })
  await w.s1.post(`${w.base}/courses/${id}/enroll`)
  await w.s2.post(`${w.base}/courses/${id}/enroll`)
  const detail = (await w.s1.get(`${w.base}/courses/${id}`)).json()
  return { id, lessonId: lesson ?? (detail.sections[0].lessons[0].id as string) }
}

async function passableExam(w: W, courseId: string) {
  const eid = (await w.teacher.post(`${w.base}/courses/${courseId}/exams`, { title: 'Final', passScore: 50, maxAttempts: 3 })).json().exam.id as string
  const q = (await w.teacher.post(`${w.base}/exams/${eid}/questions`, { type: 'true_false', prompt: 'Is water wet?', points: 1, options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] })).json().questions[0]
  await w.teacher.post(`${w.base}/exams/${eid}/status`, { status: 'published' })
  const take = async (student: W['s1'], right: boolean) => {
    const att = (await student.post(`${w.base}/exams/${eid}/attempts`)).json().attempt
    const opt = q.options.find((o: { isCorrect: boolean }) => o.isCorrect === right) ?? q.options[0]
    return student.post(`${w.base}/attempts/${att.id}/submit`, { answers: { [q.id]: [q.options.find((o: { text: string }) => o.text === (right ? 'True' : 'False')).id ?? opt.id] } })
  }
  return { take }
}

describe('certificates', () => {
  it('is refused until every lesson is done, then issued once with a code', async () => {
    const w = await world()
    const c = await course(w)
    const early = await w.s1.post(`${w.base}/courses/${c.id}/certificate`)
    expect(early.statusCode).toBe(422)
    expect(early.json().error.code).toBe('NOT_ELIGIBLE')
    expect((await w.s1.get(`${w.base}/courses/${c.id}/certificate`)).json().eligibility.missing).toContain('Complete every lesson')

    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    const first = await w.s1.post(`${w.base}/courses/${c.id}/certificate`)
    expect(first.statusCode).toBe(200)
    const cert = first.json().certificate
    expect(cert.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(cert.courseTitle).toBe('Physics 101')
    expect(cert.institutionName).toBe('Alpha Academy')
    expect((await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).json().certificate.id).toBe(cert.id) // idempotent
    expect((await w.s1.get(`${w.base}/my/certificates`)).json().data).toHaveLength(1)
    expect((await w.s2.get(`${w.base}/my/certificates`)).json().data).toHaveLength(0)
  })

  it('also needs a pass in every published exam', async () => {
    const w = await world()
    const c = await course(w)
    const ex = await passableExam(w, c.id)
    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    expect((await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).json().error.message).toContain('Final')
    await ex.take(w.s1, false) // fails
    expect((await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).statusCode).toBe(422)
    await ex.take(w.s1, true) // passes
    expect((await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).statusCode).toBe(200)
  })

  it('can be verified by anyone with the code, and shows revocation', async () => {
    const w = await world()
    const c = await course(w)
    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    const cert = (await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).json().certificate
    const anon = await app.inject({ method: 'GET', url: `/api/v1/certificates/verify/${cert.code.toLowerCase()}` })
    expect(anon.statusCode).toBe(200)
    expect(anon.json()).toMatchObject({ valid: true, recipientName: expect.any(String), courseTitle: 'Physics 101', institutionName: 'Alpha Academy' })
    expect(JSON.stringify(anon.json())).not.toContain('@')
    expect((await app.inject({ method: 'GET', url: '/api/v1/certificates/verify/AAAA-BBBB-CCCC' })).statusCode).toBe(404)

    expect((await w.teacher.post(`${w.base}/certificates/${cert.id}/revoke`, { reason: 'Cheating' })).statusCode).toBe(403) // admin only
    expect((await w.admin.post(`${w.base}/certificates/${cert.id}/revoke`, { reason: 'Cheating' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: `/api/v1/certificates/verify/${cert.code}` })).json()).toMatchObject({ valid: false })
    await w.admin.post(`${w.base}/certificates/${cert.id}/reinstate`)
    expect((await app.inject({ method: 'GET', url: `/api/v1/certificates/verify/${cert.code}` })).json().valid).toBe(true)
  })

  it('keeps the certificate if the course is later deleted or renamed', async () => {
    const w = await world()
    const c = await course(w)
    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    const cert = (await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).json().certificate
    await app.get<Database>(DB).update(courses).set({ title: 'Renamed' }).where(eq(courses.id, c.id))
    expect((await w.s1.get(`${w.base}/certificates/${cert.id}`)).json().certificate.courseTitle).toBe('Physics 101')
    await app.get<Database>(DB).delete(courses).where(eq(courses.id, c.id))
    expect((await app.inject({ method: 'GET', url: `/api/v1/certificates/verify/${cert.code}` })).json().valid).toBe(true)
  })

  it('limits who can see which certificate', async () => {
    const w = await world()
    const c = await course(w)
    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    const cert = (await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).json().certificate
    const url = `${w.base}/certificates/${cert.id}`
    expect((await w.s1.get(url)).statusCode).toBe(200)
    expect((await w.s2.get(url)).statusCode).toBe(404) // another student
    expect((await w.teacher.get(url)).statusCode).toBe(200) // its instructor
    expect((await w.teacher2.get(url)).statusCode).toBe(403) // a different instructor
    expect((await w.admin.get(url)).statusCode).toBe(200)
    expect((await w.adminB.get(url)).statusCode).toBe(404) // other institution
    expect((await w.teacher.get(`${w.base}/courses/${c.id}/certificates`)).json().data).toHaveLength(1)
    expect((await w.teacher2.get(`${w.base}/courses/${c.id}/certificates`)).statusCode).toBe(403)
    expect((await w.s1.get(`${w.base}/courses/${c.id}/certificates`)).statusCode).toBe(403)
  })

  it('does not issue to someone who dropped the course', async () => {
    const w = await world()
    const c = await course(w)
    await w.s1.post(`${w.base}/lessons/${c.lessonId}/complete`)
    await w.s1.del(`${w.base}/courses/${c.id}/enroll`)
    expect((await w.s1.post(`${w.base}/courses/${c.id}/certificate`)).statusCode).toBe(422)
  })
})
