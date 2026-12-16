import { useState } from 'react'
import { Activity, ChevronRight, RotateCw, Search, TriangleAlert } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { SectionTitle } from './Hardware'
import { AppIcon, identifyApp } from './AppIcons'
import { Timeline } from './AppActivity'
import type { AppStorage } from './appCatalog'
import { Help } from './Help'
import { duration, time } from './model'
import { useFeed } from './useFeed'
import './app-daily.css'

type Service = { id: string; name: string; port: number }
type Entry = Service & {
  observedSec: number
  activeSec: number
  restarts: number
  checks: number
  failed: number
}
type Issue = Service & {
  kind: 'restart' | 'noResponse' | 'httpError'
  start: number
  end: number
  count: number
  code?: number
  recoveredAt?: number
  approximate?: boolean
}
type Report = {
  date: string
  time: number
  storage: AppStorage
  partial: boolean
  apps: Entry[]
  issues: Issue[]
  truncated: boolean
}
const groups = { apps: '活跃时长', failures: '响应异常', restarts: '重启' }
type Group = keyof typeof groups
type Selection = { app: Entry; issue?: Issue }

function elapsed(sec: number) {
  const s = Math.floor(sec)
  if (s >= 3600) return duration(s)
  if (s >= 60) return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒'
  return sec > 0 && !s ? '不足 1 秒' : s + ' 秒'
}

function Method() {
  return (
    <Help title="今日应用活动" hint="按监听服务的有效采样估算活跃时长。">
      <p>
        按主机本地日期统计，事件时刻按浏览器时间显示。仅包含发现的监听服务，同一进程同一端口的多个地址只计算一次。不同端口的时长可能重叠。
      </p>
      <p>
        进程树 CPU 占整机至少 5%，或进程 GPU 利用率达到 10%
        时计为活跃。没有进程树时使用监听进程的读数。相邻两次采样各计一半，间隔超过 6
        秒、指标缺测或进程更换时跳过。
      </p>
      <p>
        只统计已配置的主机定期检查。未收到响应或 HTTP 5xx 计为异常，相邻 45
        秒内同类同码的异常合并显示。随后在 45 秒内收到 HTTP 2xx 或 3xx 才标记恢复。重启按 30
        秒分组，单独列出。
      </p>
    </Help>
  )
}

function AppRow({ app, max, onClick }: { app: Entry; max?: number; onClick: () => void }) {
  return (
    <button type="button" className="day-app-service" onClick={onClick} aria-haspopup="dialog">
      <AppIcon name={identifyApp(app.name).icon} size={32} />
      <span className="day-app-name">
        <strong>{app.name}</strong>
        <small>端口 {app.port}</small>
      </span>
      {max != null && (
        <span className="day-app-track" aria-hidden>
          <i style={{ width: (100 * app.activeSec) / max + '%' }} />
        </span>
      )}
      <span className="day-app-value">
        {app.observedSec > 0 ? elapsed(app.activeSec) : '采样不足'}
        {max == null && app.observedSec > 0 && <small>有效 {elapsed(app.observedSec)}</small>}
      </span>
      <ChevronRight aria-hidden size={15} />
    </button>
  )
}

function issueName(i: Issue) {
  return i.kind === 'restart'
    ? '监听进程重启'
    : i.kind === 'noResponse'
      ? '主机未收到响应'
      : 'HTTP ' + i.code
}
function issueTime(i: Issue) {
  return (i.approximate ? '约 ' : '') + time(i.start) + (i.start !== i.end ? ' – ' + time(i.end) : '')
}
function Evidence({ issue: i }: { issue: Issue }) {
  return (
    <div className="day-app-evidence">
      <strong>
        {issueName(i)} · {i.count} 次
      </strong>
      <small>{issueTime(i)}</small>
      {i.kind !== 'restart' && (
        <small>{i.recoveredAt ? '已于 ' + time(i.recoveredAt) + ' 恢复响应' : '未记录到后续恢复'}</small>
      )}
    </div>
  )
}

function ServiceDetail({
  report,
  view,
  paused,
  close,
}: {
  report: Report
  view: Selection
  paused: boolean
  close: () => void
}) {
  const { app, issue } = view
  const other = report.issues.filter((i) => i.id === app.id && i !== issue)
  return (
    <Dialog title="服务活动" color="var(--aqua)" close={close}>
      <div className="app-inspector">
        <div className="day-app-header">
          <AppIcon name={identifyApp(app.name).icon} size={39} />
          <div>
            <strong>{app.name}</strong>
            <small>
              端口 {app.port} · {report.date}
            </small>
          </div>
          <Method />
        </div>
        <dl className="day-app-stats">
          <div>
            <dt>活跃时长</dt>
            <dd>{app.observedSec ? elapsed(app.activeSec) : '采样不足'}</dd>
          </div>
          <div>
            <dt>有效采样</dt>
            <dd>{app.observedSec ? elapsed(app.observedSec) : '—'}</dd>
          </div>
          <div>
            <dt>响应异常 / 检查</dt>
            <dd>{app.checks ? app.failed + ' / ' + app.checks + ' 次' : '未检查'}</dd>
          </div>
          <div>
            <dt>监听进程重启</dt>
            <dd>{app.restarts} 次</dd>
          </div>
        </dl>
        {issue && <Evidence issue={issue} />}
        {other.map((i) => (
          <Evidence key={i.kind + i.start} issue={i} />
        ))}
        {report.truncated && <p className="app-note">仅保留全机最近 50 组事件明细。</p>}
        <Timeline key={app.id} id={app.id} paused={paused} />
      </div>
    </Dialog>
  )
}

function ReportList({
  report,
  initial,
  inspect,
  close,
}: {
  report: Report
  initial: Group
  inspect: (v: Selection) => void
  close: () => void
}) {
  const [group, choose] = useState(initial)
  const [query, search] = useState('')
  const q = query.trim().toLowerCase()
  const matches = (a: Service) => a.name.toLowerCase().includes(q) || String(a.port).includes(q)
  const apps = report.apps.filter(matches)
  const issues = report.issues.filter(
    (i) => matches(i) && (group === 'restarts') === (i.kind === 'restart'),
  )
  return (
    <Dialog
      title="今日应用活动"
      close={close}
      color="var(--aqua)"
      scrollKey={group + query}
      toolbar={
        <div className="day-app-tools">
          <div className="categories" role="group" aria-label="应用记录分组">
            {(Object.keys(groups) as Group[]).map((k) => (
              <button key={k} type="button" aria-pressed={group === k} onClick={() => choose(k)}>
                {groups[k]}
              </button>
            ))}
          </div>
          <label>
            <Search size={15} aria-hidden />
            <input
              type="search"
              aria-label="筛选应用或端口"
              placeholder="应用名称或端口"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        </div>
      }
    >
      <div className="day-app-list">
        <p>
          {report.date} · 截至 {time(report.time)}
          {report.truncated && group !== 'apps' ? ' · 仅列最近 50 组事件' : ''}
        </p>
        {group === 'apps'
          ? apps.map((a) => <AppRow key={a.id} app={a} onClick={() => inspect({ app: a })} />)
          : issues.map((i) => {
              const app = report.apps.find((a) => a.id === i.id)
              return (
                app && (
                  <button
                    type="button"
                    className="day-app-issue"
                    key={i.id + i.kind + i.start}
                    aria-haspopup="dialog"
                    onClick={() => inspect({ app, issue: i })}
                  >
                    <span>
                      <strong>
                        {app.name} · {app.port}
                      </strong>
                      <small>{issueTime(i)}</small>
                    </span>
                    <span>
                      {issueName(i)} · {i.count} 次
                      {i.recoveredAt && <small>{time(i.recoveredAt)} 恢复</small>}
                    </span>
                    <ChevronRight aria-hidden size={15} />
                  </button>
                )
              )
            })}
        {!(group === 'apps' ? apps : issues).length && (
          <p role="status">{q ? '没有匹配的记录。' : '当前没有这类记录。'}</p>
        )}
      </div>
    </Dialog>
  )
}

export function AppDaily({ paused }: { paused: boolean }) {
  const [group, open] = useState<Group>()
  const [view, inspect] = useState<Selection>()
  // Keep a stable daily snapshot and scroll position while inspecting a service.
  const { data: r, error } = useFeed<Report>('/api/apps/today', paused || !!group || !!view, 30000)
  const top = r?.apps.filter((a) => a.activeSec > 0).slice(0, 3) ?? []
  const totals = r?.apps.reduce(
    (t, a) => ({
      checks: t.checks + a.checks,
      failed: t.failed + a.failed,
      restarts: t.restarts + a.restarts,
    }),
    { checks: 0, failed: 0, restarts: 0 },
  )
  return (
    <section className="panel instrument app-daily">
      <SectionTitle
        icon={Activity}
        help={<Method />}
        aside={
          r && (
            <button type="button" className="link" aria-haspopup="dialog" onClick={() => open('apps')}>
              全部服务 · {r.apps.length}
              <ChevronRight size={15} />
            </button>
          )
        }
      >
        今日应用活动
      </SectionTitle>
      {r && totals ? (
        <>
          <div className="day-app-summary">
            <div>
              {top.map((a) => (
                <AppRow key={a.id} app={a} max={top[0].activeSec} onClick={() => inspect({ app: a })} />
              ))}
              {!top.length && (
                <p className="day-app-empty">
                  {r.apps.some((a) => a.observedSec)
                    ? '有效采样中暂未观察到活跃服务。'
                    : r.apps.length
                      ? '连续采样不足，暂时无法估算活跃时长。'
                      : '今天尚未记录到监听服务。'}
                </p>
              )}
            </div>
            <div className="day-app-events">
              <button
                type="button"
                data-alert={totals.failed > 0}
                aria-haspopup="dialog"
                onClick={() => open('failures')}
              >
                <TriangleAlert aria-hidden size={16} />
                响应异常<strong>{totals.checks ? totals.failed + ' 次' : '未检查'}</strong>
                <ChevronRight aria-hidden size={15} />
              </button>
              <button type="button" aria-haspopup="dialog" onClick={() => open('restarts')}>
                <RotateCw aria-hidden size={16} />
                进程重启<strong>{totals.restarts} 次</strong>
                <ChevronRight aria-hidden size={15} />
              </button>
            </div>
          </div>
          <p className="instrument-note">
            {[
              r.storage.enabled ? '已启用本机保存' : '仅本次运行',
              r.storage.warning && '本机保存异常',
              r.partial && '部分监听信息缺失',
              error ? '更新失败，显示上次记录' : paused ? '已暂停' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {group && (
            <ReportList report={r} initial={group} close={() => open(undefined)} inspect={inspect} />
          )}
          {view && (
            <ServiceDetail report={r} view={view} paused={paused} close={() => inspect(undefined)} />
          )}
        </>
      ) : (
        <p className="instrument-note">
          {error
            ? '暂时无法获取今日应用活动。'
            : paused
              ? '已暂停读取应用活动。'
              : '正在汇总今日应用活动…'}
        </p>
      )}
    </section>
  )
}
