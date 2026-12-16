import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addressFor,
  appResults,
  appSearch,
  attentionFor,
  defaults,
  groupListeners,
  hostAppFor,
  moveFavorite,
  outcome,
  protocolFor,
  readSettings,
  responseStats,
  runtimeHint,
  resourceLeader,
  socket,
  toggleFavorite,
  verifyKey,
  webRank,
} from '../apps/web/src/appCatalog.ts'

// Synthetic bindings only. These tests never open a connection.
function row(overrides = {}) {
  return {
    pid: 201,
    started: 12000,
    process: 'demo.exe',
    product: 'Demo',
    port: 8080,
    scope: 'all',
    address: '0.0.0.0',
    target: '192.0.2.10',
    ...overrides,
  }
}
const card = (overrides) => groupListeners([row(overrides)])[0]

test('Identify runtimes from exact image names only, without guessing a hosted app', () => {
  assert.equal(runtimeHint('python3.13t.exe'), 'Python')
  assert.equal(runtimeHint('PYTHONW.EXE'), 'Python')
  assert.equal(runtimeHint('node.exe'), 'Node.js')
  assert.equal(runtimeHint('javaw'), 'Java')
  assert.equal(runtimeHint('custom-python.exe'), undefined)
  assert.equal(runtimeHint('notnode.exe'), undefined)
  assert.equal(runtimeHint(''), undefined)
})

test('Application response statistics include HTTP errors in latency but not failed connections', () => {
  assert.deepEqual(
    responseStats([{ code: 200, latencyMs: 0 }, { code: 502, latencyMs: 200 }, { latencyMs: 2200 }]),
    { passed: 1, received: 2, mean: 100, p95: 200 },
  )
  assert.equal(responseStats([{ latencyMs: 2200 }]).mean, undefined)
  assert.equal(
    responseStats(Array.from({ length: 20 }, (_, i) => ({ code: 200, latencyMs: 20 - i }))).p95,
    19,
  )
})

test('Low GPU activity opens measured process data and yields to actual check failures', () => {
  const entry = { ...card({ runtime: { residentSince: 100 } }), rank: -1, protocol: 'http' }
  const snapshot = { now: 60100, checks: {}, partial: false, stale: false }
  assert.equal(attentionFor(entry, snapshot).panel, 'process')
  assert.equal(attentionFor(entry, { ...snapshot, now: 60099 }), undefined)
  assert.equal(attentionFor(entry, { ...snapshot, partial: true }), undefined)
  assert.equal(attentionFor(entry, { ...snapshot, stale: true }), undefined)
  entry.rows.push(
    row({ app: { name: 'Example', protocol: 'http' }, runtime: { probe: { time: 60050, code: 503 } } }),
  )
  assert.equal(attentionFor(entry, snapshot).panel, 'activity')
})

test('cards group by process instance and port while retaining every binding', () => {
  const v4 = row()
  const v6 = row({ address: '::', target: '2001:db8::10' })
  const other = [
    row({ pid: 305 }),
    row({ started: 18000 }),
    row({ process: 'other.exe' }),
    row({ port: 9090 }),
  ]
  const rows = [v6, ...other, v4]
  const cards = groupListeners(rows)
  assert.equal(cards.length, 5)
  assert.deepEqual(cards[0].rows, [v4, v6])
  assert.deepEqual(
    cards.slice(1).map((c) => c.rows),
    other.map((r) => [r]),
  )
  assert.equal(rows[0], v6)
  assert.deepEqual(groupListeners([]), [])
})

test('the active browser binding comes first, unavailable targets come last', () => {
  const current = row({ address: '::1', scope: 'loopback', target: '::1', current: true })
  const all = row()
  const nic = row({ address: '192.0.2.12', target: '192.0.2.12', scope: 'interface' })
  const v6 = row({ address: '::', target: '2001:db8::12' })
  const missing = row({ address: '127.0.0.1', scope: 'loopback', target: undefined })
  const rows = [missing, v6, nic, current, all]
  const [group] = groupListeners(rows)
  assert.deepEqual(group.rows, [current, all, nic, v6, missing])
  assert.equal(group.key, groupListeners(rows.toReversed())[0].key)
  assert.equal(group.key, groupListeners([...rows, { ...nic }])[0].key)
})

test('a favorite survives a restart and target changes without retaining a live launch address', () => {
  const original = card({ check: 'one-time', ram: 128, cpu: 0 })
  const settings = toggleFavorite(defaults, original)
  assert.equal(defaults.favorites.length, 0)
  assert.deepEqual(settings.favorites, [
    { key: original.key, process: 'demo.exe', product: 'Demo', port: 8080 },
  ])
  const restored = readSettings(JSON.stringify(settings))
  const restart = card({
    process: 'DEMO.EXE',
    pid: 303,
    started: 30000,
    target: '192.0.2.12',
    product: 'Demo 2',
  })
  assert.equal(restored.favorites[0].key, restart.key)
  assert.equal(JSON.stringify(restored).includes(original.rows[0].target), false)
  assert.deepEqual(toggleFavorite(restored, restart).favorites, [])
})

test('reusing a port or binding a different interface does not claim a saved shortcut', () => {
  const pinned = card()
  const nic = card({ scope: 'interface', address: '192.0.2.10' })
  const otherNic = card({ scope: 'interface', address: '192.0.2.11', target: '192.0.2.11' })
  const changed = [card({ process: 'different.exe' }), card({ port: 8081 }), nic, otherNic]
  assert.equal(new Set([pinned, ...changed].map((g) => g.key)).size, 5)
  assert.notEqual(card({ process: '', pid: 401 }).key, card({ process: '', pid: 402 }).key)
})

test('different bindings of the same executable and port never share a favorite', () => {
  const addresses = ['127.0.0.1', '127.0.0.2', '::1', '0.0.0.0', '::']
  const bindings = addresses.map((address, i) =>
    row({ address, scope: i < 3 ? 'loopback' : 'all', target: undefined, pid: i + 201 }),
  )
  const groups = groupListeners(bindings)
  assert.equal(groups.length, addresses.length)
  assert.equal(new Set(groups.map((g) => g.key)).size, addresses.length)
  const dualStack = groupListeners([bindings[0], { ...bindings[2], pid: bindings[0].pid }])
  assert.equal(dualStack.length, 1)
  assert.notEqual(dualStack[0].key, groups[0].key)
  assert.notEqual(dualStack[0].key, groups[2].key)
})

test('a favorite for an unnamed process stays offline after PID reuse', () => {
  const original = card({ process: '', started: 8000 })
  const saved = toggleFavorite(defaults, original)
  const [replacement] = groupListeners([row({ process: '', started: 9000 })])
  assert.notEqual(saved.favorites[0].key, replacement.key)
  assert.equal(groupListeners([]).length, 0)
  const [returned] = groupListeners([row({ process: '', started: 8000 })])
  assert.equal(saved.favorites[0].key, returned.key)
})

test('two owners of the exact same binding cannot inherit a previously unambiguous shortcut', () => {
  const rows = [row(), row({ pid: 303, started: 13000 })]
  const keys = groupListeners(rows).map((g) => g.key)
  assert.equal(new Set(keys).size, 2)
  assert.ok(!keys.includes(card().key))
  assert.deepEqual(
    groupListeners(rows.toReversed()).map((g) => g.key),
    keys.toReversed(),
  )
})

test('favorites can move in both directions without mutating the saved order', () => {
  const [first, offline, last] = [8010, 8011, 8012].map((port) => card({ port }))
  const saved = [first, offline, last].reduce(toggleFavorite, defaults)
  const ports = (s) => s.favorites.map((f) => f.port)
  const moved = moveFavorite(saved, last.key, -1)
  assert.deepEqual(ports(saved), [8010, 8011, 8012])
  assert.deepEqual(ports(moved), [8010, 8012, 8011])
  assert.deepEqual(ports(moveFavorite(moved, last.key, 1)), ports(saved))
  assert.deepEqual(moveFavorite(saved, first.key, -1), saved)
  assert.deepEqual(moveFavorite(saved, last.key, 1), saved)
  assert.deepEqual(moveFavorite(saved, 'missing', 1), saved)
  assert.deepEqual(ports(toggleFavorite(saved, offline)), [8010, 8012])
})

test('saved preferences discard unsafe protocols, duplicate favorites and transient values', () => {
  for (const text of [null, '', '{', 'null', '{}', '[]']) assert.deepEqual(readSettings(text), defaults)
  const [favorite] = toggleFavorite(defaults, card()).favorites
  const saved = readSettings(
    JSON.stringify({
      favorites: [
        { ...favorite, target: '192.0.2.66', cpu: 99 },
        favorite,
        null,
        { ...favorite, key: 'bad', port: '80' },
        { ...favorite, key: 'zero', port: 0 },
        { ...favorite, key: 'overflow', port: 65536 },
      ],
      options: {
        [favorite.key]: {
          name: 'a'.repeat(100),
          icon: 'monitor',
          protocol: 'file',
          target: '192.0.2.66',
        },
        other: { protocol: 'https' },
      },
      mode: 'grid',
      order: 'constructor',
    }),
  )
  assert.deepEqual(saved.favorites, [favorite])
  assert.equal(saved.options[favorite.key].name.length, 48)
  assert.equal(saved.options[favorite.key].icon, 'monitor')
  assert.equal(saved.options[favorite.key].protocol, undefined)
  assert.equal(saved.options[favorite.key].target, undefined)
  assert.equal(saved.options.other.protocol, 'https')
  assert.equal(saved.mode, 'cards')
  assert.equal(saved.order, 'web')
})

test('valid sorting preferences and offline favorites survive a browser reload', () => {
  for (const order of ['web', 'title', 'port', 'cpu', 'ram']) {
    const saved = toggleFavorite({ ...defaults, mode: 'list', order }, card({ port: 65535 }))
    const loaded = readSettings(JSON.stringify(saved))
    assert.equal(loaded.mode, 'list')
    assert.equal(loaded.order, order)
    assert.deepEqual(loaded.favorites, saved.favorites)
  }
})

test('web and TLS port hints yield to an explicit scheme, except for the active dashboard', () => {
  const choose = (fields, protocol) => protocolFor(card(fields), { protocol })
  assert.deepEqual(choose({ port: 8080 }), { protocol: 'http', hint: true })
  assert.deepEqual(choose({ port: 8443 }), { protocol: 'https', hint: true })
  assert.deepEqual(choose({ port: 43123 }), { protocol: 'tcp', hint: false })
  assert.deepEqual(choose({ process: 'Pulse.exe', port: 9610 }), { protocol: 'http', hint: true })
  assert.deepEqual(choose({ port: 8080 }, 'tcp'), { protocol: 'tcp', hint: false })
  assert.deepEqual(choose({ port: 443 }, 'http'), { protocol: 'http', hint: false })
  assert.deepEqual(choose({ port: 43123 }, 'https'), { protocol: 'https', hint: false })
  assert.deepEqual(choose({ current: true }, 'https'), { protocol: 'http', hint: false })
})

test('a host rule on either binding names the whole entry, preserves shortcuts and never verifies it', () => {
  const app = { name: 'Image editor', protocol: 'https' }
  const v4 = row({ process: 'python.exe', port: 32084 })
  const v6 = { ...v4, target: '2001:db8::1', address: '::' }
  const [original] = groupListeners([v4, v6])
  const [configured] = groupListeners([{ ...v6, app }, v4])
  assert.deepEqual(hostAppFor(configured), app)
  assert.equal(configured.key, original.key)
  assert.equal(configured.rows[0].app, undefined)
  assert.deepEqual(protocolFor(configured, {}), { protocol: 'https', hint: false })
  assert.equal(outcome(v4, 'https', {}, 1000), '未验证')
  assert.equal(addressFor(v4, 'https', false), 'https://192.0.2.10:32084')
  assert.deepEqual(protocolFor(configured, { protocol: 'tcp' }), { protocol: 'tcp', hint: false })
  assert.deepEqual(protocolFor(configured, { protocol: 'http' }), { protocol: 'http', hint: false })
  assert.equal(toggleFavorite(defaults, configured).favorites[0].key, original.key)
  assert.equal(JSON.stringify(toggleFavorite(defaults, configured)).includes(app.name), false)
  assert.equal(protocolFor(original, {}).protocol, 'tcp')
  assert.equal(protocolFor(card({ app }), {}).protocol, 'https')
  const current = groupListeners([
    { ...v6, app },
    { ...v4, current: true },
  ])[0]
  assert.equal(hostAppFor(current), undefined)
  assert.deepEqual(protocolFor(current, { protocol: 'tcp' }), { protocol: 'http', hint: false })
})

test('ambiguous or malformed host metadata cannot enable launches', () => {
  const bare = row({ port: 32084 })
  const app = { name: 'Demo', protocol: 'http' }
  const v6 = { ...bare, address: '::', target: '2001:db8::1', app }
  for (const other of [
    { ...app, protocol: 'file' },
    { ...app, name: ' ' },
    { ...app, name: 123 },
    { ...app, protocol: 'https' },
    { ...app, name: 'Other' },
  ]) {
    const [group] = groupListeners([v6, { ...bare, app: other }])
    assert.equal(hostAppFor(group), undefined)
    assert.equal(protocolFor(group, {}).protocol, 'tcp')
  }
})

test('configured web entries precede port guesses without promoting TCP overrides', () => {
  const rank = (group, options = {}) => webRank({ ...group, ...protocolFor(group, options) })
  const rule = card({ port: 50041, app: { name: 'Editor', protocol: 'http' } })
  assert.ok(rank(rule) < rank(card({ port: 80 })))
  assert.ok(rank(rule, { protocol: 'tcp' }) > rank(card({ port: 80 })))
})

test('address queries match the binding or actual host and port, never the URL path or another host', () => {
  const query = (q, overrides = {}) => {
    const entry = card(overrides)
    return appSearch(q)({ ...entry, name: 'Library', protocol: 'http' }, entry.rows[0])
  }
  for (const q of [
    '192.0.2.10:8080',
    '192.0.2.10:8080/path?test#tab',
    'HTTP://192.0.2.10:8080/docs?id=abc#state',
    '0.0.0.0:8080',
    'https://192.0.2.10:8080/',
    'library',
    '8080',
    'demo.exe',
  ])
    assert.equal(query(q), true, q)
  for (const q of [
    '192.0.2.1:8080',
    '192.0.2.10:808',
    'http://192.0.2.11:8080/192.0.2.10:8080',
    'http://other.test:8080/?target=192.0.2.10:8080',
    'http://192.0.2.10/',
    'http://example.org@192.0.2.10:8080/',
    'https://192.0.2.10:70000/',
  ])
    assert.equal(query(q), false, q)
  assert.equal(query('https://192.0.2.10/path', { port: 443 }), true)
  assert.equal(query('http://[2001:db8::1]:8080/', { target: '2001:db8::1', address: '::' }), true)
  assert.equal(query('editor', { app: { name: 'Image Editor', protocol: 'https' } }), true)
})

test('verification belongs to one binding and scheme and expires at one minute', () => {
  const now = 100000
  const r = row({ check: 'first' })
  const checks = {
    [verifyKey(r, 'http')]: { time: now, code: 404 },
    [verifyKey(r, 'https')]: { time: now },
  }
  assert.equal(outcome(r, 'http', checks, now + 59999), '主机响应 · 404')
  assert.equal(outcome(r, 'http', checks, now + 60000), '未验证')
  assert.equal(outcome(r, 'https', checks, now), '主机未确认')
  assert.equal(outcome(row({ check: 'second' }), 'http', checks, now), '未验证')
  assert.equal(outcome(row(), 'http', checks, now), '未验证')
  assert.equal(outcome(row({ current: true }), 'http', {}, now), '当前连接 · 本浏览器')
})

test('host results expire and cannot verify a different protocol or override a manual check', () => {
  const probe = { time: 1000, code: 405, latencyMs: 12.3 }
  const r = row({
    check: 'test',
    app: { name: 'Work', protocol: 'http', monitor: 'head' },
    runtime: { probe },
  })
  assert.equal(outcome(r, 'http', {}, 2000), '主机 405 · 12 ms')
  assert.equal(outcome(r, 'http', {}, 61000), '未验证')
  assert.equal(outcome(r, 'https', {}, 2000), '未验证')
  assert.equal(
    outcome(r, 'http', { [verifyKey(r, 'http')]: { time: 1500, code: 200 } }, 2000),
    '主机响应 · 200',
  )
  delete probe.code
  assert.equal(outcome(r, 'http', {}, 2000), '主机未收到响应')
})

const observation = { now: 120000, checks: {}, stale: false, partial: false }
const entry = (...rows) => ({ ...card(), rows, rank: 0, protocol: 'http' })
const monitored = (probe, address = '0.0.0.0') =>
  row({
    address,
    app: { name: 'Renderer', protocol: 'http', monitor: 'metrics' },
    runtime: { id: 'binding', probe: { time: observation.now, ...probe } },
  })

test('only a complete, fresh inventory can flag an unmatched favorite', () => {
  assert.equal(attentionFor(entry(), observation).text, '本次未匹配到收藏入口')
  assert.equal(attentionFor(entry(), { ...observation, partial: true }), undefined)
  assert.equal(attentionFor(entry(), { ...observation, stale: true }), undefined)
  assert.equal(attentionFor({ ...entry(), rank: -1 }, observation), undefined)
})

test('attention distinguishes an actual failed check from missing or outdated data', () => {
  for (const listener of [
    row(),
    monitored({ time: 60000 }),
    monitored({ code: 405 }),
    monitored({ code: 200, work: { queued: 0 } }),
  ])
    assert.equal(attentionFor(entry(listener), observation), undefined)
  const r = monitored({ code: 503 })
  assert.equal(attentionFor(entry(r), observation).text, '主机收到 HTTP 503')
  assert.equal(attentionFor(entry(r), { ...observation, stale: true }), undefined)
  assert.equal(attentionFor({ ...entry(r), protocol: 'https' }, observation), undefined)
  const manual = { ...r, check: 'local' }
  const again = (code) =>
    attentionFor(entry(manual), {
      ...observation,
      checks: { [verifyKey(manual, 'http')]: { time: observation.now, code } },
    })
  assert.equal(again(200), undefined)
  assert.equal(again(502).panel, 'access')
  assert.equal(again().text, '主机未收到响应')
})

test('one affected binding per entry, prioritizing failed probes over queued work', () => {
  const queued = monitored({ code: 200, work: { queued: 2 } })
  const r = monitored({}, '::')
  assert.equal(attentionFor(entry(queued), observation).text, '2 项任务排队')
  for (const e of [entry(queued, r), entry(r, queued)]) {
    const signal = attentionFor(e, observation)
    assert.equal(signal.row, r)
    assert.equal(signal.panel, 'activity')
    assert.equal(signal.text, '主机未收到响应')
  }
})

test('resource leaders use measured tree values without adding shared bindings', () => {
  const shared = row({ treeCpu: 4, cpu: 3, runtime: { gpu: 60, vram: 0 } })
  const child = row({ treeCpu: 7, cpu: 1, runtime: { gpu: 33 } })
  const a = entry(shared, { ...shared, address: '::' })
  const b = entry(child)
  assert.equal(resourceLeader([a, b], 'cpu').entry, b)
  assert.equal(resourceLeader([a, b], 'gpu').entry, a)
  assert.equal(resourceLeader([a, b], 'vram').value, 0)
  assert.equal(resourceLeader([b], 'vram'), undefined)
})

test('format numeric launch targets including IPv6 and preserve raw TCP socket syntax', () => {
  const ipv6 = row({ target: '2001:db8::a', port: 443 })
  assert.equal(socket('::1', 80), '[::1]:80')
  assert.equal(addressFor(ipv6, 'https', false), 'https://[2001:db8::a]:443')
  assert.equal(addressFor(ipv6, 'tcp', true), '[2001:db8::a]:443')
  assert.equal(addressFor(row({ port: 80 }), 'http', false), 'http://192.0.2.10:80')
  assert.equal(addressFor(row({ target: undefined }), 'http', true), undefined)
})

test('remote viewers get no loopback launch target even when scope is inconsistent', () => {
  for (const target of ['127.0.0.1', '127.22.33.44', '::1']) {
    for (const scheme of ['http', 'https', 'tcp']) {
      assert.equal(addressFor(row({ target }), scheme, false), undefined)
    }
  }
  assert.equal(addressFor(row({ scope: 'loopback' }), 'http', false), undefined)
  assert.equal(addressFor(row({ scope: 'loopback', target: '::1' }), 'http', true), 'http://[::1]:8080')
  assert.equal(addressFor(row({ target: '127.0.0.1' }), 'http', true), 'http://127.0.0.1:8080')
})

test('invalid hosts, URL components, schemes and ports cannot produce addresses', () => {
  for (const target of [
    '',
    'localhost',
    'example.test',
    '192.0.2.10:80',
    'http://192.0.2.10',
    '192.0.2.10/path',
    '192.0.2.10?x',
    '192.0.2.10#x',
    'user@192.0.2.10',
    ' 192.0.2.10',
    '0.0.0.0',
    '::',
    '1.2.3',
    '256.0.0.1',
    '1234',
    '127.0.0.01',
    '[::1]',
    '::ffff:7f00:1',
    'fe80::1%2',
  ])
    assert.equal(addressFor(row({ target }), 'http', true), undefined, target)
  for (const port of [0, -1, 65536, 1.5, NaN, '8080'])
    assert.equal(addressFor(row({ port }), 'http', true), undefined)
  for (const scheme of ['', 'file', 'javascript', 'ftp'])
    assert.equal(addressFor(row(), scheme, true), undefined)
})

test('all matching services, favorites and individual bindings survive a large sorted inventory', () => {
  const entries = Array.from({ length: 1024 }, (_, i) => {
    const base = { port: 10000 + i, cpu: i / 20 }
    const [group] = groupListeners([row(base), row({ ...base, address: '::' })])
    return { ...group, name: 'Service ' + i, rank: -1, protocol: 'http', hint: false }
  })
  const favorites = entries.filter((_, i) => i % 4 === 0).reverse()
  favorites.forEach((e, i) => (e.rank = i))
  const snapshot = { now: 1000, checks: {}, stale: false, partial: false }
  const settings = { ...defaults, order: 'cpu' }
  const cards = appResults(entries, favorites, settings, 'any', '', snapshot)
  assert.deepEqual(
    cards.pinned.map((e) => e.key),
    favorites.map((e) => e.key),
  )
  assert.equal(cards.total, 768)
  assert.equal(cards.all.at(-1).port, 10001)
  assert.equal(new Set([...cards.pinned, ...cards.all].map((e) => e.key)).size, entries.length)
  const list = { ...settings, mode: 'list' }
  const rows = appResults(entries, favorites, list, 'any', '', snapshot)
  assert.equal(rows.total, 2048)
  assert.equal(rows.pinned.length, 0)
  assert.equal(rows.bindings.at(-1).e.key, entries[0].key)
  const starred = appResults(entries, favorites, list, 'stars', '', snapshot)
  assert.equal(starred.bindings.length, 512)
  const one = appResults(entries, favorites, list, 'web', '[::]:11023', snapshot)
  assert.equal(one.total, 1)
  assert.equal(one.bindings[0].r.address, '::')
  assert.equal(one.bindings[0].e.key, entries.at(-1).key)
})

test('an offline favorite can be inspected without inventing a live binding', () => {
  const saved = { ...card(), name: 'Saved', rank: 0, protocol: 'http', hint: false, rows: [] }
  const snapshot = { now: 1000, checks: {}, stale: false, partial: false }
  const cards = appResults([], [saved], defaults, 'stars', 'saved', snapshot)
  assert.deepEqual(cards.pinned, [saved])
  const list = { ...defaults, mode: 'list' }
  assert.equal(appResults([], [saved], list, 'stars', '', snapshot).total, 0)
  const alerts = appResults([], [saved], list, 'attention', '', snapshot)
  assert.equal(alerts.attentionCount, 1)
  assert.deepEqual(alerts.pinned, [saved])
  assert.equal(alerts.bindings.length, 0)
})
