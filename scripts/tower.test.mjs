import assert from 'node:assert/strict'
import test from 'node:test'
import { cooling, preference, preferredLook } from '../apps/web/src/scene/tower.ts'

test('case fans use the slowest valid board speed and ignore GPU and diagnostic channels', () => {
  const fan = { name: 'Fan #1', unit: 'RPM', value: 300 }
  const rejected = [
    { ...fan, id: '/gpu/0/fan/1' },
    { ...fan, device: 'NVIDIA' },
    { ...fan, name: 'Radeon fan' },
    { ...fan, rawOnly: true },
    { ...fan, confidence: 'suspect' },
    { ...fan, unit: 'MHz' },
    { ...fan, value: 0 },
    { ...fan, value: -1 },
  ]
  const values = { cpuTemp: 49 }
  assert.equal(cooling({ values, sensors: rejected }).caseFan, 0)
  const sensors = [...rejected, { ...fan, value: 2500 }, { ...fan, unit: 'rpm', value: 800 }]
  assert.deepEqual(cooling({ values, sensors }), { cpuTemp: 49, caseFan: 0.4, fan: 0 })
})

test('an explicit zero GPU RPM overrides other fan readings and missing telemetry stays still', () => {
  const sys = { values: {} }
  const fans = [{ index: 0, rpm: 1200 }]
  assert.deepEqual(cooling(sys), { cpuTemp: undefined, caseFan: 0, fan: 0 })
  assert.equal(cooling(sys, { values: { fanRPM: 0, fan: 70 }, fans }).fan, 0)
  assert.equal(cooling(sys, { values: { fan: 70 }, fans }).fan, 0.5)
  assert.equal(cooling(sys, { values: { fan: 70 } }).fan, 0.7)
})

test('fan motion stays in range even when readings exceed the illustration scale', () => {
  const sys = { values: {}, sensors: [{ name: 'Pump', unit: 'RPM', value: 3200 }] }
  assert.equal(cooling(sys).caseFan, 0)
  assert.equal(
    cooling({ values: {}, sensors: [{ name: 'Fan', label: '水泵', unit: 'RPM', value: 2000 }] }).caseFan,
    0,
  )
  assert.equal(cooling({ values: {}, sensors: [{ name: 'Fan', unit: 'RPM', value: 3200 }] }).caseFan, 1)
  assert.equal(cooling(sys, { values: { fanRPM: 3200 } }).fan, 1)
  assert.equal(cooling(sys, { values: { fan: -1 } }).fan, 0)
})

test('enclosure selection accepts known finishes and defaults safely if storage is blocked', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const saved = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => saved.get(key) ?? null },
  })
  assert.equal(preferredLook(), 'graphite')
  for (const finish of ['porcelain', 'frame', 'graphite']) {
    saved.set(preference, finish)
    assert.equal(preferredLook(), finish)
  }
  saved.set(preference, 'unknown')
  assert.equal(preferredLook(), 'graphite')
  Object.defineProperty(globalThis, 'localStorage', {
    get() {
      throw new Error('Storage blocked')
    },
  })
  assert.equal(preferredLook(), 'graphite')
})
