import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
export const root = fileURLToPath(new URL('../', import.meta.url))
export const goDir = root + 'apps/monitor'
export const { version, edition } = JSON.parse(readFileSync(root + 'package.json', 'utf8'))
export const pkg = process.env.npm_execpath
if (process.platform !== 'win32' || !pkg) throw new Error('Use pnpm on Windows x64')
export function run(cmd, args, cwd = root) {
  const r = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, GOARCH: 'amd64', CGO_ENABLED: '0' },
  })
  if (r.error) throw r.error
  if (r.status !== 0) process.exit(r.status ?? 1)
}
export const pnpm = (...args) => run(process.execPath, [pkg, ...args])
