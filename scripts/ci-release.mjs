import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import pkg from '../package.json' with { type: 'json' }
import { checkUnsigned, createRelease, packageNames } from './release-manifest.mjs'

export function releaseTag(ref, version) {
  const prefix = 'refs/tags/v'
  if (!ref.startsWith(prefix)) return ''
  const candidate = ref.slice(prefix.length)
  try {
    packageNames(candidate)
  } catch {
    return '' // An unrelated tag, not a Pulse version.
  }
  assert.equal(candidate, version, 'Tag does not match package.json')
  return 'v' + version
}

export function assemble(input, out, version, sha) {
  const [standard, enhanced, apple, intel, linux, arm, appleDmg, intelDmg] = packageNames(version)
  const targets = {
    'windows-x64': [standard, enhanced],
    'darwin-arm64': [apple, appleDmg],
    'darwin-amd64': [intel, intelDmg],
    'linux-amd64': [linux],
    'linux-arm64': [arm],
  }
  const folder = (target) => `pulse-${target}-${sha}`
  assert.deepEqual(readdirSync(input).sort(), Object.keys(targets).map(folder).sort())
  mkdirSync(out)
  for (const [target, packages] of Object.entries(targets)) {
    const dir = join(input, folder(target))
    const files = packages.flatMap((n) => [n, n + '.sha256'])
    assert.deepEqual(readdirSync(dir).sort(), files.sort(), 'Unexpected files for ' + target)
    for (const name of files) renameSync(join(dir, name), join(out, name))
  }

  // Rehash the actual packages and verify each platform's sidecars before combining them.
  const raw = createRelease(out, version)
  const { artifacts } = JSON.parse(raw).manifest
  const sums = artifacts.map(({ name, sha256 }) => sha256 + '  ' + name).sort()
  writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('\n') + '\n')
  writeFileSync(join(out, 'pulse-release.json'), raw)
  checkUnsigned(out, version, raw)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REF, GITHUB_SHA, RUNNER_TEMP, GITHUB_OUTPUT } = process.env
  assert.equal(pkg.edition, 'organic')
  const tag = releaseTag(GITHUB_REF, pkg.version)
  assemble(join(RUNNER_TEMP, 'native'), join(RUNNER_TEMP, 'release'), pkg.version, GITHUB_SHA)
  console.log('Verified 8 packages and 10 integrity files for', pkg.version)
  if (tag) appendFileSync(GITHUB_OUTPUT, 'tag=' + tag + '\n')
}
