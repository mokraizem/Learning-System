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
  const adminA = await mk('admin-a@t.dev', A, 'institution_admin')
  const teacherA = await mk('teacher-a@t.dev', A, 'instructor')
  const teacher2A = await createUser(app, 'teacher2-a@t.dev')
  await addMember(app, A.id, teacher2A.id, 'instructor', (await createCategory(app, A.id, 'Other')).id)
  await mk('student-a@t.dev', A, 'student')
  const adminB = await mk('admin-b@t.dev', B, 'institution_admin')
  return {
    A, B, adminA, teacherA, teacher2A, adminB,
    admin: await loggedIn(app, 'admin-a@t.dev'),
    teacher: await loggedIn(app, 'teacher-a@t.dev'),
    teacher2: await loggedIn(app, 'teacher2-a@t.dev'),
    student: await loggedIn(app, 'student-a@t.dev'),
    adminOfB: await loggedIn(app, 'admin-b@t.dev'),
  }
}

/** Creates a course with one section and one lesson. */
async function course(c: Client, instId: string, title = 'Intro to Testing') {
  const created = await c.post(`/institutions/${instId}/courses`, { title })
  expect(created.statusCode).toBe(201)
  const id = created.json().course.id as string
  const sec = await c.post(`/institutions/${instId}/courses/${id}/sections`, { title: 'Basics' })
  const sectionId = sec.json().section.id as string
  const lesson = await c.post(`/institutions/${instId}/sections/${sectionId}/lessons`, { title: 'Hello', content: 'Welcome' })
  expect(lesson.statusCode).toBe(201)
  return { id, sectionId, lessonId: lesson.json().lesson.id as string }
}

describe('courses', () => {
  it('lets an admin build and publish a course, and students see only published ones', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const cat = await w.admin.post(`${base}/categories`, { name: 'Science' })
    expect(cat.statusCode).toBe(201)
    const draft = await w.admin.post(`${base}/courses`, { title: 'Physics 101', categoryId: cat.json().category.id })
    const id = draft.json().course.id
    expect(draft.json().course.slug).toBe('physics-101')
    expect(draft.json().course.status).toBe('draft')

    // Empty courses cannot be published.
    expect((await w.admin.post(`${base}/courses/${id}/status`, { status: 'published' })).json().error.code).toBe('COURSE_EMPTY')

    const sec = (await w.admin.post(`${base}/courses/${id}/sections`, { title: 'Motion' })).json().section.id
    await w.admin.post(`${base}/sections/${sec}/lessons`, { title: 'Velocity', content: 'v = d/t' })

    // Draft is invisible to students: not in the list, 404 by id.
    expect((await w.student.get(`${base}/courses`)).json().data).toHaveLength(0)
    expect((await w.student.get(`${base}/courses/${id}`)).statusCode).toBe(404)

    const pub = await w.admin.post(`${base}/courses/${id}/status`, { status: 'published' })
    expect(pub.statusCode).toBe(200)
    expect(pub.json().course.publishedAt).toBeTruthy()

    const list = (await w.student.get(`${base}/courses`)).json()
    expect(list.data).toHaveLength(1)
    expect(list.data[0]).toMatchObject({ title: 'Physics 101', categoryName: 'Science', lessonCount: 1 })
    const detail = (await w.student.get(`${base}/courses/${id}`)).json()
    expect(detail.sections[0].lessons[0].title).toBe('Velocity')
    expect(detail.course.canEdit).toBe(false)
  })

  it('keeps students read-only', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    expect((await w.student.post(`${base}/courses`, { title: 'Nope nope' })).statusCode).toBe(403)
    expect((await w.student.post(`${base}/categories`, { name: 'Nope' })).statusCode).toBe(403)
    const c = await course(w.admin, w.A.id)
    await w.admin.post(`${base}/courses/${c.id}/status`, { status: 'published' })
    expect((await w.student.patch(`${base}/courses/${c.id}`, { title: 'Hacked' })).statusCode).toBe(403)
    expect((await w.student.del(`${base}/lessons/${c.lessonId}`)).statusCode).toBe(403)
  })

  it('lets instructors edit only their own courses and not reassign them', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const mine = await course(w.teacher, w.A.id, 'Teacher Course')
    const adminsCourse = await course(w.admin, w.A.id, 'Admin Course')
    expect((await w.teacher.patch(`${base}/courses/${mine.id}`, { title: 'Renamed course' })).statusCode).toBe(200)
    expect((await w.teacher.patch(`${base}/courses/${adminsCourse.id}`, { title: 'Hijack attempt' })).statusCode).toBe(403)
    expect((await w.teacher.patch(`${base}/lessons/${adminsCourse.lessonId}`, { title: 'Hijack' })).statusCode).toBe(403)
    expect((await w.teacher2.patch(`${base}/courses/${mine.id}`, { title: 'Hijack attempt' })).statusCode).toBe(403)
    expect((await w.teacher.patch(`${base}/courses/${mine.id}`, { instructorId: w.teacher2A.id })).statusCode).toBe(403)
    // Instructors cannot create a course on someone else's behalf.
    const created = await w.teacher.post(`${base}/courses`, { title: 'Sneaky course', instructorId: w.teacher2A.id })
    expect(created.json().course.instructorId).toBe(w.teacherA.id)
    // The admin can reassign, but only to staff of this institution.
    expect((await w.admin.patch(`${base}/courses/${mine.id}`, { instructorId: w.teacher2A.id })).statusCode).toBe(200)
    expect((await w.admin.patch(`${base}/courses/${mine.id}`, { instructorId: w.adminB.id })).json().error.code).toBe('INVALID_INSTRUCTOR')
  })

  it('lets an instructor manage any course in their own category, but no other', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const biz = await createCategory(app, w.A.id, 'Business')
    const t3 = await createUser(app, 'teacher3-a@t.dev')
    await addMember(app, w.A.id, t3.id, 'instructor', biz.id)
    const teacher3 = await loggedIn(app, 'teacher3-a@t.dev')
    const bizCourse = (await w.admin.post(`${base}/courses`, { title: 'Business Course', categoryId: biz.id })).json().course
    const otherCourse = (await w.admin.post(`${base}/courses`, { title: 'Unrelated Course' })).json().course
    expect((await teacher3.patch(`${base}/courses/${bizCourse.id}`, { title: 'Business Course 2' })).statusCode).toBe(200)
    expect((await teacher3.post(`${base}/courses/${bizCourse.id}/sections`, { title: 'Intro' })).statusCode).toBe(201)
    expect((await teacher3.get(`${base}/courses/${bizCourse.id}`)).json().course.canEdit).toBe(true)
    expect((await teacher3.patch(`${base}/courses/${otherCourse.id}`, { title: 'Nope' })).statusCode).toBe(403)
    // Another instructor outside the Business category still cannot touch it.
    expect((await w.teacher2.patch(`${base}/courses/${bizCourse.id}`, { title: 'Nope' })).statusCode).toBe(403)
  })

  it('isolates tenants completely', async () => {
    const w = await world()
    const c = await course(w.admin, w.A.id)
    const cat = (await w.admin.post(`/institutions/${w.A.id}/categories`, { name: 'Private' })).json().category.id
    // B's admin cannot reach A's data through A's path (not a member => 404) …
    expect((await w.adminOfB.get(`/institutions/${w.A.id}/courses`)).statusCode).toBe(404)
    expect((await w.adminOfB.get(`/institutions/${w.A.id}/courses/${c.id}`)).statusCode).toBe(404)
    // … nor through their own path using A's ids.
    const b = `/institutions/${w.B.id}`
    expect((await w.adminOfB.get(`${b}/courses/${c.id}`)).statusCode).toBe(404)
    expect((await w.adminOfB.patch(`${b}/courses/${c.id}`, { title: 'Stolen course' })).statusCode).toBe(404)
    expect((await w.adminOfB.del(`${b}/courses/${c.id}`)).statusCode).toBe(404)
    expect((await w.adminOfB.patch(`${b}/sections/${c.sectionId}`, { title: 'x' })).statusCode).toBe(404)
    expect((await w.adminOfB.patch(`${b}/lessons/${c.lessonId}`, { title: 'x' })).statusCode).toBe(404)
    expect((await w.adminOfB.post(`${b}/courses/${c.id}/sections`, { title: 'x' })).statusCode).toBe(404)
    expect((await w.adminOfB.patch(`${b}/categories/${cat}`, { name: 'Stolen' })).statusCode).toBe(404)
    expect((await w.adminOfB.del(`${b}/categories/${cat}`)).statusCode).toBe(404)
    // A category from another tenant cannot be attached to a course.
    const res = await w.adminOfB.post(`${b}/courses`, { title: 'Cross tenant', categoryId: cat })
    expect(res.json().error.code).toBe('INVALID_CATEGORY')
    expect((await w.adminOfB.get(`${b}/courses`)).json().data).toHaveLength(0)
    expect((await w.adminOfB.get(`${b}/categories`)).json().data).toHaveLength(1) // only B's own default category, never A's
  })

  it('validates input, slugs and lesson rules', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    expect((await w.admin.post(`${base}/courses`, { title: 'ab' })).statusCode).toBe(400)
    const one = await w.admin.post(`${base}/courses`, { title: 'Same Title' })
    const two = await w.admin.post(`${base}/courses`, { title: 'Same Title' })
    expect(two.statusCode).toBe(201)
    expect(two.json().course.slug).not.toBe(one.json().course.slug)
    const sec = (await w.admin.post(`${base}/courses/${one.json().course.id}/sections`, { title: 'S' })).json().section.id
    expect((await w.admin.post(`${base}/sections/${sec}/lessons`, { title: 'Vid', type: 'video' })).json().error.code).toBe('URL_REQUIRED')
    expect((await w.admin.post(`${base}/sections/${sec}/lessons`, { title: 'Vid', type: 'video', url: 'not a url' })).statusCode).toBe(400)
    expect((await w.admin.post(`${base}/sections/${sec}/lessons`, { title: 'Vid', type: 'video', url: 'https://example.com/v' })).statusCode).toBe(201)
    expect((await w.admin.post(`${base}/categories`, { name: 'Dup' })).statusCode).toBe(201)
    expect((await w.admin.post(`${base}/categories`, { name: 'Dup' })).json().error.code).toBe('CATEGORY_EXISTS')
  })

  it('reorders sections and lessons and rejects incomplete orderings', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await course(w.admin, w.A.id)
    const s2 = (await w.admin.post(`${base}/courses/${c.id}/sections`, { title: 'Second' })).json().section.id
    expect((await w.admin.post(`${base}/courses/${c.id}/sections/reorder`, { ids: [s2] })).json().error.code).toBe('INVALID_ORDER')
    expect((await w.admin.post(`${base}/courses/${c.id}/sections/reorder`, { ids: [s2, c.sectionId] })).statusCode).toBe(204)
    const detail = (await w.admin.get(`${base}/courses/${c.id}`)).json()
    expect(detail.sections.map((s: { title: string }) => s.title)).toEqual(['Second', 'Basics'])
    const l2 = (await w.admin.post(`${base}/sections/${c.sectionId}/lessons`, { title: 'Two' })).json().lesson.id
    await w.admin.post(`${base}/sections/${c.sectionId}/lessons/reorder`, { ids: [l2, c.lessonId] })
    const after = (await w.admin.get(`${base}/courses/${c.id}`)).json()
    expect(after.sections[1].lessons.map((l: { title: string }) => l.title)).toEqual(['Two', 'Hello'])
  })

  it('protects published courses from deletion and emptying', async () => {
    const w = await world()
    const base = `/institutions/${w.A.id}`
    const c = await course(w.admin, w.A.id)
    await w.admin.post(`${base}/courses/${c.id}/status`, { status: 'published' })
    expect((await w.admin.del(`${base}/lessons/${c.lessonId}`)).json().error.code).toBe('COURSE_EMPTY')
    expect((await w.admin.del(`${base}/courses/${c.id}`)).json().error.code).toBe('COURSE_PUBLISHED')
    await w.admin.post(`${base}/courses/${c.id}/status`, { status: 'archived' })
    expect((await w.student.get(`${base}/courses/${c.id}`)).statusCode).toBe(404)
    expect((await w.admin.del(`${base}/courses/${c.id}`)).statusCode).toBe(204)
    expect((await w.admin.get(`${base}/courses/${c.id}`)).statusCode).toBe(404)
  })

  it('requires a CSRF token for writes', async () => {
    const w = await world()
    const res = await w.admin.post(`/institutions/${w.A.id}/courses`, { title: 'No csrf here' }, { csrf: false })
    expect(res.statusCode).toBe(403)
  })
})
