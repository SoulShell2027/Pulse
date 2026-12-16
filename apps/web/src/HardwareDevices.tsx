import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, TriangleAlert } from 'lucide-react'
import { DriveModule, NetworkModule } from './PartVisuals'
import { ReadoutButton, ReadoutDialog } from './Readout'
import { driveKey, driveWarnings, hasNvmeReadings, linkUsage } from './deviceReadings'
import { quantity, percent, type Drive, type Adapter, type Sys } from './model'

type Choice = { key: string; name: string }

function DeviceSwitch({
  items,
  selected,
  select,
  label,
}: {
  items: Choice[]
  selected: string
  select: (id: string) => void
  label: string
}) {
  const track = useRef<HTMLDivElement>(null)
  const index = items.findIndex((d) => d.key === selected)
  useLayoutEffect(() => {
    const row = track.current
    const item = row?.children[index] as HTMLElement | undefined
    if (!row || !item) return
    // The native dialog may still be hidden on mount. Measure once it has a width.
    const reveal = () => {
      const left = item.offsetLeft
      const width = item.offsetWidth
      if (left < row.scrollLeft || left + width > row.scrollLeft + row.clientWidth)
        row.scrollLeft = left - (row.clientWidth - width) / 2
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [index, selected, items.length])
  if (!items.length || (items.length === 1 && index >= 0)) return null
  return (
    <div className="device-switch" role="group" aria-label={label} ref={track}>
      {items.map(({ key, name }, i) => (
        <button
          type="button"
          key={key}
          aria-pressed={index === i}
          tabIndex={i === Math.max(0, index) ? 0 : -1}
          onClick={() => select(key)}
          onKeyDown={(event) => {
            const n = items.length
            const moves: Record<string, number> = {
              ArrowLeft: (i + n - 1) % n,
              ArrowRight: (i + 1) % n,
              Home: 0,
              End: n - 1,
            }
            if (!Object.hasOwn(moves, event.key)) return
            event.preventDefault()
            const next = moves[event.key]
            select(items[next].key)
            ;(track.current?.children[next] as HTMLButtonElement)?.focus({ preventScroll: true })
          }}
        >
          {name}
        </button>
      ))}
    </div>
  )
}

function DeviceHeading({
  label,
  subtitle,
  status,
  warning,
  open,
}: {
  label: string
  subtitle?: string
  status?: string
  warning?: boolean
  open: () => void
}) {
  return (
    <h3>
      <button
        className="device-open"
        type="button"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          open()
        }}
      >
        <span>{label}</span>
        {subtitle && <small>{subtitle}</small>}
        {status && (
          <span className="device-state" data-warning={warning || undefined}>
            {status}
          </span>
        )}
        <ChevronRight size={16} aria-hidden />
        <span className="device-action">查看详情</span>
      </button>
    </h3>
  )
}

function Transfers({ left, right, disk = false }: { left?: number; right?: number; disk?: boolean }) {
  return (
    <div className="transfer">
      <div>
        <ArrowDown size={15} aria-hidden />
        {disk ? '读取' : '下行'}
        <strong>{quantity(left, 'MiB/s', 2)}</strong>
      </div>
      <div>
        <ArrowUp size={15} aria-hidden />
        {disk ? '写入' : '上行'}
        <strong>{quantity(right, 'MiB/s', 2)}</strong>
      </div>
    </div>
  )
}

type Row = [string, string]
function Values({ rows, className }: { rows: Row[]; className: string }) {
  return (
    <dl className={className}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section className="readout-group">
      <h3>{title}</h3>
      <Values className="hardware-facts" rows={rows} />
    </section>
  )
}
function Comparison({
  head,
  rows,
}: {
  head: [string, string, string]
  rows: [string, string, string][]
}) {
  return (
    <table className="direction-table">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b]) => (
          <tr key={k}>
            <th scope="row">{k}</th>
            <td>{a}</td>
            <td>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="device-alert">
      <TriangleAlert size={15} aria-hidden />
      {children}
    </p>
  )
}
const health: Record<string, string> = {
  Healthy: '正常',
  Unhealthy: '异常',
  Warning: '注意',
  Unknown: '未知',
}
const statusFor = (drive: Drive) => health[drive.health ?? ''] ?? '状态未知'
function lifetimeSize(gib?: number) {
  return gib != null && gib >= 1024 ? quantity(gib / 1024, 'TiB', 2) : quantity(gib, 'GiB', 2)
}

function DiskSummary({ drive, detail = false }: { drive: Drive; detail?: boolean }) {
  const v = drive.values
  const rows: Row[] = []
  if (detail && drive.health) rows.push(['健康状态', statusFor(drive)])
  if (!detail && v.temp != null) rows.push(['温度', quantity(v.temp, '°C')])
  if (v.wear != null) rows.push(['已磨损', percent(v.wear, 0)])
  if (v.hours != null) rows.push(['通电', quantity(v.hours, '小时')])
  if (!detail && v.wear == null && v.hours == null) {
    if (v.iops != null) rows.push(['每秒操作', quantity(v.iops, 'IOPS')])
    if (v.latency != null) rows.push(['平均响应', quantity(v.latency, 'ms', 2)])
    if (v.queue != null) rows.push(['队列', quantity(v.queue, '项', 1)])
  }
  return rows.length ? <Values className="device-summary" rows={rows} /> : null
}

function DriveDetail({ drive }: { drive: Drive }) {
  const v = drive.values
  const alarms = driveWarnings(drive)
  const summary = hasNvmeReadings(drive)
  const temperatures: Row[] = v.temp == null ? [] : [['当前温度', quantity(v.temp, '°C')]]
  for (const probe of drive.thermometers ?? [])
    temperatures.push(['温度探头 ' + probe.number, quantity(probe.degrees, '°C')])
  if (v.warningMinutes != null) temperatures.push(['警告温度累计', quantity(v.warningMinutes, '分钟')])
  if (v.criticalMinutes != null) temperatures.push(['临界温度累计', quantity(v.criticalMinutes, '分钟')])
  return (
    <>
      <div className="detail-identity">
        <strong>磁盘 {drive.name}</strong>
        {drive.model}
      </div>
      {alarms.length > 0 && <Notice>{alarms.join(' · ')}</Notice>}
      <DiskSummary drive={drive} detail />
      <Group
        title="实时读写"
        rows={
          [
            ['读取', quantity(v.read, 'MiB/s', 2)],
            ['写入', quantity(v.write, 'MiB/s', 2)],
            ['每秒操作', quantity(v.iops, 'IOPS')],
            ['平均响应', quantity(v.latency, 'ms', 2)],
            ['磁盘队列', quantity(v.queue, '项', 1)],
          ].filter(([, value]) => value !== '—') as Row[]
        }
      />
      {summary && (
        <>
          <Group
            title="NVMe 寿命"
            rows={[
              ['累计读取', lifetimeSize(v.readGiB)],
              ['累计写入', lifetimeSize(v.writeGiB)],
              ['剩余备用空间', percent(v.spare, 0)],
              ['备用空间阈值', percent(v.spareThreshold, 0)],
              ['控制器忙碌', quantity(v.busyMin, '分钟')],
              ['通电次数', quantity(v.powerCycles, '次')],
            ]}
          />
          <Group
            title="关机与错误"
            rows={[
              ['非安全关机', quantity(v.unsafeShutdowns, '次')],
              ['介质错误', quantity(v.mediaErrors, '次')],
              ['错误日志', quantity(v.errorEntries, '条')],
            ]}
          />
        </>
      )}
      {!!temperatures.length && <Group title="温度记录" rows={temperatures} />}
    </>
  )
}

export function StorageDevices({ drives }: { drives: Drive[] }) {
  const [selected, select] = useState<string>()
  const current = drives.find((d) => driveKey(d) === selected)
  return (
    <>
      <div className="devices">
        {drives.map((drive) => {
          const key = driveKey(drive),
            v = drive.values,
            alarms = driveWarnings(drive)
          return (
            <div key={key} className="device-unit" data-detail-origin="">
              <DeviceHeading
                label={'磁盘 ' + drive.name}
                subtitle={drive.model}
                status={drive.health ? statusFor(drive) : undefined}
                warning={drive.health === 'Unhealthy' || drive.health === 'Warning'}
                open={() => select(key)}
              />
              <DriveModule drive={drive} />
              <Transfers disk left={v.read} right={v.write} />
              <DiskSummary drive={drive} />
              {!!alarms.length && <Notice>{alarms.join(' · ')}</Notice>}
            </div>
          )
        })}
      </div>
      {selected != null && (
        <ReadoutDialog
          title="磁盘详情"
          close={() => select(undefined)}
          scrollKey={selected}
          toolbar={
            <DeviceSwitch
              label="切换磁盘"
              selected={selected}
              select={select}
              items={drives.map((d) => ({ key: driveKey(d), name: '磁盘 ' + d.name }))}
            />
          }
        >
          {current ? (
            <div className="device-detail" key={selected}>
              <DriveDetail drive={current} />
            </div>
          ) : (
            <p role="status">所选磁盘的读数已中断，请检查设备或切换磁盘。</p>
          )}
        </ReadoutDialog>
      )}
    </>
  )
}

function NetworkAlerts({ adapter: { values: v } }: { adapter: Adapter }) {
  const alerts = []
  if (v.netErrors) alerts.push('收发错误 ' + quantity(v.netErrors, '包/秒', 2))
  if (v.netDiscards) alerts.push('丢弃 ' + quantity(v.netDiscards, '包/秒', 2))
  return alerts.length ? <Notice>{alerts.join(' · ')}</Notice> : null
}

function NetworkDetail({ adapter }: { adapter: Adapter }) {
  const v = adapter.values
  return (
    <>
      <div className="detail-identity">
        <strong>{adapter.name}</strong>
        {adapter.wireless ? '无线网卡' : '网络接口'}
      </div>
      <NetworkAlerts adapter={adapter} />
      <Comparison
        head={['传输', '接收', '发送']}
        rows={[
          ['当前速率', quantity(v.rx, 'MiB/s', 2), quantity(v.tx, 'MiB/s', 2)],
          ['链路速率', quantity(v.rxLink, 'Mb/s'), quantity(v.txLink, 'Mb/s')],
          ['链路占用', percent(linkUsage(v.rx, v.rxLink), 2), percent(linkUsage(v.tx, v.txLink), 2)],
          ['数据包', quantity(v.rxPackets, '包/秒', 1), quantity(v.txPackets, '包/秒', 1)],
          ['累计流量', quantity(v.rxTotal, 'GiB', 2), quantity(v.txTotal, 'GiB', 2)],
        ]}
      />
      <Comparison
        head={['累计计数', '接收', '发送']}
        rows={[
          ['错误', quantity(v.rxErrors, '包'), quantity(v.txErrors, '包')],
          ['丢弃', quantity(v.rxDiscards, '包'), quantity(v.txDiscards, '包')],
        ]}
      />
      <Values
        className="device-summary"
        rows={[
          ['收发错误', quantity(v.netErrors, '包/秒', 2)],
          ['收发丢弃', quantity(v.netDiscards, '包/秒', 2)],
        ]}
      />
    </>
  )
}

const hostTCP = 'host-tcp'
const adapterKey = (a: Adapter) => 'nic:' + a.name
export function NetworkDevices({ sys, tcp }: { sys: Sys; tcp: boolean }) {
  const [selected, select] = useState<string>()
  const items = (sys.adapters ?? []).map((a) => ({ key: adapterKey(a), name: a.name }))
  if (tcp) items.push({ key: hostTCP, name: '主机 TCP' })
  const current = sys.adapters?.find((a) => adapterKey(a) === selected)
  const v = sys.values
  return (
    <>
      {tcp && <ReadoutButton label="主机 TCP 连接与重传" open={() => select(hostTCP)} />}
      {sys.adapters?.map((a) => {
        const n = a.values
        const link = n.rxLink != null && n.rxLink === n.txLink ? quantity(n.rxLink, 'Mb/s') : undefined
        return (
          <div className="device-unit" key={a.name} data-detail-origin="">
            <DeviceHeading label={a.name} status={link} open={() => select(adapterKey(a))} />
            <NetworkModule adapter={a} />
            <Transfers left={n.rx} right={n.tx} />
            <Values
              className="device-summary"
              rows={[
                ['累计接收', quantity(n.rxTotal, 'GiB', 2)],
                ['累计发送', quantity(n.txTotal, 'GiB', 2)],
              ]}
            />
            <NetworkAlerts adapter={a} />
          </div>
        )
      })}
      {selected != null && (
        <ReadoutDialog
          title="网络详情"
          close={() => select(undefined)}
          scrollKey={selected}
          toolbar={
            <DeviceSwitch label="切换网络接口" selected={selected} select={select} items={items} />
          }
        >
          <div key={selected} className="device-detail">
            {selected === hostTCP && tcp ? (
              <>
                <div className="detail-identity">
                  <strong>主机 TCP</strong>
                  {sys.name} · 全部接口
                </div>
                <Comparison
                  head={['协议', 'IPv4', 'IPv6']}
                  rows={[
                    ['已连接', quantity(v.tcp4Connections, '条'), quantity(v.tcp6Connections, '条')],
                    [
                      '重传',
                      quantity(v.tcp4Retransmits, '段/秒', 2),
                      quantity(v.tcp6Retransmits, '段/秒', 2),
                    ],
                  ]}
                />
              </>
            ) : current ? (
              <NetworkDetail adapter={current} />
            ) : (
              <p role="status">所选接口暂无读数，请检查连接或切换接口。</p>
            )}
          </div>
        </ReadoutDialog>
      )}
    </>
  )
}
