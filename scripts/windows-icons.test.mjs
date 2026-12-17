import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkWindowsIcon } from './windows-icons.mjs'

// An independent fixture from the tracked COFF payload. Do not require the SDK
// or block Unix developers editing the artwork before a Windows refresh.
const object = readFileSync(new URL('../apps/monitor/resource_windows_amd64.syso', import.meta.url))
const frames = []
const start = Buffer.from('89504e470d0a1a0a', 'hex')
const end = Buffer.from('0000000049454e44ae426082', 'hex')
for (let offset = 0; (offset = object.indexOf(start, offset)) >= 0; ) {
  const stop = object.indexOf(end, offset)
  assert.ok(stop > offset)
  frames.push(object.subarray(offset, stop + end.length))
  offset = stop + end.length
}
assert.equal(frames.length, 7)
const header = Buffer.alloc(6 + frames.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(frames.length, 4)
let length = header.length
for (const [i, frame] of frames.entries()) {
  const pos = 6 + 16 * i
  header[pos] = header[pos + 1] = frame.readUInt32BE(16) % 256
  header.writeUInt16LE(1, pos + 4)
  header.writeUInt16LE(32, pos + 6)
  header.writeUInt32LE(frame.length, pos + 8)
  header.writeUInt32LE(length, pos + 12)
  length += frame.length
}
const ico = Buffer.concat([header, ...frames])

test('CVTRES keeps only the CodeView signature, without embedded build paths', () => {
  const section = 20 + object.readUInt16LE(16)
  assert.equal(object.toString('ascii', section, section + 8), '.debug$S')
  const debug = object.readUInt32LE(section + 20)
  assert.equal(object.readUInt32LE(section + 16), 4)
  assert.equal(object.readUInt32LE(debug), 4)
  assert.equal(object.readUInt32LE(section + 40 + 20), debug + 4)
  const symbol = object.readUInt32LE(8) + 2 * 18
  assert.equal(object.toString('ascii', symbol, symbol + 8), '.debug$S')
  assert.equal(object[symbol + 17], 1)
  assert.equal(object.readUInt32LE(symbol + 18), 4)
})

test('CVTRES object must match every icon, including the smallest and largest', () => {
  checkWindowsIcon(object, ico)
  for (let i = 0; i < frames.length; i++) {
    const stale = Buffer.from(ico)
    stale[header.readUInt32LE(6 + 16 * i + 12) + 32] ^= 1
    assert.throws(() => checkWindowsIcon(object, stale), /stale/)
  }
  assert.throws(() => checkWindowsIcon(object, ico.subarray(0, -1)))
})

// Minimal in-memory PE32+ resource tree, using the tray compiler's ID layout.
function trayFixture() {
  const head = Buffer.alloc(512)
  head.write('MZ')
  head.writeUInt32LE(64, 0x3c)
  head.write('PE', 64)
  head.writeUInt16LE(0x8664, 68)
  head.writeUInt16LE(1, 70)
  head.writeUInt16LE(240, 84)
  head.writeUInt16LE(0x20b, 88)
  head.writeUInt32LE(0x4000, 88 + 128)
  const section = 88 + 240
  head.write('.rsrc', section)
  head.writeUInt32LE(0x4000, section + 12)
  head.writeUInt32LE(head.length, section + 20)
  const tree = Buffer.alloc(448)
  function branch(at, id, ref, leaf = false) {
    const count = tree.readUInt16LE(at + 14)
    tree.writeUInt16LE(count + 1, at + 14)
    tree.writeUInt32LE(id, at + 16 + 8 * count)
    tree.writeUInt32LE(ref + (leaf ? 0 : 0x80000000), at + 20 + 8 * count)
  }
  branch(0, 3, 32)
  branch(0, 14, 104)
  const group = Buffer.alloc(104)
  header.copy(group, 0, 0, 6)
  let base = 0x4000 + tree.length
  for (const [i, data] of [...frames, group].entries()) {
    const item = 128 + 24 * i
    const ref = 320 + 16 * i
    if (data === group) branch(104, 32512, item)
    else {
      branch(32, i + 2, item)
      header.copy(group, 6 + 14 * i, 6 + 16 * i, 18 + 16 * i)
      group.writeUInt16LE(i + 2, 18 + 14 * i)
    }
    branch(item, 0, ref, true)
    tree.writeUInt32LE(base, ref)
    tree.writeUInt32LE(data.length, ref + 4)
    base += data.length
  }
  head.writeUInt32LE(base - 0x4000, 88 + 132)
  head.writeUInt32LE(base - 0x4000, section + 16)
  return Buffer.concat([head, tree, ...frames, group])
}

test('PE verification follows group IDs and rejects stale or unreachable frames', () => {
  const image = trayFixture()
  checkWindowsIcon(image, ico)
  const stale = Buffer.from(image)
  stale[stale.indexOf(frames[2]) + 32] ^= 1
  assert.throws(() => checkWindowsIcon(Buffer.concat([stale, ico]), ico), /32px/)
  image.writeUInt16LE(3, image.length - 104 + 18)
  assert.throws(() => checkWindowsIcon(image, ico), /16px/)
  assert.throws(() => checkWindowsIcon(image.subarray(0, -1), ico))
})
