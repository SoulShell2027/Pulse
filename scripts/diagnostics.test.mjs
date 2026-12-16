import assert from 'node:assert/strict'
import test from 'node:test'
import { diagnosticReport, inspectAccess } from '../apps/web/src/diagnosticReport.ts'

const secret = 'privateHostVault077'
const local = { hostname: '127.0.0.1', protocol: 'http:', paused: false, error: false }
const service = { app: 'pulse', version: '8.0.0-organic' }
const store = { enabled: true, canManage: true, savedAt: 19876540123, path: '/users/' + secret }
const nearby = {
  enabled: true,
  status: 'listening',
  candidates: [{ address: '192.168.0.40:9610', lastSeen: 19876540123 }],
}
const data = {
  persistent: true,
  history: { points: [{ t: 19876540123, v: { gpu: 32.14 } }] },
  live: {
    time: 19876540123,
    processes: [{ pid: 12345, name: secret }],
    system: {
      ip: '192.168.0.40',
      name: secret,
      board: { product: secret },
      architecture: 'arm64',
      platform: 'darwin',
      sensorStatus: 'limited',
      sensors: [{ id: secret, name: secret, unit: 'RPM', value: 6901, rawOnly: true }],
      health: { storage: 'pending', profiles: [{ kind: secret }] },
      values: { cpu: 0, ram: 18.234 },
      capabilities: {
        cpu: 'available',
        power: 'permission',
        fan: 'unsupported',
        temperature: 'disabled',
        network: 'unavailable',
        [secret]: 'permission',
      },
    },
    gpus: [{ name: secret, values: { gpu: 0, power: 0 } }],
  },
}

async function sample({
  health = service,
  storage = store,
  discovery = nearby,
  discoveryStatus = 200,
} = {}) {
  const hits = []
  const controller = new AbortController()
  const sources = {
    '/api/health': [200, health],
    '/api/apps/today': [200, { apps: [{ id: secret, port: 58585, name: secret }], storage }],
    '/api/devices/discovery': [discoveryStatus, discovery],
  }
  const result = await inspectAccess(controller.signal, async (path, options) => {
    hits.push({ path, options })
    const [status, payload] = sources[path]
    return Response.json(payload, { status })
  })
  assert.deepEqual(hits.map((r) => r.path).sort(), Object.keys(sources).sort())
  for (const { options } of hits) {
    assert.equal(options.method ?? 'GET', 'GET')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.signal, controller.signal)
  }
  return result
}

test('read only existing state and export a fresh finite set of enums and counts', async () => {
  const access = await sample()
  const r = diagnosticReport({ ...local, data, access })
  assert.equal(r.service, '8.0.0-organic')
  assert.equal(r.system, 'macOS · ARM64')
  assert.equal(r.devices, '本机可管理')
  assert.deepEqual(r.groups.available, ['CPU 负载', 'GPU 负载', '内存', '进程', 'GPU 功耗'])
  assert.deepEqual(r.groups.permission, ['CPU 功耗'])
  assert.doesNotMatch(JSON.stringify(access), /privateHost|192\.168|1987654|58585/)
  assert.deepEqual(JSON.parse(r.json), {
    format: 1,
    service: 'ok',
    sample: 'live',
    transport: 'http',
    origin: 'loopback',
    platform: 'darwin',
    architecture: 'arm64',
    hardwareStorage: 'saved',
    profileStorage: 'pending',
    appStorage: 'saved',
    appStorageWarning: 'none',
    appManagement: 'local',
    deviceManagement: 'local',
    discovery: 'listening',
    sensorState: 'limited',
    channels: { available: 5, permission: 1, unsupported: 1, unavailable: 1, disabled: 1 },
  })
  assert.doesNotMatch(
    r.json,
    /privateHost|192\.168|1987654|58585|18\.234|8\.0\.0|\/users|6901|12345|32\.14/,
  )
})

test('host address alone cannot confer management or reveal discovery state', async () => {
  const restricted = await sample({
    storage: { canManage: false, enabled: false },
    discoveryStatus: 403,
    discovery: { error: 'forbidden' },
  })
  for (const hostname of ['localhost', '192.168.0.21']) {
    const r = JSON.parse(diagnosticReport({ ...local, hostname, data, access: restricted }).json)
    assert.equal(r.deviceManagement, 'readonly')
    assert.equal(r.appManagement, 'readonly')
    assert.equal(r.discovery, 'restricted')
    assert.equal(r.appStorage, 'session')
  }
  const direct = await sample({ discovery: { enabled: false, status: 'disabled' } })
  const lan = JSON.parse(diagnosticReport({ ...local, hostname: '192.168.0.21', access: direct }).json)
  assert.equal(lan.origin, 'network')
  assert.equal(lan.deviceManagement, 'local')
  assert.equal(lan.discovery, 'disabled')
  const secure = JSON.parse(diagnosticReport({ ...local, protocol: 'https:', access: direct }).json)
  assert.equal(secure.appManagement, 'direct')
  assert.equal(secure.deviceManagement, 'direct')
})

test('configuration failures, permission errors and temporarily missing results stay distinct', async () => {
  const access = await sample({
    discoveryStatus: 500,
    discovery: { error: 'storage' },
    storage: { canManage: true, enabled: true, warning: 'write' },
  })
  const state = JSON.parse(
    diagnosticReport({ ...local, data: { ...data, persistent: false }, access, error: true }).json,
  )
  assert.equal(state.deviceManagement, 'storage')
  assert.equal(state.discovery, 'unknown')
  assert.equal(state.appStorage, 'pending')
  assert.equal(state.appStorageWarning, 'write')
  assert.equal(state.hardwareStorage, 'memory')
  assert.equal(state.sample, 'offline')
  const aborted = await inspectAccess(AbortSignal.abort(), async () => {
    throw Error(secret)
  })
  const absent = JSON.parse(diagnosticReport({ ...local, access: aborted }).json)
  assert.equal(absent.service, 'unknown')
  assert.equal(absent.appStorage, 'unknown')
  assert.equal(absent.discovery, 'unknown')
  assert.equal(absent.sample, 'waiting')
  assert.equal(absent.hardwareStorage, 'unknown')
  const legacy = await sample({ storage: null })
  assert.equal(legacy.warning, 'unknown')
  assert.equal(legacy.retention, 'unknown')
  assert.equal(legacy.apps, 'unknown')
})

test('invalid or unexpected server fields and prototype property names cannot enter the report', async () => {
  const access = await sample({
    health: { app: 'pulse', version: secret },
    storage: { canManage: secret, warning: secret, enabled: 'true' },
    discovery: { status: 'constructor', enabled: true },
  })
  assert.equal(access.version, undefined)
  assert.equal(access.devices, 'unknown')
  const hostile = structuredClone(data)
  Object.assign(hostile.live.system, {
    platform: secret,
    architecture: 'toString',
    sensorStatus: '__proto__',
    health: { storage: secret },
  })
  const state = diagnosticReport({
    ...local,
    hostname: secret,
    protocol: secret,
    data: hostile,
    access: { ...access, warning: secret, apps: secret, discovery: '__proto__' },
  })
  assert.doesNotMatch(state.json, /privateHost|toString|constructor|__proto__/)
  for (const key of [
    'platform',
    'architecture',
    'transport',
    'sensorState',
    'profileStorage',
    'appManagement',
    'discovery',
    'appStorageWarning',
  ])
    assert.equal(JSON.parse(state.json)[key], 'unknown')
})

test('collectors without capability maps preserve zero and exclude suspect readings', () => {
  const windows = {
    live: {
      system: {
        platform: 'windows',
        values: { cpu: 0, rx: 0, read: 0, ram: 0, cpuTemp: 0 },
        sensors: [{ unit: 'RPM', value: 910, confidence: 'suspect' }],
      },
      gpus: [],
      processes: [],
    },
  }
  const r = diagnosticReport({ ...local, data: windows, paused: true })
  assert.deepEqual(r.groups.available, ['CPU 负载', '内存', '存储', '网络', '硬件温度'])
  assert.deepEqual(r.groups.permission, [])
  assert.equal(JSON.parse(r.json).sample, 'paused')
})
