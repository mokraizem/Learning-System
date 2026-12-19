import axios from 'axios'

/**
 * First-party SPA client for the Laravel API. Authentication uses Sanctum's
 * cookie/session flow, so no token is ever stored in localStorage.
 */
export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  withXSRFToken: true,
  headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
})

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
