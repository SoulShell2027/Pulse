import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Cpu, MemoryStick, HardDrive, Network } from 'lucide-react'
import { fmt, watts, type Data, type GPU } from '../model'
import './system-scene.css'
import { ScenePlate } from './ScenePlate'
import type { SceneSpec } from './scenePlan'
import type { SceneView } from './sceneViews'

// The paths represent related activity, not a measured physical route.
// Only advance a pulse for a component reporting activity in this sample.
export function SystemScene({
  data,
  gpu,
  quiet,
  expanded,
  view,
  spec,
}: {
  data: Data
  gpu?: GPU
  quiet: boolean
  expanded: boolean
  view: SceneView
  spec: SceneSpec
}) {
  if (view !== 'life' || spec.kind === 'card') return <ScenePlate view={view} spec={spec} />
  return <ActivityDiagram data={data} gpu={gpu} quiet={quiet} expanded={expanded} />
}

function ActivityDiagram({
  data,
  gpu,
  quiet,
  expanded,
}: {
  data: Data
  gpu?: GPU
  quiet: boolean
  expanded: boolean
}) {
  const id = useId()
  const ref = useRef<SVGSVGElement>(null)
  const [visible, show] = useState(false)
  const [portrait, orient] = useState(() => matchMedia('(max-aspect-ratio: 4/5)').matches)
  const tall = expanded && portrait
  useEffect(() => {
    const media = matchMedia('(max-aspect-ratio: 4/5)')
    const update = () => orient(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const sys = data.live.system
  const v = sys.values
  const ram = v.ram != null && sys.total > 0 ? v.ram / sys.total : undefined
  const transfer = (a?: number, b?: number) => (a == null && b == null ? undefined : (a ?? 0) + (b ?? 0))
  const disk = transfer(v.read, v.write),
    network = transfer(v.rx, v.tx)
  const nodes = [
    {
      Icon: Cpu,
      label: 'CPU',
      x: 126,
      y: 91,
      color: '#55efdb',
      load: Math.max(0, (v.cpu ?? 0) / 100),
      read: v.cpuTemp ?? v.cpu,
      unit: v.cpuTemp != null ? ' °C' : ' %',
    },
    {
      Icon: MemoryStick,
      label: data.live.system.unifiedMemory ? '统一内存' : 'RAM',
      x: 126,
      y: 256,
      color: '#acb4ff',
      load: ram ?? 0,
      read: ram == null ? undefined : ram * 100,
      unit: ' %',
    },
    {
      Icon: HardDrive,
      label: '读写',
      x: 674,
      y: 91,
      color: '#ffbb8e',
      load: Math.log1p(disk ?? 0) / 7,
      read: disk,
      unit: ' MiB/s',
    },
    {
      Icon: Network,
      label: '网络',
      x: 674,
      y: 256,
      color: '#7deac2',
      load: Math.log1p(network ?? 0) / 5,
      read: network,
      unit: ' MiB/s',
    },
  ]
  const power = gpu?.values.power ?? (!gpu ? v.cpuPower : undefined)
  const pct = gpu ? gpu.values.gpu : v.cpu
  const rate = Math.max(0, Math.min(1, (pct ?? 0) / 100))
  const temp = gpu ? gpu.values.temp : v.cpuTemp
  const hot = (temp ?? 0) >= 75
  const accent = hot ? '#ffad77' : '#68f9e4'
  const path = 'M400 89 533 152Q542 157 533 163L409 226Q400 231 391 226L267 163Q258 157 267 152Z'
  const fill = (key: string) => 'url(#' + id + key + ')'
  return (
    <svg
      ref={ref}
      className="system-scene"
      data-still={quiet || !visible}
      viewBox={tall ? '70 -140 660 650' : '0 0 800 364'}
      role="img"
      aria-label={
        '整机活动示意，' +
        (gpu ? '显卡' : '处理器') +
        '负载 ' +
        (pct == null ? '未采集' : fmt(pct) + '%') +
        '，功耗 ' +
        (power == null ? '未采集' : watts(power) + ' W') +
        '。内存显示占用率，存储和网络为双向速率之和。'
      }
    >
      <defs>
        <linearGradient id={id + 'foil'} x1="0" y1="0" x2="1" y2=".8">
          <stop stopColor="#abfff4" />
          <stop offset=".29" stopColor="#288783" />
          <stop offset=".54" stopColor="#153237" />
          <stop offset=".86" stopColor="#805641" />
          <stop offset="1" stopColor="#ffdcaf" />
        </linearGradient>
        <linearGradient id={id + 'glass'} x1="0" y1="0" x2=".7" y2="1">
          <stop stopColor="#2b6871" />
          <stop offset=".6" stopColor="#103133" />
          <stop offset="1" stopColor="#071d20" />
        </linearGradient>
        <radialGradient id={id + 'glow'}>
          <stop stopColor={accent} stopOpacity=".6" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <pattern id={id + 'pins'} width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r=".9" fill={accent} opacity=".54" />
        </pattern>
      </defs>
      <ellipse cx="400" cy="190" rx="250" ry="165" fill={fill('glow')} opacity={0.34 + rate * 0.54} />
      <g transform="translate(400 188) scale(1 .49)" fill="none" stroke={accent}>
        {[214, 232, 251, 288, 308, 330].map((r, i) => (
          <circle
            r={r}
            key={r}
            opacity={0.11 + i * 0.015}
            strokeWidth={i === 2 ? 4 : 1}
            strokeDasharray={i % 2 ? '1 7' : 'none'}
          />
        ))}
        {rate > 0 && (
          <circle
            className="circuit-lane"
            r="231"
            strokeDasharray="120 606"
            strokeWidth="2"
            style={{ animationDuration: 18 - rate * 14 + 's' }}
          />
        )}
      </g>
      {nodes.map(({ Icon, x: cx, y: cy, label, load, color, read, unit }, i) => {
        const x = tall ? (cx < 400 ? 240 : 560) : cx
        const y = tall ? (cy < 180 ? -46 : 385) : cy
        const left = x < 400,
          side = left ? 1 : -1
        return (
          <g
            key={label}
            style={{ '--flux': color, '--speed': 5.4 - 4.3 * Math.min(1, load) + 's' } as CSSProperties}
          >
            <g fill="none" stroke={color}>
              {Array.from({ length: 9 }, (_, n) => {
                const dy = (n - 4) * 4
                const d =
                  'M' +
                  x +
                  ' ' +
                  (y + dy) +
                  ' C' +
                  (x + side * 104) +
                  ' ' +
                  (y + dy) +
                  ' ' +
                  (400 - side * 170) +
                  ' ' +
                  (185 + dy) +
                  ' 400 ' +
                  (185 + dy)
                return (
                  <g key={n}>
                    <path d={d} opacity={0.12 + Math.min(1, load) * 0.22} strokeWidth=".85" />
                    {load > 0 && n % 3 === 1 && (
                      <path
                        className="circuit-lane"
                        d={d}
                        strokeWidth="1.45"
                        strokeDasharray="2 10 28 367"
                        strokeLinecap="round"
                        style={{
                          animationDelay: -i * 0.9 - n * 0.42 + 's',
                          animationDirection: i === 1 ? 'reverse' : 'normal',
                        }}
                      />
                    )}
                  </g>
                )
              })}
            </g>
            <g transform={'translate(' + x + ' ' + y + ')'}>
              <circle r="47" fill={fill('glow')} opacity=".3" />
              <circle r="36" fill="#0b2428" stroke={color} strokeOpacity=".4" />
              <circle
                r="39"
                fill="none"
                stroke={color}
                strokeWidth="2.5"
                pathLength="100"
                strokeDasharray={Math.min(100, 100 * load) + ' 100'}
                transform="rotate(-90)"
              />
              <Icon x="-15" y="-15" size={30} color={color} strokeWidth="1.5" />
              <text y={tall ? 74 : 63} textAnchor="middle" fill="#e9fffc" fontSize="15" fontWeight="590">
                {label} {read != null ? fmt(read, read < 10 ? 1 : 0) + unit : '—'}
              </text>
            </g>
          </g>
        )
      })}
      <g strokeLinejoin="round">
        {[39, 31, 23, 15, 7, 0].map((dy, i) => (
          <path
            key={dy}
            transform={'translate(0 ' + dy + ')'}
            d={path}
            fill={i % 2 ? fill('glass') : '#071b22'}
            stroke={i === 5 ? fill('foil') : accent}
            strokeOpacity={i === 5 ? 1 : 0.25 + i * 0.09}
            strokeWidth={i === 5 ? 4 : 1.1}
          />
        ))}
        <path d={path} fill={fill('pins')} opacity=".7" />
        <g transform="translate(400,157) scale(.78) translate(-400,-157)">
          <path d={path} fill={fill('foil')} stroke="#ddfffb" strokeWidth="1.5" />
          <path
            d={path}
            fill={fill('glass')}
            transform="translate(0,-6)"
            stroke={accent}
            strokeWidth="2"
          />
        </g>
      </g>
      <text
        x="400"
        y="149"
        textAnchor="middle"
        fontSize="13"
        fontWeight="650"
        letterSpacing="3"
        fill={accent}
      >
        {gpu?.unified ? 'GPU' : gpu ? 'GPU ' + gpu.index : 'CPU'}
      </text>
      <text x="400" y="180" textAnchor="middle" fontWeight="620" fontSize="30" fill="#f2fffe">
        {pct != null ? fmt(pct, 0) + '%' : '—'}
      </text>
      <text x="400" y="302" textAnchor="middle" fontWeight="570" fill="#f2fffe" fontSize="17">
        {[power != null && watts(power) + ' W', temp != null && fmt(temp) + ' °C']
          .filter(Boolean)
          .join('   ·   ')}
      </text>
    </svg>
  )
}
