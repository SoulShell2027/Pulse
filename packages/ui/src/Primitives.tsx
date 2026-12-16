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
    menu = useRef<HTMLDivElement>(null),
    toggle = useRef<HTMLButtonElement>(null),
    id = useId()
  useLayoutEffect(() => {
    if (!open) return
    const anchor = wrap.current!,
      list = menu.current!
    // The page reserves its sticky toolbar and mobile navigation in scroll-padding.
    function place() {
      const bounds = anchor.getBoundingClientRect()
      const style = getComputedStyle(document.documentElement)
      const top = parseFloat(style.scrollPaddingTop) || 0
      const bottom = parseFloat(style.scrollPaddingBottom) || 0
      const below = innerHeight - bottom - bounds.bottom - 10
      const above = bounds.top - top - 10
      const up = below < list.scrollHeight && above > below
      list.toggleAttribute('data-up', up)
      list.style.setProperty('--menu-room', Math.max(0, Math.floor(up ? above : below)) + 'px')
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, { passive: true })
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place)
    }
  }, [open])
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
          ref={menu}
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
// Keep the content aligned to the title with either classic or overlay scrollbars.
export function observeScrollArea(area: HTMLDivElement) {
  let timer = 0
  function edges() {
    const range = area.scrollHeight - area.clientHeight
    area.toggleAttribute('data-above', area.scrollTop > 1)
    area.toggleAttribute('data-below', area.scrollTop < range - 1)
  }
  function measure() {
    area.style.setProperty('--gutter', area.offsetWidth - area.clientWidth + 'px')
    area.tabIndex = area.scrollHeight > area.clientHeight ? 0 : -1
    edges()
  }
  function onScroll() {
    edges()
    area.toggleAttribute('data-scrolling', true)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => area.removeAttribute('data-scrolling'), 860)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(area)
  observer.observe(area.firstElementChild!)
  area.addEventListener('scroll', onScroll, { passive: true })
  measure()
  return () => {
    observer.disconnect()
    window.clearTimeout(timer)
    area.removeEventListener('scroll', onScroll)
  }
}

export function Dialog({
  title,
  color = 'var(--blue)',
  children,
  close,
  busy = false,
  toolbar,
  scrollKey,
}: {
  title: string
  color?: string
  children: ReactNode | ((dismiss: () => void) => ReactNode)
  close: () => void
  busy?: boolean
  toolbar?: ReactNode
  scrollKey?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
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
        '.mini-card,.resource,.history-card,.allocation,tr,.band button,.vitals button,[data-detail-origin]',
      ) ?? trigger
    d.showModal()
    const area = viewport.current!
    const disconnect = observeScrollArea(area)
    // Let Page Up/Down work immediately while preserving the close button for short dialogs.
    if (area.tabIndex === 0) area.focus({ preventScroll: true })
    const anim = flight(d, false)
    return () => {
      disconnect()
      anim?.cancel()
      d.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (scrollKey != null) viewport.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [scrollKey])
  return (
    <dialog
      ref={dialog}
      style={{ '--accent': color } as CSSProperties}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!busy) dismiss()
      }}
      onClick={(e) => {
        if (!busy && e.target === dialog.current) dismiss()
      }}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button className="dismiss" disabled={busy} onClick={dismiss} aria-label="关闭">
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
        {toolbar}
        <div className="dialog-scroll" ref={viewport} role="region" aria-label={title + '内容'}>
          <div className="dialog-content">
            {typeof children === 'function' ? children(dismiss) : children}
          </div>
        </div>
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
