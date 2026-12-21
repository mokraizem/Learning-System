# EduSphere LMS

Enterprise multi-tenant SaaS Learning Management System.
Stack: NestJS + TypeScript, PostgreSQL, Redis, BullMQ, React, Vite, Tailwind.
(The original Laravel plan was replaced; see [docs/STACK_DECISIONS.md](docs/STACK_DECISIONS.md).)

## Milestone status

| # | Milestone | Status |
|---|-----------|--------|
| 1 | Foundation | **Done.** Backend and frontend run together and are tested. The Docker Compose file is syntax-checked but has not been run. |
| 2 | Authentication and multi-tenancy | **Done.** Sessions, CSRF, lockout, email verification, password reset, invitations, tenant isolation, platform admin console, institution admin pages. 45 backend and 8 frontend tests pass. Live sign-in on Vercel not yet tested. |
| 3 | Courses | **Done.** Categories, courses, sections, lessons (text, video link, web link), publish/unpublish/archive, reordering, role-based editing, sample catalogue in the seed. File uploads are deferred. 54 backend tests pass. |
| 4 | Enrollment and learning | **Done.** Self-enrolment, instructor/admin enrolment, lesson progress, automatic completion, lesson content locked until enrolled, rosters, My learning page. 61 backend tests pass. |
| 5 | Exams and assignments | Done |
| 6 | Certificates | Done |
| 7 | Billing | **Done.** Free/Pro/Enterprise plans, course and student limits, invoices settled by the platform admin. No card processor is connected. |
| 8 | Analytics | **Done.** Institution report: totals, daily activity chart, per-course progress and exam results, exam pass rates, learners gone quiet, CSV export. Instructors see only their courses. 88 backend tests pass. |
| 9 | Production readiness | **Done.** CI workflow, sign-in rate limiting, request ids and JSON logs, liveness check, startup warnings for unsafe settings, lazy-loaded pages and error screen, deployment guide with a go-live checklist: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). 95 backend and 16 frontend tests pass. |

## Prerequisites

- Node.js 22+
- PostgreSQL 16+ and Redis 7+ (or Docker and Docker Compose)

## Run with Docker

```bash
cp .env.example .env      # then set DB_PASSWORD
docker compose up --build
```

App at http://localhost:8080 (Nginx sends `/api` to the backend and the rest to Vite).
API docs at http://localhost:8080/api/docs.

## Run without Docker

```bash
# backend (needs PostgreSQL and Redis running)
cd backend
cp .env.example .env          # edit DATABASE_URL
npm ci
npm run dev                   # http://localhost:3000/api/v1/health

# frontend (second terminal)
cd frontend
npm ci
npm run dev                   # http://localhost:5173, proxies /api to localhost:8080 by default
```

Set `VITE_PROXY_TARGET=http://127.0.0.1:3000` when starting the frontend to point it directly at the backend.

## Tests and checks

```bash
cd backend
# tests use a separate database, edusphere_test, on the local PostgreSQL
TEST_DB_PASSWORD=<password of the edusphere role> npm test
npm run lint && npm run typecheck && npm run build

cd ../frontend
npm test && npm run lint && npm run typecheck && npm run build
```

## Demo accounts

On the sign-in page, choose **Student** or **Teacher / Admin** (the platform super admin can leave it empty). Created by `npm run db:seed` (in `backend/`) or by starting the backend with `SEED_DEMO_DATA=true`. Seeding is idempotent and **refuses to run when `NODE_ENV=production` unless `SEED_DEMO_DATA=true` is set explicitly**. These are demo passwords: never use them anywhere real.

| Role | Email | Password |
|------|-------|----------|
| Super admin (platform) | `admin@superadmin.com` | `superadmin12` |
| Institution admin | `admin@admin.com` | `adminadmin12` |
| Student | `student@student.com` | `studentstudent12` |

The institution admin, instructor and student belong to "EduSphere Demo Academy". The super admin is not a member of any institution.

### Backend environment variables

`DATABASE_URL`, `REDIS_URL` (required); `APP_URL` (used in email links); `SMTP_URL` (optional; without it mails are logged, not sent); `MIGRATE_ON_BOOT` (default true); `SEED_DEMO_DATA` (default false); `SESSION_TTL_SECONDS`, `AUTH_RATE_LIMIT`. See `backend/.env.example` and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Stack decisions and replacements](docs/STACK_DECISIONS.md)
