// SPDX-License-Identifier: AGPL-3.0-only
import type { DataSelection } from '@katana-ui/react/blocks'
import { ExecutionInsight } from './ExecutionInsight'
import type { ExecutionMetric } from './execution-insight'
import { useLingui } from '@lingui/react/macro'
import { dec } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { feeGap, type PricedFill } from './execution-cost'
import { turnover } from './market-breakdown'
import { fillKey } from './selection'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { kitView } from '../../../analysis/kit-views'
import type { BoardFill, StrategyView } from './types'

const ExecutionFillLinks = lazy(() =>
  import('./ExecutionFillLinks').then((module) => ({ default: module.ExecutionFillLinks })),
)

export function ExecutionFills({
  view,
  rows,
  metric,
  gaps,
  select,
  back,
  open,
}: {
  view: StrategyView
  rows: PricedFill[]
  metric: ExecutionMetric
  gaps?: { all: number; clear: () => void }
  select: (patch: DataSelection) => void
  back: () => void
  open: () => void
}) {
  const { t } = useLingui()
  const [linked, setLinked] = useState(false)
  const enabled = !!view.selected && !!kitView('KatanaBeeswarm')
  const showLinks = enabled && linked
  return (
    <>
      <div className="kc-cost-chips">
        <Button size="sm" onClick={back}>{t`返回图表`}</Button>
        {enabled && (
          <Button size="sm" aria-pressed={showLinks} onClick={() => setLinked(!linked)}>{t`成交联动 · A2UI`}</Button>
        )}
        {showLinks && view.fill && rows.some((r) => r.fill.key === fillKey(view.fill!)) && (
          <Button size="sm" onClick={open}>{t`查看成交委托`}</Button>
        )}
        {gaps && (
          <Button size="sm" onClick={gaps.clear}>
            {t`手续费缺口 · ${rows.length}/${gaps.all} 笔`} ×
          </Button>
        )}
        <strong>
          {metric.label} · {t`成交明细`} · {rows.length} · {rows[0]?.currency}
        </strong>
        {rows[0]?.basis === 'before_fill' && <span className="kc-cost-note">{t`按成交前最近价，不含等待成本`}</span>}
        {rows[0]?.basis === 'none' && <span className="kc-cost-note">{t`只有费用，无法算滑点`}</span>}
      </div>
      <div className="kc-fill-inspection" data-linked={showLinks}>
        {showLinks && view.selected ? (
          <Suspense fallback={<span role="status">{t`读取成交明细`}</span>}>
            <ExecutionFillLinks instance={view.selected} view={view} rows={rows} />
          </Suspense>
        ) : (
          <ExecutionInsight view={view} rows={rows} metric={metric} select={select} open={open} />
        )}
        <ExecutionFillTable
          view={view}
          rows={rows}
          onPick={(board) => {
            view.pickFill(board)
            if (!showLinks) open()
          }}
        />
      </div>
    </>
  )
}

export function ExecutionFillTable({
  view,
  rows,
  onPick,
}: {
  view: StrategyView
  rows: readonly PricedFill[]
  onPick: (fill: BoardFill) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const fills = new Map(view.selected?.fills.map((f) => [fillKey(f), f]))
  const selected = view.fill && fillKey(view.fill)
  const ref = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  return (
    <div className="kc-exec-scroll kc-analytics-fills">
      <table aria-label={t`成交明细`}>
        <thead>
          <tr>
            <th>{t`订单`}</th>
            <th>{t`成交时间`}</th>
            <th>{t`品种`}</th>
            <th>{t`方向`}</th>
            <th>{t`数量`}</th>
            <th>{t`成交价`}</th>
            <th>{t`基准价`}</th>
            <th>{t`成交额`}</th>
            <th>{t`手续费`}</th>
            <th>{t`滑点`}</th>
            <th>{t`执行损耗`}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const { fill, benchPrice, fee, slippage, basis } = r
            const board = fills.get(fill.key)
            const measured = basis !== 'none'
            return (
              <tr key={fill.key} ref={selected === fill.key ? ref : undefined} data-selected={selected === fill.key}>
                <td>
                  <Button
                    size="sm"
                    disabled={!board}
                    title={fill.tradeId}
                    onClick={() => {
                      if (board) onPick(board)
                    }}
                  >
                    {board?.clientOrderId ?? fill.tradeId ?? '—'}
                  </Button>
                </td>
                <td>{fill.time === null ? '—' : formatDateTime(fill.time, zone)}</td>
                <td>{fill.instrument}</td>
                <td>{fill.side === 'buy' ? t`买` : t`卖`}</td>
                <td>{fill.qty}</td>
                <td>{fill.price}</td>
                <td title={fill.bench?.dataTime != null ? formatDateTime(fill.bench.dataTime, zone) : undefined}>
                  {measured ? benchPrice : '—'}
                </td>
                <td>{turnover([r])?.toFormat(2) ?? '—'}</td>
                <td>
                  {fill.fees === null ? t`未回报` : fee}
                  {r.otherFees.map((v) => ' + ' + v.amount + ' ' + v.currency).join('')}
                </td>
                <td>{measured ? slippage : '—'}</td>
                <td>{measured && !feeGap(r) ? dec(fee).plus(slippage).toFixed() : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
