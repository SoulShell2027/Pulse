import { useState } from 'react'
import { Activity, ChevronRight, History, Radio } from 'lucide-react'
import { Chart, Dialog } from '@pulse/ui'
import { duration, fmt, memory, percent, time } from './model'
import { socket, type Listener, type Probe, type Stopped } from './appCatalog'
import { useFeed } from './useFeed'
import './app-activity.css'

type Reading = {
  t: number
  listening: number
  samples: number
  cpu?: number
  ram?: number
  gpu?: number
  vram?: number
  connections?: number
  probe?: Probe
}
const labels = {
  start: '发现监听',
  stop: '停止监听',
  restart: '监听进程重启',
  timeout: '主机未收到响应',
  response: '恢复响应',
}
type ActivityLog = {
  time: number
  events?: { kind: keyof typeof labels; time: number }[]
  points: Reading[]
}
const charts = {
  cpu: ['CPU', '%'],
  ram: ['内存', 'MiB'],
  gpu: ['GPU', '%'],
  vram: ['显存', 'MiB'],
  connections: ['连接', '个'],
  latency: ['响应', 'ms'],
  queued: ['排队', '项'],
} as const
type Field = keyof typeof charts
function measure(point: Reading, k: Field) {
  if (k === 'latency') return point.probe?.code ? point.probe.latencyMs : undefined
  if (k === 'queued') return point.probe?.work?.queued
  return point[k]
}

export function Timeline({ id, paused }: { id: string; paused: boolean }) {
  const { data, error } = useFeed<ActivityLog>('/api/apps/history?id=' + encodeURIComponent(id), paused)
  const [wanted, choose] = useState<Field>('cpu')
  const [hours, range] = useState(1)
  const [expanded, expand] = useState(false)
  if (!data)
    return (
      <p className="app-note">
        {paused ? '继续刷新后查看趋势。' : error ? '暂无应用记录。' : '正在读取运行记录…'}
      </p>
    )
  const start = data.time - hours * 3600000
  const points = data.points.filter((p) => p.t >= start)
  const first = points[0]?.t
  const events = (data.events ?? []).filter((e) => e.time >= start).reverse()
  const metrics = (Object.keys(charts) as Field[]).filter((k) =>
    points.some((p) => measure(p, k) != null),
  )
  const field = metrics.includes(wanted) ? wanted : metrics[0]
  const samples = points.reduce((n, p) => n + p.samples, 0)
  const up = points.reduce((n, p) => n + p.listening, 0)
  const probes = points.flatMap((p) => (p.probe ? [p.probe] : []))
  const ok = probes.filter((p) => p.code && p.code >= 200 && p.code < 400).length
  const series = field ? points.map((p) => ({ t: p.t, y: measure(p, field) })) : []
  const peak = Math.max(...series.map((p) => p.y ?? -1))
  const aggregate = field === 'latency' || field === 'queued' ? '实测' : '峰值'
  const count = events.filter((e) => e.kind === 'restart').length
  return (
    <section className="app-history">
      <h3>
        <History size={18} />
        运行记录
        <span>
          {[1, 24].map((n) => (
            <button key={n} aria-pressed={hours === n} onClick={() => range(n)}>
              {n} 小时
            </button>
          ))}
        </span>
      </h3>
      {error && (
        <p role="status" className="app-note">
          记录刷新失败，显示上次结果。
        </p>
      )}
      <div className="activity-stats">
        <div>
          监听采样占比<strong>{samples ? percent((100 * up) / samples) : '—'}</strong>
        </div>
        <div>
          重启记录<strong>{count} 次</strong>
        </div>
        <div>
          {probes.length ? 'HTTP 2xx / 3xx' : '有效采样'}
          <strong>{probes.length ? percent((100 * ok) / probes.length) : fmt(samples, 0) + ' 次'}</strong>
        </div>
      </div>
      {field && (
        <>
          <div className="activity-pick" role="group" aria-label="选择应用趋势">
            {metrics.map((k) => (
              <button key={k} onClick={() => choose(k)} aria-pressed={field === k}>
                {charts[k][0]}
              </button>
            ))}
          </div>
          <div className="activity-trace">
            <Chart
              key={id + field + hours}
              title={charts[field][0]}
              data={series}
              start={Math.max(start, Math.min(first, data.time - 60000))}
              end={data.time}
              step={30000}
              aggregateLabel={aggregate}
              unit={charts[field][1]}
              format={(v) => fmt(v, ['connections', 'queued'].includes(field) ? 0 : 2)}
              color="var(--aqua)"
            />
          </div>
          <p className="app-note">
            最高 {fmt(peak, ['connections', 'queued'].includes(field) ? 0 : 2)} {charts[field][1]} · 每 30
            秒一组，显示{aggregate}
            {aggregate === '实测' ? '值' : ''}
          </p>
        </>
      )}
      {events.length > 0 && (
        <ol className="activity-events">
          {events.slice(0, expanded ? 64 : 3).map((e, i) => (
            <li key={e.time + '-' + i}>
              <i data-kind={e.kind} />
              {labels[e.kind]}
              <time>{new Date(e.time).toLocaleString('zh-CN', { hour12: false })}</time>
            </li>
          ))}
        </ol>
      )}
      {events.length > 3 && (
        <button className="link" onClick={() => expand(!expanded)}>
          {expanded ? '收起' : '全部 ' + events.length + ' 条记录'}
        </button>
      )}
      <p className="app-note">
        记录仅在本次看板运行期间保留，最长 24 小时、最近 64
        条事件。监听占比按有效采样计算，未采集时段不计入。
        {probes.length > 0 && 'HTTP 统计基于 ' + probes.length + ' 次主机检查。'}
      </p>
    </section>
  )
}

export function StoppedApps({ rows, paused }: { rows: Stopped[]; paused: boolean }) {
  const [view, show] = useState<Stopped>()
  return (
    <details className="readout app-stopped">
      <summary>已停止监听 · {rows.length} 个绑定</summary>
      {rows.map((row) => (
        <button key={row.id} onClick={() => show(row)}>
          <strong>{row.name}</strong>
          <span>{socket(row.address, row.port)}</span>
          <time>{time(row.at)}</time>
          <ChevronRight size={14} />
        </button>
      ))}
      {view && (
        <Dialog title="运行记录" close={() => show(undefined)}>
          <div className="app-inspector">
            <h2>{view.name}</h2>
            <p className="app-note">{socket(view.address, view.port)}</p>
            <Timeline id={view.id} key={view.id} paused={paused} />
          </div>
        </Dialog>
      )}
    </details>
  )
}

function Work({ probe }: { probe: Probe }) {
  const w = probe.work
  if (!w) return null
  const items = [
    ['正在执行', w.running],
    ['队列等待', w.queued],
    ['已完成', w.completed],
    ['最近任务', w.lastSeconds == null ? undefined : fmt(w.lastSeconds) + ' 秒'],
    ['累计接收', w.rxBytes == null ? undefined : memory(w.rxBytes / 1048576)],
    ['累计发送', w.txBytes == null ? undefined : memory(w.txBytes / 1048576)],
  ].filter(([, v]) => v != null)
  return (
    <div className="app-work">
      {w.progress != null && (
        <>
          <span>任务进度 {percent(w.progress)}</span>
          <progress value={w.progress} max={100} aria-label="任务进度" />
        </>
      )}
      <dl className="app-facts">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function AppActivity({
  mode,
  preferred,
  rows,
  at,
  paused,
  offline,
}: {
  mode: 'process' | 'activity'
  preferred?: string
  rows: Listener[]
  at: number
  paused: boolean
  offline?: boolean
}) {
  const [addr, select] = useState<string | undefined>(preferred)
  const row = rows.find((r) => r.address === addr) ?? rows.find((r) => r.app?.monitor) ?? rows[0]
  const runtime = row.runtime
  const uptime = row.started && at >= row.started ? (at - row.started) / 1000 : undefined
  const probe = runtime?.probe
  const available = probe && !offline && Math.abs(at - probe.time) < 60000
  const fields = [
    ['主进程已运行', uptime == null ? '—' : uptime >= 60 ? duration(uptime) : Math.floor(uptime) + ' 秒'],
    ['进程数', row.treeSize ?? '—'],
    ['CPU 合计', percent(row.treeCpu, 2)],
    ['内存工作集合计', row.treeRam == null ? '—' : memory(row.treeRam)],
    ['最忙 GPU 引擎', percent(runtime?.gpu)],
    ['专用显存合计', runtime?.vram == null ? '—' : memory(runtime.vram)],
    ['线程', fmt(row.treeThreads, 0)],
    ['句柄', fmt(row.treeHandles, 0)],
    ['此绑定的 TCP 连接', row.connections ?? '—'],
    ['进程树 TCP 连接', row.treeConnections ?? '—'],
  ]
  return (
    <>
      {mode === 'process' && (
        <h3>
          <Activity size={18} />
          进程树
        </h3>
      )}
      {rows.length > 1 && (
        <div className="activity-pick" role="group" aria-label="选择监听绑定">
          {rows.map((r) => (
            <button
              key={r.address}
              aria-pressed={r.address === row.address}
              onClick={() => select(r.address)}
            >
              {r.address}
            </button>
          ))}
        </div>
      )}
      {mode === 'process' ? (
        <>
          <dl className="app-facts">
            {fields.map(([label, n]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
          <p className="app-note">
            含监听进程及仍在运行的子进程。工作集可能重复计算共享内存。显存汇总已匹配的进程，连接数含进程树主动发起的连接。
          </p>
        </>
      ) : (
        <>
          {row.app?.monitor && (
            <>
              <h3>
                <Radio size={18} />
                主机定时检查
              </h3>
              <p className="app-note">
                {row.app.protocol.toUpperCase()} ·{' '}
                {row.app.monitor === 'metrics'
                  ? 'GET /pulse-metrics'
                  : row.app.monitor.toUpperCase() + ' /'}{' '}
                ·{' '}
                {available
                  ? (probe.code ? probe.code + ' · ' + fmt(probe.latencyMs, 1) + ' ms' : '未收到响应') +
                    ' · ' +
                    time(probe.time)
                  : '等待检查'}
              </p>
              {available && <Work probe={probe} />}
            </>
          )}
          {runtime ? (
            <Timeline key={runtime.id} id={runtime.id} paused={paused || !!offline} />
          ) : (
            <p className="app-note">此绑定暂无运行记录。系统保留端口或无法确认归属的监听不会记入历史。</p>
          )}
        </>
      )}
    </>
  )
}
