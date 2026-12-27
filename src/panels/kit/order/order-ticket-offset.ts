// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { D, parseDec, type Side } from '@katanaview/ledger'
import type { Text } from '../../../i18n/text'

// 下单面板的「价格 ⇄ 跳数」（照 TradingView 新版下单面板，用户 2026-12-17 截图）：价格框里右边写另一种读数，⇄ 换主输入。
// 入场价、触发价的跳数从最新价量（下单面板开多 / 开空两颗按钮共用一个框，2026-12-18 起不再按买一 / 卖一分）；止盈止损的跳数从入场价量，往该去的方向是正。
// 跳数 = (价 − 参考) ÷ 最小变动价位，十进制算，不经浮点；不在价位上的价四舍五入到最近的一跳（只是读数，价本身合不合法交给网关）。

export type TopOfBook = { bid: number | null; ask: number | null }
export type RefKind = 'ask' | 'bid' | 'last'

export const REF_NAMES: Record<RefKind, Text> = {
  ask: msg({ message: '卖一', context: 'offset ref' }),
  bid: msg({ message: '买一', context: 'offset ref' }),
  last: msg({ message: '最新', context: 'offset ref' }),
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

/** 按跳数填的止盈 / 止损换成价。 */
export function exitPriceAt(side: Side, leg: ExitLeg, entry: string, ticks: string, tick: string): string | null {
  const count = parseDec(ticks.trim())
  return count ? priceAtTicks(entry, count.times(exitSign(side, leg)).toFixed(), tick) : null
}

/** 跳数的写法：正数带「+」，0 就是 0。 */
export const signedTicks = (ticks: number) => (ticks > 0 ? `+${ticks}` : String(ticks))

/**
 * Converts a positive percentage offset from entry into a tick-aligned exit price (ATAS #844).
 * Returns null when entry, percent, or resulting price is non-positive or unparseable.
 */
export function exitPriceAtPercent(
  side: Side,
  leg: ExitLeg,
  entry: string,
  percent: string,
  tick: string,
): string | null {
  const base = parseDec(entry.trim())
  const pct = parseDec(percent.trim())
  if (!base || !base.gt(0) || !pct || !pct.gt(0)) return null
  const delta = base.times(pct).div(100).times(exitSign(side, leg))
  const raw = base.plus(delta)
  if (!raw.gt(0)) return null
  const size = tickOf(tick)
  if (!size) return raw.toFixed()
  const snapped = raw.div(size).integerValue(D.ROUND_HALF_UP).times(size)
  return snapped.gt(0) ? snapped.toFixed() : null
}

/**
 * Computes the signed percentage distance from entry toward the expected exit leg direction.
 * Returns a 2-decimal string or null when entry/price cannot be parsed.
 */
export function percentFromExit(side: Side, leg: ExitLeg, entry: string, price: string): string | null {
  const base = parseDec(entry.trim())
  const target = parseDec(price.trim())
  if (!base || !base.gt(0) || !target || !target.gt(0)) return null
  return target.minus(base).div(base).times(100).times(exitSign(side, leg)).toFixed(2)
}
