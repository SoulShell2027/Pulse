import { createHash } from 'node:crypto'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The only waveform. Keep the dashboard's animated path, tiny favicons,
// desktop artwork, menu template and embedded offline marks in lockstep.
export const pulsePath = 'M2 19H9L14 7L21 28L25 15L28 19H34'
const root = fileURLToPath(new URL('../', import.meta.url))
await initWasm(readFileSync(new URL(import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm'))))

const finish = `<defs>
<radialGradient id="body" cx=".30" cy=".035" r="1.02">
<stop stop-color="#c1fff1"/><stop offset=".14" stop-color="#5ce8c9"/><stop offset=".39" stop-color="#1aad99"/><stop offset=".65" stop-color="#077572"/><stop offset=".86" stop-color="#103f4b"/><stop offset="1" stop-color="#158f87"/>
</radialGradient>
<radialGradient id="aura" cx=".5" cy=".48" r=".60">
<stop offset=".61" stop-color="#0c6067" stop-opacity="0"/><stop offset=".89" stop-color="#06353b" stop-opacity=".34"/><stop offset=".976" stop-color="#32ad99" stop-opacity=".14"/><stop offset="1" stop-color="#8bf0d0" stop-opacity=".12"/>
</radialGradient>
<radialGradient id="reflex" cx=".765" cy="1.038" r=".364">
<stop stop-color="#ffcb95"/><stop offset=".28" stop-color="#ffaa7c" stop-opacity=".72"/><stop offset=".68" stop-color="#d2866b" stop-opacity=".14"/><stop offset="1" stop-color="#d69c7b" stop-opacity="0"/>
</radialGradient>
<radialGradient id="soft" cx=".24" cy=".14" r=".60"><stop stop-color="#f5ffff" stop-opacity=".53"/><stop offset=".66" stop-color="#d9fff6" stop-opacity=".03"/><stop offset="1" stop-color="#9efff2" stop-opacity="0"/></radialGradient>
<linearGradient id="edge" x1=".22" y1=".02" x2=".82" y2=".96"><stop stop-color="#edfffe"/><stop offset=".33" stop-color="#70ffeb" stop-opacity=".2"/><stop offset=".73" stop-color="#7adccc" stop-opacity=".45"/><stop offset="1" stop-color="#ffcda1"/></linearGradient>
<filter id="shade" x="-.25" y="-.5" width="1.5" height="2"><feGaussianBlur stdDeviation="1.7"/></filter>
</defs>`
const simple =
  '<defs><linearGradient id="tiny" x2=".32" y2="1"><stop stop-color="#2bc9a5"/><stop offset=".55" stop-color="#068272"/><stop offset="1" stop-color="#094b50"/></linearGradient></defs>'

function line(stroke, weight) {
  return `<path d="${pulsePath}" fill="none" stroke="${stroke}" stroke-width="${weight}" stroke-linejoin="round" stroke-linecap="round"/>`
}

// Windows and non-maskable web icons are circular. The Mac bundle uses a
// padded tile, while maskable icons have opaque full-bleed backgrounds.
export function brandSVG(kind, size) {
  if (kind === 'menu') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">${line('#000', 3.6)}</svg>`
  }
  const mac = kind === 'mac'
  const cover = kind === 'mask'
  const small = size <= 32
  const shape = cover
    ? '<rect width="100" height="100"'
    : mac
      ? '<rect x=".4" y=".4" width="99.2" height="99.2" rx="23"'
      : '<circle cx="50" cy="50" r="49.6"'
  const view = mac ? (size <= 32 ? '-4 -4 108 108' : '-10 -10 120 120') : '0 0 100 100'
  let art = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${view}" fill="none">`
  art += small ? simple : finish
  for (const id of small ? ['tiny'] : ['body', 'aura', 'reflex', 'soft']) {
    art += shape + ` fill="url(#${id})"/>`
  }
  if (!small && !cover) art += shape + ' stroke="url(#edge)" stroke-width=".65"/>'
  if (kind !== 'orb') {
    const scale = cover ? 1.97 : mac ? 2.04 : small ? 2.31 : 2.2
    const weight = small ? (size <= 18 ? 4.25 : 3.65) : cover || mac ? 3.15 : size <= 64 ? 2.95 : 2.63
    art += `<g transform="translate(50 50) scale(${scale}) translate(-18 -18)">`
    if (!small)
      art +=
        '<g transform="translate(0 .85)" opacity=".48" filter="url(#shade)">' +
        line('#003238', weight + 0.28) +
        '</g>'
    art += line('#fff', weight) + '</g>'
  }
  return art + '</svg>'
}

export function renderIcon(kind, size) {
  const svg = new Resvg(brandSVG(kind, size))
  try {
    const image = svg.render()
    try {
      return Buffer.from(image.asPng())
    } finally {
      image.free()
    }
  } finally {
    svg.free()
  }
}

export const menuIcon = (size) => renderIcon('menu', size)

export function iconset(dir) {
  mkdirSync(dir)
  const cache = new Map()
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale
      if (!cache.has(px)) cache.set(px, renderIcon('mac', px))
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
    const b = renderIcon('app', size),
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

// Presentation in the offline page and the bundled guide must work with no
// network, fonts or external images. Touch only the explicitly marked regions.
function inlineMark(size) {
  return brandSVG('app', size).replace('xmlns="http://www.w3.org/2000/svg"', 'aria-hidden="true"')
}

export function syncBrand(write = false) {
  const stale = []
  const text = (file) => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
  function sync(file, next) {
    const path = join(root, file)
    if (write) {
      writeFileSync(path, next)
    } else if (typeof next === 'string' ? next !== text(file) : !next.equals(readFileSync(path))) {
      stale.push(file)
    }
  }
  function inline(file, parts) {
    let src = text(file)
    for (const [name, svg] of Object.entries(parts)) {
      const begin = '<!-- pulse:' + name + ' -->',
        end = '<!-- /pulse:' + name + ' -->'
      const start = src.indexOf(begin),
        stop = src.indexOf(end)
      if (start < 0 || stop < start || src.lastIndexOf(begin) !== start || src.lastIndexOf(end) !== stop)
        throw Error('Invalid brand markers in ' + file)
      src = src.slice(0, start + begin.length) + svg.replaceAll('\n', '') + src.slice(stop)
    }
    sync(file, src)
  }
  sync(
    'apps/web/src/pulse-brand.ts',
    `// Generated by pnpm icons. Edit scripts/icon.mjs instead.\nexport const pulsePath = '${pulsePath}'\n`,
  )
  const art = new Map([
    ['pulse.svg', brandSVG('app', 16) + '\n'],
    ['pulse-orb.svg', brandSVG('orb', 512) + '\n'],
    ['pulse-app.svg', brandSVG('app', 512) + '\n'],
    ['pulse-192.png', renderIcon('app', 192)],
    ['pulse-512.png', renderIcon('app', 512)],
    ['pulse-maskable-512.png', renderIcon('mask', 512)],
    ['apple-touch-icon.png', renderIcon('mask', 180)],
  ])
  for (const [name, file] of art) sync('apps/web/public/' + name, file)
  // Change only the icon URLs on updates. Preserve the installed PWA's identity.
  for (const file of ['apps/web/index.html', 'apps/web/public/manifest.webmanifest']) {
    const original = text(file)
    const expected = new Set(
      file.endsWith('.html')
        ? ['pulse.svg', 'apple-touch-icon.png']
        : ['pulse-192.png', 'pulse-512.png', 'pulse-maskable-512.png'],
    )
    const next = original.replace(
      /"\/(pulse\.svg|apple-touch-icon\.png|pulse-(?:maskable-)?\d+\.png)(?:\?v=[a-f\d]+)?"/g,
      (_, name) => {
        if (!expected.delete(name)) throw Error('Unexpected icon in ' + file + ': ' + name)
        const hash = createHash('sha256').update(art.get(name)).digest('hex').slice(0, 10)
        return '"/' + name + '?v=' + hash + '"'
      },
    )
    if (expected.size) throw Error('Missing icon links in ' + file + ': ' + [...expected].join(', '))
    sync(file, next)
  }
  inline('apps/web/public/pulse-sw.js', { offline: inlineMark(72) })
  inline('deploy/使用说明.html', {
    guide: inlineMark(34),
    chip:
      '<g transform="translate(-76.5 -1.5) scale(1.64) translate(-18 -18)">' +
      line('#75ffe2', 2.05) +
      '</g>',
  })
  if (stale.length) throw Error('Stale brand assets. Run pnpm icons and review: ' + stale.join(', '))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!['--check', '--write'].includes(process.argv[2])) throw Error('Use pnpm icons or pnpm icons:check')
  syncBrand(process.argv[2] === '--write')
  console.log('Pulse artwork ' + (process.argv[2] === '--write' ? 'generated' : 'verified'))
}
