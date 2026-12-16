// Build from the archived releases, never from a live install or its data.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractVerified } from './ci-archive.mjs'
import { root } from './common.mjs'
import { verifyArtifact } from './dmg.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Build on Windows x64')
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const build = (out, source, flags = '') =>
  execFileSync('go', ['build', '-trimpath', '-ldflags=-s -w ' + flags, '-o', out, source], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, CGO_ENABLED: '0', GOOS: 'windows', GOARCH: 'amd64' },
  })
const base = mkdtempSync(join(tmpdir(), 'pulse-check-kit-'))
try {
  const stage = join(base, 'kit')
  const bins = join(stage, 'checks')
  mkdirSync(bins, { recursive: true })
  const probe = join(bins, 'check.exe')
  build(probe, 'scripts/hostcheck/main.go')
  const pins = [hash(probe)]
  for (const v of ['7.3.0', '7.4.0', '8.0.0']) {
    const src = join(root, 'dist', 'v' + v)
    const archive = 'Pulse-' + v + '-organic-windows-x64.zip'
    verifyArtifact(src, archive)
    const dir = join(base, v)
    mkdirSync(dir)
    extractVerified(join(src, archive), dir)
    const target = join(bins, 'Pulse-' + v + '.exe')
    copyFileSync(join(dir, 'Pulse.exe'), target)
    pins.push(hash(target))
  }
  build(
    join(stage, 'PulseVerify.exe'),
    'scripts/offlinecheck/main.go',
    '-X main.digests=' + pins.join(','),
  )
  const instructions = readFileSync(join(root, 'scripts/offlinecheck/README.txt'), 'utf8')
  writeFileSync(join(stage, 'README.txt'), '\ufeff' + instructions)
  const name = 'Pulse-7.3-8.0-Offline-Check-windows-x64.zip'
  const out = join(root, 'dist', 'verification')
  mkdirSync(out, { recursive: true })
  const zip = join(base, name)
  execFileSync('tar.exe', ['-a', '-cf', zip, 'PulseVerify.exe', 'README.txt', 'checks'], {
    cwd: stage,
    windowsHide: true,
  })
  const digest = hash(zip)
  copyFileSync(zip, join(out, name))
  writeFileSync(join(out, name + '.sha256'), digest + '  ' + name + '\n')
  verifyArtifact(out, name)
  console.log('Ready: dist/verification/' + name)
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 4 })
}
