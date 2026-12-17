import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

async function loopbackAddress() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return '127.0.0.1:' + port
}

async function checkDashboard(address, expectedVersion, signal, previous) {
  const get = (path) => fetch('http://' + address + path, { signal, redirect: 'error' })
  async function api(path) {
    for (;;) {
      const response = await get('/api/' + path)
      // Pulse binds before the first sample. Hosts without a GPU are valid too.
      if (response.status === 503) {
        await response.body.cancel()
        await delay(250, undefined, { signal })
        continue
      }
      assert(response.ok, `Pulse ${path} returned HTTP ${response.status}`)
      // Parse errors can include raw host, process and device data. Keep it out of CI logs.
      return response.json().catch(() => {
        throw new Error(`Invalid JSON from Pulse ${path}`)
      })
    }
  }

  const health = await api('health')
  assert(health.app === 'pulse' && health.version === expectedVersion, 'Unexpected Pulse version')
  const network = await api('network')
  assert(
    network.managed && network.active === 'local' && '127.0.0.1:' + network.port === address,
    'An explicit loopback address must override LAN preferences',
  )
  const page = await get('/')
  const html = await page.text()
  assert(page.ok && html.includes('id="root"'), 'Missing Pulse dashboard')
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g), (m) => m[1])
  for (const ext of ['.js', '.css']) {
    assert(
      assets.some((path) => path.endsWith(ext)),
      'Missing dashboard ' + ext,
    )
  }
  for (const path of assets) {
    const response = await get(path)
    const content = await response.text()
    assert(response.ok && content.trim() && !/^\s*</.test(content), 'Invalid dashboard asset ' + path)
  }

  const { live, persistent } = await api('snapshot')
  const platform = process.platform === 'win32' ? 'windows' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  assert(
    live?.system?.platform === platform && live.system.architecture === arch,
    'Wrong native platform',
  )
  assert(persistent && Number.isSafeInteger(live.time) && live.time > 0, 'Missing persisted sample')
  const replay = await api(`replay?t=${live.time}&gpu=${live.gpus?.[0]?.index ?? 0}`)
  assert(replay.sample?.t === live.time, 'Could not replay the captured sample')
  if (previous) {
    assert(live.time > previous.t, 'Sampling did not advance after restart')
    const old = await api('replay?t=' + previous.t + '&gpu=' + previous.gpu)
    assert(old.sample?.t === previous.t, 'History timestamp lost across restart')
    for (const k of ['cpu', 'gpu', 'ram']) {
      assert(old.sample.v[k] === previous.v[k], 'A recorded metric changed across restart: ' + k)
    }
  }
  const apps = await api('apps')
  assert(apps.local && Array.isArray(apps.listeners), 'Invalid application inventory')
  const day = await api('apps/today')
  assert(day.date && Array.isArray(day.apps) && Array.isArray(day.issues), 'Invalid daily activity')
  const profile = await api('diagnostics?gpu=' + (live.gpus?.[0]?.index ?? 0))
  assert([profile.parts, profile.events, profile.profiles].every(Array.isArray), 'Invalid system profile')
  const devices = await api('devices')
  assert(devices.canManage && devices.devices?.length === 0, 'Expected a fresh local device list')
  const nearby = await api('devices/discovery')
  assert(!nearby.enabled && nearby.status === 'disabled' && nearby.candidates?.length === 0)
  assert.deepEqual((await api('devices/events')).events, [])
  assert.equal((await api('updates')).state, 'disabled')
  const tasks = await api('tasks')
  assert(Array.isArray(tasks.current) && Array.isArray(tasks.recent) && tasks.time > 0)
  return { ...replay.sample, gpu: live.gpus?.[0]?.index ?? 0 }
}

export async function smokeDashboard(exe, expectedVersion) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'pulse-smoke-')))
  const binary = join(dir, 'bin', basename(exe))
  try {
    // Isolate both history and legacy app/device rules read next to the executable.
    mkdirSync(dirname(binary))
    copyFileSync(exe, binary)
    const first = await sample()
    const backup = join(dir, 'backup')
    for (const args of [
      ['-data', join(dir, 'history'), '-backup-to', backup],
      ['-restore-from', backup, '-data', join(dir, 'restored')],
    ]) {
      const result = spawnSync(binary, args, {
        cwd: dir,
        timeout: 20000,
        windowsHide: true,
        encoding: 'utf8',
      })
      assert.equal(result.status, 0, 'Migration check failed: ' + result.stderr)
    }
    await sample(first)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  async function sample(previous) {
    const address = await loopbackAddress()
    const args = [
      '-no-open',
      '-sensors=false',
      '-listen',
      address,
      '-data',
      join(dir, previous ? 'restored' : 'history'),
    ]
    const child = spawn(binary, args, {
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45000)])
    const abort = () => controller.abort(new Error('Pulse stopped during smoke test'))
    child.once('error', abort)
    const closed = once(child, 'close').then(abort, abort)
    process.once('SIGTERM', abort)
    process.once('SIGINT', abort)
    try {
      // Only probe a port after our child confirms it successfully bound that address.
      const lines = createInterface({ input: child.stdout })
      const [ready] = await once(lines, 'line', { signal })
      assert(ready === `Pulse ${expectedVersion} ${address}`, 'Unexpected Pulse startup message')
      const point = await checkDashboard(address, expectedVersion, signal, previous)
      if (process.platform === 'linux' && !previous) {
        // The meter uses the disposable instance, never the user's configured dashboard.
        const cli = spawnSync(
          'python3',
          [
            '-I',
            '-B',
            join(dirname(exe), 'pulse-meter.py'),
            '--once',
            '--json',
            '--port',
            address.split(':')[1],
          ],
          {
            encoding: 'utf8',
            timeout: 10000,
            stdio: ['ignore', 'pipe', 'ignore'],
            maxBuffer: 2048,
          },
        )
        assert.equal(cli.status, 0, 'Linux meter failed to read the temporary dashboard')
        let result
        try {
          result = JSON.parse(cli.stdout)
        } catch {
          throw new Error('Invalid desktop meter output')
        }
        assert(result.state === 'online' && Number.isSafeInteger(result.time), 'No fresh meter sample')
      }
      signal.throwIfAborted()
      return point
    } finally {
      process.off('SIGTERM', abort)
      process.off('SIGINT', abort)
      child.kill()
      const force = setTimeout(() => child.kill('SIGKILL'), 8000)
      await closed
      clearTimeout(force)
    }
  }
}
