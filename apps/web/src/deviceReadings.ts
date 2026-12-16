import type { Drive } from './model'

// An OS disk number can be reused after a hot swap. Do not silently follow its replacement.
export function driveKey(d: Drive) {
  return JSON.stringify([d.id, d.name, d.model ?? ''])
}

export function hasNvmeReadings({ values: v, thermometers }: Drive) {
  return (
    !!thermometers?.length ||
    [
      v.spare,
      v.spareThreshold,
      v.readGiB,
      v.writeGiB,
      v.mediaErrors,
      v.criticalWarning,
      v.warningMinutes,
      v.criticalMinutes,
      v.powerCycles,
      v.unsafeShutdowns,
      v.busyMin,
      v.errorEntries,
    ].some((n) => n != null)
  )
}

export function driveWarnings({ values: v }: Drive) {
  const flags = v.criticalWarning ?? 0
  const warnings = ['备用空间不足', '温度越界', '可靠性下降', '只读状态', '易失性存储备份异常']
  const active = warnings.filter((_, i) => (flags & (1 << i)) !== 0)
  if (flags & ~31) active.push('其他控制器警告')
  if (v.mediaErrors) active.push('介质错误 ' + v.mediaErrors + ' 次')
  if (v.wear != null && v.wear >= 100) active.push('已达预计写入寿命')
  return active
}

// Counters use MiB/s for throughput and decimal Mb/s for negotiated link speed.
export function linkUsage(rate?: number, link?: number) {
  return rate == null || link == null || link <= 0 ? undefined : (rate * 8 * 1024 * 1024) / (10000 * link)
}
