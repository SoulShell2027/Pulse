import { useId, type CSSProperties } from 'react'
import { metrics, percent, value, type Adapter, type Drive, type GPU } from './model'
import type { View } from './Trends'
import './part-visuals.css'

const clamp = (x: number) => Math.min(1, Math.max(0, x))
const style = (vars: Record<string, string | number>) => vars as CSSProperties

// Shared material for the package, the cut edge and the soft pool of reflected light.
function Surface({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={id} x2=".22" y2="1">
        <stop stopColor="#47605f" />
        <stop offset=".2" stopColor="#203c3e" />
        <stop offset=".82" stopColor="#0c1c25" />
        <stop offset="1" stopColor="#203738" />
      </linearGradient>
      <linearGradient id={id + 'edge'} x2=".6" y2="1">
        <stop stopColor="#d9fff4" stopOpacity=".76" />
        <stop offset=".5" stopColor="#839e9e" stopOpacity=".24" />
        <stop offset="1" stopColor="#91b4c3" stopOpacity=".63" />
      </linearGradient>
      <radialGradient id={id + 'light'}>
        <stop stopColor="currentColor" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </radialGradient>
    </defs>
  )
}

export function GraphicsBoard({ gpu, view }: { gpu: GPU; view: View }) {
  const id = useId()
  const v = gpu.values
  const load = clamp((v.gpu ?? 0) / 100)
  const used = gpu.total > 0 && v.vram != null ? clamp(v.vram / gpu.total) : 0
  const fan = clamp((v.fan ?? 0) / 100)
  const edge = 'url(#' + id + 'edge)'
  const steel = 'url(#' + id + ')'
  const halo = 'url(#' + id + 'light)'
  return (
    <div className="part-gpu" role="group" aria-label="显卡结构示意">
      <svg viewBox="0 0 480 116" aria-hidden="true">
        <Surface id={id} />
        <defs>
          <pattern id={id + 'contacts'} width="4" height="7" patternUnits="userSpaceOnUse">
            <path d="M1 0V7" stroke="#f5cd89" strokeWidth="2.5" />
          </pattern>
          <pattern id={id + 'die'} width="11" height="7" patternUnits="userSpaceOnUse">
            <path d="M0 0h9v5H0z" fill="currentColor" />
          </pattern>
          <clipPath id={id + 'bank'}>
            {Array.from({ length: 8 }, (_, i) => (
              <rect
                key={i}
                x={164 + (i % 4) * 34}
                y={22 + Math.floor(i / 4) * 34}
                width="28"
                height="28"
                rx="4"
              />
            ))}
          </clipPath>
        </defs>
        <path fill="#101e20" d="M12 30 31 10H453L470 27V87L455 105H27L12 92Z" />
        <path fill={steel} stroke={edge} d="M12 27 31 7H453L470 24V85L455 101H27L12 89Z" />
        <path fill={'url(#' + id + 'contacts)'} d="M42 101h40v7H42zM89 101H300v7H89z" />
        <path stroke={edge} strokeWidth="3" d="M23 7H9V99M5 20V41M5 47V84" fill="none" />
        <path fill="#0004" stroke={edge} d="M36 12H331L308 94H36L20 81V29Z" />
        <g stroke="#bae5de" strokeWidth="1" opacity=".36" fill="none">
          {[0, 1, 2, 3, 4].map((n) => (
            <path
              key={n}
              transform={'translate(0 ' + n * 4 + ')'}
              d="M22 44H38L48 34H65M97 45H125L141 29H160M97 47H125L141 63H160M300 40H324L343 21H359"
            />
          ))}
        </g>
        <g>
          <rect x="51" y="19" width="70" height="70" rx="11" fill={steel} stroke={edge} strokeWidth="2" />
          <rect
            x="56"
            y="24"
            width="60"
            height="60"
            rx="7"
            fill="#061717"
            stroke="currentColor"
            strokeOpacity=".6"
          />
          <rect
            x="59"
            y="27"
            width="54"
            height="54"
            rx="4"
            fill={'url(#' + id + 'die)'}
            opacity={0.16 + load * 0.84}
          />
          <ellipse cx="86" cy="54" rx="78" ry="53" fill={halo} opacity={0.12 + 0.72 * load} />
          {load > 0 && (
            <ellipse
              className="part-aura"
              cx="86"
              cy="54"
              rx="58"
              ry="46"
              fill={halo}
              style={style({ '--peak': 0.24 + load * 0.31 })}
            />
          )}
          <path
            d="M63 55H75L80 41L89 68L95 50L98 55H109"
            stroke="#e8fffb"
            strokeWidth="2"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
        <g clipPath={'url(#' + id + 'bank)'}>
          <path d="M164 22H294V84H164Z" fill="#0a1b23" />
          <rect x="164" y="22" width={130 * used} height="62" fill="var(--part-memory)" />
          <path d="M164 24H294M164 58H294" stroke="#fff5" strokeWidth="2" />
          <path d="M164 41H294M164 75H294" stroke="#0003" strokeWidth="14" />
        </g>
        <path fill={steel} stroke={edge} d="M342 8H437L456 24V85L441 100H316Z" />
        <g transform="translate(389 54)">
          <circle r="44" fill="#030d10" stroke={edge} strokeWidth="2" />
          <circle
            r="40"
            fill="none"
            stroke="#91daff"
            strokeOpacity={0.22 + 0.78 * fan}
            strokeWidth="1.4"
          />
          <g
            className="part-blades"
            style={{
              animationDuration: fan > 0 ? 1.35 / fan + 's' : undefined,
              animationPlayState: fan > 0 ? 'running' : 'paused',
            }}
          >
            {Array.from({ length: 11 }, (_, i) => (
              <path
                key={i}
                transform={'rotate(' + (i * 360) / 11 + ')'}
                d="M-5-9Q-13-23 5-34Q10-37 21-30Q4-25 4-10Z"
                fill={steel}
                stroke={edge}
              />
            ))}
          </g>
          <circle r="11" fill={steel} stroke={edge} />
          <circle r="4" fill="#91daff" opacity={0.2 + fan * 0.8} />
        </g>
        {[30, 451].map((x) =>
          [22, 86].map((y) => <circle key={y} cx={x} cy={y} r="2" fill="#071115" stroke={edge} />),
        )}
      </svg>
      {(['gpu', 'vram', 'fan'] as const).map((k) => (
        <button
          key={k}
          disabled={!view.data.history.stats[k]}
          aria-label={'查看' + metrics[k].title + '趋势'}
          title={
            metrics[k].title + (v[k] == null ? '暂无读数' : ' · ' + value(k, v[k]) + metrics[k].unit)
          }
          onClick={() => view.detail(k)}
        />
      ))}
    </div>
  )
}

// The illuminated length is total RAM usage. Segment count does not represent installed DIMMs.
export function MemoryModule({ used, view }: { used?: number; view: View }) {
  const title = '物理内存占用示意 · ' + percent(used == null ? undefined : used * 100)
  return (
    <button
      className="part-dimm"
      aria-label={title}
      title={title}
      disabled={!view.data.history.stats.ram}
      onClick={() => view.detail('ram')}
    >
      <span className="part-bank" aria-hidden="true">
        {Array.from({ length: 16 }, (_, i) => (
          <span key={i} style={style({ '--filled': clamp((used ?? 0) * 16 - i) * 100 + '%' })} />
        ))}
      </span>
    </button>
  )
}

// Read/receive leaves the module to the left. Write/send travels from the right to the module.
function Lanes({ rate, right }: { rate?: number; right: boolean }) {
  const level = clamp(Math.log1p(rate ?? 0) / Math.log(1025))
  const path = 'M0 9 H50 L72 21 H134 L152 31 H191M0 32H191M0 55H50L72 43H134L152 33H191'
  return (
    <svg
      viewBox="0 0 190 64"
      preserveAspectRatio="none"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <path d={path} opacity=".22" />
      <path d="M4 18H54L67 25H128L143 31M7 46H54L67 39H128L143 33" opacity=".18" strokeDasharray="1 4" />
      {level > 0 && (
        <path
          className="part-current"
          d={path}
          strokeWidth="2"
          strokeDasharray="10 165"
          opacity={0.52 + 0.48 * level}
          style={{
            animationDuration: 3.2 - 2.7 * level + 's',
            animationDirection: right ? 'normal' : 'reverse',
          }}
        />
      )}
    </svg>
  )
}

export function DriveModule({ drive }: { drive: Drive }) {
  const id = useId()
  const { temp, read, write } = drive.values
  const heat = clamp(((temp ?? 0) - 35) / 38)
  return (
    <div className="part-bus" aria-hidden="true">
      <Lanes rate={read} right={false} />
      <svg
        viewBox="0 0 96 64"
        style={{
          color:
            temp == null
              ? 'var(--muted)'
              : 'color-mix(in srgb, var(--orange) ' + heat * 100 + '%, var(--cyan))',
        }}
      >
        <Surface id={id} />
        <ellipse cx="48" cy="36" rx="46" ry="28" fill={'url(#' + id + 'light)'} opacity=".32" />
        {[2, 1, 0].map((i) => (
          <g key={i} transform={'translate(0 ' + i * 9 + ')'}>
            <path d="M9 20v5l39 17 39-17v-5" fill="#0a2228" stroke="currentColor" strokeWidth=".9" />
            <path d="M9 20 48 4 87 20 48 37Z" fill={'url(#' + id + ')'} stroke={'url(#' + id + 'edge)'} />
          </g>
        ))}
        <path
          d="M25 20 48 11 71 20 48 29Z"
          fill="currentColor"
          opacity={temp == null ? 0.14 : 0.52 + heat * 0.48}
        />
        <path d="M29 20 48 13 67 20 48 27Z" fill={'url(#' + id + 'light)'} />
      </svg>
      <Lanes rate={write} right />
    </div>
  )
}

export function NetworkModule({ adapter }: { adapter: Adapter }) {
  const id = useId()
  const { rx, tx } = adapter.values
  return (
    <div className="part-bus part-network" aria-hidden="true">
      <Lanes rate={rx} right={false} />
      <svg viewBox="0 0 96 64">
        <Surface id={id} />
        <path
          d="M8 53V14L19 5H77L88 14V53L81 59H15Z"
          fill={'url(#' + id + ')'}
          stroke={'url(#' + id + 'edge)'}
        />
        {adapter.wireless ? (
          <g stroke="#90efde" fill="none" strokeLinecap="round" strokeWidth="3">
            <path d="M22 29 Q48 7 74 29 M29 36 Q48 20 67 36 M37 43 Q48 33 59 43" />
            <circle cx="48" cy="49" r="2" fill="#90efde" />
          </g>
        ) : (
          <>
            <path
              d="M19 18H77V42H65V48H59V53H37V48H31V42H19Z"
              fill="#050f17"
              stroke="#9cb2b8"
              strokeWidth="1.5"
            />
            <path d="M26 27H72" stroke="#e4bd83" strokeWidth="17" strokeDasharray="2.75 3.25" />
            <path d="M30 35H65" stroke="#87b2b7" strokeWidth="2" strokeDasharray="2.5 4" opacity=".58" />
          </>
        )}
        <path
          d="M20 12H34"
          stroke="#71ebac"
          opacity={rx ? 0.99 : 0.18}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M62 12H76"
          stroke="#ffad83"
          opacity={tx ? 0.99 : 0.18}
          strokeWidth="3"
          strokeLinecap="round"
        />
      </svg>
      <Lanes rate={tx} right />
    </div>
  )
}
