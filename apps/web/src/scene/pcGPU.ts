import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const tau = Math.PI * 2
const quarter = Math.PI / 2
const silver = 0xb9c1ca
const graphite = 0x373c45
const ink = 0x14171d
const recess = 0x080a0e

type Point = [number, number]
function contour(points: Point[]) {
  return new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)))
}
function octagon(left: number, right: number, bottom: number, top: number, cut: number) {
  return contour([
    [left + cut, bottom],
    [right - cut, bottom],
    [right, bottom + cut],
    [right, top - cut],
    [right - cut, top],
    [left + cut, top],
    [left, top - cut],
    [left, bottom + cut],
  ])
}
function plate(shape: T.Shape, depth: number, bevel = 0.006) {
  return new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 24,
  })
}

// Bake static parts in card space. Even the individual fins and fasteners
// share one draw per finish. Leave the cable UVs intact for its woven sleeve.
class Batch {
  private pieces: T.BufferGeometry[] = []
  add(g: T.BufferGeometry, color: number, x = 0, y = 0, z = 0) {
    g.translate(x, y, z)
    const count = g.getAttribute('position').count
    if (!g.index) g.setIndex(Array.from({ length: count }, (_, i) => i))
    const tint = new T.Color(color)
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3)
    g.setAttribute('color', new T.BufferAttribute(colors, 3))
    this.pieces.push(g)
  }
  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    this.add(new T.BoxGeometry(w, h, d), color, x, y, z)
  }
  mount(parent: T.Group, material: T.MeshStandardMaterial) {
    const g = mergeGeometries(this.pieces)
    for (const piece of this.pieces) piece.dispose()
    this.pieces.length = 0
    parent.add(new T.Mesh(g, material))
  }
}

function modelName(name: string) {
  const code = name.match(/\b(?:RTX(?:\s+PRO)?|GTX|RX|Arc)\s+\w*\d\w*(?:\s+(?:Ti|SUPER|XT|XTX|D)\b)*/i)
  return (
    (code?.[0] ?? name.replace(/\b(?:NVIDIA|GeForce|AMD|Radeon|Intel|Corporation)\b/gi, ''))
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase() || 'GPU'
  )
}

function inscription(name: string) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 192
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f3f8ff'
  ctx.font = '700 146px "Arial", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = 'rgba(202,227,255,0.65)'
  ctx.shadowBlur = 12
  ctx.fillText(modelName(name), 512, 103, 980)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const mesh = new T.Mesh(
    new T.PlaneGeometry(1.34, 0.25),
    new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }),
  )
  mesh.position.set(-1.128, 0.073, 0.705)
  return mesh
}

// One curved, pitched rotor is shared by both intakes. Its local +Z faces down.
function impeller() {
  const xyz: number[] = [],
    indices: number[] = []
  const rows = 8,
    cols = 4
  for (let blade = 0; blade < 11; blade++) {
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const u = i / rows,
          v = j / cols
        const r = 0.136 + 0.468 * u - 0.011 * u * v
        const a = (blade * tau) / 11 + 0.66 * u * u - 0.29 * u + (v - 0.5) * (0.75 - 0.34 * u)
        const k = xyz.length / 3
        xyz.push(
          r * Math.cos(a),
          r * Math.sin(a),
          0.079 * (v - 0.5) + 0.022 * Math.sin(v * Math.PI) - 0.009 * u,
        )
        if (i < rows && j < cols) indices.push(k, k + cols + 1, k + 1, k + 1, k + cols + 1, k + cols + 2)
      }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

function intakes(body: T.Group, metal: Batch, casing: Batch) {
  const skirt = octagon(-2.008, 1.224, -0.744, 0.658, 0.1)
  const rotor = impeller()
  const polymer = new T.MeshStandardMaterial({
    color: 0x303640,
    metalness: 0.43,
    roughness: 0.34,
    side: T.DoubleSide,
  })
  const fans: T.Mesh[] = []
  for (const x of [-1.193, 0.421]) {
    const z = -0.048
    const hole = new T.Path()
    hole.absarc(x, z, 0.627, 0, tau, true)
    skirt.holes.push(hole)
    const mount = new T.Group()
    mount.rotation.x = quarter
    mount.position.set(x, -0.284, z)
    body.add(mount)
    const wheel = new T.Mesh(rotor, polymer)
    mount.add(wheel)
    fans.push(wheel)
    casing.add(new T.CylinderGeometry(0.151, 0.157, 0.127, 36), ink, x, -0.278, z)
    metal.add(new T.CylinderGeometry(0.13, 0.13, 0.006, 36), graphite, x, -0.346, z)
    for (const [r, tint] of [
      [0.63, 0x848e99],
      [0.611, graphite],
      [0.149, silver],
      [0.118, 0x5a616a],
    ]) {
      metal.add(new T.TorusGeometry(r, 0.005, 5, r > 0.5 ? 64 : 32).rotateX(quarter), tint, x, -0.35, z)
    }
  }
  casing.add(plate(skirt, 0.109, 0.009).rotateX(quarter), 0x242831, 0, -0.234)
  return fans
}

function backplate(metal: Batch, casing: Batch) {
  // The PCB stops short of the right fan, leaving a through-flow exhaust.
  casing.box(0x101817, -1.024, 0.248, -0.059, 1.923, 0.024, 1.34)
  // Edge connector seats in the board's upper x16 slot.
  casing.box(0x101817, -1.2425, 0.237, -0.766, 0.991, 0.016, 0.107)
  for (let i = 0; i < 40; i++) {
    const x = -1.719 + 0.024 * i + (i >= 9 ? 0.018 : 0)
    metal.box(0xc29b57, x, 0.246, -0.791, 0.018, 0.003, 0.052)
  }
  const top = octagon(-2.004, 1.219, -0.654, 0.741, 0.099)
  top.holes.push(
    contour([
      [-0.238, -0.55],
      [0.997, -0.55],
      [1.114, -0.441],
      [1.114, 0.531],
      [1.008, 0.63],
      [0.363, 0.63],
    ]),
  )
  for (let j = 0; j < 9; j++) {
    const x = -1.867 + j * 0.102
    top.holes.push(
      contour([
        [x, -0.529],
        [x + 0.05, -0.529],
        [x + 0.179, -0.272],
        [x + 0.129, -0.272],
      ]),
    )
  }
  casing.add(plate(top, 0.047, 0.008).rotateX(-quarter), 0x2b313a, 0, 0.288)
  metal.add(
    plate(
      contour([
        [-0.433, -0.646],
        [-0.344, -0.646],
        [0.351, 0.73],
        [0.262, 0.73],
      ]),
      0.01,
      0.003,
    ).rotateX(-quarter),
    0x8f98a4,
    0,
    0.339,
  )
  // Spring retainer, diagonal milled lines, countersinks.
  const bracket = octagon(-0.288, 0.288, -0.281, 0.281, 0.074)
  bracket.holes.push(octagon(-0.224, 0.224, -0.219, 0.219, 0.064))
  metal.add(plate(bracket, 0.012, 0.005).rotateX(-quarter), 0x737d89, -1.161, 0.339, -0.091)
  for (let i = 0; i < 6; i++) {
    metal.add(
      new T.BoxGeometry(0.01, 0.004, 0.548).rotateY(-0.47),
      0x525963,
      -0.617 + i * 0.045,
      0.338,
      0.19,
    )
  }
  for (const [x, z] of [
    [-1.407, 0.089],
    [-0.915, 0.089],
    [-1.407, -0.271],
    [-0.915, -0.271],
    [-1.882, -0.626],
    [-1.882, 0.548],
    [1.107, 0.537],
    [1.107, -0.619],
    [-0.581, 0.562],
    [0.193, -0.651],
  ]) {
    casing.add(new T.CylinderGeometry(0.036, 0.036, 0.014, 12), recess, x, 0.345, z)
    metal.add(new T.CylinderGeometry(0.026, 0.026, 0.01, 12), 0x89919e, x, 0.352, z)
    casing.add(new T.CylinderGeometry(0.013, 0.013, 0.004, 6), recess, x, 0.357, z)
  }
}

function shroud(metal: Batch, casing: Batch) {
  // Blunt the corners on the IO end and leave a wider return on the nose.
  const frame = octagon(-2.015, 1.246, -0.334, 0.334, 0.122)
  frame.holes.push(octagon(-1.939, 1.151, -0.252, 0.252, 0.089))
  metal.add(plate(frame, 0.064, 0.012), silver, 0, 0, 0.618)
  const reveal = octagon(-1.96, 1.18, -0.275, 0.275, 0.092)
  reveal.holes.push(octagon(-1.917, 1.132, -0.233, 0.233, 0.069))
  casing.add(plate(reveal, 0.048, 0.005), ink, 0, 0, 0.601)
  const slab = contour([
    [-1.924, -0.017],
    [-1.862, -0.085],
    [-0.414, -0.085],
    [-0.24, 0.24],
    [-1.845, 0.24],
    [-1.924, 0.159],
  ])
  casing.add(plate(slab, 0.066, 0.012), 0x1d2128, 0, 0, 0.624)
  const brace = contour([
    [-0.541, -0.265],
    [-0.43, -0.265],
    [-0.15, 0.265],
    [-0.261, 0.265],
  ])
  metal.add(plate(brace, 0.059, 0.009), 0xa5afbb, 0, 0, 0.622)
  for (const x of [-1.968, 1.194])
    for (const y of [-0.137, 0.137]) {
      casing.add(new T.CylinderGeometry(0.024, 0.024, 0.006, 16).rotateX(quarter), ink, x, y, 0.696)
      metal.add(new T.CylinderGeometry(0.019, 0.019, 0.007, 16).rotateX(quarter), 0x717c87, x, y, 0.699)
      casing.add(new T.CylinderGeometry(0.01, 0.01, 0.007, 6).rotateX(quarter), recess, x, y, 0.702)
    }
  for (let i = 0; i < 133; i++) {
    const x = -1.922 + i * 0.023
    if (x > -0.4 && x < -0.34) continue
    // Only the cut edges see the studio directly. Bake in the occlusion
    // between adjacent sheets instead of casting 130 narrow shadows.
    const fin = new T.BoxGeometry(0.008, 0.435, 1.302)
    metal.add(fin, 0x94a0ab, x, 0.019, -0.057)
    const { normal, color } = fin.attributes
    for (let j = 0; j < color.count; j++) {
      const ao = normal.getZ(j) > 0 ? 1 : normal.getY(j) > 0 ? 0.52 : 0.05
      color.setXYZ(j, color.getX(j) * ao, color.getY(j) * ao, color.getZ(j) * ao)
    }
  }
  // Heat pipes span the two fin banks just behind their leading edges.
  for (const z of [-0.47, -0.13, 0.203, 0.479]) {
    metal.add(
      new T.CylinderGeometry(0.034, 0.034, 3.12, 10).rotateZ(quarter),
      0x645448,
      -0.381,
      -0.036,
      z,
    )
  }
  casing.box(ink, -0.39, 0.005, -0.719, 3.118, 0.494, 0.051)
  // Open-ended nose and rear expansion bracket.
  const end = octagon(-0.618, 0.697, -0.316, 0.316, 0.106)
  for (let i = 0; i < 9; i++) {
    const u = -0.503 + i * 0.128
    end.holes.push(octagon(u, u + 0.066, -0.202, 0.202, 0.02))
  }
  casing.add(plate(end, 0.054, 0.008).rotateY(quarter), 0x303640, 1.184)
  metal.box(0x808996, -2.059, 0.002, -0.063, 0.03, 0.62, 1.407)
  for (let i = 0; i < 4; i++) {
    const z = 0.371 - i * 0.275
    metal.box(silver, -2.079, 0.162, z, 0.013, 0.111, 0.206)
    casing.box(recess, -2.086, 0.162, z, 0.007, 0.074, 0.177)
  }
  for (let i = 0; i < 20; i++) casing.box(ink, -2.079, -0.108, 0.495 - i * 0.058, 0.011, 0.264, 0.029)
}

// The repeated warp and weft alternate over one another. Mipmaps let the
// braid resolve to plain graphite at normal viewing distances.
function weave() {
  const side = 64,
    pixels = new Uint8Array(side * side * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const u = (i / 4) % side,
      v = Math.floor(i / 4 / side)
    const a = (u + v) / 8,
      b = (u - v) / 8
    const over = (Math.floor(a) + Math.floor(b)) % 2 === 0
    const sheen = Math.abs(Math.sin((over ? a : b) * Math.PI))
    const value = 16 + Math.round(sheen * (over ? 37 : 24))
    pixels.set([value, value + 3, value + 7, 255], i)
  }
  const map = new T.DataTexture(pixels, side, side)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(24, 1)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

function powerLead(body: T.Group, metal: Batch, casing: Batch) {
  const x = 0.327
  casing.box(recess, x, 0.154, 0.636, 0.368, 0.218, 0.093)
  casing.box(0x242832, x, 0.154, 0.726, 0.311, 0.139, 0.119)
  casing.box(ink, x, 0.154, 0.786, 0.288, 0.113, 0.032)
  casing.box(0x363b42, x, 0.241, 0.728, 0.117, 0.03, 0.148)
  casing.box(0x242832, x, 0.264, 0.766, 0.103, 0.018, 0.043)
  casing.box(recess, 0.98, -0.85, -0.861, 0.301, 0.132, 0.06)
  const route = new T.CatmullRomCurve3([
    new T.Vector3(x, 0.154, 0.789),
    new T.Vector3(x, 0.148, 0.88),
    new T.Vector3(0.371, 0.039, 0.961),
    new T.Vector3(0.506, -0.31, 0.938),
    new T.Vector3(0.701, -0.631, 0.744),
    new T.Vector3(0.931, -0.817, 0.226),
    new T.Vector3(0.98, -0.85, -0.403),
    new T.Vector3(0.98, -0.85, -0.86),
  ])
  // A continuous transverse frame keeps all twelve strands parallel through
  // the return bend. The combs use the same frame at exact sample positions.
  const cables = new Batch()
  const paths = Array.from({ length: 12 }, () => [] as T.Vector3[])
  for (let i = 0; i <= 40; i++) {
    const p = route.getPointAt(i / 40)
    const axis = route.getTangentAt(i / 40)
    const up = axis
      .clone()
      .cross(new T.Vector3(1, 0, 0))
      .normalize()
    const across = up.clone().cross(axis)
    for (let n = 0; n < paths.length; n++) {
      paths[n].push(
        p
          .clone()
          .addScaledVector(across, ((n % 6) - 2.5) * 0.042)
          .addScaledVector(up, n < 6 ? 0.021 : -0.021),
      )
    }
    if (i !== 7 && i !== 17 && i !== 30) continue
    const basis = new T.Matrix4().makeBasis(across, up, axis).setPosition(p)
    casing.add(new T.BoxGeometry(0.28, 0.102, 0.043).applyMatrix4(basis), ink)
    for (const side of [-1, 1]) {
      metal.add(
        new T.BoxGeometry(0.237, 0.004, 0.015).translate(0, side * 0.052, 0).applyMatrix4(basis),
        0x545a62,
      )
    }
  }
  for (const path of paths) {
    cables.add(new T.TubeGeometry(new T.CatmullRomCurve3(path), 40, 0.0198, 8), 0xffffff)
  }
  cables.mount(body, new T.MeshStandardMaterial({ map: weave(), roughness: 0.59, metalness: 0.19 }))
}

export function createPCGPU(root: T.Group, name: string) {
  const body = new T.Group()
  body.name = 'GPU'
  root.add(body)
  const metal = new Batch(),
    casing = new Batch()
  const fans = intakes(body, metal, casing)
  backplate(metal, casing)
  shroud(metal, casing)
  powerLead(body, metal, casing)
  metal.mount(body, new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.79, roughness: 0.27 }))
  casing.mount(body, new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.46, roughness: 0.39 }))
  body.add(inscription(name))
  const cool = new T.Color(0xdaf7ff),
    warm = new T.Color(0xffb887)
  const light = new T.MeshBasicMaterial({ color: cool, toneMapped: false })
  const seam = new T.Mesh(new T.BoxGeometry(1.226, 0.01, 0.009), light)
  seam.position.set(-1.138, -0.083, 0.701)
  body.add(seam)
  return (dt: number, fan: number, heat: number) => {
    if (fan > 0 && dt > 0) {
      const step = dt * Math.min(1, fan) * 5.7
      for (const wheel of fans) wheel.rotation.z = (wheel.rotation.z - step) % tau
    }
    light.color.copy(cool).lerp(warm, T.MathUtils.clamp(heat, 0, 1))
  }
}
