import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link } from 'react-router-dom'
import { useInstitution } from '../../components/AppLayout'
import { LiveBadge } from '../../components/fx'
import { Badge, Button, Card, EmptyState, ErrorState, Loading, PageHeader, Select, StatCard, Table, Td, Th, formatDate } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'

interface Analytics {
  days: number
  scope: 'institution' | 'own_courses'
  totals: {
    courses: number; publishedCourses: number; learners: number; enrollments: number; completions: number; completionRate: number | null
    examAttempts: number; averageExamScore: number | null; examPassRate: number | null; certificates: number; submissions: number; graded: number
  }
  timeline: { day: string; enrollments: number; lessons: number; exams: number }[]
  courses: { id: string; title: string; status: string; enrolled: number; completed: number; completionRate: number | null; averageProgress: number; examAttempts: number; averageExamScore: number | null; certificates: number }[]
  exams: { id: string; title: string; courseTitle: string; passScore: number; attempts: number; students: number; averageScore: number | null; passRate: number | null }[]
  quietLearners: { userId: string; name: string; email: string; courseId: string; courseTitle: string; lastActivity: string | null; percent: number }[]
}

const pct = (n: number | null) => (n === null ? '—' : `${n}%`)
const SERIES = [
  { key: 'lessons', label: 'Lessons completed', color: '#0a84ff' },
  { key: 'enrollments', label: 'New enrolments', color: '#bf5af2' },
  { key: 'exams', label: 'Exams submitted', color: '#ff6b9a' },
] as const

function Bar({ value }: { value: number }) {
  return (
    <div className="flex items-center gap-2">
      <div role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 w-24 overflow-hidden rounded-full bg-black/5"><div className="progress-fill h-full rounded-full" style={{ width: `${value}%` }} /></div>
      <span className="w-9 text-xs text-slate-600">{value}%</span>
    </div>
  )
}

function csv(a: Analytics) {
  const cell = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = [['Course', 'Status', 'Enrolled', 'Completed', 'Completion rate %', 'Average progress %', 'Exam attempts', 'Average exam score %', 'Certificates']]
  for (const c of a.courses) rows.push([c.title, c.status, c.enrolled, c.completed, c.completionRate, c.averageProgress, c.examAttempts, c.averageExamScore, c.certificates].map(String))
  return rows.map((r) => r.map(cell).join(',')).join('\n')
}

export function AnalyticsPage() {
  const inst = useInstitution()
  const [days, setDays] = useState('30')
  const [hidden, setHidden] = useState<string[]>([])
  const q = useQuery({
    queryKey: ['inst', inst.institutionId, 'analytics', days],
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: async () => (await api.get<Analytics>(`/institutions/${inst.institutionId}/analytics`, { params: { days } })).data,
  })
  const download = () => {
    if (!q.data) return
    const url = URL.createObjectURL(new Blob([csv(q.data)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `analytics-${inst.name.toLowerCase().replace(/\W+/g, '-')}.csv`; a.click()
    URL.revokeObjectURL(url)
  }
  const d = q.data
  return (
    <>
      <PageHeader
        title="Analytics"
        description={d?.scope === 'own_courses' ? 'How learners are doing in the courses you teach.' : 'How learning is going across the institution.'}
        actions={(
          <div className="flex items-center gap-3">
            <LiveBadge updatedAt={q.dataUpdatedAt} />
            <Select id="analytics-range" aria-label="Time range" className="w-40" value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
            </Select>
            <Button variant="secondary" onClick={download} disabled={!d || d.courses.length === 0}>Export CSV</Button>
          </div>
        )}
      />
      {!d ? (q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : <Loading />) : (
        <>
          <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Learners" value={d.totals.learners} hint={`${d.totals.enrollments} ${d.totals.enrollments === 1 ? 'enrolment' : 'enrolments'} in ${d.totals.publishedCourses} published ${d.totals.publishedCourses === 1 ? 'course' : 'courses'}`} />
            <StatCard label="Completion rate" value={pct(d.totals.completionRate)} hint={`${d.totals.completions} finished`} />
            <StatCard label="Average exam score" value={pct(d.totals.averageExamScore)} hint={`${pct(d.totals.examPassRate)} pass rate · ${d.totals.examAttempts} ${d.totals.examAttempts === 1 ? 'attempt' : 'attempts'}`} />
            <StatCard label="Certificates" value={d.totals.certificates} hint={`${d.totals.graded} of ${d.totals.submissions} assignments graded`} />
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
            <div className="mt-4 h-64" role="img" aria-label="Daily learning activity chart">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={d.timeline} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <defs>{SERIES.map((s) => <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={s.color} stopOpacity={0.35} /><stop offset="100%" stopColor={s.color} stopOpacity={0} /></linearGradient>)}</defs>
                  <CartesianGrid stroke="rgba(0,0,0,0.06)" vertical={false} />
                  <XAxis dataKey="day" tickFormatter={(v: string) => v.slice(5)} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 10px 30px rgb(30 40 90 / 0.15)' }} />
                  {SERIES.filter((s) => !hidden.includes(s.key)).map((s) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} fill={`url(#g-${s.key})`} />)}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="mt-6">
            <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Courses</h2>
            {d.courses.length === 0 ? <EmptyState title="No courses yet" description="Course numbers appear here once you have courses." /> : (
              <Table>
                <thead><tr><Th>Course</Th><Th>Enrolled</Th><Th>Completed</Th><Th>Average progress</Th><Th>Exam average</Th><Th>Certificates</Th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.courses.map((c) => (
                    <tr key={c.id}>
                      <Td><Link to={`/i/${inst.institutionId}/courses/${c.id}`} className="font-medium text-primary-600 hover:underline">{c.title}</Link> {c.status !== 'published' && <Badge tone={c.status === 'draft' ? 'amber' : 'gray'}>{c.status}</Badge>}</Td>
                      <Td>{c.enrolled}</Td>
                      <Td>{c.completed} <span className="text-xs text-slate-500">({pct(c.completionRate)})</span></Td>
                      <Td><Bar value={c.averageProgress} /></Td>
                      <Td>{pct(c.averageExamScore)}</Td>
                      <Td>{c.certificates}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Exams</h2>
              {d.exams.length === 0 ? <EmptyState title="No published exams" /> : (
                <ul className="divide-y divide-slate-100">
                  {d.exams.map((e) => (
                    <li key={e.id} className="flex items-center gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{e.title}</p><p className="truncate text-xs text-slate-500">{e.courseTitle} · {e.students} {e.students === 1 ? 'student' : 'students'} · {e.attempts} attempts</p></div>
                      <div className="text-right text-xs text-slate-500"><p className="text-sm font-semibold text-slate-900">{pct(e.averageScore)}</p>average</div>
                      <Badge tone={e.passRate === null ? 'gray' : e.passRate >= 60 ? 'green' : 'amber'}>{pct(e.passRate)} pass</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Learners who went quiet</h2>
              {d.quietLearners.length === 0 ? <EmptyState title="Everyone is active" description="Learners with no progress for a week appear here." /> : (
                <ul className="divide-y divide-slate-100">
                  {d.quietLearners.map((l) => (
                    <li key={`${l.userId}-${l.courseId}`} className="flex items-center gap-3 px-5 py-3">
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{l.name}</p><p className="truncate text-xs text-slate-500">{l.courseTitle} · {l.lastActivity ? `last active ${formatDate(l.lastActivity)}` : 'no lessons done yet'}</p></div>
                      <Bar value={l.percent} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  )
}
