import axios from 'axios'

/**
 * First-party SPA client for the API. Authentication is a server-side session in an httpOnly cookie
 * (nothing is stored in localStorage); state-changing requests echo the XSRF-TOKEN cookie in a header.
 */
export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  withXSRFToken: true,
  xsrfCookieName: 'XSRF-TOKEN',
  xsrfHeaderName: 'X-XSRF-TOKEN',
  headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
})

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: { path: string; message: string }[]

  constructor(status: number, code: string, message: string, details?: { path: string; message: string }[]) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

api.interceptors.response.use(
  (r) => r,
  (err: unknown) => {
    if (axios.isAxiosError(err) && err.response?.data && typeof err.response.data === 'object' && 'error' in err.response.data) {
      const e = (err.response.data as { error: { code: string; message: string; details?: ApiError['details'] } }).error
      return Promise.reject(new ApiError(err.response.status, e.code, e.message, e.details))
    }
    return Promise.reject(err)
  },
)

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (axios.isAxiosError(err) && !err.response) return 'Cannot reach the server. Check your connection and try again.'
  return 'Something went wrong. Please try again.'
}

/* ------------------------------------------------------------------- types */

export type Role = 'institution_admin' | 'instructor' | 'student'
export type Status = 'active' | 'suspended'

export interface User {
  id: string
  name: string
  email: string
  emailVerified: boolean
  isSuperAdmin: boolean
}
export interface Membership {
  institutionId: string
  name: string
  slug: string
  institutionStatus: Status
  role: Role
  membershipStatus: Status
  categoryId: string | null
  categoryName: string | null
}
export interface Me {
  user: User
  memberships: Membership[]
  csrfToken: string
}
export interface Paged<T> {
  data: T[]
  meta: { page: number; pageSize: number; total: number }
}
export interface HealthResponse {
  status: 'ok' | 'degraded'
  app: string
  version: string
  checks: Record<string, 'ok' | 'fail'>
}

export async function fetchHealth(): Promise<HealthResponse> {
  const { data } = await api.get<HealthResponse>('/health')
  return data
}

export const roleLabel: Record<Role, string> = {
  institution_admin: 'Administrator',
  instructor: 'Instructor',
  student: 'Student',
}
