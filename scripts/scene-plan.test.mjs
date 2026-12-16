import assert from 'node:assert/strict'
import test from 'node:test'
import { macFamily } from '../apps/web/src/hostNames.ts'
import { chipInscription, gpuInscription } from '../apps/web/src/scene/inscriptions.ts'
import { machineFor, sceneSpec, sceneActivity, parts } from '../apps/web/src/scene/scenePlan.ts'

test('recognized mobile cases are not desktops, and system roles are respected', () => {
  for (const platform of ['windows', 'linux']) {
    for (const chassis of ['mini', 'mobile', 'all-in-one'])
      assert.equal(machineFor({ platform, chassis }, 2), 'generic')
    assert.equal(machineFor({ platform, chassis: 'server' }, 1), 'rack')
    assert.equal(machineFor({ platform, chassis: 'workstation' }, 1), 'tower')
  }
})

const mac = {
  platform: 'darwin',
  model: 'Mac16,10',
  architecture: 'arm64',
  cpu: 'Apple M4',
  total: 24,
  unifiedMemory: true,
  values: { pCores: 4, eCores: 6 },
}
const gpu = { index: 0, name: 'Apple M4', unified: true, values: { gpuCores: 10, gpu: 0 } }
const linux = { platform: 'linux', cpu: 'EPYC', values: {} }
const discrete = { index: 1, name: 'H100', values: { gpu: 75 } }
const keys = (spec) => parts(spec).map(([key]) => key)

test('3D inscriptions preserve the spelling of chip tiers and graphics models', () => {
  for (const tier of ['Pro', 'Max', 'Ultra']) {
    assert.deepEqual(chipInscription(true, 'Apple M3 ' + tier.toUpperCase()), ['M3', tier])
  }
  assert.deepEqual(chipInscription(true, 'Apple M4'), ['M4', 'S I L I C O N'])
  assert.deepEqual(chipInscription(false, 'M4'), ['Pulse', 'C O M P U T E'])
  assert.equal(gpuInscription('NVIDIA GeForce RTX 5070 Ti'), 'RTX 5070 Ti')
  assert.equal(gpuInscription('NVIDIA GeForce RTX 4070 TI SUPER'), 'RTX 4070 Ti SUPER')
  assert.equal(gpuInscription('NVIDIA RTX PRO 6000 Blackwell Workstation Edition'), 'RTX PRO 6000')
  assert.equal(gpuInscription('Intel(R) Arc(TM) A770 Graphics'), 'Arc A770')
  assert.equal(gpuInscription('Intel® Arc™ Pro B60'), 'Arc Pro B60')
  assert.equal(gpuInscription('AMD Radeon RX 7900 XTX'), 'RX 7900 XTX')
  assert.equal(gpuInscription('MiXeD Unknown'), 'MiXeD Unknown')
  assert.equal(gpuInscription(''), 'GPU')
})

test('Apple silicon exposes chip and machine independently of the current load', () => {
  const chip = sceneSpec(mac, [gpu], gpu, false)
  assert.equal(chip.kind, 'chip')
  assert.deepEqual(keys(chip), ['all', 'cpu', 'gpu', 'ane', 'memory'])
  assert.deepEqual([chip.p, chip.e, chip.gpuCores, chip.memoryGiB, chip.unified], [4, 6, 10, 24, true])
  const body = sceneSpec(mac, [gpu], gpu, true)
  assert.equal(body.kind, 'mini')
  assert.deepEqual(keys(body), ['all', 'ports', 'inside', 'chip'])
  const busy = { ...gpu, values: { ...gpu.values, gpu: 99 } }
  assert.deepEqual(
    sceneSpec({ ...mac, values: { ...mac.values, cpu: 87, anePower: 1 } }, [busy], busy, false),
    chip,
  )
})
test('Mac family requires the full model identifier and a known enclosure', () => {
  for (const [model, kind] of [
    ['Macmini9,1', 'mini'],
    ['Mac13,1', 'studio'],
    ['Mac16,9', 'studio'],
    ['MacBookPro18,1', 'notebook'],
    ['Mac16,13', 'notebook'],
    ['Mac Studio', 'studio'],
    ['Mac16,100', 'generic'],
    ['Mac99,5', 'generic'],
    ['', 'generic'],
  ]) {
    assert.equal(machineFor({ ...mac, model }, 1), kind, model)
  }
  assert.equal(macFamily('Mac16,12'), 'MacBook Air')
  assert.equal(macFamily('MacBookPro15,1'), 'MacBook Pro')
  const intel = sceneSpec(
    { ...mac, unifiedMemory: false, architecture: 'amd64', cpu: 'Intel', model: 'MacBookPro15,1' },
    [],
    undefined,
    false,
  )
  assert.equal(intel.apple, false)
  assert.deepEqual(keys(intel), ['all', 'cpu', 'memory'])
})
test('virtual guests override physical chassis hints and never show a discrete card model', () => {
  for (const guest of [{ container: 'Docker' }, { model: 'WSL 2' }, { model: 'Virtual Machine' }]) {
    const sys = { ...linux, chassis: 'server', ...guest }
    assert.equal(machineFor(sys, 4), 'virtual')
    assert.equal(sceneSpec(sys, [discrete], discrete, false).kind, 'chip')
  }
})
test('workstations, rack systems, unknown hosts and legacy Windows snapshots', () => {
  assert.equal(machineFor({ ...linux, chassis: 'desktop' }, 2), 'tower')
  assert.equal(machineFor({ ...linux, chassis: 'server' }, 0), 'rack')
  assert.equal(machineFor({ ...linux, model: 'PowerEdge R760' }, 1), 'rack')
  assert.equal(machineFor(linux, 2), 'rack')
  const rack = sceneSpec(linux, [discrete, { ...discrete, index: 5 }], discrete, true)
  assert.deepEqual(
    rack.gpus.map((g) => g.index),
    [1, 5],
  )
  assert.equal(machineFor(linux, 1), 'generic')
  assert.equal(sceneSpec(linux, [discrete], discrete, false).kind, 'card')
  assert.deepEqual(keys(sceneSpec(linux, [], undefined, true)), ['all', 'cpu', 'memory', 'io'])
  for (const platform of ['windows', undefined]) {
    const sys = { ...linux, platform }
    assert.equal(sceneSpec(sys, [discrete], discrete, false).kind, 'card')
    assert.equal(sceneSpec(sys, [discrete], discrete, true).kind, 'tower')
    assert.equal(sceneSpec(sys, [gpu], gpu, true).kind, 'generic')
  }
})
test('activity keeps zeroes, missing data and per-card readings distinct', () => {
  const a = sceneActivity(
    { ...mac, values: { cpu: 0, pLoad: 33, eLoad: 100, ram: 12, read: 0, rx: null } },
    [gpu, discrete, { values: {} }],
    gpu,
  )
  assert.deepEqual(
    [a.cpu, a.p, a.e, a.memory, a.disk, a.network, a.gpu, a.anePower],
    [0, 0.33, 1, 0.5, 0, undefined, 0, undefined],
  )
  assert.deepEqual(a.gpus, [0, 0.75, undefined])
  assert.equal(sceneActivity({ ...mac, values: { anePower: 0 } }, []).anePower, 0)
  assert.equal(sceneActivity({ ...mac, values: { cpu: NaN } }, []).cpu, undefined)
})
