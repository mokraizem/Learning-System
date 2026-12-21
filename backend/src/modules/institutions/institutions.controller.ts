import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { AppException, ZodPipe } from '../../common/http.js'
import type { users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { CurrentUser, PlatformAdmin, Public, Tenant, TenantAccess } from '../identity/access.js'
import { InstitutionsService } from './institutions.service.js'
import { PlatformService } from './platform.service.js'
import {
  acceptInvitationSchema,
  addMemberSchema,
  auditQuery,
  createInstitutionSchema,
  inviteSchema,
  institutionListQuery,
  memberListQuery,
  previewQuery,
  updateInstitutionSchema,
  updateMemberSchema,
  userListQuery,
  userStatusSchema,
} from './schemas.js'

type User = typeof users.$inferSelect
const uuid = new ParseUUIDPipe({ version: undefined })

/** Super-admin endpoints. Every route requires platform-level permission. */
@PlatformAdmin()
@Controller('platform')
export class PlatformController {
  constructor(
    private readonly institutions: InstitutionsService,
    private readonly platform: PlatformService,
  ) {}

  @Get('dashboard')
  dashboard() {
    return this.platform.dashboard()
  }

  @Get('institutions')
  list(@Query(new ZodPipe(institutionListQuery)) q: z.infer<typeof institutionListQuery>) {
    return this.institutions.list(q)
  }

  @Post('institutions')
  async create(@Body(new ZodPipe(createInstitutionSchema)) body: z.infer<typeof createInstitutionSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    const { institution, adminAdded } = await this.institutions.create(body, user.id, req.ip)
    return { institution: await this.institutions.getForPlatform(institution.id), adminAdded }
  }

  @Get('institutions/:id')
  async get(@Param('id', uuid) id: string) {
    return { institution: await this.institutions.getForPlatform(id) }
  }

  @Patch('institutions/:id')
  async update(@Param('id', uuid) id: string, @Body(new ZodPipe(updateInstitutionSchema)) body: z.infer<typeof updateInstitutionSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.update(id, body, user.id, req.ip)
    return { institution: await this.institutions.getForPlatform(id) }
  }

  @Post('institutions/:id/suspend')
  @HttpCode(200)
  async suspend(@Param('id', uuid) id: string, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.setStatus(id, 'suspended', user.id, req.ip)
    return { institution: await this.institutions.getForPlatform(id) }
  }

  @Post('institutions/:id/reactivate')
  @HttpCode(200)
  async reactivate(@Param('id', uuid) id: string, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.setStatus(id, 'active', user.id, req.ip)
    return { institution: await this.institutions.getForPlatform(id) }
  }

  /** The super admin can put anyone into any institution. */
  @Post('institutions/:id/members')
  async addMember(@Param('id', uuid) id: string, @Body(new ZodPipe(addMemberSchema)) body: z.infer<typeof addMemberSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    return this.institutions.addMember(await this.institutions.requireInstitution(id), body, user.id, req.ip, true)
  }

  @Get('institutions/:id/categories')
  async categories(@Param('id', uuid) id: string) {
    return { data: await this.institutions.categoriesOf(id) }
  }

  @Patch('institutions/:id/members/:userId')
  async updateMember(@Param('id', uuid) id: string, @Param('userId', uuid) userId: string, @Body(new ZodPipe(updateMemberSchema)) body: z.infer<typeof updateMemberSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.requireInstitution(id)
    const member = await this.institutions.updateMember(id, userId, true, body, user.id, req.ip)
    return { member: { userId: member.userId, role: member.role, status: member.status, categoryId: member.categoryId } }
  }

  @Get('institutions/:id/members')
  members(@Param('id', uuid) id: string, @Query(new ZodPipe(memberListQuery)) q: z.infer<typeof memberListQuery>) {
    return this.institutions.members(id, true, q)
  }

  @Get('users')
  users(@Query(new ZodPipe(userListQuery)) q: z.infer<typeof userListQuery>) {
    return this.platform.users(q)
  }

  @Patch('users/:id/status')
  setUserStatus(@Param('id', uuid) id: string, @Body(new ZodPipe(userStatusSchema)) body: z.infer<typeof userStatusSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    return this.platform.setUserStatus(id, body.status, user.id, req.ip)
  }

  @Get('audit-logs')
  auditLogs(@Query(new ZodPipe(auditQuery)) q: z.infer<typeof auditQuery>) {
    return this.platform.auditLogs(q)
  }
}

/** Institution-scoped endpoints. The guard resolves the caller's own membership for :institutionId. */
@Controller('institutions/:institutionId')
export class TenantController {
  constructor(private readonly institutions: InstitutionsService) {}

  @TenantAccess()
  @Get()
  async get(@Tenant() t: TenantContext) {
    return { institution: await this.institutions.getForMember(t.institution.id), role: t.membership.role }
  }

  @TenantAccess('institution_admin')
  @Patch()
  async update(@Tenant() t: TenantContext, @Body(new ZodPipe(updateInstitutionSchema)) body: z.infer<typeof updateInstitutionSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.update(t.institution.id, body, user.id, req.ip)
    return { institution: await this.institutions.getForMember(t.institution.id) }
  }

  @TenantAccess()
  @Get('dashboard')
  dashboard(@Tenant() t: TenantContext, @CurrentUser() user: User) {
    return this.institutions.dashboard(t.institution.id, t.membership.role, user.id)
  }

  @TenantAccess('institution_admin')
  @Get('members')
  members(@Tenant() t: TenantContext, @Query(new ZodPipe(memberListQuery)) q: z.infer<typeof memberListQuery>) {
    return this.institutions.members(t.institution.id, false, q)
  }

  @TenantAccess('institution_admin')
  @Patch('members/:userId')
  async updateMember(@Tenant() t: TenantContext, @Param('userId', uuid) userId: string, @Body(new ZodPipe(updateMemberSchema)) body: z.infer<typeof updateMemberSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    if (body.categoryId !== undefined) throw new AppException(403, 'FORBIDDEN', 'Only the platform administrator can assign a category')
    const member = await this.institutions.updateMember(t.institution.id, userId, false, body, user.id, req.ip)
    return { member: { userId: member.userId, role: member.role, status: member.status, categoryId: member.categoryId } }
  }

  @TenantAccess('institution_admin')
  @Post('members')
  async addMember(@Tenant() t: TenantContext, @Body(new ZodPipe(addMemberSchema)) body: z.infer<typeof addMemberSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    if (body.categoryId) throw new AppException(403, 'FORBIDDEN', 'Only the platform administrator can assign a category')
    return this.institutions.addMember(t.institution, body, user.id, req.ip)
  }

  @TenantAccess('institution_admin')
  @Get('invitations')
  async invitations(@Tenant() t: TenantContext) {
    return { data: await this.institutions.listInvitations(t.institution.id) }
  }

  @TenantAccess('institution_admin')
  @Post('invitations')
  async invite(@Tenant() t: TenantContext, @Body(new ZodPipe(inviteSchema)) body: z.infer<typeof inviteSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    if (body.categoryId) throw new AppException(403, 'FORBIDDEN', 'Only the platform administrator can assign a category')
    return { invitation: await this.institutions.invite(t.institution, body.email, body.role, user.id, req.ip) }
  }

  @TenantAccess('institution_admin')
  @Delete('invitations/:id')
  @HttpCode(204)
  async revoke(@Tenant() t: TenantContext, @Param('id', uuid) id: string, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    await this.institutions.revokeInvitation(t.institution.id, id, user.id, req.ip)
  }
}

@Controller('invitations')
export class InvitationsController {
  constructor(private readonly institutions: InstitutionsService) {}

  @Public()
  @Get('preview')
  preview(@Query(new ZodPipe(previewQuery)) q: z.infer<typeof previewQuery>) {
    return this.institutions.previewInvitation(q.token)
  }

  @Post('accept')
  @HttpCode(200)
  accept(@Body(new ZodPipe(acceptInvitationSchema)) body: z.infer<typeof acceptInvitationSchema>, @CurrentUser() user: User, @Req() req: FastifyRequest) {
    return this.institutions.acceptInvitation(body.token, user, req.ip)
  }
}
