import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common'
import { ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { sql } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { DB, type Database } from '../../database/database.module.js'
import { REDIS } from '../../redis/redis.module.js'

type Check = 'ok' | 'fail'

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'All dependencies are reachable' })
  async check() {
    const [database, redis] = await Promise.all([
      this.db.execute(sql`select 1`).then(() => 'ok' as Check, () => 'fail' as Check),
      this.redis.ping().then((r) => (r === 'PONG' ? 'ok' : 'fail') as Check, () => 'fail' as Check),
    ])
    const checks = { database, redis }
    const healthy = Object.values(checks).every((c) => c === 'ok')
    const body = {
      status: healthy ? ('ok' as const) : ('degraded' as const),
      app: this.env.APP_NAME,
      version: this.env.APP_VERSION,
      checks,
    }
    // 503 lets load balancers and the frontend detect a degraded backend.
    if (!healthy) throw new ServiceUnavailableException(body)
    return body
  }
}
