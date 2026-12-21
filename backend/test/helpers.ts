import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import { and, eq, sql } from 'drizzle-orm'
import type { LightMyRequestResponse } from 'fastify'
import type { Redis } from 'ioredis'
import { createApp } from '../src/app.factory.js'
import { PasswordService } from '../src/common/security.js'
import { DB, type Database } from '../src/database/database.module.js'
import { categories, institutions, institutionUser, users } from '../src/database/schema/index.js'
import { MailerService } from '../src/modules/notifications/mailer.service.js'
import { REDIS } from '../src/redis/redis.module.js'

export const PASSWORD = 'password-1234'

export async function startApp(): Promise<NestFastifyApplication> {
  const app = await createApp()
  await app.init()
  await app.getHttpAdapter().getInstance().ready()
  return app
}

export async function resetState(app: NestFastifyApplication) {
  const db = app.get<Database>(DB)
  await db.execute(sql`truncate table platform_settings, invoices, subscriptions, certificates, submissions, assignments, exam_attempts, exam_options, exam_questions, exams, lesson_progress, enrollments, lessons, sections, courses, categories, audit_logs, auth_tokens, invitations, institution_user, institutions, users restart identity cascade`)
  await app.get<Redis>(REDIS).flushdb()
  app.get(MailerService).outbox.length = 0
}

export function tokenFromMail(app: NestFastifyApplication, to: string): string {
  const mails = app.get(MailerService).outbox.filter((m) => m.to === to)
  const last = mails.at(-1)
  const match = last?.text.match(/token=([A-Za-z0-9_-]+)/)
  if (!match) throw new Error(`No email with a token was sent to ${to}`)
  return match[1]!
}

/** A tiny cookie-aware HTTP client on top of Fastify's inject(), mimicking a browser session. */
export class Client {
  cookies = new Map<string, string>()
  constructor(readonly app: NestFastifyApplication) {}

  private absorb(res: LightMyRequestResponse) {
    const raw = res.headers['set-cookie']
    const list = Array.isArray(raw) ? raw : raw ? [raw] : []
    for (const c of list) {
      const pair = c.split(';')[0]!
      const i = pair.indexOf('=')
      const key = pair.slice(0, i)
      const value = pair.slice(i + 1)
      if (value === '' || /Expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(key)
      else this.cookies.set(key, decodeURIComponent(value))
    }
  }

  async req(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown, opts: { csrf?: boolean | string } = {}) {
    const headers: Record<string, string> = {}
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
    if (opts.csrf !== false) {
      const token = typeof opts.csrf === 'string' ? opts.csrf : this.cookies.get('XSRF-TOKEN')
      if (token) headers['x-xsrf-token'] = token
    }
    const res = await this.app.inject({ method, url: `/api/v1${url}`, headers, payload: body as object | undefined })
    this.absorb(res)
    return res
  }
  get = (url: string) => this.req('GET', url)
  post = (url: string, body?: unknown, opts?: { csrf?: boolean | string }) => this.req('POST', url, body, opts)
  patch = (url: string, body?: unknown) => this.req('PATCH', url, body)
  put = (url: string, body?: unknown) => this.req('PUT', url, body)
  del = (url: string) => this.req('DELETE', url)

  async login(email: string, password = PASSWORD) {
    const res = await this.post('/auth/login', { email, password })
    if (res.statusCode !== 200) throw new Error(`login failed for ${email}: ${res.statusCode} ${res.body}`)
    return this
  }
}

export async function createUser(
  app: NestFastifyApplication,
  email: string,
  opts: { name?: string; superAdmin?: boolean; status?: 'active' | 'suspended' } = {},
) {
  const db = app.get<Database>(DB)
  const passwordHash = await app.get(PasswordService).hash(PASSWORD)
  const [user] = await db
    .insert(users)
    .values({ email, name: opts.name ?? email.split('@')[0]!, passwordHash, isSuperAdmin: opts.superAdmin ?? false, status: opts.status ?? 'active', emailVerifiedAt: new Date() })
    .returning()
  return user!
}

export async function createInstitution(app: NestFastifyApplication, name: string, status: 'active' | 'suspended' = 'active') {
  const [row] = await app.get<Database>(DB).insert(institutions).values({ name, slug: name.toLowerCase().replace(/\W+/g, '-'), status }).returning()
  return row!
}

/** Staff get a default "General" category unless one is given. Pass null to leave them without any category. */
export async function addMember(app: NestFastifyApplication, institutionId: string, userId: string, role: 'institution_admin' | 'instructor' | 'student', categoryId?: string | null) {
  const db = app.get<Database>(DB)
  let cat = categoryId
  if (cat === undefined && role !== 'student') {
    const [existing] = await db.select().from(categories).where(and(eq(categories.institutionId, institutionId), eq(categories.slug, 'general'))).limit(1)
    cat = existing?.id ?? (await createCategory(app, institutionId, 'General')).id
  }
  await db.insert(institutionUser).values({ institutionId, userId, role, categoryId: cat ?? null })
}

export async function createCategory(app: NestFastifyApplication, institutionId: string, name: string) {
  const [row] = await app.get<Database>(DB).insert(categories).values({ institutionId, name, slug: name.toLowerCase().replace(/\W+/g, '-') }).returning()
  return row!
}

export async function loggedIn(app: NestFastifyApplication, email: string) {
  return new Client(app).login(email)
}
