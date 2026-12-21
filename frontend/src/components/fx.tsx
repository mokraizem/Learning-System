import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { fetchHealth } from '../lib/api'

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Animated gradient background. With `parallax` the colour fields drift gently toward the pointer. */
export function Aurora({ parallax = false, calm = false }: { parallax?: boolean; calm?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!parallax || reduced()) return
    const el = ref.current
    const move = (e: globalThis.PointerEvent) => {
      el?.style.setProperty('--px', String(e.clientX / window.innerWidth - 0.5))
      el?.style.setProperty('--py', String(e.clientY / window.innerHeight - 0.5))
    }
    window.addEventListener('pointermove', move, { passive: true })
    return () => window.removeEventListener('pointermove', move)
  }, [parallax])
  return (
    <div ref={ref} className={`aurora${calm ? ' calm' : ''}`} aria-hidden="true">
      <i><b /></i><i><b /></i><i><b /></i><i><b /></i>
    </div>
  )
}

/** Handler that feeds the pointer position to the `.spot` highlight. */
export function spotlight(e: PointerEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`)
  e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`)
}

/** Counts up to a number when it first appears and whenever the value changes. */
export function CountUp({ value, duration = 900 }: { value: number | string; duration?: number }) {
  const target = typeof value === 'number' ? value : Number.NaN
  const skip = Number.isNaN(target) || reduced()
  const [shown, setShown] = useState(0)
  const from = useRef(0)
  useEffect(() => {
    if (skip) return
    const start = performance.now()
    const begin = from.current
    let raf = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      setShown(Math.round(begin + (target - begin) * (1 - Math.pow(1 - t, 4))))
      if (t < 1) raf = requestAnimationFrame(tick)
      else from.current = target
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration, skip])
  return <>{skip ? (Number.isNaN(target) ? value : target.toLocaleString()) : shown.toLocaleString()}</>
}

/** Re-renders every `ms` so relative times and clocks stay current. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

export function timeAgo(iso: string | number, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

export function LiveClock({ className }: { className?: string }) {
  const now = useNow(1000)
  return <time className={className} dateTime={new Date(now).toISOString()}>{new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
}

export function greeting(hour = new Date().getHours()) {
  return hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
}

/** Big greeting header with a live clock and date. */
export function HeroHeader({ name, subtitle, actions }: { name: string; subtitle?: string; actions?: ReactNode }) {
  const now = useNow(60_000)
  const first = name.split(' ')[0]
  return (
    <div className="reveal mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-slate-500">
          {new Date(now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })} · <LiveClock />
        </p>
        <h1 className="mt-1 text-4xl font-semibold tracking-tight text-navy-900 sm:text-5xl">
          {greeting(new Date(now).getHours())}, <span className="text-gradient">{first}</span>
        </h1>
        {subtitle && <p className="mt-2 text-base text-slate-600">{subtitle}</p>}
      </div>
      {actions}
    </div>
  )
}

/** Pulsing "Live" chip with how long ago the data was refreshed. */
export function LiveBadge({ updatedAt }: { updatedAt: number }) {
  const now = useNow(1000)
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-white/70 px-3 py-1 text-xs font-medium text-slate-600 ring-1 ring-black/5 backdrop-blur">
      <span className="live-dot size-2 rounded-full bg-emerald-500" aria-hidden="true" />
      Live · updated {timeAgo(updatedAt, now)}
    </span>
  )
}

/** Polls the API health endpoint so the header always shows whether the platform is reachable. */
export function LiveStatus() {
  const q = useQuery({ queryKey: ['live-health'], queryFn: fetchHealth, refetchInterval: 30_000, retry: false })
  const ok = q.data?.status === 'ok'
  const label = q.isPending ? 'Checking…' : ok ? 'All systems operational' : q.isError ? 'Unreachable' : 'Degraded'
  const color = q.isPending ? 'bg-slate-300' : ok ? 'bg-emerald-500' : q.isError ? 'bg-red-500' : 'bg-amber-500'
  return (
    <span role="status" className="hidden items-center gap-2 rounded-full bg-white/60 px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-black/5 lg:inline-flex">
      <span className={`size-2 rounded-full ${color} ${ok ? 'live-dot' : ''}`} aria-hidden="true" />
      {label}
    </span>
  )
}
