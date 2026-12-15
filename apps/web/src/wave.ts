// Procedural light field in local coordinates, centered on the lens.
export function draw(c: CanvasRenderingContext2D, t: number, heat: number, light: boolean) {
  const tau = 2 * Math.PI,
    { sin, cos } = Math
  const hue = (base: number, a: number) =>
    'hsla(' + (base * (1 - heat) + 27 * heat) + ',92%,' + (light ? 38 : 69) + '%,' + a + ')'
  const depth = light ? 'source-over' : 'lighter'
  c.globalCompositeOperation = depth
  function point(x: number, y: number, r: number, col: number, a: number) {
    const glow = c.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, hue(col, a))
    glow.addColorStop(0.45, hue(col, a * 0.29))
    glow.addColorStop(1, hue(col, 0))
    c.fillStyle = glow
    c.fillRect(x - r, y - r, r * 2, r * 2)
  }
  function trace(
    samples: number,
    fn: (u: number) => [number, number],
    ink: string | CanvasGradient,
    width: number,
  ) {
    c.beginPath()
    for (let n = 0; n <= samples; n++) {
      const [x, y] = fn(n / samples)
      if (n === 0) c.moveTo(x, y)
      else c.lineTo(x, y)
    }
    c.lineWidth = width
    c.strokeStyle = ink
    c.stroke()
  }
  const breathe = 1 + 0.09 * sin(0.98 * t)
  point(-20, 4, 96, 173, 0.38)
  point(32, -2, 79, 15, 0.24)
  const skin = c.createLinearGradient(-93, 8, 64, -35)
  skin.addColorStop(0, hue(189, 0.1))
  skin.addColorStop(0.28, hue(167, 0.49))
  skin.addColorStop(0.63, hue(194, 0.22))
  skin.addColorStop(0.9, hue(24, 0.54))
  skin.addColorStop(1, hue(352, 0.08))
  for (let i = 0; i < 55; i++) {
    const f = i / 55,
      b = f * tau + t * 0.35
    const shell = (u: number): [number, number] => {
      const a = u * tau + t * 0.22
      const r =
        (30 + 11 * sin(a * 3 + t * 0.63 + b * 0.7) + 6 * cos(5 * a - b + t * 0.47) + 7 * sin(b)) * breathe
      return [r * 1.56 * cos(a) + 26 * sin(b + a), r * sin(a) + 11 * cos(b - a + 0.2 * t)]
    }
    trace(168, shell, skin, 0.58)
    if (i % 6 === 0) {
      const [x, y] = shell((i * 0.415 + t * 0.09) % 1)
      point(x, y, 5 + 3 * sin(t + i), i < 27 ? 169 : 24, 0.69)
    }
  }
  for (let i = 0; i < 58; i++) {
    const a = i * 2.401 + t * 0.11,
      r = 39 + sin(22 * i + t * 0.39) * 25
    point(cos(a) * r * 2.2, sin(a) * r, 1 + 2.3 * (0.5 + 0.5 * sin(t + i)), i % 4 === 0 ? 24 : 170, 0.64)
  }
}
