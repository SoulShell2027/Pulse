import { memo, useMemo, useState } from 'react'
import { ChevronRight, History } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import type { Peer } from './deviceConfig'
import { SectionTitle } from './Hardware'
import { Help } from './Help'
import { useFeed } from './useFeed'
import './device-timeline.css'

const labels = {
  online: '已连接',
  offline: '看板离线',
  recovered: '连接恢复',
  stale: '采样停滞',
  resumed: '采样恢复',
  gap: '轮询中断',
}
const hints = { wake: '可能唤醒', reboot: '可能重启' }
type Observation = {
  address: string
  kind: keyof typeof labels
  at: number
  since?: number
  hint?: keyof typeof hints
}
type Timeline = {
  time: number
  events: Observation[]
  warning?: 'load' | 'write'
}

const stamp = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const name = (p: Peer) => p.alias || p.live?.system.name || p.address

function interval(ms: number) {
  const s = Math.round(ms / 1000)
  if (s < 60) return s + ' 秒'
  const m = Math.floor(s / 60)
  if (m < 60) return m + ' 分钟' + (s % 60 ? ' ' + (s % 60) + ' 秒' : '')
  return Math.floor(m / 60) + ' 小时' + (m % 60 ? ' ' + (m % 60) + ' 分钟' : '')
}

function detail({ kind, since, at, hint }: Observation) {
  const span = since != null && since > 0 && since < at ? '约 ' + interval(at - since) : ''
  switch (kind) {
    case 'online':
      return '本机收到设备的硬件快照'
    case 'offline':
      return '连续多次未收到看板响应' + (span && '，确认用时' + span)
    case 'stale':
      return '看板可达，采样' + span + '未更新'
    case 'resumed':
      return span ? '两次采样相隔' + span : '本机再次收到新读数'
    case 'gap':
      return '本机轮询中断' + span + '，期间设备状态未知'
    case 'recovered':
      return (
        (span ? '距首次未响应' + span : '看板重新响应') +
        (hint === 'wake'
          ? '。可能从睡眠中唤醒，也可能是网络恢复。'
          : hint === 'reboot'
            ? '。开机时长有变化，设备可能已重启。'
            : '')
      )
  }
}

export const DeviceTimeline = memo(function DeviceTimeline({
  devices,
  paused,
}: {
  devices: Peer[]
  paused: boolean
}) {
  const [open, show] = useState(false)
  const [selected, select] = useState('')
  const [kind, filter] = useState('')
  // Hold the list still while reading. No peer requests are made by this feed.
  const { data, error } = useFeed<Timeline>(
    '/api/devices/events',
    paused || open || !devices.length,
    12000,
  )
  const peers = useMemo(() => new Map(devices.map((p) => [p.address, p])), [devices])
  // Config and event responses arrive independently. Resolve every row against the current list.
  const events = useMemo(
    () => data?.events?.filter((e) => peers.has(e.address) && Object.hasOwn(labels, e.kind)) ?? [],
    [data, peers],
  )
  if (!peers.size) return null
  const address = peers.has(selected) ? selected : ''
  const matches = open
    ? events.filter(
        (e) => (!address || address === e.address) && (!kind || e.kind === kind || e.hint === kind),
      )
    : []
  const status = error
    ? data
      ? '更新失败，显示上次读取的记录'
      : '暂时无法读取设备动态'
    : data?.warning === 'load'
      ? '无法读取本地记录，仅显示本次运行的动态'
      : data?.warning === 'write'
        ? '最近的变化暂未保存到本机'
        : paused
          ? '已暂停更新'
          : ''
  function view(device = '') {
    select(device)
    filter('')
    show(true)
  }
  return (
    <>
      <section className="panel instrument device-timeline" aria-label="设备动态">
        <SectionTitle
          icon={History}
          help={
            <Help title="设备动态" hint="本机轮询时记录的连接与采样变化。">
              <p>近 7 天最多保留 1,024 条记录，仅本机可见。移除设备也会清除它的记录。</p>
              <p>
                轮询时连续至少 3 次未收到响应，且间隔累计达到 8 秒，才记录看板离线。设备可能仍在运行。
              </p>
              <p>看板可达但读数连续 30 秒没有更新时，记录采样停滞。本机暂停轮询期间无法判断对方状态。</p>
            </Help>
          }
          aside={
            !!events.length && (
              <button className="link" aria-haspopup="dialog" onClick={() => view()}>
                查看全部 · {events.length} <ChevronRight size={15} aria-hidden />
              </button>
            )
          }
        >
          设备动态
        </SectionTitle>
        {!!events.length && (
          <div className="device-recent">
            {events.slice(0, 3).map((e, i) => (
              <button key={i} data-kind={e.kind} aria-haspopup="dialog" onClick={() => view(e.address)}>
                <span>
                  {labels[e.kind]}
                  {e.hint && ' · ' + hints[e.hint]}
                </span>
                <strong>{name(peers.get(e.address)!)}</strong>
                <time dateTime={new Date(e.at).toISOString()}>{stamp.format(e.at)}</time>
              </button>
            ))}
          </div>
        )}
        {(status || !events.length) && (
          <p className="instrument-note" role="status">
            {status || (data ? '近 7 天暂无连接或采样变化' : '正在读取设备动态')}
          </p>
        )}
      </section>
      {open && data && (
        <Dialog
          title="设备时间线"
          color="var(--aqua)"
          close={() => show(false)}
          scrollKey={address + '/' + kind}
          toolbar={
            <div className="device-event-filters">
              <select aria-label="筛选设备" value={address} onChange={(e) => select(e.target.value)}>
                <option value="">全部设备</option>
                {devices.map((p) => (
                  <option key={p.address} value={p.address}>
                    {name(p)}
                    {name(p) !== p.address && ' · ' + p.address}
                  </option>
                ))}
              </select>
              <select aria-label="筛选事件" value={kind} onChange={(e) => filter(e.target.value)}>
                <option value="">全部事件</option>
                {Object.entries({ ...labels, ...hints }).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <small role="status">
                近 7 天 · {matches.length} 条 · 截至 {stamp.format(data.time)}
                {status && ' · ' + status}
              </small>
            </div>
          }
        >
          {matches.length ? (
            <ol className="device-event-list">
              {matches.map((e, i) => (
                <li key={i} data-kind={e.kind}>
                  <div>
                    <strong>{name(peers.get(e.address)!)}</strong>
                    <time dateTime={new Date(e.at).toISOString()}>{stamp.format(e.at)}</time>
                  </div>
                  <p>
                    <b>{labels[e.kind]}</b> · {detail(e)}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="instrument-note">没有符合条件的动态</p>
          )}
        </Dialog>
      )}
    </>
  )
})
