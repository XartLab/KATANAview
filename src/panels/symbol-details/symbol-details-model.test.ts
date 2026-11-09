// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart'
import { AVERAGE_DAYS, performanceOf, priceChange, volumeVersusAverage } from './symbol-details-model'

const DAY = 24 * 60 * 60 * 1000
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const bar = (time: number, close: number, volume = 100, open = close): Bar => ({
  time,
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  volume,
})
/** 从 start 起每天一根，收盘价 close(i)。 */
const series = (start: string, count: number, close: (index: number) => number): Bar[] =>
  Array.from({ length: count }, (_, index) => bar(day(start) + index * DAY, close(index)))

describe('priceChange', () => {
  it('由最新价与涨跌幅倒推涨跌额', () => {
    expect(priceChange(110, 10)).toBeCloseTo(10)
    expect(priceChange(90, -10)).toBeCloseTo(-10)
    expect(priceChange(100, 0)).toBe(0)
  })
  it('涨跌幅 ≤ -100% 或不是数是 null', () => {
    expect(priceChange(5, -100)).toBeNull()
    expect(priceChange(5, Number.NaN)).toBeNull()
  })
})

describe('volumeVersusAverage', () => {
  it('均量是最新一根之前的 30 根，不含它自己', () => {
    const bars = Array.from({ length: AVERAGE_DAYS + 1 }, (_, index) =>
      bar(index * DAY, 10, index === AVERAGE_DAYS ? 500 : 100),
    )
    expect(volumeVersusAverage(bars)).toEqual({ volume: 500, average: 100, up: true })
  })
  it('最新一根收跌时 up 为 false', () => {
    const bars = Array.from({ length: AVERAGE_DAYS + 1 }, (_, index) => bar(index * DAY, 9, 100, 10))
    expect(volumeVersusAverage(bars)?.up).toBe(false)
  })
  it('不足 30 根之前的日 K、均量为 0 都是 null', () => {
    expect(volumeVersusAverage([])).toBeNull()
    expect(volumeVersusAverage(Array.from({ length: AVERAGE_DAYS }, (_, index) => bar(index * DAY, 10)))).toBeNull()
    expect(
      volumeVersusAverage(Array.from({ length: AVERAGE_DAYS + 1 }, (_, index) => bar(index * DAY, 10, 0))),
    ).toBeNull()
  })
})

describe('performanceOf', () => {
  // 2025-01-01 起每天一根，收盘价 = 100 + 序号；now = 2026-10-08 03:00 UTC。
  const bars = series('2025-01-01', 640, (index) => 100 + index)
  const now = Date.parse('2026-10-08T03:00:00Z')
  const closeOn = (iso: string) => 100 + (day(iso) - day('2025-01-01')) / DAY
  const latest = closeOn('2026-10-08')

  it('各区间取起点那天之前最后一根的收盘价做基准', () => {
    const result = performanceOf(bars, latest, now)
    const pct = (base: string) => (latest / closeOn(base) - 1) * 100
    expect(result['1W']).toBeCloseTo(pct('2026-09-30'))
    expect(result['1M']).toBeCloseTo(pct('2026-09-07'))
    expect(result['3M']).toBeCloseTo(pct('2026-07-07'))
    expect(result['6M']).toBeCloseTo(pct('2026-04-07'))
    expect(result.YTD).toBeCloseTo(pct('2025-12-31'))
    expect(result['1Y']).toBeCloseTo(pct('2025-10-07'))
  })

  it('历史不够早的区间是 null，不拿第一根凑', () => {
    const short = series('2026-09-20', 19, (index) => 100 + index)
    const result = performanceOf(short, 120, now)
    expect(result['1W']).not.toBeNull()
    expect(result['1M']).toBeNull()
    expect(result['1Y']).toBeNull()
    expect(result.YTD).toBeNull()
  })

  it('没有最新价就用最后一根的收盘；什么都没有全是 null', () => {
    expect(performanceOf(bars, null, now)['1W']).toBeCloseTo(performanceOf(bars, bars.at(-1)!.close, now)['1W']!)
    expect(Object.values(performanceOf([], null, now)).every((value) => value === null)).toBe(true)
  })

  it('跨年边界：1 月 3 日的 YTD 以上一年最后一根为基准', () => {
    const early = Date.parse('2026-01-03T03:00:00Z')
    const result = performanceOf(bars, 200, early)
    expect(result.YTD).toBeCloseTo((200 / closeOn('2025-12-31') - 1) * 100)
  })
})
