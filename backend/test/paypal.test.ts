import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { addMember, createInstitution, createUser, loggedIn, resetState, startApp } from './helpers.js'

// PayPal is mocked at the network edge: nothing here talks to paypal.com.
const calls: { url: string; method: string; body: string }[] = []
let captureAmount = '49.00'
let captureStatus = 'COMPLETED'
let orderSeq = 0
const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
  const u = String(url)
  calls.push({ url: u, method: init?.method ?? 'GET', body: String(init?.body ?? '') })
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (u.endsWith('/v1/oauth2/token')) return json(200, { access_token: 'tok', expires_in: 3600 })
  if (u.endsWith('/v2/checkout/orders') && init?.method === 'POST') {
    orderSeq++
    return json(201, { id: `ORDER${orderSeq}ABCDE`, status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'payer-action', href: `https://www.sandbox.paypal.com/checkoutnow?token=ORDER${orderSeq}ABCDE` }] })
  }
  const cap = /\/v2\/checkout\/orders\/([^/]+)\/capture$/.exec(u)
  if (cap) {
    const order = JSON.parse(calls.filter((c) => c.url.endsWith('/v2/checkout/orders')).at(-1)!.body)
    return json(201, { id: cap[1], status: 'COMPLETED', purchase_units: [{ custom_id: order.purchase_units[0].custom_id, payments: { captures: [{ id: `CAP-${cap[1]}`, status: captureStatus, amount: { value: captureAmount, currency_code: 'USD' } }] } }] })
  }
  return json(404, {})
})

let app: NestFastifyApplication
beforeAll(async () => {
  process.env.PAYPAL_CLIENT_ID = 'test-client'
  process.env.PAYPAL_CLIENT_SECRET = 'test-secret'
  process.env.PAYPAL_MODE = 'sandbox'
  vi.stubGlobal('fetch', fakeFetch)
  app = await startApp()
})
afterAll(async () => {
  await app.close()
  vi.unstubAllGlobals()
  delete process.env.PAYPAL_CLIENT_ID
  delete process.env.PAYPAL_CLIENT_SECRET
  delete process.env.PAYPAL_MODE
})
beforeEach(async () => {
  await resetState(app)
  calls.length = 0
  captureAmount = '49.00'
  captureStatus = 'COMPLETED'
})

async function world() {
  const A = await createInstitution(app, 'Alpha Academy')
  const B = await createInstitution(app, 'Beta College')
  await addMember(app, A.id, (await createUser(app, 'admin@a.dev')).id, 'institution_admin')
  await addMember(app, B.id, (await createUser(app, 'admin@b.dev')).id, 'institution_admin')
  await addMember(app, A.id, (await createUser(app, 's1@a.dev')).id, 'student')
  return { A, base: `/institutions/${A.id}`, admin: await loggedIn(app, 'admin@a.dev'), adminB: await loggedIn(app, 'admin@b.dev'), s1: await loggedIn(app, 's1@a.dev') }
}

describe('paypal payments', () => {
  it('keeps the old plan until PayPal confirms payment, then activates the new one', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    expect(up.payments).toMatchObject({ paypal: true, mode: 'sandbox', manual: null })
    expect(up.plan.code).toBe('free') // not switched yet
    expect(up.invoices[0]).toMatchObject({ status: 'open', amountCents: 4900, planCode: 'pro' })

    const order = (await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/order`)).json()
    expect(order.approveUrl).toContain('paypal.com/checkoutnow')
    // The server, not the browser, decides the amount.
    const sent = JSON.parse(calls.find((c) => c.url.endsWith('/v2/checkout/orders'))!.body)
    expect(sent.purchase_units[0].amount).toEqual({ currency_code: 'USD', value: '49.00' })
    expect(sent.payment_source.paypal.experience_context.return_url).toContain(`/i/${w.A.id}/billing?paypal=return`)

    const done = (await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/capture`, { orderId: order.orderId })).json()
    expect(done.paid).toBe(true)
    expect(done.plan.code).toBe('pro')
    expect(done.invoices[0]).toMatchObject({ status: 'paid', paymentMethod: 'paypal' })
    // Capturing again is harmless.
    const again = await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/capture`, { orderId: order.orderId })
    expect(again.statusCode).toBe(200)
  })

  it('rejects a capture whose amount does not match the invoice', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    const order = (await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/order`)).json()
    captureAmount = '1.00'
    const res = await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/capture`, { orderId: order.orderId })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('PAYMENT_MISMATCH')
    expect((await w.admin.get(`${w.base}/billing`)).json().plan.code).toBe('free')
  })

  it('does not activate a plan on a pending capture, or with a foreign order id', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    const order = (await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/order`)).json()
    expect((await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/capture`, { orderId: 'SOMEOTHERORDER1' })).json().error.code).toBe('ORDER_MISMATCH')
    captureStatus = 'PENDING'
    expect((await w.admin.post(`${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/capture`, { orderId: order.orderId })).json().error.code).toBe('PAYMENT_PENDING')
    expect((await w.admin.get(`${w.base}/billing`)).json().plan.code).toBe('free')
  })

  it('only lets an administrator of that institution pay its invoices', async () => {
    const w = await world()
    const up = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })).json()
    const url = `${w.base}/billing/invoices/${up.checkoutInvoiceId}/paypal/order`
    expect((await w.s1.post(url)).statusCode).toBe(403)
    expect((await w.adminB.post(url)).statusCode).toBe(404)
  })

  it('replaces an unpaid plan invoice when the plan choice changes', async () => {
    const w = await world()
    await w.admin.post(`${w.base}/billing/plan`, { planCode: 'pro' })
    const second = (await w.admin.post(`${w.base}/billing/plan`, { planCode: 'enterprise' })).json()
    const open = second.invoices.filter((i: { status: string }) => i.status === 'open')
    expect(open).toHaveLength(1)
    expect(open[0].planCode).toBe('enterprise')
  })
})
