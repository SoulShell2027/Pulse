import { useState } from 'react'
import { Activity, ChevronRight, History, Radio } from 'lucide-react'
import { Chart, Dialog } from '@pulse/ui'
import { Help } from './Help'
import { Readout } from './Readout'
import { type Proc, fmt, memory, percent, time } from './model'
import {
  responseStats,
  socket,
  type Listener,
  type Probe,
  type Stopped,
  type AppStorage,
} from './appCatalog'
import { useFeed } from './useFeed'
import './app-activity.css'

type Reading = {
  t: number
  listening: number
  restarts?: number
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
  storage?: AppStorage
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
  listeningRate: ['监听占比', '%'],
  restartCount: ['重启', '次'],
} as const
type Field = keyof typeof charts

function Stats({ rows }: { rows: [string, number | string | undefined][] }) {
  const readings = rows.filter(([, value]) => value != null)
  if (!readings.length) return null
  return (
    <dl className="app-facts" data-count={readings.length}>
      {readings.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function measure(point: Reading, k: Field) {
  if (k === 'listeningRate') return point.samples ? (100 * point.listening) / point.samples : undefined
  if (k === 'restartCount') return point.restarts ?? 0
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
  const { passed, received, mean, p95 } = responseStats(probes)
  const series = field ? points.map((p) => ({ t: p.t, y: measure(p, field) })) : []
  const peak = Math.max(...series.map((p) => p.y ?? -1))
  const aggregate =
    field === 'latency' || field === 'queued'
      ? '实测'
      : field === 'listeningRate'
        ? '占比'
        : field === 'restartCount'
          ? '次数'
          : '峰值'
  const count = data.storage
    ? points.reduce((n, p) => n + (p.restarts ?? 0), 0)
    : events.filter((e) => e.kind === 'restart').length
  const decimals = ['connections', 'queued', 'restartCount'].includes(field) ? 0 : 2
  return (
    <section className="app-history">
      <h3>
        <History size={18} />
        运行记录
        <Help title="运行记录统计" hint="每 30 秒汇总一次，只统计有效采样。">
          <p>可回看最近 24 小时和最多 64 条事件。每 30 秒汇总一次，资源与连接数取峰值。</p>
          <p>
            监听占比是检测到监听的次数占有效采样的比例，缺测时段不计入。只有观测到监听进程更换才计入重启。
          </p>
          {probes.length > 0 && (
            <p>
              HTTP 2xx / 3xx 的占比按全部检查次数计算。耗时只统计收到响应的检查，含 HTTP 错误响应。P95
              表示至少 95% 的响应耗时不超过这个值。
            </p>
          )}
        </Help>
        <span className="activity-hours">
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
          <strong>
            {probes.length ? percent((100 * passed) / probes.length) : fmt(samples, 0) + ' 次'}
          </strong>
        </div>
      </div>
      {probes.length > 0 && (
        <Stats
          rows={[
            ['主机检查', probes.length + ' 次'],
            ['收到响应', received + ' 次'],
            ['平均耗时', mean == null ? undefined : fmt(mean, 1) + ' ms'],
            ['P95 耗时', p95 == null ? undefined : fmt(p95, 1) + ' ms'],
          ]}
        />
      )}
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
              format={(v) => fmt(v, decimals)}
              color="var(--aqua)"
              breakOnMissing
            />
          </div>
          <p className="app-note">
            最高 {fmt(peak, decimals)} {charts[field][1]} · 每 30 秒一组 · {aggregate}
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
        {data.storage?.enabled ? '已启用本机保存。' : '仅存于内存，重启看板后清空。'}
        {data.storage?.warning && '本机保存异常，记录可能不完整。'}
      </p>
    </section>
  )
}

type StoppedProps = { rows: Stopped[]; paused: boolean }

export function StoppedApps(props: StoppedProps) {
  return (
    <Readout label="已停止监听" meta={props.rows.length + ' 个绑定'}>
      <StoppedBindings {...props} />
    </Readout>
  )
}

function StoppedBindings({ rows, paused }: StoppedProps) {
  const [view, show] = useState<Stopped>()
  return (
    <div className="app-stopped">
      {rows.map((row) => (
        <button key={row.id} type="button" aria-haspopup="dialog" onClick={() => show(row)}>
          <span>
            <strong>{row.name}</strong>
            <small>{socket(row.address, row.port)}</small>
          </span>
          <time>{time(row.at)}</time>
          <ChevronRight size={15} aria-hidden />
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
    </div>
  )
}

function Work({ probe }: { probe: Probe }) {
  const w = probe.work
  if (!w) return null
  return (
    <div className="app-work">
      {w.progress != null && (
        <>
          <span>任务进度 {percent(w.progress)}</span>
          <progress value={w.progress} max={100} aria-label="任务进度" />
        </>
      )}
      <Stats
        rows={[
          ['正在执行', w.running],
          ['队列等待', w.queued],
          ['已完成', w.completed],
          ['最近任务', w.lastSeconds == null ? undefined : fmt(w.lastSeconds) + ' 秒'],
        ]}
      />
      <Stats
        rows={[
          ['累计接收', w.rxBytes == null ? undefined : memory(w.rxBytes / 1048576)],
          ['累计发送', w.txBytes == null ? undefined : memory(w.txBytes / 1048576)],
        ]}
      />
    </div>
  )
}

export function AppActivity({
  mode,
  preferred,
  rows,
  process,
  at,
  paused,
  offline,
}: {
  mode: 'process' | 'activity'
  preferred?: string
  rows: Listener[]
  process?: Proc
  at: number
  paused: boolean
  offline?: boolean
}) {
  const [addr, select] = useState<string | undefined>(preferred)
  const row = rows.find((r) => r.address === addr) ?? rows.find((r) => r.app?.monitor) ?? rows[0]
  const runtime = row.runtime
  const probe = runtime?.probe
  const available = probe && !offline && Math.abs(at - probe.time) < 60000
  return (
    <>
      {mode === 'process' && (
        <h3>
          <Activity size={18} />
          资源占用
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
          <table className="app-usage" aria-label="关联进程与进程树资源对比">
            <thead>
              <tr>
                <th scope="col">指标</th>
                <th scope="col">关联进程</th>
                <th scope="col">进程树</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">CPU 占用</th>
                <td>{percent(row.cpu, 2)}</td>
                <td>{percent(row.treeCpu, 2)}</td>
              </tr>
              <tr>
                <th scope="row">内存工作集</th>
                <td>{row.ram == null ? '—' : memory(row.ram)}</td>
                <td>{row.treeRam == null ? '—' : memory(row.treeRam)}</td>
              </tr>
              {process?.gpu != null ||
              runtime?.gpu != null ||
              process?.memory ||
              runtime?.vram != null ? (
                <>
                  <tr>
                    <th scope="row">最忙 GPU 引擎</th>
                    <td>{percent(process?.gpu)}</td>
                    <td>{percent(runtime?.gpu)}</td>
                  </tr>
                  <tr>
                    <th scope="row">专用显存</th>
                    <td>{process ? memory(process.memory) : '—'}</td>
                    <td>{runtime?.vram == null ? '—' : memory(runtime.vram)}</td>
                  </tr>
                </>
              ) : null}
            </tbody>
          </table>
          {runtime?.residentSince && !offline && (
            <p className="app-note app-resident">
              自 {time(runtime.residentSince)} 起，GPU 活动较低，显存仍有占用，可能是模型缓存。
            </p>
          )}
          <h3>
            <Radio size={18} />
            进程树与连接
          </h3>
          <Stats
            rows={[
              ['进程数', row.treeSize ?? '—'],
              ['线程', fmt(row.treeThreads, 0)],
              ['句柄', fmt(row.treeHandles, 0)],
            ]}
          />
          <Stats
            rows={[
              ['此绑定的 TCP 连接', row.connections ?? '—'],
              ['进程树 TCP 连接', row.treeConnections ?? '—'],
            ]}
          />
        </>
      ) : (
        <>
          {row.app?.monitor && (
            <>
              <h3>
                <Radio size={18} />
                主机定时检查
              </h3>
              <div className="app-probe">
                <span>
                  {row.app.protocol.toUpperCase()} ·{' '}
                  {row.app.monitor === 'metrics'
                    ? 'GET /pulse-metrics'
                    : row.app.monitor.toUpperCase() + ' /'}
                </span>
                {available && <time>{time(probe.time)}</time>}
              </div>
              <div className="app-probe">
                <strong>
                  {!available ? '等待检查' : probe.code ? 'HTTP ' + probe.code : '未收到响应'}
                </strong>
                {available && !!probe.code && <span>{fmt(probe.latencyMs, 1)} ms</span>}
              </div>
              {available && <Work probe={probe} />}
            </>
          )}
          {runtime ? (
            <Timeline key={runtime.id} id={runtime.id} paused={paused || !!offline} />
          ) : (
            <p className="app-note">暂无记录。系统保留端口及归属不明的监听不记入历史。</p>
          )}
        </>
      )}
    </>
  )
}
