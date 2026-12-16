import * as T from 'three'

export function group(parent: T.Object3D, x = 0, y = 0, z = 0) {
  const part = new T.Group()
  parent.add(part)
  part.position.set(x, y, z)
  return part
}

export function mesh(parent: T.Object3D, shape: T.BufferGeometry, mat: T.Material, x = 0, y = 0, z = 0) {
  const part = new T.Mesh(shape, mat)
  parent.add(part)
  part.position.set(x, y, z)
  return part
}

export function metal(color: number, roughness = 0.32, metalness = 0.66) {
  return new T.MeshStandardMaterial({ color, roughness, metalness })
}

// The unibody has a broad radius in plan view and a much smaller chamfer in profile.
// Keep both independent and supply smooth normals so softbox reflections wrap around the corners.
export function blank(w: number, h: number, d: number, radius: number, edge = 0.018) {
  const xyz: number[] = [],
    normals: number[] = [],
    indices: number[] = []
  const r = Math.min(radius, w / 2, d / 2)
  const bevel = Math.min(h * 0.45, r * 0.85, edge)
  const steps = r > 0.25 ? 22 : 7
  const n = 4 * (steps + 1)
  for (const sign of [-1, 1]) {
    for (let j = 0; j <= 3; j++) {
      const a = (Math.PI / 6) * (sign > 0 ? j : j - 3)
      const y = sign * (h / 2 - bevel) + Math.sin(a) * bevel
      const ring = r - bevel + Math.cos(a) * bevel
      for (let k = 0; k < 4; k++) {
        const cx = (w / 2 - r) * (k === 0 || k === 3 ? 1 : -1)
        const cz = (d / 2 - r) * (k < 2 ? 1 : -1)
        for (let i = 0; i <= steps; i++) {
          const u = ((k + i / steps) * Math.PI) / 2
          const x = Math.cos(u),
            z = Math.sin(u)
          xyz.push(cx + x * ring, y, cz + z * ring)
          normals.push(x * Math.cos(a), Math.sin(a), z * Math.cos(a))
        }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n
    indices.push(8 * n, i, next, 8 * n + 1, 7 * n + next, 7 * n + i)
    for (let j = 0; j < 7; j++) {
      const a = i + n * j,
        b = next + n * j
      indices.push(a, a + n, b, b, a + n, b + n)
    }
  }
  xyz.push(0, -h / 2, 0, 0, h / 2, 0)
  normals.push(0, -1, 0, 0, 1, 0)
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geo.setIndex(indices)
  return geo
}

export function paint(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  draw(ctx)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function decal(
  parent: T.Object3D,
  map: T.Texture,
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  flat = false,
) {
  const layer = mesh(
    parent,
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
    x,
    y,
    z,
  )
  if (flat) layer.rotation.x = -Math.PI / 2
  return layer
}

export function perforations(
  parent: T.Object3D,
  width: number,
  height: number,
  rows: number,
  x: number,
  y: number,
  z: number,
  flat = false,
) {
  const cols = Math.round((width / height) * rows)
  const pattern = paint(cols * 12, rows * 12, (ctx) => {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const cx = 4 + i * 12 + 4 * (j % 2),
          cy = 6 + j * 12
        ctx.beginPath()
        ctx.arc(cx, cy + 1, 4.65, 0, Math.PI * 2)
        ctx.fillStyle = '#efefef'
        ctx.fill()
        ctx.beginPath()
        ctx.arc(cx, cy, 4.65, 0, Math.PI * 2)
        ctx.fillStyle = '#15181b'
        ctx.fill()
      }
    }
  })
  decal(parent, pattern, width, height, x, y, z, flat)
}

export function sockets() {
  const trim = metal(0x939aa3, 0.26)
  const rim = metal(0x363a42, 0.56)
  const contacts = metal(0xd8ae72)
  const dark = metal(0x07080b, 0.85, 0.1)
  // Outside is local +Z, so the same machined sockets fit the back, front and laptop edges.
  function pill(
    parent: T.Group,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    radius = h / 2,
  ) {
    mesh(parent, blank(w, 0.012, h, radius, 0.003), mat, x, y, z).rotation.x = Math.PI / 2
  }
  function circle(parent: T.Group, mat: T.Material, x: number, y: number, z: number, radius: number) {
    mesh(parent, new T.CircleGeometry(radius, 40), mat, x, y, z)
  }
  function connector(parent: T.Group, x: number, w: number, h: number, radius: number) {
    pill(parent, trim, x, 0, 0, w + 0.034, h + 0.034, radius + 0.017)
    pill(parent, rim, x, 0, 0.007, w + 0.015, h + 0.015, radius + 0.0075)
    pill(parent, dark, x, 0, 0.014, w, h, radius)
  }
  function usbC(parent: T.Group, x: number) {
    connector(parent, x, 0.336, 0.119, 0.059)
    pill(parent, trim, x, 0, 0.021, 0.239, 0.021)
    pill(parent, rim, x, 0.004, 0.027, 0.231, 0.014)
  }
  function usbA(parent: T.Group, x: number) {
    connector(parent, x, 0.41, 0.169, 0.023)
    pill(parent, rim, x, 0.036, 0.022, 0.35, 0.061, 0.009)
  }
  function audio(parent: T.Group, x: number) {
    circle(parent, trim, x, 0, 0.004, 0.09)
    circle(parent, dark, x, 0, 0.009, 0.071)
  }
  function sd(parent: T.Group, x: number) {
    connector(parent, x, 0.76, 0.079, 0.028)
  }
  function magnetic(parent: T.Group, x: number) {
    connector(parent, x, 0.56, 0.135, 0.055)
    pill(parent, rim, x, 0, 0.019, 0.48, 0.096)
    for (let i = -2; i <= 2; i++) circle(parent, contacts, x + i * 0.079, 0, 0.028, 0.023)
  }
  function hdmi(parent: T.Group, x: number) {
    const port = new T.Shape()
    port.moveTo(-0.264, 0.11)
    for (const [px, py] of [
      [-0.264, -0.035],
      [-0.19, -0.11],
      [0.19, -0.11],
      [0.264, -0.035],
      [0.264, 0.11],
    ])
      port.lineTo(px, py)
    const shape = new T.ShapeGeometry(port)
    mesh(parent, shape, trim, x, 0, 0.006).scale.set(1.07, 1.16, 1)
    mesh(parent, shape, dark, x, 0, 0.012)
    pill(parent, rim, x, 0, 0.02, 0.4, 0.04, 0.01)
  }
  function ethernet(parent: T.Group, x: number) {
    connector(parent, x, 0.515, 0.32, 0.018)
    pill(parent, dark, x, -0.18, 0.022, 0.28, 0.07, 0.005)
    for (let i = 0; i < 8; i++) {
      mesh(parent, new T.BoxGeometry(0.017, 0.108, 0.01), contacts, x - 0.1575 + i * 0.045, 0.09, 0.025)
    }
  }
  function power(parent: T.Group, x: number, round = false) {
    if (round) {
      circle(parent, trim, x, 0, 0.004, 0.33)
      circle(parent, dark, x, 0, 0.009, 0.31)
      for (let j = 0; j < 3; j++)
        mesh(
          parent,
          new T.BoxGeometry(0.036, 0.12, 0.01),
          trim,
          x + 0.15 * (j - 1),
          j === 1 ? 0.14 : -0.06,
          0.02,
        )
      return
    }
    for (const dx of [-0.126, 0.126]) {
      circle(parent, dark, x + dx, 0, 0.008, 0.153)
      circle(parent, trim, x + dx, 0, 0.016, 0.039)
    }
  }
  return { usbC, usbA, audio, sd, magnetic, hdmi, ethernet, power }
}

// A dark inset with a specular edge reads as polished metal from either side.
export function badge(parent: T.Group, y: number) {
  const fruit = new T.Shape()
  fruit.moveTo(0, 0.34)
  fruit.bezierCurveTo(-0.18, 0.395, -0.29, 0.45, -0.44, 0.27)
  fruit.bezierCurveTo(-0.63, 0.05, -0.42, -0.39, -0.27, -0.5)
  fruit.bezierCurveTo(-0.17, -0.58, -0.13, -0.48, 0, -0.48)
  fruit.bezierCurveTo(0.14, -0.48, 0.18, -0.58, 0.28, -0.5)
  fruit.bezierCurveTo(0.37, -0.43, 0.45, -0.3, 0.48, -0.21)
  fruit.bezierCurveTo(0.265, -0.12, 0.25, 0.14, 0.445, 0.255)
  fruit.bezierCurveTo(0.32, 0.43, 0.18, 0.41, 0, 0.34)
  const leaf = new T.Shape()
  leaf.moveTo(0, 0.39)
  leaf.bezierCurveTo(-0.02, 0.52, 0.1, 0.675, 0.255, 0.69)
  leaf.bezierCurveTo(0.26, 0.54, 0.15, 0.385, 0, 0.39)
  const mark = mesh(
    parent,
    new T.ShapeGeometry([fruit, leaf], 24),
    metal(0x22252b, 0.14, 0.65),
    0,
    y,
    0.047,
  )
  mark.rotation.x = -Math.PI / 2
  return mark
}
