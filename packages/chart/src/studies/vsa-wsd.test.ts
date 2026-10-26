// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { computeStudy, studyDef } from './registry'
import type { StudyInputs } from './types'

/** 一根柱：开、高、低、收（成交量用不到）。最小价位 0.5。 */
const bar = (open: number, high: number, low: number, close: number): Bar => ({
  time: 0,
  open,
  high,
  low,
  close,
  volume: 1,
})

// 手算（tick = 0.5）：
//   高低差：6、5、6、4、4；上影：2、1、4、2、2；下影：−2、−1、−1、0、−1
const BARS = [
  bar(100, 102, 99, 101), // 高低差 (102−99)/.5 = 6；上影 (102−101)/.5 = 2；下影 (99−100)/.5 = −2
  bar(101, 103, 100.5, 102.5), // 5；1；−1
  bar(102, 104, 101, 101.5), // 6；(104−102)/.5 = 4；(101−101.5)/.5 = −1
  bar(101.5, 102.5, 100.5, 100.5), // 4；2；0
  bar(100.5, 102, 100, 101), // 4；(102−101)/.5 = 2；(100−100.5)/.5 = −1
]

const run = (inputs: StudyInputs = { period: 3 }) => {
  const plots = computeStudy(studyDef('vsa-wsd')!, BARS, inputs, { tick: 0.5, visible: null }).plots
  return Object.fromEntries(plots.map((plot) => [plot.key, plot.values]))
}

describe('VSA WSD 柱（照 ATAS VsaWsd.cs）', () => {
  it('高低差、上影、下影都除以最小价位；下影是负的', () => {
    const plots = run()
    expect(plots.range).toEqual([6, 5, 6, 4, 4])
    expect(plots.upper).toEqual([2, 1, 4, 2, 2])
    expect(plots.lower).toEqual([-2, -1, -1, 0, -1])
  })

  it('均线是高低差的 EMA，以第一根起算（周期 3：系数 0.5）', () => {
    expect(run().average).toEqual([6, 5.5, 5.75, 4.875, 4.4375])
  })

  it('点：比上一根窄且收盘高于上一根开盘画买点，低于画卖点，别的画中性点；第一根不画', () => {
    const plots = run()
    // 第 1 根：5 < 6，收 102.5 > 上一根开 100 → 买；第 2 根：6 不窄于 5 → 中性；
    // 第 3 根：4 < 6，收 100.5 < 上一根开 102 → 卖；第 4 根：4 不窄于 4 → 中性。
    expect(plots.buy).toEqual([null, 5, null, null, null])
    expect(plots.sell).toEqual([null, null, null, 4, null])
    expect(plots.neutral).toEqual([null, null, 6, null, 4])
  })

  it('变窄但收盘正好等于上一根开盘：画中性点（买卖都要严格）', () => {
    const bars = [bar(100, 102, 99, 101), bar(100, 101.5, 100, 100)]
    const def = studyDef('vsa-wsd')!
    const plots = computeStudy(def, bars, undefined, { tick: 0.5, visible: null }).plots
    expect(plots.find((plot) => plot.key === 'neutral')!.values).toEqual([null, 3])
  })

  it('默认周期 100；最小价位未知时按 1', () => {
    const def = studyDef('vsa-wsd')!
    expect(def.inputs.find((input) => input.key === 'period')).toMatchObject({ default: 100, min: 1, max: 10_000 })
    const plots = computeStudy(def, BARS, undefined, { tick: 0, visible: null }).plots
    expect(plots.find((plot) => plot.key === 'range')!.values).toEqual([3, 2.5, 3, 2, 2])
  })

  it('十进制价格：等宽的两根不因浮点误差判成变窄', () => {
    const def = studyDef('vsa-wsd')!
    const bars: Bar[] = [
      { time: 0, open: 1, high: 1.1, low: 1, close: 1.1, volume: 1 },
      { time: 60_000, open: 1.1, high: 1.2, low: 1.1, close: 1.2, volume: 1 },
    ]
    const plots = computeStudy(def, bars, undefined, { tick: 0.1, visible: null }).plots
    const at = (key: string) => plots.find((plot) => plot.key === key)!.values[1]
    expect([at('range'), at('buy'), at('neutral')]).toEqual([1, null, 1])
  })
})
