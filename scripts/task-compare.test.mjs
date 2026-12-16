import assert from 'node:assert/strict'
import test from 'node:test'
import { metering, comparable, sharePeriod, readPeriod, priceOf } from '../apps/web/src/taskCompare.ts'
const p = {
  adapter: 'ffmpeg',
  kind: 'work',
  source: 'metrics',
  pid: 11,
  started: 122,
  id: 'my-private-name',
  host: 'local',
  start: 164000,
  end: 224000,
  seconds: 60,
  cpuPeak: 0,
  ramPeak: 10,
  gpuPeak: 21,
  vramPeak: 4,
  cards: [{ index: 3, seconds: 60, wh: 1.2 }],
}
test('period exports omit host and process identities and absolute times', () => {
  const s = sharePeriod(p)
  assert.deepEqual(s, {
    format: 'pulse-period-v1',
    adapter: 'ffmpeg',
    kind: 'work',
    seconds: 60,
    cpuPeak: 0,
    ramPeak: 10,
    gpuPeak: 21,
    vramPeak: 4,
    cards: [{ index: 0, seconds: 60, wh: 1.2 }],
  })
  assert.deepEqual(readPeriod(JSON.stringify({ ...s, extra: 'ignored' })), s)
})
test('a legitimate zero survives while missing coverage and duplicate cards cannot be billed', () => {
  assert.equal(metering(p, 1).cost, 0.0012)
  assert.equal(metering(p, 0).cost, 0)
  assert.equal(metering(p, priceOf('')).cost, undefined)
  assert.equal(metering({ ...p, cards: [{ index: 0, seconds: 60, wh: 0 }] }, 1).cost, 0)
  assert.equal(metering({ ...p, cards: [...p.cards, ...p.cards] }, 1), undefined)
  assert.equal(metering({ ...p, kind: 'activity' }, 1), undefined)
  assert.equal(metering({ ...p, cards: [{ index: 0, seconds: 0, wh: 0 }] }, 1), undefined)
  assert.deepEqual(sharePeriod({ ...p, kind: 'activity' }).cards, [])
})
test('only compare compatible work windows with matching card count and coverage', () => {
  const a = sharePeriod(p)
  assert.deepEqual(comparable(a, a), { seconds: 0, wh: 0 })
  for (const b of [
    { ...a, adapter: 'comfyui' },
    { ...a, kind: 'activity' },
    { ...a, seconds: 61 },
    { ...a, cards: [] },
    { ...a, cards: [...a.cards, { index: 1, seconds: 60, wh: 0 }] },
  ])
    assert.equal(typeof comparable(a, b), 'string')
})
test('malformed, excessive or negative imported numbers are rejected', () => {
  for (const o of [
    { format: 'bad' },
    { seconds: -2 },
    { adapter: 'toString' },
    { cards: [null] },
    { cards: [{ wh: 1, seconds: 0 }] },
    { cards: new Array(65).fill({}) },
    { gpuPeak: 110 },
    { vramPeak: -1 },
  ])
    assert.equal(readPeriod(JSON.stringify({ ...sharePeriod(p), ...o })), undefined)
  for (const raw of ['null', '{', ' '.repeat(16385)]) assert.equal(readPeriod(raw), undefined)
})
