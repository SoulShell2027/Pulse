import { memo, useId } from 'react'

// Original vector hardware illustration. Reuse the rotor geometry at both ends.
export const GpuArt = memo(function GpuArt({ pro }: { pro: boolean }) {
  const prefix = useId().replace(/[^a-zA-Z0-9]/g, '')
  const rotor = Array.from({ length: 13 }, (_, i) => (
    <use key={i} href={'#' + prefix + 'blade'} transform={'rotate(' + (i * 360) / 13 + ')'} />
  ))
  return (
    <svg viewBox="0 0 510 272" className="gpu-art" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id={prefix + 'machined'} x1="0" y1="0" x2=".83" y2="1">
          <stop stopColor="#f9fbff" />
          <stop offset=".15" stopColor="#bfc5cb" />
          <stop offset=".29" stopColor="#606976" />
          <stop offset=".48" stopColor="#c9d0d4" />
          <stop offset=".58" stopColor="#f2f5f8" />
          <stop offset=".74" stopColor="#939da8" />
          <stop offset=".91" stopColor="#606a74" />
          <stop offset="1" stopColor="#dce1e5" />
        </linearGradient>
        <linearGradient id={prefix + 'gpu-rim'} x2="0" y2="1">
          <stop stopColor="#d4dbe0" />
          <stop offset=".2" stopColor="#343a42" />
          <stop offset=".78" stopColor="#121519" />
          <stop offset="1" stopColor="#8c959e" />
        </linearGradient>
        <linearGradient id={prefix + 'case'} x1=".05" y1=".16" x2=".95" y2=".84">
          <stop stopColor="#565d65" />
          <stop offset=".32" stopColor="#282e34" />
          <stop offset=".64" stopColor="#13171c" />
          <stop offset="1" stopColor="#393f45" />
        </linearGradient>
        <linearGradient id={prefix + 'shutter'} x1="0" y1="0" x2=".85" y2=".6">
          <stop stopColor="#606971" />
          <stop offset=".19" stopColor="#343941" />
          <stop offset=".7" stopColor="#161a20" />
          <stop offset="1" stopColor="#060809" />
        </linearGradient>
        <linearGradient id={prefix + 'fin'} x1="0" y1="0" x2="1" y2=".25">
          <stop stopColor="#08090b" />
          <stop offset=".4" stopColor="#424850" />
          <stop offset="1" stopColor="#030406" />
        </linearGradient>
        <linearGradient id={prefix + 'top-edge'} x1="0" y1=".6" x2="1" y2=".3">
          <stop stopColor="#101318" />
          <stop offset=".11" stopColor="#717c85" />
          <stop offset=".22" stopColor="#171b21" />
          <stop offset=".42" stopColor="#080b0f" />
          <stop offset=".82" stopColor="#30353d" />
          <stop offset="1" stopColor="#13171c" />
        </linearGradient>
        <pattern id={prefix + 'vents'} width="3.3" height="4" patternUnits="userSpaceOnUse">
          <rect width="3.3" height="4" fill={'url(#' + prefix + 'fin)'} />
        </pattern>
        <pattern id={prefix + 'bus-pins'} width="3.8" height="12" patternUnits="userSpaceOnUse">
          <rect width="3.8" height="12" fill="#50401e" />
          <rect x=".1" width="2.9" height="11" fill="#e0b862" />
        </pattern>
        <pattern
          id={prefix + 'topfins'}
          width="4.5"
          height="12"
          patternUnits="userSpaceOnUse"
          patternTransform="skewX(47)"
        >
          <rect width="4.5" height="12" fill="#0c1014" />
          <rect width="1" height="12" fill="#424851" />
        </pattern>
        <radialGradient id={prefix + 'hub'}>
          <stop stopColor="#454b52" />
          <stop offset=".83" stopColor="#23272c" />
          <stop offset="1" stopColor="#101318" />
        </radialGradient>
        <radialGradient id={prefix + 'ground'}>
          <stop stopColor="#2e4467" stopOpacity=".38" />
          <stop offset="1" stopColor="#384c67" stopOpacity="0" />
        </radialGradient>
        <path
          id={prefix + 'blade'}
          d="M-6 -18 Q-34 -29 -36 -57 Q-21 -63 -7 -65 C-18 -46 -6 -31 5 -18 Z"
          fill={'url(#' + prefix + 'shutter)'}
          stroke="#000"
          strokeWidth=".9"
        />
        <g id={prefix + 'rotor'}>
          <circle r="71" fill="#06080a" stroke="#5b636b" strokeWidth="1.2" />
          <circle r="67" fill={'url(#' + prefix + 'vents)'} stroke="#111419" strokeWidth="2.5" />
          {rotor}
          <circle r="66.5" fill="none" stroke="#010204" strokeWidth="3" />
          <circle r="22" fill="#111419" stroke="#090909" />
          <circle r="19.8" fill={'url(#' + prefix + 'hub)'} stroke="#51565b" strokeWidth=".7" />
          <circle r="16.3" fill="#1b2026" />
          <path
            d="M-10 1h4l3-7 5 13 4-9 2 3h3"
            stroke="#cbd4d9"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
      </defs>
      <ellipse
        cx="253"
        cy="214"
        rx="216"
        ry="30"
        transform="rotate(-7 253 214)"
        fill={'url(#' + prefix + 'ground)'}
      />
      <g transform="matrix(.989,-.164,.083,.954,50,88)">
        <path
          d="M9 6L-16 -12L-22 -12V141L-12 154H1V137H-4V12H6Z"
          fill={'url(#' + prefix + 'gpu-rim)'}
          stroke="#333c46"
          strokeWidth="1"
        />
        <path d="M-22 -12h-12l-4 4h14l4 4" fill="#9da6af" stroke="#4c5765" />
        <path d="M-20 -8H-17V122H-20Z" fill="#b0b7bd" />
        <path d="M-19 8l6 3v23l-6 -3zm0 31l6 3v23l-6 -3zm0 31l6 3v23l-6 -3z" fill="#252d34" />
        <path
          d="M5 152L-11 140Q-16 135 -16 121V7Q-16 -14 6 -14H382Q401 -14 415 4L423 22V136L408 154Z"
          fill={'url(#' + prefix + 'gpu-rim)'}
          stroke="#454e55"
          strokeWidth="1.5"
        />
        <path
          d="M-10 -4Q-3 -15 14 -15H381Q396 -15 410 0L41 9Z"
          fill={'url(#' + prefix + 'top-edge)'}
          stroke="#373c44"
        />
        <path d="M8 -14H391L402 -6H18Z" fill={'url(#' + prefix + 'topfins)'} />
        <path d="M28 -13h113l9 10H37ZM279 -13h83l10 9h-86Z" fill="#1c2126" />
        <path d="M37 149v14h23v-6h4v6h91l5-8 7-5" fill="#191d1d" />
        <path d="M41 153h17v10H41Zm25 0h87v10H66Z" fill={'url(#' + prefix + 'bus-pins)'} />
        <rect x="-1" y="-4" width="427" height="158" rx="27" fill="#0b0d10" />
        <rect
          y="-2"
          width="426"
          height="157"
          rx="26"
          fill={'url(#' + prefix + 'case)'}
          stroke={'url(#' + prefix + 'machined)'}
          strokeWidth="2"
        />
        <rect
          x="4.5"
          y="2"
          width="417"
          height="148"
          rx="23"
          fill={'url(#' + prefix + 'vents)'}
          stroke="#08090b"
          strokeWidth="2"
        />
        <path
          d="M30 5h74c24 0 36 10 54 27l44 44-48 47c-16 15-31 25-54 25H29c-14 0-23-10-23-22V26C6 14 15 5 30 5Zm366 0h-74c-24 0-37 10-54 27l-44 44 48 47c16 15 31 25 54 25h71c14 0 23-10 23-22V26c0-12-9-21-24-21Z"
          fill="#191f26"
          stroke="#79818b"
          strokeWidth="1.25"
        />
        <path
          d="M31 6H103c20 0 30 5 47 21l54 50-53 49c-15 15-31 21-50 21H31c-15 0-24-8-24-22V27C7 12 16 6 31 6Zm364 0h-72c-20 0-30 5-47 21l-54 50 53 49c15 15 31 21 50 21h70c15 0 24-8 24-22V27C419 12 410 6 395 6Z"
          fill={'url(#' + prefix + 'case)'}
        />
        <g transform="translate(88 76.3)">
          <use href={'#' + prefix + 'rotor'} />
        </g>
        <g transform="translate(338 76.3) rotate(13)">
          <use href={'#' + prefix + 'rotor'} />
        </g>
        <path
          d="M120 1C144 3 161 25 183 44L213 70 247 38C265 21 282 3 305 1H319C296 4 273 32 256 48L226 76 265 111C283 129 301 148 323 152H303C281 147 266 128 247 111L213 82 175 116C155 134 143 150 121 152H104C127 147 140 131 161 112L201 76 166 42C146 24 132 8 108 1Z"
          fill={'url(#' + prefix + 'machined)'}
          stroke="#525c68"
          strokeWidth="1.3"
        />
        <path
          d="M121 4Q132 4 150 21L211 77 264 125Q290 149 304 150M305 3Q282 7 262 30L220 69"
          fill="none"
          stroke="#fff"
          opacity=".6"
          strokeWidth=".9"
        />
        <path
          d="M-1 24Q-1 -2 27 -2H399Q425 -2 425 22"
          fill="none"
          stroke="#fff"
          strokeWidth="1.5"
          opacity=".74"
        />
        <path d="M25 150H402" stroke="#bbc5d0" opacity=".6" />
        <path d="M169 5H255L236 23H188Z" fill="#11161b" />
        <text
          x="212"
          y="17"
          fontSize="10"
          fontWeight="700"
          fontFamily="Arial,sans-serif"
          textAnchor="middle"
          fill="#e8ecef"
          letterSpacing="1"
        >
          {pro ? 'RTX PRO' : 'RTX'}
        </text>
      </g>
    </svg>
  )
})
