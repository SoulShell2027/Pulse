import type { HostRow } from './fleet'
import type { HubResult } from './useHub'

export const historyPeriods = [
  ['1h', '1 小时', 3600],
  ['24h', '24 小时', 86400],
  ['7d', '7 天', 7 * 86400],
  ['30d', '30 天', 30 * 86400],
] as const
export type HistorySpan = (typeof historyPeriods)[number][0]

// A fleet address identifies an endpoint, not a display name or a GPU model.
// As on the server, the local host cannot also be a remote peer.
export function historyScope(input: HostRow[]) {
  const local = input.find((row) => row.local)
  const localIP = local?.peer.address.split(':')[0]
  const peers = new Map<string, HostRow>()
  for (const row of input) {
    const address = row.peer.address
    if (row.local || !address || address.split(':')[0] === localIP) continue
    const other = peers.get(address)
    // Never request a duplicate with conflicting permissions.
    if (!other || !row.peer.history || (other.peer.history && !other.online)) peers.set(address, row)
  }
  const rows = [...(local ? [local] : []), ...peers.values()]
  return { rows, duplicates: input.length - rows.length }
}

type Sample = { t: number; gpu: number }
type Trend = NonNullable<HubResult['trend']>
const validTime = (ms: number) => Number.isSafeInteger(ms) && ms > 0 && ms <= 8640000000000000

export function energyReading(trend: Trend, seconds: number) {
  const { energyWh: wh, energySec: sec } = trend.history.insights ?? {}
  if (
    wh == null ||
    !Number.isFinite(wh) ||
    wh < 0 ||
    sec == null ||
    !Number.isFinite(sec) ||
    sec <= 0 ||
    sec > seconds
  )
    return
  return { wh, sec }
}

// Plot the server's actual observation timestamps on one absolute axis.
// An empty bucket breaks the trace. A singleton gets a round dot rather
// than a spurious segment to its neighbour or to the baseline.
function trace(trend: Trend, start: number, end: number) {
  const { step, points } = trend.history
  const samples: Sample[] = []
  let path = ''
  if (!Number.isSafeInteger(step) || step <= 0 || step > end - start) return { path, samples, step }
  const byTime = new Map<number, number | undefined>()
  for (const p of points) {
    if (p && validTime(p.t) && p.t >= start && p.t <= trend.live.time && p.t <= end)
      byTime.set(p.t, p.v?.gpu)
  }
  let last: number | undefined
  for (const [t, gpu] of [...byTime].sort(([a], [b]) => a - b)) {
    if (gpu == null || !Number.isFinite(gpu) || gpu < 0 || gpu > 100) {
      last = undefined
      continue
    }
    // The 2 s raw feed is not bucketed. Longer steps use epoch-aligned
    // buckets with the timestamp of the last observation in each bucket.
    const contiguous =
      last != null &&
      (step === 2000 ? t - last < step * 1.75 : Math.floor(t / step) - Math.floor(last / step) <= 1)
    const x = (((t - start) * 1000) / (end - start)).toFixed(3)
    path += (contiguous ? 'L' : 'M') + x + ' ' + (100 - gpu).toFixed(2) + (contiguous ? '' : 'h0')
    samples.push({ t, gpu })
    last = t
  }
  return { path, samples, step }
}

export function sampleAt(line: ReturnType<typeof trace>, t: number) {
  const { samples, step } = line
  let lo = 0,
    hi = samples.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (samples[mid].t < t) lo = mid + 1
    else hi = mid
  }
  const before = samples[lo - 1],
    after = samples[lo]
  const closest = !after || (before && t - before.t < after.t - t) ? before : after
  return closest && Math.abs(closest.t - t) <= step / 2 ? closest : undefined
}

export function fleetHistory(
  scope: ReturnType<typeof historyScope>,
  results: HubResult[],
  span: HistorySpan,
  selected: Record<string, number>,
) {
  const seconds = historyPeriods.find(([k]) => k === span)![2]
  const reports = new Map(results.filter((r) => r.kind === 'history').map((r) => [r.address, r]))
  let expected = 0
  const authorized = scope.rows.filter((r) => r.local || r.peer.history)
  const candidates = authorized.flatMap((row) => {
    const { address, live } = row.peer
    if (!row.online || row.stale || !live || !validTime(live.time) || !live.gpus?.length) return []
    expected++
    const report = reports.get(address)
    const trend = report?.trend
    if (!trend || report.error || !validTime(trend.live?.time) || !Array.isArray(trend.history?.points))
      return []
    const card = live.gpus.find((g) => g.index === selected[address]) ?? live.gpus[0]
    return [{ row, address, card, trend, until: trend.live.time, energy: energyReading(trend, seconds) }]
  })
  const times = candidates.map((c) => c.until).sort((a, b) => a - b)
  // Only rolling totals are available. Keep summaries within one 30 s
  // refresh of the local cutoff (or the median cutoff for a remote group).
  const reference = candidates.find((c) => c.row.local)?.until ?? times[Math.floor(times.length / 2)]
  const aligned = candidates.filter((c) => Math.abs(c.until - reference) <= 30000)
  const end = aligned.reduce((t, c) => Math.max(t, c.until), 0)
  const start = end - seconds * 1000
  const drift = end - aligned.reduce((t, c) => Math.min(t, c.until), end)
  let measured = 0,
    wh = 0,
    sec = 0
  const lines = aligned.map((host) => {
    if (host.energy) {
      measured++
      wh += host.energy.wh
      sec += host.energy.sec
    }
    return { ...host, ...trace(host.trend, start, end) }
  })
  return {
    candidates,
    lines,
    start,
    end,
    drift,
    expected,
    measured,
    duplicates: scope.duplicates,
    skewed: candidates.length - aligned.length,
    energyWh: measured && Number.isFinite(wh) ? wh : undefined,
    energySec: measured ? sec : undefined,
    coverage: measured ? (sec / (seconds * expected)) * 100 : undefined,
  }
}
export type FleetHistorySummary = ReturnType<typeof fleetHistory>
