import { ChevronLeft, ChevronRight } from 'lucide-react'
import { fmt, quantity, percent, shortName, type GPU, type Sys } from '../model'
import { parts, type SceneSpec } from './scenePlan'
import { macFamily } from '../hostNames'

export function sceneTitle(spec: SceneSpec) {
  switch (spec.kind) {
    case 'mini':
      return 'Mac mini'
    case 'studio':
      return 'Mac Studio'
    case 'notebook':
      return macFamily(spec.model) || 'MacBook'
    case 'chip':
      return spec.apple && spec.gpu ? '芯片 / GPU' : spec.virtual ? '计算资源' : '芯片'
    case 'virtual':
      return '虚拟算力舱'
    case 'generic':
      return '资源拓扑'
    case 'rack':
      return '机架与阵列'
    case 'tower':
      return '整机'
    case 'card':
      return '显卡'
  }
}

export function SceneInspector({
  spec,
  part,
  select,
  sys,
  gpu,
  gpus,
}: {
  spec: SceneSpec
  part: string
  select: (value: string) => void
  sys: Sys
  gpu?: GPU
  gpus: GPU[]
}) {
  const v = sys.values
  const summary = (...values: (string | undefined | false)[]) => values.filter(Boolean).join(' · ')
  const array = spec.kind === 'rack' && gpus.length > 1
  const selected = part.startsWith('gpu:') ? Number(part.slice(4)) : -1
  const card = selected >= 0 ? gpus[selected] : gpu
  function label() {
    switch (part) {
      case 'ports':
        return '机身接口 · 位置与数量示意'
      case 'inside':
        return '内部布局示意'
      case 'chip':
        return summary(
          sys.cpu,
          spec.unified && sys.total > 0 && quantity(sys.total, 'GiB', 0) + ' 统一内存',
        )
      case 'ane':
        return summary(
          '神经网络引擎',
          v.anePower != null
            ? quantity(v.anePower, 'W', 2)
            : sys.capabilities?.ane === 'permission'
              ? '功耗需授权'
              : '暂无功耗读数',
        )
      case 'memory':
        return summary(
          spec.unified ? '统一内存' : '内存',
          v.ram != null && sys.total > 0 && fmt(v.ram, 1) + ' / ' + quantity(sys.total, 'GiB', 1),
          sys.total > 0 && v.ram != null && percent((v.ram / sys.total) * 100),
        )
      case 'cpu':
        return spec.p && spec.e
          ? summary(
              spec.p + ' 性能核' + (v.pLoad != null ? ' ' + percent(v.pLoad) : ''),
              spec.e + ' 能效核' + (v.eLoad != null ? ' ' + percent(v.eLoad) : ''),
            )
          : summary(sys.cpu, v.cpu != null && percent(v.cpu))
      case 'io':
        return (
          summary(
            v.read != null && '读取 ' + quantity(v.read, 'MiB/s', 2),
            v.rx != null && '下行 ' + quantity(v.rx, 'MiB/s', 2),
          ) || 'I/O 通道示意'
        )
    }
    if (part.startsWith('gpu')) {
      if (array && selected < 0) return gpus.length + ' 块 GPU · 阵列示意'
      return (
        summary(
          array && card ? 'GPU ' + card.index : undefined,
          card && shortName(card.name),
          card?.values.gpuCores ? card.values.gpuCores + ' 核' : undefined,
          card?.values.gpu != null && percent(card.values.gpu),
        ) || '图形单元'
      )
    }
    if (spec.kind === 'chip' && spec.apple)
      return (
        summary(
          spec.p > 0 && spec.p + ' 性能核',
          spec.e > 0 && spec.e + ' 能效核',
          spec.gpuCores ? spec.gpuCores + ' 核 GPU' : undefined,
          spec.memoryGiB != null && quantity(spec.memoryGiB, 'GiB') + ' 统一内存',
        ) || spec.cpu
      )
    if (spec.kind === 'virtual') return summary(spec.virtual, '虚拟算力舱')
    if (spec.kind === 'generic') return '可见资源拓扑示意'
    if (spec.kind === 'rack') return summary('机架布局示意', gpus.length > 0 && gpus.length + ' 块 GPU')
    if (spec.kind === 'chip') return summary(spec.cpu, '计算单元示意')
    return summary(
      spec.cpu,
      spec.memoryGiB != null && quantity(spec.memoryGiB, 'GiB') + (spec.unified ? ' 统一内存' : ' 内存'),
    )
  }
  const text = label()
  const step = (dir: number) =>
    select(
      'gpu:' +
        (selected < 0 ? (dir > 0 ? 0 : gpus.length - 1) : (selected + dir + gpus.length) % gpus.length),
    )
  return (
    <div className="scene-inspector">
      <div className="scene-readout">
        {array && part.startsWith('gpu') && (
          <button aria-label="上一块显卡" onClick={() => step(-1)}>
            <ChevronLeft size={16} />
          </button>
        )}
        <strong title={text}>{text}</strong>
        {array && part.startsWith('gpu') && (
          <button aria-label="下一块显卡" onClick={() => step(1)}>
            <ChevronRight size={16} />
          </button>
        )}
      </div>
      <div role="group" aria-label="观察部件" className="pc-switch scene-parts">
        {parts(spec).map(([key, title]) => (
          <button
            key={key}
            aria-pressed={part === key || (key === 'gpu' && selected >= 0)}
            onClick={() => select(key)}
          >
            {title}
          </button>
        ))}
      </div>
    </div>
  )
}
