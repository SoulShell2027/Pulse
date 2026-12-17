import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { inflateSync } from 'node:zlib'
import { connectDashboard, releaseEntry, trustedDashboard } from '../apps/web/src/pwa.ts'

const source = (path) => readFileSync(new URL('../apps/web/' + path, import.meta.url))
const worker = source('public/pulse-sw.js').toString()
const origin = 'https://pulse.test'

function harness(fetch) {
  const events = new Map()
  const lifecycle = []
  const self = {
    location: { origin },
    addEventListener: (name, fn) => events.set(name, fn),
    skipWaiting: async () => {
      lifecycle.push('now')
    },
    clients: {
      claim: async () => {
        lifecycle.push('claim')
      },
    },
  }
  runInNewContext(worker, { self, fetch, Response, URL })
  return {
    lifecycle,
    async fire(name) {
      let done
      events.get(name)({
        waitUntil(p) {
          done = p
        },
      })
      await done
    },
    request(path, mode = 'navigate', method = 'GET') {
      let result
      events.get('fetch')({
        request: { url: new URL(path, origin).href, mode, method },
        respondWith(p) {
          result = p
        },
      })
      return result
    },
  }
}

test('manifest and local icons launch a clean, standalone dashboard', () => {
  const page = source('index.html').toString()
  assert.match(page, /rel="manifest" href="\/manifest\.webmanifest"/)
  assert.match(page, /rel="apple-touch-icon"/)
  const manifest = JSON.parse(source('public/manifest.webmanifest').toString())
  assert.equal(manifest.display, 'standalone')
  for (const k of ['start_url', 'id', 'scope']) assert.equal(manifest[k], '/')
  for (const { url } of manifest.shortcuts) assert.match(url, /^\/#\w+$/)
  assert.deepEqual(
    manifest.icons.map((i) => [i.sizes, i.purpose]),
    [
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ],
  )
  for (const icon of [
    ...manifest.icons,
    { src: '/apple-touch-icon.png', sizes: '180x180', purpose: 'maskable' },
  ]) {
    assert.match(icon.src, /^\/[\w-]+\.png(?:\?v=[0-9a-f]+)?$/)
    const png = source('public' + new URL(icon.src, origin).pathname)
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    const size = parseInt(icon.sizes, 10)
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
    if (icon.purpose === 'maskable') {
      const chunks = []
      for (let p = 8; p < png.length; ) {
        const bytes = png.readUInt32BE(p)
        if (png.toString('ascii', p + 4, p + 8) === 'IDAT')
          chunks.push(png.subarray(p + 8, p + 8 + bytes))
        p += 12 + bytes
      }
      const pixels = inflateSync(Buffer.concat(chunks))
      assert.equal(pixels.length, size * (size * 4 + 1))
      for (let row = 0; row < pixels.length; row += size * 4 + 1) {
        // resvg encodes RGBA rows with the PNG Sub filter.
        assert.ok(pixels[row] === 0 || pixels[row] === 1)
        if (pixels[row] === 1) for (let j = 5; j <= size * 4; j++) pixels[row + j] += pixels[row + j - 4]
      }
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const offset = y * (size * 4 + 1) + 1 + 4 * x
          assert.equal(pixels[offset + 3], 255)
          if (pixels[offset] === 255)
            assert.ok(Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= size * 0.4)
        }
    }
  }
})

test('insecure LAN pages cannot register a worker', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.ok(trustedDashboard('http:', host, true))
  assert.ok(trustedDashboard('https:', 'local.test', true))
  for (const host of ['localhost.example', '192.168.0.49', 'localhost.unsafe', 'remote.example'])
    assert.equal(trustedDashboard('http:', host, true), false)
  assert.equal(trustedDashboard('http:', 'localhost', false), false)
  assert.equal(trustedDashboard('https:', 'local.test', false), false)
  assert.equal(trustedDashboard('file:', '', true), false)
})

test('activate immediately without storing or serving any API or asset requests', async () => {
  const h = harness(() => assert.fail('unexpected fetch'))
  await h.fire('install')
  await h.fire('activate')
  assert.deepEqual(h.lifecycle, ['now', 'claim'])
  assert.doesNotMatch(worker, /\bcaches\b|indexedDB|localStorage|sessionStorage/)
  for (const path of [
    '/api',
    '/api/',
    '/api/health',
    '/api/snapshot?range=5m',
    '/api/devices',
    '/api/apps/history',
    '/assets/index-old.js',
    '/manifest.webmanifest',
    '/pulse-sw.js',
    '/unrelated',
    'https://other.test/',
  ]) {
    assert.equal(h.request(path), undefined)
    assert.equal(h.request(path, 'same-origin'), undefined)
  }
  assert.equal(h.request('/', 'navigate', 'POST'), undefined)
  assert.equal(h.request('/', 'cors'), undefined)
})

test('each launch uses the current service release and preserves real HTTP errors', async () => {
  const responses = [
    new Response('A'),
    new Response('B'),
    new Response('forbidden', { status: 403 }),
    new Response('starting', { status: 503 }),
  ]
  let index = 0
  const h = harness(async (request, options) => {
    assert.equal(options.cache, 'no-store')
    assert.equal(request.url, origin + '/?range=1h')
    return responses[index++]
  })
  for (const expected of responses) assert.equal(await h.request('/?range=1h'), expected)
  assert.equal(index, responses.length)
})

test('only a failed root navigation gets the self-contained private-data-free reconnect page', async () => {
  const h = harness(async () => {
    throw Error('test secret')
  })
  const response = await h.request('/?private=profile#secret')
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/)
  const html = await response.text()
  assert.match(html, /href="\/">重新连接/)
  assert.doesNotMatch(html, /secret|profile|<script|src=|https?:|\/api|pulse\.test/)
})

test('foreground updates compare the live entry and notify once without a forced reload', async (t) => {
  assert.equal(
    releaseEntry('<script type="module" crossorigin src="/assets/index-Tl0_981.js"></script>'),
    '/assets/index-Tl0_981.js',
  )
  assert.equal(releaseEntry('<script src="https://other.test/assets/index.js"></script>'), undefined)
  assert.equal(releaseEntry('<script src="/src/main.tsx"></script>'), undefined)
  const browser = Object.assign(new EventTarget(), {
    isSecureContext: true,
    setTimeout,
    clearTimeout,
    setInterval: () => 42,
    clearInterval: (id) => assert.equal(id, 42),
  })
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    querySelector: () => ({ getAttribute: () => '/assets/original.js' }),
  })
  let registered = 0,
    updated = 0,
    notices = 0,
    loads = 0
  const status = []
  const serviceWorker = {
    ready: Promise.resolve(),
    register: async (path, options) => {
      registered++
      assert.equal(path, '/pulse-sw.js')
      assert.deepEqual(options, { scope: '/', updateViaCache: 'none' })
      return {
        update: async () => {
          updated++
        },
      }
    },
  }
  const fetch = async (path, options) => {
    assert.equal(path, '/')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'error')
    return new Response(
      '<script src="/assets/' + (++loads === 1 ? 'original' : 'new') + '.js"></script>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    )
  }
  let stop
  t.after(() => stop?.())
  for (const [k, v] of Object.entries({
    window: browser,
    document: doc,
    navigator: { serviceWorker },
    location: new URL(origin),
    fetch,
  })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, k)
    Object.defineProperty(globalThis, k, { value: v, configurable: true })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, k, prior)
      else delete globalThis[k]
    })
  }
  stop = connectDashboard(
    (s) => status.push(s),
    () => {
      notices++
    },
  )
  const turn = () => new Promise((resolve) => setImmediate(resolve))
  await turn()
  assert.deepEqual(status, ['available'])
  assert.equal(registered, 1)
  browser.dispatchEvent(new Event('online'))
  await turn()
  assert.equal(notices, 0)
  browser.dispatchEvent(new Event('online'))
  await turn()
  assert.equal(notices, 1)
  browser.dispatchEvent(new Event('online'))
  await turn()
  assert.equal(updated, 2)
  assert.equal(loads, 2)
})
