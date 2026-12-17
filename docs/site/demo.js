// Generated samples only. The page never connects to a local Pulse instance.
const profiles = [
  [3, 1.6, 35, 24],
  [68, 17.4, 62, 283],
  [97, 27.5, 78, 524],
]

export function demo(t) {
  const canvas = document.querySelector('canvas')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const freeze = document.querySelector('#freeze')
  const defs = [
    ['pulse', 'aqua', t('GPU 利用率', 'GPU load'), '%', 0, 100],
    ['memory', 'violet', t('显存占用', 'VRAM'), 'GiB', 1, 32],
    ['temp', 'orange', t('GPU 温度', 'Temperature'), '°C', 0, 90],
    ['power', 'green', t('实时功耗', 'Power'), 'W', 0, 600],
  ]
  const meters = defs.map(([icon, color, name, unit]) => {
    const el = document.createElement('div')
    el.className = 'meter'
    el.style.setProperty('--metric', 'var(--' + color + ')')
    el.innerHTML =
      '<span><svg aria-hidden="true"><use href="#' +
      icon +
      '"/></svg>' +
      name +
      '</span>' +
      '<strong><bdi></bdi><small>' +
      unit +
      '</small></strong>' +
      '<svg class="spark" aria-hidden="true" viewBox="0 0 150 28" preserveAspectRatio="none"><path/><circle r="2.5" fill="currentColor" stroke="none" cx="150"/></svg>'
    document.getElementById('meters').append(el)
    return el
  })
  let engine
  let profile = 1,
    step = 0,
    view = 'life',
    paused = reduced.matches,
    inView = false,
    watching = false,
    timer
  const history = []
  function sample() {
    // Fixed variations keep the model, numbers and spark lines on the same clock.
    step++
    const wave = Math.sin(step * 0.7) + Math.cos(step * 0.31) + Math.sin(step * 2.4)
    const [load, memory, temp, watts] = profiles[profile]
    const next = [
      Math.round(load + wave * [0.8, 6, 1][profile]),
      memory + Math.sin(step * 0.52) * [0.1, 1.2, 0.8][profile] + wave * 0.15,
      Math.round(temp + Math.sin(step * 0.25) * 3 + wave * 0.5),
      Math.round(watts + wave * [2, 26, 13][profile]),
    ]
    history.push(next)
    if (history.length > 36) history.shift()
  }
  for (let i = 0; i < 36; i++) sample()
  const stopped = () => paused || watching || document.hidden || !inView
  function update() {
    const latest = history.at(-1)
    meters.forEach((el, i) => {
      el.querySelector('bdi').textContent = latest[i].toFixed(defs[i][4])
      const max = defs[i][5]
      const low = Math.min(...history.map((row) => row[i]))
      const high = Math.max(...history.map((row) => row[i]))
      const span = Math.max(max * 0.18, high - low)
      const y = (value) => 14 - ((value - (high + low) / 2) / span) * 22
      const path = history.map(
        (row, j) =>
          (j ? 'L' : 'M') + ((j * 150) / (history.length - 1)).toFixed(1) + ' ' + y(row[i]).toFixed(1),
      )
      el.querySelector('path').setAttribute('d', path.join(' '))
      el.querySelector('circle').setAttribute('cy', y(latest[i]))
    })
    const signal = {
      view,
      flow: view === 'life',
      load: latest[0] / 100,
      heat: Math.max(0, (latest[2] - 70) / 16),
      fan: profile === 0 ? 0 : latest[0] / 100,
      frozen: stopped(),
    }
    engine?.update(signal)
    return signal
  }
  function refresh() {
    clearInterval(timer)
    document.body.classList.toggle('running', !stopped())
    if (!stopped())
      timer = setInterval(() => {
        sample()
        update()
      }, 2000)
    const label = paused ? t('继续演示', 'Resume demo') : t('暂停演示', 'Pause demo')
    freeze.title = label
    freeze.setAttribute('aria-label', label)
    freeze.querySelector('use').setAttribute('href', paused ? '#play' : '#pause')
    update()
  }
  freeze.onclick = () => {
    paused = !paused
    refresh()
  }
  document.querySelector('#reset').onclick = () => engine?.reset()
  for (const button of document.querySelectorAll('[data-load], [data-view]')) {
    button.onclick = () => {
      for (const b of button.parentElement.children) b.setAttribute('aria-pressed', String(b === button))
      if (button.dataset.view) view = button.dataset.view
      else {
        profile = Number(button.dataset.load)
        sample()
      }
      refresh()
    }
  }
  document.addEventListener('visibilitychange', refresh)
  reduced.addEventListener('change', () => {
    paused = reduced.matches
    refresh()
  })
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting
    refresh()
  }).observe(document.getElementById('demo'))
  function fallback() {
    canvas.hidden = true
    document.getElementById('static-preview').hidden = false
    document.querySelector('.fallback').hidden = false
    document.querySelector('.under-model').hidden = true
    engine?.dispose()
    engine = undefined
  }
  refresh()
  import('../../apps/web/src/scene/engine.ts')
    .then(({ mountScene }) => {
      engine = mountScene(canvas, update(), fallback)
      if (!engine) return
      canvas.hidden = false
      document.querySelector('.fallback').hidden = true
      document.querySelector('.under-model').hidden = false
    })
    .catch(fallback)
  return (active) => {
    watching = active
    refresh()
  }
}
