import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { type Data, quantity, time } from '../model'
import { hardwareProfile } from './hardwareProfile'
import './hardware-lens.css'

const kinds = {
  desktop: '台式机',
  mobile: '便携电脑',
  server: '服务器',
  workstation: '工作站',
  'all-in-one': '一体机',
  mini: '小型主机',
}
type Row = [string, string]
type Group = { id: string; label: string; rows: Row[]; hint?: string }
const join = (...values: (string | undefined | false)[]) => values.filter(Boolean).join(' · ')
const unit = (value: number | undefined, symbol: string, places = 0) =>
  value == null ? undefined : quantity(value, symbol, places)
const entries = (rows: [string, string | undefined][]) => rows.filter((r): r is Row => !!r[1])

function hardwareGroups({ live }: Data): Group[] {
  const { system: s, gpus } = live
  const p = hardwareProfile(s, gpus),
    v = s.values
  const host = entries([
    ['机型', join(p.family || p.manufacturer, p.model)],
    ['类型', p.chassis && kinds[p.chassis]],
    ['主板', join(p.board?.manufacturer, p.board?.product)],
    ['处理器', s.cpu],
    ['负载', unit(v.cpu, '%', 1)],
    ['性能核', join(v.pCores ? v.pCores + ' 核' : undefined, unit(v.pLoad, '%', 1))],
    ['能效核', join(v.eCores ? v.eCores + ' 核' : undefined, unit(v.eLoad, '%', 1))],
    ['CPU 温度', unit(v.cpuTemp, '°C', 1)],
    ['CPU 功耗', unit(v.cpuPower, 'W', 1)],
    ['ANE 功耗', unit(v.anePower, 'W', 2)],
  ])
  const groups: Group[] = [{ id: 'host', label: '主机', rows: host }]
  const cards: Row[] = []
  for (const card of p.gpus) {
    const label = 'GPU ' + card.index
    const link = card.pcie
    const values = gpus.find((g) => g.index === card.index)?.values
    cards.push(
      ...entries([
        [label, card.name],
        [
          card.unified ? '内存类型' : '显存容量',
          card.unified ? '统一内存' : unit(card.totalGiB, 'GiB', 1),
        ],
        ['负载', unit(values?.gpu, '%', 1)],
        ['温度', unit(values?.temp, '°C', 1)],
        ['功耗', unit(values?.power, 'W', 1)],
        [
          '当前链路',
          link &&
            join(
              link.generation ? 'PCIe ' + link.generation : undefined,
              link.lanes ? '×' + link.lanes : undefined,
            ),
        ],
        [
          '风扇',
          card.fans?.length ? undefined : join(unit(card.fanRPM, 'RPM'), unit(card.fanPercent, '%')),
        ],
      ]),
    )
    for (const f of card.fans ?? []) cards.push(['风扇 ' + (f.index + 1), quantity(f.rpm, 'RPM')])
  }
  if (cards.length) groups.push({ id: 'gpu', label: 'GPU', rows: cards })
  const memory: Row[] = entries([
    [p.memory.unified ? '统一内存' : '内存容量', unit(p.memory.totalGiB, 'GiB', 1)],
    ['已用', unit(v.ram, 'GiB', 1)],
    ['最高温度', unit(v.dimmTemp, '°C', 1)],
  ])
  for (const [i, m] of (p.memory.modules ?? []).entries()) {
    memory.push(
      ...entries([
        [m.slot || '内存 ' + (i + 1), join(m.model, unit(m.capacityGiB, 'GiB', 1))],
        ['规格', join(m.type, m.formFactor, unit(m.speed, 'MT/s'))],
      ]),
    )
  }
  if (memory.length) groups.push({ id: 'memory', label: '内存', rows: memory })
  const disks: Row[] = entries([
    ['读取', unit(v.read, 'MiB/s', 2)],
    ['写入', unit(v.write, 'MiB/s', 2)],
    ['磁盘最高温', unit(v.driveTemp, '°C', 1)],
  ])
  for (const d of p.drives ?? [])
    disks.push(...entries([['磁盘 ' + d.id, join(d.model, d.bus, unit(d.capacityGiB, 'GiB', 1))]]))
  if (disks.length) groups.push({ id: 'io', label: '存储', rows: disks })
  const cooling: Row[] = (p.cooling.channels ?? []).map((c) => [
    join(
      c.confidence === 'inferred' ? '推测' : c.confidence === 'unknown' ? '未确认' : undefined,
      c.label,
    ),
    quantity(c.rpm, 'RPM'),
  ])
  if (cooling.length)
    groups.push({
      id: 'cooling',
      label: '散热',
      rows: cooling,
      hint: '转速来自主板通道。一个通道可能连接多把风扇。',
    })
  const net: Row[] = entries([
    ['下行', unit(v.rx, 'MiB/s', 2)],
    ['上行', unit(v.tx, 'MiB/s', 2)],
    ['网卡错误', unit(v.netErrors, '包/秒', 2)],
    ['网卡丢弃', unit(v.netDiscards, '包/秒', 2)],
  ])
  if (net.length) groups.push({ id: 'network', label: '网络', rows: net })
  return groups.filter((g) => g.rows.length)
}

export function Inventory({ data, initial = 'host' }: { data: Data; initial?: string }) {
  const [selected, pick] = useState(initial)
  const groups = hardwareGroups(data)
  const active = groups.find((g) => g.id === selected) ?? groups[0]
  if (!active) return null
  return (
    <div className="hardware-lens">
      <div className="lens-tabs" role="group" aria-label="查看部件配置">
        {groups.map((g) => (
          <button type="button" key={g.id} aria-pressed={active.id === g.id} onClick={() => pick(g.id)}>
            {g.label}
          </button>
        ))}
      </div>
      <dl key={active.id}>
        {active.rows.map(([key, value], i) => (
          <div key={key + i}>
            <dt>{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {active.hint && <p>{active.hint}</p>}
    </div>
  )
}

export function HardwareLens({ data, part, close }: { data: Data; part: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="lens-window"
      aria-label="部件配置"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div>
        <header>
          <div>
            <h2>部件配置</h2>
            <span>采样于 {time(data.live.time)} · 外观与位置为示意</span>
          </div>
          <button type="button" aria-label="关闭部件配置" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <Inventory data={data} initial={part.startsWith('gpu') || part === 'card' ? 'gpu' : part} />
      </div>
    </dialog>
  )
}
