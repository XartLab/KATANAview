import type { Bar } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market'
import { describe, expect, it } from 'vitest'
import { BUCKET_MS, INTERVAL, WINDOW, bucketTime, bucketsAt, hasBuyVolume, mergeBar, volumeReadout } from './volume-stats-model'

const NOW = Date.UTC(2026, 9, 8, 3, 10)
const LAST = Date.UTC(2026, 9, 8, 3)
/** 一根 30 分钟 K 线：典型价 (高 + 低 + 收) / 3 = 100。 */
const bar = (time: number, volume: number, buyVolume?: number): Bar => ({ time, open: 100, high: 110, low: 90, close: 100, volume, buyVolume })

describe('成交量统计的模型', () => {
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

  it('不指着图：24 小时合计，跟前一个 24 小时比；指着某一格：那一格，跟前一格比', () => {
    const current = bucketsAt([bar(LAST, 4, 1), bar(LAST - BUCKET_MS, 2, 2)], NOW)
    const previous = bucketsAt([bar(LAST - 48 * BUCKET_MS, 5, 1)], NOW, WINDOW, WINDOW)
    const day = volumeReadout(current, previous, null)
    expect(day).toMatchObject({ time: null, total: 600, buy: 300, sell: 300 })
    expect(day.change).toBeCloseTo(20)
    expect(volumeReadout(current, previous, WINDOW - 1)).toEqual({ time: LAST, total: 400, change: 100, buy: 100, sell: 300 })
    // 前一格没有成交、或者没有前一个 24 小时的数：没得比。
    expect(volumeReadout(current, previous, WINDOW - 3).change).toBeNull()
    expect(volumeReadout(current, bucketsAt([], NOW, WINDOW, WINDOW), null).change).toBeNull()
    // 第一格跟前一个 24 小时的最后一格比。
    const first = bucketsAt([bar(LAST - 47 * BUCKET_MS, 1, 1)], NOW)
    expect(volumeReadout(first, bucketsAt([bar(LAST - 48 * BUCKET_MS, 2, 1)], NOW, WINDOW, WINDOW), 0).change).toBe(-50)
  })

  it('实时 K 线：同一根换掉，新的接在后面，只留最近 keep 根', () => {
    const bars = [bar(1, 1, 1), bar(2, 1, 1)]
    expect(mergeBar(bars, bar(2, 9, 1)).map((item) => [item.time, item.volume])).toEqual([[1, 1], [2, 9]])
    expect(mergeBar(bars, bar(3, 1, 1), 2).map((item) => item.time)).toEqual([2, 3])
  })

  it('K 线没有主动买量就分不出买卖', () => {
    expect(hasBuyVolume([bar(1, 1, 1)])).toBe(true)
    expect(hasBuyVolume([bar(1, 1)])).toBe(false)
  })

  it('指着的那一格写本地的「几月几日 时:分」', () => {
    expect(bucketTime(new Date(2026, 0, 5, 8, 0).getTime())).toBe('1月5日 08:00')
  })

  it('跟模拟市场对得上：30 分钟 K 线有主动买量，24 小时里每一格都有成交', async () => {
    const feed = createSimFeed({ now: () => NOW, every: () => () => {} })
    const bars = await feed.getBars({ symbol: 'SIM1USDT.P@sim', interval: INTERVAL, limit: 2 * WINDOW, signal: new AbortController().signal })
    expect(bars).toHaveLength(2 * WINDOW)
    expect(hasBuyVolume(bars)).toBe(true)
    const buckets = bucketsAt(bars, NOW)
    expect(buckets.every((bucket) => bucket.buy > 0 && bucket.sell > 0)).toBe(true)
    expect(buckets.at(-1)!.time).toBe(bars.at(-1)!.time)
  })
})
