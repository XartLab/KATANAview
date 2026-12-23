// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DAY_MINUTES, dayRange } from './book-ticker'

describe('订单簿行情条', () => {
  const minute = 60_000
  const now = (DAY_MINUTES + 1) * minute + 1
  const bars = Array.from({ length: DAY_MINUTES + 2 }, (_, index) => ({
    time: index * minute,
    open: 3,
    close: 3,
    high: index === 0 ? 100 : 5,
    low: index === DAY_MINUTES + 1 ? 0 : 1,
    volume: 2,
  }))
  it('只取行情时钟最近 24 小时收盘的分钟线', () => {
    expect(dayRange(bars, now)).toEqual({ high: 5, low: 1, volume: 2880 })
    expect(dayRange(bars, now + minute)).toEqual({ high: 5, low: 0, volume: 2880 })
  })
  it('历史不足、缺一根或滞后时都不报全天高低量', () => {
    expect(dayRange(bars.slice(2), now)).toBeNull()
    expect(
      dayRange(
        bars.filter((_, i) => i !== 100),
        now,
      ),
    ).toBeNull()
    expect(dayRange(bars, now + 2 * minute)).toBeNull()
  })
})
