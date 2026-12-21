import { zodResolver } from '@hookform/resolvers/zod'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { z } from 'zod'
import { useInstitution } from '../../components/AppLayout'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, FormError, Input, Loading, Modal, PageHeader, Pagination, Select, useDebounced, useToast,
} from '../../components/ui'
import { api, errorMessage, type Paged } from '../../lib/api'
import { CourseCertificate, CourseCertificatesStaff } from '../certificates/CertificatesPages'
import { CourseAssessments } from '../assessments/AssessmentsPages'

type CourseStatus = 'draft' | 'published' | 'archived'
type Level = 'beginner' | 'intermediate' | 'advanced'
interface CourseRow {
  id: string
  title: string
  summary: string
  level: Level
  status: CourseStatus
  categoryName: string | null
  instructorName: string | null
  lessonCount: number
}
interface Category { id: string; name: string; slug: string; courseCount: number }
interface Lesson { locked?: boolean; id: string; title: string; type: 'text' | 'video' | 'link'; content: string; url: string | null; durationMinutes: number | null; sectionId: string }
interface Section { id: string; title: string; lessons: Lesson[] }
interface CourseDetail {
  course: { id: string; title: string; summary: string; description: string; level: Level; status: CourseStatus; categoryId: string | null; categoryName: string | null; instructorName: string | null; canEdit: boolean; canAuthor?: boolean }
  sections: Section[]
}

interface Progress { enrolled: boolean; status: 'active' | 'completed' | 'dropped' | null; completedLessonIds: string[]; totalLessons: number; percent: number }
interface RosterRow { userId: string; name: string; email: string; status: string; percent: number }

function ProgressBar({ value }: { value: number }) {
  return (
    <div role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label="Course progress" className="h-2 w-full overflow-hidden rounded-full bg-black/5">
      <div className="progress-fill h-full rounded-full transition-[width] duration-1000 ease-out" style={{ width: `${value}%` }} />
    </div>
  )
}

function Roster({ institutionId, courseId }: { institutionId: string; courseId: string }) {
  const q = useQuery({
    queryKey: ['inst', institutionId, 'course', courseId, 'roster'],
    queryFn: async () => (await api.get<Paged<RosterRow>>(`/institutions/${institutionId}/courses/${courseId}/enrollments`)).data,
  })
  return (
    <Card className="mt-6">
      <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Enrolled students</h2>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.data.length === 0 ? (
        <EmptyState title="No students enrolled yet" />
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.data.map((r) => (
            <li key={r.userId} className="flex items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{r.name}</p><p className="truncate text-xs text-slate-500">{r.email}</p></div>
              <div className="w-32"><ProgressBar value={r.percent} /></div>
              <span className="w-10 text-right text-xs text-slate-600">{r.percent}%</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function MyLearningPage() {
  const inst = useInstitution()
  const q = useQuery({
    queryKey: ['inst', inst.institutionId, 'my-enrollments'],
    queryFn: async () => (await api.get<{ data: { courseId: string; title: string; summary: string; percent: number; status: string; totalLessons: number }[] }>(`/institutions/${inst.institutionId}/my/enrollments`)).data.data,
  })
  return (
    <>
      <PageHeader title="My learning" description="Pick up where you left off." />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
        <Card><EmptyState title="You haven’t enrolled in any course yet" action={<Link to={`/i/${inst.institutionId}/courses`} className="text-sm font-medium text-primary-600 hover:underline">Browse courses</Link>} /></Card>
      ) : (
        <ul className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((c) => (
            <li key={c.courseId}>
              <Link to={`/i/${inst.institutionId}/courses/${c.courseId}`} className="block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                <Card interactive className="p-5">
                  <div className="flex items-center gap-2"><h2 className="text-base font-semibold text-slate-900">{c.title}</h2>{c.status === 'completed' && <Badge tone="green">Completed</Badge>}</div>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.summary}</p>
                  <div className="mt-4"><ProgressBar value={c.percent} /><p className="mt-1 text-xs text-slate-500">{c.percent}% complete · {c.totalLessons} lessons</p></div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

const statusTone = { draft: 'amber', published: 'green', archived: 'gray' } as const
const levelLabel: Record<Level, string> = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' }
const isStaff = (role: string) => role !== 'student'

function useCategories(id: string) {
  return useQuery({ queryKey: ['inst', id, 'categories'], queryFn: async () => (await api.get<{ data: Category[] }>(`/institutions/${id}/categories`)).data.data })
}

/* -------------------------------------------------------------------- list */

const newCourseSchema = z.object({
  title: z.string().trim().min(3, 'Use at least 3 characters').max(150),
  summary: z.string().trim().max(300),
  level: z.enum(['beginner', 'intermediate', 'advanced']),
  categoryId: z.string(),
})

function NewCourseModal({ open, onClose, institutionId, categories, lockedCategoryId }: { open: boolean; onClose: () => void; institutionId: string; categories: Category[]; lockedCategoryId?: string | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [serverError, setServerError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof newCourseSchema>>({ resolver: zodResolver(newCourseSchema), defaultValues: { title: '', summary: '', level: 'beginner', categoryId: lockedCategoryId ?? '' } })
  const close = () => { form.reset(); setServerError(null); onClose() }
  return (
    <Modal open={open} title="New course" onClose={close}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={form.handleSubmit(async (v) => {
          setServerError(null)
          try {
            const res = await api.post<{ course: { id: string } }>(`/institutions/${institutionId}/courses`, { ...v, categoryId: v.categoryId || null })
            await qc.invalidateQueries({ queryKey: ['inst', institutionId, 'courses'] })
            close()
            navigate(`/i/${institutionId}/courses/${res.data.course.id}`)
          } catch (e) {
            setServerError(errorMessage(e))
          }
        })}
      >
        <FormError message={serverError} />
        <Field label="Title" error={form.formState.errors.title?.message}>{(p) => <Input {...p} {...form.register('title')} />}</Field>
        <Field label="Short summary" error={form.formState.errors.summary?.message}>{(p) => <Input {...p} {...form.register('summary')} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Level">{(p) => (
            <Select {...p} {...form.register('level')}>
              {(Object.keys(levelLabel) as Level[]).map((l) => <option key={l} value={l}>{levelLabel[l]}</option>)}
            </Select>
          )}</Field>
          <Field label="Category" hint={lockedCategoryId ? 'Teachers create courses in their own category.' : undefined}>{(p) => (
            <Select {...p} {...form.register('categoryId')}>
              {!lockedCategoryId && <option value="">None</option>}
              {categories.filter((c) => !lockedCategoryId || c.id === lockedCategoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          )}</Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Create draft</Button>
        </div>
      </form>
    </Modal>
  )
}

function CategoriesModal({ open, onClose, institutionId, categories }: { open: boolean; onClose: () => void; institutionId: string; categories: Category[] }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const refresh = () => qc.invalidateQueries({ queryKey: ['inst', institutionId] })
  const add = useMutation({
    mutationFn: async () => api.post(`/institutions/${institutionId}/categories`, { name }),
    onSuccess: async () => { setName(''); await refresh() },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const del = useMutation({
    mutationFn: async (id: string) => api.delete(`/institutions/${institutionId}/categories/${id}`),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Modal open={open} title="Categories" onClose={onClose}>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) add.mutate() }}>
        <label htmlFor="new-category" className="sr-only">New category name</label>
        <Input id="new-category" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" loading={add.isPending}>Add</Button>
      </form>
      <ul className="mt-4 divide-y divide-slate-100">
        {categories.length === 0 && <li className="py-3 text-sm text-slate-500">No categories yet.</li>}
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between py-2 text-sm">
            <span>{c.name} <span className="text-slate-400">· {c.courseCount} courses</span></span>
            <Button variant="ghost" onClick={() => del.mutate(c.id)}>Delete</Button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export function CoursesPage() {
  const inst = useInstitution()
  const id = inst.institutionId
  const staff = isStaff(inst.role)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const [managing, setManaging] = useState(false)
  const debounced = useDebounced(search)
  const categories = useCategories(id)
  const q = useQuery({
    queryKey: ['inst', id, 'courses', page, debounced, categoryId, status],
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get<Paged<CourseRow>>(`/institutions/${id}/courses`, { params: { page, pageSize: 12, search: debounced || undefined, categoryId: categoryId || undefined, status: status || undefined } })).data,
  })

  return (
    <>
      <PageHeader
        title="Courses"
        description={staff ? 'Create and manage the learning catalogue.' : 'Browse the courses available to you.'}
        actions={staff && (
          <div className="flex gap-2">
            {inst.role === 'institution_admin' && <Button variant="secondary" onClick={() => setManaging(true)}>Categories</Button>}
            <Button onClick={() => setCreating(true)}>New course</Button>
          </div>
        )}
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="w-full sm:w-72">
          <label htmlFor="course-search" className="sr-only">Search courses</label>
          <Input id="course-search" type="search" placeholder="Search courses" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
        </div>
        <div className="w-full sm:w-48">
          <label htmlFor="course-category" className="sr-only">Category</label>
          <Select id="course-category" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1) }}>
            <option value="">All categories</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </div>
        {staff && (
          <div className="w-full sm:w-44">
            <label htmlFor="course-status" className="sr-only">Status</label>
            <Select id="course-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </Select>
          </div>
        )}
      </div>

      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.data.length === 0 ? (
        <Card>
          <EmptyState
            title={debounced || categoryId || status ? 'No courses match your filters' : 'No courses yet'}
            description={staff ? 'Create your first course to get started.' : 'Courses will appear here when your institution publishes them.'}
          />
        </Card>
      ) : (
        <>
          <ul className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {q.data.data.map((c) => (
              <li key={c.id}>
                <Link to={`/i/${id}/courses/${c.id}`} className="block h-full rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                  <Card interactive className="h-full p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      {staff && <Badge tone={statusTone[c.status]}>{c.status}</Badge>}
                      <Badge tone="blue">{levelLabel[c.level]}</Badge>
                      {c.categoryName && <Badge>{c.categoryName}</Badge>}
                    </div>
                    <h2 className="mt-3 text-base font-semibold text-slate-900">{c.title}</h2>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.summary || 'No summary yet.'}</p>
                    <p className="mt-4 text-xs text-slate-500">{c.lessonCount} {c.lessonCount === 1 ? 'lesson' : 'lessons'}{c.instructorName ? ` · ${c.instructorName}` : ''}</p>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={q.data.meta.page} pageSize={q.data.meta.pageSize} total={q.data.meta.total} onChange={setPage} />
        </>
      )}
      {staff && <NewCourseModal open={creating} onClose={() => setCreating(false)} institutionId={id} categories={categories.data ?? []} lockedCategoryId={inst.role === 'instructor' ? inst.categoryId : null} />}
      {managing && <CategoriesModal open={managing} onClose={() => setManaging(false)} institutionId={id} categories={categories.data ?? []} lockedCategoryId={inst.role === 'instructor' ? inst.categoryId : null} />}
    </>
  )
}

/* ------------------------------------------------------------------ detail */

type Prompt = { kind: 'section' | 'lesson'; sectionId?: string; lesson?: Lesson; section?: Section }

function TitleModal({ prompt, onClose, onSubmit, busy, error }: { prompt: Prompt | null; onClose: () => void; onSubmit: (v: { title: string; content: string; type: Lesson['type']; url: string }) => void; busy: boolean; error: string | null }) {
  const [title, setTitle] = useState(prompt?.lesson?.title ?? prompt?.section?.title ?? '')
  const [content, setContent] = useState(prompt?.lesson?.content ?? '')
  const [type, setType] = useState<Lesson['type']>(prompt?.lesson?.type ?? 'text')
  const [url, setUrl] = useState(prompt?.lesson?.url ?? '')
  if (!prompt) return null
  const isLesson = prompt.kind === 'lesson'
  const label = `${prompt.lesson || prompt.section ? 'Edit' : 'Add'} ${prompt.kind}`
  return (
    <Modal open title={label} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (title.trim()) onSubmit({ title: title.trim(), content, type, url: url.trim() }) }}>
        <FormError message={error} />
        <Field label="Title">{(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        {isLesson && (
          <>
            <Field label="Type">{(p) => (
              <Select {...p} value={type} onChange={(e) => setType(e.target.value as Lesson['type'])}>
                <option value="text">Text</option><option value="video">Video link</option><option value="link">Web link</option>
              </Select>
            )}</Field>
            {type !== 'text' && <Field label="URL">{(p) => <Input {...p} type="url" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>}
            <Field label="Content">{(p) => <textarea {...p} rows={6} className="block w-full rounded-xl border-0 ring-1 ring-black/10 px-3.5 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/30" value={content} onChange={(e) => setContent(e.target.value)} />}</Field>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>Save</Button>
        </div>
      </form>
    </Modal>
  )
}

export function CourseDetailPage() {
  const inst = useInstitution()
  const { courseId = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const base = `/institutions/${inst.institutionId}`
  const key = ['inst', inst.institutionId, 'course', courseId]
  const [activeId, setActiveId] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [promptError, setPromptError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{ kind: 'section' | 'lesson' | 'course'; id: string; name: string } | null>(null)

  const q = useQuery({ queryKey: key, queryFn: async () => (await api.get<CourseDetail>(`${base}/courses/${courseId}`)).data })
  const student = inst.role === 'student'
  const progress = useQuery({
    queryKey: [...key, 'progress'],
    enabled: student,
    queryFn: async () => (await api.get<Progress>(`${base}/courses/${courseId}/progress`)).data,
  })
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: ['inst', inst.institutionId, 'courses'] }), qc.invalidateQueries({ queryKey: ['inst', inst.institutionId, 'my-enrollments'] })])
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: async () => { await refresh() },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const { course, sections } = q.data
  const edit = course.canEdit
  const all = sections.flatMap((s) => s.lessons)
  const active = all.find((l) => l.id === activeId) ?? all[0]
  const prog = progress.data
  const isDone = (id: string) => !!prog?.completedLessonIds.includes(id)

  const move = (list: { id: string }[], i: number, dir: -1 | 1, url: string) => {
    const ids = list.map((x) => x.id)
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
    run.mutate(() => api.post(url, { ids }))
  }

  const savePrompt = async (v: { title: string; content: string; type: Lesson['type']; url: string }) => {
    if (!prompt) return
    setPromptError(null)
    try {
      if (prompt.kind === 'section') {
        if (prompt.section) await api.patch(`${base}/sections/${prompt.section.id}`, { title: v.title })
        else await api.post(`${base}/courses/${courseId}/sections`, { title: v.title })
      } else {
        const body = { title: v.title, content: v.content, type: v.type, url: v.type === 'text' ? null : v.url }
        if (prompt.lesson) await api.patch(`${base}/lessons/${prompt.lesson.id}`, body)
        else await api.post(`${base}/sections/${prompt.sectionId}/lessons`, body)
      }
      await refresh()
      setPrompt(null)
    } catch (e) {
      setPromptError(errorMessage(e))
    }
  }

  return (
    <>
      <PageHeader
        title={course.title}
        description={course.summary || undefined}
        actions={student ? (
          prog?.enrolled ? <Button variant="secondary" onClick={() => run.mutate(() => api.delete(`${base}/courses/${courseId}/enroll`))}>Leave course</Button>
            : <Button disabled={!prog} onClick={() => run.mutate(() => api.post(`${base}/courses/${courseId}/enroll`))}>Enrol in this course</Button>
        ) : edit && (
          <div className="flex flex-wrap gap-2">
            {course.status !== 'published' && <Button onClick={() => run.mutate(() => api.post(`${base}/courses/${courseId}/status`, { status: 'published' }))}>Publish</Button>}
            {course.status === 'published' && <Button variant="secondary" onClick={() => run.mutate(() => api.post(`${base}/courses/${courseId}/status`, { status: 'draft' }))}>Unpublish</Button>}
            {course.status !== 'archived' && <Button variant="secondary" onClick={() => run.mutate(() => api.post(`${base}/courses/${courseId}/status`, { status: 'archived' }))}>Archive</Button>}
            {inst.role === 'institution_admin' && course.status !== 'published' && <Button variant="ghost" onClick={() => setDeleting({ kind: 'course', id: courseId, name: course.title })}>Delete</Button>}
          </div>
        )}
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Link to={`/i/${inst.institutionId}/courses`} className="text-sm font-medium text-primary-600 hover:underline">← All courses</Link>
        {isStaff(inst.role) && <Badge tone={statusTone[course.status]}>{course.status}</Badge>}
        <Badge tone="blue">{levelLabel[course.level]}</Badge>
        {course.categoryName && <Badge>{course.categoryName}</Badge>}
        {course.instructorName && <span className="text-sm text-slate-500">Taught by {course.instructorName}</span>}
      </div>
      {student && prog?.enrolled && (
        <div className="mb-6 max-w-md"><ProgressBar value={prog.percent} /><p className="mt-1 text-xs text-slate-500">{prog.percent}% complete{prog.status === 'completed' ? ' · Course completed 🎉' : ''}</p></div>
      )}
      {course.description && <p className="mb-6 max-w-3xl whitespace-pre-line text-sm text-slate-700">{course.description}</p>}

      <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
        <Card className="self-start">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">Course content</h2>
            {edit && <Button variant="ghost" onClick={() => { setPromptError(null); setPrompt({ kind: 'section' }) }}>Add section</Button>}
          </div>
          {sections.length === 0 ? <EmptyState title="No content yet" description={edit ? 'Add a section, then add lessons to it.' : undefined} /> : (
            <ol className="divide-y divide-slate-100">
              {sections.map((s, si) => (
                <li key={s.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-slate-900">{s.title}</h3>
                    {edit && (
                      <div className="flex shrink-0 gap-1 text-xs">
                        <button type="button" aria-label={`Move ${s.title} up`} className="px-1 text-slate-500 hover:text-slate-900" onClick={() => move(sections, si, -1, `${base}/courses/${courseId}/sections/reorder`)}>↑</button>
                        <button type="button" aria-label={`Move ${s.title} down`} className="px-1 text-slate-500 hover:text-slate-900" onClick={() => move(sections, si, 1, `${base}/courses/${courseId}/sections/reorder`)}>↓</button>
                        <button type="button" className="px-1 text-primary-600 hover:underline" onClick={() => { setPromptError(null); setPrompt({ kind: 'section', section: s }) }}>Edit</button>
                        <button type="button" className="px-1 text-red-600 hover:underline" onClick={() => setDeleting({ kind: 'section', id: s.id, name: s.title })}>Delete</button>
                      </div>
                    )}
                  </div>
                  <ul className="mt-2 space-y-1">
                    {s.lessons.map((l, li) => (
                      <li key={l.id} className="flex items-center gap-1">
                        <button type="button" onClick={() => setActiveId(l.id)} aria-current={active?.id === l.id} className={`min-w-0 flex-1 truncate rounded-md px-2 py-1.5 text-left text-sm ${active?.id === l.id ? 'bg-primary-50 font-medium text-primary-700' : 'text-slate-700 hover:bg-slate-50'}`}>
                          {isDone(l.id) && <span aria-label="Completed" className="mr-1 text-emerald-600">✓</span>}{l.locked && <span aria-label="Locked" className="mr-1 text-slate-400">🔒</span>}{l.title}
                        </button>
                        {edit && (
                          <span className="flex shrink-0 gap-1 text-xs">
                            <button type="button" aria-label={`Move ${l.title} up`} className="px-1 text-slate-500" onClick={() => move(s.lessons, li, -1, `${base}/sections/${s.id}/lessons/reorder`)}>↑</button>
                            <button type="button" aria-label={`Move ${l.title} down`} className="px-1 text-slate-500" onClick={() => move(s.lessons, li, 1, `${base}/sections/${s.id}/lessons/reorder`)}>↓</button>
                            <button type="button" className="px-1 text-primary-600" onClick={() => { setPromptError(null); setPrompt({ kind: 'lesson', lesson: l, sectionId: s.id }) }}>Edit</button>
                            <button type="button" className="px-1 text-red-600" onClick={() => setDeleting({ kind: 'lesson', id: l.id, name: l.title })}>Delete</button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {edit && <button type="button" className="mt-2 text-xs font-medium text-primary-600 hover:underline" onClick={() => { setPromptError(null); setPrompt({ kind: 'lesson', sectionId: s.id }) }}>+ Add lesson</button>}
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card className="p-6">
          {active ? (
            <article>
              <h2 className="text-xl font-semibold text-navy-900">{active.title}</h2>
              {active.durationMinutes ? <p className="mt-1 text-xs text-slate-500">{active.durationMinutes} min</p> : null}
              {active.locked && <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">Enrol in this course to read this lesson.</p>}
              {active.url && <p className="mt-4"><a href={active.url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-600 hover:underline">{active.type === 'video' ? 'Watch the video' : 'Open the link'} ↗</a></p>}
              {active.content && <div className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-700">{active.content}</div>}
              {student && prog?.enrolled && !active.locked && (
                <div className="mt-6">
                  <Button variant={isDone(active.id) ? 'secondary' : 'primary'} loading={run.isPending} onClick={() => run.mutate(() => (isDone(active.id) ? api.delete(`${base}/lessons/${active.id}/complete`) : api.post(`${base}/lessons/${active.id}/complete`)))}>
                    {isDone(active.id) ? 'Mark as not done' : 'Mark as complete'}
                  </Button>
                </div>
              )}
            </article>
          ) : <EmptyState title="Nothing to read yet" description="Lessons will appear here once they are added." />}
        </Card>
      </div>

      <CourseAssessments courseId={courseId} canEdit={edit} canAuthor={!!course.canAuthor} visible={!student || !!prog?.enrolled} />

      {student && <CourseCertificate courseId={courseId} enrolled={!!prog?.enrolled} />}
      {edit && course.status === 'published' && <CourseCertificatesStaff courseId={courseId} />}
      {edit && course.status === 'published' && <Roster institutionId={inst.institutionId} courseId={courseId} />}

      <TitleModal key={prompt ? `${prompt.kind}-${prompt.lesson?.id ?? prompt.section?.id ?? 'new'}-${prompt.sectionId ?? ''}` : 'none'} prompt={prompt} onClose={() => setPrompt(null)} onSubmit={savePrompt} busy={false} error={promptError} />
      <ConfirmDialog
        open={!!deleting}
        danger
        title={`Delete ${deleting?.kind}?`}
        message={`“${deleting?.name}” will be permanently deleted${deleting?.kind === 'section' ? ' together with its lessons' : ''}.`}
        confirmLabel="Delete"
        loading={run.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const d = deleting!
          const path = d.kind === 'course' ? `${base}/courses/${d.id}` : `${base}/${d.kind === 'section' ? 'sections' : 'lessons'}/${d.id}`
          run.mutate(async () => { await api.delete(path); if (d.kind === 'course') navigate(`/i/${inst.institutionId}/courses`) }, { onSettled: () => setDeleting(null) })
        }}
      />
    </>
  )
}
