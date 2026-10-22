// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart/datafeed'
import { bucketEnd, bucketStart, combineBars } from './resample'

const MIN = 60_000
const bar = (time: number, open: number, high: number, low: number, close: number, volume = 1): Bar => ({
  time,
  open,
  high,
  low,
  close,
  volume,
})

describe('周期的桶', () => {
  it('日内桶从当日 0 点起算：45 分钟一天正好 32 个', () => {
    expect(bucketStart(Date.parse('2026-10-06T00:44:00Z'), { kind: 'intraday', ms: 45 * MIN })).toBe(
      Date.parse('2026-10-06T00:00:00Z'),
    )
    expect(bucketStart(Date.parse('2026-10-06T00:45:00Z'), { kind: 'intraday', ms: 45 * MIN })).toBe(
      Date.parse('2026-10-06T00:45:00Z'),
    )
    expect(bucketEnd(Date.parse('2026-10-06T00:45:00Z'), { kind: 'intraday', ms: 45 * MIN })).toBe(
      Date.parse('2026-10-06T01:30:00Z'),
    )
  })

  it('周桶从周一 00:00 UTC 开始', () => {
    // 2026-10-07 是周三，所在周从 10-05（周一）开始。
    expect(bucketStart(Date.parse('2026-10-07T13:00:00Z'), { kind: 'weeks', size: 1 })).toBe(
      Date.parse('2026-10-05T00:00:00Z'),
    )
    expect(bucketStart(Date.parse('2026-10-05T00:00:00Z'), { kind: 'weeks', size: 1 })).toBe(
      Date.parse('2026-10-05T00:00:00Z'),
    )
    expect(bucketEnd(Date.parse('2026-10-05T00:00:00Z'), { kind: 'weeks', size: 1 })).toBe(
      Date.parse('2026-10-12T00:00:00Z'),
    )
  })

  it('月桶：季度从 1、4、7、10 月开始，年从 1 月开始；结束跨年也对', () => {
    expect(bucketStart(Date.parse('2026-11-01T00:00:00Z'), { kind: 'months', size: 3 })).toBe(
      Date.parse('2026-10-01T00:00:00Z'),
    )
    expect(bucketStart(Date.parse('2026-11-01T00:00:00Z'), { kind: 'months', size: 12 })).toBe(
      Date.parse('2026-01-01T00:00:00Z'),
    )
    expect(bucketEnd(Date.parse('2026-10-01T00:00:00Z'), { kind: 'months', size: 3 })).toBe(
      Date.parse('2027-01-01T00:00:00Z'),
    )
  })
})

describe('合成 K 线', () => {
  it('开取第一根、收取最后一根、高低取极值、量相加', () => {
    expect(combineBars(2 * MIN, [bar(2 * MIN, 10, 12, 9, 11, 2), bar(3 * MIN, 11, 13, 10, 12, 3)])).toEqual(
      bar(2 * MIN, 10, 13, 9, 12, 5),
    )
  })

  it('主动买入量一起相加；有一根没有就整根不带', () => {
    const withBuy = [
      { ...bar(2 * MIN, 1, 1, 1, 1, 2), buyVolume: 1 },
      { ...bar(3 * MIN, 1, 1, 1, 1, 3), buyVolume: 2 },
    ]
    expect(combineBars(2 * MIN, withBuy).buyVolume).toBe(3)
    expect(combineBars(2 * MIN, [withBuy[0], bar(3 * MIN, 1, 1, 1, 1)]).buyVolume).toBeUndefined()
  })
})
