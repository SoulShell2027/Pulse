import assert from 'node:assert/strict'
import test from 'node:test'
import { boardSensor, boardTitle, regularSensor, sensorCaption } from '../apps/web/src/sensorDisplay.ts'

test('uncertain channels stay available for diagnosis and out of regular readings', () => {
  const raw = [
    { id: '/lpc/nct6701d/0/temperature/6', value: 124, confidence: 'suspect', rawOnly: true },
    { id: '/lpc/nct6798d/0/temperature/5', value: 16, confidence: 'unknown' },
    { id: '/lpc/nct6798d/0/voltage/2', value: 0.56, rawOnly: true },
  ]
  const vrm = { id: '/motherboard/0/temperature/1', value: 101, confidence: 'confirmed' }
  const gpu = { id: '/gpu-nvidia/0/temperature/0', value: 64 }
  const sensors = [...raw, vrm, gpu]
  assert.deepEqual(sensors.filter(regularSensor), [vrm, gpu])
  assert.deepEqual(sensors.filter(boardSensor), [...raw, vrm])
})

test('use the original caption until the host identifies a sensor, preserving an inferred label', () => {
  const legacy = { name: 'Fan #7', id: '/lpc/nct6798d/0/fan/6', value: 0 }
  assert.ok(regularSensor(legacy))
  assert.equal(sensorCaption(legacy, '主板 · 风扇 7'), '主板 · 风扇 7')
  const pump = { ...legacy, label: '一体式水冷泵', confidence: 'inferred' }
  assert.ok(regularSensor(pump))
  assert.equal(sensorCaption(pump, '主板 · 风扇 7'), '推测 · 一体式水冷泵')
})

test('show the reported board model even without a board-specific profile', () => {
  assert.equal(boardTitle(), '')
  assert.equal(boardTitle({ product: 'PRIME Z890-P WIFI' }), 'PRIME Z890-P WIFI')
  const product = 'ROG STRIX Z790-A GAMING WIFI S'
  assert.equal(boardTitle({ product, manufacturer: 'ASUSTeK COMPUTER INC.' }), '华硕 ' + product)
})
