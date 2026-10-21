// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import { speedOfTape } from './speed-of-tape'
import type { StudyInputs } from './types'

/** 一根柱：开始于第 second 秒，一档价位，主动买 buy、主动卖 sell、笔数 trades。 */
function bar(second: number, trades: number, buy = 1, sell = 0): Bar {
  const rows = new Float64Array(PRICE_VOLUME.stride)
  rows.set([100, buy + sell, trades, buy, sell])
  return { time: second * 1000, open: 100, high: 102, low: 98, close: 100, volume: buy + sell, priceVolumes: rows }
}

const run = (bars: Bar[], inputs: StudyInputs = {}) =>
  speedOfTape(bars, resolveInputs(studyDef('speed-of-tape')!, inputs))

describe('成交速度（照 ATAS SpeedOfTape.cs）', () => {
  // 笔数 2、4、6、1，开始于 0、5、10、30 秒
  const bars = [bar(0, 2), bar(5, 4), bar(10, 6, 1, 5), bar(30, 1)]

  it('往回加 15 秒内开始的柱；碰到够 15 秒的那根按比例折（那根自己不加）', () => {
    const [pace] = run(bars).plots
    // 最后一根：自己 1 笔，前一根离它 20 秒 → 1 × 15 ÷ 20
    expect(pace.values).toEqual([2, 6, 12, 0.75])
  })

  it('过滤线是 ×1.5 的 10 根均线（不够 10 根按已有的根数）；快过它的柱涂黄、K 线涂黄、在主图柱中价画信号线', () => {
    const { plots, marks } = run(bars)
    expect(plots[1].values).toEqual([3, 6, 10, (3 + 9 + 18 + 1.125) / 4])
    expect(plots[0].colors).toEqual([null, null, '#ffff00', null])
    expect(marks!.barColors).toEqual([null, null, '#ffff00', null])
    // 第三根主动卖多（Delta < 0）：跌色，往右 10 根
    expect(marks!.lines).toEqual([{ from: 2, to: 12, price: 100, color: '#ff5a5a', width: 1 }])
  })

  it('均线根数改成 2 时都不快；关了自动过滤按固定的值比；不涂 K 线、不画线也能关', () => {
    expect(run(bars, { period: 2 }).plots[0].colors).toEqual([null, null, null, null])
    const fixed = run(bars, { autoFilter: false, trades: 5 })
    expect([fixed.plots[1].values, fixed.plots[0].colors]).toEqual([
      [5, 5, 5, 5],
      [null, '#ffff00', '#ffff00', null],
    ])
    const quiet = run(bars, { paintBars: false, lines: false }).marks!
    expect([quiet.barColors, quiet.lines]).toEqual([[null, null, null, null], []])
  })

  it('按成交量、主动买、主动卖算；Delta 模式按绝对值跟过滤线比', () => {
    expect(run(bars, { type: 'volume' }).plots[0].values).toEqual([1, 2, 8, 0.75])
    expect(run(bars, { type: 'sells' }).plots[0].values).toEqual([0, 0, 5, 0])
    const delta = run(bars, { type: 'delta' })
    expect(delta.plots[0].values).toEqual([1, 2, -2, 0.75])
    expect(delta.plots[1].values[2]).toBeCloseTo((1.5 + 3 + 3) / 3)
  })
})
