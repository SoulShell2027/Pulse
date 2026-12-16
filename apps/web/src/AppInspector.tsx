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
} from 'lucide-react'
import { Dialog, Segment } from '@pulse/ui'
import { AppActivity, Timeline } from './AppActivity'
import { Help } from './Help'
import { type Data, duration, time } from './model'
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
      <p className="app-note">更改只保存在当前浏览器。</p>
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
        (!p.started || !first.started || p.started === first.started) &&
        (!first.started || first.started <= data.live.time) &&
        p.name.toLowerCase().replace(/\.exe$/, '') === e.process.toLowerCase().replace(/\.exe$/, ''),
    )
  const owner = e.process || '未知进程'
  const uptime = first?.started && a.now >= first.started ? (a.now - first.started) / 1000 : undefined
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
                    : '未找到原入口，应用可能已停止监听或更换了地址。'}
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
                    <Help title="访问验证" hint="监听范围和主机响应都不能保证当前设备可访问。">
                      <p>
                        「绑定」是主机实际监听的地址。打开网页时，浏览器使用对应的具体地址。防火墙或路由仍可能阻止访问。
                      </p>
                      <p>
                        「当前连接」表示你正通过这个入口访问看板。「主机响应」只说明主机收到了 HTTP
                        响应，错误状态码也算响应。
                      </p>
                      {e.rows.some((r) => r.check) && a.local && e.protocol !== 'tcp' && (
                        <p>「从主机验证」向主机自身的回环地址发送 HEAD 请求，结果保留 1 分钟。</p>
                      )}
                    </Help>
                  </h3>
                  {rule && (
                    <p className="app-note">
                      主机配置 · {rule.name} · {rule.protocol.toUpperCase()}
                      {(e.pref.name || e.pref.protocol) && ' · 浏览器优先使用自定义设置'}
                    </p>
                  )}
                  {rows.map((r) => {
                    const link = address(r, e, a)
                    const binding = socket(r.address, r.port)
                    const scheme = e.protocol,
                      check = recentCheck(r, scheme, a.checks, a.now)
                    return (
                      <div className="app-endpoint" key={r.address}>
                        <div className="app-endpoint-head">
                          <span className="app-scope" data-scope={r.scope}>
                            {scopeNames[r.scope]}
                            {r.adapter ? ' · ' + r.adapter : ''}
                          </span>
                          <span>{protocolName(e, r, a)}</span>
                        </div>
                        <div className="app-endpoint-line">
                          <strong>{link ?? binding}</strong>
                          <Launch inDialog e={e} a={a} row={r} />
                        </div>
                        {link && link !== binding && <p>绑定 {binding}</p>}
                        <div className="app-validation">
                          <span>{webStatus(e, r, a)}</span>
                          {check && !a.stale && (
                            <>
                              {!!check.code && check.latencyMs != null && (
                                <span>{Math.round(check.latencyMs)} ms</span>
                              )}
                              <time>{time(check.time)}</time>
                            </>
                          )}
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
                  {e.protocol === 'tcp' ? (
                    <p className="app-note">
                      网页协议未确认。若有网页，可在「自定义应用」中选择 HTTP 或 HTTPS。
                    </p>
                  ) : (
                    !e.rows.every((r) => r.current) && (
                      <p className="app-note">即使主机收到响应，其他设备仍可能无法访问。</p>
                    )
                  )}
                </>
              )}
              {panel === 'process' && (
                <>
                  <h3>
                    <Activity size={18} /> 关联进程
                    <Help title="进程与进程树" hint="关联进程统计所有端口，进程树还包括运行中的子进程。">
                      <p>多个端口可能共用一个进程。这里显示整个进程的占用，缺少读数时显示「—」。</p>
                      {first.fileVersion && <p>文件版本来自 Windows 可执行文件，可能与应用版本不同。</p>}
                      <p>
                        进程树包括监听进程及仍在运行的子进程。工作集合计可能重复计算共享内存，显存只统计匹配到的进程。连接总数包括主动发起的连接。
                      </p>
                      <p>
                        专用显存持续占用至少 256 MiB 且最忙 GPU 引擎低于 1%，满 1
                        分钟后会提示「低活动显存驻留」。
                      </p>
                    </Help>
                  </h3>
                  <dl className="app-process-info">
                    <Pair name="进程">{owner}</Pair>
                    <Pair name="PID">{first.pid || '—'}</Pair>
                    {runtimeHint(first.process) && (
                      <Pair name="运行环境推测">{runtimeHint(first.process)}</Pair>
                    )}
                    {first.fileVersion && <Pair name="进程文件版本">{first.fileVersion}</Pair>}
                    {first.started != null && (
                      <Pair name="启动时间">
                        {new Date(first.started).toLocaleString('zh-CN', { hour12: false })}
                      </Pair>
                    )}
                    <Pair name="主进程已运行">
                      {uptime == null
                        ? '—'
                        : uptime >= 60
                          ? duration(uptime)
                          : Math.floor(uptime) + ' 秒'}
                    </Pair>
                  </dl>
                </>
              )}
              {panel !== 'access' && (
                <AppActivity
                  mode={panel}
                  preferred={preferred}
                  rows={rows}
                  process={process}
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
export function AppHelp() {
  return (
    <Help title="应用与访问范围" label="访问说明" hint="监听范围表示主机在哪些地址接收连接。">
      <p>
        <strong>监听范围</strong>
        「仅本机」指被监测的电脑。「指定网卡」只监听对应地址。「全部网卡」也可能无法从外网访问。
      </p>
      <p>
        <strong>验证</strong>主机可以验证部分网页入口。其他设备能否访问，取决于各自的网络环境。
      </p>
      <p>
        <strong>识别</strong>
        同一进程、同一端口合为一张卡片，列表逐条显示绑定地址。协议优先使用主机配置，推断结果标为「推测」。
      </p>
      <p>
        <strong>自定义</strong>
        可在详情修改名称、图标和协议。浏览器按主机、进程名、端口和绑定地址匹配设置。
      </p>
      <p>
        <strong>需关注</strong>包括完整采样中缺失的收藏、近一分钟无响应或返回 HTTP 5xx
        的入口、任务排队和低活动显存驻留。每个入口计一次。排队或模型缓存可能是正常现象。
      </p>
      <p>
        <strong>最高占用</strong>按进程树分别排名。GPU
        取最忙引擎，显存取专用显存合计。同一进程只显示一个入口。
      </p>
    </Help>
  )
}
