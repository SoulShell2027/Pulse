import { useCallback, useMemo, useState, type CSSProperties } from 'react'
import { Chart, Dialog, Glyph, Popover } from '@pulse/ui'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Maximize2,
  Minimize2,
  Info,
  ChartLine,
  History as Rewind,
} from 'lucide-react'
import { metrics, keys, value, fmt, sampleTime, type Data, type Metric, type GPU } from './model'
import { HistoryBand } from './Band'
import { Indicator } from './Indicator'
import { Rolling } from './Rolling'
import { HistoryCompare } from './HistoryCompare'
import { Replay } from './Replay'

export type View = { data: Data; gpu?: GPU; detail: (k: Metric) => void }
type ReadProps = { k: Metric; data: Data; gpu?: GPU }

function current(d: Data, g: GPU | undefined, k: Metric) {
  return g?.values[k] ?? d.live.system.values[k]
}

type Link = { time: number | null; owner: string; set: (owner: string, time: number | null) => void }
export function Trend({
  linked,
  k,
  data,
  mini = false,
  zoom = false,
  annotate = false,
}: {
  k: Metric
  data: Data
  linked?: Link
  mini?: boolean
  zoom?: boolean
  annotate?: boolean
}) {
  const m = metrics[k],
    h = data.history,
    stat = h.stats[k]
  const samples = useMemo(() => h.points.map((p) => ({ t: p.t, y: p.v[k] })), [h, k])
  // An averaged bucket is timestamped with its last reading. Its first raw peak can be earlier.
  const start = Math.max(
    h.start,
    Math.min(samples[0]?.t ?? h.start, stat?.peakAt ?? data.live.time, data.live.time - 30000),
  )
  const peak =
    annotate && stat?.peakAt && stat.max > stat.min ? { t: stat.peakAt, y: stat.max } : undefined
  return (
    <Chart
      linked={linked}
      key={k + '-' + (data.live.time - h.start) + '-' + Number(zoom)}
      title={m.title}
      start={start}
      end={data.live.time}
      step={h.step}
      data={samples}
      unit={m.unit}
      color={m.color}
      mini={mini}
      minScale={m.scale}
      cap={m.unit === '%' && k !== 'fan' && k !== 'cpuUtility' ? 100 : undefined}
      fixed={k === 'gpu' && !zoom}
      peak={peak}
      annotate={annotate}
      format={(x) => value(k, x, h.step > 2000)}
    />
  )
}

function Reading({ k, data, gpu, at }: ReadProps & { at?: number | null }) {
  const n = at != null ? data.history.points.find((p) => p.t === at)?.v[k] : current(data, gpu, k)
  return (
    <div className="reading">
      <Rolling text={value(k, n, at != null && data.history.step > 2000)} />
      {n != null && <span>{metrics[k].unit}</span>}
    </div>
  )
}

function Stats({ k, data, full = false }: ReadProps & { full?: boolean }) {
  const s = data.history.stats[k],
    u = metrics[k].unit
  return (
    <div className="stats">
      {(
        [
          ['avg', '平均'],
          ['max', '峰值'],
          ['min', '最低'],
        ] as const
      ).map(
        ([key, label]) =>
          (full || key !== 'min') && (
            <div
              key={key}
              title={key === 'max' && s?.peakAt ? '峰值时间 ' + sampleTime(s.peakAt, data) : undefined}
            >
              <span>{label}</span>
              <strong>
                {value(k, s?.[key], key === 'avg')}
                {s && <small>{u}</small>}
              </strong>
            </div>
          ),
      )}
    </div>
  )
}

function Limit({ k, gpu, data }: ReadProps) {
  const cap =
    k === 'vram'
      ? gpu?.total
      : k === 'power'
        ? gpu?.limit
        : k === 'clock'
          ? gpu?.maxClock
          : k === 'ram'
            ? data.live.system.total
            : undefined
  return cap ? (
    <span className="cap">
      / {fmt(cap, k === 'vram' || k === 'ram' ? 1 : 0)} {metrics[k].unit}
    </span>
  ) : null
}

function Zoom({ zoom, toggle }: { zoom: boolean; toggle: () => void }) {
  const label = zoom ? '还原至 0–100%' : '放大局部波动'
  return (
    <button className="zoom" type="button" title={label} aria-label={label} onClick={toggle}>
      {zoom ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      <span>{zoom ? '还原' : '放大'}</span>
    </button>
  )
}

function MetricPicker({ k, data, onMetric }: ReadProps & { onMetric: (k: Metric) => void }) {
  const { Icon, title, color } = metrics[k]
  return (
    <Popover
      align="left"
      label={'切换趋势指标 · ' + title}
      className="picker"
      trigger={
        <>
          <Icon size={21} color={color} strokeWidth={2.4} />
          {title}
          <ChevronDown size={16} />
        </>
      }
    >
      {keys
        .filter((id) => data.history.stats[id])
        .map((id) => {
          const item = metrics[id]
          return (
            <button
              key={id}
              aria-pressed={k === id}
              data-dismiss
              className="menu-item"
              onClick={() => onMetric(id)}
            >
              <item.Icon size={18} color={item.color} />
              {item.title}
              {id === k && <Check size={16} />}
            </button>
          )
        })}
    </Popover>
  )
}

// Match the driver's memory counter version. Legacy used memory includes the reserve.
function Capacity({ data, gpu, detail }: View) {
  const s = data.live.system,
    k = gpu && !gpu.unified && gpu.total > 0 ? 'vram' : 'ram'
  const total = k === 'vram' ? gpu!.total : s.total,
    used = current(data, gpu, k),
    reserved = k === 'vram' ? (gpu?.values.reserved ?? 0) : 0
  const free =
    (k === 'vram' ? gpu?.values.free : s.values.available) ??
    (used != null && total > 0 ? Math.max(0, total - used - reserved) : undefined)
  const reserveNote = reserved > 0 ? '系统预留 ' + fmt(reserved * 1024, 0) + ' MiB' : ''
  const { Icon, color } = metrics[k]
  return (
    <section className="panel capacity" style={{ '--accent': color } as CSSProperties}>
      <button
        className="allocation"
        onClick={() => detail(k)}
        title={reserveNote || undefined}
        aria-label={
          metrics[k].title +
          '详情，剩余 ' +
          fmt(free, 2) +
          ' GiB，已用 ' +
          fmt(used, 2) +
          ' GiB，' +
          reserveNote
        }
      >
        <span className="card-label">
          <Icon color={color} size={20} />
          {k === 'vram' ? '可用显存' : s.unifiedMemory ? '可用统一内存' : '可用内存'}
          <ChevronRight size={17} />
        </span>
        <div className="reading">
          <Rolling text={fmt(free, 2)} />
          {free != null && <span>GiB</span>}
        </div>
        <div className="capacity-bar" aria-hidden="true">
          {free != null && total > 0 && (
            <>
              <span style={{ width: Math.min(100, ((used ?? 0) * 100) / total) + '%' }} />
              {reserved > 0 && <i style={{ width: (reserved * 100) / total + '%' }} />}
            </>
          )}
        </div>
        <div className="legend">
          <span>已用 {fmt(used, 2)} GiB</span>
          <span>总计 {fmt(total || undefined, 2)} GiB</span>
        </div>
        <div className="memory-trend">
          <span>{metrics[k].title}趋势</span>
          <Trend data={data} k={k} mini />
        </div>
      </button>
    </section>
  )
}

export function Hero(props: View & { k: Metric; onMetric: (k: Metric) => void; onHost: () => void }) {
  const { k, data, gpu, detail } = props
  const [zoom, setZoom] = useState(false)
  return (
    <div className="hero">
      <section className="panel primary" style={{ '--accent': metrics[k].color } as CSSProperties}>
        <div className="chart-heading">
          <div className="main-metric">
            <MetricPicker {...props} />
            <Reading k={k} data={data} gpu={gpu} />
          </div>
          <Stats k={k} data={data} />
          {k === 'gpu' ? (
            <Zoom zoom={zoom} toggle={() => setZoom(!zoom)} />
          ) : (
            <button className="zoom" aria-label={metrics[k].title + '详情'} onClick={() => detail(k)}>
              <Info size={17} />
              <span>详情</span>
            </button>
          )}
        </div>
        <Trend k={k} data={data} zoom={zoom} annotate />
      </section>
      <Capacity {...props} />
    </div>
  )
}

export function SmallCards({ data, gpu, detail }: View) {
  const portable = data.live.system.platform === 'darwin' || data.live.system.platform === 'linux'
  const choices: Metric[] = [
    'temp',
    'power',
    'cpuPower',
    'anePower',
    'cpuTemp',
    'clock',
    'memoryPSI',
    'read',
    'write',
    'rx',
    'tx',
  ]
  const cards: Metric[] = portable
    ? choices.filter((id) => current(data, gpu, id) != null || data.history.stats[id]).slice(0, 4)
    : gpu
      ? ['temp', 'power', 'clock', data.history.stats.fan || !data.history.stats.bus ? 'fan' : 'bus']
      : ['rx', 'tx']
  return (
    <div className="minis">
      {cards.map((k) => {
        const { Icon, title, color } = metrics[k]
        return (
          <button
            className="panel mini-card"
            data-metric={k}
            key={k}
            onClick={() => detail(k)}
            style={{ '--accent': color } as CSSProperties}
            aria-label={title + '详情，' + value(k, current(data, gpu, k)) + ' ' + metrics[k].unit}
          >
            <span className="card-label">
              <Icon size={19} color={color} strokeWidth={2.35} />
              {title}
              <ChevronRight size={16} />
            </span>
            <Indicator k={k} n={current(data, gpu, k)} />
            <Reading k={k} data={data} gpu={gpu} />
            {data.history.stats[k] ? (
              <Trend data={data} k={k} mini />
            ) : (
              <span className="empty-mini">无传感器数据</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function MetricDetail({ k, data, gpu, close }: ReadProps & { close: () => void }) {
  const m = metrics[k],
    s = data.history.stats[k]
  const [zoom, setZoom] = useState(false)
  return (
    <Dialog title={m.title} close={close} color={m.color}>
      <div className="card-value">
        <Reading k={k} gpu={gpu} data={data} />
        <Limit k={k} gpu={gpu} data={data} />
        {k === 'gpu' && <Zoom zoom={zoom} toggle={() => setZoom(!zoom)} />}
      </div>
      <Trend k={k} data={data} zoom={zoom} annotate />
      <Stats k={k} data={data} full />
      {k === 'vram' && gpu?.values.reserved != null && (
        <p className="hint">系统预留 {fmt(gpu.values.reserved * 1024, 0)} MiB，未计入已分配显存。</p>
      )}
      <p className="explain">{m.info}</p>
      <p className="hint">
        {s?.peakAt && '峰值时间 ' + sampleTime(s.peakAt, data) + ' · '}当前区间共 {fmt(s?.n ?? 0, 0)}{' '}
        次有效采样
      </p>
    </Dialog>
  )
}

const groups: Record<string, Metric[]> = {
  常用: ['gpu', 'vram', 'temp', 'power', 'clock', 'fan', 'bus', 'cpu', 'ram', 'rx', 'tx'],
  显卡: [
    'gpu',
    'vram',
    'bus',
    'temp',
    'memTemp',
    'power',
    'instant',
    'clock',
    'smClock',
    'memClock',
    'videoClock',
    'fan',
    'powerCap',
    'thermal',
    'fanRPM',
    'powerHeadroom',
    'powerBrake',
    'pcieGen',
    'pcieWidth',
    'pcieSpeed',
  ],
  引擎: ['compute', 'graphics', 'copy', 'encode', 'decode', 'pcieRx', 'pcieTx'],
  处理器: ['cpu', 'pLoad', 'eLoad', 'cpuUtility', 'cpuMHz', 'cpuTemp', 'cpuPower', 'anePower'],
  内存: ['ram', 'available', 'commit', 'commitLimit', 'cache', 'pagesIn', 'dimmTemp', 'memoryPSI'],
  存储与网络: [
    'read',
    'write',
    'driveTemp',
    'iops',
    'queue',
    'latency',
    'rx',
    'tx',
    'netErrors',
    'netDiscards',
  ],
  温度: ['cpuTemp', 'temp', 'memTemp', 'dimmTemp', 'driveTemp', 'pchTemp', 'vrmTemp'],
}
export function History({ gpu, data, detail }: View) {
  const [category, filter] = useState('常用')
  const [replay, open] = useState<number>()
  const active = Object.keys(groups).filter((name) => groups[name].some((k) => data.history.stats[k]))
  const compare = category === '对比'
  const currentGroup = compare || active.includes(category) ? category : (active[0] ?? '常用')
  const [cursor, select] = useState<{ owner: string; time: number | null }>({ owner: '', time: null })
  const set = useCallback(
    (owner: string, time: number | null) =>
      select((old) => {
        if (time == null && owner !== old.owner) return old
        return old.time === time && owner === old.owner ? old : { owner, time }
      }),
    [],
  )
  const at = data.history.points.some((p) => p.t === cursor.time) ? cursor.time : null
  const linked = { time: at, owner: cursor.owner, set }
  const recent = Math.max(data.live.time - 30000, data.history.points[0]?.t ?? data.live.time)
  return (
    <>
      <HistoryBand
        data={data}
        gpu={gpu}
        at={compare && data.history.step > 2000 ? (at ?? data.history.points.at(-1)?.t ?? null) : at}
        detail={detail}
      />
      <div className="categories" role="group" aria-label="指标分类">
        {[...active, '对比'].map((name) => (
          <button
            key={name}
            className={name === '对比' ? 'compare-tab' : undefined}
            aria-label={name === '对比' ? '指标对比' : undefined}
            aria-pressed={currentGroup === name}
            onClick={() => {
              filter(name)
              select({ owner: '', time: null })
            }}
          >
            {name === '对比' && <ChartLine size={16} />}
            {name}
          </button>
        ))}
        <button
          className="replay-open"
          aria-haspopup="dialog"
          aria-label="时间回放"
          title="回放最近 24 小时的原始采样"
          onClick={() => open(recent)}
        >
          <Rewind size={16} /> 回放
        </button>
      </div>
      {replay != null && <Replay data={data} gpu={gpu} initial={replay} close={() => open(undefined)} />}
      {compare ? (
        <HistoryCompare data={data} at={at} onSelect={(time) => set('compare', time)} replay={open} />
      ) : (
        <section className="history-grid" data-inspecting={at != null}>
          {groups[currentGroup]
            .filter((k) => data.history.stats[k])
            .map((k) => {
              const { Icon, title, color } = metrics[k]
              return (
                <div
                  className="panel history-card"
                  key={k}
                  style={{ '--accent': color } as CSSProperties}
                >
                  <div className="chart-heading">
                    <div>
                      <button className="picker" onClick={() => detail(k)}>
                        <Glyph color={color}>
                          <Icon size={18} />
                        </Glyph>
                        {title}
                        <ChevronRight size={15} />
                      </button>
                      <Reading k={k} data={data} gpu={gpu} at={at} />
                      {at != null && (
                        <span className="sample-stamp">
                          {sampleTime(at, data)}
                          {data.history.step > 2000 ? ' 均值' : ''}
                        </span>
                      )}
                    </div>
                    <Stats k={k} data={data} />
                  </div>
                  <Trend k={k} data={data} linked={linked} />
                </div>
              )
            })}
        </section>
      )}
    </>
  )
}
