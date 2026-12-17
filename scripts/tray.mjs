import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, run, version } from './common.mjs'
import { numericVersion } from './release.mjs'
import { icon } from './icon.mjs'
import { verifyWindowsIcon } from './windows-icons.mjs'

const src = join(root, 'apps', 'tray')
const work = join(root, 'output', 'tray-obj')

function compile(target, args) {
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  run(compiler, [
    '/nologo',
    '/noconfig',
    '/warnaserror+',
    '/platform:x64',
    '/optimize+',
    '/codepage:65001',
    '/reference:System.dll',
    '/reference:System.Core.dll',
    '/reference:System.Xml.dll',
    '/reference:System.Runtime.Serialization.dll',
    '/out:' + target,
    ...args,
    join(src, 'TrayData.cs'),
  ])
}

export function buildTray(dest, iconFile) {
  const file = numericVersion(version) + '.0'
  const attributes = join(work, 'Version.cs')
  mkdirSync(work, { recursive: true })
  mkdirSync(dest, { recursive: true })
  if (!iconFile) {
    iconFile = join(dest, 'Pulse.ico')
    icon(iconFile)
  }
  writeFileSync(
    attributes,
    [
      'using System.Reflection;',
      '[assembly: AssemblyTitle("Pulse Desktop Meter")]',
      '[assembly: AssemblyProduct("Pulse")]',
      '[assembly: AssemblyVersion("' + file + '")]',
      '[assembly: AssemblyFileVersion("' + file + '")]',
      '[assembly: AssemblyInformationalVersion("' + version + '")]',
    ].join('\n'),
  )
  const target = join(dest, 'PulseTray.exe')
  compile(target, [
    '/target:winexe',
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    '/win32manifest:' + join(src, 'PulseTray.manifest'),
    '/win32icon:' + iconFile,
    attributes,
    join(src, 'Program.cs'),
    join(src, 'MeterWindow.cs'),
  ])
  verifyWindowsIcon(target, readFileSync(iconFile))
  return target
}

// Compile the shipping UI, but only execute a console runner containing the
// projection and its test fixtures. This never launches the tray or a service.
export function testTray(dest) {
  const image = readFileSync(buildTray(dest))
  const pe = image.readUInt32LE(0x3c)
  if (
    image.readUInt32LE(pe) !== 0x4550 ||
    image.readUInt16LE(pe + 4) !== 0x8664 ||
    image.readUInt16LE(pe + 24 + 68) !== 2
  )
    throw new Error('Expected an x64 Windows GUI executable')
  const test = join(dest, 'PulseTray.Tests.exe')
  compile(test, ['/target:exe', join(src, 'TrayTests.cs')])
  run(test, [])
}
