import type { GPU, Sys } from '../model'
import type { Enclosure } from './pcCase'

export const looks = [
  ['graphite', '深色侧透'],
  ['porcelain', '白色侧透'],
  ['frame', '开放架'],
] as const
export const preference = 'pulse-pc-enclosure'

export function preferredLook(): Enclosure {
  try {
    const saved = localStorage.getItem(preference)
    return looks.find(([value]) => value === saved)?.[0] ?? 'graphite'
  } catch {
    return 'graphite'
  }
}

// Channels on the mainboard are not necessarily labelled, and can include
// pump tachometers. Exclude recognized pumps from the illustrated case fans.
export function cooling(sys: Sys, gpu?: GPU) {
  const speeds =
    sys.sensors
      ?.filter(
        (s) =>
          s.unit.toUpperCase() === 'RPM' &&
          s.value > 0 &&
          !s.rawOnly &&
          s.confidence !== 'suspect' &&
          !/gpu|nvidia|radeon|pump|泵/i.test([s.id, s.device, s.name, s.label].join(' ')),
      )
      .map((s) => s.value) ?? []
  const rpm = gpu?.values.fanRPM ?? gpu?.fans?.[0]?.rpm
  const fan = rpm == null ? (gpu?.values.fan ?? 0) / 100 : rpm / 2400
  return {
    cpuTemp: sys.values.cpuTemp,
    caseFan: speeds.length ? Math.min(1, Math.min(...speeds) / 2000) : 0,
    fan: Math.min(1, Math.max(0, fan)),
  }
}
