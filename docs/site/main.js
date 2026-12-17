import { downloads } from './downloads.js'
import { demo } from './demo.js'

const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => document.querySelectorAll(selector)
const url = new URL(location.href)
const en = (url.searchParams.get('lang') || navigator.language).startsWith('en')
const t = (zh, english) => (en ? english : zh)
if (en) {
  document.documentElement.lang = 'en'
  document.title = 'Pulse · Cross-platform hardware monitoring'
  for (const el of $$('[data-en]')) el.textContent = el.dataset.en
  for (const el of $$('[data-label]')) el.setAttribute('aria-label', el.dataset.label)
  $('#language span').lang = 'zh-CN'
}
url.searchParams.set('lang', t('en', 'zh'))
function languageLink() {
  url.hash = location.hash
  $('#language').href = url.href
}
languageLink()
addEventListener('hashchange', languageLink)
for (const el of $$('.circle')) el.title = el.getAttribute('aria-label') || ''
for (const icon of $$('svg')) icon.setAttribute('aria-hidden', 'true')
const links = [...$$('nav a')]
const sections = links.map((link) => $(link.hash))
function markActive() {
  let current = sections.findLastIndex((el) => el.getBoundingClientRect().top < innerHeight * 0.36)
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) current = links.length - 1
  links.forEach((link, i) => {
    link.classList.toggle('active', i === current)
    if (i === current) link.setAttribute('aria-current', 'location')
    else link.removeAttribute('aria-current')
  })
}
markActive()
addEventListener('scroll', markActive, { passive: true })
addEventListener('resize', markActive)

const root = document.documentElement
const theme = $('#theme'),
  colors = $('#colors')
const darkMode = matchMedia('(prefers-color-scheme: dark)')
let pref = root.dataset.preference
function appearance(key) {
  if (!['dark', 'light', 'system'].includes(key)) key = 'system'
  pref = key
  root.dataset.theme = key === 'system' ? (darkMode.matches ? 'dark' : 'light') : key
  for (const b of colors.children) {
    const active = b.dataset.theme === key
    b.setAttribute('aria-pressed', active)
    if (active) theme.replaceChildren(b.firstElementChild.cloneNode(true))
  }
  theme.title = t('外观', 'Appearance')
  root.dataset.preference = key
  $('meta[name="theme-color"]').content = root.dataset.theme === 'light' ? '#f4f5f8' : '#061111'
}
appearance(pref)
darkMode.onchange = () => appearance(pref)
function setOpen(open) {
  colors.hidden = !open
  theme.setAttribute('aria-expanded', open)
  if (open) colors.querySelector('[aria-pressed="true"]').focus({ preventScroll: true })
}
theme.onclick = () => setOpen(colors.hidden)
for (const b of colors.children)
  b.onclick = () => {
    appearance(b.dataset.theme)
    setOpen(false)
    theme.focus({ preventScroll: true })
    try {
      localStorage.setItem('pulse.site.theme', pref)
    } catch {}
  }
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.tools')) setOpen(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !colors.hidden) {
    setOpen(false)
    theme.focus()
  }
})
$('nav').onkeydown = (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const idx = links.indexOf(e.target)
  links[
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? links.length - 1
        : (idx + (e.key === 'ArrowRight' ? 1 : -1) + links.length) % links.length
  ].focus()
}

downloads(t)
const clips = import.meta.glob('../media/*.mp4', { eager: true, query: '?url', import: 'default' })
const modal = $('dialog')
const player = $('dialog video')
const guide = $('#guide')
guide.controls = false
guide.onerror = () => {
  $('#start').hidden = true
  $('#tour .video-error').hidden = false
  pauseScene(false)
}
player.onerror = () => {
  if (!modal.open) return
  $('dialog .video-error').href = player.src
  $('dialog .video-error').hidden = false
}
const pauseScene = demo(t)
for (const button of $$('[data-movie]')) {
  button.onclick = () => {
    guide.pause()
    $('dialog .video-error').hidden = true
    $('#movie-title').textContent =
      button.querySelector('strong')?.textContent || t('Pulse 宣传片', 'Pulse film')
    player.src = clips['../media/' + button.dataset.movie + '.mp4']
    modal.showModal()
    pauseScene(true)
    player.play().catch(() => {})
  }
}
$('dialog button').onclick = () => modal.close()
modal.onclick = (e) => {
  if (e.target === modal) modal.close()
}
modal.onclose = () => {
  player.pause()
  player.removeAttribute('src')
  player.load()
  pauseScene(false)
}

const chapters = [
  [
    0,
    t('总览与沉浸模式', 'Overview & immersion'),
    t(
      '拖动显卡观察细节，切换实机、透视和生命视图。',
      'Rotate the GPU and switch between exterior, X-ray and flow views.',
    ),
  ],
  [
    21,
    t('设备与单卡筛选', 'Devices & GPU selection'),
    t(
      '在三台渲染站中，找出单卡可用显存至少为 12 GiB 的设备。',
      'Find a single GPU with at least 12 GiB of free memory across three workstations.',
    ),
  ],
  [
    39,
    t('硬件与温度', 'Hardware & temperatures'),
    t(
      '查看每个逻辑处理器的负载、GPU 引擎活动和磁盘健康信息。',
      'Inspect CPU threads, GPU engines and disk health.',
    ),
  ],
  [
    57,
    t('应用与任务成本', 'Apps & job costs'),
    t(
      '用端口找到应用，比较同一任务在不同机器上的耗时与估算电费。',
      'Find an app by port and compare runtime and estimated power costs on different machines.',
    ),
  ],
  [
    75,
    t('进程与显存', 'Processes & VRAM'),
    t(
      '按专用显存排序，找出 GPU 空闲时仍占用显存的进程。',
      'Sort by dedicated memory to find processes holding VRAM while the GPU is idle.',
    ),
  ],
  [
    87,
    t('历史对比与回放', 'History & replay'),
    t(
      '对齐功耗和利用率曲线，回到峰值时刻查看当时的应用。',
      'Align power with GPU load and replay the peak to see which apps were active.',
    ),
  ],
  [
    105,
    t('洞察与用电', 'Insights & energy'),
    t(
      '对比每周用电和相同负载下的温度，查看设备活动记录。',
      'Compare weekly energy use and temperatures at similar loads, then review device events.',
    ),
  ],
  [
    129,
    t('网络、诊断与多端', 'Network & diagnostics'),
    t(
      '查看采集状态，调整局域网共享范围，了解桌面仪表和手机看板。',
      'Check sensors, set sharing preferences and see the desktop meter and mobile dashboard.',
    ),
  ],
]
const buttons = chapters.map(([seconds, title]) => {
  const button = document.createElement('button')
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  button.innerHTML =
    '<small>' + time + '</small>' + title + '<svg aria-hidden="true"><use href="#play"/></svg>'
  button.onclick = () => {
    guide.currentTime = seconds
    guide.play().catch(() => {})
    if (guide.getBoundingClientRect().bottom < 100) guide.scrollIntoView({ block: 'center' })
  }
  $('.chapters').append(button)
  return button
})
let selected = -1
function selectChapter() {
  const index = chapters.findLastIndex(([start]) => guide.currentTime >= start)
  if (index === selected || index < 0) return
  selected = index
  buttons.forEach((btn, i) => btn.setAttribute('aria-current', String(i === index)))
  $('#summary').textContent = chapters[index][2]
}
$('#start').onclick = () => guide.play().catch(() => {})
guide.onplay = () => {
  guide.controls = true
  $('#start').hidden = true
  pauseScene(true)
}
guide.onpause = () => pauseScene(false)
guide.onended = () => {
  guide.controls = false
  $('#start').hidden = false
}
guide.ontimeupdate = selectChapter
selectChapter()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    guide.pause()
    player.pause()
  }
})
