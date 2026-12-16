import { useId } from 'react'
import { type Metric, type Data } from '../model'
import './signal-trace.css'

// Keep the selected interval and gaps. A compact trace uses its own local
// range, with a minimum span so tiny fluctuations don't fill the display.
export function SignalTrace({ data, metric }: { data: Data; metric: Metric }) {
  const id = useId()
  const { points, step, start } = data.history
  const end = data.live.time
  const left = Math.max(start, Math.min(end - 15 * step, points[0]?.t ?? end))
  const readings = points.flatMap((p) => p.v[metric] ?? [])
  if (readings.length < 2 || end <= left)
    return <svg className="signal-trace" viewBox="0 0 120 26" aria-hidden />
  const lo = Math.min(...readings),
    hi = Math.max(...readings)
  const floor =
    metric === 'vram' || metric === 'ram' ? 0.5 : metric === 'power' ? 15 : metric === 'temp' ? 5 : 12
  const range = Math.max(hi - lo, floor)
  const base = Math.max(0, (hi + lo - range) / 2)
  const paths: string[] = []
  let last = 0,
    x = 0,
    y = 0
  for (const p of points) {
    const n = p.v[metric]
    if (n == null) {
      last = 0
      continue
    }
    x = 2 + (112 * (p.t - left)) / (end - left)
    y = 22 - ((n - base) * 18) / range
    const point = x.toFixed(2) + ' ' + y.toFixed(2)
    if (!last || p.t - last > step * 2.3) paths.push('M' + point)
    else paths[paths.length - 1] += 'L' + point
    last = p.t
  }
  return (
    <svg className="signal-trace" viewBox="0 0 120 26" fill="none" aria-hidden>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="114">
          <stop stopColor="currentColor" stopOpacity=".23" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      <path
        d={paths.join(' ')}
        stroke={'url(#' + id + ')'}
        strokeWidth="1.45"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last > 0 && end - last <= step * 2.3 && (
        <g transform={'translate(' + x + ' ' + y + ')'}>
          <circle key={last} r="4.7" className="signal-bloom" fill="currentColor" />
          <circle r="2.2" fill="currentColor" />
        </g>
      )}
    </svg>
  )
}
