import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AddMemberModal } from '../../components/AddMemberModal'
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, formatDate, Input, Loading, PageHeader, Pagination, Select, StatusBadge, Table, Td, Th, useDebounced, useToast,
} from '../../components/ui'
import { api, errorMessage, type Paged, type Role, type Status } from '../../lib/api'

interface Row { userId: string; name: string; email: string; role: Role; status: Status; categoryId: string | null; categoryName: string | null; joinedAt: string }

/** Super admin view of one institution: exactly who is in it, with role, category and status editable. */
export function PlatformInstitutionPage() {
  const { institutionId = '' } = useParams()
  const qc = useQueryClient()
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [role, setRole] = useState<'' | Role>('')
  const [adding, setAdding] = useState(false)
  const [toggling, setToggling] = useState<Row | null>(null)
  const debounced = useDebounced(search)
  const key = ['platform', 'institution', institutionId]

  const inst = useQuery({ queryKey: [...key, 'info'], queryFn: async () => (await api.get<{ institution: { name: string; slug: string; students: number; instructors: number; admins: number } }>(`/platform/institutions/${institutionId}`)).data.institution })
  const categories = useQuery({ queryKey: [...key, 'categories'], queryFn: async () => (await api.get<{ data: { id: string; name: string }[] }>(`/platform/institutions/${institutionId}/categories`)).data.data })
  const members = useQuery({
    queryKey: [...key, 'members', page, debounced, role],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get<Paged<Row>>(`/platform/institutions/${institutionId}/members`, { params: { page, search: debounced || undefined, role: role || undefined } })).data,
  })
  const patch = useMutation({
    mutationFn: async (v: { userId: string; role?: Role; status?: Status; categoryId?: string | null }) => api.patch(`/platform/institutions/${institutionId}/members/${v.userId}`, { role: v.role, status: v.status, categoryId: v.categoryId }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['platform'] }); toast.success('Member updated') },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setToggling(null),
  })

  if (inst.isPending) return <Loading />
  if (inst.isError) return <ErrorState message={errorMessage(inst.error)} onRetry={() => inst.refetch()} />
  const i = inst.data
  return (
    <>
      <p className="mb-2 text-sm"><Link to="/platform/institutions" className="text-primary-600 hover:underline">← Institutions</Link></p>
      <PageHeader title={i.name} description={`${i.admins} administrators · ${i.instructors} teachers · ${i.students} students`} actions={<Button onClick={() => setAdding(true)}>Add people</Button>} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-slate-200 p-4">
          <div className="w-full sm:w-72">
            <label htmlFor="pm-search" className="sr-only">Search members</label>
            <Input id="pm-search" type="search" placeholder="Search by name or email" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
          </div>
          <div className="w-full sm:w-48">
            <label htmlFor="pm-role" className="sr-only">Filter by role</label>
            <Select id="pm-role" value={role} onChange={(e) => { setRole(e.target.value as '' | Role); setPage(1) }}>
              <option value="">All roles</option>
              <option value="institution_admin">Administrators</option>
              <option value="instructor">Teachers</option>
              <option value="student">Students</option>
            </Select>
          </div>
        </div>
        {members.isPending ? <Loading /> : members.isError ? <ErrorState message={errorMessage(members.error)} onRetry={() => members.refetch()} /> : members.data.data.length === 0 ? (
          <EmptyState title="Nobody here yet" description="Add people with the button above." />
        ) : (
          <>
            <Table>
              <thead className="bg-black/[0.02]"><tr><Th>Member</Th><Th>Role</Th><Th>Category</Th><Th>Status</Th><Th>Joined</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {members.data.data.map((m) => (
                  <tr key={m.userId}>
                    <Td><p className="font-medium text-slate-900">{m.name}</p><p className="text-xs text-slate-500">{m.email}</p></Td>
                    <Td>
                      <label className="sr-only" htmlFor={`r-${m.userId}`}>Role for {m.name}</label>
                      <Select id={`r-${m.userId}`} className="w-40" value={m.role} disabled={patch.isPending} onChange={(e) => patch.mutate({ userId: m.userId, role: e.target.value as Role })}>
                        <option value="institution_admin">Administrator</option>
                        <option value="instructor">Teacher</option>
                        <option value="student">Student</option>
                      </Select>
                    </Td>
                    <Td>
                      {m.role === 'student' ? <span className="text-slate-400">&mdash;</span> : (
                        <>
                          <label className="sr-only" htmlFor={`c-${m.userId}`}>Category for {m.name}</label>
                          <Select id={`c-${m.userId}`} className="w-56" value={m.categoryId ?? ''} disabled={patch.isPending} onChange={(e) => patch.mutate({ userId: m.userId, categoryId: e.target.value || null })}>
                            <option value="">No category (sees nothing)</option>
                            {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </Select>
                        </>
                      )}
                    </Td>
                    <Td><StatusBadge status={m.status} /></Td>
                    <Td>{formatDate(m.joinedAt)}</Td>
                    <Td className="text-right"><Button variant={m.status === 'active' ? 'secondary' : 'primary'} onClick={() => setToggling(m)}>{m.status === 'active' ? 'Suspend' : 'Reactivate'}</Button></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={members.data.meta.page} pageSize={members.data.meta.pageSize} total={members.data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>
      <AddMemberModal open={adding} onClose={() => setAdding(false)} membersUrl={`/platform/institutions/${institutionId}/members`} categoriesUrl={`/platform/institutions/${institutionId}/categories`} institutionName={i.name} invalidate={['platform']} canAssignCategory />
      <ConfirmDialog
        open={!!toggling}
        danger={toggling?.status === 'active'}
        title={toggling?.status === 'active' ? 'Suspend member?' : 'Reactivate member?'}
        message={toggling?.status === 'active' ? `${toggling?.name} will lose access to ${i.name} immediately.` : `${toggling?.name} will regain access to ${i.name}.`}
        confirmLabel={toggling?.status === 'active' ? 'Suspend' : 'Reactivate'}
        loading={patch.isPending}
        onConfirm={() => toggling && patch.mutate({ userId: toggling.userId, status: toggling.status === 'active' ? 'suspended' : 'active' })}
        onCancel={() => setToggling(null)}
      />
    </>
  )
}
