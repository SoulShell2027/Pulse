const repo = 'SoulShell2027/Pulse'
const releases = 'https://github.com/' + repo + '/releases'
const packages = [
  ['win', 'organic-windows-x64.zip', 'x64 · 标准版', 'x64 · Standard', 'ZIP'],
  ['win', 'organic-windows-x64-enhanced.zip', 'x64 · 增强版', 'x64 · Enhanced', 'ZIP'],
  ['mac', 'Apple-Silicon.dmg', 'Apple 芯片', 'Apple silicon', 'DMG'],
  ['mac', 'Intel.dmg', 'Intel', 'Intel', 'DMG'],
  ['mac', 'organic-darwin-arm64.tar.gz', '命令行 · ARM64', 'CLI · ARM64', 'tar.gz'],
  ['mac', 'organic-darwin-amd64.tar.gz', '命令行 · x64', 'CLI · x64', 'tar.gz'],
  ['linux', 'organic-linux-amd64.tar.gz', 'x64', 'x64', 'tar.gz'],
  ['linux', 'organic-linux-arm64.tar.gz', 'ARM64', 'ARM64', 'tar.gz'],
]

// A Mac reporting MacIntel can be either CPU. Let the user choose if the browser doesn't tell us.
export function recommend(ua, platform, touches, arch, bits) {
  if (/Mobile|Android|iPhone|iPad|CrOS/i.test(ua) || (platform === 'MacIntel' && touches > 1)) return []
  if (bits === '32' || /i[3-6]86|Win32; x86/i.test(ua)) return []
  const arm = arch === 'arm' || /aarch64|arm64/i.test(ua + platform)
  const x64 = arch === 'x86' || /x86_64|x64|Win64|WOW64/i.test(ua + platform)
  if (/Windows/i.test(ua)) return ['win', !arm && x64 ? 0 : null]
  if (/Macintosh/i.test(ua)) return ['mac', arm ? 2 : arch === 'x86' ? 3 : null]
  if (/Linux/i.test(ua)) return ['linux', arm ? 7 : x64 ? 6 : null]
  return []
}

export function selectRelease(data) {
  if (!/^v\d+\.\d+\.\d+$/.test(data.tag_name) || data.prerelease || data.draft)
    throw Error('No stable release')
  const base = releases + '/download/' + data.tag_name + '/'
  const links = new Set(
    data.assets
      .filter((a) => a.state === 'uploaded' && a.browser_download_url === base + a.name)
      .map((a) => a.name),
  )
  const url = (name) => (links.has(name) ? base + name : null)
  const files = packages.map(([, suffix]) => url('Pulse-' + data.tag_name.slice(1) + '-' + suffix))
  if (!files.some(Boolean)) throw Error('No matching packages')
  return { tag: data.tag_name, files, sums: url('SHA256SUMS.txt') }
}

async function fetchRelease(url) {
  const response = await fetch(url, {
    cache: 'no-cache',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout?.(5000),
  })
  if (!response.ok) throw Error('Release metadata unavailable')
  return selectRelease(await response.json())
}

export async function downloads(t) {
  const get = document.querySelector('#get')
  const status = document.querySelector('#source')
  const snapshot = fetchRelease('./release.json').catch(() => null)
  const current = fetchRelease('https://api.github.com/repos/' + repo + '/releases/latest').catch(
    () => null,
  )
  const hints = await navigator.userAgentData
    ?.getHighEntropyValues?.(['architecture', 'bitness'])
    .catch(() => null)
  const [system, choice] = recommend(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints,
    hints?.architecture,
    hints?.bitness,
  )
  const title = { win: 'Windows', mac: 'macOS', linux: 'Linux' }[system]
  if (system) {
    document.getElementById(system).classList.add('recommended')
    get.querySelector('span').textContent = t('下载 ' + title + ' 版', 'Get for ' + title)
  }
  function show(info, live) {
    for (const el of document.querySelectorAll('[data-version]')) el.textContent = 'Pulse ' + info.tag
    const version = document.querySelector('.version')
    version.textContent = info.tag
    version.href = releases + '/tag/' + info.tag
    if (info.files[choice]) get.href = info.files[choice]
    else get.href = '#downloads'
    document.querySelectorAll('.packages').forEach((el) => el.replaceChildren())
    for (const [i, [id, , zh, en, ext]] of packages.entries()) {
      if (!info.files[i]) continue
      const a = document.createElement('a')
      a.href = info.files[i]
      a.innerHTML =
        t(zh, en) + '<small>' + ext + '</small><svg aria-hidden="true"><use href="#download"/></svg>'
      document.querySelector('#' + id + ' .packages').append(a)
    }
    document.getElementById('checksum').href = info.sums || releases + '/tag/' + info.tag
    status.textContent = live
      ? t('所有安装包均来自 GitHub Releases。', 'All files come from GitHub Releases.')
      : t(
          '暂时无法实时查询，已加载本站保存的 ' + info.tag + ' 下载清单。',
          'Live check unavailable. Showing the saved download list for ' + info.tag + '.',
        )
  }
  const saved = await snapshot
  if (saved) show(saved, false)
  const live = await current
  if (live) show(live, true)
  else if (!saved) {
    status.textContent = t(
      '暂时无法读取安装包列表，请前往 GitHub 下载。',
      'Package list unavailable. Download directly from GitHub.',
    )
    get.href = releases + '/latest'
    for (const list of document.querySelectorAll('.packages')) {
      const a = document.createElement('a')
      a.href = get.href
      a.textContent = t('前往 GitHub 下载 ↗', 'Download on GitHub ↗')
      list.append(a)
    }
  }
}
