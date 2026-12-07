// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, dec, ZERO, type Dec } from './num.ts'

// 可卖数量（#2788，TSP 对齐表 P08）：由成交推导每个品种的持仓、T+1 可卖、T+1 锁定量、挂卖占用量。
// 下单校验（模拟盘场所交给网关的 A 股情形，service/src/trading/paper.ts）与仓位表（panels/ledger-tables/book-sellable.ts）读的都是这一个函数，不各算一份。
// 口径照 tick-stock-panel（MIT，提交 ef7a9c9）backend/app/strategy/paper.py：成交按买入交易日记成批次（lots），卖出按 FIFO 先消耗最早的批次
// （replay_positions，549–620 行）；T+1 可卖 = 买入日早于今天的批次之和（_available_of，632–636 行）；挂着的卖单占用可卖额度，
// 否则几张卖单各自通过校验、成交时会超卖（sell_capacity 与 440–460 行的卖出校验）。可卖跨日现算，不存物化值（同 sell_capacity 的说明）。
// 金样例 sellable.golden.json 就是用它那几十行逻辑跑出来的（生成方式写在文件里）。
// 规则表、交易日历、时区都在市场包（台账包不引它，依赖规则 ledger-standalone）：哪种交收（T+0 / T+1）、今天是哪个交易日、
// 一笔成交属于哪个交易日，都由调用方交进来（市场包的 settlementBasis）。

export type Settlement = 'T+0' | 'T+1'

/** 一笔记账用的成交：tradeDate 是它所属的交易日（'YYYY-MM-DD'）；空字符串是期初持仓（没有买入日，算早于任何一天）。 */
export type LotFill = { side: 'buy' | 'sell'; qty: string; tradeDate: string }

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
  const lots: { date: string; qty: Dec }[] = []
  for (const fill of input.fills) {
    const qty = dec(fill.qty)
    if (fill.side === 'buy') {
      lots.push({ date: fill.tradeDate, qty })
      continue
    }
    let remain = qty
    while (remain.gt(0) && lots.length > 0) {
      const lot = lots[0]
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
export type SellableTrade = { side: 'buy' | 'sell'; qty: string; time: number; opening?: boolean }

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
