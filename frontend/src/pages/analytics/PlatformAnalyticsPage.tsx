import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { LiveBadge } from '../../components/fx'
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Select, StatCard, Table, Td, Th, formatDate } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'

interface PlatformAnalytics {
  days: number
  totals: { institutions: number; users: number; students: number; courses: number; enrollments: number; completions: number; completionRate: number | null; examAttempts: number; averageExamScore: number | null; certificates: number; activeLearners: number }
  timeline: { day: string; signups: number; enrollments: number; lessons: number }[]
  institutions: { id: string; name: string; status: string; plan: string; students: number; courses: number; enrollments: number; completionRate: number | null; lastActivity: string | null }[]
  topCourses: { id: string; title: string; institutionName: string; enrolled: number; completionRate: number | null }[]
}

const pct = (n: number | null) => (n === null ? '—' : `${n}%`)
const SERIES = [
  { key: 'lessons', label: 'Lessons completed', color: '#0a84ff' },
  { key: 'enrollments', label: 'New enrolments', color: '#bf5af2' },
  { key: 'signups', label: 'New accounts', color: '#30d158' },
] as const

export function PlatformAnalyticsPage() {
  const [days, setDays] = useState('30')
  const [hidden, setHidden] = useState<string[]>([])
  const q = useQuery({
    queryKey: ['platform', 'analytics', days],
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: async () => (await api.get<PlatformAnalytics>('/platform/analytics', { params: { days } })).data,
  })
  const d = q.data
  return (
    <>
      <PageHeader
        title="Analytics"
        description="Learning activity across every institution on the platform."
        actions={(
          <div className="flex items-center gap-3">
            <LiveBadge updatedAt={q.dataUpdatedAt} />
            <Select id="platform-analytics-range" aria-label="Time range" className="w-40" value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
            </Select>
          </div>
        )}
      />
      {!d ? (q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : <Loading />) : (
        <>
          <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Institutions" value={d.totals.institutions} hint={`${d.totals.users} accounts · ${d.totals.students} students`} />
            <StatCard label="Active learners" value={d.totals.activeLearners} hint={`Finished a lesson in the last ${d.days} days`} />
            <StatCard label="Completion rate" value={pct(d.totals.completionRate)} hint={`${d.totals.completions} of ${d.totals.enrollments} enrolments`} />
            <StatCard label="Certificates" value={d.totals.certificates} hint={`${d.totals.courses} courses · ${pct(d.totals.averageExamScore)} average exam score`} />
          </div>

          <Card className="mt-6 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">Activity</h2>
              <div className="flex flex-wrap gap-2">
                {SERIES.map((s) => {
                  const off = hidden.includes(s.key)
                  return (
                    <button key={s.key} type="button" aria-pressed={!off} onClick={() => setHidden((h) => (off ? h.filter((x) => x !== s.key) : [...h, s.key]))}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset transition ${off ? 'bg-white/40 text-slate-400 ring-black/5' : 'bg-white/80 text-slate-700 ring-black/10'}`}>
                      <span className="size-2 rounded-full" style={{ background: off ? '#cbd5e1' : s.color }} />{s.label}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="mt-4 h-64" role="img" aria-label="Daily platform activity chart">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={d.timeline} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <defs>{SERIES.map((s) => <linearGradient key={s.key} id={`pg-${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity={0.35} /><stop offset="100%" stopColor={s.color} stopOpacity={0} /></linearGradient>)}</defs>
                  <CartesianGrid stroke="rgba(0,0,0,0.06)" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={(v: string) => v.slice(5)} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 10px 30px rgb(30 40 90 / 0.15)' }} />
                  {SERIES.filter((s) => !hidden.includes(s.key)).map((s) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} fill={`url(#pg-${s.key})`} />)}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="mt-6">
            <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Institutions</h2>
            {d.institutions.length === 0 ? <EmptyState title="No institutions yet" /> : (
              <Table>
                <thead><tr><Th>Institution</Th><Th>Plan</Th><Th>Students</Th><Th>Courses</Th><Th>Enrolments</Th><Th>Completion</Th><Th>Last activity</Th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.institutions.map((i) => (
                    <tr key={i.id}>
                      <Td><span className="font-medium text-slate-900">{i.name}</span> {i.status === 'suspended' && <Badge tone="red">Suspended</Badge>}</Td>
                      <Td><Badge tone={i.plan === 'Free' ? 'gray' : 'blue'}>{i.plan}</Badge></Td>
                      <Td>{i.students}</Td><Td>{i.courses}</Td><Td>{i.enrollments}</Td><Td>{pct(i.completionRate)}</Td>
                      <Td>{i.lastActivity ? formatDate(i.lastActivity) : '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <Card className="mt-6">
            <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Most popular courses</h2>
            {d.topCourses.length === 0 ? <EmptyState title="No courses yet" /> : (
              <ul className="divide-y divide-slate-100">
                {d.topCourses.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{c.title}</p><p className="truncate text-xs text-slate-500">{c.institutionName}</p></div>
                    <span className="text-sm text-slate-700">{c.enrolled} enrolled</span>
                    {c.completionRate !== null && <Badge tone="green">{c.completionRate}% complete</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  )
}
