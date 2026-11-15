// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceVolume, Trade } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import {
  addTrades,
  deltaOf,
  highlights,
  nextSort,
  parseMinute,
  periodRange,
  priceRows,
  pricesCsv,
  sortRows,
  tallyFrom,
  type PriceRow,
} from './all-prices-model'

const at = (text: string) => Date.parse(text)
const trade = (id: string, time: number, price: number, amount: number, side: Trade['side']): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})
const row = (bucket: number, volume: number, trades: number, bid: number, ask: number): PriceRow => ({
  bucket,
  price: bucket,
  volume,
  trades,
  bid,
  ask,
  delta: ask - bid,
})
const NO_CUSTOM = { start: '', end: '' }

describe('All Prices 的时段', () => {
  // 2026-10-08 是周四。日界跟模拟行情的日线一样在 UTC 0 点，周从周一开始，月按 UTC 日历。
  const now = at('2026-10-08T03:20:00Z')

  it('今天、本周、本月：从这一段开头到现在，包含现在（实时加）', () => {
    expect(periodRange('today', now, NO_CUSTOM)).toEqual({
      start: at('2026-10-08T00:00:00Z'),
      end: at('2026-10-09T00:00:00Z') - 1,
      live: true,
    })
    expect(periodRange('week', now, NO_CUSTOM)).toEqual({
      start: at('2026-10-05T00:00:00Z'),
      end: at('2026-10-12T00:00:00Z') - 1,
      live: true,
    })
    expect(periodRange('month', now, NO_CUSTOM)).toEqual({
      start: at('2026-10-01T00:00:00Z'),
      end: at('2026-11-01T00:00:00Z') - 1,
      live: true,
    })
  })

  it('昨天、上周、上月：上一整段，不含现在', () => {
    expect(periodRange('yesterday', now, NO_CUSTOM)).toEqual({
      start: at('2026-10-07T00:00:00Z'),
      end: at('2026-10-08T00:00:00Z') - 1,
      live: false,
    })
    expect(periodRange('lastWeek', now, NO_CUSTOM)).toEqual({
      start: at('2026-09-28T00:00:00Z'),
      end: at('2026-10-05T00:00:00Z') - 1,
      live: false,
    })
    expect(periodRange('lastMonth', now, NO_CUSTOM)).toEqual({
      start: at('2026-09-01T00:00:00Z'),
      end: at('2026-10-01T00:00:00Z') - 1,
      live: false,
    })
  })

  it('一段的第一毫秒就换到新的一段', () => {
    expect(periodRange('today', at('2026-10-09T00:00:00Z'), NO_CUSTOM)?.start).toBe(at('2026-10-09T00:00:00Z'))
    expect(periodRange('today', at('2026-10-08T23:59:59.999Z'), NO_CUSTOM)?.start).toBe(at('2026-10-08T00:00:00Z'))
  })

  it('自定义：起止按显示时区（这里传 UTC）到分钟，止那一刻不含；止留空是到现在、实时加；写错或起不早于止是 null', () => {
    expect(periodRange('custom', now, { start: '2026-10-06 08:00', end: '2026-10-07' }, 'utc')).toEqual({
      start: at('2026-10-06T08:00:00Z'),
      end: at('2026-10-07T00:00:00Z') - 1,
      live: false,
    })
    expect(periodRange('custom', now, { start: '2026-10-08', end: '' }, 'utc')).toEqual({
      start: at('2026-10-08T00:00:00Z'),
      end: Infinity,
      live: true,
    })
    expect(periodRange('custom', now, { start: '2026-10-08', end: '2026-10-09' }, 'utc')).toMatchObject({ live: true })
    expect(periodRange('custom', now, { start: '2026-10-08', end: '2026-10-08' }, 'utc')).toBeNull()
    expect(periodRange('custom', now, { start: '昨天', end: '' }, 'utc')).toBeNull()
    expect(periodRange('custom', now, { start: '', end: '' }, 'utc')).toBeNull()
  })

  it('时刻的写法（按 UTC）：日期，或日期加时分（空格或 T 隔开）；月日不存在的不认', () => {
    expect(parseMinute('2026-10-08', 'utc')).toBe(at('2026-10-08T00:00:00Z'))
    expect(parseMinute(' 2026-10-08 13:05 ', 'utc')).toBe(at('2026-10-08T13:05:00Z'))
    expect(parseMinute('2026-10-08T13:05', 'utc')).toBe(at('2026-10-08T13:05:00Z'))
    expect(parseMinute('2026-02-30', 'utc')).toBeNull()
    expect(parseMinute('2026-10-08 24:00', 'utc')).toBeNull()
    expect(parseMinute('10/08/2026', 'utc')).toBeNull()
  })

  it('按显示时区解读：上海 13:05 是 UTC 05:05，纽约夏令时 13:05 是 UTC 17:05', () => {
    expect(parseMinute('2026-10-08 13:05', 'Asia/Shanghai')).toBe(at('2026-10-08T05:05:00Z'))
    expect(parseMinute('2026-07-08 13:05', 'America/New_York')).toBe(at('2026-07-08T17:05:00Z'))
    expect(periodRange('custom', now, { start: '2026-10-08', end: '2026-10-09' }, 'Asia/Shanghai')).toMatchObject({
      start: at('2026-10-07T16:00:00Z'),
    })
  })
})

describe('按价位汇总', () => {
  // SIM1 的最小价位 0.1；档位 50 个价位 = 5 美元一档。
  const tick = 0.1

  it('数据源给的汇总换成行：Bid 是主动卖、Ask 是主动买、Delta = Ask − Bid；价格是档位的下沿', () => {
    const source: PriceVolume[] = [{ price: 100, volume: 7, trades: 3, buyVolume: 5, sellVolume: 1.5 }]
    expect(priceRows(tallyFrom(source, tick, 50), tick, 50)).toEqual([
      { bucket: 20, price: 100, volume: 7, trades: 3, bid: 1.5, ask: 5, delta: 3.5 },
    ])
  })

  it('实时成交并进同一张表：主动买进 Ask、主动卖进 Bid、方向不明只进成交量；只加 after 之后、until 之前（含）的', () => {
    const tally = tallyFrom([{ price: 100, volume: 2, trades: 1, buyVolume: 2, sellVolume: 0 }], tick, 50)
    const added = addTrades(
      tally,
      [
        trade('old', 1000, 101, 9, 'buy'),
        trade('a', 1001, 104.9, 1, 'sell'),
        trade('b', 1002, 105, 3, 'buy'),
        trade('c', 1003, 100.2, 0.5, 'unknown'),
        trade('late', 2001, 100, 9, 'buy'),
      ],
      tick,
      50,
      1000,
      2000,
    )
    expect(added).toBe(true)
    expect(priceRows(tally, tick, 50)).toEqual([
      { bucket: 20, price: 100, volume: 3.5, trades: 3, bid: 1, ask: 2, delta: 1 },
      { bucket: 21, price: 105, volume: 3, trades: 1, bid: 0, ask: 3, delta: 3 },
    ])
    expect(addTrades(tally, [trade('old', 999, 100, 1, 'buy')], tick, 50, 1000, 2000)).toBe(false)
  })

  it('Bid、Ask 其实一样多、只差浮点尾巴时 Delta 是 0', () => {
    expect(0.1 + 0.2 - 0.3).not.toBe(0)
    expect(deltaOf(0.1 + 0.2, 0.3)).toBe(0)
    expect(deltaOf(0.3, 0.1 + 0.2)).toBe(0)
    expect(deltaOf(1, 1.5)).toBe(0.5)
    const tally = tallyFrom([], 0.1, 1)
    addTrades(
      tally,
      [trade('a', 1, 100, 0.1, 'sell'), trade('b', 2, 100, 0.2, 'sell'), trade('c', 3, 100, 0.3, 'buy')],
      0.1,
      1,
      0,
      10,
    )
    expect(priceRows(tally, 0.1, 1)[0].delta).toBe(0)
    expect(highlights(priceRows(tally, 0.1, 1))).toMatchObject({ maxDelta: null, minDelta: null })
  })

  it('不合并的价位不受浮点误差影响：价格换成最小价位的整数再分档', () => {
    const tally = tallyFrom([], 0.1, 1)
    addTrades(tally, [trade('a', 1, 60000.3, 1, 'buy'), trade('b', 2, 60000.30000000001, 1, 'buy')], 0.1, 1, 0, 10)
    expect(priceRows(tally, 0.1, 1)).toEqual([
      { bucket: 600003, price: 60000.3, volume: 2, trades: 2, bid: 0, ask: 2, delta: 2 },
    ])
  })

  it('跟逐笔对得上：模拟行情的汇总等于把同一段逐笔按档位加起来，再接着加实时的也一样', async () => {
    const symbol = 'SIM1USDT-PERP.SIM'
    const now = at('2026-10-08T00:10:00Z')
    const feed = createSimFeed({ now: () => now, every: () => () => {} })
    const signal = new AbortController().signal
    const start = at('2026-10-08T00:00:00Z')
    const middle = at('2026-10-08T00:05:00Z')
    const trades = await feed.getTrades!({ symbol, start, end: now, limit: Infinity, signal })
    const byHand = tallyFrom([], tick, 50)
    addTrades(byHand, trades, tick, 50, start - 1, now)
    const merged = tallyFrom(await feed.getVolumeAtPrice!({ symbol, start, end: middle, group: 5, signal }), tick, 50)
    addTrades(merged, trades, tick, 50, middle, now)
    const round = (rows: PriceRow[]) =>
      rows.map((item) => ({
        ...item,
        volume: +item.volume.toFixed(6),
        bid: +item.bid.toFixed(6),
        ask: +item.ask.toFixed(6),
        delta: +item.delta.toFixed(6),
      }))
    expect(round(priceRows(merged, tick, 50))).toEqual(round(priceRows(byHand, tick, 50)))
    expect(priceRows(byHand, tick, 50).length).toBeGreaterThan(1)
  })
})

describe('排序', () => {
  const rows = [row(1, 5, 2, 1, 4), row(2, 9, 1, 6, 3), row(3, 5, 7, 2, 3)]

  it('按一列排；同值按价格从高到低', () => {
    expect(sortRows(rows, { key: 'price', descending: true }).map((item) => item.bucket)).toEqual([3, 2, 1])
    expect(sortRows(rows, { key: 'price', descending: false }).map((item) => item.bucket)).toEqual([1, 2, 3])
    expect(sortRows(rows, { key: 'volume', descending: true }).map((item) => item.bucket)).toEqual([2, 3, 1])
    expect(sortRows(rows, { key: 'volume', descending: false }).map((item) => item.bucket)).toEqual([3, 1, 2])
    expect(sortRows(rows, { key: 'delta', descending: false }).map((item) => item.bucket)).toEqual([2, 3, 1])
  })

  it('点同一列反过来；点另一列从大到小', () => {
    expect(nextSort({ key: 'price', descending: true }, 'price')).toEqual({ key: 'price', descending: false })
    expect(nextSort({ key: 'price', descending: false }, 'price')).toEqual({ key: 'price', descending: true })
    expect(nextSort({ key: 'price', descending: false }, 'delta')).toEqual({ key: 'delta', descending: true })
  })
})

describe('高亮（照 ATAS，颜色用主题色）', () => {
  it('成交量、笔数各自的最大值；Delta 正的最大、负的最大', () => {
    expect(highlights([row(1, 5, 2, 1, 4), row(2, 9, 1, 6, 3), row(3, 5, 7, 2, 3)])).toEqual({
      volume: 9,
      trades: 7,
      maxDelta: 3,
      minDelta: -3,
    })
  })

  it('没有正的 Delta 就不标绿，没有负的就不标红；空表什么都不标', () => {
    expect(highlights([row(1, 5, 2, 4, 1), row(2, 3, 1, 3, 3)])).toMatchObject({ maxDelta: null, minDelta: -3 })
    expect(highlights([row(1, 5, 2, 1, 4)])).toMatchObject({ maxDelta: 3, minDelta: null })
    expect(highlights([])).toEqual({ volume: null, trades: null, maxDelta: null, minDelta: null })
  })
})

describe('导出 CSV', () => {
  it('列按现在的顺序与表头，行按现在的排序；价格按小数位、数量去掉浮点尾巴', () => {
    const rows = [{ bucket: 2, price: 100.5, volume: 0.30000000000000004, trades: 2, bid: 0.1, ask: 0.2, delta: 0.1 }]
    expect(
      pricesCsv(
        rows,
        [
          ['delta', 'Delta'],
          ['price', '价格'],
          ['volume', '成交量'],
        ],
        1,
      ),
    ).toBe('Delta,价格,成交量\r\n0.1,100.5,0.3\r\n')
  })
})
