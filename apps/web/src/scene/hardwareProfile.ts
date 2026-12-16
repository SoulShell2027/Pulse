import { macFamily } from '../hostNames.ts'
import type { GPU, Sensor, Sys } from '../model'

const positive = (n?: number) => (n != null && Number.isFinite(n) && n > 0 ? n : undefined)
const rpm = (n?: number) => (n != null && Number.isFinite(n) && n >= 0 ? n : undefined)
const text = (s?: string) => {
  const label = s?.trim()
  return label &&
    !/^(unknown|none|n\/a|not specified|default string|system product name|to be filled by o\.?e\.?m\.?)$/i.test(
      label,
    )
    ? label
    : undefined
}

export type CoolingChannel = {
  role: 'cpu' | 'chassis' | 'pump' | 'unknown'
  label: string
  channel?: string
  confidence: 'confirmed' | 'inferred' | 'unknown'
  rpm: number
}

function coolingChannels(sensors: Sensor[] = []) {
  const seen = new Set<string>()
  const channels: CoolingChannel[] = []
  for (const s of sensors) {
    const reading = rpm(s.value)
    if (
      reading == null ||
      s.rawOnly ||
      s.confidence === 'suspect' ||
      s.unit.toUpperCase() !== 'RPM' ||
      /gpu|nvidia|radeon/i.test([s.id, s.name, s.device, s.label].join(' '))
    )
      continue
    const label = text(s.label) ?? text(s.name)
    if (!label || (s.id && seen.has(s.id))) continue
    if (s.id) seen.add(s.id)
    const role = /pump|泵/i.test(label)
      ? 'pump'
      : /cpu[\s_-]*(?:辅助)?(?:fan|风扇|opt)/i.test(label)
        ? 'cpu'
        : /(?:cha(?:ssis)?|sys(?:tem)?|case)[\s_-]*fan|机箱风扇/i.test(label)
          ? 'chassis'
          : 'unknown'
    channels.push({
      role,
      label,
      channel: text(s.channel),
      rpm: reading,
      confidence: role === 'unknown' ? 'unknown' : (s.confidence ?? 'unknown'),
    })
  }
  // A tachometer is evidence for a channel, never a physical fan count or
  // proof of liquid cooling. Keep inferred headers visibly distinct.
  const pumps = channels.filter((c) => c.role === 'pump' && c.confidence !== 'unknown')
  return {
    channels: channels.length ? channels : undefined,
    pump: pumps.length === 1 ? pumps[0] : undefined,
  }
}

function cardProfile(gpu: GPU, shared: boolean) {
  const unified = gpu.unified ?? shared
  const v = gpu.values
  const fans = gpu.fans?.filter((f) => rpm(f.rpm) != null && Number.isInteger(f.index) && f.index >= 0)
  const pcie = {
    generation: positive(v.pcieGen),
    lanes: positive(v.pcieWidth),
    maxGeneration: positive(v.pcieGenMax),
    maxLanes: positive(v.pcieWidthMax),
  }
  return {
    index: gpu.index,
    name: gpu.name,
    unified,
    totalGiB: unified ? undefined : positive(gpu.total),
    fans: fans?.length ? fans.map(({ index, rpm }) => ({ index, rpm })) : undefined,
    fanRPM: rpm(v.fanRPM),
    fanPercent: v.fan != null && v.fan >= 0 && v.fan <= 100 ? v.fan : undefined,
    pcie: Object.values(pcie).some((n) => n != null) ? pcie : undefined,
  }
}

// A projection for the local scene, not a reconstruction of unseen parts.
// No aliases, hostnames, IPs, device paths or raw sensor IDs escape this map.
export function hardwareProfile(sys: Sys, gpus: GPU[]) {
  const model = text(sys.model)
  const family = sys.platform === 'darwin' ? macFamily(model) : undefined
  const shared = !!sys.unifiedMemory
  const board = {
    manufacturer: text(sys.board?.manufacturer),
    product: text(sys.board?.product),
    chip: text(sys.board?.chip),
    profile: text(sys.board?.profile),
  }
  const modules = sys.modules
    ?.map((m) => ({
      slot: text(m.slot),
      model: text(m.model),
      type: text(m.type),
      formFactor: text(m.formFactor),
      capacityGiB: positive(m.capacity),
      speed: positive(m.speed),
      millivolts: positive(m.millivolts),
    }))
    .filter((m) => m.capacityGiB || m.model || m.slot)
  const drives = sys.drives?.map((d) => ({
    id: d.id,
    model: text(d.model),
    bus: text(d.bus),
    capacityGiB: positive(d.capacity),
  }))
  return {
    manufacturer: text(sys.manufacturer),
    model,
    family,
    chassis: sys.chassis,
    board: Object.values(board).some(Boolean) ? board : undefined,
    memory: {
      unified: shared || gpus.some((g) => g.unified),
      totalGiB: positive(sys.total),
      modules: modules?.length ? modules : undefined,
    },
    cooling: coolingChannels(sys.sensors),
    gpus: gpus.map((g) => cardProfile(g, shared)),
    drives: drives?.length ? drives : undefined,
  }
}
export type HardwareProfile = ReturnType<typeof hardwareProfile>
