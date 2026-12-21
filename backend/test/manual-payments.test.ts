import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addMember, createInstitution, createUser, loggedIn, resetState, startApp } from './helpers.js'

let app: NestFastifyApplication
beforeAll(async () => { app = await startApp() })
afterAll(async () => { await app.close() })
beforeEach(async () => { await resetState(app) })

async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  await addMember(app, A.id, (await createUser(app, 'admin@a.dev')).id, 'institution_admin')
  await addMember(app, A.id, (await createUser(app, 'teacher@a.dev')).id, 'instructor')
  await createUser(app, 'root@platform.dev', { superAdmin: true })
  return { A, base: `/institutions/${A.id}`, admin: await loggedIn(app, 'admin@a.dev'), teacher: await loggedIn(app, 'teacher@a.dev'), root: await loggedIn(app, 'root@platform.dev') }
}

describe('payment by transfer', () => {
  it('is off until the super admin writes payment instructions, and only they can write them', async () => {
    const w = await world()
    expect((await w.admin.get(`${w.base}/billing`)).json().payments.manual).toBeNull()
    expect((await w.admin.put('/platform/billing/settings', { paymentInstructions: 'x' })).statusCode).toBe(403)
    expect((await w.root.put('/platform/billing/settings', { paymentInstructions: 'Bank of Palestine, IBAN PS00 0000' })).statusCode).toBe(200)
    expect((await w.admin.get(`${w.base}/billing`)).json().payments.manual).toEqual({ instructions: 'Bank of Palestine, IBAN PS00 0000' })
  })

  it('keeps the old plan until the super admin confirms the transfer', async () => {
    const w = await world()
    await w.root.put('/platform/billing/settings', { paymentInstructions: 'Jawwal Pay 059 000 0000' })
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.plan.code).toBe('free')
    const id = up.checkoutInvoiceId as string
    expect((await w.teacher.post(`${w.base}/billing/invoices/${id}/manual-payment`, { method: 'Bank', reference: 'REF123' })).statusCode).toBe(403)
    const sub = await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, { method: 'Bank of Palestine', reference: 'TX-998877', note: 'paid today' })
    expect(sub.statusCode).toBe(200)
    expect(sub.json().invoices[0]).toMatchObject({ status: 'open', paymentReference: 'TX-998877' })
    expect(sub.json().plan.code).toBe('free')

    const listed = (await w.root.get('/platform/billing')).json()
    expect(listed.awaitingReview).toBe(1)
    // Rejecting clears the proof and keeps the invoice open.
    expect((await w.root.post(`/platform/billing/invoices/${id}/reject-payment`)).statusCode).toBe(200)
    expect((await w.root.get('/platform/billing')).json().awaitingReview).toBe(0)
    await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, { method: 'Jawwal Pay', reference: 'JP-1234' })
    // Confirming activates the plan.
    expect((await w.root.post(`/platform/billing/invoices/${id}/pay`)).statusCode).toBe(200)
    const after = (await w.admin.get(`${w.base}/billing`)).json()
    expect(after.plan.code).toBe('pro')
    expect(after.invoices[0]).toMatchObject({ status: 'paid', paymentMethod: 'manual' })
    expect((await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, { method: 'Bank', reference: 'AGAIN1' })).statusCode).toBe(409)
  })

  it('refuses a transfer report when payment by transfer is off', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.plan.code).toBe('pro') // old behaviour: no online or manual payment set up
    expect((await w.admin.post(`${w.base}/billing/invoices/${up.invoices[0].id}/manual-payment`, { method: 'Bank', reference: 'REF123' })).statusCode).toBe(409)
  })
})
