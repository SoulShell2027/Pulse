import { useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  Layers,
  LockKeyhole,
  Search,
  Sparkles,
  Zap,
} from 'lucide-react'
import { Popover } from '@pulse/ui'
import { useHub, type HubResult, type HubTab } from './useHub'
import { fleetStats, fittingCards, type HostRow } from './fleet'
import { addressFor, protocolFor, hostAppFor, groupListeners, type AppSample } from './appCatalog'
import { AppIcon, identifyApp } from './AppIcons'
import { Help } from './Help'
import { fmt, watts, percent, time, type Series } from './model'
import './hub.css'

const sections = { hosts: '设备', apps: '统一应用', history: '历史对比', alerts: '异常中心' } as const
const periods = [
  ['1h', '1 小时'],
  ['24h', '24 小时'],
  ['7d', '7 天'],
  ['30d', '30 天'],
]

export function HubNav({
  tab,
  select,
  group,
  groups,
  choose,
}: {
  tab: HubTab
  select: (v: HubTab) => void
  group: string
  groups: string[]
  choose: (v: string) => void
}) {
  return (
    <div className="hub-nav">
      <div className="hub-tabs" role="group" aria-label="算力中心">
        {(Object.keys(sections) as HubTab[]).map((k) => (
          <button key={k} onClick={() => select(k)} aria-pressed={tab === k}>
            {sections[k]}
          </button>
        ))}
      </div>
      {groups.length > 0 && (
        <Popover
          label="筛选设备分组"
          className="action"
          trigger={
            <>
              <Layers size={15} />
              <span>{group || '全部分组'}</span>
              <ChevronDown size={14} />
            </>
          }
        >
          {['', ...groups].map((g) => (
            <button
              className="menu-item"
              data-dismiss
              aria-pressed={group === g}
              key={g}
              onClick={() => choose(g)}
            >
              {g || '全部分组'}
            </button>
          ))}
        </Popover>
      )}
    </div>
  )
}

export function ClusterStatus({
  rows,
  eligible,
  minimum,
  paused,
}: {
  rows: HostRow[]
  eligible: HostRow[]
  minimum: string
  paused: boolean
}) {
  const stats = fleetStats(rows)
  const [candidate] = fittingCards(eligible, Number(minimum || 0))
  const active = rows.filter((r) => r.online).length
  const dedicated = rows.reduce((count, r) => count + (r.online ? r.dedicated.length : 0), 0)
  return (
    <div className="hub-strip">
      <span>
        <Zap size={15} />
        {stats.cards} 个 GPU
      </span>
      <span>
        GPU 功耗{' '}
        <b>
          {watts(stats.watts)}
          {stats.powerCount > 0 ? ' W' : ''}
        </b>
        {stats.powerCount !== stats.cards && '（' + stats.powerCount + ' 个有读数）'}
      </span>
      {dedicated > 0 && (
        <span>
          已用专用显存{' '}
          <b>
            {fmt(stats.used)}
            {stats.usedCount > 0 ? ' GiB' : ''}
          </b>
          {stats.usedCount !== dedicated && '（' + stats.usedCount + ' 个有读数）'}
        </span>
      )}
      {stats.cards > dedicated && <span>{stats.cards - dedicated} 个 GPU 使用统一内存</span>}
      <span>{active} 台有读数</span>
      {minimum && (
        <div className="hub-fit" role="status">
          <Sparkles size={17} />
          {paused ? (
            '恢复采样后再推荐'
          ) : !candidate ? (
            '暂无符合条件的显卡'
          ) : (
            <>
              <strong>
                优先查看 {candidate.row.title} · GPU {candidate.card.index}
              </strong>
              <span>
                可用 {fmt(candidate.free, 2)} GiB · 负载 {percent(candidate.gpu)} ·{' '}
                {candidate.card.values.temp == null
                  ? '温度未知'
                  : fmt(candidate.card.values.temp) + ' °C'}
              </span>
            </>
          )}
          {!paused && (
            <>
              {candidate && <small>未检查模型兼容性</small>}
              <Help
                title="显卡推荐条件"
                label={candidate ? '为什么推荐' : '筛选条件'}
                hint="先看显存是否足够，再优先选择负载较低的显卡。"
              >
                <p>只比较可用显存达标且有负载读数的显卡。先选负载较低的，负载相同时选可用显存更多的。</p>
                <p>统一内存由处理器和 GPU 共享，不计入单卡可用显存。</p>
                <p>
                  温度达到 85 °C 的显卡会被排除。温度未知的显卡仍可入选，使用前请核实散热和模型兼容性。
                </p>
              </Help>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function webEntries(row: HostRow, sample?: AppSample) {
  if (!sample) return []
  const listeners = sample.listeners.map((b) => ({
    ...b,
    process: b.process || '',
    scope: b.scope || (b.address === '0.0.0.0' ? 'all' : 'interface'),
  }))
  return groupListeners(listeners).flatMap((group) => {
    const { protocol, hint } = protocolFor(group, {})
    if (protocol === 'tcp') return []
    const binding = group.rows.find((b) => b.target)
    if (!binding || (!row.local && binding.target !== row.peer.address.split(':')[0])) return []
    const url = addressFor(binding, protocol, !!sample.local && row.local)
    if (!url) return []
    const { name, icon } = identifyApp(
      group.process,
      group.product,
      hostAppFor(group)?.name || (binding.current ? 'Pulse' : undefined),
    )
    const probe = binding.runtime?.probe
    const current =
      probe && sample.time >= probe.time - 5000 && sample.time - probe.time < 60000 ? probe : undefined
    const failed = current != null && (!current.code || current.code >= 500)
    const label = current
      ? current.code
        ? 'HTTP ' + current.code + ' · ' + fmt(current.latencyMs, 0) + ' ms'
        : '检查无响应'
      : binding.current
        ? row.local
          ? '当前看板'
          : '设备看板'
        : hint
          ? '端口推测 · 未验证'
          : '未验证'
    return [
      {
        key: row.peer.address + '-' + group.key,
        row,
        url,
        name,
        icon,
        failed,
        label,
        port: binding.port,
        queue: current?.work?.queued ?? 0,
      },
    ]
  })
}

function Profile({ series }: { series: Series }) {
  let last = 0
  const start = series.points[0]?.t
  const end = series.points.at(-1)?.t
  if (!start || !end || end <= start) return <small>样本不足</small>
  const path = series.points
    .map((p) => {
      if (p.v.gpu == null) {
        last = 0
        return ''
      }
      const point =
        (last && p.t - last <= series.step * 2.3 ? 'L' : 'M') +
        (((p.t - start) * 210) / (end - start)).toFixed(1) +
        ' ' +
        (37 - p.v.gpu * 0.34).toFixed(1)
      last = p.t
      return point
    })
    .join(' ')
  return path ? (
    <svg
      className="hub-trace"
      viewBox="0 0 210 40"
      preserveAspectRatio="none"
      aria-label="所选时段内有记录的 GPU 利用率，纵轴 0 至 100%"
    >
      <path d="M0 37H210" stroke="var(--border)" />
      <path
        d={path}
        stroke="currentColor"
        strokeWidth="1.7"
        vectorEffect="non-scaling-stroke"
        fill="none"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <small>暂无利用率读数</small>
  )
}
function statusIssues(
  row: HostRow,
  apps: ReturnType<typeof webEntries>,
  trend: HubResult['trend'],
  health?: number,
) {
  const issues: { text: string; page: string }[] = []
  if (!row.online) return [{ text: row.stale ? '采样未更新' : '未收到设备快照', page: 'overview' }]
  for (const card of row.peer.live?.gpus ?? []) {
    if ((card.values.temp ?? 0) >= 85)
      issues.push({
        text: 'GPU ' + card.index + ' 当前温度 ' + fmt(card.values.temp) + ' °C',
        page: 'hardware',
      })
    if (
      row.dedicated.includes(card) &&
      card.values.free != null &&
      card.total > 0 &&
      card.values.free / card.total <= 0.05
    )
      issues.push({
        text: 'GPU ' + card.index + ' 可用显存仅 ' + fmt(card.values.free, 2) + ' GiB',
        page: 'overview',
      })
  }
  const disks = trend?.live.system.drives?.filter(
    (d) => d.health === 'Warning' || d.health === 'Unhealthy',
  ).length
  if (health) issues.push({ text: '健康档案中有 ' + health + ' 项需要关注', page: 'hardware' })
  else if (disks) issues.push({ text: disks + ' 块磁盘报告健康警告', page: 'hardware' })
  for (const app of apps) {
    if (app.failed || app.queue > 0)
      issues.push({
        text: app.name + ' · ' + app.port + ' · ' + (app.failed ? app.label : app.queue + ' 项排队'),
        page: 'apps',
      })
  }
  return issues
}

export function Hub({
  rows,
  tab,
  paused,
  revision,
  manage,
  health,
}: {
  rows: HostRow[]
  tab: HubTab
  paused: boolean
  revision: string
  manage: boolean
  health?: number
}) {
  const [span, setSpan] = useState('24h')
  const [selected, pick] = useState<Record<string, number>>({})
  const [query, filter] = useState('')
  const { results, expected } = useHub(rows, tab, revision, span, paused, selected)
  const reports = new Map(results.map((r) => [r.kind + r.address, r]))
  const terms = query.toLowerCase().trim().split(/\s+/)
  const remote = rows.filter((r) => !r.local)
  const hidden = remote.filter((r) =>
    tab === 'apps' ? !r.peer.apps : tab === 'history' ? !r.peer.history : !r.peer.apps || !r.peer.history,
  ).length
  const sections = rows.map((row) => {
    const address = row.peer.address
    const a = reports.get('apps' + address),
      h = reports.get('history' + address)
    const apps = webEntries(row, a?.apps)
    const issues =
      tab === 'alerts' ? statusIssues(row, apps, h?.trend, row.local ? health : undefined) : []
    const matches = apps.filter((app) =>
      terms.every((t) => (row.search + ' ' + app.name.toLowerCase() + ' ' + app.url).includes(t)),
    )
    return { row, address, a, h, matches, issues }
  })
  const busy = expected > results.length
  const count = sections.reduce(
    (n, s) =>
      n + (tab === 'apps' ? s.matches.length : tab === 'alerts' ? s.issues.length : s.h?.trend ? 1 : 0),
    0,
  )
  const failed = sections.filter((s) => s.a?.error || s.h?.error || s.a?.apps?.partial)
  return (
    <section className="panel instrument hub-view">
      <div className="hub-title">
        <div className="hub-heading">
          <h2>
            {tab === 'apps' ? 'Web 应用' : tab === 'history' ? '显卡运行对比' : '需要关注'}{' '}
            <small>{count}</small>
          </h2>
          {tab === 'apps' ? (
            <Help title="Web 应用访问" hint="点击入口会从当前浏览器直接访问应用。">
              <p>这里只显示有可用地址的 Web 入口。打开时由当前浏览器直接连接目标设备。</p>
              <p>端口只能帮助推测协议。主机收到响应，也可能因网络限制而无法从当前设备访问。</p>
            </Help>
          ) : tab === 'history' ? (
            <Help title="跨设备对比" hint="GPU 利用率达到 90% 计为高载。">
              <p>按各设备的采样时间统计，曲线只显示已有读数。GPU 利用率达到 90% 的时段计入高载时长。</p>
              <p>用电量根据功耗估算。比较前请核对各设备的有效计量时长。</p>
            </Help>
          ) : (
            <Help title="关注条件" hint="查看温度、显存、设备健康和应用的提示依据。">
              <p>
                GPU 温度达到 85 °C 或单卡可用显存降至 5%
                及以下时提示。设备未更新、健康档案或磁盘告警也会列出。
              </p>
              <p>Web 入口依据最近一分钟的检查结果提示无响应或服务错误。排队只表示有任务等待处理。</p>
            </Help>
          )}
        </div>
        {tab === 'apps' && (
          <label className="fleet-filter">
            <Search size={15} />
            <input
              aria-label="搜索汇总应用"
              type="search"
              value={query}
              placeholder="主机、应用或端口"
              onChange={(e) => filter(e.target.value)}
            />
          </label>
        )}
        {tab === 'history' && (
          <div className="hub-tabs">
            {periods.map(([k, t]) => (
              <button key={k} aria-pressed={k === span} onClick={() => setSpan(k)}>
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
      {hidden > 0 && (
        <p className="hub-hint">
          <LockKeyhole size={15} />
          {manage
            ? hidden + ' 台设备缺少授权，可在「设备 → 管理」调整。'
            : '远程访问仅显示当前看板和其他设备已共享的硬件摘要。'}
        </p>
      )}
      {paused && <p className="hub-hint">已暂停更新，显示最后读数。</p>}
      {!paused && busy && (
        <p className="hub-hint" role="status">
          正在读取 · {results.length} / {expected}
        </p>
      )}
      {failed.length > 0 && (
        <p className="hub-hint">
          <AlertCircle size={16} />
          数据不完整 · {failed.map((f) => f.row.title).join('、')}
        </p>
      )}
      {tab !== 'alerts' && rows.some((r) => !r.online) && (
        <p className="hub-hint">
          已略过未更新设备 ·{' '}
          {rows
            .filter((r) => !r.online)
            .map((r) => r.title)
            .join('、')}
        </p>
      )}
      {!count && !busy && (
        <p className="hub-empty">
          <CircleCheck size={20} />
          {tab === 'alerts'
            ? '在已有读数中未发现需关注的项目'
            : tab === 'apps'
              ? '暂无符合条件的 Web 入口'
              : '暂无可对比的历史读数'}
        </p>
      )}
      {sections.map(({ row, address, h, a, issues, matches }) => {
        const trend = h?.trend,
          s = trend?.history,
          info = s?.insights
        const gpus = row.peer.live?.gpus ?? []
        const current = gpus.find((g) => g.index === selected[address]) ?? gpus[0]
        const hostLabel = [row.identity, address].filter(Boolean).join(' · ')
        const view = (page: string) => (row.local ? '' : 'http://' + address + '/') + '#' + page
        if (tab === 'apps')
          return matches.length ? (
            <div className="hub-host" key={address}>
              <h3>
                {row.title}{' '}
                <small>
                  {hostLabel} · {time(a!.apps!.time)}
                </small>
              </h3>
              <div className="hub-entries">
                {matches.map((app) => (
                  <a
                    key={app.key}
                    href={app.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={app.url}
                  >
                    <AppIcon name={app.icon} size={36} />
                    <div>
                      <strong>
                        {app.name} · {app.port}
                      </strong>
                      <small data-warning={app.failed}>{app.label}</small>
                    </div>
                    <ArrowUpRight size={16} />
                  </a>
                ))}
              </div>
            </div>
          ) : null
        if (tab === 'alerts')
          return issues.length ? (
            <div key={address} className="hub-host">
              <h3>
                {row.title} <small>{hostLabel}</small>
              </h3>
              {issues.map((issue, i) => (
                <a key={i} className="hub-issue" href={view(issue.page)}>
                  <AlertCircle size={16} />
                  {issue.text}
                  <ArrowUpRight size={16} />
                </a>
              ))}
            </div>
          ) : null
        if (!s || !trend) return null
        return (
          <div key={address} className="hub-trend">
            <div>
              <strong>{row.title}</strong>
              <small>
                {hostLabel} · {time(trend.live.time)}
              </small>
              {gpus.length > 1 ? (
                <select
                  aria-label={row.title + ' 的显卡'}
                  value={current.index}
                  onChange={(e) => pick({ ...selected, [address]: Number(e.target.value) })}
                >
                  {gpus.map((g) => (
                    <option key={g.index} value={g.index}>
                      GPU {g.index} · {g.name}
                    </option>
                  ))}
                </select>
              ) : (
                <small>{gpus[0]?.name || '无显卡读数'}</small>
              )}
            </div>
            <div>
              <small>平均利用率</small>
              <b>{percent(s.stats.gpu?.avg)}</b>
              <Profile series={s} />
            </div>
            <div>
              <small>最高温度</small>
              <b>{s.stats.temp?.max != null ? fmt(s.stats.temp.max) + ' °C' : '—'}</b>
              {current &&
                (row.dedicated.includes(current) ? (
                  <small>
                    峰值显存 {s.stats.vram?.max != null ? fmt(s.stats.vram.max) + ' GiB' : '—'}
                  </small>
                ) : (
                  <small>统一内存</small>
                ))}
            </div>
            <div>
              <small>高载时长</small>
              <b>{info?.loadSec ? fmt(info.busySec / 60) + ' 分钟' : '—'}</b>
              <small>有效负载样本 {fmt(s.stats.gpu?.n, 0)}</small>
            </div>
            <div>
              <small>显卡用电估算</small>
              <b>{info?.energyWh != null ? fmt(info.energyWh / 1000, 3) + ' kWh' : '—'}</b>
              <small>
                有效计量 {info?.energySec != null ? fmt(info.energySec / 3600, 2) + ' 小时' : '—'}
              </small>
            </div>
          </div>
        )
      })}
    </section>
  )
}
