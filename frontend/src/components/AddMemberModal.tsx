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
    existing: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.existing) return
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
  const [picked, setPicked] = useState<string | null>(null)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', role: 'student', categoryId: '', name: '', password: '', existing: false } })
  const role = useWatch({ control: form.control, name: 'role' })
  const categories = useQuery({
    queryKey: [...invalidate, 'category-options', categoriesUrl],
    enabled: open && canAssignCategory,
    queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>(categoriesUrl)).data.data,
  })
  const existing = useWatch({ control: form.control, name: 'existing' })
  const close = () => {
    form.reset()
    setPicked(null)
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
              name: v.existing ? undefined : v.name || undefined,
              password: v.existing ? undefined : v.password || undefined,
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
        {canAssignCategory && (
          <UserPicker
            selectedId={picked}
            onPick={(u) => {
              setPicked(u?.id ?? null)
              form.setValue('existing', !!u)
              form.setValue('email', u?.email ?? '', { shouldValidate: !!u })
              form.setValue('name', u?.name ?? '')
              form.setValue('password', '')
            }}
          />
        )}
        <Field label="Email" error={form.formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" readOnly={existing} {...form.register('email')} />}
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
          <p className="text-sm font-medium text-slate-900">{existing ? 'Existing account' : 'New person without an account?'}</p>
          <p className="mb-3 text-xs text-slate-500">{existing ? 'This person already has an account, so nothing else is needed.' : 'Fill these in to create their account now. Leave them empty to add an existing account, or to send an email invitation.'}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name" error={form.formState.errors.name?.message}>{(p) => <Input {...p} autoComplete="off" readOnly={existing} {...form.register('name')} />}</Field>
            <Field label="First password" error={form.formState.errors.password?.message}>{(p) => <Input {...p} type="password" autoComplete="new-password" disabled={existing} placeholder={existing ? 'Not needed' : undefined} {...form.register('password')} />}</Field>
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

interface PickUser { id: string; name: string; email: string; status: 'active' | 'suspended'; isSuperAdmin: boolean }
const PER_PAGE = 5

/** Page numbers to show: a window of up to five around the current page, so the list moves a little at a time. */
function pageWindow(page: number, pages: number) {
  const start = Math.max(1, Math.min(page - 2, pages - 4))
  return Array.from({ length: Math.min(5, pages) }, (_, i) => start + i)
}

/** Glass drop-down of existing accounts, five per page. Choosing one fills in the form below. */
function UserPicker({ selectedId, onPick }: { selectedId: string | null; onPick: (u: PickUser | null) => void }) {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [chosen, setChosen] = useState<PickUser | null>(null)
  const users = useQuery({
    queryKey: ['platform', 'user-picker', page],
    enabled: open,
    placeholderData: (prev) => prev,
    queryFn: async () => (await api.get<{ data: PickUser[]; meta: { total: number } }>('/platform/users', { params: { page, pageSize: PER_PAGE } })).data,
  })
  const total = users.data?.meta.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PER_PAGE))
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-slate-700">Existing user</p>
      <div className="flex gap-2">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/80 px-3.5 py-2.5 text-left text-sm ring-1 ring-inset ring-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
        >
          <span className={selectedId ? 'min-w-0 truncate font-medium text-slate-900' : 'min-w-0 truncate text-slate-500'}>
            {selectedId && chosen ? `${chosen.name} · ${chosen.email}` : 'Choose a user (or fill in a new person below)'}
          </span>
          <svg className={`size-4 shrink-0 text-slate-500 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        {selectedId && <Button variant="secondary" onClick={() => { setChosen(null); onPick(null) }}>Clear</Button>}
      </div>
      {open && (
        <div className="reveal mt-2 rounded-2xl bg-white/95 p-1.5 shadow-2xl ring-1 ring-black/5 backdrop-blur-2xl backdrop-saturate-150">
          <ul role="listbox" aria-label="Users" className="min-h-[15rem]">
            {(users.data?.data ?? []).map((u) => (
              <li key={u.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={u.id === selectedId}
                  onClick={() => { setChosen(u); onPick(u); setOpen(false) }}
                  className={`flex w-full flex-col rounded-xl px-3 py-2 text-left text-sm transition hover:bg-primary-50 ${u.id === selectedId ? 'bg-primary-50 font-semibold text-primary-700' : 'text-slate-800'}`}
                >
                  <span className="truncate">{u.name}{u.isSuperAdmin ? ' (platform admin)' : ''}{u.status === 'suspended' ? ' (suspended)' : ''}</span>
                  <span className="truncate text-xs font-normal text-slate-500">{u.email}</span>
                </button>
              </li>
            ))}
            {users.isPending && <li className="px-3 py-6 text-center text-sm text-slate-500">Loading…</li>}
            {users.isError && <li className="px-3 py-6 text-center text-sm text-red-600">Could not load users.</li>}
            {users.data && users.data.data.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">No users yet.</li>}
          </ul>
          {pages > 1 && (
            <nav aria-label="User pages" className="flex items-center justify-end gap-1 border-t border-black/5 px-1 pt-1.5">
              <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)} className="grid size-8 place-items-center rounded-full text-slate-600 transition hover:bg-primary-50 disabled:opacity-30">‹</button>
              {pageWindow(page, pages).map((n) => (
                <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)} className={`grid size-8 place-items-center rounded-full text-sm transition ${n === page ? 'bg-primary-600 font-semibold text-white' : 'text-slate-700 hover:bg-primary-50'}`}>{n}</button>
              ))}
              <button type="button" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)} className="grid size-8 place-items-center rounded-full text-slate-600 transition hover:bg-primary-50 disabled:opacity-30">›</button>
            </nav>
          )}
        </div>
      )}
    </div>
  )
}
