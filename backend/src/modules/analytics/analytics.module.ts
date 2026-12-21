import { Module } from '@nestjs/common'
import { IdentityModule } from '../identity/identity.module.js'
import { AnalyticsController, PlatformAnalyticsController } from './analytics.controller.js'
import { AnalyticsService } from './analytics.service.js'

@Module({ imports: [IdentityModule], controllers: [AnalyticsController, PlatformAnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
