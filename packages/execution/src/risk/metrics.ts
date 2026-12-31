// SPDX-License-Identifier: AGPL-3.0-only
import {
  type PositionRow,
  type JournalRow,
  type Account,
  type InstrumentSpec,
  type Order,
  type Trade,
  type Cashflow,
  type BookLeaf,
  type Prices,
  dayKey,
  type Clock,
  resultOf,
  exitLegOf,
  dec,
  ZERO,
  type Dec,
  unrealizedPnl,
  pnlCurrency,
} from '@katanaview/ledger'

// 各项限额的当前值（决策记录 0021）：纯函数，输入是台账读出来的行、持仓、委托、成交和调用方给的价格与时钟。
// 敞口复用仓位簿的叶行（src/portfolio），盈亏复用交易日志的行（ledger/journal.ts 的 resultOf）；不另算一套。
// 当前值用实时 mark 算，所以都是「估算」（portfolio.md §1）。

export type DayWindow = { key: string; start: number; end: number }

/** time 所在的那一天（按时钟的日历），[start, end) 毫秒。日界线 v1 固定为时钟的 0 点（决策记录 0021）。 */
export function dayWindow(clock: Clock, time: number): DayWindow {
  const parts = clock.parts(time)
  return {
    key: dayKey(parts),
    start: clock.midnight(parts.year, parts.month, parts.day),
    end: clock.midnight(parts.year, parts.month, parts.day + 1),
  }
}

export type DailyPnl = {
  /** 今日已平净盈亏（含同币种手续费）。 */
  realized: Dec
  /** 今日新开仓位的浮动盈亏；隔夜仓位的浮动不计（台账没有日初的价格，决策记录 0021）。 */
  floating: Dec
  /** 今日新开仓位还没随平仓算掉的开仓手续费（同币种）；平掉的那一份在 realized 里，不重复。 */
  openFees: Dec
  /** 今日结算的资金费净额（同币种，进账为正、支出为负；隔夜仓位今日结算的也算，#3650）。 */
  funding: Dec
  /** 今日付出的资金费总额（同币种，正数；逐笔累计每笔支出，不与收到的资金费相抵，供日亏限额用，#3650）。 */
  fundingPaid: Dec
  /** 今日盈亏：realized + floating − openFees + funding（资金费收付相抵，供风险页「今日」与日盈上限用）。 */
  total: Dec
  /** 日亏限额口径的盈亏：realized + floating − openFees − fundingPaid（只计付出的资金费，收到的不抵亏损，#3650）。 */
  lossTotal: Dec
  /** 有今日新开仓位没有行情，浮动没算进去的个数。 */
  missingPrices: number
  /** 币种不是账户币种、没有算进去的行 / 仓位 / 资金费个数（没有汇率，不换算，决策记录 0005）。 */
  otherCurrency: number
}

export function dailyPnl(input: {
  account: Account
  rows: readonly JournalRow[]
  positions: readonly PositionRow[]
  cashflows?: readonly Cashflow[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  window: DayWindow
}): DailyPnl {
  const { account, window } = input
  let realized = ZERO
  let floating = ZERO
  let openFees = ZERO
  let funding = ZERO
  let fundingPaid = ZERO
  let missingPrices = 0
  let otherCurrency = 0
  for (const row of input.rows) {
    if (row.accountId !== account.id || row.closeTime < window.start || row.closeTime >= window.end) continue
    const result = resultOf(row)
    if (!result) continue
    if (row.pnlCurrency !== account.currency) otherCurrency += 1
    else realized = realized.plus(result.net)
  }
  for (const position of input.positions) {
    if (position.accountId !== account.id) continue
    const lots = position.lots.filter((lot) => lot.time >= window.start && lot.time < window.end)
    if (lots.length === 0) continue
    const spec = input.specs.get(position.instrument)
    const last = input.prices.get(position.instrument)
    // 手续费成交时就花掉了，没有行情也算；盈亏不是账户币种的跟平仓以后一样整个不算（下面计数）
    if (spec && pnlCurrency(spec) === account.currency)
      for (const fee of lots.flatMap((lot) => lot.fees ?? []))
        if (fee.currency === account.currency) openFees = openFees.plus(dec(fee.amount))
    if (!spec || last === undefined) {
      missingPrices += 1
      continue
    }
    const money = unrealizedPnl({ qty: position.qty, avgPrice: position.avgPrice, lots }, spec, last)
    if (!money) continue
    if (money.currency !== account.currency) otherCurrency += 1
    else floating = floating.plus(dec(money.amount))
  }
  for (const flow of input.cashflows ?? []) {
    if (flow.accountId !== account.id || flow.kind !== 'funding') continue
    if (flow.time < window.start || flow.time >= window.end) continue
    if (flow.currency !== account.currency) otherCurrency += 1
    else {
      const amount = dec(flow.amount)
      funding = funding.plus(amount)
      if (amount.lt(0)) fundingPaid = fundingPaid.plus(amount.negated())
    }
  }
  const trading = realized.plus(floating).minus(openFees)
  return {
    realized,
    floating,
    openFees,
    funding,
    fundingPaid,
    total: trading.plus(funding),
    lossTotal: trading.minus(fundingPaid),
    missingPrices,
    otherCurrency,
  }
}

/** 今日连续亏损的平仓笔数（末尾那一段）：一次平仓算一笔，亏损要达到阈值才算一次亏，小亏、盈利、平局都断开。 */
export function consecutiveLosses(
  rows: readonly JournalRow[],
  account: Account,
  window: DayWindow,
  threshold: Dec,
): number {
  const byClose = new Map<string, { time: number; net: Dec }>()
  for (const row of rows) {
    if (row.accountId !== account.id || row.pnlCurrency !== account.currency) continue
    if (row.closeTime < window.start || row.closeTime >= window.end) continue
    const result = resultOf(row)
    if (!result) continue
    const entry = byClose.get(row.closeId) ?? { time: row.closeTime, net: ZERO }
    byClose.set(row.closeId, { time: entry.time, net: entry.net.plus(result.net) })
  }
  const closes = [...byClose.entries()].sort(([ak, a], [bk, b]) => a.time - b.time || (ak < bk ? -1 : 1))
  let run = 0
  for (const [, { net }] of closes) run = net.lt(0) && net.abs().gte(threshold) ? run + 1 : 0
  return run
}

/**
 * 今日开仓成交的委托（按成交那一刻的净持仓判：同向或空仓上的成交是开仓，反向超出持仓的部分是开仓）。
 * 返回委托号的集合；没有委托号的成交用成交号代。期初持仓（opening）不是委托，只用来起算净持仓。
 * 对冲账户按净持仓粗算（决策记录 0021）。
 */
export function openingOrderIds(trades: readonly Trade[], account: Account, window: DayWindow): Set<string> {
  const ids = new Set<string>()
  const net = new Map<string, Dec>()
  const own = trades
    .filter((trade) => trade.accountId === account.id)
    .sort((a, b) => a.time - b.time || a.seq - b.seq || (a.id < b.id ? -1 : 1))
  for (const trade of own) {
    const signed = trade.side === 'buy' ? dec(trade.qty) : dec(trade.qty).negated()
    const before = net.get(trade.instrument) ?? ZERO
    if (trade.kind === 'fill' && trade.time >= window.start && trade.time < window.end) {
      const opens = before.isZero() || before.gt(0) === signed.gt(0) ? signed.abs() : signed.abs().minus(before.abs())
      if (opens.gt(0)) ids.add(trade.orderId ?? trade.id)
    }
    net.set(trade.instrument, before.plus(signed))
  }
  return ids
}

/** 这张委托（还在场上的）会不会加仓：按该品种现在的净持仓（买在多头或空仓上、卖在空头或空仓上）。 */
export const growsPosition = (side: 'buy' | 'sell', net: Dec): boolean => (side === 'buy' ? !net.lt(0) : !net.gt(0))

/** 还挂着的开仓单：今天挂的、不是出场单、会加仓、还没成交的部分（已经成交的在 openingOrderIds 里）。 */
export function restingEntries(
  orders: readonly Order[],
  account: Account,
  window: DayWindow,
  netOf: (instrument: string) => Dec,
  counted: ReadonlySet<string>,
): Order[] {
  return orders.filter(
    (order) =>
      order.accountId === account.id &&
      (order.state === 'working' || order.state === 'partial') &&
      order.createdAt >= window.start &&
      order.createdAt < window.end &&
      !counted.has(order.id) &&
      exitLegOf(order) === null &&
      growsPosition(order.side, netOf(order.instrument)),
  )
}

export type Exposure = {
  /** 账户币种的总名义敞口（各叶行市值绝对值之和）。 */
  gross: Dec
  /** 每个品种的名义敞口（对冲账户两条腿相加）。 */
  byInstrument: Map<string, Dec>
  /** 持仓有、行情没有，没算进去的叶行数。 */
  unpriced: number
  /** 币种不是账户币种、没算进去的叶行数。 */
  otherCurrency: number
}

export function exposureOf(leaves: readonly BookLeaf[], account: Account): Exposure {
  const byInstrument = new Map<string, Dec>()
  let gross = ZERO
  let unpriced = 0
  let otherCurrency = 0
  for (const leaf of leaves) {
    if (!leaf.held || leaf.account.id !== account.id) continue
    if (leaf.mv === null) {
      unpriced += 1
      continue
    }
    if (leaf.currency !== account.currency) {
      otherCurrency += 1
      continue
    }
    const value = dec(leaf.mv).abs()
    gross = gross.plus(value)
    byInstrument.set(leaf.instrument, (byInstrument.get(leaf.instrument) ?? ZERO).plus(value))
  }
  return { gross, byInstrument, unpriced, otherCurrency }
}

/** Top-1：最大单品种占总敞口的比例（0 到 1）；持仓不到两个品种或没有敞口是 null（不适用）。 */
export function topShare(exposure: Exposure): { instrument: string; share: number } | null {
  if (exposure.byInstrument.size < 2 || exposure.gross.isZero()) return null
  let best: { instrument: string; value: Dec } | null = null
  for (const [instrument, value] of exposure.byInstrument)
    if (!best || value.gt(best.value)) best = { instrument, value }
  return best ? { instrument: best.instrument, share: best.value.div(exposure.gross).toNumber() } : null
}
