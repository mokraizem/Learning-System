import { createPortal } from 'react-dom'
import { CountUp, spotlight } from './fx'
import {
  Children,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ')

/* ------------------------------------------------------------------ button */

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'btn-primary text-white active:scale-[0.97] focus-visible:outline-primary-600',
  secondary: 'bg-white/70 text-slate-900 ring-1 ring-black/5 backdrop-blur hover:bg-white active:scale-[0.97] focus-visible:outline-primary-600',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus-visible:outline-red-600',
  ghost: 'text-primary-600 hover:bg-primary-50 focus-visible:outline-primary-600',
}

export function Button({
  variant = 'primary',
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
        variants[variant],
        className,
      )}
    >
      {loading && <Spinner className="size-4" />}
      {children}
    </button>
  )
}

export function Spinner({ className = 'size-5' }: { className?: string }) {
  return (
    <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

/* ------------------------------------------------------------------- forms */

const inputCls =
  'block w-full rounded-xl border-0 bg-white/80 px-3.5 py-2.5 text-sm text-slate-900 ring-1 ring-inset ring-black/10 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-primary-600 disabled:bg-slate-50 aria-[invalid=true]:ring-red-500'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} {...rest} className={cx(inputCls, className)} />
})

interface Opt { value: string; label: ReactNode; disabled: boolean }
const optionsOf = (children: ReactNode): Opt[] =>
  Children.toArray(children).flatMap((c) => {
    if (!isValidElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>(c) || c.type !== 'option') return []
    const label = c.props.children
    return [{ value: String(c.props.value ?? (typeof label === 'string' ? label : '')), label, disabled: !!c.props.disabled }]
  })

/**
 * Same props as a native <select> (so forms and react-hook-form keep working), but shown as a glass pop-over list.
 * A hidden native select stays the source of truth; picking an option writes to it and fires a real change event.
 */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, id, value, defaultValue, disabled, onChange, onBlur, name, ...aria },
  ref,
) {
  const native = useRef<HTMLSelectElement | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState<{ style: React.CSSProperties; host: HTMLElement } | null>(null)
  const [internal, setInternal] = useState(value === undefined && defaultValue !== undefined ? String(defaultValue) : '')
  const options = optionsOf(children)

  // Uncontrolled use (react-hook-form) changes the native value behind our back, so re-read it after each render.
  useEffect(() => {
    const v = native.current?.value
    if (value === undefined && v !== undefined && v !== internal) setInternal(v)
    // `children` is new on every parent render, which is what we want here.
  }, [value, internal, children])
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!wrap.current?.contains(t) && !list.current?.contains(t)) setOpen(false)
    }
    const close = (e: Event) => { if (!list.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const current = value !== undefined ? String(value) : internal
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === current))
  const shown = options[selectedIndex]

  const toggle = () => {
    if (disabled) return
    if (!open) {
      // The list is drawn outside the field so tables and cards with overflow can't clip it. Inside a modal it
      // must live in the dialog (the browser's top layer) and is positioned against the dialog.
      const r = wrap.current!.getBoundingClientRect()
      const dialog = wrap.current!.closest('dialog') as HTMLElement | null
      const host = dialog ?? document.body
      const flip = window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom
      const base = dialog ? dialog.getBoundingClientRect() : { left: 0, top: 0, bottom: window.innerHeight }
      const ox = dialog ? dialog.clientLeft : 0
      const oy = dialog ? dialog.clientTop : 0
      const style: React.CSSProperties = {
        position: dialog ? 'absolute' : 'fixed',
        left: r.left - base.left - ox,
        width: r.width,
        ...(flip ? { bottom: base.bottom - r.top + 8 - (dialog ? 2 * oy : 0) } : { top: r.bottom - base.top - oy + 8 }),
      }
      setPos({ style, host })
      setActive(selectedIndex)
    }
    setOpen((o) => !o)
  }
  const choose = (o: Opt) => {
    setOpen(false)
    const el = native.current
    if (!el || o.disabled || o.value === el.value) return
    // The prototype setter skips React's value tracking, so the change event below is not swallowed.
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(el, o.value)
    el.dispatchEvent(new Event('change', { bubbles: true }))
    setInternal(o.value)
  }
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i]!.disabled) return i
    return from
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return
    if (e.key === 'Escape') { if (open) { e.stopPropagation(); setOpen(false) } return }
    if (e.key === 'Tab') { setOpen(false); return }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      if (!open) toggle()
      else setActive((i) => step(i, e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Home' || e.key === 'End') {
      if (open) { e.preventDefault(); setActive(e.key === 'Home' ? 0 : options.length - 1) }
    } else if (open && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      if (options[active]) choose(options[active]!)
    }
  }

  return (
    <div ref={wrap} className={cx('relative', className)} onKeyDown={onKey}>
      <select
        ref={(el) => { native.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }}
        name={name}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        onChange={onChange}
        onBlur={onBlur}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      >
        {children}
      </select>
      <button
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={aria['aria-invalid']}
        aria-describedby={aria['aria-describedby']}
        aria-label={aria['aria-label']}
        aria-labelledby={aria['aria-labelledby']}
        onClick={toggle}
        onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) onBlur?.({ target: native.current, type: 'blur' } as unknown as React.FocusEvent<HTMLSelectElement>) }}
        className={cx(inputCls, 'flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60')}
      >
        <span className="min-w-0 truncate">{shown?.label ?? ''}</span>
        <svg className={cx('size-4 shrink-0 text-slate-500 transition-transform duration-300', open && 'rotate-180')} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && pos && createPortal(
        <ul
          ref={list}
          style={pos.style}
          id={listId}
          role="listbox"
          className="reveal z-[100] max-h-64 min-w-40 overflow-auto rounded-2xl bg-white/95 p-1.5 shadow-2xl ring-1 ring-black/5 backdrop-blur-2xl backdrop-saturate-150"
        >
          {options.map((o, i) => (
            <li key={o.value + i} role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={i === selectedIndex}
                disabled={o.disabled}
                tabIndex={-1}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o)}
                className={cx('flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition disabled:opacity-40', i === active && 'bg-primary-50', i === selectedIndex ? 'font-semibold text-primary-700' : 'text-slate-800')}
              >
                <span className="truncate">{o.label}</span>
                {i === selectedIndex && <svg className="size-4 shrink-0 text-primary-600" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              </button>
            </li>
          ))}
        </ul>,
        pos.host,
      )}
    </div>
  )
})

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string
  error?: string
  hint?: string
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': describedBy })}
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1 text-sm text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null
  return (
    <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-200">
      {message}
    </div>
  )
}

/* ---------------------------------------------------------------- surfaces */

export function Card({ children, className, interactive }: { children: ReactNode; className?: string; interactive?: boolean }) {
  return (
    <div onPointerMove={spotlight} className={cx('glass spot rounded-3xl', interactive && 'lift', className)}>
      {children}
    </div>
  )
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="reveal mb-8 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-4xl font-semibold tracking-tight text-navy-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  )
}

export function StatCard({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <Card interactive className="p-5">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-4xl font-semibold tracking-tight text-navy-900 tabular-nums"><CountUp value={value} /></p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Card>
  )
}

const tones = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  blue: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  gray: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
}
export function Badge({ tone = 'gray', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone])}>{children}</span>
}
export const StatusBadge = ({ status }: { status: 'active' | 'suspended' }) => (
  <Badge tone={status === 'active' ? 'green' : 'red'}>{status === 'active' ? 'Active' : 'Suspended'}</Badge>
)

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-slate-500">
      <Spinner />
      <span className="text-sm">{label}</span>
    </div>
  )
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-sm font-medium text-slate-900">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="px-6 py-12 text-center">
      <p className="text-sm font-medium text-red-700">{message}</p>
      {onRetry && (
        <Button variant="secondary" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-black/5 text-sm">{children}</table>
    </div>
  )
}
export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th scope="col" className={cx('whitespace-nowrap px-4 py-3 text-left text-xs font-medium text-slate-500', className)}>
    {children}
  </th>
)
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cx('whitespace-nowrap px-4 py-3 text-slate-700', className)}>{children}</td>
)

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button variant="secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Next
        </Button>
      </div>
    </nav>
  )
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/* ------------------------------------------------------------------ dialogs */

export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal?.()
    if (!open && d.open) d.close?.()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="modal-title"
      className="m-auto w-full max-w-md glass reveal rounded-3xl p-0 shadow-2xl backdrop:bg-black/30 backdrop:backdrop-blur-md"
    >
      {open && (
        <div className="p-6">
          <h2 id="modal-title" className="text-lg font-semibold text-navy-900">
            {title}
          </h2>
          <div className="mt-4">{children}</div>
        </div>
      )}
    </dialog>
  )
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  loading,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p className="text-sm text-slate-600">{message}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  )
}

/* -------------------------------------------------------------------- toasts */

interface Toast {
  id: number
  kind: 'success' | 'error'
  message: string
}
const ToastContext = createContext<{ success: (m: string) => void; error: (m: string) => void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, kind, message }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000)
  }, [])
  const api = useMemo(() => ({ success: (m: string) => push('success', m), error: (m: string) => push('error', m) }), [push])
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto rounded-lg px-4 py-2.5 text-sm font-medium text-white shadow-lg',
              t.kind === 'success' ? 'bg-emerald-600' : 'bg-red-600',
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—'
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
