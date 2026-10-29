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
    const output = run()
    // 每条腿是两个端点之间的一段直线（画的时候两端各自按价格轴换算，对数轴上也是直的），不按价格逐根插值成线
    expect(output.plots).toEqual([])
    expect(output.marks!.segments!).toEqual([
      { from: { index: 5, price: 121 }, to: { index: 10, price: 99 }, color: '#2962ff', width: 2 },
      { from: { index: 10, price: 99 }, to: { index: 15, price: 121 }, color: '#2962ff', width: 2 },
      { from: { index: 15, price: 121 }, to: { index: 17, price: 115 }, color: '#2962ff', width: 2 },
    ])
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

  it('标签的价格与绝对变化按最小价位的小数位写：最小价位 0.00001 时 0.00123 不写成 0.00；百分比与成交量照旧', () => {
    // 同一组走势缩到 0.00001 的价位：中价 100 → 0.00100，高低各差 0.00001。
    const small = bars.map((bar) => ({
      ...bar,
      open: bar.open / 100_000,
      high: bar.high / 100_000,
      low: bar.low / 100_000,
      close: bar.close / 100_000,
    }))
    const def = studyDef('zigzag')!
    const compute = (inputs: StudyInputs) =>
      def.compute(small, resolveInputs(def, { depth: 4, ...inputs }), { tick: 0.00001, visible: null }).marks!.shapes!
    expect(compute({ showVolume: false }).map((shape) => shape.text)).toEqual([
      '0.00121 (0.00000)',
      '0.00099 (-0.00022)',
      '0.00121 (+0.00022)',
      '0.00115 (-0.00006)',
    ])
    const percent = compute({ priceDiff: 'Percent' }).map((shape) => shape.text)
    expect(percent[1]).toMatch(/^0\.00099 \(-18\.18%\) \S+$/)
    // 不知道最小价位时跟枢轴点一样写两位
    const unknown = def.compute(bars, resolveInputs(def, { depth: 4, showVolume: false }), { tick: 0, visible: null })
    expect(unknown.marks!.shapes![1].text).toBe('99.00 (-22.00)')
  })

  it('时间戳不唯一（Renko、同一毫秒开的逐笔柱）时端点仍在各自那根上，不挪到同时间的最后一根', () => {
    const def = studyDef('zigzag')!
    const same = bars.map((bar) => ({ ...bar, time: 0 }))
    const output = def.compute(same, resolveInputs(def, { depth: 4 }), { tick: 0.01, visible: null })
    expect(output.marks!.segments!.map((segment) => [segment.from.index, segment.to.index])).toEqual([
      [5, 10],
      [10, 15],
      [15, 17],
    ])
    expect(output.marks!.shapes!.map((shape) => shape.index)).toEqual([5, 10, 15, 17])
  })

  it('偏离阈值大于摆幅时没有反转：只有一个拐点；不延伸时最后一段不画', () => {
    expect(run({ deviation: 30, extendLast: false }).marks?.segments ?? []).toEqual([])
  })
})
