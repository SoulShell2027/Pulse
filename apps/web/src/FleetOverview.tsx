import { useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronRight, Sparkles } from 'lucide-react'
import { Dialog } from '@pulse/ui'
import { Help } from './Help'
import { Rolling } from './Rolling'
import { fmt, percent, quantity, shortName, time, watts } from './model'
import type { HostRow } from './fleet'
import { fleetRecommendation, type FleetRecommendation } from './fleetRecommendation'
import './fleet-overview.css'

type Props = {
  rows: HostRow[]
  eligible: HostRow[]
  minimum: string
  paused: boolean
  missing: boolean
  setMissing: (v: boolean) => void
  children?: ReactNode
}

function candidateStatus(d: FleetRecommendation, paused: boolean, missing: boolean) {
  if (paused) return '恢复采样后再推荐'
  if (missing) return '查看在线设备后再推荐'
  if (!d.online) return '暂无在线设备'
  if (!d.dedicated) return d.sharedHosts ? '统一内存由 CPU 与 GPU 共享，单独统计' : '暂无独立显卡'
  if (!d.selected) return '筛选范围内暂无在线设备'
  if (!d.considered) return '当前筛选范围内没有独立显卡'
  return '暂无满足条件的显卡'
}

function CardReadings({ choice }: { choice: FleetRecommendation['candidates'][number] }) {
  const { card, free, gpu } = choice
  const temp = card.values.temp
  return (
    <span className="fleet-choice-values">
      <span>可用 {quantity(free, 'GiB', 2)}</span>
      <span>负载 {percent(gpu)}</span>
      <span data-warm={temp != null && temp >= 75}>
        {temp == null ? '温度未知' : quantity(temp, '°C', 1)}
      </span>
    </span>
  )
}

function Shortlist({ report, close }: { report: FleetRecommendation; close: () => void }) {
  return (
    <Dialog title="单卡比较" color="var(--aqua)" close={close}>
      <p className="fleet-choice-note">
        打开时快照 · {report.candidates.length} / {report.considered} 张入选，{report.known} 张有温度读数
      </p>
      <ol className="fleet-choices">
        {report.candidates.map((choice, i) => {
          const { row, card } = choice
          return (
            <li key={row.peer.address + '-' + card.index}>
              <span className="fleet-choice-rank">{i + 1}</span>
              <div>
                <strong>
                  {row.title} · GPU {card.index}
                </strong>
                <small>
                  {shortName(card.name)} · {row.peer.address} · {time(row.peer.live!.time)}
                </small>
                <CardReadings choice={choice} />
              </div>
              <a
                className="link"
                href={row.local ? '#overview' : 'http://' + row.peer.address + '/#overview'}
                target={row.local ? undefined : '_blank'}
                rel="noopener noreferrer"
                aria-label={'查看主机总览 ' + row.title + ' ' + row.peer.address}
              >
                主机 <ArrowUpRight size={15} aria-hidden />
              </a>
            </li>
          )
        })}
      </ol>
      <p className="fleet-choice-note">
        仅供选择主机时参考。使用前请核实模型兼容性、显存余量与散热状态。
      </p>
    </Dialog>
  )
}

export function FleetOverview({ rows, eligible, minimum, paused, missing, setMissing, children }: Props) {
  const overview = fleetRecommendation(rows, eligible, minimum, paused || missing)
  // Keep order and host links still while a person reads the comparison.
  const [snapshot, inspect] = useState<FleetRecommendation>()
  const { online, watts: power, powerCount, cards, dedicated, sharedHosts, peak, most } = overview
  const absent = rows.length - online
  const first = overview.candidates[0]
  const sharedOnly = !!sharedHosts && !dedicated
  return (
    <>
      <section className="fleet-summary panel" aria-label="所选分组概况" data-still={paused || !online}>
        {children}
        <div>
          <span>{paused ? '上次在线' : '在线设备'}</span>
          <strong>
            {online}
            <small> / {rows.length} 台</small>
          </strong>
          {absent || missing ? (
            <button
              type="button"
              className="fleet-attention"
              aria-pressed={missing}
              onClick={() => setMissing(!missing)}
            >
              {missing ? '查看全部设备' : absent + ' 台未更新'}
            </button>
          ) : (
            <small>{paused ? '更新已暂停' : '全部已连接'}</small>
          )}
        </div>
        <div>
          <span>GPU 功耗合计</span>
          <strong>
            <Rolling text={watts(power)} />
            {power != null && <small> W</small>}
          </strong>
          <small>{cards ? powerCount + ' / ' + cards + ' 个 GPU 有读数' : '暂无 GPU 读数'}</small>
        </div>
        <div>
          <span>单卡可用显存最多</span>
          <strong>
            <Rolling text={fmt(most?.free)} />
            {most && <small> GiB</small>}
          </strong>
          <small>
            {most
              ? most.title + ' · GPU ' + most.largest?.index
              : sharedOnly
                ? '统一内存单列'
                : '暂无可用读数'}
          </small>
        </div>
      </section>
      <div className="fleet-totals">
        {peak && (
          <span>
            GPU 负载最高 <b>{percent(peak.gpu)}</b> · {peak.title}
          </span>
        )}
        {dedicated > 0 && (
          <span>
            已用专用显存 <b>{quantity(overview.used, 'GiB', 1)}</b> · {overview.usedCount} / {dedicated}{' '}
            张
          </span>
        )}
        {sharedHosts > 0 && (
          <span>
            已用统一内存 <b>{quantity(overview.sharedUsed, 'GiB', 1)}</b> · {overview.sharedCount} /{' '}
            {sharedHosts} 台
          </span>
        )}
      </div>
      <section className="fleet-choice" aria-label="单卡推荐">
        <div className="fleet-choice-title">
          <Sparkles size={16} aria-hidden />
          <span>{minimum ? '单卡 ≥ ' + minimum + ' GiB' : '单卡推荐'}</span>
          <Help title="单卡推荐依据" hint="综合比较同一张显卡的负载、温度和显存余量。">
            <p>
              上方总数覆盖所选分组的在线设备。功耗只合计各 GPU
              最近一次有效读数，每台设备的统一内存只算一次。
            </p>
            <p>
              推荐跟随搜索和单卡显存筛选。只看可用显存大于零且达到要求的独立显卡。负载缺失或达到
              90%、温度达到 85 °C、已报告热限制或外部功率制动时跳过。
            </p>
            <p>
              先比较负载，每 10 个百分点为一档。同档优先温度低于 75 °C
              的卡，其次是有更高温度读数的卡，温度未知排在同档最后。再选可用显存较多的卡。
            </p>
            <p>各主机采样时刻可能不同。推荐未检查模型兼容性，也不会分配或启动任务。</p>
          </Help>
        </div>
        {first ? (
          <>
            <strong>
              {first.row.title} · GPU {first.card.index}
            </strong>
            <CardReadings choice={first} />
            <button type="button" className="link" onClick={() => inspect(overview)}>
              {overview.candidates.length} 张候选 <ChevronRight size={15} aria-hidden />
            </button>
          </>
        ) : (
          <span className="fleet-choice-note">{candidateStatus(overview, paused, missing)}</span>
        )}
      </section>
      {snapshot && <Shortlist report={snapshot} close={() => inspect(undefined)} />}
    </>
  )
}
