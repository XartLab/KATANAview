// SPDX-License-Identifier: AGPL-3.0-only
// #3033，2026-12-23 从交易白板 #3030 提取。照 TripsPage、TripReviewPage 和 ADR 0027 读取当前账户。
import { useMemo, useState } from 'react'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { FillMarker, TradeLink } from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@katana-ui/react'
import {
  DataGrid,
  EmptyState,
  EventTimeline,
  type EventTimelineLabels,
  type GridColumn,
  type GridColumnLayout,
} from '@katana-ui/react/blocks'
import { gentle, snappy } from '@katana-ui/react/motion'
import { KeyStats, PnlText } from '@katana-ui/react/quotes'
import {
  formatFeeAmount,
  formatSignedMoney,
  formatAvgPrice,
  formatPrice,
  formatQty,
  placesFor,
  type InstrumentSpec,
  type Ledger,
  type Trade,
  type Trip,
} from '@katanaview/ledger'
import { onDemand } from '../../panels/kit/on-demand'
import { formatDuration } from '../../panels/ledger-tables/journal-view'
import { instrumentCode, isLiquidation, tradeSideText } from '../../panels/ledger-tables/ledger-view'
import { formatDate, formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { localZoneName } from '../../time/zone-core'
import './trade-review.css'

// 图表引擎按需加载，不进首屏。
const TradeChart = onDemand(() => import('./TradeChart').then((m) => m.TradeChart))

function readRows(ledger: Ledger, account: string | null) {
  // 台账把空账户当作查询全部账户，交易台未选择账户时不能发出这种查询。
  if (!account) return []
  const trips = (ledger.queryAll({ kind: 'trips', account }) as Trip[]).filter(
    (trip) => trip.status === 'closed' && trip.closeTime !== null,
  )
  if (!trips.length) return []
  const specs = new Map((ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).map((spec) => [spec.ref, spec]))
  return trips
    .sort((a, b) => b.closeTime! - a.closeTime!)
    .map((trip) => {
      const spec = specs.get(trip.instrument)
      const { price } = placesFor(spec)
      return {
        trip,
        spec,
        symbol: instrumentCode(trip.instrument),
        first: trip.fillIds[0],
        entry: formatAvgPrice(trip.avgEntry, price),
        exit: trip.avgExit === null ? '—' : formatAvgPrice(trip.avgExit, price),
      }
    })
}

type Row = ReturnType<typeof readRows>[number]

export function useTradeRows(ledger: Ledger, accountId: string | null): Row[] {
  const version = useSelector(ledger.store, (state) => (accountId ? state.version : null))
  // 同 useLedgerRead，台账是可变对象，快照版本变了才重读。行情更新不重扫历史。
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => readRows(ledger, accountId), [ledger, accountId, version])
}

const direction = (trip: Trip) => (trip.direction === 'long' ? t`做多` : t`做空`)
const signed = (amount: string, currency: string) => formatSignedMoney(amount, currency)
const pnl = (amount: string, currency: string) => (
  <span title={amount + ' ' + currency}>
    <PnlText value={amount}>{signed(amount, currency)}</PnlText>
  </span>
)

function Shared({ row, field }: { row: Row; field: 'symbol' | 'first' | 'entry' | 'exit' }) {
  return (
    <motion.span className="jr-shared" layout="position" layoutId={row.trip.id + ':' + field} transition={snappy}>
      {row[field]}
    </motion.span>
  )
}

export function LastExit({ row, onOpen }: { row: Row; onOpen: (id: string) => void }) {
  const { t } = useLingui()
  return (
    <Button variant="ghost" size="sm" onClick={() => onOpen(row.trip.id)}>
      {t`最近平仓`}
      <Shared row={row} field="symbol" />
      <Shared row={row} field="exit" />
      {row.trip.notionalCurrency}
      <ChevronRight />
    </Button>
  )
}

const listColumns: GridColumn<Row>[] = [
  {
    id: 'symbol',
    text: (r) => r.symbol,
    title: (r) => r.trip.instrument,
    render: (row) => <Shared row={row} field="symbol" />,
  },
  { id: 'first', text: (r) => r.first, title: (r) => r.first, render: (row) => <Shared row={row} field="first" /> },
  { id: 'side', text: (r) => direction(r.trip) },
  { id: 'entry', text: (r) => r.entry, render: (row) => <Shared row={row} field="entry" /> },
  { id: 'exit', text: (r) => r.exit, render: (row) => <Shared row={row} field="exit" /> },
  { id: 'closed', text: (r) => formatDateTime(r.trip.closeTime!) },
  {
    id: 'net',
    text: (r) => signed(r.trip.net, r.trip.pnlCurrency) + ' ' + r.trip.pnlCurrency,
    render: ({ trip }) => (
      <>
        {pnl(trip.net, trip.pnlCurrency)} {trip.pnlCurrency} <ChevronRight size={13} aria-hidden />
      </>
    ),
  },
]
const listLayout = (): GridColumnLayout[] => [
  { id: 'symbol', label: t`合约`, width: 112, visible: true },
  { id: 'first', label: t`首笔成交号`, width: 96, visible: true },
  { id: 'side', label: t`方向`, width: 54, visible: true },
  { id: 'entry', label: t`开仓均价`, width: 110, align: 'end', visible: true },
  { id: 'exit', label: t`平仓均价`, width: 110, align: 'end', visible: true },
  { id: 'closed', label: t`平仓时间`, width: 178, align: 'end', visible: true },
  { id: 'net', label: t`净盈亏`, width: 164, align: 'end', visible: true },
]

function tradesOf(ledger: Ledger, trip: Trip) {
  const trades = ledger.queryAll({
    kind: 'trades',
    account: trip.accountId,
    instrument: trip.instrument,
    from: trip.openTime,
    // 毫秒区间右端不含，要带上最后一步：平完以后才卖掉的零头也算在这一笔里，比平仓时间晚。
    to: Math.max(trip.closeTime!, trip.steps.at(-1)!.time) + 1,
  }) as Trade[]
  return new Map(trades.map((trade) => [trade.id, trade]))
}

function fillsOf({ trip, spec }: Row, byId: Map<string, Trade>) {
  const places = placesFor(spec)
  // 反手成交会跨两笔，数量和费用以台账分好的段为准，不把整笔成交重复算给两边。
  // 平仓的是平仓时间之前的最后一步（可能还留着零头），再往后的是单独卖零头
  const closing = trip.steps.findLastIndex((step) => step.time <= trip.closeTime!)
  return trip.steps.map((step, index) => {
    const trade = byId.get(step.fillId)
    const action =
      step.effect === 'open'
        ? index === 0
          ? t`开仓`
          : t`加仓`
        : index < closing
          ? t`减仓`
          : index === closing
            ? t`平仓`
            : t`零头`
    const side = trade ? tradeSideText(trade) : '—'
    return {
      ...step,
      side: trade?.side,
      action: trade?.kind === 'opening' ? t`期初持仓` : trade && isLiquidation(trade) ? side : t`${side}${action}`,
      order: trade?.orderId ?? '—',
      amount: [formatQty(step.qty, places.qty), spec?.base].join(' '),
      value: formatPrice(step.price, places.price) + ' ' + trip.notionalCurrency,
      position: formatQty(step.qtyAfter, places.qty),
    }
  })
}

type Fill = ReturnType<typeof fillsOf>[number]

/** 价格图上的成交箭头和开平仓连线。一张委托分几次成交只画一个，价格取按量均价。 */
export function chartMarks(
  { trip }: Pick<Row, 'trip'>,
  fills: readonly Pick<Fill, 'fillId' | 'order' | 'side' | 'effect' | 'time' | 'price' | 'qty' | 'action'>[],
) {
  const orders = new Map<string, (typeof fills)[number][]>()
  for (const fill of fills) {
    if (!fill.side) continue
    const key = fill.order === '—' ? fill.fillId : fill.order
    orders.set(key, [...(orders.get(key) ?? []), fill])
  }
  const markers = [...orders].map(([id, group]): FillMarker => {
    // 开仓单写第一步（开仓），平仓单写最后一步（平仓）
    const told = group[0].effect === 'open' ? group[0] : group.at(-1)!
    const qty = group.reduce((sum, fill) => sum + Number(fill.qty), 0)
    const value = group.reduce((sum, fill) => sum + Number(fill.qty) * Number(fill.price), 0)
    return {
      id,
      time: told.time,
      price: qty > 0 ? value / qty : Number(told.price),
      side: told.side!,
      text: told.action,
      count: group.length,
    }
  })
  const link: TradeLink | null =
    trip.avgExit === null
      ? null
      : {
          id: trip.id,
          fromTime: trip.openTime,
          fromPrice: Number(trip.avgEntry),
          toTime: trip.closeTime!,
          toPrice: Number(trip.avgExit),
          profit: Number(trip.net) >= 0,
        }
  return { markers, link }
}

// 对照工作台 TimelineStrip。已平仓交易只画实际成交日，不传 now，避免回看时附带今天的空轴。
const timelineLabels = (): EventTimelineLabels => ({
  kinds: {
    fill: t`成交`,
    anomaly: t`异动`,
    notice: t`公告`,
    alert: t`警报`,
    run: t`运行`,
  },
  now: t`现在`,
  count: (n) => t`${n} 次成交`,
  cluster: (n) => t`合并显示 ${n} 次成交`,
  buy: t`买入`,
  sell: t`卖出`,
  time: t`时间`,
  kind: t`类别`,
  content: t`成交明细`,
  ref: t`委托号`,
  showTable: t`查看明细`,
  showTimeline: t`查看时间线`,
  day: (date, count) => t`${date} · ${count} 次成交`,
  empty: t`没有成交`,
})

const fillColumns: GridColumn<Fill>[] = [
  { id: 'time', text: (r) => formatDate(r.time) + ' ' + formatTime(r.time, true) },
  { id: 'action', text: (r) => r.action, render: (r) => <span data-side={r.side}>{r.action}</span> },
  { id: 'value', text: (r) => r.value },
  { id: 'amount', text: (r) => r.amount },
  { id: 'position', text: (r) => r.position },
  { id: 'order', text: (r) => r.order, title: (r) => r.order },
  { id: 'fill', text: (r) => r.fillId, title: (r) => r.fillId },
]
const fillLayout = (): GridColumnLayout[] => [
  { id: 'time', label: t`成交时间`, width: 206, visible: true },
  { id: 'action', label: t`买卖`, width: 84, visible: true },
  { id: 'value', label: t`成交价`, width: 144, align: 'end', visible: true },
  { id: 'amount', label: t`数量`, width: 112, align: 'end', visible: true },
  { id: 'position', label: t`成交后持仓`, width: 98, align: 'end', visible: true },
  { id: 'order', label: t`委托号`, width: 92, visible: true },
  { id: 'fill', label: t`成交号`, width: 92, visible: true },
]

function Summary({ row, recent }: { row: Row; recent: boolean }) {
  const { t } = useLingui()
  const { trip } = row
  return (
    <KeyStats
      key={trip.id}
      title={`${recent ? t`最近平仓` : t`本笔结算`} · ${row.symbol} · ${direction(trip)}`}
      columns={4}
      items={[
        { label: t`净盈亏`, value: pnl(trip.net, trip.pnlCurrency), unit: trip.pnlCurrency },
        { label: t`毛盈亏`, value: pnl(trip.pnl, trip.pnlCurrency), unit: trip.pnlCurrency },
        {
          label: t`手续费`,
          value: (
            <span title={trip.fees.map((fee) => fee.amount + ' ' + fee.currency).join(' + ') || undefined}>
              {trip.fees.map((fee) => formatFeeAmount(fee.amount) + ' ' + fee.currency).join(' + ') ||
                '0 ' + trip.pnlCurrency}
            </span>
          ),
        },
        { label: t`持仓时长`, value: formatDuration(trip.holdMs) },
      ]}
    />
  )
}

type ReviewProps = {
  ledger: Ledger
  rows: Row[]
  accountName: string | null
  /** 开着的数据源：单笔复盘的价格图从这里取 K 线。 */
  connections: readonly string[]
  trip?: string
  onReturn: () => void
}

export function TradeReview({ ledger, rows, accountName, connections, trip, onReturn }: ReviewProps) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [page, setPage] = useState(trip ? { id: trip, detail: true } : null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [brush, setBrush] = useState<{ trip: string; zone: string; from: number; to: number }>()
  const selected = page && rows.find((item) => item.trip.id === page.id)
  const row = accountName === null ? null : (selected ?? rows[0])
  const trades = useMemo(() => (row ? tradesOf(ledger, row.trip) : null), [ledger, row])
  const reviewing = !!selected && !!trades && page?.detail
  const range = reviewing && brush?.trip === selected.trip.id && brush.zone === zone ? brush : undefined
  const fills = row && trades ? fillsOf(row, trades) : []
  const visible = range ? fills.filter((f) => f.time >= range.from && f.time <= range.to) : fills
  const focused = reviewing && highlight ? visible.findIndex((fill) => fill.fillId === highlight) : -1
  const goBack = (
    <Button size="sm" onClick={onReturn}>
      <ArrowLeft />
      {t`返回看盘`}
    </Button>
  )
  if (!row || !trades)
    return (
      <div className="journey-review">
        <EmptyState
          title={accountName === null ? t`未选择交易账户` : t`${accountName}还没有已平仓交易`}
          actions={goBack}
        >
          {accountName === null ? t`请先返回看盘，选择交易账户。` : t`平仓后可在这里核对成交与费用。`}
        </EmptyState>
      </div>
    )
  const detail = page?.detail === true && page.id === row.trip.id
  const { markers, link } = chartMarks(row, visible)
  const count = rows.length
  const open = (next: Row) => {
    setPage({ id: next.trip.id, detail: true })
    setBrush(undefined)
    setHighlight(null)
  }
  return (
    <section className="journey-review" aria-label={t`交易复盘`}>
      <header className="jr-head">
        {detail && (
          <Button size="sm" variant="ghost" autoFocus onClick={() => setPage({ id: row.trip.id, detail: false })}>
            <ArrowLeft />
            {t`返回列表`}
          </Button>
        )}
        <h2>{detail ? t`单笔复盘` : t`交易复盘`}</h2>
        <span>
          {accountName} · {t`已平仓 ${count} 笔`}
        </span>
        {goBack}
      </header>
      <AnimatePresence initial={false}>
        <motion.div
          key={detail ? 'detail' : 'list'}
          className={detail ? 'jr-detail' : 'jr-list'}
          initial={{ x: detail ? '8%' : '-8%' }}
          animate={{ x: '0%' }}
          transition={gentle}
        >
          {detail ? (
            <>
              <div className="jr-identity">
                <strong>
                  <Shared row={row} field="symbol" />
                </strong>
                <span>
                  {t`首笔成交号`} <Shared row={row} field="first" />
                </span>
                <span>
                  {t`开仓均价`} <Shared row={row} field="entry" /> {row.trip.notionalCurrency}
                </span>
                <span>
                  {t`平仓均价`} <Shared row={row} field="exit" /> {row.trip.notionalCurrency}
                </span>
              </div>
              <TradeChart
                when
                symbol={row.trip.instrument}
                tradeId={row.trip.id}
                from={range?.from ?? row.trip.openTime}
                to={range?.to ?? row.trip.closeTime!}
                cursor={visible[focused]}
                precision={placesFor(row.spec).price ?? 2}
                zone={zone}
                fills={markers}
                link={range ? null : link}
                connections={connections}
              />
              <EventTimeline
                label={t`本笔成交时间线`}
                scope={`${t`成交时间线`} · ${formatDate(row.trip.openTime)}`}
                labels={timelineLabels()}
                timeZone={zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone}
                session={[[0, 24 * 60]]}
                events={fills.map((fill) => ({
                  id: fill.fillId,
                  at: fill.time,
                  kind: 'fill',
                  side: fill.side,
                  label: fill.action + ' ' + fill.amount + ' @ ' + fill.value,
                  ref: fill.order,
                }))}
                onSelect={(event) => setHighlight(event.id)}
                onBrush={{
                  scopeKey: row.trip.id,
                  selectedId: highlight,
                  previous: t`上一笔`,
                  next: t`下一笔`,
                  reset: t`还原时段`,
                  onRangeChange: (next) => {
                    setHighlight(null)
                    setBrush(next ? { ...next, trip: row.trip.id, zone } : undefined)
                  },
                }}
              />
            </>
          ) : (
            <DataGrid
              label={t`已平仓交易`}
              columns={listColumns}
              layout={listLayout()}
              rows={rows}
              rowId={(item) => item.trip.id}
              onOpen={open}
              restoreRow={selected?.trip.id}
              rowState={{ isOpened: (item) => item === row }}
              density="relaxed"
              collapseColumns={false}
              stretch
            />
          )}
        </motion.div>
      </AnimatePresence>
      <Summary row={row} recent={!detail && row === rows[0]} />
      <div className="jr-fills">
        <h3>{range ? t`选区成交 · ${visible.length} / ${fills.length} 次` : t`本笔成交 · ${fills.length} 次`}</h3>
        <DataGrid
          label={t`本笔成交`}
          columns={fillColumns}
          layout={fillLayout()}
          rows={visible}
          rowId={(fill) => fill.fillId}
          rowState={{ isOpened: (fill) => detail && fill.fillId === highlight, revealRow: visible[focused]?.fillId }}
          interactive={detail}
          onOpen={detail ? (fill) => setHighlight(fill.fillId) : undefined}
          density="relaxed"
          collapseColumns={false}
          stretch
        />
      </div>
    </section>
  )
}
