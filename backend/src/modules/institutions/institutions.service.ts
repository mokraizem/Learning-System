import { Inject, Injectable } from '@nestjs/common'
import { and, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm'
import { AppException, isUniqueViolation, paginate } from '../../common/http.js'
import { generateToken, hashToken, PasswordService } from '../../common/security.js'
import { TenantCache } from '../../common/tenant-cache.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { DB, type Database } from '../../database/database.module.js'
import { auditLogs, categories, institutions, institutionUser, invitations, users } from '../../database/schema/index.js'
import { AuditService } from '../audit/audit.service.js'
import { BillingService } from '../billing/billing.service.js'
import { MailerService } from '../notifications/mailer.service.js'

type Role = (typeof institutionUser.$inferSelect)['role']
const DAY = 24 * 60 * 60 * 1000
const DEFAULT_CATEGORIES = [
  'Medicine (كلية الطب)',
  'Engineering (كلية الهندسة)',
  'Information Technology (كلية تكنولوجيا المعلومات)',
  'Nursing (كلية التمريض)',
  'Health Sciences (كلية العلوم الصحية)',
  'Usul al-Din (كلية أصول الدين)',
  'Arts (كلية الآداب)',
  'Education (كلية التربية)',
  'Science (كلية العلوم)',
  'Sharia and Law (كلية الشريعة والقانون)',
  'Economics and Administrative Sciences (كلية الاقتصاد والعلوم الإدارية)',
  'Educational Qualification (التأهيل التربوي)',
]

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
  return base || 'institution'
}

const memberCount = (role: Role) => sql<number>`(
  select count(*)::int from ${institutionUser} m
  where m.institution_id = ${sql.raw('"institutions"."id"')} and m.role = ${role} and m.status = 'active')`

@Injectable()
export class InstitutionsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
    private readonly mailer: MailerService,
    private readonly cache: TenantCache,
    private readonly billing: BillingService,
    private readonly passwords: PasswordService,
  ) {}

  /**
   * Anyone can register with somebody else's address, so an account is only added directly once its owner has
   * confirmed the email. Otherwise it gets an invitation, which only the real owner of the inbox can open.
   * Without outgoing email nobody can confirm anything, so the check needs SMTP_URL.
   */
  private ownsEmail(account: typeof users.$inferSelect) {
    return !this.env.SMTP_URL || account.emailVerifiedAt !== null
  }

  /** A category must belong to the same institution as the member it is assigned to. */
  private async assertCategory(institutionId: string, categoryId: string | null | undefined) {
    if (!categoryId) return
    const [row] = await this.db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, categoryId), eq(categories.institutionId, institutionId))).limit(1)
    if (!row) throw new AppException(422, 'INVALID_CATEGORY', 'Category does not exist in this institution')
  }

  /* ---------------------------------------------------------------- platform */

  async list(q: { page: number; pageSize: number; search?: string; status?: 'active' | 'suspended' }) {
    const conds: SQL[] = [isNull(institutions.deletedAt)]
    if (q.status) conds.push(eq(institutions.status, q.status))
    if (q.search) conds.push(or(ilike(institutions.name, `%${q.search}%`), ilike(institutions.slug, `%${q.search}%`))!)
    const where = and(...conds)
    const [{ total } = { total: 0 }] = await this.db.select({ total: count() }).from(institutions).where(where)
    const rows = await this.db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
        createdAt: institutions.createdAt,
        students: memberCount('student'),
        instructors: memberCount('instructor'),
        admins: memberCount('institution_admin'),
      })
      .from(institutions)
      .where(where)
      .orderBy(desc(institutions.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
    return paginate(rows, total, q.page, q.pageSize)
  }

  async getForPlatform(id: string) {
    const [row] = await this.db
      .select({
        id: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        status: institutions.status,
        settings: institutions.settings,
        createdAt: institutions.createdAt,
        suspendedAt: institutions.suspendedAt,
        students: memberCount('student'),
        instructors: memberCount('instructor'),
        admins: memberCount('institution_admin'),
      })
      .from(institutions)
      .where(and(eq(institutions.id, id), isNull(institutions.deletedAt)))
      .limit(1)
    if (!row) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
    return row
  }

  async create(input: { name: string; slug?: string; adminEmail: string }, actorId: string, ip?: string) {
    const base = input.slug ?? slugify(input.name)
    let institution: typeof institutions.$inferSelect | undefined
    for (let attempt = 0; attempt < 3 && !institution; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${generateToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`
      try {
        ;[institution] = await this.db.insert(institutions).values({ name: input.name, slug }).returning()
      } catch (err) {
        if (!isUniqueViolation(err)) throw err
        if (input.slug) throw new AppException(409, 'SLUG_TAKEN', 'That slug is already in use')
      }
    }
    if (!institution) throw new AppException(409, 'SLUG_TAKEN', 'Could not generate a unique slug')
    // Start every institution with the Islamic University of Gaza faculties; admins can rename, add or remove them.
    await this.db.insert(categories).values(DEFAULT_CATEGORIES.map((name) => ({ institutionId: institution!.id, name, slug: slugify(name) }))).onConflictDoNothing()
    await this.audit.log({ actorUserId: actorId, institutionId: institution.id, action: 'institution.created', entityType: 'institution', entityId: institution.id, ip })
    // Someone who already has an account becomes the administrator straight away. Otherwise they get an
    // invitation, which they can only open from the email. Without this, a new institution would show up
    // for nobody until the invitation was accepted.
    const email = input.adminEmail.trim().toLowerCase()
    const [account] = await this.db.select().from(users).where(and(sql`lower(${users.email}) = ${email}`, isNull(users.deletedAt), eq(users.status, 'active'))).limit(1)
    if (account && this.ownsEmail(account)) {
      await this.db.insert(institutionUser).values({ institutionId: institution.id, userId: account.id, role: 'institution_admin' }).onConflictDoNothing()
      await this.audit.log({ actorUserId: actorId, institutionId: institution.id, action: 'member.added', entityType: 'user', entityId: account.id, metadata: { role: 'institution_admin' }, ip })
      return { institution, adminAdded: true }
    }
    await this.invite(institution, input.adminEmail, 'institution_admin', actorId, ip)
    return { institution, adminAdded: false }
  }

  async update(id: string, input: { name?: string; settings?: Record<string, unknown> }, actorId: string, ip?: string) {
    const [current] = await this.db.select().from(institutions).where(and(eq(institutions.id, id), isNull(institutions.deletedAt))).limit(1)
    if (!current) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
    const [updated] = await this.db
      .update(institutions)
      .set({
        name: input.name ?? current.name,
        settings: input.settings ? { ...current.settings, ...input.settings } : current.settings,
        updatedAt: new Date(),
      })
      .where(eq(institutions.id, id))
      .returning()
    await this.audit.log({ actorUserId: actorId, institutionId: id, action: 'institution.updated', entityType: 'institution', entityId: id, metadata: { fields: Object.keys(input) }, ip })
    return updated!
  }

  async setStatus(id: string, status: 'active' | 'suspended', actorId: string, ip?: string) {
    const [row] = await this.db
      .update(institutions)
      .set({ status, suspendedAt: status === 'suspended' ? new Date() : null, updatedAt: new Date() })
      .where(and(eq(institutions.id, id), isNull(institutions.deletedAt)))
      .returning()
    if (!row) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
    await this.cache.forget(id, 'dashboard')
    await this.audit.log({ actorUserId: actorId, institutionId: id, action: status === 'suspended' ? 'institution.suspended' : 'institution.reactivated', entityType: 'institution', entityId: id, ip })
    return row
  }

  /* ----------------------------------------------------------------- tenant */

  async members(institutionId: string, viewerIsSuperAdmin: boolean, q: { page: number; pageSize: number; search?: string; role?: Role; status?: 'active' | 'suspended' }) {
    const conds: SQL[] = [eq(institutionUser.institutionId, institutionId), isNull(users.deletedAt)]
    // Platform administrators are invisible to institution staff.
    if (!viewerIsSuperAdmin) conds.push(eq(users.isSuperAdmin, false))
    if (q.role) conds.push(eq(institutionUser.role, q.role))
    if (q.status) conds.push(eq(institutionUser.status, q.status))
    if (q.search) conds.push(or(ilike(users.name, `%${q.search}%`), ilike(users.email, `%${q.search}%`))!)
    const where = and(...conds)
    const [{ total } = { total: 0 }] = await this.db
      .select({ total: count() })
      .from(institutionUser)
      .innerJoin(users, eq(users.id, institutionUser.userId))
      .where(where)
    const rows = await this.db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        emailVerified: sql<boolean>`${users.emailVerifiedAt} is not null`,
        role: institutionUser.role,
        status: institutionUser.status,
        categoryId: institutionUser.categoryId,
        categoryName: categories.name,
        joinedAt: institutionUser.createdAt,
      })
      .from(institutionUser)
      .innerJoin(users, eq(users.id, institutionUser.userId))
      .leftJoin(categories, eq(categories.id, institutionUser.categoryId))
      .where(where)
      .orderBy(users.name)
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize)
    return paginate(rows, total, q.page, q.pageSize)
  }

  async updateMember(institutionId: string, userId: string, actorIsSuperAdmin: boolean, patch: { role?: Role; status?: 'active' | 'suspended'; categoryId?: string | null }, actorId: string, ip?: string) {
    await this.assertCategory(institutionId, patch.categoryId)
    return this.db.transaction(async (tx) => {
      // Lock this institution's admin memberships so two concurrent changes can't remove the last admin.
      const admins = await tx
        .select({ userId: institutionUser.userId })
        .from(institutionUser)
        .where(and(eq(institutionUser.institutionId, institutionId), eq(institutionUser.role, 'institution_admin'), eq(institutionUser.status, 'active')))
        .for('update')
      const [target] = await tx
        .select()
        .from(institutionUser)
        .where(and(eq(institutionUser.institutionId, institutionId), eq(institutionUser.userId, userId)))
        .limit(1)
      if (!target) throw new AppException(404, 'NOT_FOUND', 'Member not found')
      if (!actorIsSuperAdmin) {
        const [tu] = await tx.select({ s: users.isSuperAdmin }).from(users).where(eq(users.id, userId)).limit(1)
        if (tu?.s) throw new AppException(404, 'NOT_FOUND', 'Member not found')
      }

      const newRole = patch.role ?? target.role
      const newStatus = patch.status ?? target.status
      const losesAdmin = target.role === 'institution_admin' && target.status === 'active' && (newRole !== 'institution_admin' || newStatus !== 'active')
      if (losesAdmin && admins.length <= 1) {
        throw new AppException(409, 'LAST_ADMIN', 'An institution must keep at least one active administrator')
      }
      const [updated] = await tx
        .update(institutionUser)
        .set({ role: newRole, status: newStatus, categoryId: patch.categoryId === undefined ? target.categoryId : patch.categoryId, updatedAt: new Date() })
        .where(eq(institutionUser.id, target.id))
        .returning()
      await tx.insert(auditLogs).values({
        actorUserId: actorId,
        institutionId,
        action: 'membership.updated',
        entityType: 'user',
        entityId: userId,
        metadata: { from: { role: target.role, status: target.status, categoryId: target.categoryId }, to: { role: newRole, status: newStatus, categoryId: updated!.categoryId } },
        ip,
      })
      await this.cache.forget(institutionId, 'dashboard')
      return updated!
    })
  }

  async dashboard(institutionId: string, role: Role, userId: string) {
    if (role === 'institution_admin') {
      return this.cache.remember(institutionId, 'dashboard', 30, async () => {
        const [counts] = await this.db
          .select({
            students: sql<number>`count(*) filter (where ${institutionUser.role} = 'student' and ${institutionUser.status} = 'active')::int`,
            instructors: sql<number>`count(*) filter (where ${institutionUser.role} = 'instructor' and ${institutionUser.status} = 'active')::int`,
            admins: sql<number>`count(*) filter (where ${institutionUser.role} = 'institution_admin' and ${institutionUser.status} = 'active')::int`,
            suspended: sql<number>`count(*) filter (where ${institutionUser.status} = 'suspended')::int`,
          })
          .from(institutionUser)
          .innerJoin(users, eq(users.id, institutionUser.userId))
          .where(and(eq(institutionUser.institutionId, institutionId), eq(users.isSuperAdmin, false)))
        const [{ pending } = { pending: 0 }] = await this.db
          .select({ pending: count() })
          .from(invitations)
          .where(and(eq(invitations.institutionId, institutionId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), sql`${invitations.expiresAt} > now()`))
        const recent = await this.audit.recent(institutionId, 10)
        return { role, counts: { ...counts, pendingInvitations: pending }, recentActivity: recent }
      })
    }
    const [membership] = await this.db
      .select({ joinedAt: institutionUser.createdAt })
      .from(institutionUser)
      .where(and(eq(institutionUser.institutionId, institutionId), eq(institutionUser.userId, userId)))
      .limit(1)
    return { role, joinedAt: membership?.joinedAt ?? null }
  }

  async getForMember(institutionId: string) {
    const [row] = await this.db
      .select({ id: institutions.id, name: institutions.name, slug: institutions.slug, status: institutions.status, settings: institutions.settings })
      .from(institutions)
      .where(eq(institutions.id, institutionId))
      .limit(1)
    return row!
  }

  /* ------------------------------------------------------------ invitations */

  async invite(institution: typeof institutions.$inferSelect, emailAddress: string, role: Role, actorId: string, ip?: string, categoryId?: string | null) {
    await this.assertCategory(institution.id, categoryId)
    const [existing] = await this.db
      .select({ id: institutionUser.id })
      .from(institutionUser)
      .innerJoin(users, eq(users.id, institutionUser.userId))
      .where(and(eq(institutionUser.institutionId, institution.id), sql`lower(${users.email}) = ${emailAddress}`))
      .limit(1)
    if (existing) throw new AppException(409, 'ALREADY_MEMBER', 'This person is already a member of the institution')
    if (role === 'student') await this.billing.assertCanAddStudent(institution.id)

    const token = generateToken()
    try {
      // An expired but still-open invitation for the same email is replaced rather than blocking a new one.
      await this.db
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(and(eq(invitations.institutionId, institution.id), sql`lower(${invitations.email}) = ${emailAddress}`, isNull(invitations.acceptedAt), isNull(invitations.revokedAt), sql`${invitations.expiresAt} <= now()`))
      const [inv] = await this.db
        .insert(invitations)
        .values({ institutionId: institution.id, email: emailAddress, role, categoryId: categoryId ?? null, tokenHash: hashToken(token), invitedBy: actorId, expiresAt: new Date(Date.now() + 7 * DAY) })
        .returning()
      await this.mailer.send({
        to: emailAddress,
        subject: `You're invited to ${institution.name} on EduSphere`,
        text: `You have been invited to join ${institution.name} as ${role.replace('_', ' ')}.\n\nAccept the invitation: ${this.env.APP_URL}/accept-invitation?token=${token}\n\nThe invitation expires in 7 days. Sign in or create an account using ${emailAddress}.`,
      })
      await this.cache.forget(institution.id, 'dashboard')
      await this.audit.log({ actorUserId: actorId, institutionId: institution.id, action: 'invitation.created', entityType: 'invitation', entityId: inv!.id, metadata: { role }, ip })
      return { id: inv!.id, email: inv!.email, role: inv!.role, expiresAt: inv!.expiresAt }
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(409, 'ALREADY_INVITED', 'An invitation for this email is already pending')
      throw err
    }
  }

  async requireInstitution(id: string) {
    const [row] = await this.db.select().from(institutions).where(and(eq(institutions.id, id), isNull(institutions.deletedAt))).limit(1)
    if (!row) throw new AppException(404, 'NOT_FOUND', 'Institution not found')
    return row
  }

  categoriesOf(institutionId: string) {
    return this.db.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.institutionId, institutionId)).orderBy(categories.name)
  }

  /**
   * Adds someone straight into an institution (used by institution admins and the super admin).
   * An existing account joins immediately. For an unknown email, supplying a name and an initial
   * password creates the account; otherwise an invitation is sent.
   */
  async addMember(
    institution: typeof institutions.$inferSelect,
    input: { email: string; role: Role; categoryId?: string | null; name?: string; password?: string },
    actorId: string,
    ip?: string,
    actorIsSuperAdmin = false,
  ): Promise<{ mode: 'added' | 'created' | 'invited'; userId?: string }> {
    const emailAddress = input.email.trim().toLowerCase()
    await this.assertCategory(institution.id, input.categoryId)
    const [account] = await this.db.select().from(users).where(and(sql`lower(${users.email}) = ${emailAddress}`, isNull(users.deletedAt))).limit(1)
    if (account && account.status !== 'active') throw new AppException(409, 'ACCOUNT_UNAVAILABLE', 'This account is suspended')
    if (account ? !this.ownsEmail(account) && !account.isSuperAdmin : !(input.name && input.password)) {
      await this.invite(institution, emailAddress, input.role, actorId, ip, input.categoryId)
      return { mode: 'invited' }
    }
    if (account?.isSuperAdmin && !actorIsSuperAdmin) throw new AppException(403, 'FORBIDDEN', 'This account cannot be added to an institution')
    if (account) {
      const [existing] = await this.db.select({ id: institutionUser.id }).from(institutionUser).where(and(eq(institutionUser.institutionId, institution.id), eq(institutionUser.userId, account.id))).limit(1)
      if (existing) throw new AppException(409, 'ALREADY_MEMBER', 'This person is already a member of the institution')
    }
    if (input.role === 'student') await this.billing.assertCanAddStudent(institution.id)

    let userId = account?.id
    let created = false
    if (!userId) {
      const passwordHash = await this.passwords.hash(input.password!)
      try {
        const [u] = await this.db.insert(users).values({ name: input.name!, email: emailAddress, passwordHash }).returning({ id: users.id })
        userId = u!.id
        created = true
      } catch (err) {
        if (isUniqueViolation(err)) throw new AppException(409, 'EMAIL_TAKEN', 'An account with this email already exists')
        throw err
      }
    }
    await this.db.insert(institutionUser).values({ institutionId: institution.id, userId, role: input.role, categoryId: input.categoryId ?? null })
    await this.cache.forget(institution.id, 'dashboard')
    await this.audit.log({ actorUserId: actorId, institutionId: institution.id, action: 'member.added', entityType: 'user', entityId: userId, metadata: { role: input.role, accountCreated: created }, ip })
    return { mode: created ? 'created' : 'added', userId }
  }

  async listInvitations(institutionId: string) {
    return this.db
      .select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt })
      .from(invitations)
      .where(and(eq(invitations.institutionId, institutionId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), sql`${invitations.expiresAt} > now()`))
      .orderBy(desc(invitations.createdAt))
  }

  async revokeInvitation(institutionId: string, id: string, actorId: string, ip?: string) {
    // Scoped by institution id so an admin can never revoke another institution's invitation by guessing ids.
    const [row] = await this.db
      .update(invitations)
      .set({ revokedAt: new Date() })
      .where(and(eq(invitations.id, id), eq(invitations.institutionId, institutionId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning({ id: invitations.id })
    if (!row) throw new AppException(404, 'NOT_FOUND', 'Invitation not found')
    await this.cache.forget(institutionId, 'dashboard')
    await this.audit.log({ actorUserId: actorId, institutionId, action: 'invitation.revoked', entityType: 'invitation', entityId: id, ip })
  }

  async previewInvitation(token: string) {
    const [row] = await this.db
      .select({ institutionName: institutions.name, role: invitations.role, email: invitations.email, expiresAt: invitations.expiresAt, acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt })
      .from(invitations)
      .innerJoin(institutions, eq(institutions.id, invitations.institutionId))
      .where(eq(invitations.tokenHash, hashToken(token)))
      .limit(1)
    if (!row || row.acceptedAt || row.revokedAt || row.expiresAt < new Date()) {
      throw new AppException(404, 'INVALID_INVITATION', 'This invitation is invalid or has expired')
    }
    return { institutionName: row.institutionName, role: row.role, email: row.email }
  }

  async acceptInvitation(token: string, user: typeof users.$inferSelect, ip?: string) {
    return this.db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invitations)
        .where(and(eq(invitations.tokenHash, hashToken(token)), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        .for('update')
        .limit(1)
      if (!inv || inv.expiresAt < new Date()) throw new AppException(404, 'INVALID_INVITATION', 'This invitation is invalid or has expired')
      if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new AppException(403, 'INVITATION_EMAIL_MISMATCH', `This invitation was sent to a different email address`)
      }
      const [institution] = await tx.select().from(institutions).where(and(eq(institutions.id, inv.institutionId), isNull(institutions.deletedAt))).limit(1)
      if (!institution || institution.status !== 'active') throw new AppException(403, 'INSTITUTION_SUSPENDED', 'This institution is suspended')

      await tx.insert(institutionUser).values({ institutionId: inv.institutionId, userId: user.id, role: inv.role, categoryId: inv.categoryId }).onConflictDoNothing()
      await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id))
      // Receiving the emailed token proves ownership of the address.
      await tx.update(users).set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` }).where(eq(users.id, user.id))
      await tx.insert(auditLogs).values({ actorUserId: user.id, institutionId: inv.institutionId, action: 'invitation.accepted', entityType: 'invitation', entityId: inv.id, metadata: { role: inv.role }, ip })
      await this.cache.forget(inv.institutionId, 'dashboard')
      return { institutionId: inv.institutionId, role: inv.role }
    })
  }
}
