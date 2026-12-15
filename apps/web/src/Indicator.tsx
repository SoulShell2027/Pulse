import type { Metric } from './model'

export function Indicator({ k, n }: { k: Metric; n?: number }) {
  if (n == null) return null
  return (
    <svg
      className={'indicator ' + k}
      viewBox="0 0 60 60"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      {k === 'fan' ? (
        <>
          <circle cx="30" cy="30" r="26" opacity=".32" />
          <g
            className="rotor"
            style={{
              animationDuration: n > 0 ? 320 / n + 's' : undefined,
              animationPlayState: n > 0 ? 'running' : 'paused',
            }}
          >
            {Array.from({ length: 9 }, (_, i) => (
              <path
                key={i}
                transform={'rotate(' + i * 40 + ' 30 30)'}
                fill="currentColor"
                fillOpacity=".25"
                d="M26 25Q16 14 31 7Q39 7 41 11Q28 14 32 23Z"
              />
            ))}
          </g>
          <circle cx="30" cy="30" r="4" fill="currentColor" />
        </>
      ) : k === 'temp' ? (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <path
              key={i}
              className="vapour"
              style={{ animationDelay: -i * 0.39 + 's' }}
              d="M0 48C-10 39 12 28 0 12"
              transform={'translate(' + (i * 9 + 12) + ' 0)'}
              opacity={0.3 + (2 - Math.abs(i - 2)) * 0.25}
            />
          ))}
        </>
      ) : k === 'clock' ? (
        <>
          {Array.from({ length: 13 }, (_, i) => {
            const y = 27 - 17 * (0.5 + 0.5 * Math.cos(i * 0.79 + 1.1))
            return (
              <path
                className="tick"
                key={i}
                style={{ animationDelay: -i * 0.11 + 's' }}
                strokeWidth="2"
                d={'M' + (6 + i * 4) + ' ' + y + ' V' + (60 - y)}
              />
            )
          })}
        </>
      ) : (
        <>
          {[0, 1, 2].map((i) => (
            <path
              key={i}
              opacity={0.96 - i * 0.28}
              className="current-path"
              style={{ animationDelay: -i * 0.4 + 's' }}
              transform={'translate(0 ' + (i * 7 - 7) + ')'}
              pathLength="100"
              d="M2 35H17L27 19L34 40L43 29H58"
            />
          ))}
        </>
      )}
    </svg>
  )
}
