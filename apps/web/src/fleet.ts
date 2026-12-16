import type { Peer } from './deviceConfig'

export type DeviceOrder = 'default' | 'free' | 'gpu' | 'cpu'
export type HostRow = ReturnType<typeof hostRow>
export const orderTitles: Record<DeviceOrder, string> = {
  default: '默认顺序',
  free: '单卡可用显存',
  gpu: 'GPU 负载',
  cpu: 'CPU 负载',
}

export function hostRow(peer: Peer, local: boolean, stale: boolean) {
  const host = peer.live?.system
  const cards = peer.live?.gpus ?? []
  const online = !!host && !stale
  // Always compare individual cards. Used VRAM alone cannot tell us the driver reserve.
  const largest = cards.reduce<(typeof cards)[number] | undefined>((best, card) => {
    const n = card.values.free
    return n != null && Number.isFinite(n) && n >= 0 && n > (best?.values.free ?? -1) ? card : best
  }, undefined)
  const loads = cards.flatMap((card) => card.values.gpu ?? [])
  return {
    peer,
    local,
    online,
    stale,
    title: peer.alias || host?.name || peer.address,
    gpu: loads.length ? Math.max(...loads) : undefined,
    cpu: host?.values.cpu,
    free: largest?.values.free,
    largest,
    search: [peer.alias, peer.group, peer.address, host?.name, host?.cpu, ...cards.map((g) => g.name)]
      .join(' ')
      .toLowerCase(),
  }
}

export function matchingHosts(
  rows: HostRow[],
  text: string,
  minimum: string,
  order: DeviceOrder,
  missingOnly: boolean,
) {
  const terms = text.toLowerCase().trim().split(/\s+/)
  const matched = rows.filter(
    (r) =>
      terms.every((term) => r.search.includes(term)) &&
      (!missingOnly || !r.online) &&
      (!minimum || (r.online && r.free != null && r.free >= Number(minimum))),
  )
  if (order !== 'default') {
    const score = (r: HostRow) => (r.online ? (r[order] ?? -1) : -2)
    matched.sort((a, b) => score(b) - score(a))
  }
  return matched
}

export function leadingHost(rows: HostRow[], key: 'free' | 'gpu') {
  return rows.reduce<HostRow | undefined>(
    (best, r) => (r.online && r[key] != null && (r[key] ?? -1) > (best?.[key] ?? -1) ? r : best),
    undefined,
  )
}

// The load and the available memory must be observations of the SAME card.
// Return stable keys so two hosts with the same display name cannot merge.
export function fittingCards(rows: HostRow[], minimum: number) {
  return rows
    .flatMap((row) =>
      row.online
        ? (row.peer.live?.gpus ?? []).flatMap((card) => {
            const { free, gpu, temp } = card.values
            if (
              free == null ||
              !Number.isFinite(free) ||
              free < minimum ||
              gpu == null ||
              !Number.isFinite(gpu) ||
              gpu < 0 ||
              gpu > 100 ||
              (temp != null && temp >= 85)
            )
              return []
            return [{ row, card, free, gpu }]
          })
        : [],
    )
    .sort((a, b) => a.gpu - b.gpu || b.free - a.free)
}

export function fleetStats(rows: HostRow[]) {
  const cards = rows.flatMap((row) => (row.online ? (row.peer.live?.gpus ?? []) : []))
  const measured = cards.flatMap((c) => c.values.power ?? [])
  const used = cards.flatMap((c) => c.values.vram ?? [])
  return {
    cards: cards.length,
    watts: measured.length ? measured.reduce((a, b) => a + b, 0) : undefined,
    powerCount: measured.length,
    used: used.length ? used.reduce((a, b) => a + b, 0) : undefined,
    usedCount: used.length,
  }
}
