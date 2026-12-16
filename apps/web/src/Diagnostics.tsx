import { useEffect, useState, type ReactNode } from 'react'
import { Activity, Database, Download, Shield, Stethoscope } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { version } from '../package.json'
import { Help } from './Help'
import type { Data } from './model'
import { inspectAccess, diagnosticReport, channelStates } from './diagnosticReport'
import { useFeed } from './useFeed'
import './diagnostics.css'

const updates = {
  disabled: '未启用自动检查',
  checking: '正在校验发行清单',
  current: '已是清单中的最新版',
  older: '清单版本较旧',
  unavailable: '暂时无法获取清单',
  configuration: '请核对公钥和目标平台',
  untrusted: '未通过签名校验',
  available: '发现新版',
  failed: '安装包暂存失败',
  staged: '已校验并存入指定目录',
}
type UpdateStatus = { state: keyof typeof updates; at?: number; version?: string; archive?: string }
function UpdateRow({ paused }: { paused: boolean }) {
  const { data, error } = useFeed<UpdateStatus>('/api/updates', paused, 60000)
  return (
    <Row title="软件更新">
      {error
        ? '无法读取更新状态'
        : data
          ? (updates[data.state] || '未知') + (data.version ? ' · ' + data.version : '')
          : '等待状态'}
      {!error && data?.state === 'staged' && <small> {data.archive} · 待手动安装</small>}
    </Row>
  )
}

type Props = { data?: Data; paused: boolean; error: boolean }
type Access = Awaited<ReturnType<typeof inspectAccess>>

function useAccess(paused: boolean) {
  const [access, set] = useState<Access>()
  useEffect(() => {
    if (paused) return
    let disposed = false,
      timer = 0,
      controller: AbortController | undefined
    async function check() {
      if (disposed || document.hidden || controller) return
      window.clearTimeout(timer)
      const request = new AbortController()
      controller = request
      const timeout = window.setTimeout(() => request.abort(), 5000)
      try {
        const next = await inspectAccess(request.signal)
        if (!disposed) set(next)
      } finally {
        window.clearTimeout(timeout)
        controller = undefined
        if (!disposed) timer = window.setTimeout(check, 30000)
      }
    }
    timer = window.setTimeout(check, 0)
    document.addEventListener('visibilitychange', check)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', check)
    }
  }, [paused])
  return access
}

function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Diagnostics({ data, paused, error, close }: Props & { close: () => void }) {
  const access = useAccess(paused)
  const report = diagnosticReport({
    data,
    paused,
    error,
    access,
    protocol: location.protocol,
    hostname: location.hostname,
  })
  const [failed, fail] = useState(false)
  const pending = !access && !paused
  function download() {
    fail(false)
    try {
      const url = URL.createObjectURL(new Blob([report.json], { type: 'application/json;charset=utf-8' }))
      const link = document.createElement('a')
      link.download = 'pulse-diagnostics.json'
      link.href = url
      document.body.appendChild(link)
      try {
        link.click()
      } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      }
    } catch {
      fail(true)
    }
  }
  const groups = (Object.keys(channelStates) as (keyof typeof channelStates)[]).filter(
    (k) => report.groups[k].length,
  )
  return (
    <Dialog title="连接与诊断" close={close} color="var(--aqua)">
      <div className="diagnostics">
        <div className="diagnostic-summary">
          <Stethoscope size={24} aria-hidden />
          <div>
            <strong>{report.system}</strong>
            <span>
              网页 {version} · 服务 {pending ? '读取中' : report.service}
            </span>
          </div>
          <span>{report.sample}</span>
        </div>
        <section>
          <h3>
            <Shield size={17} aria-hidden />
            本次访问
            <Help title="访问范围" hint="看板地址和管理权限由不同条件决定。">
              <p>
                回环地址或网络地址描述当前网页的连接方式。管理权限取决于服务对本次请求的判断，不代表其他设备可访问。
              </p>
              <p>局域网发现读取本机已收到的通告。只读访问无法确认发现是否开启。</p>
            </Help>
          </h3>
          <dl>
            <Row title="页面连接">{report.link}</Row>
            {access?.devices === 'local' && <UpdateRow paused={paused} />}
            <Row title="设备列表管理">{pending ? '读取中' : report.devices}</Row>
            <Row title="应用记录管理">{pending ? '读取中' : report.apps}</Row>
            <Row title="局域网发现">{pending ? '读取中' : report.discovery}</Row>
          </dl>
          {paused && !access && <p>恢复刷新后可读取本机管理权限。</p>}
        </section>
        <section>
          <h3>
            <Database size={17} aria-hidden />
            数据保存
          </h3>
          <dl>
            <Row title="硬件历史">{report.hardware}</Row>
            <Row title="温度档案">{report.profile}</Row>
            <Row title="应用记录">{pending ? '读取中' : report.recording}</Row>
          </dl>
          {report.warning && <p role="alert">{report.warning}</p>}
        </section>
        <section>
          <h3>
            <Activity size={17} aria-hidden />
            采集能力
            <Help title="采集能力" hint="来自当前主机的采样和授权状态。">
              <p>
                只列出明确报告的采集能力和已获得的读数。未报告的项目无法判断是否支持，零值仍算有效读数。
              </p>
            </Help>
          </h3>
          <dl>
            <Row title="传感器">{report.sensor}</Row>
            {groups.map((key) => (
              <Row key={key} title={channelStates[key]}>
                <span data-access={key}>{report.groups[key].join('、')}</span>
              </Row>
            ))}
          </dl>
          {!groups.length && <p>尚未收到可确认的采集项目。</p>}
        </section>
        <div className="diagnostic-export">
          <p>仅导出状态和分类计数，不含地址、名称、读数或历史明细。</p>
          <button className="action" type="button" disabled={pending} onClick={download}>
            <Download size={16} aria-hidden />
            导出脱敏 JSON
          </button>
        </div>
        {failed && <p role="alert">无法创建文件，请检查浏览器的下载设置。</p>}
      </div>
    </Dialog>
  )
}

export function useDiagnostics(props: Props) {
  const [trigger, select] = useState<HTMLButtonElement>()
  const entry = (
    <button
      type="button"
      className="menu-item"
      data-dismiss
      aria-haspopup="dialog"
      onClick={(event) => {
        const button = event.currentTarget
        select(
          button.closest('.pop')?.querySelector<HTMLButtonElement>('button[aria-expanded]') ?? button,
        )
      }}
    >
      <Stethoscope size={18} aria-hidden />
      连接与诊断
    </button>
  )
  const dialog = trigger && (
    <Diagnostics
      {...props}
      close={() => {
        select(undefined)
        // The menu item unmounts before its dialog. Return to the settings button
        // only if native dialog restoration did not focus it already.
        requestAnimationFrame(() => {
          if (
            trigger.isConnected &&
            document.activeElement === document.body &&
            !document.querySelector('dialog[open]')
          )
            trigger.focus({ preventScroll: true })
        })
      }}
    />
  )
  return { entry, dialog }
}
