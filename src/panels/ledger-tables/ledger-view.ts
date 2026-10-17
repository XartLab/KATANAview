// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market'
import type { AccountSummary, PositionRow } from '../../ledger/derive'
import type { Ledger } from '../../ledger/ledger-store'
import {
  formatAmount,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  type Places,
  type PlacesOf,
} from '../../ledger/format'
import { dec } from '../../ledger/num'
import { lastPriceOf, positionPnlAt, sumMoney, type OwnQuote, type Prices } from '../../portfolio/money'
import {
  TERMINAL_ORDER_STATES,
  type Account,
  type AccountSource,
  type Batch,
  type Fee,
  type InstrumentSpec,
  type Money,
  type Order,
  type OrderState,
  type OrderType,
  type Side,
  type Trade,
} from '../../ledger/types'

// 四张表（账户、仓位、订单、交易）的行：从台账读出来、配好显示的字。纯函数，不碰界面，台账的值怎么变成屏幕上的字都在这里。
// 列与口径的出处：ATAS X 8.0.15 Tables › Accounts / Positions / Orders / Trades，2026-10-11 实测（#232）。
// 台账给不出的数（可用、购买力、占用保证金、杠杆）手工和导入的账户一律写「—」，不猜（决策记录 0005）；
// 浮动盈亏要实时价：有行情才算，没有写「—」。

export const DASH = '—'
/** 还没了结的委托状态：挂着、部分成交。 */
const LIVE_ORDER_STATES: readonly OrderState[] = ['working', 'partial']
const MASK = '••••'
/** 表最多读多少行（台账 query 的上限）；超过时留下最新的，表下面写明。 */
export const TABLE_LIMIT = 10_000

// ---- 数字的写法在 ledger/format.ts（#336）：价格、数量、金额各面板共用一套 ----

export const sign = (value: string): 'up' | 'down' | undefined => {
  const parsed = dec(value)
  return parsed.gt(0) ? 'up' : parsed.lt(0) ? 'down' : undefined
}

/** 一串金额写成「12.50 USDT；0.001 BTC」（按各自币种的位数）。 */
export const formatMoneyList = (list: readonly Money[]): string =>
  list.map((money) => `${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`).join('；')

// ---- 时间 ----

const pad = (value: number) => String(value).padStart(2, '0')
/** 本地时间 年-月-日 时:分:秒（交易跨天，只写时分秒不够）。 */
export function formatDateTime(time: number): string {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

// ---- 名字 ----

export const SOURCE_NAMES: Record<AccountSource, string> = {
  manual: '手工',
  import: '导入',
  sim: '模拟',
  replay: '回放',
  live: '实盘',
}
export const SIDE_NAMES: Record<Side, string> = { buy: '买入', sell: '卖出' }
export const ORDER_TYPE_NAMES: Record<OrderType, string> = {
  market: '市价',
  limit: '限价',
  stop: '止损',
  stop_limit: '止损限价',
}
export const ORDER_STATE_NAMES: Record<OrderState, string> = {
  working: '挂单',
  partial: '部分成交',
  filled: '已成交',
  canceled: '已撤',
  rejected: '已拒绝',
  expired: '已过期',
}

/** 品种显示成代码（BTCUSDT.P），完整的 代码@数据源 放在悬停里。 */
export const instrumentCode = (ref: string): string => parseSymbolRef(ref).code

// ---- 读台账 ----

const read = <T>(ledger: Ledger, request: Parameters<Ledger['query']>[0]): T[] => ledger.query(request) as T[]

export const readAccounts = (ledger: Ledger): Account[] => read<Account>(ledger, { kind: 'accounts' })
export const readSpecs = (ledger: Ledger): Map<string, InstrumentSpec> =>
  new Map(read<InstrumentSpec>(ledger, { kind: 'instruments' }).map((spec) => [spec.ref, spec]))
export const readPositions = (ledger: Ledger): PositionRow[] => read<PositionRow>(ledger, { kind: 'positions' })
export const readSummaries = (ledger: Ledger): Map<string, AccountSummary> =>
  new Map(read<AccountSummary>(ledger, { kind: 'summary' }).map((summary) => [summary.accountId, summary]))
export const readTrades = (ledger: Ledger): Trade[] =>
  read<Trade>(ledger, { kind: 'trades', order: 'desc', limit: TABLE_LIMIT })
export const readOrders = (ledger: Ledger): Order[] =>
  read<Order>(ledger, { kind: 'orders', order: 'desc', limit: TABLE_LIMIT })
/** 还在场上的委托（挂单、部分成交），已生效批次里的；不设上限：在途要全。 */
export const readLiveOrders = (ledger: Ledger): Order[] =>
  (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => LIVE_ORDER_STATES.includes(order.state))

export type PendingBatch = { batch: Batch; account: string; trades: Trade[]; orders: Order[] }
/** 待确认的批次（Agent 补录的）：带上它名下的成交与委托，对话框里逐批看。 */
export function readPending(ledger: Ledger): PendingBatch[] {
  const names = new Map(readAccounts(ledger).map((account) => [account.id, account.name]))
  const batches = read<Batch>(ledger, { kind: 'batches' }).filter((batch) => batch.state === 'pending')
  if (batches.length === 0) return []
  const trades = read<Trade>(ledger, { kind: 'trades', pending: true, order: 'desc', limit: TABLE_LIMIT })
  const orders = read<Order>(ledger, { kind: 'orders', pending: true, order: 'desc', limit: TABLE_LIMIT })
  return batches.map((batch) => ({
    batch,
    account: names.get(batch.accountId) ?? batch.accountId,
    trades: trades.filter((trade) => trade.batchId === batch.id),
    orders: orders.filter((order) => order.batchId === batch.id),
  }))
}

// ---- 浮动盈亏 ----

const inCurrency = (list: readonly Money[], currency: string): string =>
  list.find((money) => money.currency === currency)?.amount ?? '0'
const others = (list: readonly Money[], currency: string): Money[] =>
  list.filter((money) => money.currency !== currency)

// ---- 账户表 ----

export type LedgerState = 'loading' | 'ready' | 'unsaved' | 'unavailable' | 'locked'

export type AccountRow = {
  id: string
  name: string
  source: AccountSource
  archived: boolean
  currency: string
  led: 'off' | 'ok' | 'warn' | 'danger'
  ledLabel: string
  balance: string
  closedPnl: string
  /** null：有仓位没有行情，算不出。 */
  openPnl: string | null
  fees: string
  /** 其他币种的已平盈亏、手续费、浮动盈亏，悬停里写。 */
  otherCurrencies: string
  /** 有几个仓位没有行情。 */
  missingPrices: number
  privacy: boolean
}

const LED: Record<LedgerState, { led: AccountRow['led']; label: string }> = {
  loading: { led: 'off', label: '台账还在加载' },
  ready: { led: 'ok', label: '记在本机' },
  unsaved: { led: 'warn', label: '没存下：改动只在本次会话里有' },
  unavailable: { led: 'warn', label: '浏览器不让存：只在本次会话里有' },
  locked: { led: 'danger', label: '台账是旧格式，只读' },
}

export function accountRows(input: {
  accounts: readonly Account[]
  summaries: ReadonlyMap<string, AccountSummary>
  positions: readonly PositionRow[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  /** 账户自己的行情：回放账户只能用回放到的价，不用实时价（#336）。 */
  ownQuote?: OwnQuote
  state: LedgerState
  privacy: boolean
}): AccountRow[] {
  return input.accounts.map((account) => {
    const summary = input.summaries.get(account.id)
    const mine = input.positions.filter((position) => position.accountId === account.id && position.lots.length > 0)
    const open: Money[] = []
    let missing = 0
    for (const position of mine) {
      const last = lastPriceOf(input.prices, input.ownQuote, account.id, position.instrument)
      const pnl = positionPnlAt(position, input.specs.get(position.instrument), last)
      if (pnl) open.push(pnl)
      else missing += 1
    }
    const openTotals = sumMoney(open)
    const closed = summary?.closedPnl ?? []
    const fees = summary?.fees ?? []
    const extra = [
      ...others(closed, account.currency).map(
        (money) => `已平盈亏 ${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`,
      ),
      ...others(openTotals, account.currency).map(
        (money) => `浮动盈亏 ${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`,
      ),
      // 手续费不按币种位数截（小额的会写成 0.00）
      ...others(fees, account.currency).map((money) => `手续费 ${formatAmount(money.amount)} ${money.currency}`),
    ]
    const state = account.archivedAt !== null ? { led: 'off' as const, label: '已归档' } : LED[input.state]
    return {
      id: account.id,
      name: account.name,
      source: account.source,
      archived: account.archivedAt !== null,
      currency: account.currency,
      led: state.led,
      ledLabel: `${SOURCE_NAMES[account.source]}账户：${state.label}`,
      balance: summary?.balance ?? '0',
      closedPnl: inCurrency(closed, account.currency),
      openPnl: missing > 0 ? null : inCurrency(openTotals, account.currency),
      fees: inCurrency(fees, account.currency),
      otherCurrencies: extra.join('；'),
      missingPrices: missing,
      privacy: input.privacy,
    }
  })
}

/** 账户表的一格：隐私模式遮住金额；台账给不出的写「—」。 */
export function accountCell(
  row: AccountRow,
  column: 'balance' | 'available' | 'power' | 'margin' | 'leverage' | 'closedPnl' | 'openPnl' | 'fees',
): string {
  if (column === 'available' || column === 'power' || column === 'margin' || column === 'leverage') return DASH
  const value =
    column === 'balance'
      ? row.balance
      : column === 'closedPnl'
        ? row.closedPnl
        : column === 'fees'
          ? row.fees
          : row.openPnl
  if (value === null) return DASH
  if (row.privacy) return MASK
  // 余额、盈亏按账户币种的位数写；手续费不截位（小额的会写成 0.00）
  return column === 'fees' ? formatAmount(value) : formatMoneyAmount(value, row.currency)
}

export const NO_BROKER_DATA = '手工和导入的账户没有这项数据：台账只记已经发生的成交，算不出，不猜（决策记录 0005）'

// ---- 订单表 ----

export type OrderTableRow = {
  id: string
  account: string
  instrument: string
  state: OrderState
  ended: boolean
  side: Side
  type: OrderType
  time: number
  price: string | null
  stopPrice: string | null
  qty: string
  filledQty: string
  comment: string
  /** 价格、数量写几位小数（品种精度、数量步长）；不知道是 null。 */
  places: Places
}

export function orderRows(orders: readonly Order[], accounts: readonly Account[], placesOf: PlacesOf): OrderTableRow[] {
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  return orders.map((order) => ({
    id: order.id,
    account: names.get(order.accountId) ?? order.accountId,
    instrument: order.instrument,
    state: order.state,
    ended: TERMINAL_ORDER_STATES.includes(order.state),
    side: order.side,
    type: order.type,
    time: order.createdAt,
    price: order.price,
    stopPrice: order.stopPrice,
    qty: order.qty,
    filledQty: order.filledQty,
    comment: order.comment,
    places: placesOf(order.instrument),
  }))
}

/** 「3262.8 / —」：限价 / 触发价（ATAS 没有的那一项写 0，我们写「—」，不拿 0 冒充价格）。 */
export const orderPriceText = (row: OrderTableRow): string =>
  `${row.price === null ? DASH : formatPrice(row.price, row.places.price)} / ${row.stopPrice === null ? DASH : formatPrice(row.stopPrice, row.places.price)}`

/** 数量：部分成交时写「已成交 / 总量」。 */
export const orderQtyText = (row: OrderTableRow): string =>
  row.state === 'partial'
    ? `${formatQty(row.filledQty, row.places.qty)} / ${formatQty(row.qty, row.places.qty)}`
    : formatQty(row.qty, row.places.qty)

// ---- 交易表 ----

export type TradeTableRow = {
  id: string
  execId: string | null
  orderId: string | null
  account: string
  instrument: string
  side: Side
  qty: string
  price: string
  time: number
  fees: Fee[]
  note: string
  /** 价格、数量写几位小数（品种精度、数量步长）；不知道是 null。 */
  places: Places
}

export function tradeRows(trades: readonly Trade[], accounts: readonly Account[], placesOf: PlacesOf): TradeTableRow[] {
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  return trades.map((trade) => ({
    id: trade.id,
    execId: trade.execId,
    orderId: trade.orderId,
    account: names.get(trade.accountId) ?? trade.accountId,
    instrument: trade.instrument,
    side: trade.side,
    qty: trade.qty,
    price: trade.price,
    time: trade.time,
    fees: trade.fees,
    note: trade.note,
    places: placesOf(trade.instrument),
  }))
}

/** 手续费：不按币种位数截（小额的会写成 0.00），最多 8 位。 */
export const feeText = (fees: readonly Fee[]): string =>
  fees.length === 0 ? DASH : fees.map((fee) => `${formatAmount(fee.amount)} ${fee.currency}`).join('；')

/** 右键菜单底部的灰字：Id 与 Exec id（ATAS 的 Trades 右键底部）。 */
export const tradeInfo = (row: TradeTableRow): string => `Id ${row.id} · Exec id ${row.execId ?? DASH}`
