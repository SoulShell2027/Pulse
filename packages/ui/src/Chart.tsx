import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'

type Datum = { t: number; y?: number }
type Props = {
  data: Datum[]
  start: number
  end: number
  step: number
  color: string
  mini?: boolean
  title?: string
  unit?: string
  minScale?: number
  cap?: number
  format: (v: number) => string
}
const clock = (t: number, seconds = false) =>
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
type XY = Datum & { x: number; top: number }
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
  data,
  start,
  end,
  step,
  color,
  mini = false,
  title = '',
  unit = '',
  minScale = 1,
  cap,
  format,
}: Props) {
  const ref = useRef<HTMLDivElement>(null),
    id = 'chart' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [dim, resize] = useState({ w: mini ? 220 : 640, h: mini ? 52 : 180 })
  const [cursor, hover] = useState<number | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) resize({ w: Math.round(width), h: Math.round(height) })
    })
    if (ref.current) o.observe(ref.current)
    return () => o.disconnect()
  }, [])
  const { w, h } = dim
  const right = mini ? 1 : unit === '%' ? 40 : 47,
    left = mini ? 1 : 5,
    width = Math.max(1, w - right - left),
    base = h - (mini ? 1 : 28),
    top = mini ? 5 : 10
  const view = useMemo(() => {
    const samples = data.filter((p): p is { t: number; y: number } => p.y != null && Number.isFinite(p.y))
    const ys = samples.map((d) => d.y),
      mx = Math.max(0, ...ys),
      mn = Math.min(mx, ...ys)
    let bottom = 0,
      limit = Math.min(cap || Infinity, Math.max(minScale, nice(mx * 1.06)))
    if (mini) {
      const pad = Math.max((mx - mn) * 0.23, mx * 0.008, minScale * 0.035)
      bottom = Math.max(0, mn - pad * 1.75)
      limit = Math.max(bottom + pad * 3, mx + pad)
    }
    const xAt = (t: number) => left + (width * (t - start)) / Math.max(1, end - start)
    const pos = (v: number) => top + (base - top) * (1 - (v - bottom) / Math.max(1e-9, limit - bottom))
    const pts = samples.map((d) => ({ ...d, x: +xAt(d.t).toFixed(2), top: +pos(d.y).toFixed(2) }))
    const paths: XY[][] = []
    let last = -1
    for (const p of pts) {
      if (last === -1 || p.t - last > step * 2.3) paths.push([])
      paths[paths.length - 1].push(p)
      last = p.t
    }
    return {
      pts,
      limit,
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
  }, [data, start, end, mini, step, width, base, left, top, minScale, cap])
  const { pts, paths, limit } = view,
    last = pts.at(-1)
  const selected =
    cursor == null
      ? undefined
      : pts.reduce<typeof last>(
          (a, p) => (!a || Math.abs(p.x - cursor) < Math.abs(a.x - cursor) ? p : a),
          undefined,
        )
  const ticks = w < 370 ? 3 : w < 530 ? 4 : 6
  const times = Array.from({ length: ticks }, (_, i) => i / (ticks - 1))
  const lines = Array.from({ length: 5 }, (_, i) => i / 4)
  const showSecs = end - start < (ticks - 1) * 59000
  return (
    <div
      ref={ref}
      className={mini ? 'plot mini' : 'plot'}
      style={{ '--accent': color } as CSSProperties}
      aria-hidden={mini ? true : undefined}
      role={mini ? undefined : 'img'}
      aria-label={mini ? undefined : title + '，' + (last ? format(last.y!) + unit : '尚无数据')}
      onPointerMove={
        mini ? undefined : (e) => hover(e.clientX - e.currentTarget.getBoundingClientRect().left)
      }
      onPointerLeave={() => hover(null)}
      onPointerDown={
        mini ? undefined : (e) => hover(e.clientX - e.currentTarget.getBoundingClientRect().left)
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
              <text textAnchor="end" x={w} y={top + f * (base - top) + 4}>
                {tick((1 - f) * limit)}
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
              {clock(start + (end - start) * f, showSecs)}
            </text>
          ))}
        {paths.map((d, i) => (
          <g key={i}>
            <path d={d.fill} fill={'url(#' + id + ')'} />
            <path
              d={d.line}
              fill="none"
              stroke={color}
              strokeWidth={mini ? 1.9 : 2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {d.single && <circle cx={d.single.x} cy={d.single.top} r={2.5} fill={color} />}
          </g>
        ))}
        {!mini && last && !selected && (
          <g>
            <circle cx={last.x} cy={last.top} r="8" fill={color} opacity=".16" />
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
        {selected && (
          <g>
            <line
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
      {!mini && !last && <div className="plot-empty">暂无采样数据</div>}
      {selected && (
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
          <small>{clock(selected.t, true)}</small>
          <strong>
            {format(selected.y!)} {unit}
          </strong>
        </div>
      )}
    </div>
  )
}
