import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { and, eq, isNull } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { AppException } from '../../common/http.js'
import { safeEqual } from '../../common/security.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { DB, type Database } from '../../database/database.module.js'
import { institutions, institutionUser, users } from '../../database/schema/index.js'
import { sessionCookieName } from './cookies.js'
import { SessionService } from './session.service.js'

type Role = (typeof institutionUser.$inferSelect)['role']

const PUBLIC_KEY = 'access:public'
const PLATFORM_KEY = 'access:platform'
const TENANT_KEY = 'access:tenant'

/** Opt a route out of authentication. Everything else requires a valid session. */
export const Public = () => SetMetadata(PUBLIC_KEY, true)
/** Only platform super admins. */
export const PlatformAdmin = () => SetMetadata(PLATFORM_KEY, true)
/**
 * Route is scoped to the institution in the :institutionId path parameter. The caller must be an active
 * member of an active institution, optionally with one of the given roles. The id is never trusted:
 * access is derived from the caller's own membership row.
 */
export const TenantAccess = (...roles: Role[]) => SetMetadata(TENANT_KEY, roles)

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<FastifyRequest>().auth!.user
})
export const CurrentSession = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<FastifyRequest>().auth!
})
export const Tenant = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<FastifyRequest>().tenant!
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Paths (below /institutions/:id) a staff member without a category may still use. */
const PENDING_ALLOWED = /^(dashboard|members|invitations|billing)?(\/|$)/
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Global guard: authentication → CSRF → platform / tenant authorization, in that order. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true
    const targets = [ctx.getHandler(), ctx.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true

    const req = ctx.switchToHttp().getRequest<FastifyRequest>()
    const sid = req.cookies?.[sessionCookieName(this.env)]
    const session = sid ? await this.sessions.get(sid) : null
    if (!sid || !session) throw new AppException(401, 'UNAUTHENTICATED', 'Please sign in')

    const [user] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, session.userId), isNull(users.deletedAt)))
      .limit(1)
    if (!user || user.status !== 'active') {
      await this.sessions.destroy(sid)
      throw new AppException(401, 'UNAUTHENTICATED', 'Please sign in')
    }

    if (!SAFE_METHODS.has(req.method)) {
      const sent = req.headers['x-xsrf-token']
      if (typeof sent !== 'string' || !safeEqual(sent, session.csrf)) {
        throw new AppException(403, 'CSRF_MISMATCH', 'Invalid or missing CSRF token')
      }
    }
    req.auth = { user, sid, csrf: session.csrf }

    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_KEY, targets) && !user.isSuperAdmin) {
      throw new AppException(403, 'FORBIDDEN', 'Platform administrator access required')
    }

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(TENANT_KEY, targets)
    if (roles) {
      const institutionId = (req.params as Record<string, string> | undefined)?.institutionId
      // Non-members get 404 rather than 403 so the existence of other institutions is not revealed.
      if (!institutionId || !UUID.test(institutionId)) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
      const [row] = await this.db
        .select({ institution: institutions, membership: institutionUser })
        .from(institutionUser)
        .innerJoin(institutions, eq(institutions.id, institutionUser.institutionId))
        .where(
          and(
            eq(institutionUser.institutionId, institutionId),
            eq(institutionUser.userId, user.id),
            isNull(institutions.deletedAt),
          ),
        )
        .limit(1)
      if (!row) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
      if (row.institution.status !== 'active') {
        throw new AppException(403, 'INSTITUTION_SUSPENDED', 'This institution is suspended')
      }
      if (row.membership.status !== 'active') {
        throw new AppException(403, 'MEMBERSHIP_SUSPENDED', 'Your membership in this institution is suspended')
      }
      if (roles.length > 0 && !roles.includes(row.membership.role)) {
        throw new AppException(403, 'FORBIDDEN', 'You do not have permission to do this')
      }
      // Teachers and administrators see no courses or other content until the platform administrator has
      // assigned their category. People management, billing and the dashboard stay open so they can still work.
      if (row.membership.role !== 'student' && !row.membership.categoryId) {
        const path = req.url.split('?')[0]!.replace(/^\/api\/v1\/institutions\/[^/]+\/?/, '')
        if (!PENDING_ALLOWED.test(path)) {
          throw new AppException(403, 'ROLE_PENDING', 'Your account is waiting for the platform administrator to assign your category. Courses and content appear once that is done.')
        }
      }
      req.tenant = row
    }
    return true
  }
}
