import type { FastifyReply } from 'fastify'
import type { Env } from '../../config/env.js'

export const CSRF_COOKIE = 'XSRF-TOKEN'

export function sessionCookieName(env: Env): string {
  // The __Host- prefix makes browsers require Secure + Path=/ and reject a Domain attribute.
  return env.NODE_ENV === 'production' ? '__Host-sid' : 'sid'
}

export function setSessionCookies(reply: FastifyReply, env: Env, sid: string, csrf: string) {
  const secure = env.NODE_ENV === 'production'
  const maxAge = env.SESSION_TTL_SECONDS
  reply.setCookie(sessionCookieName(env), sid, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge })
  // Readable by the SPA, which echoes it in the X-XSRF-TOKEN header (double-submit check against the session).
  reply.setCookie(CSRF_COOKIE, csrf, { httpOnly: false, secure, sameSite: 'lax', path: '/', maxAge })
}

export function clearSessionCookies(reply: FastifyReply, env: Env) {
  reply.clearCookie(sessionCookieName(env), { path: '/' })
  reply.clearCookie(CSRF_COOKIE, { path: '/' })
}
