import 'reflect-metadata'

const pw = process.env.TEST_DB_PASSWORD ?? ''
process.env.NODE_ENV = 'test'
process.env.DATABASE_URL ??= `postgres://edusphere:${pw}@127.0.0.1:5432/edusphere_test`
process.env.REDIS_URL ??= 'redis://127.0.0.1:6379/15'
