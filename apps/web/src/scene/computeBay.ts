import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { studio } from './card'
import type { Artwork, Frame } from './engine'
import type { SceneSpec } from './scenePlan'
import { showCover } from './sceneViews'

type Part = 'cpu' | 'gpu' | 'io' | 'memory'
type Pose = [x: number, y: number, z: number, zoom: number, pitch: number, yaw: number]
type Position = [x: number, y: number, z: number, angle?: number]
type Status = (f: Frame) => number | undefined

const mint = 0x56ffda
const amber = 0xffb06a
const blue = 0x65cfff
const lilac = 0xb4a0ff
const tau = Math.PI * 2
const smooth = (dt: number) => (dt ? 1 - Math.exp(-dt * 6.8) : 1)

function activity(part: Part, f: Frame) {
  const a = f.activity
  if (part === 'io') {
    if (a?.disk == null && a?.network == null) return
    return Math.max(a?.disk ?? 0, a?.network ?? 0)
  }
  return a?.[part]
}

// Static details use shared geometry and instancing. The engine disposes of
// materials, buffers and maps by traversing the scene when switching views.
function workshop() {
  const cube = new T.BoxGeometry()
  const metal = (color: number, roughness = 0.38, metalness = 0.72) =>
    new T.MeshStandardMaterial({ color, roughness, metalness })
  const light = (color: number) => new T.MeshBasicMaterial({ color, toneMapped: false })
  const dark = metal(0x132129)
  const black = metal(0x040911, 0.62, 0.22)
  const steel = metal(0x78909c)
  const titanium = metal(0x465e6d)
  const silver = metal(0xb7cad2, 0.24)
  const copper = metal(0xde9253, 0.29)
  const pcb = metal(0x083830, 0.4, 0.27)
  const insulators = metal(0x101624, 0.5, 0.32)
  const ticks: ((f: Frame) => void)[] = []

  function mesh(
    parent: T.Group,
    geometry: T.BufferGeometry,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
  ) {
    const object = new T.Mesh(geometry, mat)
    object.position.set(x, y, z)
    parent.add(object)
    return object
  }

  function box(
    parent: T.Group,
    mat: T.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    bevel = 0,
  ) {
    const g = bevel ? new RoundedBoxGeometry(w, h, d, 2, bevel) : cube
    const object = mesh(parent, g, mat, x, y, z)
    if (!bevel) object.scale.set(w, h, d)
    return object
  }

  function repeated(
    parent: T.Group,
    mat: T.Material,
    w: number,
    h: number,
    d: number,
    count: number,
    position: (i: number) => Position,
  ) {
    const objects = new T.InstancedMesh(cube, mat, count)
    const basis = new T.Matrix4()
    const size = new T.Vector3(w, h, d)
    for (let i = 0; i < count; i++) {
      const [x, y, z, angle] = position(i)
      objects.setMatrixAt(
        i,
        basis
          .makeRotationY(angle ?? 0)
          .scale(size)
          .setPosition(x, y, z),
      )
    }
    parent.add(objects)
    return objects
  }

  function ring(parent: T.Group, mat: T.Material, r: number, wire: number, y: number) {
    const object = mesh(parent, new T.TorusGeometry(r, wire, 8, 96), mat, 0, y, 0)
    object.rotation.x = -Math.PI / 2
    return object
  }

  function label(parent: T.Group, text: string, w: number, h: number, x: number, y: number, z: number) {
    const canvas = document.createElement('canvas')
    canvas.height = 80
    canvas.width = Math.ceil((w / h) * 80)
    const ctx = canvas.getContext('2d')!
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = 'bold 58px ui-monospace, monospace'
    ctx.fillStyle = '#ddf8f9'
    ctx.fillText(text, canvas.width / 2, 42, canvas.width - 4)
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    return mesh(
      parent,
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map, alphaTest: 0.35, toneMapped: false }),
      x,
      y,
      z,
    )
  }

  function indicator(tint: number, source: Status) {
    const off = new T.Color(0x223039)
    const base = new T.Color(tint)
    const mat = light(tint)
    ticks.push((f) => {
      const level = source(f)
      if (level == null) mat.color.copy(off)
      else {
        const pulse = 0.5 + Math.sin(f.beat * 1.6) * 0.5
        mat.color.copy(base).multiplyScalar(0.18 + level * (0.66 + pulse * 0.68))
      }
    })
    return mat
  }
  return {
    metal,
    light,
    dark,
    black,
    steel,
    titanium,
    silver,
    copper,
    pcb,
    insulators,
    mesh,
    box,
    repeated,
    ring,
    label,
    indicator,
    ticks,
  }
}

type Workshop = ReturnType<typeof workshop>

// Depth-tested optical fibres outside each tier. Both the motion and the light
// turn off when that tier stops reporting activity, including a real zero.
function fibres(parent: T.Group, tint: number, source: Status, k: Workshop) {
  const positions: number[] = []
  const phase: number[] = []
  const strands = 11
  const segments = 108
  for (const side of [-1, 1]) {
    for (let strand = 0; strand < strands; strand++) {
      for (let i = 0; i <= segments; i++) {
        const u = i / segments,
          v = strand / (strands - 1)
        const turn = side * (0.18 + u * 2.5 + v * 0.13)
        const r = 1.8 + 0.12 * Math.sin(u * Math.PI) + 0.09 * v
        positions.push(r * Math.sin(turn), u * 0.77 + v * 0.12 - 0.04, r * Math.cos(turn))
        phase.push(u + v * 0.09)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('along', new T.Float32BufferAttribute(phase, 1))
  const uniforms = {
    tick: { value: 0 },
    level: { value: 0 },
    tint: { value: new T.Color(tint) },
    size: { value: 1 },
  }
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      uniform float tick, level, size;
      attribute float along;
      varying float glow;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.);
        float x = fract(1.5 * along - tick);
        glow = (.08 + pow(x, 10.)) * (.45 + .55 * level);
        gl_PointSize = clamp((.012 + .017 * glow) * size / -p.z, 1., 8.);
        gl_Position = projectionMatrix * p;
      }
    `,
    fragmentShader: `
      varying float glow;
      uniform vec3 tint;
      void main() {
        vec2 p = 2. * gl_PointCoord - 1.;
        gl_FragColor = vec4(tint, max(0., 1. - dot(p, p)) * glow);
      }
    `,
  })
  const lights = new T.Points(geometry, material)
  lights.onBeforeRender = (r, _, c) => {
    uniforms.size.value = r.domElement.height * c.projectionMatrix.elements[5] * 0.5
  }
  k.ticks.push((f) => {
    const value = source(f) ?? 0
    lights.visible = f.flow && value > 0
    uniforms.level.value = value
    if (lights.visible) uniforms.tick.value += f.dt * (0.23 + value * 0.76)
  })
  parent.add(lights)
}

// In a guest we only know about resources, not the host's physical enclosure.
// The grooved rings are utilization scales. They never encode DIMM or core counts.
function capsule(parent: T.Group, spec: SceneSpec, k: Workshop) {
  const { box, ring, mesh, label, indicator, repeated, steel, black, dark, silver, titanium } = k
  const enclosed = spec.kind === 'virtual'
  const tiers: [Part, string, number][] = [
    ['cpu', 'CPU', mint],
    ['memory', 'MEM', lilac],
    ['io', 'I/O', amber],
  ]
  if (spec.gpus.length) tiers.splice(1, 0, ['gpu', 'GPU', blue])
  const height = tiers.length * 1.1
  const wafer = new T.CylinderGeometry(1.65, 1.68, 0.115, 96)
  const glass = new T.MeshPhysicalMaterial({
    color: 0x7ddce7,
    transparent: true,
    opacity: 0.14,
    metalness: 0.45,
    roughness: 0.18,
    clearcoat: 0.8,
    side: T.DoubleSide,
    depthWrite: false,
  })
  const luminous = k.light(0x39827f)
  const inner = new T.CylinderGeometry(0.46, 0.46, 0.84, 40)
  const poses: Record<string, Pose> = { all: [0, 0, 0, 1, 0.31, -0.29] }
  const layers = tiers.map(([part, caption, tint], i) => {
    const group = new T.Group()
    const y = (0.5 * (tiers.length - 1) - i) * 1.1
    parent.add(group)
    const source: Status = (frame) => activity(part, frame)
    const rim = indicator(tint, source)
    const ink = new T.Color(tint)
    const inactive = new T.Color(0x20323f)
    const glow = k.light(tint)
    mesh(group, wafer, dark, 0, 0, 0)
    ring(group, steel, 1.66, 0.035, 0)
    ring(group, rim, 1.67, 0.015, 0.035)
    ring(group, titanium, 1.4, 0.03, 0.075)
    ring(group, silver, 0.78, 0.04, 0.08)
    ring(group, rim, 0.68, 0.025, 0.08)
    const polar = (idx: number, n: number, r: number, h: number): Position => {
      const a = (idx * tau) / n
      return [r * Math.sin(a), h, r * Math.cos(a), a]
    }
    const meter = repeated(group, k.light(0xffffff), 0.048, 0.025, 0.24, 100, (n) =>
      polar(n, 100, 1.185, 0.075),
    )
    repeated(group, steel, 0.027, 0.034, 0.075, 100, (n) => polar(n, 100, 1.5, 0.078))
    mesh(group, inner, glass, 0, 0.49, 0)
    ring(group, rim, 0.46, 0.018, 0.24)
    ring(group, titanium, 0.5, 0.04, 0.34)
    mesh(group, new T.OctahedronGeometry(0.35, 1), glow, 0, 0.53, 0)
    // Distinct smoked windows and inset engraved badges keep the foreground readable.
    box(group, black, 0.89, 0.305, 0.12, 0, 0.02, 1.67, 0.052)
    box(group, rim, 0.06, 0.123, 0.015, -0.32, 0.02, 1.74, 0.007)
    label(group, caption, 0.55, 0.185, 0.055, 0.018, 1.735)
    fibres(group, tint, source, k)
    let lit = -2
    k.ticks.push((frame) => {
      const a = source(frame)
      const count = a == null ? -1 : Math.round(a * 100)
      if (lit !== count) {
        lit = count
        for (let j = 0; j < 100; j++) meter.setColorAt(j, j < count ? ink : inactive)
        meter.instanceColor!.needsUpdate = true
      }
      const pulse = 0.5 + Math.sin(frame.beat * 1.35 + i * 0.84) * 0.5
      glow.color.copy(ink).multiplyScalar(a == null ? 0.02 : 0.14 + a * (0.74 + pulse * 0.7))
    })
    poses[part] = [0, y + 0.19, 0, 1.46, 0.62, -0.12]
    group.position.y = y
    return { group, y, part }
  })
  const cage = new T.Group()
  if (enclosed) {
    parent.add(cage)
    for (const side of [-1, 1]) {
      const y = side * (height * 0.5 + 0.18)
      ring(cage, titanium, 1.85, 0.083, y)
      ring(cage, silver, 1.85, 0.024, y + side * 0.068)
      ring(cage, luminous, 1.85, 0.028, y - side * 0.104)
      for (let i = 0; i < 2; i++) {
        const rotation = (side < 0 ? Math.PI : 0) + (i === 1 ? Math.PI / 2 : 0) + 0.35
        const shield = new T.CylinderGeometry(2.045, 2.045, height + 0.16, 48, 1, true, rotation, 0.76)
        mesh(cage, shield, glass, 0, 0, 0)
      }
      const radial = side * 1.96
      box(cage, titanium, 0.115, height + 0.34, 0.25, radial, 0, 0, 0.037)
      box(cage, silver, 0.118, height + 0.34, 0.03, radial, 0, 0.115)
      box(cage, luminous, 0.02, height, 0.26, radial, 0, 0)
    }
  }
  return (f: Frame) => {
    const target = poses[f.part ?? 'all'] ?? poses.all
    const group = layers.find((l) => l.part === f.part)
    const rate = smooth(f.dt)
    const exploded = f.view === 'xray' && !group
    cage.visible = !exploded
    // Open the end rings along the posts to clear the inspected tier.
    cage.scale.y += ((group ? 2.45 : 1) - cage.scale.y) * rate
    for (const layer of layers) {
      const offset = group
        ? Math.sign(layer.y - group.y) * 1.55
        : exploded
          ? layer.y * 0.36
          : f.view === 'physical'
            ? -layer.y * 0.12
            : 0
      layer.group.position.y += (layer.y + offset - layer.group.position.y) * rate
    }
    return exploded ? ([0, 0, 0, 0.91, 0.51, -0.64] as Pose) : target
  }
}

// Open rack chassis. Rails, heatsink and bays illustrate their function;
// only GPU modules represent individually enumerated physical devices.
function rack(parent: T.Group, spec: SceneSpec, k: Workshop) {
  const {
    box,
    mesh,
    label,
    indicator,
    repeated,
    steel,
    black,
    dark,
    silver,
    titanium,
    copper,
    pcb,
    insulators,
  } = k
  const cpu = indicator(mint, (f) => f.activity?.cpu)
  const mem = indicator(lilac, (f) => f.activity?.memory)
  const disk = indicator(amber, (f) => f.activity?.disk)
  const network = indicator(mint, (f) => f.activity?.network)
  const gpuCount = spec.gpus.length
  const space = gpuCount ? Math.min(3.48, 2 + gpuCount * 0.35) : 0
  const cx = -space / 2
  const side = 1.03 + (3.48 - space) * 0.25
  const lid = new T.Group()
  parent.add(lid)
  box(lid, titanium, 6.58, 0.093, 4.12, 0, 0.859, -0.22, 0.036)
  repeated(lid, dark, 0.036, 0.012, 1.16, 74, (i) => [(i - 36.5) * 0.08, 0.907, -1.32])
  for (const x of [-1.38, 1.38]) box(lid, steel, 1.73, 0.021, 0.126, x, 0.911, 0.63, 0.01)
  // Machined folds, slides, rack ears and counterbored fasteners.
  box(parent, titanium, 6.64, 0.14, 4.6, 0, -0.9, 0, 0.044)
  box(parent, pcb, 6.33, 0.075, 3.71, 0, -0.79, -0.28)
  const bolt = new T.CylinderGeometry(0.057, 0.057, 0.064, 12)
  for (const direction of [-1, 1]) {
    const x = 3.245 * direction
    box(parent, steel, 0.128, 1.77, 4.56, x, -0.075, 0, 0.025)
    box(parent, silver, 0.098, 0.04, 4.39, x, 0.785, 0)
    box(parent, titanium, 0.061, 0.455, 4.175, x + direction * 0.079, 0, 0, 0.025)
    box(parent, black, 0.06, 0.092, 3.96, x + direction * 0.09, 0, 0)
    box(parent, steel, 0.39, 1.78, 0.16, 3.44 * direction, -0.075, 2.18, 0.048)
    box(parent, black, 0.205, 1.0, 0.195, 3.43 * direction, -0.075, 2.51, 0.08)
    for (const sign of [-1, 1]) {
      box(parent, titanium, 0.2, 0.21, 0.39, 3.43 * direction, -0.075 + sign * 0.428, 2.37, 0.05)
      const b = mesh(parent, bolt, black, 3.44 * direction, -0.075 + sign * 0.724, 2.284)
      b.rotation.x = Math.PI / 2
      box(parent, steel, 0.064, 0.008, 0.02, 3.44 * direction, b.position.y, 2.311).rotation.z =
        sign * 0.64
    }
  }
  // The backplane and air guide sit low to keep the exposed board readable.
  box(parent, titanium, 6.36, 1.34, 0.11, 0, -0.19, -2.24)
  repeated(parent, black, 0.035, 0.93, 0.03, 87, (i) => [(i - 43) * 0.07, -0.12, -2.304])
  box(parent, black, 6.38, 1.66, 0.44, 0, 0, 1.991, 0.035)
  box(parent, silver, 6.38, 0.04, 0.42, 0, 0.825, 1.991)
  box(parent, titanium, 6.38, 0.065, 0.36, 0, -0.8, 2.12)
  // Recessed storage caddies with satin pulls and vent slots.
  const slot = (i: number): Position => [
    (Math.floor(i / 3) % 4) * 1.19 - 2.49,
    (1 - (i % 3)) * 0.502,
    2.228,
  ]
  repeated(parent, titanium, 1.12, 0.44, 0.14, 12, slot)
  repeated(parent, insulators, 1.0, 0.329, 0.021, 12, (i) => {
    const [x, y] = slot(i)
    return [x, y, 2.302]
  })
  repeated(parent, steel, 0.65, 0.136, 0.06, 12, (i) => {
    const [x, y] = slot(i)
    return [x - 0.105, y - 0.055, 2.336]
  })
  repeated(parent, disk, 0.09, 0.038, 0.03, 12, (i) => {
    const [x, y] = slot(i)
    return [x + 0.36, y + 0.067, 2.31]
  })
  repeated(parent, black, 0.038, 0.084, 0.012, 120, (i) => {
    const [x, y] = slot(Math.floor(i / 10))
    return [x - 0.35 + (i % 10) * 0.055, y - 0.055, 2.37]
  })
  box(parent, dark, 1.4, 1.435, 0.106, 2.35, 0, 2.244, 0.038)
  box(parent, black, 1.15, 0.48, 0.045, 2.35, 0.36, 2.297, 0.014)
  label(parent, 'PULSE', 0.84, 0.225, 2.35, 0.36, 2.325)
  repeated(parent, black, 0.03, 0.35, 0.025, 23, (i) => [1.79 + i * 0.05, -0.41, 2.302])
  box(parent, network, 1.08, 0.025, 0.015, 2.35, -0.065, 2.3)

  // Vertical air channels and the retention bridge above the CPU cold plate.
  const cz = -0.51
  box(parent, black, 1.49, 0.344, 1.97, cx, -0.598, cz, 0.05)
  box(parent, copper, 1.47, 0.139, 1.9, cx, -0.361, cz, 0.038)
  box(parent, dark, 1.33, 0.988, 1.76, cx, 0.132, cz)
  repeated(parent, steel, 0.028, 1.005, 1.83, 25, (i) => [cx - 0.684 + 0.057 * i, 0.17, cz])
  for (const sign of [-1, 1]) {
    box(parent, silver, 1.57, 0.072, 0.084, cx, 0.692, cz + sign * 0.81, 0.023)
    box(parent, cpu, 0.033, 0.048, 1.805, cx + 0.69 * sign, 0.681, cz)
    const mx = cx + side * sign
    for (let n = 0; n < 4; n++) {
      const x = mx + (n - 1.5) * 0.142
      box(parent, black, 0.124, 0.272, 2.73, x, -0.629, cz)
      box(parent, pcb, 0.055, 0.984, 2.52, x, -0.035, cz)
      box(parent, insulators, 0.087, 0.727, 2.38, x, 0.068, cz)
      box(parent, n === 0 || n === 3 ? mem : titanium, 0.082, 0.064, 2.51, x, 0.459, cz)
      for (const end of [-1, 1]) box(parent, silver, 0.115, 0.211, 0.117, x, -0.361, cz + end * 1.295)
    }
  }
  box(parent, black, 1.03, 0.086, 0.48, cx, 0.692, cz, 0.041)
  label(parent, 'CPU', 0.62, 0.239, cx, 0.74, cz).rotation.x = -Math.PI / 2
  // Board contacts, regulator blocks, and a ribbon of data lanes.
  const width = 6.22 - space
  repeated(parent, insulators, 0.163, 0.186, 0.276, 11, (i) => [
    cx + width * (i / 11 - 0.46),
    -0.641,
    1.116,
  ])
  repeated(parent, copper, 0.022, 0.018, 0.29, 47, (i) => [cx + width * (i / 47 - 0.491), -0.743, 1.458])
  box(parent, network, width, 0.022, 0.019, cx, -0.619, 1.37)

  // Accelerator top edges remain visible together. The selected board lifts on
  // a service rail so its side becomes visible without hiding adjacent cards.
  const gx = 3.12 - space / 2
  const pitch = Math.min(0.78, space / Math.max(1, gpuCount))
  const cards = spec.gpus.map(({ name, index: id }, index) => {
    const card = new T.Group()
    parent.add(card)
    const x = gx + (index - (gpuCount - 1) * 0.5) * pitch
    const power = indicator(mint, (f) => f.activity?.gpus?.[index])
    card.position.set(x, 0, cz)
    card.scale.x = pitch / 0.68
    box(card, black, 0.61, 1.3, 3.05, 0, 0, 0, 0.04)
    box(card, pcb, 0.061, 0.36, 2.7, -0.18, -0.66, 0)
    box(card, copper, 0.048, 0.073, 2.28, -0.18, -0.83, 0)
    box(card, steel, 0.55, 0.078, 2.96, 0, 0.67, 0, 0.029)
    box(card, dark, 0.448, 0.042, 2.34, 0, 0.716, -0.11, 0.011)
    box(card, power, 0.028, 0.016, 2.17, 0.198, 0.74, -0.11)
    repeated(card, black, 0.037, 0.949, 0.04, 11, (i) => [-0.246 + i * 0.049, 0, 1.526])
    repeated(card, steel, 0.3, 0.046, 0.043, 18, (i) => [0, 0.746, -1.13 + 0.074 * i])
    box(card, power, 0.354, 0.075, 0.23, 0, 0.72, 1.254, 0.02)
    label(card, 'G' + id, 0.35, 0.196, 0, 0.752, 0.77).rotation.x = -Math.PI / 2
    box(card, titanium, 0.042, 1.19, 2.88, 0.314, 0, 0, 0.019)
    box(card, black, 0.054, 0.865, 2.536, 0.315, -0.031, 0)
    box(card, power, 0.028, 0.032, 2.37, 0.341, 0.46, 0)
    label(card, name.replace(/^NVIDIA (GeForce )?/i, ''), 2.28, 0.18, 0.348, 0.054, 0).rotation.y =
      Math.PI / 2
    repeated(card, steel, 0.018, 0.083, 0.046, 32, (i) => [0.35, -0.281, -1.099 + i * 0.071])
    return card
  })
  const views: Record<string, Pose> = {
    all: [0, 0, 0, 1, 0.6, -0.43],
    cpu: [cx, 0.29, cz, 1.93, 1.06, -0.2],
    memory: [cx - side, 0.18, cz, 1.88, 0.96, 0.26],
    gpu: [gx, 0.56, cz, 1.43, 1.14, -0.13],
    io: [0, -0.03, 2.15, 1.14, 0.025, 0.05],
  }
  return (f: Frame): Pose => {
    const part = f.part ?? 'all'
    lid.visible = showCover(f.view, part)
    const exposed = f.view === 'xray' && part === 'all'
    const selected = part.startsWith('gpu:') ? Number(part.slice(4)) : -1
    cards.forEach((card, index) => {
      const rise = index === selected ? 1.89 : part === 'gpu' || exposed ? 0.456 : 0
      card.position.y += (rise - card.position.y) * smooth(f.dt)
    })
    return cards[selected]
      ? [cards[selected].position.x, 1.89, cz, 1.99, 0.236, -1.253]
      : exposed
        ? [0, 0.15, 0, 1.03, 1.02, -0.21]
        : lid.visible
          ? [0, 0, 0, 1, 0.33, -0.45]
          : (views[part] ?? views.all)
  }
}

export function createComputeBay(scene: T.Scene, renderer: T.WebGLRenderer, spec: SceneSpec): Artwork {
  const env = studio(renderer)
  scene.environment = env.texture
  scene.environmentIntensity = 0.78
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.09
  const subject = new T.Group(),
    body = new T.Group()
  scene.add(subject)
  subject.add(body)
  scene.add(new T.HemisphereLight(0xe2f9ff, 0x405876, 0.86))
  function lamp(tint: number, strength: number, x: number, y: number, z: number) {
    const light = new T.DirectionalLight(tint, strength)
    light.position.set(x, y, z)
    scene.add(light)
  }
  lamp(0xd9efff, 2.75, 3, 6, 4)
  lamp(0xffbf87, 1.28, -5, 2, 2)
  lamp(0x5affdd, 1.68, -2, 3, -5)
  const k = workshop()
  const server = spec.kind === 'rack'
  const target = server ? rack(body, spec, k) : capsule(body, spec, k)
  const center = new T.Vector3()
  let zoom = 1,
    pitch = 0,
    yaw = 0,
    initial = true
  return {
    subject,
    bounds: server ? [9.5, 6.3] : [5.54, spec.gpus.length ? 6.48 : 5.48],
    update(f) {
      const [x, y, z, s, p, a] = target(f)
      const rate = initial ? 1 : smooth(f.dt)
      initial = false
      center.x += (x - center.x) * rate
      center.y += (y - center.y) * rate
      center.z += (z - center.z) * rate
      zoom += (s - zoom) * rate
      pitch += (p - pitch) * rate
      yaw += (a - yaw) * rate
      body.rotation.set(pitch, yaw, 0, 'YXZ')
      body.scale.setScalar(zoom)
      body.position.copy(center).applyEuler(body.rotation).multiplyScalar(-zoom)
      for (const tick of k.ticks) tick(f)
    },
    dispose: () => env.dispose(),
  }
}
