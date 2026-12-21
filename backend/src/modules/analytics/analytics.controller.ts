import { Controller, Get, Query } from '@nestjs/common'
import { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, PlatformAdmin, Tenant, TenantAccess } from '../identity/access.js'
import { AnalyticsService } from './analytics.service.js'

type User = typeof users.$inferSelect
const query = z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d), 'Use 7, 30 or 90').default(30) })

@Controller('institutions/:institutionId/analytics')
export class AnalyticsController {
  constructor(private readonly svc: AnalyticsService) {}

  @TenantAccess('institution_admin', 'instructor') @Get()
  overview(@Tenant() t: TenantContext, @CurrentUser() u: User, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    return this.svc.overview({ t, userId: u.id }, q.days)
  }
}

@PlatformAdmin()
@Controller('platform/analytics')
export class PlatformAnalyticsController {
  constructor(private readonly svc: AnalyticsService) {}

  @Get()
  overview(@Query(new ZodPipe(query)) q: z.infer<typeof query>) { return this.svc.platform(q.days) }
}
