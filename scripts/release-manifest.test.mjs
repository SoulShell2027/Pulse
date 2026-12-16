import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { linkSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkUnsigned, createRelease, packageNames, verifyRelease } from './release-manifest.mjs'

const file = 'pulse-release.json'
const version = '8.0.0'
const actualVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version
const tool = fileURLToPath(new URL('./release-manifest.mjs', import.meta.url))
const names = [
  'Pulse-8.0.0-organic-windows-x64.zip',
  'Pulse-8.0.0-organic-windows-x64-enhanced.zip',
  'Pulse-8.0.0-organic-darwin-arm64.tar.gz',
  'Pulse-8.0.0-organic-darwin-amd64.tar.gz',
  'Pulse-8.0.0-organic-linux-amd64.tar.gz',
  'Pulse-8.0.0-organic-linux-arm64.tar.gz',
  'Pulse-8.0.0-Apple-Silicon.dmg',
  'Pulse-8.0.0-Intel.dmg',
]
function fixture(t, v = version) {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of packageNames(v)) writeFileSync(join(dir, name), name)
  return dir
}

// CLI subprocesses never inherit the operator's signing configuration.
function cli(dir, mode, env = {}) {
  const result = spawnSync(process.execPath, [tool, mode, dir], {
    env: { SystemRoot: process.env.SystemRoot ?? '', ...env },
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.error) throw result.error
  return result
}

test('Package size limit matches the Go updater before hashing or comparing package bytes', (t) => {
  const dir = fixture(t)
  const envelope = JSON.parse(createRelease(dir, version))
  const check = (size) => {
    envelope.manifest.artifacts[0].size = size
    checkUnsigned(dir, version, Buffer.from(JSON.stringify(envelope) + '\n'))
  }
  // At the limit we reach the real file, which is smaller than the declared size.
  assert.throws(() => check(2 ** 31), /size or SHA-256 mismatch/)
  assert.throws(() => check(2 ** 31 + 1), /Invalid package entry/)
})

test('Unsigned inventory is deterministic across the eight platform and edition names', (t) => {
  const dir = fixture(t)
  assert.deepEqual(packageNames(version), names)
  const raw = createRelease(dir, version)
  const { manifest, algorithm, signature } = JSON.parse(raw)
  assert.equal(algorithm, 'unsigned')
  assert.equal(signature, '')
  assert.equal(manifest.product, 'Pulse')
  assert.equal(manifest.version, version)
  assert.equal(manifest.edition, 'organic')
  assert.deepEqual(
    manifest.artifacts,
    names.map((name) => ({
      name,
      size: Buffer.byteLength(name),
      sha256: createHash('sha256').update(name).digest('hex'),
    })),
  )
  checkUnsigned(dir, version, raw)
  assert.deepEqual(createRelease(dir, version), raw)
  const { publicKey } = generateKeyPairSync('ed25519')
  assert.throws(() => verifyRelease(dir, version, raw, publicKey))
  for (const v of [
    '../8.0.0',
    '8.0',
    '8.0.0-rc.0',
    '08.0.0',
    '8.0.0+suffix',
    '8.0.0\n',
    '8.0.0/evil',
    '8.0.0-rc.1\\evil',
    123,
  ])
    assert.throws(() => packageNames(v))
  assert.equal(packageNames('8.0.1-rc.3')[6], 'Pulse-8.0.1-rc.3-Apple-Silicon.dmg')
})

test('Ed25519 signs exactly the versioned prefix plus compact raw manifest, and requires an independent pin', (t) => {
  const dir = fixture(t)
  const keys = generateKeyPairSync('ed25519')
  const other = generateKeyPairSync('ed25519')
  const raw = createRelease(dir, version, keys.privateKey)
  const { manifest, algorithm, signature } = JSON.parse(raw)
  assert.equal(algorithm, 'Ed25519')
  assert.equal(Buffer.from(signature, 'base64').length, 64)
  const payload = Buffer.from('pulse-release-v1\n' + JSON.stringify(manifest))
  assert.equal(verify(null, payload, keys.publicKey, Buffer.from(signature, 'base64')), true)
  assert.equal(
    verify(null, Buffer.from(JSON.stringify(manifest)), keys.publicKey, Buffer.from(signature, 'base64')),
    false,
  )
  assert.deepEqual(raw, createRelease(dir, version, keys.privateKey))
  verifyRelease(dir, version, raw, keys.publicKey)
  assert.throws(() => verifyRelease(dir, version, raw))
  assert.throws(() => verifyRelease(dir, version, raw, other.publicKey))
  assert.throws(() => verifyRelease(dir, version, raw, keys.privateKey))
  assert.throws(() => createRelease(dir, version, keys.publicKey))
  assert.throws(() => createRelease(dir, version, generateKeyPairSync('x25519').privateKey))
  assert.throws(() => checkUnsigned(dir, version, raw))
})

test('Strict wire format rejects malformed, duplicate, downgraded and even signed but invalid fields', (t) => {
  const dir = fixture(t)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = createRelease(dir, version, privateKey)
  const reject = (bytes) =>
    assert.throws(() => verifyRelease(dir, version, Buffer.from(bytes), publicKey))
  const text = raw.toString()
  for (const malformed of [
    text.trimEnd(),
    text + '\n',
    text.replace('{"schema":1', '{"schema":1,"schema":1'),
    text.replace('Ed25519', 'unsigned'),
    text.replace('=="}', '"}'),
    text.replace('{"manifest":', '{"publicKey":"injected","manifest":'),
    text.replace('"schema":1', '"schema": 1'),
    text + ' '.repeat(16384),
    text.replace('{"manifest"', '{"manifest":{},"manifest"'),
  ])
    reject(malformed)
  for (const change of [
    (m) => (m.product = 'Other'),
    (m) => (m.version = '7.9.9'),
    (m) => (m.edition = 'beta'),
    (m) => (m.schema = 2),
    (m) => m.artifacts.pop(),
    (m) => m.artifacts.reverse(),
    (m) => (m.artifacts[1] = m.artifacts[0]),
    (m) => (m.artifacts[0].name = '../outside.zip'),
    (m) => (m.artifacts[0].url = 'untrusted'),
    (m) => (m.artifacts[0].size = 0),
    (m) => (m.artifacts[0].size = 0.5),
    (m) => (m.artifacts[0].size = 2 ** 53),
    (m) => (m.artifacts[0].sha256 = 'a'.repeat(63)),
    (m) => (m.artifacts[0].sha256 = 'F'.repeat(64)),
  ]) {
    const envelope = JSON.parse(raw)
    change(envelope.manifest)
    envelope.signature = sign(
      null,
      Buffer.from('pulse-release-v1\n' + JSON.stringify(envelope.manifest)),
      privateKey,
    ).toString('base64')
    reject(JSON.stringify(envelope) + '\n')
  }
})

test('Whole-file hashing detects a changed final byte, truncation, links, extras and mismatched sidecars', (t) => {
  const dir = fixture(t)
  const target = join(dir, names[0])
  const data = Buffer.alloc(2 ** 20 + 7, 1)
  writeFileSync(target, data)
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = createRelease(dir, version, privateKey)
  verifyRelease(dir, version, raw, publicKey)
  const fail = () => assert.throws(() => verifyRelease(dir, version, raw, publicKey))
  data[data.length - 1] = 0
  writeFileSync(target, data)
  fail()
  writeFileSync(target, data.subarray(0, 512))
  fail()
  writeFileSync(target, '')
  fail()
  data[data.length - 1] = 1
  writeFileSync(target, data)
  renameSync(target, target + '.bad')
  fail()
  renameSync(target + '.bad', target)
  const extra = join(dir, 'Pulse-7.4.0-Intel.dmg')
  writeFileSync(extra, 'unexpected')
  fail()
  rmSync(extra)
  const other = join(dir, names[1])
  rmSync(other)
  linkSync(target, other)
  assert.throws(() => createRelease(dir, version))
  rmSync(other)
  writeFileSync(other, names[1])
  const lines = JSON.parse(raw).manifest.artifacts.map((a) => a.sha256 + '  ' + a.name)
  writeFileSync(target + '.sha256', lines[0] + '\r\n')
  writeFileSync(join(dir, 'SHA256SUMS.txt'), lines.toReversed().join('\n') + '\n')
  verifyRelease(dir, version, raw, publicKey)
  writeFileSync(target + '.sha256', lines[1] + '\n')
  fail()
  rmSync(target + '.sha256')
  writeFileSync(join(dir, 'SHA256SUMS.txt'), lines.slice(1).join('\n'))
  fail()
})

test('CLI creates only an unsigned manifest without a key, never signs through an in-tree path or silently downgrades', (t) => {
  const dir = fixture(t, actualVersion)
  const target = join(dir, file)
  const create = cli(dir, 'create')
  assert.equal(create.status, 0, create.stderr)
  assert.match(create.stdout, /UNSIGNED/)
  assert.equal(cli(dir, 'check').status, 0)
  assert.notEqual(cli(dir, 'verify').status, 0)
  const previous = readFileSync(target)
  for (const path of [
    'relative-private-test-secret.pem',
    fileURLToPath(new URL('../package.json', import.meta.url)),
    join(dir, packageNames(actualVersion)[0]),
  ]) {
    const rejected = cli(dir, 'create', { PULSE_RELEASE_PRIVATE_KEY_FILE: path })
    assert.notEqual(rejected.status, 0)
    assert(!rejected.stderr.includes(path))
    assert.deepEqual(readFileSync(target), previous)
  }
  const { privateKey } = generateKeyPairSync('ed25519')
  const signed = createRelease(dir, actualVersion, privateKey)
  writeFileSync(target, signed)
  assert.notEqual(cli(dir, 'create').status, 0)
  assert.notEqual(cli(dir, 'check').status, 0)
  assert.deepEqual(readFileSync(target), signed)
})
