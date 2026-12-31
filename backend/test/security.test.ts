import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { eq, sql } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { databaseUrl } from '../src/config/env.js'
import { ENV } from '../src/config/config.module.js'
import type { Env } from '../src/config/env.js'
import { DB, type Database } from '../src/database/database.module.js'
import { users } from '../src/database/schema/index.js'
import { REDIS } from '../src/redis/redis.module.js'
import { addMember, Client, createInstitution, createUser, loggedIn, PASSWORD, resetState, startApp, tokenFromMail } from './helpers.js'

let app: NestFastifyApplication
beforeAll(async () => { app = await startApp() })
afterAll(async () => { await app.close() })
beforeEach(async () => { await resetState(app) })

const tryLogin = (email: string, password: string, remoteAddress: string) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email, password }, remoteAddress })

describe('password guessing', () => {
  it('holds the limit when many guesses arrive at the same moment', async () => {
    await createUser(app, 'ann@test.dev')
    const codes = (await Promise.all(Array.from({ length: 20 }, () => tryLogin('ann@test.dev', 'wrong-password', '203.0.113.1')))).map((r) => r.statusCode)
    expect(codes.filter((c) => c === 401)).toHaveLength(5)
    expect(codes.filter((c) => c === 429)).toHaveLength(15)
  })

  it('stops guesses spread over many addresses', async () => {
    await createUser(app, 'ann@test.dev')
    for (let i = 0; i < 30; i++) expect((await tryLogin('ann@test.dev', 'wrong-password', `203.0.113.${i}`)).statusCode).toBe(401)
    expect((await tryLogin('ann@test.dev', PASSWORD, '198.51.100.1')).statusCode).toBe(429)
    // Other people are not affected.
    await createUser(app, 'bob@test.dev')
    expect((await tryLogin('bob@test.dev', PASSWORD, '198.51.100.1')).statusCode).toBe(200)
  })

  it('counts requests in Redis, so every copy of the server shares the limit', async () => {
    await app.inject({ method: 'GET', url: '/api/v1/health/live', remoteAddress: '203.0.113.7' })
    expect(await app.get<Redis>(REDIS).get('rate:203.0.113.7')).toBe('1')
  })
})

describe('password storage', () => {
  it('upgrades a weaker hash at the next sign-in and keeps the password working', async () => {
    const user = await createUser(app, 'ann@test.dev')
    const db = app.get<Database>(DB)
    // A hash of PASSWORD made with the settings used before (p=1).
    const { scryptSync } = await import('node:crypto')
    const salt = Buffer.alloc(16, 7)
    const old = ['scrypt', 1024, 8, 1, salt.toString('base64'), scryptSync(PASSWORD, salt, 64, { N: 1024, r: 8, p: 1 }).toString('base64')].join('$')
    await db.update(users).set({ passwordHash: old }).where(eq(users.id, user.id))
    await loggedIn(app, 'ann@test.dev')
    const [after] = await db.select().from(users).where(eq(users.id, user.id))
    expect(after!.passwordHash).toMatch(/^scrypt\$1024\$8\$3\$/)
    await loggedIn(app, 'ann@test.dev')
  })
})

describe('error messages', () => {
  it('does not echo routes, parser errors or library wording', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/v1/secret-path' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found' } })
    const broken = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'content-type': 'application/json' }, payload: '{"email": oops' })
    expect(broken.statusCode).toBe(400)
    expect(broken.json().error.message).toBe('The request could not be processed')
  })
})

describe('bad input', () => {
  it('refuses NUL characters and strange certificate codes instead of failing', async () => {
    const res = await new Client(app).post('/auth/register', { name: 'An\0n', email: 'ann@test.dev', password: 'long-enough-pw' })
    expect(res.statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: '/api/v1/certificates/verify/%00' })).statusCode).toBe(404)
  })

  it('refuses links that would run a script', async () => {
    const inst = await createInstitution(app, 'Alpha')
    await addMember(app, inst.id, (await createUser(app, 'admin@test.dev')).id, 'institution_admin')
    const admin = await loggedIn(app, 'admin@test.dev')
    const base = `/institutions/${inst.id}`
    const course = (await admin.post(`${base}/courses`, { title: 'Course one' })).json().course
    const section = (await admin.post(`${base}/courses/${course.id}/sections`, { title: 'S' })).json().section
    const lesson = (url: string) => admin.post(`${base}/sections/${section.id}/lessons`, { title: 'L', type: 'link', url })
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'JavaScript://x.com/%0aalert(1)']) expect((await lesson(url)).statusCode, url).toBe(400)
    expect((await lesson('https://example.com/a')).statusCode).toBe(201)
    expect((await admin.patch(base, { settings: { supportUrl: 'javascript:alert(1)' } })).statusCode).toBe(400)
  })
})

describe('database access', () => {
  it('has row level security on every table', async () => {
    const { rows } = await app.get<Database>(DB).execute<{ relname: string }>(sql`
      select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(rows).toEqual([])
  })

  it('forces a verified, encrypted connection in production', () => {
    const env = (url: string, tls: 'verify' | 'off' = 'verify') => ({ NODE_ENV: 'production' as const, DATABASE_URL: url, DATABASE_TLS: tls })
    const mode = (u: string) => new URL(u).searchParams.get('sslmode')
    expect(mode(databaseUrl(env('postgres://u:p%40@db.example.com/x')))).toBe('verify-full')
    expect(mode(databaseUrl(env('postgres://u:p@db.example.com/x?sslmode=disable&channel_binding=require')))).toBe('verify-full')
    expect(mode(databaseUrl(env('postgres://u:p@127.0.0.1/x')))).toBeNull()
    expect(mode(databaseUrl(env('postgres://u:p@db/x', 'off')))).toBeNull()
  })
})

describe('accounts registered with somebody else’s email', () => {
  it('are invited, not added, when email works', async () => {
    const env = app.get<Env>(ENV)
    env.SMTP_URL = 'smtps://unused.example.com'
    try {
      const inst = await createInstitution(app, 'Alpha')
      await addMember(app, inst.id, (await createUser(app, 'admin@test.dev')).id, 'institution_admin')
      const admin = await loggedIn(app, 'admin@test.dev')
      const squatter = new Client(app)
      await squatter.post('/auth/register', { name: 'Not Her', email: 'teacher@test.dev', password: 'long-enough-pw' })
      const res = await admin.post(`/institutions/${inst.id}/members`, { email: 'teacher@test.dev', role: 'instructor' })
      expect(res.json()).toEqual({ mode: 'invited' })
      expect((await squatter.get(`/institutions/${inst.id}`)).statusCode).toBe(404)
      // The owner of the inbox gets in through the emailed link.
      expect((await squatter.post('/invitations/accept', { token: tokenFromMail(app, 'teacher@test.dev') })).statusCode).toBe(200)
      // A confirmed account is added straight away.
      await createUser(app, 'known@test.dev')
      expect((await admin.post(`/institutions/${inst.id}/members`, { email: 'known@test.dev', role: 'student' })).json().mode).toBe('added')
    } finally {
      delete env.SMTP_URL
    }
  })
})
