import { useMutation } from '@tanstack/react-query'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { api, errorMessage, roleLabel, type Membership } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Aurora, LiveStatus } from './fx'
import { InstitutionSwitcher } from './InstitutionSwitcher'
import { Button, Loading, useToast } from './ui'

interface InstitutionCtx {
  membership: Membership
}
const InstitutionContext = createContext<InstitutionCtx | null>(null)

export function useInstitution(): Membership {
  const ctx = useContext(InstitutionContext)
  if (!ctx) throw new Error('useInstitution must be used inside an institution route')
  return ctx.membership
}

export const isPendingRole = (m: Membership) => m.role !== 'student' && !m.categoryId

function PendingRole() {
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-3xl border border-black/5 bg-white/70 p-8 text-center shadow-sm">
      <h1 className="text-xl font-semibold text-slate-900">Waiting for your category</h1>
      <p className="mt-3 text-sm text-slate-600">Your account is not assigned to a category yet. The platform administrator does that. Until then you cannot see courses, exams or other content. Your dashboard, members and billing pages still work.</p>
    </div>
  )
}

/** Resolves :institutionId against the caller's own memberships. The server re-checks every request. */
export function InstitutionRoute({ children }: { children?: ReactNode }) {
  const { me } = useAuth()
  const match = useMatch('/i/:institutionId/*')
  const membership = me?.memberships.find((m) => m.institutionId === match?.params.institutionId)
  const loc = useLocation()
  if (!membership) return <Navigate to="/" replace />
  // Teachers and admins see no courses or content until the platform administrator assigns their category.
  const pending = isPendingRole(membership)
  const open = /^\/i\/[^/]+\/?(members|billing|settings)?\/?$/.test(loc.pathname)
  return <InstitutionContext.Provider value={{ membership }}>{pending && !open ? <PendingRole /> : (children ?? <Outlet />)}</InstitutionContext.Provider>
}

export function RequireAuth() {
  const { me, isLoading } = useAuth()
  const loc = useLocation()
  if (isLoading) return <Loading label="Loading your workspace…" />
  if (!me) return <Navigate to={`/login?redirect=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  return <Outlet />
}

export function RequireSuperAdmin() {
  const { me } = useAuth()
  if (!me?.user.isSuperAdmin) return <Navigate to="/" replace />
  return <Outlet />
}

/** Sends people to the right home: platform admins to /platform, everyone else to their first active institution. */
export function HomeRedirect() {
  const { me } = useAuth()
  if (!me) return null
  if (me.user.isSuperAdmin) return <Navigate to="/platform" replace />
  const first = me.memberships.find((m) => m.membershipStatus === 'active' && m.institutionStatus === 'active') ?? me.memberships[0]
  return <Navigate to={first ? `/i/${first.institutionId}` : '/welcome'} replace />
}

interface NavItem {
  to: string
  label: string
  end?: boolean
}

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `flex items-center rounded-2xl px-3.5 py-2.5 text-sm font-medium transition duration-300 ${
    isActive ? 'btn-primary text-white' : 'text-slate-700 hover:translate-x-0.5 hover:bg-white/70'
  }`

function NavSection({ title, items, onNavigate }: { title: string; items: NavItem[]; onNavigate: () => void }) {
  return (
    <div className="mb-6">
      <p className="mb-2 px-3 text-xs font-semibold tracking-wide text-slate-500">{title}</p>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.to}>
            <NavLink to={i.to} end={i.end} className={linkCls} onClick={onNavigate}>
              {i.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function AppLayout() {
  const { me, logout } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const loc = useLocation()
  const match = useMatch('/i/:institutionId/*')
  const [menuOpen, setMenuOpen] = useState(false)
  const resend = useMutation({
    mutationFn: async () => {
      await api.post('/auth/resend-verification')
    },
    onSuccess: () => toast.success('Verification email sent'),
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!me) return null

  const institutionId = match?.params.institutionId
  const current = me.memberships.find((m) => m.institutionId === institutionId)
  const close = () => setMenuOpen(false)

  const platformNav: NavItem[] = [
    { to: '/platform', label: 'Overview', end: true },
    { to: '/platform/institutions', label: 'Institutions' },
    { to: '/platform/users', label: 'Users' },
    { to: '/platform/analytics', label: 'Analytics' },
    { to: '/platform/billing', label: 'Billing' },
    { to: '/platform/audit', label: 'Audit log' },
  ]
  const base = institutionId ? `/i/${institutionId}` : ''
  const institutionNav: NavItem[] = !current
    ? []
    : isPendingRole(current)
      ? [
          { to: base, label: 'Dashboard', end: true },
          ...(current.role === 'institution_admin' ? [{ to: `${base}/members`, label: 'Members' }, { to: `${base}/billing`, label: 'Billing' }, { to: `${base}/settings`, label: 'Settings' }] : []),
        ]
    : current.role === 'institution_admin'
      ? [
          { to: base, label: 'Dashboard', end: true },
          { to: `${base}/courses`, label: 'Courses' },
          { to: `${base}/analytics`, label: 'Analytics' },
          { to: `${base}/members`, label: 'Members' },
          { to: `${base}/billing`, label: 'Billing' },
          { to: `${base}/settings`, label: 'Settings' },
        ]
      : [
          { to: base, label: 'Dashboard', end: true },
          { to: `${base}/courses`, label: 'Courses' },
          ...(current.role === 'instructor' ? [{ to: `${base}/analytics`, label: 'Analytics' }] : []),
          ...(current.role === 'student' ? [{ to: `${base}/learning`, label: 'My learning' }, { to: `${base}/certificates`, label: 'Certificates' }] : []),
        ]

  async function signOut() {
    await logout()
    navigate('/login', { replace: true })
  }

  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col overflow-y-auto px-4 py-6">
      <Link to="/" onClick={close} className="mb-8 px-3 text-xl font-semibold tracking-tight text-navy-900">
        EduSphere
      </Link>
      {me.user.isSuperAdmin && <NavSection title="Platform" items={platformNav} onNavigate={close} />}
      {current && <NavSection title={current.name} items={institutionNav} onNavigate={close} />}
      <NavSection title="Account" items={[{ to: '/profile', label: 'Profile' }]} onNavigate={close} />
    </nav>
  )

  return (
    <div className="min-h-screen md:flex">
      <Aurora calm parallax />
      <aside className="hidden w-72 shrink-0 p-3 md:block"><div className="glass sticky top-3 h-[calc(100vh-1.5rem)] overflow-hidden rounded-[28px]">{sidebar}</div></aside>
      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={close} aria-hidden="true" />
          <aside className="glass absolute inset-y-2 left-2 w-64 overflow-hidden rounded-3xl">{sidebar}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-3 z-30 mx-3 mt-3 flex items-center gap-3 rounded-full px-4 py-2.5 md:mx-0 md:mr-3 sm:px-6">
          <button
            type="button"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
            </svg>
          </button>

          {me.memberships.length > 0 && <InstitutionSwitcher memberships={me.memberships} currentId={institutionId} />}

          <div className="ml-auto flex items-center gap-3">
            <LiveStatus />
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-slate-900">{me.user.name}</p>
              <p className="text-xs text-slate-500">{me.user.isSuperAdmin ? 'Platform administrator' : current ? roleLabel[current.role] : me.user.email}</p>
            </div>
            <Button variant="secondary" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </header>

        {!me.user.emailVerified && (
          <div className="flex flex-wrap items-center gap-3 bg-amber-50 px-4 py-2 text-sm text-amber-900 sm:px-6">
            <span>Please verify your email address.</span>
            <button type="button" className="font-medium underline disabled:opacity-60" disabled={resend.isPending} onClick={() => resend.mutate()}>
              Resend verification email
            </button>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
          <div key={loc.pathname} className="page-in">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}
