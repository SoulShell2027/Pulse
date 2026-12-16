import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Check, ChevronDown, Mountain, RotateCcw } from 'lucide-react'
import { Popover } from '@pulse/ui'
import { type Data, type Metric, keys, metrics, sampleTime, value } from './model'
import { compareScales, curve, metricPair, type Pair } from './compareSeries'
import './history-compare.css'

const title = (k: Metric) => (k === 'power' ? 'GPU 功耗' : metrics[k].title)
const tick = (n: number) => String(Number(n.toPrecision(4)))
const yAt = (v: number, { low, high }: { low: number; high: number }) => (100 * (high - v)) / (high - low)

type Props = {
  data: Data
  at: number | null
  onSelect: (at: number | null) => void
  replay: (time: number) => void
}

export function HistoryCompare({ data, at, onSelect, replay }: Props) {
  const [chosen, choose] = useState<Pair>()
  const [pinned, pin] = useState(false)
  const plot = useRef<HTMLDivElement>(null)
  const { points, stats, step } = data.history
  const available = keys.filter((k) => stats[k])
  const pair = metricPair(available, chosen)
  const [a, b] = pair ?? ['gpu', 'power']
  const end = data.live.time
  const start = Math.max(data.history.start, Math.min(points[0]?.t ?? end, end - 30000))
  const avg = step > 2000
  const xAt = (t: number) => (100 * (t - start)) / Math.max(1, end - start)
  const lines = useMemo(() => [curve(points, a, step), curve(points, b, step)], [points, a, b, step])
  const scales = compareScales(lines[0], lines[1], metrics[a], metrics[b])
  const shared = metrics[a].unit === metrics[b].unit
  const index = at == null ? points.length - 1 : points.findIndex((p) => p.t === at)
  const current = points[index]
  const locked = pinned && at != null

  useEffect(() => {
    if (at == null) pin(false)
  }, [at])

  if (!pair || !current)
    return <p className="panel compare-empty">需要至少两个有记录的指标才能对比，请尝试更长的时间范围。</p>

  function read(k: Metric, n = current.v[k]) {
    return n == null ? '—' : value(k, n, avg) + ' ' + metrics[k].unit
  }
  function reset() {
    onSelect(null)
    pin(false)
  }
  function jump(t: number) {
    plot.current?.focus({ preventScroll: true })
    pin(true)
    onSelect(t)
  }
  function scrub(e: PointerEvent<HTMLDivElement>) {
    const bounds = e.currentTarget.getBoundingClientRect()
    const time = start + ((e.clientX - bounds.left) * (end - start)) / bounds.width
    onSelect(points.reduce((best, p) => (Math.abs(p.t - time) < Math.abs(best.t - time) ? p : best)).t)
  }
  const paired = points.filter((p) => p.v[a] != null && p.v[b] != null).length
  const stamp = (t: number) => sampleTime(t, data)
  const dims = ['左', '右']
  const when = avg ? '区间均值' : '采样'
  const accent = [metrics[a].color, metrics[b].color]
  // A second hue and a dashed stroke distinguish identical and near-identical metric colours.
  if (
    accent[0] === accent[1] ||
    accent.every((c) => ['var(--blue)', 'var(--green)', 'var(--cyan)'].includes(c))
  )
    accent[1] =
      accent[0] === 'var(--orange)' || accent[0] === 'var(--violet)' ? 'var(--aqua)' : 'var(--iris)'

  return (
    <section className="panel history-compare" aria-label="指标对比" data-inspecting={at != null}>
      <div className="compare-head">
        {pair.map((key, i) => (
          <div className="compare-slot" key={i} style={{ '--series': accent[i] } as CSSProperties}>
            <Popover
              className="picker"
              align={i ? 'right' : 'left'}
              label={'切换' + dims[i] + '侧指标 · ' + title(key)}
              trigger={
                <>
                  <i aria-hidden />
                  <span>{title(key)}</span>
                  <ChevronDown size={15} />
                </>
              }
            >
              {available
                .filter((k) => k !== pair[1 - i])
                .map((k) => {
                  const { Icon, color } = metrics[k]
                  return (
                    <button
                      key={k}
                      className="menu-item"
                      data-dismiss
                      aria-pressed={k === key}
                      onClick={() => {
                        choose(i ? [a, k] : [k, b])
                        reset()
                      }}
                    >
                      <Icon color={color} size={16} />
                      {title(k)}
                      {k === key && <Check size={15} />}
                    </button>
                  )
                })}
            </Popover>
            <strong>{read(key)}</strong>
            <button
              className="compare-peak"
              disabled={!lines[i].high}
              aria-label={'定位' + title(key) + (avg ? '最高均值' : '最高点')}
              title={lines[i].high && stamp(lines[i].high.t)}
              onClick={() => jump(lines[i].high!.t)}
            >
              <Mountain size={14} />
              {avg ? '最高均值' : '最高点'} {lines[i].high && read(key, lines[i].max)}
            </button>
          </div>
        ))}
      </div>
      <div className="compare-stage" data-shared={shared}>
        {scales.map(({ low, high }, i) => (
          <div
            key={i}
            className="compare-scale"
            style={{ '--series': accent[i] } as CSSProperties}
            aria-hidden
          >
            {[1, 0.75, 0.5, 0.25, 0].map((f) => (
              <span key={f}>{tick(low + (high - low) * f)}</span>
            ))}
          </div>
        ))}
        <div
          ref={plot}
          className="compare-plot"
          role="slider"
          tabIndex={0}
          aria-label={'对比' + title(a) + '与' + title(b) + '，用方向键查看时间点'}
          aria-valuemin={1}
          aria-valuemax={points.length}
          aria-valuenow={index + 1}
          aria-valuetext={[stamp(current.t), when, title(a), read(a), title(b), read(b)].join('，')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              reset()
              return
            }
            const move: Record<string, number> = {
              ArrowLeft: index - 1,
              ArrowRight: index + 1,
              ArrowUp: index + 1,
              ArrowDown: index - 1,
              Home: 0,
              End: points.length - 1,
              PageUp: index + 10,
              PageDown: index - 10,
            }
            if (!Object.hasOwn(move, e.key)) return
            e.preventDefault()
            jump(points[Math.max(0, Math.min(points.length - 1, move[e.key]))].t)
          }}
          onBlur={() => {
            if (!locked) reset()
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.focus({ preventScroll: true })
            e.currentTarget.setPointerCapture(e.pointerId)
            pin(true)
            scrub(e)
          }}
          onPointerMove={(e) => {
            if ((!locked && e.pointerType === 'mouse') || e.buttons) scrub(e)
          }}
          onPointerCancel={reset}
          onPointerLeave={() => {
            if (!locked) reset()
          }}
        >
          <svg viewBox="0 0 1000 200" width="100%" height="100%" preserveAspectRatio="none" aria-hidden>
            {[0, 50, 100, 150, 200].map((y) => (
              <line
                key={y}
                x1={0}
                x2={1000}
                y1={y}
                y2={y}
                stroke="var(--grid)"
                strokeDasharray={y === 200 ? '' : '3 4'}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {lines.map(({ paths }, i) =>
              paths.map((path, j) => (
                <polyline
                  key={i + '-' + j}
                  points={
                    path
                      .map((p) => (10 * xAt(p.t)).toFixed(2) + ',' + (2 * yAt(p.y, scales[i])).toFixed(2))
                      .join(' ') +
                    (path.length === 1
                      ? ' ' + (10 * xAt(path[0].t) + 0.01) + ',' + 2 * yAt(path[0].y, scales[i])
                      : '')
                  }
                  fill="none"
                  stroke={accent[i]}
                  strokeWidth={path.length === 1 ? 5 : 2.35}
                  strokeDasharray={i ? '6 5' : undefined}
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )),
            )}
          </svg>
          <div aria-hidden className="compare-cursor" style={{ left: xAt(current.t) + '%' }}>
            {pair.map(
              (k, i) =>
                current.v[k] != null && (
                  <i
                    key={k}
                    style={{ top: yAt(current.v[k]!, scales[i]) + '%', background: accent[i] }}
                  />
                ),
            )}
          </div>
        </div>
      </div>
      <div className="compare-time">
        <span>{stamp(start)}</span>
        <button type="button" onClick={reset} disabled={at == null} aria-label="返回最新时间点">
          {locked && <RotateCcw size={14} />} {when} · {stamp(current.t)}
        </button>
        <span>{stamp(end)}</span>
      </div>
      <p className="compare-note">
        <span>{shared ? '两条曲线共用刻度' : '实线左轴，虚线右轴'}</span>
        <span>
          {paired ? `可对比 ${paired} / ${points.length} 个时间点` : '暂无两项读数齐全的时间点'}
        </span>
        {current.t >= end - 86400000 ? (
          <button className="link" aria-haspopup="dialog" onClick={() => replay(current.t)}>
            {avg ? '回放区间末次采样' : '回放此刻'}
          </button>
        ) : (
          <span>仅可回放近 24 小时</span>
        )}
      </p>
    </section>
  )
}
