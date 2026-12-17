import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BatteryCharging,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  MemoryStick,
  Timer,
  Zap,
} from 'lucide-react'
import {
  duration,
  fmt,
  memory,
  percent,
  shortName,
  time,
  type Data,
  type GPU,
  type Incident,
  type InsightsData,
} from './model'
import { SectionTitle, quantity } from './Hardware'
import { Help } from './Help'
import { Readout } from './Readout'
import { Trend, type View } from './Trends'
import { Rolling } from './Rolling'
import { Replay } from './Replay'
import { RunReview } from './RunReview'
import { AppDaily } from './AppDaily'
import { HealthInsights } from './HealthInsights'
import './insight-details.css'

function elapsed(sec: number) {
  const n = Math.round(sec)
  return n >= 3600
    ? duration(n)
    : n >= 60
      ? Math.floor(n / 60) + ' 分钟' + (n % 60 ? ' ' + (n % 60) + ' 秒' : '')
      : n === 0 && sec > 0
        ? '不足 1 秒'
        : n + ' 秒'
}
function energy(n?: number) {
  return n == null ? '—' : n >= 1000 ? quantity(n / 1000, 'kWh', 3) : quantity(n, 'Wh', 2)
}
function charge(n?: number, price?: number) {
  if (n == null || price == null) return '—'
  const c = (n * price) / 1000
  return c > 0 && c < 0.001 ? '< ¥0.001' : '¥' + fmt(c, c < 0.1 ? 3 : 2)
}

function stored(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function save(key: string, v: string) {
  try {
    localStorage.setItem(key, v)
  } catch {
    /* Session-only when storage is unavailable. */
  }
}

type Measurement = {
  from: number
  to?: number
  wh?: number
  sec?: number
  peakVram?: number
  peakTemp?: number
}
function readMeter(key: string): Measurement | undefined {
  try {
    const value = JSON.parse(stored(key) ?? 'null')
    if (Number.isSafeInteger(value?.from) && (!value.to || Number.isSafeInteger(value.to))) return value
  } catch {
    /* No valid saved interval. */
  }
}

function TaskMeter({
  data,
  gpu,
  price,
  paused,
}: {
  data: Data
  gpu: GPU
  price?: number
  paused: boolean
}) {
  const now = data.live.time
  const key = 'pulse.measurement.' + data.live.system.name + '.' + gpu.index + '.' + gpu.name
  const [task, setTask] = useState(() => readMeter(key))
  const [error, failed] = useState(false)
  const [retry, tryAgain] = useState(0)
  const running = !!task && !task.to,
    expired = running && (now - task.from > 86400000 || now < task.from)
  const from = task?.from,
    to = task?.to ?? now,
    storedResult = task?.to != null && task.sec != null
  const update = (t: Measurement) => {
    save(key, JSON.stringify(t))
    setTask(t)
    failed(false)
  }
  useEffect(() => {
    if (!from || to <= from || expired || storedResult || paused) return
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      ctrl.abort()
      failed(true)
    }, 5200)
    fetch('/api/energy?from=' + from + '&to=' + to + '&gpu=' + gpu.index, {
      signal: ctrl.signal,
      cache: 'no-store',
    })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const report: InsightsData & Pick<Measurement, 'peakVram' | 'peakTemp'> = await r.json()
        if (ctrl.signal.aborted) return
        const t = {
          from,
          to: task?.to,
          wh: report.energyWh,
          sec: report.energySec,
          peakVram: report.peakVram,
          peakTemp: report.peakTemp,
        }
        if (t.to) save(key, JSON.stringify(t))
        setTask(t)
        failed(false)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) failed(true)
      })
      .finally(() => window.clearTimeout(timer))
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [from, to, gpu.index, task?.to, expired, key, paused, storedResult, retry])
  return (
    <section className="panel instrument task-meter">
      <SectionTitle
        icon={Timer}
        aside={
          <button
            className="action"
            disabled={paused || now === from || (!running && gpu.values.power == null)}
            onClick={() => update(running && !expired ? { from: task.from, to: now } : { from: now })}
          >
            {running && !expired ? '结束计量' : task ? '重新计量' : '开始计量'}
          </button>
        }
      >
        任务计量
      </SectionTitle>
      {task && !expired ? (
        <>
          <div className="meter-result">
            <strong>{energy(task.wh)}</strong>
            <span>{charge(task.wh, price)}</span>
          </div>
          <div className="task-measure">
            <span>
              任务用时<strong>{elapsed((to - task.from) / 1000)}</strong>
            </span>
            <span>
              有效时段平均功耗
              <strong>
                {quantity(task.sec && task.wh != null ? (task.wh * 3600) / task.sec : undefined, 'W', 1)}
              </strong>
            </span>
            <span>
              显存峰值<strong>{quantity(task.peakVram, 'GiB', 2)}</strong>
            </span>
            <span>
              温度峰值<strong>{quantity(task.peakTemp, '°C')}</strong>
            </span>
          </div>
          <p className="instrument-note">
            {stamp(task.from)} – {task.to ? stamp(task.to) : '计量中'} · 有效采样 {elapsed(task.sec ?? 0)}
          </p>
        </>
      ) : (
        <p className="explain">
          {expired ? '已超出历史保留范围，请重新计量。' : '任务开始和结束时各点一次，估算用电量和电费。'}
        </p>
      )}
      {error && task?.to && (
        <button
          className="link"
          disabled={paused}
          onClick={() => {
            failed(false)
            tryAgain(retry + 1)
          }}
        >
          重试本次计量
        </button>
      )}
      <p className="instrument-note">
        {error
          ? '暂时无法读取能耗，请稍后重试。'
          : gpu.values.power == null
            ? '设备未报告功耗。'
            : '按采样时间计量整张显卡，包含并行任务 · 最长 24 小时'}
      </p>
    </section>
  )
}

function stamp(t: number) {
  return new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' ' + time(t)
}

function Hours({ report: { hours }, long }: { report: InsightsData; long: boolean }) {
  const [hour, setHour] = useState<number>()
  const chosen = hours.findIndex((h) => h.t === hour)
  const index = chosen < 0 ? hours.length - 1 : chosen
  const selected = hours[index]
  const peak = Math.max(0.001, ...hours.map((h) => h.wh))
  return (
    <Readout
      label="分时用电"
      showTrigger={hours.length > 0}
      meta={(long ? '近 24 小时 · ' : '') + hours.length + ' 个时段'}
    >
      {selected ? (
        <div className="hour-detail">
          <div className="hour-selection">
            <button
              type="button"
              aria-label="上一时段"
              disabled={index === 0}
              onClick={() => setHour(hours[index - 1].t)}
            >
              <ChevronLeft size={18} />
            </button>
            <div>
              <strong>{energy(selected.wh)}</strong>
              <span aria-live="polite" aria-atomic="true">
                主机时间 {selected.date} {selected.label} 所在时段
              </span>
              <span>有效采样 {elapsed(selected.sec)}</span>
            </div>
            <button
              type="button"
              aria-label="下一时段"
              disabled={index === hours.length - 1}
              onClick={() => setHour(hours[index + 1].t)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="hour-bars" role="group" aria-label="按小时选择用电记录">
            {hours.map((h) => (
              <button
                type="button"
                key={h.t}
                onClick={() => setHour(h.t)}
                aria-pressed={h.t === selected.t}
                aria-label={h.date + ' ' + h.label + ' ' + energy(h.wh)}
                title={h.date + ' ' + h.label + ' · ' + energy(h.wh)}
              >
                <i style={{ height: Math.max(1, (h.wh / peak) * 100) + '%' }} />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="instrument-note">当前时段没有有效功耗采样。</p>
      )}
    </Readout>
  )
}
const events = {
  gap: '采样中断',
  hot: '持续高温',
  powerCap: '功耗限频',
  thermal: '温度限频',
  lowVram: '显存紧张',
}
function reason(e: Incident) {
  const length = e.end === e.start ? '单次采样' : elapsed((e.end - e.start) / 1000)
  return [
    e.kind === 'hot'
      ? '峰值 ' + quantity(e.value, '°C')
      : e.kind === 'lowVram'
        ? '最低剩余 ' + percent(e.value)
        : '',
    length,
    e.active ? '持续中' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function EventRows({ rows, replay }: { rows: Incident[]; replay: (time: number) => void }) {
  return (
    <ol className="event-list incident-list">
      {rows.map((e) => (
        <li key={e.kind + e.start} data-detail-origin>
          <span>{stamp(e.start)}</span>
          <strong>{events[e.kind]}</strong>
          <small>{reason(e)}</small>
          <button
            type="button"
            className="link"
            aria-haspopup="dialog"
            aria-label={
              e.kind === 'gap'
                ? '回放恢复点 ' + stamp(e.end)
                : '回放 ' + stamp(e.start) + ' ' + events[e.kind]
            }
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              replay(e.kind === 'gap' ? e.end : e.start)
            }}
          >
            {e.kind === 'gap' ? '回放恢复点' : '回放'}
          </button>
        </li>
      ))}
    </ol>
  )
}

function Findings({
  report,
  long,
  data,
  gpu,
}: {
  report: InsightsData
  long: boolean
  data: Data
  gpu?: GPU
}) {
  const [at, open] = useState<number>()
  const list = report.events
  const empty = <p className="explain">{long ? '近 24 小时' : '所选时段'}的有效采样中没有记录到事件。</p>
  return (
    <section className="panel instrument">
      <SectionTitle
        icon={ClipboardList}
        help={
          <Help title="事件如何判定" hint="限频由驱动报告，高温和显存紧张按持续时间判定。">
            <p>
              <strong>功耗限频和温度限频</strong> 根据显卡驱动的实时报告记录。
            </p>
            <p>
              <strong>持续高温</strong> 指 GPU 核心温度连续 30 秒达到或超过 85 °C。
              <strong>显存紧张</strong> 指可用显存连续 10 秒不超过总量的 5%。这两项是看板提醒。
            </p>
            <p>
              相邻采样间隔超过 4.6 秒时记录为<strong>采样中断</strong>
              。缺失的指标不参与判断，每个时段最多显示最近 50 项。
            </p>
          </Help>
        }
        aside={
          <span>
            {long ? '近 24 小时 · ' : ''}最近 {list.length} 项
          </span>
        }
      >
        事件记录
      </SectionTitle>
      {list.length ? <EventRows rows={list.slice(0, 4)} replay={open} /> : empty}
      <Readout
        label="查看全部记录"
        title="事件记录"
        showTrigger={list.length > 4}
        meta={list.length + ' 项'}
      >
        {list.length ? <EventRows rows={list} replay={open} /> : empty}
      </Readout>
      {at != null && <Replay data={data} gpu={gpu} initial={at} close={() => open(undefined)} />}
    </section>
  )
}

function activity(gpu: GPU) {
  const { values: v, engines: e } = gpu
  const items: [string, number | undefined][] = [
    ['计算', e?.compute],
    ['3D / 通用计算', e?.graphics],
    ['数据复制', e?.copy],
    ['视频编码', v.encode],
    ['视频解码', v.decode],
  ]
  const top = items.filter(([, n]) => n != null).sort((a, b) => b[1]! - a[1]!)[0]
  if (top && top[1]! >= 10) return top[0] + '引擎活跃 · ' + percent(top[1])
  if (v.gpu == null) return '等待读数'
  return v.gpu < 10 ? '轻载运行' : v.gpu >= 90 ? '高负载运转' : '正在工作'
}

function Efficiency({ report: r }: { report: InsightsData }) {
  if (!r.classifiedWh || r.idleWh == null) return null
  const share = Math.min(1, r.idleWh / r.classifiedWh)
  return (
    <div className="efficiency">
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r="24" fill="none" stroke="var(--track)" strokeWidth="5" />
        <circle
          cx="30"
          cy="30"
          r="24"
          fill="none"
          stroke="var(--aqua)"
          strokeWidth="5"
          pathLength="100"
          strokeDasharray={share * 100 + ' 100'}
          transform="rotate(-90 30 30)"
        />
      </svg>
      <div>
        所选时段 · 轻载用电占比<strong>{percent(share * 100)}</strong>
      </div>
    </div>
  )
}
function Diagnosis({ gpu, data }: { gpu: GPU; data: Data }) {
  const v = gpu.values
  const hints = [
    ...(data.live.system.drives ?? [])
      .filter((d) => ['Warning', 'Unhealthy'].includes(d.health ?? ''))
      .map((d) => '磁盘 ' + d.name + ' 报告健康异常，请查看硬件详情。'),
    v.eccUncorrected ? '驱动记录了未纠正的显存错误。请检查 ECC 计数。' : '',
    v.thermal ? '驱动报告温度限频，建议对照温度与风扇曲线。' : '',
    v.powerCap ? '功耗限制正在压低频率。' : '',
    v.powerBrake ? '驱动报告外部供电限制。' : '',
    v.free != null && gpu.total > 0 && v.free / gpu.total <= 0.05
      ? '可用显存低于或等于 5%，请检查大显存进程。'
      : '',
    (v.gpu ?? 100) < 30 && (data.live.system.values.cpu ?? 0) >= 90
      ? 'CPU 高负载、GPU 较空闲，可排查数据准备环节。'
      : '',
    (gpu.engines?.copy ?? 0) >= 85 && (v.gpu ?? 100) < 50
      ? '复制引擎繁忙，可排查主机与显卡之间的数据传输。'
      : '',
  ].filter(Boolean)
  return (
    <section className="panel instrument">
      <SectionTitle
        icon={Activity}
        aside={
          <a className="link" href="#hardware">
            查看硬件 <ArrowUpRight size={16} />
          </a>
        }
      >
        当前任务特征
      </SectionTitle>
      <strong className="insight-lead">{activity(gpu)}</strong>
      {hints.map((text) => (
        <p className="instrument-note" key={text}>
          {text}
        </p>
      ))}
      {(v.thermal == null || v.powerCap == null) && (
        <p className="instrument-note">部分限频信号不可用。</p>
      )}
      <div className="constraint-row">
        {(
          [
            ['功耗限制', v.powerCap],
            ['温度限制', v.thermal],
          ] as const
        ).map(([label, n]) => (
          <span key={label}>
            {label} <b>{n == null ? '—' : n ? '触发' : '未触发'}</b>
          </span>
        ))}
      </div>
    </section>
  )
}

function Residents({ data }: { data: Data }) {
  const list = data.live.processes
    .filter((p) => (p.idleSeconds ?? 0) >= 60)
    .sort((a, b) => b.memory - a.memory)
  return (
    <section className="panel instrument">
      <SectionTitle
        icon={MemoryStick}
        help={
          <Help title="低负载显存驻留" hint="查看持续占用显存、引擎负载很低的进程。">
            <p>
              统计所有显卡上的进程。专用显存占用至少 256 MiB，且最忙引擎的利用率持续低于 1% 达 60
              秒，才会列入。
            </p>
            <p>按专用显存占用从高到低显示前 4 项。点击「查看进程」，选择「显存驻留」可查看完整列表。</p>
          </Help>
        }
        aside={
          <a className="link" href="#processes">
            查看进程 <ArrowUpRight size={16} />
          </a>
        }
      >
        低负载显存驻留
      </SectionTitle>
      {list.length ? (
        <ol className="event-list residents">
          {list.slice(0, 4).map((p) => (
            <li key={p.pid}>
              <strong title={p.name}>{p.name}</strong>
              <span>{memory(p.memory)}</span>
              <small>{elapsed(p.idleSeconds!)}</small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="explain">{data.live.counters ? '暂无符合条件的进程。' : '进程读数不可用。'}</p>
      )}
      {list.length > 0 && <p className="instrument-note">所有显卡 · 可能包含正常的模型缓存</p>}
    </section>
  )
}

export function Insights({ data, gpu, detail, paused }: View & { paused: boolean }) {
  const long = data.live.time - data.history.start > 86400000
  const [text, setPrice] = useState(() => stored('pulse.price') ?? '')
  const price = text.trim() !== '' && Number.isFinite(+text) && +text >= 0 ? +text : undefined
  const r = data.history.insights
  if (!r) return <section className="panel instrument">采集服务尚未提供洞察数据。</section>
  const summaries = (
    <div className="insight-summaries">
      <HealthInsights data={data} gpu={gpu} paused={paused} />
      <AppDaily paused={paused} />
    </div>
  )
  if (!gpu || (gpu.unified && !data.history.stats.power))
    return (
      <>
        <div className="insight-reports">
          <section className="panel instrument host-activity">
            <SectionTitle icon={Activity}>主机活动</SectionTitle>
            <p className="explain">
              {gpu?.unified ? '当前没有 GPU 功耗样本。' : '未读到 GPU，暂时无法估算显卡能耗。'}CPU
              平均利用率 {percent(data.history.stats.cpu?.avg)}。
            </p>
            <Trend data={data} k="cpu" />
            {gpu && data.history.stats.gpu && (
              <>
                <p className="instrument-note">GPU 平均利用率 {percent(data.history.stats.gpu.avg)}</p>
                <Trend data={data} k="gpu" />
              </>
            )}
          </section>
          <RunReview data={data} gpu={gpu} paused={paused} />
        </div>
        {summaries}
        <Findings report={r} long={long} data={data} />
      </>
    )
  return (
    <>
      <div className="insight-reports">
        <section className="panel instrument energy-hero">
          <div className="energy-main">
            <SectionTitle
              icon={Zap}
              aside={
                <button className="link" onClick={() => detail('power')}>
                  {shortName(gpu.name)} <ArrowUpRight size={16} />
                </button>
              }
            >
              显卡用电估算
            </SectionTitle>
            <div className="energy-total">
              <Rolling text={energy(r.energyWh)} />
              <span>{price != null && charge(r.energyWh, price)}</span>
            </div>
            <p className="instrument-note">有效采样 {elapsed(r.energySec)} · 仅计显卡，跳过缺测时段</p>
            <div className="power-heading">
              <span>显卡功耗</span>
              <span>均值 {quantity(data.history.stats.power?.avg, 'W', 1)}</span>
            </div>
            <div className="energy-trace">
              <Trend k="power" data={data} annotate />
            </div>
            <Hours report={r} long={long} />
          </div>
          <div className="today-summary">
            <SectionTitle icon={CalendarClock}>今日累计</SectionTitle>
            <strong>{energy(r.todayWh)}</strong>
            <p className="instrument-note">主机零点起 · 有效 {elapsed(r.todaySec)}</p>
            <label>
              本地电价{' '}
              <span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  placeholder="未设置"
                  aria-label="本地电价"
                  value={text}
                  onChange={(e) => {
                    const v = e.target.value
                    setPrice(v)
                    if (v === '' || +v >= 0) save('pulse.price', v)
                  }}
                />{' '}
                元/kWh
              </span>
            </label>
            <p className="instrument-note">
              {price == null
                ? text
                  ? '请输入非负单价。'
                  : '填写单价后估算电费，仅存于此浏览器。'
                : '今日预估电费 ' + charge(r.todayWh, price)}
            </p>
            <Efficiency report={r} />
          </div>
        </section>
        <RunReview data={data} gpu={gpu} paused={paused} />
      </div>
      {summaries}
      <div className="insight-usage">
        <section className="panel instrument workload">
          <SectionTitle
            icon={Activity}
            help={
              <Help title="算力使用时长" hint="各项分别按有效采样统计，时段可能重叠。">
                <p>
                  <strong>GPU 利用率</strong> 达到 10% 计为活跃，达到 90%
                  计为高载。「最长连续高载」只取持续时间最长的一段。
                </p>
                <p>
                  <strong>计算引擎</strong> 利用率达到 10%
                  计为活跃。多种任务都能占用该引擎，具体任务数和队列进度可在已接入的应用详情中查看。
                </p>
                <p>
                  <strong>轻载高显存</strong> 指 GPU 利用率低于 10%，同时可用显存不超过总量的一半。
                </p>
                <p>各项分别按有效采样时长计算，时段可能重叠。</p>
              </Help>
            }
            aside={
              !gpu.unified && (
                <span>所选时段 · 显存峰值 {quantity(data.history.stats.vram?.max, 'GiB', 2)}</span>
              )
            }
          >
            算力使用
          </SectionTitle>
          <div className="workload-grid">
            {(
              [
                ['GPU 活跃', r.activeSec, r.loadSec],
                ['最长连续高载', r.longestBusySec, r.loadSec],
                ['计算引擎活跃', r.computeSec, r.computeCoverageSec],
                ['轻载高显存', r.residentSec, r.residencyCoverageSec],
              ] as const
            ).map(([title, n, valid]) => (
              <div key={title}>
                <span>{title}</span>
                <strong>{valid > 0 ? elapsed(n) : '—'}</strong>
                <div className="workload-bar">
                  {valid > 0 && <i style={{ width: Math.min(100, (n * 100) / valid) + '%' }} />}
                </div>
                <small>有效采样 {elapsed(valid)}</small>
              </div>
            ))}
          </div>
        </section>
        <Findings report={r} long={long} data={data} gpu={gpu} />
      </div>
      <div className="instruments insight-grid">
        <section className="panel instrument">
          <SectionTitle icon={Clock} aside={<span>有效 {elapsed(r.loadSec)}</span>}>
            负载分布
          </SectionTitle>
          {r.loadSec > 0 ? (
            <>
              <div className="time-share" aria-hidden>
                <i style={{ width: (r.idleSec * 100) / r.loadSec + '%' }} />
                <i style={{ width: (r.busySec * 100) / r.loadSec + '%' }} />
              </div>
              <div className="time-labels">
                {[
                  ['轻载 · 低于 10%', r.idleSec],
                  ['工作', Math.max(0, r.loadSec - r.idleSec - r.busySec)],
                  ['高载 · 90% 起', r.busySec],
                ].map(([label, n]) => (
                  <div key={label}>
                    {label}
                    <strong>{elapsed(n as number)}</strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="instrument-note">等待连续的 GPU 利用率采样</p>
          )}
          <p className="instrument-note">
            <BatteryCharging size={16} /> 轻载用电 {energy(r.idleWh)} · 有效 {elapsed(r.idleEnergySec)}
          </p>
        </section>
        <TaskMeter gpu={gpu} data={data} paused={paused} price={price} />
        <Diagnosis gpu={gpu} data={data} />
        {(!data.live.system.platform || data.live.system.platform === 'windows') && (
          <Residents data={data} />
        )}
      </div>
    </>
  )
}
