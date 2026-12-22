// SPDX-License-Identifier: AGPL-3.0-only
import { apportion, corpAdjustOfTrade } from './corp-actions.ts'
import { canon, D, dec, ZERO, type Dec } from './num.ts'
import type { Trade } from './types.ts'

// 可卖数量（TSP P08）：成交按买入交易日记批次、卖出 FIFO，T+1 可卖 = 买入日早于今天的批次，挂着的卖单占额度。口径照 TSP paper.py（MIT，ef7a9c9）的 replay_positions、_available_of。
// 下单校验与仓位表读这一个函数；规则表、交易日历在市场包（台账包不引它），交收与交易日由调用方交进来（市场包的 settlementBasis）。

export type Settlement = 'T+0' | 'T+1'

/** 一笔记账用的成交：tradeDate 是它所属的交易日（'YYYY-MM-DD'）；空字符串是期初持仓（没有买入日，算早于任何一天）。 */
export type LotFill = {
  side: 'buy' | 'sell'
  qty: string
  tradeDate: string
  /** 送转（#2984）：按前后股数把批次摊大，买入日跟着原批次（送转股跟原持股同一天起可卖）；数量与方向不看。 */
  split?: { before: string; after: string }
}

export type SellableInput = {
  /** 同一账户、同一品种的成交，按发生先后排好（先 time 再 seq）。 */
  fills: readonly LotFill[]
  /** 还挂着的卖单的未成交数量（部分成交的单只算剩下的）。 */
  pendingSells: readonly string[]
  /** 当前交易日（'YYYY-MM-DD'）。 */
  today: string
  settlement: Settlement
}

/** 十进制字符串。sellable = max(0, available − reserved)；t1Locked = held − available。 */
export type SellableBreakdown = {
  /** 持仓（批次之和；卖超了按 0 记，同 TSP 的防御性 clamp）。 */
  held: string
  /** T+1 下能卖的部分（还没扣挂单）：买入日早于今天的批次之和；T+0 等于持仓。 */
  available: string
  /** 今天买入、T+1 下今天不能卖的部分。 */
  t1Locked: string
  /** 挂着的卖单占用的数量。 */
  reserved: string
  /** 现在还能再下卖单的数量。 */
  sellable: string
}

/** 一个品种的可卖分解。 */
export function sellableBreakdown(input: SellableInput): SellableBreakdown {
  let lots: { date: string; qty: Dec; cost: Dec; income: Dec }[] = []
  for (const fill of input.fills) {
    if (fill.split) {
      lots = apportion(lots, dec(fill.split.before), dec(fill.split.after), ZERO)
      continue
    }
    const qty = dec(fill.qty)
    if (fill.side === 'buy') {
      lots.push({ date: fill.tradeDate, qty, cost: ZERO, income: ZERO })
      continue
    }
    let remain = qty
    for (let lot = lots[0]; lot && remain.gt(0); lot = lots[0]) {
      const take = D.minimum(lot.qty, remain)
      lot.qty = lot.qty.minus(take)
      remain = remain.minus(take)
      if (lot.qty.lte(0)) lots.shift()
    }
  }
  const held = lots.reduce((sum, lot) => sum.plus(lot.qty), ZERO)
  const available =
    input.settlement === 'T+0'
      ? held
      : lots.filter((lot) => lot.date < input.today).reduce((sum, lot) => sum.plus(lot.qty), ZERO)
  const reserved = input.pendingSells.reduce((sum, qty) => sum.plus(dec(qty)), ZERO)
  return {
    held: canon(held),
    available: canon(available),
    t1Locked: canon(held.minus(available)),
    reserved: canon(reserved),
    sellable: canon(D.maximum(ZERO, available.minus(reserved))),
  }
}

/** 交收规则与交易日：市场包的 settlementBasis 按品种与时刻给出；交易所没有这些规则（加密货币）时调用方拿到 null，不算可卖。 */
export type SettlementBasis = {
  settlement: Settlement
  /** 当前交易日。 */
  today: string
  /** 这一刻（毫秒）属于哪个交易日。 */
  tradeDateOf: (time: number) => string
}

/** 台账里的一笔成交（只要这几项）：opening 是期初持仓，没有买入日。 */
export type SellableTrade = {
  side: 'buy' | 'sell'
  qty: string
  time: number
  opening?: boolean
  split?: { before: string; after: string }
}

/** 台账成交 → 可卖要的那几项；送转成交带上前后股数（#2984）。 */
export function sellableTradeOf(trade: Pick<Trade, 'side' | 'qty' | 'time' | 'kind' | 'corp'>): SellableTrade {
  const corp = corpAdjustOfTrade(trade)
  return {
    side: trade.side,
    qty: trade.qty,
    time: trade.time,
    opening: trade.kind === 'opening',
    ...(corp?.kind === 'split' ? { split: { before: corp.before, after: corp.after } } : {}),
  }
}

/** 从台账成交（同一账户、同一品种，按先后排好）与挂单算分解：把成交时刻换成交易日，再交给 sellableBreakdown。 */
export const sellableOfTrades = (
  trades: readonly SellableTrade[],
  pendingSells: readonly string[],
  basis: SettlementBasis,
): SellableBreakdown =>
  sellableBreakdown({
    fills: trades.map((trade) => ({
      side: trade.side,
      qty: trade.qty,
      tradeDate: trade.opening ? '' : basis.tradeDateOf(trade.time),
      ...(trade.split ? { split: trade.split } : {}),
    })),
    pendingSells,
    today: basis.today,
    settlement: basis.settlement,
  })

/** 一批成交与挂单按品种分开各算一份（同一账户）；settlementOf 返回 null 的品种不算。 */
export function sellableByInstrument(input: {
  fills: readonly (LotFill & { instrument: string })[]
  pendingSells: readonly { instrument: string; qty: string }[]
  today: string
  settlementOf: (instrument: string) => Settlement | null
}): Map<string, SellableBreakdown> {
  const out = new Map<string, SellableBreakdown>()
  for (const instrument of new Set(input.fills.map((fill) => fill.instrument))) {
    const settlement = input.settlementOf(instrument)
    if (settlement === null) continue
    out.set(
      instrument,
      sellableBreakdown({
        fills: input.fills.filter((fill) => fill.instrument === instrument),
        pendingSells: input.pendingSells.filter((order) => order.instrument === instrument).map((order) => order.qty),
        today: input.today,
        settlement,
      }),
    )
  }
  return out
}
