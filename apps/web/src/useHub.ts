import { useEffect, useState } from 'react'
import type { HostRow } from './fleet'
import type { Series } from './model'
import type { AppSample } from './appCatalog'

export type HubTab = 'hosts' | 'apps' | 'history' | 'alerts'
type Trend = { live: { time: number; system: { drives?: { health?: string }[] } }; history: Series }
export type HubResult = {
  address: string
  kind: 'apps' | 'history'
  apps?: AppSample
  trend?: Trend
  error?: boolean
}

export function useHub(
  rows: HostRow[],
  tab: HubTab,
  revision: string,
  span: string,
  paused: boolean,
  selected: Record<string, number>,
) {
  // Key by the request plan, not by the live sample. A revoked grant or
  // changed group invalidates the prior page before another paint.
  const plan = JSON.stringify(
    rows.flatMap((row) => {
      const { local, peer } = row
      if (!row.online || tab === 'hosts') return []
      const requests = []
      const address = peer.address
      const url = (kind: string) =>
        local
          ? '/api/' + (kind === 'apps' ? 'apps' : 'snapshot') + '?'
          : '/api/fleet/' + kind + '?' + new URLSearchParams({ address, revision }) + '&'
      if ((tab === 'apps' || tab === 'alerts') && (local || peer.apps))
        requests.push({ address, kind: 'apps', url: local ? '/api/apps' : url('apps').slice(0, -1) })
      if ((tab === 'history' || tab === 'alerts') && (local || peer.history)) {
        const cards = peer.live?.gpus ?? []
        const gpu = cards.find((g) => g.index === selected[address])?.index ?? cards[0]?.index ?? 0
        requests.push({
          address,
          kind: 'history',
          url: url('history') + 'range=' + (tab === 'alerts' ? '1h' : span) + '&gpu=' + gpu,
        })
      }
      return requests
    }),
  )
  const [batch, setBatch] = useState<{ plan: string; results: HubResult[] }>()
  useEffect(() => {
    if (paused || plan === '[]') return
    const requests: (Pick<HubResult, 'kind' | 'address'> & { url: string })[] = JSON.parse(plan)
    let disposed = false,
      busy = false,
      timer = 0,
      initial = true
    const active = new Set<AbortController>()
    async function refresh() {
      if (disposed || busy || document.hidden) return
      window.clearTimeout(timer)
      busy = true
      const results: HubResult[] = []
      let next = 0
      async function worker() {
        while (!disposed && next < requests.length) {
          const { url, kind, address } = requests[next++]
          const controller = new AbortController()
          active.add(controller)
          const timeout = window.setTimeout(() => controller.abort(), 5500)
          try {
            const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
            if (!res.ok) throw Error()
            const report = await res.json()
            if (
              kind === 'apps'
                ? !Array.isArray(report?.listeners)
                : !report?.history?.stats || !Array.isArray(report?.history?.points)
            )
              throw Error()
            results.push(
              kind === 'apps' ? { address, kind, apps: report } : { address, kind, trend: report },
            )
          } catch {
            results.push({ address, kind, error: true })
          } finally {
            window.clearTimeout(timeout)
            active.delete(controller)
          }
          if (!disposed && initial && (results.length === 1 || results.length % 8 === 0))
            setBatch({ plan, results: results.slice() })
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, requests.length) }, worker))
      busy = false
      initial = false
      if (!disposed) {
        setBatch({ plan, results })
        timer = window.setTimeout(refresh, tab === 'history' ? 30000 : 12000)
      }
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      for (const c of active) c.abort()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [plan, tab, paused])
  return {
    results: batch?.plan === plan ? batch.results : [],
    expected: (JSON.parse(plan) as unknown[]).length,
  }
}
