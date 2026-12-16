import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { goDir, root, run } from './common.mjs'
import { buildSensors } from './sensors.mjs'
mkdirSync(root + 'output', { recursive: true })
const exe = root + 'output/pulse-dev' + (process.platform === 'win32' ? '.exe' : '')
const sensors = process.platform === 'win32' ? buildSensors(root + 'output') : { flags: '' }
run('go', ['build', '-ldflags', sensors.flags, '-o', exe, '.'], goDir)
const api = spawn(exe, ['-listen', '127.0.0.1:9611', '-no-open', '-data', root + 'output/dev-history'], {
  stdio: 'inherit',
})
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
  cwd: root + 'apps/web',
  stdio: 'inherit',
})
function stop(code = 0) {
  if (!api.killed) api.kill()
  if (!vite.killed) vite.kill()
  process.exitCode = typeof code === 'number' ? code : 0
}
for (const proc of [api, vite]) {
  proc.on('error', () => stop(1))
  proc.on('exit', stop)
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
