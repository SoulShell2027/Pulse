import { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, Monitor, Network, RefreshCw, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { Help } from './Help'
import {
  accessLabels,
  activeURL,
  customError,
  localNetworkOrigin,
  networkChange,
  networkDraft,
  networkErrors,
  requestNetwork,
  type NetworkDraft,
  type NetworkError,
  type NetworkState,
} from './networkPolicy'
import './network-access.css'

const modes = [
  ['lan', Network],
  ['local', Monitor],
  ['custom', SlidersHorizontal],
] as const

function readSettings(complete: (result: Awaited<ReturnType<typeof requestNetwork>>) => void) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 6000)
  let disposed = false
  void requestNetwork(controller.signal).then((result) => {
    window.clearTimeout(timeout)
    if (!disposed) complete(result)
  })
  return () => {
    disposed = true
    window.clearTimeout(timeout)
    controller.abort()
  }
}

function CurrentAccess({ state, saved }: { state: NetworkState; saved: boolean }) {
  const url = activeURL(state)
  const [feedback, setFeedback] = useState('')
  const published = state.active !== 'local'
  const Icon = published ? Network : ShieldCheck
  const address = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2800)
    return () => window.clearTimeout(timer)
  }, [feedback])
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setFeedback('已复制')
    } catch {
      if (!address.current) return
      const range = document.createRange()
      range.selectNodeContents(address.current)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      setFeedback('请手动复制')
    }
  }
  return (
    <div className="access-current">
      <Icon size={24} aria-hidden />
      <div>
        <strong role="status">
          {saved ? (state.active === state.mode ? '已生效' : '已保存 · 当前') : '当前'} ·{' '}
          {accessLabels[state.active]}
          {published && state.cidr && <bdi> {state.cidr}</bdi>}
        </strong>
        <span ref={address}>{url || '暂无可分享的地址'}</span>
      </div>
      {url && (
        <button
          type="button"
          className="access-copy"
          onClick={copy}
          aria-label="复制当前看板地址"
          title="复制当前看板地址"
        >
          {feedback === '已复制' ? <Check size={17} /> : <Copy size={17} />}
          <span aria-live="polite">{feedback || '复制'}</span>
        </button>
      )}
    </div>
  )
}

function AccessFields({
  state,
  draft,
  edit,
  disabled,
}: {
  state: NetworkState
  draft: NetworkDraft
  edit: (next: NetworkDraft) => void
  disabled: boolean
}) {
  const id = useId()
  const inputIssue = draft.custom.trim() && customError(draft.custom, state.ceiling)
  const current = draft.lan ? state.choices.find((choice) => choice.cidr === draft.lan) : state.choices[0]
  return (
    <>
      <fieldset disabled={disabled} className="access-options">
        <legend>谁可以查看这台主机？</legend>
        <div>
          {modes.map(([mode, Icon]) => (
            <label key={mode}>
              <input
                type="radio"
                name={id}
                value={mode}
                checked={draft.mode === mode}
                onChange={() => edit({ ...draft, mode })}
              />
              <Icon size={21} aria-hidden />
              {accessLabels[mode]}
            </label>
          ))}
        </div>
      </fieldset>
      {draft.mode === 'lan' && (
        <label className="access-field">
          网卡与网段
          <select
            value={draft.lan}
            disabled={disabled}
            onChange={(event) => edit({ ...draft, lan: event.target.value })}
          >
            <option value="">自动选择{state.choices.length ? ' · 推荐网卡' : ''}</option>
            {draft.lan && !current && (
              <option disabled value={draft.lan}>
                {draft.lan} · 不可用
              </option>
            )}
            {state.choices.map((choice) => (
              <option key={choice.address + choice.cidr} value={choice.cidr}>
                {choice.name} · {choice.address} · {choice.cidr}
              </option>
            ))}
          </select>
          <span aria-live="polite">
            {current ? (
              <>
                {draft.lan ? '固定网段' : '跟随推荐网卡'} · {current.name} · <bdi>{current.cidr}</bdi>
              </>
            ) : draft.lan ? (
              '此网段暂不可用，请切换网卡。'
            ) : state.auto && state.warning === 'network' ? (
              '连接到可用网卡后将自动开放局域网访问。'
            ) : (
              '暂无可用网卡，连接可信网络后可刷新。'
            )}
          </span>
        </label>
      )}
      {draft.mode === 'custom' && (
        <div className="access-field">
          <div>
            <label htmlFor={id}>允许访问的私有 IPv4 网段</label>
            <Help title="自定义网段" hint="用 CIDR 指定哪些设备可以查看看板。">
              <p>
                填写网络地址和前缀长度，范围从 /16 到 /32。例如 192.168.1.0/24
                允许这个网段访问，192.168.1.8/32 只允许一台设备。
              </p>
              <p>仅限 10.0.0.0/8、172.16.0.0/12 和 192.168.0.0/16 内的子网。</p>
            </Help>
          </div>
          <input
            id={id}
            type="text"
            value={draft.custom}
            autoComplete="off"
            spellCheck={false}
            placeholder={state.ceiling || '192.168.1.0/24'}
            disabled={disabled}
            onChange={(event) => edit({ ...draft, custom: event.target.value })}
            aria-invalid={!!inputIssue}
            aria-describedby={id + '-hint'}
          />
          <span id={id + '-hint'} aria-live="polite">
            {state.ceiling
              ? '管理员允许的最大网段为 ' + state.ceiling + '。'
              : !inputIssue && '支持 /16 至 /32，单台设备使用 /32。'}
            {inputIssue && <span className="access-issue">{inputIssue}</span>}
          </span>
        </div>
      )}
      {draft.mode !== 'local' ? (
        <p>
          仅在可信网络开启。允许范围内的设备无需登录即可通过 HTTP
          查看硬件、应用和历史。实际连接取决于网络和防火墙。
        </p>
      ) : (
        <p>
          {state.active === 'local' ? '只有这台主机能打开看板。' : '保存后，其他设备将无法打开看板。'}
        </p>
      )}
    </>
  )
}

function NetworkDialog({ close }: { close: () => void }) {
  const [state, show] = useState<NetworkState>()
  const [draft, setDraft] = useState<NetworkDraft>()
  const [error, fail] = useState<NetworkError>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [updates, increment] = useState(0)
  const [reload, refresh] = useState(0)
  const summary = useRef<HTMLDivElement>(null)
  useEffect(() => {
    return readSettings((result) => {
      if ('state' in result) {
        show(result.state)
        setDraft(networkDraft(result.state))
        fail(undefined)
      } else {
        show(undefined)
        fail(result.error)
      }
      setLoading(false)
    })
  }, [reload])
  useEffect(() => {
    if (updates) summary.current?.focus({ preventScroll: true })
  }, [updates])
  const change = state && draft && networkChange(state, draft)
  const stale = error && ['conflict', 'managed', 'network', 'offline', 'forbidden'].includes(error)
  async function save() {
    if (!change || loading || saving || stale) return
    setSaving(true)
    fail(undefined)
    const result = await requestNetwork(AbortSignal.timeout(10000), change)
    setSaving(false)
    if ('error' in result) {
      fail(result.error)
      return
    }
    const next = result.state
    show(next)
    setDraft(networkDraft(next))
    setSaved(true)
    increment((n) => n + 1)
  }
  return (
    <Dialog title="网络访问" close={close} color="var(--aqua)" busy={saving} scrollKey={String(updates)}>
      {(dismiss) => (
        <div className="network-access">
          {loading && <p role="status">正在读取本机设置…</p>}
          {!loading && state && !stale && (
            <>
              <div ref={summary} tabIndex={-1}>
                <CurrentAccess key={state.revision} state={state} saved={saved} />
              </div>
              {state.warning && (
                <p role="alert">
                  {state.warning === 'network'
                    ? '局域网暂不可用，当前仅本机可访问。'
                    : '无法读取已保存的设置，请检查本机存储。'}
                </p>
              )}
              {state.managed ? (
                <p>
                  访问范围由启动参数管理。请在本机调整服务的 <code>-listen</code> 或 <code>-allow</code>{' '}
                  设置。
                </p>
              ) : (
                draft && (
                  <AccessFields
                    state={state}
                    draft={draft}
                    disabled={saving || !!stale}
                    edit={(next) => {
                      setDraft(next)
                      fail(undefined)
                      setSaved(false)
                    }}
                  />
                )
              )}
            </>
          )}
          {error && <p role="alert">{networkErrors[error]}</p>}
          {!loading && (
            <div className="access-actions">
              {error !== 'forbidden' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    fail(undefined)
                    setSaved(false)
                    setLoading(true)
                    refresh((n) => n + 1)
                  }}
                >
                  <RefreshCw size={15} aria-hidden />
                  刷新
                </button>
              )}
              <button type="button" onClick={dismiss} disabled={saving}>
                {saved ? '完成' : '关闭'}
              </button>
              {state && !state.managed && !saved && !stale && (
                <button
                  type="button"
                  className="action"
                  onClick={save}
                  disabled={!change || saving || !!stale}
                >
                  {saving
                    ? '正在保存…'
                    : draft?.mode === 'local'
                      ? '保存为仅本机'
                      : draft?.mode === 'custom'
                        ? '保存自定义范围'
                        : '保存局域网访问'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}

export function useNetworkAccess() {
  const [available, enable] = useState(false)
  const [dialog, open] = useState(false)
  useEffect(() => {
    if (!localNetworkOrigin(location)) return
    return readSettings((result) => {
      if ('error' in result && result.error === 'forbidden') return
      enable(true)
    })
  }, [])
  const entry = available && (
    <button
      type="button"
      className="menu-item"
      aria-haspopup="dialog"
      data-dismiss
      onClick={() => open(true)}
    >
      <Network size={18} aria-hidden />
      网络访问
    </button>
  )
  return { entry, dialog: dialog && <NetworkDialog close={() => open(false)} /> }
}
