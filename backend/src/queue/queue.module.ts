import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { ENV } from '../config/config.module.js'
import type { Env } from '../config/env.js'

/** Queue names are kept separate so workers can be scaled per workload (see docs/ARCHITECTURE.md). */
export const QUEUES = ['default', 'notifications', 'pdf', 'reports'] as const

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 10_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      }),
    }),
    ...QUEUES.map((name) => BullModule.registerQueue({ name })),
  ],
  exports: [BullModule],
})
export class QueueModule {}
