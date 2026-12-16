import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { curve, metricPair, compareScales } from '../apps/web/src/compareSeries.ts'

test('Comparison starts with a meaningful pair and can fall back to system-only readings', () => {
  assert.deepEqual(metricPair(['cpu', 'gpu', 'vram', 'power']), ['gpu', 'power'])
  assert.deepEqual(metricPair(['cpu', 'ram', 'cpuPower'], ['gpu', 'power']), ['cpu', 'cpuPower'])
  assert.deepEqual(metricPair(['cpu', 'ram', 'cpuPower'], ['ram', 'cpu']), ['ram', 'cpu'])
  assert.deepEqual(metricPair(['rx', 'tx']), ['rx', 'tx'])
  assert.equal(metricPair(['cpu']), undefined)
})

test('Comparison preserves zero, breaks at missing values and gaps and jumps to the first highest point', () => {
  const points = [
    { t: 0, v: { gpu: 0, power: 100 } },
    { t: 2, v: { power: 99 } },
    { t: 4, v: { gpu: 55, power: 110 } },
    { t: 6, v: { gpu: 55, power: 115 } },
    { t: 15, v: { gpu: 10 } },
  ]
  const gpu = curve(points, 'gpu', 2)
  assert.deepEqual(
    gpu.paths.map((path) => path.length),
    [1, 2, 1],
  )
  assert.equal(gpu.paths[0][0].y, 0)
  assert.equal(gpu.high, points[2])
  const power = curve(points, 'power', 2)
  assert.equal(power.paths.length, 1)
  assert.equal(power.high, points[3])
  assert.equal(curve(points, 'ram', 2).high, undefined)
})

test('Compare with common scales only for matching units and never clip values above 100%', () => {
  const percent = { unit: '%', scale: 4 }
  const watts = { unit: 'W', scale: 10 }
  const load = { low: 0, max: 51 }
  const high = { low: 0, max: 125 }
  const [a, b] = compareScales(load, high, percent, watts)
  assert.equal(a.high, 100)
  assert.ok(b.high >= 125)
  const [l, r] = compareScales(load, high, percent, percent)
  assert.deepEqual(l, r)
  assert.ok(r.high >= 125)
  const [below, zero] = compareScales(
    { low: -5, max: -2 },
    { low: 0, max: 0 },
    { unit: '°C', scale: 1 },
    watts,
  )
  assert.ok(below.low <= -5)
  assert.ok(zero.high > zero.low)
})
