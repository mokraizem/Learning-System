import { databaseUrl, loadEnv } from '../config/env.js'
import { runMigrations } from './migrate.js'
import { seedDemoData } from './seed.js'

const env = loadEnv()
await runMigrations(databaseUrl(env))
await seedDemoData(databaseUrl(env), env)
console.log('Demo data is in place (idempotent).')
