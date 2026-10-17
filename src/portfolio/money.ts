// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../ledger/derive'
import { canon, dec, ZERO } from '../ledger/num'
import { unrealizedPnl } from '../ledger/pairing'
import type { InstrumentSpec, Money } from '../ledger/types'

// 持仓的浮动盈亏与金额合计（#338 起从 panels/ledger-tables/ledger-view.ts 下沉到这一层，行为没改）。

/** 最新价：品种 → 价格（十进制字符串）。数据源没连、还没推过来的品种不在里面。 */
export type Prices = ReadonlyMap<string, string>

/**
 * 账户自己的行情：回放账户的价只来自回放到的那一刻（Gateway 的 ownQuote），不能用实时行情估值（#336）。
 * 没有自己行情的账户（手工、导入、模拟）返回 undefined，走实时价；有但还没有价（回放还没有逐笔、已结束）返回 null，不拿实时价顶。
 */
export type OwnQuote = (accountId: string, instrument: string) => string | null | undefined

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
