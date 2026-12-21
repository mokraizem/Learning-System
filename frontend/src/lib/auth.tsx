import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { api, ApiError, type Me } from './api'

interface AuthState {
  me: Me | null
  isLoading: boolean
  /** `check` runs on the signed-in user before the session is kept; return a message to reject the sign-in. */
  login: (email: string, password: string, check?: (me: Me) => string | null) => Promise<Me>
  register: (input: { name: string; email: string; password: string }) => Promise<Me>
  logout: () => Promise<void>
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['me'],
    queryFn: async (): Promise<Me | null> => {
      try {
        return (await api.get<Me>('/auth/me')).data
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null
        throw err
      }
    },
    staleTime: 10_000,
    // Pick up new memberships (for example a freshly created institution) without signing in again.
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    retry: false,
  })

  const loginM = useMutation({
    mutationFn: async (v: { email: string; password: string; check?: (me: Me) => string | null }) => {
      const me = (await api.post<Me>('/auth/login', { email: v.email, password: v.password })).data
      const problem = v.check?.(me) ?? null
      if (problem) {
        // Wrong sign-in type: end the session we just opened so nothing stays signed in.
        await api.post('/auth/logout').catch(() => undefined)
        throw new ApiError(403, 'ROLE_MISMATCH', problem)
      }
      return me
    },
    onSuccess: (me) => qc.setQueryData(['me'], me),
  })
  const registerM = useMutation({
    mutationFn: async (v: { name: string; email: string; password: string }) => (await api.post<Me>('/auth/register', v)).data,
    onSuccess: (me) => qc.setQueryData(['me'], me),
  })
  const logoutM = useMutation({
    mutationFn: async () => {
      await api.post('/auth/logout')
    },
    onSettled: () => {
      // Drop every cached query so nothing from this session is visible to the next user.
      qc.clear()
      qc.setQueryData(['me'], null)
    },
  })

  const value = useMemo<AuthState>(
    () => ({
      me: query.data ?? null,
      isLoading: query.isPending,
      login: (email, password, check) => loginM.mutateAsync({ email, password, check }),
      register: (input) => registerM.mutateAsync(input),
      logout: () => logoutM.mutateAsync(),
      refresh: async () => {
        await qc.invalidateQueries({ queryKey: ['me'] })
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.data, query.isPending],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

/** Only same-site relative paths are honoured, so a crafted ?redirect= can't send users elsewhere. */
export function safeRedirect(value: string | null | undefined, fallback = '/'): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : fallback
}
