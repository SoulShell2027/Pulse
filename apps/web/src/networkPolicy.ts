export const accessLabels = { lan: '局域网访问', local: '仅本机', custom: '自定义' }
type Mode = keyof typeof accessLabels
type Choice = { name: string; address: string; cidr: string }
export type NetworkState = {
  managed: boolean
  auto: boolean
  mode: Mode
  active: Mode
  port: number
  cidr: string
  address: string
  choices: Choice[]
  revision: string
  warning?: 'network' | 'storage'
  ceiling?: string
}
export type NetworkDraft = { mode: Mode; lan: string; custom: string }

export const networkErrors = {
  invalid: '请检查网段和访问范围。',
  network: '网卡或网段已变化，请刷新后重新选择。',
  conflict: '设置已在其他窗口更改，请刷新后再确认。',
  storage: '无法保存设置，请检查数据目录的写入权限和可用空间。',
  listen: '无法开启监听，请检查端口是否被占用。',
  managed: '启动参数已接管网络访问，请刷新查看当前范围。',
  forbidden: '请在运行 Pulse 的主机上直接打开本机看板。',
  subnet: '网段超出管理员允许的范围。',
  offline: '无法确认当前设置，请刷新后再试。',
}
export type NetworkError = keyof typeof networkErrors

export function localNetworkOrigin({ hostname, protocol }: Pick<Location, 'hostname' | 'protocol'>) {
  return protocol === 'http:' && (hostname === '127.0.0.1' || hostname === 'localhost')
}

function ipv4(ip: string) {
  const parts = ip.split('.')
  if (parts.length !== 4 || parts.some((s) => !/^(0|[1-9]\d{0,2})$/.test(s) || +s > 255)) return
  return parts.reduce((value, s) => value * 256 + +s, 0)
}

function subnet(cidr: string) {
  const match = /^([0-9.]+)\/([1-9]\d?)$/.exec(cidr)
  if (!match) return
  const start = ipv4(match[1])
  const bits = +match[2]
  if (start == null || bits > 32) return
  const size = 2 ** (32 - bits)
  if (start % size !== 0) return
  return { start, end: start + size - 1, bits }
}

export function customError(input: string, ceiling?: string) {
  const range = subnet(input.trim())
  if (!range || range.bits < 16) return '请填写 /16 至 /32 的 IPv4 网络地址，例如 192.168.1.0/24。'
  const first = range.start >>> 24
  const second = (range.start >>> 16) & 255
  if (
    !(
      first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    )
  )
    return '仅支持 10、172.16 至 172.31 或 192.168 开头的私有网段。'
  if (ceiling) {
    const limit = subnet(ceiling)
    if (!limit || range.start < limit.start || range.end > limit.end) return networkErrors.subnet
  }
  return ''
}

// An empty selection means follow the host's recommendation, even when
// the currently recommended subnet also appears as a manual option.
export function networkDraft(state: NetworkState): NetworkDraft {
  return {
    mode: state.mode,
    lan: state.mode === 'lan' && !state.auto ? state.cidr : '',
    custom: state.mode === 'custom' ? state.cidr : '',
  }
}

export function networkChange(state: NetworkState, draft: NetworkDraft) {
  if (state.managed || !state.revision || !Object.hasOwn(accessLabels, draft.mode)) return
  const { mode } = draft
  const cidr = mode === 'lan' ? draft.lan : mode === 'custom' ? draft.custom.trim() : ''
  if (mode === 'lan' && cidr && !state.choices.some((item) => item.cidr === cidr)) return
  if (mode === 'custom' && customError(cidr, state.ceiling)) return
  if (
    state.warning !== 'storage' &&
    mode === state.mode &&
    cidr === (state.auto && mode === 'lan' ? '' : state.cidr)
  )
    return
  return { mode, cidr, revision: state.revision }
}

export function activeURL(state: NetworkState) {
  const ip = state.active === 'local' ? '127.0.0.1' : state.address
  if (!ipv4(ip) || ip === '255.255.255.255') return ''
  return 'http://' + ip + ':' + state.port
}

type Result = { state: NetworkState } | { error: NetworkError }
function validState(value: unknown): value is NetworkState {
  if (!value || typeof value !== 'object') return false
  const s = value as NetworkState
  return (
    typeof s.managed === 'boolean' &&
    typeof s.auto === 'boolean' &&
    typeof s.mode === 'string' &&
    Object.hasOwn(accessLabels, s.mode) &&
    typeof s.active === 'string' &&
    Object.hasOwn(accessLabels, s.active) &&
    Number.isInteger(s.port) &&
    s.port > 0 &&
    s.port <= 65535 &&
    typeof s.address === 'string' &&
    typeof s.cidr === 'string' &&
    typeof s.revision === 'string' &&
    (s.managed || !!s.revision) &&
    (s.ceiling == null || typeof s.ceiling === 'string') &&
    (s.warning == null || s.warning === 'network' || s.warning === 'storage') &&
    Array.isArray(s.choices) &&
    s.choices.every(
      (item) =>
        item &&
        typeof item.name === 'string' &&
        typeof item.address === 'string' &&
        typeof item.cidr === 'string',
    )
  )
}

// Only the explicit save action supplies a change. Neither inspecting
// settings nor refreshing the list of interfaces should write configuration.
export async function requestNetwork(
  signal: AbortSignal,
  change?: ReturnType<typeof networkChange>,
  request = fetch,
): Promise<Result> {
  try {
    const response = await request('/api/network', {
      signal,
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      ...(change
        ? {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Pulse-Network': '1' },
            body: JSON.stringify({ mode: change.mode, cidr: change.cidr, revision: change.revision }),
          }
        : { method: 'GET' }),
    })
    if (response.status === 403 || response.status === 404) {
      if (
        change &&
        response.status === 403 &&
        (await response.json().catch(() => null))?.error === 'managed'
      )
        return { error: 'managed' }
      return { error: 'forbidden' }
    }
    const result = await response.json()
    if (!response.ok)
      return {
        error:
          typeof result?.error === 'string' && Object.hasOwn(networkErrors, result.error)
            ? result.error
            : 'offline',
      }
    if (validState(result)) return { state: result }
  } catch {
    // Never display raw server errors or assume an interrupted write failed.
  }
  return { error: 'offline' }
}
