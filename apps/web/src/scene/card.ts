import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { Artwork } from './engine'

// A procedural studio: long softboxes reflected by the machined edges.
export function studio(renderer: T.WebGLRenderer) {
  const w = 512,
    h = 256
  const data = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w,
        v = y / h
      const window = (x: number, y: number, a: number, b: number) =>
        Math.exp(-Math.pow((u - x) / a, 8) - Math.pow((v - y) / b, 6))
      const light =
        window(0.24, 0.7, 0.155, 0.08) * 3 +
        window(0.79, 0.57, 0.04, 0.23) * 4 +
        window(0.57, 0.35, 0.15, 0.025) * 2.2 +
        window(0.95, 0.75, 0.1, 0.026) * 6 +
        window(0.1, 0.38, 0.035, 0.24) * 2.6 +
        window(0.625, 0.84, 0.34, 0.055) * 2.6 +
        0.04 +
        0.2 * v
      data.set([light * 0.86, light * 0.93, light, 1], 4 * (y * w + x))
    }
  const source = new T.DataTexture(data, w, h, T.RGBAFormat, T.FloatType)
  source.mapping = T.EquirectangularReflectionMapping
  source.needsUpdate = true
  const pmrem = new T.PMREMGenerator(renderer)
  const env = pmrem.fromEquirectangular(source)
  pmrem.dispose()
  source.dispose()
  return env
}

function panel(w: number, h: number, r: number) {
  const x = w / 2,
    y = h / 2,
    path = new T.Shape()
  path.moveTo(-x + r, -y)
  path.lineTo(x - r, -y)
  path.quadraticCurveTo(x, -y, x, -y + r)
  path.lineTo(x, y - r)
  path.quadraticCurveTo(x, y, x - r, y)
  path.lineTo(-x + r, y)
  path.quadraticCurveTo(-x, y, -x, y - r)
  path.lineTo(-x, -y + r)
  path.quadraticCurveTo(-x, -y, -x + r, -y)
  return path
}

function plate(shape: T.Shape, depth: number, bevel: number) {
  return new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSegments: 3,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 32,
  })
}

// Give each blade a curved chord and a real pitch so the bank catches light as it turns.
function foil() {
  const geom = new T.BufferGeometry(),
    xyz: number[] = [],
    ix: number[] = []
  const n = 14,
    m = 5
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= m; j++) {
      const u = i / n,
        v = j / m
      const r = 0.26 + 0.79 * u - 0.034 * u * v
      const a = 0.04 + 0.79 * u * u - 0.19 * u + (v - 0.5) * (0.58 - 0.17 * u)
      xyz.push(
        Math.cos(a) * r,
        Math.sin(a) * r,
        0.115 * (v - 0.5) + 0.052 * Math.sin(v * Math.PI) - 0.035 * u,
      )
      if (i < n && j < m) {
        const k = i * (m + 1) + j
        ix.push(k, k + m + 1, k + 1, k + 1, k + m + 1, k + m + 2)
      }
    }
  geom.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geom.setIndex(ix)
  geom.computeVertexNormals()
  return geom
}
function labelTexture() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.font = 'bold 100px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#f2f6ff'
  ctx.fillText('P U L S E', 512, 69)
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function buildCard(scene: T.Scene, renderer: T.WebGLRenderer, fusion: boolean): Artwork {
  const env = studio(renderer)
  scene.environment = env.texture
  scene.environmentIntensity = 1.18
  const subject = new T.Group(),
    body = new T.Group(),
    cooler = new T.Group(),
    pcb = new T.Group()
  scene.add(subject)
  subject.add(body)
  body.add(cooler, pcb)
  let assembly = body
  function mesh(g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0, parent: T.Object3D = assembly) {
    const o = new T.Mesh(g, m)
    o.position.set(x, y, z)
    parent.add(o)
    return o
  }
  function metal(color: number, roughness = 0.28, metalness = 0.84) {
    return new T.MeshStandardMaterial({ color, metalness, roughness })
  }
  const trim = metal(0xc7ced8, 0.21),
    brushed = metal(0x939fad, 0.26),
    black = metal(0x12151a, 0.39, 0.54)
  const rubber = metal(0x06070a, 0.65, 0.12),
    gun = metal(0x383e46, 0.36),
    fins = metal(0x5a616a, 0.38)
  const brass = metal(0xe7b86a, 0.36),
    board = metal(0x151714, 0.76, 0.1)
  const cyan = new T.MeshBasicMaterial({ color: 0xbbebff })
  // A broad anisotropic reflection travels across the brushed aluminum.
  // Anchor the grain to the surface to keep it stable while orbiting.
  const sheen = { value: 0 }
  brushed.onBeforeCompile = (shader) => {
    shader.uniforms.sheen = sheen
    shader.vertexShader =
      'varying vec3 metalPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nmetalPos=position;',
      )
    shader.fragmentShader =
      'varying vec3 metalPos; uniform float sheen;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float stripe=metalPos.x+.45*metalPos.y+.7*normal.x+sheen;
        float gloss=.81*exp(-3.4*stripe*stripe)+.36*exp(-16.*pow(abs(stripe-1.63),2.));
        float grain=fract(sin(dot(floor(metalPos.xy*vec2(5.,300.)),vec2(12.989,78.23)))*43758.54);
        outgoingLight=outgoingLight*(.52+.12*grain)+gloss*vec3(.76,.84,.95);
        #include <opaque_fragment>
      `,
      )
  }
  const sharedBox = new T.BoxGeometry()
  function box(x: number, y: number, z: number, w: number, h: number, d: number, mat: T.Material, r = 0) {
    const o = mesh(r ? new RoundedBoxGeometry(w, h, d, 3, r) : sharedBox, mat, x, y, z)
    if (!r) o.scale.set(w, h, d)
    return o
  }
  function repeat(
    count: number,
    g: T.BufferGeometry,
    mat: T.Material,
    at: (i: number, o: T.Object3D) => void,
    parent: T.Object3D = assembly,
  ) {
    const inst = new T.InstancedMesh(g, mat, count),
      o = new T.Object3D()
    for (let i = 0; i < count; i++) {
      at(i, o)
      o.updateMatrix()
      inst.setMatrixAt(i, o.matrix)
    }
    parent.add(inst)
  }
  function ring(x: number, r: number, tube: number, z: number, mat: T.Material) {
    return mesh(new T.TorusGeometry(r, tube, 8, 96), mat, x, 0, z)
  }
  function disk(
    x: number,
    r: number,
    h: number,
    z: number,
    mat: T.Material,
    parent: T.Object3D = assembly,
  ) {
    const o = mesh(new T.CylinderGeometry(r, r, h, 88), mat, x, 0, z, parent)
    o.rotation.x = Math.PI / 2
    return o
  }
  // Schematic PCB under the removable heatsink. The strips represent
  // functional regions, not a guessed memory capacity or die count.
  assembly = pcb
  box(0, 0, -0.29, 6.19, 2.59, 0.09, metal(0x123c38, 0.54, 0.29), 0.043)
  const traces = metal(0xb39d6a, 0.42)
  const die = metal(0x387475, 0.2)
  for (const side of [-1, 1]) {
    repeat(46, sharedBox, traces, (i, o) => {
      o.position.set(side * 1.54, (i - 22.5) * 0.044, -0.241)
      o.scale.set(2.42, 0.011, 0.003)
    })
    box(side * 1.14, 0, -0.173, 0.46, 1.47, 0.14, black, 0.03)
    box(0, side * 0.988, -0.173, 1.48, 0.376, 0.14, black, 0.03)
    repeat(13, sharedBox, gun, (i, o) => {
      o.position.set(side * 2.198, (i - 6) * 0.166, -0.113)
      o.scale.set(0.48, 0.137, 0.25)
    })
    repeat(25, sharedBox, brass, (i, o) => {
      o.position.set(side * 1.712, (i - 12) * 0.094, -0.19)
      o.scale.set(0.24, 0.052, 0.11)
    })
    repeat(7, sharedBox, black, (i, o) => {
      o.position.set(side * 2.757, (i - 3) * 0.316, -0.141)
      o.scale.set(0.35, 0.26, 0.208)
    })
  }
  box(0, 0, -0.16, 1.53, 1.53, 0.145, brushed, 0.034)
  box(0, 0, -0.05, 1.42, 1.42, 0.094, black, 0.036)
  box(0, 0, 0.009, 1.085, 1.085, 0.046, brass, 0.016)
  box(0, 0, 0.048, 1.015, 1.015, 0.05, die, 0.017)
  for (const x of [-1, 1])
    for (const y of [-1, 1]) box(x * 0.243, y * 0.243, 0.08, 0.467, 0.467, 0.025, metal(0x21444c), 0.009)
  // Heatsink stack and exposed fins between the two chassis rails.
  assembly = cooler
  box(0, 0, -0.1, 6.34, 2.46, 0.65, rubber, 0.1)
  repeat(159, sharedBox, fins, (i, o) => {
    o.position.set((i - 79) * 0.039, 0, -0.095)
    o.scale.set(0.014, 2.55, 0.75)
  })
  for (const s of [-1, 1]) {
    assembly = s === 1 ? cooler : body
    box(0, 0, 0.44 * s, 6.42, 2.65, 0.16, gun, 0.078)
    box(0, 0, 0.535 * s, 6.46, 2.66, 0.09, trim, 0.042)
    box(0, 0, 0.582 * s, 6.37, 2.576, 0.036, black, 0.018)
  }
  assembly = body
  box(0, 0, -0.614, 6.24, 2.45, 0.055, gun, 0.025)
  repeat(105, sharedBox, black, (i, o) => {
    o.position.set(1.9 - (i % 21) * 0.105, Math.floor(i / 21) * 0.33 - 0.65, -0.653)
    o.scale.set(0.041, 0.3, 0.024)
    o.rotation.z = -0.36
  })
  const mark = labelTexture()
  const letters = new T.MeshBasicMaterial({ map: mark, transparent: true, depthWrite: false })
  mesh(new T.PlaneGeometry(2.5, 0.3125), letters, -1.38, 0, -0.66).rotation.y = Math.PI
  box(0.25, 1.295, -0.14, 0.72, 0.065, 0.31, black, 0.025)
  repeat(12, sharedBox, rubber, (i, o) => {
    o.position.set(0.25 + ((i % 6) - 2.5) * 0.101, 1.33, Math.floor(i / 6) * 0.122 - 0.2)
    o.scale.set(0.071, 0.02, 0.081)
  })
  // Expansion slot, video connectors and gold contacts.
  box(-3.252, 0, -0.03, 0.073, 2.81, 1.14, brushed, 0.024)
  box(-3.335, 1.375, -0.03, 0.2, 0.045, 1.12, trim, 0.014)
  for (let i = 0; i < 4; i++) {
    const y = 0.83 - i * 0.55
    box(-3.304, y, 0.18, 0.05, 0.43, 0.217, trim, 0.024)
    box(-3.334, y, 0.18, 0.02, 0.36, 0.17, rubber)
  }
  repeat(22, sharedBox, black, (i, o) => {
    o.position.set(-3.297, (i - 10.5) * 0.103, -0.29)
    o.scale.set(0.025, 0.049, 0.32)
  })
  box(-1.33, -1.4, -0.31, 2.36, 0.25, 0.06, board, 0.018)
  repeat(47, sharedBox, brass, (i, o) => {
    o.position.set(-2.465 + i * 0.048 + (i > 9 ? 0.075 : 0), -1.456, -0.271)
    o.scale.set(0.034, 0.124, 0.012)
  })
  // Recessed fan openings in the faceplate.
  assembly = cooler
  const shell = panel(6.31, 2.51, 0.195)
  const centers = [-1.89, 1.89]
  for (const x of centers) {
    const hole = new T.Path()
    hole.absarc(x, 0, 1.11, 0, 2 * Math.PI, true)
    shell.holes.push(hole)
  }
  mesh(plate(shell, 0.135, 0.025), black, 0, 0, 0.593)
  // Stop each half-fin at the edge of its fan recess.
  repeat(144, sharedBox, gun, (i, o) => {
    const x = ((i % 72) - 35.5) * 0.046
    const cut = Math.sqrt(Math.max(0, 1.142 ** 2 - (1.89 - Math.abs(x)) ** 2))
    o.position.set(x, ((i < 72 ? 1 : -1) * (1.208 + cut)) / 2, 0.755)
    o.scale.set(0.017, 1.208 - cut, 0.018)
  })
  const surround = panel(6.38, 2.59, 0.215)
  surround.holes.push(panel(6.23, 2.44, 0.178))
  mesh(plate(surround, 0.025, 0.018), trim, 0, 0, 0.765)
  // The continuous X frame is a contoured extrusion, not a printed mark.
  const xframe = new T.Shape()
  xframe.moveTo(-1.66, 1.272)
  xframe.lineTo(-1.21, 1.27)
  xframe.bezierCurveTo(-0.86, 1.27, -0.56, 0.83, 0, 0.285)
  xframe.bezierCurveTo(0.56, 0.83, 0.86, 1.27, 1.21, 1.27)
  xframe.lineTo(1.66, 1.272)
  xframe.bezierCurveTo(1.21, 1.17, 0.86, 0.62, 0.294, 0)
  xframe.bezierCurveTo(0.86, -0.62, 1.21, -1.17, 1.66, -1.272)
  xframe.lineTo(1.21, -1.27)
  xframe.bezierCurveTo(0.86, -1.27, 0.56, -0.83, 0, -0.285)
  xframe.bezierCurveTo(-0.56, -0.83, -0.86, -1.27, -1.21, -1.27)
  xframe.lineTo(-1.66, -1.272)
  xframe.bezierCurveTo(-1.21, -1.17, -0.86, -0.62, -0.294, 0)
  xframe.bezierCurveTo(-0.86, 0.62, -1.21, 1.17, -1.66, 1.272)
  mesh(plate(xframe, 0.06, 0.026), brushed, 0, 0, 0.8)
  box(0, 1.158, 0.83, 1.27, 0.235, 0.058, black, 0.028)
  mesh(new T.PlaneGeometry(1.39, 0.174), letters, 0, 1.154, 0.866)
  const blade = foil(),
    bladeMat = metal(0x252933, 0.34, 0.59)
  bladeMat.side = T.DoubleSide
  const rotors: T.Group[] = []
  for (const x of centers) {
    disk(x, 1.112, 0.02, 0.603, rubber)
    for (let j = 0; j < 6; j++) ring(x, 0.48 + j * 0.096, 0.009, 0.617, black)
    ring(x, 1.11, 0.029, 0.765, gun)
    ring(x, 1.088, 0.01, 0.769, trim)
    ring(x, 1.066, 0.009, 0.756, fusion ? cyan : gun)
    const wheel = new T.Group()
    wheel.position.set(x, 0, 0.723)
    cooler.add(wheel)
    rotors.push(wheel)
    repeat(
      13,
      blade,
      bladeMat,
      (i, o) => {
        o.rotation.z = (i * 2 * Math.PI) / 13
      },
      wheel,
    )
    disk(x, 0.322, 0.137, 0.715, black)
    ring(x, 0.302, 0.014, 0.792, brushed)
    disk(x, 0.267, 0.043, 0.782, gun)
    // Stationary illuminated emblem on the hub cap.
    for (const [i, [px, py, h]] of [
      [-0.098, 0, 0.068],
      [-0.05, 0.009, 0.129],
      [0, 0.002, 0.218],
      [0.05, -0.004, 0.114],
      [0.098, 0, 0.052],
    ].entries()) {
      box(x + px, py, 0.809, 0.023, h, 0.009, i === 2 ? cyan : trim)
    }
  }
  for (const x of [-3.008, 3.008])
    for (const y of [-1.09, 1.09]) {
      disk(x, 0.044, 0.022, 0.753, brushed).position.y = y
      box(x, y, 0.768, 0.053, 0.012, 0.009, black).rotation.z = 0.55
    }
  const light = (color: number, x: number, y: number, z: number, intensity: number) => {
    const o = new T.DirectionalLight(color, intensity)
    o.position.set(x, y, z)
    scene.add(o)
    return o
  }
  light(0xfafcff, -2, 6, 5, 2.1)
  light(0xffeed6, 2, -3, 4, 0.46)
  const key = light(0x9ddbff, 4, 3, -2, 2.3)
  const bounce = light(0x667ff8, -3, -2, 1, 1.4)
  const idle = new T.Color(fusion ? 0x39ffcc : 0xb8dcff),
    active = new T.Color(0x33dfcc),
    hot = new T.Color(0xff713f)
  const left = new T.Color(fusion ? 0xffa275 : 0x688eb7)
  let angle = 0
  return {
    subject,
    bounds: [8.15, 4.94],
    update({ t, beat, dt, load, heat, fan, view, flow }) {
      pcb.visible = view === 'xray'
      cooler.visible = !pcb.visible
      const drift = flow ? Math.sqrt(load) : 0
      body.rotation.set(
        (pcb.visible ? 0.091 : 0.318) + drift * 0.055 * Math.sin(t * 0.63),
        (pcb.visible ? -0.21 : -0.46) + drift * 0.095 * Math.sin(t * 0.46),
        (pcb.visible ? 0.035 : 0.13) + drift * 0.027 * Math.sin(t * 0.54),
        'YXZ',
      )
      body.position.y = drift * 0.06 * Math.sin(beat * 1.35) - 0.024
      sheen.value = 0.53 + 1.68 * Math.sin(0.89 * beat - 0.95)
      angle = (angle - dt * fan * 4.3) % (Math.PI * 2)
      rotors.forEach((r) => (r.rotation.z = angle))
      cyan.color.copy(idle).lerp(active, load).lerp(hot, heat)
      key.color.copy(cyan.color)
      bounce.color.copy(left).lerp(hot, heat)
      key.position.x = 3.2 + Math.sin(beat) * 2
      key.intensity = (fusion ? 4 : 2.3) + load * 2.2
      bounce.intensity = (fusion ? 1.7 : 1.2) + Math.sin(beat * 1.65) * 0.37
      scene.environmentRotation.y = 0.16 + Math.sin(t * 0.4) * 0.165
    },
    dispose() {
      mark.dispose()
      env.dispose()
    },
  }
}
