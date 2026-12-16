// Run with playwright-cli run-code --filename=scripts/check-scenes.js against pnpm dev.
// The fixtures are browser-only and never sent to the monitor.
async (page) => {
  const tab = await page.context().newPage()
  try {
    const errors = []
    tab.on('pageerror', (e) => errors.push(e.message))
    tab.setDefaultTimeout(12000)
    await tab.emulateMedia({ reducedMotion: 'reduce' })
    await tab.setViewportSize({ width: 1420, height: 910 })
    const url = 'http://127.0.0.1:5173/#overview'
    const stage = tab.locator('.stage')
    const check = (kind, part = 'all') =>
      tab.locator('.stage[data-scene="' + kind + '"][data-part="' + part + '"] canvas.ready').waitFor()
    const press = async (name) => {
      await stage.hover({ position: { x: 8, y: 8 } })
      await stage.getByRole('button', { name, exact: true }).click()
    }
    let rack = false
    await tab.route('**/api/snapshot*', async (route) => {
      const response = await route.fetch()
      const data = await response.json()
      const system = data.live.system
      Object.assign(system, {
        model: rack ? 'Test server' : 'Mac16,10',
        cpu: rack ? 'Test CPU' : 'Apple M4',
        platform: rack ? 'linux' : 'darwin',
        architecture: rack ? 'amd64' : 'arm64',
        container: undefined,
        chassis: rack ? 'server' : undefined,
        unifiedMemory: !rack,
        total: 24,
        capabilities: { ane: 'permission' },
        values: { cpu: 25, ram: 12, pCores: 4, eCores: 6, pLoad: 48, eLoad: 10, rx: 0, read: 0 },
      })
      data.live.gpus = rack
        ? [0, 3].map((index) => ({
            index,
            name: 'Test GPU',
            total: 12,
            driver: '',
            values: { gpu: index ? 57 : 0 },
          }))
        : [
            {
              index: 0,
              name: 'Apple M4',
              unified: true,
              total: 0,
              driver: '',
              values: { gpuCores: 10, gpu: 0 },
            },
          ]
      await route.fulfill({ response, json: data })
    })
    await tab.goto(url)
    await check('chip')
    await press('GPU')
    await check('chip', 'gpu')
    await stage.locator('.scene-readout').filter({ hasText: '0.0%' }).waitFor()
    await press('ANE')
    await stage.locator('.scene-readout').filter({ hasText: '功耗需授权' }).waitFor()
    await press('沉浸模式')
    await press('整机')
    await check('mini')
    await press('内部')
    await check('mini', 'inside')
    await press('芯片 / GPU')
    await check('chip')
    await tab.keyboard.press('Escape')
    await tab.locator('.stage:not(.is-expanded)').waitFor()
    await tab.setViewportSize({ width: 375, height: 812 })
    await press('整机')
    await check('mini')
    await press('接口')
    await check('mini', 'ports')
    await tab.setViewportSize({ width: 1420, height: 910 })
    rack = true
    await tab.reload()
    await check('rack')
    await press('GPU 阵列')
    await press('下一块显卡')
    await press('下一块显卡')
    await check('rack', 'gpu:1')
    await stage
      .locator('.scene-readout')
      .filter({ hasText: /GPU 3 .*57\.0%/ })
      .waitFor()
    await press('下一块显卡')
    await check('rack', 'gpu:0')
    rack = false
    await tab.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        return kind === 'webgl2' ? null : original.call(this, kind, ...args)
      }
    })
    await tab.reload()
    await stage.locator('.scene-fallback').waitFor()
    await stage.locator('.system-scene').waitFor()
    if (errors.length) throw Error(errors.join('\n'))
    return 'Mac chip, fullscreen, mobile controls, GPU array and WebGL fallback passed'
  } finally {
    await tab.close()
  }
}
