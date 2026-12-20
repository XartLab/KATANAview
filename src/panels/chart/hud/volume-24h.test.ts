// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart'
import { formatVolume24h, volume24h, volume24hLabel } from './volume-24h'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

const HOUR = 3_600_000
const bar = (time: number, volume: number): Bar => ({ time, open: 1, high: 1, low: 1, close: 1, volume })
/** count 根定长的柱，第 i 根开盘 i * step，成交量 i + 1。 */
const series = (count: number, step: number): Bar[] => Array.from({ length: count }, (_, i) => bar(i * step, i + 1))

describe('最近 24 小时的成交量', () => {
  it('1 小时柱：数据多于 24 小时时只加最后 24 根', () => {
    const result = volume24h(series(30, HOUR), HOUR)!
    // 最后 24 根的成交量是 7..30。
    expect(result.total).toBe(((7 + 30) * 24) / 2)
    expect(result.complete).toBe(true)
    expect(result.coveredMs).toBe(24 * HOUR)
    expect(volume24hLabel(result)).toBe('24H 成交量')
  })

  it('5 分钟柱：窗口是 288 根', () => {
    const step = 5 * 60_000
    const result = volume24h(series(400, step), step)!
    expect(result.total).toBe(Array.from({ length: 288 }, (_, i) => 400 - i).reduce((a, b) => a + b, 0))
    expect(result.complete).toBe(true)
  })

  it('日线：24 小时就是最后一根', () => {
    const result = volume24h(series(10, 24 * HOUR), 24 * HOUR)!
    expect(result.total).toBe(10)
    expect(result.complete).toBe(true)
  })

  it('不够 24 小时：按有的算，说明只算到多久', () => {
    const result = volume24h(series(5, HOUR), HOUR)!
    expect(result.total).toBe(15)
    expect(result.complete).toBe(false)
    expect(result.coveredMs).toBe(5 * HOUR)
    expect(volume24hLabel(result)).toBe('5H 成交量')
    const short = volume24h(series(2, 20 * 60_000), 20 * 60_000)!
    expect(volume24hLabel(short)).toBe('40分 成交量')
  })

  it('正好 24 小时的数据算够；差一根不够', () => {
    expect(volume24h(series(24, HOUR), HOUR)!.complete).toBe(true)
    expect(volume24h(series(23, HOUR), HOUR)!.complete).toBe(false)
  })

  it('有空档（休市）时按时间取窗口，不按根数', () => {
    const bars = [bar(0, 100), bar(HOUR, 100), bar(30 * HOUR, 7), bar(31 * HOUR, 8)]
    // 最后一根结束在 32 小时，窗口从 8 小时起：前两根在窗口外，窗口之前有柱所以算够。
    const result = volume24h(bars, HOUR)!
    expect(result.total).toBe(15)
    expect(result.complete).toBe(true)
  })

  it('没有数据、周期没有定长（月线、Renko）、一根柱超过 24 小时（周线）：没有这个数', () => {
    expect(volume24h([], HOUR)).toBeNull()
    expect(volume24h(series(3, HOUR), null)).toBeNull()
    expect(volume24h(series(3, HOUR), 0)).toBeNull()
    expect(volume24h(series(3, 7 * 24 * HOUR), 7 * 24 * HOUR)).toBeNull()
  })

  it('读数用 K / M / B 缩写', () => {
    expect(formatVolume24h({ total: 12_345, coveredMs: 0, complete: true })).toBe('12.3K')
  })
})
