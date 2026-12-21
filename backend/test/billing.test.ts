import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DB, type Database } from '../src/database/database.module.js'
import { plans } from '../src/database/schema/index.js'
import { addMember, createInstitution, createUser, loggedIn, resetState, startApp } from './helpers.js'

let app: NestFastifyApplication
beforeAll(async () => { app = await startApp() })
afterAll(async () => { await app.close() })
beforeEach(async () => { await resetState(app) })

async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  const B = await createInstitution(app, 'Beta College')
  const mk = async (email: string, inst: { id: string }, role: 'institution_admin' | 'instructor' | 'student') => addMember(app, inst.id, (await createUser(app, email)).id, role)
  await mk('admin@a.dev', A, 'institution_admin')
  await mk('teacher@a.dev', A, 'instructor')
  await mk('s1@a.dev', A, 'student')
  await mk('admin@b.dev', B, 'institution_admin')
  await createUser(app, 'root@platform.dev', { superAdmin: true })
  // These tests cover the immediate-activation mode, which applies when no payment method is set up.
  await (await loggedIn(app, 'root@platform.dev')).put('/platform/billing/settings', { palpayNumber: '', bankDetails: '' })
  return {
    A, B, base: `/institutions/${A.id}`,
    admin: await loggedIn(app, 'admin@a.dev'), teacher: await loggedIn(app, 'teacher@a.dev'), s1: await loggedIn(app, 's1@a.dev'),
    adminB: await loggedIn(app, 'admin@b.dev'), root: await loggedIn(app, 'root@platform.dev'),
  }
}

describe('billing', () => {
  it('starts on the free plan with usage, and only administrators can see it', async () => {
    const w = await world()
    const o = (await w.admin.get(`${w.base}/billing`)).json()
    expect(o.plan).toMatchObject({ code: 'free', priceCents: 0 })
    expect(o.usage).toEqual({ students: 1, courses: 0 })
    expect(o.plans.map((p: { code: string }) => p.code)).toEqual(['free', 'pro', 'enterprise'])
    expect(o.invoices).toEqual([])
    expect((await w.teacher.get(`${w.base}/billing`)).statusCode).toBe(403)
    expect((await w.s1.get(`${w.base}/billing`)).statusCode).toBe(403)
    expect((await w.adminB.get(`${w.base}/billing`)).statusCode).toBe(404) // other institution
  })

  it('blocks new courses at the plan limit and unblocks after an upgrade', async () => {
    const w = await world()
    for (let i = 1; i <= 5; i++) expect((await w.admin.post(`${w.base}/courses`, { title: `Course ${i}` })).statusCode).toBe(201)
    const blocked = await w.admin.post(`${w.base}/courses`, { title: 'Course 6' })
    expect(blocked.statusCode).toBe(402)
    expect(blocked.json().error.code).toBe('PLAN_LIMIT')
    expect((await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).statusCode).toBe(200)
    expect((await w.admin.post(`${w.base}/courses`, { title: 'Course 6' })).statusCode).toBe(201)
  })

  it('counts pending invitations against the student limit', async () => {
    const w = await world()
    await app.get<Database>(DB).update(plans).set({ maxStudents: 2 }).where(eq(plans.code, 'free'))
    try {
      expect((await w.admin.post(`${w.base}/invitations`, { email: 'new1@a.dev', role: 'student' })).statusCode).toBe(201)
      const over = await w.admin.post(`${w.base}/invitations`, { email: 'new2@a.dev', role: 'student' })
      expect(over.statusCode).toBe(402)
      expect((await w.admin.post(`${w.base}/invitations`, { email: 'teach@a.dev', role: 'instructor' })).statusCode).toBe(201) // teachers are not limited
    } finally {
      await app.get<Database>(DB).update(plans).set({ maxStudents: 25 }).where(eq(plans.code, 'free'))
    }
  })

  it('upgrading issues an open invoice; the platform marks it paid; downgrading is refused over the limit', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.plan.code).toBe('pro')
    expect(up.invoices).toHaveLength(1)
    expect(up.invoices[0]).toMatchObject({ status: 'open', amountCents: 4900, currency: 'usd' })
    expect(up.invoices[0].number).toMatch(/^INV-\d{6}-[0-9A-F]{6}$/)
    expect((await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json().error.code).toBe('SAME_PLAN')
    expect((await w.admin.post(`${w.base}/billing/plan`, { planCode: 'nope' })).statusCode).toBe(404)

    const plat = (await w.root.get('/platform/billing')).json()
    expect(plat.summary).toMatchObject({ monthlyRecurringCents: 4900, openCents: 4900, collectedCents: 0 })
    expect(plat.summary.byPlan).toEqual([{ code: 'free', name: 'Free', count: 1 }, { code: 'pro', name: 'Pro', count: 1 }, { code: 'enterprise', name: 'Enterprise', count: 0 }])
    const id = plat.invoices[0].id
    expect((await w.admin.post(`/platform/billing/invoices/${id}/pay`)).statusCode).toBe(403) // institution admins cannot
    expect((await w.root.post(`/platform/billing/invoices/${id}/pay`)).json().invoice.status).toBe('paid')
    expect((await w.root.post(`/platform/billing/invoices/${id}/void`)).json().error.code).toBe('INVOICE_CLOSED')
    expect((await w.root.get('/platform/billing')).json().summary).toMatchObject({ openCents: 0, collectedCents: 4900 })

    // Back to free: allowed when usage fits, and no invoice.
    const down = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'free' })).json()
    expect(down.plan.code).toBe('free')
    expect(down.invoices).toHaveLength(1)
    await app.get<Database>(DB).update(plans).set({ maxCourses: 1 }).where(eq(plans.code, 'free'))
    try {
      await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })
      await w.admin.post(`${w.base}/courses`, { title: 'Course A' })
      await w.admin.post(`${w.base}/courses`, { title: 'Course B' })
      const refused = await w.admin.post(`${w.base}/billing/plan`, { planCode: 'free' })
      expect(refused.statusCode).toBe(409)
      expect(refused.json().error.code).toBe('PLAN_LIMIT')
    } finally {
      await app.get<Database>(DB).update(plans).set({ maxCourses: 5 }).where(eq(plans.code, 'free'))
    }
  })

  it('keeps each institution’s invoices to itself', async () => {
    const w = await world()
    await w.admin.post(`${w.base}/billing/plan`, { planCode: 'enterprise' })
    expect((await w.adminB.get(`/institutions/${w.B.id}/billing`)).json().invoices).toEqual([])
    expect((await w.admin.get(`${w.base}/billing`)).json().invoices).toHaveLength(1)
  })
})
