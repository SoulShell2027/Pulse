import { Activity, ChevronRight, CircuitBoard, Cpu } from 'lucide-react'
import { type GPU, type Metric, type Sys, duration, metrics, shortName, quantity } from './model'
import { hostModel, systemLabel } from './hostNames'
import { Trend, type View } from './Trends'
import { Readout } from './Readout'
import { Help } from './Help'
import { SignalTrace } from './scene/SignalTrace'
import './host-platform.css'

const sources: Record<string, string> = {
  cpu: '处理器负载',
  memory: '内存',
  disk: '存储',
  network: '网络接口',
  gpu: 'GPU 负载',
  power: 'CPU 功耗',
  gpuPower: 'GPU 功耗',
  ane: '神经网络引擎功耗',
  temperature: '硬件温度',
  fan: '风扇转速',
  thermal: '系统热压力',
}
const states = {
  available: '可用',
  permission: '需要权限',
  unsupported: '当前环境不支持',
  disabled: '采集已关闭',
  unavailable: '暂时无读数',
}
const levels: Record<string, string> = {
  normal: '正常',
  nominal: '正常',
  warning: '升高',
  fair: '轻微',
  serious: '较高',
  critical: '严重',
}
function level(value: string) {
  return levels[value] ?? value
}
function Status({ sys, id }: { sys: Sys; id: string }) {
  const state = sys.capabilities?.[id]
  return <span data-access={state}>{state ? states[state] : '暂无读数'}</span>
}

export function HostPlatform({ sys }: { sys: Sys }) {
  const mac = sys.platform === 'darwin'
  const available = Object.entries(sys.capabilities ?? {}).filter(
    ([id]) => id in sources && (mac || !['ane', 'thermal'].includes(id)),
  )
  const access = available.filter(([, s]) => s === 'permission').length
  const title = [systemLabel(sys), sys.container].filter(Boolean).join(' · ')
  const p = sys.values.pCores ?? sys.cores?.filter((c) => c.class === 'P').length
  const e = sys.values.eCores ?? sys.cores?.filter((c) => c.class === 'E').length
  return (
    <section className="panel instrument platform-card">
      <div className="instrument-title">
        <div className="instrument-heading">
          <h2>
            <Cpu size={21} />
            {hostModel(sys) || sys.name}
          </h2>
          <Help title="本机采集" hint="查看系统提供的读数与权限。">
            <p>画面来自被监测主机。缺测的指标会保留为空，零值表示系统实际报告为零。</p>
            {mac ? (
              <p>
                统一内存由处理器和图形核心共享。内存与热压力来自
                macOS，热压力反映系统的散热状态，不能换算成温度。
              </p>
            ) : (
              <p>
                内存压力显示 Linux PSI 的 10
                秒平均值。受虚拟机或容器限制时，硬件与计数器可能来自不同范围。这里显示当前系统能读到的资源。
              </p>
            )}
          </Help>
        </div>
        <span>{title}</span>
      </div>
      <dl className="platform-facts">
        <div>
          <dt>处理器</dt>
          <dd>{sys.cpu || '—'}</dd>
        </div>
        <div>
          <dt>核心布局</dt>
          <dd>
            {p && e
              ? mac
                ? p + ' 性能核 · ' + e + ' 能效核'
                : p + ' 性能线程 · ' + e + ' 能效线程'
              : sys.threads + ' 逻辑处理器'}
          </dd>
        </div>
        {sys.memoryPressure && (
          <div>
            <dt>内存压力</dt>
            <dd>{level(sys.memoryPressure)}</dd>
          </div>
        )}
        {sys.thermalPressure && (
          <div>
            <dt>热压力</dt>
            <dd>{level(sys.thermalPressure)}</dd>
          </div>
        )}
        <div>
          <dt>持续运行</dt>
          <dd>{duration(sys.uptime)}</dd>
        </div>
      </dl>
      {!!available.length && (
        <Readout
          label="采集能力与权限"
          meta={
            access
              ? access + ' 项需要权限'
              : available.filter(([, s]) => s === 'available').length + ' 项可用'
          }
        >
          <section className="readout-group">
            <h3>{title}</h3>
            <dl className="hardware-facts">
              {available.map(([id]) => (
                <div key={id}>
                  <dt>{sources[id]}</dt>
                  <dd>
                    <Status sys={sys} id={id} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          {mac && (
            <p className="instrument-note">
              功耗需要本机管理员单独启动 powermetrics
              采样。只读取近期样本，过期后自动停止显示。温度与风扇取决于系统能提供的通道。
            </p>
          )}
          {!mac && (
            <p className="instrument-note">
              Linux 通过 procfs、sysfs 和 hwmon 采集。NVIDIA 显卡需要可用的
              nvidia-smi，处理器封装功耗需要可读的 RAPL 计数器。
            </p>
          )}
        </Readout>
      )}
    </section>
  )
}

export function SystemGPU({ gpu, view }: { gpu: GPU; view: View }) {
  const choices: Metric[] = [
    'gpu',
    'vram',
    'temp',
    'power',
    'clock',
    'memClock',
    'fan',
    'encode',
    'decode',
  ]
  const ids = choices.filter((k) => gpu.values[k] != null || view.data.history.stats[k])
  const showTrend = gpu.unified && !!view.data.history.stats.gpu
  const title = gpu.unified
    ? [gpu.values.gpuCores ? gpu.values.gpuCores + ' 核' : '', '共享统一内存'].filter(Boolean).join(' · ')
    : gpu.total > 0
      ? quantity(gpu.total, 'GiB', 1) + ' 显存'
      : 'GPU ' + gpu.index
  return (
    <section className="panel instrument platform-gpu" id="part-gpu" tabIndex={-1}>
      <div className="instrument-title">
        <div className="instrument-heading">
          <h2>
            <CircuitBoard size={21} />
            {shortName(gpu.name)}
            {gpu.unified && !/GPU/i.test(gpu.name) ? ' GPU' : ''}
          </h2>
        </div>
        <span>{title}</span>
      </div>
      {ids.length > 0 ? (
        <div className="platform-metrics">
          {ids.map((k) => {
            const item = metrics[k]
            return (
              <button
                key={k}
                style={{ color: item.color }}
                disabled={!view.data.history.stats[k]}
                onClick={() => view.detail(k)}
              >
                <span>
                  {item.title}
                  {view.data.history.stats[k] && <ChevronRight size={14} />}
                </span>
                <strong>{quantity(gpu.values[k], item.unit, item.places)}</strong>
                {!showTrend && <SignalTrace data={view.data} metric={k} />}
              </button>
            )
          })}
        </div>
      ) : (
        <p className="instrument-note">
          GPU 负载 · <Status sys={view.data.live.system} id="gpu" />
        </p>
      )}
      {showTrend && <Trend data={view.data} k="gpu" annotate />}
      {gpu.driver && <small className="instrument-note">驱动 {gpu.driver}</small>}
    </section>
  )
}

export function PlatformCooling({ sys }: { sys: Sys }) {
  return (
    <div className="platform-status">
      {sys.thermalPressure && (
        <span>
          <Activity size={15} />
          热压力 · {level(sys.thermalPressure)}
        </span>
      )}
      {['temperature', 'fan', 'power']
        .filter((id) => sys.capabilities?.[id] && sys.capabilities[id] !== 'available')
        .map((id) => (
          <span key={id}>
            {sources[id]} · <Status sys={sys} id={id} />
          </span>
        ))}
    </div>
  )
}
