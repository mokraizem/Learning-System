import { Controller, Get, Inject, Res } from '@nestjs/common'
import { ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { sql } from 'drizzle-orm'
import type { FastifyReply } from 'fastify'
import type { Redis } from 'ioredis'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { DB, type Database } from '../../database/database.module.js'
import { REDIS } from '../../redis/redis.module.js'
import { Public } from '../identity/access.js'

type Check = 'ok' | 'fail'

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Liveness: the process is up. Does not touch the database or Redis, so a slow dependency can't make a restart loop. */
  @Public()
  @Get('live')
  live() {
    return { status: 'ok' as const }
  }

  @Public()
  @Get()
  @ApiOkResponse({ description: 'All dependencies are reachable' })
  async check(@Res({ passthrough: true }) reply: FastifyReply) {
    const [database, redis] = await Promise.all([
      this.db.execute(sql`select 1`).then(() => 'ok' as Check, () => 'fail' as Check),
      this.redis.ping().then((r) => (r === 'PONG' ? 'ok' : 'fail') as Check, () => 'fail' as Check),
    ])
    const checks = { database, redis }
    const healthy = Object.values(checks).every((c) => c === 'ok')
    // 503 lets load balancers and the frontend detect a degraded backend.
    if (!healthy) reply.status(503)
    return {
      status: healthy ? ('ok' as const) : ('degraded' as const),
      app: this.env.APP_NAME,
      version: this.env.APP_VERSION,
      checks,
    }
  }
}
