import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DB, type Database } from '../src/database/database.module.js'
import { users } from '../src/database/schema/index.js'
import { Client, createUser, PASSWORD, resetState, startApp, tokenFromMail } from './helpers.js'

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

describe('registration', () => {
  it('creates an account, sets an httpOnly session cookie and never returns the password hash', async () => {
    const c = new Client(app)
    const res = await c.post('/auth/register', { name: 'Ann Lee', email: 'Ann@Example.com', password: 'long-enough-pw' }, { csrf: false })
    expect(res.statusCode).toBe(201)
    expect(res.json().user).toMatchObject({ email: 'ann@example.com', emailVerified: false, isSuperAdmin: false })
    expect(res.body).not.toMatch(/password|hash/i)
    const cookies = res.headers['set-cookie'] as string[]
    expect(cookies.find((x) => x.startsWith('sid='))).toMatch(/HttpOnly/i)
    expect(cookies.find((x) => x.startsWith('XSRF-TOKEN='))).not.toMatch(/HttpOnly/i)
  })

  it('stores a salted hash, not the password', async () => {
    await new Client(app).post('/auth/register', { name: 'Ann Lee', email: 'ann@example.com', password: 'long-enough-pw' }, { csrf: false })
    const [row] = await app.get<Database>(DB).select().from(users).where(eq(users.email, 'ann@example.com'))
    expect(row!.passwordHash).toMatch(/^scrypt\$/)
    expect(row!.passwordHash).not.toContain('long-enough-pw')
  })

  it('rejects duplicate emails and weak passwords', async () => {
    const c = new Client(app)
    await c.post('/auth/register', { name: 'Ann Lee', email: 'ann@example.com', password: 'long-enough-pw' })
    const dup = await new Client(app).post('/auth/register', { name: 'Ann Two', email: 'ANN@example.com', password: 'long-enough-pw' }, { csrf: false })
    expect(dup.statusCode).toBe(409)
    expect(dup.json().error.code).toBe('EMAIL_TAKEN')
    const weak = await new Client(app).post('/auth/register', { name: 'Bob', email: 'bob@example.com', password: 'short' }, { csrf: false })
    expect(weak.statusCode).toBe(400)
    expect(weak.json().error.code).toBe('VALIDATION_ERROR')
  })
})

describe('login / logout', () => {
  it('logs in with valid credentials and returns the session profile', async () => {
    await createUser(app, 'ann@example.com', { name: 'Ann' })
    const c = new Client(app)
    const res = await c.post('/auth/login', { email: 'ann@example.com', password: PASSWORD })
    expect(res.statusCode).toBe(200)
    expect(res.json().user.name).toBe('Ann')
    expect((await c.get('/auth/me')).statusCode).toBe(200)
  })

  it('gives the same generic error for a wrong password and an unknown email', async () => {
    await createUser(app, 'ann@example.com')
    const wrong = await new Client(app).post('/auth/login', { email: 'ann@example.com', password: 'wrong-password' })
    const unknown = await new Client(app).post('/auth/login', { email: 'nobody@example.com', password: 'wrong-password' })
    expect(wrong.statusCode).toBe(401)
    expect(unknown.statusCode).toBe(401)
    expect(wrong.json().error).toEqual(unknown.json().error)
  })

  it('locks out after repeated failures, even for the right password', async () => {
    await createUser(app, 'ann@example.com')
    for (let i = 0; i < 5; i++) await new Client(app).post('/auth/login', { email: 'ann@example.com', password: 'wrong-password' })
    const res = await new Client(app).post('/auth/login', { email: 'ann@example.com', password: PASSWORD })
    expect(res.statusCode).toBe(429)
  })

  it('refuses suspended accounts', async () => {
    await createUser(app, 'ann@example.com', { status: 'suspended' })
    const res = await new Client(app).post('/auth/login', { email: 'ann@example.com', password: PASSWORD })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('ACCOUNT_SUSPENDED')
  })

  it('logout invalidates the session server-side, even if the cookie is replayed', async () => {
    await createUser(app, 'ann@example.com')
    const c = await new Client(app).login('ann@example.com')
    const stolen = c.cookies.get('sid')!
    expect((await c.post('/auth/logout')).statusCode).toBe(204)
    expect((await c.get('/auth/me')).statusCode).toBe(401)
    const replay = new Client(app)
    replay.cookies.set('sid', stolen)
    expect((await replay.get('/auth/me')).statusCode).toBe(401)
  })

  it('requires authentication for protected routes', async () => {
    expect((await new Client(app).get('/auth/me')).statusCode).toBe(401)
  })
})

describe('CSRF protection', () => {
  it('rejects state-changing requests without a valid token', async () => {
    await createUser(app, 'ann@example.com')
    const c = await new Client(app).login('ann@example.com')
    const missing = await c.req('PATCH', '/auth/profile', { name: 'New Name' }, { csrf: false })
    expect(missing.statusCode).toBe(403)
    expect(missing.json().error.code).toBe('CSRF_MISMATCH')
    expect((await c.req('PATCH', '/auth/profile', { name: 'New Name' }, { csrf: 'forged-token' })).statusCode).toBe(403)
    expect((await c.patch('/auth/profile', { name: 'New Name' })).statusCode).toBe(200)
  })
})

describe('password reset', () => {
  it('resets the password with a single-use token and signs out other sessions', async () => {
    await createUser(app, 'ann@example.com')
    const other = await new Client(app).login('ann@example.com')
    const anon = new Client(app)
    expect((await anon.post('/auth/forgot-password', { email: 'ann@example.com' })).statusCode).toBe(202)
    const token = tokenFromMail(app, 'ann@example.com')

    expect((await anon.post('/auth/reset-password', { token, password: 'brand-new-pass-1' })).statusCode).toBe(204)
    expect((await anon.post('/auth/reset-password', { token, password: 'another-pass-123' })).statusCode).toBe(400)
    expect((await other.get('/auth/me')).statusCode).toBe(401)
    expect((await new Client(app).post('/auth/login', { email: 'ann@example.com', password: PASSWORD })).statusCode).toBe(401)
    expect((await new Client(app).post('/auth/login', { email: 'ann@example.com', password: 'brand-new-pass-1' })).statusCode).toBe(200)
  })

  it('does not reveal whether an account exists', async () => {
    const res = await new Client(app).post('/auth/forgot-password', { email: 'ghost@example.com' })
    expect(res.statusCode).toBe(202)
    expect(app.get(await import('../src/modules/notifications/mailer.service.js').then((m) => m.MailerService)).outbox).toHaveLength(0)
  })

  it('rejects an invalid token', async () => {
    const res = await new Client(app).post('/auth/reset-password', { token: 'x'.repeat(30), password: 'brand-new-pass-1' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_TOKEN')
  })
})

describe('email verification', () => {
  it('verifies the address once with the emailed token', async () => {
    const c = new Client(app)
    await c.post('/auth/register', { name: 'Ann Lee', email: 'ann@example.com', password: 'long-enough-pw' })
    expect((await c.get('/auth/me')).json().user.emailVerified).toBe(false)
    const token = tokenFromMail(app, 'ann@example.com')
    expect((await new Client(app).post('/auth/verify-email', { token })).statusCode).toBe(204)
    expect((await c.get('/auth/me')).json().user.emailVerified).toBe(true)
    expect((await new Client(app).post('/auth/verify-email', { token })).statusCode).toBe(400)
  })
})

describe('account changes', () => {
  it('changes the password, keeping this session but ending the others', async () => {
    await createUser(app, 'ann@example.com')
    const a = await new Client(app).login('ann@example.com')
    const b = await new Client(app).login('ann@example.com')
    expect((await a.post('/auth/change-password', { currentPassword: 'nope-nope-nope', newPassword: 'brand-new-pass-1' })).statusCode).toBe(400)
    expect((await a.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'brand-new-pass-1' })).statusCode).toBe(200)
    expect((await a.get('/auth/me')).statusCode).toBe(200)
    expect((await b.get('/auth/me')).statusCode).toBe(401)
  })
})
