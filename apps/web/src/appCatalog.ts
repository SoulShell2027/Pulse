import type { AppIconKey } from './AppIcons'

export type Scope = 'all' | 'interface' | 'loopback'
export type Protocol = 'http' | 'https' | 'tcp'
export type HostApp = { name: string; protocol: 'http' | 'https'; monitor?: 'head' | 'get' | 'metrics' }
export type Probe = Verification & {
  latencyMs: number
  work?: {
    running?: number
    queued?: number
    progress?: number
    completed?: number
    lastSeconds?: number
    rxBytes?: number
    txBytes?: number
  }
}
export type Stopped = { id: string; name: string; address: string; port: number; at: number }
export type Listener = {
  address: string
  port: number
  pid: number
  process: string
  product?: string
  fileVersion?: string
  scope: Scope
  adapter?: string
  cpu?: number
  ram?: number
  started?: number
  connections?: number
  treeSize?: number
  treeThreads?: number
  treeHandles?: number
  treeCpu?: number
  treeRam?: number
  treeConnections?: number
  runtime?: { id: string; gpu?: number; vram?: number; probe?: Probe; residentSince?: number }
  target?: string
  current?: boolean
  check?: string
  app?: HostApp
}
export type AppStorage = {
  enabled: boolean
  canManage: boolean
  savedAt?: number
  warning?: 'cleanup' | 'load' | 'write'
}
export type AppSample = {
  time: number
  local: boolean
  partial: boolean
  listeners: Listener[]
  stopped?: Stopped[]
  storage?: AppStorage
}
export type Options = { name?: string; icon?: AppIconKey; protocol?: Protocol }

// An executable name is a runtime hint only. A Python listener does not
// establish which script, model or Web application it is serving.
export function runtimeHint(process: string) {
  const image = process.toLowerCase().replace(/\.exe$/, '')
  if (/^pythonw?(?:[23](?:\.?\d{1,2})?)?(?:w|t)?$/.test(image)) return 'Python'
  if (/^(node|nodejs)$/.test(image)) return 'Node.js'
  if (/^javaw?$/.test(image)) return 'Java'
  if (/^php(?:-cgi)?$/.test(image)) return 'PHP'
  if (/^(powershell|pwsh)$/.test(image)) return 'PowerShell'
  if (image === 'dotnet') return '.NET'
  if (image === 'ruby') return 'Ruby'
  if (image === 'bun') return 'Bun'
  if (image === 'deno') return 'Deno'
}
export type Favorite = { key: string; process: string; product?: string; port: number }
export type Settings = {
  favorites: Favorite[]
  options: Record<string, Options>
  mode: 'cards' | 'list'
  order: Order
}
export type Group = Favorite & { rows: Listener[] }
export type Order = 'web' | 'title' | 'port' | 'cpu' | 'ram'
export const orderNames = {
  web: '网页优先',
  title: '按名称',
  port: '按端口',
  cpu: 'CPU 从高到低',
  ram: '内存从高到低',
}
export const scopeNames = { loopback: '仅本机', interface: '指定网卡', all: '全部网卡' }
export const defaults: Settings = { favorites: [], options: {}, mode: 'cards', order: 'web' }

export function readSettings(text: string | null): Settings {
  if (!text) return defaults
  try {
    const s = JSON.parse(text)
    if (!Array.isArray(s.favorites) || !s.options || typeof s.options !== 'object') return defaults
    const seen = new Set<string>()
    const favorites: Favorite[] = []
    for (const f of s.favorites) {
      if (
        !f ||
        typeof f.key !== 'string' ||
        typeof f.process !== 'string' ||
        !Number.isInteger(f.port) ||
        f.port < 1 ||
        f.port > 65535 ||
        seen.has(f.key)
      )
        continue
      seen.add(f.key)
      favorites.push({
        key: f.key,
        process: f.process,
        port: f.port,
        product: typeof f.product === 'string' ? f.product : undefined,
      })
    }
    const options = Object.create(null)
    for (const [k, v] of Object.entries(s.options) as [string, Options][]) {
      if (!v || typeof v !== 'object') continue
      options[k] = {
        name: typeof v.name === 'string' ? v.name.slice(0, 48) : undefined,
        icon: typeof v.icon === 'string' ? v.icon : undefined,
        protocol: ['http', 'https', 'tcp'].includes(v.protocol ?? '') ? v.protocol : undefined,
      }
    }
    return {
      favorites,
      options,
      mode: s.mode === 'list' ? 'list' : 'cards',
      order: Object.hasOwn(orderNames, s.order) ? s.order : 'web',
    }
  } catch {
    return defaults
  }
}

// A card represents one process and service port. IPv4 + IPv6 share a card,
// but the list and connection checks retain the complete binding identity.
export function groupListeners(listeners: Listener[]): Group[] {
  const grouped = new Map<string, Listener[]>()
  for (const r of listeners) {
    const id = JSON.stringify([r.pid, r.started, r.process, r.port])
    const rows = grouped.get(id) ?? []
    rows.push(r)
    grouped.set(id, rows)
  }
  const groups: Group[] = []
  for (const rows of grouped.values()) {
    const priority = (r: Listener) =>
      r.current ? 0 : !r.target ? 4 : r.target.includes(':') ? 3 : r.scope === 'interface' ? 2 : 1
    rows.sort((a, b) => priority(a) - priority(b) || a.address.localeCompare(b.address))
    const { process, product, port } = rows[0]
    // Keep dual-stack favorites stable across restarts without letting two
    // owners on different loopback addresses share customizations.
    const bindings = [...new Set(rows.map((r) => r.scope + '@' + r.address))].sort()
    const identity = process.toLowerCase() || ['unknown', rows[0].pid, rows[0].started]
    const key = JSON.stringify([identity, port, bindings])
    groups.push({ key, process, product, port, rows })
  }
  const seen = new Map<string, number>()
  for (const g of groups) seen.set(g.key, (seen.get(g.key) ?? 0) + 1)
  for (const g of groups)
    if (seen.get(g.key)! > 1) g.key = JSON.stringify([g.key, g.rows[0].pid, g.rows[0].started])
  return groups
}

export function toggleFavorite(settings: Settings, g: Favorite): Settings {
  const { key, process, product, port } = g
  const next = settings.favorites.some((f) => f.key === key)
    ? settings.favorites.filter((f) => f.key !== key)
    : [...settings.favorites, { key, process, product, port }]
  return { ...settings, favorites: next }
}

export function moveFavorite(settings: Settings, key: string, direction: number): Settings {
  const list = [...settings.favorites],
    i = list.findIndex((f) => f.key === key)
  if (i < 0 || !list[i + direction]) return settings
  list.splice(i + direction, 0, ...list.splice(i, 1))
  return { ...settings, favorites: list }
}

const webPorts = new Set([
  80, 3000, 3001, 4173, 4200, 5000, 5001, 5173, 5174, 7860, 8000, 8001, 8080, 8081, 8188, 8888, 9000,
  9090, 11434,
])
const tlsPorts = new Set([443, 8443, 9443])
// A host rule can be attached to just one binding of a dual-stack process.
// Never turn the dashboard itself into another app, or pick an ambiguous rule.
export function hostAppFor(group: Group): HostApp | undefined {
  let rule: HostApp | undefined
  for (const { current, app } of group.rows) {
    if (current) return
    if (!app) continue
    if (typeof app.name !== 'string' || !app.name.trim() || !['http', 'https'].includes(app.protocol))
      return
    if (rule && (rule.name !== app.name || rule.protocol !== app.protocol)) return
    rule = app
  }
  return rule
}

export function protocolFor(group: Group, pref: Options): { protocol: Protocol; hint: boolean } {
  if (group.rows.some((r) => r.current)) return { protocol: 'http', hint: false }
  if (pref.protocol) return { protocol: pref.protocol, hint: false }
  const app = hostAppFor(group)
  if (app) return { protocol: app.protocol, hint: false }
  if (tlsPorts.has(group.port)) return { protocol: 'https', hint: true }
  if (webPorts.has(group.port) || /^pulse(\.exe)?$/i.test(group.process))
    return { protocol: 'http', hint: true }
  return { protocol: 'tcp', hint: false }
}

export function webRank(entry: Group & { protocol: Protocol; hint: boolean }) {
  if (entry.protocol === 'tcp') return 3
  if (entry.rows.some((r) => r.current)) return 2
  return entry.hint ? 1 : 0
}

export function socket(host: string, port: number) {
  return (host.includes(':') ? '[' + host + ']' : host) + ':' + port
}

// Parse the query once per render. Match the complete socket, never just its
// port. Paths, tokens and fragments stay out of both the results and launches.
export function appSearch(query: string) {
  const term = query.trim().toLowerCase()
  const web = /^https?:\/\//.test(term)
  let endpoint: string | undefined
  if (web || /^(?:\[[^\]]+\]|[^:/?#\s]+):\d+(?:[/?#]|$)/.test(term)) {
    try {
      const url = new URL(web ? term : 'http://' + term)
      if (url.username || url.password) return () => false
      endpoint = url.hostname + ':' + (url.port || (url.protocol === 'https:' ? '443' : '80'))
    } catch {
      return () => false
    }
  }
  return (e: Group & { name: string; protocol: Protocol }, r?: Listener) => {
    if (!term) return true
    if (endpoint)
      return (
        !!r &&
        [r.address, r.target].some((host) => host && socket(host.toLowerCase(), r.port) === endpoint)
      )
    return [
      e.name,
      hostAppFor(e)?.name,
      e.process,
      e.product,
      r?.fileVersion,
      runtimeHint(e.process),
      e.port,
      e.protocol,
      r?.pid,
      r?.address,
      r?.target,
      r?.adapter,
      r && scopeNames[r.scope],
      r && socket(r.address, r.port),
      r?.target && socket(r.target, r.port),
    ]
      .join(' ')
      .toLowerCase()
      .includes(term)
  }
}

// Targets come only from the server's socket context. No hostname, protocol,
// URL, or command from a saved preference is interpolated into the hostname.
export function addressFor(row: Listener, protocol: Protocol, local: boolean) {
  const host = row.target
  if (
    !host ||
    !Number.isInteger(row.port) ||
    row.port < 1 ||
    row.port > 65535 ||
    !/^[\da-f.:]+$/i.test(host)
  )
    return
  if (!['tcp', 'http', 'https'].includes(protocol)) return
  if (!host.includes(':') && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) return
  try {
    const u = new URL('http://' + socket(host, row.port))
    if (
      u.hostname !== (host.includes(':') ? '[' + host + ']' : host) ||
      host === '0.0.0.0' ||
      host === '::' ||
      host.startsWith('::ffff:')
    )
      return
    if (!local && (row.scope === 'loopback' || host === '::1' || host.startsWith('127.'))) return
    return (protocol === 'tcp' ? '' : protocol + '://') + socket(host, row.port)
  } catch {
    return
  }
}

export type Verification = { time: number; code?: number; latencyMs?: number }
export function verifyKey(row: Listener, scheme: Protocol) {
  return row.check + '-' + scheme
}
export function recentCheck(
  row: Listener,
  protocol: Protocol,
  checks: Record<string, Verification>,
  now: number,
) {
  if (!row.check) return
  const v = checks[verifyKey(row, protocol)]
  if (v && Math.abs(now - v.time) < 60000) return v
}
function recentProbe(row: Listener, protocol: Protocol, now: number) {
  const p = row.runtime?.probe
  if (p && row.app?.protocol === protocol && Math.abs(p.time - now) < 60000) return p
}

type Attention = { text: string; panel: 'access' | 'activity' | 'process'; row?: Listener }
type Observation = {
  now: number
  checks: Record<string, Verification>
  stale: boolean
  partial: boolean
}

// One reason per entry. Failure to observe is different from an observed
// failed check. A queue is useful information, not proof of a fault.
export function attentionFor(
  entry: Group & { rank: number; protocol: Protocol },
  sample: Observation,
): Attention | undefined {
  if (sample.stale) return
  if (!entry.rows.length && entry.rank >= 0 && !sample.partial)
    return { text: '本次未匹配到收藏入口', panel: 'activity' }
  let queue: Attention | undefined
  let resident: Attention | undefined
  for (const row of entry.rows) {
    if (row.current) continue
    const since = row.runtime?.residentSince
    if (!sample.partial && since && sample.now - since >= 60000)
      resident ??= { row, text: '低活动显存驻留', panel: 'process' }
    const probe = recentProbe(row, entry.protocol, sample.now)
    const manual = recentCheck(row, entry.protocol, sample.checks, sample.now)
    const check = manual ?? probe
    if (!check) continue
    const panel = manual ? 'access' : 'activity'
    if (!check.code) return { row, text: '主机未收到响应', panel }
    if (check.code >= 500 && check.code < 600) return { row, text: '主机收到 HTTP ' + check.code, panel }
    const waiting = probe?.work?.queued
    if (probe?.code === 200 && waiting && waiting > 0)
      queue ??= { row, text: waiting + ' 项任务排队', panel: 'activity' }
  }
  return queue ?? resident
}

export type AppFilter = 'any' | 'web' | 'stars' | 'attention' | Scope

// Search each binding before grouping for cards. Every matching address remains
// individually inspectable in list mode, including those on a pinned service.
export function appResults<
  E extends Group & { name: string; rank: number; protocol: Protocol; hint: boolean },
>(
  entries: E[],
  favorite: E[],
  { mode, order }: Settings,
  filter: AppFilter,
  query: string,
  observation: Observation,
) {
  const list = mode === 'list'
  const matchesSearch = appSearch(query)
  const needsAttention = (e: E, r?: Listener) =>
    !!attentionFor(r ? { ...e, rows: [r] } : e, observation) && matchesSearch(e, r)
  const attentionCount = [...entries, ...favorite.filter((e) => !e.rows.length)].filter((e) =>
    e.rows.length ? e.rows.some((r) => needsAttention(e, r)) : needsAttention(e),
  ).length
  const matches = (e: E, r?: Listener) => {
    if (filter === 'attention') return needsAttention(e, r)
    if ((filter === 'stars' && e.rank < 0) || (filter === 'web' && e.protocol === 'tcp')) return false
    if (filter !== 'any' && filter !== 'web' && filter !== 'stars' && filter !== r?.scope) return false
    return matchesSearch(e, r)
  }
  const visible = (e: E) => {
    if (!e.rows.length) return matches(e) ? [e] : []
    const rows = e.rows.filter((r) => matches(e, r))
    return rows.length ? [{ ...e, rows }] : []
  }
  const names = new Intl.Collator('zh-CN')
  const sort = (x: E, y: E) => {
    if (order === 'web') {
      const delta = webRank(x) - webRank(y)
      if (delta) return delta
    }
    if (order === 'ram' || order === 'cpu') {
      const delta = (y.rows[0]?.[order] ?? -1) - (x.rows[0]?.[order] ?? -1)
      if (delta) return delta
    }
    if (order === 'title') {
      const delta = names.compare(x.name, y.name)
      if (delta) return delta
    }
    return x.port - y.port || names.compare(x.name, y.name)
  }
  const pinned = favorite
    .filter((e) => !list || (filter === 'attention' && !e.rows.length))
    .flatMap(visible)
  const all = entries
    .filter((e) => list || e.rank < 0)
    .flatMap(visible)
    .sort(sort)
  const bindings = list ? all.flatMap((e) => e.rows.map((r) => ({ e, r }))) : []
  const total = list ? bindings.length : all.length
  return { pinned, all, bindings, total, attentionCount }
}

export function responseStats(probes: Probe[]) {
  const passed = probes.filter((p) => p.code && p.code >= 200 && p.code < 400).length
  const responses = probes
    .flatMap((p) =>
      p.code && p.latencyMs != null && Number.isFinite(p.latencyMs) && p.latencyMs >= 0
        ? [p.latencyMs]
        : [],
    )
    .sort((a, b) => a - b)
  return {
    passed,
    received: responses.length,
    mean: responses.length ? responses.reduce((s, n) => s + n, 0) / responses.length : undefined,
    p95: responses[Math.ceil(responses.length * 0.95) - 1] as number | undefined,
  }
}

// Compare measured values without adding shared processes across ports.
export function resourceLeader<T extends Group>(entries: T[], field: 'cpu' | 'gpu' | 'vram') {
  let leader: { entry: T; row: Listener; value: number } | undefined
  for (const entry of entries) {
    for (const row of entry.rows) {
      const value = field === 'cpu' ? row.treeCpu : row.runtime?.[field]
      if (value != null && Number.isFinite(value) && (!leader || value > leader.value))
        leader = { entry, row, value }
    }
  }
  return leader
}

export function outcome(
  row: Listener,
  protocol: Protocol,
  checks: Record<string, Verification>,
  now: number,
) {
  if (row.current) return '当前连接 · 本浏览器'
  const v = recentCheck(row, protocol, checks, now)
  const p = recentProbe(row, protocol, now)
  if (!v && p)
    return p.code ? '主机 ' + p.code + ' · ' + Math.round(p.latencyMs) + ' ms' : '主机未收到响应'
  return v ? (v.code ? '主机响应 · ' + v.code : '主机未确认') : '未验证'
}
