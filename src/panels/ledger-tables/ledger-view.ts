// SPDX-License-Identifier: AGPL-3.0-only
import { earliest } from './position-risk'
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { connectionAccountName } from '../../connections/connect/account-names'
import { translateMessage } from '../../i18n/translate-message'
import { UNKNOWN_OWNER, intentOwner, orderOwner, ownersByOrder, readIntentStrategies, type Owner } from './attribution'
import {
  isSliceChild,
  type AccountSummary,
  type PositionRow,
  type Ledger,
  formatAmount,
  formatFeeAmount,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  type Places,
  type PlacesOf,
  dec,
  lastPriceOf,
  valuePosition,
  rowsByBook,
  sumMoney,
  type OwnQuote,
  type ValuationOf,
  type Prices,
  TERMINAL_ORDER_STATES,
  bracketEntryOf,
  exitLegOf,
  type ExitLegName,
  type TriggerPxType,
  type Account,
  type AccountSource,
  type Batch,
  type Fee,
  type FeeKind,
  type TradePricing,
  D,
  type InstrumentSpec,
  type Intent,
  type Money,
  type Order,
  LIVE_ORDER_STATES,
  type OrderState,
  type OrderType,
  type Side,
  type Trade,
  type VenueBalances,
  type BitSnapshot,
} from '@katanaview/ledger'

// 四张表（账户、仓位、订单、交易）的行：从台账读出来、配好显示的字。纯函数，不碰界面，台账的值怎么变成屏幕上的字都在这里。
// 列与口径的出处：ATAS X 8.0.15 Tables › Accounts / Positions / Orders / Trades，2026-10-11 实测（#232）。
// 台账给不出的数（可用、购买力、占用保证金、杠杆）手工和导入的账户一律写「—」，不猜（决策记录 0005）；
// 浮动盈亏要实时价：有行情才算，没有写「—」。

export const DASH = '—'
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
  list.map((money) => `${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`).join(t`；`)

// ---- 名字（消息描述符：静态表是模块级的，显示处用 i18n._ 翻） ----

export const SOURCE_NAMES: Record<AccountSource, MessageDescriptor> = {
  manual: msg`手工`,
  import: msg({ message: '导入', context: 'source' }),
  sim: msg`模拟`,
  replay: msg`回放`,
  live: msg`实盘`,
  paper: msg({ message: '模拟', context: 'paper' }),
}
/** 确认框和下单条上写的账户：「实盘 · 主账户」。 */
export const accountText = (account: Pick<Account, 'source' | 'name'>) =>
  `${i18n._(SOURCE_NAMES[account.source])} · ${account.name}`
export const SIDE_NAMES: Record<Side, MessageDescriptor> = { buy: msg`买入`, sell: msg`卖出` }
/** 本机模拟盘强平掉的那一张、那一笔，各处都写它，不写成普通的买卖。 */
const LIQUIDATION_SIDE_NAMES: Record<Side, MessageDescriptor> = { buy: msg`强平买入`, sell: msg`强平卖出` }
export const isLiquidation = (row: Pick<Trade, 'pricing'>): boolean => row.pricing?.basis === 'liquidation'
/** 一笔成交的方向：买入 / 卖出，强平的写「强平卖出」。 */
export const tradeSideText = (row: Pick<Trade, 'side' | 'pricing'>): string =>
  i18n._((isLiquidation(row) ? LIQUIDATION_SIDE_NAMES : SIDE_NAMES)[row.side])
/** 一张委托的方向和类型：「买入限价」，强平的写「强平卖出」。 */
/** 仓位的止盈止损单写「卖出止盈」，不写「卖出限价」：跟自己挂的限价单要分得开。 */
const EXIT_KIND_NAMES: Record<ExitLegName, MessageDescriptor> = { takeProfit: msg`止盈`, stopLoss: msg`止损` }
export const orderKindText = (
  order: Pick<Order, 'side' | 'type' | 'slice'> & { liquidation?: unknown; exit?: { leg: ExitLegName } | null },
): string =>
  order.liquidation
    ? i18n._(LIQUIDATION_SIDE_NAMES[order.side])
    : `${i18n._(SIDE_NAMES[order.side])}${i18n._(order.slice ? SLICE_NAMES[order.slice.method.kind] : order.exit ? EXIT_KIND_NAMES[order.exit.leg] : ORDER_TYPE_NAMES[order.type])}`
const SLICE_NAMES: Record<NonNullable<Order['slice']>['method']['kind'], MessageDescriptor> = {
  twap: msg`时间加权均价`,
  smart_iceberg: msg`智能冰山`,
  chase: msg`追单`,
  pullback: msg`回撤单`,
  close_chase: msg`追单平仓`,
}
export function executionMethodLabel(method: string) {
  if (method === 'split') return t`父子单 · 算法未报`
  return Object.hasOwn(SLICE_NAMES, method) ? i18n._(SLICE_NAMES[method as keyof typeof SLICE_NAMES]) : t`未报算法`
}
export const ORDER_TYPE_NAMES: Record<OrderType, MessageDescriptor> = {
  market: msg`市价`,
  limit: msg`限价`,
  stop: msg`止损`,
  stop_limit: msg`止损限价`,
}
export const ORDER_STATE_NAMES: Record<OrderState, MessageDescriptor> = {
  working: msg`挂单`,
  partial: msg`部分成交`,
  filled: msg`已成交`,
  canceled: msg`已撤`,
  rejected: msg`已拒绝`,
  expired: msg`已过期`,
}

/** 品种显示成代码（BTCUSDT.P），完整的品种 id（代码.场所）放在悬停里。 */
export const instrumentCode = (ref: string): string => parseSymbolRef(ref).code

// ---- 读台账 ----

const read = <T>(ledger: Ledger, request: Parameters<Ledger['query']>[0]): T[] => ledger.query(request) as T[]

/**
 * 账户的显示名：交易所账户对得上连接的就叫连接的名字（account-names.ts，#1670），别的照台账里的。
 * 所有读账户的表格与对话框都经它，所以持仓、订单、成交、账户表叫法一致；读它的组件要订阅 useAccountNamesVersion（useLedgerRead 已经订了）。
 */
export const readAccounts = (ledger: Ledger): Account[] =>
  read<Account>(ledger, { kind: 'accounts' }).map((account) => {
    const name = account.external ? connectionAccountName(account.external.ref) : undefined
    return name === undefined || name === account.name ? account : { ...account, name }
  })
export const readSpecs = (ledger: Ledger): Map<string, InstrumentSpec> =>
  new Map(read<InstrumentSpec>(ledger, { kind: 'instruments' }).map((spec) => [spec.ref, spec]))
/** 持仓行；OKX 的永续一份（全仓 / 逐仓）一行，抵成零也列。 */
export const readPositions = (ledger: Ledger): PositionRow[] =>
  rowsByBook(read<Account>(ledger, { kind: 'accounts' }), read<PositionRow>(ledger, { kind: 'positions' }))
export const readSummaries = (ledger: Ledger): Map<string, AccountSummary> =>
  new Map(read<AccountSummary>(ledger, { kind: 'summary' }).map((summary) => [summary.accountId, summary]))
export const readTrades = (ledger: Ledger): Trade[] =>
  read<Trade>(ledger, { kind: 'trades', order: 'desc', limit: TABLE_LIMIT })
/**
 * 网关拒掉的意图（订单表里写成「已拒绝」的行，#1992）：先筛被拒的、再取最新的 TABLE_LIMIT 条。
 * 放行的意图（人工单、策略单都记）量大，不能先截断再筛，否则被拒的行会被挤出表。
 */
export const allRejectedIntents = (ledger: Ledger): Intent[] =>
  (ledger.queryAll({ kind: 'intents' }) as Intent[])
    .filter((intent) => intent.verdict === 'rejected')
    .sort((a, b) => b.time - a.time)
export const readRejectedIntents = (ledger: Ledger): Intent[] => allRejectedIntents(ledger).slice(0, TABLE_LIMIT)
export const readOrders = (ledger: Ledger): Order[] =>
  read<Order>(ledger, { kind: 'orders', order: 'desc', limit: TABLE_LIMIT })
/** 成交表要的「这笔成交的委托是谁下的」：最近 TABLE_LIMIT 张委托，按委托号查。 */
export const readOrderOwners = (ledger: Ledger): Map<string, Owner> =>
  ownersByOrder(readOrders(ledger), readIntentStrategies(ledger))
/** 挂卖占用还需要已结束的父单和已卖出部分仓位的历史腿。 */
export const readReservationOrders = (ledger: Ledger): Order[] =>
  (ledger.queryAll({ kind: 'orders' }) as Order[]).filter((order) => !isSliceChild(order))
/** 还在场上的委托（挂单、部分成交），已生效批次里的；不设上限：在途要全。 */
export const readLiveOrders = (ledger: Ledger): Order[] =>
  (ledger.queryAll({ kind: 'orders', states: LIVE_ORDER_STATES }) as Order[]).filter((order) => !isSliceChild(order))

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
  /** 交易所账户的账户通道断开：数据可能过期（#1459）。 */
  stale: boolean
  /** 与交易所不符的品种数（最近一次对账）。 */
  mismatches: number
  /** 交易所账户是双向持仓模式：这一版不对账，账户面板写一行说明（#1459）。 */
  hedge: boolean
  /** 账户的来源与台账状态（描述符）：标签在显示时（ledLabelText）按当前语言翻，切语言会重画。 */
  ledSource: MessageDescriptor
  ledState: MessageDescriptor
  /** 手工、导入、回放账户是台账按成交算的现金；交易所账户没有这样算出来的现金（会是假的 0.00），取交易所报的账户币种的现金（cash），没报过是 null（#1689）。 */
  balance: string | null
  /** 交易所最近报来的余额与权益（#1660）；不是交易所账户、还没报过是 null。 */
  venueBalances: VenueBalances | null
  bit?: Pick<BitSnapshot, 'at' | 'equityUsd' | 'available'>
  closedPnl: string | null
  /** null：有仓位没有行情，算不出。 */
  openPnl: string | null
  /** 浮动盈亏的价停在哪一刻；还在走是 null。 */
  stoppedAt: number | null
  fees: string | null
  /** 已平净盈亏：账户币种的已平盈亏减手续费（机器人的单多，手续费常常吃掉毛利，单列一格看得见）。 */
  netPnl: string | null
  /** 其他币种的已平盈亏、手续费、浮动盈亏，悬停里写。 */
  otherCurrencies: string
  /** 有几个仓位没有行情。 */
  missingPrices: number
  privacy: boolean
}

const LED: Record<LedgerState, { led: AccountRow['led']; label: MessageDescriptor }> = {
  loading: { led: 'off', label: msg`台账还在加载` },
  ready: { led: 'ok', label: msg`记在本机` },
  unsaved: { led: 'warn', label: msg`没存下：改动只在本次会话里有` },
  unavailable: { led: 'warn', label: msg`浏览器不让存：只在本次会话里有` },
  locked: { led: 'danger', label: msg`台账是旧格式，只读` },
}

export function accountRows(input: {
  accounts: readonly Account[]
  summaries: ReadonlyMap<string, AccountSummary>
  positions: readonly PositionRow[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  /** 账户自己的行情：回放账户只能用回放到的价，不用实时价（#336）。 */
  ownQuote?: OwnQuote
  /** 服务算好的浮动盈亏（snapshot-valuation.ts）。 */
  valuation?: ValuationOf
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
      const known = input.valuation?.(account.id, position.instrument)
      const pnl = valuePosition(position, input.specs.get(position.instrument), known, last).unrealized
      if (pnl) open.push(pnl)
      else missing += 1
    }
    const openTotals = sumMoney(open)
    const closed = summary?.closedPnl ?? []
    const fees = summary?.fees ?? []
    const extra = [
      ...others(closed, account.currency).map(
        (money) => t`已平盈亏 ${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`,
      ),
      ...others(openTotals, account.currency).map(
        (money) => t`浮动盈亏 ${formatMoneyAmount(money.amount, money.currency)} ${money.currency}`,
      ),
      // 手续费不按币种位数截（小额的会写成 0.00）
      ...others(fees, account.currency).map((money) => t`手续费 ${formatAmount(money.amount)} ${money.currency}`),
    ]
    const bit = account.venue?.bit
    const isBit = !!bit || account.external?.provider === 'bit'
    const stale = account.venue?.link === 'disconnected'
    const state =
      account.archivedAt !== null
        ? { led: 'off' as const, label: msg`已归档` }
        : stale
          ? { led: 'warn' as const, label: msg`数据可能过期：账户通道断开了，这是断开前的记录` }
          : LED[input.state]
    return {
      id: account.id,
      name: account.name,
      source: account.source,
      archived: account.archivedAt !== null,
      currency: account.currency,
      led: state.led,
      stale,
      mismatches: account.venue?.mismatch.length ?? 0,
      hedge: account.venue?.hedge === true,
      ledSource: SOURCE_NAMES[account.source],
      ledState: state.label,
      // 交易所账户：账户币种的现金（不含浮动盈亏）；没报过、旧库里没有 cash 的是 null。
      ...(bit ? { bit: { at: bit.at, available: bit.available, equityUsd: bit.equityUsd ?? null } } : {}),
      balance: isBit
        ? (bit?.cash ?? null)
        : account.venue
          ? (account.venue.balances?.items.find((item) => item.ccy === account.currency)?.cash ?? null)
          : (summary?.balance ?? '0'),
      venueBalances: account.venue?.balances ?? null,
      closedPnl: isBit ? null : inCurrency(closed, account.currency),
      stoppedAt: earliest(mine.map((row) => input.valuation?.(account.id, row.instrument)?.priceStoppedAt ?? null)),
      openPnl: isBit || missing > 0 ? null : inCurrency(openTotals, account.currency),
      fees: isBit ? null : inCurrency(fees, account.currency),
      netPnl: isBit
        ? null
        : dec(inCurrency(closed, account.currency))
            .minus(dec(inCurrency(fees, account.currency)))
            .toFixed(),
      otherCurrencies: isBit ? '' : extra.join(t`；`),
      missingPrices: missing,
      privacy: input.privacy,
    }
  })
}

/** 账户的台账标签（来源 + 状态）：显示时按当前语言翻。 */
export const ledLabelText = (row: Pick<AccountRow, 'ledSource' | 'ledState'>) =>
  t`${i18n._(row.ledSource)}账户：${i18n._(row.ledState)}`

/** 交易所账户各币种的余额，写成「USDT 10,000.00 · BTC 0.5」；没有的是 null。 */
const holdingsText = (balances: VenueBalances | null): string | null =>
  balances && balances.items.length > 0
    ? balances.items.map((item) => `${item.ccy} ${formatMoneyAmount(item.equity, item.ccy)}`).join(' · ')
    : null

/** 交易所账户各币种的可用与冻结，悬停里写；没有的是 undefined。 */
export const holdingsTitle = (row: AccountRow): string | undefined =>
  row.venueBalances && row.venueBalances.items.length > 0
    ? row.venueBalances.items
        .map(
          (item) =>
            t`${item.ccy}：权益 ${formatMoneyAmount(item.equity, item.ccy)}，可用 ${formatMoneyAmount(item.available, item.ccy)}，冻结 ${formatMoneyAmount(item.frozen, item.ccy)}`,
        )
        .join('\n')
    : undefined

/** 账户表的一格：隐私模式遮住金额；台账给不出的写「—」。 */
export function accountCell(
  row: AccountRow,
  column:
    | 'balance'
    | 'equity'
    | 'holdings'
    | 'available'
    | 'power'
    | 'margin'
    | 'leverage'
    | 'closedPnl'
    | 'openPnl'
    | 'fees'
    | 'netPnl',
): string {
  // 权益、各币种余额、可用：只有交易所账户报来过才有（#1660）；别的账户台账算不出，写「—」，不猜
  if (column === 'equity' || column === 'holdings' || column === 'available') {
    const balances = row.venueBalances
    const raw = row.bit
      ? column === 'equity'
        ? row.bit.equityUsd
        : column === 'available'
          ? row.bit.available
          : null
      : column === 'equity'
        ? balances?.equityUsd
        : column === 'holdings'
          ? holdingsText(balances)
          : balances?.items.find((item) => item.ccy === row.currency)?.available
    if (raw === null || raw === undefined) return DASH
    if (row.privacy) return MASK
    if (column === 'holdings') return raw
    return column === 'equity' ? formatMoneyAmount(raw, 'USD') : formatMoneyAmount(raw, row.currency)
  }
  if (column === 'power' || column === 'margin' || column === 'leverage') return DASH
  const value =
    column === 'balance'
      ? row.balance
      : column === 'closedPnl'
        ? row.closedPnl
        : column === 'fees'
          ? row.fees
          : column === 'netPnl'
            ? row.netPnl
            : row.openPnl
  if (value === null) return DASH
  if (row.privacy) return MASK
  // 余额、盈亏按账户币种的位数写；手续费也按币种位数，只有截出来是 0.00 的小额才写全位（不把手续费写成 0）
  if (column !== 'fees') return formatMoneyAmount(value, row.currency)
  const short = formatMoneyAmount(value, row.currency)
  return /[1-9]/.test(short) || dec(value).isZero() ? short : formatAmount(value)
}

export const NO_BROKER_DATA = msg({
  message: '手工和导入的账户没有这项数据：台账只记已经发生的成交，算不出，不猜（决策记录 0005）',
  context: 'tooltip',
})

// ---- 订单表 ----

export type OrderTableRow = {
  slice?: Order['slice']
  /** 算法单拆出来的子单：只能停父单。 */
  sliceChild: boolean
  id: string
  accountId: string
  account: string
  accountSource: AccountSource
  /** 交易所账户的账户通道断开：数据可能过期（#1459）。 */
  stale: boolean
  instrument: string
  state: OrderState
  ended: boolean
  /** 发出后没收到交易所的回话、还没核实（#407）；由订单表按执行客户端的状态填，orderRows 先给 false。 */
  unverified: boolean
  /** 模拟盘的撮合行情断着，恢复以前不会成交；填法同 unverified。 */
  stalled: boolean
  side: Side
  type: OrderType
  /** 仓位的止盈止损单是哪一边；普通单是 null。 */
  exit?: { leg: ExitLegName } | null
  time: number
  price: string | null
  stopPrice: string | null
  /** 触发价看哪种价：止损（触发价）单、止盈止损腿才有，别的单是 null；台账没记的腿是最新价。 */
  triggerPxType: TriggerPxType | null
  /** 本机模拟盘强平的单；不是就没有这一项。 */
  liquidation?: true
  qty: string
  filledQty: string
  /** 成交均价：没成交是 null（市价单的价格列是「— / —」，机器人下的单看成交价要看这一格）。 */
  avgPrice: string | null
  comment: string
  /** 谁决定下的这张单（台账的 by）；交易所里别处下的（QMT 客户端、QMT 内策略）是 external，备注里是对方的策略名。 */
  by: Order['by']
  /** 谁下的：策略实例（名字）、手动、助手、外部；订单表的「策略」列与筛选条用它。 */
  owner: Owner
  /** 网关拦下、没有委托的单（#1992）：行的 id 是 `intent:<意图号>`，状态写已拒绝，只能追踪不能撤。 */
  intentId: string | null
  /** 有子单的父单（算法单、括号单的入场单）与它是第几层：订单表给父单一个「N 个子单」的记号。 */
  childCount: number
  /** 价格、数量写几位小数（品种精度、数量步长）；不知道是 null。 */
  places: Places
}

/** 网关拒掉的意图在订单表里是一行「已拒绝」，点「追踪」看规则与原话。 */
export function rejectedIntentRows(
  intents: readonly Intent[],
  accounts: readonly Account[],
  placesOf: PlacesOf,
): OrderTableRow[] {
  const byId = new Map(accounts.map((account) => [account.id, account]))
  return intents
    .filter((intent) => intent.verdict === 'rejected' && intent.deletedAt === null)
    .map((intent) => {
      const account = byId.get(intent.accountId)
      return {
        id: `intent:${intent.id}`,
        accountId: intent.accountId,
        account: account?.name ?? intent.accountId,
        accountSource: account?.source ?? 'manual',
        stale: false,
        instrument: intent.instrument,
        state: 'rejected' as const,
        ended: true,
        unverified: false,
        stalled: false,
        sliceChild: false,
        side: intent.request.side,
        type: intent.request.type,
        time: intent.time,
        price: intent.request.price,
        stopPrice: intent.request.stopPrice,
        triggerPxType: null,
        qty: intent.request.qty,
        filledQty: '0',
        avgPrice: null,
        comment: intent.reason ? translateMessage(intent.reason) : '',
        by: intent.by,
        owner: intentOwner(intent),
        intentId: intent.id,
        childCount: 0,
        places: placesOf(intent.instrument),
      }
    })
}

export function orderRows(
  orders: readonly Order[],
  accounts: readonly Account[],
  placesOf: PlacesOf,
  intentStrategy: ReadonlyMap<string, string | null> = new Map(),
): OrderTableRow[] {
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const kids = new Map<string, number>()
  for (const order of orders) if (order.parentId) kids.set(order.parentId, (kids.get(order.parentId) ?? 0) + 1)
  return orders.map((order) => ({
    slice: order.slice,
    sliceChild: isSliceChild(order),
    id: order.id,
    accountId: order.accountId,
    account: names.get(order.accountId) ?? order.accountId,
    accountSource: byId.get(order.accountId)?.source ?? 'manual',
    stale: byId.get(order.accountId)?.venue?.link === 'disconnected',
    instrument: order.instrument,
    state: order.state,
    ended: TERMINAL_ORDER_STATES.includes(order.state),
    unverified: false,
    stalled: false,
    side: order.side,
    type: order.type,
    exit: exitLegOf(order),
    time: order.createdAt,
    price: order.price,
    stopPrice: order.stopPrice,
    triggerPxType:
      order.stopPrice !== null || exitLegOf(order) !== null || bracketEntryOf(order) !== null
        ? (order.triggerPxType ?? 'last')
        : null,
    qty: order.qty,
    filledQty: order.filledQty,
    avgPrice: order.avgPrice,
    comment: order.comment,
    ...(order.liquidation ? { liquidation: true as const } : {}),
    by: order.by ?? null,
    owner: orderOwner(order, intentStrategy),
    intentId: null,
    childCount: kids.get(order.id) ?? 0,
    places: placesOf(order.instrument),
  }))
}

/** 「3262.8 / —」：限价 / 触发价（ATAS 没有的那一项写 0，我们写「—」，不拿 0 冒充价格）；市价单两项都没有，只写一个「—」。 */
export const orderPriceText = (row: OrderTableRow): string =>
  row.price === null && row.stopPrice === null
    ? DASH
    : `${row.price === null ? DASH : formatPrice(row.price, row.places.price)} / ${row.stopPrice === null ? DASH : formatPrice(row.stopPrice, row.places.price)}`

/** 数量：部分成交时写「已成交 / 总量」。 */
export const orderQtyText = (row: OrderTableRow): string =>
  row.state === 'partial' || row.slice
    ? `${formatQty(row.filledQty, row.places.qty)} / ${formatQty(row.qty, row.places.qty)}`
    : formatQty(row.qty, row.places.qty)

// ---- 交易表 ----

export type TradeTableRow = {
  id: string
  execId: string | null
  orderId: string | null
  /** 账户的内部编号：合并、删除都认它，不认显示名（两个账户可以同名）。 */
  accountId: string
  account: string
  /** 账户的来源：成交表每行写账户牌（实盘 / 模拟 / 回放）。 */
  accountSource: AccountSource
  /** 交易所账户的账户通道断开：数据可能过期（#1459）。 */
  stale: boolean
  instrument: string
  side: Side
  qty: string
  price: string
  time: number
  fees: Fee[]
  note: string
  /** 成交的来源（台账里的 origin：ui、agent、import、适配器来源等）。 */
  origin: string
  /** 这笔成交的委托是谁下的；没有委托或委托不在表的读取范围里是不可知。 */
  owner: Owner
  /** 价格、数量写几位小数（品种精度、数量步长）；不知道是 null。 */
  places: Places
  /** 成交价的来历（模拟盘写，#3044）：按哪个价成交、滑点前的价、比例滑点；别的来源没有。 */
  pricing?: TradePricing | null
}

export function tradeRows(
  trades: readonly Trade[],
  accounts: readonly Account[],
  placesOf: PlacesOf,
  owners: ReadonlyMap<string, Owner> = new Map(),
): TradeTableRow[] {
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  const byId = new Map(accounts.map((account) => [account.id, account]))
  return trades.map((trade) => ({
    id: trade.id,
    execId: trade.execId,
    orderId: trade.orderId,
    accountId: trade.accountId,
    account: names.get(trade.accountId) ?? trade.accountId,
    accountSource: byId.get(trade.accountId)?.source ?? 'manual',
    stale: byId.get(trade.accountId)?.venue?.link === 'disconnected',
    instrument: trade.instrument,
    side: trade.side,
    qty: trade.qty,
    price: trade.price,
    time: trade.time,
    fees: trade.fees,
    note: trade.note,
    origin: trade.origin,
    owner: (trade.orderId ? owners.get(trade.orderId) : undefined) ?? UNKNOWN_OWNER,
    places: placesOf(trade.instrument),
    pricing: trade.pricing ?? null,
  }))
}

/** 手续费：2 位小数，小于 0.01 的给 4 位有效数字（formatFeeAmount）；完整值在悬停里（费用逐项 feeItemsText，那里不取整）。 */
export const feeText = (fees: readonly Fee[]): string =>
  fees.length === 0 ? DASH : fees.map((fee) => `${formatFeeAmount(fee.amount)} ${fee.currency}`).join(t`；`)

export const FEE_KIND_NAMES: Record<FeeKind, MessageDescriptor> = {
  commission: msg`佣金`,
  tax: msg`印花税`,
  exchange: msg`过户费`,
  liquidation: msg`强平费`,
  other: msg`其他`,
}

/** 费用逐项（#3044）：「佣金 5 CNY · 印花税 5.31 CNY · 过户费 0.11 CNY」，悬停在手续费格上看。 */
export const feeItemsText = (fees: readonly Fee[]): string =>
  fees.length === 0
    ? DASH
    : fees
        .map(
          (fee) => `${i18n._(FEE_KIND_NAMES[fee.kind])} ${formatMoneyAmount(fee.amount, fee.currency)} ${fee.currency}`,
        )
        .join(' · ')

/** 费用合计（按币种，金额按币种的小数位）：「31.03 CNY」；台账记的是不舍入的值，表里只舍到分。 */
export const feeTotalText = (fees: readonly Fee[]): string => {
  if (fees.length === 0) return DASH
  const sums = new Map<string, InstanceType<typeof D>>()
  for (const fee of fees) sums.set(fee.currency, (sums.get(fee.currency) ?? new D(0)).plus(fee.amount))
  return [...sums].map(([currency, sum]) => `${formatFeeAmount(sum.toFixed())} ${currency}`).join(t`；`)
}

const BASIS_NAMES: Record<TradePricing['basis'], MessageDescriptor> = {
  open_auction: msg`开盘集合竞价价`,
  close_auction: msg`收盘集合竞价价`,
  last: msg`最新价`,
  limit: msg`限价或更好`,
  liquidation: msg({ message: '强平', context: '成交来历' }),
}

/** 成交价按哪个价来的，短写（「开盘集合竞价 · 滑点 5 bp」）；没有来历是「—」。 */
export function pricingText(row: Pick<TradeTableRow, 'pricing'>): string {
  const pricing = row.pricing
  if (!pricing) return DASH
  const name = i18n._(BASIS_NAMES[pricing.basis])
  return pricing.basis === 'limit' || pricing.basis === 'liquidation'
    ? name
    : t`${name} · 滑点 ${pricing.slippageBps} bp`
}

/**
 * 悬停在价格格上的整句（#3044，比 TSP 多写清的）：按哪个价、滑点前多少、滑点挪了多少（涨跌停封顶以后的），费用逐项。
 * 例：「按开盘集合竞价价 10.20 成交，滑点 5 bp 挪到 10.21（每股 +0.01）；佣金 5 CNY · 过户费 0.1 CNY」。
 */
export function pricingTitle(
  row: Pick<TradeTableRow, 'pricing' | 'price' | 'side' | 'fees' | 'places'>,
): string | undefined {
  const pricing = row.pricing
  if (!pricing) return undefined
  const name = i18n._(BASIS_NAMES[pricing.basis])
  const raw = formatPrice(pricing.raw, row.places.price)
  const price = formatPrice(row.price, row.places.price)
  const move = new D(row.price).minus(pricing.raw)
  const signed = `${move.gte(0) ? '+' : ''}${formatAmount(move.toFixed())}`
  const fees = feeItemsText(row.fees)
  // 强平没有滑点这一说：价差是穿仓那一段，按破产价成交
  if (pricing.basis === 'liquidation')
    return move.isZero()
      ? t`到强平线，按 ${raw} 强平；${fees}`
      : t`到强平线时价格是 ${raw}，已经穿仓，按破产价 ${price} 成交，差额不算在账户上；${fees}`
  if (!move.isZero() && (row.side === 'sell' ? move.gt(0) : move.lt(0)))
    return t`逐仓限损前的参考价为 ${raw}，按 ${price} 入账；${fees}`
  return move.isZero()
    ? t`按${name} ${raw} 成交，没有滑点；${fees}`
    : t`按${name} ${raw} 成交，滑点 ${pricing.slippageBps} bp 挪到 ${price}（每股 ${signed}）；${fees}`
}

/** 右键菜单底部的灰字：Id 与 Exec id（ATAS 的 Trades 右键底部）。 */
export const tradeInfo = (row: TradeTableRow): string => `Id ${row.id} · Exec id ${row.execId ?? DASH}`

/** 执行客户端才知道的两样标到订单行上：待核实的、撮合行情断着的。 */
export function markOrderRows(
  rows: readonly OrderTableRow[],
  state: { unverified: readonly { orderId: string }[]; stalled: readonly string[] },
): OrderTableRow[] {
  const waiting = new Set(state.unverified.map((item) => item.orderId))
  const stalled = new Set(state.stalled)
  return rows.map((row) =>
    waiting.has(row.id) || stalled.has(row.id)
      ? { ...row, unverified: waiting.has(row.id), stalled: stalled.has(row.id) }
      : row,
  )
}
