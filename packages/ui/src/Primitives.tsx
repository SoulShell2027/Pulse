import {
  useLayoutEffect,
  useEffect,
  useRef,
  useId,
  useState,
  type ReactNode,
  type CSSProperties,
} from 'react'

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
    <div
      className="segment switcher"
      aria-label={label}
      role="group"
      style={
        {
          '--position': options.findIndex(([v]) => v === value),
          '--items': options.length,
        } as CSSProperties
      }
    >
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
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            requestAnimationFrame(() =>
              wrap.current?.querySelector<HTMLButtonElement>('.menu button')?.focus(),
            )
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className={'menu glass ' + align}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            const items = Array.from(
              e.currentTarget.querySelectorAll('button:not(:disabled)'),
            ) as HTMLButtonElement[]
            const index = items.indexOf(document.activeElement as HTMLButtonElement)
            e.preventDefault()
            items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
          }}
          onClick={(e) => {
            if ((e.target as Element).closest('[data-dismiss]')) {
              setOpen(false)
              toggle.current?.focus({ preventScroll: true })
            }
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
  color = 'var(--blue)',
  children,
  close,
}: {
  title: string
  color?: string
  children: ReactNode
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const origin = useRef<HTMLElement | null>(null),
    leaving = useRef(false)
  function flight(d: HTMLDialogElement, reverse: boolean) {
    if (!d.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = origin.current
    d.getAnimations()
      .filter((a) => a.id === 'expand-detail')
      .forEach((a) => a.cancel())
    const b = d.getBoundingClientRect()
    const a = el?.isConnected ? el.getBoundingClientRect() : undefined
    const source = a && a.width && a.bottom > 0 && a.top < innerHeight ? a : undefined
    const start = source
      ? 'translate(' +
        (source.left + source.width / 2 - b.left - b.width / 2) +
        'px,' +
        (source.top + source.height / 2 - b.top - b.height / 2) +
        'px) scale(' +
        Math.min(0.92, Math.max(0.24, source.width / b.width)) +
        ',' +
        Math.min(0.85, Math.max(0.22, source.height / b.height)) +
        ')'
      : 'translateY(22px) scale(.94)'
    const frames = [
      { transform: start, opacity: 0 },
      { transform: 'none', opacity: 1 },
    ]
    return d.animate(reverse ? frames.reverse() : frames, {
      id: 'expand-detail',
      duration: reverse ? 245 : 425,
      easing: reverse ? 'cubic-bezier(.55,0,.74,.4)' : 'cubic-bezier(.18,.84,.23,1)',
      fill: 'backwards',
    })
  }
  function dismiss() {
    if (leaving.current) return
    leaving.current = true
    const d = dialog.current!
    d.classList.add('leaving')
    const anim = flight(d, true)
    if (!anim) {
      close()
      return
    }
    anim.onfinish = anim.oncancel = () => {
      if (dialog.current === d) close()
    }
  }
  useLayoutEffect(() => {
    const d = dialog.current!
    const trigger = document.activeElement as HTMLElement | null
    origin.current =
      trigger?.closest<HTMLElement>(
        '.mini-card,.resource,.history-card,.allocation,tr,.band button,.vitals button',
      ) ?? trigger
    d.showModal()
    const anim = flight(d, false)
    return () => {
      anim?.cancel()
      d.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      style={{ '--accent': color } as CSSProperties}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) dismiss()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button className="dismiss" onClick={dismiss} aria-label="关闭">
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
