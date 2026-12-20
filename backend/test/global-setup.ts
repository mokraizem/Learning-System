import { runMigrations } from '../src/database/migrate.js'

export default async function setup() {
  const pw = process.env.TEST_DB_PASSWORD ?? ''
  const url = (process.env.DATABASE_URL ??= `postgres://edusphere:${pw}@127.0.0.1:5432/edusphere_test`)
  await runMigrations(url)
}
