// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { computeStudy, resolveInputs, studyDef } from './registry'
import { volumeBarRangeRatio } from './volume-bar-range-ratio'

/** 一根柱：给最高、最低与成交量，其余按中间的价补齐。 */
function bar(time: number, high: number, low: number, volume: number): Bar {
  return { time, open: (high + low) / 2, high, low, close: (high + low) / 2, volume }
}

const values = (bars: readonly Bar[]) => volumeBarRangeRatio(bars).plots[0].values

describe('量程比（照 ATAS VBRR.cs）', () => {
  it('没有柱时没有输出值', () => {
    expect(values([])).toEqual([])
  })

  it('首柱保留默认 0，不计算它的成交量与幅度', () => {
    expect(values([bar(0, 110, 100, 999)])).toEqual([0])
    expect(values([bar(0, 100, 100, 999)])).toEqual([0])
  })

  it('每根柱的量 ÷ 幅度（高 − 低）', () => {
    // 幅度 10、10、0、20；量 200、300、400、500 → 20、30、（继承 30）、25
    const bars = [
      bar(0, 100, 100, 50),
      bar(60_000, 110, 100, 200),
      bar(120_000, 105, 95, 300),
      bar(180_000, 106, 106, 400),
      bar(240_000, 120, 100, 500),
    ]
    expect(values(bars)).toEqual([0, 20, 30, 30, 25])
  })

  it('连续零幅度沿用前值，起始沿用 0，恢复正常幅度后重新计算', () => {
    const bars = [
      bar(0, 110, 100, 999),
      bar(60_000, 105, 105, 500),
      bar(120_000, 106, 106, 600),
      bar(180_000, 115, 105, 100),
      bar(240_000, 112, 112, 700),
      bar(300_000, 113, 113, 800),
      bar(360_000, 120, 100, 500),
    ]
    expect(values(bars)).toEqual([0, 0, 0, 10, 10, 10, 25])
  })

  it('零成交量算出 0，下一根零幅度也沿用这个 0', () => {
    const bars = [
      bar(0, 110, 100, 10),
      bar(60_000, 110, 100, 200),
      bar(120_000, 110, 100, 0),
      bar(180_000, 105, 105, 999),
    ]
    expect(values(bars)).toEqual([0, 20, 0, 0])
  })

  it('追加柱不改变已有值，另一次计算不会把前值带进重算', () => {
    const first = [bar(0, 100, 100, 50), bar(60_000, 110, 100, 200), bar(120_000, 106, 106, 300)]
    const grown = [...first, bar(180_000, 120, 100, 500)]
    expect(values(first)).toEqual([0, 20, 20])
    expect(values(grown)).toEqual([0, 20, 20, 25])
    expect(values([bar(0, 10, 0, 1), bar(60_000, 10, 0, 990)])).toEqual([0, 99])
    expect(values(first)).toEqual([0, 20, 20])
    expect(values([bar(0, 10, 0, 1), bar(60_000, 10, 10, 990)])).toEqual([0, 0])
  })

  it('注册表里有这个指标：一条线，画在自己的副图里，没有参数', () => {
    const def = studyDef('volume-bar-range-ratio')
    expect(def).toBeDefined()
    expect(def!.overlay).toBe(false)
    expect(def!.inputs).toEqual([])
    expect(def!.title).toContain('量程比')
    const output = computeStudy(def!, [bar(0, 110, 100, 10), bar(60_000, 110, 100, 200)])
    expect(output.plots.map((plot) => [plot.key, plot.kind])).toEqual([['vbrr', 'line']])
    expect(output.plots[0].values).toEqual([0, 20])
    expect(resolveInputs(def!, {})).toEqual({})
  })
})
