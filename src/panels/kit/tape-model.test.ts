// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Quote, Trade } from '@katanaview/chart'
import { formatTime } from '../../time/format'
import { displayZone, setDisplayZone } from '../../time/current'
import {
  speedLevel,
  LARGE_MULTIPLE,
  MAX_TRADES,
  filterRows,
  formatAverage,
  formatSize,
  formatTick,
  isLarge,
  mergeTrades,
  placementOf,
  recentStats,
  tapeRows,
  emptyMeter,
  meterAdd,
  meterRate,
  MAX_SPEED_WINDOW_MS,
  type TapeFilter,
} from './tape-model'

const trade = (
  id: string,
  time: number,
  price: number,
  amount: number,
  side: Trade['side'] = 'buy',
  before?: Quote,
): Trade => ({ id, time, price, amount, side, before })
const quote = (bid: number, ask: number, bidSize = 1, askSize = 1): Quote => ({ bid, bidSize, ask, askSize })
/** 一笔成交单独成一行。 */
const row = (item: Trade) => tapeRows([item], false)[0]
const ALL: TapeFilter = { side: 'all', minNotional: 0, level1BidMin: 0, level1AskMin: 0, units: 'base', range: null }

describe('Tape 模型', () => {
  it('合并：按 id 去重、最新的在前、最多 MAX_TRADES 笔', () => {
    const history = [trade('a', 1, 10, 1), trade('b', 2, 10, 1), trade('c', 3, 10, 1)]
    const merged = mergeTrades([], history)
    expect(merged.map((item) => item.id)).toEqual(['c', 'b', 'a'])
    // 实时推来的跟历史有重叠（先订再拉）：重的那笔只留一份。
    const next = mergeTrades(merged, [trade('c', 3, 10, 1), trade('d', 4, 10, 1)])
    expect(next.map((item) => item.id)).toEqual(['d', 'c', 'b', 'a'])
    // 历史回来之前先到的实时成交跟历史拼成一批进来：这一批里自己重的也只留一份。
    expect(mergeTrades([], [...history, trade('c', 3, 10, 1)]).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    const many = Array.from({ length: MAX_TRADES + 10 }, (_, index) => trade(`t${index}`, index, 10, 1))
    const capped = mergeTrades([], many)
    expect(capped).toHaveLength(MAX_TRADES)
    expect(capped[0].id).toBe(`t${MAX_TRADES + 9}`)
  })

  it('同一毫秒的几笔按撮合顺序倒过来：最后撮合的在前', () => {
    expect(
      mergeTrades([], [trade('a', 1, 10, 1), trade('b', 1, 11, 1), trade('c', 2, 12, 1)]).map((item) => item.id),
    ).toEqual(['c', 'b', 'a'])
    expect(
      mergeTrades([trade('a', 1, 10, 1)], [trade('b', 1, 11, 1), trade('c', 1, 12, 1)]).map((item) => item.id),
    ).toEqual(['c', 'b', 'a'])
  })

  it('筛选：方向与最小金额（按美元）', () => {
    const rows = tapeRows(
      [trade('c', 3, 100, 0.5, 'sell'), trade('b', 2, 100, 3, 'sell'), trade('a', 1, 100, 1, 'buy')],
      false,
    )
    expect(filterRows(rows, ALL).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    expect(filterRows(rows, { ...ALL, side: 'sell' }).map((item) => item.id)).toEqual(['c', 'b'])
    expect(filterRows(rows, { ...ALL, minNotional: 100 }).map((item) => item.id)).toEqual(['b', 'a'])
    expect(filterRows(rows, { ...ALL, side: 'buy', minNotional: 200 })).toEqual([])
  })

  it('Level 1 过滤：被吃的那一边挂单量低于最小值的不显示；0 不过滤；没有报价的不过滤', () => {
    const rows = tapeRows(
      [
        trade('thin-ask', 4, 101, 1, 'buy', quote(100, 101, 50, 2)),
        trade('thick-ask', 3, 101, 1, 'buy', quote(100, 101, 1, 20)),
        trade('thin-bid', 2, 100, 1, 'sell', quote(100, 101, 3, 50)),
        trade('no-quote', 1, 100, 1, 'sell'),
      ],
      false,
    )
    expect(filterRows(rows, { ...ALL, level1BidMin: 5, level1AskMin: 5 }).map((item) => item.id)).toEqual([
      'thick-ask',
      'no-quote',
    ])
    // 买一、卖一分开设：只设卖一，主动卖的不受影响；只设买一，主动买的不受影响。
    expect(filterRows(rows, { ...ALL, level1AskMin: 5 }).map((item) => item.id)).toEqual([
      'thick-ask',
      'thin-bid',
      'no-quote',
    ])
    expect(filterRows(rows, { ...ALL, level1BidMin: 5 }).map((item) => item.id)).toEqual([
      'thin-ask',
      'thick-ask',
      'no-quote',
    ])
    expect(filterRows(rows, ALL)).toHaveLength(4)
    // 方向不明的分不出被吃的是哪一边，不猜、不过滤。
    expect(
      filterRows(tapeRows([trade('unknown', 1, 100, 1, 'unknown', quote(100, 101, 1, 1))], false), {
        ...ALL,
        level1BidMin: 5,
        level1AskMin: 5,
      }),
    ).toHaveLength(1)
  })

  it('累计成交的量范围：按数量单位，上限 0 不设限', () => {
    const rows = tapeRows([trade('big', 3, 100, 10), trade('mid', 2, 100, 4), trade('small', 1, 100, 1)], false)
    expect(filterRows(rows, { ...ALL, range: { min: 2, max: 5 } }).map((item) => item.id)).toEqual(['mid'])
    expect(filterRows(rows, { ...ALL, range: { min: 2, max: 0 } }).map((item) => item.id)).toEqual(['big', 'mid'])
    expect(filterRows(rows, { ...ALL, units: 'usd', range: { min: 500, max: 0 } }).map((item) => item.id)).toEqual([
      'big',
    ])
  })

  it('大单：金额到最近平均的 LARGE_MULTIPLE 倍才加粗；强度条按最近最大的一笔', () => {
    const rows = tapeRows(
      [trade('w', 9, 100, 20), ...Array.from({ length: 9 }, (_, index) => trade(`s${index}`, 8 - index, 100, 1))],
      false,
    )
    const { average, max } = recentStats(rows)
    expect(average).toBeCloseTo((2000 + 900) / 10)
    expect(max).toBe(2000)
    expect(isLarge(rows[0], average)).toBe(2000 >= LARGE_MULTIPLE * average)
    expect(isLarge(rows[1], average)).toBe(false)
    expect(recentStats([])).toEqual({ average: 0, max: 0 })
  })

  it('速率：最近一个窗口的笔数 ÷ 窗口秒数；清空后不到一个窗口按实际过去的时间除（至少一秒）', () => {
    const now = 100_000
    const meter = emptyMeter()
    // 升序记进去。
    meterAdd(
      meter,
      [
        trade('e', now - 20_000, 1, 1),
        trade('d', now - 10_000, 1, 1),
        trade('c', now - 9_999, 1, 1),
        trade('b', now - 5_000, 1, 1),
        trade('a', now - 100, 1, 1),
      ],
      10_000,
    )
    expect(meterRate(meter, now)).toBeCloseTo(0.3)
    expect(meterRate(meter, now, -Infinity, 30_000)).toBeCloseTo(5 / 30)
    expect(meterRate(emptyMeter(), now)).toBe(0)
    const cleared = emptyMeter()
    meterAdd(cleared, [trade('b', now - 1_500, 1, 1), trade('a', now - 100, 1, 1)], 10_000)
    expect(meterRate(cleared, now, now - 2_000)).toBeCloseTo(1)
    expect(meterRate(cleared, now, now - 200)).toBeCloseTo(1)
  })

  it('速率不受表里只留 2000 笔的限制：一分钟窗口、每秒 50 笔照样是 50', () => {
    const meter = emptyMeter()
    const now = 1_000_000
    meterAdd(
      meter,
      Array.from({ length: 3000 }, (_, index) => trade(String(index), now - 60_000 + index * 20, 1, 1)),
      10_000,
    )
    expect(meterRate(meter, now, -Infinity, 60_000)).toBeCloseTo(50, 1)
    // 太老的时刻（超过最长窗口）会被丢掉。
    expect(meterRate(meter, now + MAX_SPEED_WINDOW_MS + 1, -Infinity, 60_000)).toBe(0)
  })

  it('数量按单位', () => {
    expect(formatSize(row(trade('a', 0, 60_000, 0.5)), 'usd')).toBe('$30.0K')
    expect(formatSize(row(trade('a', 0, 60_000, 4)), 'usd')).toBe('$240.0K')
    expect(formatSize(row(trade('a', 0, 60_000, 40)), 'usd')).toBe('$2.40M')
    expect(formatSize(row(trade('a', 0, 60_000, 0.0123)), 'base')).toBe('0.0123')
    expect(formatSize(row(trade('a', 0, 0.5, 25_000)), 'base')).toBe('25.0K')
    expect(formatSize(row(trade('a', 0, 1, 1_234)), 'base')).toBe('1,234')
  })

  it.each([
    ['local', new Date(Date.UTC(2026, 9, 7, 1, 5, 3)).toTimeString().slice(0, 8)],
    ['utc', '01:05:03'],
    ['Asia/Shanghai', '09:05:03'],
  ] as const)('时间跟全局显示时区（%s），可带毫秒（ATAS 的「显示毫秒」）', (zone, expected) => {
    const previousZone = displayZone()
    try {
      setDisplayZone(zone)
      expect(formatTime(Date.UTC(2026, 9, 7, 1, 5, 3, 456))).toBe(expected)
      expect(formatTime(Date.UTC(2026, 9, 7, 1, 5, 3, 7), true)).toBe(`${expected}.007`)
    } finally {
      setDisplayZone(previousZone)
    }
  })

  it('数量的写法：不缩写时整数加千分位；指定小数位时缩写与不缩写都照它', () => {
    const whale = trade('a', 0, 60_000, 4.5)
    expect(formatSize(row(whale), 'usd', { abbreviate: false, digits: null })).toBe('$270,000')
    expect(formatSize(row(whale), 'usd', { abbreviate: true, digits: 0 })).toBe('$270K')
    expect(formatSize(row(whale), 'usd', { abbreviate: false, digits: 2 })).toBe('$270,000.00')
    expect(formatSize(row(trade('a', 0, 0.5, 12_345.6)), 'base', { abbreviate: false, digits: null })).toBe('12,346')
    expect(formatSize(row(trade('a', 0, 0.5, 12_345.6)), 'base', { abbreviate: true, digits: 3 })).toBe('12.346K')
    expect(formatSize(row(trade('a', 0, 60_000, 0.0123)), 'base', { abbreviate: false, digits: null })).toBe('0.0123')
  })

  it('价差内 / 价差外：拿成交前的买一卖一比；没有报价或盘口锁住交叉的分不出', () => {
    expect(placementOf(101, quote(100, 101))).toBe('at')
    expect(placementOf(100, quote(100, 101))).toBe('at')
    expect(placementOf(100.5, quote(100, 101))).toBe('between')
    expect(placementOf(101.5, quote(100, 101))).toBe('outside')
    expect(placementOf(99.5, quote(100, 101))).toBe('outside')
    expect(placementOf(100, undefined)).toBeNull()
    expect(placementOf(100, quote(100, 100))).toBeNull()
  })

  it('累计成交：同一毫秒、同一方向、连续的几笔合成一笔，记首价、末价、量、笔数；跨毫秒、换方向、方向不明的不合', () => {
    const trades = mergeTrades(
      [],
      [
        trade('a', 1, 100, 1, 'buy', quote(99, 100)),
        trade('b', 1, 100.5, 2, 'buy', quote(99, 100)),
        trade('c', 1, 101, 3, 'buy', quote(99, 100)),
        trade('d', 1, 99, 1, 'sell', quote(99, 100)),
        trade('e', 2, 99, 1, 'sell', quote(99, 100)),
        trade('f', 3, 100, 1, 'unknown', quote(99, 100)),
        trade('g', 3, 100, 1, 'unknown', quote(99, 100)),
      ],
    )
    const merged = tapeRows(trades, true)
    expect(merged.map((item) => [item.id, item.firstPrice, item.price, item.amount, item.prints])).toEqual([
      ['g', 100, 100, 1, 1],
      ['f', 100, 100, 1, 1],
      ['e', 99, 99, 1, 1],
      ['d', 99, 99, 1, 1],
      ['a', 100, 101, 6, 3],
    ])
    expect(merged.at(-1)!.notional).toBe(100 + 201 + 303)
    // 合成的那一笔扫到了卖一之上：算价差外。
    expect(merged.at(-1)!.placement).toBe('outside')
    expect(tapeRows(trades, false)).toHaveLength(7)
  })

  it('合成的一笔取最远的那种：价差外的之后又打回卖一上，仍算价差外；成交前的买一卖一取第一笔的，成交后的取最后一笔的', () => {
    const [merged] = tapeRows(
      mergeTrades(
        [],
        [
          { ...trade('a', 1, 101, 1, 'buy', quote(99, 100)), after: quote(99, 100) },
          { ...trade('b', 1, 100, 1, 'buy', quote(98, 100)), after: quote(100, 102) },
        ],
      ),
      true,
    )
    expect(merged.placement).toBe('outside')
    expect([merged.before?.bid, merged.after?.ask]).toEqual([99, 102])
  })

  it('+/-：跟上一行比价格，连续涨（跌）第几笔，价格不变沿用上一笔；最早那一笔不知道', () => {
    const prices = [100, 101, 102, 102, 101, 100, 100, 101]
    const trades = mergeTrades(
      [],
      prices.map((price, index) => trade(String(index), index, price, 1)),
    )
    expect(
      tapeRows(trades, false)
        .reverse()
        .map((item) => item.tick),
    ).toEqual([0, 1, 2, 2, -1, -2, -2, 1])
    expect([formatTick(0), formatTick(2), formatTick(-3), formatTick(7)]).toEqual(['', '++', '---', '+7'])
  })

  it('平均量（Avg.Vol.）：合成的这一笔里每一笔平均多少', () => {
    const [merged] = tapeRows(mergeTrades([], [trade('a', 1, 100, 1), trade('b', 1, 100, 3)]), true)
    expect(formatAverage(merged, 'base')).toBe('2.00')
    expect(formatAverage(merged, 'usd')).toBe('$200')
  })

  it('速率相对阈值分档：低于、达到、两倍；阈值 0 或还没有速率不分档', () => {
    expect(speedLevel(null, 5)).toBe('idle')
    expect(speedLevel(9, 0)).toBe('idle')
    expect(speedLevel(4.9, 5)).toBe('slow')
    expect(speedLevel(5, 5)).toBe('fast')
    expect(speedLevel(10, 5)).toBe('hot')
  })
})
