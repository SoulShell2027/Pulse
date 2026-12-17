import { memo, useState, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Glyph, Dialog } from '@pulse/ui'
import {
  AppWindow,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Network,
  Search,
  Terminal,
  Code2,
  Globe,
  Box,
  Monitor,
  ChevronsUpDown,
  X,
  ArrowDownWideNarrow,
} from 'lucide-react'
import { percent, memory, quantity, type Proc, type Data } from './model'
import { Band } from './Band'
import { isPulseProcess } from './AppIcons'
import { Help } from './Help'
import { Rolling } from './Rolling'
import './system-processes.css'

const iconSet = [
  [/python|pythonw|uvicorn/i, Code2, 'var(--blue)'],
  [/chrome|browser|firefox|edge/i, Globe, 'var(--green)'],
  [/cmd|powershell|terminal|bash|zsh/i, Terminal, 'var(--violet)'],
  [/dwm|system|logonui|launchd|WindowServer/i, Monitor, 'var(--cyan)'],
  [/blender|comfy/i, Box, 'var(--orange)'],
  [/service|host/i, Network, 'var(--muted)'],
] as const
export function AppIcon({ name }: { name: string }) {
  if (isPulseProcess(name))
    return (
      <Glyph color="var(--aqua)">
        <img src="/pulse.svg" style={{ width: '100%', height: '100%' }} alt="" />
      </Glyph>
    )
  const [, Icon, color] = iconSet.find(([re]) => re.test(name)) || [null, AppWindow, 'var(--muted)']
  return (
    <Glyph color={color}>
      <Icon size={17} />
    </Glyph>
  )
}
type Sort = 'name' | 'pid' | 'gpu' | 'memory' | 'shared' | 'cpu' | 'ram'
const gpuCols: { id: Sort; title: string }[] = [
  { id: 'name', title: '进程名称' },
  { id: 'pid', title: 'PID' },
  { id: 'gpu', title: 'GPU' },
  { id: 'memory', title: '专用显存' },
  { id: 'shared', title: '共享内存' },
]
// FLIP only changed rows. Use offsets in the table, independent of page scroll.
function useRows(query: string, light: boolean) {
  const table = useRef<HTMLTableElement>(null)
  const frame = useRef(new Map<string, { top: number; node: HTMLTableRowElement }>())
  const filter = useRef(query)
  useLayoutEffect(() => {
    if (light) {
      frame.current.clear()
      return
    }
    const host = table.current!
    const rows = Array.from(host.tBodies[0].rows)
    const next = new Map(rows.map((row) => [row.dataset.key!, { top: row.offsetTop, node: row }]))
    const prev = frame.current
    frame.current = next
    const changed = filter.current !== query
    filter.current = query
    if (
      changed ||
      document.querySelector('dialog[open]') ||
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
  light = false,
}: {
  width: number | null
  text: string
  relative?: boolean
  light?: boolean
}) {
  return (
    <span className="level" title={relative ? '条长相对当前显存占用最高的进程' : undefined}>
      {light ? <b className="rolling">{text}</b> : <Rolling text={text} />}
      {width != null && (
        <i aria-hidden="true">
          <b style={{ width: Math.min(100, Math.max(0, width)) + '%' }} />
        </i>
      )}
    </span>
  )
}

type ProcessProps = { data: Data; more?: () => void }
type PanelProps = ProcessProps & {
  pick: (p: Proc) => void
  help: ReactNode
  gpu?: { filter: string; rows: Proc[]; controls: ReactNode }
  children?: ReactNode
}

const systemCols: { id: Sort; title: string }[] = [
  { id: 'name', title: '进程名称' },
  { id: 'pid', title: 'PID' },
  { id: 'cpu', title: 'CPU' },
  { id: 'ram', title: '常驻内存' },
]
const ramText = (n?: number) => (n == null ? '—' : memory(n))
const procKey = (p: Proc) => [p.pid, p.started ?? '', p.name].join(':')
const humanName = (p: Proc) => p.name || '未识别进程'

type ProcessRowProps = {
  p: Proc
  pick: (p: Proc) => void
  gpu: boolean
  more: boolean
  maxMiB: number
  light: boolean
}

// Unix may return thousands of processes. Keep every row searchable and
// keyboard accessible, without running one animation for every digit.
const ProcessRow = memo(
  function ProcessRow({ p, pick, gpu, more, maxMiB, light }: ProcessRowProps) {
    return (
      <tr
        data-key={procKey(p)}
        style={
          {
            '--activity': Math.max(0, Math.min(1, ((gpu ? p.gpu : p.cpu) ?? 0) / 100)),
          } as CSSProperties
        }
        onClick={(e) => {
          e.currentTarget.querySelector('button')?.focus({ preventScroll: true })
          pick(p)
        }}
      >
        <td className="name">
          <button className="process-name" title={humanName(p)} aria-haspopup="dialog">
            {light ? <span className="process-dot" aria-hidden /> : <AppIcon name={p.name} />}
            <span>{humanName(p)}</span>
          </button>
        </td>
        <td className="pid">
          <span className="cell-label">PID </span>
          {p.pid}
        </td>
        {gpu ? (
          <>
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
          </>
        ) : (
          <>
            <td className="cpu">
              <span className="cell-label">CPU </span>
              <Level light={light} width={p.cpu ?? null} text={percent(p.cpu)} />
            </td>
            <td className="memory">
              <span className="cell-label">常驻内存 </span>
              <Level
                light={light}
                width={p.ram == null || !(maxMiB > 0) ? null : (100 * p.ram) / maxMiB}
                text={ramText(p.ram)}
              />
            </td>
          </>
        )}
      </tr>
    )
  },
  (before, after) =>
    !before.gpu &&
    !after.gpu &&
    before.light === after.light &&
    before.pick === after.pick &&
    before.maxMiB === after.maxMiB &&
    before.p.cpu === after.p.cpu &&
    before.p.ram === after.p.ram &&
    procKey(before.p) === procKey(after.p),
)

export function ProcessPanel({ data, more, pick, help, gpu, children }: PanelProps) {
  const [sort, setSort] = useState<Sort>(gpu ? 'memory' : 'cpu'),
    [desc, reverse] = useState(true),
    [query, search] = useState('')
  const { system, processes: all } = data.live
  const cols = gpu ? gpuCols : systemCols
  const maxMiB = gpu ? all.reduce((max, p) => Math.max(max, p.memory), 1) : system.total * 1024
  const filtered = Boolean(query || (gpu && gpu.filter !== 'all'))
  const needle = query.trim().toLowerCase()
  const items = (gpu?.rows ?? all)
    .filter((row) => (humanName(row) + ' ' + row.pid).toLowerCase().includes(needle))
    .sort((a, b) => {
      const x = a[sort],
        y = b[sort]
      if (x == null || y == null) return Number(x == null) - Number(y == null) || a.pid - b.pid
      return (
        (desc ? -1 : 1) * (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y)) ||
        a.pid - b.pid
      )
    })
  const light = !more && !gpu && items.length > 96
  const table = useRows(query + ':' + (gpu?.filter ?? 'system'), light)
  const toggle = (key: Sort) => {
    reverse(sort === key ? !desc : key !== 'name' && key !== 'pid')
    setSort(key)
  }
  const Arrow = desc ? ArrowDown : ArrowUp
  return (
    <section className={'panel processes ' + (more ? 'compact ' : '') + (gpu ? '' : 'system-processes')}>
      <div className="section-title">
        <div className="instrument-heading">
          <h2>
            {gpu ? 'GPU 进程' : '系统进程'}
            <span className="count">
              {filtered ? items.length + ' / ' : ''}
              {all.length}
            </span>
          </h2>
          {!more && help}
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
      {!more && gpu?.controls}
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
                  className={id === 'ram' ? 'memory' : id}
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
              <ProcessRow
                key={procKey(p)}
                p={p}
                pick={pick}
                gpu={!!gpu}
                more={!!more}
                maxMiB={maxMiB}
                light={light}
              />
            ))}
          </tbody>
        </table>
      </div>
      {!items.length && (
        <div className="empty">
          {!gpu && !all.length
            ? system.capabilities?.processes === 'permission'
              ? '当前权限无法读取进程'
              : '等待系统进程读数'
            : gpu && !data.live.counters
              ? 'Windows GPU 计数器暂不可用'
              : filtered
                ? '未找到匹配的进程'
                : '暂无使用 GPU 的进程'}
        </div>
      )}
      {children}
    </section>
  )
}

export function SystemProcesses({ data, more }: ProcessProps) {
  const [selected, pick] = useState<Proc>()
  const { system, processes: all } = data.live
  const current = selected && all.find((p) => procKey(p) === procKey(selected))
  const info = current ?? selected
  const peak = (k: 'cpu' | 'ram') =>
    all.reduce<Proc | undefined>(
      (leader, p) => ((p[k] ?? -1) > (leader?.[k] ?? -1) ? p : leader),
      undefined,
    )
  const apple = system.platform === 'darwin'
  return (
    <>
      {!more && (
        <Band label="进程概况">
          <div className="band-count">
            <span>可见进程</span>
            <strong>
              <Rolling text={String(all.length)} />
            </strong>
          </div>
          {(['cpu', 'ram'] as const).map((k) => {
            const p = peak(k)
            return (
              <button
                key={k}
                disabled={!p}
                onClick={() => p && pick(p)}
                title={p?.name}
                aria-haspopup="dialog"
              >
                <span>{k === 'cpu' ? '最高 CPU 占用' : '最高常驻内存'}</span>
                <strong>
                  <Rolling text={p ? (k === 'cpu' ? percent(p.cpu) : ramText(p.ram)) : '—'} />
                </strong>
                <small>{p ? humanName(p) : '暂无读数'}</small>
              </button>
            )
          })}
        </Band>
      )}
      <ProcessPanel
        data={data}
        more={more}
        pick={pick}
        help={
          <Help title="系统进程读数" hint="CPU 按整机折算，常驻内存包含共享页。">
            <p>
              CPU 占用按整台主机折算。
              {apple ? 'macOS 报告近期的平均占用。' : '首次采样需等待下一次读数才能计算 CPU 占用。'}
            </p>
            <p>
              常驻内存是进程当前驻留在物理内存中的部分，可能包含共享页。下方色条表示它占整机内存的比例。
            </p>
            <p>仅显示当前权限可见的进程。短横线表示读数暂不可用。</p>
          </Help>
        }
      >
        {info && (
          <Dialog title="进程详情" close={() => pick(undefined)}>
            <div className="process-title">
              <AppIcon name={info.name} />
              {humanName(info)}
            </div>
            <dl className="facts">
              <div>
                <dt>进程 ID</dt>
                <dd>{info.pid}</dd>
              </div>
              {info.started != null && info.started > 0 && (
                <div>
                  <dt>启动时间</dt>
                  <dd>{new Date(info.started).toLocaleString('zh-CN', { hourCycle: 'h23' })}</dd>
                </div>
              )}
              <div>
                <dt>CPU 占用</dt>
                <dd>{percent(info.cpu, 2)}</dd>
              </div>
              <div>
                <dt>常驻内存</dt>
                <dd>{quantity(info.ram, 'MiB', 2)}</dd>
              </div>
              {info.ram != null && system.total > 0 && (
                <div>
                  <dt>占{system.unifiedMemory ? '统一' : '物理'}内存</dt>
                  <dd>{percent((100 * info.ram) / (system.total * 1024), 2)}</dd>
                </div>
              )}
            </dl>
            <p className="explain" role="status">
              {current
                ? apple
                  ? 'macOS · ps'
                  : 'Linux · /proc'
                : '当前采样中已找不到该进程，显示选中时的读数。'}
            </p>
          </Dialog>
        )}
      </ProcessPanel>
    </>
  )
}
