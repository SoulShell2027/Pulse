import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowUpRight, Check, CircuitBoard, PencilLine, Plus, Server, Timer } from 'lucide-react'
import { version } from '../package.json'
import { duration, fmt, percent, shortName, time, type Data } from './model'
import { DeviceEditor, type DeviceSelection, type DeviceUpdate } from './DeviceEditor'
import type { Fleet, Peer } from './deviceConfig'
import { quantity } from './Hardware'
import { Rolling } from './Rolling'
import { useFeed } from './useFeed'
import './devices.css'

function Ring({ cpu, gpu, quiet }: { cpu?: number; gpu?: number; quiet: boolean }) {
  const load = Math.max(cpu ?? 0, gpu ?? 0)
  return (
    <svg
      className="fleet-orbit"
      viewBox="0 0 144 144"
      aria-hidden
      style={{ '--pace': 8 - (5 * load) / 100 + 's' } as CSSProperties}
    >
      {[gpu, cpu].map((n, i) => (
        <g key={i} transform="rotate(-90 72 72)" fill="none" strokeWidth={i ? 6 : 8}>
          <circle cx="72" cy="72" r={i ? 46 : 60} stroke="var(--track)" />
          {n != null && n > 0 && (
            <circle
              cx="72"
              cy="72"
              r={i ? 46 : 60}
              stroke={i ? 'var(--violet)' : 'var(--aqua)'}
              pathLength="100"
              strokeLinecap="round"
              strokeDasharray={Math.min(100, n) + ' 100'}
              className="fleet-meter"
            />
          )}
        </g>
      ))}
      {!quiet && load > 0 && (
        <circle
          cx="72"
          cy="72"
          r="68"
          stroke="var(--aqua)"
          strokeWidth="1.5"
          strokeDasharray="2 4 2 4 25 395"
          fill="none"
          className="fleet-orbit-run"
        />
      )}
      <CircuitBoard x="54" y="54" width="36" height="36" strokeWidth={1.4} />
    </svg>
  )
}

function Machine({
  peer,
  local = false,
  quiet,
  action,
}: {
  peer: Peer
  local?: boolean
  quiet: boolean
  action?: ReactNode
}) {
  const { live, address, latencyMs } = peer
  const s = live?.system,
    cpu = s?.values.cpu,
    cards = live?.gpus ?? []
  const [stale, mark] = useState(false)
  useEffect(() => {
    if (!live || local || quiet) return
    mark(false)
    const timer = window.setTimeout(() => mark(true), 18000)
    return () => window.clearTimeout(timer)
  }, [live?.time, local, quiet])
  const online = !!s && !quiet && !stale
  const label = quiet
    ? '已暂停更新'
    : !s
      ? '未收到快照'
      : stale
        ? '采样未更新'
        : local
          ? '当前主机'
          : '已连接'
  const link = local ? '' : 'http://' + address + '/'
  const gpu = cards.map((g) => g.values.gpu).filter((n) => n != null)
  const top = gpu.length ? Math.max(...gpu) : undefined
  return (
    <section className="panel instrument fleet-machine" data-online={online}>
      <div className="fleet-header">
        <div>
          <span>
            <i /> {label} {peer.version && ' · Pulse ' + peer.version.replace(/-organic$/, '')}
          </span>
          <h2>{peer.alias || s?.name || address}</h2>
          {(s || peer.alias) && (
            <p>
              {peer.alias && s && peer.alias !== s.name && s.name + ' · '}
              {address}
              {live && ' · ' + time(live.time)}
            </p>
          )}
        </div>
        {action}
      </div>
      {s ? (
        <>
          <div className="fleet-face">
            <Ring cpu={cpu} gpu={top} quiet={!online} />
            <div>
              {[
                ['GPU', top],
                ['CPU', cpu],
              ].map(([label, n]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>
                    <Rolling text={percent(n as number | undefined)} />
                  </strong>
                </div>
              ))}
            </div>
          </div>
          <div className="fleet-rows">
            {cards.map((g, i) => (
              <div key={i}>
                <strong>{shortName(g.name)}</strong>
                <span>
                  GPU {g.index} · {percent(g.values.gpu)} · {quantity(g.values.temp, '°C')} ·{' '}
                  {quantity(g.values.power, 'W')}
                </span>
                <span>
                  显存 {fmt(g.values.vram, 2)} / {quantity(g.total, 'GiB', 1)}
                </span>
              </div>
            ))}
            <div>
              <strong>{s.cpu}</strong>
              <span>
                CPU · {percent(cpu)} · {quantity(s.values.cpuTemp, '°C')} ·{' '}
                {quantity(s.values.cpuPower, 'W')}
              </span>
              <span>
                内存 {fmt(s.values.ram)} / {quantity(s.total, 'GiB', 1)}
              </span>
            </div>
          </div>
          <div className="fleet-footer">
            <span>
              <Timer size={15} /> {duration(s.uptime)}
            </span>
            {latencyMs != null && <span>看板响应 {quantity(latencyMs, 'ms', 1)}</span>}
            <a
              className="link"
              href={link + '#overview'}
              rel="noopener noreferrer"
              target={local ? undefined : '_blank'}
            >
              总览 <ArrowUpRight size={15} />
            </a>
            <a
              className="link"
              href={link + '#apps'}
              target={local ? undefined : '_blank'}
              rel="noopener noreferrer"
            >
              查看应用 <ArrowUpRight size={15} />
            </a>
          </div>
        </>
      ) : (
        <div className="fleet-empty">
          <Server size={34} />
          <p>{quiet ? '恢复刷新后将重新读取设备。' : '请检查对方看板的运行状态、地址和访问范围。'}</p>
        </div>
      )}
    </section>
  )
}

function Pairing() {
  return (
    <svg className="fleet-pair" viewBox="0 0 272 140" fill="none" stroke="currentColor" aria-hidden>
      <g opacity=".23">
        <circle cx="70" cy="70" r="61" />
        <circle cx="202" cy="70" r="61" strokeDasharray="2 6" />
      </g>
      <g className="fleet-halo">
        <circle cx="70" cy="70" r="48" />
        <circle cx="202" cy="70" r="48" />
      </g>
      <path d="M108 70h56" opacity=".6" strokeWidth="2" strokeDasharray="1 6" strokeLinecap="round" />
      <circle cx="70" cy="70" r="33" fill="var(--panel)" strokeOpacity=".45" />
      <CircuitBoard x={54} y={54} size={32} strokeWidth={1.5} />
      <g stroke="var(--iris)">
        <circle cx="202" cy="70" r="33" fill="var(--panel)" strokeDasharray="3 5" strokeOpacity=".72" />
        <Plus x={188} y={56} size={28} strokeWidth={1.6} />
      </g>
    </svg>
  )
}

export function Devices({ data, paused }: { data: Data; paused: boolean }) {
  const [selection, edit] = useState<DeviceSelection>()
  const [message, inform] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const { data: fleet, error, replace } = useFeed<Fleet>('/api/devices', paused || !!selection, 6000)
  const peers = fleet?.devices ?? []
  const canManage = fleet?.canManage && !fleet.invalid && !error
  const name = data.live.system.name

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => inform(''), 2800)
    return () => window.clearTimeout(timer)
  }, [message])

  function close(update?: DeviceUpdate) {
    edit(undefined)
    if (!update) return
    replace(update.fleet)
    inform(update.message)
    requestAnimationFrame(() => {
      // The old trigger can disappear after a first addition, address change or removal.
      const controls = grid.current?.querySelectorAll<HTMLButtonElement>('[data-manage]')
      const target =
        controls && Array.from(controls).find((b) => b.dataset.manage === (update.address ?? ''))
      target?.focus()
    })
  }

  const add = canManage && fleet && (
    <button
      className={peers.length ? 'action' : 'fleet-primary'}
      onClick={() => edit({ fleet })}
      data-manage=""
      disabled={peers.length >= 8}
    >
      {peers.length >= 8 ? (
        '已添加 8 台'
      ) : (
        <>
          <Plus size={17} />
          添加设备
        </>
      )}
    </button>
  )
  const guide = error
    ? '设备列表暂时不可用'
    : fleet?.invalid
      ? '无法读取设备配置'
      : fleet
        ? '连接其他算力设备'
        : paused
          ? '已暂停读取设备'
          : '正在读取设备列表'
  return (
    <>
      {error && !!peers.length && (
        <div className="notice" role="status">
          设备列表更新失败。其他主机的读数已暂停。
        </div>
      )}
      <div className="fleet" ref={grid}>
        <Machine
          local
          peer={{ address: data.live.system.ip, live: data.live, version }}
          quiet={paused}
          action={peers.length ? add : undefined}
        />
        {peers.map((p) => (
          <Machine
            peer={p}
            key={p.address}
            quiet={paused || error}
            action={
              canManage &&
              fleet && (
                <button
                  className="action"
                  data-manage={p.address}
                  aria-label={'管理 ' + (p.alias || p.live?.system.name || p.address)}
                  onClick={() => edit({ fleet, peer: p })}
                >
                  <PencilLine size={15} /> 管理
                </button>
              )
            }
          />
        ))}
        {!peers.length && (
          <section className="panel instrument fleet-guide">
            <Pairing />
            <h2>{guide}</h2>
            {error ? (
              <p>连接恢复后会自动更新，请稍候。</p>
            ) : fleet?.invalid ? (
              <p>请在 {name} 上检查设备配置文件，修复后重启看板。原有内容已保留。</p>
            ) : (
              fleet &&
              (canManage ? (
                <>
                  <p>并排查看多台主机的负载、温度和功耗。</p>
                  {add}
                </>
              ) : (
                <p>当前为只读视图。请在 {name} 上打开本机 Pulse 看板，在「设备」页添加。</p>
              ))
            )}
          </section>
        )}
      </div>
      <p className="instrument-note">
        外圈显示最忙显卡的利用率，内圈显示 CPU
        利用率。看板响应从当前主机测量，各设备按自己的采样时间显示。
        {!!peers.length && fleet && !canManage && !error && '请在 ' + name + ' 上打开本机看板管理设备。'}
      </p>
      {message && (
        <div className="fleet-toast glass" role="status">
          <Check size={17} />
          {message}
        </div>
      )}
      {selection && <DeviceEditor selection={selection} close={close} />}
    </>
  )
}
