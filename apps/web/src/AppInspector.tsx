import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  PencilLine,
  Star,
  Radio,
  Activity,
  CircleHelp,
} from 'lucide-react'
import { Dialog, Segment } from '@pulse/ui'
import { AppActivity, Timeline } from './AppActivity'
import { type Data, time, percent, memory } from './model'
import { AppIcon, appIcons, identifyApp, type AppIconKey } from './AppIcons'
import {
  scopeNames,
  socket,
  outcome,
  addressFor,
  verifyKey,
  recentCheck,
  hostAppFor,
  runtimeHint,
  protocolFor,
  type Protocol,
  type Listener,
  type Group,
  type Options,
  type Verification,
} from './appCatalog'

export type Entry = Group & {
  name: string
  icon: AppIconKey
  rank: number
  protocol: Protocol
  hint: boolean
  pref: Options
}
export type AppPanel = 'activity' | 'process' | 'access'
export type Actions = {
  local: boolean
  stale: boolean
  partial: boolean
  paused: boolean
  now: number
  checks: Record<string, Verification>
  toggle: (e: Entry) => void
  inspect: (e: Entry, row?: Listener, panel?: AppPanel) => void
  copy: (text: string) => Promise<boolean>
}
export function address(row: Listener, entry: Entry, actions: Actions) {
  return addressFor(row, entry.protocol, actions.local)
}
export function webStatus(e: Entry, row: Listener, a: Actions) {
  const url = address(row, e, a)
  if (a.stale) return '等待刷新'
  const result = outcome(row, e.protocol, a.checks, a.now)
  if (!url) return (row.scope === 'loopback' ? '仅主机可用' : '无可用地址') + ' · ' + result
  return result
}
export function protocolName(e: Entry, row: Listener, a: Actions) {
  const hint = e.hint && !recentCheck(row, e.protocol, a.checks, a.now)?.code
  return e.protocol.toUpperCase() + (hint ? ' · 推测' : '')
}
export function FavoriteButton({ e, a }: { e: Entry; a: Actions }) {
  return (
    <button
      type="button"
      className="app-tool app-star"
      onClick={() => a.toggle(e)}
      aria-label={(e.rank >= 0 ? '取消收藏 ' : '收藏 ') + e.name + ' ' + e.port}
      title={e.rank >= 0 ? '取消收藏' : '加入常用应用'}
      aria-pressed={e.rank >= 0}
    >
      <Star size={18} fill={e.rank >= 0 ? 'currentColor' : 'none'} />
    </button>
  )
}
export function Launch({
  e,
  row,
  a,
  small = false,
  inDialog = false,
}: {
  e: Entry
  row: Listener
  a: Actions
  small?: boolean
  inDialog?: boolean
}) {
  const url = address(row, e, a)
  const [copied, done] = useState(false)
  const open = url && !a.stale && e.protocol !== 'tcp'
  const label = e.name + ' ' + row.port
  const toCopy = url ?? socket(row.address, row.port)
  const copyTitle = url ? '复制地址' : '复制原始绑定'
  return (
    <div className="app-launch">
      <button
        className="app-tool"
        type="button"
        title={copied ? '已复制' : copyTitle + ' ' + toCopy}
        aria-label={copied ? '已复制' : copyTitle + ' ' + label}
        onClick={async () => {
          if (await a.copy(toCopy)) {
            done(true)
            window.setTimeout(() => done(false), 1700)
          }
        }}
      >
        {copied ? <Check size={17} /> : <Copy size={16} />}
      </button>
      {open ? (
        <a
          className="app-open"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={'打开 ' + label}
          title={'打开 ' + url}
        >
          {!small && '打开'}
          <ArrowUpRight size={16} />
        </a>
      ) : (
        !small &&
        !inDialog && (
          <button className="app-more" type="button" onClick={() => a.inspect(e, row, 'access')}>
            详情
          </button>
        )
      )}
    </div>
  )
}

function Editor({ e, save, back }: { e: Entry; save: (pref: Options) => void; back: () => void }) {
  const rule = hostAppFor(e)
  const original = identifyApp(e.process, e.product, rule?.name)
  const [name, setName] = useState(e.pref.name ?? '')
  const [icon, choose] = useState(e.pref.icon)
  const [protocol, setProtocol] = useState(e.pref.protocol)
  return (
    <form
      className="app-editor"
      onSubmit={(event) => {
        event.preventDefault()
        save({ name: name.trim() || undefined, icon, protocol })
      }}
    >
      <div className="app-edit-head">
        <AppIcon name={icon ?? original.icon} size={58} />
        <label>
          应用名称
          <input
            aria-label="应用名称"
            value={name}
            placeholder={original.name}
            onChange={(event) => setName(event.target.value)}
            maxLength={48}
            autoComplete="off"
          />
        </label>
      </div>
      {!e.rows.some((r) => r.current) && (
        <label className="app-protocol">
          访问协议
          <select
            aria-label="访问协议"
            value={protocol ?? 'auto'}
            onChange={(event) =>
              setProtocol(event.target.value === 'auto' ? undefined : (event.target.value as Protocol))
            }
          >
            <option value="auto">
              {rule ? '主机配置' : '自动识别'} · {protocolFor(e, {}).protocol.toUpperCase()}
            </option>
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="tcp">TCP · 仅查看</option>
          </select>
        </label>
      )}
      <h3>应用图标</h3>
      <div className="app-palette" role="group" aria-label="应用图标">
        {(Object.keys(appIcons) as AppIconKey[]).map((k) => (
          <button
            type="button"
            key={k}
            title={appIcons[k].label}
            aria-label={appIcons[k].label + '图标'}
            aria-pressed={(icon ?? original.icon) === k}
            onClick={() => choose(k)}
          >
            <AppIcon name={k} size={34} />
          </button>
        ))}
      </div>
      <p className="app-note">只保存在当前浏览器。名称、图标和协议随主机、进程名、端口与监听范围匹配。</p>
      <div className="app-editor-actions">
        <button
          className="link"
          type="button"
          onClick={() => {
            setName('')
            choose(undefined)
            setProtocol(undefined)
          }}
        >
          恢复默认
        </button>
        <button className="app-more" type="button" onClick={back}>
          取消
        </button>
        <button className="app-open" type="submit">
          保存
        </button>
      </div>
    </form>
  )
}

function Pair({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

export function AppInspector({
  data,
  e,
  a,
  preferred,
  initial,
  previousID,
  close,
  total,
  move,
  save,
  verify,
  pending,
}: {
  data: Data
  e: Entry
  a: Actions
  preferred?: string
  initial?: AppPanel
  previousID?: string
  close: () => void
  total: number
  move: (dir: number) => void
  save: (options: Options) => void
  verify: (row: Listener, scheme: Protocol) => Promise<string>
  pending: string
}) {
  const [editing, edit] = useState(false)
  const [panel, setPanel] = useState<AppPanel>(initial ?? 'activity')
  const [notice, inform] = useState('')
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => inform(''), 6000)
    return () => window.clearTimeout(id)
  }, [notice])
  const rows = [...e.rows].sort(
    (x, y) => Number(y.address === preferred) - Number(x.address === preferred),
  )
  const first = rows[0]
  const rule = hostAppFor(e)
  const process =
    first &&
    data.live.processes.find(
      (p) =>
        p.pid === first.pid &&
        (!first.started || first.started <= data.live.time) &&
        p.name.toLowerCase().replace(/\.exe$/, '') === e.process.toLowerCase().replace(/\.exe$/, ''),
    )
  const owner = e.process || '未知进程'
  return (
    <Dialog title={editing ? '自定义应用' : '应用详情'} close={close}>
      {editing ? (
        <Editor
          e={e}
          save={(p) => {
            save(p)
            edit(false)
            inform('')
          }}
          back={() => edit(false)}
        />
      ) : (
        <div className="app-inspector">
          <div className="app-identity">
            <AppIcon name={e.icon} size={58} />
            <div>
              <h2>{e.name}</h2>
              <p>
                {owner} · 端口 {e.port}
              </p>
            </div>
            <button
              type="button"
              className="app-tool"
              title="自定义应用"
              aria-label="自定义应用"
              onClick={() => edit(true)}
            >
              <PencilLine size={18} />
            </button>
            <FavoriteButton e={e} a={a} />
          </div>
          {e.rank >= 0 && total > 1 && (
            <div className="app-rank">
              <span>常用应用 · 第 {e.rank + 1} 位</span>
              <button
                className="app-tool"
                aria-label="向前移动"
                disabled={e.rank === 0}
                onClick={() => move(-1)}
              >
                <ArrowUp size={17} />
              </button>
              <button
                className="app-tool"
                aria-label="向后移动"
                disabled={e.rank === total - 1}
                onClick={() => move(1)}
              >
                <ArrowDown size={17} />
              </button>
            </div>
          )}
          {!first ? (
            <>
              <p className="app-note">
                {a.stale
                  ? '采集已中断，正在等待更新。'
                  : a.partial
                    ? '本次采集不完整，暂时无法确认监听状态。'
                    : '本次采样未匹配到原入口。应用可能已停止监听，或更换了绑定地址。'}
              </p>
              {previousID && <Timeline id={previousID} paused={a.paused || a.stale} />}
            </>
          ) : (
            <>
              <Segment
                label="应用详情视图"
                options={[
                  ['activity', '运行记录'],
                  ['process', '进程资源'],
                  ['access', '监听与访问'],
                ]}
                value={panel}
                onChange={setPanel}
              />
              {panel === 'access' && (
                <>
                  <h3>
                    <Radio size={18} /> 监听与访问
                  </h3>
                  {rule && (
                    <p className="app-note">
                      主机配置 · {rule.name} · {rule.protocol.toUpperCase()}。
                      {(e.pref.name || e.pref.protocol) && '当前浏览器优先采用自定义设置。'}
                      实际可达性请查看各地址的验证状态。
                    </p>
                  )}
                  {rows.map((r) => {
                    const link = address(r, e, a)
                    const scheme = e.protocol,
                      check = recentCheck(r, scheme, a.checks, a.now)
                    return (
                      <div className="app-endpoint" key={r.address}>
                        <span className="app-scope" data-scope={r.scope}>
                          {scopeNames[r.scope]}
                          {r.adapter ? ' · ' + r.adapter : ''}
                        </span>
                        <div className="app-endpoint-line">
                          <strong>{link ?? socket(r.address, r.port)}</strong>
                          <Launch inDialog e={e} a={a} row={r} />
                        </div>
                        <p>
                          绑定 {socket(r.address, r.port)} · {protocolName(e, r, a)}
                        </p>
                        <div className="app-validation">
                          <span>
                            {webStatus(e, r, a)}
                            {check && !a.stale
                              ? (check.code && check.latencyMs != null
                                  ? ' · ' + Math.round(check.latencyMs) + ' ms'
                                  : '') +
                                ' · ' +
                                time(check.time)
                              : ''}
                          </span>
                          {r.check && link && scheme !== 'tcp' && a.local && (
                            <button
                              className="link"
                              disabled={!!pending || a.paused || a.stale}
                              onClick={async () => inform(await verify(r, scheme))}
                            >
                              {pending === verifyKey(r, scheme) ? '验证中…' : '从主机验证'}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {notice && (
                    <p role="status" className="app-note">
                      {notice}
                    </p>
                  )}
                  <p className="app-note">
                    {e.protocol === 'tcp'
                      ? 'TCP 监听未确认网页协议。已知提供网页时可在「自定义应用」中选择 HTTP 或 HTTPS。'
                      : e.rows.some((r) => r.check) && a.local
                        ? '手动验证只向主机自身的回环地址发送 HEAD 请求。响应码表示收到网页服务响应，结果保留 1 分钟。'
                        : '未验证的地址可能无法从当前设备访问。'}{' '}
                    监听全部网卡也可能受防火墙和路由限制。
                  </p>
                </>
              )}
              {panel === 'process' && (
                <>
                  <h3>
                    <Activity size={18} /> 关联进程
                  </h3>
                  <dl className="app-facts">
                    <Pair name="进程">{owner}</Pair>
                    <Pair name="PID">{first.pid || '—'}</Pair>
                    {runtimeHint(first.process) && (
                      <Pair name="运行环境推测">{runtimeHint(first.process)}</Pair>
                    )}
                    {first.fileVersion && <Pair name="进程文件版本">{first.fileVersion}</Pair>}
                    <Pair name="CPU 占用">{percent(first.cpu, 2)}</Pair>
                    <Pair name="内存工作集">{first.ram == null ? '—' : memory(first.ram)}</Pair>
                    {process && (
                      <>
                        <Pair name="最忙 GPU 引擎">{percent(process.gpu)}</Pair>
                        <Pair name="专用显存">{memory(process.memory)}</Pair>
                      </>
                    )}
                    {first.started != null && (
                      <Pair name="启动时间">
                        {new Date(first.started).toLocaleString('zh-CN', { hour12: false })}
                      </Pair>
                    )}
                  </dl>
                  <p className="app-note">
                    资源读数覆盖该进程的全部工作。不同端口可能属于同一进程，缺失读数显示为「—」。
                    {first.fileVersion && '版本来自 Windows 可执行文件，可能与所承载的应用版本不同。'}
                  </p>
                </>
              )}
              {panel !== 'access' && (
                <AppActivity
                  mode={panel}
                  preferred={preferred}
                  rows={rows}
                  at={a.now}
                  paused={a.paused}
                  offline={a.stale}
                />
              )}
            </>
          )}
        </div>
      )}
    </Dialog>
  )
}
export function AppHelp({ close }: { close: () => void }) {
  return (
    <Dialog title="应用与访问范围" close={close}>
      <div className="app-inspector app-help">
        <h3>
          <Radio size={18} /> 监听范围
        </h3>
        <p>
          仅本机指被监测的电脑。指定网卡只监听相应地址。全部网卡指该地址族的通配监听，无法据此判断外网能否访问。
        </p>
        <h3>
          <CircleHelp size={18} /> 如何识别
        </h3>
        <p>
          读取主机上的 TCP
          监听表和进程信息。同一进程在一个端口的多个绑定合成一张卡片，列表保留各个地址。匹配主机配置时，采用配置中的名称和协议。你可以在详情中自定义，设置仅在当前浏览器生效。
        </p>
        <p>
          根据端口或进程推测的网页协议带有「推测」标记。已知协议时可自行修改。列表里的地址是实际绑定，打开网页时使用可用的具体地址。
        </p>
        <h3>
          <Activity size={18} /> 从哪里验证
        </h3>
        <p>
          「当前连接」表示浏览器正在访问此看板。仅在本机查看时，可从详情手动验证部分本机 Web
          入口。主机上的响应不代表其他设备也能访问。未验证的入口会明确标记。
        </p>
        <h3>需要关注</h3>
        <p>
          完整采样中未匹配到的收藏、最近一分钟主机检查未收到响应或收到 HTTP 5xx
          的入口，以及有任务排队或低活动显存驻留的应用。每个入口只计一次，排队和模型缓存都可能是正常现象。
          点提示可查看对应绑定、进程树或运行记录。
        </p>
        <h3>资源占用</h3>
        <p>
          概况按已采到的进程树读数分别取最高值，GPU
          显示最忙引擎，显存显示专用显存合计。同一进程监听多个端口时只显示其中一个入口。
        </p>
      </div>
    </Dialog>
  )
}
