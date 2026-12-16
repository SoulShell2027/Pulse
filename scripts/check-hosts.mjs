// Manual packaged-release tests on trusted machines only. No source transfer,
// no service installation. The runner never downloads production histories.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isIPv4 } from 'node:net'
import { join } from 'node:path'
import { release, root } from './common.mjs'
import { verifyArtifact } from './dmg.mjs'
import { extractVerified } from './ci-archive.mjs'

const ssh = [
  '-o',
  'BatchMode=yes',
  '-o',
  'StrictHostKeyChecking=yes',
  '-o',
  'ForwardAgent=no',
  '-o',
  'ClearAllForwardings=yes',
  '-o',
  'ConnectTimeout=7',
]
const run = (cmd, args, env = {}, capture = false) =>
  execFileSync(cmd, args, {
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    windowsHide: true,
    timeout: 180000,
    env: { ...process.env, ...env },
  })

function check(os, host, peer) {
  if (peer && !isIPv4(peer)) throw Error('Expected a single private IPv4 peer')
  const args = [release, ...(peer ? [peer] : [])]
  const win = os === 'windows'
  const target = win ? 'windows-x64' : 'darwin-arm64'
  const filename = 'Pulse-' + release + '-' + target + (win ? '.zip' : '.tar.gz')
  const dist = join(root, 'dist')
  verifyArtifact(dist, filename)
  const work = mkdtempSync(join(tmpdir(), 'pulse-host-'))
  try {
    const files = join(work, 'files')
    mkdirSync(files)
    const dir = extractVerified(join(dist, filename), files)
    const ext = win ? '.exe' : ''
    const probe = join(work, 'check' + ext)
    const exe = join(work, 'pulse' + ext)
    copyFileSync(join(dir, win ? 'Pulse.exe' : 'pulse'), exe)
    run(
      'go',
      ['build', '-trimpath', '-ldflags=-s -w', '-o', probe, join(root, 'scripts/hostcheck/main.go')],
      { GOOS: os, GOARCH: win ? 'amd64' : 'arm64', CGO_ENABLED: '0' },
    )
    // PowerShell on a remote host can report a zero exit code even when
    // launching the nested probe failed. Require its final result as well.
    const verifyProbe = (cmd, argv) => {
      const summary = run(cmd, argv, {}, true).toString('utf8').trimEnd()
      console.log(summary)
      const prefix = 'OK ' + release + ' ' + os + '/' + (win ? 'amd64' : 'arm64') + ': '
      const result = summary.split(prefix)
      if (
        result.length !== 2 ||
        !/^[1-9]\d* segments, \d+ GPUs, old sample \d+, restart \d+ -> \d+$/.test(result[1])
      )
        throw Error('Missing final host verification result')
    }
    if (!host) return verifyProbe(probe, [exe, ...args])
    if (!/^(?:[\w.-]+@)?[\w][\w.-]*$/.test(host) || host.startsWith('-')) throw Error('Invalid SSH host')
    // A private SSH home directory, no shared temp paths or legacy configuration.
    const stage = 'pulse-verify-' + randomUUID()
    const remote = (cmd) => run('ssh', [...ssh, host, cmd])
    const powershell = (cmd) => 'powershell.exe -NoProfile -NonInteractive -Command "' + cmd + '"'
    remote(
      win
        ? powershell("New-Item -ItemType Directory -Path '" + stage + "' -ErrorAction Stop | Out-Null")
        : 'umask 077 && mkdir ' + stage,
    )
    try {
      run('scp', ['-q', ...ssh, probe, exe, host + ':' + stage + '/'])
      verifyProbe('ssh', [
        ...ssh,
        host,
        win
          ? powershell(
              "Set-Location -LiteralPath '" +
                stage +
                "' -ErrorAction Stop; .\\check.exe .\\pulse.exe " +
                args.join(' ') +
                '; exit $LASTEXITCODE',
            )
          : 'cd ' + stage + ' && chmod 700 check pulse && ./check ./pulse ' + args.join(' '),
      ])
    } finally {
      remote(
        win
          ? powershell(
              "Remove-Item -LiteralPath '" +
                stage +
                "\\check.exe','" +
                stage +
                "\\pulse.exe' -ErrorAction SilentlyContinue; Remove-Item -LiteralPath '" +
                stage +
                "' -ErrorAction Stop",
            )
          : 'rm -f ' + stage + '/check ' + stage + '/pulse && rmdir ' + stage,
      )
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  }
}
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw Error('Run on the Windows x64 build host')
const targets = {
  local: ['windows', undefined],
  windows: ['windows', process.env.PULSE_VERIFY_WINDOWS],
  mac: ['darwin', process.env.PULSE_VERIFY_MAC],
}
for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['local']) {
  if (!Object.hasOwn(targets, name) || (name !== 'local' && !targets[name][1]))
    throw Error('Missing verification target ' + name)
  console.log('Checking', name)
  try {
    check(...targets[name], process.env['PULSE_PEER_' + name.toUpperCase()])
  } catch (err) {
    console.error('Host test failed:', name, err.message)
    process.exitCode = 1
  }
}
