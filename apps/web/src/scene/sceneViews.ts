import type { Activity, SceneSpec } from './scenePlan'

export const viewModes = [
  ['physical', '实机', '查看外观示意'],
  ['xray', '透视', '展开内部结构示意'],
  ['life', '生命', '根据实测活动显示光流'],
] as const

export type SceneView = (typeof viewModes)[number][0]
export const viewPreference = 'pulse.scene.view.v1'

export function readView(raw: string | null) {
  return viewModes.find(([key]) => key === raw)?.[0] ?? 'life'
}

export function preferredView(): SceneView {
  try {
    return readView(localStorage.getItem(viewPreference))
  } catch {
    return 'life'
  }
}

// Only the current card should drive its own animation. A rack shows all boards.
// Keep absent and idle apart so the text never reports "light load" for missing data.
export function measuredLoad(kind: SceneSpec['kind'], activity: Activity) {
  const candidates =
    kind === 'card'
      ? [activity.gpu]
      : kind === 'rack'
        ? [activity.cpu, ...(activity.gpus ?? [])]
        : [activity.cpu, activity.gpu]
  let highest: number | undefined
  for (const value of candidates)
    if (value != null && Number.isFinite(value) && value >= 0)
      highest = Math.max(highest ?? 0, Math.min(1, value))
  return highest
}

export function hasFlow(kind: SceneSpec['kind'], view: SceneView, activity: Activity) {
  if (view !== 'life') return false
  if ((measuredLoad(kind, activity) ?? 0) > 0) return true
  const positive = (n?: number) => n != null && Number.isFinite(n) && n > 0
  if (kind === 'chip') return [activity.p, activity.e, activity.anePower].some(positive)
  if (kind === 'card') return false
  return [activity.disk, activity.network].some(positive)
}

// Inspecting an individual part always takes priority over the current overview.
export function openMac(view: SceneView, part?: string) {
  return part === 'inside' || part === 'chip' || (view === 'xray' && (!part || part === 'all'))
}

export function showCover(view: SceneView, part?: string) {
  return view === 'physical' && (!part || part === 'all')
}
