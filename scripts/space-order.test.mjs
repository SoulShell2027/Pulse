import assert from 'node:assert/strict'
import test from 'node:test'
import { hostRow, matchingHosts } from '../apps/web/src/fleet.ts'
import {
  arrangeHosts,
  defaultSpace,
  moveHost,
  parseSpace,
  remapHost,
  spaceKey,
} from '../apps/web/src/spaceOrder.ts'

const key = (n) => '192.168.0.49:' + (9610 + n)
function host(n, local = false, stale = false) {
  return hostRow(
    {
      address: key(n),
      group: local ? undefined : n <= 2 ? '工作室' : '其他',
      alias: 'Mac',
      live: {
        system: { name: 'mini', values: { cpu: n } },
        gpus: [{ index: 0, values: { gpu: n, free: n } }],
      },
    },
    local,
    stale,
  )
}
const rows = Object.freeze([host(0, true), host(1), host(2, false, true), host(3)])
const order = Object.freeze([key(2), key(1), '@local', key(3)])

test('browser settings recover from malformed data and reject invalid peer keys', () => {
  for (const raw of [null, '', '{', 'null', '{}', 'false', '{"density":"__proto__","order":{}}'])
    assert.deepEqual(parseSpace(raw), defaultSpace)
  assert.deepEqual(
    parseSpace(
      JSON.stringify({
        density: 'compact',
        order: [
          key(1),
          key(1),
          '@local',
          null,
          0,
          {},
          '192.168.0.500:1',
          '192.168.0.1:65536',
          'https://x',
          key(2),
        ],
      }),
    ),
    { density: 'compact', order: [key(1), '@local', key(2)] },
  )
  for (const density of ['airy', 'normal', 'compact'])
    assert.deepEqual(parseSpace(JSON.stringify({ density, order })), { density, order })
})

test('manual moves are immutable, allow first/last and ignore invalid destinations', () => {
  assert.deepEqual(moveHost(order, 0, 3), [key(1), '@local', key(3), key(2)])
  assert.deepEqual(moveHost(order, 3, 0), [key(3), key(2), key(1), '@local'])
  for (const [from, to] of [
    [3, 4],
    [-1, 0],
    [0, -1],
    [99, 2],
    [2, 2],
    [0, NaN],
    [0.5, 1],
  ])
    assert.equal(moveHost(order, from, to), order)
})

test('local address changes, identical aliases, new and missing peers keep independent slots', () => {
  const current = [host(8, true), host(1), host(4), host(3), host(5)]
  assert.deepEqual(arrangeHosts(current, order).map(spaceKey), [key(1), '@local', key(3), key(4), key(5)])
  assert.equal(arrangeHosts(rows, defaultSpace.order), rows)
  assert.deepEqual(arrangeHosts(rows, order).map(spaceKey), order)
})

test('search, group, minimum memory and offline filters keep the complete order', () => {
  const find = (query = '', minimum = '', missing = false) =>
    arrangeHosts(matchingHosts(rows, query, minimum, 'default', missing), order).map(spaceKey)
  assert.deepEqual(find('Mac 工作室'), [key(2), key(1)])
  assert.deepEqual(find('', '1'), [key(1), key(3)])
  assert.deepEqual(find('', '', true), [key(2)])
  assert.deepEqual(find('无匹配'), [])
  assert.deepEqual(find(), order)
})

test('explicit metric sort wins until the user returns to manual ordering', () => {
  for (const sort of ['cpu', 'gpu', 'free']) {
    const scored = matchingHosts(rows, '', '', sort, false)
    assert.equal(arrangeHosts(scored, order, sort), scored)
    assert.deepEqual(scored.map(spaceKey), [key(3), key(1), '@local', key(2)])
  }
  assert.deepEqual(arrangeHosts(rows, order, 'default').map(spaceKey), order)
})

test('edits and removal preserve other positions without duplicating an address', () => {
  assert.equal(remapHost(order, key(1), key(1)), order)
  assert.equal(remapHost(order, '@local', key(9)), order)
  assert.deepEqual(remapHost(order, key(1), key(8)), [key(2), key(8), '@local', key(3)])
  assert.deepEqual(remapHost(order, key(2), key(3)), [key(3), key(1), '@local'])
  assert.deepEqual(arrangeHosts(rows, remapHost(order, key(2))).map(spaceKey), [
    key(1),
    '@local',
    key(3),
    key(2),
  ])
})

test('large browser layouts round-trip without limiting the number of devices', () => {
  const peers = Array.from({ length: 1500 }, (_, i) => host(i))
  const saved = { density: 'compact', order: peers.map(spaceKey).reverse() }
  assert.deepEqual(
    arrangeHosts(peers, parseSpace(JSON.stringify(saved)).order).map(spaceKey),
    saved.order,
  )
})
