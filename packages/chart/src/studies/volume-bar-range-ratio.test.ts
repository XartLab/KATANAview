// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'

const bar = (high: number, low: number, volume: number): Bar => ({ time: 0, open: low, high, low, close: high, volume })

const run = (bars: Bar[]) => {
  const def = studyDef('volume-bar-range-ratio')!
  return def.compute(bars, resolveInputs(def, {}), { tick: 1, visible: null })
}

describe('量程比（照 ATAS VBRR.cs）', () => {
  it('成交量除以高低之差；一字柱沿用上一根；第一根没有值', () => {
    // 第二根 300 ÷ (12 − 10) = 150；第三根一字柱沿用 150；第四根 50 ÷ 0.5 = 100。
    const { plots } = run([bar(11, 10, 100), bar(12, 10, 300), bar(10, 10, 999), bar(10.5, 10, 50)])
    expect(plots.map((plot) => [plot.key, plot.kind])).toEqual([['vbrr', 'line']])
    expect(plots[0].values).toEqual([null, 150, 150, 100])
  })

  it('开头连着几根一字柱时还没有值；画在副图', () => {
    expect(run([bar(10, 10, 1), bar(10, 10, 1), bar(12, 11, 4)]).plots[0].values).toEqual([null, null, 4])
    expect(studyDef('volume-bar-range-ratio')!.overlay).toBe(false)
  })
})
