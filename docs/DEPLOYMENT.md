# Deployment and operations guide

This is what to do before real people use EduSphere, and how to run it afterwards.

## 1. Before the first real user

| Check | How |
|-------|-----|
| Repository is private | GitHub, Settings, Danger Zone, Change visibility |
| Demo accounts are gone | Remove `SEED_DEMO_DATA` from the environment. Then sign in as `admin@superadmin.com` and change the password, or delete the three demo users in the database. Removing the variable does **not** delete accounts that already exist. |
| Real super admin exists | Create your own account, then set `is_super_admin = true` for it in the database (there is deliberately no sign-up path to this role). |
| Email works | Set `SMTP_URL` (for example `smtps://user:password@smtp.example.com`) and `MAIL_FROM`. Without it, invitations, verification and password-reset emails are only written to the log and nobody receives them. |
| `APP_URL` is your public address | For example `https://learn.example.com`. It is used in every email link. |
| Database backups | Turn on automated backups and point-in-time recovery with your database host (Neon: project settings, Backups). Do a test restore once. |

The backend prints a warning at startup for each of these that is wrong (look for lines starting with `APP_URL`, `SMTP_URL`, `SEED_DEMO_DATA`, `MIGRATE_ON_BOOT`).

## 2. Environment variables

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | yes | PostgreSQL connection string. |
| `DATABASE_URL_UNPOOLED` | no | Direct (non-pooled) connection used only for migrations, for hosts like Neon that pool. |
| `REDIS_URL` | yes | Sessions, rate limits and queues. |
| `APP_URL` | yes in production | Public https address of the site. |
| `SMTP_URL`, `MAIL_FROM` | yes in production | Outgoing email. |
| `PORT` | no | Default 3000. |
| `SESSION_TTL_SECONDS` | no | Default 7 days. |
| `MIGRATE_ON_BOOT` | no | Default true. Applies pending migrations when the server starts. |
| `SEED_DEMO_DATA` | no | Default false. Never true for real users. |
| `AUTH_RATE_LIMIT` | no | Sign-in, register and password requests per minute per client. Default 20. |

## 3. Deploying on Vercel

`vercel.json` defines two services: the backend (container) and the frontend (Vite). Connect the GitHub repository to a Vercel project, set the variables above under Project Settings, Environment Variables, and deploy. A new deployment is needed for a changed variable to take effect.

Health checks:

- `GET /api/v1/health/live` answers as long as the process is up. Use this for restarts.
- `GET /api/v1/health` also checks PostgreSQL and Redis and returns 503 if either is down. Use this for status pages and uptime monitoring.

## 4. Releases, migrations and rollback

1. Every push runs CI (`.github/workflows/ci.yml`): typecheck, lint, tests against real PostgreSQL and Redis, build and a dependency audit. Do not deploy a red commit.
2. Migrations are SQL files in `backend/drizzle/` and run at startup (`MIGRATE_ON_BOOT`). They only move forward. Write them so the previous version of the app still works with the new schema (add columns before using them, remove them a release later). That makes a code rollback safe.
3. To roll back, promote the previous deployment in Vercel. Do not edit or delete an applied migration file.

## 5. Logs and support

- In production every request is logged as one JSON line: `requestId`, `method`, `path`, `status`, `ms` (query strings are left out because they can contain tokens).
- Every response carries an `x-request-id` header. When someone reports an error, an unexpected 500 shows the same id in its body (`error.requestId`); search the logs for it.
- Audit trail: institution and platform actions are recorded and visible to admins (Audit log).

## 6. Security summary

- Sessions are httpOnly, `Secure` and `SameSite=Lax` cookies in Redis. State-changing requests need a matching CSRF token. Nothing is stored in localStorage.
- Passwords use scrypt. Accounts lock after repeated failures. Sign-in and password endpoints are rate limited per client (`AUTH_RATE_LIMIT`), everything else at 300 requests per minute per client.
- Every institution-scoped query is filtered by the caller's own membership. Cross-institution access returns 404, and this is covered by tests.
- Security headers come from `@fastify/helmet`. The API docs page is not served in production.
- `npm audit` currently reports no known vulnerabilities in production dependencies. CI fails on a high one.

## 7. Known limits

- **No online payments.** Billing has plans, limits and invoices, but invoices are marked paid by a platform administrator. Taking cards needs a payment provider account (for example Stripe) and its keys.
- **No file uploads.** Lessons are text, video links or web links. Avatars and attachments need private object storage.
- **Email needs SMTP** (see above).
- **Changing a member's role to student** does not check the plan's student limit. Invitations do.
- **Docker Compose** is syntax-checked but has not been run end to end.
- **Backups and restore** are the database host's job; test them.
