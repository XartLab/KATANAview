// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart'
import {
  AVERAGE_DAYS,
  applyDepth,
  emptyBook,
  isAshareStock,
  keyLevelsAround,
  performanceOf,
  priceChange,
  priceRanges,
  sealOf,
  topOfBook,
  unsourcedBlocks,
  volumeVersusAverage,
} from './symbol-details-model'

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

describe('priceRanges', () => {
  it('当日是最新一根的高低；52 周是最新一根往前 364 天之内的最高与最低，更早的不算', () => {
    // 500 天，收盘价逐日加 1：最早的 100 → 599。364 天窗口的最低是倒数第 365 根。
    const bars = series('2025-01-01', 500, (index) => 100 + index)
    const ranges = priceRanges(bars)!
    expect(ranges.day).toEqual({ low: 599, high: 599 })
    expect(ranges.year).toEqual({ low: 599 - 364, high: 599 })
  })

  it('没有日 K 是 null；高低不是数、高低于低的那一根不算', () => {
    expect(priceRanges([])).toBeNull()
    const good = bar(day('2026-01-01'), 10)
    const broken = { ...bar(day('2026-01-02'), 20), high: Number.NaN }
    const upsideDown = { ...bar(day('2026-01-03'), 30), high: 1, low: 2 }
    expect(priceRanges([good, broken, upsideDown])).toEqual({
      day: { low: 10, high: 10 },
      year: { low: 10, high: 10 },
    })
    expect(priceRanges([broken])).toBeNull()
  })
})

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

describe('五档与封单', () => {
  const book = (bids: [number, number][], asks: [number, number][]) => ({
    bids: bids.map(([price, amount]) => ({ price, amount })),
    asks: asks.map(([price, amount]) => ({ price, amount })),
  })
  const limit = { up: 11, down: 9 }

  it('盘口：整本先清空再填，增量按价位覆盖，0 是没了；各取前五档', () => {
    let state = applyDepth(emptyBook(), {
      snapshot: true,
      bids: [10, 9.99, 9.98, 9.97, 9.96, 9.95].map((price) => ({ price, amount: 100 })),
      asks: [10.01, 10.02].map((price) => ({ price, amount: 200 })),
    })
    state = applyDepth(state, {
      snapshot: false,
      bids: [
        { price: 10, amount: 0 },
        { price: 9.99, amount: 500 },
      ],
      asks: [{ price: 10.03, amount: 300 }],
    })
    const top = topOfBook(state)
    expect(top.bids.map((level) => level.price)).toEqual([9.99, 9.98, 9.97, 9.96, 9.95])
    expect(top.bids[0].amount).toBe(500)
    expect(top.asks.map((level) => level.price)).toEqual([10.01, 10.02, 10.03])
    // 再来一整本：旧的全清。
    expect(topOfBook(applyDepth(state, { snapshot: true, bids: [], asks: [] }))).toEqual({ bids: [], asks: [] })
  })

  it('不在板上：none；没有涨跌停价：none（不猜）', () => {
    expect(sealOf(10.5, limit, book([[10.49, 1]], [[10.5, 1]]), 0.01)).toEqual({ state: 'none' })
    expect(sealOf(11, undefined, book([], []), 0.01)).toEqual({ state: 'none' })
  })

  it('涨停价上卖盘清空、买一有量：封死，封单量是买一量，封单额 = 价 × 量', () => {
    expect(
      sealOf(
        11,
        limit,
        book(
          [
            [11, 50_000],
            [10.99, 100],
          ],
          [],
        ),
        0.01,
      ),
    ).toEqual({
      state: 'sealed',
      side: 'up',
      price: 11,
      qty: 50_000,
      amount: 550_000,
    })
  })

  it('现价在涨停价、卖盘在涨停价上还有挂单：没封死，给出卖盘的量', () => {
    expect(sealOf(11, limit, book([[11, 1000]], [[11, 300]]), 0.01)).toEqual({
      state: 'open',
      side: 'up',
      price: 11,
      qty: 300,
    })
  })

  it('涨停价上看不到买单：不下结论；跌停对称', () => {
    expect(sealOf(11, limit, book([[10.9, 10]], []), 0.01)).toEqual({ state: 'unknown', side: 'up' })
    expect(sealOf(9, limit, book([], [[9, 8000]]), 0.01)).toEqual({
      state: 'sealed',
      side: 'down',
      price: 9,
      qty: 8000,
      amount: 72_000,
    })
    expect(sealOf(9, limit, book([[9, 200]], [[9, 8000]]), 0.01)).toMatchObject({
      state: 'open',
      side: 'down',
      qty: 200,
    })
  })
})

describe('A 股股票', () => {
  it('有板块的才是股票：关键统计读的全市场快照只含股票，财务块也只给股票；ETF、指数、别的市场都不是（#2168 审查）', () => {
    expect(isAshareStock({ venue: 'XSHG', board: 'main' })).toBe(true)
    expect(isAshareStock({ venue: 'BJSE', board: 'bse' })).toBe(true)
    expect(isAshareStock({ venue: 'XSHE', board: undefined })).toBe(false)
    expect(isAshareStock({ venue: 'XSHG', board: undefined })).toBe(false)
    expect(isAshareStock({ venue: 'SIM', board: 'main' })).toBe(false)
  })
})

describe('keyLevelsAround', () => {
  // 手算：60 根收盘价 10、11、…、69（逐日加 1），每根开 = 收、高 = 收 + 0.5、低 = 收 − 0.5，量 100。最后一根收 69、高 69.5、低 68.5。
  // 经典枢轴点 P = (69.5 + 68.5 + 69) / 3 = 69，R1 = 2 × 69 − 68.5 = 69.5，S1 = 2 × 69 − 69.5 = 68.5；60 日新高 69.5、新低 9.5。
  const bars = series('2025-01-01', 60, (index) => 10 + index).map((b) => ({
    ...b,
    high: b.close + 0.5,
    low: b.close - 0.5,
  }))

  it('现价两侧各取最近 3 条，带离现价的百分比与来源组', () => {
    const around = keyLevelsAround(bars, 69, undefined, 2)!
    expect(around.price).toBe(69)
    expect(around.above).toHaveLength(3)
    expect(around.below).toHaveLength(3)
    expect(around.above.every((level) => level.value > 69)).toBe(true)
    expect(around.below.every((level) => level.value < 69)).toBe(true)
    // 离现价从近到远：上侧价升、下侧价降。
    expect(around.above.map((l) => l.value)).toEqual(around.above.map((l) => l.value).sort((a, b) => a - b))
    expect(around.below.map((l) => l.value)).toEqual(around.below.map((l) => l.value).sort((a, b) => b - a))
    const r1 = [...around.above, ...around.below].find((level) => level.id === 'R1')
    expect(r1).toMatchObject({ group: 'pivot', value: 69.5 })
    expect(r1!.distance).toBeCloseTo((69.5 / 69 - 1) * 100, 9)
  })

  it('A 股的涨停价、跌停价是一组，同价时它的名字留下', () => {
    // 涨停价 69.5 与 R1、60 日新高同价：留涨停价；跌停价 68.9 离现价 0.1，排在下侧第一。
    const around = keyLevelsAround(bars, 69, { up: 69.5, down: 68.9 }, 2)!
    const at = around.above.find((level) => level.value === 69.5)!
    expect(at.group).toBe('limit')
    expect(at.id).toBe('limit-up')
    expect(around.below.some((level) => level.id === 'limit-down' && level.value === 68.9)).toBe(true)
  })

  it('现价缺时用最后一根的收盘；没有日 K 或没有价是 null', () => {
    expect(keyLevelsAround(bars, undefined, undefined, 2)!.price).toBe(69)
    expect(keyLevelsAround([], 10, undefined, 2)).toBeNull()
    expect(keyLevelsAround([], undefined, undefined, 2)).toBeNull()
    expect(keyLevelsAround(bars, Number.NaN, undefined, 2)!.price).toBe(69)
  })
})

describe('unsourcedBlocks：品种详情里缺数据源的块（#2357）', () => {
  it('不在新闻市场里的非 A 股（模拟行情、OKX）：新闻、关键统计都是尚未支持', () => {
    expect(unsourcedBlocks({ stock: false, ashare: false, depthSupported: false, news: 'no-market' })).toEqual({
      unsupported: ['news', 'stats'],
      connectable: [],
    })
  })
  it('A 股股票：关键统计与财务有数据源；没起新闻服务时新闻是配了就有，数据源没有盘口再加五档', () => {
    expect(unsourcedBlocks({ stock: true, ashare: true, depthSupported: true, news: 'covered' })).toEqual({
      unsupported: [],
      connectable: [],
    })
    expect(unsourcedBlocks({ stock: true, ashare: true, depthSupported: false, news: 'no-provider' })).toEqual({
      unsupported: [],
      connectable: ['news', 'depth'],
    })
  })
  it('A 股的 ETF、指数：关键统计尚未支持', () => {
    expect(unsourcedBlocks({ stock: false, ashare: true, depthSupported: true, news: 'covered' })).toEqual({
      unsupported: ['stats'],
      connectable: [],
    })
  })
})
