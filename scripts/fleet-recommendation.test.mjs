import assert from 'node:assert/strict'
import test from 'node:test'
import { hostRow, matchingHosts } from '../apps/web/src/fleet.ts'
import { fleetRecommendation } from '../apps/web/src/fleetRecommendation.ts'

function host(n, values, opts = {}) {
  return hostRow(
    {
      alias: opts.alias ?? 'Host ' + n,
      address: '192.0.2.' + n + ':9610',
      live: {
        time: opts.time ?? 1700000000000,
        system: {
          name: 'host-' + n,
          cpu: 'CPU',
          total: 24,
          values: { ram: opts.ram },
          unifiedMemory: opts.unified,
        },
        gpus: values.map(({ unified, ...v }, index) => ({
          index,
          name: 'GPU ' + index,
          total: 32,
          unified,
          values: v,
        })),
      },
    },
    n === 1,
    !!opts.stale,
  )
}

test('Global totals reflect available measurements, count unified RAM once, and skip stale snapshots', () => {
  const rows = [
    host(1, [
      { gpu: 12, vram: 4, free: 20, power: 71 },
      { gpu: 7, free: 15 },
    ]),
    host(
      2,
      [
        { gpu: 17, free: 24, vram: 9, power: 0 },
        { gpu: 1, free: 24, vram: 9 },
      ],
      { unified: true, ram: 9 },
    ),
    host(3, [{ gpu: 96, vram: 20, power: 400 }], { stale: true }),
    host(4, [{ gpu: 82, vram: 18, power: 400 }], { time: 0 }),
    hostRow({ address: '192.0.2.99:9610' }, false, false),
  ]
  const d = fleetRecommendation(rows, rows, '', false)
  assert.deepEqual([d.online, d.cards, d.dedicated, d.watts, d.powerCount], [2, 4, 2, 71, 2])
  assert.deepEqual([d.used, d.usedCount, d.sharedUsed, d.sharedCount, d.sharedHosts], [4, 1, 9, 1, 1])
  assert.deepEqual([d.peak.gpu, d.most.free, d.considered, d.candidates.length], [17, 20, 2, 2])
  assert.equal(d.candidates[0].card.index, 1)
})

test('No readings remain absent while observed zeroes and mixed memory architectures are preserved', () => {
  const rows = [
    host(
      1,
      [
        { gpu: 0, free: 20, unified: true },
        { gpu: 0, free: 6 },
      ],
      { ram: 0 },
    ),
  ]
  const d = fleetRecommendation(rows, rows, '6', false)
  assert.deepEqual(
    [d.watts, d.used, d.usedCount, d.powerCount, d.sharedUsed],
    [undefined, undefined, 0, 0, 0],
  )
  assert.deepEqual([d.dedicated, d.sharedHosts, d.candidates.length, d.known], [1, 1, 1, 0])
  assert.equal(d.candidates[0].card.index, 1)
  const onlyShared = [host(2, [{ free: 12, gpu: 0 }], { unified: true })]
  const shared = fleetRecommendation(onlyShared, onlyShared, '', false)
  assert.equal(shared.sharedUsed, undefined)
  assert.equal(shared.sharedCount, 0)
  assert.equal(shared.most, undefined)
  assert.equal(shared.candidates.length, 0)
})

test('Use active whole cards, exclude unsupported readings and never mix readings from sister cards', () => {
  const rows = [
    host(1, [
      { gpu: 93, free: 24, temp: 40 },
      { gpu: 0, free: 5, temp: 30 },
      { free: 24 },
      { gpu: 10 },
      { gpu: 0, free: 16, temp: 85 },
      { gpu: 90, free: 24, temp: 74 },
      { gpu: 0, free: 24, thermal: 1 },
      { gpu: 1, free: 20, powerBrake: 1 },
      { gpu: 0, free: 0 },
      { gpu: 0, free: 16, temp: 84.9 },
    ]),
  ]
  const match = fleetRecommendation(rows, rows, '16', false)
  assert.deepEqual(
    match.candidates.map((c) => c.card.index),
    [9],
  )
  assert.equal(match.candidates[0].free, 16)
  assert.equal(fleetRecommendation(rows, rows, '16.1', false).candidates.length, 0)
  assert.equal(fleetRecommendation(rows, rows, '', false).candidates.length, 2)
})

test('Load bands, temperature and free VRAM rank cards consistently, independent of host list order', () => {
  const first = host(
    1,
    [
      { gpu: 11, free: 24 },
      { gpu: 10, free: 21, temp: 75 },
      { gpu: 19, free: 18, temp: 74 },
    ],
    { alias: 'same' },
  )
  const second = host(
    2,
    [
      { gpu: 19, free: 18, temp: 70 },
      { gpu: 18, free: 24, temp: 57 },
      { gpu: 20, free: 28, temp: 38 },
    ],
    { alias: 'same' },
  )
  for (const rows of [
    [first, second],
    [second, first],
  ]) {
    const d = fleetRecommendation(rows, rows, '10', false)
    assert.equal(d.known, 5)
    assert.deepEqual(
      d.candidates.map(({ row, card }) => (row.local ? 'A' : 'B') + card.index),
      ['B1', 'A2', 'B0', 'A1', 'A0', 'B2'],
    )
    assert.deepEqual(
      first.peer.live.gpus.map((g) => g.index),
      [0, 1, 2],
    )
  }
})

test('Search affects recommendations but not the selected group aggregate, pause prevents suggestions', () => {
  const rows = [host(1, [{ gpu: 0, power: 17, free: 13 }]), host(2, [{ gpu: 1, power: 22, free: 20 }])]
  const eligible = matchingHosts(rows, 'host-2', '12', 'free', false)
  const d = fleetRecommendation(rows, eligible, '12', false)
  assert.deepEqual([d.online, d.considered, d.watts, d.candidates[0].row.title], [2, 1, 39, 'Host 2'])
  assert.equal(fleetRecommendation(rows, eligible, '12', true).candidates.length, 0)
  assert.equal(fleetRecommendation(rows, [], '12', false).candidates.length, 0)
  assert.equal(fleetRecommendation(rows, rows, '-1', false).candidates.length, 0)
  assert.equal(fleetRecommendation(rows, rows, 'Infinity', false).candidates.length, 0)
})

test('Invalid fields cannot contaminate sums or eligibility and leave source snapshots untouched', () => {
  const rows = [
    host(1, [
      { gpu: NaN, power: -2, vram: 99, free: 42 },
      { gpu: 120, power: Infinity, vram: -3, free: -2 },
      { gpu: 0, power: 0, vram: 0, free: 12, temp: -3 },
    ]),
  ]
  const d = fleetRecommendation(rows, rows, '', false)
  assert.deepEqual(
    [d.watts, d.powerCount, d.used, d.usedCount, d.peak.gpu, d.most.free],
    [0, 1, 0, 1, 0, 12],
  )
  assert.equal(d.candidates.length, 1)
  assert.equal(d.candidates[0].card.values.temp, undefined)
  assert.equal(rows[0].peer.live.gpus[2].values.temp, -3)
})
