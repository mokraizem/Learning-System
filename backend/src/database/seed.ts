import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { PasswordService } from '../common/security.js'
import type { Env } from '../config/env.js'
import { assignments, categories, courses, enrollments, examOptions, examQuestions, exams, institutions, institutionUser, lessonProgress, lessons, sections, users } from './schema/index.js'

export const DEMO_INSTITUTION = { name: 'EduSphere Demo Academy', slug: 'edusphere-demo-academy' }

/**
 * Accounts to seed. Sign-in details come from the environment only, never from this repository.
 * An account whose email or password is not set is skipped.
 */
export function demoAccounts(env: Env) {
  const all = [
    { email: env.SEED_SUPER_ADMIN_EMAIL, password: env.SEED_SUPER_ADMIN_PASSWORD, name: 'Super Admin', superAdmin: true, role: null },
    { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD, name: 'Demo Institution Admin', superAdmin: false, role: 'institution_admin' as const },
    { email: env.SEED_STUDENT_EMAIL, password: env.SEED_STUDENT_PASSWORD, name: 'Demo Student', superAdmin: false, role: 'student' as const },
  ]
  return all.flatMap(({ email, password, ...rest }) => (email && password ? [{ ...rest, email, password }] : []))
}

/** Refuses to run in production unless the operator explicitly opted in with SEED_DEMO_DATA=true. */
export function assertSeedAllowed(env: Pick<Env, 'NODE_ENV' | 'SEED_DEMO_DATA'>) {
  if (env.NODE_ENV === 'production' && !env.SEED_DEMO_DATA) {
    throw new Error('Refusing to seed demo data in production. Set SEED_DEMO_DATA=true only for a demo deployment.')
  }
}

/** Idempotent: safe to run repeatedly. Existing accounts keep their (possibly changed) passwords. */
export async function seedDemoData(databaseUrl: string, env: Env) {
  assertSeedAllowed(env)
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
  const db = drizzle(pool)
  const passwords = new PasswordService(env)
  const accounts = demoAccounts(env)
  const userIds: Partial<Record<'institution_admin' | 'student', string>> = {}
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(727002)`)
      let [institution] = await tx.select().from(institutions).where(eq(institutions.slug, DEMO_INSTITUTION.slug)).limit(1)
      institution ??= (await tx.insert(institutions).values(DEMO_INSTITUTION).returning())[0]!

      for (const account of accounts) {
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
          userIds[account.role] = user.id
          const [member] = await tx
            .select({ id: institutionUser.id })
            .from(institutionUser)
            .where(and(eq(institutionUser.institutionId, institution.id), eq(institutionUser.userId, user.id)))
            .limit(1)
          if (!member) await tx.insert(institutionUser).values({ institutionId: institution.id, userId: user.id, role: account.role })
        }
      }

      // Sample catalogue, created once per institution and only if it has no courses yet.
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(courses).where(eq(courses.institutionId, institution.id))
      if (n === 0) {
        const adminId = userIds.institution_admin
        const cats = await tx
          .insert(categories)
          .values([
            { institutionId: institution.id, name: 'Technology', slug: 'technology' },
            { institutionId: institution.id, name: 'Business', slug: 'business' },
          ])
          .returning()
        // The demo administrator needs a category, otherwise they would see no courses.
        if (adminId) await tx.update(institutionUser).set({ categoryId: cats[0]!.id }).where(and(eq(institutionUser.institutionId, institution.id), eq(institutionUser.userId, adminId)))
        for (const c of SAMPLE_COURSES) {
          const [course] = await tx
            .insert(courses)
            .values({
              institutionId: institution.id,
              categoryId: cats.find((x) => x.slug === c.category)!.id,
              instructorId: adminId ?? null,
              title: c.title,
              slug: c.slug,
              summary: c.summary,
              description: c.description,
              level: c.level,
              status: c.status,
              publishedAt: c.status === 'published' ? new Date() : null,
            })
            .returning()
          for (const [si, sec] of c.sections.entries()) {
            const [section] = await tx.insert(sections).values({ institutionId: institution.id, courseId: course!.id, title: sec.title, position: si + 1 }).returning()
            await tx.insert(lessons).values(
              sec.lessons.map((l, li) => ({ institutionId: institution.id, courseId: course!.id, sectionId: section!.id, title: l.title, content: l.content, durationMinutes: l.minutes, position: li + 1 })),
            )
          }
        }
        // Sample learning data: the demo student is enrolled in the first course with two lessons done.
        const studentId = userIds.student
        const [first] = await tx.select({ id: courses.id }).from(courses).where(and(eq(courses.institutionId, institution.id), eq(courses.slug, SAMPLE_COURSES[0]!.slug))).limit(1)
        if (first) {
          const [exam] = await tx.insert(exams).values({ institutionId: institution.id, courseId: first.id, title: 'Web basics quiz', description: 'Check what you learned about how the web works.', status: 'published', passScore: 60, maxAttempts: 3, timeLimitMinutes: 15 }).returning()
          for (const [qi, q] of SAMPLE_QUESTIONS.entries()) {
            const [question] = await tx.insert(examQuestions).values({ institutionId: institution.id, examId: exam!.id, type: q.type, prompt: q.prompt, points: q.points, position: qi + 1 }).returning()
            await tx.insert(examOptions).values(q.options.map((o, oi) => ({ institutionId: institution.id, questionId: question!.id, text: o.text, isCorrect: o.ok, position: oi + 1 })))
          }
          await tx.insert(assignments).values({
            institutionId: institution.id, courseId: first.id, title: 'Build your first page', status: 'published', maxPoints: 100,
            instructions: 'Create a simple HTML page about a topic you like. Submit a short description of it, or a link to where it is hosted.',
            dueAt: new Date(Date.now() + 14 * 86_400_000),
          })
        }
        if (studentId && first) {
          await tx.insert(enrollments).values({ institutionId: institution.id, courseId: first.id, userId: studentId }).onConflictDoNothing()
          const done = await tx.select({ id: lessons.id }).from(lessons).where(eq(lessons.courseId, first.id)).orderBy(lessons.position).limit(2)
          for (const l of done) await tx.insert(lessonProgress).values({ institutionId: institution.id, courseId: first.id, lessonId: l.id, userId: studentId }).onConflictDoNothing()
        }
      }
    })
  } finally {
    await pool.end()
  }
}

const SAMPLE_COURSES = [
  {
    title: 'Web Development Fundamentals',
    slug: 'web-development-fundamentals',
    category: 'technology',
    level: 'beginner' as const,
    status: 'published' as const,
    summary: 'Learn how the web works and build your first pages.',
    description: 'A friendly introduction to HTML, CSS and JavaScript. By the end you will have built and published a small website.',
    sections: [
      {
        title: 'How the web works',
        lessons: [
          { title: 'Browsers, servers and URLs', minutes: 10, content: 'When you type a URL, your browser asks a server for a page. The server answers with HTML, which the browser renders.' },
          { title: 'Your first HTML page', minutes: 15, content: 'HTML describes the structure of a page using elements such as headings, paragraphs and links.' },
        ],
      },
      {
        title: 'Styling with CSS',
        lessons: [
          { title: 'Selectors and properties', minutes: 12, content: 'CSS rules select elements and set properties such as colour, spacing and layout.' },
          { title: 'Layout with flexbox', minutes: 18, content: 'Flexbox arranges items in a row or column and distributes the space between them.' },
        ],
      },
    ],
  },
  {
    title: 'Project Management Essentials',
    slug: 'project-management-essentials',
    category: 'business',
    level: 'intermediate' as const,
    status: 'published' as const,
    summary: 'Plan, run and close projects with confidence.',
    description: 'Scope, schedule, risk and communication: the core skills every project manager uses.',
    sections: [
      {
        title: 'Planning',
        lessons: [
          { title: 'Defining scope', minutes: 14, content: 'A clear scope states what is in, what is out, and how success will be measured.' },
          { title: 'Estimating and scheduling', minutes: 16, content: 'Break work into tasks, estimate each, and sequence them using dependencies.' },
        ],
      },
    ],
  },
  {
    title: 'Data Literacy (draft)',
    slug: 'data-literacy',
    category: 'technology',
    level: 'beginner' as const,
    status: 'draft' as const,
    summary: 'A work in progress, visible to staff only.',
    description: 'This draft shows how unpublished courses are hidden from students.',
    sections: [{ title: 'Getting started', lessons: [{ title: 'What is data?', minutes: 8, content: 'Draft content.' }] }],
  },
]

const SAMPLE_QUESTIONS = [
  { type: 'single' as const, prompt: 'Which language describes the structure of a web page?', points: 2, options: [{ text: 'HTML', ok: true }, { text: 'CSS', ok: false }, { text: 'SQL', ok: false }] },
  { type: 'multiple' as const, prompt: 'Which of these are web browsers?', points: 2, options: [{ text: 'Firefox', ok: true }, { text: 'Safari', ok: true }, { text: 'Postgres', ok: false }] },
  { type: 'true_false' as const, prompt: 'CSS is used to style web pages.', points: 1, options: [{ text: 'True', ok: true }, { text: 'False', ok: false }] },
]
