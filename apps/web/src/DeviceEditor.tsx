import { useEffect, useRef, useState } from 'react'
import { AlertCircle, LoaderCircle, Share2, Trash2 } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { useFeed } from './useFeed'
import {
  deviceChange,
  pastedAddress,
  saveDevices,
  validateDevice,
  type Fleet,
  type Peer,
} from './deviceConfig'

export type DeviceSelection = { fleet: Fleet; peer?: Peer }
export type DeviceUpdate = { fleet: Fleet; address?: string; message: string }

type Discovery = {
  enabled: boolean
  status: 'disabled' | 'no_lan' | 'starting' | 'listening' | 'unavailable'
  candidates: { address: string; lastSeen: number }[]
}

function Nearby({
  fleet,
  saving,
  fill,
}: {
  fleet: Fleet
  saving: boolean
  fill: (address: string) => void
}) {
  const { data, error } = useFeed<Discovery>('/api/devices/discovery', saving, 8000)
  if (!data && !error) return null
  const peers =
    !error && data?.enabled && data.status === 'listening'
      ? data.candidates.filter((p) => !validateDevice({ address: p.address }, fleet.devices))
      : []
  if (peers.length)
    return (
      <label className="fleet-nearby">
        局域网内的 Pulse
        <select
          aria-label="选择附近的 Pulse 填入地址"
          value=""
          onChange={(e) => e.target.value && fill(e.target.value)}
          disabled={saving}
        >
          <option value="">选择设备填入地址 · {peers.length} 台</option>
          {peers.map((p) => (
            <option key={p.address} value={p.address}>
              {p.address}
            </option>
          ))}
        </select>
        <small>来自设备的自报地址。请核对后再验证并添加。</small>
      </label>
    )
  const notes = {
    disabled: '附近设备发现已关闭。可手动填写地址。',
    no_lan: '没有可用于发现的授权局域网接口。',
    starting: '正在等待局域网设备通告…',
    listening: '还没有其他设备通告地址，可手动填写。',
    unavailable: '附近设备发现暂不可用，可手动填写地址。',
  }
  return (
    <small className="fleet-nearby-note">{notes[error || !data ? 'unavailable' : data.status]}</small>
  )
}

export function DeviceEditor({
  selection: { fleet, peer },
  close,
}: {
  selection: DeviceSelection
  close: (update?: DeviceUpdate) => void
}) {
  const [host, port] = peer?.address.split(':') ?? ['', '9610']
  const [ip, setIP] = useState(host)
  const [service, setPort] = useState(port)
  const [alias, setAlias] = useState(peer?.alias ?? '')
  const [group, setGroup] = useState(peer?.group ?? '')
  const [scopes, authorize] = useState({
    address: peer?.address ?? '',
    apps: !!peer?.apps,
    history: !!peer?.history,
  })
  const [removing, remove] = useState(false)
  const [saving, save] = useState(false)
  const [error, fail] = useState('')
  const feedback = useRef<HTMLParagraphElement>(null)
  const result = useRef<DeviceUpdate | undefined>(undefined)
  const focus = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const address = ip.trim() + ':' + service.trim()
  const verify = !removing && address !== peer?.address
  const apps = scopes.address === address && scopes.apps
  const history = scopes.address === address && scopes.history
  const unchanged =
    !removing &&
    !verify &&
    alias.trim() === (peer?.alias ?? '') &&
    group.trim() === (peer?.group ?? '') &&
    apps === !!peer?.apps &&
    history === !!peer?.history
  function submitLabel() {
    if (saving) return verify ? '正在验证' : '正在保存'
    if (removing) return '确认移除'
    if (!verify) return '保存'
    return peer ? '验证并保存' : '验证并添加'
  }
  useEffect(() => {
    if (removing) cancel.current?.focus()
    else focus.current?.focus({ preventScroll: true })
  }, [removing])
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error])

  async function submit(dismiss: () => void) {
    if (saving || unchanged) return
    const next = removing
      ? undefined
      : { address, alias: alias.trim() || undefined, group: group.trim() || undefined, apps, history }
    if (next) {
      const issue = validateDevice(
        next,
        fleet.devices.filter((d) => d.address !== peer?.address),
      )
      if (issue) return fail(issue)
    }
    save(true)
    fail('')
    try {
      const updated = await saveDevices(deviceChange(fleet, peer, next))
      result.current = {
        fleet: updated,
        address: next?.address,
        message: removing ? '已从看板移除设备' : peer ? '已更新设备' : '已添加设备',
      }
      dismiss()
    } catch (err) {
      fail(
        err instanceof Error && err.name === 'Error'
          ? err.message
          : '与看板的连接中断，请刷新设备列表确认结果。',
      )
      save(false)
    }
  }
  function showRemoval(value: boolean) {
    fail('')
    remove(value)
  }

  return (
    <Dialog
      title={removing ? '移除设备？' : peer ? '管理设备' : '添加设备'}
      color={removing ? 'var(--iris)' : 'var(--aqua)'}
      busy={saving}
      close={() => close(result.current)}
    >
      {(dismiss) => (
        <form
          className="fleet-editor"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(dismiss)
          }}
          onChange={() => fail('')}
        >
          {removing && peer ? (
            <div className="fleet-confirm">
              <strong>{peer.alias || peer.live?.system.name || peer.address}</strong>
              {(peer.alias || peer.live) && <p>{peer.address}</p>}
              <p>所有访问者都将看不到这台设备的摘要。对方的服务和历史数据会保留。</p>
            </div>
          ) : (
            <>
              {!peer && (
                <Nearby
                  fleet={fleet}
                  saving={saving}
                  fill={(value) => {
                    const [ip, port] = value.split(':')
                    setIP(ip)
                    setPort(port)
                    authorize({ address: '', apps: false, history: false })
                    fail('')
                    focus.current?.focus()
                  }}
                />
              )}
              <div className="fleet-inputs">
                <label>
                  局域网 IPv4 地址
                  <input
                    ref={focus}
                    type="text"
                    inputMode="decimal"
                    placeholder="输入 IP 或粘贴链接"
                    value={ip}
                    disabled={saving}
                    onChange={(e) => setIP(e.target.value)}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData('text')
                      const parsed = pastedAddress(text)
                      if (!parsed || !text.includes(':')) return
                      e.preventDefault()
                      setIP(parsed.ip)
                      setPort(parsed.port)
                      fail('')
                    }}
                    spellCheck={false}
                  />
                </label>
                <label>
                  端口
                  <input
                    value={service}
                    disabled={saving}
                    placeholder="9610"
                    inputMode="numeric"
                    onChange={(e) => setPort(e.target.value)}
                  />
                </label>
              </div>
              {fleet.prefix && <p className="fleet-prefix">允许网段 {fleet.prefix}</p>}
              <label>
                备注名（可选）
                <input
                  placeholder={peer?.live?.system.name || '默认显示对方的主机名'}
                  value={alias}
                  disabled={saving}
                  onChange={(e) => setAlias(e.target.value)}
                />
              </label>
              <label>
                设备分组（可选）
                <input
                  list="pulse-groups"
                  placeholder="例如 渲染工作站"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  disabled={saving}
                />
                <datalist id="pulse-groups">
                  {[...new Set(fleet.devices.map((d) => d.group).filter(Boolean))].map((g) => (
                    <option value={g} key={g} />
                  ))}
                </datalist>
              </label>
              <fieldset className="hub-grant" disabled={saving}>
                <legend>仅在本机汇总</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={apps}
                    onChange={(e) => authorize({ address, apps: e.target.checked, history })}
                  />
                  Web 应用和检查状态
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={history}
                    onChange={(e) => authorize({ address, apps, history: e.target.checked })}
                  />
                  显卡历史与磁盘健康
                </label>
                <p>仅勾选已授权的数据，远程访客不可见。取消勾选并保存即可停止汇总。</p>
              </fieldset>
              <div className="fleet-sharing">
                <Share2 size={17} aria-hidden />
                <p>请只添加已授权的设备。所有访客都能看到地址、备注名、分组和硬件摘要。</p>
              </div>
            </>
          )}
          {error && (
            <p className="fleet-error" role="alert" ref={feedback}>
              <AlertCircle size={17} aria-hidden />
              {error}
            </p>
          )}
          <div className="fleet-buttons">
            {peer && !removing && (
              <button
                type="button"
                className="fleet-remove"
                disabled={saving}
                onClick={() => showRemoval(true)}
              >
                <Trash2 size={15} /> 移除
              </button>
            )}
            <button
              ref={cancel}
              type="button"
              className="fleet-cancel"
              disabled={saving}
              onClick={removing ? () => showRemoval(false) : dismiss}
            >
              取消
            </button>
            <button
              className="fleet-primary"
              type="submit"
              disabled={saving || unchanged}
              aria-live="polite"
            >
              {saving && <LoaderCircle className="fleet-spin" size={16} aria-hidden />}
              {submitLabel()}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
