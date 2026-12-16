// Run one committed tree on a Windows workstation, WSL and a trusted Mac.
// Never sync the working directory, .git, local build output, or credentials.
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pkg, root } from './common.mjs'

const host = process.env.PULSE_CI_MAC_HOST
const distro = process.env.PULSE_CI_WSL_DISTRO || 'Ubuntu'
if (process.platform !== 'win32' || !host) {
  throw new Error(
    'Run ci:all on Windows with PULSE_CI_MAC_HOST set to a trusted Mac, or use pnpm ci:platform on this host.',
  )
}
if (!/^(?:\w[\w.-]*@)?\w[\w.-]*$/.test(host) || !/^[\w.-]+$/.test(distro))
  throw new Error('Invalid Mac SSH alias or WSL distribution')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const staged = process.argv.includes('--staged')
const revision = staged ? git('write-tree') : git('rev-parse', 'HEAD')
const output = join(root, 'output', 'ci')
mkdirSync(output, { recursive: true })
const work = mkdtempSync(join(output, 'run-'))
const archive = join(work, 'source.tar')
const report = { revision, staged, started: new Date().toISOString(), jobs: [] }
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, {
    cwd: work,
    stdio: 'inherit',
    windowsHide: true,
    ...opts,
  })

function windows() {
  const cwd = join(work, 'windows')
  mkdirSync(cwd)
  // Git encodes paths as UTF-8 even if the Windows ANSI code page is GBK.
  run('tar.exe', ['--options', 'hdrcharset=UTF-8', '-xf', archive, '-C', cwd])
  const env = { ...process.env, CI: 'true', PULSE_CI_TARGET: 'windows-x64' }
  const portable = join(root, 'output/dotnet/dotnet.exe')
  if (!env.PULSE_DOTNET && existsSync(portable)) env.PULSE_DOTNET = portable
  // The regular enhanced packager verifies the pinned hash and Authenticode signature again.
  const installer = 'output/lhm/PawnIO_setup.exe'
  if (existsSync(join(root, installer))) {
    mkdirSync(join(cwd, 'output/lhm'), { recursive: true })
    copyFileSync(join(root, installer), join(cwd, installer))
  }
  run(process.execPath, [pkg, 'install', '--frozen-lockfile'], { cwd, env })
  run(process.execPath, [pkg, 'ci:platform'], { cwd, env })
}

function unix(mac) {
  const script = [
    'set -eu',
    'export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH CI=true',
    'test "$(uname -s)" = ' + (mac ? 'Darwin' : 'Linux'),
    'cd /tmp',
    'work=$(mktemp -d "$(pwd -P)/pulse-ci.XXXXXXXX")',
    'trap \'cd / && rm -rf -- "$work"\' EXIT',
    'trap "exit 1" HUP INT TERM',
    'cd "$work"',
    'tar -xf -',
    'manager=$(node -p "require(\'./package.json\').packageManager")',
    'npm install --prefix "$work/tools" --prefer-offline --no-fund --no-audit --no-package-lock --ignore-scripts "$manager"',
    'export PATH="$work/tools/node_modules/.bin:$PATH"',
    'pnpm install --frozen-lockfile --prefer-offline',
    'pnpm ci:platform',
  ].join('\n')
  const fd = openSync(archive, 'r')
  try {
    const opts = { stdio: [fd, 'inherit', 'inherit'] }
    if (mac) {
      run(
        'ssh',
        [
          '-T',
          '-o',
          'BatchMode=yes',
          '-o',
          'StrictHostKeyChecking=yes',
          '-o',
          'UpdateHostKeys=no',
          '-o',
          'ForwardAgent=no',
          '-o',
          'ClearAllForwardings=yes',
          '-o',
          'ConnectTimeout=12',
          host,
          script,
        ],
        opts,
      )
    } else run('wsl.exe', ['-d', distro, '--exec', 'bash', '-c', script], opts)
  } finally {
    closeSync(fd)
  }
}

try {
  console.log('Testing', staged ? 'index' : 'HEAD', revision)
  git(
    'archive',
    '--format=tar',
    '--output=' + archive,
    revision,
    '--',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'apps',
    'packages',
    'scripts',
    'deploy',
    'docs/macos.md',
    'docs/linux.md',
  )
  for (const [name, execute] of [
    ['Windows', windows],
    ['Linux (WSL)', () => unix(false)],
    ['macOS', () => unix(true)],
  ]) {
    const start = Date.now()
    const job = { name, passed: false }
    console.log('\n---', name, '---')
    try {
      execute()
      job.passed = true
    } catch (error) {
      console.error(name, 'failed', error.code ?? error.status ?? 'unknown')
      process.exitCode = 1
    }
    job.seconds = Math.round((Date.now() - start) / 1000)
    report.jobs.push(job)
  }
  writeFileSync(join(output, 'latest.json'), JSON.stringify(report, null, 2) + '\n')
  console.table(report.jobs)
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
