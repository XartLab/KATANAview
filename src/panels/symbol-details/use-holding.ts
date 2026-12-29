// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO, type Ledger } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { useMemo } from 'react'
import { readFills, sellableOf } from '../ledger-tables/book-sellable'
import { readLiveOrders, readPositions } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'

// 个股预览信息条上的「持仓 / 可卖」（#2985，A 股 T+1）：台账里这只品种在各账户的多头持仓加起来，可卖与 T+1 锁定的部分由
// 仓位簿同一个函数算（ledger-tables/book-sellable.ts 的 sellableOf，模拟盘下单校验读的也是它），不另算一套。没持仓是 null，信息条不写。

export type Holding = {
  /** 持仓（股，十进制字符串）。 */
  held: string
  /** 现在还能卖的（扣了 T+1 锁定与挂着的卖单）。 */
  sellable: string
  /** 今天买入、T+1 下今天不能卖的。 */
  locked: string
  /** 挂着的卖单占用的。 */
  reserved: string
}

const readBundle = (ledger: Ledger) => ({
  positions: readPositions(ledger),
  orders: readLiveOrders(ledger),
  fills: readFills(ledger),
})

/** now 是数据源的时钟（毫秒）：可卖按它那天的交易日算。 */
export function useHolding(instrument: Instrument, now: number): Holding | null {
  const bundle = useLedgerRead(readBundle)
  // 可卖按日子变：取到分钟足够（同仓位簿每分钟换一次「今天」）。
  const minute = Math.floor(now / 60_000)
  return useMemo(() => {
    const mine = bundle.positions.filter(
      (position) => position.instrument === instrument.ref && dec(position.qty).gt(0),
    )
    if (mine.length === 0) return null
    const sellable = sellableOf(bundle.fills, bundle.orders, () => instrument, minute * 60_000)
    let held = ZERO
    let free = ZERO
    let locked = ZERO
    let reserved = ZERO
    for (const position of mine) {
      const breakdown = sellable(position)
      held = held.plus(dec(position.qty))
      // 交易所没有交收规则（不分 T+0、T+1）时可卖等于持仓。
      // 可卖 = max(0, T+1 下能卖的 − 挂单占用)，同台账包 sellableBreakdown 的口径。
      const can = breakdown ? dec(breakdown.available).minus(dec(breakdown.reserved)) : dec(position.qty)
      free = free.plus(can.gt(0) ? can : ZERO)
      locked = locked.plus(dec(breakdown?.t1Locked ?? '0'))
      reserved = reserved.plus(dec(breakdown?.reserved ?? '0'))
    }
    return { held: canon(held), sellable: canon(free), locked: canon(locked), reserved: canon(reserved) }
  }, [bundle, instrument, minute])
}
