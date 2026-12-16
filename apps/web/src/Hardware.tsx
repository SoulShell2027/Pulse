import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  CircuitBoard,
  ChevronRight,
  HardDrive,
  History,
  MemoryStick,
  Network,
  Thermometer,
  type LucideIcon,
} from 'lucide-react'
import { BoardExplorer } from './BoardExplorer'
import { Help } from './Help'
import { GraphicsBoard, MemoryModule, DriveModule, NetworkModule } from './PartVisuals'
import {
  engines,
  duration,
  fmt,
  metrics,
  percent,
  shortName,
  value,
  type Adapter,
  type Drive,
  type EngineValues,
  type GPU,
  type Metric,
  type Sys,
} from './model'
import { Cooling, ProcessorMap, sensorState } from './Cooling'
import { SensorWatch } from './SensorWatch'
import { HealthPanel } from './HardwareHealth'
import { Rolling } from './Rolling'
import type { View } from './Trends'
import './hardware-details.css'

export function quantity(n: number | undefined, unit: string, digits = 0) {
  return n == null ? '—' : fmt(n, digits) + (unit.startsWith('%') ? '' : ' ') + unit
}
const style = (vars: Record<string, string | number>) => vars as CSSProperties
const bounded = (n: number) => Math.max(0, Math.min(1, n))

export function SectionTitle({
  icon: Icon,
  children,
  help,
  aside,
}: {
  icon: LucideIcon
  children: ReactNode
  help?: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="instrument-title">
      <div className="instrument-heading">
        <h2>
          <Icon size={21} />
          {children}
        </h2>
        {help}
      </div>
      {aside}
    </div>
  )
}

function MetricStrip({
  view,
  ids,
  labels = {},
}: {
  view: View
  ids: Metric[]
  labels?: Partial<Record<Metric, string>>
}) {
  return (
    <div className="strip">
      {ids.map((k) => {
        const m = metrics[k],
          n = view.gpu?.values[k] ?? view.data.live.system.values[k]
        return (
          <button
            key={k}
            aria-label={m.title + ' ' + quantity(n, m.unit, m.places)}
            disabled={!view.data.history.stats[k]}
            onClick={() => view.detail(k)}
          >
            <span>
              {labels[k] ?? m.title}
              {view.data.history.stats[k] && <ChevronRight size={13} />}
            </span>
            <strong>
              <Rolling text={value(k, n)} />
              {n != null && <small>{m.unit}</small>}
            </strong>
          </button>
        )
      })}
    </div>
  )
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="hardware-facts">
      {rows.map(([name, v]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function EngineBars({ values, detail }: { values: EngineValues; detail?: (k: Metric) => void }) {
  return (
    <div className="engine-bars">
      {engines.map((k) => {
        const m = metrics[k],
          n = values[k]
        const inner = (
          <>
            <span>{m.title}</span>
            <span className="engine-track">
              {n != null && (
                <i style={{ width: bounded(n / 100) * 100 + '%', backgroundColor: m.color }} />
              )}
            </span>
            <b>{percent(n)}</b>
          </>
        )
        return detail && n != null ? (
          <button key={k} onClick={() => detail(k)}>
            {inner}
          </button>
        ) : (
          <div key={k}>{inner}</div>
        )
      })}
    </div>
  )
}

function Flow({ n }: { n?: number }) {
  const id = useId()
  // Parallel traces converge at the center link. Only measured traffic lights the moving strokes.
  const level = bounded(Math.log1p(n ?? 0) / Math.log(1025))
  return (
    <svg
      className="flow-link"
      data-still={!n || undefined}
      viewBox="0 0 320 120"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={style({ '--signal': n ? 0.35 + level * 0.65 : 0, '--travel': 3.2 - 2.5 * level + 's' })}
    >
      <defs>
        <linearGradient id={id}>
          <stop stopColor="currentColor" stopOpacity=".04" />
          <stop offset=".65" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".4" />
        </linearGradient>
      </defs>
      {Array.from({ length: 13 }, (_, i) => {
        const y = i - 6
        const d =
          'M0 ' +
          (60 + y * 8.5) +
          ' C120 ' +
          (60 + y * 8.5) +
          ' 132 ' +
          (60 - y * 6) +
          ' 200 ' +
          (60 - y * 4) +
          ' S270 ' +
          (60 + y * 1.7) +
          ' 320 ' +
          (60 + y * 1.7)
        return (
          <g key={i} fill="none">
            <path d={d} stroke={'url(#' + id + ')'} opacity=".37" />
            <path
              d={d}
              className="stream-line"
              pathLength="100"
              style={{ animationDelay: -(i * 1.47) + 's' }}
            />
          </g>
        )
      })}
    </svg>
  )
}
function Interconnect({ view, gpu }: { view: View; gpu: GPU }) {
  const v = gpu.values
  return (
    <section className="panel interconnect">
      {(['pcieRx', 'pcieTx'] as const).map((key, i) => (
        <button
          key={key}
          onClick={() => view.detail(key)}
          disabled={v[key] == null}
          className={'link-rate link-rate-' + i}
        >
          <span>{i ? '显卡发送' : '显卡接收'}</span>
          <strong>
            <Rolling text={fmt(v[key], 1)} />
            {v[key] != null && <small>MiB/s</small>}
          </strong>
        </button>
      ))}
      <div className="bus-map">
        <Flow n={v.pcieRx} />
        <div>
          <span>PCIe</span>
          <strong>
            {v.pcieGen == null ? '—' : v.pcieGen + '.0'} ×{v.pcieWidth ?? '—'}
          </strong>
          <small>
            最高 {v.pcieGenMax == null ? '—' : v.pcieGenMax + '.0'} ×{v.pcieWidthMax ?? '—'}
          </small>
        </div>
        <Flow n={v.pcieTx} />
      </div>
    </section>
  )
}

function Graphics({ gpu, view }: { gpu: GPU; view: View }) {
  const v = gpu.values
  const flag = (n?: number) => (n == null ? '—' : n ? '已触发' : '未触发')
  const limited = v.powerCap || v.thermal || v.powerBrake
  return (
    <section
      id="part-gpu"
      tabIndex={-1}
      className="panel instrument"
      style={style({ '--accent': 'var(--iris)' })}
    >
      <SectionTitle icon={CircuitBoard} aside={<span>GPU {gpu.index}</span>}>
        {shortName(gpu.name)}
      </SectionTitle>
      <GraphicsBoard key={gpu.index} gpu={gpu} view={view} />
      <MetricStrip
        view={view}
        ids={['gpu', 'vram', 'temp']}
        labels={{ gpu: 'GPU 负载', temp: '核心温度' }}
      />
      <EngineBars values={{ ...gpu.engines, encode: v.encode, decode: v.decode }} detail={view.detail} />
      <MetricStrip view={view} ids={['smClock', 'memClock', 'videoClock']} />
      <details className="readout gpu-readout">
        <summary>显存与 PCIe 链路</summary>
        <span className="readout-help">
          <Help title="显存与 PCIe 链路" hint="显存活动率反映读写时长，BAR1 表示映射窗口。">
            <p>显存活动率是采样期间显存发生读写的时间占比。查看已用容量，请看「显存占用」。</p>
            <p>BAR1 是主机访问显存的映射窗口。计算显存占用时无需加上 BAR1 已用量。</p>
          </Help>
        </span>
        <MetricStrip
          view={view}
          ids={['bus', 'pcieSpeed', 'pcieWidth']}
          labels={{ pcieSpeed: '每通道速率' }}
        />
        <Facts
          rows={[
            ['显存位宽', quantity(v.memBus, 'bit')],
            ['最高显存频率', quantity(v.memClockMax, 'MHz')],
            ['BAR1 已用', quantity(v.barUsed, 'GiB', 2)],
            ['BAR1 总量', quantity(v.barTotal, 'GiB', 2)],
            ['PCIe 累计重放', quantity(v.pcieReplays, '次')],
          ]}
        />
      </details>
      <details className="readout gpu-readout">
        <summary>{limited ? '限频信号已触发 · ' : ''}功耗、散热与纠错</summary>
        <span className="readout-help">
          <Help title="功耗、散热与纠错" hint="是否触发限频以驱动报告为准。">
            <p>温度上限由设备报告。判断是否已经限频，请看驱动报告的功耗限频、温度限频和外部供电限制。</p>
            <p>计算和图形上下文都包含空闲进程。同一进程可能同时出现在两组中。</p>
            <p>驱动重新加载后，累计值可能重置。没有读数的指标显示为「—」或隐藏。</p>
          </Help>
        </span>
        <MetricStrip view={view} ids={['power', 'instant', 'memTemp']} />
        <MetricStrip view={view} ids={['powerHeadroom', 'fanRPM']} labels={{ fanRPM: '风扇 1 · NVML' }} />
        <Facts
          rows={[
            ['生效功耗上限', quantity(gpu.limit || undefined, 'W')],
            ['默认功耗上限', quantity(v.powerDefault, 'W')],
            [
              '驱动允许范围',
              v.powerMin == null || v.powerMax == null
                ? '—'
                : fmt(v.powerMin, 0) + '–' + quantity(v.powerMax, 'W'),
            ],
            ['平均功耗 · 1 秒', quantity(v.average, 'W', 1)],
            ...gpuThermals(gpu),
            ['性能状态', v.pstate != null ? 'P' + v.pstate : '—'],
            ['功耗限频', flag(v.powerCap)],
            ['温度限频', flag(v.thermal)],
            ['外部供电限制', flag(v.powerBrake)],
            ['累计功耗限频', quantity(v.powerCapSec, '秒', 1)],
            ['累计供电限制', quantity(v.powerBrakeSec, '秒', 1)],
            ['累计软件温度限频', quantity(v.thermalSec, '秒', 1)],
            ['累计硬件温度限频', quantity(v.hwThermalSec, '秒', 1)],
            ['驱动累计能耗', quantity(v.energyWh, 'Wh', 1)],
            ['编码会话', quantity(v.encoderSessions, '个')],
            ['编码帧率', quantity(v.encoderFPS, 'fps')],
            ['编码延迟', quantity(v.encoderLatency, 'ms', 2)],
            ['计算上下文', quantity(v.computeContexts, '个进程')],
            ['图形上下文', quantity(v.graphicsContexts, '个进程')],
            ['ECC 纠错', v.ecc == null ? '—' : v.ecc ? '已开启' : '已关闭'],
            ['已纠正 / 未纠正', fmt(v.eccCorrected, 0) + ' / ' + fmt(v.eccUncorrected, 0)],
          ]}
        />
      </details>
    </section>
  )
}

function gpuThermals(gpu: GPU): [string, string][] {
  const v = gpu.values
  const rows: [string, string][] = []
  if (v.hotSpot != null) rows.push(['GPU 热点', quantity(v.hotSpot, '°C', 1)])
  if (v.maxOperatingTemp != null) rows.push(['核心工作温度上限', quantity(v.maxOperatingTemp, '°C')])
  if (v.maxMemoryTemp != null) rows.push(['显存工作温度上限', quantity(v.maxMemoryTemp, '°C')])
  if (v.slowdownTemp != null) rows.push(['降频温度阈值', quantity(v.slowdownTemp, '°C')])
  if (v.shutdownTemp != null) rows.push(['关机温度阈值', quantity(v.shutdownTemp, '°C')])
  for (const fan of gpu.fans ?? []) {
    if (fan.index > 0) rows.push(['风扇 ' + (fan.index + 1) + ' · NVML', quantity(fan.rpm, 'RPM')])
  }
  return rows
}

function Transfers({ left, right, names }: { left?: number; right?: number; names: [string, string] }) {
  return (
    <div className="transfer">
      {[left, right].map((n, i) => (
        <div key={i}>
          {i ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
          <span>{names[i]}</span>
          <strong>{quantity(n, 'MiB/s', 2)}</strong>
          <i
            aria-hidden
            style={style({
              '--signal': n ? 1 : 0,
              '--travel': 3.5 - bounded(Math.log1p(n ?? 0) / 8) * 3 + 's',
            })}
          />
        </div>
      ))}
    </div>
  )
}
const health: Record<string, string> = {
  Healthy: '正常',
  Unhealthy: '异常',
  Warning: '注意',
  Unknown: '未知',
}
function lifetimeSize(gib?: number) {
  return gib != null && gib >= 1024 ? quantity(gib / 1024, 'TiB', 2) : quantity(gib, 'GiB', 2)
}
function nvmeWarnings(flags: number) {
  const warnings = ['备用空间不足', '温度越界', '可靠性下降', '只读状态', '易失性存储备份异常']
  const active = warnings.filter((_, i) => (flags & (1 << i)) !== 0)
  if (flags & ~31) active.push('其他控制器警告')
  return active.join('、')
}
function hasNvmeReadings({ values: v }: Drive) {
  return (
    v.spare != null ||
    v.readGiB != null ||
    v.writeGiB != null ||
    v.mediaErrors != null ||
    v.criticalWarning != null
  )
}
function Storage({ drive }: { drive: Drive }) {
  const v = drive.values
  return (
    <div className="device-unit">
      <h3>
        磁盘 {drive.name} <small>{drive.model}</small>
      </h3>
      <DriveModule drive={drive} />
      <Transfers left={v.read} right={v.write} names={['读取', '写入']} />
      <Facts
        rows={[
          ['操作', quantity(v.iops, 'IOPS')],
          ['响应', quantity(v.latency, 'ms', 2)],
          ['队列', quantity(v.queue, '项', 1)],
          ['状态', health[drive.health ?? ''] ?? '—'],
          ['温度', quantity(v.temp, '°C')],
          ['已磨损', quantity(v.wear, '%')],
          ['通电', quantity(v.hours, '小时')],
        ]}
      />
      {!!v.criticalWarning && (
        <p className="instrument-note drive-warning">{nvmeWarnings(v.criticalWarning)}</p>
      )}
      {hasNvmeReadings(drive) && (
        <details className="readout">
          <summary>
            NVMe 寿命与错误{v.mediaErrors ? ' · 介质错误 ' + fmt(v.mediaErrors, 0) + ' 次' : ''}
          </summary>
          <Facts
            rows={[
              ['累计读取', lifetimeSize(v.readGiB)],
              ['累计写入', lifetimeSize(v.writeGiB)],
              ['剩余备用空间', quantity(v.spare, '%')],
              ['备用空间阈值', quantity(v.spareThreshold, '%')],
              ['控制器忙碌', quantity(v.busyMin, '分钟')],
              ['通电次数', quantity(v.powerCycles, '次')],
              ['非安全关机', quantity(v.unsafeShutdowns, '次')],
              ['介质错误', quantity(v.mediaErrors, '次')],
              ['错误日志', quantity(v.errorEntries, '条')],
              ...(drive.thermometers ?? []).map((t): [string, string] => [
                '温度探头 ' + t.number,
                quantity(t.degrees, '°C'),
              ]),
              ...(v.warningMinutes == null
                ? []
                : [['警告温度累计', quantity(v.warningMinutes, '分钟')] as [string, string]]),
              ...(v.criticalMinutes == null
                ? []
                : [['临界温度累计', quantity(v.criticalMinutes, '分钟')] as [string, string]]),
            ]}
          />
        </details>
      )}
    </div>
  )
}
function Interface({ adapter }: { adapter: Adapter }) {
  const v = adapter.values
  const usage = (n?: number, link?: number) =>
    percent(n == null || !link ? undefined : (n * 8 * 1024 * 1024) / 10000 / link, 2)
  return (
    <div className="device-unit">
      <h3>{adapter.name}</h3>
      <NetworkModule adapter={adapter} />
      <Transfers left={v.rx} right={v.tx} names={['下行', '上行']} />
      <Facts
        rows={[
          ['累计接收', quantity(v.rxTotal, 'GiB', 2)],
          ['累计发送', quantity(v.txTotal, 'GiB', 2)],
          ['接收链路', quantity(v.rxLink, 'Mb/s')],
          ['发送链路', quantity(v.txLink, 'Mb/s')],
          ['接收包速率', quantity(v.rxPackets, '包/秒', 1)],
          ['发送包速率', quantity(v.txPackets, '包/秒', 1)],
          ['下行占用', usage(v.rx, v.rxLink)],
          ['上行占用', usage(v.tx, v.txLink)],
          ['收发错误', quantity(v.netErrors, '包/秒', 2)],
          ['收发丢弃', quantity(v.netDiscards, '包/秒', 2)],
          ['累计接收错误', quantity(v.rxErrors, '包')],
          ['累计发送错误', quantity(v.txErrors, '包')],
          ['累计接收丢弃', quantity(v.rxDiscards, '包')],
          ['累计发送丢弃', quantity(v.txDiscards, '包')],
        ]}
      />
    </div>
  )
}

function MemorySlots({ sys }: { sys: Sys }) {
  const temps = (sys.sensors ?? []).filter(
    (s) =>
      !s.rawOnly &&
      s.unit === '°C' &&
      /^\/memory\/dimm\/\d+\/temperature\/0$/i.test(s.id ?? '') &&
      /^DIMM #\d+$/i.test(s.name),
  )
  if (!sys.modules?.length && !temps.length) return null
  return (
    <details className="readout">
      <summary>内存条与插槽{sys.modules?.length ? ' · ' + sys.modules.length + ' 条' : ''}</summary>
      {!!sys.modules?.length && (
        <ul className="memory-slots">
          {sys.modules.map((d, i) => (
            <li key={i}>
              <span>
                {d.slot || '插槽未标注'}
                <small>{d.model}</small>
              </span>
              <strong>{quantity(d.capacity, 'GiB', d.capacity % 1 ? 1 : 0)}</strong>
              <span>{quantity(d.speed, 'MT/s')}</span>
              <span>{quantity(d.millivolts, 'mV')}</span>
            </li>
          ))}
        </ul>
      )}
      {!!temps.length && (
        <>
          <Facts rows={temps.map((s) => [s.name, quantity(s.value, '°C', 1)])} />
          <p className="instrument-note">温度传感器与插槽的对应关系尚未确认。</p>
        </>
      )}
    </details>
  )
}

const eventNames = { 12: '系统已启动', 13: '系统开始关机', 41: '检测到上次未正常关机' }
function SystemActivity({ sys }: { sys: Sys }) {
  const events = sys.bootEvents
  return (
    <section className="panel instrument">
      <SectionTitle
        icon={History}
        aside={<span>持续运行 {duration(sys.uptime)}</span>}
        help={
          !!events?.length && (
            <Help title="开关机记录" hint="事件时间按浏览器所在时区显示。">
              <p>
                时间按当前浏览器所在的时区显示。事件 12 表示 Windows 已启动，事件 13 表示系统开始关机。
              </p>
              <p>事件 41 的时间是下次启动时发现异常的时刻。仅凭这条记录无法确定断电时间或原因。</p>
            </Help>
          )
        }
      >
        开关机记录
      </SectionTitle>
      {events?.length ? (
        <details className="readout">
          <summary>Windows 系统事件 · 最近 {events.length} 条</summary>
          <ol className="boot-events">
            {events.map(({ id, at }, i) => (
              <li key={i} data-warning={id === 41 || undefined}>
                <strong>{eventNames[id]}</strong>
                <small>事件 {id}</small>
                <time dateTime={new Date(at).toISOString()}>
                  {new Date(at).toLocaleString('zh-CN', { hourCycle: 'h23' })}
                </time>
              </li>
            ))}
          </ol>
        </details>
      ) : (
        <p className="instrument-note">暂未读到 Windows 开关机事件。</p>
      )}
    </section>
  )
}

export function Hardware(view: View) {
  const [browsing, browse] = useState(false)
  const { data, gpu } = view,
    sys = data.live.system
  const used = sys.total > 0 && sys.values.ram != null ? sys.values.ram / sys.total : undefined
  const measured = (...ids: Metric[]) => ids.filter((k) => sys.values[k] != null || data.history.stats[k])
  const boardTemps = measured('pchTemp', 'vrmTemp')
  const tcp =
    sys.values.tcp4Retransmits != null ||
    sys.values.tcp6Retransmits != null ||
    sys.values.tcp4Connections != null ||
    sys.values.tcp6Connections != null
  return (
    <>
      <BoardExplorer {...view} />
      {sys.health && <HealthPanel health={sys.health} />}
      <SensorWatch key={sys.name} sys={sys} now={data.live.time} browsing={browsing} browse={browse} />
      <div className={'instruments' + (!gpu ? ' single' : '')}>
        <section id="part-cpu" tabIndex={-1} className="panel instrument">
          <SectionTitle icon={Cpu} aside={<span>{sys.threads} 线程</span>}>
            {sys.cpu || '处理器'}
          </SectionTitle>
          <MetricStrip
            view={view}
            ids={['cpu', 'cpuMHz', 'cpuUtility']}
            labels={{ cpu: 'CPU 负载', cpuMHz: '频率', cpuUtility: '性能利用率' }}
          />
          <ProcessorMap sys={sys} />
          {(sys.values.cpuActualMHz != null || sys.values.cpuPerformanceLimit != null) && (
            <Facts
              rows={[
                ['实际频率 · Windows', quantity(sys.values.cpuActualMHz, 'MHz')],
                ['性能上限 · Windows', percent(sys.values.cpuPerformanceLimit)],
              ]}
            />
          )}
          {!!measured('pLoad', 'eLoad').length && (
            <MetricStrip
              view={view}
              ids={['pLoad', 'eLoad']}
              labels={{ pLoad: '性能核 · P 组', eLoad: '能效核 · E 组' }}
            />
          )}
        </section>
        {gpu && <Graphics gpu={gpu} view={view} />}
      </div>
      {gpu && <Interconnect view={view} gpu={gpu} />}
      <section
        id="part-ram"
        tabIndex={-1}
        className="panel instrument ram-map"
        style={style({ '--accent': 'var(--violet)' })}
      >
        <SectionTitle
          icon={MemoryStick}
          help={
            !!sys.modules?.length && (
              <Help title="内存条与插槽" hint="内存条的速率和电压取自固件配置。">
                <p>固件提供插槽、容量、速率和电压等配置信息。实际运行速率和电压可能变化。</p>
                <p>温度按传感器编号列出，仅凭编号无法确认传感器对应哪个插槽。</p>
              </Help>
            )
          }
          aside={
            <span>
              {percent(used == null ? undefined : used * 100)} · 共 {fmt(sys.total)} GiB
            </span>
          }
        >
          物理内存
        </SectionTitle>
        <MemoryModule used={used} view={view} />
        <MetricStrip
          view={view}
          ids={['ram', 'available', 'cache', 'commit', 'commitLimit', 'pagesIn', ...measured('dimmTemp')]}
          labels={{ ram: '已使用', available: '可用', cache: '缓存', commit: '已提交' }}
        />
        <MemorySlots sys={sys} />
      </section>
      <section
        id="part-disk"
        tabIndex={-1}
        className="panel instrument"
        style={style({ '--accent': 'var(--cyan)' })}
      >
        <SectionTitle
          icon={HardDrive}
          aside={<span>物理磁盘合计</span>}
          help={
            !!sys.drives?.length && (
              <Help title="磁盘健康与读写" hint="健康读数约每 30 秒刷新。">
                <p>
                  健康读数约每 30 秒刷新。磨损比例来自硬盘寿命估计。没有读写时，磁盘可能不提供响应时间。
                </p>
                {sys.drives.some(hasNvmeReadings) && (
                  <>
                    <p>
                      NVMe 累计读写量来自控制器记录的主机数据。非安全关机表示磁盘断电前未收到关机通知。
                    </p>
                    <p>控制器分别统计错误日志条数和介质错误次数。判断介质异常时，请查看「介质错误」。</p>
                    {sys.drives.some((d) => d.thermometers?.length) && (
                      <p>温度探头沿用控制器的原始编号。具体测温位置由厂商定义。</p>
                    )}
                  </>
                )}
              </Help>
            )
          }
        >
          存储
        </SectionTitle>
        <MetricStrip
          view={view}
          ids={['read', 'write', 'iops', 'latency', 'queue', ...measured('driveTemp')]}
          labels={{ iops: '每秒操作', latency: '平均响应' }}
        />
        <div className="devices">
          {sys.drives?.map((d) => (
            <Storage key={d.id} drive={d} />
          ))}
        </div>
        {!sys.drives?.length && (
          <p className="instrument-note">物理磁盘读数尚不可用。各卷容量见设备信息。</p>
        )}
      </section>
      <div className="instruments">
        <section id="part-net" tabIndex={-1} className="panel instrument">
          <SectionTitle
            icon={Network}
            help={
              (!!sys.adapters?.length || tcp) && (
                <Help title="网络接口" hint="网卡计数按接口显示，TCP 活动按整机统计。">
                  {!!sys.adapters?.length && (
                    <p>
                      网卡累计量来自系统计数器，重连或重启后可能重置。错误和丢弃只反映本机网卡的状态。
                    </p>
                  )}
                  {tcp && (
                    <p>
                      Windows 按协议统计整台主机的 TCP
                      活动，包含本机连接。重传速率无法直接换算为端到端丢包率。
                    </p>
                  )}
                </Help>
              )
            }
          >
            网络接口
          </SectionTitle>
          <MetricStrip view={view} ids={['rx', 'tx', ...measured('netErrors', 'netDiscards')]} />
          {tcp && (
            <details className="readout">
              <summary>主机 TCP 连接与重传</summary>
              <Facts
                rows={[
                  ['IPv4 已连接', quantity(sys.values.tcp4Connections, '条')],
                  ['IPv6 已连接', quantity(sys.values.tcp6Connections, '条')],
                  ['IPv4 重传', quantity(sys.values.tcp4Retransmits, '段/秒', 2)],
                  ['IPv6 重传', quantity(sys.values.tcp6Retransmits, '段/秒', 2)],
                ]}
              />
            </details>
          )}
          {sys.adapters?.map((a) => (
            <Interface key={a.name} adapter={a} />
          ))}
          {!sys.adapters?.length && <p className="instrument-note">暂无活动物理网卡读数</p>}
        </section>
        <section
          id="part-cool"
          tabIndex={-1}
          className="panel instrument"
          style={style({ '--accent': 'var(--orange)' })}
        >
          <SectionTitle icon={Thermometer} aside={<span>{sensorState(sys)}</span>}>
            温度与散热
          </SectionTitle>
          {(sys.values.cpuTemp != null ||
            sys.values.cpuPower != null ||
            data.history.stats.cpuTemp ||
            data.history.stats.cpuPower) && <MetricStrip view={view} ids={['cpuTemp', 'cpuPower']} />}
          {!!boardTemps.length && <MetricStrip view={view} ids={boardTemps} />}
          <Cooling view={view} browse={() => browse(true)} />
        </section>
      </div>
      <SystemActivity sys={sys} />
    </>
  )
}
