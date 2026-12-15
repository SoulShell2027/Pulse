import { useEffect, useRef, useId, useState, type ReactNode, type CSSProperties } from 'react'

export function Segment<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (next: T) => void
  label: string
}) {
  return (
    <div className="segment" aria-label={label} role="group">
      {options.map(([v, t]) => (
        <button key={v} onClick={() => onChange(v)} aria-pressed={v === value}>
          {t}
        </button>
      ))}
    </div>
  )
}
export function Popover({
  trigger,
  label,
  children,
  align = 'right',
  className = '',
}: {
  trigger: ReactNode
  label: string
  children: ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  const [open, setOpen] = useState(false),
    wrap = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null),
    id = useId()
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div className="pop" ref={wrap}>
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        ref={toggle}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className={'menu ' + align}
          onClick={(e) => {
            if ((e.target as Element).closest('[data-dismiss]')) setOpen(false)
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
export function Dialog({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button className="dismiss" onClick={close} aria-label="关闭">
            <svg width="14" height="14" viewBox="0 0 16 16">
              <path
                d="M2 2l12 12M14 2L2 14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Glyph({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="glyph" style={{ '--accent': color } as CSSProperties}>
      {children}
    </span>
  )
}
export function Gauge({ value, color }: { value: number; color: string }) {
  return (
    <div className="gauge" aria-hidden="true">
      <div style={{ width: Math.min(100, Math.max(0, value)) + '%', background: color }} />
    </div>
  )
}
