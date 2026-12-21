import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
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
  const mk = async (email: string, inst: { id: string }, role: 'institution_admin' | 'instructor' | 'student') => {
    const u = await createUser(app, email)
    await addMember(app, inst.id, u.id, role)
    return u
  }
  await mk('admin@a.dev', A, 'institution_admin')
  await mk('teacher@a.dev', A, 'instructor')
  const t2 = await createUser(app, 'teacher2@a.dev')
  await addMember(app, A.id, t2.id, 'instructor', (await createCategory(app, A.id, 'Other')).id)
  const s1 = await mk('s1@a.dev', A, 'student')
  await mk('s2@a.dev', A, 'student')
  await mk('admin@b.dev', B, 'institution_admin')
  const sB = await mk('s@b.dev', B, 'student')
  const w = {
    A, B, s1, sB,
    admin: await loggedIn(app, 'admin@a.dev'),
    teacher: await loggedIn(app, 'teacher@a.dev'),
    teacher2: await loggedIn(app, 'teacher2@a.dev'),
    student: await loggedIn(app, 's1@a.dev'),
    student2: await loggedIn(app, 's2@a.dev'),
    adminB: await loggedIn(app, 'admin@b.dev'),
    studentB: await loggedIn(app, 's@b.dev'),
  }
  return w
}

/** A published course taught by the instructor with two lessons. */
async function published(c: Client, instId: string, publish = true) {
  const base = `/institutions/${instId}`
  const id = (await c.post(`${base}/courses`, { title: 'Learn Things' })).json().course.id as string
  const sec = (await c.post(`${base}/courses/${id}/sections`, { title: 'One' })).json().section.id as string
  const l1 = (await c.post(`${base}/sections/${sec}/lessons`, { title: 'L1', content: 'secret one' })).json().lesson.id as string
  const l2 = (await c.post(`${base}/sections/${sec}/lessons`, { title: 'L2', content: 'secret two' })).json().lesson.id as string
  if (publish) await c.post(`${base}/courses/${id}/status`, { status: 'published' })
  return { id, l1, l2 }
}

describe('enrollment and progress', () => {
  it('hides lesson content until a student enrols', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    const before = (await w.student.get(`${base}/courses/${c.id}`)).json()
    expect(before.sections[0].lessons[0]).toMatchObject({ title: 'L1', content: '', url: null, locked: true })
    expect(JSON.stringify(before)).not.toContain('secret')
    expect((await w.student.post(`${base}/courses/${c.id}/enroll`)).json()).toMatchObject({ enrolled: true, percent: 0, totalLessons: 2 })
    const after = (await w.student.get(`${base}/courses/${c.id}`)).json()
    expect(after.sections[0].lessons[0]).toMatchObject({ content: 'secret one', locked: false })
    // Staff always see content.
    expect((await w.teacher.get(`${base}/courses/${c.id}`)).json().sections[0].lessons[0].content).toBe('secret one')
  })

  it('tracks progress, completes the enrollment and reopens it on undo', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    await w.student.post(`${base}/courses/${c.id}/enroll`)
    expect((await w.student.post(`${base}/lessons/${c.l1}/complete`)).json()).toMatchObject({ percent: 50, status: 'active', completedLessonIds: [c.l1] })
    // Completing twice is harmless.
    expect((await w.student.post(`${base}/lessons/${c.l1}/complete`)).json().percent).toBe(50)
    expect((await w.student.post(`${base}/lessons/${c.l2}/complete`)).json()).toMatchObject({ percent: 100, status: 'completed' })
    const mine = (await w.student.get(`${base}/my/enrollments`)).json().data
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ title: 'Learn Things', percent: 100, status: 'completed' })
    expect((await w.student.del(`${base}/lessons/${c.l2}/complete`)).json()).toMatchObject({ percent: 50, status: 'active' })
  })

  it('refuses progress without enrolment, and for drafts', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    expect((await w.student.post(`${base}/lessons/${c.l1}/complete`)).json().error.code).toBe('NOT_ENROLLED')
    const draft = await published(w.teacher, w.A.id, false)
    expect((await w.student.post(`${base}/courses/${draft.id}/enroll`)).statusCode).toBe(404)
    // Dropping removes access again and keeps no stale progress visible.
    await w.student.post(`${base}/courses/${c.id}/enroll`)
    await w.student.post(`${base}/lessons/${c.l1}/complete`)
    expect((await w.student.del(`${base}/courses/${c.id}/enroll`)).statusCode).toBe(204)
    expect((await w.student.get(`${base}/courses/${c.id}/progress`)).json()).toMatchObject({ enrolled: false, percent: 0, completedLessonIds: [] })
    expect((await w.student.get(`${base}/my/enrollments`)).json().data).toHaveLength(0)
    expect((await w.student.get(`${base}/courses/${c.id}`)).json().sections[0].lessons[0].locked).toBe(true)
    // Re-enrolling restores earlier progress.
    expect((await w.student.post(`${base}/courses/${c.id}/enroll`)).json().percent).toBe(50)
  })

  it('does not enrol twice', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    await Promise.all([w.student.post(`${base}/courses/${c.id}/enroll`), w.student.post(`${base}/courses/${c.id}/enroll`)])
    await w.student.post(`${base}/courses/${c.id}/enroll`)
    const roster = (await w.admin.get(`${base}/courses/${c.id}/enrollments`)).json()
    expect(roster.data).toHaveLength(1)
  })

  it('shows rosters only to admins and the course instructor', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    await w.student.post(`${base}/courses/${c.id}/enroll`)
    await w.student.post(`${base}/lessons/${c.l1}/complete`)
    const roster = (await w.teacher.get(`${base}/courses/${c.id}/enrollments`)).json().data
    expect(roster).toEqual([expect.objectContaining({ email: 's1@a.dev', percent: 50 })])
    expect((await w.admin.get(`${base}/courses/${c.id}/enrollments`)).statusCode).toBe(200)
    expect((await w.teacher2.get(`${base}/courses/${c.id}/enrollments`)).statusCode).toBe(403)
    expect((await w.student2.get(`${base}/courses/${c.id}/enrollments`)).statusCode).toBe(403)
  })

  it('lets the instructor enrol students of this institution only', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    expect((await w.teacher.post(`${base}/courses/${c.id}/enrollments`, { userId: w.s1.id })).statusCode).toBe(200)
    expect((await w.teacher.post(`${base}/courses/${c.id}/enrollments`, { userId: w.sB.id })).json().error.code).toBe('INVALID_STUDENT')
    expect((await w.teacher2.post(`${base}/courses/${c.id}/enrollments`, { userId: w.s1.id })).statusCode).toBe(403)
    expect((await w.student.get(`${base}/courses/${c.id}/progress`)).json().enrolled).toBe(true)
  })

  it('isolates tenants and keeps staff out of student-only routes', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await published(w.teacher, w.A.id)
    await w.student.post(`${base}/courses/${c.id}/enroll`)
    // Another institution's users get 404 through A's path and through their own.
    expect((await w.studentB.post(`${base}/courses/${c.id}/enroll`)).statusCode).toBe(404)
    const b = `/institutions/${w.B.id}`
    expect((await w.studentB.post(`${b}/courses/${c.id}/enroll`)).statusCode).toBe(404)
    expect((await w.studentB.post(`${b}/lessons/${c.l1}/complete`)).statusCode).toBe(404)
    expect((await w.studentB.get(`${b}/courses/${c.id}/progress`)).statusCode).toBe(404)
    expect((await w.adminB.get(`${b}/courses/${c.id}/enrollments`)).statusCode).toBe(404)
    expect((await w.studentB.get(`${b}/my/enrollments`)).json().data).toHaveLength(0)
    // Staff are not students.
    expect((await w.admin.post(`${base}/courses/${c.id}/enroll`)).statusCode).toBe(403)
    expect((await w.teacher.get(`${base}/my/enrollments`)).statusCode).toBe(403)
    // A student cannot read another student's progress.
    expect((await w.student2.get(`${base}/courses/${c.id}/progress`)).json().enrolled).toBe(false)
  })
})
