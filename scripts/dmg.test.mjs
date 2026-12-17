import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { dmgRelease, dmgTargets, menuResources, verifyArtifact } from './dmg.mjs'
import { brandSVG, pulsePath } from './icon.mjs'
import { numericVersion, releaseName } from './release.mjs'

const mac = { platform: 'darwin', archive: true, arch: 'arm64' }
const full = { platform: 'win32', archive: true, all: true }
const both = ['arm64', 'amd64']

test('AppKit menu template ships in standard and Retina resolutions with alpha', () => {
  const icons = menuResources()
  for (const [name, size] of [
    ['PulseMenuTemplate.png', 18],
    ['PulseMenuTemplate@2x.png', 36],
  ]) {
    const png = icons[name]
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
    assert.equal(png[25], 6) // RGBA
    const svg = brandSVG('menu', size)
    assert.ok(svg.includes(`d="${pulsePath}"`))
    assert.match(svg, /stroke="#000"/)
    assert.doesNotMatch(svg, /<(circle|rect|image)\b/)
  }
})

test('Native packages include a matching DMG only on macOS', () => {
  assert.deepEqual(dmgTargets(mac), ['arm64'])
  assert.deepEqual(dmgTargets({ ...mac, arch: 'x64' }), ['amd64'])
  assert.deepEqual(dmgTargets({ ...mac, archive: false }), [])
  assert.deepEqual(dmgTargets({ ...mac, platform: 'linux', host: 'mac-builder' }), [])
  assert.deepEqual(dmgTargets({ ...mac, all: true }), both)
  assert.deepEqual(dmgTargets({ ...mac, dmgOnly: true }), both)
})

test('Cross builds require an explicit Mac for DMG creation and keep existing formats available', () => {
  for (const platform of ['win32', 'linux']) {
    const options = { ...full, platform }
    assert.deepEqual(dmgTargets(options), [])
    assert.deepEqual(dmgTargets({ ...options, host: 'builder@pack-mac.local' }), both)
    const dmgOnly = { ...options, all: false, dmgOnly: true }
    assert.throws(() => dmgTargets(dmgOnly), /PULSE_DMG_HOST/)
    assert.deepEqual(dmgTargets({ ...dmgOnly, host: 'builder-mac' }), both)
  }
})

test('DMG labels follow the release and reject unsupported architectures or invalid remote arguments', () => {
  assert.deepEqual(dmgRelease('7.1.12', 'organic', 'arm64'), {
    arch: 'arm64',
    platform: 'Apple 芯片版',
    archive: 'Pulse-7.1.12-organic-darwin-arm64.tar.gz',
    image: 'Pulse-7.1.12-Apple-Silicon.dmg',
  })
  const intel = dmgRelease('7.1.12', 'organic', 'amd64')
  assert.equal(intel.image, 'Pulse-7.1.12-Intel.dmg')
  assert.equal(intel.archive, 'Pulse-7.1.12-organic-darwin-amd64.tar.gz')
  for (const host of ['-option', 'user@host:22', 'user@mac extra', 'mac/path']) {
    assert.throws(() => dmgTargets({ ...full, host }), /PULSE_DMG_HOST/)
  }
  assert.throws(() => dmgRelease('7.0/1', 'organic', 'amd64'))
  assert.throws(() => dmgRelease('7.0.0', 'two words', 'amd64'))
  assert.throws(() => dmgRelease('7.0.0', 'organic', 'x86'))
})

test('RC builds retain their own health and artifact identifiers but have numeric OS versions', () => {
  const rc = '7.0.1-rc.1'
  assert.equal(numericVersion(rc), '7.0.1')
  assert.equal(numericVersion('7.0.1'), '7.0.1')
  assert.equal(releaseName(rc, 'organic'), '7.0.1-rc.1-organic')
  assert.equal(releaseName('7.0.1', 'organic'), '7.0.1-organic')
  const image = dmgRelease(rc, 'organic', 'arm64')
  assert.equal(image.image, 'Pulse-7.0.1-rc.1-Apple-Silicon.dmg')
  assert.equal(image.archive, 'Pulse-7.0.1-rc.1-organic-darwin-arm64.tar.gz')
  for (const suffix of ['-rc', '-rc.0', '-rc.01', '-rc.1/2', '-rc.1;echo', '-rc.1 extra', '-rc.1\n']) {
    assert.throws(() => dmgRelease('7.0.1' + suffix, 'organic', 'arm64'))
  }
})

test('A partial transfer or swapped checksum manifest cannot be published', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-dmg-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = 'Pulse-test.dmg'
  const path = join(dir, file)
  const digest = createHash('sha256').update('complete').digest('hex')
  writeFileSync(path, 'complete')
  writeFileSync(path + '.sha256', digest + '  ' + file + '\n')
  verifyArtifact(dir, file)
  writeFileSync(path, 'partial')
  assert.throws(() => verifyArtifact(dir, file), /Checksum mismatch/)
  writeFileSync(path, 'complete')
  writeFileSync(path + '.sha256', digest + '  another.dmg\n')
  assert.throws(() => verifyArtifact(dir, file), /Checksum mismatch/)
})
