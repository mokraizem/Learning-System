import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useInstitution } from '../../components/AppLayout'
import { useNow } from '../../components/fx'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, FormError, Input, Loading, Modal, PageHeader, Select, Table, Td, Th, formatDateTime, useToast,
} from '../../components/ui'
import { api, errorMessage } from '../../lib/api'

/* ------------------------------------------------------------------- types */

type State = 'draft' | 'published'
type QType = 'single' | 'multiple' | 'true_false'
interface ExamRow { id: string; title: string; description: string; status: State; timeLimitMinutes: number | null; passScore: number; maxAttempts: number | null; questionCount: number; bestScore: number | null; attemptsUsed: number }
interface Exam { id: string; courseId: string; title: string; description: string; status: State; timeLimitMinutes: number | null; passScore: number; maxAttempts: number | null }
interface Option { id: string; text: string; isCorrect?: boolean }
interface Question { id: string; type: QType; prompt: string; points: number; position: number; options: Option[] }
interface ExamDetail { exam: Exam; questions: Question[] }
interface Attempt { id: string; examId: string; status: 'in_progress' | 'submitted'; startedAt: string; deadline: string | null; submittedAt: string | null; score: number | null; passed: boolean | null; pointsEarned: number | null; pointsTotal: number | null; expired: boolean; name?: string; email?: string }
interface Review { questionId: string; prompt: string; points: number; earned: number; isCorrect: boolean; selected: string[]; correct: string[]; options: { id: string; text: string }[] }
interface Result { attempt: Attempt; review: Review[] }

interface AssignmentRow { id: string; title: string; status: State; dueAt: string | null; maxPoints: number; mySubmissionStatus: 'submitted' | 'graded' | null; myGrade: number | null; submissionCount?: number }
interface Assignment { id: string; courseId: string; title: string; instructions: string; status: State; dueAt: string | null; maxPoints: number }
interface Submission { id: string; userId: string; text: string; linkUrl: string | null; status: 'submitted' | 'graded'; late: boolean; grade: number | null; feedback: string; submittedAt: string; gradedAt: string | null; name?: string; email?: string }

const stateTone = { draft: 'amber', published: 'green' } as const
const typeLabel: Record<QType, string> = { single: 'Single choice', multiple: 'Multiple choice', true_false: 'True / false' }
const textareaCls = 'block w-full rounded-xl border-0 bg-white/80 px-3.5 py-2.5 text-sm text-slate-900 ring-1 ring-inset ring-black/10 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-primary-600'
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v))
/** `datetime-local` value <-> ISO string. */
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '')
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)

function useCourseCanEdit(institutionId: string, courseId: string | undefined) {
  return useQuery({
    queryKey: ['inst', institutionId, 'course', courseId],
    enabled: !!courseId,
    queryFn: async () => (await api.get<{ course: { canEdit: boolean; canAuthor: boolean; title: string } }>(`/institutions/${institutionId}/courses/${courseId}`)).data,
  })
}

/* ------------------------------------------------- course page: the two lists */

export function CourseAssessments({ courseId, canEdit: canManage, canAuthor, visible }: { courseId: string; canEdit: boolean; canAuthor: boolean; visible: boolean }) {
  const canEdit = canAuthor
  const inst = useInstitution()
  const base = `/institutions/${inst.institutionId}`
  const staff = inst.role !== 'student'
  const navigate = useNavigate()
  const [creating, setCreating] = useState<'exam' | 'assignment' | null>(null)
  const exams = useQuery({ queryKey: ['inst', inst.institutionId, 'course', courseId, 'exams'], enabled: visible, queryFn: async () => (await api.get<{ data: ExamRow[] }>(`${base}/courses/${courseId}/exams`)).data.data })
  const tasks = useQuery({ queryKey: ['inst', inst.institutionId, 'course', courseId, 'assignments'], enabled: visible, queryFn: async () => (await api.get<{ data: AssignmentRow[] }>(`${base}/courses/${courseId}/assignments`)).data.data })
  if (!visible) return null
  const link = (kind: 'exams' | 'assignments', id: string) => `/i/${inst.institutionId}/${kind}/${id}`

  return (
    <>
    {canManage && !canAuthor && (
      <p className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
        You can only create exams and assignments for courses in your own category{inst.categoryName ? ` (${inst.categoryName})` : ''}. Ask an administrator to assign or change your category.
      </p>
    )}
    <div className="mt-6 grid gap-6 lg:grid-cols-2">
      <Card>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Exams</h2>
          {canEdit && <Button variant="ghost" onClick={() => setCreating('exam')}>New exam</Button>}
        </div>
        {exams.isPending ? <Loading /> : exams.isError ? <ErrorState message={errorMessage(exams.error)} onRetry={() => exams.refetch()} /> : exams.data.length === 0 ? (
          <EmptyState title="No exams yet" description={canEdit ? 'Create an exam to test what students learned.' : undefined} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {exams.data.map((e) => (
              <li key={e.id}>
                <Link to={link('exams', e.id)} className="flex items-center gap-3 px-5 py-3 transition hover:bg-white/60">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{e.title}</p>
                    <p className="text-xs text-slate-500">
                      {e.questionCount} {e.questionCount === 1 ? 'question' : 'questions'}
                      {e.timeLimitMinutes ? ` · ${e.timeLimitMinutes} min` : ' · no time limit'} · pass {e.passScore}%
                    </p>
                  </div>
                  {staff ? <Badge tone={stateTone[e.status]}>{e.status}</Badge>
                    : e.bestScore !== null ? <Badge tone={e.bestScore >= e.passScore ? 'green' : 'red'}>Best {e.bestScore}%</Badge>
                      : <Badge tone="blue">Not taken</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Assignments</h2>
          {canEdit && <Button variant="ghost" onClick={() => setCreating('assignment')}>New assignment</Button>}
        </div>
        {tasks.isPending ? <Loading /> : tasks.isError ? <ErrorState message={errorMessage(tasks.error)} onRetry={() => tasks.refetch()} /> : tasks.data.length === 0 ? (
          <EmptyState title="No assignments yet" description={canEdit ? 'Create an assignment for students to hand in work.' : undefined} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {tasks.data.map((a) => (
              <li key={a.id}>
                <Link to={link('assignments', a.id)} className="flex items-center gap-3 px-5 py-3 transition hover:bg-white/60">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{a.title}</p>
                    <p className="text-xs text-slate-500">{a.dueAt ? `Due ${formatDateTime(a.dueAt)}` : 'No due date'} · {a.maxPoints} points</p>
                  </div>
                  {staff ? (
                    <span className="flex items-center gap-2"><span className="text-xs text-slate-500">{a.submissionCount ?? 0} submitted</span><Badge tone={stateTone[a.status]}>{a.status}</Badge></span>
                  ) : a.mySubmissionStatus === 'graded' ? <Badge tone="green">{a.myGrade}/{a.maxPoints}</Badge>
                    : a.mySubmissionStatus === 'submitted' ? <Badge tone="blue">Submitted</Badge>
                      : <Badge tone="amber">To do</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {creating === 'exam' && <ExamSettingsModal courseId={courseId} onClose={() => setCreating(null)} onSaved={(id) => navigate(link('exams', id))} />}
      {creating === 'assignment' && <AssignmentSettingsModal courseId={courseId} onClose={() => setCreating(null)} onSaved={(id) => navigate(link('assignments', id))} />}
    </div>
    </>
  )
}

/* ------------------------------------------------------------ exam settings */

function ExamSettingsModal({ courseId, exam, onClose, onSaved }: { courseId?: string; exam?: Exam; onClose: () => void; onSaved: (id: string) => void }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const [title, setTitle] = useState(exam?.title ?? '')
  const [description, setDescription] = useState(exam?.description ?? '')
  const [time, setTime] = useState(exam?.timeLimitMinutes?.toString() ?? '')
  const [pass, setPass] = useState((exam?.passScore ?? 60).toString())
  const [attempts, setAttempts] = useState(exam ? (exam.maxAttempts?.toString() ?? '') : '1')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setError(null)
    if (title.trim().length < 3) return setError('The title needs at least 3 characters.')
    setBusy(true)
    try {
      const body = { title: title.trim(), description: description.trim(), timeLimitMinutes: numOrNull(time), passScore: Number(pass), maxAttempts: numOrNull(attempts) }
      const base = `/institutions/${inst.institutionId}`
      const id = exam ? (await api.patch(`${base}/exams/${exam.id}`, body), exam.id) : (await api.post<{ exam: { id: string } }>(`${base}/courses/${courseId}/exams`, body)).data.exam.id
      await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] })
      onSaved(id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open title={exam ? 'Exam settings' : 'New exam'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <FormError message={error} />
        <Field label="Title">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Description">{(p) => <textarea {...p} rows={3} className={textareaCls} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Time limit (min)" hint="Empty = none">{(p) => <Input {...p} type="number" min={1} max={600} value={time} onChange={(e) => setTime(e.target.value)} />}</Field>
          <Field label="Pass mark (%)">{(p) => <Input {...p} type="number" min={0} max={100} value={pass} onChange={(e) => setPass(e.target.value)} />}</Field>
          <Field label="Attempts" hint="Empty = unlimited">{(p) => <Input {...p} type="number" min={1} max={20} value={attempts} onChange={(e) => setAttempts(e.target.value)} />}</Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{exam ? 'Save' : 'Create draft'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/* ----------------------------------------------------------- question editor */

const blankOptions = (type: QType) => (type === 'true_false' ? [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] : [{ text: '', isCorrect: true }, { text: '', isCorrect: false }])

function QuestionModal({ examId, question, onClose }: { examId: string; question?: Question; onClose: () => void }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const [type, setType] = useState<QType>(question?.type ?? 'single')
  const [prompt, setPrompt] = useState(question?.prompt ?? '')
  const [points, setPoints] = useState((question?.points ?? 1).toString())
  const [options, setOptions] = useState(question ? question.options.map((o) => ({ text: o.text, isCorrect: !!o.isCorrect })) : blankOptions('single'))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const changeType = (t: QType) => { setType(t); if (t === 'true_false' || type === 'true_false') setOptions(blankOptions(t)) }
  const mark = (i: number) => setOptions((os) => os.map((o, j) => (type === 'multiple' ? (j === i ? { ...o, isCorrect: !o.isCorrect } : o) : { ...o, isCorrect: j === i })))
  const save = async () => {
    setError(null)
    setBusy(true)
    try {
      const body = { type, prompt: prompt.trim(), points: Number(points), options: options.map((o) => ({ text: o.text.trim(), isCorrect: o.isCorrect })) }
      const base = `/institutions/${inst.institutionId}`
      if (question) await api.patch(`${base}/questions/${question.id}`, body)
      else await api.post(`${base}/exams/${examId}/questions`, body)
      await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId, 'exam', examId] })
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open title={question ? 'Edit question' : 'Add question'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <FormError message={error} />
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <Field label="Type">{(p) => (
            <Select {...p} value={type} onChange={(e) => changeType(e.target.value as QType)}>
              {(Object.keys(typeLabel) as QType[]).map((t) => <option key={t} value={t}>{typeLabel[t]}</option>)}
            </Select>
          )}</Field>
          <Field label="Points">{(p) => <Input {...p} type="number" min={1} max={100} value={points} onChange={(e) => setPoints(e.target.value)} />}</Field>
        </div>
        <Field label="Question">{(p) => <textarea {...p} rows={3} className={textareaCls} value={prompt} onChange={(e) => setPrompt(e.target.value)} />}</Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-slate-700">Answers <span className="font-normal text-slate-500">· {type === 'multiple' ? 'tick every correct answer' : 'pick the correct answer'}</span></legend>
          <ul className="space-y-2">
            {options.map((o, i) => (
              <li key={i} className="flex items-center gap-2">
                <input
                  type={type === 'multiple' ? 'checkbox' : 'radio'}
                  name="correct"
                  aria-label={`Answer ${i + 1} is correct`}
                  checked={o.isCorrect}
                  onChange={() => mark(i)}
                  className="size-4 accent-primary-600"
                />
                <Input aria-label={`Answer ${i + 1}`} value={o.text} disabled={type === 'true_false'} onChange={(e) => setOptions((os) => os.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                {type !== 'true_false' && options.length > 2 && (
                  <button type="button" aria-label={`Remove answer ${i + 1}`} className="px-2 text-slate-400 hover:text-red-600" onClick={() => setOptions((os) => os.filter((_, j) => j !== i))}>✕</button>
                )}
              </li>
            ))}
          </ul>
          {type !== 'true_false' && options.length < 8 && (
            <button type="button" className="mt-2 text-xs font-medium text-primary-600 hover:underline" onClick={() => setOptions((os) => [...os, { text: '', isCorrect: false }])}>+ Add answer</button>
          )}
        </fieldset>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Save question</Button>
        </div>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ exam page */

export function ExamPage() {
  const inst = useInstitution()
  const { examId = '' } = useParams()
  const key = ['inst', inst.institutionId, 'exam', examId]
  const q = useQuery({ queryKey: key, queryFn: async () => (await api.get<ExamDetail>(`/institutions/${inst.institutionId}/exams/${examId}`)).data })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  return inst.role === 'student' ? <TakeExam detail={q.data} /> : <ManageExam detail={q.data} />
}

function BackToCourse({ courseId, title }: { courseId: string; title?: string }) {
  const inst = useInstitution()
  return <Link to={`/i/${inst.institutionId}/courses/${courseId}`} className="text-sm font-medium text-primary-600 hover:underline">← {title ?? 'Back to course'}</Link>
}

function ManageExam({ detail }: { detail: ExamDetail }) {
  const inst = useInstitution()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const { exam, questions } = detail
  const base = `/institutions/${inst.institutionId}`
  const course = useCourseCanEdit(inst.institutionId, exam.courseId)
  const canEdit = !!course.data?.course.canAuthor
  const manage = !!course.data?.course.canEdit
  const [editing, setEditing] = useState(false)
  const [question, setQuestion] = useState<Question | 'new' | null>(null)
  const [deleting, setDeleting] = useState<{ kind: 'exam' | 'question'; id: string } | null>(null)
  const attempts = useQuery({
    queryKey: ['inst', inst.institutionId, 'exam', exam.id, 'attempts'],
    enabled: manage,
    queryFn: async () => (await api.get<{ data: Attempt[] }>(`${base}/exams/${exam.id}/attempts`)).data.data,
  })
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const total = questions.reduce((s, x) => s + x.points, 0)

  return (
    <>
      <PageHeader
        title={exam.title}
        description={exam.description || undefined}
        actions={canEdit && (
          <div className="flex flex-wrap gap-2">
            {exam.status === 'draft'
              ? <Button onClick={() => run.mutate(() => api.post(`${base}/exams/${exam.id}/status`, { status: 'published' }))}>Publish</Button>
              : <Button variant="secondary" onClick={() => run.mutate(() => api.post(`${base}/exams/${exam.id}/status`, { status: 'draft' }))}>Unpublish</Button>}
            <Button variant="secondary" onClick={() => setEditing(true)}>Settings</Button>
            <Button variant="ghost" onClick={() => setDeleting({ kind: 'exam', id: exam.id })}>Delete</Button>
          </div>
        )}
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <BackToCourse courseId={exam.courseId} title={course.data?.course.title} />
        <Badge tone={stateTone[exam.status]}>{exam.status}</Badge>
        <Badge tone="blue">{exam.timeLimitMinutes ? `${exam.timeLimitMinutes} min` : 'No time limit'}</Badge>
        <Badge>Pass {exam.passScore}%</Badge>
        <Badge>{exam.maxAttempts === null ? 'Unlimited attempts' : `${exam.maxAttempts} ${exam.maxAttempts === 1 ? 'attempt' : 'attempts'}`}</Badge>
      </div>

      <Card>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Questions <span className="font-normal text-slate-500">· {questions.length} · {total} points</span></h2>
          {canEdit && <Button variant="ghost" onClick={() => setQuestion('new')}>Add question</Button>}
        </div>
        {questions.length === 0 ? <EmptyState title="No questions yet" description={canEdit ? 'Add at least one question before publishing.' : undefined} /> : (
          <ol className="stagger divide-y divide-slate-100">
            {questions.map((x, i) => (
              <li key={x.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500">Question {i + 1} · {typeLabel[x.type]} · {x.points} {x.points === 1 ? 'point' : 'points'}</p>
                    <p className="mt-1 whitespace-pre-line text-sm font-medium text-slate-900">{x.prompt}</p>
                  </div>
                  {canEdit && (
                    <span className="flex shrink-0 gap-1 text-xs">
                      <button type="button" className="px-1 text-primary-600 hover:underline" onClick={() => setQuestion(x)}>Edit</button>
                      <button type="button" className="px-1 text-red-600 hover:underline" onClick={() => setDeleting({ kind: 'question', id: x.id })}>Delete</button>
                    </span>
                  )}
                </div>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                  {x.options.map((o) => (
                    <li key={o.id} className={`rounded-lg px-3 py-1.5 text-sm ${o.isCorrect ? 'bg-emerald-50 font-medium text-emerald-800' : 'bg-black/[0.03] text-slate-700'}`}>
                      {o.isCorrect && <span aria-label="Correct answer" className="mr-1">✓</span>}{o.text}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </Card>

      {manage && (
        <Card className="mt-6">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Attempts</h2>
          {attempts.isPending ? <Loading /> : attempts.isError ? <ErrorState message={errorMessage(attempts.error)} /> : attempts.data.length === 0 ? <EmptyState title="Nobody has taken this exam yet" /> : (
            <Table>
              <thead><tr><Th>Student</Th><Th>Started</Th><Th>Score</Th><Th>Result</Th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {attempts.data.map((a) => (
                  <tr key={a.id}>
                    <Td><p className="font-medium text-slate-900">{a.name}</p><p className="text-xs text-slate-500">{a.email}</p></Td>
                    <Td>{formatDateTime(a.startedAt)}</Td>
                    <Td>{a.status === 'submitted' ? `${a.score}% (${a.pointsEarned}/${a.pointsTotal})` : '—'}</Td>
                    <Td>{a.status === 'in_progress' ? <Badge tone="blue">In progress</Badge> : a.passed ? <Badge tone="green">Passed</Badge> : <Badge tone="red">{a.expired ? 'Time ran out' : 'Failed'}</Badge>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {editing && <ExamSettingsModal exam={exam} onClose={() => setEditing(false)} onSaved={() => undefined} />}
      {question && <QuestionModal examId={exam.id} question={question === 'new' ? undefined : question} onClose={() => setQuestion(null)} />}
      <ConfirmDialog
        open={!!deleting}
        danger
        title={deleting?.kind === 'exam' ? 'Delete exam?' : 'Delete question?'}
        message={deleting?.kind === 'exam' ? `“${exam.title}” and all its attempts will be permanently deleted.` : 'This question will be permanently deleted.'}
        confirmLabel="Delete"
        loading={run.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const d = deleting!
          run.mutate(async () => {
            await api.delete(`${base}/${d.kind === 'exam' ? 'exams' : 'questions'}/${d.id}`)
            if (d.kind === 'exam') navigate(`/i/${inst.institutionId}/courses/${exam.courseId}`)
          }, { onSettled: () => setDeleting(null) })
        }}
      />
    </>
  )
}

/* --------------------------------------------------------- student: take exam */

function Countdown({ deadline, onExpire }: { deadline: string; onExpire: () => void }) {
  const now = useNow(1000)
  const left = Math.max(0, new Date(deadline).getTime() - now)
  const fired = useRef(false)
  useEffect(() => {
    if (left === 0 && !fired.current) { fired.current = true; onExpire() }
  }, [left, onExpire])
  const m = Math.floor(left / 60_000)
  const s = Math.floor((left % 60_000) / 1000)
  const urgent = left < 60_000
  return (
    <span role="timer" aria-live={urgent ? 'assertive' : 'off'} className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold tabular-nums ring-1 ring-inset ${urgent ? 'animate-pulse bg-red-50 text-red-700 ring-red-600/20' : 'bg-white/70 text-slate-900 ring-black/10'}`}>
      ⏱ {m}:{s.toString().padStart(2, '0')} left
    </span>
  )
}

function TakeExam({ detail }: { detail: ExamDetail }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const toast = useToast()
  const { exam, questions } = detail
  const base = `/institutions/${inst.institutionId}`
  const course = useCourseCanEdit(inst.institutionId, exam.courseId)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  const [result, setResult] = useState<Result | null>(null)
  const [confirming, setConfirming] = useState(false)
  const mine = useQuery({ queryKey: ['inst', inst.institutionId, 'exam', exam.id, 'attempts'], queryFn: async () => (await api.get<{ data: Attempt[] }>(`${base}/exams/${exam.id}/attempts`)).data.data })
  const refresh = () => qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] })

  const start = useMutation({
    mutationFn: async () => (await api.post<{ attempt: Attempt }>(`${base}/exams/${exam.id}/attempts`)).data.attempt,
    onSuccess: (a) => { setAttempt(a); setResult(null); setAnswers({}); void refresh() },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const submit = useMutation({
    mutationFn: async () => (await api.post<Result>(`${base}/attempts/${attempt!.id}/submit`, { answers })).data,
    onSuccess: (r) => { setResult(r); setAttempt(null); setConfirming(false); void refresh() },
    onError: (e) => { setConfirming(false); toast.error(errorMessage(e)) },
  })
  const view = useMutation({
    mutationFn: async (id: string) => (await api.get<Result>(`${base}/attempts/${id}`)).data,
    onSuccess: (r) => setResult(r),
    onError: (e) => toast.error(errorMessage(e)),
  })

  const pick = (q: Question, optionId: string) =>
    setAnswers((a) => {
      const cur = a[q.id] ?? []
      return { ...a, [q.id]: q.type === 'multiple' ? (cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId]) : [optionId] }
    })

  const history = mine.data ?? []
  const open = history.find((a) => a.status === 'in_progress')
  const used = history.length
  const left = exam.maxAttempts === null ? null : Math.max(0, exam.maxAttempts - used)
  const best = history.filter((a) => a.status === 'submitted').reduce<number | null>((m, a) => (a.score !== null && (m === null || a.score > m) ? a.score : m), null)
  const answered = questions.filter((q) => (answers[q.id] ?? []).length > 0).length

  /* ---- taking it */
  if (attempt) {
    return (
      <>
        <div className="sticky top-0 z-10 -mx-4 mb-6 flex flex-wrap items-center justify-between gap-3 px-4 py-3 glass rounded-2xl">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">{exam.title}</h1>
            <p className="text-xs text-slate-500">{answered} of {questions.length} answered</p>
          </div>
          <div className="flex items-center gap-3">
            {attempt.deadline && <Countdown deadline={attempt.deadline} onExpire={() => { toast.error('Time is up. Your answers were submitted.'); submit.mutate() }} />}
            <Button loading={submit.isPending} onClick={() => setConfirming(true)}>Submit</Button>
          </div>
        </div>
        <ol className="stagger space-y-4">
          {questions.map((q, i) => (
            <li key={q.id}>
              <Card className="p-5">
                <fieldset>
                  <legend className="w-full">
                    <span className="text-xs text-slate-500">Question {i + 1} of {questions.length} · {q.points} {q.points === 1 ? 'point' : 'points'}{q.type === 'multiple' ? ' · select all that apply' : ''}</span>
                    <span className="mt-1 block whitespace-pre-line text-base font-medium text-slate-900">{q.prompt}</span>
                  </legend>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {q.options.map((o) => {
                      const on = (answers[q.id] ?? []).includes(o.id)
                      return (
                        <label key={o.id} className={`flex cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-sm ring-1 ring-inset transition ${on ? 'bg-primary-50 font-medium text-primary-700 ring-primary-500' : 'bg-white/60 text-slate-700 ring-black/10 hover:bg-white'}`}>
                          <input type={q.type === 'multiple' ? 'checkbox' : 'radio'} name={q.id} checked={on} onChange={() => pick(q, o.id)} className="size-4 accent-primary-600" />
                          {o.text}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              </Card>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex justify-end"><Button loading={submit.isPending} onClick={() => setConfirming(true)}>Submit answers</Button></div>
        <ConfirmDialog
          open={confirming}
          title="Submit your answers?"
          message={answered < questions.length ? `You have answered ${answered} of ${questions.length} questions. Unanswered questions score zero.` : 'You can’t change your answers after submitting.'}
          confirmLabel="Submit"
          loading={submit.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => submit.mutate()}
        />
      </>
    )
  }

  /* ---- landing, history and results */
  return (
    <>
      <PageHeader title={exam.title} description={exam.description || undefined} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <BackToCourse courseId={exam.courseId} title={course.data?.course.title} />
        <Badge tone="blue">{exam.timeLimitMinutes ? `${exam.timeLimitMinutes} min` : 'No time limit'}</Badge>
        <Badge>{questions.length} questions</Badge>
        <Badge>Pass {exam.passScore}%</Badge>
      </div>

      {result && <ResultCard result={result} passScore={exam.passScore} onClose={() => setResult(null)} />}

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-slate-600">
              {left === null ? 'Unlimited attempts.' : left === 0 ? 'You have used all your attempts.' : `${left} ${left === 1 ? 'attempt' : 'attempts'} left.`}
              {best !== null && <> Best score: <strong className={best >= exam.passScore ? 'text-emerald-700' : 'text-red-700'}>{best}%</strong>.</>}
            </p>
            {exam.timeLimitMinutes && !open && <p className="mt-1 text-xs text-slate-500">The timer starts when you press Start and keeps running if you leave the page.</p>}
          </div>
          {mine.isPending ? <Loading label="" /> : open
            ? <Button loading={start.isPending} onClick={() => start.mutate()}>Resume attempt</Button>
            : (left === null || left > 0) && <Button loading={start.isPending} onClick={() => start.mutate()}>{used ? 'Try again' : 'Start exam'}</Button>}
        </div>
      </Card>

      {history.some((a) => a.status === 'submitted') && (
        <Card className="mt-6">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Your attempts</h2>
          <ul className="divide-y divide-slate-100">
            {history.filter((a) => a.status === 'submitted').map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{a.score}% <span className="font-normal text-slate-500">({a.pointsEarned}/{a.pointsTotal} points)</span></p>
                  <p className="text-xs text-slate-500">{a.submittedAt ? formatDateTime(a.submittedAt) : ''}</p>
                </div>
                {a.passed ? <Badge tone="green">Passed</Badge> : <Badge tone="red">{a.expired ? 'Time ran out' : 'Not passed'}</Badge>}
                <Button variant="ghost" loading={view.isPending && view.variables === a.id} onClick={() => view.mutate(a.id)}>Review</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

function ResultCard({ result, passScore, onClose }: { result: Result; passScore: number; onClose: () => void }) {
  const { attempt, review } = result
  const passed = !!attempt.passed
  return (
    <Card className="mb-6 overflow-hidden">
      <div className={`flex flex-wrap items-center gap-5 px-6 py-5 ${passed ? 'bg-emerald-500/10' : 'bg-red-500/10'}`}>
        <div className={`grid size-20 place-items-center rounded-full text-2xl font-bold text-white shadow-lg ${passed ? 'bg-emerald-500' : 'bg-red-500'}`}>{attempt.score}%</div>
        <div className="flex-1">
          <h2 className="text-lg font-semibold text-slate-900">{passed ? 'You passed 🎉' : attempt.expired ? 'Time ran out' : 'Not passed this time'}</h2>
          <p className="text-sm text-slate-600">{attempt.pointsEarned} of {attempt.pointsTotal} points · pass mark {passScore}%</p>
        </div>
        <Button variant="secondary" onClick={onClose}>Close</Button>
      </div>
      <ol className="divide-y divide-slate-100">
        {review.map((r, i) => (
          <li key={r.questionId} className="px-6 py-4">
            <p className="text-xs text-slate-500">Question {i + 1} · {r.earned}/{r.points} {r.points === 1 ? 'point' : 'points'}</p>
            <p className="mt-1 text-sm font-medium text-slate-900"><span aria-label={r.isCorrect ? 'Correct' : 'Incorrect'} className={r.isCorrect ? 'text-emerald-600' : 'text-red-600'}>{r.isCorrect ? '✓' : '✕'}</span> {r.prompt}</p>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {r.options.map((o) => {
                const correct = r.correct.includes(o.id)
                const chosen = r.selected.includes(o.id)
                return (
                  <li key={o.id} className={`rounded-lg px-3 py-1.5 text-sm ${correct ? 'bg-emerald-50 text-emerald-800' : chosen ? 'bg-red-50 text-red-700' : 'bg-black/[0.03] text-slate-600'}`}>
                    {o.text}{chosen && <span className="ml-1 text-xs">(your answer)</span>}{correct && <span className="ml-1 text-xs">· correct</span>}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/* -------------------------------------------------------- assignment settings */

function AssignmentSettingsModal({ courseId, assignment, onClose, onSaved }: { courseId?: string; assignment?: Assignment; onClose: () => void; onSaved: (id: string) => void }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const [title, setTitle] = useState(assignment?.title ?? '')
  const [instructions, setInstructions] = useState(assignment?.instructions ?? '')
  const [due, setDue] = useState(toLocalInput(assignment?.dueAt ?? null))
  const [max, setMax] = useState((assignment?.maxPoints ?? 100).toString())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setError(null)
    if (title.trim().length < 3) return setError('The title needs at least 3 characters.')
    setBusy(true)
    try {
      const body = { title: title.trim(), instructions: instructions.trim(), dueAt: fromLocalInput(due), maxPoints: Number(max) }
      const base = `/institutions/${inst.institutionId}`
      const id = assignment
        ? (await api.patch(`${base}/assignments/${assignment.id}`, body), assignment.id)
        : (await api.post<{ assignment: { id: string } }>(`${base}/courses/${courseId}/assignments`, body)).data.assignment.id
      await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] })
      onSaved(id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open title={assignment ? 'Assignment settings' : 'New assignment'} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void save() }}>
        <FormError message={error} />
        <Field label="Title">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Instructions">{(p) => <textarea {...p} rows={6} className={textareaCls} value={instructions} onChange={(e) => setInstructions(e.target.value)} />}</Field>
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field label="Due" hint="Optional">{(p) => <Input {...p} type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />}</Field>
          <Field label="Max points">{(p) => <Input {...p} type="number" min={1} max={1000} value={max} onChange={(e) => setMax(e.target.value)} />}</Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{assignment ? 'Save' : 'Create draft'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------- assignment page */

export function AssignmentPage() {
  const inst = useInstitution()
  const { assignmentId = '' } = useParams()
  const q = useQuery({
    queryKey: ['inst', inst.institutionId, 'assignment', assignmentId],
    queryFn: async () => (await api.get<{ assignment: Assignment; submission: Submission | null }>(`/institutions/${inst.institutionId}/assignments/${assignmentId}`)).data,
  })
  const now = useNow(30_000)
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const { assignment, submission } = q.data
  const overdue = !!assignment.dueAt && new Date(assignment.dueAt).getTime() < now
  return (
    <>
      {inst.role === 'student' ? <SubmitWork assignment={assignment} submission={submission} overdue={overdue} /> : <ManageAssignment assignment={assignment} overdue={overdue} />}
    </>
  )
}

function AssignmentMeta({ assignment, overdue, staff }: { assignment: Assignment; overdue: boolean; staff: boolean }) {
  const inst = useInstitution()
  const course = useCourseCanEdit(inst.institutionId, assignment.courseId)
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2">
      <BackToCourse courseId={assignment.courseId} title={course.data?.course.title} />
      {staff && <Badge tone={stateTone[assignment.status]}>{assignment.status}</Badge>}
      <Badge tone={overdue ? 'red' : 'blue'}>{assignment.dueAt ? `${overdue ? 'Was due' : 'Due'} ${formatDateTime(assignment.dueAt)}` : 'No due date'}</Badge>
      <Badge>{assignment.maxPoints} points</Badge>
    </div>
  )
}

function SubmitWork({ assignment, submission, overdue }: { assignment: Assignment; submission: Submission | null; overdue: boolean }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState(submission?.text ?? '')
  const [link, setLink] = useState(submission?.linkUrl ?? '')
  const [error, setError] = useState<string | null>(null)
  const graded = submission?.status === 'graded'
  const send = useMutation({
    mutationFn: async () => api.post(`/institutions/${inst.institutionId}/assignments/${assignment.id}/submission`, { text: text.trim(), linkUrl: link.trim() || null }),
    onSuccess: async () => { setError(null); toast.success(submission ? 'Your work was updated.' : 'Your work was handed in.'); await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }) },
    onError: (e) => setError(errorMessage(e)),
  })
  return (
    <>
      <PageHeader title={assignment.title} />
      <AssignmentMeta assignment={assignment} overdue={overdue} staff={false} />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Instructions</h2>
          <div className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-700">{assignment.instructions || 'No instructions were given.'}</div>
        </Card>
        <div className="space-y-6">
          {graded && (
            <Card className="overflow-hidden">
              <div className="bg-emerald-500/10 px-5 py-4">
                <p className="text-xs font-medium uppercase tracking-wide text-emerald-700">Graded</p>
                <p className="mt-1 text-3xl font-bold text-slate-900">{submission.grade}<span className="text-lg font-medium text-slate-500">/{assignment.maxPoints}</span></p>
              </div>
              {submission.feedback && <p className="whitespace-pre-line px-5 py-4 text-sm text-slate-700">{submission.feedback}</p>}
            </Card>
          )}
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Your work</h2>
              {submission && <Badge tone={submission.late ? 'amber' : 'green'}>{submission.late ? 'Handed in late' : 'Handed in'}</Badge>}
            </div>
            {submission && <p className="mt-1 text-xs text-slate-500">Last handed in {formatDateTime(submission.submittedAt)}</p>}
            <form className="mt-4 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
              <FormError message={error} />
              <Field label="Answer">{(p) => <textarea {...p} rows={8} disabled={graded} className={textareaCls} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
              <Field label="Link" hint="Optional, for example a document or repository">{(p) => <Input {...p} type="url" disabled={graded} placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} />}</Field>
              {!graded && (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">{overdue ? 'The due date has passed. It will be marked late.' : 'You can change it until it is graded.'}</p>
                  <Button type="submit" loading={send.isPending} disabled={!text.trim() && !link.trim()}>{submission ? 'Update' : 'Hand in'}</Button>
                </div>
              )}
            </form>
          </Card>
        </div>
      </div>
    </>
  )
}

function GradeModal({ submission, maxPoints, onClose }: { submission: Submission; maxPoints: number; onClose: () => void }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const [grade, setGrade] = useState(submission.grade?.toString() ?? '')
  const [feedback, setFeedback] = useState(submission.feedback ?? '')
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async () => api.post(`/institutions/${inst.institutionId}/submissions/${submission.id}/grade`, { grade: Number(grade), feedback: feedback.trim() }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }); onClose() },
    onError: (e) => setError(errorMessage(e)),
  })
  return (
    <Modal open title={`Grade ${submission.name ?? 'submission'}`} onClose={onClose}>
      <div className="mb-4 max-h-60 overflow-auto rounded-xl bg-black/[0.03] p-4 text-sm text-slate-700">
        {submission.text && <p className="whitespace-pre-line">{submission.text}</p>}
        {submission.linkUrl && <p className="mt-2"><a href={submission.linkUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-600 hover:underline">{submission.linkUrl} ↗</a></p>}
      </div>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (grade.trim() === '') return setError('Enter a grade.'); save.mutate() }}>
        <FormError message={error} />
        <Field label={`Grade (out of ${maxPoints})`}>{(p) => <Input {...p} type="number" min={0} max={maxPoints} value={grade} onChange={(e) => setGrade(e.target.value)} />}</Field>
        <Field label="Feedback">{(p) => <textarea {...p} rows={4} className={textareaCls} value={feedback} onChange={(e) => setFeedback(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>Save grade</Button>
        </div>
      </form>
    </Modal>
  )
}

function ManageAssignment({ assignment, overdue }: { assignment: Assignment; overdue: boolean }) {
  const inst = useInstitution()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const base = `/institutions/${inst.institutionId}`
  const course = useCourseCanEdit(inst.institutionId, assignment.courseId)
  const canEdit = !!course.data?.course.canAuthor
  const manage = !!course.data?.course.canEdit
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [grading, setGrading] = useState<Submission | null>(null)
  const subs = useQuery({
    queryKey: ['inst', inst.institutionId, 'assignment', assignment.id, 'submissions'],
    enabled: manage,
    queryFn: async () => (await api.get<{ data: Submission[] }>(`${base}/assignments/${assignment.id}/submissions`)).data.data,
  })
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <>
      <PageHeader
        title={assignment.title}
        actions={canEdit && (
          <div className="flex flex-wrap gap-2">
            {assignment.status === 'draft'
              ? <Button onClick={() => run.mutate(() => api.post(`${base}/assignments/${assignment.id}/status`, { status: 'published' }))}>Publish</Button>
              : <Button variant="secondary" onClick={() => run.mutate(() => api.post(`${base}/assignments/${assignment.id}/status`, { status: 'draft' }))}>Unpublish</Button>}
            <Button variant="secondary" onClick={() => setEditing(true)}>Settings</Button>
            <Button variant="ghost" onClick={() => setDeleting(true)}>Delete</Button>
          </div>
        )}
      />
      <AssignmentMeta assignment={assignment} overdue={overdue} staff />
      <Card className="p-6">
        <h2 className="text-sm font-semibold text-slate-900">Instructions</h2>
        <div className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-700">{assignment.instructions || 'No instructions yet.'}</div>
      </Card>
      {manage && (
        <Card className="mt-6">
          <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Submissions</h2>
          {subs.isPending ? <Loading /> : subs.isError ? <ErrorState message={errorMessage(subs.error)} /> : subs.data.length === 0 ? <EmptyState title="No work handed in yet" /> : (
            <Table>
              <thead><tr><Th>Student</Th><Th>Handed in</Th><Th>Grade</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {subs.data.map((s) => (
                  <tr key={s.id}>
                    <Td><p className="font-medium text-slate-900">{s.name}</p><p className="text-xs text-slate-500">{s.email}</p></Td>
                    <Td>{formatDateTime(s.submittedAt)} {s.late && <Badge tone="amber">Late</Badge>}</Td>
                    <Td>{s.status === 'graded' ? <Badge tone="green">{s.grade}/{assignment.maxPoints}</Badge> : <Badge tone="blue">Needs grading</Badge>}</Td>
                    <Td className="text-right"><Button variant="ghost" onClick={() => setGrading(s)}>{s.status === 'graded' ? 'Regrade' : 'Grade'}</Button></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
      {editing && <AssignmentSettingsModal assignment={assignment} onClose={() => setEditing(false)} onSaved={() => undefined} />}
      {grading && <GradeModal submission={grading} maxPoints={assignment.maxPoints} onClose={() => setGrading(null)} />}
      <ConfirmDialog
        open={deleting}
        danger
        title="Delete assignment?"
        message={`“${assignment.title}” and all handed-in work will be permanently deleted.`}
        confirmLabel="Delete"
        loading={run.isPending}
        onCancel={() => setDeleting(false)}
        onConfirm={() => run.mutate(async () => { await api.delete(`${base}/assignments/${assignment.id}`); navigate(`/i/${inst.institutionId}/courses/${assignment.courseId}`) }, { onSettled: () => setDeleting(false) })}
      />
    </>
  )
}
