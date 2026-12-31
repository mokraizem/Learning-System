import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { ENV } from '../config/config.module.js'
import { databaseUrl, type Env } from '../config/env.js'

const PG_POOL = Symbol('PG_POOL')
export const DB = Symbol('DB')
export type Database = NodePgDatabase

@Injectable()
class PoolShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}
  async onApplicationShutdown() {
    await this.pool.end()
  }
}

@Global()
@Module({
  providers: [
    { provide: PG_POOL, inject: [ENV], useFactory: (env: Env) => new pg.Pool({ connectionString: databaseUrl(env), max: 10, connectionTimeoutMillis: 10_000, query_timeout: 30_000 }) },
    { provide: DB, inject: [PG_POOL], useFactory: (pool: pg.Pool): Database => drizzle(pool) },
    PoolShutdown,
  ],
  exports: [DB],
})
export class DatabaseModule {}
