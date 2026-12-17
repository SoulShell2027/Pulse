import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activeURL,
  customError,
  localNetworkOrigin,
  networkChange,
  networkDraft,
  requestNetwork,
} from '../apps/web/src/networkPolicy.ts'

const a = { name: 'A', address: '192.168.1.4', cidr: '192.168.1.0/24' }
const b = { name: 'B', address: '10.8.6.2', cidr: '10.8.6.0/24' }
const auto = {
  mode: 'lan',
  active: 'lan',
  auto: true,
  managed: false,
  choices: [a, b],
  revision: 'v1',
  address: a.address,
  port: 9832,
  cidr: a.cidr,
}
const local = { ...auto, mode: 'local', active: 'local', auto: false, address: '', cidr: '' }

test('network settings only on the direct local dashboard', () => {
  for (const hostname of ['127.0.0.1', 'localhost'])
    assert.equal(localNetworkOrigin({ hostname, protocol: 'http:' }), true)
  for (const hostname of ['192.168.1.9', '[::1]', 'localhost.example.com', '127.0.0.2'])
    assert.equal(localNetworkOrigin({ hostname, protocol: 'http:' }), false)
  assert.equal(localNetworkOrigin({ hostname: 'localhost', protocol: 'https:' }), false)
  assert.equal(activeURL(local), 'http://127.0.0.1:9832')
  assert.equal(activeURL(auto), 'http://192.168.1.4:9832')
  for (const address of ['', '0.0.0.0', 'localhost', '192.168.1.4:8080', '0x0.0.0.1', '10.1.0.42/x'])
    assert.equal(activeURL({ ...auto, address }), '')
})

test('automatic LAN follows the host and can be pinned to the same or another subnet', () => {
  const draft = networkDraft(auto)
  assert.deepEqual(draft, { mode: 'lan', lan: '', custom: '' })
  assert.equal(networkChange(auto, draft), undefined)
  for (const choice of [a, b]) {
    const manual = { ...draft, lan: choice.cidr }
    const pinned = { ...auto, auto: false, cidr: choice.cidr, address: choice.address }
    assert.deepEqual(networkChange(auto, manual), {
      mode: 'lan',
      cidr: choice.cidr,
      revision: auto.revision,
    })
    assert.deepEqual(networkDraft(pinned), manual)
    assert.equal(networkChange(pinned, manual), undefined)
    assert.deepEqual(networkChange(pinned, draft), { mode: 'lan', cidr: '', revision: auto.revision })
  }
  assert.deepEqual(networkChange(local, draft), { mode: 'lan', cidr: '', revision: auto.revision })
  assert.equal(networkChange(auto, { ...draft, lan: '10.0.0.0/24' }), undefined)
})

test('fallback, missing interfaces and managed startup keep actual and requested access distinct', () => {
  const fallback = { ...auto, active: 'local', address: '', cidr: '', warning: 'network', choices: [] }
  assert.equal(networkDraft(fallback).mode, 'lan')
  assert.equal(networkChange(fallback, networkDraft(fallback)), undefined)
  assert.deepEqual(networkChange(local, networkDraft(fallback)), {
    mode: 'lan',
    cidr: '',
    revision: local.revision,
  })
  assert.equal(activeURL(fallback), 'http://127.0.0.1:9832')
  const lost = { ...fallback, auto: false, cidr: b.cidr, choices: [a] }
  assert.equal(networkDraft(lost).lan, b.cidr)
  assert.equal(networkChange(lost, networkDraft(lost)), undefined)
  assert.deepEqual(networkChange(lost, networkDraft(local)), {
    mode: 'local',
    cidr: '',
    revision: auto.revision,
  })
  const managed = { ...auto, managed: true }
  assert.equal(networkChange(managed, networkDraft(local)), undefined)
})

test('only canonical RFC 1918 /16 through /32 within the approved range are accepted', () => {
  for (const valid of [
    '10.0.0.0/16',
    '172.16.0.0/16',
    '172.31.255.254/31',
    '192.168.255.255/32',
    '192.168.0.0/16',
  ])
    assert.equal(customError(valid), '', valid)
  for (const invalid of [
    '',
    '10.0.0.0/15',
    '192.168.1.1/24',
    '192.168.01.0/24',
    '172.15.0.0/16',
    '172.32.0.0/16',
    '192.168.1.0/33',
    '192.168.1.0/024',
    '192.168.256.0/24',
    '127.0.0.1/32',
    '100.64.1.0/24',
    '10.1.1.4',
    'fe80::/32',
    '198.51.100.0/24',
  ])
    assert.ok(customError(invalid), invalid)
  const host = { ...local, ceiling: a.cidr }
  const draft = { mode: 'custom', lan: b.cidr, custom: ' 192.168.1.9/32 ' }
  assert.deepEqual(networkChange(host, draft), {
    mode: 'custom',
    cidr: '192.168.1.9/32',
    revision: auto.revision,
  })
  for (const custom of ['192.168.1.0/23', '192.168.0.0/23', '192.168.2.0/24', b.cidr])
    assert.equal(networkChange(host, { ...draft, custom }), undefined)
  assert.ok(customError(a.cidr, 'bad'))
  assert.equal(customError(a.cidr, a.cidr), '')
})

test('reading never saves, explicit writes send only mode, subnet and revision', async () => {
  const signal = new AbortController().signal
  const seen = []
  const mock = async (path, init) => {
    seen.push(init)
    assert.equal(path, '/api/network')
    return Response.json(auto)
  }
  assert.deepEqual(await requestNetwork(signal, undefined, mock), { state: auto })
  assert.equal(seen[0].method, 'GET')
  assert.equal(seen[0].body, undefined)
  const change = networkChange(local, networkDraft(auto))
  assert.deepEqual(
    await requestNetwork(signal, { ...change, address: b.address, extra: 'ignore' }, mock),
    { state: auto },
  )
  assert.equal(seen[1].method, 'PUT')
  assert.equal(seen[1].headers['X-Pulse-Network'], '1')
  assert.equal(seen[1].headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(seen[1].body), { mode: 'lan', cidr: '', revision: auto.revision })
  for (const init of seen) {
    assert.equal(init.mode, 'same-origin')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.redirect, 'error')
    assert.equal(init.signal, signal)
  }
})

test('old servers and forbidden visits stay hidden, interrupted writes remain unconfirmed', async () => {
  const signal = new AbortController().signal
  for (const status of [403, 404])
    assert.deepEqual(
      await requestNetwork(signal, undefined, async () => new Response('missing', { status })),
      { error: 'forbidden' },
    )
  for (const error of [
    'invalid',
    'network',
    'conflict',
    'storage',
    'listen',
    'managed',
    'forbidden',
    'subnet',
    'constructor',
  ])
    assert.deepEqual(
      await requestNetwork(signal, networkChange(auto, networkDraft(local)), async () =>
        Response.json({ error }, { status: ['managed', 'forbidden'].includes(error) ? 403 : 409 }),
      ),
      { error: error === 'constructor' ? 'offline' : error },
    )
  for (const response of [
    null,
    { ...auto, choices: null },
    { ...auto, active: '__proto__' },
    { ...auto, warning: 'unexpected' },
    { ...auto, port: 0 },
    { ...auto, revision: '' },
  ])
    assert.deepEqual(await requestNetwork(signal, undefined, async () => Response.json(response)), {
      error: 'offline',
    })
  assert.deepEqual(
    await requestNetwork(signal, undefined, async () => {
      throw Error('unavailable')
    }),
    { error: 'offline' },
  )
})
