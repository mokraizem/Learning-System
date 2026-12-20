import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import { Badge, Button, Card, EmptyState, Field, FormError, Input, PageHeader, useToast } from '../components/ui'
import { api, errorMessage, roleLabel } from '../lib/api'
import { useAuth } from '../lib/auth'

export function WelcomePage() {
  const { me } = useAuth()
  return (
    <>
      <PageHeader title={`Welcome, ${me?.user.name ?? ''}`} />
      <Card>
        <EmptyState
          title="You are not a member of any institution yet"
          description="Institutions add people by invitation. Open the invitation link you received by email, or ask an institution administrator to invite you."
        />
      </Card>
    </>
  )
}

export function NotFoundPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-5xl font-semibold text-navy-900">404</p>
      <p className="text-slate-600">We couldn’t find that page.</p>
      <Link to="/" className="font-medium text-primary-600 hover:underline">Go to your home page</Link>
    </main>
  )
}

const nameSchema = z.object({ name: z.string().trim().min(2, 'Enter your name').max(100) })
const passwordSchema = z
  .object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: z.string().min(10, 'Use at least 10 characters').max(128), confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })

export function ProfilePage() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [nameError, setNameError] = useState<string | null>(null)
  const [pwError, setPwError] = useState<string | null>(null)
  const nameForm = useForm<z.infer<typeof nameSchema>>({ resolver: zodResolver(nameSchema), defaultValues: { name: me?.user.name ?? '' } })
  const pwForm = useForm<z.infer<typeof passwordSchema>>({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } })
  const resend = useMutation({
    mutationFn: async () => {
      await api.post('/auth/resend-verification')
    },
    onSuccess: () => toast.success('Verification email sent'),
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!me) return null

  return (
    <>
      <PageHeader title="Your profile" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900">Account</h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-slate-500">Email</dt><dd className="text-slate-900">{me.user.email}</dd></div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Email status</dt>
              <dd>{me.user.emailVerified ? <Badge tone="green">Verified</Badge> : (
                <span className="flex items-center gap-2"><Badge tone="amber">Not verified</Badge>
                  <button type="button" className="text-primary-600 underline disabled:opacity-60" disabled={resend.isPending} onClick={() => resend.mutate()}>Resend</button></span>
              )}</dd>
            </div>
            {me.memberships.map((m) => (
              <div key={m.institutionId} className="flex justify-between gap-4"><dt className="text-slate-500">{m.name}</dt><dd className="text-slate-900">{roleLabel[m.role]}</dd></div>
            ))}
          </dl>
          <form
            noValidate
            className="mt-6 space-y-4 border-t border-slate-100 pt-6"
            onSubmit={nameForm.handleSubmit(async (v) => {
              setNameError(null)
              try {
                await api.patch('/auth/profile', v)
                await qc.invalidateQueries({ queryKey: ['me'] })
                toast.success('Profile updated')
                nameForm.reset(v)
              } catch (e) {
                setNameError(errorMessage(e))
              }
            })}
          >
            <FormError message={nameError} />
            <Field label="Full name" error={nameForm.formState.errors.name?.message}>{(p) => <Input {...p} autoComplete="name" {...nameForm.register('name')} />}</Field>
            <Button type="submit" loading={nameForm.formState.isSubmitting} disabled={!nameForm.formState.isDirty}>Save name</Button>
          </form>
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900">Change password</h2>
          <p className="mt-1 text-sm text-slate-500">You’ll stay signed in here; other devices are signed out.</p>
          <form
            noValidate
            className="mt-4 space-y-4"
            onSubmit={pwForm.handleSubmit(async (v) => {
              setPwError(null)
              try {
                await api.post('/auth/change-password', { currentPassword: v.currentPassword, newPassword: v.newPassword })
                toast.success('Password changed')
                pwForm.reset()
              } catch (e) {
                setPwError(errorMessage(e))
              }
            })}
          >
            <FormError message={pwError} />
            <Field label="Current password" error={pwForm.formState.errors.currentPassword?.message}>{(p) => <Input {...p} type="password" autoComplete="current-password" {...pwForm.register('currentPassword')} />}</Field>
            <Field label="New password" error={pwForm.formState.errors.newPassword?.message} hint="At least 10 characters.">{(p) => <Input {...p} type="password" autoComplete="new-password" {...pwForm.register('newPassword')} />}</Field>
            <Field label="Confirm new password" error={pwForm.formState.errors.confirm?.message}>{(p) => <Input {...p} type="password" autoComplete="new-password" {...pwForm.register('confirm')} />}</Field>
            <Button type="submit" loading={pwForm.formState.isSubmitting}>Change password</Button>
          </form>
        </Card>
      </div>
    </>
  )
}
