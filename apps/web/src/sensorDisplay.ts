import type { Board, Sensor } from './model'

export const confidenceLabels = {
  confirmed: '已确认',
  inferred: '推测',
  unknown: '未识别',
  suspect: '疑似无效',
} as const

// Older hosts have no classification. Keep their live readings intact.
export function regularSensor(s: Sensor) {
  return !s.rawOnly && s.confidence !== 'unknown' && s.confidence !== 'suspect'
}

export function boardSensor(s: Sensor) {
  return !!(s.rawOnly || s.confidence || s.channel || /^\/(lpc|motherboard)\//i.test(s.id ?? ''))
}

export function boardTitle(board?: Board) {
  const manufacturer = board?.manufacturer?.replace(/^ASUSTeK Computer Inc\.?$/i, '华硕')
  return [manufacturer, board?.product].filter(Boolean).join(' ')
}

export function sensorCaption(s: Sensor, fallback: string) {
  return (s.confidence === 'inferred' ? '推测 · ' : '') + (s.label || fallback)
}

// Include the reported device and unit. A firmware path can be reused by a
// different component, and older WMI reports can omit the path altogether.
export function observationId(s: Sensor) {
  return JSON.stringify([s.id, s.device, s.name, s.unit])
}

export type SensorFrame = { t: number; values: Map<string, number> }

export function sampleSensors(frames: SensorFrame[], t: number, sensors: Sensor[]): SensorFrame[] {
  const last = frames.at(-1)
  if (last?.t === t) return frames
  const recent = last && t > last.t ? frames.filter((f) => t - f.t <= 300_000) : []
  const values = new Map<string, number>()
  for (const s of sensors)
    if (regularSensor(s) && Number.isFinite(s.value)) values.set(observationId(s), s.value)
  return [...recent, { t, values }]
}

export function sensorTrace(frames: SensorFrame[], key: string) {
  const points = frames.map(({ t, values }) => ({ t, y: values.get(key) }))
  const samples = points.filter((p): p is { t: number; y: number } => p.y != null)
  const peak = samples.reduce<(typeof samples)[number] | undefined>(
    (top, p) => (!top || p.y > top.y ? p : top),
    undefined,
  )
  return {
    points,
    count: samples.length,
    peak,
    min: samples.length ? Math.min(...samples.map((p) => p.y)) : undefined,
    avg: samples.length ? samples.reduce((sum, p) => sum + p.y, 0) / samples.length : undefined,
  }
}

export function suggestedSensors(sensors: Sensor[]) {
  const regular = sensors.filter((s) => regularSensor(s) && Number.isFinite(s.value))
  const temps = regular.filter((s) => s.unit === '°C')
  const choices = [
    temps.find((s) => /CPU Package|Tctl/i.test(s.name)),
    temps.find((s) => s.name === 'GPU Memory Junction') ??
      temps.find((s) => s.name === 'GPU Hot Spot') ??
      temps.find((s) => s.name === 'GPU Core'),
    temps.find((s) => s.channel === 'PCH_CHIP_TEMP' && s.confidence === 'confirmed') ??
      temps.find((s) => /DIMM|Composite Temperature/i.test(s.name)),
    regular.find((s) => s.unit === 'RPM' && s.value > 0),
  ].filter((s): s is Sensor => !!s)
  return [...new Set([...choices, ...regular])].slice(0, 4)
}
