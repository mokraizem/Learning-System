import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger, type PipeTransform } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import type { z } from 'zod'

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

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions')

  catch(exception: unknown, host: ArgumentsHost) {
    const reply = host.switchToHttp().getResponse<FastifyReply>()

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      const body = exception.getResponse()
      const obj = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
      const rawMessage = typeof body === 'string' ? body : (obj.message ?? exception.message)
      const message = Array.isArray(rawMessage) ? rawMessage.join('; ') : String(rawMessage)
      const code = typeof obj.code === 'string' ? obj.code : (DEFAULT_CODES[status] ?? 'ERROR')
      return reply.status(status).send({ error: { code, message, ...(obj.details ? { details: obj.details } : {}) } })
    }

    // Errors raised by Fastify and its plugins (rate limit, oversized body, malformed JSON) carry their own status.
    const status = (exception as { statusCode?: unknown } | null)?.statusCode
    if (typeof status === 'number' && status >= 400 && status < 500) {
      const message = exception instanceof Error ? exception.message : 'The request could not be processed'
      return reply.status(status).send({ error: { code: DEFAULT_CODES[status] ?? 'BAD_REQUEST', message: status === 429 ? 'Too many requests. Please wait a moment and try again.' : message } })
    }

    this.logger.error(`[${reply.request.id}] ${exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)}`)
    // The id lets support find this exact failure in the logs.
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', requestId: reply.request.id } })
  }
}

export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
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

export interface Page<T> {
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
