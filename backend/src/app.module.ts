import { Module } from '@nestjs/common'
import { ConfigModule } from './config/config.module.js'
import { DatabaseModule } from './database/database.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { QueueModule } from './queue/queue.module.js'
import { RedisModule } from './redis/redis.module.js'

@Module({ imports: [ConfigModule, DatabaseModule, RedisModule, QueueModule, HealthModule] })
export class AppModule {}
