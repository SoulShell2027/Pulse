import { useState, type CSSProperties } from 'react'
import { CalendarRange, ChevronDown, ChevronRight } from 'lucide-react'
import { SectionTitle, quantity } from './Hardware'
import { Help } from './Help'
import { useFeed } from './useFeed'
import { fmt, percent, type Data, type GPU } from './model'
import { Replay } from './Replay'
import './run-review.css'

type Hour = {
  hour: number
  gpu?: number
  cpu?: number
  gpuSamples?: number
  cpuSamples?: number
  gpuAt?: number
  cpuAt?: number
}
type Period = Omit<Hour, 'hour' | 'cpuAt' | 'gpuAt'> & {
  from: number
  to: number
  peakTemp?: number
  peakVram?: number
  thermalShare?: number
  loadSec: number
  busySec: number
  activeSec: number
  energyWh?: number
  energySec: number
}
type ReviewDay = { date: string; stats: Period; hours: Hour[] }
type Review = {
  time: number
  until: string
  days: ReviewDay[]
  daily: [Period, Period]
  weekly: [Period, Period]
}
type Mode = 'cpu' | 'gpu'
const hours = Array.from({ length: 24 }, (_, i) => i)
const decimal = (n: number) => String(n).padStart(2, '0')
const energy = (r: Period) =>
  r.energyWh == null
    ? '—'
    : r.energyWh < 1000
      ? quantity(r.energyWh, 'Wh', 1)
      : quantity(r.energyWh / 1000, 'kWh', 2)
function short(s: number) {
  if (s <= 0) return '0 分钟'
  if (s < 60) return '不足 1 分钟'
  if (s < 3600) return Math.floor(s / 60) + ' 分钟'
  return Math.floor(s / 3600) + ' 小时 ' + Math.floor((s / 60) % 60) + ' 分钟'
}
function shade(n?: number) {
  if (n == null) return undefined
  const load = Math.min(100, Math.max(n, 0))
  if (load > 70)
    return 'color-mix(in srgb,var(--iris) ' + Math.round(((load - 70) * 100) / 30) + '%,var(--aqua))'
  return 'color-mix(in srgb,var(--aqua) ' + Math.round(22 + (load * 78) / 70) + '%,var(--well))'
}

function ReportDay({ day, gpu }: { day: ReviewDay; gpu?: GPU }) {
  const r = day.stats
  const hasPower = r.energyWh != null
  const peak = day.hours.filter((h) => h.gpu != null).sort((a, b) => b.gpu! - a.gpu!)[0]
  const facts = gpu
    ? [
        ['GPU 平均', percent(r.gpu)],
        ['活跃时间', r.loadSec ? short(r.activeSec) : '—'],
        gpu.unified ? ['CPU 平均', percent(r.cpu)] : ['显存峰值', quantity(r.peakVram, 'GiB', 2)],
        hasPower ? ['GPU 用电', energy(r)] : ['高载时间', r.loadSec ? short(r.busySec) : '—'],
      ]
    : [
        ['CPU 平均', percent(r.cpu)],
        ['有效采样', fmt(r.cpuSamples, 0)],
      ]
  const notes = [
    peak ? 'GPU 最忙时段为 ' + decimal(peak.hour) + ' 时，平均利用率 ' + percent(peak.gpu) + '。' : '',
    r.peakTemp != null ? '最高温度 ' + quantity(r.peakTemp, '°C', 0) + '。' : '',
    r.thermalShare
      ? '温度限频采样占比' + (r.thermalShare < 0.1 ? '不足 0.1%' : '约 ' + percent(r.thermalShare)) + '。'
      : '',
  ]
  return (
    <div className="review-day">
      <h3>{day.date.replaceAll('-', ' / ')}</h3>
      <div className="review-facts">
        {facts.map(([label, n]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{n}</strong>
          </div>
        ))}
      </div>
      {notes.some(Boolean) && <p>{notes.join('')}</p>}
      {gpu && (
        <p>
          负载有效 {short(r.loadSec)} · {hasPower ? '功耗有效 ' + short(r.energySec) : '功耗未采集'}
        </p>
      )}
      {!r.gpuSamples && !r.cpuSamples && !hasPower && <p>当天没有可用的负载或功耗记录。</p>}
    </div>
  )
}

function Compare({ report, gpu }: { report: Review; gpu: boolean }) {
  const [week, set] = useState(false)
  const rows = week ? report.weekly : report.daily
  const labels = week ? ['本周', '上周'] : ['今天', '昨天']
  // The report carries the host's calendar date. Keep that weekday in any browser time zone.
  const weekday = '日一二三四五六'[new Date(report.days.at(-1)!.date).getUTCDay()]
  const heads = gpu
    ? [
        'GPU 平均',
        '高载时间',
        '负载有效',
        ...(rows.some((row) => row.energyWh != null) ? ['GPU 用电', '功耗有效'] : []),
      ]
    : ['CPU 平均', '有效采样']
  return (
    <div className="review-compare">
      <div className="review-switch">
        <div className="instrument-heading">
          <h3>同期对比</h3>
          <Help title="同期对比" hint="今天和昨天、本周和上周都按相同的时段比较。">
            <p>
              按日从每天零点算起，按周从周一零点算起。两边都只统计已结束的 5
              分钟时段，截止时间按主机时区确定。
            </p>
            <p>
              缺测时段不计入统计。比较{gpu ? '用电量和高载时间' : '平均利用率'}时，请先核对两边的有效采样
              {gpu ? '时长' : '次数'}。
            </p>
            {gpu && <p>高载时间统计 GPU 利用率达到或超过 90% 的时长。</p>}
          </Help>
        </div>
        <div className="categories" role="group" aria-label="同期对比方式">
          <button aria-pressed={!week} onClick={() => set(false)}>
            按日
          </button>
          <button aria-pressed={week} onClick={() => set(true)}>
            按周
          </button>
        </div>
      </div>
      <div className="review-periods" data-gpu={gpu}>
        {heads.map((title, i) => (
          <div key={title}>
            <span>{title}</span>
            {rows.map((r, j) => {
              const vals = gpu
                ? [
                    percent(r.gpu),
                    r.loadSec ? short(r.busySec) : '—',
                    r.loadSec ? short(r.loadSec) : '—',
                    energy(r),
                    r.energySec ? short(r.energySec) : '—',
                  ]
                : [percent(r.cpu), fmt(r.cpuSamples, 0)]
              return (
                <strong key={j}>
                  <small>{labels[j]}</small>
                  {vals[i]}
                </strong>
              )
            })}
          </div>
        ))}
      </div>
      <p>
        {week ? `周一 00:00 至周${weekday}` : '每日 00:00 至'} {report.until}
      </p>
    </div>
  )
}

function HeatRow({
  day,
  mode,
  selected,
  hour,
  onSelect,
}: {
  day: ReviewDay
  mode: Mode
  selected: boolean
  hour: number
  onSelect: (hour: number) => void
}) {
  const available = new Map(day.hours.map((h) => [h.hour, h[mode]]))
  const describe = (n: number) =>
    day.date +
    ' ' +
    decimal(n) +
    ' 时 · ' +
    (available.get(n) == null ? '无读数' : percent(available.get(n)))
  const active = selected ? hour : (day.hours.filter((h) => h[mode] != null).at(-1)?.hour ?? 0)
  return (
    <div className="heat-row" data-current={selected}>
      <button title={day.date} aria-pressed={selected} onClick={() => onSelect(active)}>
        {day.date.slice(5).replace('-', '/')}
      </button>
      <div
        role="slider"
        aria-label={day.date + ' ' + mode.toUpperCase() + ' 分时负载'}
        aria-valuetext={describe(active)}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={active}
        className="heat-hours"
        tabIndex={0}
        onKeyDown={(e) => {
          const n: Record<string, number> = {
            ArrowLeft: active - 1,
            ArrowRight: active + 1,
            ArrowUp: active + 1,
            ArrowDown: active - 1,
            Home: 0,
            End: 23,
          }
          if (!Object.hasOwn(n, e.key)) return
          e.preventDefault()
          onSelect(Math.min(23, Math.max(0, n[e.key])))
        }}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          onSelect(Math.min(23, Math.max(0, Math.floor(((e.clientX - box.left) * 24) / box.width))))
        }}
      >
        {hours.map((h) => (
          <i
            key={h}
            aria-hidden
            title={describe(h)}
            data-selected={selected && hour === h}
            style={{ '--heat': shade(available.get(h)) } as CSSProperties}
          />
        ))}
      </div>
    </div>
  )
}
export function RunReview({ data, gpu, paused }: { data: Data; gpu?: GPU; paused: boolean }) {
  const { data: report, error } = useFeed<Review>('/api/review?gpu=' + (gpu?.index ?? 0), paused, 30000)
  const [mode, set] = useState<Mode>(gpu ? 'gpu' : 'cpu')
  const [slot, pick] = useState<{ date: string; hour: number }>()
  const [all, expand] = useState(false)
  const [at, open] = useState<number>()
  if (!report)
    return (
      <section className="panel instrument">
        <SectionTitle icon={CalendarRange}>运行日报</SectionTitle>
        <p className="instrument-note">
          {error ? '暂时无法获取运行日报。' : paused ? '已暂停读取日报。' : '正在整理主机上的分时记录…'}
        </p>
      </section>
    )
  const days = report.days.slice(all ? -14 : -7)
  const day = days.find((d) => d.date === slot?.date) ?? days.at(-1)!
  const active =
    day.date === slot?.date ? slot.hour : (day.hours.filter((h) => h[mode] != null).at(-1)?.hour ?? 0)
  const row = day.hours.find((h) => h.hour === active)
  const t = mode === 'gpu' ? row?.gpuAt : row?.cpuAt
  const count = mode === 'gpu' ? row?.gpuSamples : row?.cpuSamples
  const selected = day === days.at(-1) ? '今天' : day.date.slice(5)
  return (
    <section className="panel instrument run-review">
      <SectionTitle
        icon={CalendarRange}
        aside={
          <span>
            主机本地时间 · 独立于顶部时间范围
            {error ? ' · 更新失败，显示上次记录' : paused ? ' · 已暂停' : ''}
          </span>
        }
      >
        运行日报
      </SectionTitle>
      <div className="review-content">
        <ReportDay day={day} gpu={gpu} />
        <div className="review-heat">
          <div className="review-switch">
            <h3>负载热力图</h3>
            <div className="categories" role="group" aria-label="热力图指标">
              {gpu && (
                <button aria-pressed={mode === 'gpu'} onClick={() => set('gpu')}>
                  GPU
                </button>
              )}
              <button aria-pressed={mode === 'cpu'} onClick={() => set('cpu')}>
                CPU
              </button>
            </div>
          </div>
          <div className="heat-scale" aria-hidden>
            {hours.map((n) => (
              <span key={n}>{n % 4 === 0 ? decimal(n) : ''}</span>
            ))}
          </div>
          {days.map((d) => (
            <HeatRow
              key={d.date}
              day={d}
              mode={mode}
              selected={d === day}
              hour={active}
              onSelect={(hour) => pick({ date: d.date, hour })}
            />
          ))}
          <div className="heat-detail">
            <span>
              {selected} {decimal(active)} 时 ·{' '}
              {count ? '均值 ' + percent(row?.[mode]) + ' · ' + fmt(count, 0) + ' 次采样' : '无读数'}
            </span>
            {t != null && t >= data.live.time - 86400000 && t <= data.live.time && (
              <button className="link" aria-haspopup="dialog" onClick={() => open(t)}>
                回放该小时峰值 <ChevronRight size={15} />
              </button>
            )}
          </div>
          <div className="heat-foot">
            <button
              className="link"
              onClick={() => {
                if (all && slot && !report.days.slice(-7).some((d) => d.date === slot.date))
                  pick(undefined)
                expand(!all)
              }}
            >
              {' '}
              {all ? '收起至 7 天' : '展开 14 天'}{' '}
              <ChevronDown size={15} style={{ transform: all ? 'rotate(180deg)' : undefined }} />
            </button>
            <span>
              无读数 <i /> 0% <b /> 100%
            </span>
          </div>
        </div>
      </div>
      <Compare report={report} gpu={!!gpu} />
      {at != null && <Replay data={data} gpu={gpu} initial={at} close={() => open(undefined)} />}
    </section>
  )
}
