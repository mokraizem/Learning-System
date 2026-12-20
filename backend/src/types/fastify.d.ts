import 'fastify'
import type { institutions, institutionUser, users } from '../database/schema/index.js'

export interface AuthContext {
  user: typeof users.$inferSelect
  sid: string
  csrf: string
}

export interface TenantContext {
  institution: typeof institutions.$inferSelect
  membership: typeof institutionUser.$inferSelect
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext
    tenant?: TenantContext
  }
}
