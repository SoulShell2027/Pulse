import { useId } from 'react'
import { GpuArt } from '../GpuArt'
import { sceneTitle } from './SceneInspector'
import type { SceneSpec } from './scenePlan'
import type { SceneView } from './sceneViews'

// WebGL-free functional drawing. No count, enclosure or readings are inferred
// from a model name once we have fallen back to resource topology.
export function ScenePlate({ spec, view }: { spec: SceneSpec; view: SceneView }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const title = sceneTitle(spec)
  const silver = 'url(#' + id + 'foil)'
  const dark = 'url(#' + id + 'dark)'
  const glow = 'url(#' + id + 'glow)'
  const kind = spec.kind
  const component = kind === 'chip' || kind === 'card'
  if (kind === 'card' && view !== 'xray')
    return (
      <div
        className="still-art"
        role="img"
        aria-label={'显卡外观示意' + (view === 'life' ? '，光晕随实测负载变化' : '')}
      >
        <GpuArt pro={!!spec.gpu?.includes('PRO')} />
      </div>
    )
  const topology = kind === 'virtual' || kind === 'generic'
  function exterior() {
    if (kind === 'mini' || kind === 'studio') {
      const top = kind === 'mini' ? 124 : 66
      return (
        <g>
          <rect x="250" y="255" width="300" height="29" rx="14" fill="#122128" stroke="#a3bbb9" />
          <rect x="191" y={top} width="418" height={266 - top} rx="38" fill={silver} />
          <rect x="191" y={top - 17} width="418" height="74" rx="36" fill="#d9e6e7" stroke="#f7ffff" />
          <path
            d="M380 143h9l5-11 8 22 6-14h11"
            fill="none"
            stroke="#718286"
            strokeWidth="4"
            transform={'translate(0 ' + (top - 124) + ')'}
          />
          {[245, 281].map((x) => (
            <rect key={x} x={x} y="218" width="23" height="9" rx="4" fill="#122029" />
          ))}
          <circle cx="545" cy="222" r="4" fill="#ecffff" />
        </g>
      )
    }
    if (kind === 'notebook')
      return (
        <g>
          <rect
            x="204"
            y="43"
            width="392"
            height="247"
            rx="19"
            fill={dark}
            stroke={silver}
            strokeWidth="4"
          />
          <rect x="217" y="55" width="366" height="219" rx="10" fill={glow} />
          <path
            d="M338 169h30l16-33 24 63 13-30h38"
            fill="none"
            stroke="#a6ffeb"
            strokeWidth="5"
            strokeLinejoin="round"
          />
          <path d="M204 286 159 303q-2 14 30 14h422q31 0 30-14l-45-17z" fill={silver} />
          <path d="M159 303h482" stroke="#566570" strokeWidth="3" />
        </g>
      )
    if (kind === 'rack')
      return (
        <g>
          <path d="M205 82h390l54 46H151z" fill={silver} />
          <rect
            x="150"
            y="128"
            width="500"
            height="146"
            rx="7"
            fill={dark}
            stroke={silver}
            strokeWidth="4"
          />
          {[174, 555].map((x) => (
            <rect key={x} x={x} y="150" width="71" height="102" rx="4" fill={silver} />
          ))}
          <rect x="264" y="150" width="272" height="102" fill={'url(#' + id + 'fins)'} />
        </g>
      )
    if (kind === 'tower')
      return (
        <g>
          <path d="M288 37 465 55 520 32 351 18z" fill={silver} />
          <path d="M288 37 465 55v278l-177-30z" fill={dark} stroke="#778f97" strokeWidth="2" />
          <path
            d="M465 55 520 32v272l-55 29z"
            fill={'url(#' + id + 'fins)'}
            stroke="#75878c"
            strokeWidth="3"
          />
          <path d="M306 62 445 76v234l-139-24z" fill={glow} opacity=".38" />
          <path d="M498 62v203" fill="none" stroke="#87e6db" strokeWidth="3" />
        </g>
      )
    if (topology)
      return (
        <g>
          <rect
            x="267"
            y="55"
            width="266"
            height="256"
            rx="120"
            fill={dark}
            stroke={silver}
            strokeWidth="2"
          />
          {[104, 181, 258].map((y) => (
            <g key={y}>
              <ellipse cx="400" cy={y + 12} rx="110" ry="29" fill={silver} />
              <ellipse cx="400" cy={y} rx="110" ry="29" fill={dark} stroke="#99dace" strokeWidth="2" />
            </g>
          ))}
        </g>
      )
    return (
      <g>
        <rect
          x="225"
          y="50"
          width="350"
          height="264"
          rx="24"
          fill={dark}
          stroke={silver}
          strokeWidth="6"
        />
        <rect x="249" y="73" width="302" height="218" rx="15" fill={silver} />
        <rect x="263" y="86" width="274" height="192" rx="12" fill={dark} />
        <text x="400" y="190" fill="#cdfffc" textAnchor="middle" fontSize="34" fontWeight="600">
          {title}
        </text>
      </g>
    )
  }
  function interior() {
    const card = kind === 'card'
    const paths = [
      ...(card ? [] : ['CPU']),
      ...(card || spec.gpu || spec.gpus.length ? ['GPU'] : []),
      ...(spec.apple ? ['ANE'] : []),
      card ? '显存' : spec.unified ? '统一内存' : '内存',
      ...(component ? [] : ['I/O']),
    ]
    const h = Math.min(85, 225 / paths.length)
    return (
      <g>
        <rect
          x="171"
          y="39"
          width="458"
          height="286"
          rx="24"
          fill={dark}
          stroke={silver}
          strokeWidth="3"
        />
        <rect
          x="184"
          y="52"
          width="432"
          height="260"
          rx="15"
          fill="none"
          stroke="#8affa9"
          strokeOpacity=".35"
        />
        <rect
          x="220"
          y="129"
          width="132"
          height="106"
          rx="12"
          fill={dark}
          stroke="#88f6de"
          strokeWidth="3"
        />
        <text x="286" y="190" fill="#d7f9ee" fontSize="18" textAnchor="middle">
          {card ? '图形板卡' : topology ? '计算资源' : '逻辑板'}
        </text>
        {paths.map((label, i) => {
          const y = 182 + (i - (paths.length - 1) / 2) * h,
            tint = ['#98ffef', '#afc8ff', '#ffc897', '#7deeca'][i % 4]
          return (
            <g key={label}>
              <path
                d={
                  'M352 ' +
                  (182 + (y - 182) * 0.46) +
                  ' C403 ' +
                  (182 + (y - 182) * 0.46) +
                  ' 402 ' +
                  y +
                  ' 436 ' +
                  y
                }
                fill="none"
                stroke={tint}
                strokeWidth="2"
              />
              <rect
                x="436"
                y={y - h * 0.38}
                width="142"
                height={h * 0.76}
                rx="8"
                fill={dark}
                stroke={tint}
              />
              <text x="507" y={y + 7} fontSize="20" textAnchor="middle" fill={tint}>
                {label}
              </text>
            </g>
          )
        })}
      </g>
    )
  }
  return (
    <svg
      className="system-scene scene-plate"
      viewBox="0 0 800 364"
      role="img"
      aria-label={title + (view === 'xray' ? '内部结构示意' : '外观示意')}
    >
      <defs>
        <linearGradient id={id + 'foil'}>
          <stop stopColor="#687986" />
          <stop offset=".18" stopColor="#e9f3f5" />
          <stop offset=".81" stopColor="#a5b6c4" />
          <stop offset="1" stopColor="#556a78" />
        </linearGradient>
        <linearGradient id={id + 'dark'} x2="1" y2=".8">
          <stop stopColor="#243b47" />
          <stop offset="1" stopColor="#07151c" />
        </linearGradient>
        <radialGradient id={id + 'glow'}>
          <stop stopColor="#1c8d85" />
          <stop offset="1" stopColor="#0f252f" />
        </radialGradient>
        <pattern id={id + 'fins'} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#0b141a" />
          <rect width="3" height="8" fill="#354750" />
        </pattern>
      </defs>
      {view === 'xray' ? interior() : exterior()}
    </svg>
  )
}
