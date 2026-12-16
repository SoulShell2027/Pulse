import assert from 'node:assert/strict'
import test from 'node:test'
import { hostRow } from '../apps/web/src/fleet.ts'
import { fleetHistory, historyScope, historyPeriods, sampleAt } from '../apps/web/src/fleetHistory.ts'

const end = 1800000000000
const hour = 3600000
function host(n, options = {}) {
  const local = n === 1
  return hostRow(
    {
      address: options.address ?? '192.0.2.' + n + (local ? '' : ':9610'),
      alias: 'Shared name',
      history: options.history ?? !local,
      live: options.offline
        ? undefined
        : {
            time: options.time ?? end,
            system: { name: 'same', cpu: 'CPU', values: {} },
            gpus: Array.from({ length: options.cards ?? 1 }, (_, index) => ({
              index,
              name: 'card',
              values: {},
              unified: options.unified,
            })),
          },
    },
    local,
    !!options.stale,
  )
}

function result(row, values = {}) {
  return {
    address: row.peer.address,
    kind: 'history',
    trend: {
      live: { time: values.end ?? end, system: {} },
      history: {
        step: values.step ?? 20000,
        stats: {},
        insights: values.insights ?? { energyWh: 10, energySec: 3600 },
        points: (values.points ?? [[end, 0]]).map(([t, gpu]) => ({ t, v: { gpu } })),
      },
    },
  }
}

const history = (rows, reports, span = '1h', selection = {}) =>
  fleetHistory(historyScope(rows), reports, span, selection)

test('Time axis uses absolute sample times across dissimilar resolutions, gaps and differing cutoffs', () => {
  const a = host(1),
    b = host(2)
  const aligned = end - hour / 2
  const d = history(
    [a, b],
    [
      result(a, {
        points: [
          [end - hour, 10],
          [aligned, 23],
          [end, 11],
        ],
      }),
      result(b, {
        step: 2000,
        end: end - 6000,
        points: [
          [end - hour - 1000, 51],
          [aligned, 0],
          [aligned + 2000, 5],
          [end - 6000, 25],
          [end, 40],
        ],
      }),
    ],
  )
  assert.equal(d.start, end - hour)
  assert.equal(d.end, end)
  assert.equal(d.drift, 6000)
  assert.match(d.lines[0].path, /M500\.000 77\.00/)
  assert.match(d.lines[1].path, /M500\.000 100\.00h0L/)
  assert.equal(d.lines[1].samples.length, 3)
  assert.equal(d.lines[1].samples.at(-1).t, end - 6000)
  assert.equal(sampleAt(d.lines[1], aligned + 800).gpu, 0)
  assert.equal(sampleAt(d.lines[1], aligned + 1150).gpu, 5)
  assert.equal(sampleAt(d.lines[1], aligned + 60000), undefined)
  assert.equal(sampleAt(d.lines[1], end), undefined)
})

test('Unsorted, duplicate and malformed readings cannot turn gaps into connecting lines', () => {
  const a = host(1)
  const d = history(
    [a],
    [
      result(a, {
        points: [
          [end, 70],
          [end - 20000, 101],
          [end - 40000, undefined],
          [end - 60000, 45],
          [end - 60000, 55],
          [end - 80000, -1],
          [end - 100000, NaN],
          [end - 120000, 100],
          [Infinity, 6],
        ],
      }),
    ],
  )
  assert.deepEqual(
    d.lines[0].samples.map((p) => p.gpu),
    [100, 55, 70],
  )
  assert.equal(d.lines[0].path.includes('L'), false)
  assert.equal(d.lines[0].path.includes('NaN'), false)
  const missing = history([a], [result(a, { step: 0 })])
  assert.equal(missing.lines[0].path, '')
  assert.equal(missing.energyWh, 10)
})

test('One selected GPU per online authorized device, including unified GPUs. Failed requests reduce coverage', () => {
  const local = host(1, { cards: 3 }),
    mac = host(2, { unified: true }),
    failed = host(3)
  const denied = host(4, { history: false }),
    stale = host(5, { stale: true }),
    absent = host(6, { offline: true }),
    noCard = host(7, { cards: 0 }),
    invalid = host(8, { time: 0 })
  const d = history(
    [local, mac, failed, denied, stale, absent, noCard, invalid],
    [
      result(local, { insights: { energyWh: 24.5, energySec: 1800 } }),
      result(mac, { insights: { energyWh: 0, energySec: 3600 } }),
      { kind: 'history', address: failed.peer.address, error: true },
      ...[denied, stale, absent, noCard, invalid, host(9)].map((r) => result(r)),
      { ...result(local), kind: 'apps' },
    ],
    '1h',
    { [local.peer.address]: 2 },
  )
  assert.deepEqual(
    d.lines.map((l) => l.card.index),
    [2, 0],
  )
  assert.equal(d.expected, 3)
  assert.equal(d.measured, 2)
  assert.equal(d.energyWh, 24.5)
  assert.equal(d.energySec, 5400)
  assert.equal(d.coverage, 50)
})

test('Aliases are presentation only. Duplicate reports and endpoints are counted once. Revocation wins', () => {
  const a = host(1),
    b = host(2),
    denied = host(2, { history: false }),
    c = host(3),
    localAlias = host(4, { address: '192.0.2.1:9610' })
  for (const pair of [
    [b, denied],
    [denied, b],
  ]) {
    const d = history(
      [a, ...pair, c, c, localAlias],
      [result(a), result(b), result(c), result(c), result(localAlias)],
    )
    assert.equal(d.duplicates, 3)
    assert.equal(d.measured, 2)
    assert.equal(d.energyWh, 20)
    assert.equal(d.coverage, 100)
    assert.deepEqual(
      d.lines.map((l) => l.address),
      [a.peer.address, c.peer.address],
    )
  }
})

test('Outlying clocks remain available individually but are excluded from all aggregates', () => {
  const a = host(1),
    b = host(2),
    c = host(3),
    d = host(4)
  for (const first of [a, d]) {
    const summary = history(
      [first, b, c],
      [result(first), result(b, { end: end - 2000 }), result(c, { end: end + 35000 })],
    )
    assert.equal(summary.candidates.length, 3)
    assert.equal(summary.skewed, 1)
    assert.equal(summary.drift, 2000)
    assert.equal(summary.measured, 2)
    assert.equal(summary.energyWh, 20)
    assert.equal(summary.expected, 3)
  }
})

test('Zero power with valid metering is distinct from no estimate or invalid coverage', () => {
  const a = host(1)
  for (const insights of [
    {},
    { energyWh: 0, energySec: 0 },
    { energyWh: -1, energySec: 1 },
    { energyWh: 1, energySec: -2 },
    { energyWh: 1, energySec: 3601 },
    { energyWh: NaN, energySec: 1 },
    { energyWh: 1, energySec: Infinity },
  ]) {
    const d = history([a], [result(a, { insights })])
    assert.equal(d.energyWh, undefined)
    assert.equal(d.energySec, undefined)
    assert.equal(d.coverage, undefined)
    assert.equal(d.measured, 0)
  }
  const zero = history([a], [result(a, { insights: { energyWh: 0, energySec: 1800 } })])
  assert.equal(zero.energyWh, 0)
  assert.equal(zero.coverage, 50)
})

test('Every supported range uses the full requested duration even for sparse reports', () => {
  const a = host(1)
  for (const [span, , sec] of historyPeriods) {
    const d = history([a], [result(a)], span)
    assert.equal(d.start, end - sec * 1000)
    assert.equal(d.coverage, (3600 / sec) * 100)
    assert.equal(d.lines[0].samples.length, 1)
  }
  const empty = history([], [])
  assert.equal(empty.energyWh, undefined)
  assert.equal(empty.lines.length, 0)
})
