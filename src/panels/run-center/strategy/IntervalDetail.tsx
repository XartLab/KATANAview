// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, sumFees } from '@katanaview/ledger'
import { queryInterval, type IntervalResponse, type Snapshot } from './interval-query'
import type { DataSource } from '../../../connections/sources/source-types'
import { formatDate, formatDateTime, formatTime, sameDay } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { StatStrip } from '../../../ui/StatStrip'
import { TextInput } from '../../../ui/TextInput'
import { feeItemsText, feeTotalText } from '../../ledger-tables/ledger-view'
import type { CostSection, CostFill } from './execution-cost'
import { againstInterval, sizeText, type Benchmarks } from './strategy-benchmarks'
import {
  formatExecutionValue as format,
  executionList,
  orderWindow,
  tradesSinceReport,
  leafKeys,
  compareDepth,
  costBreakdown,
  orderMismatch,
  orderCost,
  volumeParticipation,
  fillMarkout,
  markoutWindow,
  readMarkoutBook,
  priceFromBook,
  realizedSpread,
  spreadTotals,
  type FillParts,
  type MarkoutBook,
  type WindowSpec,
} from './interval-cost'
import { executionPhases } from './limit-cost'
import { childTimeline } from './execution-latency'
import { childPacing, sliceAudit } from './slice-audit'
import { PlanAudit } from './PlanAudit'
import { interventionReceipts, type ExecutionRow } from './execution-monitor'
import { interventionActionName, interventionSourceName, interventionOutcomeName } from '../run-center-model'
import type { StrategyView } from './types'
import { orderStatus } from './activity'
import { useSubmissionBook, ExecutionBook } from './ExecutionBook'
import { bookEvents } from './book-events'
import { useCostBasisLabels } from './use-cost-exclusions'
import { fillKey } from './selection'
import './interval-detail.css'

type Data = IntervalResponse & { key: string }

function useWindow(
  source: DataSource | null,
  w: WindowSpec | null,
  origin: 'auto' | 'archive' | 'feed' = 'auto',
  now?: number,
) {
  const key = JSON.stringify([source?.id, w, origin])
  const currentWindow = useEffectEvent(() => (w?.follow && now != null && now > w.end ? { ...w, end: now } : w))
  const [result, setResult] = useState<Data>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const spec = currentWindow()
    if (!spec) return
    const controller = new AbortController()
    const { signal } = controller
    void queryInterval(source, spec, signal, origin).then(
      (value) => {
        if (!signal.aborted) setResult({ ...value, key })
      },
      () => {
        if (!signal.aborted) setResult({ key, snapshot: null, error: 'failed' })
      },
    )
    return () => controller.abort()
  }, [key, retry, source, origin])
  // 仅在上一轮读完后续查当前在途单。保留上次的区间和逐笔，直到整次查询一起替换。
  useEffect(() => {
    if (!w?.follow || !result?.snapshot || result.key !== key) return
    const timer = setTimeout(() => setRetry((n) => n + 1), 5000)
    return () => clearTimeout(timer)
  }, [w?.follow, result, key])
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

function deviation(fills: CostFill[], basis: 'vwap' | 'twap', price: string | null, time: number) {
  if (!price || !fills.length) return '—'
  const report = againstInterval(fills, basis, price, time)
  return report.usable === fills.length
    ? report.sections
        .map(
          ({ stats, currency }) => format(stats.slippage) + ' ' + currency + ' · ' + dec(stats.bps).toFormat(2) + ' bp',
        )
        .join(' / ')
    : '—'
}

const percent = (value: string | null) => (value === null ? '—' : dec(value).toFormat(2) + '%')

function LimitCosts({
  snapshot,
  rows,
  row,
  view,
  fills,
}: {
  snapshot: Snapshot
  rows: ExecutionRow[]
  row: ExecutionRow
  view: StrategyView
  fills: CostFill[]
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [active, setActive] = useState<number | null>(null)
  const phases = executionPhases(
    snapshot,
    rows,
    row,
    fills,
    view.selected?.rawQuantitySymbols?.includes(row.order.instrumentId),
  )
  if (!phases.length) return null
  const focused = phases.find((item) => item.window.start === active)
  const board = new Map(view.selected?.fills.map((item) => [fillKey(item), item]))
  const currency = fills[0]?.spec?.quote
  return (
    <div className="kc-exec-scroll">
      <div className="kc-cost-note">
        {t`按母单限价生效时间分段。全量均价包含限价外成交，仅用于核对基准选择。正数表示多付或少收。`} {currency}
      </div>
      <table aria-label={t`分段执行成本`}>
        <thead>
          <tr>
            <th>{t`生效时段`}</th>
            <th>{t`限价`}</th>
            <th>{t`合格量 / 市场量`}</th>
            <th>{t`本单成交量`}</th>
            <th>{t`限价内参与率`}</th>
            <th>{t`限价内 VWAP`}</th>
            <th>{t`滑点`}</th>
            <th>{t`手续费`}</th>
            <th>{t`含费损耗`}</th>
            <th>{t`限价内 TWAP`}</th>
            <th>{t`TWAP 滑点`}</th>
            <th>{t`全量 VWAP`}</th>
            <th>{t`全量滑点`}</th>
            <th>{t`剔除超限后滑点变化`}</th>
          </tr>
        </thead>
        <tbody>
          {phases.map(({ window: w, market, own, participation, vwap, twap, unrestricted, raw, difference }) => (
            <tr key={w.start}>
              <td>
                <Button
                  size="sm"
                  aria-pressed={active === w.start}
                  title={formatDateTime(w.start, zone)}
                  onClick={() => setActive(active === w.start ? null : w.start)}
                >
                  {period(w.start, w.end)}
                </Button>
              </td>
              <td>{w.limit ?? t`市价`}</td>
              <td>
                {sizeText(market.volume.eligible)} / {sizeText(market.volume.total)}
              </td>
              <td>{sizeText(own)}</td>
              <td>{percent(participation)}</td>
              <td>{format(market.bench?.vwap ?? null)}</td>
              <td>{format(vwap?.stats.slippage ?? null)}</td>
              <td>{vwap?.stats.feesComplete ? format(vwap.stats.fee) : '—'}</td>
              <td>{vwap?.stats.feesComplete ? format(vwap.stats.cost) : '—'}</td>
              <td>{format(market.bench?.twap ?? null)}</td>
              <td>{format(twap?.stats.slippage ?? null)}</td>
              <td>{format(unrestricted)}</td>
              <td>{format(raw?.stats.slippage ?? null)}</td>
              <td>{format(difference)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {focused && (
        <>
          <div className="kc-cost-chips">
            {t`该段成交`} · {focused.fills.length}
            {focused.fills.map((fill) => {
              const selected = board.get(fill.key)
              return (
                <Button
                  key={fill.key}
                  size="sm"
                  disabled={!selected}
                  onClick={() => {
                    if (selected) view.pickFill(selected)
                  }}
                >
                  {fill.tradeId ?? '—'} · {fill.qty} × {fill.price}
                </Button>
              )
            })}
          </div>
          <MarketTape key={focused.window.start} snapshot={focused.market} window={focused.window} />
        </>
      )}
    </div>
  )
}

function ParticipationSummary({
  value,
  snapshot,
  unit,
  child,
}: {
  value: ReturnType<typeof volumeParticipation>
  snapshot: Snapshot
  unit?: string
  child: boolean
}) {
  const { t } = useLingui()
  const reason = {
    coverage: t`逐笔覆盖不完整`,
    quantity: t`各张委托的成交量与回报不符`,
    empty: t`尚未成交`,
    window: t`成交与委托时段、品种或方向不符`,
    spec: t`无法核对成交与市场的数量单位`,
    identity: t`委托或成交编号冲突`,
    limit: t`自身成交超出当时生效的限价`,
    ambiguous: t`改价记录不全或与成交先后不明`,
    noMarket: t`没有市场成交量`,
    noEligible: t`限价内没有可核实的成交量`,
    exceeds: t`自身成交量超过同期可成交量，请核对来源与单位`,
  }
  const total = snapshot.verified ? snapshot.volume.total : '—'
  const eligible = snapshot.verified ? snapshot.volume.eligible : '—'
  return (
    <div className="kc-interval-participation">
      <StatStrip
        label={t`执行期成交参与率`}
        items={[
          {
            id: 'interval-quantity',
            label: child ? t`所选子单成交量` : t`本单成交量`,
            value: <span title={value.own ?? undefined}>{sizeText(value.own)}</span>,
            hint: unit || t`标的数量`,
          },
          {
            id: 'interval-participation',
            label: t`成交参与率`,
            value: percent(value.totalPct),
            hint: (
              <>
                {t`市场量`} <span title={total}>{sizeText(total)}</span>
              </>
            ),
          },
          ...(snapshot.window.limit
            ? [
                {
                  id: 'eligible-participation',
                  label: t`限价内参与率`,
                  value: percent(value.eligiblePct),
                  hint: (
                    <>
                      {t`限价内量`} <span title={eligible}>{sizeText(eligible)}</span>
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />
      {child && <div className="kc-cost-note">{t`按母单执行期与各段限价比较，仅计所选子单成交。`}</div>}
      {value.issue && <div className="kc-cost-note">{reason[value.issue]}</div>}
    </div>
  )
}

function SliceAudit({ row, view }: { row: ExecutionRow; view: StrategyView }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const data = sliceAudit(row, view.now)
  if (!data) return null
  const { plan, reports, conflict, pending, next, open, interval, timed, archivedGaps, recorded } = data
  const ms = (n: number | null) => (n === null ? '—' : n + ' ms')
  return (
    <details>
      <summary>
        {t`分时拆单核对`} · {t`计划片数`} {plan?.count ?? '—'} · {t`挂出回报`} {conflict ? '—' : reports.length}
      </summary>
      <div className="kc-cost-note">
        {row.order.localTwap?.source === 'replay' ? t`回放撮合` : t`模拟撮合`} · {t`计划间隔`} {ms(interval ?? null)}
        {plan ? (
          <>
            {' '}
            · {t`常规片量`} {plan.size} · {t`尾片量`} {plan.tail} · {t`计划结束`} {formatDateTime(plan.end, zone)}
          </>
        ) : (
          <> · {t`固定计划未能核实，仅列现有分片`}</>
        )}
      </div>
      <div className="kc-cost-note">
        {t`可核实挂出时刻`} {timed}/{reports.length} · {t`分片已成合计`} {recorded ?? '—'} · {t`母单已成`}{' '}
        {sizeText(row.filled)} / {sizeText(row.order.quantity)}
      </div>
      {conflict ? (
        <div className="kc-gate-missing">{t`分片序号、数量或时刻与回报冲突，暂停汇总。请按订单追踪核对原始记录。`}</div>
      ) : (
        <>
          {!!archivedGaps && (
            <div className="kc-cost-note">{t`序号中缺 ${archivedGaps} 片存档，无法据此判断漏发。`}</div>
          )}
          <div className="kc-cost-note">
            {data.due !== null && (
              <>
                {t`计划已到期`} {data.due} · {t`到点未见回报`} {pending}
              </>
            )}
            {next !== null && (
              <>
                {' '}
                · {t`下一片计划`} {formatDateTime(next, zone)}
              </>
            )}
            {data.delay !== null && (
              <>
                {' '}
                · {t`已等待`} {ms(data.delay)}
              </>
            )}
            {open !== null && <> · {t`第 ${open} 片仍在场`}</>}
            {data.stalled && <> · {t`超过未更新时长`}</>}
            {data.ended && <> · {t`母单已结束`}</>}
          </div>
        </>
      )}
      {!!reports.length && !conflict && (
        <div className="kc-exec-scroll">
          <table aria-label={t`分片发送节奏`}>
            <thead>
              <tr>
                <th>{t`片号`}</th>
                <th>{t`实际挂出`}</th>
                <th>{t`挂出间隔`}</th>
                <th>{t`间隔偏差`}</th>
                <th>{t`较计划偏移`}</th>
                <th>{t`已成 / 数量`}</th>
              </tr>
            </thead>
            <tbody>
              {reports.map(({ piece, at, gap, gapDelta, delay, target }) => (
                <tr key={piece.no}>
                  <td>{piece.no}</td>
                  <td>{at === null ? '—' : formatDateTime(at, zone)}</td>
                  <td>{ms(gap)}</td>
                  <td>{ms(gapDelta)}</td>
                  <td title={target === null ? undefined : formatDateTime(target, zone)}>{ms(delay)}</td>
                  <td>
                    {piece.filledQty} / {piece.qty}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {row.order.ledgerId && (
        <Button size="sm" onClick={() => view.trace({ orderId: row.order.ledgerId! })}>{t`查看原始分片和改价`}</Button>
      )}
    </details>
  )
}

function ChildAudit({ rows, parent, view }: { rows: ExecutionRow[]; parent: ExecutionRow; view: StrategyView }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const basis = useCostBasisLabels()
  const ms = (value: number | null) => (value === null ? '—' : value + ' ms')
  const timeline = childTimeline(rows, parent, view.costFills)
  const pacing = childPacing(timeline)
  const interval = parent.order.twapIntervalMs
  const costs = new Map(
    executionList(
      rows,
      timeline.map((item) => item.row),
      view.costFills,
    ).map(({ row, cost }) => [row, cost]),
  )
  return (
    <details>
      <summary>{t`子单执行核查`}</summary>
      <div className="kc-cost-note">
        {parent.order.executionPlan
          ? t`按版本核对分片`
          : interval
            ? t`计划间隔 ${interval} ms，未提供固定片数`
            : t`未提供分时计划`}
        {' · '}
        {t`子单回报`} {timeline.length} · {t`有提交时间`} {pacing.sent}
        {pacing.missingTime > 0 && (
          <>
            {' '}
            · {t`缺提交时间`} {pacing.missingTime}
          </>
        )}
        {interval && (
          <>
            {' '}
            · {t`超过计划间隔`} {pacing.delayed}
          </>
        )}
        {pacing.stalled > 0 && (
          <>
            {' '}
            · {t`超过未更新时长`} {pacing.stalled}
          </>
        )}
        {' · '}
        {t`累计成交`} {sizeText(parent.filled)} / {sizeText(parent.order.quantity)}
      </div>
      <div className="kc-exec-scroll">
        <table aria-label={t`子单执行核查`}>
          <thead>
            <tr>
              <th>{t`子单`}</th>
              <th>{t`场所单号`}</th>
              <th>{t`提交时间`}</th>
              <th>{t`提交间隔`}</th>
              {parent.order.twapIntervalMs && <th title={t`实际提交间隔减母单设定间隔`}>{t`间隔偏差`}</th>}
              <th>{t`确认耗时`}</th>
              <th>{t`首笔成交耗时`}</th>
              <th>{t`确认至首成`}</th>
              <th>{t`全成耗时`}</th>
              <th>{t`拒单耗时`}</th>
              <th>{t`已成 / 数量`}</th>
              <th>{t`余量`}</th>
              <th>{t`回报`}</th>
              <th>{t`基准价`}</th>
              <th>{t`滑点`} · bp</th>
              <th>{t`含费损耗`}</th>
            </tr>
          </thead>
          <tbody>
            {timeline.map(({ row, at, gap, gapDelta, ack, first, afterAck, final, reject }) => {
              const cost = costs.get(row)
              const { order, problem } = row
              return (
                <tr key={row.key}>
                  <td>
                    <Button size="sm" onClick={() => view.pickOrder(order)}>
                      {order.clientOrderId}
                    </Button>
                  </td>
                  <td>{order.venueOrderId ?? '—'}</td>
                  <td title={at === null ? undefined : formatDateTime(at, zone)}>
                    {at === null ? '—' : formatTime(at, true, zone)}
                  </td>
                  <td>{ms(gap)}</td>
                  {parent.order.twapIntervalMs && <td>{ms(gapDelta)}</td>}
                  <td>{ms(ack)}</td>
                  <td>{ms(first)}</td>
                  <td>{ms(afterAck)}</td>
                  <td>{ms(final)}</td>
                  <td>{ms(reject)}</td>
                  <td>
                    {sizeText(row.filled)} / {sizeText(order.quantity)}
                  </td>
                  <td>{sizeText(row.remaining)}</td>
                  <td>
                    {problem === 'stalled'
                      ? t`超过未更新时长`
                      : problem === 'cancel'
                        ? t`等待撤单确认`
                        : problem === 'conflict'
                          ? t`回报冲突`
                          : orderStatus(order.orderStatus)}
                    {order.rejectReason && <div className="kc-cost-note">{order.rejectReason}</div>}
                    {row.last !== null && <div className="kc-cost-note">{formatDateTime(row.last, zone)}</div>}
                  </td>
                  <td>{cost ? basis[cost.basis] + ' · ' + format(cost.benchmark) : '—'}</td>
                  <td>{cost ? dec(cost.stats.bps).toFormat(2) : '—'}</td>
                  <td>{cost?.stats.feesComplete ? cost.stats.cost + ' ' + cost.currency : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function OrderInterventions({
  view,
  row,
  monitor,
}: {
  view: StrategyView
  row: ExecutionRow
  monitor: (id: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const selected = view.selected
  if (!selected) return null
  const ambiguous = view.instances?.filter((item) => item.id === selected.id).length !== 1
  const result = interventionReceipts(view.interventions, selected.id, row.order.submittedAt)
  return (
    <details>
      <summary>{t`实例处置与回执`}</summary>
      <div className="kc-cost-chips">
        <strong>{selected.id}</strong> {selected.account} · {selected.state}
        <Button size="sm" disabled={ambiguous} onClick={() => monitor(selected.id)}>{t`前往实例处置`}</Button>
      </div>
      {selected.monitorReasons?.length ? (
        <div className="kc-gate-missing">{selected.monitorReasons.join(' · ')}</div>
      ) : null}
      {ambiguous ? (
        <div>{t`实例身份不唯一`}</div>
      ) : result.issue ? (
        <div>
          {result.issue === 'unsupported'
            ? t`引擎未提供干预记录`
            : result.issue === 'time'
              ? t`缺委托提交时刻，无法筛选干预记录`
              : t`实例已重建或创建时间不明，无法确认干预归属`}
        </div>
      ) : (
        <>
          <div className="kc-cost-note">{t`仅列本单提交后引擎回报的实例操作。回执不代表本单的撤单结果。`}</div>
          {result.undated > 0 && (
            <div>
              {t`未列出时间不明的记录`} · {result.undated}
            </div>
          )}
          {!result.rows.length ? (
            <div>{t`该时段暂无实例干预记录`}</div>
          ) : (
            <div className="kc-exec-scroll">
              <table aria-label={t`实例干预回执`}>
                <thead>
                  <tr>
                    <th>{t`时间`}</th>
                    <th>{t`动作`}</th>
                    <th>{t`来源`}</th>
                    <th>{t`结果`}</th>
                    <th>{t`原因`}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((record, index) => (
                    <tr key={JSON.stringify([record.recordedAt, record.action, index])}>
                      <td>{formatDateTime(record.recordedAt!, zone)}</td>
                      <td>{interventionActionName(record.action)}</td>
                      <td>{interventionSourceName(record.source)}</td>
                      <td>{interventionOutcomeName(record.outcome)}</td>
                      <td>{record.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </details>
  )
}

export function IntervalDetail({
  monitor,
  rows,
  row,
  view,
  source,
  lookup,
  comparison,
  markoutMs,
}: {
  monitor?: (id: string) => void
  markoutMs?: number
  comparison?: CostSection
  lookup: (spec: WindowSpec | null) => Benchmarks | undefined
  rows: ExecutionRow[]
  row: ExecutionRow
  view: StrategyView
  source: DataSource | null
}) {
  const { t } = useLingui()
  const order = row.order
  const parent = rows.find((r) => r.children.includes(order))
  const [phases, setPhases] = useState(false)
  const request = orderWindow(rows, row)
  const zone = useDisplayZone()
  const { result, reload } = useWindow(source, request, 'auto', (parent ?? row).order.executionPlan?.asOf ?? view.now)
  const snapshot = result?.snapshot
  const w = snapshot?.window ?? request
  const since = snapshot && tradesSinceReport(snapshot, row, rows)
  const bench = snapshot?.bench
  const keys = leafKeys(rows, row)
  // 本机存档不能拿另一条行情的盘口补齐。仅在相同数据源确认区间后回放此单提交时的价格。
  const known = lookup(request)?.book
  const shared =
    known && source && known.time === order.submittedAt && known.instrument === order.instrumentId
      ? { book: known, time: known.time, source, instrument: order.instrumentId, failed: false }
      : null
  const local = useSubmissionBook(
    !shared && snapshot?.verified && !result?.archived ? source : null,
    order.instrumentId,
    order.submittedAt,
  )
  const arrival = result?.archived ? null : (shared ?? local)
  const fills = priceFromBook(
    view.costFills.filter((f) => keys.has(f.order)),
    arrival?.book,
  )
  const mismatch = w && orderMismatch(w, rows, row, fills)
  const basisNames = useCostBasisLabels()
  const rawQuantity = view.selected?.rawQuantitySymbols?.includes(order.instrumentId)
  const participation = snapshot && volumeParticipation(snapshot, fills, rows, row, rawQuantity)
  const depth = arrival?.book && w && fills.length ? compareDepth(arrival.book, w, rows, row, fills, rawQuantity) : null
  const invalid = !w || !!mismatch
  const cost = invalid
    ? null
    : (orderCost(fills) ?? (comparison ? orderCost(comparison.rows.map((x) => x.fill)) : null))
  const alternate = comparison && comparison.basis !== cost?.basis ? comparison : null
  const reasons = {
    quantity: t`成交量与回报不符，暂不计算偏差`,
    identity: t`委托或成交编号冲突`,
    limit: t`自身成交超出当时生效的限价`,
    ambiguous: t`改价记录不全或与成交先后不明`,
    empty: t`尚未成交，暂无偏差`,
    window: t`成交品种、方向、时间或价格无法核实`,
    spec: t`缺适用合约规格，暂不计算偏差`,
  }
  const status = (() => {
    if (!w) return t`缺母单、有效时段或限价记录，无法计算区间基准。`
    if (result?.error === 'offline') return t`无区间存档，未连接该场所行情`
    if (result?.error === 'duration') return t`委托起止时间无效，无法读取逐笔`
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
        {order.clientOrderId} · {order.instrumentId} · {orderStatus(order.orderStatus)}
      </strong>
      {order.ledgerId && (
        <Button size="sm" onClick={() => view.trace({ orderId: order.ledgerId! })}>{t`订单追踪`}</Button>
      )}
      {monitor && <OrderInterventions row={row} view={view} monitor={monitor} />}
      {parent && (
        <Button size="sm" onClick={() => view.pickOrder(parent.order)}>
          {t`返回母单`} {parent.order.clientOrderId}
        </Button>
      )}
      {order.executionPlan && <PlanAudit parent={row} rows={rows} view={view} />}
      {order.localTwap && <SliceAudit row={row} view={view} />}
      {row.children.length > 0 && <ChildAudit rows={rows} parent={row} view={view} />}
      {!order.executionPlan && !order.localTwap && !row.children.length && order.twapIntervalMs && (
        <div className="kc-cost-note">
          {t`计划间隔`} {order.twapIntervalMs} ms · {t`未提供固定片数，暂无子单回报`}
        </div>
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
      {w?.follow && snapshot && (
        <div className="kc-cost-note">
          <time dateTime={new Date(w.end).toISOString()}>
            {t`在途 · 更新至`} {formatTime(w.end, true, zone)}
          </time>
          {since && (
            <>
              {' '}
              ·{' '}
              {since.total === 0
                ? t`上次回报后暂无市场成交`
                : since.eligible === 0
                  ? t`上次回报后，市场成交均超出限价`
                  : w.limit || order.orderType === 'LIMIT' || order.parentClientId || order.parentLedgerId
                    ? t`上次回报后有 ${since.eligible} 笔市场成交符合限价，挂单仍有剩余`
                    : t`上次回报后有 ${since.total} 笔市场成交`}
            </>
          )}
        </div>
      )}
      {w && (
        <div className="kc-cost-note">
          {period(w.start, w.end)} · {w.limit ? (w.side === 'buy' ? '≤ ' : '≥ ') + w.limit : t`市价`}
          {w.changes && (
            <details>
              <summary>
                {t`按改价回报分段`} · {w.changes.length}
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
      {arrival && (
        <ExecutionBook
          key={row.key}
          response={arrival}
          comparison={depth}
          history={{ rows, view, lookup }}
          events={snapshot?.verified && !result?.archived ? bookEvents(snapshot.window, rows, row, fills) : []}
          buy={order.orderSide === 'BUY'}
        />
      )}
      {cost && (
        <div className="kc-interval-participation">
          <StatStrip
            label={t`本单执行损耗`}
            items={[
              {
                id: 'order-average',
                label: t`成交均价`,
                value: format(cost.average),
                hint: (
                  <>
                    {basisNames[cost.basis]} {format(cost.benchmark)}
                  </>
                ),
              },
              {
                id: 'order-slippage',
                label: t`滑点`,
                value: format(cost.stats.slippage) + ' ' + cost.currency,
                hint: dec(cost.stats.bps).toFormat(2) + ' bp',
              },
              {
                id: 'order-cost',
                label: alternate ? basisNames[cost.basis] + ' · ' + t`本单损耗` : t`本单损耗`,
                value: !cost.stats.feesComplete ? '—' : format(cost.stats.cost) + ' ' + cost.currency,
                hint: cost.stats.missingFees ? (
                  t`缺 ${cost.stats.missingFees} 笔手续费`
                ) : !cost.stats.feesComplete ? (
                  t`异币费用未折算`
                ) : (
                  <>
                    {t`含手续费`} {format(cost.stats.fee)} {cost.currency}
                  </>
                ),
              },
              ...(alternate
                ? [
                    {
                      id: 'benchmark-cost',
                      label: basisNames[alternate.basis] + ' · ' + t`本单损耗`,
                      value: !alternate.stats.feesComplete
                        ? '—'
                        : format(alternate.stats.cost) + ' ' + alternate.currency,
                      hint:
                        alternate.stats.feesComplete && alternate.stats.costBps
                          ? dec(alternate.stats.costBps).toFormat(2) + ' bp'
                          : t`手续费未回报`,
                    },
                  ]
                : []),
            ]}
          />
          {cost.stats.otherFees.length > 0 && (
            <div className="kc-cost-note">
              {t`未折算费用`} {feeItemsText(cost.stats.otherFees)}
            </div>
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
            {snapshot.verified && <> · {result?.archived ? t`存档覆盖完整` : t`逐笔覆盖完整`}</>}
          </div>
          {bench && (
            <>
              <div>
                VWAP {format(bench.vwap)} · {invalid ? '—' : deviation(fills, 'vwap', bench.vwap, w.start)}
              </div>
              <div>
                TWAP {format(bench.twap)} ·{' '}
                {bench.twap
                  ? invalid
                    ? '—'
                    : deviation(fills, 'twap', bench.twap, bench.from)
                  : t`合格成交无持续时间`}
              </div>
            </>
          )}
          {participation && (
            <ParticipationSummary
              value={participation}
              snapshot={snapshot}
              child={!!(order.parentClientId || order.parentLedgerId)}
              unit={view.selected?.quantityUnits?.get(order.instrumentId)}
            />
          )}
          {snapshot.verified && (!mismatch || mismatch === 'empty') && (
            <>
              <Button size="sm" aria-pressed={phases} onClick={() => setPhases(!phases)}>{t`按限价分段核查`}</Button>
              {phases && <LimitCosts snapshot={snapshot} rows={rows} row={row} view={view} fills={fills} />}
            </>
          )}
          <MarketTape snapshot={snapshot} window={w} />
        </>
      )}
      {mismatch && !participation && mismatch !== 'empty' && <div className="kc-cost-note">{reasons[mismatch]}</div>}
      <FillDetails
        key={markoutMs ?? 'next'}
        initialMs={markoutMs}
        view={view}
        fills={fills}
        snapshot={snapshot}
        source={source}
        archived={!!result?.archived}
        invalid={invalid}
      />
      <details className="kc-cost-note">
        <summary>{t`计价口径`}</summary>
        {t`滑点正数多付。限价内逐笔按改价时刻分段计时。`}
        {t`等待和冲击看成交前后中价变化，手续费另计。`}
        {arrival?.book && t`整组缺基准时，取母单提交时的买卖中价。`}
        {t`成交后涨跌按买卖方向计算，正数有利，未扣费。`}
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

// 后续窗口独立核对，不能因未来缺档让原有 VWAP、TWAP 消失，也不混用存档与另一行情源。
function useFollowup(
  source: DataSource | null,
  archived: boolean,
  snapshot: Snapshot | null | undefined,
  fills: CostFill[],
  horizon: number | null,
  now: number | undefined,
  selected: CostFill | undefined,
) {
  const w = snapshot?.window
  const [asOf, setAsOf] = useState(now)
  const extra = snapshot ? markoutWindow(snapshot, fills, horizon, horizon === null ? asOf : now) : null
  const request = useWindow(source, extra, archived ? 'archive' : 'feed')
  const observedFor = (f: CostFill) =>
    extra && f.time != null && f.time >= extra.start ? request.result?.snapshot : snapshot
  const observed = selected && observedFor(selected)
  // 只对当前成交查询一次历史最优档，避免对整个账本逐行发请求。
  const point = selected && observed && fillMarkout(selected, observed, horizon, now)
  const at =
    !archived && selected && point
      ? point.issue === null && point.mid === null
        ? point.at
        : point.issue === 'book' && horizon !== null && selected.time !== null
          ? selected.time + horizon
          : null
      : null
  const symbol = w?.instrument
  const [reply, setReply] = useState<{ source: DataSource; observed: Snapshot; book: MarkoutBook }>()
  useEffect(() => {
    if (!source || !symbol || at == null || !observed) return
    const controller = new AbortController()
    const load = async () => readMarkoutBook(source.feed(), symbol, at, controller.signal)
    void load().then(
      (book) => {
        if (book && !controller.signal.aborted) setReply({ source, observed, book })
      },
      () => {},
    )
    return () => controller.abort()
  }, [source, symbol, at, observed])
  const book =
    reply &&
    reply.observed === observed &&
    reply.source === source &&
    reply.book.instrument === symbol &&
    reply.book.time === at
      ? reply.book
      : null
  return {
    observedFor,
    book,
    extra,
    request,
    refreshNext: () => {
      setAsOf(now)
      request.reload()
    },
  }
}

const signedBp = (value: string) => (dec(value).gt(0) ? '+' : '') + dec(value).toFormat(2) + ' bp'

function MarkoutValue({
  result,
  archived,
  fill,
  parts,
}: {
  result: ReturnType<typeof fillMarkout>
  archived: boolean
  fill: CostFill
  parts: FillParts
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (result.issue !== null) {
    const reason = {
      fill: t`无法核对成交`,
      coverage: t`观察窗口覆盖不完整`,
      pending: t`尚未到达观察时刻`,
      short: t`后续窗口不足`,
      book: t`该时刻无逐笔或盘口`,
      day: t`跨交易日`,
      closed: t`休市或跨交易时段`,
      session: t`交易时段未核实`,
      ambiguous: t`同毫秒多笔，先后不明`,
    }
    return <span className="kc-cost-note">{reason[result.issue]}</span>
  }
  const spread = realizedSpread(fill, parts, result)
  return (
    <>
      <div title={formatDateTime(result.at, zone)}>
        +{result.elapsed} ms · {formatTime(result.at, true, zone)}
      </div>
      {result.tradeBp !== null && (
        <div title={result.printId ?? undefined}>
          {archived ? t`存档逐笔` : t`行情逐笔`} {result.tradePrice} · {signedBp(result.tradeBp)}
        </div>
      )}
      {result.bp !== null ? (
        <div>
          {result.depth ? t`历史盘口中价` : t`成交后中价`} {format(result.mid)} · {signedBp(result.bp)}
        </div>
      ) : (
        <span className="kc-cost-note">{t`缺成交后盘口`}</span>
      )}
      {spread && (
        <>
          <div title={t`成交价与观察时刻中价之差，按方向和实际数量折算，正值为成本。`}>
            {t`实现价差`} {format(spread.realized)} {spread.currency}
          </div>
          <div>
            {t`含费实现价差`} {spread.net === null ? t`缺同币费用` : format(spread.net) + ' ' + spread.currency}
          </div>
          <div title={t`从成交前到观察时刻的中价变化，不与即时冲击重复相加。`}>
            {t`后续中价变化`} {format(spread.drift)} {spread.currency}
          </div>
        </>
      )}
    </>
  )
}

function FillDetails({
  initialMs,
  view,
  fills,
  snapshot,
  source,
  archived,
  invalid,
}: {
  initialMs?: number
  view: StrategyView
  fills: CostFill[]
  snapshot: Snapshot | null | undefined
  source: DataSource | null
  archived: boolean
  invalid: boolean
}) {
  const { t } = useLingui()
  const names = useCostBasisLabels()
  const zone = useDisplayZone()
  const [duration, setDuration] = useState(initialMs === undefined ? '' : String(initialMs))
  const [horizon, setHorizon] = useState<number | null>(initialMs ?? null)
  const ms = Number(duration)
  const valid = /^\d+$/.test(duration) && Number.isSafeInteger(ms) && ms > 0
  const selectedKey = view.fill ? fillKey(view.fill) : null
  const selected = fills.length === 1 ? fills[0] : fills.find((f) => f.key === selectedKey)
  const { observedFor, book, extra, request, refreshNext } = useFollowup(
    source,
    archived,
    invalid ? null : snapshot,
    fills,
    horizon,
    view.now,
    selected,
  )
  if (!fills.length) return <div className="kc-cost-note">{t`暂无成交明细`}</div>
  const board = new Map(view.selected?.fills.map((f) => [fillKey(f), f]))
  const { entries, matched, totals, currency } = costBreakdown(fills, invalid ? [] : (snapshot?.trades ?? []))
  const marked = entries.map((entry) => {
    const observed = observedFor(entry.fill)
    return { ...entry, point: !invalid && observed ? fillMarkout(entry.fill, observed, horizon, view.now, book) : null }
  })
  const spread = spreadTotals(marked)
  const fees = sumFees(fills.flatMap((f) => f.fees ?? []))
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
      {marked.length > 1 && spread.covered > 0 && (
        <details>
          <summary>
            {t`整单实现价差`} · {spread.covered}/{spread.total}
          </summary>
          <div>
            {t`同币费用覆盖`} {spread.feeCovered}/{spread.total}
          </div>
          {spread.currency ? (
            <div>
              {t`实现价差`} {format(spread.realized)} · {t`后续中价变化`} {format(spread.drift)} · {t`含费实现价差`}{' '}
              {format(spread.net)} {spread.currency} · {spread.netBp === null ? '—' : signedBp(spread.netBp)}
            </div>
          ) : (
            <div>{t`部分成交缺少观察时点中价或计价币不一致，仅列逐笔结果`}</div>
          )}
        </details>
      )}
      {matched > 0 && !totals && <div className="kc-cost-note">{t`多币种成本逐笔列示`}</div>}
      {totals && (
        <div>
          {t`等待`} {format(totals.wait)} · {t`即刻冲击`} {format(totals.impact)} · {t`剩余价差`}{' '}
          {format(totals.spread)} {currency}
        </div>
      )}
      {fees.length > 0 && <div className="kc-cost-note">{feeItemsText(fees)}</div>}
      <div className="kc-markout-controls">
        <span>
          {t`成交后表现`} · {horizon === null ? t`下一笔` : '+' + horizon + ' ms'}
        </span>
        <TextInput
          size="sm"
          type="text"
          inputMode="numeric"
          aria-label={t`观察间隔（毫秒）`}
          placeholder="ms"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && valid && snapshot?.verified && !invalid) {
              setHorizon(ms)
              request.reload()
            }
          }}
        />
        <Button
          size="sm"
          disabled={!valid || !snapshot?.verified || invalid}
          onClick={() => {
            setHorizon(ms)
            request.reload()
          }}
        >{t`读取后续行情`}</Button>
        {(horizon !== null || (snapshot?.verified && !invalid)) && (
          <Button
            size="sm"
            onClick={() => {
              setHorizon(null)
              setDuration('')
              refreshNext()
            }}
          >
            {horizon === null ? t`刷新下一笔` : t`下一笔`}
          </Button>
        )}
      </div>
      {extra && !request.result?.snapshot && (
        <div role="status" className="kc-cost-note">
          {!request.result
            ? t`正在读取后续行情`
            : request.result.error === 'duration'
              ? t`委托起止时间无效，无法读取逐笔`
              : request.result.error === 'offline'
                ? t`同一来源没有后续存档`
                : request.result.error
                  ? t`后续行情读取失败`
                  : t`后续逐笔超出分页范围`}
        </div>
      )}
      <div className="kc-exec-scroll">
        <table aria-label={t`成交明细`}>
          <thead>
            <tr>
              <th>{t`成交编号`}</th>
              <th>{t`数量 × 价格`}</th>
              <th>{t`成交后表现`}</th>
              <th>{t`费用`}</th>
              <th>{t`等待`}</th>
              <th>{t`冲击`}</th>
              <th>{t`价差`}</th>
              <th>{t`币种`}</th>
              <th>{t`时间`}</th>
            </tr>
          </thead>
          <tbody>
            {marked.map(({ fill, parts, point }) => {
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
                    {!invalid && parts.missing && snapshot && (
                      <div className="kc-cost-note">{missing[parts.missing]}</div>
                    )}
                  </td>
                  <td>
                    {fill.qty} × {fill.price}
                    {fill.bench && (
                      <div
                        className="kc-cost-note"
                        title={formatDateTime(fill.bench.dataTime ?? fill.bench.time, zone)}
                      >
                        {names[fill.bench.basis]} {format(fill.bench.price)}
                      </div>
                    )}
                  </td>
                  <td data-markout={fill.key}>
                    {invalid ? (
                      t`无法核对成交`
                    ) : point ? (
                      <MarkoutValue fill={fill} parts={parts} archived={archived} result={point} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td title={feeItemsText(fill.fees ?? [])}>
                    {fill.fees === null ? t`未回报` : feeTotalText(fill.fees)}
                  </td>
                  <td>{parts.wait ?? '—'}</td>
                  <td>{parts.impact ?? '—'}</td>
                  <td>{parts.spread ?? '—'}</td>
                  <td>{fill.spec?.quote ?? '—'}</td>
                  <td>{fill.time == null ? '—' : formatTime(fill.time, true, zone)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
