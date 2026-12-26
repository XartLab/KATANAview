// SPDX-License-Identifier: AGPL-3.0-only
import { dec } from '@katanaview/ledger'
import { at } from './at.ts'
import type { StrategyBar, StrategyFill, StrategyResult, StrategySettings, StrategyTrade } from './strategy-sim.ts'

// 同向调仓按净变化量算（#1105，决策记录 0065）。脚本接口只有进和平，动量策略调仓只能写成「全平再全开」，simulateStrategy 照做，
// 两腿都收手续费和滑点；引擎按仓位差下单，只收差的那部分。这里在模拟成交之后改账，不动撮合：
//  N1. 前一笔由信号平掉，同一根 K 线上同一个信号又同方向进场，就是调仓。两腿重叠的数量没有成交，只留差的那部分，原价、原费率。
//  N2. 接起来的几笔并成一笔：从空仓进场到全部平掉才算一笔平仓；均价按实际买进、卖出的量算，数量是一共进场的量。
//  N3. 反手、换了信号、止损止盈和到期出场不并；没有调仓时原样交回同一份结果。
//  N4. A 股不做：有最低佣金、印花税和 T+1，差额成交不是这么算的。
//  N5. 只改账，不重新决定数量：按权益百分比定数量的策略，数量仍是按多扣了成本的权益算出来的，会略小。

const minus = (a: number, b: number) =>
  dec(String(a))
    .minus(dec(String(b)))
    .toNumber()

export function netRebalance(
  bars: readonly StrategyBar[],
  result: StrategyResult,
  settings: StrategySettings,
): StrategyResult {
  if (settings.ashare) return result
  const { trades } = result
  const joined = trades.map((trade, index) => {
    const before = trades[index - 1]
    return (
      before !== undefined &&
      before.exitReason === 'signal' &&
      before.exitBar === trade.entryBar &&
      before.side === trade.side &&
      before.signal === trade.signal &&
      before.exitSignal === trade.signal
    )
  })
  if (!joined.includes(true)) return result

  // N2：原来第几笔 → 并完第几笔。
  let last = -1
  const groupOf = joined.map((join) => (join ? last : ++last))

  // N1：抵掉重叠的数量。前一笔最后一次出场，对后一笔第一次进场。
  const lastExit = new Map<number, StrategyFill>()
  const firstEntry = new Map<number, StrategyFill>()
  for (const fill of result.fills) {
    if (fill.role === 'exit') lastExit.set(fill.trade, fill)
    else if (!firstEntry.has(fill.trade)) firstEntry.set(fill.trade, fill)
  }
  const offset = new Map<StrategyFill, number>()
  let saved = 0
  joined.forEach((join, index) => {
    const exit = lastExit.get(index - 1)
    const entry = firstEntry.get(index)
    if (!join || !exit || !entry) return
    const both = Math.min(exit.qty, entry.qty)
    offset.set(exit, both)
    offset.set(entry, (offset.get(entry) ?? 0) + both)
    saved += 2 * both
  })
  const fills = result.fills.flatMap((fill) => {
    const qty = minus(fill.qty, offset.get(fill) ?? 0)
    if (qty <= 0) return []
    return [{ ...fill, qty, commission: (fill.commission * qty) / fill.qty, trade: at(groupOf, fill.trade) }]
  })

  const merged: StrategyTrade[] = []
  trades.forEach((trade, index) => {
    const first = joined[index] ? merged.pop()! : null
    merged.push(
      first
        ? { ...trade, id: first.id, entryBar: first.entryBar, entryTime: first.entryTime, maxRunup: 0, maxDrawdown: 0 }
        : { ...trade, id: merged.length },
    )
  })
  const legs = merged.map(() => ({ entered: 0, entryCost: 0, exited: 0, exitValue: 0, commission: 0 }))
  const joins = new Set(groupOf.filter((_, index) => joined[index]))

  // 重走一遍账：现金、持仓、每根的权益，和并过的那几笔每根的浮盈浮亏（含中途减仓已经落袋的）。
  let cash = settings.initialCapital
  let position = 0
  let next = 0
  let current = -1
  const equity = bars.map((bar, index) => {
    for (; next < fills.length && at(fills, next).bar === index; next++) {
      const fill = at(fills, next)
      const value = fill.qty * fill.price
      const leg = at(legs, fill.trade)
      current = fill.trade
      leg.commission += fill.commission
      if (fill.role === 'entry') {
        leg.entered += fill.qty
        leg.entryCost += value
      } else {
        leg.exited += fill.qty
        leg.exitValue += value
      }
      cash += (fill.side === 'buy' ? -value : value) - fill.commission
      position = minus(position, fill.side === 'buy' ? -fill.qty : fill.qty)
    }
    if (position !== 0 && joins.has(current)) {
      const trade = at(merged, current)
      const leg = at(legs, current)
      const sign = trade.side === 'long' ? 1 : -1
      const [good, bad] = trade.side === 'long' ? [bar.high, bar.low] : [bar.low, bar.high]
      const paper = (price: number) => sign * (leg.exitValue - leg.entryCost) + position * price
      trade.maxRunup = Math.max(trade.maxRunup, paper(good))
      trade.maxDrawdown = Math.min(trade.maxDrawdown, paper(bad))
    }
    return cash + position * bar.close
  })

  const lastClose = bars.at(-1)?.close ?? 0
  for (const index of joins) {
    const trade = at(merged, index)
    const { entered, entryCost, exited, exitValue, commission } = at(legs, index)
    const sign = trade.side === 'long' ? 1 : -1
    trade.quantity = entered
    trade.entryPrice = entryCost / entered
    trade.exitPrice = exited > 0 ? exitValue / exited : null
    trade.commission = commission
    trade.pnl = sign * (exitValue - entryCost + (trade.open ? (entered - exited) * lastClose : 0)) - commission
  }
  const slip = Number(settings.tickSize) * settings.slippageTicks
  return {
    ...result,
    trades: merged,
    fills,
    equity,
    costs: {
      ...result.costs,
      commission: fills.reduce((total, fill) => total + fill.commission, 0),
      slippage: Math.max(0, result.costs.slippage - saved * slip),
    },
  }
}
