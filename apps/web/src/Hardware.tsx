import { useState, useId, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Cpu,
  CircuitBoard,
  ChevronRight,
  HardDrive,
  MemoryStick,
  Network,
  Thermometer,
  type LucideIcon,
} from 'lucide-react'
import { Gauge } from '@pulse/ui'
import {
  engines,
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
import { Rolling } from './Rolling'
import type { View } from './Trends'

export function quantity(n: number | undefined, unit: string, digits = 0) {
  return n == null ? '—' : fmt(n, digits) + (unit.startsWith('%') ? '' : ' ') + unit
}
const style = (vars: Record<string, string | number>) => vars as CSSProperties
const bounded = (n: number) => Math.max(0, Math.min(1, n))

export function SectionTitle({
  icon: Icon,
  children,
  aside,
}: {
  icon: LucideIcon
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="instrument-title">
      <h2>
        <Icon size={21} />
        {children}
      </h2>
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
function Cores({ sys }: { sys: Sys }) {
  const [chosen, choose] = useState<string>()
  const cores = sys.cores ?? []
  const hottest = cores.filter((c) => c.load != null).sort((a, b) => b.load! - a.load!)[0]
  const picked = cores.find((c) => c.id === chosen)
  const selected = picked ?? hottest
  if (!cores.length) return <p className="instrument-note">正在等待分线程性能计数器</p>
  return (
    <>
      <div className="core-matrix" role="group" aria-label="各逻辑处理器负载">
        {cores.map((core, i) => {
          const label = '线程 ' + core.id + ' · ' + percent(core.load) + ' · ' + quantity(core.mhz, 'MHz')
          return (
            <button
              aria-pressed={picked === core}
              key={core.id}
              aria-label={label}
              title={label}
              onClick={() => choose(picked === core ? undefined : core.id)}
              style={style({ '--util': bounded((core.load ?? 0) / 100), '--phase': -i * 1.11 + 's' })}
            >
              <span>{core.id}</span>
              <strong>{percent(core.load, 0)}</strong>
            </button>
          )
        })}
      </div>
      {selected && (
        <p className="instrument-note">
          {picked ? '已选' : '最忙'}线程 {selected.id} · {percent(selected.load)} ·{' '}
          {quantity(selected.mhz, 'MHz')}
          {picked && (
            <button className="link" onClick={() => choose(undefined)}>
              恢复跟随
            </button>
          )}
        </p>
      )}
    </>
  )
}

function Graphics({ gpu, view }: { gpu: GPU; view: View }) {
  const v = gpu.values
  const flag = (n?: number) => (n == null ? '—' : n ? '已触发' : '未触发')
  const limited = v.powerCap || v.thermal || v.powerBrake
  return (
    <section className="panel instrument" style={style({ '--accent': 'var(--iris)' })}>
      <SectionTitle icon={CircuitBoard} aside={<span>GPU {gpu.index}</span>}>
        {shortName(gpu.name)}
      </SectionTitle>
      <MetricStrip
        view={view}
        ids={['gpu', 'vram', 'temp']}
        labels={{ gpu: 'GPU 负载', temp: '核心温度' }}
      />
      <EngineBars values={{ ...gpu.engines, encode: v.encode, decode: v.decode }} detail={view.detail} />
      <MetricStrip view={view} ids={['smClock', 'memClock', 'videoClock']} />
      <details className="readout">
        <summary>{limited ? '限频信号已触发 · ' : ''}功耗、散热与纠错</summary>
        <MetricStrip view={view} ids={['power', 'instant', 'memTemp']} />
        <Facts
          rows={[
            ['功耗上限', quantity(gpu.limit || undefined, 'W')],
            ['平均功耗 · 1 秒', quantity(v.average, 'W', 1)],
            ['性能状态', v.pstate != null ? 'P' + v.pstate : '—'],
            ['风扇 0', quantity(v.fanRPM, 'RPM')],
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
        <p className="instrument-note">
          上下文统计含空闲进程，两类可能重叠。累计值来自驱动，重载后可能重置。显存温度、风扇 RPM 与 ECC
          等未报告的项目显示为「—」。
        </p>
      </details>
    </section>
  )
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
function Storage({ drive }: { drive: Drive }) {
  const v = drive.values
  return (
    <div className="device-unit">
      <h3>
        磁盘 {drive.name} <small>{drive.model}</small>
      </h3>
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
      <Transfers left={v.rx} right={v.tx} names={['下行', '上行']} />
      <Facts
        rows={[
          ['累计接收', quantity(v.rxTotal, 'GiB', 2)],
          ['累计发送', quantity(v.txTotal, 'GiB', 2)],
          ['接收链路', quantity(v.rxLink, 'Mb/s')],
          ['发送链路', quantity(v.txLink, 'Mb/s')],
          ['下行占用', usage(v.rx, v.rxLink)],
          ['上行占用', usage(v.tx, v.txLink)],
        ]}
      />
    </div>
  )
}

export function Hardware(view: View) {
  const { data, gpu } = view,
    sys = data.live.system
  const used = sys.total > 0 && sys.values.ram != null ? sys.values.ram / sys.total : undefined
  return (
    <>
      {gpu && <Interconnect view={view} gpu={gpu} />}
      <div className={'instruments' + (!gpu ? ' single' : '')}>
        <section className="panel instrument">
          <SectionTitle icon={Cpu} aside={<span>{sys.threads} 线程</span>}>
            {sys.cpu || '处理器'}
          </SectionTitle>
          <MetricStrip
            view={view}
            ids={['cpu', 'cpuMHz', 'cpuUtility']}
            labels={{ cpu: 'CPU 负载', cpuMHz: '频率', cpuUtility: '性能利用率' }}
          />
          <Cores sys={sys} />
        </section>
        {gpu && <Graphics gpu={gpu} view={view} />}
      </div>
      <section className="panel instrument ram-map" style={style({ '--accent': 'var(--violet)' })}>
        <SectionTitle
          icon={MemoryStick}
          aside={
            <span>
              {percent(used == null ? undefined : used * 100)} · 共 {fmt(sys.total)} GiB
            </span>
          }
        >
          物理内存
        </SectionTitle>
        {used != null && <Gauge value={used * 100} color="var(--violet)" />}
        <MetricStrip
          view={view}
          ids={['ram', 'available', 'cache', 'commit', 'commitLimit', 'pagesIn']}
          labels={{ ram: '已使用', available: '可用', cache: '缓存', commit: '已提交' }}
        />
      </section>
      <section className="panel instrument" style={style({ '--accent': 'var(--cyan)' })}>
        <SectionTitle icon={HardDrive} aside={<span>物理磁盘合计</span>}>
          存储
        </SectionTitle>
        <MetricStrip
          view={view}
          ids={['read', 'write', 'iops', 'latency', 'queue']}
          labels={{ iops: '每秒操作', latency: '平均响应' }}
        />
        <div className="devices">
          {sys.drives?.map((d) => (
            <Storage key={d.id} drive={d} />
          ))}
        </div>
        <p className="instrument-note">
          {sys.drives?.length
            ? '健康读数约每 30 秒刷新。磨损比例来自硬盘寿命估计，无读写时可能没有响应时间。'
            : '物理磁盘读数尚不可用。各卷容量见设备信息。'}
        </p>
      </section>
      <div className="instruments">
        <section className="panel instrument">
          <SectionTitle icon={Network}>网络接口</SectionTitle>
          <MetricStrip view={view} ids={['rx', 'tx']} />
          {sys.adapters?.map((a) => (
            <Interface key={a.name} adapter={a} />
          ))}
          <p className="instrument-note">
            {sys.adapters?.length
              ? '累计量来自系统网卡计数器，重连或重启后可能重置。'
              : '暂无活动物理网卡读数'}
          </p>
        </section>
        <section className="panel instrument" style={style({ '--accent': 'var(--orange)' })}>
          <SectionTitle icon={Thermometer}>温度与散热</SectionTitle>
          <MetricStrip view={view} ids={['cpuTemp', 'cpuPower']} />
          {sys.sensors?.length ? (
            <dl className="hardware-facts">
              {sys.sensors.map((s, i) => (
                <div key={s.name + i}>
                  <dt>{s.name}</dt>
                  <dd>{quantity(s.value, s.unit, s.unit === 'RPM' ? 0 : 1)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="explain">
              未读取到扩展传感器。主机上运行的 Libre Hardware Monitor 可通过 WMI 提供 CPU
              核心、主板、风扇或水泵读数，具体取决于硬件支持和读取权限。
            </p>
          )}
        </section>
      </div>
    </>
  )
}
