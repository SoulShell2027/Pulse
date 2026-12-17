import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { assemble, releaseTag } from './ci-release.mjs'
import { publish } from './publish-release.mjs'
import { checkUnsigned, packageNames } from './release-manifest.mjs'

const sha = '0123456789abcdef0123456789abcdef01234567'
const version = '8.2.0'
const rc = version + '-rc.2'

test('Only exact release and RC tags qualify, and they must match the workspace', () => {
  for (const v of [version, rc]) assert.equal(releaseTag('refs/tags/v' + v, v), 'v' + v)
  for (const ref of [
    'refs/heads/v8.2.0',
    'refs/tags/latest',
    'refs/tags/8.2.0',
    'refs/tags/v8.2',
    'refs/tags/v08.2.0',
    'refs/tags/v8.2.0-rc.0',
    'refs/tags/v8.2.0-rc.01',
    'refs/tags/v8.2.0+build',
  ])
    assert.equal(releaseTag(ref, version), '')
  assert.throws(() => releaseTag('refs/tags/v8.2.1', version))
  assert.throws(() => releaseTag('refs/tags/v' + rc, version))
  assert.throws(() => releaseTag('refs/tags/v' + version, rc))
})

function fixture(t, v) {
  const tmp = mkdtempSync(join(tmpdir(), 'pulse-ci-release-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const input = join(tmp, 'input')
  const out = join(tmp, 'out')
  const dir = (target) => join(input, 'pulse-' + target + '-' + sha)
  const names = packageNames(v)
  const groups = {
    'windows-x64': [0, 1],
    'darwin-arm64': [2, 6],
    'darwin-amd64': [3, 7],
    'linux-amd64': [4],
    'linux-arm64': [5],
  }
  for (const [target, indices] of Object.entries(groups)) {
    mkdirSync(dir(target), { recursive: true })
    for (const index of indices) {
      const name = names[index]
      const file = join(dir(target), name)
      const hash = createHash('sha256').update(name).digest('hex')
      writeFileSync(file, name)
      writeFileSync(file + '.sha256', hash + '  ' + name + '\n')
    }
  }
  return { input, out, names, dir }
}

for (const v of [version, rc]) {
  test('Five native jobs produce exactly 18 verified release assets for ' + v, (t) => {
    const { input, out, names } = fixture(t, v)
    assemble(input, out, v, sha)
    const expected = names.flatMap((name) => [name, name + '.sha256'])
    expected.push('SHA256SUMS.txt', 'pulse-release.json')
    assert.deepEqual(readdirSync(out).sort(), expected.sort())
    checkUnsigned(out, v, readFileSync(join(out, 'pulse-release.json')))
    for (const name of names) assert.equal(readFileSync(join(out, name), 'utf8'), name)
  })
}

for (const [issue, change] of [
  ['missing package', (file) => rmSync(file)],
  ['missing checksum', (file) => rmSync(file + '.sha256')],
  ['extra file', (file) => writeFileSync(file + '.log', 'private')],
  ['duplicate package across jobs', (file, duplicate) => copyFileSync(file, duplicate)],
  ['checksum mismatch', (file) => writeFileSync(file, 'changed')],
]) {
  test('Reject ' + issue, (t) => {
    const { input, out, names, dir } = fixture(t, version)
    change(join(dir('windows-x64'), names[0]), join(dir('linux-arm64'), names[0]))
    assert.throws(() => assemble(input, out, version, sha))
  })
}

function publisher(t, v = version) {
  const { input, out } = fixture(t, v)
  assemble(input, out, v, sha)
  const ref = 'refs/tags/v' + v
  const state = { commit: sha, writes: 0 }
  const api = async (path, method = 'GET', body) => {
    if (method !== 'GET') state.writes++
    if (path === '/commits/' + encodeURIComponent(ref)) return { sha: state.commit }
    if (path === '/releases?per_page=100&page=1')
      return Array.from({ length: 100 }, (_, i) => ({ tag_name: 'v9.0.' + i }))
    if (path === '/releases?per_page=100&page=2') return state.release ? [state.release] : []
    if (path === '/releases' && method === 'POST') {
      assert(!state.release && body.draft)
      state.release = {
        ...body,
        id: 42,
        html_url: 'https://example.org/release',
        author: { login: 'github-actions[bot]' },
        assets: [],
      }
      return state.release
    }
    const r = state.release
    if (path.startsWith('/releases/42/assets?name=') && method === 'POST') {
      assert(r.draft)
      if (r.assets.length === state.stopAt) throw Error('Interrupted upload')
      const name = path.split('=')[1]
      const digest =
        'sha256:' +
        createHash('sha256')
          .update(await body.bytes())
          .digest('hex')
      const asset = { name, size: body.size, digest, state: 'uploaded' }
      r.assets.push(asset)
      return asset
    }
    assert.equal(path, '/releases/42')
    if (method === 'PATCH') {
      assert.equal(new Set(r.assets.map((a) => a.name)).size, 18)
      Object.assign(r, body)
    }
    return r
  }
  state.run = () => publish(out, v, { repo: 'example/Pulse', ref, sha }, api)
  return state
}

for (const v of [version, rc]) {
  test('Publish verified assets once, with correct release channel for ' + v, async (t) => {
    const state = publisher(t, v)
    state.stopAt = 4
    await assert.rejects(state.run(), /Interrupted upload/)
    assert(state.release.draft)
    state.stopAt = undefined
    await state.run()
    const r = state.release
    assert.equal(r.draft, false)
    assert.equal(r.tag_name, 'v' + v)
    assert.equal(r.prerelease, v === rc)
    assert.equal(r.make_latest, v === rc ? 'false' : 'legacy')
    assert.equal(r.assets.length, 18)
    for (const name of packageNames(v)) assert(r.body.includes('/download/v' + v + '/' + name))
    const writes = state.writes
    await state.run()
    assert.equal(state.writes, writes)
  })
}

test('A moved tag, conflicting asset or unrelated draft stops publication', async (t) => {
  const state = publisher(t)
  state.commit = '0'.repeat(40)
  await assert.rejects(state.run(), /tag moved/)
  assert.equal(state.writes, 0)
  state.commit = sha
  state.stopAt = 1
  await assert.rejects(state.run(), /Interrupted upload/)
  const writes = state.writes
  state.stopAt = undefined
  state.release.assets[0].digest = 'wrong'
  await assert.rejects(state.run())
  state.release.author.login = 'someone-else'
  await assert.rejects(state.run(), /Unrelated release draft/)
  assert.equal(state.writes, writes)
  assert(state.release.draft)
})
