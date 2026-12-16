import { useContext, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Rhythm } from './Rhythm'
import { draw } from './wave'
import { Rolling } from './Rolling'
import {
  memory,
  percent,
  value,
  metrics,
  time,
  sampleTime,
  type Proc,
  type Data,
  type GPU,
  type Metric,
} from './model'

// This is an ambient illustration. The diagrams below it plot the actual measurements.
function Current() {
  const ref = useRef<HTMLCanvasElement>(null)
  const rhythm = useContext(Rhythm)
  const current = useRef(rhythm)
  const invalidate = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    current.current = rhythm
    invalidate.current()
  }, [rhythm])
  useLayoutEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')
    if (!ctx) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false,
      raf = 0,
      previous = 0,
      phase = 0,
      lit = 0,
      speed = current.current.rate
    function request() {
      if (visible && !document.hidden && !raf) raf = requestAnimationFrame(frame)
    }
    function frame(now: number) {
      raf = 0
      if (!visible || document.hidden) return
      const { rest, rate, heat } = current.current
      const still = reduced.matches || rest
      const elapsed = now - previous
      if (!still && elapsed < 40) {
        request()
        return
      }
      previous = now
      const dt = Math.min(elapsed, 80) * 0.001
      const mix = still ? 1 : 1 - Math.exp(-dt * 1.6)
      speed += (rate - speed) * mix
      lit += (heat - lit) * mix
      if (!still) phase += dt * speed
      const c = ctx!
      c.clearRect(0, 0, canvas.width, canvas.height)
      c.save()
      c.translate(canvas.width / 2, canvas.height / 2)
      const scale = Math.min(canvas.width / 300, canvas.height / 136)
      c.scale(scale, scale)
      draw(c, phase, lit, document.documentElement.dataset.theme === 'light')
      c.restore()
      if (!still) request()
    }
    invalidate.current = request
    const size = new ResizeObserver(() => {
      const ratio = Math.min(window.devicePixelRatio, 2)
      canvas.width = canvas.clientWidth * ratio
      canvas.height = canvas.clientHeight * ratio
      request()
    })
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      request()
    })
    const theme = new MutationObserver(request)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    size.observe(canvas)
    view.observe(canvas)
    reduced.addEventListener('change', request)
    document.addEventListener('visibilitychange', request)
    return () => {
      size.disconnect()
      view.disconnect()
      theme.disconnect()
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', request)
      reduced.removeEventListener('change', request)
    }
  }, [])
  return <canvas ref={ref} className="current" aria-hidden="true" />
}

export function Band({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="panel band">
      <Current />
      {children}
    </section>
  )
}

export function ProcessBand({ list, pick }: { list: Proc[]; pick: (p: Proc) => void }) {
  const peak = (key: 'memory' | 'gpu') =>
    list.reduce<Proc | undefined>(
      (lead, row) => ((row[key] ?? -1) > (lead?.[key] ?? -1) ? row : lead),
      undefined,
    )
  return (
    <Band label="进程概况">
      <div className="band-count">
        <span>活跃进程</span>
        <strong>
          <Rolling text={String(list.length)} />
        </strong>
      </div>
      {(['gpu', 'memory'] as const).map((k) => {
        const p = peak(k)
        return (
          <button key={k} disabled={!p} onClick={() => p && pick(p)} title={p?.name}>
            <span>{k === 'gpu' ? '最高引擎利用率' : '最高专用显存'}</span>
            <strong>
              <Rolling text={p ? (k === 'gpu' ? percent(p.gpu) : memory(p.memory)) : '—'} />
            </strong>
            <small>{p?.name ?? '暂无读数'}</small>
          </button>
        )
      })}
    </Band>
  )
}

export function HistoryBand({
  data,
  gpu,
  at,
  detail,
}: {
  data: Data
  gpu?: GPU
  at: number | null
  detail: (k: Metric) => void
}) {
  const point = at != null ? data.history.points.find((p) => p.t === at) : undefined
  const items: Metric[] = gpu ? ['gpu', 'power', 'temp'] : ['cpu', 'ram', 'rx']
  return (
    <Band label="同步读数">
      <div className="band-count">
        <span>
          {point
            ? (data.history.step > 2000 ? '区间均值' : '回看采样') +
              (data.history.sourceStep > 2000 ? ' · ' + sampleTime(point.t, data).split(' ')[0] : '')
            : '最近采样'}
        </span>
        <strong>
          <Rolling text={time(point?.t ?? data.live.time)} />
        </strong>
      </div>
      {items.map((k) => {
        const m = metrics[k],
          n = point ? point.v[k] : (gpu?.values[k] ?? data.live.system.values[k])
        return (
          <button key={k} onClick={() => detail(k)}>
            <span>{m.title}</span>
            <strong>
              <Rolling text={value(k, n, !!point && data.history.step > 2000)} />
              {n != null && <em>{m.unit}</em>}
            </strong>
          </button>
        )
      })}
    </Band>
  )
}
