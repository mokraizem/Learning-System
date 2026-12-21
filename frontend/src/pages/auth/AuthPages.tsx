import { Aurora } from '../../components/fx'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { Button, Card, Field, FormError, Input, Loading, useToast } from '../../components/ui'
import { api, errorMessage, roleLabel, type Me, type Role } from '../../lib/api'
import { safeRedirect, useAuth } from '../../lib/auth'
import { LandingNav, LandingSections } from './Landing'

function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10 lg:justify-between lg:px-16">
      <Aurora parallax />

      {/* Hero, large screens only */}
      <section className="hidden max-w-xl lg:block" aria-hidden="true">
        <p className="reveal text-xl font-semibold tracking-tight text-slate-700">EduSphere</p>
        <h2 className="reveal mt-6 text-7xl font-semibold leading-[1.02] tracking-tight text-navy-900" style={{ animationDelay: '0.08s' }}>
          Learn without <span className="text-gradient">limits.</span>
        </h2>
        <p className="reveal mt-6 max-w-md text-xl text-slate-600" style={{ animationDelay: '0.16s' }}>
          One beautiful place for courses, progress and certificates, for every institution you belong to.
        </p>
        <div className="relative mt-14 h-44">
          {[
            { t: 'Courses & lessons', d: 'Build and publish in minutes', x: '0%', y: '0%', r: '-4deg', delay: '0s' },
            { t: 'Live progress', d: 'Watch learning happen', x: '34%', y: '38%', r: '3deg', delay: '-2s' },
            { t: 'Private by design', d: 'Every institution isolated', x: '8%', y: '78%', r: '-2deg', delay: '-4s' },
          ].map((c) => (
            <div key={c.t} className="glass float absolute rounded-3xl px-5 py-4" style={{ left: c.x, top: c.y, ['--r' as string]: c.r, animationDelay: c.delay }}>
              <p className="text-sm font-semibold text-slate-900">{c.t}</p>
              <p className="text-xs text-slate-500">{c.d}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="w-full max-w-md">
        <div className="reveal mb-6 text-center lg:text-left">
          <p className="text-lg font-semibold tracking-tight text-slate-600 lg:hidden">EduSphere</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-navy-900 lg:mt-0">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-slate-600">{subtitle}</p>}
        </div>
        <Card className="reveal p-8" >{children}</Card>
      </div>
    </main>
  )
}

const emailField = z.string().trim().min(1, 'Enter your email').email('Enter a valid email address')
const newPassword = z.string().min(10, 'Use at least 10 characters').max(128)

/* ------------------------------------------------------------------- login */

const loginSchema = z.object({ email: emailField, password: z.string().min(1, 'Enter your password') })

export type SignInAs = 'student' | 'teacher'

/** Rejects a sign-in whose account type doesn't match what the person picked. Platform admins skip the choice. */
export function checkSignInType(me: Me, choice: SignInAs | null): string | null {
  if (me.user.isSuperAdmin) return null
  const roles = me.memberships.map((m) => m.role)
  if (roles.length === 0) return null // brand-new account that hasn't joined an institution yet
  if (!choice) return 'Please choose whether you are signing in as a student or a teacher.'
  if (choice === 'student' && !roles.includes('student')) return 'This isn’t a student account. Choose “Teacher / Admin” instead.'
  if (choice === 'teacher' && !roles.some((r) => r === 'instructor' || r === 'institution_admin')) return 'This isn’t a teacher or administrator account. Choose “Student” instead.'
  return null
}

const OPTIONS: { value: SignInAs; title: string; sub: string; icon: ReactNode }[] = [
  {
    value: 'student',
    title: 'Student',
    sub: 'Learn and track progress',
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 9l10-5 10 5-10 5-10-5Z" /><path d="M6 11.5V16c0 1.2 2.7 3 6 3s6-1.8 6-3v-4.5" /><path d="M22 9v6" />
      </svg>
    ),
  },
  {
    value: 'teacher',
    title: 'Teacher / Admin',
    sub: 'Teach and manage courses',
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /><path d="M7 9h6M7 12h3" />
      </svg>
    ),
  },
]

function RoleChoice({ value, onChange }: { value: SignInAs | null; onChange: (v: SignInAs | null) => void }) {
  const index = OPTIONS.findIndex((o) => o.value === value)
  return (
    <div>
      <p id="signin-as-label" className="mb-2 text-sm font-medium text-slate-700">I’m signing in as</p>
      <div role="radiogroup" aria-labelledby="signin-as-label" className="relative grid grid-cols-2 gap-1.5 rounded-[22px] bg-black/[0.06] p-1.5">
        {/* Sliding highlight */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-1.5 left-1.5 w-[calc(50%-9px)] rounded-2xl bg-white shadow-[0_6px_20px_rgb(0_113_227/0.22)] ring-1 ring-primary-500/40 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translateX(${index === 1 ? 'calc(100% + 6px)' : '0'})`, opacity: index === -1 ? 0 : 1, scale: index === -1 ? '0.9' : '1' }}
        />
        {OPTIONS.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(on ? null : o.value)}
              className="relative z-10 flex flex-col items-center gap-1 rounded-2xl px-3 py-3.5 text-center outline-none transition duration-300 focus-visible:ring-2 focus-visible:ring-primary-500 active:scale-[0.97]"
            >
              <span className={`grid size-10 place-items-center rounded-full transition duration-500 ${on ? 'btn-primary text-white' : 'bg-white/70 text-slate-500'}`}>{o.icon}</span>
              <span className={`text-sm font-semibold transition-colors ${on ? 'text-navy-900' : 'text-slate-700'}`}>{o.title}</span>
              <span className="text-[11px] leading-tight text-slate-500">{o.sub}</span>
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-center text-xs text-slate-500">Platform administrators can skip this step.</p>
    </div>
  )
}

export function LoginPage() {
  const { me, login } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const redirect = safeRedirect(params.get('redirect'))
  const [serverError, setServerError] = useState<string | null>(null)
  const [choice, setChoice] = useState<SignInAs | null>(null)
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } })

  if (me) return <Navigate to={redirect} replace />

  return (
    <>
    <LandingNav />
    <div id="signin" className="scroll-mt-0">
    <AuthShell title="Sign in to your account">
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            await login(v.email, v.password, (me) => checkSignInType(me, choice))
            navigate(redirect, { replace: true })
          } catch (e) {
            setServerError(errorMessage(e))
          }
        })}
      >
        <FormError message={serverError} />
        <RoleChoice value={choice} onChange={(v) => { setChoice(v); setServerError(null) }} />
        <Field label="Email" error={form.formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" {...form.register('password')} />}
        </Field>
        <div className="flex justify-end">
          <Link to="/forgot-password" className="text-sm font-medium text-primary-600 hover:underline">
            Forgot your password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        New here?{' '}
        <Link to={`/register${redirect !== '/' ? `?redirect=${encodeURIComponent(redirect)}` : ''}`} className="font-medium text-primary-600 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
    </div>
    <LandingSections />
    </>
  )
}

/* ---------------------------------------------------------------- register */

const registerSchema = z
  .object({ name: z.string().trim().min(2, 'Enter your name').max(100), email: emailField, password: newPassword, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })

export function RegisterPage() {
  const { me, register: signUp } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const redirect = safeRedirect(params.get('redirect'))
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '', confirm: '' },
  })
  if (me) return <Navigate to={redirect} replace />
  const e = form.formState.errors

  return (
    <AuthShell title="Create your account" subtitle="Institution access is granted through an invitation.">
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            await signUp({ name: v.name, email: v.email, password: v.password })
            navigate(redirect, { replace: true })
          } catch (err) {
            setServerError(errorMessage(err))
          }
        })}
      >
        <FormError message={serverError} />
        <Field label="Full name" error={e.name?.message}>
          {(p) => <Input {...p} autoComplete="name" {...form.register('name')} />}
        </Field>
        <Field label="Email" error={e.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
        </Field>
        <Field label="Password" error={e.password?.message} hint="At least 10 characters.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('password')} />}
        </Field>
        <Field label="Confirm password" error={e.confirm?.message}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('confirm')} />}
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-primary-600 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  )
}

/* --------------------------------------------------------- forgot / reset */

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<{ email: string }>({ resolver: zodResolver(z.object({ email: emailField })), defaultValues: { email: '' } })
  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a link to choose a new one.">
      {sent ? (
        <div role="status" className="space-y-4 text-sm text-slate-700">
          <p>If an account exists for that email, a reset link is on its way. It expires in 1 hour.</p>
          <Link to="/login" className="font-medium text-primary-600 hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (v) => {
            setServerError(null)
            try {
              await api.post('/auth/forgot-password', v)
              setSent(true)
            } catch (e) {
              setServerError(errorMessage(e))
            }
          })}
        >
          <FormError message={serverError} />
          <Field label="Email" error={form.formState.errors.email?.message}>
            {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
          </Field>
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
            Send reset link
          </Button>
          <p className="text-center text-sm">
            <Link to="/login" className="font-medium text-primary-600 hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  )
}

const resetSchema = z
  .object({ password: newPassword, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token')
  const navigate = useNavigate()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema), defaultValues: { password: '', confirm: '' } })
  if (!token) {
    return (
      <AuthShell title="Reset link missing">
        <p className="text-sm text-slate-700">
          This link is incomplete. <Link to="/forgot-password" className="font-medium text-primary-600 hover:underline">Request a new one</Link>.
        </p>
      </AuthShell>
    )
  }
  return (
    <AuthShell title="Choose a new password">
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            await api.post('/auth/reset-password', { token, password: v.password })
            toast.success('Password updated. Please sign in.')
            navigate('/login', { replace: true })
          } catch (e) {
            setServerError(errorMessage(e))
          }
        })}
      >
        <FormError message={serverError} />
        <Field label="New password" error={form.formState.errors.password?.message} hint="At least 10 characters.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('password')} />}
        </Field>
        <Field label="Confirm new password" error={form.formState.errors.confirm?.message}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('confirm')} />}
        </Field>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          Update password
        </Button>
      </form>
    </AuthShell>
  )
}

/* ------------------------------------------------------------ verify email */

export function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token')
  const { refresh } = useAuth()
  const started = useRef(false)
  const verify = useMutation({
    mutationFn: async (t: string) => {
      await api.post('/auth/verify-email', { token: t })
    },
    onSuccess: () => refresh(),
  })
  useEffect(() => {
    // The token is single-use, so guard against React StrictMode running this effect twice.
    if (token && !started.current) {
      started.current = true
      verify.mutate(token)
    }
  }, [token, verify])

  return (
    <AuthShell title="Email verification">
      {!token ? (
        <p className="text-sm text-slate-700">This verification link is incomplete.</p>
      ) : verify.isSuccess ? (
        <div role="status" className="space-y-4 text-sm text-slate-700">
          <p>Your email address is verified.</p>
          <Link to="/" className="font-medium text-primary-600 hover:underline">
            Continue
          </Link>
        </div>
      ) : verify.isError ? (
        <FormError message={errorMessage(verify.error)} />
      ) : (
        <Loading label="Verifying…" />
      )}
    </AuthShell>
  )
}

/* ------------------------------------------------------- accept invitation */

export function AcceptInvitationPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const { me, refresh } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const here = `/accept-invitation?token=${encodeURIComponent(token)}`

  const preview = useQuery({
    queryKey: ['invitation', token],
    enabled: !!token,
    retry: false,
    queryFn: async () =>
      (await api.get<{ institutionName: string; role: Role; email: string }>('/invitations/preview', { params: { token } })).data,
  })
  const accept = useMutation({
    mutationFn: async () => (await api.post<{ institutionId: string }>('/invitations/accept', { token })).data,
    onSuccess: async (r) => {
      await refresh()
      toast.success('Invitation accepted')
      navigate(`/i/${r.institutionId}`, { replace: true })
    },
  })

  return (
    <AuthShell title="You've been invited">
      {!token ? (
        <p className="text-sm text-slate-700">This invitation link is incomplete.</p>
      ) : preview.isPending ? (
        <Loading />
      ) : preview.isError ? (
        <FormError message="This invitation is invalid or has expired. Ask the institution to send a new one." />
      ) : (
        <div className="space-y-4 text-sm text-slate-700">
          <p>
            <strong>{preview.data.institutionName}</strong> invited <strong>{preview.data.email}</strong> to join as{' '}
            <strong>{roleLabel[preview.data.role]}</strong>.
          </p>
          {me ? (
            <>
              {accept.isError && <FormError message={errorMessage(accept.error)} />}
              <p className="text-slate-500">Signed in as {me.user.email}.</p>
              <Button className="w-full" loading={accept.isPending} onClick={() => accept.mutate()}>
                Accept invitation
              </Button>
            </>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-slate-500">Sign in or create an account with {preview.data.email} to accept.</p>
              <Link to={`/login?redirect=${encodeURIComponent(here)}`}>
                <Button className="w-full">Sign in</Button>
              </Link>
              <Link to={`/register?redirect=${encodeURIComponent(here)}`}>
                <Button variant="secondary" className="w-full">
                  Create account
                </Button>
              </Link>
            </div>
          )}
        </div>
      )}
    </AuthShell>
  )
}
