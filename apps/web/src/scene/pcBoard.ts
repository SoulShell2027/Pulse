import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

type Configuration = { board: string; cpu: string; modules: number; drives: number }
type P = [number, number, number]
type XY = [number, number]
const pi = Math.PI
const colors = {
  pcb: 0x151b1d,
  die: 0x14181d,
  rubber: 0x101419,
  slot: 0x242931,
  silver: 0xdce1e6,
  gray: 0x939ca7,
  coil: 0x4b5058,
  gun: 0x39424c,
  chrome: 0xe3e9eb,
  brass: 0xba9354,
  ice: 0xbbfff7,
  mint: 0x53e6d7,
}
const { pcb, die, rubber, slot, silver, gray, coil, gun, chrome, brass, ice, mint } = colors

// Bake rigid components once, including their local transforms. A whole
// finish, from the largest shield to its fasteners, uses one draw call.
class Finish {
  positions: number[] = []
  normals: number[] = []
  colors: number[] = []
  uvs: number[] = []
  indices: number[] = []
  append(
    g: T.BufferGeometry,
    tint: number,
    position: P,
    rotation: T.Quaternion,
    scale: P,
    uvRow?: number,
  ) {
    const v = new T.Vector3()
    const c = new T.Color(tint)
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal'),
      uv = g.getAttribute('uv')
    const base = this.positions.length / 3
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i) * scale[0], p.getY(i) * scale[1], p.getZ(i) * scale[2]).applyQuaternion(rotation)
      this.positions.push(v.x + position[0], v.y + position[1], v.z + position[2])
      v.set(n.getX(i) / scale[0], n.getY(i) / scale[1], n.getZ(i) / scale[2])
        .normalize()
        .applyQuaternion(rotation)
      this.normals.push(v.x, v.y, v.z)
      this.colors.push(c.r, c.g, c.b)
      if (uvRow != null) this.uvs.push(uv.getX(i), 1 - (uvRow + 1 - uv.getY(i)) / 8)
      else this.uvs.push(uv.getX(i), uv.getY(i))
    }
    const count = g.index?.count ?? p.count
    for (let i = 0; i < count; i++) this.indices.push(base + (g.index?.getX(i) ?? i))
  }
  mesh(parent: T.Group, material: T.Material, name: string) {
    if (!this.indices.length) {
      material.dispose()
      return
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(this.uvs, 2))
    geo.setIndex(this.indices)
    // The live display callback must not retain the large staging arrays.
    this.positions = []
    this.normals = []
    this.colors = []
    this.uvs = []
    this.indices = []
    const mesh = new T.Mesh(geo, material)
    mesh.name = name
    parent.add(mesh)
  }
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  return { ctx, texture }
}

// Solder mask artwork in board coordinates. Copper pairs, pads, solder
// points and contact shadows stay below the physical connectors and ICs.
function mask() {
  const { ctx: c, texture } = surface(768, 960)
  c.scale(768 / 2.45, -960 / 3.05)
  c.translate(2.08, -1.84)
  c.fillStyle = '#22272a'
  c.fillRect(-2.08, -1.21, 2.45, 3.05)
  let seed = 31415
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 3400; i++) {
    c.fillStyle = i % 2 ? '#343b3d' : '#13191e'
    c.fillRect(-2.08 + rand() * 2.45, -1.21 + rand() * 3.05, 0.003, 0.004)
  }
  function bus(x: number, y: number, a: number, n: number, length: number, delta: number) {
    c.save()
    c.translate(x, y)
    c.rotate(a)
    for (let i = 0; i < n; i++) {
      const v = i * 0.011,
        u = 0.09 + (n - i) * 0.006
      c.strokeStyle = i % 4 < 2 ? '#897458' : '#455254'
      c.lineWidth = 0.003
      c.beginPath()
      c.moveTo(0, v)
      c.lineTo(u, v)
      c.lineTo(u + Math.abs(delta), v + delta)
      c.lineTo(length, v + delta)
      c.stroke()
      c.fillStyle = '#c3a567'
      c.beginPath()
      c.arc(length, v + delta, 0.0045, 0, pi * 2)
      c.fill()
    }
    c.restore()
  }
  bus(-1.09, 0.9, 0, 22, 1.18, 0.18)
  bus(-1.09, 1.05, 0, 16, 1.25, -0.22)
  bus(-1.04, 0.91, -pi / 2, 19, 0.78, 0.15)
  bus(-1.98, -0.73, 0, 12, 0.82, 0.19)
  bus(-0.11, -0.51, pi, 15, 0.94, -0.18)
  bus(-0.24, -0.81, -pi / 2, 9, 0.33, 0.08)
  bus(-0.8, 0.25, -pi / 2, 14, 1.23, -0.17)
  bus(0.18, 1.25, -pi / 2, 8, 1.79, -0.14)
  bus(-1.93, 1.56, -pi / 2, 7, 1.72, 0.12)
  for (let i = 0; i < 65; i++) {
    const x = -2.01 + rand() * 2.23,
      y = -1.12 + rand() * 2.78
    c.strokeStyle = '#6b7271'
    c.lineWidth = 0.002
    c.strokeRect(x - 0.003, y - 0.005, 0.131, 0.043)
    for (let j = 0; j < 6; j++) {
      c.fillStyle = j % 3 === 0 ? '#655334' : '#929da2'
      c.fillRect(x + j * 0.021, y, 0.011, 0.009)
      c.fillRect(x + j * 0.021, y + 0.025, 0.011, 0.009)
    }
  }
  c.fillStyle = '#020409'
  c.shadowColor = '#000e'
  c.shadowBlur = 10
  for (const [x, y, w, h] of [
    [-2.04, 0.59, 0.51, 1.15],
    [-1.31, 0.69, 0.81, 0.68],
    [-0.37, 0.43, 0.52, 1.29],
    [-1.44, 1.48, 0.95, 0.24],
    [-0.55, -0.99, 0.68, 0.55],
    [-1.75, -0.56, 1.11, 0.21],
    [-1.78, 0.13, 1.34, 0.16],
  ]) {
    c.fillRect(x, y, w, h)
  }
  return texture
}

function silk(config: Configuration) {
  const { ctx: c, texture } = surface(512, 512)
  const model = config.board.match(/\b[ZXBHW]\d{3}[A-Z]?\b/i)?.[0].toUpperCase()
  const socket = model === 'Z890' && /ultra/i.test(config.cpu) ? 'LGA  1851' : 'CPU'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  ;[
    model ?? 'ATX',
    'D D R 5',
    socket,
    'PCIe    ×16',
    'M.2    ∕    01',
    'M.2    ∕    02',
    'D I G I T A L     V R M',
    'A U D I O',
  ].forEach((label, i) => {
    c.fillStyle = 'white'
    c.font = (i === 0 ? 'bold 58px' : 'bold 43px') + ' Arial'
    c.fillText(label, 256, 64 * i + 34, 490)
  })
  return texture
}

function braid() {
  const { ctx: c, texture } = surface(64, 64)
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const u = (x + y + 128) % 16,
        v = (x - y + 128) % 16
      const light = Math.min(u < 8 ? u : 15 - u, v < 8 ? v : 15 - v)
      c.fillStyle = 'rgb(' + (18 + light * 4) + ',' + (23 + light * 4) + ',' + (29 + light * 4) + ')'
      c.fillRect(x, y, 1, 1)
    }
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.repeat.set(13, 2)
  return texture
}

function brushed() {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.76 })
  // Object-space satin finish, so the highlights move but the grain does not.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 alloyPoint;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nalloyPoint=position;',
      )
    shader.fragmentShader =
      'varying vec3 alloyPoint;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
     #include <color_fragment>
     float grainY = 260.*(alloyPoint.y+.29*alloyPoint.z);
     float grain = fract(sin(floor(grainY)+floor(alloyPoint.x*5.)*17.5)*43758.54);
     float fade = 1.-smoothstep(.35, 2.5, fwidth(grainY));
     diffuseColor.rgb *= 1.+.16*(grain-.5)*fade;
   `,
      )
  }
  return material
}

export function createPCBoard(
  root: T.Group,
  config: Configuration,
): (temperature: number | undefined) => void {
  const board = new T.Group()
  board.name = 'Mainboard and closed-loop CPU cooling'
  root.add(board)
  const matte = new Finish(),
    aluminum = new Finish(),
    metal = new Finish(),
    light = new Finish(),
    labels = new Finish(),
    hoses = new Finish()
  const xyz: P = [0, 0, 0],
    unit: P = [1, 1, 1],
    identity = new T.Quaternion()
  const rot = (x = 0, y = 0, z = 0) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z))
  const cube = new T.BoxGeometry(),
    quad = new T.PlaneGeometry()
  const high = new T.CylinderGeometry(1, 1, 1, 64),
    low = new T.CylinderGeometry(1, 1, 1, 12)
  const front = rot(pi / 2)
  const repeat = (n: number, fn: (i: number) => void) => {
    for (let i = 0; i < n; i++) fn(i)
  }
  function box(
    m: Finish,
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    bevel = 0,
    angle = 0,
  ) {
    const q = angle ? rot(0, 0, angle) : identity
    if (bevel) m.append(new RoundedBoxGeometry(w, h, d, 1, bevel), c, [x, y, z], q, unit)
    else m.append(cube, c, [x, y, z], q, [w, h, d])
  }
  function barrel(
    m: Finish,
    c: number,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    q = front,
  ) {
    m.append(r > 0.09 ? high : low, c, [x, y, z], q, [r, h, r])
  }
  function ring(m: Finish, c: number, x: number, y: number, z: number, r: number, wire: number) {
    m.append(new T.TorusGeometry(r, wire, 6, r > 0.09 ? 64 : 16), c, [x, y, z], identity, unit)
  }
  function face(m: Finish, c: number, outline: XY[], z: number, d: number, b = 0.004) {
    const shape = new T.Shape(outline.map(([x, y]) => new T.Vector2(x, y)))
    shape.closePath()
    const part = new T.ExtrudeGeometry(shape, {
      depth: d,
      bevelEnabled: b > 0,
      bevelSize: b,
      bevelThickness: b,
      bevelSegments: 1,
      curveSegments: 2,
    })
    m.append(part, c, [0, 0, z], identity, unit)
  }
  function stamp(
    id: number,
    c: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    angle = 0,
  ) {
    labels.append(quad, c, [x, y, z], rot(0, 0, angle), [width, height, 1], id)
  }
  function bolt(x: number, y: number, z: number, r = 0.023) {
    barrel(metal, gun, x, y, z, r, 0.01)
    barrel(metal, gray, x, y, z + 0.005, r * 0.78, 0.005)
    for (const a of [pi / 5, pi * 0.7]) box(matte, die, x, y, z + 0.008, r * 1.06, 0.005, 0.002, 0, a)
  }
  function cap(x: number, y: number, r = 0.032) {
    barrel(matte, die, x, y, -0.838, r, 0.083)
    barrel(metal, coil, x, y, -0.796, r * 0.89, 0.006)
    box(metal, gray, x, y + r * 0.54, -0.792, r, 0.005, 0.002)
  }
  function ic(x: number, y: number, w: number, h: number, n = 6) {
    box(matte, die, x, y, -0.859, w, h, 0.03)
    for (const side of [-1, 1])
      repeat(n, (i) => {
        box(
          metal,
          gray,
          x + side * (w / 2 + 0.005),
          y + (0.5 - (i + 0.5) / n) * h,
          -0.87,
          0.019,
          0.005,
          0.011,
        )
      })
  }
  // 245 × 305 mm ATX board. Keep relief behind the graphics card shallow.
  box(matte, pcb, -0.855, 0.315, -0.89, 2.45, 3.05, 0.021, 0.009)
  const circuit = new T.Mesh(
    new T.PlaneGeometry(2.441, 3.041),
    new T.MeshStandardMaterial({ map: mask(), roughness: 0.57, metalness: 0.24 }),
  )
  circuit.position.set(-0.855, 0.315, -0.878)
  circuit.name = 'Etched solder mask'
  board.add(circuit)
  for (const x of [-1.97, -0.365, 0.288])
    for (const y of [1.777, 0.129, -1.116]) {
      barrel(metal, brass, x, y, -0.874, 0.045, 0.008)
      bolt(x, y, -0.863, 0.032)
    }
  // Power stages and side I/O under two bevel-cut heat spreaders.
  repeat(11, (i) => {
    const y = 0.652 + 0.088 * i
    box(matte, coil, -1.405, y, -0.821, 0.081, 0.08, 0.099)
    box(metal, gun, -1.405, y, -0.77, 0.074, 0.073, 0.007)
    cap(-1.313, y)
  })
  repeat(8, (i) => {
    const x = -1.238 + 0.094 * i
    box(matte, coil, x, 1.511, -0.828, 0.081, 0.077, 0.089)
    cap(x, 1.417, 0.033)
  })
  repeat(6, (i) => {
    const y = 0.63 + i * 0.187
    box(metal, gray, -1.904, y, -0.78, 0.318, 0.164, 0.178, 0.009)
    for (const offset of [-0.04, 0.04]) {
      box(matte, die, -2.064, y + offset, -0.78, 0.009, 0.057, 0.126)
      box(matte, gun, -2.07, y + offset, -0.803, 0.007, 0.043, 0.067)
    }
  })
  box(matte, gun, -1.698, 1.137, -0.707, 0.383, 1.187, 0.259, 0.024)
  repeat(13, (i) => box(aluminum, gray, -1.877 + i * 0.031, 1.17, -0.608, 0.017, 1.14, 0.176))
  face(
    aluminum,
    silver,
    [
      [-2.043, 0.606],
      [-1.868, 0.524],
      [-1.504, 0.837],
      [-1.504, 1.706],
      [-1.56, 1.766],
      [-2.043, 1.766],
    ],
    -0.551,
    0.092,
    0.012,
  )
  face(
    metal,
    gun,
    [
      [-2.026, 1.022],
      [-1.973, 0.954],
      [-1.57, 1.295],
      [-1.57, 1.374],
    ],
    -0.452,
    0.005,
  )
  repeat(6, (i) => box(metal, gray, -1.811, 1.307 + i * 0.039, -0.451, 0.48, 0.009, 0.005, 0, 0.676))
  repeat(11, (i) => box(metal, gun, -1.975 + i * 0.035, 1.625, -0.45, 0.011, 0.122, 0.008, 0, -0.32))
  stamp(0, gun, -1.819, 0.89, -0.442, 1.054, 0.129, 0.68)
  bolt(-1.563, 1.685, -0.444, 0.02)
  bolt(-1.975, 0.683, -0.444, 0.02)
  face(
    aluminum,
    gray,
    [
      [-1.412, 1.59],
      [-0.58, 1.59],
      [-0.461, 1.702],
      [-0.461, 1.791],
      [-1.412, 1.791],
    ],
    -0.865,
    0.205,
    0.009,
  )
  repeat(6, (i) => box(aluminum, silver, -0.949, 1.612 + i * 0.029, -0.621, 0.86, 0.019, 0.081))
  box(aluminum, chrome, -1.052, 1.696, -0.575, 0.588, 0.12, 0.02, 0.009)
  stamp(6, gun, -1.049, 1.692, -0.561, 0.51, 0.062)

  // DIMM edge connectors, individual folded-metal spreaders and light guides.
  const count = Math.max(0, Math.min(4, Math.floor(config.modules)))
  repeat(4, (i) => {
    const x = -0.298 + i * 0.135
    box(matte, i % 2 ? gun : slot, x, 1.105, -0.825, 0.097, 1.347, 0.103, 0.006)
    box(matte, rubber, x, 1.105, -0.77, 0.032, 1.251, 0.013)
    for (const y of [0.456, 1.759]) {
      box(matte, gray, x, y, -0.768, 0.083, 0.061, 0.12)
      box(matte, slot, x, y, -0.703, 0.066, 0.025, 0.019)
    }
    const order = [2, 0, 3, 1]
    if (order[i] >= count) return
    box(matte, pcb, x, 1.102, -0.688, 0.019, 1.266, 0.254)
    repeat(8, (j) => box(matte, die, x, 0.551 + j * 0.157, -0.671, 0.052, 0.118, 0.149))
    for (const side of [-1, 1]) {
      box(aluminum, i % 2 ? gray : silver, x + side * 0.036, 1.101, -0.652, 0.017, 1.243, 0.249, 0.006)
      repeat(3, (j) => box(metal, coil, x + side * 0.046, 0.528 + j * 0.578, -0.632, 0.008, 0.04, 0.141))
    }
    box(matte, gun, x, 1.105, -0.52, 0.087, 1.244, 0.044, 0.014)
    box(light, i % 2 ? 0x88dfee : 0xacffef, x, 1.105, -0.492, 0.046, 1.18, 0.022, 0.01)
    box(aluminum, chrome, x, 1.107, -0.479, 0.062, 0.262, 0.016, 0.005)
    stamp(1, gun, x, 1.109, -0.468, 0.254, 0.044, pi / 2)
    for (const side of [-1, 1]) {
      box(aluminum, silver, x, 1.104 + side * 0.567, -0.484, 0.078, 0.083, 0.028, 0.006)
      repeat(3, (j) =>
        box(matte, gun, x, 1.104 + side * (0.525 + 0.021 * j), -0.467, 0.055, 0.008, 0.004, 0, 0.33),
      )
    }
  })
  function header(x: number, y: number, pairs: number, angle = 0) {
    const h = pairs * 0.043 + 0.012
    box(matte, die, x, y, -0.805, 0.111, h, 0.141, 0, angle)
    for (const side of [-1, 1])
      repeat(pairs, (i) => {
        const a = side * 0.022,
          b = (i - (pairs - 1) * 0.5) * 0.043
        const u = x + a * Math.cos(angle) - b * Math.sin(angle),
          v = y + a * Math.sin(angle) + b * Math.cos(angle)
        box(matte, gun, u, v, -0.732, 0.035, 0.035, 0.012, 0, angle)
        box(metal, brass, u, v, -0.724, 0.011, 0.011, 0.01)
      })
  }
  header(0.265, 1.186, 12)
  header(0.26, 0.639, 4)
  header(-1.595, 1.78, 4, pi / 2)
  header(-1.806, 1.78, 4, pi / 2)
  for (const x of [-1.645, -1.17, -0.857, -0.452, 0.006]) header(x, -1.11, 5, pi / 2)
  // Controller packages, lower expansion rails, horizontal M.2 shields and chipset.
  for (const x of [-0.456, -0.42]) {
    repeat(7, (i) =>
      box(metal, i % 2 === 0 ? brass : gray, x, 0.612 + i * 0.125, -0.862, 0.021, 0.04, 0.015),
    )
  }
  for (const y of [-0.444, -0.55, -0.656, -0.762, -0.868]) cap(-1.932, y, 0.042)
  ic(-1.784, -0.853, 0.152, 0.161, 10)
  ic(0.094, 0.48, 0.147, 0.154, 9)
  ic(-0.048, -0.329, 0.248, 0.12)
  ic(-0.841, -0.945, 0.124, 0.11)
  ic(-1.083, -0.945, 0.124, 0.11)
  stamp(7, gray, -1.794, -0.848, -0.84, 0.191, 0.044)
  function rail(y: number, steel: boolean, length: number) {
    const center = -1.765 + length / 2
    box(steel ? metal : matte, steel ? gray : slot, center, y, -0.846, length, 0.085, 0.059)
    box(matte, rubber, center, y, -0.814, length - 0.038, 0.046, 0.011)
    for (const side of [-1, 1])
      box(
        steel ? metal : matte,
        steel ? chrome : gun,
        center,
        y + side * 0.034,
        -0.81,
        length,
        0.011,
        0.014,
      )
    repeat(Math.round(length * 28), (i) =>
      box(metal, brass, -1.726 + i * 0.035, y - 0.016, -0.804, 0.009, 0.009, 0.006),
    )
    box(matte, slot, center + length / 2 + 0.043, y, -0.831, 0.088, 0.076, 0.071, 0.009)
  }
  rail(0.237, true, 1.045)
  rail(-0.666, false, 1.023)
  rail(-0.937, false, 0.394)
  stamp(3, silver, -1.296, -0.757, -0.873, 0.346, 0.056)
  const m2 = (x: number, y: number, id: number) => {
    box(matte, slot, x, y, -0.847, 0.955, 0.188, 0.055)
    face(
      aluminum,
      silver,
      [
        [x - 0.459, y - 0.084],
        [x + 0.384, y - 0.084],
        [x + 0.453, y - 0.015],
        [x + 0.453, y + 0.081],
        [x - 0.398, y + 0.081],
        [x - 0.459, y + 0.02],
      ],
      -0.816,
      0.057,
    )
    repeat(7, (i) => box(metal, gun, x + 0.107 + i * 0.031, y, -0.751, 0.011, 0.122, 0.007, 0, -0.452))
    for (const side of [-1, 1]) bolt(x + side * 0.382, y, -0.748, 0.018)
    stamp(id, gun, x - 0.154, y, -0.748, 0.337, 0.069)
  }
  m2(-1.103, 0.514, 4)
  if (config.drives > 1) m2(-1.121, -0.494, 5)
  else ic(-0.74, -0.492, 0.138, 0.105)
  face(
    aluminum,
    gray,
    [
      [-0.555, -0.917],
      [-0.472, -0.996],
      [0.098, -0.996],
      [0.098, -0.518],
      [-0.022, -0.415],
      [-0.555, -0.415],
    ],
    -0.856,
    0.089,
  )
  repeat(12, (i) => box(aluminum, silver, -0.512 + i * 0.05, -0.709, -0.744, 0.032, 0.462, 0.053))
  face(
    aluminum,
    chrome,
    [
      [-0.484, -0.889],
      [-0.384, -0.959],
      [0.102, -0.959],
      [0.102, -0.824],
      [-0.376, -0.48],
      [-0.484, -0.48],
    ],
    -0.716,
    0.028,
  )
  repeat(3, (i) => box(metal, gun, -0.199, -0.795 - i * 0.021, -0.679, 0.401, 0.008, 0.008, 0, -0.609))
  bolt(-0.421, -0.888, -0.684)
  stamp(0, gun, -0.247, -0.84, -0.676, 0.608, 0.07, -0.58)
  repeat(4, (i) => {
    box(matte, slot, 0.228, -0.517 - i * 0.121, -0.801, 0.219, 0.109, 0.144, 0.006)
    box(matte, rubber, 0.341, -0.517 - i * 0.121, -0.801, 0.012, 0.064, 0.102)
    box(metal, brass, 0.35, -0.523 - i * 0.121, -0.815, 0.009, 0.018, 0.064)
  })
  // Socket, retention bracket, mounting posts and machined concentric pump cap.
  const cx = -0.89,
    cy = 1.03
  box(matte, die, cx, cy, -0.842, 0.742, 0.727, 0.069, 0.03)
  box(metal, gray, cx, cy, -0.784, 0.703, 0.683, 0.058, 0.016)
  box(matte, slot, cx, cy, -0.745, 0.556, 0.553, 0.042)
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const x = cx + sx * 0.343,
        y = cy + sy * 0.328
      barrel(metal, gun, x, y, -0.742, 0.048, 0.207)
      box(
        metal,
        gray,
        cx + sx * 0.281,
        cy + sy * 0.268,
        -0.649,
        0.106,
        0.205,
        0.033,
        0.013,
        -sx * sy * 0.79,
      )
      barrel(metal, chrome, x, y, -0.623, 0.04, 0.033)
      bolt(x, y, -0.601, 0.028)
    }
  stamp(2, gray, cx, 0.647, -0.858, 0.463, 0.054)
  barrel(metal, 0xbb7043, cx, cy, -0.706, 0.293, 0.085)
  barrel(matte, die, cx, cy, -0.545, 0.342, 0.249)
  repeat(5, (i) => ring(metal, gun, cx, cy, -0.636 + i * 0.027, 0.339, 0.008))
  barrel(aluminum, gray, cx, cy, -0.478, 0.359, 0.081)
  barrel(metal, gun, cx, cy, -0.43, 0.354, 0.052)
  ring(metal, chrome, cx, cy, -0.406, 0.338, 0.016)
  ring(light, 0x64eddb, cx, cy, -0.397, 0.318, 0.007)
  barrel(matte, rubber, cx, cy, -0.399, 0.305, 0.042)
  ring(metal, chrome, cx, cy, -0.376, 0.298, 0.006)
  ring(light, mint, cx, cy, -0.373, 0.283, 0.009)
  ring(light, ice, cx, cy, -0.369, 0.274, 0.003)
  barrel(metal, 0x0d2025, cx, cy, -0.375, 0.267, 0.024)
  // Tubes lift out of the board before crossing the DIMMs. Their last
  // vertical segments fit into the radiator header without entering its fan.
  for (const i of [0, 1]) {
    const k = i === 0 ? 1 : -1
    const y = cy - 0.024 + k * 0.091
    const x = 0.63 + i * 0.17
    const along = rot(0, 0, -pi / 2)
    barrel(matte, die, -0.544, y, -0.478, 0.081, 0.127, along)
    barrel(metal, gun, -0.496, y, -0.478, 0.087, 0.062, along)
    repeat(4, (j) =>
      barrel(metal, j === 3 ? gray : coil, -0.52 + j * 0.014, y, -0.478, 0.09, 0.007, along),
    )
    const path = new T.CatmullRomCurve3(
      [
        [-0.462, y, -0.478],
        [-0.407, y, -0.448],
        [-0.357, y - 0.017, -0.302],
        [-0.198, y - 0.091, -0.103 + i * 0.066],
        [0.15, 0.904 + k * 0.11, 0.022 + i * 0.066],
        [0.44 + i * 0.082, 1.066 + k * 0.078, 0.024 + i * 0.056],
        [x - 0.052, 1.395, -0.082 + i * 0.033],
        [x, 1.634, -0.272],
        [x, 1.818, -0.3],
      ].map(([u, v, w]) => new T.Vector3(u, v, w)),
    )
    hoses.append(new T.TubeGeometry(path, 46, 0.054, 12, false), 0xffffff, xyz, identity, unit)
    barrel(matte, rubber, x, 1.806, -0.3, 0.079, 0.146, identity)
    barrel(metal, gun, x, 1.776, -0.3, 0.076, 0.101, identity)
    repeat(4, (j) =>
      barrel(metal, j === 0 ? gray : coil, x, 1.735 + j * 0.022, -0.3, 0.078, 0.009, identity),
    )
  }
  matte.mesh(
    board,
    new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.19, roughness: 0.62 }),
    'PCB substrates and housings',
  )
  metal.mesh(
    board,
    new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.265 }),
    'Machined contacts and trim',
  )
  aluminum.mesh(board, brushed(), 'Brushed heat spreaders')
  light.mesh(
    board,
    new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    'Acrylic light guides',
  )
  labels.mesh(
    board,
    new T.MeshStandardMaterial({
      map: silk(config),
      vertexColors: true,
      alphaTest: 0.2,
      roughness: 0.41,
    }),
    'Laser etched markings',
  )
  hoses.mesh(
    board,
    new T.MeshStandardMaterial({ map: braid(), roughness: 0.65, metalness: 0.12 }),
    'Braided coolant lines',
  )

  // The luminous display sits under the polished lip. Its material adds
  // studio reflections to an emissive dial, without a transparent shell.
  const { ctx, texture } = surface(256, 256)
  const display = new T.Mesh(
    new T.CircleGeometry(0.263, 64),
    new T.MeshStandardMaterial({
      color: 0x0a1418,
      metalness: 0.33,
      roughness: 0.145,
      envMapIntensity: 0.39,
      emissive: 0xffffff,
      emissiveMap: texture,
    }),
  )
  display.name = 'CPU temperature'
  display.position.set(cx, cy, -0.36)
  board.add(display)
  let last = ''
  function update(temperature: number | undefined) {
    const label =
      temperature != null && Number.isFinite(temperature) ? String(Math.round(temperature)) + '°' : 'CPU'
    if (last === label) return
    last = label
    const shade = ctx.createRadialGradient(121, 136, 31, 128, 128, 129)
    shade.addColorStop(0, '#020a0d')
    shade.addColorStop(0.73, '#021318')
    shade.addColorStop(0.94, '#0b494b')
    shade.addColorStop(1, '#16706b')
    ctx.fillStyle = shade
    ctx.fillRect(0, 0, 256, 256)
    ctx.strokeStyle = '#8bddd4'
    ctx.lineWidth = 2
    repeat(60, (i) => {
      const a = (pi * i) / 30,
        r = i % 5 === 0 ? 104 : 110
      ctx.beginPath()
      ctx.moveTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r)
      ctx.lineTo(128 + Math.cos(a) * 115, 128 + Math.sin(a) * 115)
      ctx.stroke()
    })
    ctx.fillStyle = '#dffffd'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = '#32e5c77a'
    ctx.shadowBlur = 10
    if (label !== 'CPU') {
      ctx.font = '600 28px Arial'
      ctx.fillStyle = '#81f4e6'
      ctx.fillText('C P U', 128, 75)
      ctx.fillStyle = '#eefffb'
      ctx.font = 'bold 105px Arial'
      ctx.fillText(label, 134, 148, 193)
    } else {
      ctx.font = 'bold 72px Arial'
      ctx.fillText('CPU', 128, 130)
    }
    ctx.shadowBlur = 0
    texture.needsUpdate = true
  }
  update(undefined)
  return update
}
