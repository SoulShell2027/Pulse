import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { root, run, goDir, pnpm, version, edition, release } from './common.mjs'
import { buildSensors } from './sensors.mjs'
import { buildTray } from './tray.mjs'
import { join } from 'node:path'
import { icon, syncBrand } from './icon.mjs'
import { verifyWindowsIcon } from './windows-icons.mjs'
import { buildUnix } from './unix.mjs'
import { buildDMGs, dmgTargets } from './dmg.mjs'
syncBrand()
const dist = root + 'dist/'
mkdirSync(dist, { recursive: true })
const windows = process.platform === 'win32'
const all = process.argv.includes('--all')
const archive = process.argv.includes('--zip')
const dmgOnly = process.argv.includes('--dmg-only')
const host = process.env.PULSE_DMG_HOST
const images = dmgTargets({ platform: process.platform, arch: process.arch, archive, all, dmgOnly, host })
const sensors = windows && !dmgOnly ? buildSensors(dist) : undefined
pnpm('--filter', '@pulse/web', 'build')
writeFileSync(goDir + '/ui/.keep', '')
if (all || !windows || dmgOnly)
  buildUnix({ all, archive, targets: dmgOnly ? images.map((arch) => 'darwin-' + arch) : undefined })
if (windows && !dmgOnly) buildWindows()
if (images.length) buildDMGs({ root, version, edition, images, host })
else if (all && archive)
  console.log(
    'Skipped Apple silicon and Intel DMGs. Set PULSE_DMG_HOST to an SSH host running macOS, or run pnpm package:dmg on a Mac.',
  )

function buildWindows() {
  const path = join(dist, 'Pulse.ico')
  icon(path)
  const expected = readFileSync(path)
  run('powershell.exe', [
    '-NoProfile',
    '-File',
    root + 'scripts/resources.ps1',
    '-Version',
    version,
    '-Node',
    process.execPath,
  ])
  buildTray(dist, path)
  run(
    'go',
    [
      'build',
      '-trimpath',
      '-ldflags',
      '-s -w -H=windowsgui -X main.version=' + release + ' ' + sensors.flags,
      '-o',
      dist + 'Pulse.exe',
      '.',
    ],
    goDir,
    { GOOS: 'windows', GOARCH: 'amd64' },
  )
  verifyWindowsIcon(dist + 'Pulse.exe', expected)
  verifyWindowsIcon(dist + 'PulseTray.exe', expected)
  if (process.argv.includes('--zip')) {
    const label = 'Pulse-' + release + '-windows-x64'
    const dir = dist + label + '/'
    mkdirSync(dir, { recursive: true })
    const scripts = [
      'Install.cmd',
      'Uninstall.cmd',
      'Stop-Preview.cmd',
      'Start-Enhanced.cmd',
      'Pulse-Service.ps1',
      'README.txt',
      '使用说明.html',
    ]
    const files = ['Pulse.exe', 'PulseTray.exe', ...scripts]
    for (const name of ['Pulse.exe', 'PulseTray.exe']) {
      copyFileSync(dist + name, dir + name)
      verifyWindowsIcon(dir + name, expected)
    }
    for (const name of scripts) {
      const text = readFileSync(root + 'deploy/' + name, 'utf8').replace(/\r?\n/g, '\r\n')
      writeFileSync(dir + name, (name.endsWith('.txt') ? '\ufeff' : '') + text)
    }
    mkdirSync(dir + 'sensors', { recursive: true })
    for (const name of sensors.files) {
      const relative = 'sensors/' + name
      copyFileSync(dist + relative, dir + relative)
      files.push(relative)
    }
    const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
    writeFileSync(
      dir + 'SHA256SUMS.txt',
      files.map((name) => sha(dir + name) + '  ' + name).join('\r\n') + '\r\n',
    )
    const enhanced = process.argv.includes('--enhanced')
    run('powershell.exe', [
      '-NoProfile',
      '-File',
      root + 'scripts/package.ps1',
      '-Label',
      label,
      ...(enhanced ? ['-Enhanced'] : []),
    ])
    for (const suffix of enhanced ? ['', '-enhanced'] : ['']) {
      const name = label + suffix + '.zip'
      writeFileSync(dist + name + '.sha256', sha(dist + name) + '  ' + name + '\r\n')
      console.log('Ready: dist/' + name)
    }
  }
}
