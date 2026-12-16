import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Chart, Dialog } from '@pulse/ui'
import { Activity, Check, ChevronRight, Pin, Search, SlidersHorizontal, X } from 'lucide-react'
import { digits, reading, sensorSource, title, unitTitles } from './Cooling'
import { fmt, time, type Sensor, type Sys } from './model'
import { Rhythm } from './Rhythm'
import { Rolling } from './Rolling'
import {
  confidenceLabels,
  observationId,
  regularSensor,
  sampleSensors,
  sensorTrace,
  suggestedSensors,
  type SensorFrame,
} from './sensorDisplay'
import './sensor-watch.css'

// Keep identity and a fallback caption, never persist a sampled value.
type PinInfo = { key: string; caption: string; unit: string; device: string }
const describe = (s: Sensor): PinInfo => ({
  key: observationId(s),
  caption: title(s),
  unit: s.unit,
  device: s.device || '',
})
const colors: Record<string, string> = {
  '°C': 'orange',
  W: 'green',
  V: 'violet',
  MHz: 'cyan',
  RPM: 'aqua',
}
const scales: Record<string, number> = { '°C': 5, W: 8, V: 0.04, MHz: 200, RPM: 100 }
const color = (unit: string) => 'var(--' + (colors[unit] ?? 'aqua') + ')'

function readPins(key: string): PinInfo[] | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      Array.isArray(raw) &&
      raw.every((p) => p && ['key', 'caption', 'unit', 'device'].every((k) => typeof p[k] === 'string'))
    )
      return raw
  } catch {
    /* Private windows may block preferences. */
  }
}

function Trace({ pin, frames, mini = false }: { pin: PinInfo; frames: SensorFrame[]; mini?: boolean }) {
  const { points, peak, min, avg, count } = sensorTrace(frames, pin.key)
  const unit = pin.unit
  const end = frames.at(-1)?.t ?? 0
  const start = Math.min(frames[0]?.t ?? end, end - 30000)
  return (
    <>
      <Chart
        title={pin.caption}
        data={points}
        start={start}
        end={end}
        step={2000}
        mini={mini}
        fitValues
        breakOnMissing
        minScale={scales[unit] ?? 1}
        color={color(unit)}
        format={(v) => fmt(v, digits(unit))}
        unit={unit}
        annotate={!mini}
        peak={!mini && peak && peak.y !== min ? peak : undefined}
      />
      {!mini && (
        <>
          <div className="stats">
            {(
              [
                ['最低', min],
                ['平均', avg],
                ['最高', peak?.y],
              ] as const
            ).map(([label, v]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>
                  {fmt(v, digits(unit))}
                  {v != null && <small>{unit}</small>}
                </strong>
              </div>
            ))}
          </div>
          <p className="hint">
            {frames.length > 0 && time(frames[0].t) + ' – ' + time(end) + ' · '}
            {count} 次有效读数{peak && peak.y !== min && ' · 峰值时间 ' + time(peak.t)}
          </p>
          <p className="hint">仅统计本次打开硬件页收到的近 5 分钟读数。离开页面后清空曲线。</p>
        </>
      )}
    </>
  )
}

type Catalog = {
  live: Map<string, Sensor>
  pins: PinInfo[]
  save: (pins?: PinInfo[]) => void
  sessionOnly: boolean
  auto: boolean
}
function SensorBrowser({ live, pins, save, sessionOnly, auto }: Catalog) {
  const [query, setQuery] = useState('')
  const [unit, choose] = useState('')
  const search = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    search.current?.closest('.dialog-scroll')?.scrollTo({ top: 0 })
  }, [query, unit])
  const selected = new Set(pins.map((p) => p.key))
  const all = [...live.values()].map(describe)
  const units = Object.keys(unitTitles).filter((u) => all.some((p) => p.unit === u))
  const words = query.toLowerCase().trim().split(/\s+/)
  const choices = unit === 'pins' ? pins : [...pins.filter((p) => !live.has(p.key)), ...all]
  const matches = choices.filter((p) => {
    if (unit && unit !== 'pins' && p.unit !== unit) return false
    const s = live.get(p.key)
    const text = [p.caption, p.device, p.unit, unitTitles[p.unit], s?.id, s?.name, s?.channel]
      .join(' ')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  })
  return (
    <div className="sensor-browser">
      <div className="sensor-tools">
        <div className="search">
          <Search size={17} aria-hidden />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名称、设备或原始通道"
            aria-label="搜索传感器"
          />
          {query && (
            <button
              aria-label="清除搜索"
              onClick={() => {
                setQuery('')
                search.current?.focus()
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="categories" role="group" aria-label="传感器类型">
          {['', 'pins', ...units].map((u) => (
            <button key={u} aria-pressed={unit === u} onClick={() => choose(u)}>
              {!u ? '全部' : u === 'pins' ? '已选 ' + pins.length : unitTitles[u]}
            </button>
          ))}
        </div>
        <div className="sensor-choices">
          <span role="status">
            {auto ? '点选固定到观察区' : sessionOnly ? '仅本次有效' : '已保存在本机浏览器'} ·{' '}
            {matches.length} 项匹配
          </span>
          {!auto && (
            <button className="link" onClick={() => save()}>
              恢复自动
            </button>
          )}
        </div>
      </div>
      {matches.map((p) => {
        const s = live.get(p.key),
          pinned = selected.has(p.key)
        return (
          <button
            className="sensor-option"
            key={p.key}
            aria-pressed={pinned}
            onClick={() => save(pinned ? pins.filter((other) => other.key !== p.key) : [...pins, p])}
          >
            <span className="sensor-check">{pinned && <Check size={14} aria-hidden />}</span>
            <span>
              {p.caption}
              <small>
                {[p.device, s?.channel || s?.name].filter((v) => v && v !== p.caption).join(' · ')}
              </small>
            </span>
            <strong>{s ? reading(s) : '暂无读数'}</strong>
          </button>
        )
      })}
      {!matches.length && (
        <p className="empty">{unit === 'pins' && !pins.length ? '尚未选择传感器' : '没有匹配的传感器'}</p>
      )}
    </div>
  )
}

export function SensorWatch({
  sys,
  now,
  browsing,
  browse,
}: {
  sys: Sys
  now: number
  browsing: boolean
  browse: (v: boolean) => void
}) {
  const storage = 'pulse.sensorWatch.v1.' + sys.name
  const { rest } = useContext(Rhythm)
  const [user, select] = useState(() => readPins(storage))
  const [sessionOnly, temporary] = useState(false)
  const [detail, inspect] = useState<PinInfo>()
  const [frames, setFrames] = useState<SensorFrame[]>([])
  useLayoutEffect(() => {
    if (!rest) setFrames((old) => sampleSensors(old, now, sys.sensors ?? []))
  }, [now, sys.sensors, rest])
  function save(next?: PinInfo[]) {
    select(next)
    try {
      if (next) localStorage.setItem(storage, JSON.stringify(next))
      else localStorage.removeItem(storage)
      temporary(false)
    } catch {
      temporary(true)
    }
  }
  const sensors = (sys.sensors ?? []).filter((s) => regularSensor(s) && Number.isFinite(s.value))
  const live = new Map(sensors.map((s) => [observationId(s), s]))
  const pins =
    user?.map((p) => {
      const current = live.get(p.key)
      return current ? describe(current) : p
    }) ?? suggestedSensors([...live.values()]).map(describe)
  const active = detail && live.get(detail.key)
  if (!live.size && !pins.length && !detail && !browsing) return null
  return (
    <>
      <section className="panel instrument sensor-watch" aria-label="传感器观察">
        <div className="instrument-title">
          <h2>
            <Activity size={20} aria-hidden />
            传感器观察
          </h2>
          <button className="link" aria-haspopup="dialog" onClick={() => browse(true)}>
            <SlidersHorizontal size={15} />
            选择传感器
          </button>
        </div>
        <div className="sensor-lines">
          {pins.map((pin) => {
            const s = live.get(pin.key)
            return (
              <button
                key={pin.key}
                style={{ '--accent': color(pin.unit) } as CSSProperties}
                aria-haspopup="dialog"
                onClick={() => inspect(pin)}
                data-absent={!s || undefined}
              >
                <span>
                  {s ? title(s) : pin.caption}
                  <ChevronRight size={15} aria-hidden />
                </span>
                <strong>
                  {s ? (
                    <>
                      <Rolling text={fmt(s.value, digits(s.unit))} />
                      <small>{s.unit}</small>
                    </>
                  ) : (
                    '暂无读数'
                  )}
                </strong>
                <Trace pin={pin} frames={frames} mini />
              </button>
            )
          })}
        </div>
        <p className="instrument-note">
          {pins.length ? (
            <>
              {user ? (
                <>
                  <Pin size={13} aria-hidden />
                  已固定 {pins.length} 项
                </>
              ) : (
                '自动选择'
              )}
              {' · '}
              {rest ? '已暂停更新' : '本次浏览 · 最近 5 分钟'} · 点按查看详情
            </>
          ) : (
            '选择要固定观察的传感器。'
          )}
        </p>
      </section>
      {browsing && (
        <Dialog title="选择传感器" close={() => browse(false)} color="var(--aqua)">
          <SensorBrowser live={live} pins={pins} save={save} auto={!user} sessionOnly={sessionOnly} />
        </Dialog>
      )}
      {detail && (
        <Dialog
          title={active ? title(active) : detail.caption}
          close={() => inspect(undefined)}
          color={color(detail.unit)}
        >
          <div className="sensor-inspect">
            <div className="reading">{active ? reading(active) : '暂无读数'}</div>
            <p>
              {[detail.device, active?.channel, active?.channel !== active?.name && active?.name]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {active && (
              <p>
                {sensorSource(sys) && sensorSource(sys) + ' · '}
                {active.confidence ? confidenceLabels[active.confidence] : '采集器报告值'}
                {active.reason && ' · ' + active.reason}
              </p>
            )}
            {active?.id && <small>{active.id}</small>}
            {rest && <p>已暂停更新</p>}
            <Trace pin={detail} frames={frames} />
          </div>
        </Dialog>
      )}
    </>
  )
}
