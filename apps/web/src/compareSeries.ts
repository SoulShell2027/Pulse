import type { Metric, Series } from './model'

type Point = Series['points'][number]
export type Pair = [Metric, Metric]

export function metricPair(available: Metric[], requested?: Pair): Pair | undefined {
  if (available.length < 2) return
  if (requested?.every((key) => available.includes(key))) return requested
  const first = available.includes('gpu') ? 'gpu' : available.includes('cpu') ? 'cpu' : available[0]
  const other: Metric[] =
    first === 'gpu' ? ['power', 'temp', 'vram', 'cpu'] : ['cpuPower', 'cpuTemp', 'ram']
  return [first, [...other, ...available].find((key) => key !== first && available.includes(key))!]
}

// The two readings always come from the same chart point. A peak in an
// aggregated chart is the largest visible bucket mean, not a raw maximum.
export function curve(points: Point[], key: Metric, step: number) {
  const paths: { t: number; y: number }[][] = []
  let high: Point | undefined
  let low = 0
  let last: number | undefined
  for (const p of points) {
    const y = p.v[key]
    if (y == null || !Number.isFinite(y)) {
      last = undefined
      continue
    }
    if (!high || y > high.v[key]!) high = p
    low = Math.min(low, y)
    if (last == null || p.t - last > step * 2.3) paths.push([])
    paths[paths.length - 1].push({ t: p.t, y })
    last = p.t
  }
  return { paths, high, low, max: high?.v[key] ?? 0 }
}

function upper(n: number) {
  if (n <= 0) return 0
  const base = 10 ** Math.floor(Math.log10(n))
  return Math.ceil((n / base) * 2) * (base / 2)
}

export function compareScales(
  left: ReturnType<typeof curve>,
  right: ReturnType<typeof curve>,
  a: { unit: string; scale: number },
  b: { unit: string; scale: number },
) {
  function scale(series: typeof left, metric: typeof a) {
    const max = Math.max(metric.scale, series.max)
    return {
      low: -upper(-series.low),
      high: metric.unit === '%' && max <= 100 ? 100 : upper(max),
    }
  }
  const l = scale(left, a)
  const r = scale(right, b)
  if (a.unit !== b.unit) return [l, r]
  const shared = { low: Math.min(l.low, r.low), high: Math.max(l.high, r.high) }
  return [shared, shared]
}
