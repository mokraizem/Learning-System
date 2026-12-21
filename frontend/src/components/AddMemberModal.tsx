import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { api, errorMessage } from '../lib/api'
import { Button, Field, FormError, Input, Modal, Select, useToast } from './ui'

const schema = z
  .object({
    email: z.string().trim().min(1, 'Enter an email address').email('Enter a valid email address'),
    role: z.enum(['institution_admin', 'instructor', 'student']),
    categoryId: z.string(),
    name: z.string().trim().max(100),
    password: z.string().max(128),
  })
  .superRefine((v, ctx) => {
    const wantsAccount = v.name.length > 0 || v.password.length > 0
    if (!wantsAccount) return
    if (v.name.length < 2) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Enter the person\u2019s name' })
    if (v.password.length < 10) ctx.addIssue({ code: 'custom', path: ['password'], message: 'Use at least 10 characters' })
  })
type Values = z.infer<typeof schema>

interface Props {
  open: boolean
  onClose: () => void
  /** POST target, e.g. /institutions/:id/members or /platform/institutions/:id/members */
  membersUrl: string
  /** GET target returning { data: { id, name }[] } */
  categoriesUrl: string
  institutionName: string
  /** Query key prefix to refresh afterwards. */
  invalidate: readonly unknown[]
  /** Only the super admin assigns categories. */
  canAssignCategory?: boolean
}

/**
 * Adds a person to an institution right away. An existing account joins immediately; a new person can be
 * given an account here (name + first password) or, if those are left empty, is invited by email.
 */
export function AddMemberModal({ open, onClose, membersUrl, categoriesUrl, institutionName, invalidate, canAssignCategory = false }: Props) {
  const qc = useQueryClient()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', role: 'student', categoryId: '', name: '', password: '' } })
  const role = useWatch({ control: form.control, name: 'role' })
  const categories = useQuery({
    queryKey: [...invalidate, 'category-options', categoriesUrl],
    enabled: open && canAssignCategory,
    queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>(categoriesUrl)).data.data,
  })
  const close = () => {
    form.reset()
    setServerError(null)
    onClose()
  }
  return (
    <Modal open={open} title={`Add someone to ${institutionName}`} onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            const res = await api.post<{ mode: 'added' | 'created' | 'invited' }>(membersUrl, {
              email: v.email,
              role: v.role,
              categoryId: !canAssignCategory || v.role === 'student' || !v.categoryId ? null : v.categoryId,
              name: v.name || undefined,
              password: v.password || undefined,
            })
            await qc.invalidateQueries({ queryKey: [...invalidate] })
            const mode = res.data.mode
            toast.success(mode === 'invited' ? `Invitation sent to ${v.email}` : mode === 'created' ? `Account created and ${v.email} added` : `${v.email} added`)
            close()
          } catch (e) {
            setServerError(errorMessage(e))
          }
        })}
      >
        <FormError message={serverError} />
        <Field label="Email" error={form.formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" {...form.register('email')} />}
        </Field>
        <Field label="Role">
          {(p) => (
            <Select {...p} {...form.register('role')}>
              <option value="student">Student</option>
              <option value="instructor">Teacher</option>
              <option value="institution_admin">Administrator</option>
            </Select>
          )}
        </Field>
        {canAssignCategory && role !== 'student' && (
          <Field label="Category" hint="The subject area this person works in. Teachers can only create exams and assignments in their own category.">
            {(p) => (
              <Select {...p} {...form.register('categoryId')}>
                <option value="">No category yet</option>
                {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <div className="rounded-2xl border border-black/5 bg-white/60 p-4">
          <p className="text-sm font-medium text-slate-900">New person without an account?</p>
          <p className="mb-3 text-xs text-slate-500">Fill these in to create their account now. Leave them empty to add an existing account, or to send an email invitation.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name" error={form.formState.errors.name?.message}>{(p) => <Input {...p} autoComplete="off" {...form.register('name')} />}</Field>
            <Field label="First password" error={form.formState.errors.password?.message}>{(p) => <Input {...p} type="password" autoComplete="new-password" {...form.register('password')} />}</Field>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Add</Button>
        </div>
      </form>
    </Modal>
  )
}
