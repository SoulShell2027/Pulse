import { useEffect, useState } from 'react'
import type { Data, Span } from './model'

export function useMonitor(span: Span, gpu: number, delay: number, paused: boolean) {
  const [frame, setFrame] = useState<{ data: Data; range: Span; id: number }>()
  const [error, setError] = useState(false)
  const [revision, setRev] = useState(0)
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (paused) return
    let dead = false,
      timer = 0,
      request: AbortController | undefined
    const pull = async () => {
      if (dead || request) return
      window.clearTimeout(timer)
      request = new AbortController()
      const limit = setTimeout(() => request?.abort(), 5200)
      try {
        const r = await fetch('/api/snapshot?range=' + span + '&gpu=' + gpu, {
          signal: request.signal,
          cache: 'no-store',
        })
        if (!r.ok) throw Error()
        const data: Data = await r.json()
        if (!data.live?.time || !data.history?.points) throw Error()
        if (!dead) {
          setFrame({ data, range: span, id: gpu })
          setError(false)
        }
      } catch {
        if (!dead) setError(true)
      } finally {
        clearTimeout(limit)
        request = undefined
        if (!dead) timer = window.setTimeout(pull, document.hidden ? Math.max(10000, delay) : delay)
      }
    }
    const wake = () => {
      if (!document.hidden) void pull()
    }
    void pull()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      dead = true
      request?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [paused, span, gpu, delay, revision])
  const at = frame?.data.live.time
  useEffect(() => {
    if (!at || paused) return
    setStale(false)
    const id = window.setTimeout(() => setStale(true), Math.max(16000, delay * 3))
    return () => clearTimeout(id)
  }, [at, paused, delay])
  return {
    data: frame?.data,
    displayedGPU: frame?.id,
    error: error || stale,
    loading: !frame || span !== frame.range || gpu !== frame.id,
    retry: () => setRev((n) => n + 1),
  }
}
