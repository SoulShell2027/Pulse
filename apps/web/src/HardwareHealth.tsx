import { useContext, useState } from 'react'
import { Dialog } from '@pulse/ui'
import { ChevronRight, HeartPulse, TriangleAlert } from 'lucide-react'
import { fmt, type HardwareHealth, type ThermalProfile } from './model'
import { Help } from './Help'
import { Rhythm } from './Rhythm'
import { Rolling } from './Rolling'
import './hardware-health.css'

type Signal = NonNullable<HardwareHealth['signals']>[number]
const bands = { low: '轻载', medium: '中载', high: '高载', all: '全部负载' }

function sensorName({ kind, index }: ThermalProfile) {
  const gpu = 'GPU ' + index
  return {
    cpu: 'CPU 封装',
    gpu,
    hotspot: gpu + ' 热点',
    vram: gpu + ' 显存',
    dimm: '内存条最高',
    pch: '芯片组',
    vrm: '供电模块',
    drive: '磁盘 ' + index,
  }[kind]
}

function issue({ kind, index }: Signal) {
  const gpu = 'GPU ' + index
  const drive = '磁盘 ' + index
  return {
    thermal: gpu + ' 报告温度限频，可核对风扇转速与散热状态。',
    brake: gpu + ' 正在触发外部供电限制，可核对驱动记录。',
    ecc: gpu + ' 在驱动本次运行期间记录过未纠正的 ECC 错误。',
    storage: drive + ' 报告健康异常，请查看磁盘状态和控制器警告。',
    wear: drive + ' 已达到厂商估计的写入寿命，建议检查备份与介质状态。',
    media: drive + ' 记录过介质错误，可核对累计次数是否继续增加。',
    network: '本次采样发现网卡收发错误，详见网络接口的错误计数。',
  }[kind]
}

function offset(p: ThermalProfile) {
  if (p.mean == null) return p.band ? '积累 ' + p.minutes + ' / 30 分钟' : '缺少负载读数'
  const delta = Math.round((p.current - p.mean) * 10) / 10
  return delta === 0
    ? '与均值相同'
    : (delta > 0 ? '高于' : '低于') + '均值 ' + fmt(Math.abs(delta), 1) + ' °C'
}

// Each petal corresponds to one real thermal reading. No pulses without data.
function Petals({ items }: { items: ThermalProfile[] }) {
  const count = items.length
  return (
    <svg className="thermal-petals" viewBox="0 0 100 100" fill="none" aria-hidden>
      <circle
        cx="50"
        cy="50"
        r="45"
        stroke="currentColor"
        opacity=".35"
        strokeDasharray="1 5"
        pathLength="180"
      />
      <circle cx="50" cy="50" r="16" stroke="currentColor" opacity=".65" />
      <path
        d="M39 50h6l3-7 4 14 3-7h6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {items.map((p, i) => {
        const r = 22 + Math.min(22, p.current / 5)
        const d = 360 / count
        return (
          <g
            key={p.kind + p.index}
            transform={'translate(50 50) rotate(' + (i * d - 90) + ')'}
            color={p.elevated ? 'var(--orange)' : 'currentColor'}
          >
            {[0, 1, 2, 3, 4].map((j) => (
              <circle
                key={j}
                r={r - j * 0.92}
                stroke="currentColor"
                opacity={1 - j * 0.17}
                pathLength="360"
                strokeDasharray={d * 0.82 + ' 360'}
                strokeLinecap="round"
              />
            ))}
          </g>
        )
      })}
    </svg>
  )
}

export function HealthPanel({ health }: { health: HardwareHealth }) {
  const [open, show] = useState(false)
  const { rest } = useContext(Rhythm)
  const rows = health.profiles
  const ready = rows.filter((p) => p.mean != null).length
  const elevated = rows.filter((p) => p.elevated)
  const signals = health.signals ?? []
  const note = signals.length
    ? issue(signals[0])
    : elevated.length
      ? sensorName(elevated[0]) + ' 持续高于温度基线'
      : !rows.length
        ? '暂未读到可比较的温度'
        : ready === 0
          ? '正在积累温度基线'
          : ready + ' / ' + rows.length + ' 项已有参考均值'
  return (
    <>
      <section
        id="part-health"
        tabIndex={-1}
        className="panel hardware-health"
        data-alert={health.attention > 0 || undefined}
      >
        <button
          className="thermal-report"
          onClick={() => show(true)}
          aria-haspopup="dialog"
          aria-label="查看硬件健康档案"
        >
          <Petals items={rows} />
          <span className="thermal-heading">
            <strong>硬件健康档案</strong>
            <small>
              {rest ? '已暂停更新 · ' : ''}
              {note}
            </small>
          </span>
          <span className="thermal-status">
            {health.attention ? (
              <>
                <TriangleAlert size={16} />
                {health.attention} 项需关注
              </>
            ) : (
              <>
                <HeartPulse size={16} />
                {rows.length ? rows.length + ' 项温度' : '查看详情'}
              </>
            )}
            <ChevronRight size={16} />
          </span>
        </button>
      </section>
      {open && (
        <Dialog
          title="硬件健康档案"
          close={() => show(false)}
          color={health.attention ? 'var(--orange)' : 'var(--aqua)'}
        >
          <div className="thermal-details">
            {rest && <p>读数更新已暂停</p>}
            {health.attention > 0 && (
              <div className="thermal-issues">
                <h3>
                  <TriangleAlert size={17} aria-hidden />
                  {health.attention} 项需关注
                </h3>
                {signals.map((s) => (
                  <p key={s.kind + s.index}>{issue(s)}</p>
                ))}
                {elevated.map((p) => (
                  <p key={p.kind + p.index}>
                    {sensorName(p)} 已持续 30 秒达到温升提醒线，当前{offset(p)}。
                  </p>
                ))}
              </div>
            )}
            <div className="thermal-baseline">
              <div className="instrument-heading">
                <h3>温度基线</h3>
                <Help title="温度基线与提醒" hint="按负载比较近期温度，持续达到提醒线 30 秒才提示。">
                  <p>
                    CPU 和各张 GPU 分别按负载统计。低于 20% 为轻载，20% 至不足 60% 为中载，60%
                    及以上为高载。其他部件合并统计，未确认的主板通道不参与。
                  </p>
                  <p>每组每分钟至少要有 5 次有效采样，累计 30 个有效分钟后开始比较。</p>
                  <p>
                    在平均温度上加 8 °C 或 3 倍标准差，取较高值作为提醒线。连续达到提醒线 30
                    秒才提示，切换负载组或中断后重新计时。
                  </p>
                  <p>
                    温升只反映相对近期的变化。是否限频以驱动报告为准。判断累计错误时，请结合发生时间和变化趋势。
                  </p>
                </Help>
              </div>
              <small>近 14 天 · {ready} 项可比较</small>
            </div>
            {!rows.length && <p>当前没有可用于建立温度基线的读数。</p>}
            <ul>
              {rows.map((p) => (
                <li key={p.kind + p.index} data-alert={p.elevated || undefined}>
                  <div>
                    <strong>{sensorName(p)}</strong>
                    {p.band && <small>{bands[p.band]}</small>}
                  </div>
                  <div>
                    <strong>
                      <Rolling text={fmt(p.current, 1)} /> °C
                    </strong>
                    <small>{offset(p)}</small>
                  </div>
                  {p.mean != null ? (
                    <p>
                      已积累 {fmt(p.minutes, 0)} 分钟 · 平均 {fmt(p.mean, 1)} °C · 提醒线{' '}
                      {fmt(p.threshold, 1)} °C
                    </p>
                  ) : p.band ? (
                    <progress
                      aria-label={sensorName(p) + ' 基线积累进度'}
                      max={30}
                      value={Math.min(p.minutes, 30)}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
            <p>
              {
                {
                  session: '本次运行有效',
                  saved: '档案已保存在此主机',
                  pending: '等待首个有效分钟写入',
                  unavailable: '无法保存到此主机，暂在内存中积累',
                }[health.storage]
              }
            </p>
          </div>
        </Dialog>
      )}
    </>
  )
}
