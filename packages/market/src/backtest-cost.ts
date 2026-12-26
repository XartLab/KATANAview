// SPDX-License-Identifier: AGPL-3.0-only

// 成本拨杆（#1105）：一次回测的成交，换一档手续费和滑点会怎样。撮合在服务里，这里只改账：
//  L1. 先把撮合已经计进去的手续费和滑点加回来，得到不计成本的盈亏，再按新的一档扣，所以不会扣两次。
//  L2. 数量不变。按权益比例定数量的策略，换了成本数量也会变，所以拖动时是估算，松手后由服务重跑一遍。
//  L3. 成本一律按「每边」写：一次买或一次卖的成交额收多少 bp。平衡点不在这里算：要按「重跑一遍就是零」找（执行包的 backtest-run.ts）。
//  L4. 挂单成交没有滑点（跟撮合的 S 系列规则一致）。
//  L5. 资金费撮合时已经结过，这里只决定要不要把它去掉；去掉后数量也不变，所以同样是估算。

type Fill = {
  bar: number
  time: number
  side: 'buy' | 'sell'
  qty: number
  price: number
  commission: number
  /** 属于哪笔交易（交易的 id）。 */
  trade: number
  maker?: boolean
}
type Trade = { id: number; pnl: number; commission: number; open: boolean }

/** 手续费是每笔成交额的百分比，滑点是跳数，跟回测请求同一套单位。 */
export type CostLevel = { commission: number; slippage: number }

/** 一次资金费结算：哪根 K 线、归哪笔交易、收到多少（负数是付出）。 */
export type FundingCharge = { bar: number; trade: number; amount: number }

export type CostTrade<T> = {
  trade: T
  /** 每边毛利（bp）：成本涨到这个数，这笔刚好不赚不亏。 */
  edge: number
  /** 这一笔自己每边付了多少（bp）。滑点按跳算，价低的那笔付得多，不能拿全部交易的平均数比。 */
  cost: number
}

export type CostView<T> = {
  /** 不计成本的盈亏，含未平仓的浮动盈亏。 */
  gross: number
  commission: number
  slippage: number
  /** null 是没算资金费。 */
  funding: number | null
  net: number
  /** 按不含滑点的价算的成交额。 */
  turnover: number
  /** 每边成本（bp）：手续费和滑点各多少。 */
  commissionBp: number
  slippageBp: number
  grossEquity: number[]
  equity: number[]
  trades: T[]
  /** 已平仓的那些，分布图用。 */
  closed: CostTrade<T>[]
}

const BP = 10_000

export function costView<T extends Trade>(
  base: {
    fills: readonly Fill[]
    trades: readonly T[]
    equity: readonly number[]
    /** 已经算进 equity 和每笔盈亏的资金费。 */
    charges: readonly FundingCharge[]
  },
  {
    initialCapital,
    tick,
    was,
    now,
    funding,
  }: { initialCapital: number; tick: number; was: CostLevel; now: CostLevel; funding: boolean },
): CostView<T> {
  const slots = base.equity.length
  const addBack = new Float64Array(slots)
  const charge = new Float64Array(slots)
  const paid = new Float64Array(slots)
  const perTrade = new Map<
    number,
    { turnover: number; was: number; commission: number; slippage: number; funding: number }
  >()
  const of = (trade: number) => {
    let sums = perTrade.get(trade)
    if (!sums) perTrade.set(trade, (sums = { turnover: 0, was: 0, commission: 0, slippage: 0, funding: 0 }))
    return sums
  }
  let turnover = 0
  let commission = 0
  let slippage = 0
  for (const fill of base.fills) {
    const sign = fill.side === 'buy' ? 1 : -1
    const price = fill.maker ? fill.price : fill.price - sign * was.slippage * tick
    const worse = fill.maker ? 0 : now.slippage * tick
    const value = fill.qty * price
    const fee = (fill.qty * (price + sign * worse) * now.commission) / 100
    const slip = fill.qty * worse
    const before = fill.commission + (fill.maker ? 0 : fill.qty * was.slippage * tick)
    addBack[fill.bar]! += before
    charge[fill.bar]! += fee + slip
    turnover += value
    commission += fee
    slippage += slip
    const sums = of(fill.trade)
    sums.turnover += value
    sums.was += before
    sums.commission += fee
    sums.slippage += slip
  }
  for (const { bar, trade, amount } of base.charges) {
    addBack[bar]! -= amount
    const sums = of(trade)
    sums.was -= amount
    if (!funding) continue
    paid[bar]! += amount
    sums.funding += amount
  }
  const grossEquity: number[] = []
  const equity: number[] = []
  let back = 0
  let cost = 0
  let received = 0
  base.equity.forEach((value, bar) => {
    back += addBack[bar]!
    cost += charge[bar]!
    received += paid[bar]!
    grossEquity.push(value + back)
    equity.push(value + back - cost + received)
  })
  const closed: CostTrade<T>[] = []
  const trades = base.trades.map((trade) => {
    const sums = perTrade.get(trade.id)
    if (!sums) return trade
    const gross = trade.pnl + sums.was + sums.funding
    const next = { ...trade, commission: sums.commission, pnl: gross - sums.commission - sums.slippage }
    if (!trade.open && sums.turnover > 0)
      closed.push({
        trade: next,
        edge: (gross / sums.turnover) * BP,
        cost: ((sums.commission + sums.slippage) / sums.turnover) * BP,
      })
    return next
  })
  const gross = (grossEquity.at(-1) ?? initialCapital) - initialCapital
  return {
    gross,
    commission,
    slippage,
    funding: funding ? received : null,
    net: gross + received - commission - slippage,
    turnover,
    commissionBp: turnover > 0 ? (commission / turnover) * BP : 0,
    slippageBp: turnover > 0 ? (slippage / turnover) * BP : 0,
    grossEquity,
    equity,
    trades,
    closed,
  }
}

/** 两次结算最多隔多久；多一分钟是交易所时刻的毫秒误差。 */
export const FUNDING_GAP = 8 * 3_600_000 + 60_000
