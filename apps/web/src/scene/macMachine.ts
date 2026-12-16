import * as T from 'three'
import { openMac } from './sceneViews'
import { studio } from './card'
import { field } from './light'
import type { Artwork, Frame } from './engine'
import { macFamily } from '../hostNames'
import type { SceneSpec } from './scenePlan'
import { badge, blank, decal, group, mesh, metal, paint, perforations, sockets } from './macMachineParts'

function display(glass: T.Group, spec: SceneSpec) {
  const texture = paint(1200, 760, () => {})
  const screen = decal(glass, texture, 7.55, 4.78, 0, 2.54, 0.08)
  screen.material.transparent = false
  screen.material.depthWrite = true
  const ctx = (texture.image as HTMLCanvasElement).getContext('2d')!
  let last = ''
  return (f: Frame) => {
    const readings = [f.activity?.cpu, f.activity?.gpu, f.activity?.memory]
    const stamp = readings.map((v) => (v == null ? '' : Math.round(v * 100))).join('/')
    if (last === stamp) return
    last = stamp
    const bg = ctx.createRadialGradient(610, 310, 30, 580, 340, 740)
    bg.addColorStop(0, '#174440')
    bg.addColorStop(1, '#04141b')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, 1200, 760)
    ctx.textAlign = 'center'
    ctx.fillStyle = '#eefffc'
    ctx.font = '600 58px Arial'
    ctx.fillText('Pulse', 600, 156)
    ctx.font = '400 29px Arial'
    ctx.fillStyle = '#aed6ce'
    ctx.fillText(spec.cpu, 600, 212, 1000)
    readings.forEach((v, i) => {
      const x = 266 + i * 334
      const tint = ['#7df8d0', '#ffb27b', '#a6c3ff'][i]
      ctx.beginPath()
      ctx.arc(x, 418, 124, 0, Math.PI * 2)
      ctx.strokeStyle = '#ffffff25'
      ctx.lineWidth = 13
      ctx.stroke()
      if (v != null && v > 0) {
        ctx.beginPath()
        ctx.arc(x, 418, 124, -Math.PI / 2, Math.PI * 2 * v - Math.PI / 2)
        ctx.strokeStyle = tint
        ctx.lineCap = 'round'
        ctx.stroke()
      }
      ctx.fillStyle = '#e7fffc'
      ctx.font = '600 55px Arial'
      ctx.fillText(v == null ? '—' : Math.round(v * 100) + '%', x, 438)
      ctx.font = '600 30px Arial'
      ctx.fillStyle = tint
      ctx.fillText(['CPU', 'GPU', 'Memory'][i], x, 622)
    })
    texture.needsUpdate = true
  }
}

function macBook(deck: T.Group, base: T.Group, spec: SceneSpec, silver: T.Material) {
  const dark = metal(0x090d12, 0.41, 0.28),
    seam = metal(0x6d727c)
  const air = macFamily(spec.model) === 'MacBook Air'
  const width = 7.84,
    depth = 5.32,
    h = air ? 0.22 : 0.29
  mesh(base, blank(width, h * 0.38, depth, 0.32, 0.046), silver, 0, -h * 0.36)
  mesh(base, blank(width - 0.24, 0.048, depth - 0.21, 0.23), dark, 0, -h * 0.2)
  mesh(deck, blank(width, h * 0.72, depth, 0.32, 0.036), silver, 0, h * 0.15)
  const surface = h * 0.51
  mesh(deck, blank(6.34, 0.04, 2.4, 0.092), dark, 0, surface, -1.01)
  mesh(deck, blank(3.08, 0.02, 2.064, 0.096), seam, 0, surface, 1.41)
  mesh(deck, blank(3.046, 0.019, 2.03, 0.084), silver, 0, surface + 0.007, 1.41)
  for (const sign of [-1, 1]) {
    perforations(deck, 0.36, 2.32, 65, 3.48 * sign, surface + 0.004, -1.01, true)
    for (const side of [-1, 1])
      mesh(
        base,
        new T.CylinderGeometry(0.16, 0.136, 0.044, 28),
        dark,
        sign * 3.42,
        -h * 0.57,
        side * 2.23,
      )
  }
  // The six rows have individual keycaps, wider modifiers, and a single space bar.
  const keys = group(deck, 0, surface + 0.044, -1.01)
  const rows = ['·1234567890-=‹', 'QWERTYUIOP[]', 'ASDFGHJKL;', 'ZXCVBNM,./']
  const caps: { x: number; z: number; w: number; label: string }[] = []
  const row = (letters: string[], sizes: number[], z: number) => {
    const step = 6.22 / sizes.reduce((a, b) => a + b, 0)
    let x = -3.11
    sizes.forEach((width, i) => {
      caps.push({ x: x + (step * width) / 2, z, w: step * width - 0.042, label: letters[i] || '' })
      x += step * width
    })
  }
  row([], Array(14).fill(1), -0.964)
  rows.forEach((text, i) => {
    const letters = [...text],
      sizes = letters.map(() => 1)
    if (i === 0) sizes[13] = 1.7
    else {
      letters.unshift('')
      letters.push('')
      sizes.unshift(1 + i * 0.42)
      sizes.push(1 + i * 0.45)
    }
    row(letters, sizes, -0.58 + i * 0.386)
  })
  row([], [1, 1, 1, 1.35, 5.2, 1.35, 1, 1, 1, 1], 0.966)
  const keycaps = new T.InstancedMesh(
    blank(1, 0.074, 0.342, 0.055),
    metal(0x24282d, 0.6, 0.21),
    caps.length,
  )
  const mat = new T.Matrix4()
  caps.forEach(({ x, w, z }, i) => keycaps.setMatrixAt(i, mat.makeScale(w, 1, 1).setPosition(x, 0, z)))
  keys.add(keycaps)
  const labels = paint(1244, 478, (ctx) => {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#e6e9ec'
    ctx.font = '24px Arial'
    for (const { x, z, label } of caps) ctx.fillText(label, 622 + 200 * x, 239 + 200 * z)
  })
  decal(keys, labels, 6.22, 2.39, 0, 0.039, 0, true)
  const ports = sockets()
  const left = group(deck, -width / 2, 0.046, 0),
    right = group(deck, width / 2, 0.046, 0)
  left.rotation.y = -Math.PI / 2
  right.rotation.y = Math.PI / 2
  left.scale.setScalar(0.72)
  right.scale.setScalar(0.72)
  ports.magnetic(left, -2.52)
  ports.usbC(left, -1.62)
  ports.usbC(left, -0.96)
  ports.audio(air ? right : left, air ? 2.13 : -0.23)
  if (!air) {
    ports.hdmi(right, 2.57)
    ports.usbC(right, 1.74)
    ports.sd(right, 0.77)
  }
  const lid = group(base, 0, surface, -2.53)
  lid.rotation.x = -0.22
  mesh(lid, blank(width, 0.131, 5.08, 0.312, 0.024), silver, 0, 2.54).rotation.x = Math.PI / 2
  mesh(lid, blank(width - 0.082, 0.025, 5.01, 0.272, 0.01), dark, 0, 2.54, 0.059).rotation.x = Math.PI / 2
  const rear = group(lid, 0, 2.54, -0.072)
  rear.rotation.set(Math.PI / 2, Math.PI, 0, 'YXZ')
  badge(rear, 0).scale.set(0.78, 0.78, 1)
  mesh(lid, blank(0.8, 0.015, 0.2, 0.068, 0.003), dark, 0, 4.92, 0.086).rotation.x = Math.PI / 2
  mesh(lid, new T.CircleGeometry(0.031, 16), metal(0x2d405b), 0, 4.897, 0.108)
  const draw = display(lid, spec)
  const batteries = metal(0x20242d, 0.62, 0.26)
  for (let i = 0; i < 3; i++)
    mesh(base, blank(2.28, 0.14, 2.04, 0.136), batteries, (i - 1) * 2.35, -0.015, 1.22)
  return {
    bottom: -h * 0.67,
    update(f: Frame) {
      const ports = f.part === 'ports'
      const inside = openMac(f.view, f.part)
      const a = f.dt === 0 ? 1 : 1 - Math.exp(-f.dt * 6.7)
      // Close the lid on its hinge for a clear side profile.
      lid.rotation.x += ((ports ? 1.54 : -0.22) - lid.rotation.x) * a
      lid.position.y += ((ports ? surface + 0.145 : surface) - lid.position.y) * a
      // The display assembly leaves with the upper case for interior inspection.
      lid.position.z += ((inside ? -8.5 : -2.53) - lid.position.z) * a
      lid.visible = lid.position.z > -8
      draw(f)
    },
  }
}

// A removable unibody over a separate logic board. Geometry is illustrative;
// the CPU engraving and light levels are driven by the current host.
function logicBoard(root: T.Group, spec: SceneSpec, notebook: boolean) {
  const board = group(root, 0, notebook ? -0.055 : 0, notebook ? -1.12 : 0)
  const width = notebook ? 7.18 : 4.72,
    depth = notebook ? 2.24 : 4.72
  const dark = metal(0x101921, 0.6, 0.28),
    graphite = metal(0x29323f),
    silver = metal(0x9ca5ac)
  const gold = metal(0xdda55d, 0.24)
  if (!notebook) mesh(board, blank(4.42, 0.11, 4.42, 0.53), graphite, 0, -0.087)
  mesh(board, blank(width, 0.074, depth, 0.34), metal(0x0b2829, 0.56), 0, 0, 0)
  const paths = paint(1024, 1024, (ctx) => {
    ctx.translate(512, 512)
    ctx.lineWidth = 1.5
    for (let face = 0; face < 4; face++) {
      for (let i = -27; i <= 27; i++) {
        const x = i * 7,
          z = 170 + ((i + 27) % 7) * 18,
          end = x * 1.63
        ctx.beginPath()
        ctx.moveTo(x, 70)
        ctx.lineTo(x, z)
        ctx.lineTo(end, z + Math.abs(x - end))
        ctx.lineTo(end, 420)
        ctx.strokeStyle = i % 6 === 0 ? '#bb915f' : '#376b6d'
        ctx.stroke()
        ctx.fillStyle = '#bca176'
        ctx.fillRect(end - 2, 420, 4, 5)
      }
      ctx.rotate(Math.PI / 2)
    }
  })
  decal(board, paths, width - 0.16, depth - 0.1, 0, 0.041, 0, true)
  const packageGroup = group(board, 0, 0.075, notebook ? 0 : -0.22)
  if (notebook) packageGroup.scale.setScalar(0.75)
  mesh(packageGroup, blank(2.4, 0.087, 1.83, 0.098), gold)
  mesh(packageGroup, blank(2.38, 0.092, 1.812, 0.09), dark, 0, 0.014)
  const aura = new T.MeshBasicMaterial({ color: 0x78ffea, toneMapped: false })
  mesh(packageGroup, blank(1.38, 0.062, 1.36, 0.07), aura, -0.36, 0.082)
  mesh(packageGroup, blank(1.31, 0.092, 1.29, 0.062), graphite, -0.36, 0.115)
  const name = spec.cpu?.match(/\bM\d+\b/i)?.[0] || 'CPU'
  const mark = paint(512, 512, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 512, 512)
    g.addColorStop(0, '#b6fff3')
    g.addColorStop(0.5, '#ffffff')
    g.addColorStop(1, '#87e5ea')
    ctx.fillStyle = g
    ctx.font = 'bold 164px Arial'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, 256, 269)
  })
  decal(packageGroup, mark, 1.19, 1.19, -0.36, 0.163, 0, true)
  const memoryRim = new T.MeshBasicMaterial({ color: 0x98a7fb })
  for (const z of [-0.36, 0.36]) {
    mesh(packageGroup, blank(0.62, 0.045, 0.636, 0.04), memoryRim, 0.775, 0.076, z)
    mesh(packageGroup, blank(0.594, 0.08, 0.611, 0.038), graphite, 0.775, 0.095, z)
  }
  // Passive components share geometry and one draw per finish.
  const caps = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), silver, 144)
  const temp = new T.Object3D()
  for (let i = 0; i < 144; i++) {
    const sign = i < 72 ? -1 : 1,
      col = Math.floor((i % 72) / 18)
    temp.position.set(sign * (1.34 + 0.079 * col), 0.083, ((i % 18) - 8.5) * 0.088)
    temp.scale.set(0.058, 0.06, 0.05)
    temp.updateMatrix()
    caps.setMatrixAt(i, temp.matrix)
  }
  board.add(caps)
  const cap = blank(0.34, 0.089, 0.4, 0.032)
  for (const side of [-1, 1]) {
    for (let j = 0; j < 4; j++) mesh(board, cap, graphite, side * 1.92, 0.084, (j - 1.5) * 0.49)
    for (const z of [-1, 1]) {
      const x = side * (width / 2 - 0.25),
        y = z * (depth / 2 - 0.23)
      mesh(board, new T.CylinderGeometry(0.083, 0.083, 0.055, 16), silver, x, 0.068, y)
      mesh(board, new T.CylinderGeometry(0.038, 0.038, 0.012, 6), dark, x, 0.099, y)
    }
  }
  const sink = group(board, 0, 0.19, notebook ? 0 : 1.51)
  const fins = new T.InstancedMesh(new T.BoxGeometry(0.032, 0.19, 0.72), graphite, 44)
  for (let i = 0; i < 44; i++) {
    const x = (i - 21.5) * 0.074
    fins.setMatrixAt(
      i,
      new T.Matrix4().makeTranslation(notebook ? Math.sign(x) * 2.8 + x * 0.24 : x, 0, 0),
    )
  }
  sink.add(fins)
  if (!notebook) {
    for (const x of [-1.13, -0.375, 0.375, 1.13])
      mesh(board, blank(0.67, 0.14, 0.49, 0.055), graphite, x, 0.12, -1.69)
    for (const z of [1.19, 1.32])
      mesh(board, new T.CylinderGeometry(0.046, 0.046, 3.42, 12), gold, 0, 0.32, z).rotation.z =
        Math.PI / 2
  }
  return {
    board,
    chip: packageGroup,
    update(f: Frame) {
      const activity = Math.max(f.activity?.cpu ?? 0, f.activity?.gpu ?? 0)
      const brightness = 0.42 + activity * (0.52 + 0.22 * Math.sin(f.beat * 2.2))
      aura.color.setHex(0x63ffdb).multiplyScalar(brightness)
      memoryRim.color.setHex(0x94bbfe).multiplyScalar(0.19 + 0.81 * (f.activity?.memory ?? 0))
    },
  }
}

function desktop(shell: T.Group, base: T.Group, spec: SceneSpec, silver: T.Material) {
  const studio = spec.kind === 'studio'
  const early =
    !studio &&
    (!spec.apple ||
      /\bM[12]\b/i.test(spec.cpu) ||
      (/^Macmini|^Mac14,/i.test(spec.model) && !/\bM[4-9]\b/.test(spec.cpu)))
  const h = studio ? 2.35 : early ? 0.82 : 1.86,
    depth = 5.2
  const r = studio || early ? 0.56 : 0.91
  const shellY = 0.09,
    bottom = shellY - h / 2
  const rubber = metal(0x101315, 0.62, 0.18)
  mesh(shell, blank(depth, h, depth, r, 0.04), silver, 0, shellY)
  badge(shell, shellY + h / 2 + 0.004)
  mesh(base, blank(depth - 0.111, 0.09, depth - 0.111, r - 0.06), metal(0x868f9a), 0, bottom + 0.039)
  mesh(base, blank(4.88, 0.105, 4.88, r - 0.07), rubber, 0, bottom + 0.108)
  const stand = studio || early ? 2.21 : 2.08
  if (!early) {
    const foot = studio ? metal(0x646c78) : rubber
    mesh(base, blank(4.995, 0.114, 4.995, r + 0.06, 0.022), foot, 0, bottom - 0.05)
    mesh(base, blank(4.853, 0.108, 4.853, r + 0.084, 0.044), foot, 0, bottom - 0.133)
  }
  mesh(base, new T.CylinderGeometry(stand + 0.1, stand, 0.174, 92), rubber, 0, bottom - 0.085)
  mesh(
    base,
    new T.CylinderGeometry(stand, stand - 0.09, 0.062, 92),
    metal(0x22252c, 0.6),
    0,
    bottom - 0.194,
  )
  const vents = new T.InstancedMesh(new T.BoxGeometry(0.024, 0.123, 0.15), metal(0x393c40, 0.64), 172)
  for (let i = 0; i < vents.count; i++) {
    const a = (i / vents.count) * Math.PI * 2
    const rm = new T.Matrix4().makeRotationY(a)
    rm.setPosition((stand + 0.034) * Math.sin(a), bottom - 0.064, (stand + 0.034) * Math.cos(a))
    vents.setMatrixAt(i, rm)
  }
  base.add(vents)
  const port = sockets()
  const front = group(shell, 0, shellY - (studio ? 0.39 : 0), depth / 2)
  const back = group(shell, 0, shellY - (studio ? 0.48 : 0), -depth / 2)
  back.rotation.y = Math.PI
  if (!early) {
    port.usbC(front, -1.32)
    port.usbC(front, -0.71)
    if (studio) port.sd(front, 0.94)
    else port.audio(front, 1.33)
  }
  const led = new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  const lampX = early || studio ? 1.72 : 0.91
  mesh(front, new T.CircleGeometry(0.046, 20), rubber, lampX, 0, 0.003)
  mesh(front, new T.CircleGeometry(0.036, 20), led, lampX, 0, 0.008)
  if (studio || early) {
    back.scale.setScalar(0.68)
    for (let i = 0; i < 4; i++) port.usbC(back, -2.26 + i * 0.49)
    port.ethernet(back, -0.19)
    port.power(back, 0.6, true)
    port.usbA(back, 1.31)
    port.usbA(back, 1.81)
    port.hdmi(back, 2.42)
    port.audio(back, 2.82)
    if (studio) perforations(back, 5.86, 1.5, 23, 0, 1.42, 0.006)
  } else {
    back.scale.setScalar(0.94)
    port.power(back, -1.51)
    port.ethernet(back, -0.86)
    port.hdmi(back, -0.145)
    for (let i = 0; i < 3; i++) port.usbC(back, 0.45 + 0.522 * i)
    const print = paint(1416, 88, (ctx) => {
      ctx.fillStyle = '#232b36'
      ctx.font = 'bold 39px Arial'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('HDMI', 650, 40)
      ctx.fillText('‹ ··· ›', 364, 40)
      for (const x of [888, 1097, 1306]) {
        ctx.beginPath()
        ctx.moveTo(x + 10, 10)
        ctx.lineTo(x - 15, 42)
        ctx.lineTo(x, 42)
        ctx.lineTo(x - 13, 67)
        ctx.lineTo(x + 17, 33)
        ctx.lineTo(x + 2, 33)
        ctx.closePath()
        ctx.fill()
      }
    })
    decal(back, print, 3.54, 0.22, 0, 0.326, 0.006)
    mesh(
      base,
      new T.CylinderGeometry(0.186, 0.186, 0.039, 32),
      metal(0x515359),
      -1.78,
      bottom - 0.015,
      -1.78,
    )
  }
  return {
    bottom: bottom - 0.225,
    update(f: Frame) {
      const active = Math.max(f.activity?.cpu ?? 0, f.activity?.gpu ?? 0)
      led.color
        .setHex(0xfaffff)
        .multiplyScalar(0.74 + 0.26 * active * (0.6 + 0.4 * Math.sin(f.beat * 2.6)))
    },
  }
}

export function createMacMachine(scene: T.Scene, renderer: T.WebGLRenderer, spec: SceneSpec): Artwork {
  const env = studio(renderer)
  scene.environment = env.texture
  scene.environmentIntensity = 0.74
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.04
  const subject = group(scene),
    body = group(subject),
    base = group(body),
    shell = group(body)
  const silver = metal(0xc8c9cb, 0.38, 0.68)
  const sweep = { value: 0 }
  // A satin finish with a broad studio reflection moving only as the device works.
  silver.onBeforeCompile = (shader) => {
    shader.uniforms.sweep = sweep
    shader.vertexShader =
      'varying vec3 finishPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nfinishPos=position;',
      )
    shader.fragmentShader =
      'varying vec3 finishPos; uniform float sweep;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      float edge = 1. - smoothstep(0.55,0.98,abs(normal.y));
      float sx = finishPos.x + .45*finishPos.z + sweep + normal.x*.68;
      float light = exp(-.72*sx*sx) + .46*exp(-6.0*pow(abs(sx-2.9),2.));
      vec2 grainPx = floor((finishPos.xy+finishPos.zz*.76)*320.);
      float grit = fract(sin(dot(grainPx,vec2(12.9898,78.233)))*43758.5453);
      outgoingLight *= .707 + .085*grit + .12*finishPos.y;
      outgoingLight += (.13+.27*edge) * light * vec3(.88,.93,1.);
      #include <opaque_fragment>
    `,
      )
  }
  const notebook = spec.kind === 'notebook'
  const model = notebook ? macBook(shell, base, spec, silver) : desktop(shell, base, spec, silver)
  const logic = logicBoard(body, spec, notebook)
  if (!notebook) logic.board.position.y = model.bottom + 0.506
  const shade = paint(256, 256, (ctx) => {
    const gradient = ctx.createRadialGradient(128, 128, 10, 128, 128, 128)
    gradient.addColorStop(0, '#000e')
    gradient.addColorStop(0.6, '#0008')
    gradient.addColorStop(1, '#0000')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 256, 256)
  })
  decal(base, shade, notebook ? 11 : 8, 7.8, 0, model.bottom - 0.01, 0, true)
  const underlight = paint(256, 256, (ctx) => {
    const gradient = ctx.createRadialGradient(128, 128, 50, 128, 128, 128)
    gradient.addColorStop(0, '#50fde0')
    gradient.addColorStop(0.38, '#21dab6aa')
    gradient.addColorStop(1, '#109b7c00')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 256, 256)
  })
  const glow = decal(base, underlight, notebook ? 12 : 8, 8, 0, model.bottom, 0, true)
  // A fine ribbon follows the lower perimeter, with no motion when loads are absent.
  const flux = field()
  const orbit = group(base, 0, model.bottom + 0.14)
  if (notebook) orbit.scale.x = 1.48
  flux.points(
    orbit,
    480,
    24,
    `
    float a = u*tau;
    float b = v-.5;
    float wave = sin(a*3.+b*1.3-t*.73);
    float scaleR = 3.55 + b*.77 + .18*wave;
    float radius = scaleR / pow(pow(abs(cos(a)),6.)+pow(abs(sin(a)),6.),1./6.);
    p = vec3(radius*cos(a), wave*(.15+b*.09)+.08*sin(a*4.+t*.5)+b*.28, radius*sin(a));
    float pulse = pow(max(0., cos(2.*a+b-t*1.85)),6.);
    size = .013+.009*pulse;
    hue = .49+.43*cos(a)+.1*b;
    shine = (1.-b*b*4.)*(.045+.32*pulse)*load;
  `,
  )
  function illuminate(color: number, strength: number, x: number, y: number, z: number) {
    const light = new T.DirectionalLight(color, strength)
    scene.add(light)
    light.position.set(x, y, z)
    return light
  }
  illuminate(0xfff6ef, 2.04, -5, 7, 3)
  illuminate(0xe3f0ff, 0.79, 5, 2, 5)
  const rim = illuminate(0x8bfde9, 1.44, 4, 3, -6)
  scene.add(new T.HemisphereLight(0xe2eeff, 0x536564, 0.43))
  const restPitch = notebook ? 0.29 : 0.39,
    restYaw = notebook ? 0.42 : -0.446
  const restY = notebook ? 1.96 : -0.278
  let pitch = restPitch,
    yaw = restYaw,
    scale = 1,
    lift = 0
  const center = new T.Vector3(0, restY, 0)
  const target = new T.Vector3()
  return {
    subject,
    bounds: notebook ? [11.92, 8.75] : [8.38, 6.32],
    update(f) {
      const ports = f.part === 'ports',
        chip = f.part === 'chip',
        inside = openMac(f.view, f.part)
      const a = f.dt === 0 ? 1 : 1 - Math.exp(-f.dt * 6.7)
      const active = Math.max(f.activity?.cpu ?? 0, f.activity?.gpu ?? 0)
      const energy = f.flow ? Math.sqrt(active) : 0
      const pulse = energy * (0.65 + 0.35 * Math.sin(f.beat * 1.8))
      sweep.value = 0.52 + Math.sin(f.beat * 0.76) * energy * 0.58
      orbit.visible = energy > 0 && !inside && !ports
      if (orbit.visible) {
        flux.update(f)
        flux.uniforms.load.value = Math.min(1, energy * 1.6)
      }
      rim.intensity = 1.23 + 0.84 * pulse
      glow.material.opacity = f.view === 'life' ? 0.17 + pulse * 0.53 : 0.05
      model.update(f)
      lift += ((inside ? 1 : 0) - lift) * a
      // Remove the shell along the normal. Keep the circuit board anchored in the base.
      shell.visible = lift < 0.986
      shell.position.y = lift * (notebook ? 0.88 : 2.8)
      shell.position.z = -lift * lift * 9.6
      logic.board.visible = lift > 0.008
      if (logic.board.visible) logic.update(f)
      const zoom = chip
        ? notebook
          ? 4.28
          : 2.48
        : ports
          ? notebook
            ? 2.06
            : 1.79
          : inside
            ? notebook
              ? 1.21
              : 1.025
            : notebook
              ? 1
              : 1.08
      scale += (zoom - scale) * a
      pitch +=
        ((ports ? (notebook ? 0.23 : 0.13) : inside ? (chip ? 1.17 : 1.28) : restPitch) - pitch) * a
      yaw += ((ports ? (notebook ? 1.36 : -2.96) : inside ? (chip ? -0.23 : -0.13) : restYaw) - yaw) * a
      if (chip) target.copy(logic.board.position).add(logic.chip.position)
      else if (inside) target.set(0, logic.board.position.y, 0.13)
      else if (ports) target.set(notebook ? -3.84 : 0, notebook ? 0.62 : 0, notebook ? -0.45 : -2.45)
      else target.set(0, restY, 0)
      center.lerp(target, a)
      const drift = inside || ports ? 0 : 0.036 * energy * Math.sin(f.beat * 0.53)
      body.rotation.set(pitch, yaw + drift, 0, 'XYZ')
      body.scale.setScalar(scale)
      body.position.copy(center).applyEuler(body.rotation).multiplyScalar(-scale)
    },
    dispose: () => env.dispose(),
  }
}
