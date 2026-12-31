import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import fastifyCookie from '@fastify/cookie'
import fastifyHelmet from '@fastify/helmet'
import fastifyRateLimit from '@fastify/rate-limit'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'
import { AppModule } from './app.module.js'
import { AllExceptionsFilter } from './common/http.js'
import { REDIS } from './redis/redis.module.js'

/** Endpoints an attacker would hammer to guess passwords, flood inboxes or enumerate accounts. */
const SENSITIVE = /^\/api\/v1\/(auth\/(login|register|forgot-password|reset-password|change-password|verify-email|resend-verification)|invitations\/accept)\/?$/
/** Per-minute cap per client on SENSITIVE routes. 0 = no extra cap (the default in tests). */
const authLimit = () => Number(process.env.AUTH_RATE_LIMIT ?? (process.env.NODE_ENV === 'test' ? 0 : 20))

/** Shared by main.ts and the tests so both run the exact same configuration. */
export async function createApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter({
    trustProxy: true,
    // Reuse a sane id from a proxy so one request can be followed across systems, otherwise make one.
    genReqId: (req: { headers: IncomingHttpHeaders }) => {
      const given = req.headers['x-request-id']
      return typeof given === 'string' && /^[\w-]{8,64}$/.test(given) ? given : randomUUID()
    },
  }), {
    logger: process.env.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'],
  })
  await app.register(fastifyHelmet)
  await app.register(fastifyCookie)
  const limit = authLimit()
  await app.register(fastifyRateLimit, {
    timeWindow: '1 minute',
    // Counted in Redis so the limit holds across every running copy of the server. If Redis is down, requests still work.
    redis: app.get(REDIS),
    nameSpace: 'rate:',
    skipOnError: true,
    max: (req) => (limit > 0 && req.method === 'POST' && SENSITIVE.test(req.url.split('?')[0]!) ? limit : process.env.NODE_ENV === 'test' ? 100_000 : 300),
    // Sensitive routes get their own bucket so normal browsing never uses up the sign-in allowance.
    keyGenerator: (req) => (limit > 0 && req.method === 'POST' && SENSITIVE.test(req.url.split('?')[0]!) ? `auth:${req.ip}` : req.ip),
  })
  const fastify = app.getHttpAdapter().getInstance()
  fastify.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id) })
  if (process.env.NODE_ENV === 'production') {
    // One JSON line per request for the host's log search. Query strings are left out on purpose (they can hold tokens).
    fastify.addHook('onResponse', async (req, reply) => {
      const path = req.url.split('?')[0]!
      if (path === '/api/v1/health' || path === '/api/v1/health/live') return
      process.stdout.write(`${JSON.stringify({ level: reply.statusCode >= 500 ? 'error' : 'info', msg: 'request', requestId: req.id, method: req.method, path, status: reply.statusCode, ms: Math.round(reply.elapsedTime) })}\n`)
    })
  }
  app.useGlobalFilters(new AllExceptionsFilter())
  app.setGlobalPrefix('api/v1')
  app.enableShutdownHooks()
  return app
}
