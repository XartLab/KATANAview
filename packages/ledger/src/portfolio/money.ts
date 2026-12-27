// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../derive.ts'
import { canon, dec, parseDec, ZERO, type Dec } from '../num.ts'
import { unrealizedPnl } from '../pairing.ts'
import type { InstrumentSpec, Money } from '../types.ts'

// 持仓的浮动盈亏与金额合计（#338 起从 panels/ledger-tables/ledger-view.ts 下沉到这一层，行为没改）。

/** 最新价：品种 → 价格（十进制字符串）。数据源没连、还没推过来的品种不在里面。 */
export type Prices = ReadonlyMap<string, string>

/**
 * 账户自己的行情：回放账户的价只来自回放到的那一刻（Gateway 的 ownQuote），不能用实时行情估值（#336）。
 * 没有自己行情的账户（手工、导入、模拟）返回 undefined，走实时价；有但还没有价（回放还没有逐笔、已结束）返回 null，不拿实时价顶。
 */
export type OwnQuote = (accountId: string, instrument: string) => string | null | undefined

/** 别处已经算好的一份持仓：按哪个价、浮动盈亏多少；算不出是 null。 */
export type Valuation = {
  /** 估的是哪一笔仓位；没有这份持仓是 null。 */
  qty: string | null
  avgPrice: string | null
  mark: string | null
  unrealized: Money | null
  /** 价停在哪一刻（行情或服务断了）；还在走是 null。 */
  priceStoppedAt: number | null
}
/**
 * 一份仓位的现价与浮动盈亏：有现成估值照抄；估值算的不是手上这一笔（刚反手、刚加减仓，快照还没跟上）时，
 * 用手上的仓位 × 估值里的价现算，不显示旧仓位的数。没有估值的按最新价算。
 */
export function valuePosition(
  position: PositionRow,
  spec: InstrumentSpec | undefined,
  known: Valuation | undefined,
  last: string | null,
): { mark: string | null; unrealized: Money | null } {
  if (!known) return { mark: last, unrealized: positionPnlAt(position, spec, last) }
  const same = known.qty === position.qty && known.avgPrice === position.avgPrice
  return { mark: known.mark, unrealized: same ? known.unrealized : positionPnlAt(position, spec, known.mark) }
}

/** 有现成估值的账户（服务推来的保证金快照）返回它；没有的返回 undefined，按最新价算。 */
export type ValuationOf = (accountId: string, instrument: string) => Valuation | undefined

/** 一个账户在一个品种上的最新价：账户自己的行情优先，没有才用实时价；都没有是 null。 */
export function lastPriceOf(
  prices: Prices,
  own: OwnQuote | undefined,
  accountId: string,
  instrument: string,
): string | null {
  const mine = own?.(accountId, instrument)
  return mine !== undefined ? mine : (prices.get(instrument) ?? null)
}

/** 一个仓位在这个价上的浮动盈亏：没有价、没有品种规格就是 null。 */
export function positionPnlAt(
  position: PositionRow,
  spec: InstrumentSpec | undefined,
  last: string | null | undefined,
): Money | null {
  if (!spec || last === null || last === undefined) return null
  return unrealizedPnl({ qty: position.qty, avgPrice: position.avgPrice, lots: position.lots }, spec, last)
}

/**
 * 价差百分比：（现价 − 开仓均价）÷ 开仓均价 × 100，多头价涨为正、空头价跌为正。只看价差，不乘杠杆，不含合约乘数与手续费
 * （TradingView 设置里的 Profit and loss value 选 Percents 同口径，2026-10-17 读自其帮助 how-to-configure-your-supercharts；
 * 图上持仓线、仓位簿的「浮盈 %」共用它，所以两边是同一个数）。没有价、均价、持仓为 0、均价不是正数是 null。
 */
export function priceMovePercent(qty: string, avgPrice: string | null, price: string | null): Dec | null {
  const held = dec(qty)
  const avg = avgPrice === null ? null : parseDec(avgPrice)
  const last = price === null ? null : parseDec(price)
  if (!avg || !last || held.isZero() || !avg.gt(0)) return null
  return last
    .minus(avg)
    .times(held.gt(0) ? 1 : -1)
    .div(avg)
    .times(100)
}

/** 一个仓位的浮动盈亏（按品种的实时价）：没有行情、没有品种规格就是 null。 */
export const positionOpenPnl = (
  position: PositionRow,
  spec: InstrumentSpec | undefined,
  prices: Prices,
): Money | null => positionPnlAt(position, spec, prices.get(position.instrument))

/** 同币种的金额加在一起，币种按字母序。 */
export const sumMoney = (list: readonly Money[]): Money[] => {
  const totals = new Map<string, ReturnType<typeof dec>>()
  for (const money of list) totals.set(money.currency, (totals.get(money.currency) ?? ZERO).plus(dec(money.amount)))
  return [...totals]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, amount]) => ({ currency, amount: canon(amount) }))
}
