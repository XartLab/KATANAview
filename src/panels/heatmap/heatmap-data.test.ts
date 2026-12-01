// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import {
  TradeLog,
  bookColumn,
  clusterTrades,
  clusterWithStats,
  cvdPoints,
  ladderWindow,
  tradeLevel,
  volumeBins,
} from './heatmap-data'
import { MIN_BUBBLE_RADIUS } from './heatmap-view'

const trade = (id: string, time: number, price: number, amount: number, side: Trade['side']): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})

describe('热力图的数据整理', () => {
  it('订单簿归并成一列：买单往下、卖单往上，买一卖一取归并后的档', () => {
    const { levels, bid, ask } = bookColumn(
      new Map([
        [99.9, 1],
        [99.5, 2],
        [98, 4],
      ]),
      new Map([
        [100.1, 3],
        [101, 5],
      ]),
      0.1,
      10,
    )
    expect(bid).toBe(99)
    expect(ask).toBe(101)
    expect(levels.get(99)).toBe(3)
    expect(levels.get(98)).toBe(4)
    expect(levels.get(101)).toBe(8)
    expect(bookColumn(new Map(), new Map(), 0.1, 1)).toMatchObject({ bid: null, ask: null })
  })

  it('成交的档：主动买往上归、主动卖往下归', () => {
    expect(tradeLevel({ price: 100.05, side: 'buy' }, 0.01, 10)).toBe(1001)
    expect(tradeLevel({ price: 100.05, side: 'sell' }, 0.01, 10)).toBe(1000)
    expect(tradeLevel({ price: 100.06, side: 'unknown' }, 0.01, 10)).toBe(1001)
  })

  it('成交日志：按 id 去重（先订再拉的重叠只留一份）、乱序的排好、超过容量丢最老的', () => {
    const log = new TradeLog(3)
    log.add([trade('c', 30, 1, 1, 'buy')])
    log.add([trade('a', 10, 1, 1, 'buy'), trade('b', 20, 1, 1, 'buy'), trade('c', 30, 1, 1, 'buy')])
    expect(log.between(0, 100).map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(log.add([trade('c', 30, 1, 1, 'buy')])).toBe(false)
    log.add([trade('d', 40, 1, 1, 'sell')])
    expect(log.between(0, 100).map((item) => item.id)).toEqual(['b', 'c', 'd'])
    expect(log.between(20, 30).map((item) => item.id)).toEqual(['b', 'c'])
    // 丢掉的 a 再来一次算新的。
    log.add([trade('a', 50, 1, 1, 'buy')])
    expect(log.size).toBe(3)
  })

  it('气泡：同一聚合窗、同一档合成一个，画在窗中间；面积跟量成正比；Pie 按卖出占比、Dominant 取多的一边', () => {
    const trades = [
      trade('1', 100, 10, 3, 'buy'),
      trade('2', 900, 10, 1, 'sell'),
      trade('3', 1200, 10, 1, 'buy'),
      trade('4', 200, 10, 5, 'unknown'),
    ]
    const options = { tick: 1, step: 1, windowMs: 1000, maxRadius: 20, calc: 'volume' as const, fill: 'pie' as const }
    const bubbles = clusterTrades(trades, options)
    // 买单往上归、卖单往下归：价格 10 正好在档上，两边都是第 10 档。
    expect(bubbles).toHaveLength(2)
    expect(bubbles[0]).toEqual({ time: 500, level: 10, radius: 20, sell: 0.25 })
    // 第二个窗 [1000, 2000) 只有 1200 的一笔：画在这一笔那里，不画到窗中间（1500）去。
    expect(bubbles[1].time).toBe(1200)
    expect(bubbles[1].radius).toBeCloseTo(20 * Math.sqrt(1 / 4))
    expect(clusterTrades(trades, { ...options, fill: 'dominant' })[0].sell).toBe(0)
    // Delta：买卖之差，3 − 1 = 2 与 1 比。
    const delta = clusterTrades(trades, { ...options, calc: 'delta' })
    expect(delta[0].radius).toBe(20)
    expect(delta[1].radius).toBeCloseTo(20 * Math.sqrt(1 / 2))
    expect(clusterTrades([], options)).toEqual([])
  })

  it('气泡：半径不到 MIN_BUBBLE_RADIUS 的不画（只撒满小点）', () => {
    // 最大的 100、另一个 1：面积比 1/100，半径 20 × 0.1 = 2 像素，不到 3。
    const trades = [trade('1', 100, 10, 100, 'buy'), trade('2', 1100, 10, 1, 'sell'), trade('3', 2100, 10, 9, 'sell')]
    const bubbles = clusterTrades(trades, {
      tick: 1,
      step: 1,
      windowMs: 1000,
      maxRadius: 20,
      calc: 'volume',
      fill: 'pie',
    })
    expect(bubbles.map((bubble) => bubble.time)).toEqual([100, 2100])
    expect(bubbles[1].radius).toBeCloseTo(6)
    expect(Math.min(...bubbles.map((bubble) => bubble.radius))).toBeGreaterThanOrEqual(MIN_BUBBLE_RADIUS)
  })

  it('气泡图例的读数：最大、中位的量与半径取自画出来的气泡，最小量是半径刚好 3 像素时的量；Delta 与 Volume 读的是各自的量', () => {
    const options = { tick: 1, step: 1, windowMs: 1000, maxRadius: 20, calc: 'volume' as const, fill: 'pie' as const }
    // 第一窗同一档里买 6 卖 4：Volume 是 10，Delta 是 2；再是第二窗 9、第三窗 0.5、第四窗 4。
    const trades = [
      trade('1', 100, 10, 6, 'buy'),
      trade('2', 200, 10, 4, 'sell'),
      trade('3', 1100, 10, 9, 'sell'),
      trade('4', 2100, 10, 0.5, 'buy'),
      trade('5', 3100, 10, 4, 'buy'),
    ]
    const volume = clusterWithStats(trades, options)
    // 四个都画出来（最小的 0.5：面积比 0.05，半径 20 × √0.05 ≈ 4.47，不小于 3）。
    expect(volume.bubbles).toHaveLength(4)
    expect(volume.stats!.large).toEqual({ amount: 10, radius: 20 })
    // 四个量 0.5、4、9、10 取偏小的中位数：第 (4 − 1) >> 1 = 1 个，是 4。
    expect(volume.stats!.median.amount).toBe(4)
    expect(volume.stats!.median.radius).toBeCloseTo(20 * Math.sqrt(4 / 10))
    expect(volume.stats!.minimum).toBeCloseTo(10 * (MIN_BUBBLE_RADIUS / 20) ** 2)
    const delta = clusterWithStats(trades, { ...options, calc: 'delta' })
    expect(delta.stats!.large.amount).toBe(9)
    // 同一份 clusterTrades 的结果跟带读数的版本一致。
    expect(clusterTrades(trades, options)).toEqual(volume.bubbles)
  })

  it('气泡图例的读数：半径不到 MIN_BUBBLE_RADIUS 的不进中位；没有气泡是 null', () => {
    const options = { tick: 1, step: 1, windowMs: 1000, maxRadius: 20, calc: 'volume' as const, fill: 'pie' as const }
    // 100 与 1：半径 20 与 2（不到 3，不画）。画出来的只有一个，中位也是它。
    const trades = [trade('1', 100, 10, 100, 'buy'), trade('2', 1100, 10, 1, 'sell')]
    const { bubbles, stats } = clusterWithStats(trades, options)
    expect(bubbles).toHaveLength(1)
    expect(stats!.median).toEqual(stats!.large)
    // 最小量 100 × (3 / 20)² = 2.25：比它小的 1 确实没画，比它大的会画。
    expect(stats!.minimum).toBeCloseTo(2.25)
    expect(clusterWithStats([], options)).toEqual({ bubbles: [], stats: null })
    expect(clusterWithStats([trade('u', 100, 10, 5, 'unknown')], options).stats).toBeNull()
  })

  it('聚合窗取整到一串固定的时长', () => {
    expect(ladderWindow(3_600)).toBe(5_000)
    expect(ladderWindow(1)).toBe(100)
    expect(ladderWindow(1e9)).toBe(3_600_000)
  })

  it('成交量按桶分买卖', () => {
    expect(
      volumeBins([trade('1', 100, 1, 2, 'buy'), trade('2', 900, 1, 1, 'sell'), trade('3', 1200, 1, 4, 'buy')], 1000),
    ).toEqual([
      { time: 0, buy: 2, sell: 1, count: 2 },
      { time: 1000, buy: 4, sell: 0, count: 1 },
    ])
  })
})

describe('热力图：最新成交、CVD 与量柱笔数', () => {
  it('最新一笔取时间最大的，乱序到达也一样；清空后没有', () => {
    const log = new TradeLog(10)
    expect(log.last).toBeUndefined()
    log.add([trade('b', 200, 101, 1, 'sell'), trade('a', 100, 100, 1, 'buy')])
    expect(log.last?.price).toBe(101)
    log.clear()
    expect(log.last).toBeUndefined()
  })

  it('起点之前的累计 delta：买加卖减，方向不明的不算', () => {
    const log = new TradeLog(10)
    log.add([
      trade('a', 100, 100, 5, 'buy'),
      trade('b', 150, 100, 2, 'sell'),
      trade('c', 160, 100, 9, 'unknown'),
      trade('d', 300, 100, 4, 'buy'),
    ])
    expect(log.deltaBefore(200)).toBe(3)
    expect(log.deltaBefore(100)).toBe(0)
    expect(log.deltaBefore(1_000)).toBe(7)
  })

  it('CVD 每桶往上累加 buy − sell，从起点值起算；桶的点落在桶末', () => {
    const points = cvdPoints(
      [trade('a', 10, 1, 5, 'buy'), trade('b', 20, 1, 2, 'sell'), trade('c', 1_050, 1, 6, 'sell')],
      1_000,
      10,
    )
    expect(points).toEqual([
      { time: 1_000, value: 13 },
      { time: 2_000, value: 7 },
    ])
  })

  it('量柱按桶记笔数（买卖两边加起来，方向不明的不记）', () => {
    const bins = volumeBins(
      [trade('a', 10, 1, 5, 'buy'), trade('b', 20, 1, 2, 'sell'), trade('c', 30, 1, 2, 'unknown')],
      1_000,
    )
    expect(bins).toEqual([{ time: 0, buy: 5, sell: 2, count: 2 }])
  })
})
