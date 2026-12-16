import assert from 'node:assert/strict'
import test from 'node:test'
import { hardwareProfile } from '../apps/web/src/scene/hardwareProfile.ts'

test('Public configuration fields reach a scene without host identity, drive letters, sensor paths or serials', () => {
  const system = {
    platform: 'windows',
    manufacturer: 'Vendor',
    model: 'WS-2',
    chassis: 'workstation',
    name: 'private',
    cpu: 'CPU',
    ip: 'private',
    total: 64,
    board: {
      product: 'Board',
      manufacturer: 'B',
      chip: 'Monitor',
      profile: 'profile',
      serial: 'private',
    },
    modules: [
      {
        slot: 'A2',
        model: 'M',
        capacity: 32,
        type: 'DDR5',
        formFactor: 'DIMM',
        speed: 6000,
        serial: 'private',
      },
    ],
    drives: [{ id: 1, name: 'private', model: 'Drive', bus: 'NVMe', capacity: 1024, values: {} }],
    sensors: [
      {
        unit: 'RPM',
        label: '机箱风扇 2',
        name: 'Fan #3',
        id: 'private',
        channel: 'FAN3',
        confidence: 'inferred',
        value: 920,
      },
    ],
  }
  const a = hardwareProfile(system, [])
  assert.equal(a.manufacturer, 'Vendor')
  assert.equal(a.model, 'WS-2')
  assert.equal(a.chassis, 'workstation')
  assert.equal(a.memory.totalGiB, 64)
  assert.equal(a.memory.modules[0].capacityGiB, 32)
  assert.equal(a.memory.modules[0].formFactor, 'DIMM')
  assert.equal(a.board.product, 'Board')
  assert.equal(a.cooling.channels[0].role, 'chassis')
  assert.equal(a.cooling.channels[0].confidence, 'inferred')
  assert.deepEqual(a.drives, [{ id: 1, model: 'Drive', bus: 'NVMe', capacityGiB: 1024 }])
  assert.doesNotMatch(JSON.stringify(a), /private/)
})

test('Unknown channels, inferred headers, and zero RPM remain distinct. Pump labels never imply a cooler model', () => {
  const make = (name, value, extra = {}) => ({ name, value, unit: 'RPM', ...extra })
  const sensors = [
    make('Fan #1', 0, { confidence: 'confirmed' }),
    make('Fan #2', 860, { label: 'CPU 风扇', confidence: 'inferred', id: 'cpu' }),
    make('Fan #2', 870, { label: 'CPU 风扇', confidence: 'inferred', id: 'cpu' }),
    make('Fan #7', 2300, { label: '一体式水冷泵', confidence: 'inferred' }),
    make('GPU Fan', 320),
    make('Fan', 400, { device: 'NVIDIA' }),
    make('Pump', NaN),
    make('CPU Fan', 1500, { rawOnly: true }),
    make('CPU Fan', 1400, { confidence: 'suspect' }),
    make('Fan #-1', -1),
    make('bad', 42, { unit: '°C' }),
  ]
  const { cooling } = hardwareProfile({ sensors }, [])
  assert.deepEqual(
    cooling.channels.map((c) => [c.role, c.rpm, c.confidence]),
    [
      ['unknown', 0, 'unknown'],
      ['cpu', 860, 'inferred'],
      ['pump', 2300, 'inferred'],
    ],
  )
  assert.equal(cooling.pump.rpm, 2300)
  assert.equal(cooling.pump.confidence, 'inferred')
  const more = hardwareProfile(
    { sensors: [...sensors, make('Pump', 1000, { confidence: 'confirmed' })] },
    [],
  )
  assert.equal(more.cooling.pump, undefined)
})

test('An Apple Silicon machine preserves a shared pool without inventing dedicated modules, VRAM or fans', () => {
  const sys = { platform: 'darwin', model: 'Mac16,10', total: 24, unifiedMemory: true }
  const p = hardwareProfile(sys, [{ index: 0, name: 'Apple M4', total: 24, values: {} }])
  assert.equal(p.family, 'Mac mini')
  assert.equal(p.memory.unified, true)
  assert.equal(p.memory.totalGiB, 24)
  assert.equal(p.memory.modules, undefined)
  assert.equal(p.gpus[0].totalGiB, undefined)
  assert.equal(p.gpus[0].pcie, undefined)
  assert.equal(p.gpus[0].fans, undefined)
  assert.equal(p.cooling.channels, undefined)
  assert.equal(p.drives, undefined)
})

test('Current and maximum PCIe data belong to each GPU, retaining observed fan stop and rejecting absent counters', () => {
  const { gpus } = hardwareProfile({ platform: 'linux', unifiedMemory: true }, [
    {
      index: 0,
      name: 'discrete',
      unified: false,
      total: 24,
      values: { pcieGen: 1, pcieGenMax: 5, pcieWidth: 16, pcieWidthMax: 16, fan: 0, fanRPM: 0 },
      fans: [
        { index: 0, rpm: 0 },
        { index: 1, rpm: 610 },
      ],
    },
    {
      index: 1,
      name: 'unified',
      total: 32,
      values: { pcieGen: 0, pcieWidth: NaN, fan: 101, fanRPM: -1 },
      fans: [{ index: 0, rpm: -3 }],
    },
  ])
  assert.deepEqual(gpus[0].pcie, { generation: 1, maxGeneration: 5, lanes: 16, maxLanes: 16 })
  assert.equal(gpus[0].totalGiB, 24)
  assert.deepEqual(gpus[0].fans, [
    { index: 0, rpm: 0 },
    { index: 1, rpm: 610 },
  ])
  assert.equal(gpus[0].fanRPM, 0)
  assert.equal(gpus[0].fanPercent, 0)
  for (const field of ['fans', 'fanRPM', 'fanPercent', 'pcie', 'totalGiB'])
    assert.equal(gpus[1][field], undefined)
})

test('A sparse earlier sample yields no invented identity, drive capacity or cooling details', () => {
  const p = hardwareProfile(
    {
      model: 'System Product Name',
      total: 0,
      board: { product: 'unknown' },
      modules: [{ capacity: 0 }],
      drives: [{ id: 0, capacity: Infinity }],
    },
    [],
  )
  assert.equal(p.model, undefined)
  assert.equal(p.family, undefined)
  assert.equal(p.board, undefined)
  assert.equal(p.memory.totalGiB, undefined)
  assert.equal(p.memory.modules, undefined)
  assert.equal(p.cooling.channels, undefined)
  assert.equal(p.drives[0].capacityGiB, undefined)
  assert.deepEqual(p.gpus, [])
})
