import { Module } from '@nestjs/common'
import { TenantCacheModule } from './common/tenant-cache.js'
import { ConfigModule } from './config/config.module.js'
import { DatabaseModule } from './database/database.module.js'
import { AnalyticsModule } from './modules/analytics/analytics.module.js'
import { BillingModule } from './modules/billing/billing.module.js'
import { AuditModule } from './modules/audit/audit.service.js'
import { CoursesModule } from './modules/courses/courses.module.js'
import { EnrollmentsModule } from './modules/enrollments/enrollments.module.js'
import { AssessmentsModule } from './modules/assessments/assessments.module.js'
import { CertificatesModule } from './modules/certificates/certificates.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { IdentityModule } from './modules/identity/identity.module.js'
import { InstitutionsModule } from './modules/institutions/institutions.module.js'
import { NotificationsModule } from './modules/notifications/mailer.service.js'
import { QueueModule } from './queue/queue.module.js'
import { RedisModule } from './redis/redis.module.js'

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RedisModule,
    QueueModule,
    TenantCacheModule,
    AuditModule,
    NotificationsModule,
    IdentityModule,
    InstitutionsModule,
    CoursesModule,
    EnrollmentsModule,
    AssessmentsModule,
    CertificatesModule,
    BillingModule,
    AnalyticsModule,
    HealthModule,
  ],
})
export class AppModule {}
