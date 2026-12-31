import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger, type PipeTransform } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'

/** Error carrying a stable machine-readable code, rendered as { error: { code, message, details } }. */
export class AppException extends HttpException {
  constructor(
    status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ code, message, details }, status)
  }
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'TOO_MANY_REQUESTS',
}

/** What people see for framework errors. Their own wording can name routes, parsers or libraries, so it is never passed on. */
const DEFAULT_MESSAGES: Record<number, string> = {
  401: 'Please sign in',
  403: 'You do not have permission to do this',
  404: 'Not found',
  413: 'The request is too large',
  429: 'Too many requests. Please wait a moment and try again.',
}
const genericMessage = (status: number) => DEFAULT_MESSAGES[status] ?? (status >= 500 ? 'Something went wrong' : 'The request could not be processed')

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions')

  catch(exception: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>()

    // Our own errors are written for the person reading them.
    if (exception instanceof AppException) {
      const { code, message, details } = exception
      return reply.status(exception.getStatus()).send({ error: { code, message, ...(details ? { details } : {}) } })
    }

    // Errors raised by Fastify and its plugins (rate limit, oversized body, malformed JSON) carry their own status.
    const status = exception instanceof HttpException ? exception.getStatus() : (exception as { statusCode?: unknown } | null)?.statusCode
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.status(status).send({ error: { code: DEFAULT_CODES[status] ?? 'BAD_REQUEST', message: genericMessage(status) } })
    }

    this.logger.error(`[${reply.request.id}] ${exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)}`)
    // The id lets support find this exact failure in the logs.
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', requestId: reply.request.id } })
  }
}

/** PostgreSQL text cannot hold a NUL character, so it is refused up front instead of failing in the database. */
function hasNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\0')
  if (typeof value !== 'object' || value === null) return false
  return Object.entries(value).some(([k, v]) => k.includes('\0') || hasNul(v))
}

/** A web address that is safe to show as a link: `javascript:`, `data:` and other schemes are refused. */
export const webUrl = (max: number) => z.string().trim().url().max(max).refine((v) => /^https?:\/\//i.test(v), 'Use an address that starts with https:// or http://')

export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    if (hasNul(value)) throw new AppException(400, 'VALIDATION_ERROR', 'The request contains characters that are not allowed')
    const result = this.schema.safeParse(value ?? {})
    if (!result.success) {
      throw new AppException(
        400,
        'VALIDATION_ERROR',
        'The request is invalid',
        result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      )
    }
    return result.data
  }
}

interface Page<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number }
}

export function paginate<T>(data: T[], total: number, page: number, pageSize: number): Page<T> {
  return { data, meta: { page, pageSize, total } }
}

/** True for a PostgreSQL unique-violation error (also when wrapped by Drizzle). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } }
  return e?.code === '23505' || e?.cause?.code === '23505'
}
