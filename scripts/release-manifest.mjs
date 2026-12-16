// Offline only. The externally supplied key is never taken from the release.
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { releaseName } from './release.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const filename = 'pulse-release.json'
const domain = 'pulse-release-v1\n'
const maxMetadata = 16 * 1024
// Keep the publisher in sync with the installer in internal/update.
const maxPackage = 2 ** 31
class ReleaseError extends Error {}
function requireValid(condition, message) {
  if (!condition) throw new ReleaseError(message)
}

export function packageNames(version) {
  requireValid(
    typeof version === 'string' &&
      /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})(?:-rc\.[1-9]\d{0,8})?$/.test(version),
    'Invalid release version',
  )
  const prefix = 'Pulse-' + releaseName(version, 'organic') + '-'
  return [
    'windows-x64.zip',
    'windows-x64-enhanced.zip',
    'darwin-arm64.tar.gz',
    'darwin-amd64.tar.gz',
    'linux-amd64.tar.gz',
    'linux-arm64.tar.gz',
  ]
    .map((s) => prefix + s)
    .concat(['Apple-Silicon.dmg', 'Intel.dmg'].map((s) => 'Pulse-' + version + '-' + s))
}

// Refuse links and concurrent changes. Never buffer a whole package in memory.
function readRegular(path, limit = 0) {
  const before = lstatSync(path, { bigint: true })
  const valid = (s) =>
    s.isFile() &&
    s.nlink === 1n &&
    s.dev === before.dev &&
    s.ino === before.ino &&
    s.size === before.size &&
    s.mtimeNs === before.mtimeNs &&
    s.ctimeNs === before.ctimeNs
  requireValid(
    valid(before) && before.size > 0n && before.size <= BigInt(limit || maxPackage),
    'Expected a nonempty regular file of valid size',
  )
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const size = Number(before.size)
    const check = () =>
      requireValid(
        valid(fstatSync(fd, { bigint: true })) && valid(lstatSync(path, { bigint: true })),
        'A file changed during verification',
      )
    check()
    const buf = Buffer.alloc(limit ? size : Math.min(size, 1 << 20))
    const hash = limit ? null : createHash('sha256')
    let count = 0
    while (count < size) {
      const n = readSync(fd, buf, limit ? count : 0, Math.min(size - count, buf.length), null)
      requireValid(n > 0, 'Unexpected end of file')
      if (hash) hash.update(buf.subarray(0, n))
      count += n
    }
    check()
    return hash ? { size, sha256: hash.digest('hex') } : buf
  } finally {
    closeSync(fd)
  }
}

function manifestFor(version, artifacts) {
  const names = packageNames(version)
  requireValid(
    Array.isArray(artifacts) && artifacts.length === names.length,
    'Expected all eight Pulse packages',
  )
  return {
    schema: 1,
    product: 'Pulse',
    version,
    edition: 'organic',
    artifacts: names.map((name, i) => {
      const item = artifacts[i]
      requireValid(
        item?.name === name &&
          Number.isSafeInteger(item.size) &&
          item.size > 0 &&
          item.size <= maxPackage &&
          typeof item.sha256 === 'string' &&
          /^[0-9a-f]{64}$/.test(item.sha256),
        'Invalid package entry',
      )
      return { name, size: item.size, sha256: item.sha256 }
    }),
  }
}

function inventory(dir, version) {
  const names = packageNames(version)
  requireValid(lstatSync(dir).isDirectory(), 'Expected a release directory')
  const allowed = new Set([filename, 'SHA256SUMS.txt', ...names, ...names.map((n) => n + '.sha256')])
  const entries = new Set(readdirSync(dir))
  requireValid(
    [...entries].every((n) => allowed.has(n)) && names.every((n) => entries.has(n)),
    'Unexpected or missing file in release directory',
  )
  const sums = []
  const readLines = (name) =>
    readRegular(join(dir, name), maxMetadata)
      .toString('utf8')
      .replace(/\r?\n$/, '')
      .split(/\r?\n/)
      .sort()
  const artifacts = names.map((name) => {
    const item = { name, ...readRegular(join(dir, name)) }
    const line = item.sha256 + '  ' + name
    sums.push(line)
    if (entries.has(name + '.sha256')) {
      const lines = readLines(name + '.sha256')
      requireValid(lines.length === 1 && lines[0] === line, 'Package checksum mismatch')
    }
    return item
  })
  if (entries.has('SHA256SUMS.txt')) {
    const lines = readLines('SHA256SUMS.txt')
    requireValid(
      lines.length === sums.length && sums.sort().every((s, i) => s === lines[i]),
      'SHA256SUMS.txt mismatch',
    )
  }
  return manifestFor(version, artifacts)
}

function isEd25519(key, type) {
  return key?.type === type && key.asymmetricKeyType === 'ed25519'
}

function encode(manifest, signature) {
  return Buffer.from(
    JSON.stringify({ manifest, algorithm: signature ? 'Ed25519' : 'unsigned', signature }) + '\n',
  )
}

function message(manifest) {
  return Buffer.from(domain + JSON.stringify(manifest))
}

// Keys are KeyObjects here so tests can sign entirely in memory.
export function createRelease(dir, version, privateKey) {
  const manifest = inventory(dir, version)
  if (privateKey === undefined) return encode(manifest, '')
  requireValid(isEd25519(privateKey, 'private'), 'Expected an Ed25519 private key')
  return encode(manifest, sign(null, message(manifest), privateKey).toString('base64'))
}

function parseEnvelope(raw, version) {
  requireValid(Buffer.isBuffer(raw) && raw.length <= maxMetadata, 'Invalid manifest size')
  const envelope = JSON.parse(raw.toString('utf8'))
  const manifest = manifestFor(version, envelope?.manifest?.artifacts)
  const signature = envelope.signature
  requireValid(
    typeof signature === 'string' && raw.equals(encode(manifest, signature)),
    'Noncanonical or mismatched release manifest',
  )
  return { manifest, signature }
}

export function verifyRelease(dir, version, raw, publicKey) {
  const { manifest, signature } = parseEnvelope(raw, version)
  requireValid(isEd25519(publicKey, 'public'), 'A pinned Ed25519 public key is required')
  const bytes = Buffer.from(signature, 'base64')
  requireValid(
    bytes.length === 64 &&
      bytes.toString('base64') === signature &&
      verify(null, message(manifest), publicKey, bytes),
    'Invalid or missing Ed25519 signature',
  )
  verifyPackages(dir, manifest)
}

export function checkUnsigned(dir, version, raw) {
  const { manifest, signature } = parseEnvelope(raw, version)
  requireValid(!signature, 'Use verify with a pinned external public key for a signed release')
  verifyPackages(dir, manifest)
}

function verifyPackages(dir, manifest) {
  requireValid(
    JSON.stringify(inventory(dir, manifest.version)) === JSON.stringify(manifest),
    'Release package size or SHA-256 mismatch',
  )
}

function inside(dir, path) {
  const part = relative(dir, path)
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
}

function localPath(path) {
  return typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/.test(path)
}

function loadKey(path, dir, type) {
  // Keep errors independent of the configured path, PEM or provider diagnostics.
  try {
    if (!localPath(path)) throw Error()
    const real = realpathSync(path)
    if (!localPath(real) || inside(realpathSync(dir), real) || lstatSync(path).isSymbolicLink())
      throw Error()
    if (type === 'private') {
      if (inside(realpathSync(root), real)) throw Error()
      for (let p = dirname(real); p !== dirname(p); p = dirname(p)) {
        if (existsSync(join(p, '.git'))) throw Error()
      }
      if (process.platform !== 'win32' && (lstatSync(real).mode & 0o077) !== 0) throw Error()
    }
    const pem = readRegular(real, maxMetadata)
    try {
      const label = type === 'private' ? 'PRIVATE KEY' : 'PUBLIC KEY'
      if (pem.indexOf('-----BEGIN ' + label + '-----') !== 0 || pem.lastIndexOf('-----BEGIN') !== 0)
        throw Error()
      const key = type === 'private' ? createPrivateKey(pem) : createPublicKey(pem)
      if (!isEd25519(key, type)) throw Error()
      return key
    } finally {
      pem.fill(0)
    }
  } catch {
    throw new ReleaseError(
      'Expected an independent, readable Ed25519 ' + type + ' key file with safe permissions',
    )
  }
}

function publish(dir, version, raw, signed) {
  const destination = join(dir, filename)
  if (existsSync(destination)) {
    const old = readRegular(destination, maxMetadata)
    if (raw.equals(old)) return
    if (!signed)
      requireValid(
        !parseEnvelope(old, version).signature,
        'Refusing to replace a signed manifest with unsigned hashes',
      )
  }
  const temp = destination + '.' + randomBytes(12).toString('hex') + '.tmp'
  const fd = openSync(temp, 'wx', 0o644)
  try {
    try {
      writeFileSync(fd, raw)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, destination)
  } catch (err) {
    unlinkSync(temp)
    throw err
  }
}

function main(args) {
  const [mode, target] = args
  requireValid(
    ['create', 'check', 'verify'].includes(mode) && args.length <= 2,
    'Usage: node scripts/release-manifest.mjs create|check|verify [directory]',
  )
  const { version, edition } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  requireValid(edition === 'organic', 'Expected the organic edition')
  packageNames(version)
  const dir = target ? resolve(target) : join(root, 'dist', 'v' + version)
  requireValid(localPath(dir), 'Expected a local release directory')
  const privateFile = process.env.PULSE_RELEASE_PRIVATE_KEY_FILE
  const publicFile = process.env.PULSE_RELEASE_PUBLIC_KEY_FILE
  if (mode === 'create') {
    const key = privateFile === undefined ? undefined : loadKey(privateFile, dir, 'private')
    const raw = createRelease(dir, version, key)
    if (key && publicFile !== undefined)
      verifyRelease(dir, version, raw, loadKey(publicFile, dir, 'public'))
    publish(dir, version, raw, !!key)
    console.log(
      filename +
        ' · ' +
        version +
        (key ? ' · Ed25519 signed' : ' · UNSIGNED · integrity only · updates disabled'),
    )
    return
  }
  const raw = readRegular(join(dir, filename), maxMetadata)
  if (mode === 'verify') {
    verifyRelease(dir, version, raw, loadKey(publicFile, dir, 'public'))
    console.log('Ed25519 signature and all eight packages verified for ' + version)
  } else {
    checkUnsigned(dir, version, raw)
    console.log('UNSIGNED · all eight package hashes match · origin not verified · updates disabled')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(
      err instanceof ReleaseError
        ? err.message
        : 'Release operation failed. Check the directory and file contents.',
    )
    process.exitCode = 1
  }
}
