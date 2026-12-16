import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { studio } from './card'
import type { Artwork, Frame } from './engine'
import { field } from './light'
import type { SceneSpec } from './scenePlan'
import { chipInscription } from './inscriptions'
import { showCover } from './sceneViews'

// Exploded functional schematic. Only reported core counts are drawn as individual dies.
type Region = 'cpu' | 'gpu' | 'memory' | 'ane'
type Circuit = 'p' | 'e' | Region
type Zone = [x: number, y: number, width: number, height: number]
const tint = { p: 0x42eac9, e: 0x6ac7ed, cpu: 0x56dfd4, gpu: 0x42ecd1, memory: 0xffae83, ane: 0xffc875 }
type Point = [number, number, number]

function metal(color: number, roughness = 0.34, metalness = 0.76) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}

function tile(parent: T.Group, size: Point, position: Point, radius: number, material: T.Material) {
  const mesh = new T.Mesh(new RoundedBoxGeometry(...size, 2, radius), material)
  mesh.position.set(...position)
  parent.add(mesh)
}

function repeats(parent: T.Group, geo: T.BufferGeometry, material: T.Material, places: Point[]) {
  const bank = new T.InstancedMesh(geo, material, places.length)
  const matrix = new T.Matrix4()
  places.forEach((p, i) => bank.setMatrixAt(i, matrix.makeTranslation(...p)))
  parent.add(bank)
}

// Metal film and die markings live on the physical faces, including during inspection.
function ink(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  paint(g)
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false })
}

function mark(
  parent: T.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  material: T.Material,
) {
  const plane = new T.Mesh(new T.PlaneGeometry(w, h), material)
  plane.position.set(x, y, z)
  parent.add(plane)
}

function lettering(title: string, subtitle: string) {
  return ink(512, 512, (g) => {
    const luster = g.createLinearGradient(85, 0, 396, 512)
    luster.addColorStop(0, '#9daeb6')
    luster.addColorStop(0.46, '#ffffff')
    luster.addColorStop(0.77, '#b7d2de')
    luster.addColorStop(1, '#ffffff')
    g.fillStyle = luster
    g.font = 'bold 247px Arial'
    g.fillText(title, 249, 232, 447)
    g.font = 'bold 49px Arial'
    g.fillText(subtitle, 256, 389, 410)
    for (let i = 0; i < 32; i++) {
      g.fillStyle = i === 0 ? '#6bfbea' : '#bfedfd62'
      g.fillRect(55 + i * 12.8, 59, 5, i % 4 === 0 ? 18 : 8)
    }
  })
}

function packageBase(body: T.Group) {
  const brass = metal(0xc1a269, 0.29)
  const graphite = metal(0x27343e)
  const frame = metal(0x8c9eab, 0.23)
  tile(body, [6.29, 4.61, 0.19], [0, 0, -0.2], 0.085, graphite)
  tile(body, [6.38, 4.7, 0.05], [0, 0, -0.096], 0.022, brass)
  tile(body, [6.4, 4.72, 0.13], [0, 0, -0.01], 0.059, metal(0x12413f, 0.53, 0.24))
  tile(body, [6.32, 4.64, 0.044], [0, 0, 0.057], 0.02, graphite)
  // Backside ball grid, interrupted by the central keep-out.
  const pins: Point[] = []
  for (let i = -20; i <= 20; i++)
    for (let j = -14; j <= 14; j++) {
      if (Math.abs(i) > 8 || Math.abs(j) > 6) pins.push([i * 0.146, j * 0.146, -0.305])
    }
  repeats(body, new T.SphereGeometry(0.042, 7, 5), brass, pins)
  const contacts: Point[] = [],
    caps: Point[] = []
  for (const side of [-1, 1]) {
    for (let j = -19; j <= 19; j++) {
      if (j % 5 === 0) continue
      contacts.push([side * 3, j * 0.112, 0.091])
      caps.push([side * 3, j * 0.112, 0.098])
    }
    for (let i = -13; i <= 13; i++) contacts.push([i * 0.206, side * 2.215, 0.077])
  }
  repeats(body, new T.BoxGeometry(0.18, 0.062, 0.04), brass, contacts)
  repeats(body, new T.BoxGeometry(0.1, 0.069, 0.052), graphite, caps)
  tile(body, [5.72, 3.07, 0.124], [0, 0.56, 0.14], 0.06, frame)
  tile(body, [5.63, 2.98, 0.065], [0, 0.56, 0.205], 0.032, metal(0x09151e))
  tile(body, [5.72, 1.1, 0.17], [0, -1.6, 0.165], 0.043, frame)
  const traces: Point[] = []
  for (let i = -45; i <= 45; i++) traces.push([i * 0.06, -1.004, 0.157])
  repeats(body, new T.BoxGeometry(0.021, 0.16, 0.039), brass, traces)
  const lanes: Point[] = []
  for (const side of [-1, 1]) {
    for (let j = 0; j < 35; j++) {
      const x = (j - 17) * 0.038
      lanes.push([x, 0.56 + side * 0.82, 0.25])
      lanes.push([x, 0.56 + side * 1.3, 0.25])
      if (j % 2 === 0) lanes.push([side * 0.81, 0.56 + x * 2, 0.25])
    }
  }
  repeats(body, new T.BoxGeometry(0.016, 0.101, 0.015), brass, lanes)
}

function titlePlate(body: T.Group, spec: SceneSpec) {
  const [title, subtitle] = chipInscription(spec.apple, spec.cpu)
  const rim = new T.MeshBasicMaterial({ color: 0x5df9dc })
  tile(body, [1.52, 1.57, 0.18], [0, 0.56, 0.334], 0.08, metal(0x657e89))
  tile(body, [1.487, 1.54, 0.045], [0, 0.56, 0.43], 0.022, rim)
  tile(body, [1.48, 1.53, 0.13], [0, 0.56, 0.49], 0.055, metal(0x17232c, 0.29))
  mark(body, 0, 0.56, 0.56, 1.34, 1.34, lettering(title, subtitle))
  const buses: Point[] = []
  for (let i = -12; i <= 12; i++)
    for (const side of [-1, 1]) {
      buses.push([i * 0.056, 0.56 + side * 1.045, 0.259])
    }
  repeats(body, new T.BoxGeometry(0.022, 0.36, 0.037), metal(0x4e817f), buses)
  return rim
}

function coreTexture() {
  return ink(256, 160, (g) => {
    g.fillStyle = '#ffffff'
    for (let i = 0; i < 4; i++) {
      const x = 9 + i * 61
      for (let j = 0; j < 4; j++) {
        const y = 13 + j * 34
        g.globalAlpha = 0.18 + ((i * 7 + j * 3) % 5) * 0.07
        g.fillRect(x, y, 54, 28)
        g.globalAlpha = 0.55
        for (let k = 0; k < 5; k++) g.fillRect(x + 3 + k * 8, y + 4, 3, 20)
        g.fillRect(x + 45, y + 4, 5, 5)
      }
    }
    g.globalAlpha = 0.85
    g.fillRect(9, 4, 237, 3)
    g.fillRect(9, 149, 237, 3)
  })
}

function bank(parent: T.Group, key: Circuit, label: string, [x, y, w, h]: Zone, count = 0) {
  // For unknown counts the uninterrupted surface represents one functional area.
  const n = Number.isInteger(count) && count > 0 && count <= 128 ? count : 1
  let cols = Math.min(n, Math.ceil(Math.sqrt((n * w) / (h * 1.7))))
  while (cols < n && n % cols && n <= 16) cols++
  if (cols === n && n > 6) cols = Math.ceil(Math.sqrt(n))
  const rows = Math.ceil(n / cols)
  const cap = Math.min(0.32, h * 0.31)
  const cw = (w - 0.071) / cols,
    ch = (h - cap - 0.085) / rows
  const tw = cw - 0.033,
    th = ch - 0.033
  const pad = metal(0x172630)
  tile(parent, [w, h, 0.12], [x, y, 0.305], 0.045, pad)
  const fill = metal(0x263a41, 0.28, 0.69)
  fill.emissive.setHex(tint[key])
  const faces = coreTexture()
  if (key === 'memory') {
    // Repeat the fine-grain etching without claiming a physical DIMM count.
    faces.map!.wrapS = T.RepeatWrapping
    faces.map!.repeat.x = 6
  }
  faces.color.setHex(tint[key])
  const locations: Point[] = []
  for (let i = 0; i < n; i++)
    locations.push([
      x + ((i % cols) - (cols - 1) / 2) * cw,
      y + ((rows - 1) / 2 - Math.floor(i / cols)) * ch - cap / 2,
      0.397,
    ])
  repeats(parent, new RoundedBoxGeometry(tw, th, 0.065, 1, 0.023), fill, locations)
  repeats(
    parent,
    new T.PlaneGeometry(tw * 0.92, th * 0.93),
    faces,
    locations.map(([u, v]) => [u, v, 0.431]),
  )
  const header = key === 'memory' ? 2048 : 768
  const strip = ink(header, 128, (g) => {
    g.fillStyle = '#' + tint[key].toString(16)
    g.fillRect(17, 30, 10, 72)
    g.fillStyle = '#edfaff'
    g.font = 'bold 94px Arial'
    g.textAlign = 'left'
    g.fillText(label, 55, 72, header - 123)
    if (count > 0) {
      g.fillStyle = '#bed5d6'
      g.textAlign = 'right'
      g.font = '72px Arial'
      g.fillText('× ' + count, 749, 72, 241)
    }
  })
  mark(parent, x, y + (h - cap) / 2 - 0.021, 0.369, Math.min(w - 0.12, (cap * header) / 128), cap, strip)
  let strength = 0
  return (f: Frame, active: boolean) => {
    const reading = key === 'ane' ? f.activity?.anePower : f.activity?.[key]
    const signal = Math.max(0, reading ?? 0)
    const target = key === 'ane' ? signal / (signal + 1) : Math.min(1, signal)
    strength += (Math.sqrt(target) - strength) * (target && f.dt ? 1 - Math.exp(-f.dt * 3.6) : 1)
    const pulse = 0.85 + 0.15 * Math.sin(f.beat * 1.9 + x + y)
    fill.emissiveIntensity = 0.045 + strength * pulse * 0.46 + (active ? 0.1 : 0)
    faces.opacity = 0.67 + 0.33 * strength * pulse
  }
}

export function createSilicon(scene: T.Scene, renderer: T.WebGLRenderer, spec: SceneSpec): Artwork {
  const env = studio(renderer)
  scene.environment = env.texture
  scene.environmentIntensity = 0.81
  renderer.toneMapping = T.ACESFilmicToneMapping
  const sky = new T.HemisphereLight(0xe3f5ff, 0x869bb7, 0.67)
  const key = new T.DirectionalLight(0xc3faff, 2.5)
  key.position.set(-3, 3, 6)
  const edge = new T.DirectionalLight(0xffc7a3, 2.2)
  edge.position.set(5, -4, 2)
  const subject = new T.Group(),
    body = new T.Group()
  scene.add(subject, sky, key, edge)
  subject.add(body)
  packageBase(body)
  const rim = titlePlate(body, spec)
  // A removable package cap leaves the contacts and memory strip in view.
  const cap = new T.Group()
  body.add(cap)
  tile(cap, [5.72, 3.06, 0.4], [0, 0.56, 0.443], 0.092, metal(0x92a4ab, 0.27))
  tile(cap, [5.59, 2.94, 0.073], [0, 0.56, 0.656], 0.036, metal(0x202d35, 0.31))
  const [title, subtitle] = chipInscription(spec.apple, spec.cpu)
  mark(cap, 0, 0.56, 0.7, 2.18, 2.18, lettering(title, subtitle))
  const banks: { region: Region; group: T.Group; draw: ReturnType<typeof bank> }[] = []
  function add(key: Circuit, label: string, zone: Zone, count?: number) {
    const region = key === 'p' || key === 'e' ? 'cpu' : key
    const group = new T.Group()
    body.add(group)
    banks.push({ region, group, draw: bank(group, key, label, zone, count) })
  }
  const cpuY = spec.apple ? 1.01 : 0.56
  const cpuH = spec.apple ? 1.78 : 2.68
  if (spec.p && spec.e) {
    for (const [k, side] of [
      ['p', 1],
      ['e', -1],
    ] as const)
      add(
        k,
        'CPU · ' + k.toUpperCase(),
        [-1.8, cpuY + (side * cpuH) / 4, 1.82, cpuH / 2 - 0.027],
        spec[k],
      )
  } else add('cpu', 'CPU', [-1.8, cpuY, 1.82, cpuH])
  if (spec.apple) add('ane', 'ANE', [-1.8, -0.358, 1.82, 0.84])
  if (spec.gpu) add('gpu', 'GPU', [1.8, 0.56, 1.82, 2.68], spec.gpuCores)
  else {
    // No accelerator identity: route passive traces through the unused side.
    const lines: Point[] = []
    for (let j = -14; j <= 14; j++) lines.push([1.8, 0.56 + j * 0.09, 0.26])
    repeats(body, new T.BoxGeometry(1.69, 0.028, 0.028), metal(0x3f867f), lines)
  }
  const memory = spec.unified ? 'UNIFIED MEMORY' : 'MEMORY'
  const size = spec.memoryGiB ? '   ·   ' + Number(spec.memoryGiB.toFixed(2)) + ' GiB' : ''
  add('memory', memory + size, [0, -1.6, 5.62, 1.025])

  const flux = field()
  const streams = new T.Group()
  body.add(streams)
  for (const side of [-1, 1])
    flux.points(
      streams,
      330,
      26,
      `
    float b=v-.5;
    float direction=${side}.;
    float spread = smoothstep(0.,1., u);
    float ripple=sin(t*.78+u*4.7+direction*2.+b*1.3);
    p=vec3(direction*(3.1+u*3.3),b*(2.5+spread*2.)+spread*ripple*.85,.08+spread*(b+.3*ripple));
    float pulse=pow(max(0.,sin(t*2.8+direction*u*9.+v*2.)),9.);
    size=.013+.012*pulse;
    hue=.5+direction*.39+b*.07;
    shine=(1.-u)*(.045+.42*pulse)*load;
  `,
    )
  const views: Record<string, [number, number, number, number]> = {
    cpu: [-1.8, cpuY, 0.62, 1.96],
    gpu: [1.8, 0.56, 0.62, 1.69],
    ane: [-1.8, -0.358, 0.62, 2.39],
    memory: [0, -1.6, 0.62, 1.34],
    all: [0, 0, 0, 1],
  }
  const center = new T.Vector3()
  let scale = 1,
    close = 0
  return {
    subject,
    bounds: [8.3, 6.52],
    update(f) {
      const focus = f.part ?? 'all'
      cap.visible = showCover(f.view, focus)
      const exploded = f.view === 'xray' && focus === 'all'
      const [x, y, z, zoom] = views[focus] ?? views.all
      const alpha = f.dt === 0 ? 1 : 1 - Math.exp(-f.dt * 6.6)
      scale += (zoom - scale) * alpha
      close += ((zoom > 1 ? 1 : 0) - close) * alpha
      center.x += (x - center.x) * alpha
      center.y += (y - center.y) * alpha
      center.z += (z - center.z) * alpha
      const energy = f.flow ? Math.sqrt(f.load) : 0
      const drift = Math.sin(f.beat * 0.44) * energy * (1 - close)
      body.rotation.set(
        -0.69 + close * 0.32 + drift * 0.032,
        -0.12 + close * 0.11,
        0.18 - close * 0.15,
        'YXZ',
      )
      body.scale.setScalar(scale)
      body.position.copy(center).applyEuler(body.rotation).multiplyScalar(-scale)
      for (const b of banks) {
        const active = focus === b.region
        const height = active ? 0.275 : exploded ? (b.region === 'memory' ? 0.19 : 0.39) : 0
        b.group.position.z += (height - b.group.position.z) * alpha
        b.draw(f, active)
      }
      rim.color.setHex(0x5df9dc).multiplyScalar(0.68 + energy * (0.38 + drift * 0.2))
      streams.visible = energy > 0
      if (streams.visible) {
        flux.update(f)
        flux.uniforms.load.value = Math.min(1, energy * 1.7)
      }
    },
    dispose: () => env.dispose(),
  }
}
