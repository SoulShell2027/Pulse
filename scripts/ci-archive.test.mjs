import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { extractVerified } from './ci-archive.mjs'

function fixture(t, { extra = [], corrupt = false, executable = true, meter = true } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'pulse-archive-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const label = 'Pulse-7.1.0-organic-linux-amd64'
  const archive = join(tmp, label + '.tar.gz')
  const dir = join(tmp, 'unpacked')
  mkdirSync(join(tmp, label))
  mkdirSync(dir)
  const files = ['pulse', 'pulse-meter.py', 'README.md', 'service.sh', 'NOTICE.txt', ...extra]
  const lines = files.map((name) => {
    writeFileSync(join(tmp, label, name), name, {
      mode: executable && (name !== 'pulse-meter.py' || meter) ? 0o755 : 0o644,
    })
    return createHash('sha256').update(name).digest('hex') + '  ' + name
  })
  writeFileSync(join(tmp, label, 'SHA256SUMS.txt'), lines.join('\n') + '\n')
  if (corrupt) writeFileSync(join(tmp, label, 'pulse'), 'changed')
  const entries = [...files, 'SHA256SUMS.txt'].map((name) => label + '/' + name)
  execFileSync('tar', ['-czf', archive, ...entries], {
    cwd: tmp,
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  return { archive, dir, label }
}

test('Verification returns the package root and refuses a second extraction into it', (t) => {
  const { archive, dir, label } = fixture(t)
  assert.equal(extractVerified(archive, dir), join(dir, label))
  assert.throws(() => extractVerified(archive, dir), /empty directory/)
})

test('An unexpected device list fails before extraction even with a matching hash', (t) => {
  const { archive, dir } = fixture(t, { extra: ['devices.json'] })
  assert.throws(() => extractVerified(archive, dir), /Unexpected tar entries/)
  assert.deepEqual(readdirSync(dir), [])
})

test('A damaged binary fails the package manifest check', (t) => {
  const { archive, dir } = fixture(t, { corrupt: true })
  assert.throws(() => extractVerified(archive, dir), /checksum mismatch/)
})

test('The Linux desktop meter must be executable', { skip: process.platform === 'win32' }, (t) => {
  const { archive, dir } = fixture(t, { meter: false })
  assert.throws(() => extractVerified(archive, dir), /Not executable: pulse-meter\.py/)
})

test('Unix launchers must be executable', { skip: process.platform === 'win32' }, (t) => {
  const { archive, dir } = fixture(t, { executable: false })
  assert.throws(() => extractVerified(archive, dir), /Not executable/)
})
