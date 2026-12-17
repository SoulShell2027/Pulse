import { useEffect, useState } from 'react'
import { Dialog } from '@pulse/ui'
import { Download, RefreshCw, Share, Smartphone } from 'lucide-react'
import { connectDashboard, type WorkerState } from './pwa'
import './mobile-install.css'

type InstallEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
const standalone = () =>
  matchMedia('(display-mode: standalone)').matches ||
  !!(navigator as Navigator & { standalone?: boolean }).standalone

export function useMobileInstall() {
  const [installed, mark] = useState(standalone)
  const [support, report] = useState<WorkerState>('checking')
  const [pending, remember] = useState<InstallEvent>()
  const [visible, show] = useState(false)
  const [update, announce] = useState(false)
  const [busy, start] = useState(false)
  const [notice, say] = useState('')
  useEffect(() => {
    const mode = matchMedia('(display-mode: standalone)')
    const changed = () => mark(standalone())
    const onPrompt = (event: Event) => {
      if (typeof (event as InstallEvent).prompt !== 'function') return
      event.preventDefault()
      remember(event as InstallEvent)
      say('')
    }
    const done = () => {
      mark(true)
      remember(undefined)
      show(false)
    }
    mode.addEventListener('change', changed)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', done)
    const stop = connectDashboard(report, () => announce(true))
    return () => {
      stop?.()
      mode.removeEventListener('change', changed)
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', done)
    }
  }, [])
  async function install() {
    const event = pending
    if (!event || busy) return
    start(true)
    try {
      await event.prompt()
      const choice = await event.userChoice
      if (choice.outcome === 'accepted') show(false)
      else say('已取消安装，可稍后从浏览器菜单添加。')
    } catch {
      say('安装窗口暂时不可用，请使用浏览器菜单。')
    } finally {
      remember(undefined)
      start(false)
    }
  }
  const apple =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  const mobile = apple || matchMedia('(pointer:coarse)').matches
  const title = mobile ? '添加到主屏幕' : '安装 Pulse'
  const entry = !installed && (
    <button
      type="button"
      className="menu-item"
      data-dismiss
      aria-haspopup="dialog"
      onClick={() => {
        say('')
        show(true)
      }}
    >
      <Smartphone size={18} />
      {title}
    </button>
  )
  const dialog = visible && (
    <Dialog title={title} color="var(--aqua)" close={() => show(false)}>
      <div className="mobile-install">
        <div className="mobile-install-app">
          <img src="/pulse-app.svg" alt="" width="48" height="48" />
          <div>
            <strong>Pulse</strong>
            <p>从{mobile ? '主屏幕' : '桌面'}打开当前主机的看板。</p>
          </div>
        </div>
        {support === 'restricted' ? (
          <div>
            <h3>需要可信的 HTTPS 连接</h3>
            <p>
              当前地址可以在浏览器中查看。要在手机上安装并使用离线提示，请通过可信的 HTTPS 地址打开看板。
            </p>
            <p>电脑上的 localhost 地址只能在那台电脑上使用。</p>
          </div>
        ) : pending ? (
          <button type="button" className="action" disabled={busy} onClick={install}>
            <Download size={17} />
            安装 Pulse
          </button>
        ) : apple ? (
          <ol>
            <li>
              打开浏览器的「分享」
              <Share size={16} aria-hidden />
              菜单。
            </li>
            <li>选择「添加到主屏幕」，然后轻点「添加」。</li>
          </ol>
        ) : (
          <p>
            在浏览器菜单或地址栏中选择「安装应用」或「添加到主屏幕」。如果没有这些选项，可将看板加入书签。
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {support === 'available' && <small>查看实时读数需要连接主机。离线启动时只显示重连提示。</small>}
        {support === 'unsupported' && <small>当前浏览器环境无法启用离线提示。</small>}
      </div>
    </Dialog>
  )
  const releaseNotice = update && (
    <div className="mobile-upgrade" role="status">
      <span>Pulse 有新版本</span>
      <button type="button" className="link" onClick={() => location.reload()}>
        <RefreshCw size={15} />
        重新载入
      </button>
    </div>
  )
  return { entry, dialog, releaseNotice }
}
