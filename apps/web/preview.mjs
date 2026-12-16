// Retain only the hardware descriptors and readings needed by the local scenes.
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
const { live, history } = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))
const { system: sys, gpus } = live
const readings = (values, keys) =>
  Object.fromEntries(keys.filter((k) => Number.isFinite(values[k])).map((k) => [k, values[k]]))
const sysKeys = [
  'cpu',
  'cpuTemp',
  'ram',
  'read',
  'write',
  'rx',
  'tx',
  'cpuPower',
  'anePower',
  'pCores',
  'eCores',
  'pLoad',
  'eLoad',
]
const gpuKeys = ['gpu', 'temp', 'fanRPM', 'fan', 'gpuCores', 'vram', 'power']
// Omit free-form VM/DMI strings. A guest's product name may be user-defined.
const model = /^(?:Mac(?:mini|Studio|Book(?:Air|Pro)?)?\d+,\d+|WSL 2)$/i.test(sys.model)
  ? sys.model
  : undefined
const data = {
  live: {
    time: live.time,
    counters: false,
    processes: [],
    system: {
      name: 'Pulse ' + version,
      ip: '',
      platform: sys.platform,
      model,
      architecture: sys.architecture,
      chassis: sys.chassis,
      container: sys.container,
      unifiedMemory: sys.unifiedMemory,
      capabilities: { ane: sys.capabilities?.ane },
      cpu: sys.cpu,
      board: { product: sys.board?.product },
      total: sys.total,
      threads: sys.threads,
      uptime: 0,
      disks: [],
      modules: sys.modules?.map(({ capacity }) => ({ capacity })),
      drives: sys.drives?.map((_, id) => ({ id, name: '', values: {} })),
      sensors: sys.sensors
        ?.filter(
          (s) =>
            s.unit === 'RPM' &&
            s.id?.startsWith('/lpc/') &&
            s.value > 0 &&
            !s.rawOnly &&
            s.confidence !== 'suspect',
        )
        .map(({ value }) => ({ name: 'Fan', unit: 'RPM', value })),
      values: readings(sys.values, sysKeys),
    },
    gpus: gpus.map((gpu) => ({
      name: gpu.name,
      index: gpu.index,
      unified: gpu.unified,
      driver: '',
      total: gpu.total,
      maxClock: 0,
      limit: 0,
      values: readings(gpu.values, gpuKeys),
    })),
  },
  history: {
    points: history.points
      .slice(-16)
      .map(({ t, v }) => ({ t, v: readings(v, [...sysKeys, ...gpuKeys]) })),
    start: history.start,
    step: history.step,
    sourceStep: history.sourceStep,
    stats: {},
  },
  persistent: false,
}
const { output } = await build({
  configFile: false,
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  define: { __PREVIEW__: JSON.stringify(data) },
  build: {
    write: false,
    cssCodeSplit: false,
    target: 'es2022',
    modulePreload: false,
    rollupOptions: {
      input: fileURLToPath(new URL('./src/preview.tsx', import.meta.url)),
      output: { inlineDynamicImports: true, format: 'iife' },
    },
  },
})
const css = output.find((o) => o.type === 'asset' && o.fileName.endsWith('.css')).source
const js = output.find((o) => o.type === 'chunk').code
const dest = new URL('../../dist/', import.meta.url)
mkdirSync(dest, { recursive: true })
const file = new URL('Pulse-' + version + '-preview.html', dest)
writeFileSync(
  file,
  `<!doctype html><html lang="zh-CN" data-theme="dark"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'">
<title>Pulse ${version} · 整机外观预览</title><style>${css}</style>
<div id="root"></div><script>${js.replace(/<\/script/gi, '<\\/script')}</script></html>`,
)
console.log(fileURLToPath(file))
