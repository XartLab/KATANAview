// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { BUCKET_MS, WINDOW, bucketsAt } from '../kit/paint/bar-flow'
import { volumeReadout } from './volume-stats-model'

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

describe('成交量统计的读数', () => {
  it('不指着图：24 小时合计，跟前一个 24 小时比；指着某一格：那一格，跟前一格比', () => {
    const current = bucketsAt([bar(LAST, 4, 1), bar(LAST - BUCKET_MS, 2, 2)], NOW)
    const previous = bucketsAt([bar(LAST - 48 * BUCKET_MS, 5, 1)], NOW, WINDOW, WINDOW)
    const day = volumeReadout(current, previous, null)
    expect(day).toMatchObject({ time: null, total: 600, buy: 300, sell: 300 })
    expect(day.change).toBeCloseTo(20)
    expect(volumeReadout(current, previous, WINDOW - 1)).toEqual({
      time: LAST,
      total: 400,
      change: 100,
      buy: 100,
      sell: 300,
    })
    // 前一格没有成交、或者没有前一个 24 小时的数：没得比。
    expect(volumeReadout(current, previous, WINDOW - 3).change).toBeNull()
    expect(volumeReadout(current, bucketsAt([], NOW, WINDOW, WINDOW), null).change).toBeNull()
    // 第一格跟前一个 24 小时的最后一格比。
    const first = bucketsAt([bar(LAST - 47 * BUCKET_MS, 1, 1)], NOW)
    expect(volumeReadout(first, bucketsAt([bar(LAST - 48 * BUCKET_MS, 2, 1)], NOW, WINDOW, WINDOW), 0).change).toBe(-50)
  })
})
