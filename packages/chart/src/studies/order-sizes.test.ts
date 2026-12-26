// SPDX-License-Identifier: AGPL-3.0-only
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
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
    const { plots: auto, notes } = run('cvd-pro-multi', bars)
    // 头几根之前不到 1000 笔，定不出界限：不画，之后从 0 累计。
    const first = auto[0].values.findIndex((value) => value !== null)
    expect(orders.filter((order) => order.time < bars[first].time).length).toBeGreaterThanOrEqual(1000)
    expect(orders.filter((order) => order.time < bars[first - 1].time).length).toBeLessThan(1000)
    expect(notes![first - 1]!.key).toBe('short')
    expect(notes![first]!.key).toBe('restarted')
    const manual = run('cvd-pro-multi', bars, { smallBelow: 0.2, largeFrom: 3 }).plots
    const total = orders
      .filter((order) => order.time >= bars[first].time)
      .reduce((sum, order) => sum + (order.buy ? order.size : -order.size), 0)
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
  it('不留住算过的柱：图关了历史就能释放', async () => {
    setFlagsFromString('--expose_gc')
    const gc = runInNewContext('gc') as () => void
    const walk = recentSizes<number>()
    const refs = (() => {
      const list = Array.from({ length: 50 }, (_, i): Bar => ({ ...bars[0], time: i * MINUTE }))
      walk(list, 'k', 24, orderSamples, (_, recent) => recent.total)
      return list.map((bar) => new WeakRef(bar))
    })()
    await new Promise((resolve) => setTimeout(resolve, 0))
    gc()
    expect(refs.filter((ref) => ref.deref()).length).toBe(0)
  })

  it('正好整数个名额时不因为小数误差少一个：10 笔里最大的 1 - 80% 是 2 笔', () => {
    const bar = (time: number, count: number) =>
      ({
        time,
        orderSizes: Float64Array.from({ length: count * 3 }, (_, i) => [Math.floor(i / 3) + 1, 1, 0][i % 3]),
      }) as unknown as Bar
    const list = [bar(0, 10), bar(HOUR, 1)]
    const tops = recentSizes<number>()(list, 'k', 24, orderSamples, (_, recent) => recent.top(1 - 80 / 100))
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

/** 一笔成交：毫秒、价、量、方向。 */
let serial = 0
const fill = (time: number, price: number, amount: number, side: Trade['side']): Trade => ({
  id: String(serial++),
  time,
  price,
  amount,
  side,
})
/** 历史里 count 笔单，大小 1 到 5，跟后面的不在同一根分钟柱。 */
const past = (count: number) =>
  Array.from({ length: count }, (_, i) => fill(i * 10, 100, 1 + (i % 5), i % 2 ? 'buy' : 'sell'))
const minutes = (list: readonly Trade[], tick = 1) => {
  const builder = tradeBars({ type: 'time', ms: MINUTE }, tick)
  builder.push(list)
  return builder.bars
}

describe('审查里的算例', () => {
  const bounds = { smallBelow: 5, largeFrom: 10 }
  const lastSum = (list: readonly Bar[], inputs: StudyInputs) =>
    run('cvd-pro-multi', list, inputs).plots.map((plot) => plot.values.at(-1))

  it('大小单 CVD 中间缺一根：缺的那根断开，之后从 0 累计并写从什么时候起；换了会话不再写', () => {
    const list = minutes([
      fill(0, 100, 12, 'buy'),
      fill(MINUTE, 100, 30, 'sell'),
      fill(2 * MINUTE, 100, 2, 'sell'),
      fill(24 * HOUR, 100, 3, 'buy'),
    ]).map(({ orderSizes, ...bar }, index) => (index === 1 ? bar : { ...bar, orderSizes }))
    const { plots, notes } = run('cvd-pro-multi', list, bounds)
    expect(plots.map((plot) => plot.values)).toEqual([
      [0, null, -2, 3],
      [0, null, 0, 0],
      [12, null, 0, 0],
    ])
    expect(notes!.map((note) => note?.key)).toEqual(['bounds', 'missing', 'restarted', 'bounds'])
    expect(notes![2]!.values!.since).toBe('01-01 00:02')
  })

  it('大小单 CVD 遇到存档缺口（gapAfter）：从缺口后面那根重新累计，线断开', () => {
    const [first, last] = minutes([fill(0, 100, 12, 'buy'), fill(MINUTE, 100, 10, 'sell')])
    const { plots, notes } = run('cvd-pro-multi', [{ ...first, gapAfter: true }, last], bounds)
    expect(plots[2].values).toEqual([12, -10])
    expect(plots[2].breaks).toEqual([1])
    expect(notes![1]!.key).toBe('restarted')
  })

  it('没有成交的空柱不算缺：接着累计', () => {
    const [first, last] = minutes([fill(0, 100, 12, 'buy'), fill(2 * MINUTE, 100, 2, 'sell')])
    const empty: Bar = { time: MINUTE, open: 100, high: 100, low: 100, close: 100, volume: 0 }
    expect(lastSum([first, empty, last], bounds)).toEqual([-2, 0, 12])
  })

  it('自动界限历史不足时，单跨到的后几根也断开写原因，不画 0', () => {
    const builder = tradeBars({ type: 'tick', trades: 1 }, 1)
    builder.push([...[1, 1, 1, 1].map((time) => fill(time, 100, 10, 'buy')), fill(2, 100, 10, 'buy')])
    const empty: Bar = { time: 2, open: 100, high: 100, low: 100, close: 100, volume: 0 }
    const { plots, notes } = run('cvd-pro-multi', [...builder.bars, empty])
    for (const plot of plots) expect(plot.values).toEqual([null, null, null, null, null, null])
    expect(new Set(notes!.map((note) => note?.key))).toEqual(new Set(['short']))
  })

  it('自适应大单之前不到 1000 笔时不画，正好 1000 笔起画', () => {
    const buy = fill(MINUTE, 100, 3, 'buy')
    expect(run('adaptive-big-trades', minutes([buy])).marks!.bubbles).toEqual([])
    const big = fill(MINUTE, 100, 50, 'buy')
    const at = (count: number) => run('adaptive-big-trades', minutes([...past(count), big])).marks!.bubbles!.length
    expect([at(999), at(1000)]).toEqual([0, 1])
  })

  it('已经画出的大单不因为同一根里后来更大的单撤掉', () => {
    const early = [...past(1000), fill(MINUTE, 100, 6, 'buy')]
    const later = [...early, ...Array.from({ length: 50 }, (_, i) => fill(MINUTE + 1 + i, 100, 90, 'sell'))]
    const seen = (list: readonly Trade[]) => run('adaptive-big-trades', minutes(list)).marks!.bubbles!
    const [mark] = seen(early)
    expect(mark.value).toBe(6)
    expect(seen(later)).toContainEqual(mark)
    expect(seen(later)).toHaveLength(51)
  })

  it('一张主动单跨过收柱：整张记在它开始的那根，换哪种柱都分到同一档；一笔一笔推也一样', () => {
    const list = [fill(0, 100, 10, 'sell'), fill(1, 100, 6, 'buy'), fill(1, 100, 6, 'buy'), fill(2, 100, 1, 'sell')]
    for (const rule of [
      { type: 'time', ms: MINUTE },
      { type: 'tick', trades: 2 },
      { type: 'tick', trades: 1 },
      { type: 'volume', volume: 15 },
      { type: 'trades', merge: false },
    ] as const) {
      const whole = tradeBars(rule, 1)
      whole.push(list)
      expect(lastSum(whole.bars, bounds)).toEqual([-1, 0, 2])
      expect(whole.bars.flatMap((bar) => [...bar.bigOrders!].filter((_, i) => i % 5 === 2))).toHaveLength(3)
      const live = tradeBars(rule, 1)
      for (const item of list) live.push([item])
      expect(live.bars).toEqual(whole.bars)
    }
  })

  it('丢掉最早的柱之后，跨柱的那张单还记在原来那根', () => {
    const builder = tradeBars({ type: 'tick', trades: 1 }, 1)
    builder.push([fill(0, 100, 1, 'sell'), fill(1, 100, 6, 'buy')])
    builder.trim(1)
    expect(builder.push([fill(1, 100, 6, 'buy')])).toBe(0)
    expect(builder.bars.map((bar) => [...bar.orderSizes!])).toEqual([[12, 1, 0], []])
  })

  const cluster = (list: readonly Trade[], tick: number, inputs: StudyInputs) =>
    computeStudy(
      studyDef('cluster-search')!,
      minutes(list, tick),
      { topPercent: 0, ...inputs },
      { tick, visible: null },
    ).marks!.bubbles!

  it('找大单：买卖相等、方向全不明不算哪边占优', () => {
    const even = [fill(0, 100, 0.1, 'buy'), fill(1, 100, 0.2, 'buy'), fill(2, 100, 0.3, 'sell')]
    expect(cluster(even, 1, { side: 'buy' })).toEqual([])
    expect(cluster(even, 1, { side: 'sell' })).toEqual([])
    const [mark] = cluster(even, 1, {})
    const [unknown] = cluster([fill(0, 100, 5, 'unknown')], 1, {})
    const { buyColor, sellColor } = Object.fromEntries(
      studyDef('cluster-search')!.inputs.map((input) => [input.key, input.default]),
    )
    for (const { color } of [mark, unknown]) expect([buyColor, sellColor]).not.toContain(color)
    expect(mark.tooltip!.find((line) => line.id?.endsWith('sides'))!.values!.delta).toBe('0')
  })

  it('找大单：只有一个成交价 100.1 时是最高、最低、实体，不是影线', () => {
    const hit = (where: string) => cluster([fill(0, 100.1, 1, 'buy')], 0.1, { where, rowTicks: 1 }).length
    expect(['high', 'low', 'body', 'upperWick', 'lowerWick'].map(hit)).toEqual([1, 1, 1, 0, 0])
  })

  it('找大单：几个价位并一格时，跟影线有重叠的格子算影线；没有影线的柱不算', () => {
    const hits = (prices: number[], where: string, rowTicks: number) =>
      cluster(
        prices.map((price, i) => fill(i, price, 1, 'buy')),
        1,
        { where, rowTicks },
      ).length
    for (const rowTicks of [1, 2]) {
      expect(hits([100, 101, 100], 'upperWick', rowTicks)).toBe(1)
      expect(hits([101, 100, 101], 'lowerWick', rowTicks)).toBe(1)
      expect(hits([100, 100], 'upperWick', rowTicks)).toBe(0)
      expect(hits([101, 101], 'lowerWick', rowTicks)).toBe(0)
    }
  })

  it('找大单：新价线的成交超出线的高低时，只有装着最高（最低）价的那格算', () => {
    const lows = (prices: number[], where: string) => {
      const builder = tradeBars({ type: 'lineBreak', lines: 3, ms: MINUTE }, 1)
      builder.push(prices.map((price, i) => fill([0, MINUTE, 2 * MINUTE, 2 * MINUTE + 1][i], price, 1, 'buy')))
      return run('cluster-search', builder.bars, { topPercent: 0, rowTicks: 1, where }).marks!.bubbles!.map(
        (bubble) => bubble.price,
      )
    }
    expect(lows([100, 102, 103, 101], 'high')).toEqual([102])
    expect(lows([100, 98, 97, 99], 'low')).toEqual([98])
  })

  it('找大单：成交量、Delta、倍数的边界不受拆单影响', () => {
    const whole = [fill(0, 100, 0.3, 'buy')]
    const split = [fill(0, 100, 0.1, 'buy'), fill(0, 100, 0.2, 'buy')]
    for (const list of [whole, split]) {
      expect(cluster(list, 1, { maxVolume: 0.3 })).toHaveLength(1)
      expect(cluster(list, 1, { minVolume: 0.3, minDelta: 0.3 })).toHaveLength(1)
      expect(cluster([...list, fill(1, 100, 0.1, 'sell')], 1, { ratio: 3 })).toHaveLength(1)
    }
  })

  it('找大单按排名找：之前不到 300 格时不标，同一根里后来的成交不影响', () => {
    const list = [fill(0, 100, 3, 'buy'), fill(1, 200, 5, 'sell')]
    expect(cluster(list, 1, { topPercent: 1, rowTicks: 1 })).toEqual([])
  })
})
