import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common'
import { desc, eq } from 'drizzle-orm'
import { DB, type Database } from '../../database/database.module.js'
import { auditLogs } from '../../database/schema/index.js'

export interface AuditEntry {
  actorUserId?: string | null
  institutionId?: string | null
  action: string
  entityType?: string
  entityId?: string
  metadata?: Record<string, unknown>
  ip?: string
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit')

  constructor(@Inject(DB) private readonly db: Database) {}

  /** Audit logging must never break the request it describes, so failures are logged and swallowed. */
  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.db.insert(auditLogs).values({
        actorUserId: entry.actorUserId ?? null,
        institutionId: entry.institutionId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        metadata: entry.metadata ?? {},
        ip: entry.ip,
      })
    } catch (err) {
      this.logger.error(`Failed to write audit log "${entry.action}": ${String(err)}`)
    }
  }

  recent(institutionId: string | null, limit = 10) {
    const q = this.db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        actorUserId: auditLogs.actorUserId,
        institutionId: auditLogs.institutionId,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
    return (institutionId ? q.where(eq(auditLogs.institutionId, institutionId)) : q)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
