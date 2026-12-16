import { macFamily } from './scene/scenePlan.ts'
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
  ['7d', '7 天'],
  ['30d', '30 天'],
  ['1y', '1 年'],
] as const
export type Span = (typeof ranges)[number][0]
export type Page = 'overview' | 'devices' | 'hardware' | 'apps' | 'processes' | 'history' | 'insights'
export type Metric = keyof typeof metrics
function extra(
  title: string,
  unit: string,
  Icon: typeof Activity,
  hue: string,
  places: number,
  info: string,
  scale = 1,
) {
  return { title, unit, color: 'var(--' + hue + ')', Icon, places, info, scale }
}
export const metrics = {
  gpu: {
    title: 'GPU 利用率',
    unit: '%',
    color: 'var(--blue)',
    Icon: Activity,
    places: 0,
    scale: 4,
    info: '系统或驱动报告的 GPU 忙碌时间占比，统计方式随平台而异。',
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
    info: '系统或驱动报告的 GPU 功耗，整机耗电还包括处理器、存储等其他设备。',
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
  compute: extra(
    '计算引擎',
    '%',
    Cpu,
    'blue',
    1,
    'Windows 报告的计算引擎忙碌时间。不同引擎可以同时工作。',
  ),
  graphics: extra(
    '3D 引擎',
    '%',
    ChartNoAxesColumn,
    'cyan',
    1,
    '部分通用计算也可能由驱动调度到 3D 引擎。',
  ),
  copy: extra('复制引擎', '%', ArrowDown, 'violet', 1, '显卡复制引擎用于搬运数据，百分比表示活动时间。'),
  encode: extra('视频编码', '%', Activity, 'green', 1, '由 NVIDIA 驱动报告的视频编码器利用率。'),
  decode: extra('视频解码', '%', Activity, 'orange', 1, '由 NVIDIA 驱动报告的视频解码器利用率。'),
  memClock: extra('显存频率', 'MHz', MemoryStick, 'violet', 0, '显存的当前时钟频率。', 100),
  smClock: extra('计算频率', 'MHz', Gauge, 'blue', 0, '流式多处理器的时钟频率。', 100),
  videoClock: extra('视频频率', 'MHz', Gauge, 'cyan', 0, '视频引擎的当前时钟频率。', 100),
  pcieRx: extra('PCIe 接收', 'MiB/s', ArrowDown, 'green', 2, '显卡通过 PCIe 总线接收数据的速率。'),
  pcieTx: extra('PCIe 发送', 'MiB/s', ArrowUp, 'orange', 2, '显卡通过 PCIe 总线发送数据的速率。'),
  instant: extra(
    '瞬时功耗',
    'W',
    Zap,
    'green',
    1,
    '驱动返回的显卡瞬时功耗。与可能经过时间平均的常规功耗读数分开显示。',
  ),
  memTemp: extra('显存温度', '°C', Thermometer, 'orange', 0, '显存温度，仅在设备提供读数时显示。'),
  pcieGen: extra('PCIe 代际', '代', Activity, 'cyan', 0, '驱动报告的当前 PCIe 链路代际。'),
  pcieWidth: extra('PCIe 宽度', '通道', Activity, 'blue', 0, '当前协商的 PCIe 通道数。'),
  fanRPM: extra('显卡风扇', 'RPM', Fan, 'cyan', 0, '由显卡驱动报告的实际风扇转速。'),
  powerBrake: extra('外部供电限制', '%', Zap, 'orange', 0, '外部供电限制信号触发的采样占比。'),
  powerCap: extra(
    '功耗限频',
    '%',
    Zap,
    'orange',
    0,
    '触发功耗限制时为 100%，未触发为 0%。汇总点显示触发采样的比例。',
  ),
  thermal: extra(
    '温度限频',
    '%',
    Thermometer,
    'orange',
    0,
    '触发温度限制时为 100%，未触发为 0%。汇总点显示触发采样的比例。',
  ),
  cpuMHz: extra('CPU 频率', 'MHz', Gauge, 'blue', 0, '系统报告的频率，部分平台仅提供标称频率。', 100),
  cpuUtility: extra(
    'CPU 性能利用率',
    '%',
    Activity,
    'cyan',
    1,
    '以标称频率为基准的处理器工作量，睿频时可能高于 100%。',
  ),
  cpuTemp: extra('CPU 温度', '°C', Thermometer, 'orange', 1, '硬件传感器提供的处理器温度。'),
  anePower: extra(
    '神经网络引擎功耗',
    'W',
    Zap,
    'violet',
    2,
    'Apple 神经网络引擎的平均功耗，仅在采样有效时显示。',
  ),
  memoryPSI: extra(
    '内存压力',
    '%',
    MemoryStick,
    'orange',
    2,
    'Linux PSI 在过去 10 秒内至少一个任务因内存压力而等待的时间比例。',
  ),
  cpuPower: extra('CPU 功耗', 'W', Zap, 'green', 1, '处理器或封装报告的功耗，计量范围随平台而异。'),
  available: extra('可用内存', 'GiB', MemoryStick, 'green', 2, '可供新分配的物理内存。'),
  commit: extra(
    '已提交内存',
    'GiB',
    MemoryStick,
    'violet',
    2,
    'Windows 已承诺以物理内存或分页文件支持的内存量。',
  ),
  commitLimit: extra('提交上限', 'GiB', MemoryStick, 'cyan', 2, '系统当前允许提交的内存总量。'),
  cache: extra('缓存内存', 'GiB', MemoryStick, 'blue', 2, '系统报告的缓存占用量。'),
  pagesIn: extra('页面读入', '页/秒', ArrowDown, 'orange', 0, '为解决硬页面错误而从磁盘读入的页面数。'),
  read: extra('磁盘读取', 'MiB/s', ArrowDown, 'blue', 2, '所有物理磁盘的总读取速率。'),
  write: extra('磁盘写入', 'MiB/s', ArrowUp, 'orange', 2, '所有物理磁盘的总写入速率。'),
  iops: extra('磁盘操作', 'IOPS', Activity, 'green', 0, '所有物理磁盘每秒完成的读写操作次数。'),
  latency: extra('磁盘响应', 'ms', Gauge, 'cyan', 2, '物理磁盘完成一次读写操作的平均时间。'),
  queue: extra('磁盘队列', '项', ChartNoAxesColumn, 'violet', 1, '当前正在处理或等待完成的磁盘请求数。'),
  pLoad: extra(
    '性能核负载',
    '%',
    Cpu,
    'blue',
    1,
    '系统区分性能核与能效核时，性能较高一组的平均线程负载。',
  ),
  eLoad: extra(
    '能效核负载',
    '%',
    Cpu,
    'cyan',
    1,
    '系统区分性能核与能效核时，能效较高一组的平均线程负载。',
  ),
  dimmTemp: extra('内存条最高温', '°C', Thermometer, 'orange', 1, '每次采样取已识别内存条的最高温度。'),
  driveTemp: extra(
    '磁盘最高温',
    '°C',
    Thermometer,
    'orange',
    1,
    '已读到温度的物理磁盘中的最高值。健康读数约每 30 秒刷新。',
  ),
  pchTemp: extra(
    '芯片组温度',
    '°C',
    Thermometer,
    'orange',
    1,
    '来自已确认的芯片组温度通道，多个测点取最高值。',
  ),
  vrmTemp: extra(
    '供电模块温度',
    '°C',
    Thermometer,
    'orange',
    1,
    '来自已确认的 VRM 温度通道，多个测点取最高值。',
  ),
  netErrors: extra('网卡错误', '包/秒', Activity, 'orange', 2, '物理网卡收发错误计数的合计增长速率。'),
  netDiscards: extra(
    '网卡丢弃',
    '包/秒',
    Activity,
    'orange',
    2,
    '物理网卡主动丢弃的收发包合计速率。仅统计本机网卡，无法据此判断端到端丢包率。',
  ),
  pcieSpeed: extra(
    'PCIe 单通道速率',
    'GT/s',
    Gauge,
    'cyan',
    1,
    '根据当前协商的 PCIe 代际换算的单通道标称传输速率。实际吞吐量见 PCIe 接收和发送。',
  ),
  powerHeadroom: extra(
    '功耗余量',
    'W',
    Zap,
    'green',
    1,
    '显卡当前执行的功耗上限减去实时功耗，达到或超过上限时为零。实际限频以驱动标志为准。',
  ),
}
export const keys = Object.keys(metrics) as Metric[]
export type Engine = 'compute' | 'graphics' | 'copy' | 'encode' | 'decode'
export const engines: Engine[] = ['compute', 'graphics', 'copy', 'encode', 'decode']
export type EngineValues = Partial<Record<Engine, number>>
type Extra =
  | 'pCores'
  | 'eCores'
  | 'gpuCores'
  | 'cpuActualMHz'
  | 'cpuPerformanceLimit'
  | 'tcp4Retransmits'
  | 'tcp6Retransmits'
  | 'tcp4Connections'
  | 'tcp6Connections'
  | 'hotSpot'
  | 'slowdownTemp'
  | 'shutdownTemp'
  | 'maxOperatingTemp'
  | 'maxMemoryTemp'
  | 'powerDefault'
  | 'powerMax'
  | 'powerMin'
  | 'memBus'
  | 'memClockMax'
  | 'pcieReplays'
  | 'barTotal'
  | 'barUsed'
  | 'pstate'
  | 'reserved'
  | 'free'
  | 'pcieGenMax'
  | 'pcieWidthMax'
  | 'powerCapSec'
  | 'thermalSec'
  | 'hwThermalSec'
  | 'ecc'
  | 'eccCorrected'
  | 'eccUncorrected'
  | 'encoderSessions'
  | 'encoderFPS'
  | 'encoderLatency'
  | 'average'
  | 'energyWh'
  | 'powerBrakeSec'
  | 'computeContexts'
  | 'graphicsContexts'
type Values = Partial<Record<Metric | Extra, number>>
export type Incident = {
  kind: 'hot' | 'lowVram' | 'powerCap' | 'thermal' | 'gap'
  start: number
  end: number
  value: number
  active: boolean
}
export type InsightsData = {
  energyWh?: number
  energySec: number
  todayWh?: number
  todaySec: number
  idleWh?: number
  idleEnergySec: number
  classifiedWh?: number
  idleSec: number
  busySec: number
  activeSec: number
  computeSec: number
  computeCoverageSec: number
  residentSec: number
  residencyCoverageSec: number
  longestBusySec: number
  loadSec: number
  hours: { t: number; label: string; date: string; wh: number; sec: number }[]
  events: Incident[]
}
export type Drive = {
  id: number
  thermometers?: { number: number; degrees: number }[]
  name: string
  model?: string
  health?: string
  values: Partial<
    Record<
      | 'read'
      | 'write'
      | 'iops'
      | 'latency'
      | 'queue'
      | 'temp'
      | 'wear'
      | 'hours'
      | 'spare'
      | 'spareThreshold'
      | 'criticalWarning'
      | 'warningMinutes'
      | 'criticalMinutes'
      | 'readGiB'
      | 'writeGiB'
      | 'busyMin'
      | 'powerCycles'
      | 'unsafeShutdowns'
      | 'mediaErrors'
      | 'errorEntries',
      number
    >
  >
}
export type Adapter = {
  name: string
  wireless?: boolean
  values: Partial<
    Record<
      | 'rx'
      | 'tx'
      | 'rxTotal'
      | 'rxPackets'
      | 'txPackets'
      | 'netErrors'
      | 'netDiscards'
      | 'txTotal'
      | 'rxLink'
      | 'txLink'
      | 'rxErrors'
      | 'txErrors'
      | 'rxDiscards'
      | 'txDiscards',
      number
    >
  >
}
export type GPU = {
  unified?: boolean
  name: string
  fans?: { index: number; rpm: number }[]
  index: number
  driver: string
  total: number
  engines?: EngineValues
  maxClock: number
  limit: number
  values: Values
}
export type Proc = {
  started?: number
  cpu?: number
  ram?: number
  pid: number
  name: string
  gpu: number | null
  memory: number
  shared: number
  engines?: EngineValues
  idleSeconds?: number
}
export type Sensor = {
  id?: string
  device?: string
  name: string
  unit: string
  value: number
  label?: string
  channel?: string
  confidence?: 'confirmed' | 'inferred' | 'unknown' | 'suspect'
  reason?: string
  rawOnly?: boolean
}
export type Board = {
  manufacturer?: string
  product?: string
  bios?: string
  chip?: string
  profile?: string
}
export type ThermalProfile = {
  kind: 'cpu' | 'gpu' | 'hotspot' | 'vram' | 'dimm' | 'pch' | 'vrm' | 'drive'
  index: number
  band?: 'low' | 'medium' | 'high' | 'all'
  current: number
  minutes: number
  mean?: number
  threshold?: number
  elevated?: boolean
}
export type HardwareHealth = {
  attention: number
  storage: 'session' | 'saved' | 'pending' | 'unavailable'
  profiles: ThermalProfile[]
  signals?: {
    kind: 'thermal' | 'brake' | 'ecc' | 'storage' | 'wear' | 'media' | 'network'
    index: number
  }[]
}
export type Sys = {
  platform?: 'windows' | 'darwin' | 'linux'
  chassis?: 'desktop' | 'server'
  architecture?: string
  model?: string
  unifiedMemory?: boolean
  memoryPressure?: string
  thermalPressure?: string
  container?: string
  capabilities?: Record<string, 'available' | 'permission' | 'unavailable' | 'unsupported' | 'disabled'>
  name: string
  ip: string
  uptime: number
  cpu: string
  threads: number
  cores?: {
    id: string
    load?: number
    mhz?: number
    actualMHz?: number
    performanceLimit?: number
    class?: 'P' | 'E'
  }[]
  health?: HardwareHealth
  modules?: { slot?: string; model?: string; capacity: number; speed?: number; millivolts?: number }[]
  bootEvents?: { id: 12 | 13 | 41; at: number }[]
  drives?: Drive[]
  adapters?: Adapter[]
  board?: Board
  sensors?: Sensor[]
  sensorSource?: 'hwmon' | 'macos' | 'integrated' | 'wmi' | 'none'
  sensorWMI?: boolean
  sensorStatus?: 'starting' | 'ok' | 'limited' | 'unavailable' | 'error' | 'disabled'
  total: number
  disks: { letter: string; used: number; total: number }[]
  values: Values
}
export function hostModel(sys: Sys) {
  if (sys.platform === 'darwin') return macFamily(sys.model) || sys.model || sys.name
  return sys.model || sys.name
}
export type Stat = { min: number; max: number; avg: number; n: number; peakAt?: number }
export type Series = {
  sourceStep: number
  insights?: InsightsData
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
// Apple reports power in mW. Do not round an idle but active rail to 0 W.
export function watts(n?: number, digits = 1) {
  if (n != null && n > 0 && n < 0.001) return '<0.001'
  return fmt(n, n != null && n > 0 && n < 1 ? 3 : digits)
}
export function quantity(n: number | undefined, unit: string, digits = 0) {
  return n == null
    ? '—'
    : (unit === 'W' ? watts(n, digits) : fmt(n, digits)) + (unit.startsWith('%') ? '' : ' ') + unit
}
export const value = (k: Metric, n?: number, avg = false) =>
  (metrics[k].unit === 'W' ? watts : fmt)(n, avg ? Math.max(1, metrics[k].places) : metrics[k].places)
export const time = (n: number) => new Date(n).toLocaleTimeString('zh-CN', { hourCycle: 'h23' })
export const sampleTime = (n: number, data: Data) =>
  data.live.time - data.history.start >= 86400000
    ? new Date(n).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' ' + time(n)
    : time(n)
export function resolution(ms: number) {
  if (ms % 3600000 === 0) return ms / 3600000 + ' 小时'
  if (ms % 60000 === 0) return ms / 60000 + ' 分钟'
  return ms / 1000 + ' 秒'
}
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
