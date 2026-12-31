import { Logger } from '@nestjs/common'
import { createApp } from './app.factory.js'
import { databaseUrl, loadEnv, productionWarnings } from './config/env.js'
import { runMigrations } from './database/migrate.js'
import { seedDemoData } from './database/seed.js'

async function bootstrap() {
  const env = loadEnv()
  const logger = new Logger('Bootstrap')

  if (env.MIGRATE_ON_BOOT) {
    // Prefer a direct (non-pooled) connection for DDL when the host provides one, e.g. Neon.
    await runMigrations(databaseUrl(env, process.env.DATABASE_URL_UNPOOLED))
    logger.log('Database migrations are up to date')
  }
  if (env.SEED_DEMO_DATA) {
    await seedDemoData(databaseUrl(env), env)
    logger.warn('SEED_DEMO_DATA=true: sample data is in place. Do not use with real users.')
  }

  for (const w of productionWarnings(env)) logger.warn(w)
  const app = await createApp()

  if (env.NODE_ENV !== 'production') {
    // A development dependency: the API docs are neither served nor installed in production.
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger')
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle(env.APP_NAME).setVersion(env.APP_VERSION).addCookieAuth('sid').build(),
    )
    SwaggerModule.setup('api/docs', app, doc)
  }

  await app.listen(env.PORT, '0.0.0.0')
}

bootstrap().catch((err) => {
  console.error(err)
  process.exit(1)
})
