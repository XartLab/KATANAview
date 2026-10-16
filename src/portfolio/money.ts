import type { PositionRow } from '../ledger/derive'
import { canon, dec, ZERO } from '../ledger/num'
import { unrealizedPnl } from '../ledger/pairing'
import type { InstrumentSpec, Money } from '../ledger/types'

// 持仓的浮动盈亏与金额合计（#338 起从 panels/ledger-tables/ledger-view.ts 下沉到这一层，行为没改）。

/** 最新价：品种 → 价格（十进制字符串）。数据源没连、还没推过来的品种不在里面。 */
export type Prices = ReadonlyMap<string, string>

/** 一个仓位的浮动盈亏：没有行情、没有品种规格就是 null。 */
export function positionOpenPnl(position: PositionRow, spec: InstrumentSpec | undefined, prices: Prices): Money | null {
  const last = prices.get(position.instrument)
  if (!spec || last === undefined) return null
  return unrealizedPnl({ qty: position.qty, avgPrice: position.avgPrice, lots: position.lots }, spec, last)
}

/** 同币种的金额加在一起，币种按字母序。 */
export const sumMoney = (list: readonly Money[]): Money[] => {
  const totals = new Map<string, ReturnType<typeof dec>>()
  for (const money of list) totals.set(money.currency, (totals.get(money.currency) ?? ZERO).plus(dec(money.amount)))
  return [...totals]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, amount]) => ({ currency, amount: canon(amount) }))
}
