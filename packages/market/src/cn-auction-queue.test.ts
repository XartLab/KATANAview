// SPDX-License-Identifier: AGPL-3.0-only
// 竞价涨停挂单：竞价五档怎么读、几分钟拼成一只票一行。
import { describe, expect, it } from 'vite-plus/test'
import { atLimit, bookOf, queueRows, type QueueEntry } from './cn-auction-queue'

const entry = (symbol: string, matched: number, rest: number): QueueEntry => ({
  symbol,
  name: symbol,
  floatMarketCap: 1e9,
  changePercent: 10,
  matched,
  rest,
})

describe('竞价涨停挂单', () => {
  const none = { volume: 0, bid1: 0, bid1Price: 0, bid2: 0, ask1: 0, ask1Price: 0, ask2: 0 }

  it('撮合之前：买一量是撮合得上的，买二、卖二是没撮合的；只有价没有量不算挂着', () => {
    // 2026-12-25 09:15 实拉：600215 买一 2967 手、买二 1430 手；600293 卖二 35142 手。
    const early = { ...none, bid1: 296_700, bid1Price: 6.29, ask1: 296_700, ask1Price: 6.29 }
    expect(bookOf({ ...early, bid2: 143_000 }, 6.29, 6.29)).toEqual({
      price: 6.29,
      limitUp: 6.29,
      matched: 296_700,
      rest: 143_000,
    })
    expect(bookOf({ ...none, bid1: 1_955_100, ask2: 3_514_200 }, 3.33, 3.33).rest).toBe(-3_514_200)
    expect(atLimit(bookOf(early, 6.29, 6.29))).toBe(true)
    expect(atLimit(bookOf(none, 6.29, 6.29))).toBe(false)
    expect(atLimit(bookOf(early, 6.28, 6.29))).toBe(false)
    expect(atLimit(bookOf(early, 6.29, null))).toBe(false)
  })

  it('09:25 撮合之后：成交量是撮合了多少，封住的买一才是没买到的，买二不算', () => {
    const sealed = { ...none, volume: 850_000, bid1: 395_500, bid1Price: 6.29, bid2: 1700 }
    expect(bookOf(sealed, 6.29, 6.29)).toMatchObject({ matched: 850_000, rest: 395_500 })
    // 价在涨停价上、卖的没卖完。
    const selling = { ...none, volume: 850_000, bid1: 500, bid1Price: 6.28, ask1: 12_900, ask1Price: 6.29 }
    expect(bookOf(selling, 6.29, 6.29)).toMatchObject({ matched: 850_000, rest: -12_900 })
    expect(atLimit(bookOf({ ...sealed, bid1Price: 5.98 }, 5.98, 6.29))).toBe(false)
  })

  it('一只一行：不在涨停价上的分钟空着；最后还挂着的在前，按没撮合的买单排', () => {
    const rows = queueRows([
      { minute: 2, entries: [entry('A', 20, 5), entry('C', 1, 90)] },
      { minute: 0, entries: [entry('A', 10, 8), entry('B', 3, 100)] },
    ])
    expect(rows.map((row) => [row.symbol, row.held, row.rest, row.trail])).toEqual([
      ['C', 1, 90, '[[2,1,90]]'],
      ['A', 1, 5, '[[0,10,8],[2,20,5]]'],
      ['B', 0, 100, '[[0,3,100]]'],
    ])
    expect(queueRows([])).toEqual([])
    // 最后一分钟存到了、一只都没有：都掉了，看 minutes 分得出来。
    const gone = queueRows([
      { minute: 0, entries: [entry('A', 1, 1)] },
      { minute: 1, entries: [] },
    ])
    expect(gone.map((row) => [row.symbol, row.held, row.minutes])).toEqual([['A', 0, '[0,1]']])
  })
})
