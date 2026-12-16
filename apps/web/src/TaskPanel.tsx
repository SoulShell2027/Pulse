import { useState, useRef } from 'react'
import { Activity, ChevronRight, Download, Upload } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { fmt, quantity, time } from './model'
import { useFeed } from './useFeed'
import {
  adapters,
  taskStatus,
  sharePeriod,
  readPeriod,
  metering,
  priceOf,
  comparable,
  type SharedPeriod,
  type TaskFact,
  type Tasks,
  type Period,
} from './taskCompare'
import './task-panel.css'

const activity = (p: Period) => (p.kind === 'work' ? '任务运行' : '进程活动')
const id = (p: Period) => [p.pid, p.started, p.start, p.kind, p.adapter, p.source].join('/')
const elapsed = (s: number) =>
  s < 60 ? fmt(s, 1) + ' 秒' : s < 3600 ? fmt(s / 60, 1) + ' 分钟' : fmt(s / 3600, 2) + ' 小时'
const stamp = (ms: number) =>
  new Date(ms).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) + ' ' + time(ms)
const info = {
  running: '运行',
  queued: '等待',
  remaining: '运行与等待合计',
  requests: '接口负载计数',
  completed: '已完成',
  progress: '进度',
  lastSeconds: '上次用时',
}
const source = { native: '应用接口', metrics: '数值插件', configured: '本机规则', process: '进程名称' }
const metrics = (x: TaskFact) =>
  [
    ['CPU', quantity(x.cpu, '%', 1)],
    ['内存', quantity(x.ram, 'MiB', 1)],
    ['GPU', quantity(x.gpu, '%', 1)],
    ['显存', quantity(x.vram, 'MiB', 1)],
  ].filter(([, v]) => v !== '—')

function Instance({ x }: { x: TaskFact }) {
  const counts = Object.entries(x.work ?? {}) as [keyof typeof info, number][]
  return (
    <article className="task-instance">
      <header>
        <strong>
          {adapters[x.adapter]} · {x.pid}
        </strong>
        <span>
          {taskStatus[x.status] || '暂不支持'}
          {x.code ? ' · ' + x.code : ''}
        </span>
      </header>
      <small>
        {source[x.source]} · {time(x.checkedAt ?? x.at)}
        {x.period ? ' · ' + activity(x.period) + ' ' + elapsed(x.period.seconds) : ''}
      </small>
      {counts.length > 0 && (
        <div className="task-counts">
          {counts.map(([k, v]) => (
            <span key={k}>
              {info[k]}{' '}
              <b>
                {k === 'progress' ? quantity(v, '%', 1) : k === 'lastSeconds' ? elapsed(v) : fmt(v, 0)}
              </b>
            </span>
          ))}
        </div>
      )}
      {x.work?.progress != null && <progress aria-label="进度" value={x.work.progress} max={100} />}
      <div className="task-readings">
        {metrics(x).map(([k, v]) => (
          <span key={k}>
            {k} <b>{v}</b>
          </span>
        ))}
      </div>
      {x.work?.requests != null && <small>仅计接口报告的负载。零值无法确认没有任务。</small>}
    </article>
  )
}

const money = (v?: number) => (v == null ? '—' : v > 0 && v < 0.001 ? '< ¥0.001' : '¥' + fmt(v, 3))
function figures(p: SharedPeriod, price?: number) {
  const m = metering(p, price)
  return [
    ['时长', elapsed(p.seconds)],
    ['CPU 峰值', quantity(p.cpuPeak, '%', 1)],
    ['内存峰值', quantity(p.ramPeak, 'MiB', 1)],
    ['GPU 峰值', quantity(p.gpuPeak, '%', 1)],
    ['显存峰值', quantity(p.vramPeak, 'MiB', 1)],
    ...(p.kind === 'work'
      ? [
          ['同期显卡用电', quantity(m?.wh, 'Wh', 3)],
          ['已计量显卡', m ? m.measured + ' / ' + m.total : '—'],
          ['最短计量覆盖', quantity(m ? m.coverage * 100 : undefined, '%', 1)],
          ['计量部分估价', money(m?.cost)],
        ]
      : []),
  ]
}
function tariff() {
  try {
    return localStorage.getItem('pulse.price') ?? ''
  } catch {
    return ''
  }
}
function Comparison({ record }: { record: Period }) {
  const upload = useRef<HTMLInputElement>(null)
  const [other, compare] = useState<SharedPeriod>()
  const [error, fail] = useState('')
  const [rate, edit] = useState(tariff)
  const a = sharePeriod(record),
    price = priceOf(rate),
    columns = figures(a, price)
  const right = other ? figures(other, price) : undefined
  const result = other ? comparable(a, other) : undefined
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(a)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'pulse-' + a.adapter + '-' + a.kind + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 3000)
  }
  async function load(file: File) {
    fail('')
    compare(undefined)
    try {
      const b = file.size <= 16384 ? readPeriod(await file.text()) : undefined
      if (!b) return fail('文件不是有效的 Pulse 时段摘要。')
      if (a.adapter !== b.adapter || a.kind !== b.kind) return fail('请选择同一应用、同类证据的摘要。')
      compare(b)
    } catch {
      fail('无法读取摘要文件。')
    }
  }
  return (
    <div className="task-compare">
      <div className="task-import">
        <button className="link" disabled={!a.seconds} onClick={download}>
          <Download size={15} />
          导出摘要
        </button>
        <button className="link" disabled={!a.seconds} onClick={() => upload.current?.click()}>
          <Upload size={15} />
          导入对比
        </button>
        <input
          ref={upload}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void load(file)
          }}
        />
        {other && (
          <button className="link" onClick={() => compare(undefined)}>
            移除对比
          </button>
        )}
      </div>
      {!!error && <p role="alert">{error}</p>}
      {record.kind === 'work' && (
        <label>
          统一电价{' '}
          <input
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={rate}
            placeholder="未设置"
            onChange={(e) => edit(e.target.value)}
          />{' '}
          元/kWh
        </label>
      )}
      <table>
        <thead>
          <tr>
            <th>指标</th>
            <th>本机</th>
            {right && <th>导入</th>}
          </tr>
        </thead>
        <tbody>
          {columns.map(([key, value], i) => (
            <tr key={key}>
              <th scope="row">{key}</th>
              <td>{value}</td>
              {right && <td>{right[i][1]}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {result && (
        <p role="status">
          {typeof result === 'string'
            ? result
            : '本机相对导入时段用时差 ' +
              (result.seconds > 0 ? '+' : '') +
              fmt(result.seconds, 1) +
              ' 秒，用电差 ' +
              (result.wh > 0 ? '+' : '') +
              fmt(result.wh, 3) +
              ' Wh。'}
        </p>
      )}
      {record.kind === 'work' ? (
        <p>按同一时段有读数的显卡总功耗估算，包含其他并发任务。缺测时段未计费，重叠时段请勿累加。</p>
      ) : (
        <p>进程活动只能说明资源占用。没有任务执行证据，不估算费用。</p>
      )}
      <p>
        可导入另一台设备的同类摘要。文件仅含应用类别、时长和资源统计，留在本浏览器。请自行确认两次工作的内容与规模是否可比。
      </p>
    </div>
  )
}

function TaskSheet({ data, error, paused }: { data?: Tasks; error: boolean; paused: boolean }) {
  const [tab, choose] = useState<'now' | 'recent' | 'help'>('now')
  const [picked, pick] = useState('')
  const periods = data?.recent ?? []
  const p = periods.find((v) => id(v) === picked) ?? periods[0]
  const current = data?.current ?? []
  return (
    <div className="task-sheet">
      <div role="group" className="task-tabs" aria-label="任务视图">
        {(
          [
            ['now', '当前'],
            ['recent', '时段对比'],
            ['help', '接入说明'],
          ] as const
        ).map(([k, v]) => (
          <button key={k} aria-pressed={k === tab} onClick={() => choose(k)}>
            {v}
          </button>
        ))}
      </div>
      {tab === 'help' ? (
        <>
          <h3>哪些读数能确认任务？</h3>
          <p>
            数值插件连续两次报告正在运行时，才记录任务时段。应用打开、排队和资源繁忙分别显示。记录只保存在本机内存中，最多保留
            24 小时内最近结束的 128 段。
          </p>
          <p>
            在可执行文件旁的 apps.json 中添加规则，保存并重启。以下示例仅识别 FFmpeg
            进程。已有规则时只加入数组中的对象。
          </p>
          <code>{'[{"adapter":"ffmpeg","monitor":"process"}]'}</code>
          <p>
            ComfyUI 可读运行与排队合计，vLLM 可读接口负载，Ollama 可检查接口响应。LM
            Studio、Docker、Blender 和 FFmpeg 可识别进程。应用接口需显式授权。详见随包的任务说明。
          </p>
        </>
      ) : error ? (
        <p role="alert">无法读取本机任务，恢复连接后重试。</p>
      ) : !data ? (
        <p>{paused ? '恢复采样后读取任务。' : '正在读取任务…'}</p>
      ) : (
        <>
          <p>
            {paused ? '已暂停 · ' : ''}
            {data.at ? '进程采样 ' + time(data.at) : '等待进程采样'}
            {data.partial ? ' · 部分进程无法读取' : ''}
          </p>
          {tab === 'now' ? (
            current.length ? (
              current.map((x) => <Instance key={x.pid + ':' + x.started} x={x} />)
            ) : (
              <p>暂无匹配的进程。打开「接入说明」查看支持的应用和授权方式。</p>
            )
          ) : p ? (
            <>
              <label>
                已结束的时段
                <select value={id(p)} onChange={(e) => pick(e.target.value)}>
                  {periods.map((item) => (
                    <option key={id(item)} value={id(item)}>
                      {adapters[item.adapter]} · {activity(item)} · {stamp(item.start)} · PID {item.pid}
                    </option>
                  ))}
                </select>
              </label>
              <Comparison key={id(p)} record={p} />
            </>
          ) : (
            <p>尚无已结束的时段。连续观测到任务或进程活动后，记录会在活动结束时出现。</p>
          )}
        </>
      )}
    </div>
  )
}

export function TaskPanel({ paused }: { paused: boolean }) {
  const [open, show] = useState(false)
  const { data, error } = useFeed<Tasks>('/api/tasks', paused, 5000)
  const count = data?.current?.length
  return (
    <>
      <button className="task-control" aria-haspopup="dialog" onClick={() => show(true)}>
        <Activity size={16} aria-hidden />
        任务与成本{!paused && !error && count ? ' · ' + count + ' 个进程' : ''}
        <ChevronRight size={15} />
      </button>
      {open && (
        <Dialog title="任务与成本" close={() => show(false)}>
          <TaskSheet data={data} paused={paused} error={error} />
        </Dialog>
      )}
    </>
  )
}
