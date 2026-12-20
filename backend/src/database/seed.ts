import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { PasswordService } from '../common/security.js'
import type { Env } from '../config/env.js'
import { institutions, institutionUser, users } from './schema/index.js'

/**
 * Local/demo credentials. They are for development and demonstrations ONLY and are listed in the README.
 * The seeder hashes them at runtime; no plain-text password is ever stored in the database.
 */
export const DEMO_INSTITUTION = { name: 'EduSphere Demo Academy', slug: 'edusphere-demo-academy' }
export const DEMO_ACCOUNTS = [
  { email: 'admin@superadmin.com', name: 'Super Admin', password: 'superadmin12', superAdmin: true, role: null },
  { email: 'admin@admin.com', name: 'Demo Institution Admin', password: 'adminadmin12', superAdmin: false, role: 'institution_admin' },
  { email: 'instructor@instructor.com', name: 'Demo Instructor', password: 'instructorinstructor12', superAdmin: false, role: 'instructor' },
  { email: 'student@student.com', name: 'Demo Student', password: 'studentstudent12', superAdmin: false, role: 'student' },
] as const

/** Refuses to run in production unless the operator explicitly opted in with SEED_DEMO_DATA=true. */
export function assertSeedAllowed(env: Pick<Env, 'NODE_ENV' | 'SEED_DEMO_DATA'>) {
  if (env.NODE_ENV === 'production' && !env.SEED_DEMO_DATA) {
    throw new Error('Refusing to seed demo accounts in production. Set SEED_DEMO_DATA=true only for a demo deployment.')
  }
}

/** Idempotent: safe to run repeatedly. Existing accounts keep their (possibly changed) passwords. */
export async function seedDemoData(databaseUrl: string, env: Env) {
  assertSeedAllowed(env)
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
  const db = drizzle(pool)
  const passwords = new PasswordService(env)
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(727002)`)
      let [institution] = await tx.select().from(institutions).where(eq(institutions.slug, DEMO_INSTITUTION.slug)).limit(1)
      institution ??= (await tx.insert(institutions).values(DEMO_INSTITUTION).returning())[0]!

      for (const account of DEMO_ACCOUNTS) {
        let [user] = await tx.select().from(users).where(sql`lower(${users.email}) = ${account.email}`).limit(1)
        user ??= (
          await tx
            .insert(users)
            .values({
              email: account.email,
              name: account.name,
              passwordHash: await passwords.hash(account.password),
              isSuperAdmin: account.superAdmin,
              isDemo: true,
              emailVerifiedAt: new Date(),
            })
            .returning()
        )[0]!
        // The super admin stays platform-level: it is intentionally NOT an institution member.
        if (account.role) {
          const [member] = await tx
            .select({ id: institutionUser.id })
            .from(institutionUser)
            .where(and(eq(institutionUser.institutionId, institution.id), eq(institutionUser.userId, user.id)))
            .limit(1)
          if (!member) await tx.insert(institutionUser).values({ institutionId: institution.id, userId: user.id, role: account.role })
        }
      }
    })
  } finally {
    await pool.end()
  }
}
