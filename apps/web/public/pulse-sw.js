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
  <!-- pulse:offline --><svg aria-hidden="true" width="72" height="72" viewBox="0 0 100 100" fill="none"><defs><radialGradient id="body" cx=".30" cy=".035" r="1.02"><stop stop-color="#c1fff1"/><stop offset=".14" stop-color="#5ce8c9"/><stop offset=".39" stop-color="#1aad99"/><stop offset=".65" stop-color="#077572"/><stop offset=".86" stop-color="#103f4b"/><stop offset="1" stop-color="#158f87"/></radialGradient><radialGradient id="aura" cx=".5" cy=".48" r=".60"><stop offset=".61" stop-color="#0c6067" stop-opacity="0"/><stop offset=".89" stop-color="#06353b" stop-opacity=".34"/><stop offset=".976" stop-color="#32ad99" stop-opacity=".14"/><stop offset="1" stop-color="#8bf0d0" stop-opacity=".12"/></radialGradient><radialGradient id="reflex" cx=".765" cy="1.038" r=".364"><stop stop-color="#ffcb95"/><stop offset=".28" stop-color="#ffaa7c" stop-opacity=".72"/><stop offset=".68" stop-color="#d2866b" stop-opacity=".14"/><stop offset="1" stop-color="#d69c7b" stop-opacity="0"/></radialGradient><radialGradient id="soft" cx=".24" cy=".14" r=".60"><stop stop-color="#f5ffff" stop-opacity=".53"/><stop offset=".66" stop-color="#d9fff6" stop-opacity=".03"/><stop offset="1" stop-color="#9efff2" stop-opacity="0"/></radialGradient><linearGradient id="edge" x1=".22" y1=".02" x2=".82" y2=".96"><stop stop-color="#edfffe"/><stop offset=".33" stop-color="#70ffeb" stop-opacity=".2"/><stop offset=".73" stop-color="#7adccc" stop-opacity=".45"/><stop offset="1" stop-color="#ffcda1"/></linearGradient><filter id="shade" x="-.25" y="-.5" width="1.5" height="2"><feGaussianBlur stdDeviation="1.7"/></filter></defs><circle cx="50" cy="50" r="49.6" fill="url(#body)"/><circle cx="50" cy="50" r="49.6" fill="url(#aura)"/><circle cx="50" cy="50" r="49.6" fill="url(#reflex)"/><circle cx="50" cy="50" r="49.6" fill="url(#soft)"/><circle cx="50" cy="50" r="49.6" stroke="url(#edge)" stroke-width=".65"/><g transform="translate(50 50) scale(2.2) translate(-18 -18)"><g transform="translate(0 .85)" opacity=".48" filter="url(#shade)"><path d="M2 19H9L14 7L21 28L25 15L28 19H34" fill="none" stroke="#003238" stroke-width="2.91" stroke-linejoin="round" stroke-linecap="round"/></g><path d="M2 19H9L14 7L21 28L25 15L28 19H34" fill="none" stroke="#fff" stroke-width="2.63" stroke-linejoin="round" stroke-linecap="round"/></g></svg><!-- /pulse:offline -->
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
