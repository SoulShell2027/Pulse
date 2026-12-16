import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowUpRight, Expand, RotateCcw, Shrink, Pause, Play, CircuitBoard, Gpu } from 'lucide-react'
import { SystemScene } from './SystemScene'
import { metrics, value, time, hostModel, shortName, type Metric } from '../model'
import { GpuArt } from '../GpuArt'
import type { View } from '../Trends'
import { Rolling } from '../Rolling'
import type { mountScene, Signal } from './engine'
import { Rhythm } from '../Rhythm'
import { edition, sceneName } from './edition'
import { SignalTrace } from './SignalTrace'
import type { Rig } from './pcArtwork'
import { looks, preference, preferredLook, cooling } from './tower'

type Props = View & {
  paused: boolean
  error: boolean
  onPause: () => void
  onHost: () => void
  showcase?: boolean
}

function Canvas({
  signal,
  pro,
  reset,
  fail,
  rig,
}: {
  rig?: Rig
  signal: Signal
  pro: boolean
  reset: number
  fail: () => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const engine = useRef<ReturnType<typeof mountScene> | undefined>(undefined)
  const current = useRef(signal)
  const [ready, setReady] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    current.current = signal
    engine.current?.update(signal)
  }, [
    signal.load,
    signal.heat,
    signal.fan,
    signal.frozen,
    signal.inspection,
    signal.cpuTemp,
    signal.caseFan,
    signal.enclosure,
  ])
  useEffect(() => {
    let dead = false
    const unavailable = () => {
      if (dead) return
      engine.current?.dispose()
      engine.current = undefined
      setUnavailable(true)
      fail()
    }
    Promise.all([import('./engine'), rig ? import('./pcArtwork') : Promise.resolve(null)])
      .then(([{ mountScene }, pc]) => {
        if (dead || !ref.current) return
        engine.current = mountScene(
          ref.current,
          current.current,
          unavailable,
          pc && rig ? (s, r) => pc.createTower(s, r, rig) : undefined,
        )
        setReady(!!engine.current)
      })
      .catch(unavailable)
    return () => {
      dead = true
      engine.current?.dispose()
      engine.current = undefined
    }
  }, [])
  useEffect(() => {
    engine.current?.reset()
  }, [reset, signal.inspection])
  if (unavailable)
    return (
      <div className="still-art" role="img" aria-label="当前为静态视图">
        {edition === 'energy' ? <div className="still-orb" /> : <GpuArt pro={pro} />}
      </div>
    )
  return (
    <canvas
      className={'artwork' + (ready ? ' ready' : '')}
      ref={ref}
      tabIndex={0}
      aria-label={(rig ? '三维整机' : sceneName) + '。拖动或使用方向键旋转，双击或按 Home 键复位。'}
      title="拖动旋转，双击复位"
    />
  )
}

export function Stage({ data, gpu, detail, onHost, error, paused, onPause, showcase = false }: Props) {
  const [expanded, expand] = useState(showcase)
  const [whole, showWhole] = useState(showcase)
  const [noTower, failTower] = useState(false)
  const [enclosure, choose] = useState(preferredLook)
  const [inspection, inspect] = useState<NonNullable<Signal['inspection']>>('tower')
  const [reset, resetView] = useState(0)
  const [fallback, setFallback] = useState(false)
  const root = useRef<HTMLElement>(null)
  const tools = useRef<HTMLButtonElement>(null)
  const start = useRef<number | undefined>(undefined)
  const native = useRef(false)
  const freeze = paused || error
  const sys = data.live.system
  const compact =
    sys.platform === 'darwin' || sys.unifiedMemory || !!sys.container || sys.model?.includes('WSL')
  const systemView = whole || !gpu || !!compact
  const tower = systemView && expanded && !noTower && !compact && sys.platform !== 'linux'
  const rig: Rig | undefined = tower
    ? {
        board: sys.board?.product ?? '',
        cpu: sys.cpu,
        modules: sys.modules?.length ?? 4,
        drives: sys.drives?.length ?? 0,
        gpu: gpu?.name,
      }
    : undefined
  const focus = !gpu && inspection === 'card' ? 'tower' : inspection
  const cardName = gpu ? shortName(gpu.name) : ''
  const prefix = cardName.match(/^(?:NVIDIA )?(?:GeForce )?/)?.[0] ?? ''
  const choices: Metric[] = ['cpu', 'gpu', 'ram', 'cpuPower', 'read', 'rx', 'tx']
  const stats: Metric[] = compact
    ? choices.filter((k) => gpu?.values[k] != null || sys.values[k] != null).slice(0, 4)
    : tower
      ? ['cpu', sys.values.cpuTemp == null ? 'ram' : 'cpuTemp', gpu ? 'gpu' : 'read', gpu ? 'temp' : 'rx']
      : systemView
        ? ['cpu', 'ram', 'read', 'rx']
        : ['gpu', 'vram', 'temp', 'power']
  const unit = gpu ?? data.live.system
  const utilization = systemView
    ? Math.max(data.live.system.values.cpu ?? -1, gpu?.values.gpu ?? -1)
    : gpu?.values.gpu
  const load = Math.min(1, Math.max(0, (utilization ?? 0) / 100))
  const { heat, energy } = useContext(Rhythm)
  const signal: Signal = {
    load: energy,
    heat,
    fan: Math.max(0, (gpu?.values.fan ?? 0) / 100),
    frozen: freeze,
    ...(tower ? { ...cooling(sys, gpu), enclosure, inspection: focus } : {}),
  }
  const state = paused
    ? '已暂停'
    : error
      ? '正在重连'
      : utilization == null || utilization < 0
        ? '等待读数'
        : (gpu?.values.thermal ?? 0) > 0
          ? '温度限制中'
          : (gpu?.values.temp ?? 0) >= 85
            ? '显卡温度较高'
            : load < 0.1
              ? '轻载运行'
              : load < 0.55
                ? '正在工作'
                : load < 0.9
                  ? '负载较高'
                  : '全速运转'
  const tint = heat > 0.6 ? '#ff9654' : load >= 0.85 ? 'var(--key)' : ''
  function wake() {
    root.current?.classList.remove('quiet')
    clearTimeout(start.current)
    if (expanded && !freeze && !showcase)
      start.current = window.setTimeout(() => root.current?.classList.add('quiet'), 2800)
  }
  function exit() {
    if (showcase) return
    if (document.fullscreenElement === root.current && native.current)
      void document.exitFullscreen().catch(() => {})
    native.current = false
    inspect('tower')
    expand(false)
  }
  function toggle() {
    if (expanded) {
      exit()
      return
    }
    expand(true)
    if (document.fullscreenEnabled && !document.fullscreenElement && root.current?.requestFullscreen) {
      native.current = true
      void root.current.requestFullscreen().catch(() => {
        native.current = false
      })
    }
  }
  useEffect(() => {
    wake()
    return () => clearTimeout(start.current)
  }, [expanded, freeze, systemView])
  useEffect(() => {
    if (!expanded) return
    const section = root.current!
    const onChange = () => {
      if (native.current && document.fullscreenElement !== section) {
        native.current = false
        inspect('tower')
        expand(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exit()
      if (e.key === 'Tab') {
        section.classList.remove('quiet')
        const nodes = Array.from(section.querySelectorAll<HTMLElement>('button:not(:disabled),canvas'))
        const ix = nodes.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        nodes[(ix + (e.shiftKey ? -1 : 1) + nodes.length) % nodes.length]?.focus()
      }
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('keydown', onKey)
      tools.current?.focus({ preventScroll: true })
    }
  }, [expanded])

  return (
    <section
      ref={root}
      className={'stage ' + edition + (expanded ? ' is-expanded' : '') + (freeze ? ' frozen' : '')}
      aria-label={systemView ? '整机沉浸模式' : sceneName}
      data-pc={tower || undefined}
      data-look={tower ? enclosure : undefined}
      data-zoom={tower ? focus : undefined}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      style={{ '--tint': tint || undefined, '--cycle': 3.8 - 2.6 * load + 's' } as CSSProperties}
      onPointerMove={wake}
      onPointerDown={wake}
      onKeyDown={wake}
      onFocus={wake}
    >
      <div className="stage-aura" aria-hidden />
      {rig ? (
        <Canvas
          key={JSON.stringify(rig)}
          pro={false}
          rig={rig}
          signal={signal}
          reset={reset}
          fail={() => failTower(true)}
        />
      ) : systemView ? (
        <SystemScene data={data} gpu={gpu} quiet={freeze} expanded={expanded} />
      ) : gpu || edition === 'energy' ? (
        <Canvas
          pro={!!gpu?.name.includes('PRO')}
          signal={signal}
          reset={reset}
          fail={() => setFallback(true)}
        />
      ) : (
        <div className="still-art">
          <div className="still-orb" />
        </div>
      )}
      <div className="stage-head">
        <button
          type="button"
          className="identity"
          onClick={onHost}
          disabled={expanded}
          aria-label="查看设备信息"
        >
          <span>
            {showcase
              ? '外观预览'
              : systemView
                ? sys.platform === 'darwin'
                  ? 'macOS'
                  : sys.platform === 'linux'
                    ? 'Linux'
                    : '整机'
                : 'GPU ' + gpu?.index}
          </span>
          <strong>
            {systemView ? (
              compact ? (
                hostModel(sys)
              ) : (
                sys.name
              )
            ) : (
              <>
                <span className="gpu-prefix">{prefix}</span>
                {cardName.slice(prefix.length)}
              </>
            )}
          </strong>
          {!expanded && <ArrowUpRight size={16} />}
        </button>
        <div className="stage-controls">
          {expanded && (
            <button
              onClick={onPause}
              aria-label={
                showcase ? (paused ? '继续动效' : '暂停动效') : paused ? '继续刷新' : '暂停刷新'
              }
            >
              {paused ? <Play size={17} /> : <Pause size={17} />}
            </button>
          )}
          {gpu && !compact && !showcase && (
            <button
              className="scene-switch"
              aria-label={whole ? '查看显卡场景' : '查看整机场景'}
              title={whole ? '查看显卡场景' : '查看整机场景'}
              onClick={() => showWhole(!whole)}
            >
              {whole ? <Gpu size={17} /> : <CircuitBoard size={17} />}
              <span>{whole ? '显卡' : '整机'}</span>
            </button>
          )}
          {(tower || (!systemView && !fallback && (gpu || edition === 'energy'))) && (
            <button aria-label="复位视角" title="复位视角" onClick={() => resetView((x) => x + 1)}>
              <RotateCcw size={17} />
            </button>
          )}
          {!showcase && (
            <button
              ref={tools}
              onClick={toggle}
              aria-label={expanded ? '退出沉浸模式' : '沉浸模式'}
              title={expanded ? '退出沉浸模式' : '沉浸模式'}
            >
              {expanded ? <Shrink size={17} /> : <Expand size={17} />}
              <span>{expanded ? '退出沉浸' : '沉浸模式'}</span>
            </button>
          )}
        </div>
      </div>
      {tower && (
        <>
          <div role="group" aria-label="机箱外观" className="pc-switch pc-looks">
            {looks.map(([look, title]) => (
              <button
                key={look}
                aria-pressed={enclosure === look}
                onClick={() => {
                  choose(look)
                  try {
                    localStorage.setItem(preference, look)
                  } catch {
                    /* Preferences may be disabled. */
                  }
                }}
              >
                <i data-swatch={look} aria-hidden />
                {title}
              </button>
            ))}
          </div>
          <div className="pc-detail">
            <strong>
              {focus === 'board'
                ? [sys.board?.product, sys.cpu].filter(Boolean).join(' · ')
                : focus === 'card'
                  ? cardName
                  : [sys.cpu, cardName].filter(Boolean).join(' · ')}
            </strong>
            <div role="group" aria-label="观察部件" className="pc-switch pc-target">
              <button aria-pressed={focus === 'tower'} onClick={() => inspect('tower')}>
                整机
              </button>
              <button aria-pressed={focus === 'board'} onClick={() => inspect('board')}>
                主板
              </button>
              {gpu && (
                <button aria-pressed={focus === 'card'} onClick={() => inspect('card')}>
                  显卡
                </button>
              )}
            </div>
          </div>
          <div className="pc-note">
            {showcase && <b>{time(data.live.time)} 采样快照 · 非实时</b>}机箱及散热布局示意 ·
            转速按比例演示
          </div>
          <div className="pc-hint">拖动旋转 · 双击复位</div>
        </>
      )}
      {noTower && systemView && expanded && (
        <div className="pc-note">三维视图不可用，已切换到整机示意图{showcase ? ' · 非实时快照' : ''}</div>
      )}
      <div className="vitals">
        {stats.map((k) => {
          const m = metrics[k],
            reading = (
              (tower || compact) && (k === 'gpu' || k === 'temp')
                ? unit
                : systemView
                  ? data.live.system
                  : unit
            ).values[k]
          return (
            <button
              key={k}
              disabled={expanded}
              onClick={() => detail(k)}
              aria-label={m.title + '，' + value(k, reading) + m.unit}
            >
              <span>
                <m.Icon size={16} />
                {m.title}
              </span>
              <strong>
                <Rolling text={value(k, reading)} />
                {reading != null && <small>{m.unit}</small>}
              </strong>
              <SignalTrace data={data} metric={k} />
            </button>
          )
        })}
      </div>
      <div className="mood">
        <span className="spectrum" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} />
          ))}
        </span>
        <span key={state}>{state}</span>
      </div>
    </section>
  )
}
