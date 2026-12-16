import { useState, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { Gauge, Glyph, Dialog } from '@pulse/ui'
import {
  AppWindow,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Search,
  Terminal,
  Code2,
  Globe,
  Box,
  Monitor,
  Wifi,
  ChevronsUpDown,
  X,
  ArrowDownWideNarrow,
} from 'lucide-react'
import { fmt, percent, memory, duration, time, type Proc, type GPU, type Sys, type Data } from './model'
import type { View } from './Trends'
import { ProcessBand } from './Band'
import { Help } from './Help'
import { Rolling } from './Rolling'
import { GpuArt } from './GpuArt'
import { EngineBars } from './Hardware'
import { engines, metrics, type Engine } from './model'
import { boardTitle } from './sensorDisplay'

function List({ items }: { items: [string, string][] }) {
  return (
    <dl className="facts">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
function disks(s: Sys) {
  return s.disks.map((d) => (
    <div className="volume" key={d.letter}>
      <div>
        <span>{d.letter} 盘</span>
        <span>
          {fmt(d.used)} / {fmt(d.total)} GiB
        </span>
      </div>
      <Gauge
        value={(d.used / d.total) * 100}
        color={d.used / d.total > 0.9 ? 'var(--orange)' : 'var(--cyan)'}
      />
    </div>
  ))
}
export function HostInfo({ data, gpu, close }: { data: Data; gpu?: GPU; close: () => void }) {
  const s = data.live.system
  const board = boardTitle(s.board)
  return (
    <Dialog title="设备信息" close={close}>
      {gpu && (
        <div className="device-image">
          <GpuArt pro={gpu.name.includes('PRO')} />
        </div>
      )}
      <List
        items={[
          ['主机', s.name],
          ['局域网地址', s.ip || '—'],
          ['运行时间', duration(s.uptime)],
          ['处理器', s.cpu + ' · ' + s.threads + ' 线程'],
          ['物理内存', fmt(s.total) + ' GiB'],
          ...(board ? [['主板', board] as [string, string]] : []),
          ...(s.board?.bios ? [['BIOS', s.board.bios] as [string, string]] : []),
        ]}
      />
      {gpu && (
        <>
          <h3>GPU {gpu.index}</h3>
          <List
            items={[
              ['型号', gpu.name],
              ['显存', fmt(gpu.total, 2) + ' GiB'],
              [
                '系统预留显存',
                gpu.values.reserved == null ? '—' : fmt(gpu.values.reserved * 1024, 0) + ' MiB',
              ],
              ['驱动版本', gpu.driver],
              ['性能状态', gpu.values.pstate != null ? 'P' + gpu.values.pstate : '—'],
              ['风扇转速', percent(gpu.values.fan, 0)],
              ['功耗上限', gpu.limit ? fmt(gpu.limit, 0) + ' W' : '—'],
              ['最高图形频率', gpu.maxClock ? fmt(gpu.maxClock, 0) + ' MHz' : '—'],
            ]}
          />
        </>
      )}
      <h3>本地存储</h3>
      {disks(s)}
      <small className="hint">
        采样时间 {time(data.live.time)} ·{' '}
        {data.persistent ? '已启用分层历史记录，最长保留 1 年' : '存储不可写，仅保留内存中的记录'}
      </small>
    </Dialog>
  )
}
export function Resources({ data, detail, onHost }: View & { onHost: () => void }) {
  const s = data.live.system,
    m = s.values,
    d = s.disks.find((x) => x.letter === 'C:') ?? s.disks[0]
  const useKB = (m.rx ?? 0) < 0.1 && (m.tx ?? 0) < 0.1
  return (
    <section className="panel resources">
      <div className="section-title">
        <h2>系统资源</h2>
        <button className="link" onClick={onHost}>
          设备信息
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="resources-list">
        <button className="resource" onClick={() => detail('cpu')}>
          <Glyph color="var(--blue)">
            <Cpu size={19} />
          </Glyph>
          <div>
            <div className="resource-label">
              <span>CPU</span>
              <strong>{percent(m.cpu)}</strong>
            </div>
            <Gauge value={m.cpu || 0} color="var(--blue)" />
          </div>
        </button>
        <button className="resource" onClick={() => detail('ram')}>
          <Glyph color="var(--violet)">
            <MemoryStick size={19} />
          </Glyph>
          <div>
            <div className="resource-label">
              <span>内存</span>
              <strong>
                {fmt(m.ram)} <em>/ {fmt(s.total)} GiB</em>
              </strong>
            </div>
            <Gauge value={((m.ram || 0) / s.total) * 100} color="var(--violet)" />
          </div>
        </button>
        {d && (
          <button className="resource" onClick={onHost}>
            <Glyph color="var(--cyan)">
              <HardDrive size={19} />
            </Glyph>
            <div>
              <div className="resource-label">
                <span>磁盘 {d.letter}</span>
                <strong>
                  {fmt(d.used, 0)} <em>/ {fmt(d.total, 0)} GiB</em>
                </strong>
              </div>
              <Gauge
                value={(d.used / d.total) * 100}
                color={d.used / d.total > 0.9 ? 'var(--orange)' : 'var(--cyan)'}
              />
            </div>
          </button>
        )}
        <div className="resource">
          <Glyph color="var(--green)">
            <Wifi size={19} />
          </Glyph>
          <div className="resource-label network">
            <span>网络</span>
            <button
              onClick={() => detail('rx')}
              title="网络下行"
              aria-label={'网络下行 ' + fmt(m.rx, 2) + ' MiB/s'}
            >
              <ArrowDown color="var(--green)" size={14} />
              {m.rx == null ? '—' : fmt(m.rx * (useKB ? 1024 : 1), useKB ? 1 : 2)}
            </button>
            <button
              onClick={() => detail('tx')}
              title="网络上行"
              aria-label={'网络上行 ' + fmt(m.tx, 2) + ' MiB/s'}
            >
              <ArrowUp color="var(--blue)" size={14} />
              {m.tx == null ? '—' : fmt(m.tx * (useKB ? 1024 : 1), useKB ? 1 : 2)}{' '}
              <em>{useKB ? 'KiB/s' : 'MiB/s'}</em>
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}

const iconSet = [
  [/python|pythonw|uvicorn/i, Code2, 'var(--blue)'],
  [/chrome|browser|firefox|edge/i, Globe, 'var(--green)'],
  [/cmd|powershell|terminal/i, Terminal, 'var(--violet)'],
  [/dwm|system|logonui/i, Monitor, 'var(--cyan)'],
  [/blender|comfy/i, Box, 'var(--orange)'],
  [/service|host/i, Network, 'var(--muted)'],
] as const
function AppIcon({ name }: { name: string }) {
  const [, Icon, color] = iconSet.find(([re]) => re.test(name)) || [null, AppWindow, 'var(--muted)']
  return (
    <Glyph color={color}>
      <Icon size={17} />
    </Glyph>
  )
}
type Sort = 'name' | 'pid' | 'gpu' | 'memory' | 'shared'
const cols: { id: Sort; title: string }[] = [
  { id: 'name', title: '进程名称' },
  { id: 'pid', title: 'PID' },
  { id: 'gpu', title: 'GPU' },
  { id: 'memory', title: '专用显存' },
  { id: 'shared', title: '共享内存' },
]
// FLIP only changed rows. Use offsets in the table, independent of page scroll.
function useRows(query: string) {
  const table = useRef<HTMLTableElement>(null)
  const frame = useRef(new Map<string, { top: number; node: HTMLTableRowElement }>())
  const filter = useRef(query)
  useLayoutEffect(() => {
    const host = table.current!
    const rows = Array.from(host.tBodies[0].rows)
    const next = new Map(rows.map((row) => [row.dataset.key!, { top: row.offsetTop, node: row }]))
    const prev = frame.current
    frame.current = next
    const changed = filter.current !== query
    filter.current = query
    if (
      changed ||
      !prev.size ||
      !next.size ||
      document.hidden ||
      document.documentElement.dataset.rest === 'true' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const ease = 'cubic-bezier(.18,.81,.25,1)'
    const base = host.getBoundingClientRect().top
    for (const [id, { node, top }] of next) {
      const before = prev.get(id)
      if (base + top < -100 || base + top > innerHeight + 100) continue
      if (!before)
        node.animate(
          [
            { opacity: 0, transform: 'translateY(7px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 390, easing: ease },
        )
      else if (before.top !== top)
        node.animate([{ transform: 'translateY(' + (before.top - top) + 'px)' }, { transform: 'none' }], {
          duration: 440,
          easing: ease,
        })
    }
    for (const [id, { node, top }] of prev) {
      if (next.has(id) || base + top < -100 || base + top > innerHeight) continue
      const ghost = document.createElement('table')
      ghost.ariaHidden = 'true'
      ghost.inert = true
      ghost.className = 'leaving-row'
      ghost.style.top = top + 'px'
      ghost.createTBody().append(node.cloneNode(true))
      host.parentElement?.append(ghost)
      const fade = ghost.animate([{ opacity: 0.5 }, { opacity: 0, transform: 'translateX(12px)' }], {
        duration: 210,
      })
      fade.onfinish = fade.oncancel = () => ghost.remove()
    }
  })
  return table
}

function Level({
  width,
  text,
  relative = false,
}: {
  width: number | null
  text: string
  relative?: boolean
}) {
  return (
    <span className="level" title={relative ? '条长相对当前显存占用最高的进程' : undefined}>
      <Rolling text={text} />
      {width != null && (
        <i aria-hidden="true">
          <b style={{ width: Math.min(100, Math.max(0, width)) + '%' }} />
        </i>
      )}
    </span>
  )
}

export function Processes({ data, more }: { data: Data; more?: () => void }) {
  const [kind, setKind] = useState<Engine | 'all' | 'resident'>('all')
  const [sort, setSort] = useState<Sort>('memory'),
    [desc, reverse] = useState(true),
    [query, search] = useState(''),
    [selected, pick] = useState<Proc>()
  const table = useRows(query + ':' + kind)
  const all = data.live.processes
  const maxMiB = Math.max(1, ...all.map((p) => p.memory))
  const items = all
    .filter(
      (p) =>
        kind === 'all' ||
        (kind === 'resident' ? (p.idleSeconds ?? 0) >= 60 : (p.engines?.[kind] ?? 0) > 0),
    )
    .filter((row) => (row.name + ' ' + row.pid).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      const x = a[sort] ?? -1,
        y = b[sort] ?? -1
      return (
        (desc ? -1 : 1) * (typeof x === 'string' ? x.localeCompare(String(y)) : Number(x) - Number(y)) ||
        a.pid - b.pid
      )
    })
  const active = selected
    ? all.find((row) => row.pid === selected.pid && row.name === selected.name)
    : null
  const info = active ?? selected
  const toggle = (key: Sort) => {
    reverse(sort === key ? !desc : key !== 'name')
    setSort(key)
  }
  const Arrow = desc ? ArrowDown : ArrowUp
  return (
    <>
      {!more && <ProcessBand list={all} pick={pick} />}
      <section className={'panel processes ' + (more ? 'compact' : '')}>
        <div className="section-title">
          <div className="instrument-heading">
            <h2>
              GPU 进程
              <span className="count">
                {query || kind !== 'all' ? items.length + ' / ' : ''}
                {all.length}
              </span>
            </h2>
            {!more && (
              <Help title="GPU 进程读数" hint="统计所有显卡，GPU 利用率取进程最忙的引擎。">
                <p>
                  <strong>GPU</strong>{' '}
                  一栏显示进程在所有显卡上最忙的引擎利用率。选中某个引擎可以查看正在使用它的进程。
                </p>
                <p>
                  <strong>显存条</strong>{' '}
                  以占用专用显存最多的进程为基准。多个进程可能共用资源，直接相加会重复计数。
                </p>
                <p>
                  <strong>显存驻留</strong> 筛出专用显存占用至少 256 MiB、最忙引擎利用率持续低于 1% 达 60
                  秒的进程。模型缓存也可能符合条件。
                </p>
              </Help>
            )}
          </div>
          {more ? (
            <button className="link" onClick={more}>
              查看全部
              <ChevronRight size={14} />
            </button>
          ) : (
            <label className="search">
              <Search size={16} />
              <input
                aria-label="搜索进程或 PID"
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="搜索进程或 PID"
              />
              {query && (
                <button onClick={() => search('')} aria-label="清除搜索">
                  <X size={15} />
                </button>
              )}
            </label>
          )}
        </div>
        {!more && (
          <div className="categories process-filters" role="group" aria-label="按活动引擎筛选">
            {(['all', ...engines, 'resident'] as const).map((id) => (
              <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
                {id === 'all' ? '全部' : id === 'resident' ? '显存驻留' : metrics[id].title}
              </button>
            ))}
          </div>
        )}
        {!more && (
          <div className="sort-controls">
            <label>
              <ArrowDownWideNarrow size={17} />按
              <select
                aria-label="选择进程排序方式"
                value={sort}
                onChange={(e) => toggle(e.target.value as Sort)}
              >
                {cols.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => reverse((v) => !v)}>
              <Arrow size={16} />
              {desc ? '降序' : '升序'}
            </button>
          </div>
        )}
        <div className="table-wrap">
          <table ref={table}>
            <thead>
              <tr>
                {cols.slice(0, more ? 4 : 5).map(({ id, title }) => (
                  <th
                    key={id}
                    className={id}
                    aria-sort={sort === id ? (desc ? 'descending' : 'ascending') : 'none'}
                  >
                    <button onClick={() => toggle(id)}>
                      {title}
                      {sort === id ? (
                        <Arrow size={13} color="var(--blue)" />
                      ) : !more ? (
                        <ChevronsUpDown size={13} />
                      ) : (
                        <ArrowUpDown size={11} />
                      )}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.slice(0, more ? 4 : undefined).map((p) => (
                <tr
                  key={p.pid + p.name}
                  data-key={p.pid + p.name}
                  style={{ '--activity': Math.max(0, Math.min(1, (p.gpu ?? 0) / 100)) } as CSSProperties}
                  onClick={(e) => {
                    e.currentTarget.querySelector('button')?.focus({ preventScroll: true })
                    pick(p)
                  }}
                >
                  <td className="name">
                    <button className="process-name" title={p.name} onClick={() => pick(p)}>
                      <AppIcon name={p.name} />
                      <span>{p.name}</span>
                    </button>
                  </td>
                  <td className="pid">
                    <span className="cell-label">PID </span>
                    {p.pid}
                  </td>
                  <td className="gpu">
                    <span className="cell-label">GPU </span>
                    <Level width={p.gpu} text={percent(p.gpu)} />
                  </td>
                  <td className="memory">
                    <span className="cell-label">专用显存 </span>
                    <Level relative width={(100 * p.memory) / maxMiB} text={memory(p.memory)} />
                  </td>
                  {!more && (
                    <td className="shared">
                      <span className="cell-label">共享内存 </span>
                      <Rolling text={memory(p.shared)} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && (
          <div className="empty">
            {!data.live.counters
              ? 'Windows GPU 计数器暂不可用'
              : query || kind !== 'all'
                ? '未找到匹配的进程'
                : '暂无使用 GPU 的进程'}
          </div>
        )}
        {info && (
          <Dialog title="进程详情" close={() => pick(undefined)}>
            <div className="process-title">
              <AppIcon name={info.name} />
              {info.name}
            </div>
            {info.gpu != null && <Gauge value={info.gpu} color="var(--blue)" />}
            <List
              items={[
                ['进程 ID', String(info.pid)],
                ['最忙 GPU 引擎', percent(info.gpu)],
                ['专用显存', memory(info.memory)],
                ['共享内存', memory(info.shared)],
              ]}
            />
            {info.engines && <EngineBars values={info.engines} />}
            {info.idleSeconds != null && (
              <p className="instrument-note">持有显存且引擎低负载已持续 {duration(info.idleSeconds)}</p>
            )}
            <p className="explain">
              {active
                ? 'Windows 性能计数器 · 所有显卡'
                : '进程已退出或不再使用 GPU，显示最后一次选中的记录。'}
            </p>
          </Dialog>
        )}
      </section>
    </>
  )
}
