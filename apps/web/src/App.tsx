import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Monitor,
  Sun,
  Moon,
  SlidersHorizontal,
  Search,
  Pause,
  Play,
  RotateCcw,
  RefreshCw,
  Expand,
  Shrink,
  ChevronDown,
  Check,
  AlertCircle,
  Server,
  Network,
  ChartSpline,
  LayoutGrid,
  AppWindow,
  ListFilter,
  Cpu,
  Info,
  Download,
  CircuitBoard,
  Telescope,
} from 'lucide-react'
import { version } from '../package.json'
import { Popover, Segment } from '@pulse/ui'
import {
  duration,
  ranges,
  resolution,
  time,
  shortName,
  exportCSV,
  type Data,
  type GPU,
  type Span,
  type Metric,
  type Page,
} from './model'
import { useMonitor } from './useMonitor'
import { Hero, SmallCards, MetricDetail, History } from './Trends'
import { useRhythm, Rhythm, Mark } from './Rhythm'
import { sceneName } from './scene/edition'
import { Stage } from './scene/Stage'
import { HostInfo, Processes, Resources } from './Resources'
import { Hardware } from './Hardware'
import { Applications } from './Applications'
import { Devices } from './Devices'
import { Help } from './Help'
import { QuickFind } from './QuickFind'
import { useFeed } from './useFeed'
import type { Fleet } from './deviceConfig'
import { Insights } from './Insights'
import { useMobileInstall } from './MobileInstall'
import { useDiagnostics } from './Diagnostics'
import { useNetworkAccess } from './NetworkAccess'

const nav = [
  ['overview', '总览', LayoutGrid],
  ['devices', '设备', Network],
  ['hardware', '硬件', CircuitBoard],
  ['apps', '应用', AppWindow],
  ['processes', '进程', ListFilter],
  ['history', '历史', ChartSpline],
  ['insights', '洞察', Telescope],
] as const
const titles = {
  overview: '算力概览',
  devices: '算力中心',
  hardware: '硬件监测',
  apps: '应用与服务',
  processes: '进程监控',
  history: '历史趋势',
  insights: '运行洞察',
}
const themes = [
  ['system', '跟随系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
] as const
type Theme = (typeof themes)[number][0]

function Preferences({ retry, extras }: { retry: () => void; extras: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const value = localStorage.getItem('pulse.theme')
      if (value === 'light' || value === 'dark' || value === 'system') return value
    } catch {
      /* Preferences are optional. */
    }
    return 'dark'
  })
  const [full, setFull] = useState(!!document.fullscreenElement)
  useLayoutEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)')
    const change = () => {
      const dark = theme === 'dark' || (theme === 'system' && m.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? '#101115' : '#f4f5f8')
    }
    change()
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [theme])
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  return (
    <Popover className="icon-button" label="显示设置" trigger={<SlidersHorizontal size={19} />}>
      <div className="menu-label">外观</div>
      {themes.map(([v, label, Icon]) => (
        <button
          className="menu-item"
          key={v}
          aria-pressed={v === theme}
          onClick={() => {
            setTheme(v)
            try {
              localStorage.setItem('pulse.theme', v)
            } catch {
              /* Keep the in-memory choice. */
            }
          }}
        >
          <Icon size={18} />
          {label}
          {theme === v && <Check size={16} />}
        </button>
      ))}
      <hr />
      {document.fullscreenEnabled && (
        <button
          className="menu-item"
          data-dismiss
          onClick={() => {
            if (full) void document.exitFullscreen()
            else void document.documentElement.requestFullscreen()
          }}
        >
          {full ? <Shrink size={18} /> : <Expand size={18} />}
          {full ? '退出全屏' : '进入全屏'}
        </button>
      )}
      <button className="menu-item" data-dismiss onClick={retry}>
        <RefreshCw size={18} />
        立即刷新
      </button>
      {extras}
    </Popover>
  )
}

function SwitchHost({ page, span }: { page: Page; span: Span }) {
  const { data, error } = useFeed<Fleet>('/api/devices', false, 12000)
  if (!data?.devices.length || error) return null
  return (
    <>
      <hr />
      <div className="menu-label">切换主机 · 保留当前页面</div>
      {data.devices.map((p) => (
        <button
          type="button"
          className="menu-item"
          key={p.address}
          data-dismiss
          title={p.address}
          onClick={() => {
            const hash = '#' + page
            // Navigate directly. No remote authorizations or history data are
            // carried over and Back returns to the original dashboard.
            const url = 'http://' + p.address + '/?range=' + span + hash
            window.location.assign(url)
          }}
        >
          <Monitor size={16} />
          <span>{p.alias || p.live?.system.name || p.address}</span>
        </button>
      ))}
    </>
  )
}
function DevicePicker({
  data,
  gpu,
  onPick,
  onHost,
  page,
  span,
}: {
  data: Data
  gpu?: GPU
  onPick: (id: number) => void
  onHost: () => void
  page: Page
  span: Span
}) {
  const { system: s, gpus } = data.live
  const all = page === 'processes'
  const hostOnly = page === 'apps' || page === 'devices'
  return (
    <Popover
      align="left"
      label={(hostOnly ? '设备 · ' : '设备与显卡 · ') + s.name}
      className="device-picker"
      trigger={
        <>
          <Monitor size={17} />
          <span>{s.name}</span>
          {!hostOnly && gpus.length > 1 && <small>{all ? '全部 GPU' : 'GPU ' + gpu?.index}</small>}
          <ChevronDown size={14} />
        </>
      }
    >
      <div className="menu-host">
        <strong>{s.name}</strong>
        <span>{s.ip}</span>
        <span>已运行 {duration(s.uptime)}</span>
      </div>
      <button className="menu-item" data-dismiss onClick={onHost}>
        <Info size={17} />
        设备信息
      </button>
      {!hostOnly && !!gpus.length && (
        <>
          <hr />
          <div className="menu-label">{all ? '进程涵盖所有显卡' : '当前显卡'}</div>
          {gpus.map((g) => (
            <button
              className="menu-item"
              key={g.index}
              data-dismiss
              aria-pressed={!all && gpu?.index === g.index}
              onClick={() => {
                onPick(g.index)
                if (all) location.hash = 'overview'
              }}
            >
              <Cpu size={17} />
              <span>
                {g.index} · {shortName(g.name)}
              </span>
              {!all && gpu?.index === g.index && <Check size={16} />}
            </button>
          ))}
        </>
      )}
      <SwitchHost page={page} span={span} />
    </Popover>
  )
}

function currentPage(): Page {
  return nav.find(([key]) => location.hash === '#' + key)?.[0] ?? 'overview'
}
export function App() {
  const mobile = useMobileInstall()
  const network = useNetworkAccess()
  const [page, setPage] = useState<Page>(currentPage)
  const [span, setSpan] = useState<Span>(
    () => ranges.find(([k]) => k === new URLSearchParams(location.search).get('range'))?.[0] ?? '5m',
  )
  const [metric, setMetric] = useState<Metric>('gpu')
  const [paused, pause] = useState(false)
  const [id, setID] = useState(0)
  const [detail, openDetail] = useState<Metric | 'host'>()
  const [finding, find] = useState(false)
  const useRange = !['processes', 'apps', 'devices'].includes(page)
  const { data, error, retry, loading, displayedGPU } = useMonitor(
    useRange ? span : '5m',
    id,
    2000,
    paused,
  )
  const gpu = data?.live.gpus.find((g) => g.index === displayedGPU) ?? data?.live.gpus[0]
  const sys = data?.live.system
  const diagnostics = useDiagnostics({ data, paused, error })
  const rhythm = useRhythm(
    page,
    gpu ? gpu.values.gpu : sys?.values.cpu,
    gpu?.values.temp,
    paused || error || !data,
    data?.live.time,
    gpu?.index,
  )
  useEffect(() => {
    const sync = () => {
      setPage(currentPage())
      find(false)
      openDetail(undefined)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== 'k' ||
        e.isComposing ||
        e.altKey ||
        e.shiftKey
      )
        return
      if (document.querySelector('.is-expanded,dialog[open],.menu.glass')) return
      e.preventDefault()
      find(true)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => {
    document.title = titles[page] + ' · Pulse ' + sceneName + (sys ? ' · ' + sys.name : '')
  }, [page, sys?.name])

  const host = () => openDetail('host')
  const reconnect = () => {
    pause(false)
    retry()
  }
  const status = paused ? '已暂停' : error ? '正在重连' : data ? '实时更新' : '连接中'
  const view = data ? { data, gpu, detail: openDetail, onHost: host } : null
  const selectedMetric =
    data && (!gpu || !data.history.stats[metric]) && !(metric in (sys?.values ?? {}))
      ? gpu && data.history.stats.gpu
        ? 'gpu'
        : 'cpu'
      : metric
  return (
    <Rhythm.Provider value={rhythm}>
      <header className="top">
        <div className="wrap bar">
          <div className="brand">
            <a className="logo" href="#overview" aria-label="Pulse 首页">
              <Mark />
              <span>Pulse</span>
            </a>
            {data && (
              <DevicePicker
                data={data}
                gpu={gpu}
                onPick={(n) => {
                  pause(false)
                  setID(n)
                }}
                onHost={host}
                page={page}
                span={span}
              />
            )}
          </div>
          <nav
            className="switcher"
            aria-label="主导航"
            style={
              { '--items': nav.length, '--position': nav.findIndex(([p]) => p === page) } as CSSProperties
            }
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
              const links = Array.from(e.currentTarget.querySelectorAll('a'))
              const i = links.indexOf(e.target as HTMLAnchorElement)
              if (i < 0) return
              const targets: Record<string, number> = {
                ArrowRight: (i + 1) % links.length,
                ArrowLeft: (i + links.length - 1) % links.length,
                Home: 0,
                End: links.length - 1,
              }
              const next = links[targets[e.key]]
              if (!next) return
              e.preventDefault()
              next.focus({ preventScroll: true })
            }}
          >
            {nav.map(([key, title, Icon]) => (
              <a key={key} href={'#' + key} aria-current={key === page ? 'page' : undefined}>
                <Icon size={17} strokeWidth={page === key ? 2.35 : 1.9} />
                {title}
              </a>
            ))}
          </nav>
          <div className="tools">
            <div className={'status ' + (paused ? 'hold' : error || !data ? 'down' : '')} role="status">
              <i key={data?.live.time} />
              <span>{status}</span>
            </div>
            <div className="tool-group">
              <button
                className="icon-button"
                onClick={() => find(true)}
                title="快速查找 · Ctrl / ⌘ K"
                aria-label="快速查找"
                aria-keyshortcuts="Control+k Meta+k"
              >
                <Search size={18} />
              </button>
              <button
                className="icon-button"
                aria-label={paused ? '继续刷新' : '暂停刷新'}
                title={paused ? '继续刷新' : '暂停刷新'}
                onClick={() => pause((v) => !v)}
                disabled={!data || (!paused && loading)}
              >
                {paused ? (
                  <Play size={16} fill="currentColor" />
                ) : (
                  <Pause size={16} fill="currentColor" />
                )}
              </button>
              <Preferences
                retry={reconnect}
                extras={
                  <>
                    {network.entry}
                    {diagnostics.entry}
                    {mobile.entry}
                  </>
                }
              />
            </div>
          </div>
        </div>
      </header>
      <main className={'wrap' + (paused || error ? ' is-static' : '')}>
        {mobile.releaseNotice}
        <div className="page-head">
          {page === 'devices' ? (
            <div className="hub-heading">
              <h1>{titles[page]}</h1>
              <Help title="设备读数" hint="外圈显示最忙的 GPU，内圈显示 CPU。">
                <p>外圈显示最忙的 GPU 利用率，内圈显示 CPU 利用率。</p>
                <p>可用显存按单卡排名，仅比较当前分组中已更新的设备。</p>
                <p>各设备显示自己的采样时间。响应时间由本机测量。</p>
              </Help>
            </div>
          ) : (
            <h1>{titles[page]}</h1>
          )}
          {page === 'processes' && data && (
            <span className="last-sync">更新于 {time(data.live.time)}</span>
          )}
          {useRange && (
            <div className="controls">
              <Segment
                label="查看时间范围"
                options={ranges}
                value={span}
                onChange={(v) => {
                  pause(false)
                  setSpan(v)
                }}
              />
              <Popover
                className="action range-menu"
                label="选择时间范围"
                trigger={
                  <>
                    {ranges.find(([key]) => key === span)?.[1]}
                    <ChevronDown size={16} />
                  </>
                }
              >
                {ranges.map(([key, label]) => (
                  <button
                    key={key}
                    data-dismiss
                    className="menu-item"
                    aria-pressed={key === span}
                    onClick={() => {
                      pause(false)
                      setSpan(key)
                    }}
                  >
                    {label}
                    {key === span && <Check size={16} />}
                  </button>
                ))}
              </Popover>
            </div>
          )}
        </div>
        {!data && (
          <div className="panel waiting">
            <Server size={40} />
            <h2>{error ? '暂时无法连接到采集服务' : '正在读取硬件数据'}</h2>
            {error ? (
              <button className="action" onClick={reconnect}>
                <RotateCcw size={16} />
                重新连接
              </button>
            ) : (
              <div className="spinner" />
            )}
          </div>
        )}
        {data && view && (
          <>
            {(error || paused || !data.persistent) && (
              <div role="status" className={'notice ' + (paused ? 'frozen' : '')}>
                <AlertCircle size={18} />
                <span>
                  {paused
                    ? '已暂停显示，后台仍在采集。'
                    : error
                      ? '连接中断，正尝试重新连接。'
                      : '磁盘记录不可用，当前只保留内存中的采样。'}{' '}
                  数据时间 {time(data.live.time)}
                </span>
                <button onClick={reconnect}>{paused ? '继续刷新' : '重试'}</button>
              </div>
            )}
            <div
              key={page}
              className={'content ' + (loading && !error ? 'updating' : '')}
              aria-busy={loading}
            >
              {page === 'overview' ? (
                <>
                  <Stage {...view} error={error} paused={paused} onPause={() => pause((v) => !v)} />
                  <Hero {...view} k={selectedMetric} onMetric={setMetric} />
                  <SmallCards {...view} />
                  <div className="bottom-grid">
                    <Resources {...view} />
                    <Processes
                      data={data}
                      more={() => {
                        location.hash = 'processes'
                      }}
                    />
                  </div>
                </>
              ) : page === 'devices' ? (
                <Devices data={data} paused={paused || error} />
              ) : page === 'hardware' ? (
                <Hardware {...view} />
              ) : page === 'apps' ? (
                <Applications data={data} paused={paused} offline={error} />
              ) : page === 'insights' ? (
                <Insights
                  {...view}
                  key={[sys?.name, gpu?.index, gpu?.name].join(':')}
                  paused={paused || error || loading}
                />
              ) : page === 'processes' ? (
                <Processes data={data} />
              ) : (
                <>
                  <div className="history-intro">
                    <div>
                      {gpu && (
                        <strong>
                          GPU {gpu.index} · {shortName(gpu.name)}
                        </strong>
                      )}
                      <span>
                        {data.history.step > 2000
                          ? (data.history.sourceStep > 2000
                              ? resolution(data.history.sourceStep) + ' 摘要 · '
                              : '') +
                            '曲线每 ' +
                            resolution(data.history.step) +
                            ' 取均值，保留实测峰值'
                          : '每 2 秒采样，仅显示已有记录'}
                      </span>
                    </div>
                    <button className="action" disabled={loading} onClick={() => exportCSV(data, gpu)}>
                      <Download size={17} />
                      导出 CSV
                    </button>
                  </div>
                  <History {...view} />
                </>
              )}
            </div>
            {detail === 'host' ? (
              <HostInfo data={data} gpu={gpu} close={() => openDetail(undefined)} />
            ) : (
              detail && (
                <MetricDetail k={detail} data={data} gpu={gpu} close={() => openDetail(undefined)} />
              )
            )}
            <footer>
              <span>
                Pulse {version} · {sceneName} <i /> 每 2 秒采样 <i /> 原始 24 小时 · 摘要最长 1 年
              </span>
              <span>上次更新 {time(data.live.time)}</span>
            </footer>
          </>
        )}
      </main>
      {mobile.dialog}
      {network.dialog}
      {diagnostics.dialog}
      {finding && (
        <QuickFind
          data={data}
          gpu={gpu}
          pages={nav.map(([id, label, Icon]) => ({ id, Icon, title: titles[id], label }))}
          close={() => find(false)}
          detail={openDetail}
        />
      )}
    </Rhythm.Provider>
  )
}
