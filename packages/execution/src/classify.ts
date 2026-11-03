// SPDX-License-Identifier: AGPL-3.0-only
import { dec, exitLegOf, type Dec, type Order, type Side } from '@katanaview/ledger'
import { increasesPosition } from './risk/evaluate.ts'

// 按风险变化给交易动作分类（决策记录 0029 第 4 节）：交易锁「只许减仓」的判据。
// 全局交易锁、越限锁的「只许减仓」档（0021，仍用 risk/evaluate.ts 的 increasesPosition）、待确认订单的入队检查共用这里的结论，
// 不各写一份：这里的「会不会增加敞口」就是 increasesPosition，再往上加撤止损、改单、保护单、杠杆这几类它没有的动作。
// 纯函数，数据由 Gateway 从台账里取了传进来；分类拿不准、算不出一律按「增加」处理，锁着时拒，不静默放行。

/** increase：开仓、加仓、反手、撤止损这类让敞口变大或把保护拿掉的；reduce：让敞口变小的；neutral：不改变敞口的（撤入场单、撤止盈）。 */
export type RiskChange = 'increase' | 'reduce' | 'neutral'

/** 一张会成交的单：括号单（带止盈止损）的出场腿成交后可能开出反向仓位，整张按增加算。 */
export type PlaceIntent = { side: Side; qty: Dec; withExits: boolean }

/** 下单、反手、接受待确认订单：成交后绝对持仓变大或换边是增加；方向相反且不超过「持仓 − 已挂的同向减仓单」是减少。 */
export function classifyPlace(intent: PlaceIntent, net: Dec, resting: Dec): RiskChange {
  if (intent.withExits) return 'increase'
  return increasesPosition(intent, net, resting) ? 'increase' : 'reduce'
}

/** 撤单：撤止损（出场腿里的 stop、stop_limit）是把保护拿掉，算增加；撤入场单、撤止盈单、撤别的挂单不增加。 */
export function classifyCancel(order: Pick<Order, 'commentMark' | 'type'>): RiskChange {
  const leg = exitLegOf(order)
  if (leg !== null && (leg.leg === 'stopLoss' || order.type === 'stop' || order.type === 'stop_limit'))
    return 'increase'
  return 'neutral'
}

export type AmendPatch = { qty?: Dec; price?: Dec; stopPrice?: Dec }

/**
 * 改单：按改后的单重新分类，只有改动让敞口变大才算增加。
 * 出场单：量变大、把止损挪远（卖出止损往下、买入止损往上）是增加，缩量与挪近放行；
 * 普通的单：改后会增加敞口，而改之前不增加或这次加量，是增加；缩量、只改价的入场单不增加敞口。
 */
export function classifyAmend(
  order: Pick<Order, 'side' | 'type' | 'commentMark' | 'qty' | 'filledQty' | 'stopPrice'>,
  patch: AmendPatch,
  net: Dec,
  resting: Dec,
): RiskChange {
  const left = dec(order.qty).minus(dec(order.filledQty))
  const grows = patch.qty !== undefined && patch.qty.minus(dec(order.filledQty)).gt(left)
  const leg = exitLegOf(order)
  if (leg !== null) {
    if (grows) return 'increase'
    if (
      patch.stopPrice !== undefined &&
      order.stopPrice !== null &&
      (leg.leg === 'stopLoss' || order.type === 'stop')
    ) {
      const old = dec(order.stopPrice)
      const farther = order.side === 'sell' ? patch.stopPrice.lt(old) : patch.stopPrice.gt(old)
      if (farther) return 'increase'
    }
    return 'neutral'
  }
  const after = patch.qty === undefined ? left : patch.qty.minus(dec(order.filledQty))
  const increasesAfter = increasesPosition({ side: order.side, qty: after }, net, resting)
  if (!increasesAfter) return 'reduce'
  const increasesBefore = increasesPosition({ side: order.side, qty: left }, net, resting)
  return increasesBefore && !grows ? 'neutral' : 'increase'
}

/** 持仓上的止盈止损（保护单）一边的设置：字符串是设置，null 是撤掉，不给是不动。 */
export type ProtectionLegChange = { current: Dec | null; next: Dec | null | undefined }

/**
 * 设保护单：新设或收紧是减少；移除止损、放松止损（长仓往下挪、空仓往上挪）是增加。
 * 止盈只决定在哪儿落袋，改它不影响敞口，不算增加。
 */
export function classifyProtection(stopLoss: ProtectionLegChange, long: boolean): RiskChange {
  const { current, next } = stopLoss
  if (next === undefined) return 'neutral'
  if (current === null) return next === null ? 'neutral' : 'reduce'
  if (next === null) return 'increase'
  const loosened = long ? next.lt(current) : next.gt(current)
  return loosened ? 'increase' : 'reduce'
}

/** 改杠杆 / 保证金模式：提高杠杆、改保证金模式是增加；降低杠杆不增加。 */
export function classifyMargin(
  current: { mode: string; leverage: number },
  change: { kind: 'leverage'; leverage: number } | { kind: 'mode'; mode: string },
): RiskChange {
  if (change.kind === 'mode') return change.mode === current.mode ? 'neutral' : 'increase'
  if (change.leverage > current.leverage) return 'increase'
  return change.leverage < current.leverage ? 'reduce' : 'neutral'
}
