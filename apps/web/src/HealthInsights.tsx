import { useState } from 'react'
import { Activity, ChevronRight, History, ScanLine, Thermometer } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { SectionTitle } from './Hardware'
import { Help } from './Help'
import { Replay } from './Replay'
import { useFeed } from './useFeed'
import { fmt, percent, quantity, time, type Data, type GPU } from './model'
import './health-insights.css'

const profileNames = {
  cpuTemp: 'CPU 温度',
  temp: 'GPU 温度',
  cpuIdle: 'CPU 低载功耗',
  gpuIdle: 'GPU 低载功耗',
  cpuCooling: 'CPU 同功耗温度',
  gpuCooling: 'GPU 同功耗温度',
  clock: 'GPU 高载频率',
  fanRPM: 'GPU 风扇转速',
  fan: 'GPU 风扇占空比',
  ram: '内存使用量',
}
const clues = {
  resident: [
    '低负载下显存占用较高',
    'GPU 利用率低于 10%，可用显存不超过一半，持续至少 2 分钟。',
    '查看同期进程的显存占用。已加载的模型可能在等待下一个任务。',
  ],
  cpuWait: [
    'CPU 繁忙，GPU 负载较低',
    'CPU 利用率至少 85%，GPU 低于 15%，持续至少 1 分钟。',
    '核对回放中的 CPU 任务和磁盘读写。数据准备或独立的 CPU 工作都可能出现这个现象。',
  ],
  thermal: [
    'GPU 温度限频',
    '驱动连续报告温度限制至少 10 秒。',
    '对比限频前后的温度、核心频率和风扇转速。',
  ],
  storage: [
    '存储响应变慢',
    '平均响应至少 20 ms 且队列至少为 1，持续至少 30 秒。',
    '查看当时的读写速率和进程活动，确认是否遇到集中读写或存储等待。',
  ],
  memory: [
    '内存持续增长',
    '最近 2 小时内，四个半小时均值逐段增加，总增幅至少 1 GiB 且达到总容量的 5%。',
    '对照进程内存变化。缓存和正常任务也会占用内存，需进一步观察才能判断是否有泄漏。',
  ],
}
type Profile = {
  kind: keyof typeof profileNames
  unit: string
  now: number
  previous?: number
  low?: number
  high?: number
  n: number
  priorN: number
  at: number
  watts?: number
  warning: boolean
  trend: (number | null)[]
}
type Part = {
  kind: 'fanRPM' | 'wear' | 'mediaErrors'
  label: string
  band?: 'low' | 'medium' | 'high'
  current: number
  at: number
  samples: number
  baseline?: number
  baselineAt?: number
  baselineSamples?: number
  delta?: number
}
type Event = {
  kind: keyof typeof clues
  start: number
  end: number
  active: boolean
  values: Record<string, number>
}
type Report = {
  time: number
  from: number
  split: number
  until: number
  profiles: Profile[]
  parts: Part[]
  events: Event[]
}
type View = 'profiles' | 'parts' | 'events'
const tabs: Record<View, string> = { profiles: '负载与散热', parts: '硬盘与风扇', events: '运行线索' }
const when = (at: number) =>
  new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' ' + time(at)
const format = (v: number, u: string) =>
  quantity(v, u, ['RPM', 'MHz', '次'].includes(u) ? 0 : u === 'GiB' ? 2 : 1)
const change = (a: number, b: number, u: string) =>
  (a > b ? '+' : '') + format(a - b, u === '%' ? ' 个百分点' : u)
function condition(p: Profile) {
  if (p.watts != null) return '功耗 ' + (p.watts - 5) + ' 至 ' + (p.watts + 5) + ' W'
  if (p.kind === 'ram') return '近 2 小时 · 首末各 30 分钟'
  if (p.kind === 'clock') return '利用率 ≥ 85%'
  if (p.kind === 'cpuIdle' || p.kind === 'gpuIdle') return '利用率 < 10%'
  if (p.low != null && p.high != null) return '常见区间 ' + fmt(p.low) + '–' + fmt(p.high) + ' °C'
  return '近 7 天'
}
function evidence(e: Event) {
  const v = e.values
  switch (e.kind) {
    case 'memory':
      return '半小时均值 ' + fmt(v.ramStart, 2) + ' → ' + quantity(v.ram, 'GiB', 2)
    case 'resident':
      return 'GPU ' + percent(v.gpu) + ' · 可用显存 ' + percent(v.freePct)
    case 'storage':
      return '响应 ' + quantity(v.latency, 'ms', 1) + ' · 队列 ' + fmt(v.queue)
    case 'cpuWait':
      return 'CPU ' + percent(v.cpu) + ' · GPU ' + percent(v.gpu)
    case 'thermal':
      return [
        '驱动报告温度限制',
        v.temp != null && quantity(v.temp, '°C'),
        v.clock != null && quantity(v.clock, 'MHz'),
      ]
        .filter(Boolean)
        .join(' · ')
  }
}
function ProfileTrace({ p, until }: { p: Profile; until: number }) {
  const points = p.trend ?? []
  const sample = points.filter((v): v is number => v != null)
  const [cursor, set] = useState<number>()
  if (sample.length < 2) return null
  const step = p.kind === 'ram' ? 1800000 : 86400000
  const n = points.length
  const current = cursor ?? points.lastIndexOf(sample[sample.length - 1])
  const end = until - (n - 1 - current) * step
  const low = Math.min(...sample)
  const span = Math.max(Math.max(...sample) - low, p.unit === 'RPM' ? 100 : p.unit === 'MHz' ? 50 : 1)
  const x = (i: number) => 6 + (308 * i) / (n - 1)
  const y = (v: number) => 42 - (34 * (v - low)) / span
  const path = points
    .map((v, i) => (v == null ? '' : (points[i - 1] == null ? 'M' : 'L') + x(i) + ' ' + y(v)))
    .join(' ')
  const caption =
    (p.kind === 'ram' ? '半小时' : '24 小时') +
    '均值 · 截至 ' +
    when(end) +
    ' · ' +
    (points[current] == null ? '无读数' : format(points[current]!, p.unit))
  return (
    <div className="profile-trace">
      <svg viewBox="0 0 320 50" fill="none" aria-hidden>
        <path d="M6 42H314 M6 8H314" stroke="var(--border)" strokeDasharray="2 3" />
        <path d={path} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        <path d={'M' + x(current) + ' 4V46'} stroke="currentColor" opacity=".45" />
        {points.map((v, i) =>
          v == null ? null : (
            <circle key={i} cx={x(i)} cy={y(v)} r={i === current ? 3.6 : 2.1} fill="currentColor" />
          ),
        )}
      </svg>
      <input
        aria-label={profileNames[p.kind] + '趋势'}
        aria-valuetext={caption}
        type="range"
        min={0}
        max={n - 1}
        value={current}
        onChange={(e) => set(+e.target.value)}
      />
      <small>{caption}</small>
    </div>
  )
}
function ProfileDetail({ p, until }: { p: Profile; until: number }) {
  const ram = p.kind === 'ram'
  return (
    <div className="profile-line" data-warning={p.warning}>
      <div>
        <h3>{profileNames[p.kind]}</h3>
        <small>{condition(p)}</small>
      </div>
      <div>
        <strong>{format(p.now, p.unit)}</strong>
        <small>
          {p.previous != null
            ? (ram ? '较起始 ' : '较前 7 天 ') + change(p.now, p.previous, p.unit)
            : '积累对比数据中'}
        </small>
      </div>
      <ProfileTrace p={p} until={until} />
      <p>
        {p.warning && '值得复查 · '}
        {ram ? '末段' : '本期'} {p.n} 个时段 · {ram ? '首段' : '前期'} {p.priorN} 个时段
        {p.previous != null ? '，均值 ' + format(p.previous, p.unit) : ''} · 最近时段 {when(p.at)}
      </p>
    </div>
  )
}
function PartDetail({ p }: { p: Part }) {
  const fan = p.kind === 'fanRPM'
  const u = fan ? 'RPM' : p.kind === 'wear' ? '%' : '次'
  const band = p.band && { low: '低于 20%', medium: '20% 至 60%', high: '至少 60%' }[p.band]
  return (
    <div className="profile-line" data-warning={p.kind === 'mediaErrors' && (p.delta ?? 0) > 0}>
      <div>
        <h3>{p.label}</h3>
        <small>{fan ? 'CPU 负载' + band : p.kind === 'wear' ? '已磨损' : '介质错误'}</small>
      </div>
      <div>
        <strong>{format(p.current, u)}</strong>
        <small>
          {p.baseline == null
            ? '积累对比数据中'
            : (fan ? '较前 7 天 ' : '较基线 ') + change(p.current, p.baseline, u)}
        </small>
      </div>
      <p>
        今日 {p.samples} 次 · 最近 {when(p.at)}
        {p.baselineAt && p.baseline != null
          ? ' · ' + (fan ? '前期均值 ' : when(p.baselineAt) + ' ') + format(p.baseline, u)
          : ''}
      </p>
    </div>
  )
}
function EventDetail({ event: e, open }: { event: Event; open: (t: number) => void }) {
  const [title, rule, advice] = clues[e.kind]
  const seconds = Math.round((e.end - e.start) / 1000)
  return (
    <article className="trace-event">
      <h3>
        {title}
        {e.active && <small>{e.kind === 'memory' ? '最近时段' : '采样时仍持续'}</small>}
      </h3>
      <small>
        {when(e.start)} · {seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分钟'}
      </small>
      <strong>{evidence(e)}</strong>
      <p>
        {rule}
        {advice}
      </p>
      <button className="link" onClick={() => open(e.start)}>
        <History size={15} />
        回放起点
      </button>
    </article>
  )
}

export function HealthInsights({ data, gpu, paused }: { data: Data; gpu?: GPU; paused: boolean }) {
  const [tab, select] = useState<View>()
  const [at, open] = useState<number>()
  const { data: report, error } = useFeed<Report>(
    '/api/diagnostics?gpu=' + (gpu?.index ?? 0),
    paused || tab != null,
    30000,
  )
  const events = report?.events ?? []
  const profiles = report?.profiles ?? []
  const parts = report?.parts ?? []
  const alert = profiles.filter((p) => p.warning)
  const featured = [...alert, ...profiles.filter((p) => !p.warning)].slice(0, 3)
  const recent = events.find((e) => e.active) ?? events[0]
  const newErrors = parts.filter((p) => p.kind === 'mediaErrors' && (p.delta ?? 0) > 0).length
  return (
    <section className="panel instrument health-insights">
      <SectionTitle
        icon={ScanLine}
        aside={
          <span>
            {error
              ? '更新失败' + (report ? ' · 显示上次记录' : '')
              : paused
                ? '已暂停'
                : report
                  ? '采样于 ' + time(report.time)
                  : '读取中'}
          </span>
        }
        help={
          <Help title="设备画像" hint="比较本机历史，查看可回放的变化。">
            <p>
              以最近一个完整的 5 分钟为界，比较相邻两个 7 天。每段至少需要 120
              次有效采样，均值按采样数加权。常见温度取本机各时段平均值的第 10 至第 90
              百分位。它描述日常表现，不能用于判断硬件安全上限。
            </p>
            <p>
              同功耗对比选择两周重叠较多的 10 W 区间。两边各有至少 12
              个有效时段才显示差值，跨度均达到一天才标出明显变化。室温、任务和散热策略也会影响结果。
            </p>
            <p>
              运行线索独立于顶部时间范围。只观察近 24 小时的连续采样，每类保留最近 3
              段。时间按浏览器显示。
            </p>
          </Help>
        }
      >
        设备画像
      </SectionTitle>
      {report ? (
        <>
          <div className="profile-summary">
            <button onClick={() => select('profiles')}>
              <span>
                <Thermometer size={16} />
                负载与散热
                <ChevronRight size={15} />
              </span>
              <strong>
                {alert.length
                  ? alert.length + ' 项变化值得复查'
                  : profiles.length
                    ? profiles.length + ' 项历史读数'
                    : '正在积累基线'}
              </strong>
              <small>
                {profiles.some((p) => p.previous != null && p.kind !== 'ram')
                  ? '近 7 天与前 7 天'
                  : '按有效时段统计'}
              </small>
            </button>
            <button onClick={() => select('parts')}>
              <span>
                硬盘与风扇
                <ChevronRight size={15} />
              </span>
              <strong>
                {newErrors
                  ? newErrors + ' 块硬盘新增介质错误'
                  : parts.length
                    ? parts.length + ' 项读数'
                    : '暂无部件读数'}
              </strong>
              <small>{parts.some((p) => p.delta != null) ? '已建立历史对照' : '等待可比较的样本'}</small>
            </button>
            <button onClick={() => select('events')} data-live={!!recent?.active && !paused && !error}>
              <span>
                <Activity size={16} />
                运行线索
                <ChevronRight size={15} />
              </span>
              <strong>{recent ? clues[recent.kind][0] : '未发现持续异常'}</strong>
              <small>
                {recent
                  ? when(recent.start) + ' · 查看 ' + events.length + ' 条'
                  : '近 24 小时的有效采样'}
              </small>
            </button>
          </div>
          {featured.length > 0 && (
            <div className="profile-preview">
              {featured.map((p) => (
                <button key={p.kind} data-warning={p.warning} onClick={() => select('profiles')}>
                  <span>{profileNames[p.kind]}</span>
                  <strong>{format(p.now, p.unit)}</strong>
                  <small>{condition(p)}</small>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="instrument-note">
          {error ? '暂时无法读取设备画像。' : paused ? '继续刷新后读取画像。' : '正在整理历史记录…'}
        </p>
      )}
      {report && tab && at == null && (
        <Dialog title="设备画像" color="var(--aqua)" close={() => select(undefined)}>
          <div className="profile-details">
            <div className="categories" role="group" aria-label="画像分组">
              {(Object.keys(tabs) as View[]).map((k) => (
                <button key={k} aria-pressed={tab === k} onClick={() => select(k)}>
                  {tabs[k]}
                </button>
              ))}
            </div>
            {tab === 'profiles' && (
              <>
                <p>
                  {when(report.split)} 至 {when(report.until)} · 每段 5
                  分钟。温度区间反映本机日常波动。高载频率只能算性能变化的线索，需用同一任务复核。
                </p>
                {profiles.length ? (
                  profiles.map((p) => <ProfileDetail key={p.kind} p={p} until={report.until} />)
                ) : (
                  <p>等待一个完整时段的有效采样。缺少传感器的项目会留空。</p>
                )}
              </>
            )}
            {tab === 'parts' && (
              <>
                <p>
                  硬盘对照近 30 天内最早的可比记录。更换同型号、同盘号的硬盘可能影响判断。风扇按相同 CPU
                  负载档位比较今日与此前 7 天的均值，两边各需 10 个样本。
                </p>
                {parts.length ? (
                  parts.map((p, i) => <PartDetail key={i} p={p} />)
                ) : (
                  <p>本机尚无可用的磨损、介质错误或风扇转速记录。</p>
                )}
              </>
            )}
            {tab === 'events' && (
              <>
                <p>
                  近 24 小时每类最多显示 3
                  条。读数取自事件起点，内存用半小时均值。点击回放可核对当时的硬件和应用。
                </p>
                {events.length ? (
                  events.map((e) => <EventDetail key={e.kind + e.start} event={e} open={open} />)
                ) : (
                  <p>已采集的时段内暂未发现持续异常。</p>
                )}
              </>
            )}
          </div>
        </Dialog>
      )}
      {at != null && <Replay data={data} gpu={gpu} initial={at} close={() => open(undefined)} />}
    </section>
  )
}
