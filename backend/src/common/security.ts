import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { ENV } from '../config/config.module.js'
import type { Env } from '../config/env.js'

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/** Tokens (sessions, reset links, invitations) are stored only as SHA-256 hashes. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function derive(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  )
}

const R = 8
const P = 3 // with N=32768 this is the OWASP minimum
const KEYLEN = 64

/** scrypt password hashing (Node built-in, no native dependency). Format: scrypt$N$r$p$salt$hash */
@Injectable()
export class PasswordService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async hash(password: string): Promise<string> {
    const N = this.env.PASSWORD_SCRYPT_N
    const salt = randomBytes(16)
    const key = await derive(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 256 * N * R })
    return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$')
  }

  /** True when a stored hash is weaker than what new passwords get, so it can be upgraded at the next sign-in. */
  needsRehash(stored: string): boolean {
    const [, n, r, p] = stored.split('$').map(Number)
    return !(n! >= this.env.PASSWORD_SCRYPT_N && r! >= R && p! >= P)
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const [scheme, n, r, p, saltB64, hashB64] = stored.split('$')
    if (scheme !== 'scrypt' || !n || !r || !p || !saltB64 || !hashB64) return false
    const N = Number(n)
    const expected = Buffer.from(hashB64, 'base64')
    const key = await derive(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N,
      r: Number(r),
      p: Number(p),
      maxmem: 256 * N * Number(r),
    })
    return timingSafeEqual(key, expected)
  }
}
