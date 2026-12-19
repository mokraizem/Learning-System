import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.factory.js'

describe('GET /api/v1/health when PostgreSQL is unreachable', () => {
  let app: NestFastifyApplication
  const original = process.env.DATABASE_URL

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgres://nobody:nope@127.0.0.1:1/none'
    app = await createApp()
    await app.init()
    await app.getHttpAdapter().getInstance().ready()
  })

  afterAll(async () => {
    process.env.DATABASE_URL = original
    await app.close()
  })

  it('returns 503 with a degraded status instead of crashing', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(503)
    expect(res.json()).toMatchObject({ status: 'degraded', checks: { database: 'fail', redis: 'ok' } })
  })
})
