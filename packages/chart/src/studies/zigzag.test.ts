// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

// 一路涨到第 5 根（高 121）、跌到第 10 根（低 99）、再涨到第 15 根（高 121），之后回落。每根高 = 中价 + 1、低 = 中价 − 1。
const MID = [100, 104, 108, 112, 116, 120, 116, 112, 108, 104, 100, 104, 108, 112, 116, 120, 118, 116]
const bars: Bar[] = MID.map((mid, index) => ({
  time: index * 60_000,
  open: mid,
  high: mid + 1,
  low: mid - 1,
  close: mid,
  volume: 10,
}))

const run = (inputs: StudyInputs = {}) => {
  const def = studyDef('zigzag')!
  return def.compute(bars, resolveInputs(def, { depth: 4, ...inputs }), { tick: 0.01, visible: null })
}

describe('之字转向 ZigZag', () => {
  it('枢轴腿 4（左右各 2 根）、偏离 5%：拐点在第 5 根高点、第 10 根低点、第 15 根高点，最后延伸到最后一根的低点', () => {
    const plot = run().plots[0]
    const turns = plot.values.flatMap((value, index) => {
      const prev = plot.values[index - 1]
      const next = plot.values[index + 1]
      if (value === null || prev === null || prev === undefined || next === null || next === undefined) return []
      return (value - prev) * (next - value) < 0 ? [[index, value]] : []
    })
    expect(turns).toEqual([
      [10, 99],
      [15, 121],
    ])
    expect(plot.values[5]).toBe(121)
    // 拐点之间是直线：第 5 根 121 到第 10 根 99，每根降 4.4
    expect(plot.values[7]).toBeCloseTo(121 - 2 * 4.4, 9)
    // 最后一段延伸到最后一根（第 17 根）的低点 115
    expect(plot.values[17]).toBe(115)
    // 第一个拐点之前空着
    expect(plot.values.slice(0, 5).every((value) => value === null)).toBe(true)
    expect(plot).toMatchObject({ kind: 'line', color: '#2962ff', width: 2 })
  })

  it('标签：高点上方绿字、低点下方红字，写反转价与变化，不要底色', () => {
    const shapes = run({ showVolume: false }).marks!.shapes!
    expect(shapes.map((shape) => [shape.index, shape.position, shape.text, shape.textColor])).toEqual([
      [5, 'above', '121.00 (0.00)', '#4CAF50'],
      [10, 'below', '99.00 (-22.00)', '#FF5252'],
      [15, 'above', '121.00 (+22.00)', '#4CAF50'],
      [17, 'below', '115.00 (-6.00)', '#FF5252'],
    ])
    expect(shapes.every((shape) => shape.color === 'transparent')).toBe(true)
  })

  it('偏离阈值大于摆幅时没有反转：只有一个拐点；不延伸时最后一段不画', () => {
    const plot = run({ deviation: 30, extendLast: false }).plots[0]
    expect(plot.values.filter((value) => value !== null)).toHaveLength(1)
  })
})
