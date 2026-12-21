import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useInstitution } from '../../components/AppLayout'
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, StatCard, Table, Td, Th, formatDate, useToast } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'

interface Plan { code: string; name: string; description: string; priceCents: number; currency: string; maxStudents: number | null; maxCourses: number | null }
interface Invoice { id: string; number: string; description: string; amountCents: number; currency: string; status: 'open' | 'paid' | 'void'; issuedAt: string; dueAt: string; paidAt: string | null; institutionName?: string; planCode?: string | null; paymentMethod?: string | null; paymentReference?: string | null; paymentNote?: string | null; paymentSubmittedAt?: string | null }
interface ManualMethod { code: 'palpay' | 'bank'; label: string; instructions: string; fields: { name: string; label: string; hint?: string }[] }
interface Overview { plan: Plan; currentPeriodEnd: string | null; usage: { students: number; courses: number }; plans: Plan[]; invoices: Invoice[]; payments?: { paypal: boolean; mode: 'sandbox' | 'live'; manual: { methods: ManualMethod[] } | null }; checkoutInvoiceId?: string }

export const money = (cents: number, currency = 'usd') => new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100)
const limit = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString())
const invoiceTone = { open: 'amber', paid: 'green', void: 'gray' } as const

function UsageBar({ label, used, max }: { label: string; used: number; max: number | null }) {
  const pct = max === null ? 0 : Math.min(100, Math.round((used / max) * 100))
  const near = max !== null && pct >= 90
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm"><span className="font-medium text-slate-700">{label}</span><span className="text-slate-500">{used.toLocaleString()} of {limit(max)}</span></div>
      <div role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={max ?? undefined} className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-black/5">
        <div className={`h-full rounded-full transition-[width] duration-1000 ease-out ${near ? 'bg-amber-500' : 'progress-fill'}`} style={{ width: max === null ? '8%' : `${pct}%` }} />
      </div>
    </div>
  )
}

export function InvoiceTable({ invoices, actions }: { invoices: Invoice[]; actions?: (i: Invoice) => React.ReactNode }) {
  return (
    <Table>
      <thead><tr><Th>Invoice</Th>{invoices[0]?.institutionName !== undefined && <Th>Institution</Th>}<Th>Amount</Th><Th>Issued</Th><Th>Due</Th><Th>Status</Th>{actions && <Th><span className="sr-only">Actions</span></Th>}</tr></thead>
      <tbody className="divide-y divide-slate-100">
        {invoices.map((i) => (
          <tr key={i.id}>
            <Td><p className="font-mono text-xs font-medium text-slate-900">{i.number}</p><p className="text-xs text-slate-500">{i.description}</p></Td>
            {i.institutionName !== undefined && <Td>{i.institutionName}</Td>}
            <Td>{money(i.amountCents, i.currency)}</Td>
            <Td>{formatDate(i.issuedAt)}</Td>
            <Td>{formatDate(i.dueAt)}</Td>
            <Td><Badge tone={invoiceTone[i.status]}>{i.status === 'paid' && i.paidAt ? `Paid ${formatDate(i.paidAt)}` : i.status === 'open' && i.paymentSubmittedAt ? 'awaiting confirmation' : i.status}</Badge>{i.status === 'open' && i.paymentReference && <p className="mt-1 text-xs text-slate-500">Ref {i.paymentReference}{i.paymentNote ? ` · ${i.paymentNote}` : ''}</p>}</Td>
            {actions && <Td className="text-right">{actions(i)}</Td>}
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

/** Lets the admin pay one open invoice. They pick a method, and every detail that method needs is required. */
function PayInvoiceModal({ invoice, payments, base, onClose, onPayPal, paypalBusy }: { invoice: Invoice | null; payments: NonNullable<Overview['payments']>; base: string; onClose: () => void; onPayPal: (id: string) => void; paypalBusy: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const methods = payments.manual?.methods ?? []
  const options = [...methods.map((m) => ({ code: m.code as string, label: m.label })), ...(payments.paypal ? [{ code: 'paypal', label: 'PayPal' }] : [])]
  const [choice, setChoice] = useState<string>('')
  const [details, setDetails] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const selected = choice || options[0]?.code || ''
  const method = methods.find((m) => m.code === selected)
  const close = () => { setChoice(''); setDetails({}); setNote(''); setError(null); onClose() }
  const send = useMutation({
    mutationFn: async () => api.post(`${base}/invoices/${invoice!.id}/manual-payment`, { method: selected, details, note: note || undefined }),
    onSuccess: async () => { toast.success('Thank you. We will check your payment and switch your plan on.'); await qc.invalidateQueries({ queryKey: ['inst'] }); close() },
    onError: (e) => setError(errorMessage(e)),
  })
  if (!invoice) return null
  return (
    <Modal open title={`Pay ${invoice.number}`} onClose={close}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600">{invoice.description}: <strong className="text-slate-900">{money(invoice.amountCents, invoice.currency)}</strong>. The plan starts once the payment is confirmed.</p>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-900">How do you want to pay?</legend>
          <div className="flex flex-wrap gap-2">
            {options.map((o) => (
              <label key={o.code} className={`cursor-pointer rounded-xl border px-4 py-2 text-sm font-medium transition ${selected === o.code ? 'border-primary-500 bg-primary-50 text-primary-900' : 'border-black/10 bg-white/60 text-slate-700 hover:bg-white'}`}>
                <input type="radio" name="pay-method" className="sr-only" value={o.code} checked={selected === o.code} onChange={() => { setChoice(o.code); setError(null) }} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
        {selected === 'paypal' && <div><Button loading={paypalBusy} onClick={() => onPayPal(invoice.id)}>Continue to PayPal</Button></div>}
        {method && (
          <div className="rounded-2xl border border-black/5 bg-white/60 p-4">
            <p className="whitespace-pre-line rounded-xl bg-black/[0.04] p-3 text-sm text-slate-800">{method.instructions}</p>
            <p className="mt-2 text-xs text-slate-500">Amount: <strong>{money(invoice.amountCents, invoice.currency)}</strong>. Add <span className="font-mono">{invoice.number}</span> as the note if you can. Then fill in the details below, all of them are required.</p>
            {invoice.paymentSubmittedAt ? (
              <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">You already reported a payment (ref {invoice.paymentReference}). It is waiting to be confirmed. Send new details only if they were wrong.</p>
            ) : null}
            <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); setError(null); send.mutate() }}>
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              {method.fields.map((f) => (
                <Field key={`${method.code}-${f.name}`} label={f.label} hint={f.hint}>{(p) => <Input {...p} value={details[f.name] ?? ''} onChange={(e) => setDetails({ ...details, [f.name]: e.target.value })} required minLength={3} />}</Field>
              ))}
              <Field label="Note (optional)">{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
              <div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Close</Button><Button type="submit" loading={send.isPending}>I have paid</Button></div>
            </form>
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ---------------------------------------------------------- institution admin */

export function BillingPage() {
  const inst = useInstitution()
  const qc = useQueryClient()
  const toast = useToast()
  const base = `/institutions/${inst.institutionId}/billing`
  const [choosing, setChoosing] = useState<Plan | null>(null)
  const [paying, setPaying] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['inst', inst.institutionId, 'billing'], queryFn: async () => (await api.get<Overview>(base)).data })
  const [params, setParams] = useSearchParams()
  // Sends the payer to PayPal to approve the payment for one invoice.
  const pay = useMutation({
    mutationFn: async (invoiceId: string) => (await api.post<{ approveUrl: string }>(`${base}/invoices/${invoiceId}/paypal/order`)).data,
    onSuccess: (r) => { window.location.assign(r.approveUrl) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const change = useMutation({
    mutationFn: async (code: string) => (await api.post<Overview>(`${base}/plan`, { planCode: code })).data,
    onSuccess: async (o) => {
      setChoosing(null)
      await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] })
      if (o.checkoutInvoiceId) {
        if (o.payments?.paypal && !o.payments.manual) { toast.success('Taking you to PayPal to pay for the plan…'); pay.mutate(o.checkoutInvoiceId) } else setPaying(o.checkoutInvoiceId)
        return
      }
      toast.success(`You are now on the ${o.plan.name} plan`)
    },
    onError: (e) => { setChoosing(null); toast.error(errorMessage(e)) },
  })
  // PayPal sends the payer back here. Capture the payment once, then clean the address bar.
  const capture = useMutation({
    mutationFn: async (v: { invoice: string; orderId: string }) => (await api.post<Overview>(`${base}/invoices/${v.invoice}/paypal/capture`, { orderId: v.orderId })).data,
    onSuccess: async (o) => { toast.success(`Payment received. You are on the ${o.plan.name} plan.`); await qc.invalidateQueries({ queryKey: ['inst', inst.institutionId] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const handled = useRef(false)
  const returned = params.get('paypal')
  const returnedInvoice = params.get('invoice')
  const returnedOrder = params.get('token')
  useEffect(() => {
    if (!returned || handled.current) return
    handled.current = true
    if (returned === 'return' && returnedInvoice && returnedOrder) capture.mutate({ invoice: returnedInvoice, orderId: returnedOrder })
    else if (returned === 'cancel') toast.error('Payment cancelled. Nothing was charged. You can pay the invoice below whenever you like.')
    setParams({}, { replace: true })
  }, [returned, returnedInvoice, returnedOrder, capture, toast, setParams])
  if (q.isPending) return <Loading />
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
  const { plan, usage, plans, invoices, currentPeriodEnd, payments } = q.data
  const owed = invoices.filter((i) => i.status === 'open').reduce((a, i) => a + i.amountCents, 0)
  return (
    <>
      <PageHeader title="Billing" description="Your plan, how much of it you use, and your invoices." />
      {capture.isPending && <p role="status" className="mb-4 rounded-2xl border border-primary-200 bg-primary-50/70 p-4 text-sm text-primary-900">Confirming your payment with PayPal…</p>}
      {payments?.paypal && payments.mode === 'sandbox' && <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">PayPal is in test mode: payments use PayPal sandbox money and no real money moves.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Current plan" value={plan.name} hint={plan.priceCents ? `${money(plan.priceCents, plan.currency)} per month` : 'Free'} />
        <StatCard label="Amount due" value={money(owed)} hint={owed ? 'Unpaid invoices' : 'Nothing to pay'} />
        <StatCard label="Plan renews" value={currentPeriodEnd ? formatDate(currentPeriodEnd) : '—'} hint={currentPeriodEnd ? undefined : 'No renewal on the free plan'} />
      </div>

      <Card className="mt-6 space-y-5 p-6">
        <h2 className="text-sm font-semibold text-slate-900">Usage</h2>
        <UsageBar label="Students (including pending invitations)" used={usage.students} max={plan.maxStudents} />
        <UsageBar label="Courses (not archived)" used={usage.courses} max={plan.maxCourses} />
      </Card>

      <h2 className="mb-3 mt-8 text-sm font-semibold text-slate-900">Plans</h2>
      <ul className="stagger grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const current = p.code === plan.code
          return (
            <li key={p.code}>
              <Card interactive className={`flex h-full flex-col p-6 ${current ? 'ring-2 ring-primary-500' : ''}`}>
                <div className="flex items-center justify-between"><h3 className="text-lg font-semibold text-slate-900">{p.name}</h3>{current && <Badge tone="blue">Current</Badge>}</div>
                <p className="mt-1 text-sm text-slate-600">{p.description}</p>
                <p className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">{p.priceCents ? money(p.priceCents, p.currency) : 'Free'}{p.priceCents > 0 && <span className="text-sm font-normal text-slate-500"> / month</span>}</p>
                <ul className="mt-4 flex-1 space-y-1.5 text-sm text-slate-700">
                  <li>✓ {limit(p.maxStudents)} students</li>
                  <li>✓ {limit(p.maxCourses)} courses</li>
                  <li>✓ Exams, assignments and certificates</li>
                </ul>
                <Button className="mt-5" variant={current ? 'secondary' : 'primary'} disabled={current} onClick={() => setChoosing(p)}>{current ? 'Your plan' : p.priceCents > plan.priceCents ? `Upgrade to ${p.name}` : `Switch to ${p.name}`}</Button>
              </Card>
            </li>
          )
        })}
      </ul>

      <Card className="mt-8">
        <h2 className="border-b border-slate-100 px-5 py-4 text-sm font-semibold text-slate-900">Invoices</h2>
        {invoices.length === 0 ? <EmptyState title="No invoices yet" description="An invoice is created when you move to a paid plan." /> : <InvoiceTable invoices={invoices} actions={payments?.paypal || payments?.manual ? (i) => (i.status === 'open' ? <Button onClick={() => setPaying(i.id)}>{i.paymentSubmittedAt ? 'Payment details' : 'Pay'}</Button> : null) : undefined} />}
      </Card>
      <p className="mt-3 text-xs text-slate-500">{payments?.paypal || payments?.manual ? 'A paid plan starts as soon as the payment is confirmed.' : 'Online payment isn’t switched on yet. Invoices are settled with the platform administrator, who marks them paid.'}</p>

      {payments && <PayInvoiceModal invoice={invoices.find((i) => i.id === paying) ?? null} payments={payments} base={base} onClose={() => setPaying(null)} onPayPal={(id) => pay.mutate(id)} paypalBusy={pay.isPending} />}
      <ConfirmDialog
        open={!!choosing}
        title={`Switch to the ${choosing?.name} plan?`}
        message={choosing && choosing.priceCents > 0 ? (payments?.manual ? `An invoice for ${money(choosing.priceCents, choosing.currency)} is created. You will see how to pay it, and the ${choosing.name} plan starts once the payment is confirmed.` : payments?.paypal ? `You will be taken to PayPal to pay ${money(choosing.priceCents, choosing.currency)}. The ${choosing.name} plan starts as soon as the payment goes through.` : `The plan starts now and an invoice for ${money(choosing.priceCents, choosing.currency)} is created.`) : 'The plan changes now. Your usage must fit within its limits.'}
        confirmLabel={choosing && choosing.priceCents > 0 && payments?.manual ? 'Create invoice' : choosing && choosing.priceCents > 0 && payments?.paypal ? 'Continue to PayPal' : 'Confirm'}
        loading={change.isPending || pay.isPending}
        onCancel={() => setChoosing(null)}
        onConfirm={() => choosing && change.mutate(choosing.code)}
      />
    </>
  )
}

/* -------------------------------------------------------------------- platform */

interface PlatformOverview { paymentSettings: { palpayNumber: string; bankDetails: string }; awaitingReview: number; summary: { monthlyRecurringCents: number; openCents: number; collectedCents: number; byPlan: { code: string; name: string; count: number }[] }; invoices: Invoice[] }

export function PlatformBillingPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const [status, setStatus] = useState<'' | 'open' | 'paid' | 'void'>('')
  const [confirm, setConfirm] = useState<{ invoice: Invoice; to: 'pay' | 'void' | 'reject-payment' } | null>(null)
  const [draft, setDraft] = useState<{ palpayNumber?: string; bankDetails?: string }>({})
  const q = useQuery({ queryKey: ['platform', 'billing', status], queryFn: async () => (await api.get<PlatformOverview>('/platform/billing', { params: { status: status || undefined } })).data })
  const settle = useMutation({
    mutationFn: async (v: { id: string; to: 'pay' | 'void' | 'reject-payment' }) => api.post(`/platform/billing/invoices/${v.id}/${v.to}`),
    onSuccess: async () => { toast.success('Invoice updated'); setConfirm(null); await qc.invalidateQueries({ queryKey: ['platform', 'billing'] }) },
    onError: (e) => { setConfirm(null); toast.error(errorMessage(e)) },
  })
  const saveInstructions = useMutation({
    mutationFn: async (v: { palpayNumber: string; bankDetails: string }) => api.put('/platform/billing/settings', v),
    onSuccess: async () => { toast.success('Payment details saved'); setDraft({}); await qc.invalidateQueries({ queryKey: ['platform', 'billing'] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <>
      <PageHeader title="Billing" description="Subscriptions and invoices across all institutions." />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Monthly recurring" value={money(q.data.summary.monthlyRecurringCents)} hint="From paid plans" />
            <StatCard label="Waiting for payment" value={money(q.data.summary.openCents)} hint="Open invoices" />
            <StatCard label="Collected" value={money(q.data.summary.collectedCents)} hint="Paid invoices" />
          </div>
          <Card className="mt-6 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Where customers send money</h2>
            <p className="mt-1 text-xs text-slate-500">Customers choose PalPay or bank transfer, see these details, and report their transfer. You confirm each one below. Clear a field to hide that method.</p>
            {(() => {
              const palpay = draft.palpayNumber ?? q.data.paymentSettings.palpayNumber
              const bank = draft.bankDetails ?? q.data.paymentSettings.bankDetails
              const changed = palpay !== q.data.paymentSettings.palpayNumber || bank !== q.data.paymentSettings.bankDetails
              return (
                <div className="mt-3 space-y-3">
                  <div className="max-w-xs">
                    <label htmlFor="palpay-number" className="text-sm font-medium text-slate-700">PalPay number</label>
                    <Input id="palpay-number" inputMode="tel" value={palpay} onChange={(e) => setDraft({ ...draft, palpayNumber: e.target.value })} />
                  </div>
                  <div>
                    <label htmlFor="bank-details" className="text-sm font-medium text-slate-700">Bank transfer details (optional)</label>
                    <textarea id="bank-details" rows={3} maxLength={2000} className="mt-1 w-full rounded-xl border border-black/10 bg-white/70 p-3 text-sm" placeholder="Bank, account name, account number / IBAN" value={bank} onChange={(e) => setDraft({ ...draft, bankDetails: e.target.value })} />
                  </div>
                  <div className="flex justify-end"><Button disabled={!changed} loading={saveInstructions.isPending} onClick={() => saveInstructions.mutate({ palpayNumber: palpay, bankDetails: bank })}>Save</Button></div>
                </div>
              )
            })()}
          </Card>
          {q.data.awaitingReview > 0 && <p role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-3 text-sm text-amber-900">{q.data.awaitingReview} {q.data.awaitingReview === 1 ? 'payment is' : 'payments are'} waiting for you to check the transfer.</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {q.data.summary.byPlan.map((p) => <Badge key={p.code} tone={p.code === 'free' ? 'gray' : 'blue'}>{p.name}: {p.count}</Badge>)}
          </div>
          <div className="mb-3 mt-6 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Invoices</h2>
            <label className="text-sm text-slate-600">
              <span className="sr-only">Filter by status</span>
              <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="">All</option><option value="open">Open</option><option value="paid">Paid</option><option value="void">Void</option>
              </Select>
            </label>
          </div>
          <Card>
            {q.data.invoices.length === 0 ? <EmptyState title="No invoices" /> : (
              <InvoiceTable
                invoices={q.data.invoices}
                actions={(i) => i.status === 'open' && (
                  <span className="flex justify-end gap-1">
                    <Button variant="ghost" onClick={() => setConfirm({ invoice: i, to: 'pay' })}>{i.paymentSubmittedAt ? 'Confirm payment' : 'Mark paid'}</Button>
                    {i.paymentSubmittedAt && <Button variant="ghost" onClick={() => setConfirm({ invoice: i, to: 'reject-payment' })}>Not received</Button>}
                    <Button variant="ghost" onClick={() => setConfirm({ invoice: i, to: 'void' })}>Void</Button>
                  </span>
                )}
              />
            )}
          </Card>
        </>
      )}
      <ConfirmDialog
        open={!!confirm}
        danger={confirm?.to === 'void'}
        title={confirm?.to === 'pay' ? 'Mark invoice as paid?' : confirm?.to === 'reject-payment' ? 'Payment not received?' : 'Void this invoice?'}
        message={confirm ? `${confirm.invoice.number} for ${confirm.invoice.institutionName}, ${money(confirm.invoice.amountCents, confirm.invoice.currency)}.${confirm.to === 'reject-payment' ? ' The reported reference is removed and the invoice stays open.' : ''}` : ''}
        confirmLabel={confirm?.to === 'pay' ? 'Mark paid' : confirm?.to === 'reject-payment' ? 'Not received' : 'Void'}
        loading={settle.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && settle.mutate({ id: confirm.invoice.id, to: confirm.to })}
      />
    </>
  )
}
