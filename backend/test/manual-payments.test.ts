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
const palpay = { method: 'palpay', details: { senderPhone: '0599123456', transactionId: 'PP-998877' } }

describe('payment by PalPay or bank transfer', () => {
  it('offers PalPay on the default number, and only the super admin can change the details', async () => {
    const w = await world()
    const m = (await w.admin.get(`${w.base}/billing`)).json().payments.manual.methods
    expect(m.map((x: { code: string }) => x.code)).toEqual(['palpay'])
    expect(m[0].instructions).toContain('0593661876')
    expect(m[0].fields.map((f: { name: string }) => f.name)).toEqual(['senderPhone', 'transactionId'])
    expect((await w.admin.put('/platform/billing/settings', { palpayNumber: '0590000000', bankDetails: '' })).statusCode).toBe(403)
    expect((await w.root.put('/platform/billing/settings', { palpayNumber: '0590000000', bankDetails: 'Bank of Palestine, IBAN PS00 0000' })).statusCode).toBe(200)
    const after = (await w.admin.get(`${w.base}/billing`)).json().payments.manual.methods
    expect(after.map((x: { code: string }) => x.code)).toEqual(['palpay', 'bank'])
    expect(after[0].instructions).toContain('0590000000')
    expect((await w.root.put('/platform/billing/settings', { palpayNumber: 'abc', bankDetails: '' })).statusCode).toBe(400)
  })

  it('requires every detail of the chosen method', async () => {
    const w = await world()
    await w.root.put('/platform/billing/settings', { palpayNumber: '0593661876', bankDetails: 'Bank of Palestine, IBAN PS00 0000' })
    const id = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json().checkoutInvoiceId as string
    const url = `${w.base}/billing/invoices/${id}/manual-payment`
    expect((await w.admin.post(url, { method: 'palpay', details: { senderPhone: '0599123456' } })).statusCode).toBe(422)
    expect((await w.admin.post(url, { method: 'palpay', details: { senderPhone: 'not a number', transactionId: 'PP-1234' } })).statusCode).toBe(422)
    expect((await w.admin.post(url, { method: 'bank', details: { senderName: 'Ali', transactionId: 'T-1234' } })).statusCode).toBe(422) // bank name missing
    const ok = await w.admin.post(url, { method: 'bank', details: { senderName: 'Ali Hassan', bankName: 'Bank of Palestine', transactionId: 'T-1234' } })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().invoices[0]).toMatchObject({ paymentReference: 'T-1234' })
    expect(ok.json().invoices[0].paymentNote).toContain('Bank of Palestine')
  })

  it('keeps the old plan until the super admin confirms the transfer', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.plan.code).toBe('free')
    const id = up.checkoutInvoiceId as string
    expect((await w.teacher.post(`${w.base}/billing/invoices/${id}/manual-payment`, palpay)).statusCode).toBe(403)
    const sub = await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, { ...palpay, note: 'paid today' })
    expect(sub.statusCode).toBe(200)
    expect(sub.json().invoices[0]).toMatchObject({ status: 'open', paymentReference: 'PP-998877' })
    expect(sub.json().invoices[0].paymentNote).toContain('0599123456')
    expect(sub.json().plan.code).toBe('free')
    expect((await w.root.get('/platform/billing')).json().awaitingReview).toBe(1)
    expect((await w.root.post(`/platform/billing/invoices/${id}/reject-payment`)).statusCode).toBe(200)
    expect((await w.root.get('/platform/billing')).json().awaitingReview).toBe(0)
    await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, palpay)
    expect((await w.root.post(`/platform/billing/invoices/${id}/pay`)).statusCode).toBe(200)
    const after = (await w.admin.get(`${w.base}/billing`)).json()
    expect(after.plan.code).toBe('pro')
    expect(after.invoices[0]).toMatchObject({ status: 'paid', paymentMethod: 'manual' })
    expect((await w.admin.post(`${w.base}/billing/invoices/${id}/manual-payment`, palpay)).statusCode).toBe(409)
  })

  it('refuses a transfer report when no method is set up', async () => {
    const w = await world()
    await w.root.put('/platform/billing/settings', { palpayNumber: '', bankDetails: '' })
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.plan.code).toBe('pro') // nothing to pay with: the plan switches on at once and the invoice is settled by hand
    expect((await w.admin.post(`${w.base}/billing/invoices/${up.invoices[0].id}/manual-payment`, palpay)).statusCode).toBe(409)
  })
})
