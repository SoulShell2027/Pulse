import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hasFlow,
  measuredLoad,
  openMac,
  preferredView,
  readView,
  showCover,
  viewModes,
  viewPreference,
} from '../apps/web/src/scene/sceneViews.ts'
import { sceneActivity, sceneSpec } from '../apps/web/src/scene/scenePlan.ts'

test('three viewing modes are shared by all platforms and tolerate unavailable preferences', (t) => {
  assert.deepEqual(
    viewModes.map(([key, label]) => [key, label]),
    [
      ['physical', '实机'],
      ['xray', '透视'],
      ['life', '生命'],
    ],
  )
  for (const [key] of viewModes) assert.equal(readView(key), key)
  for (const raw of ['old', '__proto__', '', null]) assert.equal(readView(raw), 'life')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => (key === viewPreference ? 'xray' : null) },
  })
  assert.equal(preferredView(), 'xray')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked')
    },
  })
  assert.equal(preferredView(), 'life')
})

test('a cover never obscures a selected component, and explicit Mac port inspection closes the shell', () => {
  assert.equal(openMac('xray', 'all'), true)
  assert.equal(openMac('xray', 'ports'), false)
  assert.equal(openMac('life', 'all'), false)
  assert.equal(openMac('physical', 'all'), false)
  assert.equal(showCover('physical', 'all'), true)
  assert.equal(showCover('xray', 'all'), false)
  assert.equal(showCover('life', 'all'), false)
  for (const [mode] of viewModes) {
    for (const part of ['chip', 'inside']) assert.equal(openMac(mode, part), true)
    for (const part of ['gpu', 'gpu:2', 'cpu', 'memory', 'ane', 'io'])
      assert.equal(showCover(mode, part), false)
  }
})

test('active load is scoped to the card, rack or host and cannot leak between them', () => {
  const activity = { cpu: 0.35, gpu: 0.02, gpus: [0.02, 0.84] }
  assert.equal(measuredLoad('card', activity), 0.02)
  assert.equal(measuredLoad('tower', activity), 0.35)
  assert.equal(measuredLoad('rack', activity), 0.84)
  assert.equal(measuredLoad('card', { cpu: 0.72 }), undefined)
  assert.equal(hasFlow('card', 'life', { cpu: 0.52, disk: 0.76, gpu: 0 }), false)
  assert.equal(hasFlow('virtual', 'life', { disk: 0.42 }), true)
  assert.equal(hasFlow('chip', 'life', { p: 0.05, anePower: 0 }), true)
  assert.equal(hasFlow('chip', 'life', { anePower: 0.01 }), true)
  assert.equal(hasFlow('chip', 'life', { anePower: -1 }), false)
})

test('no inferred motion on missing, invalid or explicitly idle samples', () => {
  for (const kind of [
    'tower',
    'card',
    'chip',
    'mini',
    'studio',
    'notebook',
    'rack',
    'virtual',
    'generic',
  ]) {
    for (const value of [undefined, -1, Infinity, NaN, 0]) {
      const activity = { cpu: value, gpu: value, gpus: [value], memory: 0.8 }
      assert.equal(measuredLoad(kind, activity), value === 0 ? 0 : undefined, kind)
      assert.equal(hasFlow(kind, 'life', activity), false, kind)
    }
  }
})

test('representative live snapshots drive life mode only, including multi-GPU hosts and guests', () => {
  for (const [kind, system, whole] of [
    ['card', { platform: 'windows' }, false],
    ['tower', { platform: 'windows' }, true],
    ['tower', { platform: 'linux', chassis: 'desktop' }, true],
    ['rack', { platform: 'linux', chassis: 'server' }, true],
    ['virtual', { platform: 'linux', container: 'Docker' }, true],
    ['virtual', { platform: 'linux', model: 'WSL 2' }, true],
    ['generic', { platform: 'linux' }, true],
    ['chip', { platform: 'darwin', model: 'Mac16,10' }, false],
    ['mini', { platform: 'darwin', model: 'Mac16,10' }, true],
    ['studio', { platform: 'darwin', model: 'Mac16,9' }, true],
    ['notebook', { platform: 'darwin', model: 'MacBookPro18,1' }, true],
  ]) {
    const host = { cpu: 'Test', values: { cpu: 0 }, ...system }
    const gpu = { index: 0, name: 'Test GPU', values: { gpu: 38 } }
    const spec = sceneSpec(host, [gpu], gpu, whole)
    assert.equal(spec.kind, kind)
    const data = sceneActivity(host, [gpu], gpu)
    assert.equal(measuredLoad(kind, data), 0.38)
    for (const [mode] of viewModes) assert.equal(hasFlow(kind, mode, data), mode === 'life', kind)
  }
})
