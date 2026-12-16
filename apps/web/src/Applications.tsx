import { useEffect, useState, useRef, useId, type CSSProperties } from 'react'
import {
  AppWindow,
  ArrowDownWideNarrow,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  LayoutGrid,
  List,
  Search,
  Star,
  X,
  Cpu,
  FolderSearch,
  RefreshCw,
  Globe,
  Activity,
  CircleAlert,
} from 'lucide-react'
import { Popover } from '@pulse/ui'
import { memory, percent, time, type Data } from './model'
import { AppIcon, appIcons, identifyApp } from './AppIcons'
import {
  AppHelp,
  AppInspector,
  FavoriteButton,
  Launch,
  protocolName,
  webStatus,
  type Actions,
  type AppPanel,
  type Entry,
} from './AppInspector'
import {
  appSearch,
  attentionFor,
  groupListeners,
  hostAppFor,
  toggleFavorite,
  moveFavorite,
  readSettings,
  defaults,
  orderNames,
  protocolFor,
  resourceLeader,
  scopeNames,
  verifyKey,
  webRank,
  type Scope,
  type AppSample,
  type Favorite,
  type Settings,
  type Protocol,
  type Verification,
  type Listener,
  type Order,
} from './appCatalog'
import './applications.css'
import { StoppedApps } from './AppActivity'
import { AppStorageControl } from './AppStorage'
import { Rolling } from './Rolling'

type Props = { data: Data; paused: boolean; offline: boolean }
const scopes: Scope[] = ['loopback', 'interface', 'all']
type Filter = 'any' | 'web' | 'stars' | 'attention' | Scope

function useInventory(paused: boolean) {
  const [sample, show] = useState<AppSample>()
  const [error, fail] = useState(false)
  const [revision, reload] = useState(0)
  useEffect(() => {
    if (paused) return
    let disposed = false,
      timer = 0,
      request: AbortController | undefined
    async function pull() {
      if (request || disposed || document.hidden) return
      window.clearTimeout(timer)
      request = new AbortController()
      const timeout = window.setTimeout(() => request?.abort(), 6500)
      try {
        const r = await fetch('/api/apps', { cache: 'no-store', signal: request.signal })
        if (!r.ok) throw Error()
        const next: AppSample = await r.json()
        if (!Array.isArray(next.listeners) || !next.time) throw Error()
        if (!disposed) {
          show(next)
          fail(false)
        }
      } catch {
        if (!disposed) fail(true)
      } finally {
        request = undefined
        window.clearTimeout(timeout)
        if (!disposed) timer = window.setTimeout(pull, 4000)
      }
    }
    void pull()
    document.addEventListener('visibilitychange', pull)
    window.addEventListener('online', pull)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      request?.abort()
      document.removeEventListener('visibilitychange', pull)
      window.removeEventListener('online', pull)
    }
  }, [paused, revision])
  return { sample, error, retry: () => reload((r) => r + 1) }
}

function makeEntry(f: Favorite, rows: Listener[], settings: Settings): Entry {
  const pref = settings.options[f.key] ?? {}
  const group = { ...f, rows }
  const base = identifyApp(f.process, f.product, hostAppFor(group)?.name)
  return {
    ...group,
    ...protocolFor(group, pref),
    pref,
    rank: settings.favorites.findIndex((i) => i.key === f.key),
    name: pref.name || base.name,
    icon: pref.icon && Object.hasOwn(appIcons, pref.icon) ? pref.icon : base.icon,
  }
}

const resources = { cpu: 'CPU', gpu: 'GPU', vram: '显存' } as const
function ResourceLeaders({ entries, a }: { entries: Entry[]; a: Actions }) {
  const stats = (Object.keys(resources) as (keyof typeof resources)[]).map((field) => ({
    field,
    leader: resourceLeader(entries, field),
  }))
  if (!stats.some((s) => s.leader)) return null
  return (
    <div className="app-leaders" role="group" aria-label="应用进程树最高占用">
      {stats.map(({ field, leader }) => {
        const active = leader && leader.value > 0 ? leader : undefined
        const title = resources[field] + ' 最高'
        const reading = !leader
          ? '—'
          : field === 'vram'
            ? memory(leader.value)
            : active && active.value < 0.1
              ? '<0.1%'
              : percent(leader.value)
        const text = active
          ? active.entry.name + ' · ' + active.entry.port
          : leader
            ? '未见占用'
            : '暂无读数'
        return (
          <button
            key={field}
            title={title + ' · ' + text}
            disabled={!active}
            onClick={() => active && a.inspect(active.entry, active.row, 'process')}
          >
            <span>{title}</span>
            <strong>{a.stale || a.paused ? reading : <Rolling text={reading} />}</strong>
            <small>
              {text}
              {active && <ChevronRight size={13} />}
            </small>
          </button>
        )
      })}
    </div>
  )
}

function Overview({
  sample,
  entries,
  filter,
  choose,
  help,
  a,
}: {
  sample: AppSample
  entries: Entry[]
  filter: Filter
  choose: (f: Filter) => void
  help: () => void
  a: Actions
}) {
  const stale = a.stale || a.paused
  const uid = useId(),
    count = sample.listeners.length
  const pids = new Set(sample.listeners.map((r) => r.pid).filter(Boolean)).size
  const counts = scopes.map((k) => sample.listeners.filter((r) => r.scope === k).length)
  return (
    <section className="panel app-orbit" data-stale={stale || undefined} aria-label="TCP 监听概况">
      <div className="app-orbit-total">
        <svg viewBox="0 0 126 126" aria-hidden>
          <defs>
            <radialGradient id={uid}>
              <stop stopColor="var(--aqua)" stopOpacity=".24" />
              <stop offset="1" stopColor="var(--aqua)" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="63" cy="63" r="61" fill={'url(#' + uid + ')'} />
          {scopes.map((scope, i) => {
            const n = counts[i],
              dots = Math.min(n, 64),
              r = 33 + i * 12
            return (
              <g
                key={scope}
                data-scope={scope}
                className="app-arc"
                opacity={scopes.some((k) => k === filter) && filter !== scope ? 0.25 : 1}
              >
                <circle
                  cx="63"
                  cy="63"
                  r={r}
                  stroke="currentColor"
                  strokeWidth=".65"
                  fill="none"
                  opacity=".36"
                />
                {Array.from({ length: dots }, (_, j) => (
                  <circle
                    key={j}
                    cx={63 + r}
                    cy="63"
                    r={j === 0 ? 2.7 : 1.65}
                    transform={'rotate(' + ((j * 360) / dots + i * 82) + ' 63 63)'}
                    fill="currentColor"
                  />
                ))}
              </g>
            )
          })}
          {!stale && count > 0 && (
            <circle
              key={sample.time}
              className="app-echo"
              cx="63"
              cy="63"
              r="23"
              stroke="var(--aqua)"
              fill="none"
            />
          )}
        </svg>
        <AppWindow className="app-orbit-icon" size={25} aria-hidden />
        <div>
          <span className="app-kicker">应用入口</span>
          <strong>{entries.length}</strong>
          <p>
            {pids} 个进程 · {count} 条 TCP 绑定
          </p>
        </div>
      </div>
      <div className="app-dist">
        <div className="app-dist-head">
          <span>监听范围</span>
          <button type="button" onClick={help}>
            <CircleHelp size={15} /> 访问说明
          </button>
        </div>
        <div className="app-distribution">
          {scopes.map((k, i) => (
            <i data-scope={k} key={k} style={{ width: (count ? (100 * counts[i]) / count : 0) + '%' }} />
          ))}
        </div>
        <div className="app-dist-keys" role="group" aria-label="按监听范围筛选">
          {scopes.map((k, i) => (
            <button
              key={k}
              data-scope={k}
              aria-pressed={filter === k}
              onClick={() => choose(filter === k ? 'any' : k)}
            >
              <i />
              {scopeNames[k]} <b>{counts[i]}</b>
            </button>
          ))}
        </div>
      </div>
      <ResourceLeaders entries={entries} a={a} />
    </section>
  )
}
function Card({ e, a }: { e: Entry; a: Actions }) {
  const notice = attentionFor(e, a)
  const row = e.rows[0],
    online = !!row
  const color = appIcons[e.icon].top
  const connections = e.rows.every((r) => r.connections != null)
    ? e.rows.reduce((s, r) => s + r.connections!, 0)
    : undefined
  return (
    <article
      className="panel app-card"
      data-sleep={!online || undefined}
      style={{ '--app-tint': color } as CSSProperties}
    >
      <div className="app-card-header">
        <button className="app-identity" onClick={() => a.inspect(e)} title={'查看 ' + e.name + ' 详情'}>
          <AppIcon name={e.icon} />
          <span>
            <strong>{e.name}</strong>
            <small>
              {online ? protocolName(e, row, a) : notice ? '未匹配' : '待确认'} <i /> {e.port}
            </small>
          </span>
        </button>
        <FavoriteButton e={e} a={a} />
      </div>
      {online ? (
        <>
          <button
            className="app-resource"
            aria-label={'查看关联进程 ' + row.pid + ' ' + e.name}
            onClick={() => a.inspect(e, undefined, 'process')}
          >
            <span>PID {row.pid || '—'}</span>
            <i />
            <Cpu size={14} />
            <span>{percent(row.cpu)}</span>
            <i />
            <span>{row.ram == null ? '—' : memory(row.ram)}</span>
          </button>
          {(connections != null || row.runtime?.gpu != null || row.runtime?.vram != null) && (
            <button
              className="app-resource app-tree-line"
              onClick={() => a.inspect(e)}
              title="查看应用运行趋势"
            >
              {connections != null && <span>{connections} 个连接</span>}
              {row.runtime?.gpu != null && <span>GPU {percent(row.runtime.gpu)}</span>}
              {row.runtime?.vram != null && <span>显存 {memory(row.runtime.vram)}</span>}
            </button>
          )}
          <div className="app-card-footer">
            <button
              className="app-routing"
              title={notice?.row && notice.row.address + ' · ' + notice.text}
              onClick={() => a.inspect(e, notice?.row, notice?.panel ?? 'access')}
            >
              <span className="app-scope" data-scope={row.scope}>
                {scopeNames[row.scope]} {e.rows.length > 1 ? ' · ' + e.rows.length + ' 绑定' : ''}
              </span>
              <span className={notice && 'app-notice'}>{notice?.text ?? webStatus(e, row, a)}</span>
            </button>
            <Launch row={row} e={e} a={a} />
          </div>
        </>
      ) : (
        <div className="app-card-footer">
          <span className={notice ? 'app-notice' : 'app-note'}>
            {notice?.text ?? (a.stale ? '等待刷新' : '采样不完整')}
          </span>
          <button className="app-more" onClick={() => a.inspect(e)}>
            详情
          </button>
        </div>
      )}
    </article>
  )
}

function Bindings({ rows, a }: { rows: { e: Entry; r: Listener }[]; a: Actions }) {
  return (
    <div className="panel app-list">
      <div className="app-table-head">
        <span>应用 / 进程</span>
        <span>端口 / 协议</span>
        <span>绑定地址 / 范围</span>
        <span>检查与任务</span>
        <span>操作</span>
      </div>
      {rows.map(({ e, r }) => {
        const notice = attentionFor({ ...e, rows: [r] }, a)
        return (
          <div className="app-line" key={e.key + r.address}>
            <button className="app-identity" onClick={() => a.inspect(e, r)}>
              <AppIcon name={e.icon} size={36} />
              <span>
                <strong>{e.name}</strong>
                <small>
                  {e.process || '未知进程'} · {r.pid || '—'}
                </small>
              </span>
            </button>
            <button className="app-port" onClick={() => a.inspect(e, r, 'access')}>
              <strong>{r.port}</strong>
              <small>{protocolName(e, r, a)}</small>
            </button>
            <button className="app-bind" onClick={() => a.inspect(e, r, 'access')}>
              <span>{r.address}</span>
              <small className="app-scope" data-scope={r.scope}>
                {scopeNames[r.scope]}
                {r.adapter ? ' · ' + r.adapter : ''}
              </small>
            </button>
            {notice ? (
              <button className="app-row-state app-notice" onClick={() => a.inspect(e, r, notice.panel)}>
                {notice.text} <ChevronRight size={14} />
              </button>
            ) : (
              <span className="app-row-state">{webStatus(e, r, a)}</span>
            )}
            <div className="app-line-actions">
              <FavoriteButton e={e} a={a} />
              <Launch small row={r} e={e} a={a} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function localBrowser() {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)
}
function AppWorkspace({ data, paused, offline, storageKey }: Props & { storageKey: string }) {
  const { sample, error, retry } = useInventory(paused || offline)
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      return readSettings(localStorage.getItem(storageKey))
    } catch {
      return defaults
    }
  })
  const [unsaved, warn] = useState(false)
  const [query, search] = useState(''),
    [filter, setFilter] = useState<Filter>('any')
  const [selected, pick] = useState<{ entry: Entry; preferred?: string; panel?: AppPanel; id?: string }>()
  const [help, explain] = useState(false)
  const [page, turn] = useState(0)
  const [checks, setChecks] = useState<Record<string, Verification>>({})
  const [pending, checking] = useState('')
  const activeCheck = useRef<AbortController | null>(null)
  // Expire the visible result even while live sampling is paused.
  const expiry = useRef(new Map<string, number>())
  useEffect(() => {
    const active = expiry.current
    return () => {
      activeCheck.current?.abort()
      active.forEach((id) => window.clearTimeout(id))
    }
  }, [])
  const [message, toast] = useState('')
  const timer = useRef(0)
  const header = useRef<HTMLDivElement>(null)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const { mode, order } = settings
  const persist = (next: Settings) => {
    setSettings(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      warn(false)
    } catch {
      warn(true)
    }
  }
  const flash = (s: string) => {
    toast(s)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => toast(''), 1850)
  }
  function choose(f: Filter) {
    setFilter(f)
    turn(0)
  }
  const stale = error || offline
  const local = !!sample?.local && localBrowser()
  const actions: Actions = {
    local,
    partial: !!sample?.partial,
    now: sample?.time ?? 0,
    stale,
    paused,
    checks,
    toggle: (e) => {
      persist(toggleFavorite(settings, e))
      flash(e.rank >= 0 ? '已取消收藏' : '已加入常用应用')
    },
    inspect: (entry, r, panel) =>
      pick({
        entry,
        preferred: r?.address,
        panel,
        id: (r ?? entry.rows.find((l) => l.app?.monitor) ?? entry.rows[0])?.runtime?.id,
      }),
    copy: async (text) => {
      try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text)
        else {
          const box = document.createElement('textarea')
          box.value = text
          box.style.cssText = 'position:fixed;opacity:0;top:0;left:0'
          const active = document.activeElement
          ;(document.querySelector('dialog[open]') ?? document.body).appendChild(box)
          try {
            box.select()
            if (!document.execCommand('copy')) throw Error()
          } finally {
            box.remove()
            if (active instanceof HTMLElement) active.focus({ preventScroll: true })
          }
        }
        flash('地址已复制')
        return true
      } catch {
        window.prompt('请复制此地址', text)
        return false
      }
    },
  }
  async function verify(r: Listener, protocol: Protocol) {
    if (!r.check || !local || stale || paused || pending || protocol === 'tcp') return ''
    checking(verifyKey(r, protocol))
    const request = new AbortController()
    activeCheck.current = request
    const timeout = window.setTimeout(() => request.abort(), 5000)
    try {
      const result = await fetch('/api/apps/check', {
        headers: { 'X-Pulse-Binding': r.check, 'X-Pulse-Web': protocol },
        cache: 'no-store',
        signal: request.signal,
      })
      if (result.status === 409) {
        retry()
        return '监听进程已变化，正在更新。'
      }
      if (!result.ok) throw Error()
      const v: Verification = await result.json()
      const key = verifyKey(r, protocol)
      setChecks((last) => ({ ...last, [key]: v }))
      window.clearTimeout(expiry.current.get(key))
      expiry.current.set(
        key,
        window.setTimeout(() => {
          expiry.current.delete(key)
          setChecks((last) => {
            const fresh = { ...last }
            delete fresh[key]
            return fresh
          })
        }, 60000),
      )
      return v.code
        ? '主机收到 ' + protocol.toUpperCase() + ' ' + v.code + ' 响应。'
        : '主机未收到有效响应，请核对协议和服务状态。'
    } catch {
      return '暂时无法验证，请稍后重试。'
    } finally {
      activeCheck.current = null
      clearTimeout(timeout)
      checking('')
    }
  }
  if (!sample)
    return (
      <section className="panel app-empty">
        <Activity size={30} />
        <h2>
          {error
            ? '暂时无法读取应用'
            : paused
              ? '继续刷新后读取应用'
              : offline
                ? '等待主机连接'
                : '正在读取应用与服务…'}
        </h2>
        {error && (
          <button className="link" onClick={retry}>
            重新读取
          </button>
        )}
      </section>
    )

  const groups = groupListeners(sample.listeners)
  const entries = groups.map((g) => makeEntry(g, g.rows, settings))
  const active = new Map(entries.map((e) => [e.key, e]))
  const favorite = settings.favorites.map((f) => active.get(f.key) ?? makeEntry(f, [], settings))
  const selectedEntry =
    selected && (active.get(selected.entry.key) ?? makeEntry(selected.entry, [], settings))
  const term = query.trim().toLowerCase()
  const matchesSearch = appSearch(term)
  const needsAttention = (e: Entry, r?: Listener) =>
    !!attentionFor(r ? { ...e, rows: [r] } : e, actions) && matchesSearch(e, r)
  const attentionCount = [...entries, ...favorite.filter((e) => !e.rows.length)].filter((e) =>
    e.rows.length ? e.rows.some((r) => needsAttention(e, r)) : needsAttention(e),
  ).length
  const matches = (e: Entry, r?: Listener) => {
    if (filter === 'attention') return needsAttention(e, r)
    if ((filter === 'stars' && e.rank < 0) || (filter === 'web' && e.protocol === 'tcp')) return false
    if (filter !== 'any' && filter !== 'web' && filter !== 'stars' && filter !== r?.scope) return false
    return matchesSearch(e, r)
  }
  const visible = (e: Entry) => {
    if (!e.rows.length) return matches(e) ? [e] : []
    const rows = e.rows.filter((r) => matches(e, r))
    return rows.length ? [{ ...e, rows }] : []
  }
  const sort = (x: Entry, y: Entry) => {
    if (order === 'web') {
      const delta = webRank(x) - webRank(y)
      if (delta) return delta
    }
    if (order === 'ram' || order === 'cpu') {
      const delta = (y.rows[0]?.[order] ?? -1) - (x.rows[0]?.[order] ?? -1)
      if (delta) return delta
    }
    if (order === 'title') {
      const delta = x.name.localeCompare(y.name, 'zh-CN')
      if (delta) return delta
    }
    return x.port - y.port || x.name.localeCompare(y.name, 'zh-CN')
  }
  const list = mode === 'list'
  const pinned = favorite
    .flatMap(visible)
    .filter((e) => !list || (filter === 'attention' && !e.rows.length))
  const all = entries
    .filter((e) => list || e.rank < 0)
    .flatMap(visible)
    .sort(sort)
  const bindings = list ? all.flatMap((e) => e.rows.map((r) => ({ e, r }))) : []
  const total = list ? bindings.length : all.length
  const size = list ? 30 : 12,
    last = Math.max(0, Math.ceil(total / size) - 1),
    current = Math.min(last, page)
  function go(n: number) {
    turn(n)
    header.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <>
      <Overview
        sample={sample}
        entries={entries}
        filter={filter}
        choose={choose}
        help={() => explain(true)}
        a={actions}
      />
      {(!!sample.stopped?.length || sample.storage) && (
        <div className="app-records">
          {!!sample.stopped?.length && <StoppedApps rows={sample.stopped} paused={paused || stale} />}
          {sample.storage && (
            <AppStorageControl
              state={sample.storage}
              host={data.live.system.name}
              paused={paused || stale}
              refresh={retry}
              notify={flash}
            />
          )}
        </div>
      )}
      {error && (
        <div className="notice" role="alert">
          应用清单更新失败，显示上次结果。<button onClick={retry}>重试</button>
        </div>
      )}
      {sample.partial && <p className="app-note">部分系统信息未能读取，当前列表可能不完整。</p>}
      {unsaved && (
        <p className="app-note" role="alert">
          浏览器无法保存偏好，本次修改只在当前页面生效。
        </p>
      )}
      <div className="app-toolbar">
        <div className="app-chips" role="group" aria-label="应用筛选">
          <button aria-pressed={filter === 'any'} onClick={() => choose('any')}>
            全部
          </button>
          <button aria-pressed={filter === 'web'} onClick={() => choose('web')}>
            <Globe size={15} /> Web
          </button>
          <button aria-pressed={filter === 'stars'} onClick={() => choose('stars')}>
            <Star size={15} /> 收藏
          </button>
          <button
            className="app-attention"
            aria-pressed={filter === 'attention'}
            data-active={attentionCount > 0 || undefined}
            onClick={() => choose(filter === 'attention' ? 'any' : 'attention')}
          >
            <CircleAlert size={15} /> 需关注 <b>{stale ? '—' : attentionCount}</b>
          </button>
          {scopes.map(
            (k) =>
              filter === k && (
                <button key={k} aria-pressed="true" onClick={() => choose('any')}>
                  {scopeNames[k]}
                  <X size={14} />
                </button>
              ),
          )}
        </div>
        <div className="app-tools">
          <label className="app-query">
            <Search size={16} />
            <input
              type="search"
              aria-label="搜索应用、端口或进程"
              placeholder="搜索应用、地址或端口"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                turn(0)
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  search('')
                  turn(0)
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <Popover
            trigger={<ArrowDownWideNarrow size={18} />}
            className="app-tool"
            label={'排序 · ' + orderNames[order]}
          >
            {(Object.keys(orderNames) as Order[]).map((k) => (
              <button
                className="menu-item"
                key={k}
                data-dismiss
                aria-pressed={order === k}
                onClick={() => {
                  persist({ ...settings, order: k })
                  turn(0)
                }}
              >
                {orderNames[k]}
                {k === order && <Check size={15} />}
              </button>
            ))}
          </Popover>
          <div className="app-modes" role="group" aria-label="视图">
            <button
              type="button"
              aria-label="卡片视图"
              title="卡片视图"
              aria-pressed={!list}
              onClick={() => {
                persist({ ...settings, mode: 'cards' })
                turn(0)
              }}
            >
              <LayoutGrid size={17} />
            </button>
            <button
              type="button"
              aria-label="列表视图"
              title="列表视图"
              aria-pressed={list}
              onClick={() => {
                persist({ ...settings, mode: 'list' })
                turn(0)
              }}
            >
              <List size={19} />
            </button>
          </div>
        </div>
      </div>
      {pinned.length > 0 && (
        <section className="app-section">
          <div className="app-section-header">
            <h2>
              常用应用 <small>{pinned.length}</small>
            </h2>
            {pinned.length > 1 && <span>在详情中调整顺序</span>}
          </div>
          <div className="app-grid">
            {pinned.map((e) => (
              <Card key={e.key} e={e} a={actions} />
            ))}
          </div>
        </section>
      )}
      {(total > 0 || !pinned.length) && (
        <section className="app-section">
          <div className="app-section-header" ref={header}>
            <h2>
              {list
                ? '监听列表'
                : filter === 'attention'
                  ? '需关注的应用'
                  : pinned.length
                    ? '其他运行中应用'
                    : '正在运行'}{' '}
              <small>{total}</small>
            </h2>
            <button
              disabled={paused || offline}
              onClick={retry}
              title="刷新应用清单"
              aria-label="刷新应用清单"
            >
              <RefreshCw size={13} />
              {paused ? '已暂停' : stale ? '等待刷新' : time(sample.time)}
            </button>
          </div>
          {total > 0 ? (
            list ? (
              <Bindings a={actions} rows={bindings.slice(current * size, (current + 1) * size)} />
            ) : (
              <div className="app-grid">
                {all.slice(current * size, (current + 1) * size).map((e) => (
                  <Card key={e.key} e={e} a={actions} />
                ))}
              </div>
            )
          ) : (
            <div className="panel app-empty">
              <FolderSearch size={34} />
              <h2>
                {filter === 'attention' && !term
                  ? stale
                    ? '等待应用清单恢复'
                    : '本次采样没有需关注的入口'
                  : term
                    ? '没有匹配的应用'
                    : filter === 'stars'
                      ? '暂无匹配的收藏'
                      : !entries.length
                        ? '未发现 TCP 监听'
                        : '当前筛选下没有应用'}
              </h2>
              {filter === 'attention' && !term && !stale && (
                <p>检查收藏入口、无响应或 HTTP 5xx、任务排队及低活动显存驻留。</p>
              )}
              {filter === 'stars' && (
                <p>
                  {list
                    ? '列表只显示正在监听的绑定。切换到卡片可查看已离线的收藏。'
                    : '点星标即可将应用固定在最前面。'}
                </p>
              )}
              {(term || filter !== 'any') && (
                <button
                  className="link"
                  onClick={() => {
                    search('')
                    choose('any')
                  }}
                >
                  显示全部
                </button>
              )}
            </div>
          )}
          {last > 0 && (
            <div className="app-pages">
              <button
                className="app-tool"
                aria-label="上一页"
                disabled={current === 0}
                onClick={() => go(current - 1)}
              >
                <ChevronLeft size={17} />
              </button>
              <span>
                {current + 1} / {last + 1}
              </span>
              <button
                className="app-tool"
                aria-label="下一页"
                disabled={current === last}
                onClick={() => go(current + 1)}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          )}
        </section>
      )}
      {message && (
        <div className="app-toast" role="status">
          {message}
        </div>
      )}
      {help && <AppHelp close={() => explain(false)} />}
      {selectedEntry && (
        <AppInspector
          e={selectedEntry}
          a={actions}
          preferred={selected?.preferred}
          initial={selected?.panel}
          previousID={selected?.id}
          data={data}
          total={favorite.length}
          pending={pending}
          verify={verify}
          close={() => pick(undefined)}
          move={(dir) => persist(moveFavorite(settings, selectedEntry.key, dir))}
          save={(pref) => {
            const options = { ...settings.options }
            if (pref.name || pref.icon || pref.protocol) options[selectedEntry.key] = pref
            else delete options[selectedEntry.key]
            persist({ ...settings, options })
          }}
        />
      )}
    </>
  )
}

export function Applications(props: Props) {
  const key = 'pulse.apps.v1.' + props.data.live.system.name.toLowerCase()
  return <AppWorkspace {...props} storageKey={key} key={key} />
}
