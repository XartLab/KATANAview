// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { BUCKET_MS, INTERVAL, WINDOW, bucketsAt, hasBuyVolume, mergeBar } from './bar-flow'

const NOW = Date.UTC(2026, 9, 8, 3, 10)
const LAST = Date.UTC(2026, 9, 8, 3)
/** 一根 30 分钟 K 线：典型价 (高 + 低 + 收) / 3 = 100。 */
const bar = (time: number, volume: number, buyVolume?: number): Bar => ({
  time,
  open: 100,
  high: 110,
  low: 90,
  close: 100,
  volume,
  buyVolume,
})

describe('统计面板的成交额（30 分钟 K 线）', () => {
  it('now 所在的那一格往前 48 格，按典型价折成美元；没有 K 线的格是 0', () => {
    const buckets = bucketsAt([bar(LAST, 3, 1), bar(LAST - 2 * BUCKET_MS, 5, 5)], NOW)
    expect(buckets).toHaveLength(WINDOW)
    expect(buckets.at(-1)).toEqual({ time: LAST, buy: 100, sell: 200 })
    expect(buckets.at(-2)).toEqual({ time: LAST - BUCKET_MS, buy: 0, sell: 0 })
    expect(buckets.at(-3)).toEqual({ time: LAST - 2 * BUCKET_MS, buy: 500, sell: 0 })
    expect(buckets[0].time).toBe(LAST - 47 * BUCKET_MS)
    // 前一个 24 小时：再往前挪 48 格。
    expect(bucketsAt([], NOW, WINDOW, WINDOW).at(-1)!.time).toBe(LAST - 48 * BUCKET_MS)
  })

  it('实时 K 线：同一根换掉，新的接在后面，只留最近 keep 根', () => {
    const bars = [bar(1, 1, 1), bar(2, 1, 1)]
    expect(mergeBar(bars, bar(2, 9, 1)).map((item) => [item.time, item.volume])).toEqual([
      [1, 1],
      [2, 9],
    ])
    expect(mergeBar(bars, bar(3, 1, 1), 2).map((item) => item.time)).toEqual([2, 3])
  })

  it('K 线没有主动买量就分不出买卖', () => {
    expect(hasBuyVolume([bar(1, 1, 1)])).toBe(true)
    expect(hasBuyVolume([bar(1, 1)])).toBe(false)
  })

  it('跟模拟市场对得上：30 分钟 K 线有主动买量，24 小时里每一格都有成交', async () => {
    const feed = createSimFeed({ now: () => NOW, every: () => () => {} })
    const bars = await feed.getBars({
      symbol: 'SIM1USDT-PERP.SIM',
      interval: INTERVAL,
      limit: 2 * WINDOW,
      signal: new AbortController().signal,
    })
    expect(bars).toHaveLength(2 * WINDOW)
    expect(hasBuyVolume(bars)).toBe(true)
    const buckets = bucketsAt(bars, NOW)
    expect(buckets.every((bucket) => bucket.buy > 0 && bucket.sell > 0)).toBe(true)
    expect(buckets.at(-1)!.time).toBe(bars.at(-1)!.time)
  })
})
