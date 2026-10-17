// SPDX-License-Identifier: AGPL-3.0-only
import type { Liquidation, Trade } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import {
  agoText,
  bpsText,
  liquidationRows,
  mergeNewestFirst,
  scaledTiers,
  tierOf,
  tradeRows,
  TRADE_TIERS,
} from './tl-model'

const trade = (id: string, time: number, price: number, amount: number, side: Trade['side'] = 'buy'): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})
const liquidation = (
  id: string,
  time: number,
  price: number,
  amount: number,
  side: Liquidation['side'],
): Liquidation => ({ id, time, price, amount, side })

describe('成交与强平的模型（照 OpenMarket 的 Trade & Liquidations）', () => {
  it('门槛分四档：不到第一道是 0；倍数一起乘', () => {
    expect([499, 500, 1_299, 1_300, 5_000, 49_999, 50_000, 1e9].map((value) => tierOf(value, TRADE_TIERS))).toEqual([
      0, 1, 1, 2, 3, 3, 4, 4,
    ])
    expect(scaledTiers(TRADE_TIERS, 2)).toEqual([1_000, 2_600, 10_000, 100_000])
    expect(scaledTiers([5, 1, 3], 1)).toEqual([1, 3, 5])
  })

  it('成交：同一毫秒、同一方向的合成一张单，金额加起来；不到第一道门槛的不要；最新的在前', () => {
    // 最新的在前：t=3 一张主动买扫两笔（$600 + $606），t=2 一笔 $300（不显示），t=1 一笔卖 $1000。
    const trades = [trade('d', 3, 101, 6), trade('c', 3, 100, 6), trade('b', 2, 100, 3), trade('a', 1, 100, 10, 'sell')]
    const rows = tradeRows(trades, TRADE_TIERS)
    expect(rows.map((row) => [row.time, row.side, row.price, row.notional, row.tier])).toEqual([
      [3, 'buy', 101, 1_206, 1],
      [1, 'sell', 100, 1_000, 1],
    ])
  })

  it('bps 差跟上一单比（没过门槛的上一单也算），最早那一单没有', () => {
    const trades = [trade('c', 3, 100.5, 10), trade('b', 2, 100, 1), trade('a', 1, 99, 10)]
    const rows = tradeRows(trades, TRADE_TIERS)
    expect(rows.map((row) => row.bps)).toEqual([50, null])
    expect(bpsText(50)).toBe('+50 bps')
    expect(bpsText(-3.27)).toBe('−3.3 bps')
    expect(bpsText(0.49)).toBeNull()
    expect(bpsText(null)).toBeNull()
  })

  it('强平：一笔一行，金额是数量 × 价格，没有 bps 差', () => {
    const rows = liquidationRows(
      [liquidation('b', 2, 100, 3, 'buy'), liquidation('a', 1, 100, 2, 'sell')],
      [250, 500, 1_000, 10_000],
    )
    expect(rows.map((row) => [row.id, row.side, row.notional, row.tier, row.bps])).toEqual([['b', 'buy', 300, 1, null]])
  })

  it('多久以前：now、秒、分、时', () => {
    expect([0, 999, 1_000, 59_999, 60_000, 3_599_999, 3_600_000].map(agoText)).toEqual([
      'now',
      'now',
      '1s',
      '59s',
      '1m',
      '59m',
      '1h',
    ])
  })

  it('并进新的：按 id 去重，最新的在前，最多留几个', () => {
    const current = [liquidation('b', 2, 1, 1, 'buy'), liquidation('a', 1, 1, 1, 'buy')]
    const merged = mergeNewestFirst(
      current,
      [liquidation('b', 2, 1, 1, 'buy'), liquidation('c', 3, 1, 1, 'sell'), liquidation('d', 4, 1, 1, 'sell')],
      3,
    )
    expect(merged.map((item) => item.id)).toEqual(['d', 'c', 'b'])
  })
})
