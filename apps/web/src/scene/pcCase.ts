import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type Enclosure = 'graphite' | 'porcelain' | 'frame'

function drawing(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  paint(ctx)
  const tex = new T.CanvasTexture(canvas)
  tex.anisotropy = 4
  return tex
}

function screen(white: boolean, holes: number) {
  const map = drawing(64, 64, (c) => {
    c.fillStyle = 'white'
    c.fillRect(0, 0, 64, 64)
    c.fillStyle = 'black'
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        c.beginPath()
        c.arc(32 + i * 64, 32 + j * 64, 28, 0, Math.PI * 2)
        c.fill()
      }
    }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(holes, holes * 2.14)
  const mat = new T.MeshStandardMaterial({
    color: white ? 0xa7afb5 : 0x13191e,
    roughness: 0.44,
    metalness: 0.58,
    alphaMap: map,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  })
  return mat
}

// All positions are in decimetres. Batch the fixed elements so trim screws,
// vents and cable combs have no per-frame draw-call cost.
export function housing(root: T.Group, variant: Enclosure) {
  const white = variant === 'porcelain',
    open = variant === 'frame'
  const iron = (color: number, metalness = 0.72, roughness = 0.32) =>
    new T.MeshStandardMaterial({ color, metalness, roughness })
  const coat = iron(white ? 0xe3e6e5 : open ? 0x41494c : 0x262c33, white ? 0.26 : 0.65, 0.33)
  const tray = iron(white ? 0xc1c6c8 : 0x171d22, 0.34, 0.55)
  const black = iron(0x090d12, 0.22, 0.56)
  const bevel = iron(white ? 0xf2f4f4 : open ? 0xd69b61 : 0x7e8c94, 0.77, 0.22)
  const screwMat = iron(0xacbac4, 0.93, 0.19)
  const slots = iron(white ? 0x909a9f : 0x101316, 0.31, 0.68)
  const gold = iron(0xbb8651, 0.75, 0.25)
  const neon = new T.MeshBasicMaterial({ color: open ? 0xffbb77 : 0x75ffeb })
  const batches = new Map<T.Material, T.BufferGeometry[]>()
  function push(geometry: T.BufferGeometry, mat: T.Material) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    if (g !== geometry) geometry.dispose()
    const items = batches.get(mat) ?? []
    items.push(g)
    batches.set(mat, items)
  }
  function rect(
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    round = 0,
  ) {
    const g = round ? new RoundedBoxGeometry(w, h, d, 1, round) : new T.BoxGeometry(w, h, d)
    push(g.translate(x, y, z), mat)
  }
  function disc(
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    axis: 'x' | 'y' | 'z' = 'z',
    sides = 20,
  ) {
    const g = new T.CylinderGeometry(r, r, h, sides)
    if (axis === 'z') g.rotateX(Math.PI / 2)
    else if (axis === 'x') g.rotateZ(Math.PI / 2)
    push(g.translate(x, y, z), mat)
  }
  function bolt(x: number, y: number, z: number, r = 0.037) {
    disc(black, x, y, z, r * 1.28, 0.02)
    disc(screwMat, x, y, z + 0.016, r, 0.021)
    disc(black, x, y, z + 0.028, r * 0.5, 0.007, 'z', 6)
  }
  function wire(mat: T.Material, points: number[][], r: number) {
    const curve = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)))
    push(new T.TubeGeometry(curve, 26, r, 7, false), mat)
  }
  // Rear cable tray, grommets and supply loom.
  rect(tray, -0.38, 0.24, -1.006, 3.73, 4.01, 0.092, 0.04)
  rect(coat, -0.86, 0.31, -0.952, 2.68, 3.32, 0.052, 0.026)
  for (const y of [-0.82, 0.32, 1.45]) {
    rect(slots, 1.06, y, -0.932, 0.51, 0.81, 0.057, 0.029)
    rect(black, 1.06, y, -0.9, 0.36, 0.68, 0.02, 0.01)
    for (let i = 0; i < 8; i++) rect(slots, 1.06, y - 0.24 + i * 0.073, -0.882, 0.32, 0.012, 0.021)
  }
  for (let i = 0; i < 10; i++) {
    const y = 0.52 + 0.036 * i
    wire(
      i === 1 || i === 8 ? bevel : black,
      [
        [0.312, y, -0.83],
        [0.4, y, -0.39],
        [0.63, y + 0.04, -0.28],
        [0.88, y - 0.08, -0.42],
        [1.06, y - 0.22, -0.9],
      ],
      0.018,
    )
  }
  rect(black, 0.322, 0.68, -0.67, 0.135, 0.41, 0.33, 0.016)
  rect(tray, 0.52, 0.725, -0.287, 0.085, 0.421, 0.076, 0.014)
  for (let i = 0; i < 3; i++)
    wire(
      black,
      [
        [-1.6 + i * 0.038, 1.69, -0.78],
        [-1.62 + i * 0.038, 1.78, -0.62],
        [-1.63 + i * 0.038, 1.83, -0.94],
      ],
      0.027,
    )
  for (const x of [-1.85, 1.75]) {
    for (const z of [-0.77, 0.77]) {
      disc(black, x, -2.48, z, 0.19, 0.16, 'y')
      disc(bevel, x, -2.441, z, 0.191, 0.032, 'y')
    }
  }
  // A vented power supply tunnel, folded lips, lower rails and a small maker plate.
  rect(coat, open ? -0.86 : -0.2, -1.827, 0, open ? 2.46 : 3.91, 0.94, 1.99, 0.044)
  rect(tray, -0.52, -1.354, 0.06, 3.31, 0.053, 1.94, 0.018)
  rect(black, -0.49, -1.31, -0.03, 2.64, 0.034, 1.39, 0.01)
  for (let i = 0; i < 43; i++) rect(coat, -1.78 + i * 0.0615, -1.285, -0.03, 0.025, 0.024, 1.404, 0.008)
  for (let i = 0; i < 25; i++) {
    const x = -1.95 + i * 0.058
    rect(slots, x, -1.8, 1.003, 0.023, 0.444, 0.012, 0.006)
  }
  rect(black, open ? -0.15 : 1.16, -1.825, 1.008, 0.87, 0.339, 0.025, 0.013)
  const print = drawing(512, 160, (c) => {
    c.fillStyle = '#12181c'
    c.fillRect(0, 0, 512, 160)
    c.font = '600 59px Segoe UI'
    c.textBaseline = 'middle'
    c.fillStyle = '#c6d6d9'
    c.fillText('P  U  L  S  E', 116, 80)
    c.strokeStyle = '#80ecdb'
    c.lineWidth = 5
    c.beginPath()
    c.moveTo(32, 82)
    c.lineTo(50, 82)
    c.lineTo(61, 56)
    c.lineTo(77, 102)
    c.lineTo(86, 82)
    c.lineTo(105, 82)
    c.stroke()
  })
  print.colorSpace = T.SRGBColorSpace
  push(
    new T.PlaneGeometry(0.84, 0.264).translate(open ? -0.15 : 1.16, -1.825, 1.024),
    new T.MeshBasicMaterial({ map: print }),
  )
  rect(neon, -0.89, -1.415, 1.008, 2.27, 0.012, 0.012)
  for (const y of [-1.29, 0.05, 1.56]) bolt(1.395, y, -0.929)
  // Rear expansion covers, back of PCI slots and exposed fasteners.
  for (let i = 0; i < 5; i++) {
    rect(coat, -2.124, -0.45 - i * 0.177, -0.2, 0.1, 0.144, 1.19, 0.018)
    for (let j = 0; j < 9; j++)
      rect(black, -2.065, -0.45 - i * 0.177, -0.7 + j * 0.125, 0.014, 0.072, 0.084, 0.006)
  }
  rect(coat, -2.11, -0.43, 0.42, 0.16, 1.72, 0.106, 0.012)
  for (let i = 0; i < 9; i++) bolt(-2.11, 0.262 - i * 0.174, 0.493, 0.027)
  let glass: T.Mesh | undefined
  if (!open) {
    rect(coat, 0, -2.34, 0, 4.59, 0.14, 2.33, 0.049)
    rect(coat, 0.01, 0.03, -1.116, 4.52, 4.58, 0.113, 0.05)
    rect(coat, 0, 2.359, 0, 4.59, 0.12, 2.336, 0.043)
    rect(black, -0.11, 2.418, 0.063, 3.92, 0.018, 1.55)
    for (let i = 0; i < 56; i++) rect(coat, -2.045 + i * 0.071, 2.436, 0.063, 0.034, 0.026, 1.554, 0.007)
    for (const x of [-2.221, 2.21])
      for (const z of [-1.069, 1.069]) {
        rect(coat, x, 0, z, 0.15, 4.652, 0.152, 0.039)
        rect(bevel, x, 0, z > 0.5 ? 1.153 : -1.153, 0.037, 4.651, 0.013, 0.005)
      }
    rect(coat, -2.254, 0, -0.026, 0.056, 4.565, 2.102, 0.018)
    rect(tray, 1.628, 0, -0.943, 0.376, 4.48, 0.208, 0.03)
    rect(black, 1.629, 0, -0.818, 0.024, 4.48, 0.046)
    for (let i = 0; i < 3; i++) rect(coat, 1.744, 1.48 - 0.46 * i, -0.799, 0.074, 0.345, 0.064, 0.022)
    for (const z of [1.101, -1.101]) {
      for (const y of [2.282, -2.263]) rect(coat, 0, y, z, 4.536, 0.159, 0.118, 0.026)
    }
    // Perforated front bezel. A transparent pattern keeps all intake rotors visible.
    const grille = new T.Mesh(new T.PlaneGeometry(1.78, 4.258), screen(white, 46))
    grille.position.set(2.279, 0, 0.01)
    grille.rotation.y = Math.PI / 2
    root.add(grille)
    for (const z of [-0.967, 0.987]) {
      rect(coat, 2.25, 0, z, 0.236, 4.644, 0.193, 0.04)
      rect(bevel, 2.37, 0, z, 0.012, 4.468, 0.022)
    }
    for (const y of [-2.214, 2.214]) rect(coat, 2.257, y, 0.014, 0.22, 0.238, 2.085, 0.05)
    rect(neon, 2.359, 0.092, 0.899, 0.025, 3.99, 0.017)
    for (const x of [-2.22, 2.21]) for (const y of [-2.19, 2.19]) bolt(x, y, 1.163, 0.047)
    for (const x of [-2.105, 2.096]) rect(black, x, 0, 1.148, 0.034, 4.45, 0.052, 0.009)
    const sheen = drawing(256, 256, (c) => {
      const g = c.createLinearGradient(0, 0, 256, 160)
      for (const [point, color] of [
        [0, '#eee'],
        [0.37, '#252525'],
        [0.375, '#666'],
        [0.53, '#181818'],
        [0.86, '#292929'],
        [1, '#888'],
      ] as const)
        g.addColorStop(point, color)
      c.fillStyle = g
      c.fillRect(0, 0, 256, 256)
    })
    const pane = new T.MeshPhysicalMaterial({
      color: white ? 0xd9faff : 0x99cedc,
      roughness: 0.09,
      metalness: 0.13,
      opacity: 0.17,
      alphaMap: sheen,
      transparent: true,
      depthWrite: false,
      clearcoat: 0.7,
    })
    glass = new T.Mesh(new T.PlaneGeometry(4.313, 4.43), pane)
    glass.position.set(0, 0, 1.156)
    glass.renderOrder = 4
    root.add(glass)
    // A power key, two Type-A openings, one Type-C slot and a narrow status strip.
    disc(black, 2.152, 2.429, -0.43, 0.105, 0.028, 'y')
    disc(neon, 2.152, 2.445, -0.43, 0.083, 0.008, 'y')
    disc(coat, 2.152, 2.455, -0.43, 0.065, 0.021, 'y')
    for (const z of [0.06, 0.265, 0.495]) rect(black, 2.152, 2.434, z, 0.145, 0.025, 0.062, 0.01)
    for (const z of [0.06, 0.265]) rect(neon, 2.152, 2.443, z, 0.098, 0.009, 0.02)
    rect(bevel, -2.294, -1.68, 0, 0.05, 0.79, 1.48, 0.024)
    rect(black, -2.323, -1.68, 0, 0.02, 0.735, 1.41)
    for (let y = 0; y < 12; y++) rect(tray, -2.351, -1.987 + y * 0.055, -0.199, 0.02, 0.022, 0.851)
  } else {
    // Open bench: a lower sled, tubular roll bars, bolted radiator cradle
    // and exposed power leads in place of the side walls.
    for (const z of [-0.91, 0.91]) {
      rect(coat, -0.06, -2.34, z, 4.29, 0.174, 0.185, 0.048)
      rect(bevel, -0.06, -2.313, z, 4.264, 0.024, 0.199)
    }
    for (const x of [-2.106, 1.872]) {
      rect(coat, x, -2.329, 0, 0.21, 0.178, 2.172, 0.036)
      rect(coat, x, 2.314, 0.027, 0.21, 0.158, 2.066, 0.026)
      rect(black, x, 0, -0.989, 0.182, 4.59, 0.181, 0.022)
      for (const z of [-1.007, -0.9]) rect(bevel, x, 0.014, z, 0.061, 4.499, 0.037, 0.009)
      for (const y of [-2.29, 2.309]) {
        rect(gold, x, y, 1.042, 0.202, 0.16, 0.093, 0.022)
        bolt(x, y, 1.101, 0.046)
      }
      wire(
        coat,
        [
          [x, -2.33, 0.88],
          [x, -2.29, 1.12],
          [x, -2.06, 1.2],
          [x, -1.48, 1.2],
          [x, -1.26, 1.06],
          [x, -1.16, 0.82],
        ],
        0.063,
      )
      rect(bevel, x, -1.16, 0.04, 0.142, 0.126, 1.593, 0.032)
      wire(
        coat,
        [
          [x, 2.27, 0.71],
          [x, 2.25, 1.01],
          [x, 2.1, 1.13],
          [x, 1.82, 1.13],
          [x, 1.64, 0.96],
          [x, 1.59, 0.68],
        ],
        0.065,
      )
      rect(bevel, x, 1.59, -0.062, 0.134, 0.135, 1.514, 0.022)
    }
    for (let i = 0; i < 9; i++)
      wire(
        i === 2 || i === 6 ? gold : black,
        [
          [0.34, -1.98, 0.56 - 0.04 * i],
          [0.923, -2, 0.66 - 0.042 * i],
          [1.389, -1.837, 0.621 - 0.041 * i],
          [1.64, -1.163, 0.344 - 0.046 * i],
          [1.564, -0.6, -0.812],
          [1.27, 0.01, -0.993],
        ],
        0.026,
      )
    for (const z of [0.42, -0.21]) rect(coat, 1.21, -2.308, z, 1.73, 0.094, 0.124, 0.04)
    for (const y of [-2.25, 2.285]) rect(bevel, -0.08, y, -1.059, 4.08, 0.078, 0.147, 0.027)
  }
  for (const [mat, geos] of batches) {
    const joined = mergeGeometries(geos)
    geos.forEach((g) => g.dispose())
    root.add(new T.Mesh(joined, mat))
  }
  return { neon, glass }
}
