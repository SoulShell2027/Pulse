import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, percent, time } from './model'
import { sampleAt, type FleetHistorySummary } from './fleetHistory'
import './fleet-history.css'

const colors = ['var(--aqua)', 'var(--orange)', 'var(--cyan)', '#a171e8']
function color(i: number) {
  return colors[i] ?? 'oklch(62% 0.15 ' + ((i * 137.5) % 360) + ')'
}

export function meteredEnergy(wh?: number) {
  if (wh == null) return '—'
  if (wh > 0 && wh < 0.001) return '<0.001 Wh'
  return wh >= 1000 ? fmt(wh / 1000, 3) + ' kWh' : fmt(wh, wh < 1 ? 3 : 2) + ' Wh'
}

export function meteredTime(sec?: number) {
  if (sec == null) return '—'
  if (sec < 1) return '<1 秒'
  return sec < 60
    ? fmt(sec, 0) + ' 秒'
    : sec < 3600
      ? fmt(sec / 60) + ' 分钟'
      : fmt(sec / 3600, 2) + ' 小时'
}

function coverageLabel(n?: number) {
  if (n == null) return '—'
  if (n > 0 && n < 0.1) return '<0.1%'
  if (n > 99.9 && n < 100) return '>99.9%'
  return percent(n)
}

const axisDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const stamp = (ms: number) => axisDate.format(ms) + ' ' + time(ms)

function Overlay({ summary }: { summary: FleetHistorySummary }) {
  const [focus, setFocus] = useState('')
  const [cursor, setCursor] = useState<number>()
  const { start, end } = summary
  const lines = summary.lines.filter((l) => l.path)
  if (!lines.length) return <p className="hub-hint">所选时段暂无 GPU 利用率读数</p>
  const highlight = lines.some((l) => l.address === focus) ? focus : ''
  const at = cursor != null && cursor >= start && cursor <= end ? cursor : undefined
  const x = at == null ? undefined : ((at - start) * 100) / (end - start)
  const labels = new Set<string>()
  const duplicate = new Set<string>()
  for (const { row } of lines) {
    if (labels.has(row.title)) duplicate.add(row.title)
    labels.add(row.title)
  }
  const readings = lines.map((line, i) => ({
    ...line,
    i,
    label:
      line.row.title +
      (duplicate.has(line.row.title) ? ' · ' + line.address : '') +
      ' · GPU ' +
      line.card.index,
    sample: at == null ? undefined : sampleAt(line, at),
    average: line.trend.history.stats.gpu?.avg,
  }))
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const fraction = (e.clientX - rect.left) / rect.width
    setCursor(Math.round(start + Math.min(1, Math.max(0, fraction)) * (end - start)))
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const t = at ?? end
    const step = lines.reduce((smallest, l) => Math.min(smallest, l.step), Infinity)
    const next: Record<string, number> = {
      ArrowLeft: t - step,
      ArrowRight: t + step,
      ArrowDown: t - step,
      ArrowUp: t + step,
      Home: start,
      End: end,
      PageDown: t - (end - start) / 10,
      PageUp: t + (end - start) / 10,
    }
    if (e.key === 'Escape') setCursor(undefined)
    else if (Object.hasOwn(next, e.key)) {
      e.preventDefault()
      setCursor(Math.round(Math.min(end, Math.max(start, next[e.key]))))
    }
  }
  return (
    <div className="fleet-overlay">
      <div className="fleet-plot-title">
        <strong>GPU 利用率</strong>
        <small>{at == null ? '图例显示均值，选择设备可突出曲线' : stamp(at) + ' 附近'}</small>
      </div>
      <div className="fleet-plot-box">
        <div className="fleet-plot-scale" aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <div
          className="fleet-plot"
          role="slider"
          tabIndex={0}
          aria-label="查看各设备 GPU 利用率"
          aria-valuemin={start}
          aria-valuemax={end}
          aria-valuenow={at ?? end}
          aria-valuetext={
            at == null
              ? stamp(end)
              : stamp(at) +
                ' 附近，' +
                readings.map((r) => r.label + ' ' + percent(r.sample?.gpu)).join('，')
          }
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setCursor(undefined)
          }}
          onKeyDown={key}
          onBlur={() => setCursor(undefined)}
          onFocus={() => setCursor((t) => t ?? end)}
        >
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <path
              d="M0 0H1000M0 50H1000M0 100H1000"
              stroke="var(--border)"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
            {readings.map((r) => (
              <path
                key={r.address}
                d={r.path}
                opacity={highlight && highlight !== r.address ? 0.16 : 1}
                stroke={color(r.i)}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={highlight === r.address ? 2.8 : 1.9}
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
            ))}
          </svg>
          {x != null && <i className="fleet-plot-pin" style={{ left: x + '%' }} />}
        </div>
        <div className="fleet-plot-dates">
          <span>{stamp(start)}</span>
          <span>{stamp(end)}</span>
        </div>
      </div>
      <div className="fleet-plot-key" role="group" aria-label="突出显示设备">
        {readings.map(({ i, label, address, sample, average }) => (
          <button
            key={address}
            type="button"
            aria-pressed={highlight === address}
            onClick={() => setFocus(highlight === address ? '' : address)}
            title={address + (sample ? ' · ' + stamp(sample.t) : '')}
          >
            <i style={{ background: color(i) }} />
            <span>{label}</span>
            <b>{percent(at == null ? average : sample?.gpu)}</b>
          </button>
        ))}
      </div>
    </div>
  )
}

export function FleetHistory({ summary: d }: { summary: FleetHistorySummary }) {
  if (!d.candidates.length) return null
  return (
    <>
      <div className="fleet-meter">
        <div>
          <small>所选 GPU 用电估算</small>
          <strong>{meteredEnergy(d.energyWh)}</strong>
        </div>
        <div>
          <small>有效计量</small>
          <strong>
            {d.measured}
            <small> / {d.expected} 张</small>
          </strong>
        </div>
        <div>
          <small>计量时长合计</small>
          <strong>{meteredTime(d.energySec)}</strong>
        </div>
        <div>
          <small>计量覆盖率</small>
          <strong>{coverageLabel(d.coverage)}</strong>
        </div>
      </div>
      {(d.lines.length > 1 || d.duplicates > 0 || d.skewed > 0) && (
        <p className="hub-hint">
          {[
            d.lines.length > 1 &&
              '各机统计截止相差 ' + (d.drift === 0 ? '0 秒' : meteredTime(d.drift / 1000)),
            d.skewed > 0 && d.skewed + ' 台时间偏差超过 30 秒，单独列出',
            d.duplicates > 0 && '已略过 ' + d.duplicates + ' 条重复地址',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <Overlay summary={d} />
    </>
  )
}
