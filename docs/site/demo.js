import mac from './studio-m4.webp'
import geforce from './studio-5090.webp'
import workstation from './studio-pro.webp'
import frames from './gpu-history.json'

// Five hours at two-minute intervals. Each row holds relative minutes and
// GPU utilization percentages for the Mac mini, RTX 5090 and RTX PRO 6000.
const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => document.querySelectorAll(selector)
const images = [mac, geforce, workstation]
const names = ['Mac mini · M4', 'RTX 5090', 'RTX PRO 6000']
// A separate snapshot includes available VRAM reported by the driver (GiB).
const cards = [
  { name: names[1], gpu: 6, free: 13.195 },
  { name: names[2], gpu: 0, free: 93.317 },
]

export function demo(t) {
  const reduce = matchMedia('(prefers-reduced-motion:reduce)')
  const freeze = $('#freeze')
  let art,
    paused = reduce.matches
  const sceneState = () => ({
    view: 'life',
    flow: true,
    load: 0.08,
    heat: 0,
    fan: 504 / 2400,
    frozen: paused || watching || document.hidden,
  })
  let watching = false
  function pauseScene(active) {
    watching = active
    art?.update(sceneState())
    if (active) stop()
    freeze.querySelector('use').setAttribute('href', paused ? '#play' : '#pause')
    freeze.title = paused ? t('继续动效', 'Resume animation') : t('暂停动效', 'Pause animation')
    freeze.setAttribute('aria-label', freeze.title)
  }
  freeze.onclick = () => {
    paused = !paused
    pauseScene(watching)
    if (paused) stop()
  }
  reduce.onchange = () => {
    paused = reduce.matches
    pauseScene(watching)
    if (paused) stop()
  }
  function standby() {
    art = undefined
    $('canvas').hidden = true
    $('.fallback').hidden = false
    freeze.disabled = true
  }
  import('../../apps/web/src/scene/engine.ts')
    .then(({ mountScene }) => {
      art = mountScene($('canvas'), sceneState(), standby)
      if (art) {
        $('canvas').hidden = false
        $('.fallback').hidden = true
      }
    })
    .catch(standby)
  pauseScene(false)
  const applied = [12, 24, 48, 96]
  function selectMemory(need) {
    for (const button of $('#capacity').children)
      button.setAttribute('aria-pressed', Number(button.dataset.size) === need)
    const matching = []
    $('#cards').replaceChildren()
    for (const info of cards) {
      const fits = info.free >= need
      const diff = Math.abs(info.free - need).toFixed(1)
      if (fits) matching.push(info.name)
      const row = document.createElement('div')
      row.className = 'entry' + (fits ? ' fits' : '')
      row.innerHTML =
        '<div class="partname"><b>' +
        info.name +
        '</b><small>' +
        t('GPU 利用率 ', 'GPU load ') +
        info.gpu +
        '%</small></div><div class="available"><strong>' +
        info.free.toFixed(1) +
        '</strong> GiB ' +
        t('可用', 'free') +
        '</div><div class="track"><i style="width:' +
        Math.min(100, (info.free / need) * 100) +
        '%"></i></div><span class="fit">' +
        (fits ? t('余量 ', 'Spare ') : t('还差 ', 'Short by ')) +
        diff +
        ' GiB</span>'
      $('#cards').append(row)
    }
    $('#choice').textContent =
      matching.length === 2
        ? t('两张卡都能满足显存要求。', 'Both cards have enough free VRAM.')
        : matching.length === 1
          ? t(
              '只有 ' + matching[0] + ' 达到显存要求。',
              'Only the ' + matching[0] + ' has enough free VRAM.',
            )
          : t('两张卡的可用显存都不够。', 'Neither card has enough free VRAM.')
  }
  for (const size of applied) {
    const b = document.createElement('button')
    b.dataset.size = size
    b.textContent = size + ' GiB'
    b.onclick = () => selectMemory(size)
    $('#capacity').append(b)
  }
  selectMemory(24)
  let selection = 0
  const caption = [
    t('GPU 利用率 99% · 已用统一内存 17.7 GiB', '99% GPU load · 17.7 GiB unified memory used'),
    t('GPU 利用率 8% · 已用显存 18.05 GiB', '8% GPU load · 18.05 GiB VRAM used'),
    t('GPU 利用率 0% · GPU 温度 27 °C', '0% GPU load · 27 °C GPU temperature'),
  ]
  function pick(i) {
    selection = i
    for (const [idx, b] of Array.from($('#shots').children).entries())
      b.setAttribute('aria-pressed', idx === i)
    $('#frame').src = images[i]
    $('#frame').alt = names[i] + ' · ' + caption[i]
    $('#snapnote').textContent = caption[i]
  }
  for (const [i, name] of names.entries()) {
    const b = document.createElement('button')
    b.textContent = name
    b.onclick = () => pick(i)
    $('#shots').append(b)
  }
  pick(0)
  $('#zoom').onclick = () => {
    const d = $('#enlarge')
    $('#enlarge img').src = images[selection]
    $('#enlarge img').alt = $('#frame').alt
    $('#enlarge strong').textContent = names[selection]
    $('#guide').pause()
    d.showModal()
    pauseScene(true)
  }
  $('#enlarge button').onclick = () => $('#enlarge').close()
  $('#enlarge').onclose = () => pauseScene(false)
  $('#enlarge').onclick = (e) => {
    if (e.target === e.currentTarget) e.currentTarget.close()
  }
  const lines = ['var(--aqua)', 'var(--violet)', 'var(--cyan)']
  const chart = $('.plot')
  for (let i = 0; i < 3; i++) {
    const path = frames
      .map(
        (a, j) =>
          (j ? 'L' : 'M') +
          ((1000 * j) / (frames.length - 1)).toFixed(2) +
          ' ' +
          (189 - 1.87 * a[i + 1]).toFixed(2),
      )
      .join(' ')
    chart.insertAdjacentHTML(
      'beforeend',
      '<path d="' + path + '" style="stroke:' + lines[i] + '" vector-effect="non-scaling-stroke"/>',
    )
    $('.values').insertAdjacentHTML(
      'beforeend',
      '<div style="--series:' + lines[i] + '"><small>' + names[i] + '</small><strong></strong></div>',
    )
    $('.cursor').insertAdjacentHTML('beforeend', '<i style="background:' + lines[i] + '"></i>')
  }
  const input = $('.graph input')
  input.max = frames.length - 1
  function seek(index) {
    const [minute, ...values] = frames[index]
    input.value = index
    const time = Math.floor(minute / 60) + ':' + String(minute % 60).padStart(2, '0')
    $('.minutes').textContent = '+' + time
    input.setAttribute(
      'aria-valuetext',
      time + ' · ' + values.map((v, i) => names[i] + ' ' + v.toFixed(1) + '%').join(', '),
    )
    $('.cursor').style.left = (index / (frames.length - 1)) * 100 + '%'
    values.forEach((v, i) => {
      $$('.values strong')[i].textContent = v.toFixed(1) + '%'
      $$('.cursor i')[i].style.top = ((189 - 1.87 * v) / 190) * 100 + '%'
    })
  }
  let timer
  function stop() {
    clearInterval(timer)
    timer = null
    $('.run use').setAttribute('href', '#play')
    $('.run').setAttribute('aria-label', t('播放回放', 'Play replay'))
  }
  $('.run').onclick = () => {
    if (timer) return stop()
    $('#guide').pause()
    if (+input.value === frames.length - 1) seek(0)
    $('.run use').setAttribute('href', '#pause')
    $('.run').setAttribute('aria-label', t('暂停回放', 'Pause replay'))
    timer = setInterval(() => {
      const next = +input.value + 1
      seek(next)
      if (next === frames.length - 1) stop()
    }, 155)
  }
  input.oninput = () => {
    stop()
    seek(+input.value)
  }
  for (const b of $$('.quick button'))
    b.onclick = () => {
      stop()
      seek(+b.dataset.i)
    }
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) stop()
  }).observe($('.history-box'))
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  seek(0)
  function parallax() {
    const height = $('.hero').offsetHeight
    if (scrollY < height * 1.12) {
      const ratio = Math.min(1, scrollY / height)
      $('.word').style.transform = reduce.matches ? '' : 'translateY(' + ratio * height * 0.19 + 'px)'
      $('.word').style.opacity = reduce.matches ? 1 : Math.max(0, 1 - ratio * 2.5)
    }
  }
  addEventListener('scroll', parallax, { passive: true })
  parallax()

  return pauseScene
}
