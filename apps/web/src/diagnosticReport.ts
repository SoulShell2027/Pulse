import type { Data } from './model'

const channelLabels = {
  cpu: 'CPU 负载',
  gpu: 'GPU 负载',
  memory: '内存',
  disk: '存储',
  network: '网络',
  processes: '进程',
  power: 'CPU 功耗',
  gpuPower: 'GPU 功耗',
  ane: 'ANE 功耗',
  temperature: '硬件温度',
  fan: '风扇转速',
  thermal: '热压力',
} as const
export const channelStates = {
  available: '可用',
  permission: '需授权',
  unavailable: '暂时不可用',
  disabled: '已关闭',
  unsupported: '不支持',
} as const
const sensors = {
  starting: '启动中',
  ok: '正常',
  limited: '部分可用',
  unavailable: '暂时不可用',
  error: '采集失败',
  disabled: '已关闭',
}
const history = {
  saved: '已写入本机',
  pending: '等待写入',
  session: '仅本次运行',
  unavailable: '写入不可用',
}
const nearby = {
  disabled: '已关闭',
  no_lan: '无授权网卡',
  starting: '等待通告',
  listening: '正在接收通告',
  unavailable: '暂时不可用',
}
const alerts = { cleanup: '部分记录未清除', write: '最近一次保存失败', load: '部分记录未恢复' }
const platforms = { windows: 'Windows', darwin: 'macOS', linux: 'Linux' }
const architectures = { amd64: 'x64', arm64: 'ARM64' }
type Channel = keyof typeof channelLabels
type State = keyof typeof channelStates
type Permission = 'local' | 'readonly' | 'storage' | 'unknown'
type Facts = {
  service: 'ok' | 'unknown'
  version?: string
  devices: Permission
  discovery: keyof typeof nearby | 'restricted' | 'unknown'
  apps: Permission
  retention: 'session' | 'saved' | 'pending' | 'unknown'
  warning: keyof typeof alerts | 'none' | 'unknown'
}
type Raw = Record<string, unknown>

function known<T extends object>(keys: T, value: unknown): keyof T | undefined {
  return typeof value === 'string' && Object.hasOwn(keys, value) ? (value as keyof T) : undefined
}
function record(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {}
}
const empty: Facts = {
  service: 'unknown',
  devices: 'unknown',
  discovery: 'unknown',
  apps: 'unknown',
  retention: 'unknown',
  warning: 'unknown',
}

// Read immutable snapshots only. /api/devices may refresh peers, /api/apps
// may read the OS listener table and the event route may flush its log.
export async function inspectAccess(signal: AbortSignal, request = fetch): Promise<Facts> {
  async function read(url: string) {
    try {
      const res = await request(url, {
        signal,
        cache: 'no-store',
        mode: 'same-origin',
        redirect: 'error',
      })
      return { status: res.status, body: record(await res.json()) }
    } catch {
      return { status: 0, body: {} as Raw }
    }
  }
  const [health, day, discovery] = await Promise.all([
    read('/api/health'),
    read('/api/apps/today'),
    read('/api/devices/discovery'),
  ])
  const result = { ...empty }
  if (health.status === 200 && health.body.app === 'pulse') {
    result.service = 'ok'
    const version = health.body.version
    if (
      typeof version === 'string' &&
      /^(?:dev|\d{1,3}\.\d{1,3}\.\d{1,3}(?:-rc\.\d{1,3})?(?:-organic)?)$/.test(version)
    )
      result.version = version
  }
  if (day.status === 200) {
    const store = record(day.body.storage)
    if (typeof store.canManage === 'boolean') result.apps = store.canManage ? 'local' : 'readonly'
    if (typeof store.enabled === 'boolean') {
      result.retention = !store.enabled
        ? 'session'
        : typeof store.savedAt === 'number' && store.savedAt > 0
          ? 'saved'
          : 'pending'
      result.warning = store.warning == null ? 'none' : (known(alerts, store.warning) ?? 'unknown')
    }
  }
  // serveDiscovery and deviceView.CanManage use the same checks for the
  // transport, device file and configuration. Never infer permission from an IP.
  const status = known(nearby, discovery.body.status)
  if (discovery.status === 200 && status && discovery.body.enabled === (status !== 'disabled')) {
    result.devices = 'local'
    result.discovery = status
  } else if (discovery.status === 403 && discovery.body.error === 'forbidden') {
    result.devices = 'readonly'
    result.discovery = 'restricted'
  } else if (discovery.status === 500 && discovery.body.error === 'storage') {
    result.devices = 'storage'
  }
  return result
}

function channelGroups(data?: Data) {
  const groups: Record<State, string[]> = {
    available: [],
    permission: [],
    unsupported: [],
    disabled: [],
    unavailable: [],
  }
  if (!data) return groups
  const { system: sys, gpus, processes } = data.live
  const v = sys.values
  const observed = (n?: number) => n != null && Number.isFinite(n) && n >= 0
  // Windows and older collectors may not provide a capability map. An actual
  // reading (including zero) is evidence. A missing field proves nothing.
  const measured: Record<Channel, boolean> = {
    cpu: observed(v.cpu),
    memory: observed(v.ram),
    disk: observed(v.read) || observed(v.write),
    network: observed(v.rx) || observed(v.tx),
    processes: !!processes?.length,
    gpu: gpus.some((g) => observed(g.values.gpu)),
    power: observed(v.cpuPower),
    gpuPower: gpus.some((g) => observed(g.values.power)),
    ane: observed(v.anePower),
    temperature: observed(v.cpuTemp) || gpus.some((g) => observed(g.values.temp)),
    thermal: ['nominal', 'fair', 'serious', 'critical'].includes(sys.thermalPressure ?? ''),
    fan:
      gpus.some((g) => observed(g.values.fanRPM)) ||
      !!sys.sensors?.some(
        (s) => !s.rawOnly && s.confidence !== 'suspect' && s.unit === 'RPM' && observed(s.value),
      ),
  }
  for (const key of Object.keys(channelLabels) as Channel[]) {
    const state =
      known(channelStates, sys.capabilities?.[key]) ?? (measured[key] ? 'available' : undefined)
    if (state) groups[state].push(channelLabels[key])
  }
  return groups
}

type Context = {
  data?: Data
  access?: Facts
  paused: boolean
  error: boolean
  protocol: string
  hostname: string
}
const permissions = {
  local: '本机可管理',
  readonly: '只读',
  storage: '配置不可用',
  unknown: '未确认',
  direct: '需本机直连',
}
const recordings = {
  session: '仅内存 · 重启清空',
  saved: '本机保存 · 最近 24 小时',
  pending: '已启用 · 等待首次保存',
  unknown: '未确认',
}
const capture = {
  paused: '已暂停 · 上次快照',
  offline: '连接中断 · 上次快照',
  live: '实时采样',
  waiting: '等待采样',
}
const disk = { saved: '已启用本机写入', memory: '仅保留内存记录', unknown: '未确认' }
export function diagnosticReport({ data, access = empty, paused, error, protocol, hostname }: Context) {
  const sys = data?.live.system
  const groups = channelGroups(data)
  const platform = known(platforms, sys?.platform)
  const arch = known(architectures, sys?.architecture)
  const sensor = known(sensors, sys?.sensorStatus)
  const profile = known(history, sys?.health?.storage)
  const transport = protocol === 'https:' ? 'https' : protocol === 'http:' ? 'http' : 'unknown'
  const origin = ['127.0.0.1', 'localhost', '[::1]'].includes(hostname) ? 'loopback' : 'network'
  const sample = !data ? 'waiting' : paused ? 'paused' : error ? 'offline' : 'live'
  const hardware = data?.persistent === true ? 'saved' : data?.persistent === false ? 'memory' : 'unknown'
  // Current management handlers require a direct HTTP origin in addition
  // to the server's local permission check. Do not claim write access via HTTPS.
  const effective = (raw: Permission) =>
    raw === 'local' && transport !== 'http' ? 'direct' : (known(permissions, raw) ?? 'unknown')
  const apps = effective(access.apps),
    devices = effective(access.devices)
  const storage = known(recordings, access.retention) ?? 'unknown'
  const discovery =
    known(nearby, access.discovery) ?? (access.discovery === 'restricted' ? 'restricted' : 'unknown')
  const warning = known(alerts, access.warning)
  const service = access.service === 'ok' ? 'ok' : 'unknown'

  // Construct a fresh allowlist. No names, URLs, identifiers, versions, time,
  // sample values, permissions payloads or history entries ever reach the file.
  const json = JSON.stringify(
    {
      format: 1,
      service,
      sample,
      transport,
      origin,
      platform: platform ?? 'unknown',
      architecture: arch ?? 'unknown',
      hardwareStorage: hardware,
      profileStorage: profile ?? 'unknown',
      appStorage: storage,
      appStorageWarning: warning ?? (access.warning === 'none' ? 'none' : 'unknown'),
      appManagement: apps,
      deviceManagement: devices,
      discovery,
      sensorState: sensor ?? 'unknown',
      channels: Object.fromEntries(Object.keys(channelStates).map((k) => [k, groups[k as State].length])),
    },
    null,
    2,
  )
  const system = [platform ? platforms[platform] : '平台未确认', arch && architectures[arch]]
    .filter(Boolean)
    .join(' · ')
  const link = [
    origin === 'loopback' ? '回环地址' : '网络地址',
    transport === 'unknown' ? '' : transport.toUpperCase(),
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    json,
    groups,
    system,
    link,
    sample: capture[sample],
    service: service === 'ok' ? (access.version ?? '已响应') : '未确认',
    apps: permissions[apps],
    devices: permissions[devices],
    recording: recordings[storage],
    discovery:
      discovery === 'restricted'
        ? '仅本机可查看'
        : discovery === 'unknown'
          ? '未确认'
          : nearby[discovery],
    hardware: disk[hardware],
    profile: profile ? history[profile] : '未确认',
    sensor: sensor ? sensors[sensor] : '未报告',
    warning: warning ? alerts[warning] : undefined,
  }
}
