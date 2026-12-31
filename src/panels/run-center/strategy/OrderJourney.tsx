// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import {
  AgentHandoffs,
  BranchGraph,
  type BranchGraphNode,
  type Handoff,
  type HandoffAgent,
} from '@katana-ui/react/quant'
import { formatDate, formatTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { orderStatus, orderTypeName, quantityText } from './activity'
import type { ExecutionRow } from './execution-monitor'
import { ExecutionFillTable } from './ExecutionFills'
import { useCostBasisLabels } from './use-cost-exclusions'
import type { CostSection } from './execution-cost'
import { journeyAt, orderJourney, type JourneyEvent } from './order-journey'
import { fillKey } from './selection'
import type { StrategyView } from './types'
import './order-journey.css'

export function OrderJourney({
  rows,
  current,
  sections,
  view,
}: {
  rows: readonly ExecutionRow[]
  current: ExecutionRow
  sections: readonly CostSection[]
  view: StrategyView
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [mode, setMode] = useState('graph')
  const [inspected, setInspected] = useState<string | null>(null)
  const [family, setFamily] = useState(false)
  const [position, setPosition] = useState<{ scope: string; time: number } | null>(null)
  const [details, setDetails] = useState('')
  const labels = useCostBasisLabels()
  const journey = orderJourney(rows, current, view.selected?.fills ?? [], family)
  if (!journey) return <p className="kc-cost-note">{t`订单归属有冲突，无法连接回报。`}</p>
  const { root, events, steps, untimed } = journey
  const picked = view.fill ? fillKey(view.fill) : inspected
  const selected =
    events.find((event) => event.row.key === current.key && event.id === picked) ??
    events.find((event) => event.id === current.key)!
  const scope = family ? root.key : current.key
  const start = steps[0]?.time
  const at = position?.scope === scope ? position.time : (steps.find((s) => s.id === selected.id)?.time ?? start)
  const snapshot = mode === 'replay' && at != null ? journeyAt(steps, at, sections) : null
  const pick = (event: JourneyEvent, move = false) => {
    // 回放母单时，游标落到某张子单只切换焦点，不能顺带缩小统计范围。
    if (mode === 'replay' && current.key === root.key && event.row !== root) setFamily(true)
    if (mode === 'graph') setFamily(false)
    if (move && event.time !== null) setPosition({ scope, time: event.time })
    setInspected(event.id)
    if (event.fill) view.pickFill(event.fill)
    else view.pickOrder(event.row.order)
  }
  const time = (event: JourneyEvent) => (event.time === null ? '—' : formatTime(event.time, true, zone))
  const kind = (event: JourneyEvent) => {
    if (event.kind === 'fill') return t`成交`
    if (event.kind === 'ack') return t`确认`
    if (event.kind === 'reject') return event.row.order.orderStatus === 'DENIED' ? t`已拦截` : t`拒单`
    return event.row.children.length ? t`母单` : event.parentId ? t`子单` : t`委托`
  }
  // 改单后的快照只有当前数量，不能拿它当作历史报单数量。
  const quantity = (event: JourneyEvent) =>
    event.fill?.lastQty ?? (event.row.order.amended ? null : event.row.order.quantity)
  const size = (event: JourneyEvent) => {
    const value = quantity(event)
    return value === null
      ? '—'
      : quantityText(view.selected, event.row.order.instrumentId, value, event.fill?.fromLedger)
  }
  const title = (event: JourneyEvent) => {
    const { order } = event.row
    if (event.fill) return event.fill.tradeId + ' @ ' + event.fill.lastPx
    if (event.kind !== 'order') return order.clientOrderId
    return (
      (order.orderSide === 'BUY' ? t`买入` : order.orderSide === 'SELL' ? t`卖出` : order.orderSide) +
      ' ' +
      order.clientOrderId
    )
  }
  const summary = (event: JourneyEvent) => {
    const { order } = event.row
    return [
      order.instrumentId,
      order.clientOrderId,
      orderTypeName(order.orderType),
      orderStatus(order.orderStatus),
      event.fill?.tradeId,
      event.time === null ? t`缺事件时间` : formatDate(event.time, zone) + ' ' + time(event),
      event.kind === 'reject' && order.lastEvent,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const nodes: BranchGraphNode[] = events.map((event) => ({
    id: event.id,
    parentIds: event.parentId ? [event.parentId] : [],
    lane: event.lane,
    label: title(event),
    tag: kind(event),
    time: time(event),
    value: size(event),
    color: event.kind === 'reject' ? 'var(--k-status-danger-foreground)' : undefined,
    description: summary(event),
  }))
  const transfers: Handoff[] = steps.map((event) => {
    const child = event.row.key !== root.key
    const destination = child ? 'child' : 'order'
    const submit = event.kind === 'order'
    const value = quantity(event)
    return {
      id: event.id,
      from: submit ? (child ? 'order' : 'strategy') : destination,
      to: submit ? destination : event.kind,
      seconds: event.seconds,
      value: value === null ? Number.NaN : Number(value),
      unit:
        value === null
          ? undefined
          : quantityText(view.selected, event.row.order.instrumentId, '', event.fill?.fromLedger).trim() || undefined,
      note: [time(event), submit ? t`报单` : kind(event), title(event)].join(' · '),
    }
  })
  const agents: HandoffAgent[] = [
    { id: 'strategy', name: t`策略`, glyph: 'orbit' },
    { id: 'order', name: root.children.length ? t`母单` : t`委托`, glyph: 'merge' },
    { id: 'child', name: t`子单`, glyph: 'grid' },
    { id: 'ack', name: t`确认`, glyph: 'pulse' },
    { id: 'reject', name: t`拒单`, glyph: 'pulse' },
    { id: 'fill', name: t`成交`, glyph: 'merge' },
  ]
  const used = new Set(transfers.flatMap(({ from, to }) => [from, to]))
  return (
    <div className="kc-order-journey">
      <div className="kc-journey-toolbar">
        <strong title={current.order.instrumentId}>{current.order.instrumentId}</strong>
        <Segmented
          size="sm"
          value={mode}
          label={t`订单关联视图`}
          options={[
            ['graph', t`分支`],
            ['replay', t`回放`],
          ]}
          onValue={(next) => {
            if (!next) return
            setMode(next)
            setPosition(null)
            setDetails('')
          }}
        />
        {mode === 'replay' && current.key !== root.key && (
          <Segmented
            size="sm"
            value={family ? 'all' : 'child'}
            label={t`回放范围`}
            options={[
              ['child', t`当前子单`],
              ['all', t`整张母单`],
            ]}
            onValue={(value) => {
              if (!value) return
              setFamily(value === 'all')
              setPosition(null)
              setDetails('')
            }}
          />
        )}
      </div>
      {mode === 'graph' ? (
        <>
          <BranchGraph
            label={t`父子单与成交`}
            nodes={nodes}
            selectedId={selected.id}
            onSelect={(id) => {
              const event = events.find((item) => item.id === id)
              if (event) pick(event)
            }}
            rowHeight={32}
          />
          <div className="kc-journey-selection" role="status">
            {kind(selected)} · {size(selected)} · {summary(selected)}
          </div>
        </>
      ) : (
        <>
          <AgentHandoffs
            key={scope}
            title={t`回报时序`}
            agents={agents.filter((agent) => used.has(agent.id))}
            handoffs={transfers}
            labels={{
              play: t`播放`,
              pause: t`暂停`,
              replay: t`重新播放`,
              seek: t`定位订单回报`,
              empty: t`暂无带时间的回报`,
            }}
            playback={{
              duration: Math.max(steps.length, 3),
              time: at == null || start == null ? undefined : Math.max(0, (at - start) / 1000),
              onTimeChange: (seconds) => {
                if (start == null) return
                // 游标还在两条回报之间时，下一条不能提前进入累计值。
                const time = start + Math.floor(seconds * 1000 + 1e-6)
                setPosition({ scope, time })
              },
            }}
            onSelect={(index) => pick(steps[index])}
          />
          {snapshot && at != null && (
            <div className="kc-journey-cost" role="group" aria-label={t`回放成交`}>
              <div className="kc-cost-chips">
                <span>
                  {t`截至`} {formatTime(at, true, zone)}
                </span>
                <strong>
                  {t`累计成交`}{' '}
                  {snapshot.quantity === null
                    ? '—'
                    : quantityText(view.selected, current.order.instrumentId, snapshot.quantity, snapshot.ledger)}
                </strong>
                <span>
                  {t`均价`} {snapshot.average ?? '—'}
                </span>
                <span>{t`${snapshot.count} 笔`}</span>
              </div>
              {snapshot.groups.map(({ basis, currency, stats, rows: members }) => {
                const id = JSON.stringify([scope, basis, currency])
                const expanded = details === id
                return (
                  <div key={id}>
                    <div className="kc-cost-chips">
                      <Button size="sm" aria-expanded={expanded} onClick={() => setDetails(expanded ? '' : id)}>
                        {t`成交明细`} · {stats.count}
                      </Button>
                      <span>
                        {labels[basis]} · {currency || '—'}
                      </span>
                      {basis !== 'none' && (
                        <span>
                          {t`滑点`} {stats.slippage}
                        </span>
                      )}
                      <span>
                        {t`手续费`} {stats.missingFees ? '—' : stats.fee}
                      </span>
                      {stats.otherFees.map((f) => ' + ' + f.amount + ' ' + f.currency).join('')}
                      {stats.missingFees > 0 && <span>{t`缺 ${stats.missingFees} 笔手续费`}</span>}
                      <strong>
                        {t`执行损耗`} {basis === 'none' || !stats.feesComplete ? '—' : stats.cost}
                      </strong>
                    </div>
                    {expanded && (
                      <ExecutionFillTable
                        rows={members}
                        view={view}
                        onPick={(fill) => {
                          const event = steps.find((s) => s.id === fillKey(fill))
                          if (event) pick(event, true)
                        }}
                      />
                    )}
                  </div>
                )
              })}
              {snapshot.invalid > 0 && <span className="kc-cost-note">{t`${snapshot.invalid} 笔量价无效`}</span>}
              {snapshot.unpriced > 0 && <span className="kc-cost-note">{t`${snapshot.unpriced} 笔成本未核实`}</span>}
            </div>
          )}
          {untimed > 0 && (
            <div className="kc-journey-selection">{t`${untimed} 条记录时间缺失或冲突，仅在分支中显示。`}</div>
          )}
          <div className="kc-journey-events">
            {steps.map((event) => (
              <Button
                key={event.id}
                size="sm"
                variant="ghost"
                title={summary(event)}
                aria-pressed={event.id === selected.id}
                onClick={() => pick(event, true)}
              >
                <span>{time(event)}</span>
                <span>
                  {kind(event)} · {title(event)}
                </span>
                <span>{size(event)}</span>
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
