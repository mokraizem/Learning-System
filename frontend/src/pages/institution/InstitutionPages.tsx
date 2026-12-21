import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useInstitution } from '../../components/AppLayout'
import { HeroHeader, LiveBadge } from '../../components/fx'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, FormError, formatDate, formatDateTime, Input, Loading,
  Modal, PageHeader, Pagination, Select, StatCard, StatusBadge, Table, Td, Th, useDebounced, useToast,
} from '../../components/ui'
import { api, errorMessage, roleLabel, type Paged, type Role, type Status } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { ActivityList } from '../platform/PlatformPages'

interface AdminDashboard {
  role: 'institution_admin'
  counts: { students: number; instructors: number; admins: number; suspended: number; pendingInvitations: number }
  recentActivity: { id: string; action: string; createdAt: string }[]
}
interface MemberDashboard {
  role: Exclude<Role, 'institution_admin'>
  joinedAt: string | null
}

/* --------------------------------------------------------------- dashboard */

export function InstitutionDashboardPage() {
  const inst = useInstitution()
  const { me } = useAuth()
  const q = useQuery({
    queryKey: ['inst', inst.institutionId, 'dashboard'],
    refetchInterval: 15_000,
    queryFn: async () => (await api.get<AdminDashboard | MemberDashboard>(`/institutions/${inst.institutionId}/dashboard`)).data,
  })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const d = q.data

  if (d.role === 'institution_admin') {
    return (
      <>
        <HeroHeader name={me?.user.name ?? 'there'} subtitle={`Here’s what’s happening at ${inst.name}.`} actions={<LiveBadge updatedAt={q.dataUpdatedAt} />} />
        <div className="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Students" value={d.counts.students} />
          <StatCard label="Instructors" value={d.counts.instructors} />
          <StatCard label="Administrators" value={d.counts.admins} />
          <StatCard label="Pending invitations" value={d.counts.pendingInvitations} />
        </div>
        <Card className="mt-6">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Recent activity</h2>
          <ActivityList items={d.recentActivity} />
        </Card>
      </>
    )
  }

  return (
    <>
      <HeroHeader name={me?.user.name ?? 'there'} subtitle={`Your ${roleLabel[d.role].toLowerCase()} workspace at ${inst.name}${d.joinedAt ? ` · member since ${formatDate(d.joinedAt)}` : ''}.`} />
      <Card>
        <EmptyState
          title={d.role === 'instructor' ? 'Manage your courses' : 'Continue learning'}
          description={d.role === 'instructor' ? 'Create courses, add lessons and see who is enrolled.' : 'See what you are enrolled in, or browse the catalogue to find something new.'}
          action={
            <span className="flex justify-center gap-4 text-sm font-medium text-primary-600">
              <Link to={`/i/${inst.institutionId}/courses`} className="hover:underline">Browse courses</Link>
              {d.role === 'student' && <Link to={`/i/${inst.institutionId}/learning`} className="hover:underline">My learning</Link>}
            </span>
          }
        />
      </Card>
    </>
  )
}

/* ----------------------------------------------------------------- members */

interface MemberRow {
  userId: string
  name: string
  email: string
  emailVerified: boolean
  role: Role
  status: Status
  joinedAt: string
}
interface InvitationRow {
  id: string
  email: string
  role: Role
  expiresAt: string
}

const inviteSchema = z.object({
  email: z.string().trim().min(1, 'Enter an email address').email('Enter a valid email address'),
  role: z.enum(['institution_admin', 'instructor', 'student']),
})

function InviteModal({ open, onClose, institutionId }: { open: boolean; onClose: () => void; institutionId: string }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof inviteSchema>>({ resolver: zodResolver(inviteSchema), defaultValues: { email: '', role: 'student' } })
  const close = () => {
    form.reset()
    setServerError(null)
    onClose()
  }
  return (
    <Modal open={open} title="Invite someone" onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            await api.post(`/institutions/${institutionId}/invitations`, v)
            await qc.invalidateQueries({ queryKey: ['inst', institutionId] })
            toast.success(`Invitation sent to ${v.email}`)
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
              <option value="instructor">Instructor</option>
              <option value="institution_admin">Administrator</option>
            </Select>
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Send invitation</Button>
        </div>
      </form>
    </Modal>
  )
}

export function InstitutionMembersPage() {
  const inst = useInstitution()
  const { me } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const id = inst.institutionId
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [role, setRole] = useState<'' | Role>('')
  const [status, setStatus] = useState<'' | Status>('')
  const [inviting, setInviting] = useState(false)
  const [toggling, setToggling] = useState<MemberRow | null>(null)
  const [revoking, setRevoking] = useState<InvitationRow | null>(null)
  const debounced = useDebounced(search)

  const members = useQuery({
    queryKey: ['inst', id, 'members', page, debounced, role, status],
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (await api.get<Paged<MemberRow>>(`/institutions/${id}/members`, { params: { page, search: debounced || undefined, role: role || undefined, status: status || undefined } })).data,
  })
  const invitations = useQuery({
    queryKey: ['inst', id, 'invitations'],
    queryFn: async () => (await api.get<{ data: InvitationRow[] }>(`/institutions/${id}/invitations`)).data.data,
  })

  const refreshAll = () => qc.invalidateQueries({ queryKey: ['inst', id] })
  const patch = useMutation({
    mutationFn: async (v: { userId: string; role?: Role; status?: Status }) => api.patch(`/institutions/${id}/members/${v.userId}`, { role: v.role, status: v.status }),
    onSuccess: async () => {
      await refreshAll()
      toast.success('Member updated')
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setToggling(null),
  })
  const revoke = useMutation({
    mutationFn: async (i: InvitationRow) => api.delete(`/institutions/${id}/invitations/${i.id}`),
    onSuccess: async () => {
      await refreshAll()
      toast.success('Invitation revoked')
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setRevoking(null),
  })

  return (
    <>
      <PageHeader title="Members" description={`People who belong to ${inst.name}.`} actions={<Button onClick={() => setInviting(true)}>Invite someone</Button>} />

      <Card>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <div className="w-full sm:w-72">
            <label htmlFor="member-search" className="sr-only">Search members</label>
            <Input id="member-search" type="search" placeholder="Search by name or email" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
          </div>
          <div className="w-full sm:w-44">
            <label htmlFor="member-role" className="sr-only">Filter by role</label>
            <Select id="member-role" value={role} onChange={(e) => { setRole(e.target.value as '' | Role); setPage(1) }}>
              <option value="">All roles</option>
              <option value="institution_admin">Administrators</option>
              <option value="instructor">Instructors</option>
              <option value="student">Students</option>
            </Select>
          </div>
          <div className="w-full sm:w-44">
            <label htmlFor="member-status" className="sr-only">Filter by status</label>
            <Select id="member-status" value={status} onChange={(e) => { setStatus(e.target.value as '' | Status); setPage(1) }}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </Select>
          </div>
        </div>

        {members.isPending ? (
          <Loading />
        ) : members.isError ? (
          <ErrorState message={errorMessage(members.error)} onRetry={() => members.refetch()} />
        ) : members.data.data.length === 0 ? (
          <EmptyState title="No members found" description={debounced || role || status ? 'Try a different search or filter.' : 'Invite people to get started.'} />
        ) : (
          <>
            <Table>
              <thead className="bg-black/[0.02]">
                <tr><Th>Member</Th><Th>Role</Th><Th>Status</Th><Th>Joined</Th><Th><span className="sr-only">Actions</span></Th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.data.data.map((m) => {
                  const self = m.userId === me?.user.id
                  return (
                    <tr key={m.userId}>
                      <Td>
                        <p className="font-medium text-slate-900">{m.name}{self && <span className="ml-2 text-xs font-normal text-slate-500">(you)</span>}</p>
                        <p className="text-xs text-slate-500">{m.email}</p>
                      </Td>
                      <Td>
                        <label className="sr-only" htmlFor={`role-${m.userId}`}>Role for {m.name}</label>
                        <Select id={`role-${m.userId}`} className="w-40" value={m.role} disabled={patch.isPending} onChange={(e) => patch.mutate({ userId: m.userId, role: e.target.value as Role })}>
                          <option value="institution_admin">Administrator</option>
                          <option value="instructor">Instructor</option>
                          <option value="student">Student</option>
                        </Select>
                      </Td>
                      <Td><StatusBadge status={m.status} /></Td>
                      <Td>{formatDate(m.joinedAt)}</Td>
                      <Td className="text-right">
                        <Button variant={m.status === 'active' ? 'secondary' : 'primary'} onClick={() => setToggling(m)}>
                          {m.status === 'active' ? 'Suspend' : 'Reactivate'}
                        </Button>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
            <Pagination page={members.data.meta.page} pageSize={members.data.meta.pageSize} total={members.data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>

      <h2 className="mb-3 mt-10 text-lg font-semibold text-navy-900">Pending invitations</h2>
      <Card>
        {invitations.isPending ? (
          <Loading />
        ) : invitations.isError ? (
          <ErrorState message={errorMessage(invitations.error)} onRetry={() => invitations.refetch()} />
        ) : invitations.data.length === 0 ? (
          <EmptyState title="No pending invitations" />
        ) : (
          <Table>
            <thead className="bg-black/[0.02]"><tr><Th>Email</Th><Th>Role</Th><Th>Expires</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {invitations.data.map((i) => (
                <tr key={i.id}>
                  <Td>{i.email}</Td>
                  <Td><Badge tone="blue">{roleLabel[i.role]}</Badge></Td>
                  <Td>{formatDateTime(i.expiresAt)}</Td>
                  <Td className="text-right"><Button variant="ghost" onClick={() => setRevoking(i)}>Revoke</Button></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <InviteModal open={inviting} onClose={() => setInviting(false)} institutionId={id} />
      <ConfirmDialog
        open={!!toggling}
        danger={toggling?.status === 'active'}
        title={toggling?.status === 'active' ? 'Suspend member?' : 'Reactivate member?'}
        message={toggling?.status === 'active' ? `${toggling?.name} will lose access to ${inst.name} immediately.` : `${toggling?.name} will regain access to ${inst.name}.`}
        confirmLabel={toggling?.status === 'active' ? 'Suspend' : 'Reactivate'}
        loading={patch.isPending}
        onConfirm={() => toggling && patch.mutate({ userId: toggling.userId, status: toggling.status === 'active' ? 'suspended' : 'active' })}
        onCancel={() => setToggling(null)}
      />
      <ConfirmDialog
        open={!!revoking}
        danger
        title="Revoke invitation?"
        message={`The invitation sent to ${revoking?.email} will stop working.`}
        confirmLabel="Revoke"
        loading={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking)}
        onCancel={() => setRevoking(null)}
      />
    </>
  )
}

/* ---------------------------------------------------------------- settings */

const settingsSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(120),
  timezone: z.string().trim().max(60),
  contactEmail: z.string().trim().refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  supportUrl: z.string().trim().refine((v) => v === '' || z.string().url().safeParse(v).success, 'Enter a full URL, e.g. https://example.com'),
})

interface InstitutionInfo {
  institution: { id: string; name: string; settings: { timezone?: string; contactEmail?: string; supportUrl?: string } }
}

export function InstitutionSettingsPage() {
  const inst = useInstitution()
  const q = useQuery({
    queryKey: ['inst', inst.institutionId, 'info'],
    queryFn: async () => (await api.get<InstitutionInfo>(`/institutions/${inst.institutionId}`)).data.institution,
  })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  return <SettingsForm institutionId={inst.institutionId} initial={q.data} />
}

function SettingsForm({ institutionId, initial }: { institutionId: string; initial: InstitutionInfo['institution'] }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof settingsSchema>>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      name: initial.name,
      timezone: initial.settings.timezone ?? '',
      contactEmail: initial.settings.contactEmail ?? '',
      supportUrl: initial.settings.supportUrl ?? '',
    },
  })
  const e = form.formState.errors
  return (
    <>
      <PageHeader title="Settings" description="How your institution appears to its members." />
      <Card className="max-w-2xl p-6">
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (v) => {
            setServerError(null)
            try {
              const settings = Object.fromEntries(
                (['timezone', 'contactEmail', 'supportUrl'] as const).filter((k) => v[k] !== '').map((k) => [k, v[k]]),
              )
              await api.patch(`/institutions/${institutionId}`, { name: v.name, settings })
              await qc.invalidateQueries({ queryKey: ['inst', institutionId] })
              await qc.invalidateQueries({ queryKey: ['me'] })
              toast.success('Settings saved')
              form.reset(v)
            } catch (err) {
              setServerError(errorMessage(err))
            }
          })}
        >
          <FormError message={serverError} />
          <Field label="Institution name" error={e.name?.message}>{(p) => <Input {...p} {...form.register('name')} />}</Field>
          <Field label="Time zone" error={e.timezone?.message} hint="For example Europe/Berlin.">{(p) => <Input {...p} {...form.register('timezone')} />}</Field>
          <Field label="Contact email" error={e.contactEmail?.message}>{(p) => <Input {...p} type="email" {...form.register('contactEmail')} />}</Field>
          <Field label="Support URL" error={e.supportUrl?.message}>{(p) => <Input {...p} type="url" {...form.register('supportUrl')} />}</Field>
          <div className="flex justify-end pt-2">
            <Button type="submit" loading={form.formState.isSubmitting} disabled={!form.formState.isDirty}>Save changes</Button>
          </div>
        </form>
      </Card>
    </>
  )
}
