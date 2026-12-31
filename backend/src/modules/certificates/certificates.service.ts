import { randomInt } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { and, desc, eq, sql } from 'drizzle-orm'
import { AppException } from '../../common/http.js'
import { DB, type Database } from '../../database/database.module.js'
import { certificates, courses, enrollments, exams, users } from '../../database/schema/index.js'
import type { TenantContext } from '../../types/fastify.js'
import { AuditService } from '../audit/audit.service.js'
import { canManageCourse } from '../courses/permissions.js'

type Ctx = { t: TenantContext; userId: string; ip?: string }
type Cert = typeof certificates.$inferSelect
const notFound = (w: string) => new AppException(404, 'NOT_FOUND', `${w} not found`)
// No 0/O/1/I/L so a code can be read out or typed without mistakes.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-')

const view = (c: Cert) => ({
  id: c.id, code: c.code, courseId: c.courseId, recipientName: c.recipientName, courseTitle: c.courseTitle,
  institutionName: c.institutionName, issuedAt: c.issuedAt, revoked: !!c.revokedAt, revokedAt: c.revokedAt, revokedReason: c.revokedReason,
})

@Injectable()
export class CertificatesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  private async course(t: TenantContext, id: string) {
    const [c] = await this.db.select().from(courses).where(and(eq(courses.id, id), eq(courses.institutionId, t.institution.id))).limit(1)
    if (!c) throw notFound('Course')
    return c
  }
  private assertManages(c: { t: TenantContext; userId: string }, course: { instructorId: string | null; categoryId: string | null }) {
    if (!canManageCourse(c.t, c.userId, course))
      throw new AppException(403, 'FORBIDDEN', 'Only the course instructor or an administrator can do this')
  }

  /** A certificate needs every lesson done (a completed enrolment) and a pass in every published exam. */
  async eligibility(institutionId: string, courseId: string, userId: string) {
    const missing: string[] = []
    const [e] = await this.db.select({ status: enrollments.status }).from(enrollments).where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, userId), eq(enrollments.institutionId, institutionId))).limit(1)
    if (!e || e.status === 'dropped') return { eligible: false, missing: ['Enrol in this course'] }
    if (e.status !== 'completed') missing.push('Complete every lesson')
    const rows = await this.db
      .select({
        title: exams.title,
        passed: sql<boolean>`exists (select 1 from exam_attempts a where a.exam_id = ${sql.raw('"exams"."id"')} and a.user_id = ${userId} and a.status = 'submitted' and a.passed = true)`,
      })
      .from(exams)
      .where(and(eq(exams.courseId, courseId), eq(exams.institutionId, institutionId), eq(exams.status, 'published')))
    for (const r of rows) if (!r.passed) missing.push(`Pass the exam “${r.title}”`)
    return { eligible: missing.length === 0, missing }
  }

  /** The student's certificate for a course (if any) and what is still missing. */
  async forCourse(c: Ctx, courseId: string) {
    await this.course(c.t, courseId)
    const [cert] = await this.db.select().from(certificates).where(and(eq(certificates.courseId, courseId), eq(certificates.userId, c.userId))).limit(1)
    return { certificate: cert ? view(cert) : null, eligibility: cert ? { eligible: true, missing: [] } : await this.eligibility(c.t.institution.id, courseId, c.userId) }
  }

  /** Issue it once. Asking again returns the same certificate. */
  async claim(c: Ctx, courseId: string, recipientName: string) {
    const course = await this.course(c.t, courseId)
    const [existing] = await this.db.select().from(certificates).where(and(eq(certificates.courseId, courseId), eq(certificates.userId, c.userId))).limit(1)
    if (existing) return { certificate: view(existing) }
    const el = await this.eligibility(c.t.institution.id, courseId, c.userId)
    if (!el.eligible) throw new AppException(422, 'NOT_ELIGIBLE', `Not yet: ${el.missing.join('; ')}`)
    for (let i = 0; i < 5; i++) {
      const [row] = await this.db
        .insert(certificates)
        .values({ institutionId: c.t.institution.id, courseId, userId: c.userId, code: newCode(), recipientName, courseTitle: course.title, institutionName: c.t.institution.name })
        .onConflictDoNothing()
        .returning()
      if (row) {
        await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'certificate.issued', entityType: 'certificate', entityId: row.id, ip: c.ip })
        return { certificate: view(row) }
      }
      const [again] = await this.db.select().from(certificates).where(and(eq(certificates.courseId, courseId), eq(certificates.userId, c.userId))).limit(1)
      if (again) return { certificate: view(again) } // a parallel request won
    }
    throw new AppException(500, 'INTERNAL', 'Could not issue the certificate. Please try again.')
  }

  async mine(c: Ctx) {
    const rows = await this.db.select().from(certificates).where(and(eq(certificates.userId, c.userId), eq(certificates.institutionId, c.t.institution.id))).orderBy(desc(certificates.issuedAt))
    return { data: rows.map(view) }
  }

  /** Owners, and the admin or instructor who runs the course. */
  async detail(c: Ctx, id: string) {
    const [cert] = await this.db.select().from(certificates).where(and(eq(certificates.id, id), eq(certificates.institutionId, c.t.institution.id))).limit(1)
    if (!cert) throw notFound('Certificate')
    if (cert.userId !== c.userId) {
      if (c.t.membership.role === 'student') throw notFound('Certificate')
      const course = cert.courseId ? await this.course(c.t, cert.courseId) : null
      this.assertManages(c, course ?? { instructorId: null, categoryId: null })
    }
    return { certificate: view(cert) }
  }

  async forStaff(c: Ctx, courseId: string) {
    const course = await this.course(c.t, courseId)
    this.assertManages(c, course)
    const rows = await this.db
      .select({ cert: certificates, email: users.email })
      .from(certificates)
      .innerJoin(users, eq(users.id, certificates.userId))
      .where(and(eq(certificates.courseId, courseId), eq(certificates.institutionId, c.t.institution.id)))
      .orderBy(desc(certificates.issuedAt))
    return { data: rows.map((r) => ({ ...view(r.cert), email: r.email })) }
  }

  async revoke(c: Ctx, id: string, reason: string) {
    const [row] = await this.db
      .update(certificates)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(certificates.id, id), eq(certificates.institutionId, c.t.institution.id)))
      .returning()
    if (!row) throw notFound('Certificate')
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'certificate.revoked', entityType: 'certificate', entityId: id, ip: c.ip })
    return { certificate: view(row) }
  }

  async reinstate(c: Ctx, id: string) {
    const [row] = await this.db
      .update(certificates)
      .set({ revokedAt: null, revokedReason: null })
      .where(and(eq(certificates.id, id), eq(certificates.institutionId, c.t.institution.id)))
      .returning()
    if (!row) throw notFound('Certificate')
    await this.audit.log({ actorUserId: c.userId, institutionId: c.t.institution.id, action: 'certificate.reinstated', entityType: 'certificate', entityId: id, ip: c.ip })
    return { certificate: view(row) }
  }

  /** Public. Reveals only what is printed on the certificate. */
  async verify(code: string) {
    if (!/^[A-Z0-9-]{1,32}$/i.test(code.trim())) throw notFound('Certificate')
    const [cert] = await this.db.select().from(certificates).where(eq(certificates.code, code.trim().toUpperCase())).limit(1)
    if (!cert) throw notFound('Certificate')
    return { valid: !cert.revokedAt, recipientName: cert.recipientName, courseTitle: cert.courseTitle, institutionName: cert.institutionName, issuedAt: cert.issuedAt, revokedAt: cert.revokedAt }
  }
}
