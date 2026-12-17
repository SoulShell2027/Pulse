import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { edition, pnpm, root, run, version, release } from './common.mjs'
import { dmgRelease, verifyArtifact } from './dmg.mjs'
import { extractVerified } from './ci-archive.mjs'
import { verifyWindowsIcon } from './windows-icons.mjs'
import { smokeDashboard } from './ci-smoke.mjs'

const windows = process.platform === 'win32'
const arch = process.arch === 'x64' ? 'amd64' : process.arch
const target = windows ? 'windows-' + process.arch : process.platform + '-' + arch
const label = 'Pulse-' + release + '-' + target
const dist = join(root, 'dist')

assert(/^(windows-x64|(darwin|linux)-(arm64|amd64))$/.test(target), 'Unsupported native CI platform')
if (process.env.PULSE_CI_TARGET)
  assert.equal(target, process.env.PULSE_CI_TARGET, 'Wrong runner architecture')
for (const workspace of ['apps/web', 'packages/ui']) {
  assert.equal(
    JSON.parse(readFileSync(join(root, workspace, 'package.json'), 'utf8')).version,
    version,
    workspace + ' version mismatch',
  )
}

// Native jobs never request elevated hardware access or delegate builds over SSH.
process.env.CI = 'true'
delete process.env.PULSE_DMG_HOST
delete process.env.PULSE_HARDWARE_TEST
console.log('Pulse CI', target, release)
if (process.platform === 'linux') run('python3', ['-I', '-B', join(root, 'scripts/test-linux-meter.py')])
if (process.platform === 'darwin') {
  // The Cocoa fixture imports Launcher.m directly. Do not launch the .app.
  const work = mkdtempSync(join(tmpdir(), 'pulse-menu-tests-'))
  try {
    const executable = join(work, 'pulse-menu-tests')
    execFileSync(
      'clang',
      [
        '-mmacosx-version-min=12.0',
        '-framework',
        'Cocoa',
        '-Wall',
        '-Werror',
        '-O2',
        '-fobjc-arc',
        join(root, 'scripts/test-mac-launcher.m'),
        '-o',
        executable,
      ],
      { cwd: root, stdio: 'inherit' },
    )
    execFileSync(executable, [], { cwd: root, stdio: 'inherit', timeout: 30000 })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
pnpm('test')
pnpm('package')

const packages = windows ? [label + '.zip', label + '-enhanced.zip'] : [label + '.tar.gz']
// dmg.sh already mounts the image and verifies the actual application and embedded CLI.
if (process.platform === 'darwin') packages.push(dmgRelease(version, edition, arch).image)

for (const name of packages) {
  verifyArtifact(dist, name)
  if (!name.endsWith('.dmg')) {
    const dir = mkdtempSync(join(tmpdir(), 'pulse-check-'))
    try {
      const unpacked = extractVerified(join(dist, name), dir)
      if (windows) {
        const ico = readFileSync(join(dist, 'Pulse.ico'))
        for (const file of ['Pulse.exe', 'PulseTray.exe']) verifyWindowsIcon(join(unpacked, file), ico)
      }
      await smokeDashboard(join(unpacked, windows ? 'Pulse.exe' : 'pulse'), release)
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  }
  console.log('Verified', name)
}

// Only explicit artifacts from this native job may leave a hosted worker.
if (process.env.GITHUB_OUTPUT) {
  const files = packages.flatMap((name) => ['dist/' + name, 'dist/' + name + '.sha256'])
  appendFileSync(process.env.GITHUB_OUTPUT, ['files<<PULSE_END', ...files, 'PULSE_END', ''].join('\n'))
}
console.log('Pulse CI passed', target)
