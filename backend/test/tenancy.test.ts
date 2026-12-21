import { readFileSync } from 'node:fs'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { tenantKey } from '../src/common/tenant-cache.js'
import { DB, type Database } from '../src/database/database.module.js'
import { institutionUser, invitations } from '../src/database/schema/index.js'
import { addMember, Client, createInstitution, createUser, loggedIn, resetState, startApp, tokenFromMail } from './helpers.js'

let app: NestFastifyApplication
const db = () => app.get<Database>(DB)

beforeAll(async () => {
  app = await startApp()
})
afterAll(async () => {
  await app.close()
})
beforeEach(async () => {
  await resetState(app)
})

/** Two institutions with their own admins/students, an instructor in A, and a platform super admin. */
async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  const B = await createInstitution(app, 'Beta College')
  const superAdmin = await createUser(app, 'root@platform.test', { superAdmin: true })
  const adminA = await createUser(app, 'admin-a@test.dev')
  const instructorA = await createUser(app, 'instructor-a@test.dev')
  const studentA = await createUser(app, 'student-a@test.dev')
  const adminB = await createUser(app, 'admin-b@test.dev')
  const studentB = await createUser(app, 'student-b@test.dev')
  await addMember(app, A.id, adminA.id, 'institution_admin')
  await addMember(app, A.id, instructorA.id, 'instructor')
  await addMember(app, A.id, studentA.id, 'student')
  await addMember(app, B.id, adminB.id, 'institution_admin')
  await addMember(app, B.id, studentB.id, 'student')
  return { A, B, superAdmin, adminA, instructorA, studentA, adminB, studentB }
}

describe('cross-tenant isolation', () => {
  it("an institution admin cannot read another institution's data", async () => {
    const w = await world()
    const c = await loggedIn(app, 'admin-a@test.dev')
    for (const path of [`/institutions/${w.B.id}`, `/institutions/${w.B.id}/members`, `/institutions/${w.B.id}/dashboard`, `/institutions/${w.B.id}/invitations`]) {
      const res = await c.get(path)
      expect(res.statusCode, path).toBe(404)
      expect(res.body).not.toContain('student-b@test.dev')
    }
    const own = await c.get(`/institutions/${w.A.id}/members`)
    expect(own.statusCode).toBe(200)
    const emails = own.json().data.map((m: { email: string }) => m.email)
    expect(emails).toContain('student-a@test.dev')
    expect(emails).not.toContain('student-b@test.dev')
  })

  it("an institution admin cannot modify another institution's members", async () => {
    const w = await world()
    const c = await loggedIn(app, 'admin-a@test.dev')
    expect((await c.patch(`/institutions/${w.B.id}/members/${w.studentB.id}`, { status: 'suspended' })).statusCode).toBe(404)
    // ...nor reach a B member by putting their id under A's URL
    expect((await c.patch(`/institutions/${w.A.id}/members/${w.studentB.id}`, { status: 'suspended' })).statusCode).toBe(404)
    expect((await c.patch(`/institutions/${w.B.id}`, { name: 'Hacked' })).statusCode).toBe(404)
    const [row] = await db().select().from(institutionUser).where(and(eq(institutionUser.institutionId, w.B.id), eq(institutionUser.userId, w.studentB.id)))
    expect(row!.status).toBe('active')
  })

  it("cannot invite into, or revoke invitations of, another institution", async () => {
    const w = await world()
    const adminB = await loggedIn(app, 'admin-b@test.dev')
    const created = await adminB.post(`/institutions/${w.B.id}/invitations`, { email: 'new@test.dev', role: 'student' })
    expect(created.statusCode).toBe(201)
    const invId = created.json().invitation.id

    const adminA = await loggedIn(app, 'admin-a@test.dev')
    expect((await adminA.post(`/institutions/${w.B.id}/invitations`, { email: 'x@test.dev', role: 'student' })).statusCode).toBe(404)
    // A's own URL with B's invitation id must not reveal or revoke it.
    expect((await adminA.del(`/institutions/${w.A.id}/invitations/${invId}`)).statusCode).toBe(404)
    const [inv] = await db().select().from(invitations).where(eq(invitations.id, invId))
    expect(inv!.revokedAt).toBeNull()
  })

  it('does not leak whether an institution exists (unknown and foreign ids look identical)', async () => {
    const w = await world()
    const c = await loggedIn(app, 'student-a@test.dev')
    const foreign = await c.get(`/institutions/${w.B.id}/dashboard`)
    const unknown = await c.get('/institutions/00000000-0000-4000-8000-000000000000/dashboard')
    const malformed = await c.get('/institutions/not-a-uuid/dashboard')
    expect([foreign.statusCode, unknown.statusCode, malformed.statusCode]).toEqual([404, 404, 404])
    expect(foreign.json()).toEqual(unknown.json())
  })

  it('a super admin is platform-level, not a member of any institution', async () => {
    const w = await world()
    const c = await loggedIn(app, 'root@platform.test')
    expect((await c.get(`/institutions/${w.A.id}/dashboard`)).statusCode).toBe(404)
    expect((await c.get('/platform/institutions')).statusCode).toBe(200)
  })
})

describe('super admins are hidden from institution staff', () => {
  it('does not list, edit, add or count a super admin who is a member', async () => {
    const w = await world()
    await addMember(app, w.A.id, w.superAdmin.id, 'instructor')
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const list = await admin.get(`/institutions/${w.A.id}/members`)
    expect(list.body).not.toContain('root@platform.test')
    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.superAdmin.id}`, { status: 'suspended' })).statusCode).toBe(404)
    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.superAdmin.id}`, { role: 'student' })).statusCode).toBe(404)
    const dash = (await admin.get(`/institutions/${w.A.id}/dashboard`)).json()
    expect(dash.counts.instructors).toBe(1)
    // The super admin still sees and manages them from the platform pages.
    const root = await loggedIn(app, 'root@platform.test')
    expect((await root.get(`/platform/institutions/${w.A.id}/members`)).body).toContain('root@platform.test')
    expect((await root.patch(`/platform/institutions/${w.A.id}/members/${w.superAdmin.id}`, { status: 'suspended' })).statusCode).toBe(200)
  })
  it('refuses to add a super admin account to an institution as an institution admin', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    expect((await admin.post(`/institutions/${w.A.id}/members`, { email: 'root@platform.test', role: 'student' })).statusCode).toBe(403)
  })
})

describe('role-based access inside an institution', () => {
  it('students and instructors cannot use admin endpoints', async () => {
    const w = await world()
    for (const email of ['student-a@test.dev', 'instructor-a@test.dev']) {
      const c = await loggedIn(app, email)
      expect((await c.get(`/institutions/${w.A.id}/members`)).statusCode, email).toBe(403)
      expect((await c.post(`/institutions/${w.A.id}/invitations`, { email: 'x@test.dev', role: 'student' })).statusCode).toBe(403)
      expect((await c.patch(`/institutions/${w.A.id}/members/${w.studentA.id}`, { role: 'institution_admin' })).statusCode).toBe(403)
      expect((await c.patch(`/institutions/${w.A.id}`, { name: 'Renamed' })).statusCode).toBe(403)
      expect((await c.get(`/institutions/${w.A.id}/dashboard`)).statusCode).toBe(200)
    }
  })

  it('a student cannot promote themselves', async () => {
    const w = await world()
    const c = await loggedIn(app, 'student-a@test.dev')
    expect((await c.patch(`/institutions/${w.A.id}/members/${w.studentA.id}`, { role: 'institution_admin' })).statusCode).toBe(403)
    const [row] = await db().select().from(institutionUser).where(eq(institutionUser.userId, w.studentA.id))
    expect(row!.role).toBe('student')
  })

  it('institution administrators cannot access platform administration', async () => {
    await world()
    const c = await loggedIn(app, 'admin-a@test.dev')
    for (const path of ['/platform/dashboard', '/platform/institutions', '/platform/users', '/platform/audit-logs']) {
      expect((await c.get(path)).statusCode, path).toBe(403)
    }
    expect((await c.post('/platform/institutions', { name: 'Mine', adminEmail: 'me@test.dev' })).statusCode).toBe(403)
  })

  it('a user can hold different roles in different institutions', async () => {
    const w = await world()
    const m = await createUser(app, 'multi@test.dev')
    await addMember(app, w.A.id, m.id, 'institution_admin')
    await addMember(app, w.B.id, m.id, 'instructor')
    const c = await loggedIn(app, 'multi@test.dev')
    expect((await c.get(`/institutions/${w.A.id}/members`)).statusCode).toBe(200)
    expect((await c.get(`/institutions/${w.B.id}/members`)).statusCode).toBe(403)
    const me = (await c.get('/auth/me')).json()
    expect(Object.fromEntries(me.memberships.map((x: { name: string; role: string }) => [x.name, x.role]))).toEqual({
      'Alpha Academy': 'institution_admin',
      'Beta College': 'instructor',
    })
  })
})

describe('suspension', () => {
  it('a suspended institution cannot use tenant features until reactivated', async () => {
    const w = await world()
    const root = await loggedIn(app, 'root@platform.test')
    expect((await root.post(`/platform/institutions/${w.A.id}/suspend`)).statusCode).toBe(200)

    for (const email of ['admin-a@test.dev', 'student-a@test.dev']) {
      const res = await (await loggedIn(app, email)).get(`/institutions/${w.A.id}/dashboard`)
      expect(res.statusCode, email).toBe(403)
      expect(res.json().error.code).toBe('INSTITUTION_SUSPENDED')
    }
    // other institutions are unaffected
    expect((await (await loggedIn(app, 'admin-b@test.dev')).get(`/institutions/${w.B.id}/dashboard`)).statusCode).toBe(200)

    expect((await root.post(`/platform/institutions/${w.A.id}/reactivate`)).statusCode).toBe(200)
    expect((await (await loggedIn(app, 'admin-a@test.dev')).get(`/institutions/${w.A.id}/dashboard`)).statusCode).toBe(200)
  })

  it('a suspended membership is blocked, and the change takes effect immediately', async () => {
    const w = await world()
    const student = await loggedIn(app, 'student-a@test.dev')
    expect((await student.get(`/institutions/${w.A.id}/dashboard`)).statusCode).toBe(200)
    const admin = await loggedIn(app, 'admin-a@test.dev')
    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.studentA.id}`, { status: 'suspended' })).statusCode).toBe(200)
    const res = await student.get(`/institutions/${w.A.id}/dashboard`)
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('MEMBERSHIP_SUSPENDED')
  })

  it('suspending a user account ends their sessions and blocks sign-in; admins cannot suspend themselves', async () => {
    const w = await world()
    const student = await loggedIn(app, 'student-a@test.dev')
    const root = await loggedIn(app, 'root@platform.test')
    expect((await root.patch(`/platform/users/${w.studentA.id}/status`, { status: 'suspended' })).statusCode).toBe(200)
    expect((await student.get('/auth/me')).statusCode).toBe(401)
    expect((await new Client(app).post('/auth/login', { email: 'student-a@test.dev', password: 'password-1234' })).statusCode).toBe(403)
    expect((await root.patch(`/platform/users/${w.superAdmin.id}/status`, { status: 'suspended' })).statusCode).toBe(409)
  })
})

describe('memberships', () => {
  it('keeps at least one active administrator', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const demote = await admin.patch(`/institutions/${w.A.id}/members/${w.adminA.id}`, { role: 'student' })
    expect(demote.statusCode).toBe(409)
    expect(demote.json().error.code).toBe('LAST_ADMIN')
    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.adminA.id}`, { status: 'suspended' })).statusCode).toBe(409)

    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.instructorA.id}`, { role: 'institution_admin' })).statusCode).toBe(200)
    expect((await admin.patch(`/institutions/${w.A.id}/members/${w.adminA.id}`, { role: 'student' })).statusCode).toBe(200)
  })

  it('filters and paginates members', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const res = await admin.get(`/institutions/${w.A.id}/members?role=student&pageSize=1`)
    expect(res.json().meta).toEqual({ page: 1, pageSize: 1, total: 1 })
    expect(res.json().data[0].email).toBe('student-a@test.dev')
    expect((await admin.get(`/institutions/${w.A.id}/members?pageSize=1000`)).statusCode).toBe(400)
  })

  it('the dashboard reflects membership changes immediately despite caching', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    expect((await admin.get(`/institutions/${w.A.id}/dashboard`)).json().counts.students).toBe(1)
    await admin.patch(`/institutions/${w.A.id}/members/${w.studentA.id}`, { status: 'suspended' })
    expect((await admin.get(`/institutions/${w.A.id}/dashboard`)).json().counts.students).toBe(0)
  })

  it('namespaces cache keys by institution', () => {
    expect(tenantKey('inst-1', 'dashboard')).toBe('t:inst-1:dashboard')
    expect(tenantKey('inst-1', 'dashboard')).not.toBe(tenantKey('inst-2', 'dashboard'))
  })
})

describe('invitations', () => {
  it('invites by email and lets only the invited address accept, once', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    expect((await admin.post(`/institutions/${w.A.id}/invitations`, { email: 'New.Person@test.dev', role: 'instructor' })).statusCode).toBe(201)
    expect((await admin.post(`/institutions/${w.A.id}/invitations`, { email: 'new.person@test.dev', role: 'student' })).json().error.code).toBe('ALREADY_INVITED')
    expect((await admin.post(`/institutions/${w.A.id}/invitations`, { email: 'student-a@test.dev', role: 'student' })).json().error.code).toBe('ALREADY_MEMBER')
    const token = tokenFromMail(app, 'new.person@test.dev')

    const preview = await new Client(app).get(`/invitations/preview?token=${token}`)
    expect(preview.json()).toEqual({ institutionName: 'Alpha Academy', role: 'instructor', email: 'new.person@test.dev' })

    // someone else with a valid account cannot use the link
    const intruder = await loggedIn(app, 'student-b@test.dev')
    expect((await intruder.post('/invitations/accept', { token })).json().error.code).toBe('INVITATION_EMAIL_MISMATCH')

    const invitee = new Client(app)
    await invitee.post('/auth/register', { name: 'New Person', email: 'new.person@test.dev', password: 'long-enough-pw' })
    expect((await invitee.post('/invitations/accept', { token })).statusCode).toBe(200)
    expect((await invitee.get(`/institutions/${w.A.id}/dashboard`)).json().role).toBe('instructor')
    expect((await invitee.get('/auth/me')).json().user.emailVerified).toBe(true)
    expect((await invitee.post('/invitations/accept', { token })).statusCode).toBe(404)
  })

  it('an admin can revoke a pending invitation', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const inv = (await admin.post(`/institutions/${w.A.id}/invitations`, { email: 'later@test.dev', role: 'student' })).json().invitation
    expect((await admin.del(`/institutions/${w.A.id}/invitations/${inv.id}`)).statusCode).toBe(204)
    expect((await admin.get(`/institutions/${w.A.id}/invitations`)).json().data).toHaveLength(0)
    expect((await new Client(app).get(`/invitations/preview?token=${tokenFromMail(app, 'later@test.dev')}`)).statusCode).toBe(404)
  })
})

describe('platform administration', () => {
  it('a super admin creates an institution and invites its first administrator', async () => {
    await world()
    const root = await loggedIn(app, 'root@platform.test')
    const res = await root.post('/platform/institutions', { name: 'Gamma Institute', adminEmail: 'first-admin@test.dev' })
    expect(res.statusCode).toBe(201)
    expect(res.json().institution).toMatchObject({ name: 'Gamma Institute', slug: 'gamma-institute', status: 'active' })
    expect(tokenFromMail(app, 'first-admin@test.dev')).toBeTruthy()

    const same = await root.post('/platform/institutions', { name: 'Gamma Institute', adminEmail: 'other@test.dev' })
    expect(same.statusCode).toBe(201)
    expect(same.json().institution.slug).not.toBe('gamma-institute')
    expect((await root.post('/platform/institutions', { name: 'Explicit', slug: 'gamma-institute', adminEmail: 'o2@test.dev' })).json().error.code).toBe('SLUG_TAKEN')
  })

  it('makes an existing account the administrator of a new institution right away', async () => {
    const w = await world()
    const root = await loggedIn(app, 'root@platform.test')
    const res = await root.post('/platform/institutions', { name: 'Delta Hall', adminEmail: 'Admin-A@test.dev' })
    expect(res.statusCode).toBe(201)
    expect(res.json().adminAdded).toBe(true)
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const me = (await admin.get('/auth/me')).json()
    expect(me.memberships.map((m: { name: string; role: string }) => `${m.name}:${m.role}`)).toContain('Delta Hall:institution_admin')
    expect(me.memberships.some((m: { institutionId: string }) => m.institutionId === w.A.id)).toBe(true)
    expect((await admin.get(`/institutions/${res.json().institution.id}/members`)).statusCode).toBe(200)
  })

  it('reports platform statistics, lists institutions and records an audit trail', async () => {
    await world()
    const root = await loggedIn(app, 'root@platform.test')
    const dash = (await root.get('/platform/dashboard')).json()
    expect(dash.institutions).toEqual({ total: 2, active: 2, suspended: 0 })
    expect(dash.people).toMatchObject({ users: 6, students: 2, instructors: 1 })
    expect(dash.signupsLast14Days).toHaveLength(14)

    const list = (await root.get('/platform/institutions?search=alpha')).json()
    expect(list.data).toHaveLength(1)
    expect(list.data[0]).toMatchObject({ name: 'Alpha Academy', students: 1, instructors: 1, admins: 1 })

    await root.post(`/platform/institutions/${list.data[0].id}/suspend`)
    const logs = (await root.get('/platform/audit-logs')).json().data.map((l: { action: string }) => l.action)
    expect(logs).toContain('institution.suspended')
    expect(logs).toContain('auth.login')
  })
})

describe('adding members directly', () => {
  it('lets an admin add an existing account, create a new one, or invite', async () => {
    const w = await world()
    const admin = await loggedIn(app, 'admin-a@test.dev')
    const base = `/institutions/${w.A.id}/members`
    // Existing account (a student of B) joins A immediately as an instructor.
    const added = await admin.post(base, { email: 'student-b@test.dev', role: 'instructor' })
    expect(added.statusCode).toBe(201)
    expect(added.json().mode).toBe('added')
    expect((await admin.post(base, { email: 'student-b@test.dev', role: 'student' })).statusCode).toBe(409)
    // Unknown email with a name and password creates a working account.
    const created = await admin.post(base, { email: 'new.teacher@test.dev', role: 'instructor', name: 'New Teacher', password: 'a-long-password-1' })
    expect(created.json().mode).toBe('created')
    const fresh = await new Client(app).login('new.teacher@test.dev', 'a-long-password-1')
    expect((await fresh.get('/auth/me')).json().memberships).toHaveLength(1)
    // Unknown email without credentials falls back to an invitation.
    expect((await admin.post(base, { email: 'later@test.dev', role: 'student' })).json().mode).toBe('invited')
    // Another institution's admin cannot add people to A.
    const adminB = await loggedIn(app, 'admin-b@test.dev')
    expect((await adminB.post(base, { email: 'x@test.dev', role: 'student' })).statusCode).toBe(404)
    // Instructors and students cannot add anybody.
    expect((await (await loggedIn(app, 'student-a@test.dev')).post(base, { email: 'y@test.dev', role: 'student' })).statusCode).toBe(403)
  })

  it('lets the super admin add anyone to any institution', async () => {
    const w = await world()
    const root = await loggedIn(app, 'root@platform.test')
    const res = await root.post(`/platform/institutions/${w.B.id}/members`, { email: 'student-a@test.dev', role: 'instructor' })
    expect(res.statusCode).toBe(201)
    expect(res.json().mode).toBe('added')
    const [row] = await db().select().from(institutionUser).where(and(eq(institutionUser.institutionId, w.B.id), eq(institutionUser.userId, w.studentA.id)))
    expect(row?.role).toBe('instructor')
    expect((await root.get(`/platform/institutions/${w.B.id}/members`)).json().data.length).toBeGreaterThanOrEqual(3)
    expect((await (await loggedIn(app, 'admin-a@test.dev')).post(`/platform/institutions/${w.B.id}/members`, { email: 'z@test.dev', role: 'student' })).statusCode).toBe(403)
  })
})

describe('standard categories', () => {
  it('gives new institutions the university faculties, and the migration backfills existing ones', async () => {
    const root = await (async () => { await createUser(app, 'root2@platform.test', { superAdmin: true }); return loggedIn(app, 'root2@platform.test') })()
    const created = (await root.post('/platform/institutions', { name: 'Fresh College', adminEmail: 'nobody@fresh.test' })).json().institution
    const list = (await root.get(`/platform/institutions/${created.id}/categories`)).json().data as { name: string }[]
    expect(list).toHaveLength(12)
    expect(list.map((c) => c.name)).toContain('Information Technology (كلية تكنولوجيا المعلومات)')
    // An institution created before the migration has none; running the migration SQL adds them, and twice is harmless.
    const old = await createInstitution(app, 'Old School')
    expect((await root.get(`/platform/institutions/${old.id}/categories`)).json().data).toHaveLength(0)
    const sqlText = readFileSync(new URL('../drizzle/0008_iug_categories.sql', import.meta.url), 'utf8')
    await db().execute(sql.raw(sqlText))
    await db().execute(sql.raw(sqlText))
    expect((await root.get(`/platform/institutions/${old.id}/categories`)).json().data).toHaveLength(12)
  })
})
