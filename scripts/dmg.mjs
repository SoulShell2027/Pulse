import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { iconset, menuIcon } from './icon.mjs'
import { numericVersion, releaseName } from './release.mjs'

const variants = {
  arm64: ['Apple-Silicon', 'Apple 芯片版'],
  amd64: ['Intel', 'Intel 版'],
}

export function dmgTargets({ platform, arch, archive, all, dmgOnly, host }) {
  if (!archive || (!all && !dmgOnly && platform !== 'darwin')) return []
  if (platform !== 'darwin' && !host) {
    if (dmgOnly)
      throw new Error('Run pnpm package:dmg on macOS or set PULSE_DMG_HOST to a trusted Mac SSH host.')
    return []
  }
  if (host && !/^(?:[\w][\w.-]*@)?[\w][\w.-]*$/.test(host)) {
    throw new Error('PULSE_DMG_HOST must be an SSH alias or user@hostname')
  }
  if (all || dmgOnly) return Object.keys(variants)
  if (arch === 'arm64' || arch === 'x64') return [arch === 'x64' ? 'amd64' : arch]
  throw new Error('Unsupported Mac architecture ' + arch)
}

// Version, edition and architecture are also used in filenames and remote commands.
export function dmgRelease(version, edition, arch) {
  if (!Object.hasOwn(variants, arch)) throw new Error('Invalid DMG architecture')
  const release = releaseName(version, edition)
  const [suffix, platform] = variants[arch]
  return {
    arch,
    platform,
    archive: `Pulse-${release}-darwin-${arch}.tar.gz`,
    image: `Pulse-${version}-${suffix}.dmg`,
  }
}

const withHash = (file) => [file, file + '.sha256']
export function verifyArtifact(dir, file) {
  const path = join(dir, file)
  const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (readFileSync(path + '.sha256', 'utf8').trimEnd() !== digest + '  ' + file)
    throw new Error('Checksum mismatch for ' + file)
}

export function menuResources() {
  return {
    'PulseMenuTemplate.png': menuIcon(18),
    'PulseMenuTemplate@2x.png': menuIcon(36),
  }
}

// Stage only public release assets, never a complete dist folder or local settings.
function stageInputs(root, work, version, releases) {
  const files = []
  const source = (name) => readFileSync(join(root, name), 'utf8').replaceAll('\r\n', '\n')
  function add(name, content) {
    writeFileSync(join(work, name), content)
    files.push(name)
  }
  add('dmg.sh', source('scripts/dmg.sh'))
  add('Launcher.m', source('deploy/macos/Launcher.m'))
  for (const [name, image] of Object.entries(menuResources())) add(name, image)
  add(
    'Info.plist',
    source('deploy/macos/Info.plist')
      .replaceAll('@NUMERIC_VERSION@', numericVersion(version))
      .replaceAll('@VERSION@', version),
  )
  const guide = source('deploy/macos/Guide.txt').replaceAll('@VERSION@', version)
  for (const { arch, platform, archive } of releases) {
    add('Guide-' + arch + '.txt', guide.replaceAll('@PLATFORM@', platform))
    for (const file of withHash(archive)) {
      copyFileSync(join(root, 'dist', file), join(work, file))
      files.push(file)
    }
    verifyArtifact(work, archive)
  }
  iconset(join(work, 'Pulse.iconset'))
  return [...files, 'Pulse.iconset']
}

function buildRemote(host, work, files, commands, outputs) {
  const options = [
    'BatchMode=yes',
    'StrictHostKeyChecking=yes',
    'UpdateHostKeys=no',
    'ConnectTimeout=12',
    'ForwardAgent=no',
    'ClearAllForwardings=yes',
  ].flatMap((s) => ['-o', s])
  const ssh = (command, capture = false) =>
    execFileSync('ssh', [...options, host, command], {
      cwd: work,
      encoding: 'utf8',
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    })
  const scp = (...args) =>
    execFileSync('scp', ['-q', ...options, ...args], { cwd: work, stdio: 'inherit' })
  const dir = ssh(
    'test "$(uname -s)" = Darwin && /usr/bin/mktemp -d /private/tmp/pulse-dmg.XXXXXXXX',
    true,
  ).trim()
  if (!/^\/private\/tmp\/pulse-dmg\.[a-zA-Z0-9]{8}$/.test(dir))
    throw new Error('Unexpected Mac staging path')
  try {
    scp('-r', ...files, host + ':' + dir + '/')
    ssh('cd ' + dir + ' && ' + commands.map((args) => '/bin/bash ' + args.join(' ')).join(' && '))
    scp(...outputs.map((file) => host + ':' + dir + '/' + file), '.')
  } finally {
    ssh(
      `test ! -L ${dir} && cd ${dir} && test "$(pwd -P)" = ${dir} && cd /private/tmp && /bin/rm -rf -- ${dir}`,
    )
  }
}

export function buildDMGs({ root, version, edition, images, host }) {
  const dist = join(root, 'dist')
  const releases = images.map((arch) => dmgRelease(version, edition, arch))
  const commands = images.map((arch) => ['./dmg.sh', version, edition, arch])
  const outputs = releases.flatMap(({ image }) => withHash(image))
  const work = mkdtempSync(join(dist, '.pulse-dmg-'))
  try {
    const files = stageInputs(root, work, version, releases)
    if (host) buildRemote(host, work, files, commands, outputs)
    else for (const args of commands) execFileSync('/bin/bash', args, { cwd: work, stdio: 'inherit' })
    // Publish only after all requested images pass the mount and transfer checks.
    for (const { image } of releases) verifyArtifact(work, image)
    for (const file of outputs) renameSync(join(work, file), join(dist, file))
    for (const { image } of releases) console.log('Ready: dist/' + image)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
