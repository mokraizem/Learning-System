import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.factory.js'
import { loadEnv } from '../src/config/env.js'

describe('GET /api/v1/health', () => {
  let app: NestFastifyApplication

  beforeAll(async () => {
    app = await createApp()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
  })

  afterAll(async () => {
    await app.close()
  })

  it('reports ok when PostgreSQL and Redis are reachable', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'ok', checks: { database: 'ok', redis: 'ok' } })
  })

  it('sets security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.headers['x-content-type-options']).toBe('nosniff')
  })

  it('returns 404 for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' })
    expect(res.statusCode).toBe(404)
  })
})

describe('environment validation', () => {
  it('fails fast with a clear message when required variables are missing', () => {
    expect(() => loadEnv({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/)
  })

  it('applies defaults and coerces PORT', () => {
    const env = loadEnv({ DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', PORT: '4000' } as NodeJS.ProcessEnv)
    expect(env.PORT).toBe(4000)
    expect(env.APP_NAME).toBe('EduSphere LMS')
  })
})
