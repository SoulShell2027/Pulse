import { useMemo } from 'react'
import { Chart, Dialog, Glyph, Popover } from '@pulse/ui'
import { Check, ChevronDown, ChevronRight, Download, ArrowUpRight, Server } from 'lucide-react'
import {
  metrics,
  keys,
  value,
  shortName,
  fmt,
  exportCSV,
  type Data,
  type Metric,
  type GPU,
} from './model'
import { GpuArt } from './GpuArt'

export type View = { data: Data; gpu?: GPU; detail: (k: Metric) => void }
const featured: Metric[] = ['vram', 'temp', 'power', 'clock']
export function current(d: Data, g: GPU | undefined, k: Metric) {
  return g?.values[k] ?? d.live.system.values[k]
}
export function Trend({ k, data, mini = false }: { k: Metric; data: Data; mini?: boolean }) {
  const m = metrics[k],
    h = data.history
  const samples = useMemo(() => h.points.map((p) => ({ t: p.t, y: p.v[k] })), [h, k])
  const start = Math.max(h.start, Math.min(samples[0]?.t ?? h.start, data.live.time - 30000))
  return (
    <Chart
      title={m.title}
      start={start}
      end={data.live.time}
      step={h.step}
      data={samples}
      unit={m.unit}
      color={m.color}
      mini={mini}
      minScale={m.scale}
      cap={m.unit === '%' && k !== 'fan' ? 100 : undefined}
      format={(x) => value(k, x, h.step > 2000)}
    />
  )
}
function Reading({ k, data, gpu }: { k: Metric; data: Data; gpu?: GPU }) {
  const n = current(data, gpu, k)
  return (
    <div className="reading">
      {value(k, n)}
      {n != null && <span>{metrics[k].unit}</span>}
    </div>
  )
}
function Stats({ k, data, full = false }: { k: Metric; data: Data; full?: boolean }) {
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
            <div key={key}>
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
function Limit({ k, gpu, data }: { k: Metric; gpu?: GPU; data: Data }) {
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
  if (!cap) return null
  return (
    <span className="cap">
      / {fmt(cap, k === 'vram' || k === 'ram' ? 1 : 0)} {metrics[k].unit}
    </span>
  )
}
export function Hardware({
  gpu,
  data,
  onPick,
  onHost,
}: {
  gpu?: GPU
  data: Data
  onPick: (g: number) => void
  onHost: () => void
}) {
  const cards = data.live.gpus
  return (
    <div className="hardware">
      <div className="hw-top">
        {cards.length > 1 ? (
          <Popover
            align="left"
            className="chip"
            label="选择显卡"
            trigger={
              <>
                GPU {gpu?.index}
                <ChevronDown size={13} />
              </>
            }
          >
            {cards.map((g) => (
              <button key={g.index} className="menu-item" data-dismiss onClick={() => onPick(g.index)}>
                GPU {g.index} · {shortName(g.name)}
                {g.index === gpu?.index && <Check size={15} />}
              </button>
            ))}
          </Popover>
        ) : (
          <span className="chip">{gpu ? 'GPU ' + gpu.index : 'CPU'}</span>
        )}
        <button className="hw-info" onClick={onHost} aria-label="查看设备信息" title="查看设备信息">
          <ArrowUpRight size={17} />
        </button>
      </div>
      <button className="hardware-info" onClick={onHost} aria-label="查看硬件详情">
        {gpu ? (
          <GpuArt pro={gpu.name.includes('PRO')} />
        ) : (
          <Server className="cpu-art" size={84} strokeWidth={1.3} />
        )}
        <strong>{gpu ? shortName(gpu.name) : data.live.system.cpu || '系统处理器'}</strong>
        <span>
          {gpu
            ? [
                gpu.name.includes('Blackwell') ? 'Blackwell' : '',
                gpu.total ? fmt(gpu.total) + ' GiB' : '',
                gpu.driver ? '驱动 ' + gpu.driver : '',
              ]
                .filter(Boolean)
                .join('  ·  ')
            : '暂未检测到 NVIDIA 显卡'}
        </span>
      </button>
    </div>
  )
}
export function Hero({
  data,
  gpu,
  k,
  onMetric,
  onPick,
  onHost,
}: {
  data: Data
  gpu?: GPU
  k: Metric
  onMetric: (k: Metric) => void
  onPick: (g: number) => void
  onHost: () => void
}) {
  return (
    <section className="panel hero">
      <Hardware gpu={gpu} data={data} onPick={onPick} onHost={onHost} />
      <div className="primary">
        <div className="chart-heading">
          <div className="main-metric">
            <Popover
              align="left"
              label="切换趋势指标"
              className="picker"
              trigger={
                <>
                  {metrics[k].title}
                  <ChevronDown size={15} strokeWidth={2.4} />
                </>
              }
            >
              {keys
                .filter((id) => data.history.stats[id])
                .map((id) => {
                  const { Icon, title, color } = metrics[id]
                  return (
                    <button
                      key={id}
                      aria-pressed={k === id}
                      data-dismiss
                      className="menu-item"
                      onClick={() => onMetric(id)}
                    >
                      <Icon size={17} color={color} />
                      {title}
                      {id === k && <Check size={16} />}
                    </button>
                  )
                })}
            </Popover>
            <Reading k={k} data={data} gpu={gpu} />
          </div>
          <Stats k={k} data={data} />
        </div>
        <Trend k={k} data={data} />
      </div>
    </section>
  )
}
export function SmallCards({ data, gpu, detail }: View) {
  const cards: Metric[] = gpu ? featured : ['cpu', 'ram', 'rx', 'tx']
  return (
    <div className="minis">
      {cards.map((k) => {
        const { Icon, title, color } = metrics[k]
        return (
          <button
            className="panel mini-card"
            key={k}
            onClick={() => detail(k)}
            aria-label={title + '详情'}
          >
            <div className="card-label">
              <Glyph color={color}>
                <Icon size={19} />
              </Glyph>
              {title}
              <ChevronRight size={15} />
            </div>
            <div className="card-value">
              <Reading k={k} data={data} gpu={gpu} />
              {k === 'vram' && <Limit k={k} data={data} gpu={gpu} />}
            </div>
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
export function MetricDetail({
  k,
  data,
  gpu,
  close,
}: {
  k: Metric
  data: Data
  gpu?: GPU
  close: () => void
}) {
  const m = metrics[k],
    s = data.history.stats[k]
  return (
    <Dialog title={m.title} close={close}>
      <div className="card-value">
        <Reading k={k} gpu={gpu} data={data} />
        <Limit k={k} gpu={gpu} data={data} />
      </div>
      <Trend k={k} data={data} />
      <Stats k={k} data={data} full />
      {k === 'vram' && gpu?.values.reserved != null && (
        <p className="hint">系统预留 {fmt(gpu.values.reserved * 1024, 0)} MiB，未计入已分配显存。</p>
      )}
      <p className="explain">{m.info}</p>
      <p className="hint">当前区间共 {fmt(s?.n ?? 0, 0)} 次有效采样</p>
    </Dialog>
  )
}
export function History({ gpu, data, detail }: View) {
  const h = data.history
  return (
    <section>
      <div className="history-intro">
        <div>
          {h.step > 2000 ? '曲线按 ' + h.step / 1000 + ' 秒取均值' : '曲线显示原始采样'}
          ，统计值按区间内的全部采样计算。仅显示已有记录。
        </div>
        <button className="action" onClick={() => exportCSV(data, gpu)}>
          <Download size={16} />
          导出 CSV
        </button>
      </div>
      <div className="history-grid">
        {keys
          .filter((k) => h.stats[k])
          .map((k) => {
            const { Icon, title, color } = metrics[k]
            return (
              <div className="panel history-card" key={k}>
                <div className="chart-heading">
                  <div>
                    <button className="picker" onClick={() => detail(k)}>
                      <Icon size={18} color={color} />
                      {title}
                      <ChevronRight size={14} />
                    </button>
                    <Reading k={k} data={data} gpu={gpu} />
                  </div>
                  <Stats k={k} data={data} />
                </div>
                <Trend k={k} data={data} />
              </div>
            )
          })}
      </div>
    </section>
  )
}
