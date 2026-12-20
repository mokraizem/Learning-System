import { Global, Inject, Injectable, Module } from '@nestjs/common'
import type { Redis } from 'ioredis'
import { REDIS } from '../redis/redis.module.js'

/** Every tenant cache key is namespaced by institution id so entries can never cross tenants. */
export function tenantKey(institutionId: string, ...parts: string[]): string {
  return ['t', institutionId, ...parts].join(':')
}

@Injectable()
export class TenantCache {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async remember<T>(institutionId: string, name: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const key = tenantKey(institutionId, name)
    const hit = await this.redis.get(key)
    if (hit) return JSON.parse(hit) as T
    const value = await load()
    await this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds)
    return value
  }

  async forget(institutionId: string, ...names: string[]): Promise<void> {
    if (names.length) await this.redis.del(...names.map((n) => tenantKey(institutionId, n)))
  }
}

@Global()
@Module({ providers: [TenantCache], exports: [TenantCache] })
export class TenantCacheModule {}
