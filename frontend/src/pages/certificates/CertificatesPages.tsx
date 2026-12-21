import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useInstitution } from '../../components/AppLayout'
import { Aurora } from '../../components/fx'
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormError, Input, Loading, Modal, PageHeader, formatDate, useToast } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'

interface Cert {
  id: string; code: string; courseId: string | null; recipientName: string; courseTitle: string; institutionName: string
  issuedAt: string; revoked: boolean; revokedAt: string | null; revokedReason: string | null; email?: string
}
interface CourseCert { certificate: Cert | null; eligibility: { eligible: boolean; missing: string[] } }

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
const verifyUrl = (code: string) => `${window.location.origin}/verify/${code}`

/* ------------------------------------------------------------ the certificate */

function CertificateSheet({ cert }: { cert: Pick<Cert, 'recipientName' | 'courseTitle' | 'institutionName' | 'issuedAt' | 'code'> & { revoked?: boolean } }) {
  return (
    <div className="print-area relative mx-auto aspect-[1.414/1] w-full max-w-3xl overflow-hidden rounded-[28px] bg-white p-3 shadow-2xl ring-1 ring-black/5">
      <div className="relative flex h-full flex-col items-center justify-center rounded-[20px] border-2 border-primary-600/30 bg-gradient-to-br from-white via-primary-50/60 to-white px-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-primary-600">{cert.institutionName}</p>
        <h2 className="mt-3 text-3xl font-semibold tracking-tight text-navy-900 sm:text-5xl">Certificate of Completion</h2>
        <p className="mt-6 text-sm text-slate-500">This certifies that</p>
        <p className="mt-2 text-3xl font-semibold text-gradient sm:text-4xl">{cert.recipientName}</p>
        <p className="mt-4 text-sm text-slate-500">has successfully completed</p>
        <p className="mt-1 max-w-xl text-xl font-semibold text-slate-900 sm:text-2xl">{cert.courseTitle}</p>
        <p className="mt-6 text-sm text-slate-600">Issued {longDate(cert.issuedAt)}</p>
        <p className="absolute bottom-4 text-[11px] tracking-wide text-slate-400">Certificate ID {cert.code} · Verify at {window.location.host}/verify</p>
        {cert.revoked && (
          <div className="absolute inset-0 grid place-items-center bg-white/70"><span className="-rotate-12 rounded-2xl border-4 border-red-500 px-6 py-2 text-4xl font-bold tracking-widest text-red-500">REVOKED</span></div>
        )}
      </div>
    </div>
  )
}

function useCopy() {
  const toast = useToast()
  return async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); toast.success(done) } catch { toast.error('Could not copy. Select and copy it by hand.') }
  }
}

/* ------------------------------------------------------------------ my list */

export function MyCertificatesPage() {
  const inst = useInstitution()
  const q = useQuery({ queryKey: ['inst', inst.institutionId, 'my-certificates'], queryFn: async () => (await api.get<{ data: Cert[] }>(`/institutions/${inst.institutionId}/my/certificates`)).data.data })
  return (
    <>
      <PageHeader title="Certificates" description="Finish a course and its exams to earn one." />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
        <Card><EmptyState title="No certificates yet" description="Complete every lesson and pass the exams of a course, then claim it from the course page." action={<Link to={`/i/${inst.institutionId}/learning`} className="text-sm font-medium text-primary-600 hover:underline">Go to My learning</Link>} /></Card>
      ) : (
        <ul className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((c) => (
            <li key={c.id}>
              <Link to={`/i/${inst.institutionId}/certificates/${c.id}`} className="block h-full rounded-3xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
                <Card interactive className="h-full p-5">
                  <div className="flex items-center gap-2"><span className="text-2xl" aria-hidden="true">🎓</span>{c.revoked && <Badge tone="red">Revoked</Badge>}</div>
                  <h2 className="mt-3 text-base font-semibold text-slate-900">{c.courseTitle}</h2>
                  <p className="mt-1 text-xs text-slate-500">{c.institutionName} · issued {formatDate(c.issuedAt)}</p>
                  <p className="mt-3 font-mono text-xs text-slate-500">{c.code}</p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/* ------------------------------------------------------------- one certificate */

export function CertificatePage() {
  const inst = useInstitution()
  const { certificateId = '' } = useParams()
  const copy = useCopy()
  const q = useQuery({ queryKey: ['inst', inst.institutionId, 'certificate', certificateId], queryFn: async () => (await api.get<{ certificate: Cert }>(`/institutions/${inst.institutionId}/certificates/${certificateId}`)).data.certificate })
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const c = q.data
  return (
    <>
      <div className="no-print">
        <PageHeader
          title="Certificate"
          description={`${c.recipientName} · ${c.courseTitle}`}
          actions={(
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void copy(verifyUrl(c.code), 'Verification link copied')}>Copy verification link</Button>
              <Button onClick={() => window.print()}>Print or save as PDF</Button>
            </div>
          )}
        />
        <div className="mb-6 flex flex-wrap items-center gap-2">
          <Link to={inst.role === 'student' ? `/i/${inst.institutionId}/certificates` : c.courseId ? `/i/${inst.institutionId}/courses/${c.courseId}` : `/i/${inst.institutionId}`} className="text-sm font-medium text-primary-600 hover:underline">← Back</Link>
          {c.revoked && <Badge tone="red">Revoked{c.revokedReason ? `: ${c.revokedReason}` : ''}</Badge>}
        </div>
      </div>
      <CertificateSheet cert={c} />
    </>
  )
}

/* ------------------------------------------------------ course page: student */

export function CourseCertificate({ courseId, enrolled }: { courseId: string; enrolled: boolean }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const toast = useToast()
  const base = `/institutions/${inst.institutionId}`
  const key = ['inst', inst.institutionId, 'course', courseId, 'certificate']
  const q = useQuery({ queryKey: key, enabled: enrolled, queryFn: async () => (await api.get<CourseCert>(`${base}/courses/${courseId}/certificate`)).data })
  const claim = useMutation({
    mutationFn: async () => (await api.post<{ certificate: Cert }>(`${base}/courses/${courseId}/certificate`)).data.certificate,
    onSuccess: async () => { toast.success('Certificate issued 🎓'); await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  if (!enrolled || !q.data) return null
  const { certificate, eligibility } = q.data
  return (
    <Card className="mt-6 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-3xl" aria-hidden="true">🎓</span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Certificate</h2>
            {certificate ? <p className="text-sm text-slate-600">Issued {formatDate(certificate.issuedAt)}{certificate.revoked ? ' · revoked' : ''}</p>
              : eligibility.eligible ? <p className="text-sm text-slate-600">You’ve done everything. Claim your certificate.</p>
                : <p className="text-sm text-slate-600">Still to do:</p>}
          </div>
        </div>
        {certificate ? <Link to={`/i/${inst.institutionId}/certificates/${certificate.id}`} className="btn-primary inline-flex rounded-full px-4 py-2 text-sm font-medium text-white">View certificate</Link>
          : <Button disabled={!eligibility.eligible} loading={claim.isPending} onClick={() => claim.mutate()}>Get my certificate</Button>}
      </div>
      {!certificate && !eligibility.eligible && (
        <ul className="mt-3 list-disc space-y-1 pl-12 text-sm text-slate-600">{eligibility.missing.map((m) => <li key={m}>{m}</li>)}</ul>
      )}
    </Card>
  )
}

/* ------------------------------------------------------ course page: staff */

function RevokeModal({ cert, onClose }: { cert: Cert; onClose: () => void }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: async () => api.post(`/institutions/${inst.institutionId}/certificates/${cert.id}/revoke`, { reason: reason.trim() }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }); onClose() },
    onError: (e) => setError(errorMessage(e)),
  })
  return (
    <Modal open title={`Revoke ${cert.recipientName}’s certificate`} onClose={onClose}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (reason.trim().length < 3) return setError('Give a short reason.'); run.mutate() }}>
        <p className="text-sm text-slate-600">The certificate will show as revoked when someone verifies it. You can reinstate it later.</p>
        <FormError message={error} />
        <Field label="Reason">{(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" type="submit" loading={run.isPending}>Revoke</Button></div>
      </form>
    </Modal>
  )
}

export function CourseCertificatesStaff({ courseId }: { courseId: string }) {
  const inst = useInstitution()
  const qc = useQueryClient()
  const toast = useToast()
  const [revoking, setRevoking] = useState<Cert | null>(null)
  const q = useQuery({ queryKey: ['inst', inst.institutionId, 'course', courseId, 'certificates'], queryFn: async () => (await api.get<{ data: Cert[] }>(`/institutions/${inst.institutionId}/courses/${courseId}/certificates`)).data.data })
  const reinstate = useMutation({
    mutationFn: async (id: string) => api.post(`/institutions/${inst.institutionId}/certificates/${id}/reinstate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Card className="mt-6">
      <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Certificates issued</h2>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : q.data.length === 0 ? <EmptyState title="No certificates issued yet" /> : (
        <ul className="divide-y divide-slate-100">
          {q.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{c.recipientName}</p><p className="truncate text-xs text-slate-500">{c.email} · {c.code} · {formatDate(c.issuedAt)}</p></div>
              {c.revoked ? <Badge tone="red">Revoked</Badge> : <Badge tone="green">Valid</Badge>}
              <Link to={`/i/${inst.institutionId}/certificates/${c.id}`} className="text-sm font-medium text-primary-600 hover:underline">View</Link>
              {inst.role === 'institution_admin' && (c.revoked
                ? <Button variant="ghost" loading={reinstate.isPending && reinstate.variables === c.id} onClick={() => reinstate.mutate(c.id)}>Reinstate</Button>
                : <Button variant="ghost" onClick={() => setRevoking(c)}>Revoke</Button>)}
            </li>
          ))}
        </ul>
      )}
      {revoking && <RevokeModal cert={revoking} onClose={() => setRevoking(null)} />}
    </Card>
  )
}

/* -------------------------------------------------------------- public verify */

interface Verified { valid: boolean; recipientName: string; courseTitle: string; institutionName: string; issuedAt: string; revokedAt: string | null }

export function VerifyPage() {
  const { code: initial = '' } = useParams()
  const [typed, setTyped] = useState(initial)
  const [code, setCode] = useState(initial)
  const q = useQuery({
    queryKey: ['verify', code],
    enabled: code.trim().length > 0,
    retry: false,
    queryFn: async () => (await axios.get<Verified>(`/api/v1/certificates/verify/${encodeURIComponent(code.trim())}`)).data,
  })
  const notFound = q.isError && axios.isAxiosError(q.error) && q.error.response?.status === 404
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Aurora parallax />
      <Link to="/" className="mb-8 text-xl font-semibold tracking-tight text-navy-900">EduSphere</Link>
      <Card className="w-full max-w-xl p-6">
        <h1 className="text-xl font-semibold text-slate-900">Verify a certificate</h1>
        <p className="mt-1 text-sm text-slate-600">Enter the certificate ID printed at the bottom of the certificate.</p>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); setCode(typed) }}>
          <label htmlFor="cert-code" className="sr-only">Certificate ID</label>
          <Input id="cert-code" placeholder="ABCD-EFGH-JKMN" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Button type="submit">Verify</Button>
        </form>
        <div className="mt-6" aria-live="polite">
          {q.isFetching ? <Loading label="Checking…" /> : notFound ? (
            <div className="rounded-2xl bg-red-50 p-4 text-sm text-red-700 ring-1 ring-inset ring-red-200"><strong>No certificate found</strong> with that ID. Check it for typing mistakes.</div>
          ) : q.isError ? <FormError message={errorMessage(q.error)} /> : q.data ? (
            <div className={`rounded-2xl p-5 ring-1 ring-inset ${q.data.valid ? 'bg-emerald-50 ring-emerald-200' : 'bg-red-50 ring-red-200'}`}>
              <p className={`text-sm font-semibold ${q.data.valid ? 'text-emerald-800' : 'text-red-700'}`}>{q.data.valid ? '✓ This certificate is valid' : `✕ This certificate was revoked${q.data.revokedAt ? ` on ${formatDate(q.data.revokedAt)}` : ''}`}</p>
              <dl className="mt-3 space-y-2 text-sm">
                <div><dt className="text-xs text-slate-500">Awarded to</dt><dd className="font-medium text-slate-900">{q.data.recipientName}</dd></div>
                <div><dt className="text-xs text-slate-500">Course</dt><dd className="font-medium text-slate-900">{q.data.courseTitle}</dd></div>
                <div><dt className="text-xs text-slate-500">Issued by</dt><dd className="font-medium text-slate-900">{q.data.institutionName}</dd></div>
                <div><dt className="text-xs text-slate-500">Issued on</dt><dd className="font-medium text-slate-900">{longDate(q.data.issuedAt)}</dd></div>
              </dl>
            </div>
          ) : null}
        </div>
      </Card>
    </main>
  )
}
