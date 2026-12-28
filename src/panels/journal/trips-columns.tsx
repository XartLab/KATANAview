// SPDX-License-Identifier: AGPL-3.0-only
import {
  formatAvgPrice,
  formatQty,
  formatSignedMoney,
  type InstrumentSpec,
  type PlacesOf,
  type Playbook,
  type Tag,
  type Trip,
} from '@katanaview/ledger'
import type { DataColumn, Tone } from '../kit/table/DataTable'
import { t } from '@lingui/core/macro'
import { instrumentCode, isLiquidation } from '../ledger-tables/ledger-view'
import { formatDateTimeOrDash, formatDuration, pnlClass } from '../ledger-tables/journal-view'
import { ExcursionCell } from './ExcursionCell'
import { playbookLabel } from '../ledger-tables/PlaybookCell'
import { excursionPlain, type ExcursionKind, type ExcursionState } from './trip-excursion-view'
import { feesFullText, feesText, netRounding, tripMistakeNames, tripStatusText, type TripRow } from './trips-view'
import type { TripTreeRow } from './trip-tree'

// 「交易」页的列（#575）：一笔一行。列 id 加 trips- 前缀（同一个面板里几张表的列 id 不能重）。
// 列的取舍照 ATAS X Trading Journal 的 Journal 页（2026-10-11 实测，#232）再加复盘的三列（是否复盘、剧本、错误类型，#390）。

const toneOf = (value: string): Tone | undefined => {
  const cls = pnlClass(value)
  return cls === 'is-up' ? 'up' : cls === 'is-down' ? 'down' : undefined
}

/** 「交易」表的列。账户名、剧本、错误类型的名字、品种的小数位、已经取到的最大浮盈 / 浮亏变了才重新建。 */
export function tripsColumns(input: {
  accountName: (id: string) => string
  playbooks: readonly Playbook[]
  tags: readonly Tag[]
  places: PlacesOf
  /** 最大浮盈 / 最大浮亏两列要的：一行对应的 Trip 与品种规格，和缓存里已经取到的结果（复制、导出、排序用；格子自己会取）。 */
  excursion: {
    trips: ReadonlyMap<string, Trip>
    specs: ReadonlyMap<string, InstrumentSpec>
    peek: (trip: Trip, spec: InstrumentSpec | undefined) => ExcursionState | undefined
  }
}): DataColumn<TripRow>[] {
  const { accountName, playbooks, tags, places, excursion } = input
  const settled = (row: TripRow) => {
    const trip = excursion.trips.get(row.id)
    return trip ? excursion.peek(trip, excursion.specs.get(row.instrument)) : undefined
  }
  /** 最大浮盈 / 最大浮亏的列：行情不在表里，格子挂上来才取（ExcursionCell）；排序只认已经取到的，没取到的排在最后。 */
  const excursionColumn = (which: ExcursionKind): DataColumn<TripRow> => ({
    id: `trips-${which}`,
    kind: 'number',
    text: (row) => excursionPlain(settled(row), which),
    sort: (row) => {
      const state = settled(row)
      return state?.kind === 'ready' ? (which === 'mfe' ? state.excursion.mfe : state.excursion.mae) : undefined
    },
    render: (row) => {
      const trip = excursion.trips.get(row.id)
      return trip ? <ExcursionCell trip={trip} spec={excursion.specs.get(row.instrument)} which={which} /> : '—'
    },
  })
  return [
    // 缺开仓、期初开始这两句说明挂在品种格上（账户列默认只有多账户时才显示，第一格不能没有它）
    {
      id: 'trips-instrument',
      text: (row) => instrumentCode(row.instrument),
      title: (row) =>
        row.missingOpen
          ? t`缺开仓数据：平的比仓位多，多出来的这一段没有对应的开仓记录，不算盈亏。补上缺的开仓成交就会配上。`
          : row.fromOpening
            ? t`从期初仓位开始：开仓价是对账单给的，不是真实成交。`
            : row.instrument,
    },
    {
      id: 'trips-direction',
      text: (row) => (row.direction === 'long' ? t`多` : t`空`),
      tone: (row) => (row.direction === 'long' ? 'buy' : 'sell'),
    },
    {
      id: 'trips-qty',
      kind: 'number',
      text: (row) => formatQty(row.qty, places(row.instrument).qty),
      sort: (row) => row.qty,
      title: () => t`这一笔持仓量最大的时候（分批开、加仓的看总量）`,
    },
    {
      id: 'trips-net',
      kind: 'number',
      text: (row) => formatSignedMoney(row.net, row.pnlCurrency),
      sort: (row) => row.net,
      tone: (row) => toneOf(row.net),
      title: (row) => {
        const base =
          row.status === 'open'
            ? t`进行中：只含已经平掉的部分（${row.pnlCurrency}，盈亏减这部分分摊的同币种手续费）`
            : t`盈亏减同币种手续费（${row.pnlCurrency}）`
        const off = netRounding(row)
        return off
          ? `${base}\n${t`显示的毛盈亏 ${off.gross} − 手续费 ${off.fee} 与净盈亏 ${off.net} 差 ${off.diff}：各数先按完整值算再取整，以净盈亏为准。`}`
          : base
      },
    },
    {
      id: 'trips-open',
      kind: 'time',
      text: (row) => formatDateTimeOrDash(row.openTime),
      sort: (row) => row.openTime,
    },
    {
      id: 'trips-close',
      kind: 'time',
      text: (row) => (row.status === 'open' ? t`进行中` : formatDateTimeOrDash(row.closeTime)),
      // 进行中的还没有出场时间，排在最后
      sort: (row) => row.closeTime ?? undefined,
    },
    {
      id: 'trips-entry',
      kind: 'number',
      text: (row) => formatAvgPrice(row.avgEntry, places(row.instrument).price),
      sort: (row) => row.avgEntry,
      title: () => t`全部开仓、加仓的加权均价`,
    },
    {
      id: 'trips-exit',
      kind: 'number',
      text: (row) => (row.avgExit === null ? '—' : formatAvgPrice(row.avgExit, places(row.instrument).price)),
      sort: (row) => row.avgExit ?? undefined,
      title: () => t`全部减仓、平仓的加权均价`,
    },
    {
      id: 'trips-hold',
      kind: 'number',
      text: (row) => formatDuration(row.holdMs),
      sort: (row) => row.holdMs?.toString(),
    },
    {
      id: 'trips-gross',
      kind: 'number',
      text: (row) => formatSignedMoney(row.pnl, row.pnlCurrency),
      sort: (row) => row.pnl,
      tone: (row) => toneOf(row.pnl),
      title: () => t`未扣手续费的盈亏；进行中的只含已平掉的部分`,
    },
    {
      id: 'trips-fees',
      text: (row) => feesText(row.fees),
      title: (row) =>
        row.status === 'open'
          ? t`到现在一共花的手续费 ${feesFullText(row.fees)}，其中已平部分分摊 ${feesFullText(row.closedFees)}`
          : feesFullText(row.fees),
    },
    excursionColumn('mfe'),
    excursionColumn('mae'),
    { id: 'trips-status', text: tripStatusText, tone: (row) => (row.status === 'open' ? 'muted' : undefined) },
    {
      id: 'trips-reviewed',
      text: (row) => (row.reviewed ? t`有` : '—'),
      tone: (row) => (row.reviewed ? undefined : 'muted'),
    },
    {
      id: 'trips-playbook',
      text: (row) => {
        const playbook = playbooks.find((p) => p.id === row.playbookId)
        return playbook ? playbookLabel(playbook) : ''
      },
    },
    { id: 'trips-mistakes', text: (row) => tripMistakeNames(row, tags) },
    {
      id: 'trips-account',
      text: (row) => accountName(row.accountId),
    },
  ]
}

/**
 * 三层表的列：笔那一行照原来的列；委托与成交行只填对得上的几格（买卖、数量、时间、均价 / 成交价、手续费、说明），别的留空。
 * 导出与复制拿到的也是屏幕上的字。
 */
export function tripTreeColumns(
  base: readonly DataColumn<TripRow>[],
  places: PlacesOf,
  tripOf: (tripId: string) => { instrument: string; direction: 'long' | 'short' },
): DataColumn<TripTreeRow>[] {
  const side = (value: 'buy' | 'sell') => (value === 'buy' ? t`买` : t`卖`)
  // 开仓、加仓的写进场那几格，减仓、平仓的写出场那几格（买卖方向对多空：多头买进、空头卖出是开仓）。
  // 时间口径同这一笔那一行：开仓的委托写第一笔成交的时间（进场时间），平仓的委托写最后一笔成交的时间（出场时间，回到空仓的那一笔）。
  const view = (row: Exclude<TripTreeRow, { kind: 'trip' }>) => {
    const trip = tripOf(row.tripId)
    const item =
      row.kind === 'order'
        ? {
            side: row.order.side,
            qty: row.order.qty,
            price: row.order.price,
            first: row.order.time,
            last: row.order.lastTime,
            fees: row.order.fees,
          }
        : {
            side: row.trade.side,
            qty: row.trade.qty,
            price: row.trade.price,
            first: row.trade.time,
            last: row.trade.time,
            fees: row.trade.fees,
          }
    const opening = (item.side === 'buy') === (trip.direction === 'long')
    return { ...item, opening, instrument: trip.instrument }
  }
  const childText = (row: Exclude<TripTreeRow, { kind: 'trip' }>, id: string): string => {
    const item = view(row)
    const { price, qty } = places(item.instrument)
    switch (id) {
      case 'trips-direction':
        return side(item.side)
      case 'trips-qty':
        return formatQty(item.qty, qty)
      case 'trips-open':
        return item.opening ? formatDateTimeOrDash(item.first) : ''
      case 'trips-entry':
        return item.opening ? formatAvgPrice(item.price, price) : ''
      case 'trips-close':
        return item.opening ? '' : formatDateTimeOrDash(item.last)
      case 'trips-exit':
        return item.opening ? '' : formatAvgPrice(item.price, price)
      case 'trips-fees':
        return feesText(item.fees)
      case 'trips-instrument':
        if ((row.kind === 'order' ? row.order.fills : [row.trade]).some(isLiquidation))
          return row.kind === 'order'
            ? t`强平 · ${row.order.fills.length} 笔成交`
            : t({ message: '强平', context: '成交来历' })
        return row.kind === 'order' ? t`委托 · ${row.order.fills.length} 笔成交` : t`成交`
      default:
        return ''
    }
  }
  const childTone = (row: Exclude<TripTreeRow, { kind: 'trip' }>, id: string) =>
    id === 'trips-direction' ? (view(row).side === 'buy' ? 'buy' : 'sell') : undefined
  return base.map((column) => ({
    ...column,
    text: (row) => (row.kind === 'trip' ? column.text(row.row) : childText(row, column.id)),
    sort: column.sort ? (row) => (row.kind === 'trip' ? column.sort!(row.row) : undefined) : undefined,
    tone: (row) => (row.kind === 'trip' ? column.tone?.(row.row) : childTone(row, column.id)),
    fill: column.fill ? (row) => (row.kind === 'trip' ? column.fill!(row.row) : undefined) : undefined,
    title: column.title ? (row) => (row.kind === 'trip' ? column.title!(row.row) : undefined) : undefined,
    render: column.render
      ? (row) => (row.kind === 'trip' ? column.render!(row.row) : childText(row, column.id))
      : undefined,
    csv: column.csv ? (row) => (row.kind === 'trip' ? column.csv!(row.row) : childText(row, column.id)) : undefined,
  }))
}
