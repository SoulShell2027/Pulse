export const adapters = {
  comfyui: 'ComfyUI',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  vllm: 'vLLM',
  docker: 'Docker',
  blender: 'Blender',
  ffmpeg: 'FFmpeg',
} as const
export type Adapter = keyof typeof adapters
export type Source = 'process' | 'configured' | 'native' | 'metrics'
export type TaskCard = { index: number; seconds: number; wh?: number }
export type Period = {
  adapter: Adapter
  source: Source
  kind: 'activity' | 'work'
  pid: number
  started: number
  id?: string
  start: number
  end: number
  seconds: number
  cpuPeak?: number
  ramPeak?: number
  gpuPeak?: number
  vramPeak?: number
  cards?: TaskCard[]
}
export type TaskFact = {
  adapter: Adapter
  source: Source
  status: string
  pid: number
  started?: number
  at: number
  checkedAt?: number
  code?: number
  cpu?: number
  ram?: number
  gpu?: number
  vram?: number
  period?: Period
  work?: Partial<
    Record<
      'running' | 'queued' | 'remaining' | 'requests' | 'completed' | 'lastSeconds' | 'progress',
      number
    >
  >
}
export type Tasks = { time: number; at: number; partial: boolean; current: TaskFact[]; recent: Period[] }

export const taskStatus: Record<string, string> = {
  process: '仅进程',
  pending: '等待检查',
  unverified: '暂未验证',
  stale: '读数过期',
  unsupported: '当前接口不支持',
  forbidden: '缺少权限',
  unavailable: '接口未响应',
  invalid: '无法解析响应',
  health: '接口响应正常',
  reported: '已报告读数',
}

const valid = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max
export const priceOf = (text: string) => {
  const n = Number(text)
  return text.trim() !== '' && valid(n, 1000000) ? n : undefined
}

export function metering(period: Pick<Period, 'kind' | 'seconds' | 'cards'>, price?: number) {
  const items = period.cards ?? []
  const seen = new Set<number>()
  let sum = 0,
    minimum = period.seconds,
    measured = 0
  if (period.kind !== 'work' || !valid(period.seconds) || period.seconds <= 0 || !items.length) return
  for (const c of items) {
    if (!Number.isInteger(c.index) || c.index < 0 || seen.has(c.index)) return
    seen.add(c.index)
    if (!valid(c.wh) || !valid(c.seconds, period.seconds + 0.001) || !c.seconds) continue
    sum += c.wh
    measured++
    minimum = Math.min(minimum, c.seconds)
  }
  if (!measured || !valid(sum)) return
  const coverage = minimum / period.seconds
  return {
    wh: sum,
    coverage,
    measured,
    total: items.length,
    full: measured === items.length && coverage >= 0.99999,
    cost: valid(price, 1000000) ? (sum * price) / 1000 : undefined,
  }
}

// Only aggregate figures cross the clipboard/file boundary. No dates,
// process IDs, host identifiers, rule names or paths.
export function sharePeriod(p: Period) {
  const { adapter, kind, seconds, cpuPeak, ramPeak, gpuPeak, vramPeak } = p
  return {
    format: 'pulse-period-v1' as const,
    adapter,
    kind,
    seconds,
    cpuPeak,
    ramPeak,
    gpuPeak,
    vramPeak,
    cards:
      kind === 'work' ? (p.cards ?? []).map(({ wh, seconds }, index) => ({ index, seconds, wh })) : [],
  }
}
export type SharedPeriod = ReturnType<typeof sharePeriod>
export function readPeriod(raw: string): SharedPeriod | undefined {
  if (raw.length > 16384) return
  try {
    const p = JSON.parse(raw)
    if (
      !p ||
      p.format !== 'pulse-period-v1' ||
      typeof p.adapter !== 'string' ||
      !Object.hasOwn(adapters, p.adapter) ||
      !['work', 'activity'].includes(p.kind) ||
      !valid(p.seconds, 366 * 86400) ||
      !p.seconds ||
      !Array.isArray(p.cards) ||
      p.cards.length > 64 ||
      (p.kind === 'activity' && p.cards.length)
    )
      return
    for (const k of ['cpuPeak', 'gpuPeak', 'ramPeak', 'vramPeak'])
      if (p[k] !== undefined && !valid(p[k], k.endsWith('amPeak') ? 1e10 : 100)) return
    for (const c of p.cards)
      if (
        !c ||
        !valid(c.seconds, p.seconds + 0.001) ||
        (c.wh !== undefined && (!valid(c.wh, 1e10) || !c.seconds))
      )
        return
    return sharePeriod(p)
  } catch {
    return
  }
}
export function comparable(a: SharedPeriod, b: SharedPeriod) {
  if (a.adapter !== b.adapter || a.kind !== b.kind) return '请选择同一应用、同类证据的时段。'
  if (a.kind !== 'work') return '这里只能比较进程活动，无法确认完成了同样的工作。'
  const x = metering(a),
    y = metering(b)
  if (!x?.full || !y?.full || x.total !== y.total) return '计量覆盖或显卡数量不同，不比较用电差值。'
  return { seconds: a.seconds - b.seconds, wh: x.wh - y.wh }
}
