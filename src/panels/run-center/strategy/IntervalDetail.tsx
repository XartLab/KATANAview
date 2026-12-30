// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, ZERO } from '@katanaview/ledger'
import type { Trade } from '@katanaview/chart'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDateTime } from '../../../time/format'
import { Button } from '../../../ui/Button'
import { loadTradeWindow } from '../../journal/trip-prices'
import { costReport, type CostFill } from './execution-cost'
import { orderWindow, printsInWindow, leafKeys, costParts, type WindowSpec } from './interval-cost'
import { done, type ExecutionRow } from './execution-monitor'
import type { StrategyView } from './types'
import { fillKey } from './selection'

type Data = { key: string; trades: Trade[] | null; gap?: boolean; verified?: boolean }
function useWindow(source: DataSource | null, w: WindowSpec | null) {
  const key = JSON.stringify([source?.id, w])
  const start = w?.start,
    end = w?.end,
    instrument = w?.instrument
  const [result, setResult] = useState<Data>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!source || !instrument || start === undefined || end === undefined) return
    const controller = new AbortController()
    const { signal } = controller
    const request = async () => {
      const feed = source.feed()
      const coverage = await feed.getTradeCoverage?.({ symbol: instrument, start, end, signal })
      if (coverage && (coverage.rest !== 'complete' || coverage.from > start || coverage.gaps.length))
        return { key, trades: null, gap: true }
      const trades = await loadTradeWindow(feed, instrument, start, end, signal)
      return { key, trades, verified: !!coverage }
    }
    void request().then(
      (value) => {
        if (!signal.aborted) setResult(value)
      },
      () => {
        if (!signal.aborted) setResult({ key, trades: null })
      },
    )
    return () => controller.abort()
  }, [key, retry, source, instrument, start, end])
  return {
    result: result?.key === key ? result : null,
    reload: () => {
      setResult(undefined)
      setRetry((n) => n + 1)
    },
  }
}

export function IntervalDetail({
  rows,
  row,
  view,
  source,
}: {
  rows: ExecutionRow[]
  row: ExecutionRow
  view: StrategyView
  source: DataSource | null
}) {
  const { t } = useLingui()
  const order = row.order
  const [cutoff, setCutoff] = useState<number>()
  const w = orderWindow(rows, row, cutoff)
  return (
    <div className="kc-exec-detail">
      <strong>
        {order.clientOrderId} · {order.instrumentId} · {order.orderStatus}
      </strong>
      {order.ledgerId && (
        <Button size="sm" onClick={() => view.trace({ orderId: order.ledgerId! })}>{t`订单追踪`}</Button>
      )}
      {row.children.map((c) => (
        <Button key={c.clientOrderId} size="sm" onClick={() => view.pickOrder(c)}>
          {c.clientOrderId} · {c.filledQty}/{c.quantity}
        </Button>
      ))}
      <div className="kc-cost-note">
        {t`最近回报`} {row.last ? formatDateTime(row.last) : '—'} · {t`确认耗时`}{' '}
        {row.ack === null ? '—' : row.ack + ' ms'} {order.rejectReason ?? order.lastEvent}
      </div>
      {!done(order) && w && <Button size="sm" onClick={() => setCutoff(view.now)}>{t`更新至当前`}</Button>}
      {w ? (
        <IntervalPrices key={JSON.stringify(w)} source={source} window={w} view={view} rows={rows} row={row} />
      ) : (
        <p className="kc-cost-note">{t`缺母单、有效时段或限价记录，无法计算区间基准。`}</p>
      )}
    </div>
  )
}

function IntervalPrices({
  window: w,
  source,
  view,
  rows,
  row,
}: {
  window: WindowSpec
  source: DataSource | null
  view: StrategyView
  rows: ExecutionRow[]
  row: ExecutionRow
}) {
  const { t } = useLingui()
  const { result, reload } = useWindow(source, w)
  const keys = leafKeys(rows, row)
  const fills = view.costFills.filter((f) => keys.has(f.order))
  const bench = result?.trades && printsInWindow(w, result.trades)
  const complete = row.filled !== null && fills.reduce((v, f) => v.plus(f.qty), ZERO).eq(row.filled)
  const parts = complete && result?.trades ? costParts(fills, result.trades) : null
  const reason = !source
    ? t`未连接该场所行情`
    : !result
      ? t`正在读取区间逐笔`
      : result.gap
        ? t`逐笔覆盖不完整`
        : !result.trades
          ? t`逐笔读取失败或超出分页范围`
          : !bench
            ? t`区间内没有符合限价的成交`
            : null
  const inWindow = fills.filter((f) => f.time !== null && f.time >= w.start && f.time <= w.end && f.side === w.side)
  const compare = (basis: 'vwap' | 'twap', price: string | null) => {
    if (!complete || !price || !inWindow.length || inWindow.length !== fills.length) return '—'
    const report = costReport(
      inWindow.map((f): CostFill => ({ ...f, bench: { price, basis, time: w.start, dataTime: null } })),
    )
    return report.usable === fills.length
      ? report.sections
          .map(
            ({ stats, currency }) =>
              dec(stats.slippage).toFormat(4) + ' ' + currency + ' · ' + dec(stats.bps).toFormat(2) + ' bp',
          )
          .join(' / ')
      : '—'
  }
  const format = (price: string | null) =>
    price
      ? dec(price)
          .toPrecision(10)
          .replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1')
      : '—'
  const board = new Map(view.selected?.fills.map((f) => [fillKey(f), f]))
  return (
    <>
      <div className="kc-cost-note">
        {formatDateTime(w.start)} → {formatDateTime(w.end)} ·{' '}
        {w.limit ? (w.side === 'buy' ? '≤ ' : '≥ ') + w.limit : t`市价`}
      </div>
      {!complete && <p role="status">{t`成交量与回报不符，暂不计算偏差`}</p>}
      {reason ? (
        <p role="status">
          {reason} {result && <Button size="sm" onClick={reload}>{t`重试`}</Button>}
        </p>
      ) : (
        bench && (
          <>
            <div>
              {t`合格逐笔`} {bench.count} · {t`排除`} {bench.excluded} ·{' '}
              {result?.verified ? t`存档覆盖完整` : t`仅据返回逐笔，覆盖未核实`}
            </div>
            <div>
              VWAP {format(bench.vwap)} · {compare('vwap', bench.vwap)}
            </div>
            <div>
              TWAP {format(bench.twap)} · {compare('twap', bench.twap)}
            </div>
            <small>{t`正数多付，负数节省`}</small>
          </>
        )
      )}
      <div>
        {t`等待`} {parts?.wait ?? '—'} · {t`即刻冲击`} {parts?.impact ?? '—'} · {t`剩余价差`} {parts?.spread ?? '—'}{' '}
        {fills[0]?.spec?.quote}
      </div>
      <details className="kc-cost-note">
        <summary>{t`计价口径`}</summary>
        {t`同场所，正数多付。TWAP 从首笔合格成交起按持续时间加权。`}
        {parts
          ? t`按到达、逐笔成交前后中价分解，冲击为中价变动，费用另计。`
          : t`需到达中价与同编号、同价、同时刻逐笔的前后盘口。`}
      </details>
      {fills.map((f) => {
        const target = board.get(f.key)
        return target ? (
          <Button key={f.key} size="sm" onClick={() => view.pickFill(target)}>
            {target.tradeId} · {f.qty} × {f.price}
          </Button>
        ) : null
      })}
    </>
  )
}
