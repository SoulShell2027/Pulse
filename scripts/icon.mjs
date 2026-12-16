import { crc32, deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
function u32(x) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(x)
  return b
}
function chunk(id, payload) {
  const data = Buffer.concat([Buffer.from(id), payload])
  return Buffer.concat([u32(payload.length), data, u32(crc32(data))])
}
const path = [
  [9, 35],
  [19, 35],
  [27, 14],
  [37, 50],
  [44, 26],
  [48, 35],
  [55, 35],
]
function pixel(x, y, cover) {
  if (cover) {
    // Let the OS apply its own mask. Keep the pulse inside the centre safe zone.
    x = 32 + (x - 32) / 0.88
    y = 32 + (y - 32) / 0.88
  } else if (Math.hypot(Math.max(0, Math.abs(x - 32) - 15), Math.max(0, Math.abs(y - 32) - 15)) > 17)
    return
  for (let j = 1; j < path.length; j++) {
    const [x0, y0] = path[j - 1],
      dx = path[j][0] - x0,
      dy = path[j][1] - y0
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)))
    if (Math.hypot(x - x0 - dx * t, y - y0 - dy * t) <= 2.55) return [255, 255, 255]
  }
  const t = Math.max(0, Math.min(1, (x * 0.2 + y * 0.8) / 64))
  return [Math.round(85 * (1 - t) ** 2), Math.round(181 - 97 * t), Math.round(255 - 18 * t)]
}
function png(size, cover = false) {
  const raw = Buffer.alloc((4 * size + 1) * size)
  let i = 0
  for (let y = 0; y < size; y++) {
    i++
    for (let x = 0; x < size; x++) {
      const avg = [0, 0, 0]
      let count = 0
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++) {
          const rgb = pixel((64 * (x + (sx + 0.5) / 4)) / size, (64 * (y + (sy + 0.5) / 4)) / size, cover)
          if (!rgb) continue
          count++
          for (let k = 0; k < 3; k++) avg[k] += rgb[k]
        }
      for (const c of avg) raw[i++] = Math.round(c / (count || 1))
      raw[i++] = Math.round((count * 255) / 16)
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
// Regenerate checked-in web icons with pwaIcons('apps/web/public').
export function pwaIcons(dir) {
  for (const size of [192, 512]) writeFileSync(join(dir, 'pulse-' + size + '.png'), png(size))
  writeFileSync(join(dir, 'pulse-maskable-512.png'), png(512, true))
  writeFileSync(join(dir, 'apple-touch-icon.png'), png(180, true))
}
// Use the same Pulse artwork for the Windows resource and macOS iconutil.
export function iconset(dir) {
  mkdirSync(dir)
  const cache = new Map()
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale
      if (!cache.has(px)) cache.set(px, png(px))
      writeFileSync(join(dir, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), cache.get(px))
    }
  }
}
export function icon(file) {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const images = sizes.map((size, i) => {
    const b = png(size),
      pos = 6 + i * 16
    header[pos] = header[pos + 1] = size % 256
    header.writeUInt16LE(1, pos + 4)
    header.writeUInt16LE(32, pos + 6)
    header.writeUInt32LE(b.length, pos + 8)
    header.writeUInt32LE(offset, pos + 12)
    offset += b.length
    return b
  })
  writeFileSync(file, Buffer.concat([header, ...images]))
}
