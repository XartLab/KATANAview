// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { askBidBars, bidAsk, cumulativeDelta, delta, volumePerTrade } from './delta'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

const DAY = 86_400_000
const UP = '#5bd36b'
const DOWN = '#ff5a5a'

/** 一根柱：levels 是 [价位, 主动买, 主动卖, 方向不明, 笔数]；开收给了就用，柱内 Delta 的高低给了就带上。 */
function bar(
  time: number,
  levels: readonly (readonly [number, number, number, number, number])[],
  extra: Partial<Bar> = {},
): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell, unknown, trades], index) =>
    rows.set([price, buy + sell + unknown, trades, buy, sell], index * PRICE_VOLUME.stride),
  )
  const volume = levels.reduce((sum, [, buy, sell, unknown]) => sum + buy + sell + unknown, 0)
  return { time, open: 100, high: 101, low: 99, close: 100, volume, priceVolumes: rows, ...extra }
}

const run = (
  compute: (bars: readonly Bar[], inputs: StudyInputs) => ReturnType<typeof delta>,
  id: string,
  bars: Bar[],
  inputs: StudyInputs = {},
) => compute(bars, resolveInputs(studyDef(id)!, inputs))

describe('Delta（照 ATAS Delta.cs）', () => {
  const bars = [
    bar(0, [[100, 8, 3, 0, 4]], { maxDelta: 6, minDelta: -1, open: 100, close: 101 }),
    bar(60_000, [[100, 1, 5, 0, 3]], { maxDelta: 0.5, minDelta: -4, open: 101, close: 102 }),
    bar(120_000, [[100, 2, 0, 0, 1]], { maxDelta: 2, minDelta: 2, open: 102, close: 101 }),
  ]

  it('蜡烛：开 0、收 Delta、高低是柱内 Delta 的最高最低；高低一样时没走到的那边记 0', () => {
    const [plot] = run(delta, 'delta', bars).plots
    expect(plot.kind).toBe('candles')
    expect(plot.values).toEqual([5, -4, 2])
    expect(plot.ohlc).toEqual({ open: [0, 0, 0], high: [6, 0.5, 2], low: [-1, -4, 0] })
  })

  it('取绝对值：都往上画，负的用卖方色；高是两头绝对值大的那个，低是小的（不超过 |Delta|）', () => {
    const [plot] = run(delta, 'delta', bars, { minimized: true }).plots
    expect(plot.values).toEqual([5, 4, 2])
    expect(plot.ohlc!.high).toEqual([6, 4, 2])
    expect(plot.ohlc!.low).toEqual([1, 0.5, 0])
    expect(plot.colors).toEqual([UP, DOWN, UP])
  })

  it('过滤：K 线方向、Delta 正负、最小 |Delta|，过滤掉的那根记 0', () => {
    expect(run(delta, 'delta', bars, { barsDirection: 'bullish' }).plots[0].values).toEqual([5, -4, 0])
    expect(run(delta, 'delta', bars, { deltaType: 'positive' }).plots[0].values).toEqual([5, 0, 2])
    expect(run(delta, 'delta', bars, { filter: 3 }).plots[0].values).toEqual([5, -4, 0])
  })

  it('背离（K 线涨、Delta 跌或反过来）涂橙色；柱状样式按正负上色，高低柱样式多两组灰柱', () => {
    // 第二根 K 线涨、Delta 跌；第三根 K 线跌、Delta 涨
    expect(run(delta, 'delta', bars, { divergence: true }).plots[0].colors).toEqual([null, '#ffa500', '#ffa500'])
    const histogram = run(delta, 'delta', bars, { mode: 'histogram' }).plots
    expect(histogram.map((plot) => [plot.key, plot.kind])).toEqual([['delta', 'histogram']])
    expect(histogram[0].colors).toEqual([UP, DOWN, UP])
    expect(run(delta, 'delta', bars, { mode: 'highLow' }).plots.map((plot) => plot.key)).toEqual([
      'high',
      'low',
      'delta',
    ])
    expect(run(delta, 'delta', bars, { mode: 'bars' }).plots[0].kind).toBe('bars')
  })

  it('背离点画在主图上：K 线涨 Delta 跌在最高价上方一个跌色点，K 线跌 Delta 涨在最低价下方一个涨色点', () => {
    const { marks } = run(delta, 'delta', bars, { divergenceDots: true })
    expect(marks!.dots!.map((dot) => [dot.index, dot.price, dot.color, dot.offset])).toEqual([
      [1, 101, DOWN, -10],
      [2, 99, UP, 10],
    ])
    expect(run(delta, 'delta', bars).marks).toBeUndefined()
  })

  it('吸收：上影线长过阈值时在影线中段画一个跌色小块，下影线画涨色的', () => {
    const output = run(delta, 'delta', bars, { absorption: true, absorptionValue: 0.8 })
    const absorption = output.plots.find((plot) => plot.key === 'absorption')!
    // 第一根：收 5、高 6，上影线 1 > 下影线（开 0 − 低 −1 = 1）不成立，两边一样长，不画；第二根：收 −4 < 开 0，上影线 0.5、下影线 0，不到阈值
    expect(absorption.values).toEqual([null, null, null])
    const long = run(delta, 'delta', [bar(0, [[100, 3, 0, 0, 1]], { maxDelta: 7, minDelta: 0 })], {
      absorption: true,
      absorptionValue: 2,
    })
    const block = long.plots.find((plot) => plot.key === 'absorption')!
    // 收 3、高 7：上影线 4，中点 5，块高 4 ÷ 4 × 2 = 2
    expect([block.ohlc!.open[0], block.values[0], block.ohlc!.high[0], block.ohlc!.low[0], block.colors![0]]).toEqual([
      6,
      4,
      6.2,
      3.8,
      DOWN,
    ])
  })

  it('没有价位明细时用 K 线的主动买入量，高低按 Delta 与 0', () => {
    const plain: Bar = { time: 0, open: 1, high: 2, low: 1, close: 2, volume: 10, buyVolume: 3 }
    const [plot] = run(delta, 'delta', [plain]).plots
    expect([plot.values[0], plot.ohlc!.high[0], plot.ohlc!.low[0]]).toEqual([-4, 0, -4])
  })
})

describe('累计 Delta（照 ATAS CumulativeDelta.cs）', () => {
  const bars = [
    bar(DAY - 120_000, [[100, 5, 1, 0, 1]], { maxDelta: 5, minDelta: -1 }),
    bar(DAY - 60_000, [[100, 1, 3, 0, 1]], { maxDelta: 1, minDelta: -3 }),
    bar(DAY, [[100, 2, 0, 0, 1]], { maxDelta: 2, minDelta: 0 }),
  ]

  it('蜡烛：每根开在上一根的收，高低按柱内极值离收盘 Delta 多远推；UTC 日开头清零', () => {
    const [plot] = run(cumulativeDelta, 'cvd', bars).plots
    expect(plot.values).toEqual([4, 2, 2])
    expect(plot.ohlc!.open).toEqual([0, 4, 0])
    // 第二根：收 2，Delta −2，最高 1 离收盘 Delta 3，最低 −3 离 1 → 高 max(2+3, 4, 2) = 5，低 min(2−1, 4, 2) = 1
    expect(plot.ohlc!.high).toEqual([5, 5, 2])
    expect(plot.ohlc!.low).toEqual([-1, 1, 0])
  })

  it('累计 Delta：中间缺了一段成交，从缺口后面那根重新从 0 起，线断开', () => {
    const at = (index: number, buy: number, extra: Partial<Bar> = {}) =>
      bar(index * 60_000, [[100, buy, 0, 0, 1]], extra)
    const bars = [at(0, 4), at(1, 3, { gapAfter: true }), at(20, 2), at(21, 5)]
    const [candles] = run(cumulativeDelta, 'cvd', bars).plots
    expect(candles.values).toEqual([4, 7, 2, 7])
    expect(candles.ohlc!.open).toEqual([0, 4, 0, 2])
    expect(run(cumulativeDelta, 'cvd', bars, { mode: 'line' }).plots[0].breaks).toEqual([2])
  })

  it('不清零时一直累计；柱状、线两种样式按累计值正负上色', () => {
    expect(run(cumulativeDelta, 'cvd', bars, { session: 'none' }).plots[0].values).toEqual([4, 2, 4])
    const line = run(cumulativeDelta, 'cvd', [bars[0], bar(DAY - 60_000, [[100, 0, 9, 0, 1]])], { mode: 'line' })
      .plots[0]
    expect([line.kind, line.colors]).toEqual(['line', [UP, DOWN]])
    expect(run(cumulativeDelta, 'cvd', bars, { mode: 'bars' }).plots[0].kind).toBe('histogram')
  })
})

describe('Bid Ask、量差柱、每笔成交量', () => {
  const bars = [
    bar(
      0,
      [
        [100, 4, 1, 3, 5],
        [101, 2, 6, 0, 3],
      ],
      { maxDelta: 4, minDelta: -1 },
    ),
  ]

  it('Bid Ask：主动买往上、主动卖往下，方向不明的不算（照 ATAS BidAsk.cs）', () => {
    expect(bidAsk(bars).plots.map((plot) => [plot.key, plot.values[0]])).toEqual([
      ['ask', 6],
      ['bid', -7],
    ])
  })

  it('量差柱：开 0、收 Delta、高低为柱内 Delta 的最高最低（照 ATAS AskBidBars.cs）', () => {
    const [plot] = askBidBars(bars).plots
    expect([plot.ohlc!.open[0], plot.values[0], plot.ohlc!.high[0], plot.ohlc!.low[0]]).toEqual([0, -1, 4, -1])
  })

  it('每笔成交量 = 成交量 ÷ 笔数；没有价位明细时是空（照 ATAS VolumePerTrade.cs）', () => {
    expect(
      volumePerTrade([...bars, { time: 1, open: 1, high: 1, low: 1, close: 1, volume: 3 }]).plots[0].values,
    ).toEqual([16 / 8, null])
  })
})
