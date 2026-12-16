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
    search: [peer.alias, peer.address, host?.name, host?.cpu, ...cards.map((g) => g.name)]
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
