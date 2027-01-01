// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { money, percent, signed, tradeQuantity } from '../kit/number-text'
import { changeTesterView } from '../kit/order/tester-view'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { focusChartTrade } from '../kit/order/trade-focus'
import { tradeBook } from './tester-model'
import { useExitLabel } from './use-exit-labels'
import { hoverProps } from '../../ui/hover-props'

type Cell = {
  value: string | number | null
  text?: string
  pnl?: boolean
  title?: string
  side?: 'up' | 'down' | undefined
}
type Row = { cells: Cell[]; trade?: BacktestTrade }
const collator = new Intl.Collator(undefined, { numeric: true })
function SortedTable({
  name,
  headers,
  rows,
  pick,
  selected,
  hover,
}: {
  name: string
  headers: string[]
  rows: Row[]
  pick?: (trade: BacktestTrade) => void
  selected?: BacktestTrade | undefined
  hover?: (trade?: BacktestTrade) => void
}) {
  const [sort, setSort] = useState({ index: -1, direction: 1 })
  const ordered = useMemo(
    () =>
      sort.index < 0
        ? rows
        : [...rows].sort((a, b) => {
            const x = a.cells[sort.index]?.value,
              y = b.cells[sort.index]?.value
            if (x == null || y == null) return Number(x == null) - Number(y == null)
            return (
              sort.direction *
              (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)))
            )
          }),
    [rows, sort],
  )
  return (
    <div className="kc-tester-grid">
      <table>
        <caption>
          {name} · {rows.length}
        </caption>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th
                key={h}
                scope="col"
                aria-sort={sort.index === i ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined}
              >
                <Button
                  variant="ghost"
                  onClick={() => setSort({ index: i, direction: sort.index === i ? -sort.direction : 1 })}
                >
                  {h}
                  {sort.index === i && (sort.direction === 1 ? ' ↑' : ' ↓')}
                </Button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ordered.map(({ cells, trade }, i) => (
            <tr
              key={trade?.id ?? i}
              aria-selected={trade ? trade === selected : undefined}
              tabIndex={trade && pick ? 0 : undefined}
              {...hoverProps(
                () => hover?.(trade),
                () => hover?.(),
              )}
              onClick={() => trade && pick?.(trade)}
              onKeyDown={(e) => {
                if (trade && e.key === 'Enter') pick?.(trade)
              }}
            >
              {cells.map(({ value, text, pnl, title, side }, j) => (
                <td
                  key={headers[j]}
                  title={title}
                  data-side={side}
                  data-pnl={pnl && typeof value === 'number' && value !== 0 ? (value > 0 ? 'up' : 'down') : undefined}
                >
                  {text ?? value ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function TesterTrades({
  run,
  result,
  workspaceId,
  selected,
  detached,
}: {
  run: StrategyRun
  result: BacktestResult
  workspaceId: string
  selected?: BacktestTrade | undefined
  detached?: boolean
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const reason = useExitLabel()
  const { rows, open, total } = useMemo(() => tradeBook(result.trades), [result])
  const signal =
    result.trades.some((trade) => trade.entryComment || trade.exitComment) || result.pending?.some((o) => o.comment)
  const labels = signal ? [t`信号`] : []
  const comment = (text?: string) => (signal ? [{ value: text || null }] : [])
  const side = (long?: boolean): Cell => ({
    value: long === undefined ? null : long ? t`多` : t`空`,
    side: long === undefined ? undefined : long ? 'up' : 'down',
  })
  const quantity = (value: number): Cell => ({ value, text: tradeQuantity(value), title: String(value) })
  const actions = detached
    ? {}
    : {
        selected,
        pick: (trade: BacktestTrade) => focusChartTrade(workspaceId, run, trade),
        hover: (trade?: BacktestTrade) => changeTesterView(run.chartId, { hover: trade ? { run, trade } : undefined }),
      }
  useEffect(
    () => () => {
      if (!detached) changeTesterView(run.chartId, { hover: undefined })
    },
    [run, detached],
  )
  const entry = (time: number) => ({ value: time, text: formatDateTime(time, zone).slice(0, 16) })
  const common = ['#', t`方向`, t`数量`, t`进场`]
  const start = (n: number, tr: BacktestTrade) => [
    { value: n },
    side(tr.side === 'long'),
    quantity(tr.quantity),
    entry(tr.entryTime),
  ]
  return (
    <>
      {rows.length < total && <p>{t`仅最近 10000 笔（共 ${total}），统计含全部。`}</p>}
      <SortedTable
        {...actions}
        name={t`已平仓`}
        headers={[...common, t`出场`, t`盈亏额`, t`盈亏 %`, t`累计`, t`出场原因`, ...labels]}
        rows={rows.map(({ trade, number, cumulative }) => {
          const basis = trade.entryPrice * trade.quantity
          const rate = basis > 0 ? trade.pnl / basis : null
          return {
            trade,
            cells: [
              ...start(number, trade),
              trade.exitTime === null ? { value: null } : entry(trade.exitTime),
              { value: trade.pnl, text: signed(trade.pnl), pnl: true },
              { value: rate, text: percent(rate), pnl: true },
              { value: cumulative, text: signed(cumulative), pnl: true },
              { value: reason(trade) },
              ...comment([trade.entryComment, trade.exitComment].filter(Boolean).join(' / ')),
            ],
          }
        })}
      />
      {open.length > 0 && (
        <SortedTable
          {...actions}
          name={t`未平仓`}
          headers={[...common, t`进场价`, t`未平盈亏`, t`手续费`, ...labels]}
          rows={open.map(({ trade, number }) => ({
            trade,
            cells: [
              ...start(number, trade),
              { value: trade.entryPrice },
              { value: trade.pnl, text: signed(trade.pnl), pnl: true },
              { value: trade.commission, text: money(trade.commission) },
              ...comment(trade.entryComment),
            ],
          }))}
        />
      )}
      {!!result.pending?.length && (
        <SortedTable
          name={t`挂单`}
          headers={[t`订单`, t`方向`, t`类型`, t`数量`, t`限价`, t`触发价`, t`止盈 / 止损（跳）`, ...labels]}
          rows={result.pending.map((o) => ({
            cells: [
              { value: o.id },
              side(o.long),
              { value: o.kind },
              o.quantity == null ? { value: o.percent == null ? null : `${o.percent}%` } : quantity(o.quantity),
              { value: o.limit ?? null },
              { value: o.stop ?? null },
              { value: `${o.profit ?? '—'} / ${o.loss ?? '—'}` },
              ...comment(o.comment),
            ],
          }))}
        />
      )}
    </>
  )
}
