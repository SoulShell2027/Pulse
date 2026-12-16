import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Dialog, Popover, Segment } from '@pulse/ui'
import { ChevronDown, ChevronRight, CircuitBoard } from 'lucide-react'
import { Help } from './Help'
import { fmt, percent, watts, type Sensor, type Sys } from './model'
import { boardSensor, boardTitle, confidenceLabels, regularSensor, sensorCaption } from './sensorDisplay'
import type { View } from './Trends'
import { Rolling } from './Rolling'
import './cooling.css'

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const byName = new Intl.Collator('zh-CN', { numeric: true }).compare
const sensorKey = (s: Sensor) => s.id || [s.device, s.name, s.unit].join('/')
export const digits = (unit: string) => (unit === 'V' ? 3 : unit === 'RPM' ? 0 : 1)
export const sensorValue = (unit: string, n?: number) => (unit === 'W' ? watts(n) : fmt(n, digits(unit)))
export const reading = (s: Sensor) => sensorValue(s.unit, s.value) + ' ' + s.unit
const heat = (celsius: number) => clamp((celsius - 70) / 16)
const sensorTitles: Record<string, string> = {
  'GPU Memory Junction': '显存结温',
  'GPU Hot Spot': 'GPU 热点温度',
  'GPU Core Voltage': 'GPU 核心电压',
  'GPU Package': '显卡功耗',
  'GPU Power': '显卡功耗',
  'Core Max': '核心最高温',
  'Core Average': '核心平均温度',
  'CPU Package Power': 'CPU功耗',
  'CPU Cores': 'CPU 核心功耗',
  'CPU Memory': 'CPU 内存功耗',
  'CPU Platform': 'CPU 平台功耗',
  'CPU Termination': 'CPU 终端电压',
  'CPU Fan': 'CPU 风扇',
  'AIO Pump': '水冷泵',
}
export const unitTitles: Record<string, string> = {
  '°C': '温度',
  MHz: '频率',
  RPM: '转速',
  V: '电压',
  W: '功耗',
  'L/h': '流量',
}
export function title(s: Sensor) {
  return sensorCaption(s, translatedName(s))
}
function translatedName(s: Sensor) {
  if (s.name === 'CPU Package') return s.unit === '°C' ? 'CPU温度' : 'CPU功耗'
  if (s.name === 'CPU Core' && s.unit === 'V') return 'CPU 核心电压'
  if (s.name === 'GPU Core' && s.unit === '°C') return 'GPU 核心温度'
  if (/^[PE]-Core #\d+$/.test(s.name))
    return s.name.replace('P-Core #', '性能核 P').replace('E-Core #', '能效核 E')
  if (/^(GPU |CPU )?Fan #?\d+$/.test(s.name)) {
    const prefix = s.id?.startsWith('/lpc/') ? '主板 · ' : ''
    return prefix + s.name.replace(/Fan #?/, '风扇 ')
  }
  if (/^(Temperature|Voltage) #\d+$/.test(s.name))
    return s.name.replace('Temperature #', '温度通道 ').replace('Voltage #', '电压通道 ')
  return Object.hasOwn(sensorTitles, s.name) ? sensorTitles[s.name] : s.name
}
// Match temperature and voltage by physical CPU path and firmware core name.
// The sensor's final index can differ between the two units.
const coreKey = (s: Sensor) => s.id?.split('/').slice(0, 3).join('/') + '/' + s.name

// Firmware core numbers and Windows logical processor IDs are independent.
export function ProcessorMap({ sys }: { sys: Sys }) {
  type Mode = 'load' | 'temp' | 'clock' | 'actual'
  const [mode, setMode] = useState<Mode>('load')
  const [pinned, pin] = useState<string>()
  const sensors = sys.sensors?.filter(regularSensor) ?? []
  const physical = sensors
    .filter((s) => /cpu\//i.test(s.id ?? '') && /^(?:CPU )?(?:[PE]-)?Core #?\d+$/i.test(s.name))
    .sort((a, b) => byName(a.id!, b.id!))
  const temps = physical.filter((s) => s.unit === '°C')
  const clocks = physical.filter((s) => s.unit === 'MHz')
  const threads = sys.cores ?? []
  const options: [Mode, string][] = []
  if (threads.length) options.push(['load', '线程负载'])
  if (temps.length) options.push(['temp', '核心温度'])
  if (clocks.length) options.push(['clock', '核心频率'])
  if (threads.some((c) => c.actualMHz != null)) options.push(['actual', '线程频率'])
  if (!options.length) return <p className="instrument-note">正在等待分线程性能计数器</p>
  const active = options.some(([key]) => key === mode) ? mode : options[0][0]
  const thermal = active === 'temp'
  const frequency = active === 'clock' || active === 'actual'
  const readings = new Map<string, string[]>()
  for (const sensor of physical) {
    const key = coreKey(sensor)
    if (!readings.has(key)) readings.set(key, [])
    readings.get(key)!.push(reading(sensor))
  }
  const cells =
    active === 'clock' || thermal
      ? (thermal ? temps : clocks).map((s) => ({
          key: sensorKey(s),
          name: s.name.replace(/^(?:CPU )?([PE])?-?Core #?/i, '$1'),
          text: thermal ? fmt(s.value, 0) + '°' : fmt(s.value / 1000, 2),
          detail: [title(s), ...readings.get(coreKey(s))!].join(' · '),
          n: s.value,
        }))
      : threads.map((c) => ({
          key: c.id,
          name: c.class ? c.id + ' · ' + c.class : c.id,
          text:
            active === 'load'
              ? percent(c.load, 0)
              : c.actualMHz == null
                ? '—'
                : fmt(c.actualMHz / 1000, 2),
          detail:
            '线程 ' +
            c.id +
            (c.class ? ' · ' + c.class + ' 组' : '') +
            ' · ' +
            percent(c.load) +
            (c.actualMHz != null
              ? ' · 实际 ' + fmt(c.actualMHz, 0) + ' MHz'
              : c.mhz != null
                ? ' · 参考 ' + fmt(c.mhz, 0) + ' MHz'
                : '') +
            (c.performanceLimit != null ? ' · 性能上限 ' + percent(c.performanceLimit, 0) : ''),
          n: active === 'actual' ? c.actualMHz : c.load,
        }))
  const selected = cells.find((c) => c.key === pinned)
  const current = selected ?? cells.filter((c) => c.n != null).sort((a, b) => b.n! - a.n!)[0]
  return (
    <>
      {options.length > 1 && (
        <div className="cpu-layer">
          <Segment
            options={options}
            value={active}
            onChange={(next) => {
              setMode(next)
              pin(undefined)
            }}
            label="处理器分布"
          />
        </div>
      )}
      {frequency && (
        <p className="clock-source">
          {active === 'clock' ? 'GHz · 部分平台为参考频率' : 'GHz · Windows 实际频率'}
          <Help title="处理器频率" hint="核心频率按物理核心显示，线程频率按逻辑处理器显示。">
            <p>核心频率由采集库按物理核心报告，部分平台可能回退到参考频率。</p>
            <p>线程频率来自 Windows 实际频率计数器。逻辑处理器编号和物理核心编号各自独立。</p>
            <p>性能上限由系统报告，仅凭这一项无法判断限频原因。</p>
          </Help>
        </p>
      )}
      <div className="processor-die" data-thermal={thermal || undefined} data-mode={active}>
        <div
          className="core-matrix"
          role="group"
          aria-label={
            thermal
              ? '物理核心温度'
              : active === 'clock'
                ? '物理核心频率，单位 GHz'
                : active === 'actual'
                  ? '各逻辑处理器实际频率，单位 GHz'
                  : '各逻辑处理器负载'
          }
        >
          {cells.map((c, i) => (
            <button
              key={c.key}
              aria-pressed={c === selected}
              title={c.detail}
              aria-label={c.detail}
              onClick={() => pin(c === selected ? undefined : c.key)}
              style={
                {
                  '--util': clamp((c.n ?? 0) / (frequency ? 6500 : 100)),
                  '--heat': heat(c.n ?? 0),
                  '--phase': -i * 1.11 + 's',
                } as CSSProperties
              }
            >
              <span>{c.name}</span>
              <strong>{c.text}</strong>
              {c.n != null && <i aria-hidden="true" />}
            </button>
          ))}
        </div>
      </div>
      {current && (
        <p className="instrument-note">
          {selected ? '已选' : thermal ? '最高温' : frequency ? '最高频' : '最忙'} {current.detail}
          {selected && (
            <button className="link" onClick={() => pin(undefined)}>
              恢复跟随
            </button>
          )}
        </p>
      )}
    </>
  )
}

export function sensorSource(sys: Sys) {
  if (sys.sensorSource === 'hwmon') return 'Linux hwmon'
  if (sys.sensorSource === 'macos') return 'macOS'
  if (sys.sensorSource === 'wmi') return 'WMI'
  if (sys.sensorSource === 'integrated') return sys.sensorWMI ? '内置采集 + WMI' : '内置采集'
}

export function sensorState(sys: Sys) {
  const source = sensorSource(sys) ?? '扩展传感器'
  switch (sys.sensorStatus) {
    case 'ok': {
      const total = sys.sensors?.length ?? 0
      const regular = sys.sensors?.filter(regularSensor).length ?? 0
      return (
        source +
        ' · ' +
        (regular === total ? total + ' 项' : regular + ' 项常规 · ' + (total - regular) + ' 项待核')
      )
    }
    case 'starting':
      return '检测扩展传感器中'
    case 'limited':
      return source + ' · 部分受限'
    case 'disabled':
      return '内置采集已关闭'
    case 'error':
      return '内置采集重试中'
    case 'unavailable':
      return '扩展读数不可用'
    default:
      return sys.sensors?.length ? '扩展传感器' : '基础监测'
  }
}

// Preserve the rotor's phase when its measured speed changes. The animation is
// deliberately slowed for readability. The numeric reading is the actual RPM.
function Rotor({ rpm, temperature, pump }: { rpm?: number; temperature?: number; pump: boolean }) {
  const id = useId()
  const wheel = useRef<SVGGElement>(null)
  function setSpeed() {
    const animation = wheel.current?.getAnimations()[0]
    if (animation && rpm) animation.updatePlaybackRate(Math.min(rpm / 1500, 2))
  }
  useLayoutEffect(setSpeed, [rpm])
  const tint =
    temperature == null
      ? 'var(--cyan)'
      : 'color-mix(in srgb, var(--iris) ' + heat(temperature) * 100 + '%, var(--aqua))'
  return (
    <svg className="cooling-rotor" viewBox="0 0 160 160" aria-hidden="true" style={{ color: tint }}>
      <defs>
        <linearGradient id={id + 'foil'} x1="0" y1="1" x2=".9" y2="0">
          <stop stopColor="currentColor" stopOpacity=".15" />
          <stop offset=".56" stopColor="currentColor" stopOpacity=".64" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".12" />
        </linearGradient>
        <radialGradient id={id + 'hub'} cx=".35" cy=".22" r=".85">
          <stop stopColor="currentColor" stopOpacity=".67" />
          <stop offset=".5" stopColor="currentColor" stopOpacity=".15" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".04" />
        </radialGradient>
        <radialGradient id={id + 'rim'}>
          <stop offset=".52" stopColor="currentColor" stopOpacity=".02" />
          <stop offset=".83" stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="80" cy="80" r="80" fill={'url(#' + id + 'rim)'} />
      <circle
        cx="80"
        cy="80"
        r="71"
        fill="none"
        stroke="currentColor"
        pathLength="100"
        strokeWidth="4"
        strokeDasharray=".23 1.02"
        opacity=".48"
      />
      <circle
        cx="80"
        cy="80"
        r="65"
        fill="var(--panel)"
        stroke="currentColor"
        strokeOpacity=".8"
        strokeWidth="1.4"
      />
      <circle cx="80" cy="80" r="60" fill="none" stroke="currentColor" opacity=".25" />
      {rpm != null ? (
        <g
          ref={wheel}
          className="cooling-wheel"
          onAnimationStart={setSpeed}
          data-still={rpm === 0 || undefined}
        >
          {Array.from({ length: 9 }, (_, i) => (
            <g key={i} transform={'rotate(' + i * 40 + ' 80 80)'}>
              <path
                d={
                  pump
                    ? 'M75 65 Q60 38 83 22 Q73 40 84 63 Z'
                    : 'M72 65 Q57 52 63 31 Q65 20 81 22 L94 25 Q74 37 84 63 Z'
                }
                fill={'url(#' + id + 'foil)'}
                stroke="currentColor"
                strokeOpacity=".5"
                strokeWidth=".85"
              />
            </g>
          ))}
        </g>
      ) : (
        <g fill="none" stroke="currentColor" strokeLinecap="round">
          {[0, 1, 2, 3].map((i) => (
            <circle key={i} cx="80" cy="80" r={29 + 8 * i} strokeWidth={5 - i} opacity={0.55 - i * 0.1} />
          ))}
        </g>
      )}
      <circle cx="80" cy="80" r="20" fill="var(--panel)" />
      <circle
        cx="80"
        cy="80"
        r="19.5"
        fill={'url(#' + id + 'hub)'}
        stroke="currentColor"
        strokeOpacity=".55"
      />
      <path
        d={
          pump
            ? 'M80 70 Q87 79 87 82 A7 7 0 1 1 73 82 Q73 79 80 70'
            : 'M69 81 H74 L77 73 82 87 85 78 87 81 H91'
        }
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinejoin="round"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

function SensorPicker({
  options,
  active,
  choose,
  label,
}: {
  options: Sensor[]
  active: Sensor
  choose: (s: string) => void
  label: string
}) {
  const source = (s: Sensor) =>
    [s.device, s.channel, s.label && s.channel !== s.name && s.name].filter(Boolean).join(' · ')
  const caption = <span title={source(active)}>{title(active)}</span>
  return (
    <div className="sensor-pick">
      {options.length > 1 ? (
        <Popover
          className="sensor-trigger"
          label={'切换' + label + ' · ' + [title(active), source(active)].filter(Boolean).join(' · ')}
          trigger={
            <>
              {caption}
              <ChevronDown size={14} />
            </>
          }
        >
          {options.map((s) => (
            <button
              data-dismiss
              key={sensorKey(s)}
              className="menu-item"
              aria-pressed={s === active}
              onClick={() => choose(sensorKey(s))}
            >
              <span>
                {title(s)}
                <small>{source(s)}</small>
              </span>
              <b>{reading(s)}</b>
            </button>
          ))}
        </Popover>
      ) : (
        caption
      )}
      <strong>
        <Rolling text={sensorValue(active.unit, active.value)} />
        <small>{active.unit}</small>
      </strong>
    </div>
  )
}

function BoardReadout({ sys }: { sys: Sys }) {
  const [open, setOpen] = useState(false)
  const [unit, setUnit] = useState('°C')
  const board = sys.board
  const inputs = sys.sensors?.filter(boardSensor) ?? []
  if (!board && !inputs.length) return null
  const units = Object.keys(unitTitles).filter((u) => inputs.some((s) => s.unit === u))
  const active = units.includes(unit) ? unit : units[0]
  const channels = inputs
    .filter((s) => s.unit === active)
    .sort((a, b) => byName(sensorKey(a), sensorKey(b)))
  const name = boardTitle(board) || '主板监测'
  const info = [board?.chip, board?.bios && 'BIOS ' + board.bios, board?.profile && '已适配']
    .filter(Boolean)
    .join(' · ')
  const pending = inputs.filter((s) => !regularSensor(s)).length
  return (
    <>
      <div className="board-readout">
        <CircuitBoard size={22} aria-hidden />
        <div>
          <h3>{name}</h3>
          {info && <small>{info}</small>}
        </div>
        {!!inputs.length && (
          <button className="link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            原始传感器 <ChevronRight size={15} aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <Dialog title="原始传感器" close={() => setOpen(false)} color="var(--aqua)">
          <div className="raw-sensors">
            <strong>{name}</strong>
            <p>{info}</p>
            <p>
              主板共 {inputs.length} 项{pending > 0 && `，其中 ${pending} 项待核，仅在此处显示`}。
            </p>
            {units.length > 1 && (
              <div className="categories" role="group" aria-label="主板传感器类型">
                {units.map((u) => (
                  <button key={u} aria-pressed={active === u} onClick={() => setUnit(u)}>
                    {unitTitles[u]} · {inputs.filter((s) => s.unit === u).length}
                  </button>
                ))}
              </div>
            )}
            <dl key={active}>
              {channels.map((s) => (
                <div key={sensorKey(s)}>
                  <dt>
                    <span>{s.label || translatedName(s)}</span>
                    {s.confidence && (
                      <small data-confidence={s.confidence}>{confidenceLabels[s.confidence]}</small>
                    )}
                  </dt>
                  <dd>{reading(s)}</dd>
                  <dd>
                    {[s.device !== board?.chip && s.device, s.channel !== s.name && s.channel, s.name]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                  {s.reason && <dd>{s.reason}</dd>}
                </div>
              ))}
            </dl>
          </div>
        </Dialog>
      )}
    </>
  )
}

function PowerShare({ cpu, gpu, index }: { cpu: number; gpu: number; index: number }) {
  const total = cpu + gpu
  return (
    <div className="package-power">
      <div>
        CPU 与 GPU {index} 合计<strong>{watts(total)} W</strong>
      </div>
      {total > 0 && (
        <span aria-hidden="true">
          <i style={{ width: (cpu / total) * 100 + '%' }} />
        </span>
      )}
      <div>
        <span>CPU {watts(cpu)} W</span>
        <span>GPU {watts(gpu)} W</span>
      </div>
    </div>
  )
}

export function Cooling({ view, browse }: { view: View; browse: () => void }) {
  const {
    gpu,
    data: {
      live: { system: sys, gpus },
    },
  } = view
  const [fanId, chooseFan] = useState<string>()
  const [tempId, chooseTemp] = useState<string>()
  const sensors = sys.sensors?.filter(regularSensor) ?? []
  const fans = sensors.filter((s) => s.unit === 'RPM')
  const temps = sensors.filter((s) => s.unit === '°C' && !/distance|tjmax|delta/i.test(s.name))
  const chip = temps.find(
    (s) => /cpu\//i.test(s.id ?? '') && s.value === sys.values.cpuTemp && /Package|Tctl/i.test(s.name),
  )
  // LHM and NVML index devices separately. Only merge unambiguous names.
  const match =
    gpu && gpus.filter((g) => g.name === gpu.name).length === 1
      ? sensors.filter((s) => s.device === gpu.name && s.id?.startsWith('/gpu-nvidia/'))
      : []
  const boardFan = fans.find((s) => s.value > 0 && (s.id?.startsWith('/lpc/') || s.name === 'CPU Fan'))
  const gpuFan = match.find((s) => s.unit === 'RPM' && s.value > 0)
  const junction = match.find((s) => s.name === 'GPU Memory Junction' && s.unit === '°C')
  const gpuCore = match.find((s) => s.name === 'GPU Core' && s.unit === '°C')
  if (!match.some((s) => s.unit === 'RPM') && gpu?.values.fanRPM != null)
    fans.push({
      id: 'gpuFan' + gpu.index,
      name: 'GPU ' + gpu.index + ' · 风扇',
      device: gpu.name,
      unit: 'RPM',
      value: gpu.values.fanRPM,
    })
  if (!gpuCore && gpu?.values.temp != null)
    temps.push({
      id: 'gpuTemp' + gpu.index,
      name: 'GPU ' + gpu.index + ' · 核心温度',
      device: gpu.name,
      unit: '°C',
      value: gpu.values.temp,
    })
  for (const d of sys.drives ?? []) {
    if (d.values.temp != null)
      temps.push({
        id: 'disk' + d.id,
        name: '磁盘 ' + d.name,
        device: d.model,
        unit: '°C',
        value: d.values.temp,
      })
  }
  const fan =
    fans.find((s) => sensorKey(s) === fanId) ??
    boardFan ??
    gpuFan ??
    fans.find((s) => s.value > 0) ??
    fans[0]
  const temp = temps.find((s) => sensorKey(s) === tempId) ?? junction ?? chip ?? gpuCore ?? temps[0]
  return (
    <>
      {(fan || temp) && (
        <div className="cooling-monitor">
          <Rotor
            rpm={fan?.value}
            temperature={temp?.value}
            pump={/pump|泵/i.test(fan?.label || fan?.name || '')}
          />
          <div>
            {fan && <SensorPicker options={fans} active={fan} label="转速读数" choose={chooseFan} />}
            {temp && <SensorPicker options={temps} active={temp} label="温度读数" choose={chooseTemp} />}
          </div>
        </div>
      )}
      {sys.values.cpuPower != null && gpu?.values.power != null && (
        <PowerShare cpu={sys.values.cpuPower} gpu={gpu.values.power} index={gpu.index} />
      )}
      <BoardReadout sys={sys} />
      {sensors.length > 0 && (
        <button className="link sensor-browse" aria-haspopup="dialog" onClick={browse}>
          扩展传感器 · {sensors.length} 项 <ChevronRight size={15} aria-hidden />
        </button>
      )}
      {(!sys.platform || sys.platform === 'windows') &&
      (sys.sensorStatus === 'limited' || sys.sensorStatus === 'unavailable') ? (
        <p className="instrument-note">
          本机预览可用 Start-Enhanced.cmd 启动增强采集。
          <Help title="扩展传感器" hint="CPU 和主板读数取决于硬件、驱动和采集权限。">
            <p>CPU 和主板读数取决于硬件支持、驱动状态和采集权限。请在被监测的主机上检查这些条件。</p>
          </Help>
        </p>
      ) : sys.sensorStatus === 'error' ? (
        <p className="instrument-note">暂时无法读取内置传感器，其他读数仍会更新。</p>
      ) : (
        !fan &&
        !temp &&
        !sys.sensors?.length &&
        (!sys.platform || sys.platform === 'windows') &&
        sys.sensorStatus !== 'starting' && (
          <p className="instrument-note">当前没有可用的温度或转速读数。</p>
        )
      )}
    </>
  )
}
