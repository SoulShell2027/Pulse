import { fleetStats, fittingCards, hostRow, leadingHost, type HostRow } from './fleet.ts'

type Choice = ReturnType<typeof fittingCards>[number]

function valid(value: number | undefined, max = Infinity) {
  return value != null && Number.isFinite(value) && value >= 0 && value <= max
}

// A peer can supply individually missing or malformed readings. Keep valid
// zeros, and never turn a missing memory reading into a computed free value.
function checked(row: HostRow) {
  const live = row.peer.live
  if (!row.online || row.stale || !live || !Number.isFinite(live.time) || live.time <= 0) return
  const cards = live.gpus ?? []
  let changed = false
  const clean = cards.map((card) => {
    const limit = card.total > 0 ? card.total : Infinity
    const v = card.values
    const validFields = {
      gpu: valid(v.gpu, 100),
      free: valid(v.free, limit),
      vram: valid(v.vram, limit),
      temp: valid(v.temp),
      power: valid(v.power),
    }
    const dirty = (Object.keys(validFields) as (keyof typeof validFields)[]).filter(
      (k) => v[k] != null && !validFields[k],
    )
    if (!dirty.length) return card
    changed = true
    const values = { ...v }
    for (const k of dirty) delete values[k]
    return { ...card, values }
  })
  return changed ? hostRow({ ...row.peer, live: { ...live, gpus: clean } }, row.local, false) : row
}

// Rank only whole cards. Broad load bands keep tiny fluctuations from
// outweighing heat and memory headroom. The final tie-break is stable across
// the list's independent display orders, even on hosts with identical titles.
const warmth = ({ card }: Choice) => (card.values.temp == null ? 2 : card.values.temp >= 75 ? 1 : 0)
function compare(a: Choice, b: Choice) {
  return (
    Math.floor(a.gpu / 10) - Math.floor(b.gpu / 10) ||
    warmth(a) - warmth(b) ||
    b.free - a.free ||
    a.gpu - b.gpu ||
    a.row.peer.address.localeCompare(b.row.peer.address) ||
    a.card.index - b.card.index
  )
}

export function fleetRecommendation(
  rows: HostRow[],
  eligible: HostRow[],
  minimum: string,
  paused: boolean,
) {
  const group: HostRow[] = []
  const selected: HostRow[] = []
  const matches = new Set(eligible)
  let dedicated = 0,
    sharedHosts = 0,
    sharedCount = 0,
    sharedUsed = 0
  for (const source of rows) {
    const row = checked(source)
    if (!row) continue
    group.push(row)
    if (matches.has(source)) selected.push(row)
    dedicated += row.dedicated.length
    if (row.unified) {
      sharedHosts++
      const s = row.peer.live!.system
      const used = s.values.ram
      if (used != null && valid(used, s.total > 0 ? s.total : Infinity)) {
        sharedUsed += used
        sharedCount++
      }
    }
  }
  const required = Number(minimum || 0)
  const considered = selected.reduce((n, row) => n + row.dedicated.length, 0)
  const ready = !paused && valid(required)
  const candidates = ready
    ? fittingCards(selected, required)
        .filter(
          ({ card, gpu, free }) =>
            free > 0 && gpu < 90 && card.values.thermal !== 1 && card.values.powerBrake !== 1,
        )
        .sort(compare)
    : []
  return {
    ...fleetStats(group),
    online: group.length,
    dedicated,
    sharedHosts,
    sharedCount,
    sharedUsed: sharedCount ? sharedUsed : undefined,
    peak: leadingHost(group, 'gpu'),
    most: leadingHost(group, 'free'),
    selected: selected.length,
    considered,
    candidates,
    known: candidates.filter(({ card }) => card.values.temp != null).length,
  }
}

export type FleetRecommendation = ReturnType<typeof fleetRecommendation>
