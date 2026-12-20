import { Inject, Injectable } from '@nestjs/common'
import type { Redis } from 'ioredis'
import { generateToken, hashToken } from '../../common/security.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { REDIS } from '../../redis/redis.module.js'

export interface Session {
  userId: string
  csrf: string
}

/**
 * Server-side sessions in Redis. The browser only holds an opaque, httpOnly session id; the id is
 * hashed before it is used as a Redis key, so a Redis dump does not yield usable cookies.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private key(sid: string) {
    return `sess:${hashToken(sid)}`
  }

  private userKey(userId: string) {
    return `user_sessions:${userId}`
  }

  async create(userId: string): Promise<{ sid: string; csrf: string }> {
    const sid = generateToken()
    const csrf = generateToken(24)
    const ttl = this.env.SESSION_TTL_SECONDS
    const hash = hashToken(sid)
    await this.redis
      .multi()
      .set(`sess:${hash}`, JSON.stringify({ userId, csrf } satisfies Session), 'EX', ttl)
      .sadd(this.userKey(userId), hash)
      .expire(this.userKey(userId), ttl)
      .exec()
    return { sid, csrf }
  }

  async get(sid: string): Promise<Session | null> {
    const raw = await this.redis.get(this.key(sid))
    return raw ? (JSON.parse(raw) as Session) : null
  }

  async destroy(sid: string): Promise<void> {
    const session = await this.get(sid)
    const ops = this.redis.multi().del(this.key(sid))
    if (session) ops.srem(this.userKey(session.userId), hashToken(sid))
    await ops.exec()
  }

  /** Signs a user out everywhere (password change/reset, suspension). */
  async destroyAllForUser(userId: string): Promise<void> {
    const hashes = await this.redis.smembers(this.userKey(userId))
    const multi = this.redis.multi()
    for (const h of hashes) multi.del(`sess:${h}`)
    multi.del(this.userKey(userId))
    await multi.exec()
  }
}
