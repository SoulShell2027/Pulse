import type { GPU, Sys } from './model'

export type Device = {
  address: string
  alias?: string
  group?: string
  apps?: boolean
  history?: boolean
}
export type Peer = Device & {
  version?: string
  latencyMs?: number
  live?: {
    time: number
    system: Pick<
      Sys,
      | 'values'
      | 'name'
      | 'cpu'
      | 'uptime'
      | 'total'
      | 'platform'
      | 'architecture'
      | 'model'
      | 'unifiedMemory'
    >
    gpus: Pick<GPU, 'index' | 'name' | 'total' | 'values' | 'unified'>[] | null
  }
}
export type Fleet = {
  devices: Peer[]
  revision: string
  canManage: boolean
  prefix?: string
  invalid?: boolean
}

// Accept a copied Pulse link, but never send a URL or credentials to the host.
export function pastedAddress(text: string) {
  const match =
    /^(http:\/\/)?([0-9.]+)(?::([0-9]{1,5}))?\/?(?:\?range=(?:5m|1h|6h|24h|7d|30d|1y))?(?:#[a-z]+)?$/i.exec(
      text.trim(),
    )
  if (!match) return
  return { ip: match[2], port: match[3] || (match[1] ? '80' : '9610') }
}

export function validateDevice(candidate: Device, others: Device[]) {
  const [ip, port, ...extra] = candidate.address.split(':')
  const parts = ip.split('.')
  if (parts.length !== 4 || parts.some((n) => !/^(0|[1-9]\d{0,2})$/.test(n) || Number(n) > 255))
    return '请填写完整的 IPv4 地址，或粘贴 Pulse 看板链接。'
  if (extra.length || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    return '端口应为 1 到 65535 之间的整数。'
  if (others.some((item) => item.address === candidate.address)) return '该地址已在设备列表中。'
  if (Array.from(candidate.alias ?? '').length > 32) return '备注名最多可填写 32 个字符。'
  if (Array.from(candidate.group ?? '').length > 24) return '分组名最多可填写 24 个字符。'
  return ''
}

// Only send configuration. Hardware samples and identities belong to the read-only response.
export function deviceChange(fleet: Fleet, current?: Peer, next?: Device) {
  const devices: Device[] = []
  for (const { address, alias, group, apps, history } of fleet.devices) {
    if (address !== current?.address)
      devices.push({
        address,
        alias,
        ...(group && { group }),
        ...(apps && { apps }),
        ...(history && { history }),
      })
    else if (next) devices.push(next)
  }
  if (!current && next) devices.push(next)
  return { revision: fleet.revision, devices }
}

const failures: Record<string, string> = {
  invalid: '请检查局域网 IPv4 地址、端口和备注名。',
  duplicate: '该地址已在设备列表中。',
  self: '这台主机已在看板中，请填写另一台设备的地址。',
  subnet: '设备地址超出了当前看板允许的局域网范围。',
  conflict: '设备列表已在其他窗口更新。请关闭此窗口，查看最新列表后再操作。',
  external: '设备配置文件已变化或无法读取，请检查文件后重启看板。',
  forbidden: '仅支持在运行 Pulse 的主机上直接管理设备。',
  storage: '无法保存设备列表，请检查 Pulse 数据目录的写入权限和可用空间。',
  unreachable: '未收到对方的 Pulse 硬件快照。请检查地址、端口，以及对方是否允许这台主机访问。',
}

export async function saveDevices(change: ReturnType<typeof deviceChange>): Promise<Fleet> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch('/api/devices', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Pulse-Devices': '1' },
      signal: controller.signal,
      body: JSON.stringify(change),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok) throw new Error(failures[result?.error] || '保存失败，请刷新列表后重试。')
    if (!Array.isArray(result?.devices)) throw new Error('暂时无法确认结果，请刷新设备列表。')
    return result
  } finally {
    window.clearTimeout(timeout)
  }
}
