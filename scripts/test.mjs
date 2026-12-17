import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { run, goDir, root, pnpm } from './common.mjs'
import { buildSensors } from './sensors.mjs'
import { testTray } from './tray.mjs'
import { syncBrand } from './icon.mjs'
syncBrand()
pnpm('typecheck')
run(process.execPath, [
  ...(process.features.typescript === false
    ? ['--import', './scripts/test-typescript.mjs']
    : ['--experimental-strip-types']),
  '--test',
  'scripts/app-catalog.test.mjs',
  'scripts/ci-archive.test.mjs',
  'scripts/ci-release.test.mjs',
  'scripts/device-config.test.mjs',
  'scripts/device-readings.test.mjs',
  'scripts/dmg.test.mjs',
  'scripts/fleet-history.test.mjs',
  'scripts/fleet-recommendation.test.mjs',
  'scripts/space-order.test.mjs',
  'scripts/history-compare.test.mjs',
  'scripts/scene-plan.test.mjs',
  'scripts/scene-views.test.mjs',
  'scripts/hardware-profile.test.mjs',
  'scripts/sensor-display.test.mjs',
  'scripts/task-compare.test.mjs',
  'scripts/release-manifest.test.mjs',
  'scripts/diagnostics.test.mjs',
  'scripts/pwa.test.mjs',
  'scripts/windows-icons.test.mjs',
  'scripts/network-install.test.mjs',
  'scripts/network-access.test.mjs',
  'scripts/tower.test.mjs',
])
run('go', ['test', '-count=1', 'scripts/hostcheck/main.go', 'scripts/hostcheck/main_test.go'])
run('go', ['test', '-count=1', 'scripts/offlinecheck/main.go', 'scripts/offlinecheck/main_test.go'])
run('go', ['vet', './...'], goDir)
run('go', ['test', '-count=1', './...'], goDir)
if (process.platform !== 'win32') process.exit(0)
const target = root + 'output/test-bundle'
testTray(target)
buildSensors(target)
run('powershell.exe', [
  '-NoProfile',
  '-File',
  root + 'scripts/test-hardware-snapshots.ps1',
  '-Path',
  target + '/sensors/Pulse.Sensors.exe',
])
const probe = (input) => {
  const result = spawnSync(target + '/sensors/Pulse.Sensors.exe', [], {
    input,
    encoding: 'utf8',
    timeout: 25000,
    windowsHide: true,
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}
assert.equal(probe('invalid\n'), '')
if (process.env.PULSE_HARDWARE_TEST === '1') {
  const lines = probe('read\nread\n').split(/\r?\n/)
  assert.equal(lines.length, 2)
  for (const line of lines) {
    const frame = JSON.parse(line)
    assert.ok(['ok', 'limited', 'unavailable'].includes(frame.status))
    assert.ok(Array.isArray(frame.sensors))
    for (const { id, name, value, kind } of frame.sensors) {
      assert.ok(id && name && Number.isFinite(value))
      assert.ok(['Temperature', 'Power', 'Voltage', 'Fan', 'Flow', 'Clock'].includes(kind))
      if (kind === 'Clock')
        assert.ok(/^\/(intelcpu|amdcpu|cpu)\//i.test(id) && value > 0 && value <= 20000)
      if (kind === 'Fan' || kind === 'Flow') assert.ok(value >= 0)
      if (kind === 'Power' && /^\/(intelcpu|amdcpu|cpu)\//.test(id) && name.startsWith('CPU Package'))
        assert.ok(value > 0)
    }
  }
  console.log('Pulse.Sensors hardware and pipe protocol passed')
}
