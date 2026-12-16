import assert from 'node:assert/strict'
import test from 'node:test'
import {
  boardSensor,
  boardTitle,
  observationId,
  regularSensor,
  sampleSensors,
  sensorCaption,
  sensorTrace,
  suggestedSensors,
} from '../apps/web/src/sensorDisplay.ts'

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

const channel = { id: '/main/0', name: 'Temperature', device: 'Board', value: 0, unit: '°C' }

test('observation keeps zero, drops missing and disqualified readings, and dates the first peak', () => {
  const frames = [
    [channel],
    [],
    [{ ...channel, value: -3 }],
    [{ ...channel, value: 126, confidence: 'suspect' }],
    [{ ...channel, value: 9 }],
    [{ ...channel, value: NaN }],
    [{ ...channel, value: 9 }],
  ].reduce((series, list, i) => sampleSensors(series, i * 1000, list), [])
  const trace = sensorTrace(frames, observationId(channel))
  assert.deepEqual(
    trace.points.map((p) => p.y),
    [0, undefined, -3, undefined, 9, undefined, 9],
  )
  assert.equal(trace.count, 4)
  assert.equal(trace.min, -3)
  assert.equal(trace.avg, 3.75)
  assert.deepEqual(trace.peak, { t: 4000, y: 9 })
  for (const changed of [{ device: 'Other' }, { unit: 'V' }, { name: 'Other' }]) {
    const absent = sensorTrace(frames, observationId({ ...channel, ...changed }))
    assert.equal(absent.count, 0)
    assert.equal(absent.peak, undefined)
    assert.equal(absent.avg, undefined)
    assert.equal(absent.min, undefined)
  }
})

test('hardware session drops duplicates, expires after five minutes and resets on clock reversal', () => {
  const first = sampleSensors([], 0, [channel])
  assert.equal(sampleSensors(first, 0, []), first)
  const edge = sampleSensors(first, 300000, [])
  assert.equal(edge.length, 2)
  const expired = sampleSensors(edge, 300001, [])
  assert.equal(sensorTrace(expired, observationId(channel)).count, 0)
  assert.equal(sampleSensors(expired, 10, [channel]).length, 1)
})

test('automatic picks prefer identified channels and exclude invalid or diagnostic-only signals', () => {
  const cpu = { ...channel, name: 'CPU Package' }
  const gpu = { ...channel, name: 'GPU Memory Junction' }
  const pch = { ...channel, channel: 'PCH_CHIP_TEMP', confidence: 'confirmed' }
  const fan = { ...channel, name: 'System fan', unit: 'RPM', value: 510 }
  const rejected = [
    { ...cpu, rawOnly: true },
    { ...gpu, value: NaN },
    { ...pch, confidence: 'unknown' },
    { ...fan, confidence: 'suspect' },
  ]
  assert.deepEqual(suggestedSensors(rejected), [])
  assert.deepEqual(suggestedSensors([...rejected, channel, fan, pch, gpu, cpu]), [cpu, gpu, pch, fan])
})
