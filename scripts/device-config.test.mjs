import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { deviceChange, pastedAddress, validateDevice } from '../apps/web/src/deviceConfig.ts'

test('Paste a dashboard link or a plain address without accepting credentials or arbitrary paths', () => {
  const endpoint = { ip: '192.168.2.31', port: '9650' }
  assert.deepEqual(pastedAddress('http://192.168.2.31:9650/#overview'), endpoint)
  assert.deepEqual(pastedAddress(' 192.168.2.31:9650 '), endpoint)
  assert.equal(pastedAddress('192.168.2.31').port, '9610')
  assert.equal(pastedAddress('http://192.168.2.31/').port, '80')
  for (const invalid of [
    'http://user@192.168.2.31',
    'http://192.168.2.31/api',
    'https://192.168.2.31',
    'local',
  ])
    assert.equal(pastedAddress(invalid), undefined)
})

test('Validate edited endpoints and count alias characters by code point', () => {
  const valid = { address: '10.10.1.9:65535', alias: '🌿'.repeat(32) }
  assert.equal(validateDevice(valid, []), '')
  assert.ok(validateDevice(valid, [valid]))
  assert.ok(validateDevice({ ...valid, alias: valid.alias + 'A' }, []))
  for (const address of [
    '10.1.1:80',
    '192.168.1.256:1',
    '10.01.1.9:5',
    '10.1.1.1:0',
    '10.1.1.1:65536',
    '10.1.1.1:1:2',
  ])
    assert.ok(validateDevice({ address }, []))
})

test('Preserve order and revision, never send telemetry while adding, editing or removing', () => {
  const a = { address: '10.1.1.2:9610', alias: '工作站' }
  const b = { address: '10.1.1.3:9610', alias: '渲染机' }
  const c = { address: '10.1.1.4:9610', alias: '存储' }
  const fleet = {
    revision: 'rev',
    devices: [
      { ...a, live: { time: 12 } },
      { ...b, version: 'local' },
    ],
  }
  assert.deepEqual(deviceChange(fleet, undefined, c), { revision: 'rev', devices: [a, b, c] })
  assert.deepEqual(deviceChange(fleet, a, c).devices, [c, b])
  assert.deepEqual(deviceChange(fleet, b).devices, [a])
  assert.equal(fleet.devices[0].live.time, 12)
})
