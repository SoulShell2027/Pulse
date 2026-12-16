import * as T from 'three'
import { intensity } from './edition'
import { createArtwork } from './artwork'
import type { Enclosure } from './pcCase'

export interface Signal {
  load: number
  heat: number
  fan: number
  frozen: boolean
  cpuTemp?: number
  caseFan?: number
  enclosure?: Enclosure
  inspection?: 'tower' | 'board' | 'card'
}

export type Frame = Signal & { t: number; dt: number; beat: number; reduced: boolean }

export interface Artwork {
  subject: T.Group
  // Width and height of the subject in world units, including breathing room.
  bounds: [number, number]
  update: (frame: Frame) => void
  dispose?: () => void
}

const clamp = T.MathUtils.clamp

export function mountScene(
  canvas: HTMLCanvasElement,
  signal: Signal,
  failed: () => void,
  build: typeof createArtwork = createArtwork,
) {
  const context = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'low-power',
  })
  if (!context) {
    failed()
    return
  }
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  renderer.setClearColor(0x000000, 0)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(26, 1, 0.05, 100)
  const art = build(scene, renderer)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let raf = 0,
    last = 0,
    alive = true,
    visible = false,
    dirty = true
  let t = 0,
    load = signal.load,
    heat = signal.heat,
    fan = signal.fan,
    beat = 0
  let pitch = 0,
    yaw = 0,
    aimX = 0,
    aimY = 0,
    hoverX = 0,
    hoverY = 0
  let drag: { id: number; x: number; y: number; a: number; b: number } | undefined
  function request() {
    if (alive && visible && !document.hidden && !raf) raf = requestAnimationFrame(render)
  }
  function invalidate() {
    dirty = true
    request()
  }
  function render(now: number) {
    raf = 0
    if (!alive || !visible || document.hidden) return
    const still = motion.matches || signal.frozen
    // Slow scenes use at most 30 fps, while direct manipulation tracks the pointer.
    const elapsed = now - last
    if (!dirty && elapsed < (drag ? 14 : 31)) {
      request()
      return
    }
    const dt = Math.min(0.065, elapsed / 1000)
    last = now
    dirty = false
    const follow = still ? 1 : 1 - Math.exp(-dt * (drag ? 23 : 6.5))
    yaw += (aimX + (still ? 0 : hoverX) - yaw) * follow
    pitch += (aimY + (still ? 0 : hoverY) - pitch) * follow
    const approach = still ? 1 : 1 - Math.exp(-dt * 1.9)
    load += (signal.load - load) * approach
    heat += (signal.heat - heat) * approach
    fan = signal.fan === 0 ? 0 : fan + (signal.fan - fan) * approach
    if (!still) {
      t += dt * intensity
      beat += dt * intensity * (0.68 + load * 1.45)
    }
    art.subject.rotation.set(pitch, yaw, 0, 'YXZ')
    art.update({
      ...signal,
      t,
      dt: still ? 0 : dt,
      beat,
      load,
      heat,
      fan,
      frozen: signal.frozen,
      reduced: motion.matches,
    })
    renderer.render(scene, camera)
    if (!still) request()
  }
  const resize = new ResizeObserver(() => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    // Cap fill rate on 4K displays and phones with high device pixel ratios.
    const dpr = Math.min(
      Math.max(signal.enclosure ? 1.52 : 1, devicePixelRatio),
      2,
      Math.sqrt(2300000 / (w * h)),
    )
    renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false)
    camera.aspect = w / h
    const [aw, ah] = art.bounds
    const verticalFit = Math.max(ah, aw / camera.aspect)
    camera.position.z = verticalFit / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)))
    camera.updateProjectionMatrix()
    invalidate()
  })
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    invalidate()
  })
  function start(e: PointerEvent) {
    if (e.button !== 0 || drag) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, a: yaw, b: pitch }
    hoverX = hoverY = 0
    invalidate()
  }
  function move(e: PointerEvent) {
    if (drag && e.pointerId === drag.id) {
      aimX = drag.a + ((e.clientX - drag.x) * 5) / canvas.clientWidth
      aimY = clamp(drag.b + ((e.clientY - drag.y) * 2.4) / canvas.clientHeight, -1.24, 1.24)
    } else if (!drag && e.pointerType === 'mouse') {
      const box = canvas.getBoundingClientRect()
      const drift = signal.enclosure ? 0.22 : 1
      hoverX = ((e.clientX - box.x) / box.width - 0.5) * 0.42 * drift
      hoverY = ((e.clientY - box.y) / box.height - 0.5) * 0.24 * drift
    }
    invalidate()
  }
  function release() {
    drag = undefined
    hoverX = hoverY = 0
    invalidate()
  }
  function reset() {
    // Return along the shortest arc after multiple turns.
    yaw %= Math.PI * 2
    if (Math.abs(yaw) > Math.PI) yaw -= Math.sign(yaw) * Math.PI * 2
    aimX = aimY = 0
    release()
  }
  function key(e: KeyboardEvent) {
    switch (e.key) {
      case 'ArrowLeft':
        aimX -= 0.25
        break
      case 'ArrowRight':
        aimX += 0.25
        break
      case 'ArrowUp':
        aimY = clamp(aimY - 0.18, -1.24, 1.24)
        break
      case 'ArrowDown':
        aimY = clamp(aimY + 0.18, -1.24, 1.24)
        break
      case 'Home':
        reset()
        break
      default:
        return
    }
    e.preventDefault()
    invalidate()
  }
  function lost() {
    alive = false
    failed()
  }
  resize.observe(canvas)
  observer.observe(canvas)
  canvas.addEventListener('pointerdown', start)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('lostpointercapture', release)
  canvas.addEventListener('pointerleave', release)
  canvas.addEventListener('dblclick', reset)
  canvas.addEventListener('keydown', key)
  canvas.addEventListener('webglcontextlost', lost)
  motion.addEventListener('change', invalidate)
  document.addEventListener('visibilitychange', invalidate)
  return {
    reset,
    update: (next: Signal) => {
      signal = next
      invalidate()
    },
    dispose() {
      alive = false
      cancelAnimationFrame(raf)
      observer.disconnect()
      resize.disconnect()
      canvas.removeEventListener('pointerdown', start)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('lostpointercapture', release)
      canvas.removeEventListener('pointerleave', release)
      canvas.removeEventListener('dblclick', reset)
      canvas.removeEventListener('keydown', key)
      canvas.removeEventListener('webglcontextlost', lost)
      motion.removeEventListener('change', invalidate)
      document.removeEventListener('visibilitychange', invalidate)
      const materials = new Set<T.Material>(),
        geometries = new Set<T.BufferGeometry>()
      scene.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line) {
          geometries.add(o.geometry)
          for (const mat of Array.isArray(o.material) ? o.material : [o.material]) materials.add(mat)
        }
        if (o instanceof T.InstancedMesh) o.dispose()
      })
      geometries.forEach((g) => g.dispose())
      const maps = new Set<T.Texture>()
      materials.forEach((m) => {
        for (const value of Object.values(m)) if (value instanceof T.Texture) maps.add(value)
        m.dispose()
      })
      maps.forEach((tex) => tex.dispose())
      art.dispose?.()
      renderer.dispose()
      if (!context.isContextLost()) renderer.forceContextLoss()
    },
  }
}
