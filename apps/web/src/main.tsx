import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Monitor,
  Sun,
  Moon,
  Settings2,
  Pause,
  Play,
  RotateCcw,
  RefreshCw,
  Expand,
  Shrink,
  ChevronRight,
  Check,
  AlertCircle,
  Clock3,
  Server,
} from 'lucide-react'
import { Popover, Segment } from '@pulse/ui'
import '@pulse/ui/style.css'
import './style.css'
import { duration, ranges, time, shortName, type Span, type Metric, type Page } from './model'
import { useMonitor } from './useMonitor'
import { Hero, SmallCards, MetricDetail, History } from './Trends'
import { HostInfo, Processes, Resources } from './Resources'

const nav = [
  ['overview', '概览'],
  ['processes', '进程'],
  ['history', '历史趋势'],
] as const
const titles = { overview: '算力概览', processes: '进程监控', history: '历史趋势' }
const themes = [
  ['system', '跟随系统', Monitor],
  ['light', '浅色', Sun],
  ['dark', '深色', Moon],
] as const
type Theme = (typeof themes)[number][0]
function usePref<T extends string>(key: string, options: readonly T[]) {
  const [v, set] = useState<T>(() => {
    try {
      const x = localStorage.getItem('pulse.' + key) as T
      return options.includes(x) ? x : options[0]
    } catch {
      return options[0]
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('pulse.' + key, v)
    } catch {
      /* in-memory preferences */
    }
  }, [key, v])
  return [v, set] as const
}
function Preferences({ retry }: { retry: () => void }) {
  const [theme, setTheme] = usePref<Theme>('theme', ['light', 'dark', 'system'])
  const [full, setFull] = useState(false)
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)')
    const change = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (m.matches ? 'dark' : 'light') : theme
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
    <Popover className="icon-button" label="显示设置" trigger={<Settings2 size={20} />}>
      <div className="menu-label">外观</div>
      {themes.map(([v, label, Icon]) => (
        <button className="menu-item" key={v} aria-pressed={v === theme} onClick={() => setTheme(v)}>
          <Icon size={17} />
          {label}
          {theme === v && <Check size={15} />}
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
          {full ? <Shrink size={17} /> : <Expand size={17} />}
          {full ? '退出全屏' : '进入全屏'}
        </button>
      )}
      <button className="menu-item" data-dismiss onClick={retry}>
        <RefreshCw size={17} />
        立即刷新
      </button>
    </Popover>
  )
}
function currentPage(): Page {
  return nav.find(([key]) => location.hash === '#' + key)?.[0] ?? 'overview'
}
function App() {
  const [page, setPage] = useState<Page>(currentPage),
    [span, setSpan] = useState<Span>('5m'),
    [metric, setMetric] = useState<Metric>('gpu')
  const [paused, pause] = useState(false),
    [id, setID] = useState(0),
    [detail, openDetail] = useState<Metric | 'host'>()
  const { data, error, retry, loading } = useMonitor(span, id, 2000, paused)
  const gpu = data?.live.gpus.find((g) => g.index === id) ?? data?.live.gpus[0],
    sys = data?.live.system
  useEffect(() => {
    const sync = () => {
      setPage(currentPage())
      openDetail(undefined)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  useEffect(() => {
    document.title = titles[page] + ' · Pulse' + (sys ? ' · ' + sys.name : '')
  }, [page, sys?.name])
  const pick = (n: number) => {
    pause(false)
    setID(n)
  }
  const host = () => openDetail('host')
  const reconnect = () => {
    pause(false)
    retry()
  }
  const status = paused ? '已暂停' : error ? '正在重连' : data ? '实时更新' : '连接中'
  const view = data ? { data, gpu, detail: openDetail, onHost: host } : null
  const selectedMetric = !gpu && !(metric in (sys?.values ?? {})) ? 'cpu' : metric
  return (
    <>
      <header className="top">
        <div className="wrap bar">
          <a className="logo" href="#overview" aria-label="Pulse 首页">
            <img width="34" height="34" alt="" src="/pulse.svg" />
            Pulse
          </a>
          <nav aria-label="主导航">
            {nav.map(([key, title]) => (
              <a key={key} href={'#' + key} aria-current={key === page ? 'page' : undefined}>
                {title}
              </a>
            ))}
          </nav>
          <div className="tools">
            <div className={'status ' + (paused ? 'hold' : error || !data ? 'down' : '')} role="status">
              <i />
              {status}
            </div>
            <span className="sep" />
            <Preferences retry={reconnect} />
          </div>
        </div>
      </header>
      <main className="wrap">
        <div className="page-head">
          <div>
            <h1>{titles[page]}</h1>
            {sys && (
              <button className="machine" onClick={host} aria-label="主机与硬件信息">
                <Monitor size={16} />
                <span>{sys.name}</span>
                {sys.ip && (
                  <>
                    <i />
                    {sys.ip}
                  </>
                )}
                <i className="uptime" />
                <span className="uptime">已运行 {duration(sys.uptime)}</span>
                <ChevronRight size={13} />
              </button>
            )}
          </div>
          <div className="controls">
            {page === 'history' && data && data.live.gpus.length > 1 && (
              <select
                aria-label="选择 GPU"
                value={gpu?.index}
                onChange={(e) => pick(Number(e.target.value))}
              >
                {data.live.gpus.map((g) => (
                  <option key={g.index} value={g.index}>
                    {g.index} · {shortName(g.name)}
                  </option>
                ))}
              </select>
            )}
            {page !== 'processes' && (
              <Segment
                label="查看时间范围"
                options={ranges}
                value={span}
                onChange={(v) => {
                  pause(false)
                  setSpan(v)
                }}
              />
            )}
            {page === 'processes' && data && (
              <span className="last-sync">
                <Clock3 size={15} />
                {time(data.live.time)}
              </span>
            )}
            <button
              className="freeze"
              aria-label={paused ? '继续刷新' : '暂停刷新'}
              title={paused ? '继续刷新' : '暂停刷新'}
              onClick={() => pause((v) => !v)}
              disabled={!data}
            >
              {paused ? (
                <Play size={15} fill="currentColor" />
              ) : (
                <Pause size={15} strokeWidth={2.5} fill="currentColor" />
              )}
            </button>
          </div>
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
              <div className={'notice ' + (paused ? 'frozen' : '')}>
                <AlertCircle size={17} />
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
            <div className={'content ' + (loading && !error ? 'updating' : '')} aria-busy={loading}>
              {page === 'overview' ? (
                <>
                  <Hero {...view} k={selectedMetric} onMetric={setMetric} onPick={pick} />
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
              ) : page === 'processes' ? (
                <Processes data={data} />
              ) : (
                <History {...view} />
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
                Pulse <i /> 每 2 秒采样 <i /> 保留 24 小时
              </span>
              <span>上次更新 {time(data.live.time)}</span>
            </footer>
          </>
        )}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
