import path from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

const LOCK_ID = 727_001 // arbitrary app-wide advisory lock id

/** Applies pending migrations. An advisory lock keeps concurrent instances from racing each other. */
export async function runMigrations(databaseUrl: string, folder = path.resolve(process.cwd(), 'drizzle')) {
  const client = new pg.Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID])
    await migrate(drizzle(client), { migrationsFolder: folder })
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined)
    await client.end()
  }
}
