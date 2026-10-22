// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation, Trade } from '@katanaview/chart'
import { tapeRows } from '../tape/tape-model'

// 成交与强平的模型，照 OpenMarket 的 Trade & Liquidations（2026-10-09 读自其用户指南 Terminal › Trade and Liquidations）：
// - 成交按主动单合成一行（同一毫秒、同一方向、连续的几笔，跟磁带的累计成交同一个算法），强平一笔一行。
// - 金额是美元（数量 × 价格），四道门槛分四档：不到第一道的不显示（#131 决定 2），档越高底色越深，最后一档行加高。
//   门槛乘倍数（OpenMarket 的 Multiplier）。
// - bps 差只有成交有：跟上一单（更早的那一行，没过门槛的也算）的价比，(价差 ÷ 上一单的价) × 10000，绝对值不到 0.5 不写。
// - 多久以前：不到 1 秒写 now，再往后 5s、2m、1h。

export type FlowSection = 'trades' | 'liquidations'

/** 一行：一张主动单或一笔强平。side 是成交的主动方或强平单的方向；tier 是第几档（1–4）。 */
export type FlowRow = {
  id: string
  time: number
  side: Trade['side']
  price: number
  notional: number
  bps: number | null
  tier: number
}

/** OpenMarket 的默认门槛（美元）。 */
export const TRADE_TIERS = [500, 1_300, 5_000, 50_000] as const
export const LIQUIDATION_TIERS = [250, 500, 1_000, 10_000] as const

/** 门槛乘倍数，从小到大。 */
export const scaledTiers = (tiers: readonly number[], multiplier: number) =>
  tiers.map((tier) => tier * multiplier).sort((a, b) => a - b)

/** 第几档：不到第一道门槛是 0，到第 k 道是 k。 */
export function tierOf(notional: number, tiers: readonly number[]): number {
  let tier = 0
  while (tier < tiers.length && notional >= tiers[tier]) tier++
  return tier
}

/** 成交（最新的在前）→ 行（最新的在前）：合成主动单，算 bps 差，不到第一道门槛的不要。 */
export function tradeRows(trades: readonly Trade[], tiers: readonly number[]): FlowRow[] {
  const orders = tapeRows(trades, true)
  const out: FlowRow[] = []
  for (let index = 0; index < orders.length; index++) {
    const order = orders[index]
    const tier = tierOf(order.notional, tiers)
    if (tier === 0) continue
    const previous = orders[index + 1]
    const bps = previous ? ((order.price - previous.price) / previous.price) * 10_000 : null
    out.push({
      id: order.id,
      time: order.time,
      side: order.side,
      price: order.price,
      notional: order.notional,
      bps,
      tier,
    })
  }
  return out
}

/** 强平（最新的在前）→ 行（最新的在前），不到第一道门槛的不要。 */
export function liquidationRows(items: readonly Liquidation[], tiers: readonly number[]): FlowRow[] {
  const out: FlowRow[] = []
  for (const item of items) {
    const notional = item.amount * item.price
    const tier = tierOf(notional, tiers)
    if (tier > 0)
      out.push({ id: item.id, time: item.time, side: item.side, price: item.price, notional, bps: null, tier })
  }
  return out
}

/** bps 差的写法：+0.6 bps、−12 bps；不到 0.5 或没有上一单时不写（null）。 */
export function bpsText(bps: number | null): string | null {
  if (bps === null || Math.abs(bps) < 0.5) return null
  const size = Math.abs(bps)
  return `${bps > 0 ? '+' : '−'}${size < 10 ? size.toFixed(1) : size.toFixed(0)} bps`
}

/** 多久以前：不到 1 秒 now，再往后 5s、2m、1h。 */
export function agoText(elapsed: number): string {
  if (elapsed < 1_000) return 'now'
  if (elapsed < 60_000) return `${Math.floor(elapsed / 1_000)}s`
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`
  return `${Math.floor(elapsed / 3_600_000)}h`
}

/** 把新来的（时间升序）并进已有的（最新的在前），按 id 去重，最多留 max 个。 */
export function mergeNewestFirst<T extends { id: string; time: number }>(
  current: readonly T[],
  incoming: readonly T[],
  max: number,
): T[] {
  if (incoming.length === 0) return current as T[]
  const seen = new Set(current.map((item) => item.id))
  const fresh = incoming.filter((item) => !seen.has(item.id) && (seen.add(item.id), true)).reverse()
  return [...fresh, ...current].sort((a, b) => b.time - a.time).slice(0, max)
}
