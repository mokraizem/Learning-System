import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, Public, Tenant, TenantAccess } from '../identity/access.js'
import { CertificatesService } from './certificates.service.js'

type User = typeof users.$inferSelect
const uuid = new ParseUUIDPipe({ version: undefined })
const revokeBody = z.object({ reason: z.string().trim().min(3).max(500) })
const ctx = (t: TenantContext, u: User, r: FastifyRequest) => ({ t, userId: u.id, ip: r.ip })

@Controller('institutions/:institutionId')
export class CertificatesController {
  constructor(private readonly svc: CertificatesService) {}

  @TenantAccess('student') @Get('my/certificates')
  mine(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest) { return this.svc.mine(ctx(t, u, r)) }
  @TenantAccess('student') @Get('courses/:id/certificate')
  forCourse(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.svc.forCourse(ctx(t, u, r), id) }
  @TenantAccess('student') @HttpCode(200) @Post('courses/:id/certificate')
  claim(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.svc.claim(ctx(t, u, r), id, u.name) }
  @TenantAccess('institution_admin', 'instructor') @Get('courses/:id/certificates')
  forStaff(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.svc.forStaff(ctx(t, u, r), id) }
  @TenantAccess() @Get('certificates/:id')
  detail(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.svc.detail(ctx(t, u, r), id) }
  @TenantAccess('institution_admin') @HttpCode(200) @Post('certificates/:id/revoke')
  revoke(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string, @Body(new ZodPipe(revokeBody)) b: z.infer<typeof revokeBody>) { return this.svc.revoke(ctx(t, u, r), id, b.reason) }
  @TenantAccess('institution_admin') @HttpCode(200) @Post('certificates/:id/reinstate')
  reinstate(@Tenant() t: TenantContext, @CurrentUser() u: User, @Req() r: FastifyRequest, @Param('id', uuid) id: string) { return this.svc.reinstate(ctx(t, u, r), id) }
}

/** Anyone with a certificate code can check it, signed in or not. */
@Controller('certificates')
export class CertificateVerifyController {
  constructor(private readonly svc: CertificatesService) {}

  @Public() @Get('verify/:code')
  verify(@Param('code') code: string) { return this.svc.verify(code.slice(0, 32)) }
}
