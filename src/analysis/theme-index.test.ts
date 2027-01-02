// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { themeIndex } from './theme-index'

const day = '2026-12-31'
const bar = (date: string, prevClose: number, close: number, clock = '00:00') => ({
  time: Date.parse(`${date}T${clock}:00+08:00`),
  prevClose,
  open: prevClose,
  high: Math.max(prevClose, close),
  low: Math.min(prevClose, close),
  close,
  volume: 200,
})

describe('题材拟合指数', () => {
  it('不同股价等权，以交易所昨收为基准回接日 K，分时和日线收盘一致', () => {
    const first = {
      daily: [bar('2026-12-30', 10, 12), bar(day, 10, 12), bar('2027-01-04', 12, 90)],
      minutes: [bar(day, 10, 11, '09:30'), bar(day, 10, 12, '14:59')],
    }
    const second = { daily: [bar('2026-12-30', 100, 100), bar(day, 100, 90)], minutes: [bar(day, 100, 90, '14:59')] }
    const fit = themeIndex([first, second], day)
    expect(fit.candles).toHaveLength(2)
    expect(fit.candles[0]!.open).toBeCloseTo(100 / 1.1)
    expect(fit.candles[0]!.close).toBeCloseTo(100)
    const last = fit.candles[1]!
    expect(last.time).toBe(day)
    expect(last.high).toBeCloseTo(110)
    expect(last.low).toBeCloseTo(95)
    expect(last.close).toBeCloseTo(105)
    expect(last.volume).toBe(400)
    expect(fit.points).toHaveLength(1)
    expect(fit.points[0]!.time).toBe('15:00')
    expect(fit.points[0]!.value).toBeCloseTo(5)
    expect(fit.change).toBeCloseTo(5)
  })
  it('分时缺失不影响日 K，缺成员不换分母，不跨过缺日链结', () => {
    const a = { daily: [bar('2026-12-29', 10, 11), bar('2026-12-30', 11, 10), bar(day, 10, 11)], minutes: [] }
    const b = { daily: [bar('2026-12-29', 10, 11), bar(day, 11, 11)], minutes: [] }
    const fit = themeIndex([a, b], day)
    expect(fit.candles).toHaveLength(1)
    expect(fit.change).toBeCloseTo(5)
    expect(fit.points).toEqual([])
    expect(themeIndex([a, { daily: [], minutes: [] }], day)).toEqual({ candles: [], points: [], change: null })
    expect(themeIndex([], day).change).toBeNull()
  })
})
