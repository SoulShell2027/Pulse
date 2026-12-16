// This worker deliberately has no app shell or data store. A new deployment
// always serves its own HTML, API and content-hashed bundles as one release.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.mode !== 'navigate') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname !== '/') return
  // Preserve actual HTTP responses, including redirects and access denials.
  // Only a transport failure while opening the dashboard gets the safe page.
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(offline))
})

function offline() {
  return new Response(
    `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<title>连接中断 · Pulse</title>
<style>
  * { box-sizing:border-box }
  body { margin:0; min-height:100vh; min-height:100dvh; display:grid; place-items:center;
    padding:max(26px,env(safe-area-inset-top)) max(26px,env(safe-area-inset-right))
    max(26px,env(safe-area-inset-bottom)) max(26px,env(safe-area-inset-left));
    font:1rem/1.65 system-ui,sans-serif; color:#f3f7fb; --accent:#7af0dc; --muted:#bbc8d2;
    background:radial-gradient(ellipse 75% 64% at 50% 25%,#1f68654a,transparent),#101115 }
  main { max-width:24rem; text-align:center }
  svg { color:var(--accent) }
  h1 { margin:22px 0 12px; font-size:clamp(1.45rem,6vw,2rem); line-height:1.28 }
  p { margin:0 0 28px; color:var(--muted); text-wrap:balance }
  a { display:inline-block; padding:11px 28px; min-height:48px; border-radius:24px; text-decoration:none;
    color:#102423; font-weight:620; background:var(--accent); outline-offset:5px }
  @media(prefers-color-scheme:light){
    body { color:#161f29; --muted:#4b5e65; --accent:#006e60;
      background:radial-gradient(ellipse 75% 64% at 50% 25%,#ccece6,transparent),#f5f7f9 }
    a { color:white }
  }
</style>
</head>
<body>
<main>
  <svg viewBox="0 0 72 72" width="72" height="72" fill="none" stroke="currentColor" aria-hidden="true">
    <circle cx="36" cy="36" r="33" stroke-opacity=".28" />
    <path d="M13 39h10l8-21 10 36 7-24 4 9h7" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
  <h1>暂时连不上 Pulse</h1>
  <p>请检查网络和主机上的看板服务。离线时无法查看设备读数。</p>
  <a href="/">重新连接</a>
</main>
</body>
</html>`,
    {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    },
  )
}
