import type { GPU, Sys } from '../model'

export type Machine = 'mini' | 'studio' | 'notebook' | 'tower' | 'rack' | 'virtual' | 'generic'
export type SceneSpec = {
  kind: Machine | 'chip' | 'card'
  model: string
  cpu: string
  gpu?: string
  apple: boolean
  unified: boolean
  p: number
  e: number
  gpuCores?: number
  gpus: Pick<GPU, 'name' | 'index'>[]
  memoryGiB?: number
  virtual?: string
}
export type Activity = {
  cpu?: number
  p?: number
  e?: number
  gpu?: number
  anePower?: number
  memory?: number
  disk?: number
  network?: number
  gpus?: (number | undefined)[]
}

// Match complete identifiers. An SoC brand alone does not identify an enclosure.
export function macFamily(model = '') {
  const id = model.trim().replaceAll(' ', '')
  if (/^Macmini(?:\d+,\d+)?$|^Mac(?:14,(?:3|12)|16,1[01]|17,16|18,5)$/i.test(id)) return 'Mac mini'
  if (/^MacStudio(?:\d+,\d+)?$|^Mac(?:13,[12]|14,1[34]|15,14|16,9|17,1[45])$/i.test(id))
    return 'Mac Studio'
  if (/^MacBookAir(?:\d+,\d+)?$|^Mac(?:14,(?:2|15)|15,1[23]|16,1[23]|17,[34])$/i.test(id))
    return 'MacBook Air'
  if (
    /^MacBookPro(?:\d+,\d+)?$|^Mac(?:14,(?:[5679]|10)|15,(?:3|[6-9]|1[01])|16,[15678]|17,(?:2|[6-9]|1[0-3])|18,1)$/i.test(
      id,
    )
  )
    return 'MacBook Pro'
  if (/^MacBook(?:\d+,\d+)?$/i.test(id)) return 'MacBook'
}

export function machineFor(sys: Sys, count: number, unified = !!sys.unifiedMemory): Machine {
  const model = sys.model || ''
  if (sys.container || /\b(?:WSL\s*\d*|Docker|KVM|QEMU|VMware|VirtualBox|Virtual Machine)\b/i.test(model))
    return 'virtual'
  if (sys.platform === 'darwin') {
    const family = macFamily(model)
    return family === 'Mac mini'
      ? 'mini'
      : family === 'Mac Studio'
        ? 'studio'
        : family
          ? 'notebook'
          : 'generic'
  }
  if (unified) return 'generic'
  if (sys.platform === 'linux') {
    if (
      sys.chassis === 'server' ||
      /\b(?:poweredge|proliant|thinksystem|server|rackmount|rack server)\b/i.test(model)
    )
      return 'rack'
    if (sys.chassis === 'desktop' || /\b(?:workstation|thinkstation|tower|desktop)\b/i.test(model))
      return 'tower'
    return count > 1 ? 'rack' : 'generic'
  }
  return 'tower'
}

export function sceneSpec(sys: Sys, gpus: GPU[], gpu: GPU | undefined, whole: boolean): SceneSpec {
  const apple =
    sys.platform === 'darwin' &&
    (sys.unifiedMemory || sys.architecture === 'arm64' || /^Apple M\d/.test(sys.cpu))
  const unified = !!(sys.unifiedMemory || gpu?.unified || apple)
  const machine = machineFor(sys, gpus.length, unified)
  const discrete = gpu && !unified && sys.platform !== 'darwin' && machine !== 'virtual'
  return {
    kind: whole ? machine : discrete ? 'card' : 'chip',
    model: sys.model || '',
    cpu: sys.cpu,
    gpu: gpu?.name,
    gpuCores: gpu?.values.gpuCores,
    p: sys.values.pCores ?? sys.cores?.filter((c) => c.class === 'P').length ?? 0,
    e: sys.values.eCores ?? sys.cores?.filter((c) => c.class === 'E').length ?? 0,
    memoryGiB: sys.total > 0 ? sys.total : undefined,
    gpus: gpus.map(({ name, index }) => ({ name, index })),
    unified,
    apple,
    virtual: machine === 'virtual' ? sys.container || sys.model : undefined,
  }
}

function fraction(n?: number, total = 100) {
  return n == null || !Number.isFinite(n) || n < 0 || !(total > 0) ? undefined : Math.min(n / total, 1)
}
function transfer(a: number | undefined, b: number | undefined, scale: number) {
  if (a == null && b == null) return undefined
  return fraction(Math.log1p((a ?? 0) + (b ?? 0)), scale)
}

export function sceneActivity(sys: Sys, gpus: GPU[], gpu?: GPU): Activity {
  const v = sys.values
  return {
    cpu: fraction(v.cpu),
    p: fraction(v.pLoad),
    e: fraction(v.eLoad),
    gpu: fraction(gpu?.values.gpu),
    gpus: gpus.map((g) => fraction(g.values.gpu)),
    memory: fraction(v.ram, sys.total),
    anePower: v.anePower,
    disk: transfer(v.read, v.write, 7),
    network: transfer(v.rx, v.tx, 5),
  }
}

export function parts(spec: SceneSpec): [string, string][] {
  const list: [string, string][] = [['all', '全景']]
  if (spec.kind === 'chip') {
    list.push(['cpu', 'CPU'])
    if (spec.gpu) list.push(['gpu', 'GPU'])
    if (spec.apple) list.push(['ane', 'ANE'])
    list.push(['memory', spec.unified ? '统一内存' : '内存'])
  } else if (['mini', 'studio', 'notebook'].includes(spec.kind)) {
    list.push(['ports', '接口'], ['inside', '内部'], ['chip', '芯片'])
  } else if (['virtual', 'rack', 'generic'].includes(spec.kind)) {
    list.push(['cpu', '计算'])
    if (spec.gpus.length)
      list.push(['gpu', spec.kind === 'rack' && spec.gpus.length > 1 ? 'GPU 阵列' : 'GPU'])
    list.push(['memory', '内存'], ['io', 'I/O'])
  }
  return list
}
