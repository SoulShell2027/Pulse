import type { DeviceOrder, HostRow } from './fleet'
import { validateDevice } from './deviceConfig.ts'

export const densityLabels = { airy: '宽松', normal: '标准', compact: '紧凑' } as const
export type Density = keyof typeof densityLabels
export type DeviceSpace = { density: Density; order: string[] }
export const defaultSpace: DeviceSpace = { density: 'normal', order: [] }

export function parseSpace(raw: string | null): DeviceSpace {
  if (!raw) return defaultSpace
  try {
    const value = JSON.parse(raw)
    const density: Density =
      typeof value?.density === 'string' && Object.hasOwn(densityLabels, value.density)
        ? value.density
        : 'normal'
    const order = Array.isArray(value?.order)
      ? value.order.filter(
          (key: unknown): key is string =>
            typeof key === 'string' && (key === '@local' || !validateDevice({ address: key }, [])),
        )
      : []
    return { density, order: [...new Set<string>(order)] }
  } catch {
    return defaultSpace
  }
}

export function spaceKey(row: HostRow) {
  return row.local ? '@local' : row.peer.address
}

// The current response is authoritative. A saved order may have been made
// before a device was added or removed, or in a different group.
export function arrangeHosts(rows: HostRow[], order: string[], sort: DeviceOrder = 'default') {
  if (sort !== 'default' || !order.length) return rows
  const remaining = new Map(rows.map((row) => [spaceKey(row), row]))
  const visible: HostRow[] = []
  for (const key of order) {
    const row = remaining.get(key)
    if (row) {
      visible.push(row)
      remaining.delete(key)
    }
  }
  return visible.concat([...remaining.values()])
}

export function moveHost(keys: string[], from: number, to: number) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from === to ||
    Math.min(from, to) < 0 ||
    Math.max(from, to) >= keys.length
  )
    return keys
  const next = keys.slice()
  const [key] = next.splice(from, 1)
  next.splice(to, 0, key)
  return next
}

// Preserve an edited peer's slot. Forget a removed address so re-adding it
// later follows the normal append order.
export function remapHost(order: string[], from: string, to?: string) {
  if (from === to || from === '@local' || !order.includes(from)) return order
  return order.filter((key) => key !== to).flatMap((key) => (key !== from ? [key] : to ? [to] : []))
}
