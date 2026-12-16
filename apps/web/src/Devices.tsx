import { useEffect, useState, type CSSProperties } from 'react'
import { ArrowUpRight, CircuitBoard, Network, Server, Timer } from 'lucide-react'
import { version } from '../package.json'
import { duration, fmt, percent, shortName, time, type Data, type GPU, type Sys } from './model'
import { quantity } from './Hardware'
import { Rolling } from './Rolling'
import { useFeed } from './useFeed'
import './devices.css'

type Host = {
  time: number
  system: Pick<Sys, 'values' | 'name' | 'cpu' | 'uptime' | 'total'>
  gpus: Pick<GPU, 'index' | 'name' | 'total' | 'values'>[] | null
}
type Peer = { address: string; version?: string; latencyMs?: number; live?: Host }
type Fleet = { devices: Peer[]; invalid?: boolean }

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

function Machine({ peer, local = false, quiet }: { peer: Peer; local?: boolean; quiet: boolean }) {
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
          <h2>{s?.name ?? address}</h2>
          {s && (
            <p>
              {address} · {time(live!.time)}
            </p>
          )}
        </div>
        {s && (
          <a
            className="action"
            href={link + '#overview'}
            rel="noopener noreferrer"
            target={local ? undefined : '_blank'}
          >
            总览 <ArrowUpRight size={16} />
          </a>
        )}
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
          <p>请检查对方看板的运行状态、地址和访问范围。</p>
        </div>
      )}
    </section>
  )
}

export function Devices({ data, paused }: { data: Data; paused: boolean }) {
  const { data: fleet, error } = useFeed<Fleet>('/api/devices', paused, 6000)
  const peers = fleet?.devices ?? []
  return (
    <>
      {error && (
        <div className="notice" role="status">
          设备列表更新失败。其他主机的读数已暂停。
        </div>
      )}
      <div className="fleet">
        <Machine local peer={{ address: data.live.system.ip, live: data.live, version }} quiet={paused} />
        {peers.map((p) => (
          <Machine peer={p} key={p.address} quiet={paused || error} />
        ))}
        {!peers.length && (
          <section className="panel instrument fleet-guide">
            <Network size={36} />
            <h2>
              {fleet?.invalid
                ? '请检查设备配置'
                : fleet
                  ? '连接其他算力设备'
                  : paused
                    ? '已暂停读取设备'
                    : '正在读取设备配置'}
            </h2>
            {fleet && (
              <>
                <p>
                  在当前主机 Pulse.exe 同目录创建 <strong>devices.json</strong>
                  ，填入已授权的局域网看板地址，重启 Pulse 后生效。
                </p>
                <code>["192.168.1.50:9610"]</code>
                <p>示例中的地址请换成另一台主机。这里会向本看板的访问者显示对方的硬件摘要。</p>
              </>
            )}
          </section>
        )}
      </div>
      <p className="instrument-note">
        外圈显示最忙显卡的利用率，内圈显示 CPU
        利用率。看板响应从当前主机测量，各设备按自己的采样时间显示。
      </p>
    </>
  )
}
