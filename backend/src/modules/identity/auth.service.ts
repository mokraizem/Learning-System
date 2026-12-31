import { Inject, Injectable } from '@nestjs/common'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import type { Redis } from 'ioredis'
import { AppException, isUniqueViolation } from '../../common/http.js'
import { generateToken, hashToken, PasswordService } from '../../common/security.js'
import { ENV } from '../../config/config.module.js'
import type { Env } from '../../config/env.js'
import { DB, type Database } from '../../database/database.module.js'
import { authTokens, categories, institutions, institutionUser, users } from '../../database/schema/index.js'
import { REDIS } from '../../redis/redis.module.js'
import { AuditService } from '../audit/audit.service.js'
import { MailerService } from '../notifications/mailer.service.js'
import { SessionService } from './session.service.js'

type User = typeof users.$inferSelect

const HOUR = 60 * 60 * 1000
const MAX_FAILED_LOGINS = 5
/** Across every address, so a password can't be guessed by spreading tries over many machines. */
const MAX_FAILED_LOGINS_PER_ACCOUNT = 30
const LOCKOUT_SECONDS = 15 * 60
// A real hash verified against when the account does not exist, so response time doesn't reveal it.
let dummyHash: Promise<string> | undefined

export function publicUser(u: User) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    emailVerified: u.emailVerifiedAt !== null,
    isSuperAdmin: u.isSuperAdmin,
    createdAt: u.createdAt,
  }
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mailer: MailerService,
    private readonly audit: AuditService,
  ) {}

  async register(input: { name: string; email: string; password: string }, ip?: string) {
    const passwordHash = await this.passwords.hash(input.password)
    let user: User
    try {
      ;[user] = await this.db
        .insert(users)
        .values({ name: input.name, email: input.email, passwordHash })
        .returning()
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(409, 'EMAIL_TAKEN', 'An account with this email already exists')
      throw err
    }
    await this.sendVerification(user)
    await this.audit.log({ actorUserId: user.id, action: 'auth.registered', entityType: 'user', entityId: user.id, ip })
    return { user, ...(await this.sessions.create(user.id)) }
  }

  /** Counts one sign-in attempt. False once the limit is used up; the wait runs from the last counted attempt. */
  private async takeAttempt(key: string, max: number): Promise<boolean> {
    const n = await this.redis.incr(key)
    if (n <= max) await this.redis.expire(key, LOCKOUT_SECONDS)
    return n <= max
  }

  async login(emailAddress: string, password: string, ip?: string) {
    const throttleKey = `throttle:login:${hashToken(emailAddress)}:${ip ?? 'unknown'}`
    const accountKey = `throttle:login-account:${hashToken(emailAddress)}`
    // Counted before the password is checked, so many requests sent at the same moment can't slip past the limit.
    if (!(await this.takeAttempt(throttleKey, MAX_FAILED_LOGINS)) || !(await this.takeAttempt(accountKey, MAX_FAILED_LOGINS_PER_ACCOUNT))) {
      throw new AppException(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again in a few minutes.')
    }

    const [user] = await this.db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${emailAddress}`, isNull(users.deletedAt)))
      .limit(1)

    dummyHash ??= this.passwords.hash('dummy-password-for-timing')
    const ok = user ? await this.passwords.verify(password, user.passwordHash) : (await this.passwords.verify(password, await dummyHash), false)
    if (!user || !ok) {
      await this.audit.log({ action: 'auth.login_failed', metadata: { reason: user ? 'bad_password' : 'unknown_user' }, ip })
      throw new AppException(401, 'INVALID_CREDENTIALS', 'Invalid email or password')
    }
    if (user.status !== 'active') throw new AppException(403, 'ACCOUNT_SUSPENDED', 'This account is suspended')

    await this.redis.del(throttleKey, accountKey)
    const upgraded = this.passwords.needsRehash(user.passwordHash) ? { passwordHash: await this.passwords.hash(password) } : {}
    await this.db.update(users).set({ lastLoginAt: new Date(), ...upgraded }).where(eq(users.id, user.id))
    await this.audit.log({ actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, ip })
    return { user, ...(await this.sessions.create(user.id)) }
  }

  async me(user: User, csrf: string) {
    const memberships = await this.db
      .select({
        institutionId: institutions.id,
        name: institutions.name,
        slug: institutions.slug,
        institutionStatus: institutions.status,
        role: institutionUser.role,
        membershipStatus: institutionUser.status,
        categoryId: institutionUser.categoryId,
        categoryName: categories.name,
      })
      .from(institutionUser)
      .innerJoin(institutions, eq(institutions.id, institutionUser.institutionId))
      .leftJoin(categories, eq(categories.id, institutionUser.categoryId))
      .where(and(eq(institutionUser.userId, user.id), isNull(institutions.deletedAt)))
      .orderBy(institutions.name)
    return { user: publicUser(user), memberships, csrfToken: csrf }
  }

  private async issueToken(userId: string, type: 'email_verification' | 'password_reset', ttlMs: number) {
    const token = generateToken()
    await this.db.insert(authTokens).values({ userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) })
    return token
  }

  async sendVerification(user: User) {
    if (user.emailVerifiedAt) return
    const token = await this.issueToken(user.id, 'email_verification', 24 * HOUR)
    await this.mailer.send({
      to: user.email,
      subject: 'Verify your EduSphere email',
      text: `Hi ${user.name},\n\nConfirm your email address: ${this.env.APP_URL}/verify-email?token=${token}\n\nThis link expires in 24 hours.`,
    })
  }

  /** Consumes a one-time token atomically; returns the owning user id or null when invalid/used/expired. */
  private async consumeToken(token: string, type: 'email_verification' | 'password_reset'): Promise<string | null> {
    const [row] = await this.db
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.type, type), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())),
      )
      .returning({ userId: authTokens.userId })
    return row?.userId ?? null
  }

  async verifyEmail(token: string) {
    const userId = await this.consumeToken(token, 'email_verification')
    if (!userId) throw new AppException(400, 'INVALID_TOKEN', 'This verification link is invalid or has expired')
    await this.db.update(users).set({ emailVerifiedAt: new Date(), updatedAt: new Date() }).where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)))
    await this.audit.log({ actorUserId: userId, action: 'auth.email_verified', entityType: 'user', entityId: userId })
  }

  async forgotPassword(emailAddress: string, ip?: string) {
    // Always behaves the same to the caller so accounts can't be enumerated; limited per address.
    const key = `throttle:forgot:${hashToken(emailAddress)}`
    const count = await this.redis.incr(key)
    if (count === 1) await this.redis.expire(key, 3600)
    if (count > 3) return
    const [user] = await this.db
      .select()
      .from(users)
      .where(and(sql`lower(${users.email}) = ${emailAddress}`, isNull(users.deletedAt), eq(users.status, 'active')))
      .limit(1)
    if (!user) return
    const token = await this.issueToken(user.id, 'password_reset', HOUR)
    await this.mailer.send({
      to: user.email,
      subject: 'Reset your EduSphere password',
      text: `Hi ${user.name},\n\nReset your password: ${this.env.APP_URL}/reset-password?token=${token}\n\nThe link expires in 1 hour. If you didn't ask for this, ignore this email.`,
    })
    await this.audit.log({ actorUserId: user.id, action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id, ip })
  }

  async resetPassword(token: string, newPassword: string, ip?: string) {
    const userId = await this.consumeToken(token, 'password_reset')
    if (!userId) throw new AppException(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired')
    const passwordHash = await this.passwords.hash(newPassword)
    await this.db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId))
    await this.sessions.destroyAllForUser(userId)
    await this.audit.log({ actorUserId: userId, action: 'auth.password_reset', entityType: 'user', entityId: userId, ip })
  }

  async changePassword(user: User, current: string, next: string, ip?: string) {
    if (!(await this.passwords.verify(current, user.passwordHash))) {
      throw new AppException(400, 'INVALID_CREDENTIALS', 'Current password is incorrect')
    }
    const passwordHash = await this.passwords.hash(next)
    await this.db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, user.id))
    await this.sessions.destroyAllForUser(user.id)
    await this.audit.log({ actorUserId: user.id, action: 'auth.password_changed', entityType: 'user', entityId: user.id, ip })
    return this.sessions.create(user.id)
  }

  async updateProfile(user: User, name: string) {
    const [updated] = await this.db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, user.id)).returning()
    return publicUser(updated!)
  }
}
