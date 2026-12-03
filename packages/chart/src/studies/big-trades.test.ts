// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { bigTrades } from './big-trades'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：每档 [价, 买, 卖, 方向不明的量]。 */
function bar(time: number, levels: [number, number, number, number?][]): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell, unknown = 0], i) =>
    rows.set([price, buy + sell + unknown, 1, buy, sell], i * PRICE_VOLUME.stride),
  )
  return {
    time,
    open: 100,
    high: 103,
    low: 99,
    close: 101,
    volume: levels.reduce((s, l) => s + l[1] + l[2] + (l[3] ?? 0), 0),
    priceVolumes: rows,
  }
}

// 第 0 根：100 档买 50 卖 10；101 档买 5 卖 30（方向不明 5）。第 1 根：102 档买 20 卖 20；103 档买 100 卖 0。第 2 根没有价位明细。
const bars: Bar[] = [
  bar(0, [
    [100, 50, 10],
    [101, 5, 30, 5],
  ]),
  bar(60_000, [
    [102, 20, 20],
    [103, 100, 0],
  ]),
  { time: 120_000, open: 100, high: 100, low: 100, close: 100, volume: 7 },
]

const run = (inputs: StudyInputs = {}, data: Bar[] = bars) =>
  bigTrades(data, resolveInputs(studyDef('big-trades')!, { minVolume: 20, ...inputs })).marks!.bubbles!

describe('大单（照 ATAS Big Trades）', () => {
  it('分开：每档买、卖各算一个，量 ≥ 最小量的画在成交价，买涨色、卖跌色；没有价位明细的柱不画', () => {
    // 候选：买 50、卖 10、买 5、卖 30、买 20、卖 20、买 100；≥ 20 的是 50、30、20、20、100
    expect(run().map((b) => [b.index, b.price, b.color, b.value])).toEqual([
      [0, 100, '#5bd36b', 50],
      [0, 101, '#ff5a5a', 30],
      [1, 102, '#5bd36b', 20],
      [1, 102, '#ff5a5a', 20],
      [1, 103, '#5bd36b', 100],
    ])
  })

  it('分开：卖的往左、买的往右错开，同一价位一样大的买卖两个气泡不互相盖住；合并时不错开', () => {
    expect(run().map((b) => [b.price, b.shift])).toEqual([
      [100, 1],
      [101, -1],
      [102, 1],
      [102, -1],
      [103, 1],
    ])
    expect(run({ mode: 'cumulative', minVolume: 40 }).every((b) => b.shift === undefined)).toBe(true)
  })

  it('合并：每档买卖合在一起（含方向不明）算一个，颜色看哪边多，相等的不画', () => {
    // 100 档 60 买多；101 档 40 卖多；102 档 40 买卖相等不画；103 档 100 买多
    expect(run({ mode: 'cumulative', minVolume: 40 }).map((b) => [b.index, b.price, b.color, b.value])).toEqual([
      [0, 100, '#5bd36b', 60],
      [0, 101, '#ff5a5a', 40],
      [1, 103, '#5bd36b', 100],
    ])
  })

  it('最大量：超过的不画', () => {
    expect(run({ maxVolume: 50 }).map((b) => b.value)).toEqual([50, 30, 20, 20])
  })

  it('气泡直径从最小量的 12 到最大量的 40，随量的平方根变；最大量为 0 时以留下的里最大的为顶', () => {
    // 门槛 20、顶 100：50 → 比例 30/80；30 → 10/80；20 → 0；100 → 1
    expect(run().map((b) => b.size)).toEqual([12 + 28 * Math.sqrt(30 / 80), 12 + 28 * Math.sqrt(10 / 80), 12, 12, 40])
    // 最大量 60：50 → 30/40
    expect(run({ maxVolume: 60 })[0].size).toBeCloseTo(12 + 28 * Math.sqrt(30 / 40))
  })

  it('最小量 0 是自动：候选平均量的 5 倍；颜色、尺寸、写量可调', () => {
    // 平均 (50 + 10 + 5 + 30 + 20 + 20 + 100) ÷ 7 = 33.57，5 倍 167.9：没有大单
    expect(run({ minVolume: 0 })).toEqual([])
    const custom = run({ buyColor: '#0000ff', sellColor: '#ffff00', minSize: 6, maxSize: 6, labels: false })
    expect(custom.map((b) => [b.color, b.size, b.value])).toEqual([
      ['#0000ff', 6, undefined],
      ['#ffff00', 6, undefined],
      ['#0000ff', 6, undefined],
      ['#ffff00', 6, undefined],
      ['#0000ff', 6, undefined],
    ])
  })

  it('自动门槛按窗口算（#1132）：往前补历史，最近一段的气泡一个不变', () => {
    // 25 根，每根 100 档买 10 卖 10；最后一根 101 档多一笔买 100。窗口 20 根：均量约 13.9，门槛约 69，只有那笔 100。
    const recent = Array.from({ length: 25 }, (_, k) =>
      bar(
        1_000_000 + k * 60_000,
        k === 24
          ? [
              [100, 10, 10],
              [101, 100, 0],
            ]
          : [[100, 10, 10]],
      ),
    )
    // 往前补 30 根放大量的历史（每档买卖各 1000）：按全部历史算的话门槛涨到上千，最近那笔 100 就没了。
    const history = Array.from({ length: 30 }, (_, k) => bar(k * 60_000, [[100, 1000, 1000]]))
    const auto = (data: Bar[]) =>
      run({ minVolume: 0 }, data)
        .filter((b) => data[b.index].time >= 1_000_000)
        .map((b) => [data[b.index].time, b.price, b.value])
    expect(auto(recent)).toEqual([[1_000_000 + 24 * 60_000, 101, 100]])
    expect(auto([...history, ...recent])).toEqual(auto(recent))
    // 窗口只看这一根（autoWindow 1）：这根自己均量 40，门槛 200，100 不够。
    expect(run({ minVolume: 0, autoWindow: 1 }, recent)).toEqual([])
  })

  it('注册表里有它：要逐笔建的柱、画在主图', () => {
    const def = studyDef('big-trades')
    expect([def?.overlay, def?.needs]).toEqual([true, 'trades'])
  })
})
