// SPDX-License-Identifier: AGPL-3.0-only

// 永续资金费（#1105）：费率为正时多头付、空头收，金额 = 结算前的持仓 × 那一刻的价 × 费率。
//  F1. 结算那一刻才成交的不算持有过；价取含那一刻的那根 K 线的开盘。
//  F2. 历史没盖住的持仓不当 0：整次算「缺」，写从什么时候起缺。

/** 一期：结算时刻（毫秒）与费率（百分数，0.01 是 0.01%）。 */
export type FundingRow = { time: number; rate: number }
/** rows 按时刻升序；gap 是两次结算最多隔多久，隔得更久是中间漏了。 */
export type FundingSettings = { rows: readonly FundingRow[]; gap: number }
/** 哪根 K 线、归哪笔交易、收到多少（负数是付出）。 */
export type FundingCharge = { bar: number; trade: number; amount: number }
export type FundingResult =
  | { kind: 'ok'; charges: FundingCharge[] }
  /** from 是历史从什么时候开始，一期都没有是 null；need 是从什么时候起的持仓补不上。 */
  | { kind: 'missing'; from: number | null; need: number }

/** 边撮合边结算：成交前先 settle 到成交的时刻，再 fill；每根收盘 settle 到这根的最后一毫秒。 */
export function fundingMeter(bars: readonly { time: number; open: number }[], { rows, gap }: FundingSettings) {
  const charges: FundingCharge[] = []
  const held = new Map<number, number>()
  const begin = bars[0]?.time ?? 0
  let last = Number.NEGATIVE_INFINITY
  let next = 0
  for (; next < rows.length && rows[next]!.time < begin; next++) last = rows[next]!.time
  let bar = 0
  /** 现在这段仓从什么时候拿起；上一期结算以来最早持着仓的时刻。空着是 null。 */
  let since: number | null = null
  let touched: number | null = null
  let need: number | null = null
  const cover = (time: number) => {
    if (touched !== null && time - last > gap) need ??= touched
    last = time
    touched = since
  }
  return {
    /** 结到 until（含），交回这一段新收付的。 */
    settle(until: number): FundingCharge[] {
      const from = charges.length
      for (; next < rows.length && rows[next]!.time <= until; next++) {
        const { time, rate } = rows[next]!
        cover(time)
        while (bar + 1 < bars.length && bars[bar + 1]!.time <= time) bar++
        for (const [trade, qty] of held) charges.push({ bar, trade, amount: (-qty * bars[bar]!.open * rate) / 100 })
      }
      return charges.slice(from)
    },
    /** qty 买正卖负。 */
    fill(trade: number, qty: number, time: number) {
      const left = (held.get(trade) ?? 0) + qty
      if (Math.abs(left) < Math.abs(qty) * 1e-9) held.delete(trade)
      else held.set(trade, left)
      if (held.size === 0) since = null
      else {
        since ??= time
        touched ??= time
      }
    },
    finish(end: number): FundingResult {
      cover(end)
      return need === null ? { kind: 'ok', charges } : { kind: 'missing', from: rows[0]?.time ?? null, need }
    },
  }
}
