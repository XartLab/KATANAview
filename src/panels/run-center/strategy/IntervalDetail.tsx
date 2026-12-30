// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, sumFees } from '@katanaview/ledger'
import { archivedTrades } from '../../../connections/sources/trade-prices'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDate, formatDateTime, formatTime, sameDay } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { feeItemsText, feeTotalText } from '../../ledger-tables/ledger-view'
import { costReport, type CostFill } from './execution-cost'
import {
  intervalSnapshot,
  orderWindow,
  readInterval,
  leafKeys,
  costBreakdown,
  intervalMismatch,
  type WindowSpec,
} from './interval-cost'
import { done, type ExecutionRow } from './execution-monitor'
import type { StrategyView } from './types'
import { fillKey } from './selection'
import './interval-detail.css'

type Snapshot = NonNullable<Awaited<ReturnType<typeof readInterval>>>
type Data = {
  key: string
  snapshot: Snapshot | null
  archived?: boolean
  error?: 'unsupported' | 'failed' | 'offline' | 'duration'
}
function useWindow(source: DataSource | null, w: WindowSpec | null) {
  const key = JSON.stringify([source?.id, w])
  const currentWindow = useEffectEvent(() => w)
  const [result, setResult] = useState<Data>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const spec = currentWindow()
    if (!spec) return
    const controller = new AbortController()
    const { signal } = controller
    const request = async (): Promise<Data> => {
      if (spec.end - spec.start > 7 * 86400000) return { key, snapshot: null, error: 'duration' }
      const archive = await archivedTrades(spec, signal)
      signal.throwIfAborted()
      if (archive === 'limit') return { key, snapshot: null }
      if (archive) return { key, archived: true, snapshot: intervalSnapshot(spec, archive.trades, archive.coverage) }
      if (!source) return { key, snapshot: null, error: 'offline' }
      const feed = source.feed()
      if (!feed.getTrades) return { key, snapshot: null, error: 'unsupported' }
      const snapshot = await readInterval(feed, spec, signal)
      return { key, snapshot }
    }
    void request().then(
      (value) => {
        if (!signal.aborted) setResult(value)
      },
      () => {
        if (!signal.aborted) setResult({ key, snapshot: null, error: 'failed' })
      },
    )
    return () => controller.abort()
  }, [key, retry, source])
  return {
    result: result?.key === key ? result : null,
    reload: () => {
      setResult(undefined)
      setRetry((n) => n + 1)
    },
  }
}

const period = (start: number, end: number) =>
  formatDate(start) +
  ' ' +
  formatTime(start, true) +
  ' → ' +
  (sameDay(start, end) ? '' : formatDate(end) + ' ') +
  formatTime(end, true)

const format = (price: string | null) =>
  price
    ? dec(price)
        .toPrecision(10)
        .replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1')
    : '—'

function deviation(fills: CostFill[], basis: 'vwap' | 'twap', price: string | null, time: number) {
  if (!price || !fills.length) return '—'
  const report = costReport(fills.map((f): CostFill => ({ ...f, bench: { price, basis, time, dataTime: null } })))
  return report.usable === fills.length
    ? report.sections
        .map(
          ({ stats, currency }) => format(stats.slippage) + ' ' + currency + ' · ' + dec(stats.bps).toFormat(2) + ' bp',
        )
        .join(' / ')
    : '—'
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
  const zone = useDisplayZone()
  const { result, reload } = useWindow(source, w)
  const snapshot = result?.snapshot
  const bench = snapshot?.bench
  const keys = leafKeys(rows, row)
  const fills = view.costFills.filter((f) => keys.has(f.order))
  const mismatch = w && intervalMismatch(w, fills, row.filled)
  const reasons = {
    quantity: t`成交量与回报不符，暂不计算偏差`,
    empty: t`尚未成交，暂无偏差`,
    window: t`成交品种、方向、时间或价格无法核实`,
    spec: t`缺适用合约规格，暂不计算偏差`,
  }
  const status = (() => {
    if (!w) return t`缺母单、有效时段或限价记录，无法计算区间基准。`
    if (result?.error === 'offline') return t`无区间存档，未连接该场所行情`
    if (result?.error === 'duration') return t`区间超过七天，无法读取完整逐笔`
    if (!result) return t`正在读取区间逐笔`
    if (result.error === 'unsupported') return t`该数据源不提供历史逐笔`
    if (result.error === 'failed') return t`逐笔读取失败`
    if (!snapshot) return t`逐笔超出分页范围`
    if (snapshot.ambiguous) return t`改价回报与市场成交在同一毫秒，无法确认限价先后`
    if (!snapshot.coverage) return t`覆盖未核实，仅显示已记录逐笔`
    if (!snapshot.verified) return t`逐笔覆盖不完整，仅显示已记录逐笔`
    if (!snapshot.tape.length) return t`区间内无市场成交`
    if (!bench) return t`区间内没有符合限价的成交`
    return null
  })()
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
        {t`最近回报`} {row.last ? formatDateTime(row.last, zone) : '—'} · {t`确认耗时`}{' '}
        {row.ack === null ? '—' : row.ack + ' ms'} {order.rejectReason ?? order.lastEvent}
      </div>
      {!done(order) && w && <Button size="sm" onClick={() => setCutoff(view.now)}>{t`更新至当前`}</Button>}
      {w && (
        <div className="kc-cost-note">
          {period(w.start, w.end)} · {w.limit ? (w.side === 'buy' ? '≤ ' : '≥ ') + w.limit : t`市价`}
          {w.changes && (
            <details>
              <summary>
                {t`按台账改价回报分段`} · {w.changes.length}
              </summary>
              {w.changes.map(({ time, limit }) => (
                <div key={time}>
                  {formatTime(time, true, zone)} · {w.side === 'buy' ? '≤ ' : '≥ '}
                  {limit}
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {status && (
        <div role="status">
          {status} {result && <Button size="sm" onClick={reload}>{t`重试`}</Button>}
        </div>
      )}
      {snapshot && w && (
        <>
          <div>
            {result?.archived ? t`本机存档` : t`行情源`} · {t`合格逐笔`} {snapshot.count} · {t`限价外`}{' '}
            {snapshot.excluded}
            {snapshot.verified && <> · {t`存档覆盖完整`}</>}
          </div>
          {bench && (
            <>
              <div>
                VWAP {format(bench.vwap)} · {mismatch ? '—' : deviation(fills, 'vwap', bench.vwap, w.start)}
              </div>
              <div>
                TWAP {format(bench.twap)} ·{' '}
                {bench.twap
                  ? mismatch
                    ? '—'
                    : deviation(fills, 'twap', bench.twap, bench.from)
                  : t`合格成交无持续时间`}
              </div>
            </>
          )}
          <MarketTape snapshot={snapshot} window={w} />
        </>
      )}
      {mismatch && mismatch !== 'empty' && <div className="kc-cost-note">{reasons[mismatch]}</div>}
      <FillDetails view={view} fills={fills} snapshot={snapshot} />
      <details className="kc-cost-note">
        <summary>{t`计价口径`}</summary>
        {t`同场所，正数多付，负数节省。只用限价范围内的逐笔，TWAP 从每段首笔合格成交起按持续时间加权，不跨改价时刻。`}
        {t`按成交编号、时间、价格匹配逐笔。等待和即刻冲击取到达、成交前后的中价变动，费用另计。`}
      </details>
    </div>
  )
}

const PAGE_SIZE = 25
function MarketTape({ snapshot, window: w }: { snapshot: Snapshot; window: WindowSpec }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { tape, coverage, invalid } = snapshot
  const [page, setPage] = useState(0)
  const gaps = coverage?.gaps.length ? coverage.gaps : coverage?.lost ? [{ ...coverage.lost, lost: true }] : []
  const pages = Math.ceil(tape.length / PAGE_SIZE)
  const current = Math.max(0, Math.min(page, pages - 1))
  return (
    <>
      {coverage && !snapshot.verified && (
        <details className="kc-cost-note">
          <summary>
            {t`行情覆盖`} ·{' '}
            {coverage.rest === 'filling'
              ? t`正在补录`
              : coverage.rest === 'lost'
                ? t`无法补录`
                : coverage.rest === 'end'
                  ? t`超出留存期`
                  : t`未完整核实`}
          </summary>
          {coverage.from > w.end ? (
            t`区间末端无连续记录`
          ) : (
            <div>
              {t`末段连续记录`} {period(Math.max(coverage.from, w.start), w.end)}
            </div>
          )}
          {gaps.map((gap, i) => (
            <div key={i}>
              {gap.lost ? t`无法补录` : t`缺口`} {period(gap.from, gap.to)}
            </div>
          ))}
        </details>
      )}
      {invalid > 0 && (
        <div className="kc-cost-note">
          {t`无效逐笔`} {invalid}
        </div>
      )}
      {!!tape.length && (
        <details>
          <summary>
            {t`市场逐笔`} {tape.length} · {period(tape[0].print.time, tape[tape.length - 1].print.time)}
          </summary>
          {pages > 1 && (
            <div>
              <Button size="sm" disabled={!current} onClick={() => setPage(current - 1)}>{t`上一页`}</Button>
              {current + 1}/{pages}
              <Button
                size="sm"
                disabled={current + 1 >= pages}
                onClick={() => setPage(current + 1)}
              >{t`下一页`}</Button>
            </div>
          )}
          <div className="kc-exec-scroll">
            <table aria-label={t`市场逐笔`}>
              <thead>
                <tr>
                  <th>{t`时间`}</th>
                  <th>{t`价格`}</th>
                  <th>{t`数量`}</th>
                  <th>{t`主动方`}</th>
                  <th>{t`限价`}</th>
                  <th>{t`成交编号`}</th>
                </tr>
              </thead>
              <tbody>
                {tape.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(({ print, eligible, limit }) => (
                  <tr key={print.id}>
                    <td title={formatDateTime(print.time, zone)}>{formatTime(print.time, true, zone)}</td>
                    <td>{print.price}</td>
                    <td>{print.amount}</td>
                    <td>{print.side === 'buy' ? t`买` : print.side === 'sell' ? t`卖` : '—'}</td>
                    <td>
                      {eligible === null ? (
                        t`先后不明`
                      ) : (
                        <>
                          {w.changes && limit + ' · '}
                          {eligible ? t`合格` : t`限价外`}
                        </>
                      )}
                    </td>
                    <td>{print.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  )
}

function FillDetails({
  view,
  fills,
  snapshot,
}: {
  view: StrategyView
  fills: CostFill[]
  snapshot: Snapshot | null | undefined
}) {
  const { t } = useLingui()
  if (!fills.length) return <div className="kc-cost-note">{t`暂无成交明细`}</div>
  const board = new Map(view.selected?.fills.map((f) => [fillKey(f), f]))
  const { entries, matched, totals, currency } = costBreakdown(fills, snapshot?.trades ?? [])
  const fees = sumFees(fills.flatMap((f) => f.fees))
  const missing = {
    spec: t`缺适用合约规格`,
    print: t`未匹配合格逐笔`,
    book: t`缺有效前后盘口`,
    arrival: t`缺到达中价`,
  }
  return (
    <>
      <div>
        {t`已记录费用`} {feeTotalText(fees)} · {t`完整拆分`} {matched}/{entries.length}
      </div>
      {matched > 0 && !totals && <div className="kc-cost-note">{t`多币种成本逐笔列示`}</div>}
      {totals && (
        <div>
          {t`等待`} {format(totals.wait)} · {t`即刻冲击`} {format(totals.impact)} · {t`剩余价差`}{' '}
          {format(totals.spread)} {currency}
        </div>
      )}
      {fees.length > 0 && <div className="kc-cost-note">{feeItemsText(fees)}</div>}
      <div className="kc-exec-scroll">
        <table aria-label={t`成交明细`}>
          <thead>
            <tr>
              <th>{t`成交编号`}</th>
              <th>{t`数量 × 价格`}</th>
              <th>{t`费用`}</th>
              <th>{t`等待`}</th>
              <th>{t`冲击`}</th>
              <th>{t`价差`}</th>
              <th>{t`币种`}</th>
              <th>{t`时间`}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(({ fill, parts }) => {
              const target = board.get(fill.key)
              return (
                <tr key={fill.key} data-selected={view.fill && fillKey(view.fill) === fill.key}>
                  <td>
                    {target ? (
                      <Button size="sm" onClick={() => view.pickFill(target)}>
                        {target.tradeId}
                      </Button>
                    ) : (
                      (fill.tradeId ?? '—')
                    )}
                    {parts.missing && snapshot && <div className="kc-cost-note">{missing[parts.missing]}</div>}
                  </td>
                  <td>
                    {fill.qty} × {fill.price}
                  </td>
                  <td title={feeItemsText(fill.fees)}>{feeTotalText(fill.fees)}</td>
                  <td>{parts.wait ?? '—'}</td>
                  <td>{parts.impact ?? '—'}</td>
                  <td>{parts.spread ?? '—'}</td>
                  <td>{fill.spec?.quote ?? '—'}</td>
                  <td>{fill.time == null ? '—' : formatTime(fill.time, true)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
