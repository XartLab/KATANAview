// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO, type Dec } from '@katanaview/ledger'

// 模拟盘现金账户（A 股）的可用资金（#3044）：下单面板的集合竞价单估算与账户面板的读数共用，口径同网关的 paperAvailable。

/**
 * 模拟盘现金账户的可用资金（同网关的 paperAvailable）：记的余额减去持仓占的成本与还挂着的买单占的钱（挂单按限价，市价单按最新价）。
 * 余额读不到是 null。
 */
export function paperFreeCash(
  balance: string | null | undefined,
  positions: readonly { qty: string; avgPrice: string | null }[],
  liveBuys: readonly { qty: string; filledQty: string; price: string | null; instrument: string }[],
  lastOf: (instrument: string) => string | null,
): Dec | null {
  if (balance == null) return null
  const held = positions.reduce(
    (sum, row) => (row.avgPrice !== null && dec(row.qty).gt(0) ? sum.plus(dec(row.qty).times(dec(row.avgPrice))) : sum),
    ZERO,
  )
  const resting = liveBuys.reduce((sum, order) => {
    const at = order.price ?? lastOf(order.instrument)
    return at === null ? sum : sum.plus(dec(order.qty).minus(dec(order.filledQty)).times(dec(at)))
  }, ZERO)
  return dec(balance).minus(held).minus(resting)
}
