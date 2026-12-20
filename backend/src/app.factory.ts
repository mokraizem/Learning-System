import fastifyCookie from '@fastify/cookie'
import fastifyHelmet from '@fastify/helmet'
import fastifyRateLimit from '@fastify/rate-limit'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'
import { AppModule } from './app.module.js'
import { AllExceptionsFilter } from './common/http.js'

/** Shared by main.ts and the tests so both run the exact same configuration. */
export async function createApp(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter({ trustProxy: true }), {
    logger: process.env.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'],
  })
  await app.register(fastifyHelmet)
  await app.register(fastifyCookie)
  await app.register(fastifyRateLimit, { max: 300, timeWindow: '1 minute' })
  app.useGlobalFilters(new AllExceptionsFilter())
  app.setGlobalPrefix('api/v1')
  app.enableShutdownHooks()
  return app
}
