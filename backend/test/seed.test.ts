import { randomBytes } from 'node:crypto'
import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { loadEnv } from '../src/config/env.js'
import { DB, type Database } from '../src/database/database.module.js'
import { assertSeedAllowed, demoAccounts, seedDemoData } from '../src/database/seed.js'
import { courses, institutionUser, users } from '../src/database/schema/index.js'
import { Client, resetState, startApp } from './helpers.js'

let app: NestFastifyApplication
const secret = () => randomBytes(12).toString('hex')
const seedVars = {
  SEED_SUPER_ADMIN_EMAIL: 'root@seed.test', SEED_SUPER_ADMIN_PASSWORD: secret(),
  SEED_ADMIN_EMAIL: 'admin@seed.test', SEED_ADMIN_PASSWORD: secret(),
  SEED_STUDENT_EMAIL: 'student@seed.test', SEED_STUDENT_PASSWORD: secret(),
}
const env = (vars: Record<string, string> = seedVars) => loadEnv({ ...process.env, NODE_ENV: 'development', ...vars } as NodeJS.ProcessEnv)

beforeAll(async () => {
  app = await startApp()
})
afterAll(async () => {
  await app.close()
})
beforeEach(async () => {
  await resetState(app)
})

describe('demo seeder', () => {
  it('is idempotent and creates hashed credentials only', async () => {
    await seedDemoData(process.env.DATABASE_URL!, env())
    await seedDemoData(process.env.DATABASE_URL!, env())
    const db = app.get<Database>(DB)
    const rows = await db.select().from(users)
    expect(rows).toHaveLength(demoAccounts(env()).length)
    for (const r of rows) {
      expect(r.passwordHash).toMatch(/^scrypt\$/)
      expect(demoAccounts(env()).map((a) => a.password)).not.toContain(r.passwordHash)
      expect(r.isDemo).toBe(true)
    }
    const [{ n } = { n: 0 }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from institution_user`).then((r) => r.rows)
    expect(n).toBe(2)
  })

  it('keeps the super admin platform-level and puts the others in the demo institution', async () => {
    await seedDemoData(process.env.DATABASE_URL!, env())
    const db = app.get<Database>(DB)
    const [root] = await db.select().from(users).where(eq(users.email, 'root@seed.test'))
    expect(root!.isSuperAdmin).toBe(true)
    expect(await db.select().from(institutionUser).where(eq(institutionUser.userId, root!.id))).toHaveLength(0)
    const [admin] = await db.select().from(users).where(eq(users.email, 'admin@seed.test'))
    expect(admin!.isSuperAdmin).toBe(false)
  })

  it('lets each demo account sign in with its role', async () => {
    await seedDemoData(process.env.DATABASE_URL!, env())
    const expected: Record<string, string | null> = {
      'root@seed.test': null,
      'admin@seed.test': 'institution_admin',
      'student@seed.test': 'student',
    }
    for (const a of demoAccounts(env())) {
      const res = await new Client(app).post('/auth/login', { email: a.email, password: a.password })
      expect(res.statusCode, a.email).toBe(200)
      const me = res.json()
      expect(me.memberships[0]?.role ?? null).toBe(expected[a.email])
      expect(me.user.isSuperAdmin).toBe(a.email === 'root@seed.test')
    }
  })

  it('creates no accounts when no sign-in details are configured, but still adds the catalogue', async () => {
    const blank = Object.fromEntries(Object.keys(seedVars).map((k) => [k, '']))
    await seedDemoData(process.env.DATABASE_URL!, env(blank))
    const db = app.get<Database>(DB)
    expect(await db.select().from(users)).toHaveLength(0)
    expect(await db.select().from(courses)).toHaveLength(3)
  })

  it('refuses to run in production unless explicitly enabled', () => {
    expect(() => assertSeedAllowed({ NODE_ENV: 'production', SEED_DEMO_DATA: false })).toThrow(/production/)
    expect(() => assertSeedAllowed({ NODE_ENV: 'production', SEED_DEMO_DATA: true })).not.toThrow()
    expect(() => assertSeedAllowed({ NODE_ENV: 'development', SEED_DEMO_DATA: false })).not.toThrow()
  })

  it('seeds a sample catalogue once and hides the draft from students', async () => {
    await seedDemoData(process.env.DATABASE_URL!, env())
    await seedDemoData(process.env.DATABASE_URL!, env())
    const db = app.get<Database>(DB)
    expect(await db.select().from(courses)).toHaveLength(3)
    const student = await new Client(app).login(seedVars.SEED_STUDENT_EMAIL, seedVars.SEED_STUDENT_PASSWORD)
    const inst = (await student.get('/auth/me')).json().memberships[0].institutionId
    const list = (await student.get(`/institutions/${inst}/courses`)).json()
    expect(list.data.map((c: { title: string }) => c.title).sort()).toEqual(['Project Management Essentials', 'Web Development Fundamentals'])
    const mine = (await student.get(`/institutions/${inst}/my/enrollments`)).json().data
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ title: 'Web Development Fundamentals', percent: 50 })
    const courseId = mine[0].courseId
    expect((await student.get(`/institutions/${inst}/courses/${courseId}/exams`)).json().data[0]).toMatchObject({ title: 'Web basics quiz', questionCount: 3 })
    expect((await student.get(`/institutions/${inst}/courses/${courseId}/assignments`)).json().data).toHaveLength(1)
  })
})
