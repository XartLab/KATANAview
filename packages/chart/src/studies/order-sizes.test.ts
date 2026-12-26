// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Trade } from '../data/datafeed'
import { tradeBars } from '../data/trade-bars'
import type { Bar } from '../model/types'
import { orderSamples } from './order-sizes'
import { recentSizes } from './recent-sizes'
import { computeStudy, studyDef } from './registry'
import type { StudyInputs } from './types'

// 三个按大小找单的指标，拿同一段逐笔用最笨的办法（逐笔过滤、排序、数个数）重算一遍对数。

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** 固定的伪随机：大小有长尾、常常一张单拆几笔、偶尔方向不明。 */
function sample(minutes: number, perMinute: number): Trade[] {
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const out: Trade[] = []
  let price = 1000
  for (let i = 0; i < minutes * perMinute; i++) {
    const time = Math.floor((i / perMinute) * MINUTE)
    const roll = random()
    const side = roll < 0.03 ? 'unknown' : roll < 0.5 ? 'buy' : 'sell'
    price += Math.round((random() - 0.5) * 4)
    const fills = random() < 0.3 ? 3 : 1
    for (let k = 0; k < fills; k++)
      out.push({ id: `${i}-${k}`, time, price: price + k, amount: Math.ceil(0.5 / (random() + 0.001)) / 10, side })
  }
  return out
}

type Order = { time: number; buy: boolean; size: number }
function ordersOf(trades: readonly Trade[]): Order[] {
  const out: Order[] = []
  let last: Trade | null = null
  for (const trade of trades) {
    if (trade.side !== 'unknown') {
      const buy = trade.side === 'buy'
      if (last && last.side === trade.side && last.time === trade.time) out[out.length - 1].size += trade.amount
      else out.push({ time: trade.time, buy, size: trade.amount })
    }
    last = trade
  }
  return out.map((order) => ({ ...order, size: Number(order.size.toPrecision(12)) }))
}

const build = (trades: readonly Trade[], batch = trades.length) => {
  const builder = tradeBars({ type: 'time', ms: 5 * MINUTE }, 1)
  for (let at = 0; at < trades.length; at += batch) builder.push(trades.slice(at, at + batch))
  return builder.bars
}
const run = (id: string, bars: readonly Bar[], inputs: StudyInputs = {}) =>
  computeStudy(studyDef(id)!, bars, inputs, { tick: 1, visible: null })

const trades = sample(150, 100)
const orders = ordersOf(trades)
const bars = build(trades)
/** 一根柱拿来比的那些单：它开始之前两小时里的。 */
const before = (bar: Bar) => orders.filter((order) => order.time < bar.time && order.time >= bar.time - 120 * MINUTE)
const inside = (bar: Bar) => orders.filter((order) => order.time >= bar.time && order.time < bar.time + 5 * MINUTE)
/** 前 fraction 从多大起：最小的那个大小，使得不小于它的不超过这么多。 */
const top = (list: readonly Order[], fraction: number) => {
  const room = Math.max(1, Math.floor(list.length * fraction))
  const sizes = [...new Set(list.map((order) => order.size))].sort((a, b) => a - b)
  return sizes.find((size) => list.filter((order) => order.size >= size).length <= room) ?? sizes.at(-1)!
}

describe('柱上每一笔单的大小', () => {
  it('同一毫秒同方向的成交合成一笔，一笔不漏；一批一批推过来和一次建完一样', () => {
    const live = build(trades, 7)
    expect(live).toEqual(bars)
    const sizes = bars.flatMap((bar) => {
      const rows = bar.orderSizes!
      return Array.from({ length: rows.length / 3 }, (_, i) => rows[i * 3 + 1] + rows[i * 3 + 2])
    })
    expect(sizes.reduce((sum, value) => sum + value, 0)).toBe(orders.length)
  })
})

describe('自适应大单', () => {
  it('标出来的正好是比之前两小时前 1% 门槛大的那些；说明里的名次对得上', () => {
    const { marks } = run('adaptive-big-trades', bars, { topPercent: 1, hours: 2 })
    let checked = 0
    for (let index = 15; index < bars.length; index++) {
      const past = before(bars[index])
      expect(past.length).toBeGreaterThanOrEqual(1000)
      const least = top(past, 0.01)
      const want = inside(bars[index]).filter((order) => order.size >= least)
      const got = marks!.bubbles!.filter((bubble) => bubble.index === index)
      const sorted = (sizes: number[]) => sizes.sort((a, b) => a - b)
      expect(sorted(got.map((bubble) => bubble.value!))).toEqual(sorted(want.map((order) => order.size)))
      for (const bubble of got) {
        const rank = bubble.tooltip![1].values!
        expect(rank.total).toBe(past.length.toLocaleString('en-US'))
        const share = Math.max(1, past.filter((order) => order.size >= bubble.value!).length) / past.length
        expect(parseFloat(String(rank.share))).toBeCloseTo(share * 100, 1)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10)
  })

  it('后来的成交、往前补的历史都不改已经收完的柱上标的', () => {
    const inputs = { topPercent: 1, hours: 1 }
    const marksAt = (list: readonly Bar[], time: number) =>
      run('adaptive-big-trades', list, inputs).marks!.bubbles!.flatMap(({ index, ...rest }) =>
        list[index].time === time ? [rest] : [],
      )
    const at = bars[20].time
    const whole = marksAt(bars, at)
    expect(marksAt(bars.slice(0, 22), at)).toEqual(whole)
    expect(marksAt(bars.slice(8), at)).toEqual(whole)
  })
})

describe('大小单 CVD', () => {
  it('三条线加起来是全部的累计 Delta；自己填界限时每条线等于逐笔加出来的', () => {
    const auto = run('cvd-pro-multi', bars).plots
    const manual = run('cvd-pro-multi', bars, { smallBelow: 0.2, largeFrom: 3 }).plots
    const total = orders.reduce((sum, order) => sum + (order.buy ? order.size : -order.size), 0)
    const last = (plots: typeof auto) => plots.map((plot) => plot.values.at(-1)!)
    expect(last(auto).reduce((sum, value) => sum + value, 0)).toBeCloseTo(total, 6)
    const part = (from: number, to: number) =>
      orders
        .filter((order) => order.size >= from && order.size < to)
        .reduce((sum, order) => sum + (order.buy ? order.size : -order.size), 0)
    last(manual).forEach((value, k) => expect(value).toBeCloseTo([part(0, 0.2), part(0.2, 3), part(3, Infinity)][k], 6))
    expect(last(manual)[2]).not.toBeCloseTo(0, 3)
  })
})

describe('近期分布', () => {
  it('正好整数个名额时不因为小数误差少一个：10 笔里最大的 1 - 80% 是 2 笔', () => {
    const bar = (time: number, count: number) =>
      ({
        time,
        orderSizes: Float64Array.from({ length: count * 3 }, (_, i) => [Math.floor(i / 3) + 1, 1, 0][i % 3]),
      }) as unknown as Bar
    const list = [bar(0, 10), bar(HOUR, 1)]
    const tops = recentSizes<number>(1)(list, 'k', 24, orderSamples, (_, recent) => recent.top(1 - 80 / 100))
    expect(tops[1]).toBe(9)
  })
})

describe('找大单', () => {
  const cells = bars.flatMap((bar, index) => {
    const map = new Map<number, { volume: number; buy: number; sell: number; trades: number }>()
    for (const trade of trades) {
      if (trade.time < bar.time || trade.time >= bar.time + 5 * MINUTE) continue
      const low = Math.floor(trade.price / 2) * 2
      const cell = map.get(low) ?? { volume: 0, buy: 0, sell: 0, trades: 0 }
      cell.volume += trade.amount
      cell.trades++
      if (trade.side === 'buy') cell.buy += trade.amount
      if (trade.side === 'sell') cell.sell += trade.amount
      map.set(low, cell)
    }
    return [...map].map(([low, cell]) => ({ index, low, ...cell }))
  })
  const found = (inputs: StudyInputs) =>
    run('cluster-search', bars, { rowTicks: 2, topPercent: 0, ...inputs })
      .marks!.bubbles!.map((bubble) => `${bubble.index}:${bubble.row!.low + 0.5}`)
      .sort()
  const want = (test: (cell: (typeof cells)[number]) => boolean) =>
    cells
      .filter(test)
      .map((cell) => `${cell.index}:${cell.low}`)
      .sort()

  it('成交量、Delta、买卖比、笔数同时要满足；每个条件单独也管用', () => {
    const both = want(
      (cell) =>
        cell.volume >= 20 &&
        Math.abs(cell.buy - cell.sell) >= 5 &&
        cell.trades >= 10 &&
        Math.max(cell.buy, cell.sell) >= 1.5 * Math.min(cell.buy, cell.sell),
    )
    expect(both.length).toBeGreaterThan(3)
    expect(found({ minVolume: 20, minDelta: 5, minTrades: 10, ratio: 1.5 })).toEqual(both)
    expect(found({ minVolume: 20 })).toEqual(want((cell) => cell.volume >= 20))
    expect(found({ minTrades: 15 })).toEqual(want((cell) => cell.trades >= 15))
    expect(found({ minDelta: 10, side: 'sell' })).toEqual(want((cell) => cell.sell - cell.buy >= 10))
  })
})
