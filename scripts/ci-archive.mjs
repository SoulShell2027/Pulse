import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const manifest = 'SHA256SUMS.txt'
const enhanced = ['Install-Enhanced.cmd', 'drivers/PawnIO_setup.exe', 'drivers/NOTICE.txt']

// Recompute the complete expected manifest. A manifest supplied by an archive
// must never decide which files to open, or expand the set of allowed files.
function verify(dir, files, name = manifest) {
  const lines = readFileSync(join(dir, name), 'utf8')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/)
    .sort()
  const expected = files
    .map((file) => {
      const path = join(dir, file)
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.nlink !== 1 || !stat.size) throw Error('Invalid file: ' + file)
      return createHash('sha256').update(readFileSync(path)).digest('hex') + '  ' + file
    })
    .sort()
  if (lines.length !== expected.length || lines.some((line, i) => line !== expected[i]))
    throw Error('Package checksum mismatch in ' + name)
}

// Windows PowerShell Compress-Archive uses backslashes. Use .NET Unicode paths
// rather than decoding the localized tar.exe output using a guessed code page.
function windows(archive, dir, extra) {
  const lock = new URL('../apps/sensors/packages.lock.json', import.meta.url)
  const deps = JSON.parse(readFileSync(lock, 'utf8')).dependencies['.NETFramework,Version=v4.7.2']
  const sensors = ['Pulse.Sensors.exe', 'Pulse.Sensors.exe.config', 'THIRD-PARTY-NOTICES.txt']
  for (const id of Object.keys(deps)) {
    if (!id.startsWith('Microsoft.NETFramework.') && id !== 'System.Management') sensors.push(id + '.dll')
  }
  const legacy = /^Pulse-7\.[34]\.0-organic-windows-x64\.zip$/.test(basename(archive))
  const files = [
    'Pulse.exe',
    ...(legacy ? [] : ['PulseTray.exe']),
    'Install.cmd',
    'Uninstall.cmd',
    'Stop-Preview.cmd',
    'Start-Enhanced.cmd',
    'Pulse-Service.ps1',
    'README.txt',
    '使用说明.html',
    ...[...sensors, manifest].map((s) => 'sensors/' + s),
  ]
  const allowed = [...files, manifest, ...(extra ? [...enhanced, 'SHA256-ENHANCED.txt'] : [])]
  const extract = String.raw`
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $names = [Collections.Generic.HashSet[string]]::new([string[]]($env:CI_FILES | ConvertFrom-Json))
    $zip = [IO.Compression.ZipFile]::OpenRead($env:CI_ARCHIVE)
    try {
      foreach ($entry in $zip.Entries) {
        if (!$names.Remove($entry.FullName.Replace('\','/'))) { throw 'Unexpected or duplicate ZIP entry' }
      }
      if ($names.Count) { throw 'Incomplete ZIP' }
      foreach ($entry in $zip.Entries) {
        $path = [IO.Path]::Combine($env:CI_DEST, $entry.FullName)
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $path)
      }
    } finally { $zip.Dispose() }`
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', extract], {
    env: { ...process.env, CI_ARCHIVE: archive, CI_DEST: dir, CI_FILES: JSON.stringify(allowed) },
  })
  verify(dir, files)
  verify(join(dir, 'sensors'), sensors)
  if (extra) verify(dir, enhanced, 'SHA256-ENHANCED.txt')
  return dir
}

function unix(archive, dir, label, mac) {
  const files = ['pulse', 'README.md', 'service.sh', 'NOTICE.txt']
  if (!mac) files.push('pulse-meter.py')
  if (mac) files.push('Start.command', 'sample-power.sh')
  const expected = new Set([...files, manifest].map((file) => label + '/' + file))
  const list = (flag) =>
    execFileSync('tar', [flag, archive], { encoding: 'utf8' })
      .replace(/\r?\n$/, '')
      .split(/\r?\n/)
  const paths = list('-tzf')
  const details = list('-tvzf')
  if (
    paths.length !== details.length ||
    details.some((line) => !line.startsWith('-')) ||
    paths.some((path) => !expected.delete(path)) ||
    expected.size
  )
    throw Error('Unexpected tar entries')
  execFileSync('tar', ['-xzf', archive, '-C', dir])
  const root = join(dir, label)
  verify(root, files)
  for (const file of files) {
    if (
      process.platform !== 'win32' &&
      /^(pulse|pulse-meter\.py|.*\.(sh|command))$/.test(file) &&
      !(lstatSync(join(root, file)).mode & 0o100)
    )
      throw Error('Not executable: ' + file)
  }
  return root
}

// The caller verifies the outer checksum and owns the private staging directory.
export function extractVerified(archive, dir) {
  if (!lstatSync(dir).isDirectory() || readdirSync(dir).length) throw Error('Expected an empty directory')
  const name = basename(archive)
  if (/^Pulse-[\w.-]+-windows-x64(-enhanced)?\.zip$/.test(name))
    return windows(archive, dir, name.endsWith('-enhanced.zip'))
  const match = /^(Pulse-[\w.-]+-(linux|darwin)-(?:amd64|arm64))\.tar\.gz$/.exec(name)
  if (!match) throw Error('Unrecognized Pulse package')
  return unix(archive, dir, match[1], match[2] === 'darwin')
}
