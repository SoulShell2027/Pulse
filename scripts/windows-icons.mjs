import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const sizes = [16, 24, 32, 48, 64, 128, 256]
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

function requireIcon(ok, message = 'Invalid Windows icon resources') {
  if (!ok) throw new Error(message)
}

function bytes(buffer, start, length) {
  requireIcon(start >= 0 && length > 0 && start + length <= buffer.length)
  return buffer.subarray(start, start + length)
}

// Read just the resource layouts produced by CVTRES, Go and the x64 C# compiler.
// No image loading or code execution. COFF data references still need relocation.
function resources(image) {
  const pe = image.readUInt16LE(0) === 0x5a4d
  const header = pe ? image.readUInt32LE(0x3c) + 4 : 0
  if (pe)
    requireIcon(image.readUInt32LE(header - 4) === 0x4550 && image.readUInt16LE(header + 20) === 0x20b)
  requireIcon(image.readUInt16LE(header) === 0x8664)
  const table = header + 20 + image.readUInt16LE(header + 16)
  const sections = new Map()
  for (let i = 0; i < image.readUInt16LE(header + 2); i++) {
    const entry = bytes(image, table + 40 * i, 40)
    const name = entry.toString('ascii', 0, 8).replace(/\0+$/, '')
    if (!name.startsWith('.rsrc')) continue
    requireIcon(!sections.has(name))
    const data = bytes(image, entry.readUInt32LE(20), entry.readUInt32LE(16))
    sections.set(name, { entry, data, index: i + 1 })
  }
  const root = sections.get(pe ? '.rsrc' : '.rsrc$01')
  const payload = pe ? root : sections.get('.rsrc$02')
  requireIcon(root && payload)
  const base = root.entry.readUInt32LE(12)
  const relocations = new Map()
  if (pe) {
    // The PE32+ resource directory must point to the start of .rsrc.
    requireIcon(
      image.readUInt32LE(header + 20 + 128) === base && image.readUInt32LE(header + 20 + 132) > 0,
    )
  } else {
    for (let i = 0; i < root.entry.readUInt16LE(32); i++) {
      const rel = bytes(image, root.entry.readUInt32LE(24) + i * 10, 10)
      const index = rel.readUInt32LE(4)
      requireIcon(rel.readUInt16LE(8) === 3 && index < image.readUInt32LE(12))
      const symbol = bytes(image, image.readUInt32LE(8) + index * 18, 18)
      requireIcon(symbol.readInt16LE(12) === payload.index)
      relocations.set(rel.readUInt32LE(0), symbol.readUInt32LE(8))
    }
  }
  function directory(at, leaf = false) {
    const entries = new Map()
    requireIcon(root.data.readUInt16LE(at + 12) === 0)
    for (let i = 0; i < root.data.readUInt16LE(at + 14); i++) {
      const pos = at + 16 + 8 * i
      const id = root.data.readUInt32LE(pos)
      const ref = root.data.readUInt32LE(pos + 4)
      const isLeaf = ref < 0x80000000
      requireIcon(!entries.has(id) && isLeaf === leaf)
      entries.set(id, ref & 0x7fffffff)
    }
    return entries
  }
  const types = directory(0)
  function read(type) {
    requireIcon(types.has(type))
    const result = new Map()
    for (const [id, at] of directory(types.get(type))) {
      const languages = directory(at, true)
      requireIcon(languages.size === 1)
      const ref = languages.values().next().value
      const offset = root.data.readUInt32LE(ref) + (pe ? -base : relocations.get(ref))
      result.set(id, bytes(payload.data, offset, root.data.readUInt32LE(ref + 4)))
    }
    return result
  }
  return { groups: read(14), frames: read(3) }
}

// RT_GROUP_ICON entries replace each ICO file offset with an RT_ICON ID.
// The tray and the Go executable use different IDs, even for identical PNGs.
export function checkWindowsIcon(image, ico) {
  const { groups, frames } = resources(image)
  requireIcon(groups.size === 1 && frames.size === sizes.length)
  const group = groups.values().next().value
  requireIcon(group.length === 6 + sizes.length * 14 && group.readUInt32LE(0) === 0x10000)
  requireIcon(group.readUInt16LE(4) === sizes.length && group.subarray(0, 6).equals(ico.subarray(0, 6)))
  for (const [i, size] of sizes.entries()) {
    const a = 6 + i * 16
    const b = 6 + i * 14
    const frame = frames.get(group.readUInt16LE(b + 12))
    const expected = bytes(ico, ico.readUInt32LE(a + 12), ico.readUInt32LE(a + 8))
    requireIcon(
      ico[a] === size % 256 &&
        ico[a + 1] === size % 256 &&
        ico.readUInt16LE(a + 6) === 32 &&
        group.subarray(b, b + 12).equals(ico.subarray(a, a + 12)) &&
        expected.subarray(0, png.length).equals(png) &&
        expected.readUInt32BE(16) === size &&
        expected.readUInt32BE(20) === size &&
        frame?.equals(expected),
      'Missing or stale ' + size + 'px Windows icon',
    )
  }
}

export function verifyWindowsIcon(file, ico) {
  try {
    checkWindowsIcon(readFileSync(file), ico)
  } catch (error) {
    throw new Error('Icon verification failed for ' + file + ': ' + error.message, { cause: error })
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  verifyWindowsIcon(process.argv[2], readFileSync(process.argv[3]))
  console.log('verified')
}
