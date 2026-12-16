import * as T from 'three'
import { studio } from './card'
import type { Artwork } from './engine'
import { createPCBoard } from './pcBoard'
import { createPCGPU } from './pcGPU'
import { housing, type Enclosure } from './pcCase'
import { createPCCooling } from './pcCooling'

export type Rig = { board: string; cpu: string; modules: number; drives: number; gpu?: string }

function buildShell(variant: Enclosure) {
  const group = new T.Group()
  const casing = new T.Group()
  group.add(casing)
  const { neon, glass } = housing(casing, variant)
  const cool = createPCCooling(group, variant === 'porcelain', variant === 'frame')
  return { group, casing, neon, glass, cool }
}

function floorShadow() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 63)
  fade.addColorStop(0, '#000e')
  fade.addColorStop(0.51, '#000a')
  fade.addColorStop(1, '#0000')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 128, 128)
  const floor = new T.Mesh(
    new T.PlaneGeometry(7.1, 4.4),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  )
  floor.position.y = -2.56
  floor.rotation.x = -Math.PI / 2
  return floor
}

export function createTower(scene: T.Scene, renderer: T.WebGLRenderer, rig: Rig): Artwork {
  const env = studio(renderer)
  scene.environment = env.texture
  scene.environmentIntensity = 0.65
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.03
  const subject = new T.Group(),
    body = new T.Group()
  scene.add(subject)
  subject.add(body)
  body.add(floorShadow())
  const board = createPCBoard(body, rig)
  const card = rig.gpu ? createPCGPU(body, rig.gpu) : undefined
  const shells = new Map<Enclosure, ReturnType<typeof buildShell>>()
  function light(color: number, strength: number, x: number, y: number, z: number) {
    const key = new T.DirectionalLight(color, strength)
    key.position.set(x, y, z)
    scene.add(key)
    return key
  }
  // Bake the key's depth map once per shell. Its camera stays in case space
  // through inspection and drag, so rotating blades don't trigger a shadow pass.
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const key = new T.DirectionalLight(0xfff5e8, 2.62)
  key.position.set(2.3, 5.4, 8)
  key.castShadow = true
  const shadow = key.shadow
  shadow.mapSize.set(1024, 1024)
  shadow.radius = 4.5
  shadow.bias = -0.00018
  shadow.normalBias = 0.008
  shadow.autoUpdate = false
  body.add(key, key.target)
  const lamp = new T.PointLight(0x6ffce4, 0.5, 4)
  lamp.position.set(1.68, 0.62, 0.13)
  body.add(lamp)
  light(0xa9d6ff, 0.55, -4, 2, 3)
  light(0xffb887, 0.76, 4, 1, -3)
  const rim = light(0x68ffe7, 1.66, -3, 4, -3)
  scene.add(new T.HemisphereLight(0xd9eeff, 0x928582, 0.37))
  let look: Enclosure | undefined,
    scale = 1,
    pitch = 0.14,
    yaw = -0.64
  const center = new T.Vector3()
  return {
    subject,
    bounds: [6.55, 6.36],
    update(f) {
      const next = f.enclosure ?? 'graphite'
      if (look !== next) {
        if (look) shells.get(look)!.group.visible = false
        if (!shells.has(next)) {
          const shell = buildShell(next)
          shells.set(next, shell)
          body.add(shell.group)
        }
        shells.get(next)!.group.visible = true
        body.traverseVisible((mesh) => {
          if (
            mesh instanceof T.Mesh &&
            mesh.material instanceof T.MeshStandardMaterial &&
            !mesh.material.transparent
          ) {
            mesh.receiveShadow = true
            mesh.castShadow = !(
              mesh instanceof T.InstancedMesh && mesh.instanceMatrix.usage === T.DynamicDrawUsage
            )
          }
        })
        shadow.needsUpdate = true
        look = next
      }
      const shell = shells.get(next)!
      const exposed = f.view === 'xray'
      if (shell.casing.visible === exposed) {
        shell.casing.visible = !exposed
        shadow.needsUpdate = true
      }
      const close = f.inspection === 'board',
        low = f.inspection === 'card'
      const a = f.dt === 0 ? 1 : 1 - Math.exp(-f.dt * 6.6)
      scale += ((close ? 1.85 : low ? 1.56 : exposed ? 1.09 : 1) - scale) * a
      pitch += ((close ? 0.035 : low ? -0.36 : 0.14) - pitch) * a
      yaw += ((close ? -0.07 : low ? -0.18 : exposed ? -0.22 : -0.64) - yaw) * a
      center.x += ((close ? -0.54 : low ? -0.36 : 0) - center.x) * a
      center.y += ((close ? 0.94 : low ? -0.035 : 0) - center.y) * a
      body.rotation.set(pitch, yaw + Math.sin(f.t * 0.29) * 0.022, 0, 'YXZ')
      body.scale.setScalar(scale)
      body.position.copy(center).applyEuler(body.rotation).multiplyScalar(-scale)
      key.updateWorldMatrix(true, false)
      key.target.updateWorldMatrix(false, false)
      const cam = shadow.camera
      cam.up.set(0, 1, 0).transformDirection(body.matrixWorld)
      cam.top = cam.right = 3.8 * scale
      cam.bottom = cam.left = -cam.top
      cam.near = 4 * scale
      cam.far = 15 * scale
      cam.updateProjectionMatrix()
      if (!shadow.needsUpdate) shadow.updateMatrices(key)
      if (shell.glass) shell.glass.visible = !(close || low)
      const pulse = f.flow ? Math.sqrt(f.load) * (0.5 + 0.5 * Math.sin(f.beat * 1.4)) : 0
      shell.neon.color.setHex(next === 'frame' ? 0xffb571 : 0x75ffeb).multiplyScalar(0.78 + pulse * 0.28)
      rim.intensity = 1.06 + pulse * 0.94 + (f.view === 'life' ? f.load * 0.52 : 0)
      lamp.intensity = (next === 'frame' ? 0.14 + pulse * 0.37 : 0.6 + pulse * 0.89) * scale * scale
      lamp.distance = 4 * scale
      board(f.cpuTemp)
      card?.(f.dt, f.fan, f.heat)
      shell.cool(f.dt, f.caseFan ?? 0, f.heat)
    },
    dispose: () => {
      shadow.dispose()
      env.dispose()
    },
  }
}
