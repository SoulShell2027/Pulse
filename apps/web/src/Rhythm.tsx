import { createContext, useEffect, useLayoutEffect, useState } from 'react'
import { intensity } from './scene/edition'
import type { Page } from './model'

export const Rhythm = createContext({ rate: 1, heat: 0, rest: false, energy: 0 })
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const motion = () => !matchMedia('(prefers-reduced-motion: reduce)').matches

// Decay only the visual envelope. Readouts and fan speed always use the newest sample.
export function useRhythm(
  page: Page,
  utilization: number | undefined,
  temp: number | undefined,
  rest: boolean,
  sample?: number,
  gpu?: number,
) {
  const load = clamp((utilization ?? 0) / 100)
  const heat = clamp(((temp ?? 0) - 70) / 16)
  const [tail, setTail] = useState({ gpu, value: load })
  useEffect(() => {
    if (!rest)
      setTail((prev) => ({ gpu, value: prev.gpu === gpu ? Math.max(load, prev.value * 0.64) : load }))
  }, [sample, load, rest, gpu])
  const energy = tail.gpu === gpu ? Math.max(tail.value, load) : load
  const rate = intensity * (0.95 + 1.45 * energy)
  useLayoutEffect(() => {
    const html = document.documentElement
    html.dataset.rest = String(rest)
    html.dataset.page = page
    html.style.setProperty('--thermal', heat.toFixed(2))
    html.style.setProperty('--effort', energy.toFixed(2))
    // Playback rate changes preserve the phase of a breath, even on spiky samples.
    function pace(a: Animation) {
      if ('animationName' in a && String(a.animationName).startsWith('flow-') && a.playbackRate !== rate)
        a.updatePlaybackRate(rate)
    }
    const born = (e: AnimationEvent) => {
      if (e.animationName.startsWith('flow-') && e.target instanceof Element)
        e.target.getAnimations().forEach(pace)
    }
    document.getAnimations().forEach(pace)
    document.addEventListener('animationstart', born)
    return () => document.removeEventListener('animationstart', born)
  }, [rest, rate, heat, page, energy])
  useEffect(() => {
    const html = document.documentElement
    const tab = () => {
      html.toggleAttribute('data-asleep', document.hidden)
    }
    tab()
    const watch = new IntersectionObserver(
      (entries) =>
        entries.forEach(({ target, isIntersecting }) => {
          target.toggleAttribute('data-offscreen', !isIntersecting)
        }),
      { rootMargin: '35px' },
    )
    const targets = '.panel,.stage,tbody tr'
    function track(n: Element, add: boolean) {
      const toggle = (el: Element) => (add ? watch.observe(el) : watch.unobserve(el))
      if (n.matches(targets)) toggle(n)
      if (n.matches('.content,.panel,tbody')) n.querySelectorAll(targets).forEach(toggle)
    }
    document.querySelectorAll(targets).forEach((el) => watch.observe(el))
    const changes = new MutationObserver((entries) =>
      entries.forEach((e) => {
        for (const n of e.removedNodes) if (n instanceof Element) track(n, false)
        for (const n of e.addedNodes) if (n instanceof Element) track(n, true)
      }),
    )
    changes.observe(document.querySelector('main')!, { childList: true, subtree: true })
    document.addEventListener('visibilitychange', tab)
    let focus: HTMLElement | null = null
    function clear() {
      focus?.removeAttribute('data-lit')
      focus?.style.removeProperty('--pitch')
      focus?.style.removeProperty('--bank')
      focus = null
    }
    function pointer(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return
      const el = e.target.closest<HTMLElement>('.panel:not(.processes),.resource,.dialog-body')
      if (el !== focus) {
        clear()
        focus = el
      }
      if (!el || !motion()) return
      const box = el.getBoundingClientRect()
      const x = (e.clientX - box.left) / box.width,
        y = (e.clientY - box.top) / box.height
      el.style.setProperty('--px', (x * 100).toFixed(1) + '%')
      el.style.setProperty('--py', (y * 100).toFixed(1) + '%')
      el.style.setProperty('--pitch', ((0.5 - y) * 3).toFixed(2) + 'deg')
      el.style.setProperty('--bank', ((x - 0.5) * 3.2).toFixed(2) + 'deg')
      el.setAttribute('data-lit', '')
    }
    document.addEventListener('pointermove', pointer, { passive: true })
    html.addEventListener('pointerleave', clear)
    return () => {
      watch.disconnect()
      changes.disconnect()
      document.removeEventListener('pointermove', pointer)
      html.removeEventListener('pointerleave', clear)
      document.removeEventListener('visibilitychange', tab)
    }
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    const mark = document.querySelector<HTMLElement>('.pulse-mark')!
    const hero = document.querySelector<HTMLElement>('.stage')
    let raf = 0
    let dock = page !== 'overview'
    root.toggleAttribute('data-docked', dock)
    if (!hero) return
    function scroll() {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const b = hero!.getBoundingClientRect()
        const next = b.top + b.height * 0.53 < 100
        if (dock === next || hero!.classList.contains('is-expanded')) return
        dock = next
        root.toggleAttribute('data-docked', dock)
        if (!motion() || root.dataset.rest === 'true' || b.bottom < -100 || b.top > 100) return
        const m = mark.getBoundingClientRect()
        const from = {
          transform:
            'translate(' +
            (b.left + b.width / 2 - 13) +
            'px,' +
            (Math.max(96, b.top + b.height * 0.5) - 13) +
            'px) scale(2.4)',
          opacity: 0,
        }
        const to = {
          transform:
            'translate(' +
            (m.left + m.width / 2 - 13) +
            'px,' +
            (m.top + m.height / 2 - 13) +
            'px) scale(.62)',
          opacity: 0,
        }
        const spark = document.createElement('i')
        spark.className = 'handoff'
        spark.ariaHidden = 'true'
        document.body.append(spark)
        const flight = spark.animate([from, { opacity: 0.95, offset: 0.55 }, to], {
          direction: dock ? 'normal' : 'reverse',
          duration: 620,
          easing: 'cubic-bezier(.28,.58,.22,1)',
        })
        flight.onfinish = flight.oncancel = () => spark.remove()
      })
    }
    scroll()
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('resize', scroll)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('resize', scroll)
    }
  }, [page, !!sample])
  return { rate, heat, rest, energy }
}

export function Mark() {
  return (
    <span className="pulse-mark" aria-hidden="true">
      <i />
      <b />
      <svg viewBox="0 0 36 36" fill="none">
        <path
          d="M2 19H9L14 7L21 28L25 15L28 19H34"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          className="signal-runner"
          pathLength="100"
          d="M2 19H9L14 7L21 28L25 15L28 19H34"
          stroke="white"
          strokeWidth="2.7"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}
