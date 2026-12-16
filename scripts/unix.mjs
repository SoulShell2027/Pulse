import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { root, goDir, run, version, edition } from './common.mjs'

const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const targetList = ['linux-amd64', 'linux-arm64', 'darwin-arm64', 'darwin-amd64']
const native = process.platform + '-' + (process.arch === 'x64' ? 'amd64' : process.arch)

export function buildUnix({ all, archive, targets = all ? targetList : [native] }) {
  const dist = root + 'dist/'
  for (const target of targets) {
    if (!targetList.includes(target)) throw Error('Unsupported target ' + target)
    const [GOOS, GOARCH] = target.split('-')
    const label = 'Pulse-' + version + '-' + edition + '-' + target
    const dir = archive ? dist + label + '/' : dist
    mkdirSync(dir, { recursive: true })
    run(
      'go',
      [
        'build',
        '-trimpath',
        '-ldflags',
        '-s -w -X main.version=' + version + '-' + edition,
        '-o',
        dir + 'pulse',
        '.',
      ],
      goDir,
      { GOOS, GOARCH },
    )
    chmodSync(dir + 'pulse', 0o755)
    if (!archive) continue
    const mac = GOOS === 'darwin'
    const files = ['pulse']
    const add = (name, content, mode = 0o644) => {
      writeFileSync(dir + name, content)
      chmodSync(dir + name, mode)
      files.push(name)
    }
    add(
      'README.md',
      read(root + 'docs/' + (mac ? 'macos' : 'linux') + '.md') +
        '\n' +
        read(root + 'deploy/unix/USAGE.md'),
    )
    add('service.sh', read(root + 'deploy/unix/service.sh'), 0o755)
    if (mac) {
      add('Start.command', read(root + 'deploy/unix/Start.command'), 0o755)
      add('sample-power.sh', read(root + 'deploy/unix/sample-power.sh'), 0o755)
    }
    const goEnv = (...args) => execFileSync('go', args, { cwd: goDir, encoding: 'utf8' }).trim()
    const license = (name) => read(goEnv('list', '-m', '-f', '{{.Dir}}', name) + '/LICENSE')
    // Debian and Homebrew may ship the Go license outside GOROOT.
    const goLicense = goEnv('env', 'GOROOT') + '/LICENSE'
    let notice =
      'Go\n' +
      read(existsSync(goLicense) ? goLicense : root + 'deploy/unix/Go-LICENSE.txt') +
      '\ngolang.org/x/sys\n' +
      license('golang.org/x/sys')
    if (mac) notice += '\ngithub.com/ebitengine/purego\n' + license('github.com/ebitengine/purego')
    add('NOTICE.txt', notice)
    add('SHA256SUMS.txt', files.map((f) => digest(dir + f) + '  ' + f + '\n').join(''))
    run('go', ['run', root + 'scripts/packunix.go', dist, label, ...files], goDir)
    const file = label + '.tar.gz'
    writeFileSync(dist + file + '.sha256', digest(dist + file) + '  ' + file + '\n')
    console.log('Ready: dist/' + file)
  }
}
