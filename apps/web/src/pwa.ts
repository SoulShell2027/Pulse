export function trustedDashboard(protocol: string, host: string, secure: boolean) {
  return (
    secure &&
    (protocol === 'https:' ||
      (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(host)))
  )
}

// Vite's entry changes when any installed release dependency changes.
// Match the root bundle only. Never execute or inject the downloaded markup.
export function releaseEntry(html: string) {
  return /<script\b[^>]*\bsrc=["'](\/assets\/[a-zA-Z0-9._-]+\.js)["']/i.exec(html)?.[1]
}

export type WorkerState = 'checking' | 'available' | 'unsupported' | 'restricted'

export function connectDashboard(report: (state: WorkerState) => void, notify: () => void) {
  if (!trustedDashboard(location.protocol, location.hostname, window.isSecureContext)) {
    report('restricted')
    return
  }
  // Skip the Vite development server and the standalone scene preview.
  const entry = document
    .querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')
    ?.getAttribute('src')
  if (!entry || !('serviceWorker' in navigator)) {
    report('unsupported')
    return
  }
  let alive = true,
    changed = false,
    last = 0
  let current: AbortController | undefined
  let registration: ServiceWorkerRegistration | undefined
  // A stable URL prevents a tab with old JS registering its own outdated worker.
  // No app version is ever pinned in the worker or in the dashboard URL.
  async function start() {
    try {
      registration = await navigator.serviceWorker.register('/pulse-sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      if (!alive) return
      await navigator.serviceWorker.ready
      if (alive) report('available')
    } catch {
      if (alive) report('unsupported')
    }
  }
  void start()
  async function check(force = false) {
    if (!alive || changed || document.hidden || current || (!force && Date.now() - last < 60000)) return
    last = Date.now()
    if (registration) void registration.update().catch(() => {})
    const controller = new AbortController()
    current = controller
    const timer = window.setTimeout(() => controller.abort(), 5000)
    try {
      const response = await fetch('/', {
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      })
      if (!response.ok || !response.headers.get('Content-Type')?.toLowerCase().startsWith('text/html'))
        return
      const next = releaseEntry(await response.text())
      if (alive && next && next !== entry) {
        changed = true
        // Avoid interrupting edits, playback and fullscreen inspection.
        notify()
      }
    } catch {
      /* The live feed handles temporary disconnections. */
    } finally {
      window.clearTimeout(timer)
      current = undefined
    }
  }
  const resume = () => void check()
  const online = () => void check(true)
  const returnToPage = (event: PageTransitionEvent) => {
    if (event.persisted) resume()
  }
  const interval = window.setInterval(resume, 5 * 60000)
  window.addEventListener('pageshow', returnToPage)
  window.addEventListener('online', online)
  document.addEventListener('visibilitychange', resume)
  return () => {
    alive = false
    current?.abort()
    window.clearInterval(interval)
    window.removeEventListener('pageshow', returnToPage)
    window.removeEventListener('online', online)
    document.removeEventListener('visibilitychange', resume)
  }
}
