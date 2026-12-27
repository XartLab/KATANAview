// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Account } from '@katanaview/ledger'
import type { MarkSource } from './margin.ts'
import type { Venue } from './types.ts'

export type PickedPrice = { mark: string | null; markSource: MarkSource }

/**
 * 仓位按哪个价算，只在这里挑（#3255）。
 * - 估值、强平（value）：有标记价用标记价，没有用最新成交价；
 * - 风控限额拦单（long / short，仓位的方向）：两个价都有时取亏得多的那个，标记价晚到、走偏都不会把亏损藏起来。
 * 作废的标记价（断线重连后、新的一条到之前）场所不给，到这里就是没有。交易所场所的 lastPrice 就是标记价。
 */
export function pickPrice(
  venue: Venue | undefined,
  account: Account,
  ref: string,
  use: 'value' | 'long' | 'short',
): PickedPrice {
  const now = venue?.marketNow?.(account, ref)
  const last = venue?.lastPrice(account, ref) ?? null
  if (!now?.mark) return { mark: last, markSource: venue?.marketNow ? 'last' : 'mark' }
  const lastIsWorse =
    use !== 'value' && last !== null && (use === 'long' ? dec(last).lt(dec(now.mark)) : dec(last).gt(dec(now.mark)))
  return lastIsWorse ? { mark: last, markSource: 'last' } : { mark: now.mark, markSource: 'mark' }
}
