// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { barDate, loadedSpan } from '../news/news-marks'
import { naturalDays, rangeDates, rangeStats, rangeTooLong } from './range-stats'

const day = (date: string, open: number, high: number, low: number, close: number): Bar => ({
  time: Date.parse(`${date}T00:00:00Z`),
  open,
  high,
  low,
  close,
  volume: 1,
})
const BARS = [
  day('2026-11-20', 10, 11, 9, 10),
  day('2026-11-23', 10, 12, 9.5, 11),
  day('2026-11-24', 11, 13, 10.5, 12),
  day('2026-11-25', 12, 12.5, 11, 11),
  day('2026-11-26', 11, 14, 10, 13),
  day('2026-11-27', 13, 13, 12, 12),
]
const DAILY = { unit: 'D', n: 1 } as const

describe('区间归因的区间', () => {
  it('涨跌 =（末根收盘 − 首根开盘）/ 首根开盘，从图上的 K 线算：11-23 到 11-26', () => {
    const stats = rangeStats(BARS, DAILY, 'Asia/Shanghai', '2026-11-23', '2026-11-26')!
    expect(stats).toMatchObject({ open: 10, close: 13, high: 14, low: 9.5, days: 4 })
    expect(stats.change).toBeCloseTo(0.3)
  })
  it('区间里没有 K 线、或首根开盘不是正数：null，不编', () => {
    expect(rangeStats(BARS, DAILY, 'Asia/Shanghai', '2026-12-01', '2026-12-05')).toBeNull()
    expect(rangeStats([day('2026-11-23', 0, 1, 0, 1)], DAILY, 'Asia/Shanghai', '2026-11-23', '2026-11-23')).toBeNull()
  })
  it('两个端点先后不论，按交易所时区取日期', () => {
    const a = Date.parse('2026-11-26T01:00:00Z') / 1000
    const b = Date.parse('2026-11-23T01:00:00Z') / 1000
    expect(rangeDates([a, b], DAILY, 'Asia/Shanghai')).toEqual({ from: '2026-11-23', to: '2026-11-26' })
  })
  it('美股（NVDA.XNAS，America/New_York）日线：柱时间是交易日 UTC 0 点，11-24 那根就是 11-24，区间 11-24 到 11-26 不偏一天', () => {
    const a = Date.parse('2026-11-24T00:00:00Z') / 1000
    const b = Date.parse('2026-11-26T00:00:00Z') / 1000
    expect(barDate(BARS[2], DAILY, 'America/New_York')).toBe('2026-11-24')
    expect(rangeDates([a, b], DAILY, 'America/New_York')).toEqual({ from: '2026-11-24', to: '2026-11-26' })
    expect(rangeDates([a, b], { unit: 'W', n: 1 }, 'America/New_York')).toEqual({
      from: '2026-11-24',
      to: '2026-11-26',
    })
    // 日内周期才按交易所时区：纽约 11-23 21:00（UTC 11-24 02:00）还是 11-23。
    expect(rangeDates([Date.parse('2026-11-24T02:00:00Z') / 1000, b], { unit: 'M', n: 5 }, 'America/New_York')).toEqual(
      {
        from: '2026-11-23',
        to: '2026-11-25',
      },
    )
    const stats = rangeStats(BARS, DAILY, 'America/New_York', '2026-11-24', '2026-11-26')!
    expect(stats).toMatchObject({ open: 11, close: 13, high: 14, low: 10, days: 3 })
  })
  it('K 线载入的范围：美股日线末根 11-27 读成 11-27（不是前一天）', () => {
    expect(loadedSpan(BARS, DAILY, 'America/New_York')).toEqual({ from: '2026-11-20', to: '2026-11-27', capped: false })
  })
  it('二十万根柱也算得出最高最低（不用展开调用）', () => {
    const many: Bar[] = Array.from({ length: 200_000 }, (_, index) => ({
      time: Date.parse('2026-11-24T00:00:00Z') + index * 1000,
      open: 10,
      high: 10 + (index % 7),
      low: 9 - (index % 5),
      close: 10,
      volume: 1,
    }))
    const stats = rangeStats(many, DAILY, 'UTC', '2026-11-24', '2026-11-30')!
    expect(stats).toMatchObject({ high: 16, low: 5 })
  })
  it('超过 800 个自然日就不取', () => {
    expect(naturalDays('2026-11-23', '2026-11-26')).toBe(4)
    expect(rangeTooLong('2024-09-01', '2026-11-26')).toBe(true)
    expect(rangeTooLong('2026-11-01', '2026-11-26')).toBe(false)
  })
})
