import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.factory.js'
import { REDIS } from '../src/redis/redis.module.js'
import { loadEnv, productionWarnings } from '../src/config/env.js'

const base = { DATABASE_URL: 'x', REDIS_URL: 'y' }

describe('production warnings', () => {
  it('stays quiet outside production', () => {
    expect(productionWarnings(loadEnv({ ...base, NODE_ENV: 'development' }))).toEqual([])
  })
  it('flags a localhost URL, missing SMTP, demo data and skipped migrations', () => {
    const w = productionWarnings(loadEnv({ ...base, NODE_ENV: 'production', SEED_DEMO_DATA: 'true', MIGRATE_ON_BOOT: 'false' }))
    expect(w).toHaveLength(4)
    expect(w.join(' ')).toMatch(/APP_URL.*SMTP_URL.*SEED_DEMO_DATA.*MIGRATE_ON_BOOT/s)
  })
  it('is clean for a proper configuration', () => {
    expect(productionWarnings(loadEnv({ ...base, NODE_ENV: 'production', APP_URL: 'https://lms.example.com', SMTP_URL: 'smtps://a:b@mail.example.com' }))).toEqual([])
  })
})

describe('request ids and liveness', () => {
  let app: NestFastifyApplication
  beforeAll(async () => {
    app = await createApp()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
  })
  afterAll(async () => { await app.close() })

  it('answers liveness without touching dependencies', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health/live' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'ok' })
  })
  it('returns a request id, and reuses a valid one from the caller', async () => {
    const own = (await app.inject({ method: 'GET', url: '/api/v1/health/live' })).headers['x-request-id']
    expect(own).toMatch(/^[0-9a-f-]{36}$/)
    const given = await app.inject({ method: 'GET', url: '/api/v1/health/live', headers: { 'x-request-id': 'trace-abc-12345' } })
    expect(given.headers['x-request-id']).toBe('trace-abc-12345')
    const bad = await app.inject({ method: 'GET', url: '/api/v1/health/live', headers: { 'x-request-id': 'bad id with spaces\nand newline' } })
    expect(bad.headers['x-request-id']).not.toContain(' ')
  })
})

describe('sign-in rate limit', () => {
  let app: NestFastifyApplication
  beforeAll(async () => {
    process.env.AUTH_RATE_LIMIT = '4'
    app = await createApp()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
    await app.get<Redis>(REDIS).del('rate:auth:203.0.113.9', 'rate:auth:203.0.113.10')
  })
  afterAll(async () => {
    delete process.env.AUTH_RATE_LIMIT
    await app.close()
  })

  it('slows repeated sign-in attempts from one client but not normal browsing', async () => {
    const who = Math.random().toString(36).slice(2)
    const attempt = () => app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: `nobody-${who}@example.com`, password: 'wrong-password-1' }, remoteAddress: '203.0.113.9' })
    const codes: number[] = []
    for (let i = 0; i < 6; i++) codes.push((await attempt()).statusCode)
    expect(codes.slice(0, 4).every((c) => c !== 429)).toBe(true)
    expect(codes.slice(4)).toEqual([429, 429])
    // Same client can still use the rest of the API.
    expect((await app.inject({ method: 'GET', url: '/api/v1/health/live', remoteAddress: '203.0.113.9' })).statusCode).toBe(200)
    // A different client is unaffected.
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'nobody@example.com', password: 'wrong-password-1' }, remoteAddress: '203.0.113.10' })).statusCode).not.toBe(429)
  })
})
