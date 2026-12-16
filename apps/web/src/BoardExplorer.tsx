import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import {
  ArrowDown,
  CircuitBoard,
  Cpu,
  Fan,
  HardDrive,
  MemoryStick,
  Network,
  Thermometer,
  Activity,
} from 'lucide-react'
import { fmt, percent, shortName } from './model'
import { regularSensor, sensorCaption } from './sensorDisplay'
import type { View } from './Trends'
import './board-explorer.css'

const components = [
  ['cpu', '处理器', Cpu, '#4ef8dc'],
  ['gpu', '显卡', CircuitBoard, '#ffad73'],
  ['ram', '内存', MemoryStick, '#bb9cff'],
  ['disk', '存储', HardDrive, '#68dcff'],
  ['net', '网络', Network, '#83f5b4'],
  ['cool', '散热', Fan, '#76baff'],
] as const
type Part = (typeof components)[number][0]
const partHues = Object.fromEntries(components.map(([key, , , hue]) => [key, hue]))
const repeat = (n: number, draw: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => draw(i))
const flow = (n?: number) => Math.min(1, Math.log1p(n ?? 0) / 7)
const sum = (a?: number, b?: number) => (a == null && b == null ? undefined : (a ?? 0) + (b ?? 0))
const speed = (n?: number) =>
  n == null ? '—' : n >= 1024 ? fmt(n / 1024, 1) + ' GiB/s' : fmt(n, n < 10 ? 2 : 1) + ' MiB/s'

// The plane is in board coordinates. A vertical lift in screen space keeps
// silhouettes aligned with their sockets in the axonometric projection.
function Rotor({ x, y, rpm }: { x: number; y: number; rpm?: number }) {
  return (
    <g transform={'translate(' + x + ' ' + y + ')'}>
      <circle r="37" fill="#030e17" stroke="#5d7e90" strokeWidth="1.6" />
      <circle r="34" fill="none" stroke="currentColor" opacity=".65" />
      <g
        className={rpm ? 'board-rotor' : undefined}
        style={{ animationDuration: Math.max(0.7, 2800 / (rpm || 1)) + 's' }}
      >
        {repeat(11, (i) => (
          <path
            key={i}
            transform={'rotate(' + (i * 360) / 11 + ')'}
            d="M-2-6Q-18-16-9-31Q0-34 6-31Q-8-23 4-7Z"
            fill="#324a59"
            stroke="#a2c8d0"
            strokeWidth=".65"
          />
        ))}
      </g>
      <circle r="9" fill="#183642" stroke="currentColor" />
      <circle r="4" fill="currentColor" opacity=".7" />
    </g>
  )
}

export function BoardExplorer({ data, gpu }: View) {
  const uid = useId()
  const sys = data.live.system,
    v = sys.values,
    g = gpu?.values
  const [chosen, select] = useState<Part>('cpu')
  const [thermal, changeMode] = useState(false)
  const active = chosen === 'gpu' && !gpu ? 'cpu' : chosen
  const sensors = sys.sensors?.filter(regularSensor)
  const caseFan = sensors?.find((s) => s.unit === 'RPM' && !s.id?.includes('gpu') && s.value > 0)
  const fans =
    gpu && data.live.gpus.filter((card) => card.name === gpu.name).length === 1
      ? sensors?.filter(
          (s) => s.id?.startsWith('/gpu-nvidia/') && s.unit === 'RPM' && s.device === gpu.name,
        )
      : undefined
  const gpuFan = (n: number) =>
    gpu?.fans?.find((f) => f.index === n - 1)?.rpm ??
    fans?.find((s) => s.name === 'GPU Fan ' + n)?.value ??
    (gpu?.fans?.length ? undefined : (g?.fanRPM ?? (g?.fan ?? 0) * 30))
  const memory = v.ram != null && sys.total ? v.ram / sys.total : undefined
  const disk = sum(v.read, v.write),
    net = sum(v.rx, v.tx)
  const meters: Record<Part, string> = {
    cpu: percent(v.cpu),
    gpu: percent(g?.gpu),
    ram: memory != null ? percent(memory * 100) : '—',
    disk: speed(disk),
    net: speed(net),
    cool: caseFan
      ? fmt(caseFan.value, 0) + ' RPM'
      : v.cpuTemp != null
        ? fmt(v.cpuTemp, 0) + ' °C'
        : g?.temp != null
          ? fmt(g.temp, 0) + ' °C'
          : '—',
  }
  const fanName = caseFan
    ? sensorCaption(caseFan, caseFan.name.replace(/^Fan #/i, '风扇 '))
    : v.cpuTemp != null
      ? 'CPU 温度'
      : g?.temp != null
        ? 'GPU 温度'
        : '温度与散热'
  const description: Record<Part, string> = {
    cpu: sys.cpu || '处理器',
    gpu: gpu ? shortName(gpu.name) : '显卡',
    ram: '物理内存 · ' + fmt(sys.total) + ' GiB',
    disk: '物理磁盘 · 读写合计',
    net: '网络接口 · 收发合计',
    cool: caseFan ? '散热 · ' + fanName : fanName,
  }
  const level: Record<Part, number> = {
    cpu: (v.cpu ?? 0) / 100,
    gpu: (g?.gpu ?? 0) / 100,
    ram: memory ?? 0,
    disk: flow(disk),
    net: flow(net),
    cool: Math.min(1, (caseFan?.value ?? 0) / 2400),
  }
  const temps: Partial<Record<Part, number>> = {
    cpu: v.cpuTemp,
    gpu: g?.temp,
    ram: v.dimmTemp,
    disk: v.driveTemp,
    cool: v.pchTemp ?? v.vrmTemp,
  }
  const thermalLabels: Record<Part, string> = {
    cpu: 'CPU 封装',
    gpu: 'GPU 核心',
    ram: '内存条最高温',
    disk: '物理磁盘最高温',
    cool: v.pchTemp != null ? '芯片组' : v.vrmTemp != null ? '供电模块' : '主板',
    net: '网络接口',
  }
  const color: Record<string, string> = { ...partHues }
  const hasThermal = Object.values(temps).some((t) => t != null)
  if (thermal) {
    for (const [key] of components) {
      const t = temps[key]
      meters[key] = t != null ? fmt(t, 1) + ' °C' : '—'
      description[key] = thermalLabels[key] + (t == null ? ' · 暂无温度读数' : ' · ' + meters[key])
      const ratio = t != null ? Math.max(0, Math.min(1, (t - 30) / 55)) : 0
      color[key] =
        t == null
          ? '#8a9da4'
          : ratio < 0.5
            ? 'color-mix(in oklab, #ffdb82 ' + ratio * 200 + '%, #52ead9)'
            : 'color-mix(in oklab, #ff7557 ' + (ratio - 0.5) * 200 + '%, #ffdb82)'
      level[key] = ratio
    }
  }
  const url = (key: string) => 'url(#' + uid + key + ')'
  const coords = (x: number, y: number, z = 0) =>
    'matrix(.98 .38 -.86 .49 ' + (307 + x * 0.98 - y * 0.86) + ' ' + (43 + x * 0.38 + y * 0.49 - z) + ')'
  function block(k: Part, x: number, y: number, w: number, h: number, z: number, children: ReactNode) {
    const on = active === k
    return (
      <g
        className="board-piece"
        data-selected={on || undefined}
        data-part={k}
        onClick={() => select(k)}
        style={{ color: color[k] }}
      >
        <title>{description[k] + ' · ' + meters[k]}</title>
        <g transform={coords(x, y)}>
          <rect
            x="-5"
            y="-5"
            width={w + 10}
            height={h + 10}
            rx="6"
            fill="#030b13"
            stroke="currentColor"
            opacity=".75"
          />
          <rect
            className="board-glow"
            x="-8"
            y="-8"
            width={w + 16}
            height={h + 16}
            rx="8"
            fill="currentColor"
            filter={url('blur')}
          />
        </g>
        <g className="board-lift">
          {repeat(5, (i) => (
            <rect
              key={i}
              transform={coords(x, y, (z * i) / 5)}
              width={w}
              height={h}
              rx="5"
              fill={i === 1 ? 'currentColor' : '#122536'}
              stroke="#020d14"
              strokeWidth=".65"
            />
          ))}
          <g transform={coords(x, y, z)}>
            <rect
              width={w}
              height={h}
              rx="5"
              fill={url('metal')}
              stroke="currentColor"
              strokeWidth={on ? 2.4 : 1.2}
            />
            {children}
            {thermal && temps[k] != null && (
              <rect
                width={w}
                height={h}
                rx="5"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="2.5"
                fillOpacity={0.12 + 0.17 * level[k]}
                pointerEvents="none"
              />
            )}
          </g>
        </g>
      </g>
    )
  }

  const traces: [Part, string][] = [
    ['cpu', 'M12 121H51L67 105H128'],
    ['net', 'M48 81H147'],
    ['ram', 'M133 72H189L219 42H417'],
    ['gpu', 'M144 87V141L202 199V254'],
    ['disk', 'M130 121V150L94 186H18'],
    ['cool', 'M169 88H241L294 141H433'],
    ['disk', 'M154 165H205L235 195H302'],
    ['gpu', 'M265 250V192L247 174V73'],
    ['net', 'M22 82V205L63 246H130'],
  ]
  const focusPart = () => {
    const section = document.getElementById('part-' + active)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'start',
    })
  }
  return (
    <section
      className="panel board-explorer"
      aria-label="整机结构示意"
      data-thermal={thermal || undefined}
    >
      <div className="board-stage">
        <svg viewBox="0 0 784 412" aria-hidden="true">
          <defs>
            <linearGradient id={uid + 'base'} x2="1" y2="1">
              <stop stopColor="#145050" />
              <stop offset=".48" stopColor="#102635" />
              <stop offset="1" stopColor="#0b161f" />
            </linearGradient>
            <linearGradient id={uid + 'metal'} x2=".8" y2="1">
              <stop stopColor="#7a99a6" />
              <stop offset=".22" stopColor="#344f61" />
              <stop offset=".62" stopColor="#0c1f2c" />
              <stop offset="1" stopColor="#506b78" />
            </linearGradient>
            <linearGradient id={uid + 'foil'} x2="1" y2=".4">
              <stop stopColor="#ecfffc" />
              <stop offset=".36" stopColor="#a4bec5" />
              <stop offset=".68" stopColor="#38525f" />
              <stop offset="1" stopColor="#cfeff1" />
            </linearGradient>
            <pattern id={uid + 'pins'} width="5" height="7" patternUnits="userSpaceOnUse">
              <rect width="3" height="7" fill="#ecc187" />
            </pattern>
            <pattern id={uid + 'grid'} width="13" height="13" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1" fill="#91f8fc" opacity=".27" />
            </pattern>
            <filter id={uid + 'blur'} x="-60%" y="-90%" width="220%" height="280%">
              <feGaussianBlur stdDeviation="10" />
            </filter>
          </defs>
          <g transform={coords(0, 0, -19)}>
            <rect width="450" height="307" rx="20" fill="#05141e" opacity=".6" filter={url('blur')} />
          </g>
          {repeat(5, (i) => (
            <rect
              key={i}
              transform={coords(0, 0, -10 + i * 2)}
              width="450"
              height="307"
              rx="15"
              stroke={i === 2 ? '#35b1ac' : '#425b70'}
              strokeWidth="1.2"
              fill="#0b222e"
            />
          ))}
          <g transform={coords(0, 0)}>
            <rect width="450" height="307" rx="15" fill={url('base')} stroke="#86c6c3" strokeWidth="2" />
            <rect width="450" height="307" rx="15" fill={url('grid')} />
            {traces.map(([k, d], j) => (
              <g key={j} fill="none" stroke={color[k]} strokeWidth="1.25" strokeLinejoin="round">
                {repeat(6, (i) => (
                  <path
                    key={i}
                    d={d}
                    transform={'translate(' + i * 4 + ' ' + i * 4 + ')'}
                    opacity={active === k ? 0.48 : 0.21}
                  />
                ))}
                {!thermal && level[k] > 0 && (
                  <path
                    d={d}
                    className="board-run"
                    pathLength="100"
                    strokeWidth="3"
                    strokeLinecap="round"
                    style={{
                      animationDuration: 4 - 3.1 * level[k] + 's',
                      animationDelay: -j * 0.8 + 's',
                    }}
                  />
                )}
              </g>
            ))}
            {[
              [15, 15],
              [435, 15],
              [15, 292],
              [435, 292],
              [217, 15],
              [18, 197],
              [434, 199],
            ].map(([x, y]) => (
              <g key={x + '-' + y}>
                <circle cx={x} cy={y} r="6" fill="#0a1b23" stroke="#7b9fa7" strokeWidth="3" />
                <circle cx={x} cy={y} r="2" fill="#04121d" />
              </g>
            ))}
            {repeat(12, (i) => (
              <g key={i} transform={'translate(' + (74 + i * 11) + ' 12)'}>
                <rect width="7" height="13" fill="#0c1520" stroke="#4e8382" />
                <rect width="7" height="2" fill="#abbbad" />
              </g>
            ))}
            <rect x="140" y="292" width="175" height="7" fill={url('pins')} />
            <rect x="399" y="224" width="31" height="56" rx="3" fill="#0a1a25" stroke="#375160" />
            {repeat(10, (i) => (
              <path key={i} d={'M401 ' + (228 + i * 5) + 'h26'} stroke="#567781" strokeWidth="2" />
            ))}
          </g>
          {block(
            'net',
            17,
            31,
            46,
            92,
            18,
            <>
              {repeat(3, (i) => (
                <g transform={'translate(6 ' + (6 + i * 28) + ')'} key={i}>
                  <rect width="34" height="23" rx="2" fill="#07131d" stroke="#a7bdc4" />
                  <rect x="4" y="3" width="26" height="6" fill={url('pins')} />
                  <rect x="24" y="16" width="6" height="3" fill={net ? 'currentColor' : '#637c84'} />
                </g>
              ))}
            </>,
          )}
          {block(
            'cpu',
            87,
            35,
            102,
            102,
            14,
            <>
              <rect x="7" y="7" width="88" height="88" rx="9" fill={url('foil')} />
              <rect x="12" y="12" width="78" height="78" rx="5" fill="#0c202c" stroke="#162b33" />
              {repeat(24, (i) => (
                <rect
                  key={i}
                  x={16 + (i % 6) * 12}
                  y={16 + Math.floor(i / 6) * 18}
                  width="10"
                  height="16"
                  rx="1.4"
                  fill="currentColor"
                  opacity={
                    0.21 + 0.75 * (thermal ? level.cpu : (sys.cores?.[i]?.load ?? v.cpu ?? 0) / 100)
                  }
                />
              ))}
              <rect x="24" y="38" width="54" height="27" rx="5" fill="#0e3542" stroke="currentColor" />
              <text x="51" y="58" fontSize="18" fontWeight="700" fill="#e7fffe" textAnchor="middle">
                CPU
              </text>
            </>,
          )}
          {block(
            'ram',
            218,
            25,
            196,
            73,
            10,
            <>
              {repeat(3, (i) => (
                <g key={i} transform={'translate(4 ' + (4 + i * 23) + ')'}>
                  <rect width="188" height="19" fill="#100f22" rx="3" stroke="#8795aa" />
                  {repeat(12, (n) => (
                    <rect
                      key={n}
                      x={5 + n * 15}
                      y="3"
                      width="12"
                      height="12"
                      rx="1"
                      fill="currentColor"
                      opacity={thermal ? 0.2 + level.ram * 0.8 : (memory ?? 0) * 12 > n ? 0.85 : 0.18}
                    />
                  ))}
                  <rect x="3" y="17" width="182" height="2" fill="currentColor" />
                </g>
              ))}
            </>,
          )}
          {block(
            'disk',
            28,
            153,
            150,
            37,
            7,
            <>
              <rect width="8" height="32" y="2" fill={url('pins')} />
              {repeat(4, (i) => (
                <rect
                  key={i}
                  x={15 + 31 * i}
                  y="5"
                  width="26"
                  height="27"
                  rx="3"
                  fill="#101827"
                  stroke="#668999"
                />
              ))}
              <circle cx="141" cy="18" r="3.5" fill={disk ? 'currentColor' : '#879da4'} />
              <path
                d="M15 33H129"
                stroke="currentColor"
                strokeWidth="2"
                opacity={0.3 + level.disk * 0.7}
              />
            </>,
          )}
          {block(
            'cool',
            308,
            110,
            102,
            92,
            20,
            <>
              {thermal ? (
                <g>
                  <rect
                    x="13"
                    y="8"
                    width="76"
                    height="76"
                    fill="#041421"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    rx="4"
                  />
                  {repeat(12, (i) => (
                    <path
                      key={i}
                      d={'M' + (18 + 6 * i) + ' 14v64'}
                      stroke="currentColor"
                      strokeWidth="3"
                      opacity=".45"
                    />
                  ))}
                  <rect
                    x="24"
                    y="32"
                    width="54"
                    height="28"
                    rx="5"
                    fill="#0c2633"
                    stroke="currentColor"
                  />
                  <text x="51" y="52" textAnchor="middle" fontSize="16" fontWeight="700" fill="#f2fffe">
                    {v.pchTemp != null ? 'PCH' : v.vrmTemp != null ? 'VRM' : '—'}
                  </text>
                </g>
              ) : (
                <>
                  <circle cx="51" cy="46" r="42" fill="#041421" stroke="currentColor" strokeWidth="2.5" />
                  <Rotor x={51} y={46} rpm={caseFan?.value} />
                </>
              )}
              {[
                [7, 7],
                [7, 85],
                [95, 7],
                [95, 85],
              ].map(([x, y]) => (
                <circle key={x + '-' + y} cx={x} cy={y} r="2.5" fill="#dde6eb" />
              ))}
            </>,
          )}
          {gpu &&
            block(
              'gpu',
              43,
              212,
              330,
              78,
              23,
              <>
                <rect x="3" y="3" width="324" height="72" fill="#0b1520" stroke="#76929c" rx="4" />
                {repeat(60, (i) => (
                  <rect key={i} x={16 + 5 * i} y="6" width="2" height="66" fill="#536679" opacity=".64" />
                ))}
                <path
                  d="M4 6H87L165 34 243 6H326V16H248L180 39 248 63H326V72H243L165 45 87 72H4V63H82L150 39 82 16H4Z"
                  fill={url('foil')}
                />
                <Rotor x={66} y={39} rpm={thermal ? undefined : gpuFan(1)} />
                <Rotor x={264} y={39} rpm={thermal ? undefined : gpuFan(2)} />
                <path
                  d="M99 73H227"
                  stroke="currentColor"
                  strokeWidth="4"
                  opacity={0.45 + level.gpu * 0.55}
                />
              </>,
            )}
        </svg>
      </div>
      <div className="board-info">
        <div className="board-heading">
          <h2>{thermal ? '温度分布' : '整机视图'}</h2>
          {hasThermal || thermal ? (
            <button
              className="board-mode"
              aria-pressed={thermal}
              aria-label="温度分布"
              onClick={() => changeMode(!thermal)}
            >
              {thermal ? (
                <>
                  <Activity size={15} />
                  查看活动
                </>
              ) : (
                <>
                  <Thermometer size={15} />
                  温度分布
                </>
              )}
            </button>
          ) : (
            <span>结构示意 · 点选部件</span>
          )}
        </div>
        <div className="board-select" role="group" aria-label="选择可视化部件">
          {components.map(([key, name, Icon, hue]) =>
            key !== 'gpu' || gpu ? (
              <button
                key={key}
                type="button"
                aria-pressed={active === key}
                onClick={() => select(key)}
                style={{ '--part': thermal ? color[key] : hue } as CSSProperties}
              >
                <Icon size={19} aria-hidden />
                <span>{thermal && key === 'cool' ? thermalLabels.cool : name}</span>
                <strong>{meters[key]}</strong>
              </button>
            ) : null,
          )}
        </div>
        {thermal && (
          <p className="board-scale">
            30 °C <i aria-hidden />
            85 °C<span>示意色阶 · 灰色无读数</span>
          </p>
        )}
        <div className="board-caption">
          <strong>{description[active]}</strong>
          <button
            onClick={focusPart}
            className="link"
            aria-label={'查看' + components.find(([k]) => active === k)?.[1] + '详情'}
          >
            查看详情 <ArrowDown size={15} />
          </button>
        </div>
      </div>
    </section>
  )
}
