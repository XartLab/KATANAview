// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Account } from '@katanaview/ledger'
import type { MarkSource } from './margin.ts'
import type { Venue } from './types.ts'

/** live：这个价还在走。断线、作废的旧价是 false，照样估值，但不拿来强平。 */
export type PickedPrice = { mark: string | null; markSource: MarkSource; live: boolean; aged: boolean }

/**
 * 估名义用的价（#3255）：估值、强平、总敞口、集中度。有标记价用标记价，没有用最新成交价。
 * 作废的标记价（断线重连后、新的一条到之前）场所不给，到这里就是没有。交易所场所的 lastPrice 就是标记价。
 */
export function notionalPrice(
  venue: Venue | undefined,
  account: Account,
  ref: string,
  /** 判强平：用最近一个新价，不用只供显示的（起点以前的、迟到的）。 */
  judging = false,
): PickedPrice {
  const now = venue?.marketNow?.(account, ref)
  const live = now ? now.live : !venue?.marketNow
  const aged = now?.aged === true
  if (judging && now?.judge) return { mark: now.judge.price, markSource: now.judge.source, live, aged }
  if (now?.mark) return { mark: now.mark, markSource: 'mark', live, aged }
  return { mark: venue?.lastPrice(account, ref) ?? null, markSource: venue?.marketNow ? 'last' : 'mark', live, aged }
}

/**
 * 估亏损用的价：只给日亏限额和可用保证金。标记价、最新成交价里取亏得多的那个；断线后作废的旧标记价也算进来比，
 * 所以断线不会让可用变多。qty 是仓位的有符号数量。
 */
export function lossPrice(venue: Venue | undefined, account: Account, ref: string, qty: string): string | null {
  const now = venue?.marketNow?.(account, ref)
  const known = [venue?.lastPrice(account, ref), now?.mark, now?.oldMark].flatMap((price) => price ?? [])
  const short = dec(qty).isNegative()
  return known.reduce<string | null>(
    (worst, price) =>
      worst === null || (short ? dec(price).gt(dec(worst)) : dec(price).lt(dec(worst))) ? price : worst,
    null,
  )
}
