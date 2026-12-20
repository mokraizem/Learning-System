import { Inject, Injectable } from '@nestjs/common'
import { and, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm'
import { AppException, paginate } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { auditLogs, institutions, institutionUser, users } from '../../database/schema/index.js'
import { AuditService } from '../audit/audit.service.js'
import { SessionService } from '../identity/session.service.js'

@Injectable()
export class PlatformService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async dashboard() {
    const [inst] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`count(*) filter (where ${institutions.status} = 'active')::int`,
        suspended: sql<number>`count(*) filter (where ${institutions.status} = 'suspended')::int`,
      })
      .from(institutions)
      .where(isNull(institutions.deletedAt))
    const [people] = await this.db
      .select({
        users: sql<number>`count(*)::int`,
        students: sql<number>`(select count(distinct user_id)::int from ${institutionUser} where role = 'student' and status = 'active')`,
        instructors: sql<number>`(select count(distinct user_id)::int from ${institutionUser} where role = 'instructor' and status = 'active')`,
      })
      .from(users)
      .where(isNull(users.deletedAt))
    const signups = await this.db.execute<{ day: string; count: number }>(sql`
      select to_char(d::date, 'YYYY-MM-DD') as day, coalesce(c.n, 0)::int as count
      from generate_series(current_date - interval '13 days', current_date, interval '1 day') d
      left join (select date_trunc('day', created_at)::date as day, count(*) n from ${users}
                 where deleted_at is null group by 1) c on c.day = d::date
      order by d`)
    return {
      institutions: inst,
      people,
      signupsLast14Days: signups.rows,
      recentActivity: await this.audit.recent(null, 10),
    }
  }

  async users(q: { page: number; pageSize: number; search?: string; status?: 'active' | 'suspended' }) {
    const conds: SQL[] = [isNull(users.deletedAt)]
    if (q.status) conds.push(eq(users.status, q.status))
    if (q.search) conds.push(or(ilike(users.name, `%${q.search}%`), ilike(users.email, `%${q.search}%`))!)
    const where = and(...conds)
    const [{ total } = { total: 0 }] = await this.db.select({ total: count() }).from(users).where(where)
    const rows = await this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        status: users.status,
        isSuperAdmin: users.isSuperAdmin,
        emailVerified: sql<boolean>`${users.emailVerifiedAt} is not null`,
        memberships: sql<number>`(select count(*)::int from ${institutionUser} m where m.user_id = ${sql.raw('"users"."id"')})`,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
    return paginate(rows, total, q.page, q.pageSize)
  }

  async setUserStatus(userId: string, status: 'active' | 'suspended', actorId: string, ip?: string) {
    if (userId === actorId) throw new AppException(409, 'SELF_ACTION', 'You cannot change your own account status')
    const [row] = await this.db
      .update(users)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .returning({ id: users.id, isSuperAdmin: users.isSuperAdmin })
    if (!row) throw new AppException(404, 'NOT_FOUND', 'User not found')
    if (status === 'suspended') await this.sessions.destroyAllForUser(userId)
    await this.audit.log({ actorUserId: actorId, action: status === 'suspended' ? 'user.suspended' : 'user.reactivated', entityType: 'user', entityId: userId, ip })
    return { id: row.id, status }
  }

  async auditLogs(q: { page: number; pageSize: number; institutionId?: string }) {
    const where = q.institutionId ? eq(auditLogs.institutionId, q.institutionId) : undefined
    const [{ total } = { total: 0 }] = await this.db.select({ total: count() }).from(auditLogs).where(where)
    const rows = await this.db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        institutionId: auditLogs.institutionId,
        actorName: users.name,
        actorEmail: users.email,
        ip: auditLogs.ip,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
    return paginate(rows, total, q.page, q.pageSize)
  }
}
