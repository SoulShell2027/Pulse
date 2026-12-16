import { useState, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronUp, GripVertical, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { Help } from './Help'
import { orderTitles, type DeviceOrder, type HostRow } from './fleet'
import {
  arrangeHosts,
  defaultSpace,
  densityLabels,
  moveHost,
  parseSpace,
  remapHost,
  spaceKey,
  type Density,
  type DeviceSpace,
} from './spaceOrder'
import './space-editor.css'

const preference = 'pulse.devices.space.v1'

export function useDeviceSpace() {
  const [space, set] = useState(() => {
    try {
      return parseSpace(localStorage.getItem(preference))
    } catch {
      return defaultSpace
    }
  })
  const [temporary, report] = useState(false)
  function save(next: DeviceSpace) {
    set(next)
    try {
      if (next.density === 'normal' && !next.order.length) localStorage.removeItem(preference)
      else localStorage.setItem(preference, JSON.stringify(next))
      report(false)
    } catch {
      report(true)
    }
  }
  function changeAddress(from: string, to?: string) {
    const order = remapHost(space.order, from, to)
    if (order !== space.order) save({ ...space, order })
  }
  return { space, temporary, save, changeAddress }
}

type Props = {
  hosts: HostRow[]
  order: DeviceOrder
  restoreOrder: () => void
  layout: ReturnType<typeof useDeviceSpace>
}

export function SpaceControl(props: Props) {
  const [open, show] = useState(false)
  return (
    <>
      <button
        type="button"
        className="space-trigger"
        aria-label="空间布局"
        title="空间布局"
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <SlidersHorizontal aria-hidden size={17} />
        <span>布局</span>
      </button>
      {open && <SpaceEditor {...props} close={() => show(false)} />}
    </>
  )
}

function SpaceEditor({
  hosts,
  order,
  restoreOrder,
  layout: { space, temporary, save },
  close,
}: Props & { close: () => void }) {
  const [status, announce] = useState('')
  const [drag, setDrag] = useState('')
  const [over, setOver] = useState('')
  // Always edit the complete fleet, even when the dashboard is filtered.
  const rows = arrangeHosts(hosts, space.order)
  const keys = rows.map(spaceKey)
  const last = rows.length - 1
  function move(from: number, to: number, focus?: HTMLElement) {
    const next = moveHost(keys, from, to)
    if (next === keys) return
    save({ ...space, order: next })
    announce(rows[from].title + ' 已移至第 ' + (to + 1) + ' 位')
    if (focus)
      requestAnimationFrame(() => {
        if (!focus.isConnected) return
        focus.focus({ preventScroll: true })
        focus.scrollIntoView({ block: 'nearest' })
      })
  }
  function keyboard(e: KeyboardEvent<HTMLButtonElement>, from: number) {
    if (!e.altKey) return
    const to =
      e.key === 'ArrowUp'
        ? from - 1
        : e.key === 'ArrowDown'
          ? from + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : undefined
    if (to == null) return
    e.preventDefault()
    move(from, to, e.currentTarget)
  }
  function endDrag() {
    setDrag('')
    setOver('')
  }
  function reset() {
    save(defaultSpace)
    announce('已恢复标准密度和默认排列')
  }
  return (
    <Dialog
      title="空间布局"
      color="var(--aqua)"
      close={close}
      toolbar={
        <div className="space-options">
          <div role="group" aria-label="显示密度" className="space-density">
            {(Object.keys(densityLabels) as Density[]).map((density) => (
              <button
                type="button"
                key={density}
                aria-pressed={space.density === density}
                onClick={() => save({ ...space, density })}
              >
                <span aria-hidden className="space-pattern" data-size={density}>
                  {Array.from(
                    { length: density === 'airy' ? 2 : density === 'normal' ? 4 : 6 },
                    (_, i) => (
                      <i key={i} />
                    ),
                  )}
                </span>
                {densityLabels[density]}
              </button>
            ))}
          </div>
          <p role="status">
            {temporary ? '浏览器无法保存设置，布局仅在当前页面生效。' : '即时生效，仅保存在此浏览器。'}
          </p>
        </div>
      }
    >
      <div className="space-heading">
        <h3>全部设备 · {rows.length}</h3>
        <Help title="调整设备顺序" hint="拖动设备或点上下箭头调整顺序。">
          <p>卡片和对比列表共用同一套排列。搜索和分组只会隐藏不匹配的设备，当前布局保留。</p>
          <p>聚焦移动按钮后，按 Alt 加上下方向键可连续移动。按 Alt 加 Home 或 End 可移至首位或末位。</p>
        </Help>
        <button
          className="link"
          type="button"
          disabled={space.density === 'normal' && !space.order.length}
          onClick={reset}
        >
          <RotateCcw size={14} aria-hidden />
          恢复默认
        </button>
      </div>
      {order !== 'default' && (
        <p className="space-order-notice">
          当前按{orderTitles[order]}排序。
          <button className="link" type="button" onClick={restoreOrder}>
            使用手动排列
          </button>
        </p>
      )}
      <span className="space-announcement" role="status">
        {status}
      </span>
      <ol className="space-order" aria-label="设备默认顺序">
        {rows.map((row, i) => {
          const key = keys[i]
          return (
            <li
              key={key}
              data-moving={drag === key}
              data-drop={over === key && drag !== key}
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setOver(key)
              }}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                move(keys.indexOf(drag), i)
                endDrag()
              }}
            >
              <span
                aria-hidden
                draggable
                className="space-handle"
                title="拖动排序"
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(i + 1))
                  setDrag(key)
                }}
                onDragEnd={endDrag}
              >
                <GripVertical size={16} />
              </span>
              <div>
                <strong>{row.title}</strong>
                <small>
                  {[
                    row.local ? '本机' : row.peer.group,
                    row.peer.address === row.title ? '' : row.peer.address,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              {([-1, 1] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  aria-label={(delta < 0 ? '上移 ' : '下移 ') + row.title}
                  aria-disabled={delta < 0 ? i === 0 : i === last}
                  onClick={(e) => move(i, i + delta, e.currentTarget)}
                  onKeyDown={(e) => keyboard(e, i)}
                >
                  {delta < 0 ? (
                    <ChevronUp aria-hidden size={17} />
                  ) : (
                    <ChevronDown aria-hidden size={17} />
                  )}
                </button>
              ))}
            </li>
          )
        })}
      </ol>
    </Dialog>
  )
}
