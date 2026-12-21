import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { z } from 'zod'
import { AddMemberModal } from '../../components/AddMemberModal'
import { HeroHeader, LiveBadge, timeAgo, useNow } from '../../components/fx'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, FormError, formatDate, formatDateTime, Input, Loading,
  Modal, PageHeader, Pagination, Select, StatCard, StatusBadge, Table, Td, Th, useDebounced, useToast,
} from '../../components/ui'
import { api, errorMessage, type Paged, type Status } from '../../lib/api'
import { useAuth } from '../../lib/auth'

interface AuditItem {
  id: string
  action: string
  createdAt: string
}
export const humanize = (action: string) => {
  const s = action.replace(/[._]/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function ActivityList({ items }: { items: AuditItem[] }) {
  const now = useNow(15_000)
  if (items.length === 0) return <EmptyState title="No activity yet" description="Actions taken on the platform will show up here." />
  return (
    <ul className="divide-y divide-black/5">
      {items.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
          <span className="text-slate-800">{humanize(a.action)}</span>
          <time className="shrink-0 text-xs text-slate-500" dateTime={a.createdAt} title={formatDateTime(a.createdAt)}>
            {timeAgo(a.createdAt, now)}
          </time>
        </li>
      ))}
    </ul>
  )
}

/* ---------------------------------------------------------------- overview */

interface PlatformDashboard {
  institutions: { total: number; active: number; suspended: number }
  people: { users: number; students: number; instructors: number }
  signupsLast14Days: { day: string; count: number }[]
  recentActivity: AuditItem[]
}

export function PlatformDashboardPage() {
  const { me } = useAuth()
  const q = useQuery({ queryKey: ['platform', 'dashboard'], refetchInterval: 15_000, queryFn: async () => (await api.get<PlatformDashboard>('/platform/dashboard')).data })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const d = q.data
  return (
    <>
      <HeroHeader name={me?.user.name ?? 'there'} subtitle="Institutions and people across the whole platform." actions={<LiveBadge updatedAt={q.dataUpdatedAt} />} />
      <div className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Institutions" value={d.institutions.total} />
        <StatCard label="Active institutions" value={d.institutions.active} />
        <StatCard label="Suspended institutions" value={d.institutions.suspended} />
        <StatCard label="Registered users" value={d.people.users} />
        <StatCard label="Students" value={d.people.students} hint="Distinct users with an active student role" />
        <StatCard label="Instructors" value={d.people.instructors} hint="Distinct users with an active instructor role" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="p-5 lg:col-span-3">
          <h2 className="text-sm font-semibold text-slate-900">New registrations, last 14 days</h2>
          <div className="mt-4 h-64" role="img" aria-label="Bar chart of new user registrations per day for the last 14 days">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.signupsLast14Days} margin={{ left: -20, right: 8 }}>
                <defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0a84ff" /><stop offset="100%" stopColor="#bf5af2" stopOpacity={0.85} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(0,0,0,0.06)" />
                <XAxis dataKey="day" tickFormatter={(v: string) => v.slice(5)} tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip cursor={{ fill: 'rgba(10,132,255,0.08)' }} contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 10px 30px rgba(0,0,0,0.12)' }} />
                <Bar dataKey="count" name="Registrations" fill="url(#barGrad)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Recent activity</h2>
          <ActivityList items={d.recentActivity} />
        </Card>
      </div>
    </>
  )
}

/* ------------------------------------------------------------ institutions */

interface InstitutionRow {
  id: string
  name: string
  slug: string
  status: Status
  createdAt: string
  students: number
  instructors: number
  admins: number
}

const createSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(120),
  slug: z.string().trim().toLowerCase().refine((v) => v === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), 'Use lowercase letters, numbers and hyphens'),
  adminEmail: z.string().trim().min(1, 'Enter the first administrator’s email').email('Enter a valid email address'),
})

function CreateInstitutionModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof createSchema>>({ resolver: zodResolver(createSchema), defaultValues: { name: '', slug: '', adminEmail: '' } })
  const close = () => {
    form.reset()
    setServerError(null)
    onClose()
  }
  return (
    <Modal open={open} title="New institution" onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            const res = await api.post<{ adminAdded: boolean }>('/platform/institutions', { name: v.name, adminEmail: v.adminEmail, ...(v.slug ? { slug: v.slug } : {}) })
            await qc.invalidateQueries({ queryKey: ['platform'] })
            toast.success(res.data.adminAdded ? 'Institution created. That account is now its administrator.' : 'Institution created and administrator invited by email')
            close()
          } catch (e) {
            setServerError(errorMessage(e))
          }
        })}
      >
        <FormError message={serverError} />
        <Field label="Name" error={form.formState.errors.name?.message}>
          {(p) => <Input {...p} {...form.register('name')} />}
        </Field>
        <Field label="Slug (optional)" error={form.formState.errors.slug?.message} hint="Generated from the name if left empty.">
          {(p) => <Input {...p} {...form.register('slug')} />}
        </Field>
        <Field label="First administrator’s email" error={form.formState.errors.adminEmail?.message} hint="An existing account becomes administrator right away. Anyone else gets an invitation by email.">
          {(p) => <Input {...p} type="email" {...form.register('adminEmail')} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={form.formState.isSubmitting}>
            Create institution
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function EditInstitutionModal({ institution, onClose }: { institution: InstitutionRow | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [serverError, setServerError] = useState<string | null>(null)
  const [seen, setSeen] = useState<string | null>(null)
  if (institution && seen !== institution.id) {
    setSeen(institution.id)
    setName(institution.name)
    setServerError(null)
  }
  const save = useMutation({
    mutationFn: async () => api.patch(`/platform/institutions/${institution!.id}`, { name }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast.success('Institution updated')
      onClose()
    },
    onError: (e) => setServerError(errorMessage(e)),
  })
  return (
    <Modal open={!!institution} title="Edit institution" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <FormError message={serverError} />
        <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={120} required />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save changes
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function PlatformInstitutionsPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'' | Status>('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<InstitutionRow | null>(null)
  const [adding, setAdding] = useState<InstitutionRow | null>(null)
  const [toggling, setToggling] = useState<InstitutionRow | null>(null)
  const debounced = useDebounced(search)

  const q = useQuery({
    queryKey: ['platform', 'institutions', page, debounced, status],
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (await api.get<Paged<InstitutionRow>>('/platform/institutions', { params: { page, search: debounced || undefined, status: status || undefined } })).data,
  })
  const toggle = useMutation({
    mutationFn: async (i: InstitutionRow) => api.post(`/platform/institutions/${i.id}/${i.status === 'active' ? 'suspend' : 'reactivate'}`),
    onSuccess: async (_r, i) => {
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast.success(i.status === 'active' ? `${i.name} suspended` : `${i.name} reactivated`)
      setToggling(null)
    },
    onError: (e) => {
      toast.error(errorMessage(e))
      setToggling(null)
    },
  })

  return (
    <>
      <PageHeader title="Institutions" description="Create, edit and suspend the institutions on the platform." actions={<Button onClick={() => setCreating(true)}>New institution</Button>} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <div className="w-full sm:w-72">
            <label htmlFor="inst-search" className="sr-only">Search institutions</label>
            <Input id="inst-search" type="search" placeholder="Search by name or slug" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
          </div>
          <div className="w-full sm:w-44">
            <label htmlFor="inst-status" className="sr-only">Filter by status</label>
            <Select id="inst-status" value={status} onChange={(e) => { setStatus(e.target.value as '' | Status); setPage(1) }}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </Select>
          </div>
        </div>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : q.data.data.length === 0 ? (
          <EmptyState title="No institutions found" description={debounced || status ? 'Try a different search or filter.' : 'Create the first institution to get started.'} />
        ) : (
          <>
            <Table>
              <thead className="bg-black/[0.02]">
                <tr>
                  <Th>Institution</Th><Th>Status</Th><Th>Students</Th><Th>Instructors</Th><Th>Admins</Th><Th>Created</Th><Th><span className="sr-only">Actions</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data.data.map((i) => (
                  <tr key={i.id}>
                    <Td><Link to={`/platform/institutions/${i.id}`} className="font-medium text-primary-700 hover:underline">{i.name}</Link><p className="text-xs text-slate-500">{i.slug}</p></Td>
                    <Td><StatusBadge status={i.status} /></Td>
                    <Td>{i.students}</Td><Td>{i.instructors}</Td><Td>{i.admins}</Td>
                    <Td>{formatDate(i.createdAt)}</Td>
                    <Td className="space-x-2 text-right">
                      <Link to={`/platform/institutions/${i.id}`} className="inline-flex rounded-xl px-3 py-2 text-sm font-medium text-primary-700 hover:bg-white/60">Members</Link>
                      <Button variant="ghost" onClick={() => setAdding(i)}>Add people</Button>
                      <Button variant="ghost" onClick={() => setEditing(i)}>Edit</Button>
                      <Button variant={i.status === 'active' ? 'secondary' : 'primary'} onClick={() => setToggling(i)}>
                        {i.status === 'active' ? 'Suspend' : 'Reactivate'}
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={q.data.meta.page} pageSize={q.data.meta.pageSize} total={q.data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>

      <CreateInstitutionModal open={creating} onClose={() => setCreating(false)} />
      <EditInstitutionModal institution={editing} onClose={() => setEditing(null)} />
      <AddMemberModal
        open={!!adding}
        onClose={() => setAdding(null)}
        membersUrl={`/platform/institutions/${adding?.id}/members`}
        categoriesUrl={`/platform/institutions/${adding?.id}/categories`}
        institutionName={adding?.name ?? ''}
        invalidate={['platform']}
        canAssignCategory
      />
      <ConfirmDialog
        open={!!toggling}
        danger={toggling?.status === 'active'}
        title={toggling?.status === 'active' ? 'Suspend institution?' : 'Reactivate institution?'}
        message={
          toggling?.status === 'active'
            ? `Everyone in ${toggling?.name} will immediately lose access to its content until it is reactivated.`
            : `${toggling?.name} and its members will regain access.`
        }
        confirmLabel={toggling?.status === 'active' ? 'Suspend' : 'Reactivate'}
        loading={toggle.isPending}
        onConfirm={() => toggling && toggle.mutate(toggling)}
        onCancel={() => setToggling(null)}
      />
    </>
  )
}

/* ------------------------------------------------------------------- users */

interface UserRow {
  id: string
  name: string
  email: string
  status: Status
  isSuperAdmin: boolean
  emailVerified: boolean
  memberships: number
  lastLoginAt: string | null
  createdAt: string
}

export function PlatformUsersPage() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'' | Status>('')
  const [toggling, setToggling] = useState<UserRow | null>(null)
  const debounced = useDebounced(search)

  const q = useQuery({
    queryKey: ['platform', 'users', page, debounced, status],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get<Paged<UserRow>>('/platform/users', { params: { page, search: debounced || undefined, status: status || undefined } })).data,
  })
  const toggle = useMutation({
    mutationFn: async (u: UserRow) => api.patch(`/platform/users/${u.id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' }),
    onSuccess: async (_r, u) => {
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast.success(u.status === 'active' ? `${u.name} suspended` : `${u.name} reactivated`)
      setToggling(null)
    },
    onError: (e) => {
      toast.error(errorMessage(e))
      setToggling(null)
    },
  })

  return (
    <>
      <PageHeader title="Users" description="Every account on the platform." />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <div className="w-full sm:w-72">
            <label htmlFor="user-search" className="sr-only">Search users</label>
            <Input id="user-search" type="search" placeholder="Search by name or email" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
          </div>
          <div className="w-full sm:w-44">
            <label htmlFor="user-status" className="sr-only">Filter by status</label>
            <Select id="user-status" value={status} onChange={(e) => { setStatus(e.target.value as '' | Status); setPage(1) }}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </Select>
          </div>
        </div>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : q.data.data.length === 0 ? (
          <EmptyState title="No users found" description="Try a different search or filter." />
        ) : (
          <>
            <Table>
              <thead className="bg-black/[0.02]">
                <tr><Th>User</Th><Th>Status</Th><Th>Institutions</Th><Th>Last sign-in</Th><Th>Joined</Th><Th><span className="sr-only">Actions</span></Th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data.data.map((u) => (
                  <tr key={u.id}>
                    <Td>
                      <p className="font-medium text-slate-900">{u.name} {u.isSuperAdmin && <Badge tone="blue">Super admin</Badge>}</p>
                      <p className="text-xs text-slate-500">{u.email}{!u.emailVerified && ' · unverified'}</p>
                    </Td>
                    <Td><StatusBadge status={u.status} /></Td>
                    <Td>{u.memberships}</Td>
                    <Td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Never'}</Td>
                    <Td>{formatDate(u.createdAt)}</Td>
                    <Td className="text-right">
                      {u.id === me?.user.id ? (
                        <span className="text-xs text-slate-500">You</span>
                      ) : (
                        <Button variant={u.status === 'active' ? 'secondary' : 'primary'} onClick={() => setToggling(u)}>
                          {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={q.data.meta.page} pageSize={q.data.meta.pageSize} total={q.data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>
      <ConfirmDialog
        open={!!toggling}
        danger={toggling?.status === 'active'}
        title={toggling?.status === 'active' ? 'Suspend this account?' : 'Reactivate this account?'}
        message={toggling?.status === 'active' ? `${toggling?.name} will be signed out everywhere and unable to sign in.` : `${toggling?.name} will be able to sign in again.`}
        confirmLabel={toggling?.status === 'active' ? 'Suspend' : 'Reactivate'}
        loading={toggle.isPending}
        onConfirm={() => toggling && toggle.mutate(toggling)}
        onCancel={() => setToggling(null)}
      />
    </>
  )
}

/* ------------------------------------------------------------------- audit */

interface AuditRow extends AuditItem {
  entityType: string | null
  entityId: string | null
  actorName: string | null
  actorEmail: string | null
  ip: string | null
}

export function PlatformAuditPage() {
  const [page, setPage] = useState(1)
  const q = useQuery({
    queryKey: ['platform', 'audit', page],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get<Paged<AuditRow>>('/platform/audit-logs', { params: { page, pageSize: 25 } })).data,
  })
  return (
    <>
      <PageHeader title="Audit log" description="Security-relevant actions across the platform, newest first." />
      <Card>
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : q.data.data.length === 0 ? (
          <EmptyState title="No audit entries yet" />
        ) : (
          <>
            <Table>
              <thead className="bg-black/[0.02]"><tr><Th>When</Th><Th>Action</Th><Th>Actor</Th><Th>IP</Th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {q.data.data.map((a) => (
                  <tr key={a.id}>
                    <Td>{formatDateTime(a.createdAt)}</Td>
                    <Td>{humanize(a.action)}</Td>
                    <Td>{a.actorEmail ?? <span className="text-slate-400">System / anonymous</span>}</Td>
                    <Td className="text-slate-500">{a.ip ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={q.data.meta.page} pageSize={q.data.meta.pageSize} total={q.data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>
    </>
  )
}
