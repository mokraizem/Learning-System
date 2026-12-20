import { z } from 'zod'

const flag = (def: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(def)
    .transform((v) => v === 'true')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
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
  /** scrypt CPU/memory cost (power of two). Lowered in tests only. */
  PASSWORD_SCRYPT_N: z.coerce.number().int().min(1024).default(32768),
  MAIL_FROM: z.string().default('EduSphere <no-reply@edusphere.local>'),
  /** e.g. smtps://user:pass@smtp.example.com. Without it emails are only logged (development). */
  SMTP_URL: z.string().optional(),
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
