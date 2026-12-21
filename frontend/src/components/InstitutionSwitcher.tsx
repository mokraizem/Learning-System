import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Membership } from '../lib/api'
import { roleLabel } from '../lib/api'
import { useAuth } from '../lib/auth'

/** A glass pop-over list in place of the browser's own dropdown, so it matches the rest of the site. */
export function InstitutionSwitcher({ memberships, currentId }: { memberships: Membership[]; currentId?: string }) {
  const navigate = useNavigate()
  const { refresh } = useAuth()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const listId = useId()
  const current = memberships.find((m) => m.institutionId === currentId)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  const toggle = () => {
    if (!open) void refresh() // pick up institutions added since sign-in
    setActive(Math.max(0, memberships.findIndex((m) => m.institutionId === currentId)))
    setOpen((o) => !o)
  }
  const choose = (m: Membership) => {
    setOpen(false)
    if (m.institutionId !== currentId) navigate(`/i/${m.institutionId}`)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return }
    if (!open) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); toggle() } return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(memberships.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter' && memberships[active]) { e.preventDefault(); choose(memberships[active]!) }
  }

  return (
    <div ref={root} className="relative w-72 max-w-[45vw]" onKeyDown={onKey}>
      <button
        type="button"
        id="institution-switcher"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`Institution: ${current?.name ?? 'none selected'}. Change institution`}
        onClick={toggle}
        className="group flex w-full items-center gap-2.5 rounded-full bg-white/60 py-1.5 pl-2 pr-3 text-left ring-1 ring-inset ring-black/5 backdrop-blur transition duration-300 hover:bg-white/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
      >
        <span className="btn-primary grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold text-white" aria-hidden="true">{(current?.name ?? '?').charAt(0).toUpperCase()}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-slate-900">{current?.name ?? 'Switch institution…'}</span>
          {current && <span className="block truncate text-[11px] leading-tight text-slate-500">{roleLabel[current.role]}</span>}
        </span>
        <svg className={`size-4 shrink-0 text-slate-500 transition-transform duration-300 ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m5 8 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>

      {open && (
        <ul id={listId} role="listbox" aria-label="Your institutions" className="reveal absolute left-0 top-full z-40 mt-2 max-h-80 w-full min-w-80 overflow-auto rounded-3xl bg-white/95 p-1.5 shadow-2xl ring-1 ring-black/5 backdrop-blur-2xl backdrop-saturate-150">
          {memberships.map((m, i) => {
            const selected = m.institutionId === currentId
            return (
              <li key={m.institutionId} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(m)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition ${i === active ? 'bg-primary-50' : ''}`}
                >
                  <span className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold ${selected ? 'btn-primary text-white' : 'bg-black/5 text-slate-600'}`} aria-hidden="true">{m.name.charAt(0).toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selected ? 'font-semibold text-primary-700' : 'font-medium text-slate-900'}`}>{m.name}</span>
                    <span className="block truncate text-xs text-slate-500">{roleLabel[m.role]}{m.institutionStatus === 'suspended' ? ' · suspended' : ''}</span>
                  </span>
                  {selected && <svg className="size-4 shrink-0 text-primary-600" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
