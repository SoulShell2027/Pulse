import { useState } from 'react'
import { Gauge, Glyph, Dialog } from '@pulse/ui'
import { ArrowDown, ArrowUp, ChevronRight, Cpu, HardDrive, MemoryStick, Wifi } from 'lucide-react'
import { AppIcon, ProcessPanel, SystemProcesses } from './SystemProcesses'
import { fmt, percent, memory, duration, time, type Proc, type GPU, type Sys, type Data } from './model'
import type { View } from './Trends'
import { ProcessBand } from './Band'
import { Help } from './Help'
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
function volumeName(s: Sys, label: string) {
  if (s.platform === 'darwin' || s.platform === 'linux') return label === '/' ? '系统卷 /' : label
  return label + ' 盘'
}
function disks(s: Sys) {
  return (s.disks ?? [])
    .filter((d) => d.total > 0)
    .map((d) => (
      <div className="volume" key={d.letter}>
        <div>
          <span className="volume-label">{volumeName(s, d.letter)}</span>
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
  const platform =
    s.platform === 'darwin'
      ? 'macOS'
      : s.platform === 'linux'
        ? 'Linux'
        : s.platform === 'windows'
          ? 'Windows'
          : undefined
  const architecture = s.architecture === 'amd64' ? 'x64' : s.architecture
  const os = [platform, architecture].filter(Boolean).join(' · ')
  const dedicated = gpu && !(gpu.unified ?? s.unifiedMemory)
  const cpu = [s.cpu, s.threads > 0 ? s.threads + ' 线程' : undefined].filter(Boolean).join(' · ')
  const optional = (k: string, v?: string): [string, string][] => (v ? [[k, v]] : [])
  return (
    <Dialog title="设备信息" close={close}>
      {dedicated && s.platform !== 'darwin' && (
        <div className="device-image">
          <GpuArt pro={gpu.name.includes('PRO')} />
        </div>
      )}
      <List
        items={[
          ['主机', s.name],
          ...optional('系统', os),
          ...optional('机型', s.model),
          ...optional('容器', s.container),
          ['局域网地址', s.ip || '—'],
          ['运行时间', duration(s.uptime)],
          ['处理器', cpu || '—'],
          [s.unifiedMemory ? '统一内存' : '物理内存', s.total > 0 ? fmt(s.total) + ' GiB' : '—'],
          ...(board ? [['主板', board] as [string, string]] : []),
          ...(s.board?.bios ? [['BIOS', s.board.bios] as [string, string]] : []),
        ]}
      />
      {dedicated && (
        <>
          <h3>GPU {gpu.index}</h3>
          <List
            items={[
              ['型号', gpu.name],
              ['显存', gpu.total > 0 ? fmt(gpu.total, 2) + ' GiB' : '—'],
              [
                '系统预留显存',
                gpu.values.reserved == null ? '—' : fmt(gpu.values.reserved * 1024, 0) + ' MiB',
              ],
              ...optional('驱动版本', gpu.driver),
              ['性能状态', gpu.values.pstate != null ? 'P' + gpu.values.pstate : '—'],
              ['风扇转速', percent(gpu.values.fan, 0)],
              ['功耗上限', gpu.limit ? fmt(gpu.limit, 0) + ' W' : '—'],
              ['最高图形频率', gpu.maxClock ? fmt(gpu.maxClock, 0) + ' MHz' : '—'],
            ]}
          />
        </>
      )}
      {s.disks?.some((d) => d.total > 0) && (
        <>
          <h3>本地存储</h3>
          {disks(s)}
        </>
      )}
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
    volumes = s.disks?.filter((d) => d.total > 0) ?? [],
    d = volumes.find((x) => x.letter === 'C:' || x.letter === '/') ?? volumes[0]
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
            {m.cpu != null && <Gauge value={m.cpu} color="var(--blue)" />}
          </div>
        </button>
        <button className="resource" onClick={() => detail('ram')}>
          <Glyph color="var(--violet)">
            <MemoryStick size={19} />
          </Glyph>
          <div>
            <div className="resource-label">
              <span>{s.unifiedMemory ? '统一内存' : '内存'}</span>
              <strong>
                {fmt(m.ram)}{' '}
                {s.total > 0 ? <em>/ {fmt(s.total)} GiB</em> : m.ram != null ? <em>GiB</em> : null}
              </strong>
            </div>
            {m.ram != null && s.total > 0 && (
              <Gauge value={(m.ram / s.total) * 100} color="var(--violet)" />
            )}
          </div>
        </button>
        {d && (
          <button className="resource" onClick={onHost}>
            <Glyph color="var(--cyan)">
              <HardDrive size={19} />
            </Glyph>
            <div>
              <div className="resource-label">
                <span className="volume-label" title={d.letter}>
                  {s.platform === 'linux' || s.platform === 'darwin'
                    ? volumeName(s, d.letter)
                    : '磁盘 ' + d.letter}
                </span>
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

type ProcessProps = { data: Data; more?: () => void }
export function Processes(props: ProcessProps) {
  const { platform, name } = props.data.live.system
  return platform === 'linux' || platform === 'darwin' ? (
    <SystemProcesses {...props} key={name} />
  ) : (
    <GpuProcesses {...props} />
  )
}

function GpuProcesses({ data, more }: ProcessProps) {
  const [kind, setKind] = useState<Engine | 'all' | 'resident'>('all')
  const [selected, pick] = useState<Proc>()
  const all = data.live.processes
  const rows = all.filter(
    (p) =>
      kind === 'all' || (kind === 'resident' ? (p.idleSeconds ?? 0) >= 60 : (p.engines?.[kind] ?? 0) > 0),
  )
  const active = selected
    ? all.find((row) => row.pid === selected.pid && row.name === selected.name)
    : null
  const info = active ?? selected

  return (
    <>
      {!more && <ProcessBand list={all} pick={pick} />}
      <ProcessPanel
        data={data}
        more={more}
        pick={pick}
        help={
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
        }
        gpu={{
          filter: kind,
          rows,
          controls: (
            <div className="categories process-filters" role="group" aria-label="按活动引擎筛选">
              {(['all', ...engines, 'resident'] as const).map((id) => (
                <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
                  {id === 'all' ? '全部' : id === 'resident' ? '显存驻留' : metrics[id].title}
                </button>
              ))}
            </div>
          ),
        }}
      >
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
      </ProcessPanel>
    </>
  )
}
