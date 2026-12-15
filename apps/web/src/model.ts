import {
  Activity,
  Cpu,
  MemoryStick,
  Fan,
  Thermometer,
  Zap,
  Gauge,
  ArrowDown,
  ArrowUp,
  ChartNoAxesColumn,
  Microchip,
} from 'lucide-react'
export const ranges = [
  ['5m', '5 分钟'],
  ['1h', '1 小时'],
  ['6h', '6 小时'],
  ['24h', '24 小时'],
] as const
export type Span = (typeof ranges)[number][0]
export type Page = 'overview' | 'processes' | 'history'
export type Metric = keyof typeof metrics
export const metrics = {
  gpu: {
    title: 'GPU 利用率',
    unit: '%',
    color: 'var(--blue)',
    Icon: Activity,
    places: 0,
    scale: 4,
    info: 'NVIDIA 采样时间内，GPU 正在执行计算内核的时间占比。',
  },
  vram: {
    title: '显存占用',
    unit: 'GiB',
    color: 'var(--violet)',
    Icon: MemoryStick,
    places: 2,
    scale: 1,
    info: '显示驱动报告的已分配显存。支持 NVML v2 的设备会单列系统预留量，旧驱动的合计值可能包含预留部分。',
  },
  temp: {
    title: 'GPU 温度',
    unit: '°C',
    color: 'var(--orange)',
    Icon: Thermometer,
    places: 0,
    scale: 10,
    info: '由驱动读取的 GPU 核心温度，单位为摄氏度。',
  },
  power: {
    title: '实时功耗',
    unit: 'W',
    color: 'var(--green)',
    Icon: Zap,
    places: 1,
    scale: 10,
    info: 'NVIDIA 报告的显卡功耗。整机耗电还包括处理器、存储、电源等其他设备。',
  },
  clock: {
    title: '核心频率',
    unit: 'MHz',
    color: 'var(--cyan)',
    Icon: Gauge,
    places: 0,
    scale: 100,
    info: 'GPU 图形时钟随任务负载、温度和功耗策略动态调整。',
  },
  fan: {
    title: '风扇转速',
    unit: '%',
    color: 'var(--cyan)',
    Icon: Fan,
    places: 0,
    scale: 10,
    info: '风扇相对额定转速。部分显卡没有可读取的风扇传感器。',
  },
  bus: {
    title: '显存活动率',
    unit: '%',
    color: 'var(--violet)',
    Icon: ChartNoAxesColumn,
    places: 0,
    scale: 4,
    info: '采样时间内显存正在读写的时间占比，与已分配的显存容量分开统计。',
  },
  cpu: {
    title: 'CPU 利用率',
    unit: '%',
    color: 'var(--blue)',
    Icon: Cpu,
    places: 1,
    scale: 5,
    info: '所有逻辑处理器在两个采样点之间的平均忙碌程度。',
  },
  ram: {
    title: '系统内存',
    unit: 'GiB',
    color: 'var(--violet)',
    Icon: Microchip,
    places: 1,
    scale: 1,
    info: '物理内存总量减去可用内存，单位为 GiB。',
  },
  rx: {
    title: '网络下行',
    unit: 'MiB/s',
    color: 'var(--green)',
    Icon: ArrowDown,
    places: 2,
    scale: 0.1,
    info: '物理以太网和无线网卡的合计接收速率。',
  },
  tx: {
    title: '网络上行',
    unit: 'MiB/s',
    color: 'var(--orange)',
    Icon: ArrowUp,
    places: 2,
    scale: 0.1,
    info: '物理以太网和无线网卡的合计发送速率。',
  },
}
export const keys = Object.keys(metrics) as Metric[]
type Values = Partial<Record<Metric | 'pstate' | 'reserved' | 'free', number>>
export type GPU = {
  name: string
  index: number
  driver: string
  total: number
  maxClock: number
  limit: number
  values: Values
}
export type Proc = { pid: number; name: string; gpu: number | null; memory: number; shared: number }
export type Sys = {
  name: string
  ip: string
  uptime: number
  cpu: string
  threads: number
  total: number
  disks: { letter: string; used: number; total: number }[]
  values: Values
}
export type Stat = { min: number; max: number; avg: number; n: number; peakAt?: number }
export type Series = {
  points: { t: number; v: Values }[]
  start: number
  step: number
  stats: Partial<Record<Metric, Stat>>
}
export type Data = {
  live: { time: number; system: Sys; gpus: GPU[]; processes: Proc[]; counters: boolean }
  history: Series
  persistent: boolean
}
export const fmt = (n?: number | null, p = 1) =>
  n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: p, minimumFractionDigits: p })
export const percent = (n?: number | null, p = 1) => (n == null ? '—' : fmt(n, p) + '%')
export const value = (k: Metric, n?: number, avg = false) =>
  fmt(n, avg ? Math.max(1, metrics[k].places) : metrics[k].places)
export const time = (n: number) => new Date(n).toLocaleTimeString('zh-CN', { hourCycle: 'h23' })
export function duration(s: number) {
  return (
    (s >= 86400 ? Math.floor(s / 86400) + ' 天 ' : '') +
    (s >= 3600 ? (Math.floor(s / 3600) % 24) + ' 小时 ' : '') +
    (Math.floor(s / 60) % 60) +
    ' 分钟'
  )
}
export function shortName(name: string) {
  return name.replace(/ Blackwell.*| Workstation Edition| Laptop GPU/g, '')
}
export const memory = (m: number) => (m >= 1024 ? fmt(m / 1024, 2) + ' GiB' : fmt(m, 1) + ' MiB')
export function exportCSV(data: Data, gpu?: GPU) {
  const cols = keys.filter((k) => data.history.stats[k])
  const rows = [
    ['采样时间 (ISO 8601)', ...cols.map((k) => metrics[k].title + ' (' + metrics[k].unit + ')')],
    ...data.history.points.map((p) => [new Date(p.t).toISOString(), ...cols.map((k) => p.v[k] ?? '')]),
  ]
  const blob = new Blob(['\ufeff' + rows.map((row) => row.join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'Pulse-' + (gpu ? 'GPU' + gpu.index : 'System') + '-' + data.live.time + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
