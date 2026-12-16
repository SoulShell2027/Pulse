import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowUpRight, Expand, RotateCcw, Shrink, Pause, Play, CircuitBoard, Gpu } from 'lucide-react'
import { SystemScene } from './SystemScene'
import { metrics, value, shortName, type Metric } from '../model'
import { GpuArt } from '../GpuArt'
import type { View } from '../Trends'
import { Rolling } from '../Rolling'
import type { mountScene, Signal } from './engine'
import { Rhythm } from '../Rhythm'
import { edition, sceneName } from './edition'
import { SignalTrace } from './SignalTrace'

type Props = View & { paused: boolean; error: boolean; onPause: () => void; onHost: () => void }

function Canvas({
  signal,
  pro,
  reset,
  fail,
}: {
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
  }, [signal.load, signal.heat, signal.fan, signal.frozen])
  useEffect(() => {
    let dead = false
    const unavailable = () => {
      if (dead) return
      engine.current?.dispose()
      engine.current = undefined
      setUnavailable(true)
      fail()
    }
    import('./engine')
      .then(({ mountScene }) => {
        if (dead || !ref.current) return
        engine.current = mountScene(ref.current, current.current, unavailable)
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
  }, [reset])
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
      aria-label={sceneName + '。拖动或使用方向键旋转，双击或按 Home 键复位。'}
      title="拖动旋转，双击复位"
    />
  )
}

export function Stage({ data, gpu, detail, onHost, error, paused, onPause }: Props) {
  const [expanded, expand] = useState(false)
  const [whole, showWhole] = useState(false)
  const [reset, resetView] = useState(0)
  const [fallback, setFallback] = useState(false)
  const root = useRef<HTMLElement>(null)
  const tools = useRef<HTMLButtonElement>(null)
  const start = useRef<number | undefined>(undefined)
  const native = useRef(false)
  const freeze = paused || error
  const systemView = whole || !gpu
  const cardName = gpu ? shortName(gpu.name) : ''
  const prefix = cardName.match(/^(?:NVIDIA )?(?:GeForce )?/)?.[0] ?? ''
  const stats: Metric[] = systemView ? ['cpu', 'ram', 'read', 'rx'] : ['gpu', 'vram', 'temp', 'power']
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
    if (expanded && !freeze)
      start.current = window.setTimeout(() => root.current?.classList.add('quiet'), 2800)
  }
  function exit() {
    if (document.fullscreenElement === root.current && native.current)
      void document.exitFullscreen().catch(() => {})
    native.current = false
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
  }, [expanded, freeze])
  useEffect(() => {
    if (!expanded) return
    const section = root.current!
    const onChange = () => {
      if (native.current && document.fullscreenElement !== section) {
        native.current = false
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
      aria-label={sceneName}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      style={{ '--tint': tint || undefined, '--cycle': 3.8 - 2.6 * load + 's' } as CSSProperties}
      onPointerMove={wake}
      onPointerDown={wake}
      onKeyDown={wake}
      onFocus={wake}
    >
      <div className="stage-aura" aria-hidden />
      {systemView ? (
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
          <span>{systemView ? '整机' : 'GPU ' + gpu?.index}</span>
          <strong>
            {systemView ? (
              data.live.system.name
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
            <button onClick={onPause} aria-label={paused ? '继续刷新' : '暂停刷新'}>
              {paused ? <Play size={17} /> : <Pause size={17} />}
            </button>
          )}
          {gpu && (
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
          {!systemView && !fallback && (gpu || edition === 'energy') && (
            <button aria-label="复位视角" title="复位视角" onClick={() => resetView((x) => x + 1)}>
              <RotateCcw size={17} />
            </button>
          )}
          <button
            ref={tools}
            onClick={toggle}
            aria-label={expanded ? '退出沉浸模式' : '沉浸模式'}
            title={expanded ? '退出沉浸模式' : '沉浸模式'}
          >
            {expanded ? <Shrink size={17} /> : <Expand size={17} />}
            <span>{expanded ? '退出沉浸' : '沉浸模式'}</span>
          </button>
        </div>
      </div>
      <div className="vitals">
        {stats.map((k) => {
          const m = metrics[k],
            reading = (systemView ? data.live.system : unit).values[k]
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
