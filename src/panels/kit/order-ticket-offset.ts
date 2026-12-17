// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { D, parseDec, type OrderType, type Side } from '@katanaview/ledger'
import type { Text } from '../../i18n/text'

// 下单面板的「价格 ⇄ 跳数」（照 TradingView 新版下单面板，用户 2026-12-17 截图）：价格框里右边写另一种读数，⇄ 换主输入。
// 入场价的跳数从参考价量：买看卖一、卖看买一（没有盘口用最新价）；止盈止损的跳数从入场价量，往赚钱的方向是正。
// 跳数 = (价 − 参考) ÷ 最小变动价位，十进制算，不经浮点；不在价位上的价四舍五入到最近的一跳（只是读数，价本身合不合法交给网关）。

export type TopOfBook = { bid: number | null; ask: number | null }
export type RefKind = 'ask' | 'bid' | 'last'

export const REF_NAMES: Record<RefKind, Text> = {
  ask: msg({ message: '卖一', context: 'offset ref' }),
  bid: msg({ message: '买一', context: 'offset ref' }),
  last: msg({ message: '最新', context: 'offset ref' }),
}

/** 入场价的参考：买单看卖一、卖单看买一；那一边没有价用最新价；都没有是 null。 */
export function entryRef(
  side: Side,
  book: TopOfBook | null,
  last: string | null,
): { kind: RefKind; price: string } | null {
  const quote = side === 'buy' ? book?.ask : book?.bid
  if (quote !== null && quote !== undefined && quote > 0)
    return { kind: side === 'buy' ? 'ask' : 'bid', price: String(quote) }
  return last !== null && parseDec(last)?.gt(0) ? { kind: 'last', price: last } : null
}

const tickOf = (tick: string) => {
  const size = parseDec(tick)
  return size && size.gt(0) ? size : null
}

/** 价离参考价几跳（带正负）；价或参考读不出、价位是 0 是 null。 */
export function ticksFrom(price: string, ref: string, tick: string): number | null {
  const value = parseDec(price.trim())
  const base = parseDec(ref)
  const size = tickOf(tick)
  if (!value || !base || !size) return null
  return value.minus(base).div(size).integerValue(D.ROUND_HALF_UP).toNumber()
}

/** 参考价加几跳；跳数读不出（空、不是整数）是 null。 */
export function priceAtTicks(ref: string, ticks: string, tick: string): string | null {
  const count = parseDec(ticks.trim())
  const base = parseDec(ref)
  const size = tickOf(tick)
  if (!count || !count.isInteger() || !base || !size) return null
  return base.plus(count.times(size)).toFixed()
}

export type ExitLeg = 'takeProfit' | 'stopLoss'

/** 出场腿往哪边算正：多单止盈在上、止损在下，空单反过来。 */
const exitSign = (side: Side, leg: ExitLeg) => (side === 'buy' ? 1 : -1) * (leg === 'takeProfit' ? 1 : -1)

/** 止盈 / 止损离入场价几跳，往它该去的那边是正（照 TradingView：止盈 75 ticks、止损 25 ticks 都写正数）。 */
export function exitTicks(side: Side, leg: ExitLeg, price: string, entry: string, tick: string): number | null {
  const ticks = ticksFrom(price, entry, tick)
  return ticks === null ? null : ticks * exitSign(side, leg)
}

/** 按跳数填的止盈 / 止损换成价。 */
export function exitPriceAt(side: Side, leg: ExitLeg, entry: string, ticks: string, tick: string): string | null {
  const count = parseDec(ticks.trim())
  return count ? priceAtTicks(entry, count.times(exitSign(side, leg)).toFixed(), tick) : null
}

/** 跳数的写法：正数带「+」，0 就是 0。 */
export const signedTicks = (ticks: number) => (ticks > 0 ? `+${ticks}` : String(ticks))

/** 哪些订单类型的入场价能按跳数填：限价、止损（触发价）、止损限价（限价）。 */
export const offsetsEntry = (type: OrderType) => type !== 'market'
