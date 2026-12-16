import { useId, type ReactNode } from 'react'
import { ArrowUpRight, ArrowDownWideNarrow, Check, LayoutGrid, List, Search, X } from 'lucide-react'
import { Popover } from '@pulse/ui'
import { leadingHost, orderTitles, type HostRow, type DeviceOrder } from './fleet'
import { fmt, percent, time, shortName } from './model'
import { Rolling } from './Rolling'
import './fleet-view.css'
import { ClusterStatus } from './Hub'

function Bridge() {
  const id = useId()
  return (
    <svg className="fleet-bridge" viewBox="0 0 340 112" fill="none" aria-hidden>
      <defs>
        <linearGradient id={id}>
          <stop stopColor="var(--aqua)" stopOpacity="0" />
          <stop offset=".34" stopColor="var(--aqua)" />
          <stop offset=".68" stopColor="var(--iris)" />
          <stop offset="1" stopColor="var(--iris)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1].map((layer) => (
        <g key={layer} stroke={'url(#' + id + ')'} strokeWidth=".9" opacity={layer ? 0.36 : 0.59}>
          {Array.from({ length: 21 }, (_, i) => (
            <path
              key={i}
              d={
                layer
                  ? 'M0 72 C 80 ' +
                    (100 - i * 3) +
                    ' 103 ' +
                    (20 - i * 2) +
                    ' 175 53 S 258 ' +
                    (102 - i * 1.9) +
                    ' 340 26'
                  : 'M0 86 C 74 ' +
                    (27 + i * 4) +
                    ' 100 ' +
                    (-30 + i * 4) +
                    ' 175 53 S 263 ' +
                    (76 + i * 3) +
                    ' 340 24'
              }
            />
          ))}
        </g>
      ))}
    </svg>
  )
}

type FleetControlsProps = {
  rows: HostRow[]
  eligible: HostRow[]
  quiet: boolean
  missing: boolean
  setMissing: (n: boolean) => void
  query: string
  filter: (q: string) => void
  minimum: string
  setMinimum: (v: string) => void
  order: DeviceOrder
  sort: (v: DeviceOrder) => void
  compact: boolean
  toggle: (v: boolean) => void
  add: ReactNode
}

export function FleetControls({
  rows,
  eligible,
  quiet,
  missing,
  setMissing,
  query,
  filter,
  minimum,
  setMinimum,
  order,
  sort,
  compact,
  toggle,
  add,
}: FleetControlsProps) {
  const online = rows.filter((r) => r.online).length
  const free = leadingHost(rows, 'free')
  const busy = leadingHost(rows, 'gpu')
  const absent = rows.length - online
  const sharedOnly =
    rows.some((r) => r.online && r.unified) && !rows.some((r) => r.online && r.dedicated.length)
  return (
    <>
      <section className="fleet-summary panel" aria-label="全部设备概况" data-still={quiet}>
        <Bridge />
        <div>
          <span>{quiet ? '上次在线' : '在线设备'}</span>
          <strong>
            {online}
            <small> / {rows.length} 台</small>
          </strong>
          {absent || missing ? (
            <button
              className="fleet-attention"
              aria-pressed={missing}
              onClick={() => setMissing(!missing)}
            >
              {missing ? '查看全部设备' : absent + ' 台未更新'}
            </button>
          ) : (
            <small>{quiet ? '更新已暂停' : '全部已连接'}</small>
          )}
        </div>
        <div>
          <span>单卡可用显存最多</span>
          <strong>
            <Rolling text={fmt(free?.free)} />
            {free && <small> GiB</small>}
          </strong>
          <small>
            {free
              ? free.title + ' · GPU ' + free.largest?.index
              : sharedOnly
                ? '统一内存不计入'
                : '暂无可用读数'}
          </small>
        </div>
        <div>
          <span>GPU 负载最高</span>
          <strong>
            <Rolling text={fmt(busy?.gpu)} />
            {busy && <small> %</small>}
          </strong>
          <small>{busy?.title ?? '暂无可用读数'}</small>
        </div>
      </section>
      <ClusterStatus rows={rows} eligible={eligible} minimum={minimum} paused={quiet} />
      <div className="fleet-controls">
        <div className="fleet-filter">
          <Search size={16} aria-hidden />
          <input
            type="search"
            aria-label="搜索设备"
            placeholder="名称、系统、IP 或型号"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          {query && (
            <button aria-label="清除设备搜索" onClick={() => filter('')}>
              <X size={16} />
            </button>
          )}
        </div>
        <label className="fleet-min">
          <span>
            <span className="fleet-single">单卡</span>可用 ≥
          </span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            placeholder="不限"
            aria-label="最低单卡可用显存 GiB"
            value={minimum}
            onChange={(e) => setMinimum(e.currentTarget.valueAsNumber >= 0 ? e.currentTarget.value : '')}
          />{' '}
          GiB
        </label>
        <Popover
          label={'设备排序 · ' + orderTitles[order]}
          align="left"
          className="fleet-sort"
          trigger={
            <>
              <ArrowDownWideNarrow size={16} />
              <span>{orderTitles[order]}</span>
            </>
          }
        >
          {(Object.keys(orderTitles) as DeviceOrder[]).map((k) => (
            <button
              key={k}
              className="menu-item"
              data-dismiss
              aria-pressed={order === k}
              onClick={() => sort(k)}
            >
              {orderTitles[k]}
              {k !== 'default' && ' ↓'}
              {order === k && <Check size={15} />}
            </button>
          ))}
        </Popover>
        <div role="group" aria-label="设备视图" className="fleet-switch">
          <button
            aria-pressed={!compact}
            aria-label="设备卡片"
            title="卡片"
            onClick={() => toggle(false)}
          >
            <LayoutGrid size={17} />
          </button>
          <button
            aria-pressed={compact}
            aria-label="对比列表"
            title="对比列表"
            onClick={() => toggle(true)}
          >
            <List size={18} />
          </button>
        </div>
        {add}
      </div>
    </>
  )
}

export function CompareRow({ row, quiet, action }: { row: HostRow; quiet: boolean; action?: ReactNode }) {
  const { peer, local, online, stale, title, gpu, cpu, largest, free } = row
  const label = quiet
    ? '暂停更新'
    : !peer.live
      ? '未收到快照'
      : stale
        ? '采样未更新'
        : local
          ? '当前主机'
          : '已连接'
  const card = largest ?? row.dedicated[0] ?? peer.live?.gpus?.[0]
  const s = peer.live?.system
  const sharedOnly = row.unified && !row.dedicated.length
  const link = local ? '#overview' : 'http://' + peer.address + '/#overview'
  return (
    <section className="fleet-compare" data-online={online && !quiet}>
      <div className="fleet-who">
        <strong>{title}</strong>
        {row.identity && <span>{row.identity}</span>}
        <span>
          {peer.group && peer.group + ' · '}
          {peer.address}
        </span>
        <small>
          {label} {peer.live && ' · ' + time(peer.live.time)}
        </small>
      </div>
      <div>
        <span>{sharedOnly ? 'GPU 内存' : '单卡可用显存'}</span>
        <strong>{sharedOnly ? '与 CPU 共享' : free != null ? fmt(free) + ' GiB' : '—'}</strong>
        <small>{card ? 'GPU ' + card.index + ' · ' + shortName(card.name) : '—'}</small>
      </div>
      <div>
        <span>GPU 最高负载</span>
        <strong>{percent(gpu)}</strong>
      </div>
      <div>
        <span>CPU 负载</span>
        <strong>{percent(cpu)}</strong>
      </div>
      <div>
        <span>{row.unified ? '统一内存占用' : '内存占用'}</span>
        <strong>{s?.values.ram != null ? fmt(s.values.ram) + ' GiB' : '—'}</strong>
        {row.unified && s && s.total > 0 && <small>共 {fmt(s.total)} GiB</small>}
      </div>
      <div className="fleet-links">
        {action}
        {s && (
          <a
            className="link"
            href={link}
            target={local ? undefined : '_blank'}
            rel="noopener noreferrer"
            aria-label={'查看总览 ' + title}
          >
            总览 <ArrowUpRight size={15} />
          </a>
        )}
      </div>
    </section>
  )
}
