// SPDX-License-Identifier: AGPL-3.0-only
import type { TrialBars, TrialTrade } from './backtest-exit-trial.ts'

/** 0 开盘，1–3 是 Pine 撮合的三段行情，4 收盘。市场价不含滑点。 */
export type TrialPoint = readonly [phase: number, price: number]
export type Position = TrialTrade & {
  index: number
  exits?: TrialTrade[]
  unclosed?: number
}

// 报告按平仓列行。同一次开仓的数量决定金额线，尚未平的部分只参与定线，不计入已平盈亏。
export function positions(trades: readonly TrialTrade[]) {
  const orders = new Map<number, Position>()
  const result: Position[] = []
  trades.forEach((trade, index) => {
    const order = trade.pine?.order
    if (order === undefined || trade.open) {
      result.push({ ...trade, index })
      return
    }
    const position = orders.get(order)
    if (!position) {
      const first = { ...trade, index, exits: [trade] }
      orders.set(order, first)
      result.push(first)
      return
    }
    position.exits!.push(trade)
    position.quantity += trade.quantity
    position.commission += trade.commission
    position.pnl += trade.pnl
    position.exitBar = trade.exitBar
    position.exitPrice = trade.exitPrice
  })
  for (const trade of trades) {
    if (!trade.open || !trade.pine) continue
    const position = orders.get(trade.pine.order)
    if (position) position.unclosed = trade.quantity
  }
  return result
}

export type Visit = (
  bar: number,
  held: number,
  average: number,
  realized: number,
  low: number,
  high: number,
  opening: boolean,
  possibleLow?: number,
  possibleHigh?: number,
) => boolean

// 只裁切有成交的边界根。进场前已经走完的路径段不能再用，出场以后同向的极值也不能用。
export function walkPine(position: Position, bars: TrialBars, snap: (price: number) => number, visit: Visit) {
  const { entryBar, entryPrice, exits } = position
  let held = position.quantity + (position.unclosed ?? 0)
  let realized = 0
  let next = 0
  for (let bar = entryBar; bar <= position.exitBar! && bar < bars.open.length; bar++) {
    const open = bars.open[bar]!
    const high = bars.high[bar]!
    const low = bars.low[bar]!
    let from = bar === entryBar ? position.pine!.entry : undefined
    // 开盘就全平的，离场价本来就是开盘价，照实际算；只平一部分的，余下的仍要过跳空判定。
    const flatAtOpen =
      !position.unclosed && exits!.slice(next).every((exit) => exit.exitBar === bar && exit.pine!.exit![0] === 0)
    if (!from && !flatAtOpen) {
      if (visit(bar, held, entryPrice, realized, snap(open), snap(open), true)) return
    }
    for (;;) {
      const exit = exits![next]?.exitBar === bar ? exits![next] : undefined
      const to = exit?.pine!.exit
      const start = from?.[0] ?? 0
      const end = to?.[0] ?? 4
      if (start < 4 && end > 0) {
        const a = from?.[1] ?? open
        const b = to?.[1] ?? bars.close?.[bar] ?? a
        let bottom = Math.min(a, b)
        let top = Math.max(a, b)
        // 与 broker.price_path 相同，等距先低。盘中离场时，对侧极值可能早于离场，也可能晚于离场。
        const uncertain = start === 0 && end < 4
        const highFirst = high - open < open - low
        if (!uncertain) {
          const highTurn = highFirst ? 1 : 2
          const lowTurn = highFirst ? 2 : 1
          if (start <= highTurn && highTurn < end) top = high
          if (start <= lowTurn && lowTurn < end) bottom = low
        }
        const possibleLow = uncertain && b > a ? low : bottom
        const possibleHigh = uncertain && b < a ? high : top
        if (
          visit(bar, held, entryPrice, realized, snap(bottom), snap(top), false, snap(possibleLow), snap(possibleHigh))
        )
          return
      }
      if (!exit) break
      realized += (exit.exitPrice! - entryPrice) * exit.quantity
      held -= exit.quantity
      if (++next === exits!.length) return
      from = to ?? undefined
    }
  }
}
