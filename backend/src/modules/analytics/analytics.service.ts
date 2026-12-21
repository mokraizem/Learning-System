import { Inject, Injectable } from '@nestjs/common'
import { sql } from 'drizzle-orm'
import { DB, type Database } from '../../database/database.module.js'
import type { TenantContext } from '../../types/fastify.js'

type Ctx = { t: TenantContext; userId: string }

/**
 * Read-only reporting for one institution. Administrators see everything; an instructor sees only the courses
 * they teach. Every query is limited to the institution first, then to that course scope.
 */
@Injectable()
export class AnalyticsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async overview(c: Ctx, days: number) {
    const inst = c.t.institution.id
    const admin = c.t.membership.role === 'institution_admin'
    // `sc` is the set of courses this person may report on.
    const sc = admin
      ? sql`select id from courses where institution_id = ${inst}`
      : sql`select id from courses where institution_id = ${inst} and instructor_id = ${c.userId}`

    const q = async <T>(query: ReturnType<typeof sql>) => (await this.db.execute(query)).rows as T[]

    const [totals] = await q<{
      courses: number; published: number; learners: number; enrollments: number; completed: number
      attempts: number; avg_score: number | null; passed: number; certificates: number; submitted: number; graded: number
    }>(sql`
      with sc as (${sc})
      select
        (select count(*)::int from sc) as courses,
        (select count(*)::int from courses where id in (select id from sc) and status = 'published') as published,
        (select count(distinct user_id)::int from enrollments where course_id in (select id from sc) and status <> 'dropped') as learners,
        (select count(*)::int from enrollments where course_id in (select id from sc) and status <> 'dropped') as enrollments,
        (select count(*)::int from enrollments where course_id in (select id from sc) and status = 'completed') as completed,
        (select count(*)::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id in (select id from sc) and a.status = 'submitted') as attempts,
        (select round(avg(a.score))::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id in (select id from sc) and a.status = 'submitted') as avg_score,
        (select count(*)::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id in (select id from sc) and a.status = 'submitted' and a.passed) as passed,
        (select count(*)::int from certificates where course_id in (select id from sc) and revoked_at is null) as certificates,
        (select count(*)::int from submissions s join assignments x on x.id = s.assignment_id where x.course_id in (select id from sc)) as submitted,
        (select count(*)::int from submissions s join assignments x on x.id = s.assignment_id where x.course_id in (select id from sc) and s.status = 'graded') as graded
    `)

    const timeline = await q<{ day: string; enrollments: number; lessons: number; exams: number }>(sql`
      with sc as (${sc}), d as (select generate_series(current_date - ${days - 1}::int, current_date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from enrollments where course_id in (select id from sc) and enrolled_at::date = d.day) as enrollments,
        (select count(*)::int from lesson_progress where course_id in (select id from sc) and completed_at::date = d.day) as lessons,
        (select count(*)::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id in (select id from sc) and a.status = 'submitted' and a.submitted_at::date = d.day) as exams
      from d order by d.day`)

    const courseRows = await q<{
      id: string; title: string; status: string; enrolled: number; completed: number; avg_progress: number
      attempts: number; avg_score: number | null; certificates: number
    }>(sql`
      select c.id, c.title, c.status,
        (select count(*)::int from enrollments en where en.course_id = c.id and en.status <> 'dropped') as enrolled,
        (select count(*)::int from enrollments en where en.course_id = c.id and en.status = 'completed') as completed,
        coalesce((
          select round(avg(100.0 * (select count(*) from lesson_progress lp where lp.course_id = c.id and lp.user_id = en.user_id) / nullif((select count(*) from lessons l where l.course_id = c.id), 0)))::int
          from enrollments en where en.course_id = c.id and en.status <> 'dropped'), 0) as avg_progress,
        (select count(*)::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id = c.id and a.status = 'submitted') as attempts,
        (select round(avg(a.score))::int from exam_attempts a join exams e on e.id = a.exam_id where e.course_id = c.id and a.status = 'submitted') as avg_score,
        (select count(*)::int from certificates ce where ce.course_id = c.id and ce.revoked_at is null) as certificates
      from courses c where c.institution_id = ${inst} and c.id in (${sc})
      order by enrolled desc, c.title`)

    const examRows = await q<{ id: string; title: string; course_title: string; attempts: number; students: number; avg_score: number | null; pass_rate: number | null; pass_score: number }>(sql`
      select e.id, e.title, c.title as course_title, e.pass_score,
        count(a.id)::int as attempts, count(distinct a.user_id)::int as students,
        round(avg(a.score))::int as avg_score,
        round(100.0 * count(a.id) filter (where a.passed) / nullif(count(a.id), 0))::int as pass_rate
      from exams e join courses c on c.id = e.course_id
      left join exam_attempts a on a.exam_id = e.id and a.status = 'submitted'
      where e.institution_id = ${inst} and e.course_id in (${sc}) and e.status = 'published'
      group by e.id, c.title order by c.title, e.title`)

    // Enrolled, unfinished, and nothing completed for a week (or ever, after a week of being enrolled).
    const quiet = await q<{ user_id: string; name: string; email: string; course_id: string; course_title: string; last_activity: string | null; percent: number }>(sql`
      select u.id as user_id, u.name, u.email, c.id as course_id, c.title as course_title,
        (select max(lp.completed_at) from lesson_progress lp where lp.course_id = c.id and lp.user_id = en.user_id) as last_activity,
        coalesce((select round(100.0 * count(*) / nullif((select count(*) from lessons l where l.course_id = c.id), 0))::int from lesson_progress lp where lp.course_id = c.id and lp.user_id = en.user_id), 0) as percent
      from enrollments en join users u on u.id = en.user_id join courses c on c.id = en.course_id
      where en.institution_id = ${inst} and en.course_id in (${sc}) and en.status = 'active' and c.status = 'published'
        and en.enrolled_at < now() - interval '7 days'
        and coalesce((select max(lp.completed_at) from lesson_progress lp where lp.course_id = c.id and lp.user_id = en.user_id), en.enrolled_at) < now() - interval '7 days'
      order by last_activity asc nulls first limit 10`)

    const t = totals!
    const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 100))
    return {
      days,
      scope: admin ? 'institution' : 'own_courses',
      totals: {
        courses: t.courses, publishedCourses: t.published, learners: t.learners, enrollments: t.enrollments, completions: t.completed,
        completionRate: pct(t.completed, t.enrollments), examAttempts: t.attempts, averageExamScore: t.avg_score, examPassRate: pct(t.passed, t.attempts),
        certificates: t.certificates, submissions: t.submitted, graded: t.graded,
      },
      timeline: timeline.map((r) => ({ day: r.day, enrollments: r.enrollments, lessons: r.lessons, exams: r.exams })),
      courses: courseRows.map((r) => ({
        id: r.id, title: r.title, status: r.status, enrolled: r.enrolled, completed: r.completed, completionRate: pct(r.completed, r.enrolled),
        averageProgress: r.avg_progress, examAttempts: r.attempts, averageExamScore: r.avg_score, certificates: r.certificates,
      })),
      exams: examRows.map((r) => ({ id: r.id, title: r.title, courseTitle: r.course_title, passScore: r.pass_score, attempts: r.attempts, students: r.students, averageScore: r.avg_score, passRate: r.pass_rate })),
      quietLearners: quiet.map((r) => ({ userId: r.user_id, name: r.name, email: r.email, courseId: r.course_id, courseTitle: r.course_title, lastActivity: r.last_activity, percent: r.percent })),
    }
  }

  /** Whole-platform report for super admins. */
  async platform(days: number) {
    const q = async <T>(query: ReturnType<typeof sql>) => (await this.db.execute(query)).rows as T[]
    const [t] = await q<{
      institutions: number; users: number; students: number; courses: number; enrollments: number; completions: number
      attempts: number; avg_score: number | null; certificates: number; active_learners: number
    }>(sql`
      select
        (select count(*)::int from institutions where deleted_at is null) as institutions,
        (select count(*)::int from users where deleted_at is null) as users,
        (select count(distinct user_id)::int from institution_user where role = 'student' and status = 'active') as students,
        (select count(*)::int from courses) as courses,
        (select count(*)::int from enrollments where status <> 'dropped') as enrollments,
        (select count(*)::int from enrollments where status = 'completed') as completions,
        (select count(*)::int from exam_attempts where status = 'submitted') as attempts,
        (select round(avg(score))::int from exam_attempts where status = 'submitted') as avg_score,
        (select count(*)::int from certificates where revoked_at is null) as certificates,
        (select count(distinct user_id)::int from lesson_progress where completed_at > now() - ${days + ' days'}::interval) as active_learners
    `)
    const timeline = await q<{ day: string; signups: number; enrollments: number; lessons: number }>(sql`
      with d as (select generate_series(current_date - ${days - 1}::int, current_date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*)::int from users where deleted_at is null and created_at::date = d.day) as signups,
        (select count(*)::int from enrollments where enrolled_at::date = d.day) as enrollments,
        (select count(*)::int from lesson_progress where completed_at::date = d.day) as lessons
      from d order by d.day`)
    const inst = await q<{ id: string; name: string; status: string; plan: string; students: number; courses: number; enrollments: number; completions: number; last_activity: string | null }>(sql`
      select i.id, i.name, i.status,
        coalesce((select p.name from subscriptions s join plans p on p.id = s.plan_id where s.institution_id = i.id and s.status = 'active'), 'Free') as plan,
        (select count(*)::int from institution_user m where m.institution_id = i.id and m.role = 'student' and m.status = 'active') as students,
        (select count(*)::int from courses c where c.institution_id = i.id) as courses,
        (select count(*)::int from enrollments e where e.institution_id = i.id and e.status <> 'dropped') as enrollments,
        (select count(*)::int from enrollments e where e.institution_id = i.id and e.status = 'completed') as completions,
        (select max(lp.completed_at) from lesson_progress lp where lp.institution_id = i.id) as last_activity
      from institutions i where i.deleted_at is null order by students desc, i.name limit 50`)
    const top = await q<{ id: string; title: string; institution_name: string; enrolled: number; completed: number }>(sql`
      select c.id, c.title, i.name as institution_name,
        count(e.id) filter (where e.status <> 'dropped')::int as enrolled,
        count(e.id) filter (where e.status = 'completed')::int as completed
      from courses c join institutions i on i.id = c.institution_id and i.deleted_at is null
      left join enrollments e on e.course_id = c.id
      group by c.id, i.name order by enrolled desc, c.title limit 8`)
    const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 100))
    const x = t!
    return {
      days,
      totals: {
        institutions: x.institutions, users: x.users, students: x.students, courses: x.courses, enrollments: x.enrollments, completions: x.completions,
        completionRate: pct(x.completions, x.enrollments), examAttempts: x.attempts, averageExamScore: x.avg_score, certificates: x.certificates, activeLearners: x.active_learners,
      },
      timeline,
      institutions: inst.map((r) => ({ id: r.id, name: r.name, status: r.status, plan: r.plan, students: r.students, courses: r.courses, enrollments: r.enrollments, completionRate: pct(r.completions, r.enrollments), lastActivity: r.last_activity })),
      topCourses: top.map((r) => ({ id: r.id, title: r.title, institutionName: r.institution_name, enrolled: r.enrolled, completionRate: pct(r.completed, r.enrolled) })),
    }
  }
}
