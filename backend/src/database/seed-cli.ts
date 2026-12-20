import { loadEnv } from '../config/env.js'
import { runMigrations } from './migrate.js'
import { seedDemoData } from './seed.js'

const env = loadEnv()
await runMigrations(env.DATABASE_URL)
await seedDemoData(env.DATABASE_URL, env)
console.log('Demo data is in place (idempotent).')
