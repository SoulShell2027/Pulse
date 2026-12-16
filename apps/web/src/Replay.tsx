import { useEffect, useState } from 'react'
import { Dialog } from '@pulse/ui'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { Help } from './Help'
import {
  type Data,
  type Metric,
  type GPU,
  type Series,
  memory,
  metrics,
  percent,
  time,
  value,
} from './model'
import './replay.css'

type Frame = {
  time: number
  first: number
  prev?: number
  next?: number
  sample?: Series['points'][number]
}
type AppSample = {
  id: string
  name: string
  address: string
  port: number
  cpu?: number
  gpu?: number
  vram?: number
}
type AppReport = { start: number; end: number; apps: AppSample[] }
const day = 86_400_000
const peakNames = {
  gpu: 'GPU',
  vram: '显存',
  temp: '温度',
  power: '功耗',
  cpu: 'CPU',
  ram: '内存',
  cpuTemp: '温度',
  cpuPower: '功耗',
}

// Keep only data that belongs to the requested instant. A new drag cancels
// the pending request before any old values can appear against a new time.
function usePoint<T>(url: string, retry: number, keepPrevious = false) {
  const [reply, set] = useState<{ url: string; body?: T; error?: boolean }>()
  useEffect(() => {
    if (!url) return
    const ctrl = new AbortController()
    const delay = window.setTimeout(async () => {
      try {
        const r = await fetch(url, { cache: 'no-store', signal: ctrl.signal })
        if (!r.ok) throw Error()
        const body: T = await r.json()
        if (!ctrl.signal.aborted) set({ url, body })
      } catch {
        if (!ctrl.signal.aborted) set({ url, error: true })
      } finally {
        window.clearTimeout(limit)
      }
    }, 110)
    const limit = window.setTimeout(() => {
      ctrl.abort()
      set({ url, error: true })
    }, 5500)
    return () => {
      ctrl.abort()
      window.clearTimeout(delay)
      window.clearTimeout(limit)
    }
  }, [url, retry])
  return keepPrevious || url === reply?.url ? reply : undefined
}

function AtApps({ at }: { at: number }) {
  const [order, sort] = useState<'gpu' | 'vram' | 'cpu'>('gpu')
  const [revision, retry] = useState(0)
  const [full, expand] = useState(false)
  // One lookup per 30-second bucket. Its first millisecond may already be
  // outside retention while its final seconds are still available.
  const report = usePoint<AppReport>(
    '/api/apps/at?t=' + (Math.floor(at / 30000) * 30000 + 29999),
    revision,
  )
  const block = report?.body
  const apps = block?.apps
    .slice()
    .sort(
      (a, b) =>
        (b[order] ?? -1) - (a[order] ?? -1) ||
        (b.vram ?? -1) - (a.vram ?? -1) ||
        (b.cpu ?? -1) - (a.cpu ?? -1),
    )
  return (
    <div className="replay-apps">
      <div className="replay-subhead">
        <div className="instrument-heading">
          <h3>同期应用</h3>
          <Help title="同期应用峰值" hint="显示同一 30 秒内各项峰值，多个入口可能共用进程。">
            <p>每一列都取这 30 秒内的最高读数。CPU、GPU 和显存的峰值可能出现在不同时间。</p>
            <p>
              多个入口可能共用一个进程，读数不能直接相加。同步出现的峰值仅供对照，无法单独确定异常原因。
            </p>
          </Help>
        </div>
        <span>{block && time(block.start) + ' – ' + time(block.end)}</span>
      </div>
      {report?.error ? (
        <p role="status">
          应用记录暂时不可用。
          <button className="link" onClick={() => retry(revision + 1)}>
            重试
          </button>
        </p>
      ) : !apps ? (
        <p>正在读取同期应用…</p>
      ) : !apps.length ? (
        <p>此时段没有应用监听记录。</p>
      ) : (
        <>
          <div className="replay-rank">
            <span>30 秒峰值 · {apps.length} 个入口</span>
            {(['gpu', 'vram', 'cpu'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={k === order}
                onClick={() => sort(k)}
                title="按峰值从高到低排列"
              >
                {{ gpu: 'GPU', vram: '显存', cpu: 'CPU' }[k]}
                {k === order ? ' ↓' : ''}
              </button>
            ))}
          </div>
          {apps.slice(0, full ? apps.length : 4).map((app) => (
            <div className="replay-rank" key={app.id}>
              <span title={app.name + ' · ' + app.address + ' · ' + app.port}>
                <b>{app.name}</b> · {app.port}
                {full && <small>{app.address}</small>}
              </span>
              <span>{percent(app.gpu)}</span>
              <span>{app.vram == null ? '—' : memory(app.vram)}</span>
              <span>{percent(app.cpu)}</span>
            </div>
          ))}
          {apps.length > 4 && (
            <button className="link" onClick={() => expand(!full)}>
              {full ? '收起' : '显示全部 ' + apps.length + ' 项'}
            </button>
          )}
          {apps.length > 1 && <p>入口可能共用进程，读数请勿相加。</p>}
        </>
      )}
    </div>
  )
}

function localStamp(at: number) {
  const d = new Date(at)
  return new Date(at - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}
const label = (t: number) => localStamp(t).slice(5).replace('T', ' ')

export function Replay({
  data,
  gpu,
  initial,
  close,
}: {
  data: Data
  gpu?: GPU
  initial: number
  close: () => void
}) {
  const [end] = useState(data.live.time)
  const [start, setStart] = useState(end - day + 5000)
  const [at, jump] = useState(initial)
  const [play, run] = useState(false)
  const [revision, retry] = useState(0)
  const [date, edit] = useState<string>()
  const [all, expand] = useState(false)
  const [peaks] = useState(data.history.stats)
  const url = '/api/replay?gpu=' + (gpu?.index ?? 0) + '&t=' + at
  const result = usePoint<Frame>(url, revision, play)
  const frame = result?.body
  const p = frame?.sample
  const now = p?.t ?? at
  const min = Math.min(start, at)
  const prev = frame?.prev
  const next = frame?.next && frame.next <= end ? frame.next : undefined
  const gap = !!next && next - now > 4600
  const query = date ? new Date(date).getTime() : NaN
  function choose(t: number) {
    run(false)
    edit(undefined)
    jump(t)
  }
  useEffect(() => {
    if (!frame) return
    setStart(Math.min(frame.first, end))
  }, [frame, end])
  useEffect(() => {
    const stop = () => {
      if (document.hidden) run(false)
    }
    document.addEventListener('visibilitychange', stop)
    return () => document.removeEventListener('visibilitychange', stop)
  }, [])
  useEffect(() => {
    if (!play || !result || result.url !== url) return
    if (!next || !p || gap) {
      run(false)
      return
    }
    const h = window.setTimeout(() => jump(next), 970)
    return () => window.clearTimeout(h)
  }, [play, next, p, gap, result, url])
  const important: Metric[] = gpu?.unified
    ? ['gpu', 'cpu', 'ram', 'cpuPower', 'power', 'anePower', 'read', 'write']
    : gpu
      ? ['gpu', 'vram', 'temp', 'power', 'cpu', 'ram', 'cpuTemp', 'cpuPower']
      : ['cpu', 'ram', 'cpuTemp', 'cpuPower', 'read', 'write', 'rx', 'tx']
  const list = all
    ? [
        ...important,
        ...(Object.keys(metrics) as Metric[]).filter((k) => !important.includes(k) && p?.v[k] != null),
      ]
    : important
  const peakKeys = (
    gpu ? (['gpu', 'vram', 'temp', 'power'] as const) : (['cpu', 'ram', 'cpuTemp', 'cpuPower'] as const)
  ).flatMap((k) => {
    const t = peaks[k]?.peakAt
    return t && t >= min && t <= end ? [{ k, t }] : []
  })
  return (
    <Dialog title="时间回放" close={close} color="var(--aqua)">
      <div className="replay">
        <div className="replay-time">
          <div>
            <small>
              {gpu ? 'GPU ' + gpu.index + ' · ' : ''}浏览器时间 · {p ? '原始采样' : '目标时间'}
            </small>
            <strong>{label(now)}</strong>
          </div>
          <div className="replay-move">
            <button aria-label="上一条采样" disabled={!prev} onClick={() => prev && choose(prev)}>
              <ChevronLeft size={18} />
            </button>
            <button
              aria-label={play ? '暂停回放' : '逐条播放'}
              disabled={!play && (!next || !p || gap)}
              onClick={() => {
                edit(undefined)
                run(!play)
              }}
            >
              {play ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <button aria-label="下一条采样" disabled={!next} onClick={() => next && choose(next)}>
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <input
          type="range"
          className="replay-slider"
          aria-label="选择回放时间"
          aria-valuetext={label(at)}
          min={min}
          max={end}
          step="1"
          value={at}
          onChange={(e) => choose(e.currentTarget.valueAsNumber)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (next) choose(next)
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              e.preventDefault()
              if (prev) choose(prev)
            }
          }}
        />
        <div className="replay-dates">
          <span>{label(min)}</span>
          <span>{label(end)}</span>
        </div>
        <div className="replay-jump">
          <input
            type="datetime-local"
            step="1"
            min={localStamp(min)}
            max={localStamp(end)}
            aria-label="输入回放日期和时间"
            value={date ?? localStamp(now)}
            onFocus={() => run(false)}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            className="link"
            disabled={!Number.isFinite(query) || query + 999 < min || query > end}
            onClick={() => choose(Math.max(query, min))}
          >
            跳转
          </button>
        </div>
        {date && (query + 999 < min || query > end) && <p>此时间超出可回放范围。</p>}
        {peakKeys.length > 0 && <p>跳到所选时段的实测峰值</p>}
        <div className="replay-quick">
          {peakKeys.map(({ k, t }) => {
            return (
              <button key={k} title={label(t)} onClick={() => choose(t)}>
                {peakNames[k]}峰值
              </button>
            )
          })}
        </div>
        {result?.error ? (
          <p role="status">
            无法读取该时间点，原始记录最多保留 24 小时。
            <button className="link" onClick={() => retry(revision + 1)}>
              重试
            </button>
          </p>
        ) : frame && !p ? (
          <p>该时间附近缺少硬件采样，使用左右箭头跳到相邻记录。</p>
        ) : (
          <>
            <div className="replay-values" aria-busy={!p}>
              {list.map((k) => {
                const v = p?.v[k]
                const m = metrics[k]
                const n =
                  v != null && (k === 'powerCap' || k === 'thermal' || k === 'powerBrake') ? v * 100 : v
                return (
                  <div key={k}>
                    <span>
                      <m.Icon size={14} color={m.color} />
                      {k === 'power' ? 'GPU 功耗' : m.title}
                    </span>
                    <strong>
                      {n == null ? '—' : value(k, n)} {n != null && <small>{m.unit}</small>}
                    </strong>
                  </div>
                )
              })}
            </div>
            <button className="link" onClick={() => expand(!all)}>
              {all ? '精简读数' : '全部硬件读数'}
            </button>
            {gap && <p>下一条采样与当前记录不连续。点右箭头跳到 {label(next!)}。</p>}
          </>
        )}
        <AtApps at={now} />
      </div>
    </Dialog>
  )
}
