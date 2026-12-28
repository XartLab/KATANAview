// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthUpdate } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import {
  BUCKETS,
  bucketLabel,
  deltaRows,
  deltaTotals,
  deltaWindow,
  formatChange,
  histogram,
  historyDepth,
  levelChange,
  liveBook,
  snapshotBook,
  sharedDelta,
  bucketCount,
  type Book,
} from './book-delta-model'

/** 一本盘口；覆盖范围不给时按有单的最低、最高档位。 */
const book = (entries: [number, number][], low?: number, high?: number): Book => {
  const levels = new Map(entries)
  return { levels, low: low ?? Math.min(...levels.keys()), high: high ?? Math.max(...levels.keys()) }
}

describe('订单簿 Delta 的时段', () => {
  it('整本增减只计两次快照共同覆盖的价位，独立于屏幕窗口，可逐档换算金额', () => {
    const start = book([
      [1, 30],
      [3, 4],
      [5, 2],
      [6, 1],
    ])
    const now = book([
      [2, 3],
      [5, 1],
      [6, 3],
      [8, 60],
    ])
    expect(deltaTotals(start, now, 10, 'base')).toEqual({ added: 5, removed: 5 })
    expect(deltaTotals(start, now, 10, 'usd')).toEqual({ added: 180, removed: 170 })
    expect(deltaTotals(start, null, 10, 'base')).toBeNull()
    expect(deltaTotals(start, book([[8, 1]]), 10, 'base')).toBeNull()
  })
  it('共同比较只保留两个时点都有量且变动的档，过滤截断边界，5 分钟按现价上下 5% 筛选', () => {
    const start = book([
      [70, 8],
      [80, 11],
      [95, 2],
      [96, 1],
      [97, 5],
      [100, 7],
      [110, 1],
      [120, 2],
    ])
    const now = book([
      [70, 1],
      [80, 10],
      [95, 3],
      [97, 5],
      [98, 30],
      [100, 2],
      [110, 4],
      [120, 18],
    ])
    const all = sharedDelta(start, now, 1, 'base', '1h', 100)
    expect(all.rows.map((r) => [r.index, r.value])).toEqual([
      [110, 3],
      [100, -5],
      [95, 1],
      [80, -1],
    ])
    expect(all.totals).toEqual({ added: 4, removed: 6 })
    const short = sharedDelta(start, now, 1, 'usd', '5m', 100)
    expect(short.rows.map((r) => r.index)).toEqual([100, 95])
    expect(short.totals).toEqual({ added: 95, removed: 500 })
    expect(sharedDelta(now, now, 1, 'base', '5m', 100).empty).toBe('unchanged')
    expect(sharedDelta(start, book([[91, 2]]), 1, 'base', '1h', 100).empty).toBe('no-baseline')
  })
  it('按时段划分直方图，最后一格是现在所在的这一格', () => {
    const now = Date.UTC(2026, 9, 8, 3, 7, 30)
    expect(bucketCount('5m')).toBe(5)
    expect(bucketCount('4h')).toBe(8)
    expect(deltaWindow('5m', now).step).toBe(60_000)
    expect(deltaWindow('1h', now)).toEqual({ start: Date.UTC(2026, 9, 8, 2, 10), step: 300_000 })
    expect(deltaWindow('4h', now)).toEqual({ start: Date.UTC(2026, 9, 7, 23, 30), step: 1_800_000 })
    expect(deltaWindow('12h', now)).toEqual({ start: Date.UTC(2026, 9, 7, 16), step: 3_600_000 })
    expect(deltaWindow('1d', now)).toEqual({ start: Date.UTC(2026, 9, 7, 4), step: 7_200_000 })
    const { start, step } = deltaWindow('1h', now)
    expect(start + (BUCKETS - 1) * step).toBeLessThanOrEqual(now)
    expect(start + BUCKETS * step).toBeGreaterThan(now)
  })

  it('要历史时每侧几档：覆盖价格上下 5%，不少于 50、不多于 3500；不知道价格按 400', () => {
    expect(historyDepth(60_000, 5)).toBe(600)
    expect(historyDepth(60_000, 0.1)).toBe(3500)
    expect(historyDepth(60_000, 500)).toBe(50)
    expect(historyDepth(null, 5)).toBe(400)
  })
})

describe('订单簿 Delta 的价梯', () => {
  it('每一行是两端的整本相减：买卖两侧合在一起，没变的价位只写价格', () => {
    const start = book(
      [
        [101, 2],
        [100, 5],
        [99, 1],
      ],
      98,
      102,
    )
    const now = book([
      [102, 4],
      [101, 2],
      [100, 3],
      [98, 1],
    ])
    const rows = deltaRows({ now, start, top: 102, count: 5, width: 10, units: 'base', best: 100 })
    expect(rows.map((row) => [row.index, row.price, row.value, row.known, row.best])).toEqual([
      [102, 1020, 4, true, false],
      [101, 1010, null, true, false],
      [100, 1000, -2, true, true],
      [99, 990, -1, true, false],
      [98, 980, 1, true, false],
    ])
  })

  it('只比两本都覆盖到的价位：一本截得浅，范围外不出柱（不知道那时挂了多少）', () => {
    // 起点那本只覆盖 99–101；现在这本覆盖 97–103。
    const start = book([
      [99, 1],
      [101, 1],
    ])
    const now = book([
      [97, 5],
      [99, 2],
      [101, 1],
      [103, 5],
    ])
    const rows = deltaRows({ now, start, top: 103, count: 7, width: 1, units: 'base', best: 99 })
    expect(rows.map((row) => row.value)).toEqual([null, null, null, null, 1, null, null])
    expect(rows.map((row) => row.known)).toEqual([false, false, true, true, true, false, false])
    expect(levelChange(start, now, 100)).toBe(0)
    expect(levelChange(start, now, 102)).toBeNull()
    // 没有起点那本（还没要到、或数据源那一刻没有记录）：全都不知道。
    expect(
      deltaRows({ now, start: null, top: 103, count: 2, width: 1, units: 'base', best: 99 }).map((row) => row.value),
    ).toEqual([null, null])
  })

  it('美元按这一档的价格折算', () => {
    const rows = deltaRows({
      now: book([[100, 3]]),
      start: book([[100, 1]]),
      top: 100,
      count: 1,
      width: 0.5,
      units: 'usd',
      best: null,
    })
    expect(rows[0].value).toBe(100)
  })

  it('两本按不同顺序合并出来的浮点误差算没变', () => {
    expect(levelChange(book([[1, 0.1 + 0.2]]), book([[1, 0.3]]), 1)).toBe(0)
    expect(levelChange(book([[1, 0.3]]), book([[1, 0.3001]]), 1)).toBeCloseTo(0.0001)
  })

  it('实时整本并档：买盘往下归、卖盘往上归；覆盖范围是有单的最低、最高档位', () => {
    // 最小价位 1，5 个一档。买 99、97 → 档 19；买 94 → 档 18；卖 101、104 → 档 21；卖 106 → 档 22。
    expect(
      liveBook(
        new Map([
          [99, 1],
          [97, 2],
          [94, 4],
        ]),
        new Map([
          [101, 1],
          [104, 2],
          [106, 4],
        ]),
        1,
        5,
      ),
    ).toEqual(
      book([
        [19, 3],
        [18, 4],
        [21, 3],
        [22, 4],
      ]),
    )
    expect(liveBook(new Map(), new Map(), 1, 5)).toBeNull()
  })

  it('订单簿历史的一本：价格除以档宽就是档位；两侧都空是数据源那一刻没有记录', () => {
    expect(snapshotBook([{ price: 95, amount: 3 }], [{ price: 105, amount: 1 }], 5)).toEqual(
      book([
        [19, 3],
        [21, 1],
      ]),
    )
    expect(snapshotBook([], [], 5)).toBeNull()
  })

  it('跟模拟市场对得上：同一刻的实时整本按档合并，在历史截到的范围里跟那一本历史一样', async () => {
    const time = Date.UTC(2026, 9, 8, 3)
    const feed = createSimFeed({ now: () => time, every: () => () => {} })
    let update: DepthUpdate | null = null
    feed.subscribeDepth!({ symbol: 'SIM1USDT-PERP.SIM' }, (next) => {
      update = next
    })
    const tick = 0.1
    const step = 50
    // 每侧只要 20 档：比模拟盘口铺的浅，截档的口径（从最优价所在的那一档往外数）才验得到。
    const [snapshot] = await feed.getDepthHistory!({
      symbol: 'SIM1USDT-PERP.SIM',
      start: time,
      end: time,
      step: 1000,
      group: tick * step,
      depth: 20,
      signal: new AbortController().signal,
    })
    const live = liveBook(
      new Map(update!.bids.map((level) => [level.price, level.amount])),
      new Map(update!.asks.map((level) => [level.price, level.amount])),
      tick,
      step,
    )!
    const past = snapshotBook(snapshot.bids, snapshot.asks, tick * step)!
    expect(live.high - live.low).toBeGreaterThan(past.high - past.low)
    let compared = 0
    for (let index = past.low; index <= past.high; index += 1) {
      expect(levelChange(past, live, index)).toBe(0)
      compared += 1
    }
    expect(compared).toBeGreaterThan(30)
  })
})

describe('订单簿 Delta 的直方图', () => {
  it('每一格是格末减格初，最后一格到现在；加起来等于整段的净变化', () => {
    const snapshots = [book([[7, 1]], 6, 8), book([[7, 4]], 6, 8), book([[6, 1]], 6, 8), book([[7, 2]], 6, 8)]
    const now = book([[7, 5]], 6, 8)
    expect(histogram(snapshots, now, 7)).toEqual([3, -4, 2, 3])
    expect(histogram(snapshots, now, 7).reduce((sum, value) => sum! + value!, 0)).toBe(
      levelChange(snapshots[0], now, 7),
    )
    expect(histogram(snapshots, now, 8)).toEqual([0, 0, 0, 0])
  })

  it('数据源没有记录的那一本两边的格是 null', () => {
    const snapshots = [book([[7, 1]]), null, book([[7, 2]])]
    expect(histogram(snapshots, book([[7, 5]]), 7)).toEqual([null, null, 3])
  })

  it('时刻按显示时区写 HH:MM，最后一格写「现在」', () => {
    const start = new Date(2026, 9, 8, 9, 5).getTime()
    expect(bucketLabel(start, false, '现在', 'local')).toBe('09:05')
    expect(bucketLabel(Date.UTC(2026, 9, 8, 1, 5), false, '现在', 'Asia/Shanghai')).toBe('09:05')
    expect(bucketLabel(start, true, '现在')).toBe('现在')
  })

  it('变化量带正负号', () => {
    expect(formatChange(140.07, 'base')).toBe('+140')
    expect(formatChange(-5.18, 'base')).toBe('-5.18')
    expect(formatChange(12_500, 'usd')).toBe('+$12.5K')
  })
})
