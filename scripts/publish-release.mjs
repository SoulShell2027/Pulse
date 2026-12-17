import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { openAsBlob, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import pkg from '../package.json' with { type: 'json' }
import { releaseTag } from './ci-release.mjs'
import { checkUnsigned, packageNames } from './release-manifest.mjs'

function inventory(dir, version) {
  const names = packageNames(version).flatMap((name) => [name, name + '.sha256'])
  names.push('pulse-release.json', 'SHA256SUMS.txt')
  assert.deepEqual(readdirSync(dir).sort(), names.sort())
  const raw = readFileSync(join(dir, 'pulse-release.json'))
  checkUnsigned(dir, version, raw)
  const hashes = new Map(JSON.parse(raw).manifest.artifacts.map((a) => [a.name, a.sha256]))
  return names.map((name) => {
    const path = join(dir, name)
    const hash = hashes.get(name) ?? createHash('sha256').update(readFileSync(path)).digest('hex')
    return { name, path, size: statSync(path).size, digest: 'sha256:' + hash }
  })
}

function verifyAsset(file, asset) {
  assert.equal(asset?.name, file.name)
  assert.equal(asset.state, 'uploaded', file.name)
  assert.equal(asset.size, file.size, file.name)
  assert.equal(asset.digest, file.digest, file.name)
}

function notes(repo, tag) {
  const root = 'https://github.com/' + repo
  const docs = root + '/blob/' + tag + '/docs'
  const download = root + '/releases/download/' + tag + '/'
  const links = packageNames(tag.slice(1)).map((name) => download + name)
  return `## 选择下载包

| 平台 | 下载 |
| --- | --- |
| Windows x64 | [标准版](${links[0]}) · [增强版（含可选 PawnIO 安装材料）](${links[1]}) |
| macOS Apple 芯片 | [DMG](${links[6]}) · [命令行版](${links[2]}) |
| macOS Intel | [DMG](${links[7]}) · [命令行版](${links[3]}) |
| Linux | [x64](${links[4]}) · [ARM64](${links[5]}) |

请先阅读[安装与升级说明](${docs}/platforms.md)，并用 [SHA256SUMS.txt](${download}SHA256SUMS.txt) 校验下载包。发行清单未签名，不能用于自动更新。

> 普通启动默认向一个私有子网开放无密码的 HTTP 看板。请在可信网络中使用，或[从启动时限制为仅本机](${docs}/guide.md#网络访问)。`
}

async function github(repo, path, method = 'GET', data) {
  const upload = data instanceof Blob
  const host = upload ? 'uploads.github.com' : 'api.github.com'
  const response = await fetch(`https://${host}/repos/${repo}${path}`, {
    method,
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'Content-Type': upload ? 'application/octet-stream' : 'application/json',
    },
    body: upload ? data : JSON.stringify(data),
    redirect: 'error',
  })
  if (!response.ok) throw Error(`${method} ${path} failed with HTTP ${response.status}`)
  return response.json()
}

export async function publish(dir, version, { repo, ref, sha }, api = github.bind(null, repo)) {
  const tag = releaseTag(ref, version)
  assert(tag, 'Expected a version tag')
  const files = inventory(dir, version)
  const checkTag = async () => {
    const commit = await api('/commits/' + encodeURIComponent(ref))
    assert.equal(commit.sha, sha, 'Remote tag moved since this build started')
  }
  await checkTag()
  const prerelease = version.includes('-rc.')
  const marker = `<!-- pulse-ci ${sha} -->`
  const matches = []
  for (let page = 1; ; page++) {
    const releases = await api('/releases?per_page=100&page=' + page)
    for (const release of releases) {
      if (release.tag_name !== tag) continue
      if (!release.draft) {
        console.log('Already published, leaving unchanged:', tag)
        return
      }
      matches.push(release)
    }
    if (releases.length < 100) break
  }

  // Resume only our own draft for this exact commit. Never replace a mismatching asset.
  let [draft] = matches
  if (draft) {
    assert(
      matches.length === 1 &&
        draft.author.login === 'github-actions[bot]' &&
        draft.target_commitish === sha &&
        draft.body?.includes(marker),
      'Unrelated release draft',
    )
  } else {
    draft = await api('/releases', 'POST', {
      tag_name: tag,
      target_commitish: sha,
      name: 'Pulse ' + version,
      body: notes(repo, tag) + '\n\n' + marker,
      draft: true,
      prerelease,
      generate_release_notes: true,
    })
  }
  assert(draft.draft && draft.tag_name === tag)
  const path = '/releases/' + draft.id
  for (const file of files) {
    const existing = draft.assets.find((a) => a.name === file.name)
    const asset =
      existing ?? (await api(path + '/assets?name=' + file.name, 'POST', await openAsBlob(file.path)))
    verifyAsset(file, asset)
  }
  const ready = await api(path)
  assert(ready.draft && ready.tag_name === tag && ready.target_commitish === sha)
  assert.equal(ready.assets.length, files.length)
  for (const file of files)
    verifyAsset(
      file,
      ready.assets.find((a) => a.name === file.name),
    )
  await checkTag()
  const release = await api(path, 'PATCH', {
    draft: false,
    prerelease,
    make_latest: prerelease ? 'false' : 'legacy',
  })
  assert(!release.draft && release.tag_name === tag && release.prerelease === prerelease)
  console.log('Published', release.html_url)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  assert(env.GITHUB_TOKEN && env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_TYPE === 'tag')
  await publish(join(env.RUNNER_TEMP, 'release'), pkg.version, {
    repo: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
  })
}
