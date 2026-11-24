// SPDX-License-Identifier: AGPL-3.0-only
import type { BookInput, Ledger, Trade } from '@katanaview/ledger'
import { sellableQty } from '@katanaview/market/rules'
import { type Instrument } from '@katanaview/market/instruments'

// 仓位簿「可卖」列的来源（#461）：T+1 的规则在市场包（sellableQty），这里只把台账成交与品种目录接上去，面板不认市场（决策记录 0019）。

const DAY = 86_400_000
const SEP = '\u0000'

/** 近一天里已生效的买入成交。「今天」按交易所当地日期认，当地今天开始离现在不超过一天，更早的一定不是今天。 */
export const readRecentBuys = (ledger: Ledger, now: number): Trade[] =>
  (ledger.queryAll({ kind: 'trades', from: now - DAY }) as Trade[]).filter(
    (trade) => trade.kind === 'fill' && trade.side === 'buy',
  )

/** 按（账户，品种）算可卖量；品种目录里没有这个品种、或交易所没有交收规则时返回 null，可卖等于持仓。 */
export function sellableOf(
  buys: readonly Trade[],
  instrumentOf: (ref: string) => Instrument | undefined,
  now: number,
): NonNullable<BookInput['sellable']> {
  const byPosition = new Map<string, { qty: number; time: number }[]>()
  for (const trade of buys) {
    const key = trade.accountId + SEP + trade.instrument
    const list = byPosition.get(key) ?? []
    list.push({ qty: Number(trade.qty), time: trade.time })
    byPosition.set(key, list)
  }
  return (position) => {
    const instrument = instrumentOf(position.instrument)
    if (!instrument) return null
    const qty = sellableQty(
      instrument,
      now,
      Number(position.qty),
      byPosition.get(position.accountId + SEP + position.instrument) ?? [],
    )
    return qty === null ? null : String(qty)
  }
}
