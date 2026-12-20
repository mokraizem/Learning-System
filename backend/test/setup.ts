import 'reflect-metadata'

const pw = process.env.TEST_DB_PASSWORD ?? ''
process.env.NODE_ENV = 'test'
process.env.DATABASE_URL ??= `postgres://edusphere:${pw}@127.0.0.1:5432/edusphere_test`
process.env.REDIS_URL ??= 'redis://127.0.0.1:6379/15'
process.env.MIGRATE_ON_BOOT = 'false'
process.env.SEED_DEMO_DATA = 'false'
// Cheap scrypt so the suite stays fast; production uses the default (N=32768).
process.env.PASSWORD_SCRYPT_N = '1024'
