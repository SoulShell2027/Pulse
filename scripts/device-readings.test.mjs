import assert from 'node:assert/strict'
import test from 'node:test'
import { value, quantity } from '../apps/web/src/model.ts'
import { driveKey, driveWarnings, hasNvmeReadings, linkUsage } from '../apps/web/src/deviceReadings.ts'

test('Disk selection follows the same drive through live updates and reordering', () => {
  const first = { id: 0, name: '0 C:', model: 'A', values: { temp: 30 } }
  const next = { ...first, values: { temp: 34 } }
  const another = { ...first, id: 1, name: '1 D:' }
  const key = driveKey(first)
  assert.equal(
    [another, next].find((d) => driveKey(d) === key),
    next,
  )
  assert.notEqual(driveKey({ ...first, model: 'replacement' }), key)
  assert.notEqual(driveKey({ ...first, name: '0 E:' }), key)
})

test('Zero counters are measurements, and missing NVMe telemetry is not invented', () => {
  assert.equal(hasNvmeReadings({ values: { read: 0, hours: 9 } }), false)
  for (const key of ['spare', 'mediaErrors', 'criticalWarning', 'errorEntries', 'warningMinutes']) {
    assert.equal(hasNvmeReadings({ values: { [key]: 0 } }), true)
  }
  assert.equal(hasNvmeReadings({ values: {}, thermometers: [{ number: 8, degrees: 37 }] }), true)
})

test('Media errors and controller warnings stay visible without treating log entries as failures', () => {
  assert.deepEqual(driveWarnings({ values: { mediaErrors: 0, wear: 9, errorEntries: 4287 } }), [])
  assert.deepEqual(driveWarnings({ values: { criticalWarning: 0b1010, mediaErrors: 3, wear: 102 } }), [
    '温度越界',
    '只读状态',
    '介质错误 3 次',
    '已达预计写入寿命',
  ])
  assert.deepEqual(driveWarnings({ values: { criticalWarning: 32 } }), ['其他控制器警告'])
})

test('Link use distinguishes idle traffic from missing or unavailable link rates', () => {
  assert.equal(linkUsage(0, 2500), 0)
  assert.equal(linkUsage(1, 100), 8.388608)
  assert.equal(linkUsage(undefined, 100), undefined)
  assert.equal(linkUsage(1, 0), undefined)
  assert.equal(linkUsage(1, undefined), undefined)
})

test('Power distinguishes milliwatts, measured zero and missing data', () => {
  assert.equal(value('power', 0.005), '0.005')
  assert.equal(quantity(0.226, 'W'), '0.226 W')
  assert.equal(value('anePower', 0), '0.00')
  assert.equal(value('cpuPower', 0.0001), '<0.001')
  assert.equal(value('power', undefined), '—')
  assert.equal(quantity(undefined, 'W'), '—')
})
