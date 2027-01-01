// SPDX-License-Identifier: AGPL-3.0-only
import { D } from '@katanaview/ledger'
import { at } from './at.ts'
import {
  barEnds,
  chargesBetween,
  fundingMeter,
  type FundingCharge,
  type FundingResult,
  type FundingSettings,
} from './funding.ts'
import type { StrategyBar, StrategyFill, StrategyResult, StrategySettings, StrategyTrade } from './strategy-sim.ts'

// 同向调仓按净变化量算（#1105，决策记录 0065）。脚本接口只有进和平，动量策略调仓只能写成「全平再全开」，simulateStrategy 照做，
// 两腿都收手续费和滑点；引擎按仓位差下单，只收差的那部分。这里在模拟成交之后改账，不动撮合：
//  N1. 前一笔由信号平掉，还没平完就下了同一个信号、同方向的进场单，就是调仓。两腿重叠的数量没有成交，只留差的那部分，原价、原费率。
//  N2. 接起来的几笔并成一笔：从空仓进场到全部平掉才算一笔平仓；均价按实际买进、卖出的量算，数量是一共进场的量。
//  N3. 反手、换了信号、止损止盈和到期出场不并；没有调仓时原样交回同一份结果。
//  N4. A 股不做：有最低佣金、印花税和 T+1，差额成交不是这么算的。
//  N6. 资金费按抵完以后的持仓重新结算一遍：同一期付两回的不多收，平掉到补回来之间漏掉的补上。
//  N7. 每根的权益只用到那一根为止的成交算。平仓成交了、补进场的还没轮到，那一根就是空着的，抵掉的钱等补进场成交了才加回来；
//      不然后面的成交量会改前面的权益，样本外就漏进了样本内（决策记录 0065）。
//  N5. 只改账，不重新决定数量：按权益百分比定数量的策略，数量仍是按多扣了成本的权益算出来的，会略小。

function minus(a: number, b: number): number {
  // 首笔累加、整笔抵消和未参与调仓的成交都能直接得出精确数量。
  if (a === b) return 0
  if (a === 0) return -b
  if (b === 0) return a
  return new D(a).minus(b).toNumber()
}

/** 历史盖不盖得住抵完以后的持仓：平掉到补回来之间也算拿着，那几期少了也是缺。 */
function coverage(
  bars: readonly StrategyBar[],
  fills: readonly StrategyFill[],
  funding: FundingSettings,
  end: number,
): FundingResult {
  const meter = fundingMeter(bars, funding)
  for (const fill of fills) {
    const time = fill.settledAt ?? fill.time
    meter.settle(time)
    meter.fill(fill.trade, fill.side === 'buy' ? fill.qty : -fill.qty, time)
  }
  meter.settle(end - 1)
  return meter.finish(end)
}

// 部分成交每补一笔都要重算抵扣，前面各笔的累计量和抵完的余量通常没变。
type Difference = { a: number; b: number; value: number }
const totals = new WeakMap<StrategyFill, Difference>()
const balances = new WeakMap<StrategyFill, Difference>()

function difference(cache: WeakMap<StrategyFill, Difference>, fill: StrategyFill, a: number, b: number) {
  const last = cache.get(fill)
  if (last && last.a === a && last.b === b) return last.value
  const value = minus(a, b)
  cache.set(fill, { a, b, value })
  return value
}

/** 两边重叠的数量，都从最后成交的往前抵。 */
function overlap(...legs: readonly [StrategyFill[], StrategyFill[]]): Map<StrategyFill, number> {
  const total = (leg: StrategyFill[]) =>
    leg.reduce((sum, fill) => (sum === 0 ? fill.qty : difference(totals, fill, sum, -fill.qty)), 0)
  const both = Math.min(...legs.map(total))
  const offset = new Map<StrategyFill, number>()
  for (const leg of legs) {
    let left = both
    for (let i = leg.length - 1; i >= 0 && left > 0; i--) {
      const fill = at(leg, i)
      const cut = Math.min(left, fill.qty)
      if (cut > 0) offset.set(fill, cut)
      if (left === cut) break
      left = difference(balances, fill, left, cut)
    }
  }
  return offset
}

/** N1：next 是接着 before 的调仓。placed 是 next 的进场单在哪根收盘下的。 */
export const rejoins = (before: StrategyTrade, next: StrategyTrade, placed: number): boolean =>
  before.exitReason === 'signal' &&
  before.exitBar !== null &&
  before.exitBar > placed &&
  before.side === next.side &&
  before.signal === next.signal &&
  before.exitSignal === next.signal

/** 一次调仓抵掉的钱：price 是买卖价差那部分，fee 是手续费，charges 是跨根调仓时中间那几期补上的资金费。 */
type Refund = { price: number; fee: number; charges: FundingCharge[] }
export function refundOf(
  bars: readonly StrategyBar[],
  exits: StrategyFill[],
  entries: StrategyFill[],
  funding: FundingSettings | undefined,
  trade: number,
): Refund {
  let price = 0
  let fee = 0
  const cuts = overlap(exits, entries)
  for (const [fill, qty] of cuts) {
    price += (fill.side === 'buy' ? qty : -qty) * fill.price
    fee += (fill.commission * qty) / fill.qty
  }
  // 抵掉的那部分等于一直拿着，平掉到补回来之间的资金费也要补。
  if (!funding || cuts.size === 0) return { price, fee, charges: [] }
  const held = [...cuts]
    .map(([fill, qty]) => ({ time: fill.settledAt ?? fill.time, qty: fill.side === 'buy' ? -qty : qty }))
    .sort((a, b) => a.time - b.time)
  return { price, fee, charges: chargesBetween(bars, funding.rows, trade, held) }
}

export function netRebalance(
  bars: readonly StrategyBar[],
  result: StrategyResult,
  settings: StrategySettings,
): StrategyResult {
  if (settings.ashare) return result
  const { trades } = result
  // N1：每笔的进场单是哪根收盘下的。
  const orderedAt = trades.map(() => Number.POSITIVE_INFINITY)
  for (const { trade, placed } of result.fills) if (placed !== undefined) orderedAt[trade] = placed
  const joined = trades.map((trade, index) => {
    const before = trades[index - 1]
    return before !== undefined && rejoins(before, trade, at(orderedAt, index))
  })
  if (!joined.includes(true)) return result

  // N2：原来第几笔 → 并完第几笔。
  let last = -1
  const groupOf = joined.map((join) => (join ? last : ++last))

  // N1：抵掉重叠的数量。一张单可能分几次、跨几根成交，两边都从最后成交的往前抵，留下最先成交的那些。
  // 减仓因此跟直接下差额那张单一样；加仓要等平完才轮到，价格是平完那一刻的，比直接下单晚一点。
  const exits = new Map<number, StrategyFill[]>()
  const entries = new Map<number, StrategyFill[]>()
  for (const fill of result.fills) {
    const legs = fill.role === 'exit' ? exits : entries
    const leg = legs.get(fill.trade)
    if (leg) leg.push(fill)
    else legs.set(fill.trade, [fill])
  }
  /** 到 until 那根为止，第 index 笔的进场和前一笔的平仓。 */
  const legsOf = (index: number, until: number): [StrategyFill[], StrategyFill[]] => {
    const ordered = at(orderedAt, index)
    return [
      (exits.get(index - 1) ?? []).filter((fill) => fill.bar > ordered),
      (entries.get(index) ?? []).filter((fill) => fill.bar <= until),
    ]
  }
  const offset = new Map(
    joined.flatMap((join, index) => (join ? [...overlap(...legsOf(index, Number.POSITIVE_INFINITY))] : [])),
  )
  const saved = [...offset.values()].reduce((sum, qty) => sum + qty, 0)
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
  const legs = merged.map(() => ({ entered: 0, entryCost: 0, exited: 0, exitValue: 0, commission: 0, funding: 0 }))
  const joins = new Set(groupOf.filter((_, index) => joined[index]))

  // 重走一遍账：现金、持仓、每根的权益（N7：照原样的成交记，抵掉的另加），和并过的那几笔每根的浮盈浮亏（含中途减仓已经落袋的）。
  for (const fill of fills) {
    const leg = at(legs, fill.trade)
    const value = fill.qty * fill.price
    leg.commission += fill.commission
    if (fill.role === 'entry') {
      leg.entered += fill.qty
      leg.entryCost += value
    } else {
      leg.exited += fill.qty
      leg.exitValue += value
    }
  }
  let cash = settings.initialCapital
  let position = 0
  let next = 0
  let current = -1
  /** 每笔到这一根为止买卖的现金进出，不含手续费。 */
  const flows = merged.map(() => 0)
  /** 每次调仓到这一根为止抵掉的。 */
  const refunds = new Map<number, Refund>()
  const amountOf = (charges: readonly FundingCharge[]) => charges.reduce((sum, charge) => sum + charge.amount, 0)
  let back = 0
  const charged: FundingCharge[] = []
  const meter = settings.funding ? fundingMeter(bars, settings.funding) : null
  const settle = (until: number) => {
    for (const charge of meter?.settle(until) ?? []) {
      const { trade, amount } = charge
      charged.push(charge)
      cash += amount
      at(legs, trade).funding += amount
    }
  }
  const ends = barEnds(bars)
  const equity = bars.map((bar, index) => {
    const first = next
    while (next < result.fills.length && at(result.fills, next).bar === index) next++
    const now = result.fills.slice(first, next)
    for (const id of new Set(
      now.filter((fill) => fill.role === 'entry' && at(joined, fill.trade)).map((f) => f.trade),
    )) {
      const group = at(groupOf, id)
      const now = refundOf(bars, ...legsOf(id, index), settings.funding, group)
      const { price, fee, charges } = now
      const was: Refund = refunds.get(id) ?? { price: 0, fee: 0, charges: [] }
      const paid = amountOf(charges) - amountOf(was.charges)
      flows[group] = at(flows, group) + price - was.price
      at(legs, group).funding += paid
      back += price - was.price + fee - was.fee + paid
      refunds.set(id, now)
    }
    for (const fill of now) {
      current = at(groupOf, fill.trade)
      const sign = fill.side === 'buy' ? 1 : -1
      const time = fill.settledAt ?? fill.time
      settle(time)
      meter?.fill(current, sign * fill.qty, time)
      flows[current] = at(flows, current) - sign * fill.qty * fill.price
      cash -= sign * fill.qty * fill.price + fill.commission
      position = minus(position, -sign * fill.qty)
    }
    settle(at(ends, index) - 1)
    if (position !== 0 && joins.has(current)) {
      const trade = at(merged, current)
      const [good, bad] = trade.side === 'long' ? [bar.high, bar.low] : [bar.low, bar.high]
      const paper = (price: number) => at(flows, current) + position * price
      trade.maxRunup = Math.max(trade.maxRunup, paper(good))
      trade.maxDrawdown = Math.min(trade.maxDrawdown, paper(bad))
    }
    return result.ruined && index >= result.ruined.bar ? 0 : cash + back + position * bar.close
  })

  const lastClose = bars.at(-1)?.close ?? 0
  for (const index of joins) {
    const trade = at(merged, index)
    const { entered, entryCost, exited, exitValue, commission, funding } = at(legs, index)
    const sign = trade.side === 'long' ? 1 : -1
    trade.quantity = entered
    trade.entryPrice = entryCost / entered
    trade.exitPrice = exited > 0 ? exitValue / exited : null
    trade.commission = commission
    trade.pnl =
      sign * (exitValue - entryCost + (trade.open ? (entered - exited) * lastClose : 0)) - commission + funding
    if (trade.exitReason === 'ruined' || (result.ruined && index === merged.length - 1))
      trade.pnl += result.ruined!.short
  }
  const funding = settings.funding ? coverage(bars, fills, settings.funding, at(ends, bars.length - 1)) : undefined
  if (funding?.kind === 'ok') {
    funding.charges = [...charged, ...[...refunds.values()].flatMap(({ charges }) => charges)].sort(
      (a, b) => a.bar - b.bar,
    )
  }
  const slip = Number(settings.tickSize) * settings.slippageTicks
  return {
    ...result,
    trades: merged,
    fills,
    equity,
    ...(funding ? { funding } : {}),
    costs: {
      ...result.costs,
      commission: fills.reduce((total, fill) => total + fill.commission, 0),
      slippage: Math.max(0, result.costs.slippage - saved * slip),
    },
  }
}
