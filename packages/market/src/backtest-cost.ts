// SPDX-License-Identifier: AGPL-3.0-only

// 成本拨杆（#1105）：一次回测的成交，换一档手续费和滑点会怎样。撮合在服务里，这里只改账：
//  L1. 先把撮合已经计进去的手续费和滑点加回来，得到不计成本的盈亏，再按新的一档扣，所以不会扣两次。
//  L2. 数量不变。按权益比例定数量的策略，换了成本数量也会变，所以拖动时是估算，松手后由服务重跑一遍。
//  L3. 成本一律按「每边」写：一次买或一次卖的成交额收多少 bp。平衡点 = 不计成本的盈亏（加资金费）÷ 成交额。
//  L4. 挂单成交没有滑点（跟撮合的 S 系列规则一致）。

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
  /** 每边成本涨到多少（bp）净盈亏归零；没有这样的成本是 null。 */
  breakEven: number | null
  verdict: 'idle' | 'gross-loss' | 'funding-loss' | 'ok'
  grossEquity: number[]
  equity: number[]
  trades: T[]
  /** 已平仓的那些，分布图用。 */
  closed: CostTrade<T>[]
}

const BP = 10_000

export function costView<T extends Trade>(
  base: { fills: readonly Fill[]; trades: readonly T[]; equity: readonly number[] },
  {
    initialCapital,
    tick,
    was,
    now,
    funding,
  }: { initialCapital: number; tick: number; was: CostLevel; now: CostLevel; funding: readonly FundingCharge[] | null },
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
  for (const item of funding ?? []) {
    paid[item.bar]! += item.amount
    of(item.trade).funding += item.amount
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
    if (!trade.open && sums.turnover > 0) closed.push({ trade: next, edge: (gross / sums.turnover) * BP })
    return next
  })
  const gross = (grossEquity.at(-1) ?? initialCapital) - initialCapital
  const fundingTotal = funding ? received : null
  const earned = gross + received
  return {
    gross,
    commission,
    slippage,
    funding: fundingTotal,
    net: earned - commission - slippage,
    turnover,
    commissionBp: turnover > 0 ? (commission / turnover) * BP : 0,
    slippageBp: turnover > 0 ? (slippage / turnover) * BP : 0,
    breakEven: turnover > 0 && earned > 0 ? (earned / turnover) * BP : null,
    verdict: turnover <= 0 ? 'idle' : gross <= 0 ? 'gross-loss' : earned <= 0 ? 'funding-loss' : 'ok',
    grossEquity,
    equity,
    trades,
    closed,
  }
}

/** 一期资金费：结算时刻（毫秒）与费率（百分数，0.01 是 0.01%）。 */
export type FundingRow = { time: number; rate: number }
export type FundingCover =
  | { kind: 'ok'; charges: FundingCharge[] }
  /** 历史没盖住持仓的那几段；from 是历史从什么时候开始，一期都没有是 null。 */
  | { kind: 'missing'; from: number | null; need: number }

/** 两次结算最多隔多久；多一分钟是交易所时刻的毫秒误差。 */
export const FUNDING_GAP = 8 * 3_600_000 + 60_000

/**
 * 按持仓跨过的结算时刻算资金费：费率为正时多头付、空头收，金额 = 结算前的持仓 × 那一刻的价 × 费率。
 * 结算那一刻成交的不算持有过。价取含那一刻的那根 K 线的开盘。历史没盖住的持仓不当 0，整个算「缺」。
 */
export function fundingCharges(
  fills: readonly Fill[],
  bars: readonly { time: number; open: number }[],
  rows: readonly FundingRow[],
  end: number,
): FundingCover {
  const charges: FundingCharge[] = []
  const held = new Map<number, number>()
  let next = 0
  let bar = 0
  // 持着仓、还没确认有结算记录的那一段从哪儿算起；空仓是 null。
  let since: number | null = null
  const step = (until: number) => {
    for (; next < fills.length && fills[next]!.time < until; next++) {
      const fill = fills[next]!
      const qty = (held.get(fill.trade) ?? 0) + (fill.side === 'buy' ? fill.qty : -fill.qty)
      const flat = Math.abs(qty) < fill.qty * 1e-9
      if (flat) held.delete(fill.trade)
      else held.set(fill.trade, qty)
      if (held.size === 0) since = null
      else since ??= fill.time
    }
  }
  const first = rows[0]?.time ?? null
  const missing = (need: number): FundingCover => ({ kind: 'missing', from: first, need })
  let last = Number.NEGATIVE_INFINITY
  for (const row of [...rows, { time: end, rate: null }]) {
    if (row.time > end || (row.rate !== null && row.time < (bars[0]?.time ?? 0))) {
      last = Math.max(last, row.time <= end ? row.time : last)
      continue
    }
    // 上一期到这一期之间持过仓，而两期隔得比最长的结算间隔还久：中间漏了。
    const opened = next
    const from = since
    step(row.time)
    const touched = from ?? (next > opened ? fills[opened]!.time : null)
    if (touched !== null && row.time - last > FUNDING_GAP) return missing(touched)
    last = row.time
    if (row.rate === null || held.size === 0) continue
    while (bar + 1 < bars.length && bars[bar + 1]!.time <= row.time) bar++
    for (const [trade, qty] of held) charges.push({ bar, trade, amount: (-qty * bars[bar]!.open * row.rate) / 100 })
  }
  return { kind: 'ok', charges }
}
