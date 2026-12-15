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
