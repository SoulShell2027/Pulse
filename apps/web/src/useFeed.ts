import { useEffect, useState } from 'react'

// Secondary views have their own cadences. A slow peer must never delay
// local telemetry, and a result from the old selection must not flash.
export function useFeed<T>(url: string, paused: boolean, interval = 8000) {
  const [last, set] = useState<{ url: string; data: T }>()
  const [failure, fail] = useState('')
  useEffect(() => {
    if (paused) return
    let disposed = false,
      timer = 0,
      controller: AbortController | undefined
    async function read() {
      if (disposed || document.hidden || controller) return
      window.clearTimeout(timer)
      controller = new AbortController()
      const timeout = window.setTimeout(() => controller?.abort(), 6000)
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) throw Error()
        const data: T = await res.json()
        if (!disposed) {
          set({ url, data })
          fail('')
        }
      } catch {
        if (!disposed) fail(url)
      } finally {
        window.clearTimeout(timeout)
        controller = undefined
        if (!disposed) timer = window.setTimeout(read, interval)
      }
    }
    void read()
    document.addEventListener('visibilitychange', read)
    window.addEventListener('online', read)
    return () => {
      disposed = true
      controller?.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('online', read)
    }
  }, [url, paused, interval])
  // A paused editor can commit the server response before polling resumes.
  function replace(data: T) {
    set({ url, data })
    fail('')
  }
  return { data: last?.url === url ? last.data : undefined, error: failure === url, replace }
}
