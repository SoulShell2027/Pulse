import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const tau = Math.PI * 2

// Vertex tints let all fasteners and trim share the same draw as their housing.
// Keep the indexed normals on the impeller and on turned profiles intact.
class Parts {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private indices: number[] = []

  add(shape: T.BufferGeometry, tint: number, x = 0, y = 0, z = 0) {
    const offset = this.positions.length / 3
    const p = shape.getAttribute('position')
    const n = shape.getAttribute('normal')
    const c = new T.Color(tint)
    for (let i = 0; i < p.count; i++) {
      this.positions.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z)
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i))
      this.colors.push(c.r, c.g, c.b)
    }
    if (shape.index) {
      for (const i of shape.index.array) this.indices.push(i + offset)
    } else {
      for (let i = 0; i < p.count; i++) this.indices.push(i + offset)
    }
  }
  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, r = 0) {
    this.add(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), color, x, y, z)
  }
  finish() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    return g
  }
}

function turn(profile: [number, number][], segments = 56) {
  return new T.LatheGeometry(
    profile.map(([r, z]) => new T.Vector2(r, z)),
    segments,
  ).rotateX(Math.PI / 2)
}
function stud(r: number, h: number, sides = 12) {
  return new T.CylinderGeometry(r, r, h, sides).rotateX(Math.PI / 2)
}

// Chord and pitch taper towards the tip. A closed cambered airfoil section
// catches a thin edge reflection on both the inlet and the exhaust side.
function impeller() {
  const body = new Parts()
  const rings = 11,
    points = 10
  const xyz: number[] = [],
    ix: number[] = []
  for (let i = 0; i <= rings; i++) {
    const u = i / rings
    for (let j = 0; j < points; j++) {
      const a = (j * tau) / points
      const v = (1 - Math.cos(a)) * 0.5
      const radius = 0.153 + 0.377 * u - 0.021 * u ** 7 * (v * 2 - 1) ** 4
      const theta =
        0.085 * u - 0.62 * u * u + (v - 0.5) * (0.64 - 0.14 * u + 0.055 * Math.sin(Math.PI * u))
      const z =
        (v - 0.5) * (0.109 - 0.037 * u) +
        0.024 * Math.sin(Math.PI * v) +
        0.011 * (0.45 - u) +
        0.0042 * Math.sin(a)
      xyz.push(radius * Math.cos(theta), radius * Math.sin(theta), z)
      if (i === rings) continue
      const b = i * points + j,
        c = i * points + ((j + 1) % points)
      ix.push(b, b + points, c, c, b + points, c + points)
    }
  }
  const tip = rings * points
  for (let i = 1; i < points - 1; i++) ix.push(tip, tip + i + 1, tip + i)
  const blade = new T.BufferGeometry()
  blade.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  blade.setIndex(ix)
  blade.computeVertexNormals()
  for (let i = 0; i < 9; i++) {
    body.add(blade, 0x404b56)
    blade.rotateZ(tau / 9)
  }
  // A chamfered spindle, spun metal cap and fine concentric machining marks.
  body.add(
    turn(
      [
        [0, -0.068],
        [0.151, -0.068],
        [0.166, -0.057],
        [0.166, 0.06],
        [0.156, 0.073],
        [0, 0.073],
      ],
      40,
    ),
    0x222a35,
  )
  body.add(
    turn(
      [
        [0.146, 0.073],
        [0.14, 0.079],
        [0.132, 0.079],
        [0.129, 0.074],
      ],
      40,
    ),
    0x9faebd,
  )
  body.add(stud(0.12, 0.007, 40), 0x52606e, 0, 0, 0.075)
  body.add(
    turn(
      [
        [0.106, 0.0785],
        [0.104, 0.0795],
        [0.101, 0.0785],
      ],
      36,
    ),
    0x9eacbb,
  )
  body.add(stud(0.033, 0.005, 24), 0x293644, 0, 0, 0.08)
  return body.finish()
}

function housing(white: boolean) {
  const frame = new Parts()
  const trim = new Parts()
  const light = new Parts()
  // Open shroud with a radiused square perimeter and bell-mouthed inlet.
  const outline = new T.Shape()
  for (let i = 0; i < 4; i++) {
    const x = i === 0 || i === 3 ? 0.504 : -0.504
    const y = i < 2 ? 0.504 : -0.504
    for (let j = 0; j <= 5; j++) {
      const a = ((i + j / 5) * Math.PI) / 2
      const px = x + 0.091 * Math.cos(a),
        py = y + 0.091 * Math.sin(a)
      if (i === 0 && j === 0) outline.moveTo(px, py)
      else outline.lineTo(px, py)
    }
  }
  outline.closePath()
  const aperture = new T.Path()
  aperture.absarc(0, 0, 0.549, 0, tau, true)
  outline.holes.push(aperture)
  frame.add(
    new T.ExtrudeGeometry(outline, {
      depth: 0.162,
      curveSegments: 32,
      bevelSegments: 1,
      bevelSize: 0.007,
      bevelThickness: 0.009,
    }),
    white ? 0xe2e6eb : 0x1a222b,
    0,
    0,
    -0.081,
  )
  // The slim metal race and inset diffuser are visible from both directions.
  for (const face of [-1, 1]) {
    const orient = (shape: T.BufferGeometry) => (face === 1 ? shape : shape.rotateX(Math.PI))
    trim.add(
      orient(
        turn(
          [
            [0.585, 0.089],
            [0.583, 0.093],
            [0.553, 0.093],
            [0.548, 0.091],
            [0.543, 0.078],
          ],
          64,
        ),
      ),
      white ? 0xbcc8cd : 0x717e89,
    )
    frame.add(
      orient(
        turn(
          [
            [0.579, 0.093],
            [0.577, 0.094],
            [0.559, 0.094],
            [0.556, 0.093],
          ],
          64,
        ),
      ),
      0x0a111a,
    )
    light.add(
      orient(
        turn(
          [
            [0.581, 0.094],
            [0.578, 0.096],
            [0.556, 0.096],
            [0.553, 0.094],
          ],
          64,
        ),
      ),
      0xffffff,
    )
    for (const x of [-0.51, 0.51])
      for (const y of [-0.51, 0.51]) {
        frame.box(white ? 0xbcc4cc : 0x0b1015, x, y, face * 0.091, 0.155, 0.155, 0.022, 0.014)
        trim.add(stud(0.044, 0.005), 0x414952, x, y, face * 0.103)
        trim.add(stud(0.034, 0.007), 0x8b99a4, x, y, face * 0.107)
        frame.add(stud(0.017, 0.002, 6), 0x080e15, x, y, face * 0.111)
      }
  }
  // Low-profile edge rails visible through the case's side window.
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2
    const side = (parts: Parts, color: number, width: number, z: number, depth: number) => {
      const b = new T.BoxGeometry(width, 0.004, depth)
      b.translate(0, parts === frame ? 0.601 : 0.603, z).rotateZ(angle)
      parts.add(b, color)
    }
    side(frame, white ? 0xb1bec6 : 0x090f16, 0.965, 0, 0.109)
    side(trim, white ? 0xe0e9ec : 0x697783, 0.974, 0.059, 0.008)
    side(trim, white ? 0xced9e1 : 0x43505d, 0.974, -0.059, 0.008)
    side(light, white ? 0xffffff : 0x80a5a3, 0.77, 0.021, 0.009)
    side(trim, white ? 0x8d98a5 : 0x2c3741, 0.76, -0.018, 0.018)
  }
  // Four fixed motor supports behind the swept blades.
  for (let i = 0; i < 4; i++) {
    const rib = new T.BoxGeometry(0.426, i === 0 ? 0.056 : 0.037, 0.026)
    rib.translate(0.34, 0.069, -0.078).rotateZ(Math.PI * (i * 0.5 + 0.22))
    frame.add(rib, white ? 0xc3cdd4 : 0x202933)
  }
  frame.add(stud(0.157, 0.024, 36), 0x202932, 0, 0, -0.084)
  trim.add(stud(0.127, 0.004, 36), 0x475563, 0, 0, -0.097)
  frame.add(stud(0.114, 0.006, 36), 0x111922, 0, 0, -0.099)
  return { frame: frame.finish(), trim: trim.finish(), light: light.finish() }
}

function radiator(white: boolean) {
  const rack = new Parts()
  // Folded core, two header tanks and rolled side rails. The fins have depth
  // so the spacing foreshortens naturally as the case is turned.
  rack.box(0x0c1117, -0.065, 2.194, 0.065, 3.51, 0.116, 1.308)
  const fin = new T.BoxGeometry(0.012, 0.172, 1.312)
  for (let i = 0; i < 108; i++) rack.add(fin, 0x313b45, -1.786 + i * 0.03216, 2.194, 0.065)
  for (const end of [-1, 1]) {
    const x = -0.065 + end * 1.82
    rack.box(white ? 0xdae0e5 : 0x212933, x, 2.199, 0.065, 0.21, 0.215, 1.39, 0.035)
    rack.box(0x56616b, x, 2.306, 0.065, 0.12, 0.006, 1.25)
    for (const z of [-0.51, 0.64]) {
      rack.add(stud(0.042, 0.009).rotateX(-Math.PI / 2), 0x83919b, x, 2.304, z)
      rack.add(stud(0.018, 0.004, 6).rotateX(-Math.PI / 2), 0x111923, x, 2.308, z)
    }
  }
  for (const z of [-0.602, 0.732]) {
    rack.box(white ? 0xdce2e7 : 0x222a35, -0.065, 2.196, z, 3.58, 0.213, 0.093, 0.013)
    rack.box(0x71818f, -0.065, 2.28, z, 3.55, 0.011, 0.094)
    rack.box(white ? 0xb7c5d0 : 0x111922, -0.065, 2.178, z, 3.49, 0.108, 0.095)
    rack.box(0x394450, -0.065, 2.135, z, 3.5, 0.008, 0.096)
  }
  for (const z of [-0.307, 0.667]) {
    rack.box(white ? 0xb6bdc7 : 0x242d36, -0.065, 2.113, z, 3.66, 0.035, 0.092)
  }
  // Manifold at the rear edge. The hose centerlines leave at y=1.88.
  rack.box(white ? 0xc4ccd4 : 0x1c242c, 0.715, 2.021, -0.428, 0.328, 0.18, 0.37, 0.024)
  for (const x of [0.63, 0.8]) {
    rack.add(stud(0.074, 0.06, 16).rotateX(Math.PI / 2), 0x303c49, x, 1.916, -0.3)
    rack.add(stud(0.072, 0.015, 16).rotateX(Math.PI / 2), 0x9cabb4, x, 1.901, -0.3)
    rack.add(stud(0.062, 0.014, 16).rotateX(Math.PI / 2), 0x141a22, x, 1.887, -0.3)
  }
  return rack.finish()
}

export function createPCCooling(root: T.Group, white = false, open = false) {
  const placements = [
    ...[1.33, 0, -1.33].map((y) => [2.04, y, 0.05, 1.23]),
    [-2.09, 1.09, 0.18, 1.18],
    ...[-1.34, -0.065, 1.21].map((x) => [x, 1.99, 0.18, 1.155]),
  ]
  const poses = placements
    .map(([x, y, z, width], i) => {
      const matrix =
        i < 4 ? new T.Matrix4().makeRotationY(Math.PI / 2) : new T.Matrix4().makeRotationX(Math.PI / 2)
      return matrix.scale(new T.Vector3().setScalar(width / 1.21)).setPosition(x, y, z)
    })
    .slice(open ? 4 : 0)
  const metal = (roughness: number, metalness: number) =>
    new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness })
  function batch(shape: T.BufferGeometry, material: T.Material) {
    const o = new T.InstancedMesh(shape, material, poses.length)
    poses.forEach((m, i) => o.setMatrixAt(i, m))
    root.add(o)
    return o
  }
  const { frame, trim, light } = housing(white)
  batch(frame, metal(0.46, 0.43))
  batch(trim, metal(0.29, 0.82))
  const cool = new T.Color(0x7eded3),
    warm = new T.Color(0xffc6a1)
  const diffuser = new T.MeshBasicMaterial({ color: cool, vertexColors: true, toneMapped: false })
  batch(light, diffuser)
  // A low intensity halo on each diffuser. Shared instancing keeps it to one
  // transparent draw and lets the grille and impellers occlude the light.
  const halo = new T.MeshBasicMaterial({
    color: cool,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  })
  halo.forceSinglePass = true
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [point, color] of [
    [0, '#fff0'],
    [0.64, '#fff1'],
    [0.78, '#fff4'],
    [0.835, '#fffe'],
    [0.89, '#fff2'],
    [1, '#fff0'],
  ] as const)
    glow.addColorStop(point, color)
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 256, 256)
  halo.map = new T.CanvasTexture(canvas)
  const face = new T.PlaneGeometry(1.36, 1.36).translate(0, 0, 0.111)
  batch(face, halo).renderOrder = 1
  const rotors = batch(impeller(), metal(0.35, 0.64))
  rotors.instanceMatrix.setUsage(T.DynamicDrawUsage)
  // Bound the circular blade sweep once, before applying individual phases.
  // Rotating the corners of a rotor's local box would oversize the case.
  rotors.computeBoundingBox()
  rotors.boundingBox?.expandByScalar(0.005)
  root.add(new T.Mesh(radiator(white), metal(0.37, 0.62)))
  const spin = new T.Matrix4(),
    matrix = new T.Matrix4()
  let phase = 0
  function place() {
    poses.forEach((pose, i) => {
      spin.makeRotationZ(phase + i * 0.241)
      rotors.setMatrixAt(i, matrix.multiplyMatrices(pose, spin))
    })
    rotors.instanceMatrix.needsUpdate = true
  }
  place()
  return (dt: number, fan: number, heat: number) => {
    diffuser.color.copy(cool).lerp(warm, T.MathUtils.clamp(heat, 0, 1))
    halo.color.copy(diffuser.color)
    if (!(fan > 0 && dt > 0)) return
    // A deliberately slowed indication of relative speed to prevent aliasing.
    phase = (phase + dt * Math.min(fan, 1) * 4.8) % tau
    place()
  }
}
