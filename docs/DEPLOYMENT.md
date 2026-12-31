# Deployment and operations guide

This is what to do before real people use EduSphere, and how to run it afterwards.

## 1. Before the first real user

| Check | How |
|-------|-----|
| Repository is private | GitHub, Settings, Danger Zone, Change visibility |
| Sample data is off | Remove `SEED_DEMO_DATA` and every `SEED_*` variable from the environment. This does **not** delete accounts that already exist: change their passwords or delete them. |
| Super admin account | Created by us and delivered to the customer. Change its password after the first sign-in. |
| Email works | Set `SMTP_URL` (for example `smtps://user:password@smtp.example.com`) and `MAIL_FROM`. Without it, invitations, verification and password-reset emails are only written to the log and nobody receives them. |
| PayPal is live | Follow section 8, then set `PAYPAL_MODE=live` with your **live** credentials. |
| `APP_URL` is your public address | For example `https://learn.example.com`. It is used in every email link. |
| Daily backups | Add the two GitHub secrets in section 11, then run the workflow once by hand. |

The backend prints a warning at startup for each of these that is wrong (look for lines starting with `APP_URL`, `SMTP_URL`, `SEED_DEMO_DATA`, `MIGRATE_ON_BOOT`).

## 2. Environment variables

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | yes | PostgreSQL connection string. |
| `DATABASE_URL_UNPOOLED` | no | Direct (non-pooled) connection used only for migrations, for hosts like Neon that pool. |
| `DATABASE_TLS` | no | Default `verify`: in production the database connection must be encrypted and its certificate valid. `off` is only for a database on a private network. |
| `REDIS_URL` | yes | Sessions and rate limits. Prefer a `rediss://` (encrypted) address. |
| `APP_URL` | yes in production | Public https address of the site. |
| `SMTP_URL`, `MAIL_FROM` | yes in production | Outgoing email. |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | to take payments | PayPal REST app credentials (section 8). Both must be set to switch online payments on. |
| `PAYPAL_MODE` | no (default `sandbox`) | `sandbox` = test money, `live` = real money. Must match the credentials. |
| `PORT` | no | Default 3000. |
| `SESSION_TTL_SECONDS` | no | Default 7 days. |
| `MIGRATE_ON_BOOT` | no | Default true. Applies pending migrations when the server starts. Set to `false` for Vercel **Preview**, because previews share the production database. |
| `SEED_DEMO_DATA` | no | Default false. Never true for real users. |
| `SEED_ADMIN_*`, `SEED_STUDENT_*` (`EMAIL`, `PASSWORD`) | no | Sample accounts for local development. Leave unset in production. |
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
- Passwords are stored only as scrypt hashes. Older, weaker hashes are upgraded at the next sign-in.
- Sign-in stops for 15 minutes after 5 failures from one address, or 30 for one account from anywhere. Sign-in and password endpoints are also rate limited per client (`AUTH_RATE_LIMIT`), everything else at 300 requests per minute per client. The counts live in Redis, so they hold across server copies.
- Every request is checked against a schema. Links must be http or https.
- With `SMTP_URL` set, an existing account whose email is not confirmed gets an invitation instead of being added to an institution directly, so nobody can claim access by registering with someone else's address.
- Every table has row level security on and no policy, so only the server's own database role can read it. A new table needs `.enableRLS()` in the schema; a test fails without it.
- Every institution-scoped query is filtered by the caller's own membership. Cross-institution access returns 404, and this is covered by tests.
- Security headers come from `@fastify/helmet` for the API and from `vercel.json` for the pages. If a page needs to call a new outside service, add it to `connect-src` there. The API docs page is neither served nor installed in production.
- Unexpected errors show a general message and a request id. The details are only in the server log.
- `npm audit` currently reports no known vulnerabilities in production dependencies. CI fails on a high one, and Dependabot proposes updates every week.

## 7. Known limits

- **Payments are one-off.** PayPal (optional, not available in every country) and payment by bank or wallet transfer (section 9). A paid plan lasts 30 days from payment. There is no automatic renewal or reminder yet: an institution pays a new invoice by choosing the plan again. Refunds are done in the PayPal dashboard and the invoice is then voided by hand.
- **No file uploads.** Lessons are text, video links or web links. Avatars and attachments need private object storage.
- **Email needs SMTP** (see above).
- **Changing a member's role to student** does not check the plan's student limit. Invitations do.
- **Docker Compose** is syntax-checked but has not been run end to end.

## 8. PayPal payments

Paid plans are charged through PayPal Checkout (Orders v2). With PayPal set up, choosing a paid plan creates an invoice and sends the administrator to PayPal. The plan switches on only after PayPal confirms the payment for exactly that invoice and amount. Card details and PayPal passwords never reach this server.

1. Sign in at <https://developer.paypal.com/dashboard/applications> with the PayPal **Business** account that should receive the money.
2. Open **Apps & Credentials**. Start with the **Sandbox** tab and create an app (type Merchant). Copy its **Client ID** and **Secret**.
3. Add two environment variables to the backend (Vercel: Project, Settings, Environment Variables; or your `.env`):
   - `PAYPAL_CLIENT_ID`
   - `PAYPAL_CLIENT_SECRET`
   - leave `PAYPAL_MODE` unset (or `sandbox`) while testing.
4. Redeploy. The Billing page now shows a "test mode" notice and the "Pay with PayPal" button. Pay with a sandbox buyer account from the **Sandbox, Accounts** page of the PayPal dashboard.
5. To take real money, switch to the **Live** tab, create a live app, and replace both values with the live Client ID and Secret. Set `PAYPAL_MODE=live` and redeploy.

`APP_URL` must be your public https address, because PayPal sends the payer back to `APP_URL/i/<institution>/billing`.

## 9. Payment by PalPay or bank transfer (no payment provider needed)

For places where PayPal and Stripe are not available, such as Gaza. No keys or secrets are involved.

1. Sign in as the super admin and open **Billing**, **Where customers send money**. The PalPay number starts as `0593661876`; change it there any time. Bank transfer details are optional (leave empty to hide that method).
2. When an institution picks a paid plan, it gets an invoice and chooses PalPay, bank transfer (or PayPal, if set up). Every detail of the chosen method is required: for PalPay their PalPay number and the transaction number, for a bank the account name, bank and transfer reference.
3. The invoice shows "awaiting confirmation", and the super admin's Billing page counts how many are waiting.
4. Check the money arrived. **Confirm payment** switches the plan on for 30 days. **Not received** clears the details and keeps the invoice open.

If PalPay and bank details are both cleared, no manual method is offered and the older behaviour applies (the plan switches on at once and the invoice is settled by hand).

## 10. Contact form (Web3Forms)

The sign-in page has a contact form that emails you through Web3Forms. It needs one public access key.

1. Go to <https://web3forms.com>, enter the email address that should receive messages, and create an access key. It is sent to that inbox.
2. Add it as an environment variable named `VITE_WEB3FORMS_ACCESS_KEY` on the **frontend** (Vercel: Project, Settings, Environment Variables).
3. Redeploy. Vite reads it when the site is built, so changing it needs a new build.

The key is public by design (it is visible in the page) and can only deliver messages to your own inbox. Without it the form shows "not switched on yet" and sends nothing.

## 11. Daily backups

`.github/workflows/backup.yml` runs every day at 01:17 UTC. It copies the database, restores the copy into an empty database to prove that it works, encrypts it, and keeps it for 30 days as a file on the workflow run. A failed run emails the repository owner.

Set up once, in GitHub under **Settings, Secrets and variables, Actions, New repository secret**:

| Secret | Value |
|--------|-------|
| `BACKUP_DATABASE_URL` | The **direct** connection string (Neon: Connect, with connection pooling switched off; Vercel calls it `DATABASE_URL_UNPOOLED`). |
| `BACKUP_PASSPHRASE` | A random passphrase of at least 32 characters. Keep a copy in a password manager: without it a backup cannot be opened. |

Then open **Actions, Daily database backup, Run workflow** to check it. While the repository is public, any GitHub user can download the encrypted file, so the passphrase is all that protects it. GitHub also pauses scheduled workflows in a public repository after 60 days without a commit.

To restore, download and unzip the file from the run, then:

```bash
gpg --decrypt edusphere-<date>.dump.gpg > edusphere.dump
pg_restore --no-owner --no-acl --exit-on-error --dbname "<connection string of an EMPTY database>" edusphere.dump
```

Restore into a new, empty database first, check it, and only then point `DATABASE_URL` at it.
