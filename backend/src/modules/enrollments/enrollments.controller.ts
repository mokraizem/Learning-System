import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, Tenant, TenantAccess } from '../identity/access.js'
import { EnrollmentsService } from './enrollments.service.js'

type User = typeof users.$inferSelect
const uuid = new ParseUUIDPipe({ version: undefined })
const enrolBody = z.object({ userId: z.string().uuid() })
const rosterQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) })
const ctx = (t: TenantContext, u: User, req: FastifyRequest) => ({ t, userId: u.id, ip: req.ip })

@Controller('institutions/:institutionId')
export class EnrollmentsController {
  constructor(private readonly svc: EnrollmentsService) {}

  @TenantAccess('student') @Get('my/enrollments')
  mine(@Tenant() t: TenantContext, @CurrentUser() u: User) {
    return this.svc.mine({ t, userId: u.id })
  }
  @TenantAccess() @Get('courses/:id/progress')
  progress(@Tenant() t: TenantContext, @CurrentUser() u: User, @Param('id', uuid) id: string) {
    return this.svc.progress({ t, userId: u.id }, id)
  }
  @TenantAccess('student') @HttpCode(200) @Post('courses/:id/enroll')
  enrol(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.enrolSelf(ctx(t, u, r), id)
  }
  @TenantAccess('student') @HttpCode(204) @Delete('courses/:id/enroll')
  drop(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.drop(ctx(t, u, r), id)
  }
  @TenantAccess('institution_admin', 'instructor') @Get('courses/:id/enrollments')
  roster(@Tenant() t: TenantContext, @CurrentUser() u: User, @Param('id', uuid) id: string, @Query(new ZodPipe(rosterQuery)) q: z.infer<typeof rosterQuery>) {
    return this.svc.roster({ t, userId: u.id }, id, q)
  }
  @TenantAccess('institution_admin', 'instructor') @HttpCode(200) @Post('courses/:id/enrollments')
  enrolStudent(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(enrolBody)) b: z.infer<typeof enrolBody>) {
    return this.svc.enrolStudent(ctx(t, u, r), id, b.userId)
  }
  @TenantAccess('student') @HttpCode(200) @Post('lessons/:id/complete')
  complete(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.complete(ctx(t, u, r), id)
  }
  @TenantAccess('student') @HttpCode(200) @Delete('lessons/:id/complete')
  uncomplete(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) {
    return this.svc.uncomplete(ctx(t, u, r), id)
  }
}
