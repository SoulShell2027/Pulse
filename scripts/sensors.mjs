import { createHash } from 'node:crypto'
import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, run, version } from './common.mjs'

const project = join(root, 'apps/sensors')
const packages = join(root, 'output/nuget')
const bin = join(project, 'bin/Release/net472/win-x64')
const portable = join(root, 'output/dotnet/dotnet.exe')
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const read = (path) => readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
const notice = 'THIRD-PARTY-NOTICES.txt'
const manifest = 'SHA256SUMS.txt'

function prepare() {
  const dotnet = process.env.PULSE_DOTNET || (existsSync(portable) ? portable : 'dotnet')
  process.env.DOTNET_NOLOGO = '1'
  process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1'
  process.env.DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
  process.env.DOTNET_CLI_HOME = join(root, 'output/sdk-home')
  run(dotnet, ['restore', '--locked-mode', '--packages', packages, '-p:NuGetAuditMode=all'], project)
  run(dotnet, ['build', '-c', 'Release', '--no-restore', '-p:Version=' + version], project)
}

function licenseFiles(deps) {
  const licenses = new Set([
    read(join(project, 'NOTICE.txt')),
    ...Object.entries(deps)
      .filter(([id]) => id.startsWith('System.'))
      .map(([id, pkg]) => id + ' ' + pkg.resolved),
    read(join(project, 'licenses/LHM-LICENSE')),
    read(join(project, 'licenses/LHM-THIRD-PARTY-NOTICES.txt')),
  ])
  for (const [id, pkg] of Object.entries(deps)) {
    if (id !== 'HidSharp' && !id.startsWith('System.')) continue
    for (const file of ['LICENSE.txt', notice]) {
      const path = join(packages, id.toLowerCase(), pkg.resolved, file)
      if (existsSync(path)) licenses.add(read(path))
    }
  }
  return Array.from(licenses).join('\n\n')
}

export function buildSensors(dest) {
  prepare()
  const deps = JSON.parse(read(join(project, 'packages.lock.json'))).dependencies[
    '.NETFramework,Version=v4.7.2'
  ]
  const files = ['Pulse.Sensors.exe', 'Pulse.Sensors.exe.config']
  // .NET Framework provides System.Management. Copy only assemblies from
  // the locked graph, never miscellaneous files left in a build directory.
  for (const id of Object.keys(deps)) {
    if (id.startsWith('Microsoft.NETFramework.') || id === 'System.Management') continue
    files.push(id + '.dll')
  }
  const dir = join(dest, 'sensors')
  mkdirSync(dir, { recursive: true })
  for (const item of readdirSync(dir)) {
    if (![...files, manifest, notice].includes(item))
      throw Error('Unexpected sensor bundle file: ' + item)
  }
  for (const file of files) copyFileSync(join(bin, file), join(dir, file))
  writeFileSync(join(dir, notice), licenseFiles(deps))
  files.push(notice)
  const sums =
    files
      .sort()
      .map((name) => sha(join(dir, name)) + '  ' + name)
      .join('\r\n') + '\r\n'
  writeFileSync(join(dir, manifest), sums)
  const digest = sha(join(dir, manifest))
  return {
    files: [...files, manifest],
    flags: '-X pulse.local/monitor/internal/telemetry.sensorManifestDigest=' + digest,
  }
}
