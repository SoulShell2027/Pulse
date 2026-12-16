import { useEffect, useId, useRef, useState } from 'react'
import { ArrowUpRight, Search, type LucideIcon } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { keys, metrics, value, type Data, type GPU, type Metric, type Page } from './model'
import './quick-find.css'

type Destination = { id: Page; title: string; label: string; Icon: LucideIcon }
type Result = { title: string; Icon: LucideIcon; hint: string; color?: string; choose: () => void }

const related: Record<Page, string> = {
  overview: '首页 三维 沉浸',
  devices: '主机 连接 添加设备 显存余量 算力中心 统一应用 历史对比 分组 异常中心 算力推荐',
  hardware: '主板 传感器 风扇 电压 内存条 硬盘 网卡 健康档案 温升基线',
  apps: '端口 服务 收藏 监听 需关注',
  processes: '程序 资源占用 PID',
  history: '曲线 对比 导出 CSV 时间回放',
  insights: '能耗 电费 高载 事件 报告 热力图',
}

export function QuickFind({
  data,
  gpu,
  pages,
  close,
  detail,
}: {
  data?: Data
  gpu?: GPU
  pages: Destination[]
  close: () => void
  detail: (metric: Metric) => void
}) {
  const [query, setQuery] = useState('')
  const [index, select] = useState(0)
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  const choice = useRef<(() => void) | undefined>(undefined)
  const terms = query.trim().toLowerCase().split(/\s+/)
  const match = (text: string) => terms.every((term) => text.toLowerCase().includes(term))
  const items: Result[] = []
  const common: Metric[] = ['gpu', 'temp', 'cpuTemp', 'power', 'vram', 'ram']
  for (const p of pages) {
    if (match(p.id + ' ' + p.title + ' ' + p.label + ' ' + related[p.id]))
      items.push({
        title: p.title,
        Icon: p.Icon,
        hint: '前往',
        choose: () => {
          location.hash = p.id
        },
      })
  }
  if (data)
    for (const k of query.trim() ? keys : common) {
      const m = metrics[k]
      const n = gpu?.values[k] ?? data.live.system.values[k]
      if ((n == null && !data.history.stats[k]) || !match(k + ' ' + m.title + ' ' + m.unit)) continue
      items.push({
        title: m.title,
        Icon: m.Icon,
        color: m.color,
        hint: n == null ? '—' : value(k, n) + ' ' + m.unit,
        choose: () => detail(k),
      })
    }
  const current = Math.min(index, items.length - 1)
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    document.getElementById(list + '-' + current)?.scrollIntoView({ block: 'nearest' })
  }, [current, query, list])

  return (
    <Dialog
      title="快速查找"
      color="var(--aqua)"
      close={() => {
        close()
        choice.current?.()
      }}
    >
      {(dismiss) => {
        function pick(i: number) {
          if (!items[i] || choice.current) return
          choice.current = items[i].choose
          dismiss()
        }
        return (
          <div className="quick-find">
            <label>
              <Search size={18} aria-hidden />
              <input
                ref={input}
                role="combobox"
                aria-expanded="true"
                aria-label="查找页面或指标"
                aria-controls={list}
                aria-activedescendant={current >= 0 ? list + '-' + current : undefined}
                placeholder="查找页面或指标，如 CPU 温度"
                value={query}
                autoComplete="off"
                onChange={(e) => {
                  setQuery(e.target.value)
                  select(0)
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || !items.length) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    pick(current)
                  }
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    select((current + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length)
                  }
                }}
              />
            </label>
            <div role="listbox" aria-label="查找结果" id={list}>
              {items.map(({ title, Icon, hint, color }, i) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={current === i}
                  id={list + '-' + i}
                  key={title + '-' + i}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(i)}
                >
                  <Icon size={17} color={color || 'var(--aqua)'} />
                  <span>{title}</span>
                  <small>{hint}</small>
                  <ArrowUpRight size={14} aria-hidden />
                </button>
              ))}
            </div>
            {!items.length && <p role="status">没有匹配的页面或可用指标</p>}
          </div>
        )
      }}
    </Dialog>
  )
}
