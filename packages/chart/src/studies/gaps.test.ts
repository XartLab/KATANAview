// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { findGaps, type Gap, type GapOptions } from './gaps'
import { resolveInputs, studyDef } from './registry'

const bar = (index: number, high: number, low: number): Bar => ({
  time: index * 60_000,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})

// 第 2 根低 14 高于第 1 根高 11：向上缺口 [11, 14]（高 3，前 3 根平均振幅 2）。第 4 根低 13 进到缺口里，第 5 根低 10.5 穿过去。
// 第 6 根高 9 低于第 5 根低 10.5：向下缺口 [9, 10.5]（高 1.5，前 7 根平均振幅 15 / 7 ≈ 2.14），到最后都没被碰到。
const BARS = [
  bar(0, 10, 8),
  bar(1, 11, 9),
  bar(2, 16, 14),
  bar(3, 17, 15),
  bar(4, 15.5, 13),
  bar(5, 14, 10.5),
  bar(6, 9, 8),
]

const OPTIONS: GapOptions = { minDeviation: 30, partial: false, limit: null, max: 20 }
const find = (patch: Partial<GapOptions> = {}) => findGaps(BARS, { ...OPTIONS, ...patch })

describe('缺口（照 TradingView Gaps）', () => {
  it('这一根的低点高于上一根的高点是向上缺口，高点低于上一根的低点是向下缺口；一碰就整个关掉，没碰到的画到右边', () => {
    expect(find()).toEqual([
      { from: 1, to: 4, up: true, pieces: [{ from: 1, to: 4, low: 11, high: 14 }] },
      { from: 5, to: null, up: false, pieces: [{ from: 5, to: null, low: 9, high: 10.5 }] },
    ])
  })

  it('部分回补：只关掉被碰到的那一截，剩下的接着往右，穿过去才关', () => {
    expect(find({ partial: true })[0]).toEqual({
      from: 1,
      to: 5,
      up: true,
      pieces: [
        { from: 1, to: 4, low: 11, high: 14 },
        { from: 4, to: 5, low: 11, high: 13 },
      ],
    })
  })

  it('最小偏离按最近 14 根平均振幅的百分比过滤；最多显示几个只留最近的；限制最长根数时到了就关', () => {
    // 100%：向上缺口 3 / 2 = 150% 留下，向下缺口 1.5 / 2.14 ≈ 70% 不算
    expect(find({ minDeviation: 100 }).map((gap) => gap.up)).toEqual([true])
    expect(find({ minDeviation: 200 })).toEqual([])
    expect(find({ max: 1 }).map((gap) => gap.from)).toEqual([5])
    // 最长 1 根：向上缺口到第 3 根（离起点 2 根）就关了
    expect(find({ limit: 1 }).map((gap) => gap.to)).toEqual([3, null])
  })

  it('画成底色区域：向上绿、向下红', () => {
    const def = studyDef('gaps')!
    const rects = def.compute(BARS, resolveInputs(def, {}), { tick: 0.01, visible: null }).marks!.rects!
    expect(rects).toEqual([
      { from: 1, to: 4, bottom: 11, top: 14, fill: '#08998140', below: true },
      { from: 5, to: null, bottom: 9, top: 10.5, fill: '#f2364540', below: true },
    ])
  })

  it('跟逐根全留、最后才截最近几个的做法逐个相同（随机行情、各种参数）', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let round = 0; round < 40; round++) {
      let mid = 100
      const bars = Array.from({ length: 400 }, (_, index) => {
        // 时不时跳一下，才有缺口
        mid += (random() - 0.5) * 2 + (random() < 0.15 ? (random() - 0.5) * 12 : 0)
        const half = 0.2 + random()
        return bar(index, mid + half, mid - half)
      })
      for (const options of [
        { minDeviation: 30, partial: false, limit: null, max: 3 },
        { minDeviation: 10, partial: true, limit: null, max: 5 },
        { minDeviation: 0, partial: true, limit: 40, max: 2 },
        { minDeviation: 50, partial: false, limit: 300, max: 1 },
        { minDeviation: 30, partial: true, limit: null, max: 500 },
      ])
        expect(findGaps(bars, options)).toEqual(reference(bars, options))
    }
  })

  it('一路跳空上涨、缺口一个都不回补的 2 万根：开着的缺口不随根数涨（每根只碰最多显示的那几个）', () => {
    let reads = 0
    // 每根都比上一根整体高 10，向上缺口 8（振幅 2）从来不被碰到。数一数一共读了几次低点。
    const bars = Array.from({ length: 20_000 }, (_, index) => {
      const low = index * 10
      return {
        time: index * 60_000,
        open: low,
        high: low + 2,
        get low() {
          reads++
          return low
        },
        close: low + 2,
        volume: 1,
      }
    })
    const gaps = findGaps(bars, { ...OPTIONS, max: 20 })
    expect(gaps).toHaveLength(20)
    expect(gaps.every((gap) => gap.to === null)).toBe(true)
    // 逐根全留时是 2 万 × 2 万 / 2 ≈ 2 亿次
    expect(reads).toBeLessThan(20_000 * 30)
  })
})

/** 原来的做法（全部缺口都留着碰，最后才截最近 max 个），只给上面的对拍用。 */
function reference(bars: readonly Bar[], options: GapOptions): Gap[] {
  const gaps: Gap[] = []
  const open: { gap: Gap; low: number; high: number }[] = []
  let rangeSum = 0
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index]
    for (let k = open.length - 1; k >= 0; k--) {
      const item = open[k]
      const piece = item.gap.pieces[item.gap.pieces.length - 1]
      const close = () => {
        piece.to = index
        item.gap.to = index
        open.splice(k, 1)
      }
      if (options.limit !== null && index - item.gap.from > options.limit) {
        close()
        continue
      }
      const entered = item.gap.up ? bar.low < item.high : bar.high > item.low
      if (!entered) continue
      const through = item.gap.up ? bar.low <= item.low : bar.high >= item.high
      if (!options.partial || through) {
        close()
        continue
      }
      piece.to = index
      if (item.gap.up) item.high = bar.low
      else item.low = bar.high
      item.gap.pieces.push({ from: index, to: null, low: item.low, high: item.high })
    }
    rangeSum += bar.high - bar.low
    if (index >= 14) rangeSum -= bars[index - 14].high - bars[index - 14].low
    if (index === 0) continue
    const prev = bars[index - 1]
    const up = bar.low > prev.high
    const down = bar.high < prev.low
    if (!up && !down) continue
    const low = up ? prev.high : bar.high
    const high = up ? bar.low : prev.low
    const average = rangeSum / Math.min(index + 1, 14)
    if (high - low < (average * options.minDeviation) / 100) continue
    const gap: Gap = { from: index - 1, to: null, up, pieces: [{ from: index - 1, to: null, low, high }] }
    gaps.push(gap)
    open.push({ gap, low, high })
  }
  return options.max > 0 ? gaps.slice(-options.max) : gaps
}
