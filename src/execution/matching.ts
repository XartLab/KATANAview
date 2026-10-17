// SPDX-License-Identifier: AGPL-3.0-only
import { D, ZERO, type Dec } from '../ledger/num'
import type { OrderType, Side } from '../ledger/types'

// 回放撮合的规则（纯函数，决策记录 0016）：用回放到的真实逐笔成交撮合，不按 K 线的开高低收猜。
// 一笔逐笔成交（print）按提交次序依次分给在场的委托，每笔成交的量只有一份，分完就没了（部分成交就是这么来的）。
// 规则的参照（2026-10-11 读；读不到的标「待核对」，不当成事实写）：
// - TradingView Broker emulator 帮助页：限价单有两种成交方式，「按委托价成交」与「价格越过一个最小价位才成交」；
//   滑点是「加在市价单与止损单成交价上的跳数」；执行时机可设「下一笔」。帮助页没写触价算不算成交、止损限价怎么走、
//   盘中顺序（它按 K 线），所以这几处不是它的规则。
// - NinjaTrader 论坛里官方人员说：回测的保守算法是「限价单只有价格被穿过才成交」；实时模拟与市场回放的成交
//   「用户不能改」「回放与实时的行为应当一致」。具体的模拟规则没有文档可查，**待核对**。
// - ATAS 的模拟撮合帮助里没有写成交规则，**待核对**。
// 所以下面每一条是我们自己定的，写在这里并逐条有单测（matching.test.ts）：
//  1. 只有提交时刻**之后**的逐笔参与（同一毫秒的不算：提交的那一刻成交了什么我们不知道先后）。
//  2. 市价：从下一笔起，按每笔的成交价吃掉每笔的量，直到成交完；买加滑点、卖减滑点。
//  3. 限价，委托价已经跨过当时的对手价（买单 ≥ 成交前的卖一，卖单 ≤ 成交前的买一，叫「可立即成交」）：
//     当 taker 成交，价格是这笔的成交价（不会差过委托价；差过就这笔不成，等下一笔）。没有成交前报价就当不可立即成交。
//  4. 限价，挂着等：成交价**穿过**委托价才成交（买单 < 委托价，卖单 > 委托价），按委托价成交，当 maker。
//     刚好成交在委托价上不算（排在队尾的我们不知道排在哪里，保守）；账户可以改成「触价就成交」（limitTouchFills）。
//  5. 止损（买：成交价 ≥ 触发价；卖：≤）：触发的那一笔起变成市价单，触发那笔本身也参与，按那笔的成交价（跳空会比触发价差）
//     加滑点吃量。触发以后即使成交价回头也不会撤。
//  6. 止损限价：同样触发，触发的那一笔起变成限价单，按 3、4 走。
//  7. 部分成交：每笔最多吃它剩下的量；量按最小数量步长向下取整，取整成 0 就不成。
//  8. 滑点第一版默认 0 个价位。

export type PrintSide = 'buy' | 'sell' | 'unknown'
export type Print = {
  id: string
  time: number
  price: Dec
  amount: Dec
  side: PrintSide
  /** 这笔成交前的买一、卖一价；数据源没给就是 null。 */
  bid: Dec | null
  ask: Dec | null
}

/** 场所里一张在场的委托。filled、triggered 由撮合直接改。 */
export type EngineOrder = {
  id: string
  side: Side
  type: OrderType
  qty: Dec
  filled: Dec
  limit: Dec | null
  stop: Dec | null
  triggered: boolean
  /** 严格晚于它的逐笔才参与。 */
  activeFrom: number
  /** 提交次序：同一笔逐笔上先来的先吃。 */
  seq: number
}

export type EngineFill = {
  orderId: string
  printId: string
  time: number
  price: Dec
  qty: Dec
  liquidity: 'maker' | 'taker'
}

export type MatchRules = {
  tickSize: Dec
  /** 0 是不取整。 */
  qtyStep: Dec
  /** 市价单与止损单成交价上加的跳数（买加卖减）。 */
  slippageTicks: number
  /** 成交价刚好在委托价上算不算成交。 */
  limitTouchFills: boolean
}

export const remaining = (order: EngineOrder): Dec => order.qty.minus(order.filled)

const floorToStep = (value: Dec, step: Dec): Dec =>
  step.isZero() ? value : value.div(step).integerValue(D.ROUND_FLOOR).times(step)

/**
 * 拿一笔逐笔成交去撮合在场的委托（按 seq 从小到大）。room 给出这张委托现在最多还能成交多少（括号单的出场单受入场单
 * 已成交量约束，一张成交了另一张的额度也跟着少）；返回这一笔上的成交。会改 order.filled 与 order.triggered。
 */
export function matchPrint(
  orders: readonly EngineOrder[],
  print: Print,
  rules: MatchRules,
  room: (order: EngineOrder) => Dec = remaining,
): EngineFill[] {
  const fills: EngineFill[] = []
  let available = print.amount
  const slip = rules.tickSize.times(rules.slippageTicks)
  for (const order of [...orders].sort((a, b) => a.seq - b.seq)) {
    if (print.time <= order.activeFrom) continue
    const left = remaining(order)
    if (left.lte(0)) continue
    const cap = room(order)
    if (cap.lte(0)) continue
    const buy = order.side === 'buy'

    let market = order.type === 'market'
    let limit = order.type === 'limit' ? order.limit : null
    if (order.type === 'stop' || order.type === 'stop_limit') {
      if (!order.triggered) {
        const hit = buy ? print.price.gte(order.stop!) : print.price.lte(order.stop!)
        if (!hit) continue
        order.triggered = true
      }
      if (order.type === 'stop') market = true
      else limit = order.limit
    }

    // 量分完了，触发仍要判（价格到过触发价就是触发了），只是这一笔没有量可吃。
    if (available.lte(0)) continue

    let price: Dec
    let liquidity: 'maker' | 'taker'
    if (market) {
      price = buy ? print.price.plus(slip) : print.price.minus(slip)
      liquidity = 'taker'
    } else {
      const l = limit!
      const marketable = buy ? print.ask !== null && l.gte(print.ask) : print.bid !== null && l.lte(print.bid)
      if (marketable) {
        if (buy ? print.price.gt(l) : print.price.lt(l)) continue
        price = print.price
        liquidity = 'taker'
      } else {
        const through = buy
          ? rules.limitTouchFills
            ? print.price.lte(l)
            : print.price.lt(l)
          : rules.limitTouchFills
            ? print.price.gte(l)
            : print.price.gt(l)
        if (!through) continue
        price = l
        liquidity = 'maker'
      }
    }

    let qty = left
    if (cap.lt(qty)) qty = cap
    if (available.lt(qty)) qty = available
    qty = floorToStep(qty, rules.qtyStep)
    if (qty.lte(ZERO)) continue
    order.filled = order.filled.plus(qty)
    available = available.minus(qty)
    fills.push({ orderId: order.id, printId: print.id, time: print.time, price, qty, liquidity })
  }
  return fills
}
