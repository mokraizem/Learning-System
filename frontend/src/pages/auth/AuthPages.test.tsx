import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RequireAuth, RequireSuperAdmin } from '../../components/AppLayout'
import { ToastProvider } from '../../components/ui'
import { api, ApiError, type Me } from '../../lib/api'
import { AuthProvider, safeRedirect } from '../../lib/auth'
import { LoginPage } from './AuthPages'

function renderAt(path: string, me: Me | null) {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/auth/me') {
      if (!me) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.')
      return { data: me } as never
    }
    throw new Error(`unexpected GET ${url}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth />}>
                <Route path="/secret" element={<p>secret page</p>} />
                <Route path="/platform" element={<RequireSuperAdmin />}>
                  <Route index element={<p>platform page</p>} />
                </Route>
              </Route>
              <Route path="/" element={<p>home</p>} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

const user = (isSuperAdmin: boolean): Me =>
  ({ user: { id: 'u1', name: 'Test', email: 't@example.com', emailVerified: true, isSuperAdmin }, memberships: [] }) as unknown as Me

describe('auth', () => {
  afterEach(() => vi.restoreAllMocks())

  it('redirects anonymous visitors to the login page', async () => {
    renderAt('/secret', null)
    expect(await screen.findByText('Sign in to your account')).toBeInTheDocument()
    expect(screen.queryByText('secret page')).not.toBeInTheDocument()
  })

  it('validates the login form before calling the API', async () => {
    renderAt('/login', null)
    await screen.findByText('Sign in to your account')
    const post = vi.spyOn(api, 'post')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter your password')).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it('shows the server error when login fails', async () => {
    renderAt('/login', null)
    await screen.findByText('Sign in to your account')
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'))
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.com')
    await userEvent.type(screen.getByLabelText('Password'), 'wrongwrong')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(screen.getByText('Email or password is incorrect.')).toBeInTheDocument())
  })

  it('keeps non-super-admins out of /platform', async () => {
    renderAt('/platform', user(false))
    expect(await screen.findByText('home')).toBeInTheDocument()
    expect(screen.queryByText('platform page')).not.toBeInTheDocument()
  })

  it('lets super admins into /platform', async () => {
    renderAt('/platform', user(true))
    expect(await screen.findByText('platform page')).toBeInTheDocument()
  })

  it('only allows same-site redirects', () => {
    expect(safeRedirect('/i/123/members')).toBe('/i/123/members')
    expect(safeRedirect('https://evil.example')).toBe('/')
    expect(safeRedirect('//evil.example')).toBe('/')
    expect(safeRedirect('/\\evil.example')).toBe('/')
    expect(safeRedirect(null)).toBe('/')
  })
})
