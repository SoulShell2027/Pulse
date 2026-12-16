import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'

type Datum = { t: number; y?: number }
type Props = {
  // Synchronized views must point to the same source sample, including gaps.
  linked?: { time: number | null; owner: string; set: (owner: string, time: number | null) => void }
  data: Datum[]
  start: number
  end: number
  step: number
  aggregateLabel?: string
  color: string
  mini?: boolean
  title?: string
  unit?: string
  minScale?: number
  cap?: number
  fixed?: boolean
  fitValues?: boolean
  breakOnMissing?: boolean
  annotate?: boolean
  peak?: { t: number; y: number }
  format: (v: number) => string
}
const clockTime = (t: number, seconds = false) =>
  new Date(t).toLocaleTimeString('zh-CN', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  })
function nice(n: number) {
  if (n <= 0) return 1
  const step = n / 4,
    order = 10 ** Math.floor(Math.log10(step))
  const unit = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((x) => x * order >= step) ?? 10
  return 4 * unit * order
}
function tick(x: number) {
  return Number(x.toPrecision(4)).toString()
}
type XY = { t: number; y: number; x: number; top: number }
function stroke(points: XY[]) {
  // A bounded cubic connector with horizontal tangents at extrema. Do not overshoot data.
  return points
    .map(({ x, top }, i) => {
      if (!i) return 'M' + x + ',' + top
      const prev = points[i - 1],
        d = (x - prev.x) * 0.34
      return 'C' + (prev.x + d) + ',' + prev.top + ' ' + (x - d) + ',' + top + ' ' + x + ',' + top
    })
    .join(' ')
}
export function Chart({
  linked,
  data,
  start,
  end,
  step,
  aggregateLabel = '均值',
  color,
  mini = false,
  title = '',
  unit = '',
  minScale = 1,
  cap,
  fixed = false,
  fitValues = false,
  breakOnMissing = false,
  annotate = false,
  peak,
  format,
}: Props) {
  const long = end - start >= 86400000
  const calendar = (t: number) =>
    new Date(t).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
  const clock = (t: number, seconds = false) => (long ? calendar(t) + ' ' : '') + clockTime(t, seconds)
  const ref = useRef<HTMLDivElement>(null),
    id = 'chart' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [dim, resize] = useState({ w: mini ? 220 : 640, h: mini ? 52 : 180, font: 12 })
  const [local, setLocal] = useState<number | null>(null)
  const cursor = linked ? linked.time : local
  const owner = !linked || linked.owner === id
  const hover = (time: number | null) => {
    if (linked) linked.set(id, time)
    else setLocal(time)
  }
  const [pinned, pin] = useState(false)
  const reset = () => {
    hover(null)
    pin(false)
  }
  useEffect(() => {
    if (!owner) pin(false)
  }, [owner])
  useEffect(() => {
    if (!pinned) return
    function outside(e: Event) {
      if (!ref.current?.contains(e.target as Node)) reset()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [pinned, linked?.set])
  useEffect(() => {
    const o = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const label = entry.target.querySelector('text')
      const font = label ? parseFloat(getComputedStyle(label).fontSize) : 12
      if (width > 0 && height > 0) resize({ w: Math.round(width), h: Math.round(height), font })
    })
    if (ref.current) o.observe(ref.current)
    return () => o.disconnect()
  }, [])
  const { w, h, font } = dim
  const right = mini ? 1 : Math.round(font * (unit === '%' ? 3.7 : 4.3)),
    left = mini ? 1 : 5,
    width = Math.max(1, w - right - left),
    base = h - (mini ? 3 : font * 2.4),
    // Reserve the space above the curve for the peak label even at full load.
    top = mini ? 3 : annotate ? 2 * font + 14 : font
  const view = useMemo(() => {
    const afterGap = new Set<number>()
    const samples = data.filter((p, i): p is { t: number; y: number } => {
      if (p.y == null || !Number.isFinite(p.y)) return false
      if (breakOnMissing && i && !Number.isFinite(data[i - 1].y)) afterGap.add(p.t)
      return true
    })
    const ys = samples.map((d) => d.y),
      mx = Math.max(peak?.y ?? (fitValues ? (ys[0] ?? 0) : 0), ...ys),
      mn = Math.min(mx, ...ys)
    let bottom = 0,
      limit = Math.min(cap || Infinity, Math.max(minScale, nice(mx * 1.06)))
    if (fitValues) {
      // Sensor channels can be signed and small changes are often meaningful.
      const span = nice(Math.max(minScale, (mx - mn) * 1.35))
      bottom = Math.round((mn + mx - span) / 2 / (span / 4)) * (span / 4)
      if (mn >= 0) bottom = Math.max(0, bottom)
      limit = bottom + span
    } else if (mini) {
      const pad = Math.max((mx - mn) * 0.18, mx * 0.012, minScale * 0.075)
      bottom = Math.max(0, mn - pad * 1.75)
      limit = Math.max(bottom + pad * 3, mx + pad)
    } else if (fixed && cap) {
      limit = cap
    } else if (cap && mn > 5) {
      const span = Math.min(cap, Math.max(minScale, nice((mx - mn) * 1.25)))
      bottom = Math.max(0, Math.min(cap - span, Math.floor((mn + mx - span) / 2)))
      limit = Math.min(cap, Math.max(bottom + span, mx))
    }
    const xAt = (t: number) => left + (width * (t - start)) / Math.max(1, end - start)
    const pos = (v: number) => top + (base - top) * (1 - (v - bottom) / Math.max(1e-9, limit - bottom))
    const pts = samples.map((d) => ({ ...d, x: +xAt(d.t).toFixed(2), top: +pos(d.y).toFixed(2) }))
    const paths: XY[][] = []
    let gap: { start: number; end: number; x: number; width: number } | undefined
    let last = -1
    for (const p of pts) {
      if (last === -1 || p.t - last > step * 2.3 || afterGap.has(p.t)) {
        paths.push([])
        if (last !== -1 && (!gap || p.t - last > gap.end - gap.start)) {
          gap = { start: last, end: p.t, x: xAt(last), width: p.x - xAt(last) }
        }
      }
      paths[paths.length - 1].push(p)
      last = p.t
    }
    return {
      pts,
      limit,
      bottom,
      gap,
      high: peak ? { x: xAt(peak.t), top: pos(peak.y) } : undefined,
      paths: paths.map((arr) => {
        const first = arr[0],
          last = arr[arr.length - 1],
          line = stroke(arr)
        return {
          line,
          fill: line + ' L' + last.x + ',' + base + ' L' + first.x + ',' + base + ' Z',
          single: arr.length === 1 ? first : null,
        }
      }),
    }
  }, [
    data,
    start,
    end,
    mini,
    step,
    width,
    base,
    left,
    top,
    minScale,
    cap,
    fixed,
    fitValues,
    breakOnMissing,
    peak?.t,
    peak?.y,
  ])
  const { pts, paths, limit, bottom, gap, high } = view,
    last = pts.at(-1),
    showLatest = !breakOnMissing || last?.t === data.at(-1)?.t
  // Anchor the scrubber to a sample time, even as the live window moves.
  const index =
    cursor == null
      ? pts.length - 1
      : pts.reduce(
          (best, p, i) => (Math.abs(p.t - cursor) < Math.abs(pts[best].t - cursor) ? i : best),
          0,
        )
  const selected =
    cursor != null &&
    pts.length &&
    cursor >= pts[0].t &&
    cursor <= end &&
    (!linked || pts[index].t === cursor)
      ? pts[index]
      : undefined
  const active = selected ?? last
  const interactive = !mini && !!last
  const describe = (p: XY) =>
    clock(p.t, true) + '，' + format(p.y) + ' ' + unit + (step > 2000 ? '，区间' + aggregateLabel : '')
  function scrub(e: PointerEvent<HTMLDivElement>) {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    hover(pts.reduce((best, p) => (Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best)).t)
  }
  const count = Math.max(2, Math.min(w < 370 ? 3 : w < 530 ? 4 : 6, Math.floor(width / (font * 6))))
  // Keep date labels distinct while the first few days accumulate.
  const ticks = long ? Math.min(count, Math.floor((end - start) / 86400000) + 1) : count
  const times = Array.from({ length: ticks }, (_, i) => i / (ticks - 1))
  const lines = Array.from({ length: 5 }, (_, i) => i / 4)
  const showSecs = end - start < (ticks - 1) * 59000
  return (
    <div
      ref={ref}
      className={mini ? 'plot mini' : 'plot'}
      style={{ '--accent': color } as CSSProperties}
      aria-hidden={mini ? true : undefined}
      role={mini ? undefined : interactive ? 'slider' : 'img'}
      tabIndex={interactive ? 0 : undefined}
      aria-label={
        mini
          ? undefined
          : title +
            (last ? '，用方向键查看采样' : '，尚无数据') +
            (peak ? '，峰值 ' + format(peak.y) + unit + '，' + clock(peak.t, true) : '') +
            (annotate && gap
              ? '，' + clock(gap.start, true) + ' 至 ' + clock(gap.end, true) + ' 采样中断'
              : '')
      }
      aria-valuemin={interactive ? 1 : undefined}
      aria-valuemax={interactive ? pts.length : undefined}
      aria-valuenow={interactive ? (selected ? index + 1 : pts.length) : undefined}
      aria-valuetext={interactive && active ? describe(active) : undefined}
      onKeyDown={
        !interactive
          ? undefined
          : (e) => {
              const current = selected ? index : pts.length - 1
              if (e.key === 'Escape') {
                if (selected) {
                  e.preventDefault()
                  reset()
                }
                return
              }
              const move: Record<string, number> = {
                Home: 0,
                End: pts.length - 1,
                ArrowRight: current + 1,
                ArrowLeft: current - 1,
                ArrowUp: current + 1,
                ArrowDown: current - 1,
                PageUp: current + 10,
                PageDown: current - 10,
              }
              if (!Object.hasOwn(move, e.key)) return
              e.preventDefault()
              pin(true)
              hover(pts[Math.max(0, Math.min(pts.length - 1, move[e.key]))].t)
            }
      }
      onBlur={reset}
      onPointerMove={
        !interactive
          ? undefined
          : (e) => {
              if (!pinned || e.buttons) scrub(e)
            }
      }
      onPointerLeave={() => {
        if (!pinned && owner) hover(null)
      }}
      onPointerCancel={reset}
      onPointerDown={
        !interactive
          ? undefined
          : (e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              pin(e.pointerType !== 'mouse')
              scrub(e)
            }
      }
    >
      <svg
        width="100%"
        height="100%"
        viewBox={'0 0 ' + w + ' ' + h}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={id} x1="0" y1={top} x2="0" y2={base} gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor={color} stopOpacity={mini ? '.27' : '.26'} />
            <stop offset="1" stopColor={color} stopOpacity=".018" />
          </linearGradient>
        </defs>
        {!mini &&
          lines.map((f) => (
            <g key={f}>
              <line
                x1={left}
                x2={w - right}
                y1={top + f * (base - top)}
                y2={top + f * (base - top)}
                stroke="var(--grid)"
                strokeDasharray={f === 1 ? '' : '3 4'}
              />
              <text textAnchor="end" x={w} y={top + f * (base - top) + font / 3}>
                {tick(bottom + (1 - f) * (limit - bottom))}
                {unit === '%' ? '%' : ''}
              </text>
            </g>
          ))}
        {!mini &&
          times.map((f) => (
            <text
              key={f}
              x={left + width * f}
              y={h - 3}
              textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}
            >
              {end - start >= (ticks - 1) * 86400000
                ? calendar(start + (end - start) * f)
                : clockTime(start + (end - start) * f, showSecs)}
            </text>
          ))}
        {annotate && gap && (
          <g>
            <rect
              x={gap.x}
              y={top}
              width={gap.width}
              height={base - top}
              rx={4}
              fill="var(--muted)"
              opacity={0.08}
            />
            {gap.width > 80 && (
              <text x={gap.x + gap.width / 2} y={(top + base) / 2} textAnchor="middle">
                采样中断
              </text>
            )}
          </g>
        )}
        {paths.map((d, i) => (
          <g key={i}>
            <path className="chart-water" d={d.fill} fill={'url(#' + id + ')'} />
            <path
              className="chart-line"
              pathLength="100"
              d={d.line}
              fill="none"
              stroke={color}
              strokeWidth={mini ? 1.9 : 2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {showLatest && !d.single && i === paths.length - 1 && !selected && (
              <path
                className="chart-current"
                d={d.line}
                pathLength="100"
                strokeLinecap="round"
                fill="none"
                stroke="currentColor"
                strokeWidth={mini ? 2.2 : 3}
              />
            )}
            {d.single && <circle cx={d.single.x} cy={d.single.top} r={2.5} fill={color} />}
          </g>
        ))}
        {showLatest && last && !paths.at(-1)?.single && !selected && (
          <path
            className="chart-tip"
            key={last.t}
            pathLength="1"
            strokeLinecap="round"
            d={stroke(pts.slice(-2))}
            fill="none"
            stroke={color}
            strokeWidth={mini ? 2.2 : 3.1}
          />
        )}
        {showLatest && last && cursor == null && !mini && (
          <g>
            <circle
              className="live-echo"
              key={last.t}
              cx={last.x}
              cy={last.top}
              r="8"
              fill={color}
              opacity=".16"
            />
            <circle
              cx={last.x}
              cy={last.top}
              r="4.6"
              stroke="var(--panel)"
              strokeWidth="2"
              fill={color}
            />
          </g>
        )}
        {peak && high && !selected && (
          <g>
            <line x1={high.x} x2={high.x} y1={high.top} y2={high.top - 14} stroke={color} />
            <circle
              key={peak.t}
              className="peak-flare"
              cx={high.x}
              cy={high.top}
              r="8"
              fill={color}
              opacity="0"
            />
            <circle cx={high.x} cy={high.top} r="4" fill="var(--panel)" stroke={color} strokeWidth={2} />
          </g>
        )}
        {selected && (
          <g>
            <line
              className="scrub-line"
              x1={selected.x}
              x2={selected.x}
              y1={top}
              y2={base}
              stroke={color}
              opacity=".5"
              strokeDasharray="3 3"
            />
            <circle
              cx={selected.x}
              cy={selected.top}
              fill={color}
              r="5"
              stroke="var(--panel)"
              strokeWidth="2"
            />
          </g>
        )}
      </svg>
      {peak && high && !selected && (
        <span
          aria-hidden
          className="peak"
          style={{
            left: Math.max(0, Math.min(left + width - 1, high.x)),
            top: Math.max(0, high.top - (14 + font * 2)),
            transform: 'translateX(-' + (100 * (high.x - left)) / width + '%)',
          }}
        >
          峰值 {format(peak.y)}
          {unit}
          {width > font * 35 && <span> · {clock(peak.t, true)}</span>}
        </span>
      )}
      {!mini && !last && <div className="plot-empty">暂无采样数据</div>}
      {selected && owner && (
        <div
          className="tooltip"
          style={{
            left: Math.max(
              0,
              Math.min(w - 134, selected.x > w * 0.56 ? selected.x - 144 : selected.x + 12),
            ),
            top: 2,
          }}
        >
          <small>
            {clock(selected.t, true)}
            {step > 2000 ? ' ' + aggregateLabel : ''}
          </small>
          <strong>
            {format(selected.y!)} {unit}
          </strong>
        </div>
      )}
    </div>
  )
}
