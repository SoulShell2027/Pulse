import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { deviceChange, pastedAddress, validateDevice } from '../apps/web/src/deviceConfig.ts'
import { hostRow, leadingHost, matchingHosts, fittingCards, fleetStats } from '../apps/web/src/fleet.ts'
import { hostModel, systemLabel } from '../apps/web/src/hostNames.ts'

test('Platform names are display labels, and unknown models keep their identifiers', () => {
  assert.equal(systemLabel({ platform: 'windows', architecture: 'amd64' }), 'Windows · x64')
  assert.equal(systemLabel({ platform: 'darwin', architecture: 'amd64' }), 'macOS · x64')
  assert.equal(systemLabel({ platform: 'linux', architecture: 'arm64' }), 'Linux · ARM64')
  assert.equal(systemLabel({}), '')
  assert.equal(hostModel({ platform: 'darwin', model: 'Mac99,5' }), 'Mac99,5')
  assert.equal(hostModel({ platform: 'linux', model: 'Mac16,10' }), 'Mac16,10')
})

test('Task recommendations evaluate load, memory and temperature on each individual card', () => {
  const a = row('a', [
    { free: 90, gpu: 94, power: 250, vram: 5 },
    { free: 4, gpu: 0, temp: 38, power: 0, vram: 3 },
  ])
  const b = row('b', [
    { free: 48, gpu: 20, power: 80, temp: 40 },
    { free: 60, gpu: 1, temp: 86 },
  ])
  const c = row('c', [{ free: 90, gpu: 0, power: 100 }], true)
  const rows = [a, b, c, row('missing', [{ free: 65 }, { gpu: 0 }])]
  assert.deepEqual(
    fittingCards(rows, 40).map((x) => [x.row.title, x.free, x.gpu]),
    [
      ['b', 48, 20],
      ['a', 90, 94],
    ],
  )
  assert.deepEqual(fleetStats(rows), { cards: 6, watts: 330, powerCount: 3, used: 8, usedCount: 2 })
})

test('Groups and opt-in permissions survive edits to other devices', () => {
  const target = { address: '192.168.0.49:9610', alias: 'node', apps: true, group: '工作站' }
  const other = { address: '192.168.0.30:9610' }
  assert.deepEqual(deviceChange({ revision: 'a', devices: [target, other] }, other).devices, [target])
  assert.ok(validateDevice({ ...target, group: '好'.repeat(25) }, []))
})

test('Cross-platform names are searchable and unified memory never qualifies as dedicated VRAM', () => {
  const apple = {
    address: '192.168.0.37:9610',
    live: {
      system: {
        name: 'mini',
        platform: 'darwin',
        architecture: 'arm64',
        model: 'Mac16,10',
        unifiedMemory: true,
        total: 24,
        values: { cpu: 0, ram: 4 },
      },
      gpus: [{ index: 0, name: 'M4', total: 24, values: { gpu: 0, free: 20, vram: 4, power: 0 } }],
    },
  }
  const mac = hostRow(apple, false, false)
  const legacy = row('6.x', [{ free: 8, vram: 2, gpu: 1, power: 70 }])
  const linux = hostRow(
    {
      address: 'vm',
      live: {
        system: { name: 'node', platform: 'linux', architecture: 'amd64', model: 'WSL 2', values: {} },
        gpus: null,
      },
    },
    true,
    false,
  )
  const rows = [mac, legacy, linux]
  assert.equal(mac.identity, 'macOS · ARM64 · Mac mini')
  assert.equal(linux.identity, 'Linux · x64 · WSL 2')
  assert.equal(legacy.identity, '')
  assert.deepEqual(matchingHosts(rows, 'Mac mini', '', 'default', false), [mac])
  // Mixed-case queries and the original model identifier must remain searchable.
  assert.deepEqual(matchingHosts(rows, 'MacOS arm64 mac16 统一内存', '', 'default', false), [mac])
  assert.deepEqual(matchingHosts(rows, 'linux x64 WSL', '', 'default', false), [linux])
  assert.deepEqual(matchingHosts(rows, '', '0', 'free', false), [legacy])
  assert.equal(leadingHost(rows, 'free'), legacy)
  assert.equal(leadingHost([mac], 'gpu'), mac)
  assert.deepEqual(
    fittingCards(rows, 0).map((c) => c.row),
    [legacy],
  )
  assert.deepEqual(fleetStats(rows), { cards: 2, watts: 70, powerCount: 2, used: 2, usedCount: 1 })
  const mixed = hostRow(
    {
      ...apple,
      live: {
        ...apple.live,
        system: { values: {} },
        gpus: [{ ...apple.live.gpus[0], unified: true }, ...legacy.peer.live.gpus],
      },
    },
    true,
    false,
  )
  assert.equal(mixed.free, 8)
  assert.equal(fleetStats([mixed]).used, 2)
})

function row(alias, values, stale = false, cpu = 10) {
  return hostRow(
    {
      alias,
      address: '192.168.0.52:9610',
      live: {
        system: { name: 'Compute', cpu: 'Core Ultra', values: { cpu } },
        gpus: values.map((v, index) => ({ name: 'RTX ' + index, index, values: v })),
      },
    },
    false,
    stale,
  )
}

test('Compare available memory on individual GPUs independently of peak GPU load', () => {
  const dual = row('渲染', [
    { free: 10, gpu: 94 },
    { free: 12, gpu: 18 },
  ])
  const more = row('工作站', [{ free: 17, gpu: 0 }])
  const rows = [dual, more]
  assert.equal(dual.largest.index, 1)
  assert.equal(leadingHost(rows, 'free'), more)
  assert.equal(leadingHost(rows, 'gpu'), dual)
  assert.deepEqual(matchingHosts(rows, '', '16', 'free', false), [more])
  assert.deepEqual(matchingHosts(rows, '渲染 RTX ultra .52', '12', 'default', false), [dual])
  assert.deepEqual(matchingHosts(rows, '', '', 'free', false), [more, dual])
  assert.deepEqual(rows, [dual, more])
})

test('Stale or missing readings cannot win a comparison, zero is a valid reading', () => {
  const stale = row('old', [{ free: 90, gpu: 100 }], true, 96)
  const absent = hostRow({ address: '192.168.0.53:9610' }, false, false)
  const unknown = row('unknown', [{ vram: 4 }, { free: -2 }, { free: Infinity }], false, 23)
  const zero = row('zero', [{ free: 0, gpu: 0 }], false, 0)
  const rows = [stale, absent, unknown, zero]
  assert.equal(leadingHost(rows, 'free'), zero)
  assert.equal(leadingHost(rows, 'gpu'), zero)
  assert.equal(leadingHost([stale, unknown], 'free'), undefined)
  assert.deepEqual(matchingHosts(rows, '', '0', 'default', false), [zero])
  assert.deepEqual(matchingHosts(rows, '', '', 'cpu', false), [unknown, zero, stale, absent])
  assert.deepEqual(matchingHosts(rows, '', '', 'gpu', true), [stale, absent])
})

test('Paste a dashboard link or a plain address without accepting credentials or arbitrary paths', () => {
  const endpoint = { ip: '192.168.2.31', port: '9650' }
  assert.deepEqual(pastedAddress('http://192.168.2.31:9650/#overview'), endpoint)
  assert.deepEqual(pastedAddress('http://192.168.2.31:9650/?range=7d#history'), endpoint)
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

test('fleet search, available memory and ranking consider every matching host', () => {
  const rows = Array.from({ length: 1025 }, (_, i) => row('node-' + i, [{ free: i / 32, gpu: 0 }]))
  const all = matchingHosts(rows, '', '', 'default', false)
  assert.equal(all.length, rows.length)
  const ranked = matchingHosts(rows, 'node', '16', 'free', false)
  assert.equal(ranked.length, 513)
  assert.equal(ranked[0], rows.at(-1))
  assert.equal(ranked.at(-1), rows[512])
  assert.deepEqual(matchingHosts(rows, 'node-1024', '', 'default', false), [rows.at(-1)])
})
