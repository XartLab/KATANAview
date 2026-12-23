// SPDX-License-Identifier: AGPL-3.0-only
// #3030，2026-12-23 对照工作台 TripsPage、TripReviewPage 和 ADR 0027。只读本次模拟盘。
import { useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { motion } from 'motion/react'
import { Button } from '@katana-ui/react'
import {
  DataGrid,
  EmptyState,
  EventTimeline,
  type EventTimelineLabels,
  type GridColumn,
  type GridColumnLayout,
} from '@katana-ui/react/blocks'
import { snappy } from '@katana-ui/react/motion'
import { KeyStats, PnlText } from '@katana-ui/react/quotes'
import {
  formatAmount,
  formatAvgPrice,
  formatPrice,
  formatQty,
  placesFor,
  type Trade,
  type Trip,
} from '@katanaview/ledger'
import { formatDuration } from '../../src/panels/ledger-tables/journal-view'
import { instrumentCode, readSpecs } from '../../src/panels/ledger-tables/ledger-view'
import { formatDate, formatDateTime, formatTime } from '../../src/time/format'
import { useDisplayZone } from '../../src/time/use-display-zone'
import { localZoneName } from '../../src/time/zone-core'
import type { BoardBook } from './book'
import './journey-review.css'

function useClosedTrips(book: BoardBook) {
  useSelector(book.ledger.store, (state) => state.version)
  const account = book.accounts.find((item) => item.name === 'SIM-A')?.id
  if (!account) return []
  const trips = book.ledger.queryAll({ kind: 'trips', account }) as Trip[]
  return trips.filter((trip) => trip.status === 'closed' && trip.closeTime !== null)
}

const direction = (trip: Trip) => (trip.direction === 'long' ? '做多' : '做空')
const signed = (amount: string) => (Number(amount) > 0 ? '+' : '') + formatAmount(amount)
const pnl = (amount: string) => <PnlText value={amount}>{signed(amount)}</PnlText>

type Row = { trip: Trip; symbol: string; first: string; entry: string; exit: string }

function Shared({ row, field }: { row: Row; field: 'symbol' | 'first' | 'entry' | 'exit' }) {
  return (
    <motion.span className="jr-shared" layout="position" layoutId={row.trip.id + ':' + field} transition={snappy}>
      {row[field]}
    </motion.span>
  )
}

export function LastExit({ row, onOpen }: { row: Row; onOpen: (id: string) => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={() => onOpen(row.trip.id)}>
      最近平仓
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
  { id: 'first', text: (r) => r.first, render: (row) => <Shared row={row} field="first" /> },
  { id: 'side', text: (r) => direction(r.trip) },
  { id: 'entry', text: (r) => r.entry, render: (row) => <Shared row={row} field="entry" /> },
  { id: 'exit', text: (r) => r.exit, render: (row) => <Shared row={row} field="exit" /> },
  { id: 'closed', text: (r) => formatDateTime(r.trip.closeTime!) },
  {
    id: 'net',
    text: (r) => signed(r.trip.net) + ' ' + r.trip.pnlCurrency,
    render: ({ trip }) => (
      <>
        {pnl(trip.net)} {trip.pnlCurrency} <ChevronRight size={13} aria-hidden />
      </>
    ),
  },
]
const listLayout: GridColumnLayout[] = [
  { id: 'symbol', label: '合约', width: 112, visible: true },
  { id: 'first', label: '首笔成交号', width: 96, visible: true },
  { id: 'side', label: '方向', width: 54, visible: true },
  { id: 'entry', label: '开仓均价', width: 110, align: 'end', visible: true },
  { id: 'exit', label: '平仓均价', width: 110, align: 'end', visible: true },
  { id: 'closed', label: '平仓时间', width: 178, align: 'end', visible: true },
  { id: 'net', label: '净盈亏', width: 164, align: 'end', visible: true },
]

function fillsOf(book: BoardBook, trip: Trip) {
  const spec = readSpecs(book.ledger).get(trip.instrument)
  const places = placesFor(spec)
  const trades = book.ledger.queryAll({
    kind: 'trades',
    account: trip.accountId,
    instrument: trip.instrument,
  }) as Trade[]
  const byId = new Map(trades.map((trade) => [trade.id, trade]))
  // 反手成交会跨两笔，数量和费用以台账分好的段为准，不把整笔成交重复算给两边。
  return trip.steps.map((step, index) => {
    const trade = byId.get(step.fillId)
    const action = step.effect === 'open' ? (index === 0 ? '开仓' : '加仓') : step.qtyAfter === '0' ? '平仓' : '减仓'
    return {
      ...step,
      side: trade?.side,
      action: (trade ? (trade.side === 'buy' ? '买入' : '卖出') : '—') + action,
      order: trade?.orderId ?? '—',
      amount: [formatQty(step.qty, places.qty), spec?.base].join(' '),
      value: formatPrice(step.price, places.price) + ' ' + trip.notionalCurrency,
      position: formatQty(step.qtyAfter, places.qty),
    }
  })
}

type Fill = ReturnType<typeof fillsOf>[number]

// 对照工作台 TimelineStrip。已平仓交易只画实际成交日，不传 now，避免回看时附带今天的空轴。
const timelineLabels: EventTimelineLabels = {
  kinds: { fill: '成交', anomaly: '异动', notice: '公告', alert: '警报', run: '运行' },
  now: '现在',
  count: (n) => `${n} 次成交`,
  cluster: (n) => `合并显示 ${n} 次成交`,
  buy: '买入',
  sell: '卖出',
  time: '时间',
  kind: '类别',
  content: '成交明细',
  ref: '委托号',
  showTable: '查看明细',
  showTimeline: '查看时间线',
  day: (date, count) => `${date} · ${count} 次成交`,
  empty: '没有成交',
}

const fillColumns: GridColumn<Fill>[] = [
  { id: 'time', text: (r) => formatDate(r.time) + ' ' + formatTime(r.time, true) },
  { id: 'action', text: (r) => r.action, render: (r) => <span data-side={r.side}>{r.action}</span> },
  { id: 'value', text: (r) => r.value },
  { id: 'amount', text: (r) => r.amount },
  { id: 'position', text: (r) => r.position },
  { id: 'order', text: (r) => r.order },
  { id: 'fill', text: (r) => r.fillId },
]
const fillLayout: GridColumnLayout[] = [
  { id: 'time', label: '成交时间', width: 206, visible: true },
  { id: 'action', label: '买卖', width: 84, visible: true },
  { id: 'value', label: '成交价', width: 144, align: 'end', visible: true },
  { id: 'amount', label: '数量', width: 112, align: 'end', visible: true },
  { id: 'position', label: '成交后持仓', width: 98, align: 'end', visible: true },
  { id: 'order', label: '委托号', width: 92, align: 'end', visible: true },
  { id: 'fill', label: '成交号', width: 92, align: 'end', visible: true },
]

function Summary({ row, recent }: { row: Row; recent: boolean }) {
  const { trip } = row
  return (
    <KeyStats
      key={trip.id}
      title={`${recent ? '最近平仓' : '本笔结算'} · ${row.symbol} · ${direction(trip)}`}
      columns={4}
      items={[
        { label: '净盈亏', value: pnl(trip.net), unit: trip.pnlCurrency },
        { label: '毛盈亏', value: pnl(trip.pnl), unit: trip.pnlCurrency },
        {
          label: '手续费',
          value:
            trip.fees.map((fee) => formatAmount(fee.amount) + ' ' + fee.currency).join(' + ') ||
            '0 ' + trip.pnlCurrency,
        },
        { label: '持仓时长', value: formatDuration(trip.holdMs) },
      ]}
    />
  )
}

export function useJourneyRows(book: BoardBook): Row[] {
  const specs = readSpecs(book.ledger)
  return useClosedTrips(book)
    .sort((a, b) => b.closeTime! - a.closeTime!)
    .map((trip) => {
      const { price } = placesFor(specs.get(trip.instrument))
      return {
        trip,
        symbol: instrumentCode(trip.instrument),
        first: trip.fillIds[0],
        entry: formatAvgPrice(trip.avgEntry, price),
        exit: trip.avgExit === null ? '—' : formatAvgPrice(trip.avgExit, price),
      }
    })
}

type ReviewProps = { book: BoardBook; rows: Row[]; trip?: string; onReturn: () => void }

export function JourneyReview({ book, rows, trip, onReturn }: ReviewProps) {
  const zone = useDisplayZone()
  const [page, setPage] = useState(trip ? { id: trip, detail: true } : null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const row = rows.find((item) => item.trip.id === page?.id) ?? rows[0]
  const goBack = (
    <Button size="sm" onClick={onReturn}>
      <ArrowLeft />
      返回看盘
    </Button>
  )
  if (!row)
    return (
      <div className="journey-review">
        <EmptyState title="SIM-A 还没有已平仓交易" actions={goBack}>
          平仓后可在这里核对成交与费用。
        </EmptyState>
      </div>
    )
  const detail = page?.detail === true && page.id === row.trip.id
  const fills = fillsOf(book, row.trip)
  const open = (next: Row) => {
    setPage({ id: next.trip.id, detail: true })
    setHighlight(null)
  }
  return (
    <section className="journey-review" aria-label="交易复盘">
      <header className="jr-head">
        {detail && (
          <Button size="sm" variant="ghost" autoFocus onClick={() => setPage({ id: row.trip.id, detail: false })}>
            <ArrowLeft />
            返回列表
          </Button>
        )}
        <h2>{detail ? '单笔复盘' : '交易复盘'}</h2>
        <span>SIM-A · 本次会话 · 已平仓 {rows.length} 笔</span>
        {goBack}
      </header>
      {detail ? (
        <div className="jr-detail">
          <div className="jr-identity">
            <strong>
              <Shared row={row} field="symbol" />
            </strong>
            <span>
              首笔成交号 <Shared row={row} field="first" />
            </span>
            <span>
              开仓均价 <Shared row={row} field="entry" /> {row.trip.notionalCurrency}
            </span>
            <span>
              平仓均价 <Shared row={row} field="exit" /> {row.trip.notionalCurrency}
            </span>
          </div>
          <EventTimeline
            label="本笔成交时间线"
            scope={`成交时间线 · ${formatDate(row.trip.openTime)}`}
            labels={timelineLabels}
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
          />
        </div>
      ) : (
        <div className="jr-list">
          <DataGrid
            label="已平仓交易"
            columns={listColumns}
            layout={listLayout}
            rows={rows}
            rowId={(item) => item.trip.id}
            onOpen={open}
            restoreRow={page?.id}
            isOpened={(item) => item === row}
            density="relaxed"
            collapseColumns={false}
            stretch
          />
        </div>
      )}
      <Summary row={row} recent={!detail && row === rows[0]} />
      <div className="jr-fills">
        <h3>本笔成交 · {fills.length} 次</h3>
        <DataGrid
          label="本笔成交"
          columns={fillColumns}
          layout={fillLayout}
          rows={fills}
          rowId={(fill) => fill.fillId}
          isOpened={(fill) => detail && fill.fillId === highlight}
          interactive={false}
          density="relaxed"
          collapseColumns={false}
          stretch
        />
      </div>
    </section>
  )
}
