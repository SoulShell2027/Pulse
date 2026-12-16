import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, X } from 'lucide-react'
import { observeScrollArea } from '@pulse/ui'

type HelpProps = { title: string; hint: string; label?: string; children: ReactNode }

// Use layout dimensions, not the animated scale, to align with the trigger.
function followTrigger(trigger: HTMLElement, panel: HTMLElement) {
  function place() {
    const rect = trigger.getBoundingClientRect()
    const mid = rect.left + rect.width / 2
    const edge = 12
    const gap = 7
    const left = Math.max(
      edge,
      Math.min(
        mid - panel.offsetWidth / 2,
        document.documentElement.clientWidth - panel.offsetWidth - edge,
      ),
    )
    const below = innerHeight - edge - rect.bottom - gap
    const above = rect.top - gap - edge
    const flip = below < panel.offsetHeight && above > below
    const top = flip ? rect.top - gap - panel.offsetHeight : rect.bottom + gap
    panel.style.setProperty('--help-left', left + 'px')
    panel.style.setProperty(
      '--help-top',
      Math.max(edge, Math.min(top, innerHeight - panel.offsetHeight - edge)) + 'px',
    )
    panel.style.setProperty('--help-origin', mid - left + 'px ' + (flip ? 'bottom' : 'top'))
  }
  place()
  const observer = new ResizeObserver(place)
  observer.observe(panel)
  observer.observe(trigger)
  window.addEventListener('resize', place)
  document.addEventListener('scroll', place, true)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', place)
    document.removeEventListener('scroll', place, true)
  }
}

function HelpPanel({
  trigger,
  close,
  title,
  children,
}: Pick<HelpProps, 'title' | 'children'> & {
  trigger: HTMLButtonElement
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  function dismiss() {
    if (leaving.current) return
    leaving.current = true
    const panel = ref.current!
    if (!panel.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return close()
    const motion = panel.animate(
      [{ opacity: 0, transform: getComputedStyle(panel).getPropertyValue('--help-exit') }],
      { duration: 135, easing: 'ease-in', fill: 'forwards' },
    )
    motion.onfinish = motion.oncancel = () => {
      if (panel === ref.current) close()
    }
  }
  useLayoutEffect(() => {
    const panel = ref.current!
    const area = body.current!
    panel.showModal()
    const untrack = followTrigger(trigger, panel)
    const disconnect = observeScrollArea(area)
    if (area.tabIndex === 0) area.focus({ preventScroll: true })
    return () => {
      untrack()
      disconnect()
      panel.close()
    }
  }, [trigger])
  return (
    <dialog
      ref={ref}
      className="help-panel glass"
      aria-label={title}
      onCancel={(event) => {
        // A parent dialog may own the trigger. Dismiss just this layer.
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) dismiss()
      }}
    >
      <div className="help-inner">
        <div className="help-heading">
          <CircleHelp size={18} aria-hidden />
          <h2>{title}</h2>
          <button type="button" className="dismiss" aria-label="关闭帮助" onClick={dismiss}>
            <X size={16} aria-hidden />
          </button>
        </div>
        <div ref={body} className="dialog-scroll" role="region" aria-label={title + '内容'}>
          <div className="dialog-content help-content">{children}</div>
        </div>
      </div>
    </dialog>
  )
}

export function Help({ title, hint, label, children }: HelpProps) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLSpanElement>(null)
  const timer = useRef(0)
  // Returning focus or the pointer from a dialog must not open another tooltip.
  const restored = useRef(false)
  const [state, show] = useState<'idle' | 'hint' | 'open'>('idle')
  const clear = () => window.clearTimeout(timer.current)
  useEffect(() => clear, [])
  function preview(delay: number) {
    if (restored.current || state !== 'idle') return
    clear()
    timer.current = window.setTimeout(() => {
      if (trigger.current?.matches(':hover, :focus-visible')) show('hint')
    }, delay)
  }
  function hideHint() {
    clear()
    if (state === 'idle') restored.current = false
    if (state !== 'hint') return
    timer.current = window.setTimeout(() => show((s) => (s === 'hint' ? 'idle' : s)), 140)
  }
  useLayoutEffect(() => {
    if (state !== 'hint') return
    const element = tip.current!
    // Native top layer also escapes the clipping of a scrolling parent dialog.
    element.showPopover?.()
    const untrack = followTrigger(trigger.current!, element)
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        // A hint can still be fading out as a different help button is activated.
        if (!document.querySelector('.help-panel[open]')) {
          event.preventDefault()
          event.stopPropagation()
        }
      }
      clear()
      show('idle')
    }
    document.addEventListener('keydown', dismiss, true)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    return () => {
      untrack()
      document.removeEventListener('keydown', dismiss, true)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
    }
  }, [state])
  const button = trigger.current
  return (
    <span className="inline-help">
      <button
        type="button"
        className="help-trigger"
        ref={trigger}
        aria-label={label ?? title + '说明'}
        aria-describedby={state === 'hint' ? id : undefined}
        aria-haspopup="dialog"
        aria-expanded={state === 'open'}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') preview(360)
        }}
        onPointerLeave={hideHint}
        onFocus={(e) => {
          if (state === 'idle' && e.currentTarget.matches(':focus-visible')) preview(120)
        }}
        onBlur={hideHint}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          clear()
          e.currentTarget.focus({ preventScroll: true })
          show('open')
        }}
      >
        <CircleHelp size={15} aria-hidden />
        {label}
      </button>
      {button &&
        state === 'hint' &&
        createPortal(
          <span
            id={id}
            ref={tip}
            popover="manual"
            role="tooltip"
            className="help-tip glass"
            onPointerEnter={clear}
            onPointerLeave={hideHint}
          >
            {hint}
          </span>,
          button.closest('dialog') ?? document.body,
        )}
      {button &&
        state === 'open' &&
        createPortal(
          <HelpPanel
            title={title}
            trigger={button}
            close={() => {
              clear()
              restored.current = true
              show('idle')
            }}
          >
            {children}
          </HelpPanel>,
          document.body,
        )}
    </span>
  )
}
