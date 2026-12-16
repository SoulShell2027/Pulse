import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  ArrowUpRight,
  Expand,
  RotateCcw,
  Shrink,
  Pause,
  Play,
  CircuitBoard,
  Gpu,
  Minus,
  Plus,
  Box,
} from 'lucide-react'
import { sceneActivity, sceneSpec, machineFor, parts, type SceneSpec } from './scenePlan'
import { HardwareLens } from './HardwareLens'
import { SceneInspector, sceneTitle } from './SceneInspector'
import { SystemScene } from './SystemScene'
import { metrics, value, time, shortName, type Metric } from '../model'
import { hostModel, platformName } from '../hostNames'
import type { View } from '../Trends'
import { Rolling } from '../Rolling'
import type { mountScene, Signal } from './engine'
import { edition, sceneName } from './edition'
import { SignalTrace } from './SignalTrace'
import type { Rig } from './pcArtwork'
import { looks, preference, preferredLook, cooling } from './tower'
import {
  hasFlow,
  measuredLoad,
  preferredView,
  viewModes,
  viewPreference,
  type SceneView,
} from './sceneViews'
import './scene-views.css'

type Props = View & {
  paused: boolean
  error: boolean
  onPause: () => void
  onHost: () => void
  showcase?: boolean
}

type Engine = ReturnType<typeof mountScene>

async function factory(spec: SceneSpec, rig?: Rig) {
  type Build = NonNullable<Parameters<typeof mountScene>[3]>
  if (rig) {
    const { createTower } = await import('./pcArtwork')
    return ((s, r) => createTower(s, r, rig)) satisfies Build
  }
  switch (spec.kind) {
    case 'card':
      return undefined
    case 'chip': {
      const { createSilicon } = await import('./silicon')
      return ((s, r) => createSilicon(s, r, spec)) satisfies Build
    }
    case 'mini':
    case 'studio':
    case 'notebook': {
      const { createMacMachine } = await import('./macMachine')
      return ((s, r) => createMacMachine(s, r, spec)) satisfies Build
    }
    default: {
      const { createComputeBay } = await import('./computeBay')
      return ((s, r) => createComputeBay(s, r, spec)) satisfies Build
    }
  }
}

// Only a different model remounts the renderer. Live samples and inspection use
// the existing WebGL context, including when entering native fullscreen.
function Canvas({
  spec,
  signal,
  fail,
  rig,
  engine,
}: {
  spec: SceneSpec
  rig?: Rig
  signal: Signal
  fail: () => void
  engine: RefObject<Engine>
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useRef(signal)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    current.current = signal
    engine.current?.update(signal)
  }, [signal])
  useEffect(() => {
    engine.current?.reset()
  }, [signal.part, signal.inspection])
  useEffect(() => {
    let dead = false
    const unavailable = () => {
      if (!dead) fail()
    }
    Promise.all([import('./engine'), factory(spec, rig)])
      .then(([{ mountScene }, builder]) => {
        if (dead || !ref.current) return
        engine.current = mountScene(ref.current, current.current, unavailable, builder)
        setReady(!!engine.current)
      })
      .catch(unavailable)
    return () => {
      dead = true
      engine.current?.dispose()
      engine.current = undefined
    }
  }, [])
  return (
    <canvas
      className={'artwork' + (ready ? ' ready' : '')}
      ref={ref}
      tabIndex={0}
      aria-label={
        '三维' + sceneTitle(spec) + '示意。拖动或方向键旋转，加减键缩放，双击或按 Home 键复位。'
      }
      title="拖动旋转，聚焦后滚轮缩放，双击复位"
    />
  )
}

export function Stage({ data, gpu, detail, onHost, error, paused, onPause, showcase = false }: Props) {
  const [expanded, expand] = useState(showcase)
  const sys = data.live.system
  const gpus = data.live.gpus
  const machine = machineFor(sys, gpus.length, !!(gpu?.unified || sys.unifiedMemory))
  const windows = (!sys.platform || sys.platform === 'windows') && machine === 'tower'
  const [whole, showWhole] = useState(
    showcase || machine === 'virtual' || machine === 'rack' || (!gpu && !sys.unifiedMemory),
  )
  const [inventory, showInventory] = useState(false)
  const [diagram, setDiagram] = useState(false)
  const [view, chooseView] = useState(preferredView)
  const [selection, selectPart] = useState('all')
  const engine = useRef<Engine>(undefined)
  const [enclosure, choose] = useState(preferredLook)
  const [inspection, inspect] = useState<NonNullable<Signal['inspection']>>('tower')
  const [failed, setFailed] = useState('')
  const root = useRef<HTMLElement>(null)
  const tools = useRef<HTMLButtonElement>(null)
  const start = useRef<number | undefined>(undefined)
  const native = useRef(false)
  const freeze = paused || error
  const systemView = whole
  const spec = sceneSpec(sys, gpus, gpu, systemView)
  const card = spec.kind === 'card'
  const custom = !card && spec.kind !== 'tower'
  const flat = !expanded && diagram && spec.kind === 'tower'
  const rig: Rig | undefined =
    spec.kind === 'tower'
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
  const sceneKey = JSON.stringify([sys.name, spec, rig])
  const fallback = failed === sceneKey
  const live3d = !flat && !fallback
  const tower = !!rig && live3d
  const array = spec.kind === 'rack' && gpus.length > 1
  const part =
    parts(spec).some(([key]) => key === selection) ||
    (array && /^gpu:\d+$/.test(selection) && Number(selection.slice(4)) < gpus.length)
      ? selection
      : 'all'
  const choices: Metric[] = array
    ? ['cpu', 'ram', 'read', 'rx', 'tx', 'cpuPower']
    : ['cpu', 'gpu', 'ram', 'cpuPower', 'power', 'read', 'rx', 'tx']
  const readingFor = (k: Metric) =>
    card || ['gpu', 'temp', 'power'].includes(k) ? gpu?.values[k] : sys.values[k]
  const stats: Metric[] = custom
    ? choices.filter((k) => readingFor(k) != null).slice(0, 4)
    : tower
      ? ['cpu', sys.values.cpuTemp == null ? 'ram' : 'cpuTemp', gpu ? 'gpu' : 'read', gpu ? 'temp' : 'rx']
      : systemView
        ? ['cpu', 'ram', 'read', 'rx']
        : ['gpu', 'vram', 'temp', 'power']
  const activeCards = array ? gpus : gpu ? [gpu] : []
  const activity = sceneActivity(sys, gpus, gpu)
  const utilization = measuredLoad(spec.kind, activity)
  const load = utilization ?? 0
  const flow = hasFlow(spec.kind, view, activity)
  const speed = tower || card ? cooling(sys, gpu) : undefined
  const temp = card ? gpu?.values.temp : (gpu?.values.temp ?? sys.values.cpuTemp)
  const heat = Math.min(1, Math.max(0, ((temp ?? 0) - 70) / 16))
  const signal: Signal = {
    view,
    flow,
    load,
    heat,
    activity,
    ...(custom ? { part } : {}),
    fan: speed?.fan ?? 0,
    frozen: freeze,
    ...(tower ? { ...speed, enclosure, inspection: focus } : {}),
  }
  const state = paused
    ? '已暂停'
    : error
      ? '正在重连'
      : utilization == null
        ? '等待读数'
        : activeCards.some((g) => (g.values.thermal ?? 0) > 0)
          ? '温度限制中'
          : activeCards.some((g) => (g.values.temp ?? 0) >= 85)
            ? '显卡温度较高'
            : load < 0.1
              ? '轻载运行'
              : load < 0.55
                ? '正在工作'
                : load < 0.9
                  ? '负载较高'
                  : '全速运转'
  const tint = heat > 0.6 ? '#ff9654' : load >= 0.85 ? 'var(--key)' : ''
  function changeView(next: SceneView) {
    if (view === next) return
    chooseView(next)
    selectPart('all')
    inspect('tower')
    try {
      localStorage.setItem(viewPreference, next)
    } catch {
      /* Keep this session's view. */
    }
  }
  function switchScene(next: boolean) {
    if (next === systemView) return
    showWhole(next)
    selectPart('all')
    inspect('tower')
    setFailed('')
  }
  const computeLabel = spec.apple
    ? gpu
      ? '芯片 / GPU'
      : '芯片'
    : spec.virtual
      ? '计算资源'
      : gpu && !spec.unified && sys.platform !== 'darwin'
        ? '显卡'
        : '芯片'
  function wake() {
    root.current?.classList.remove('quiet')
    clearTimeout(start.current)
    if (expanded && !freeze && !showcase && !inventory)
      start.current = window.setTimeout(() => root.current?.classList.add('quiet'), 2800)
  }
  function exit() {
    if (showcase) return
    if (document.fullscreenElement === root.current && native.current)
      void document.exitFullscreen().catch(() => {})
    native.current = false
    showInventory(false)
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
  }, [expanded, freeze, systemView, part, focus, view, inventory])
  useEffect(() => {
    if (!expanded) return
    const section = root.current!
    const onChange = () => {
      if (native.current && document.fullscreenElement !== section) {
        native.current = false
        inspect('tower')
        showInventory(false)
        expand(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exit()
      if (e.key === 'Tab') {
        section.classList.remove('quiet')
        const nodes = Array.from(
          section.querySelectorAll<HTMLElement>('button:not(:disabled),canvas'),
        ).filter((el) => el.getClientRects().length > 0)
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
      aria-label={systemView ? '整机沉浸模式' : card ? sceneName : '芯片沉浸模式'}
      data-scene={flat ? 'diagram' : spec.kind}
      data-view={view}
      data-flow={flow}
      data-fallback={fallback || undefined}
      data-model={(custom && live3d) || undefined}
      data-part={custom && live3d ? part : undefined}
      data-pc={(tower && expanded) || undefined}
      data-look={tower ? enclosure : undefined}
      data-zoom={tower ? focus : undefined}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      style={{ '--tint': tint || undefined, '--cycle': 3.8 - 2.6 * load + 's' } as CSSProperties}
      onPointerMove={wake}
      onWheel={wake}
      onPointerDown={wake}
      onKeyDown={wake}
      onFocus={wake}
    >
      {expanded && inventory && (
        <HardwareLens
          data={data}
          part={tower ? focus : card ? 'card' : part}
          close={() => showInventory(false)}
        />
      )}
      <div className="stage-aura" aria-hidden />
      {live3d ? (
        <Canvas
          key={sceneKey}
          spec={spec}
          rig={rig}
          signal={signal}
          engine={engine}
          fail={() => setFailed(sceneKey)}
        />
      ) : (
        <SystemScene
          data={data}
          gpu={gpu}
          quiet={freeze || !flow}
          expanded={expanded}
          view={view}
          spec={spec}
        />
      )}
      <div className="stage-head">
        <button
          type="button"
          className="identity"
          onClick={expanded ? () => showInventory(true) : onHost}
          disabled={showcase}
          aria-label={expanded ? '查看部件配置' : '查看设备信息'}
        >
          <span>
            {showcase
              ? '采样快照 · 非实时'
              : card
                ? 'GPU ' + gpu?.index
                : windows
                  ? '整机'
                  : platformName(sys.platform) || '整机'}
          </span>
          <strong>
            {!card ? (
              windows ? (
                sys.name
              ) : (
                spec.virtual || hostModel(sys) || sys.name
              )
            ) : (
              <>
                <span className="gpu-prefix">{prefix}</span>
                {cardName.slice(prefix.length)}
              </>
            )}
          </strong>
          {!showcase && <ArrowUpRight size={16} />}
        </button>
        <div className="stage-controls">
          <div role="group" aria-label="观察模式" className="scene-modes scene-views">
            {viewModes.map(([key, label, hint]) => (
              <button
                type="button"
                key={key}
                title={hint}
                aria-pressed={view === key}
                onClick={() => changeView(key)}
              >
                {label}
              </button>
            ))}
          </div>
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
          {windows && gpu ? (
            <button
              className="scene-switch"
              aria-label={systemView ? '查看显卡场景' : '查看整机场景'}
              title={systemView ? '查看显卡场景' : '查看整机场景'}
              onClick={() => switchScene(!systemView)}
            >
              {systemView ? <Gpu size={17} /> : <CircuitBoard size={17} />}
              <span>{systemView ? '显卡' : '整机'}</span>
            </button>
          ) : (
            <div className="scene-modes" role="group" aria-label="三维场景">
              <button aria-pressed={!systemView} onClick={() => switchScene(false)}>
                {computeLabel}
              </button>
              <button aria-pressed={systemView} onClick={() => switchScene(true)}>
                整机
              </button>
            </div>
          )}
          {windows && systemView && !expanded && !fallback && (
            <button
              aria-label={flat ? '查看三维整机' : '查看活动示意图'}
              title={flat ? '查看三维整机' : '查看活动示意图'}
              onClick={() => setDiagram(!diagram)}
            >
              <Box size={17} />
            </button>
          )}
          {live3d && (
            <button aria-label="复位视角" title="复位视角" onClick={() => engine.current?.reset()}>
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
      {live3d && (
        <div className="scene-zoom" role="group" aria-label="场景缩放">
          <button aria-label="缩小模型" title="缩小模型" onClick={() => engine.current?.zoomBy(1 / 1.2)}>
            <Minus size={15} />
          </button>
          <button aria-label="放大模型" title="放大模型" onClick={() => engine.current?.zoomBy(1.2)}>
            <Plus size={15} />
          </button>
        </div>
      )}
      {custom && live3d && (
        <SceneInspector spec={spec} part={part} select={selectPart} sys={sys} gpu={gpu} gpus={gpus} />
      )}
      {flat && <div className="scene-label">整机二维示意</div>}
      {live3d && (custom || card || (tower && !expanded)) && (
        <div className="scene-label">{sceneTitle(spec)} · 示意</div>
      )}
      {tower && (
        <>
          {expanded && (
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
          )}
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
          {expanded && (
            <div className="pc-note">
              {showcase && <b>{time(data.live.time)} 采样快照 · 非实时</b>}机箱及散热布局示意 ·
              转速按比例演示
            </div>
          )}
          {expanded && <div className="pc-hint">拖动旋转 · 滚轮缩放 · 双击复位</div>}
        </>
      )}
      {fallback && (
        <div className="scene-fallback" role="status">
          三维视图不可用 · {sceneTitle(spec)}二维示意
          {showcase ? ' · 非实时快照' : ''}
        </div>
      )}
      <div className="vitals">
        {stats.map((k) => {
          const m = metrics[k],
            reading = readingFor(k)
          return (
            <button
              key={k}
              disabled={expanded}
              onClick={() => detail(k)}
              aria-label={m.title + '，' + (reading == null ? '未采集' : value(k, reading) + m.unit)}
            >
              <span>
                <m.Icon size={16} />
                {k === 'ram' && spec.unified ? '统一内存' : m.title}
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
