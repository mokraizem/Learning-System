import { z } from 'zod'

const flag = (def: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(def)
    .transform((v) => v === 'true')

/** Optional setting where an empty value (as in a copied .env.example) means "not set". */
const optional = <T extends z.ZodTypeAny>(inner: T) => z.preprocess((v) => (v === '' ? undefined : v), inner.optional())
const seedEmail = optional(z.string().trim().toLowerCase().email())
const seedPassword = optional(z.string().min(10, 'Use at least 10 characters').max(128))

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /** "verify" (default) refuses an unencrypted or unverified database connection in production. "off" is only for a database on a private network. */
  DATABASE_TLS: z.enum(['verify', 'off']).default('verify'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  APP_NAME: z.string().default('EduSphere LMS'),
  APP_VERSION: z.string().default('0.1.0'),
  /** Public URL of the web app; used to build links in emails. */
  APP_URL: z.string().default('http://localhost:5173'),
  SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 7),
  /** Apply pending database migrations when the server starts. */
  MIGRATE_ON_BOOT: flag('true'),
  /**
   * Demo accounts are created only outside production, unless this is explicitly set to true.
   * Never enable it for a deployment that holds real users.
   */
  SEED_DEMO_DATA: flag('false'),
  /** Sign-in details of the seeded accounts. Never commit real values: an account is only created when both of its values are set. */
  SEED_SUPER_ADMIN_EMAIL: seedEmail,
  SEED_SUPER_ADMIN_PASSWORD: seedPassword,
  SEED_ADMIN_EMAIL: seedEmail,
  SEED_ADMIN_PASSWORD: seedPassword,
  SEED_STUDENT_EMAIL: seedEmail,
  SEED_STUDENT_PASSWORD: seedPassword,
  /** scrypt CPU/memory cost (power of two). Lowered in tests only. */
  PASSWORD_SCRYPT_N: z.coerce.number().int().min(1024).default(32768),
  MAIL_FROM: z.string().default('EduSphere <no-reply@edusphere.local>'),
  /** e.g. smtps://user:pass@smtp.example.com. Without it emails are only logged (development). */
  SMTP_URL: z.string().optional(),
  /** PayPal REST app credentials. Online payments are on only when both are set. */
  PAYPAL_CLIENT_ID: z.string().optional(),
  PAYPAL_CLIENT_SECRET: z.string().optional(),
  /** "sandbox" uses PayPal test money; "live" moves real money. */
  PAYPAL_MODE: z.enum(['sandbox', 'live']).default('sandbox'),
})

export type Env = z.infer<typeof schema>

/** Validates process.env once at startup so misconfiguration fails fast with a clear message. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source)
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Invalid environment configuration: ${details}`)
  }
  return parsed.data
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** In production, forces an encrypted connection with a checked certificate, whatever the connection string says. */
export function databaseUrl(env: Pick<Env, 'NODE_ENV' | 'DATABASE_URL' | 'DATABASE_TLS'>, raw: string = env.DATABASE_URL): string {
  if (env.NODE_ENV !== 'production' || env.DATABASE_TLS === 'off') return raw
  const url = new URL(raw)
  if (LOCAL_HOSTS.has(url.hostname)) return raw
  url.searchParams.delete('uselibpqcompat')
  url.searchParams.delete('ssl')
  url.searchParams.set('sslmode', 'verify-full')
  return url.toString()
}

/** Things that are legal but wrong for a real production deployment. Logged at startup, never fatal. */
export function productionWarnings(env: Env): string[] {
  if (env.NODE_ENV !== 'production') return []
  const out: string[] = []
  if (!/^https:\/\//.test(env.APP_URL)) out.push(`APP_URL is "${env.APP_URL}". Emails will contain broken links. Set it to your public https:// address.`)
  if (env.DATABASE_TLS === 'off') out.push('DATABASE_TLS is off. The database connection may be unencrypted. Only do this on a private network.')
  if (/^redis:\/\/(?!.*(localhost|127\.0\.0\.1))/.test(env.REDIS_URL)) out.push('REDIS_URL uses redis://, which is not encrypted. Use the rediss:// address if your Redis host offers one.')
  if (!env.SMTP_URL) out.push('SMTP_URL is not set. Invitation, verification and password-reset emails are only written to the log, so nobody receives them.')
  if (env.SEED_DEMO_DATA) out.push('SEED_DEMO_DATA is true. Sample data is created at startup. Switch it off before real users sign up.')
  if (env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_MODE === 'sandbox') out.push('PayPal is in sandbox mode: payments use test money. Set PAYPAL_MODE=live with live credentials to take real payments.')
  if (!env.MIGRATE_ON_BOOT) out.push('MIGRATE_ON_BOOT is false. Run the migrations yourself before deploying a new version.')
  return out
}
