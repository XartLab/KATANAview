// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { FUNDING_RATE, LIQUIDATIONS, OPEN_INTEREST } from './derivatives'
import { studyDef } from './registry'

const bar = (index: number, extra: Partial<Bar> = {}): Bar => ({
  time: index * 60_000,
  open: 1,
  high: 2,
  low: 0.5,
  close: 1.5,
  volume: 1,
  ...extra,
})
const env = {} as never

describe('永续衍生品指标（读柱上的字段）', () => {
  it('持仓量：有值的柱出点，没有的是空，不拿 0 或上一根冒充', () => {
    const output = OPEN_INTEREST.compute(
      [bar(0, { openInterest: 100 }), bar(1), bar(2, { openInterest: 120 })],
      {},
      env,
    )
    expect(output.plots).toHaveLength(1)
    expect(output.plots[0]!.values).toEqual([100, null, 120])
  })

  it('资金费率：按正负分色的柱，零线', () => {
    const output = FUNDING_RATE.compute(
      [bar(0, { fundingRate: 0.01 }), bar(1, { fundingRate: -0.02 }), bar(2)],
      {},
      env,
    )
    const plot = output.plots[0]!
    expect(plot.kind).toBe('histogram')
    expect(plot.values).toEqual([0.01, -0.02, null])
    expect(plot.colors![0]).not.toBe(plot.colors![1])
    expect(plot.colors![2]).toBeNull()
    expect(output.levels).toHaveLength(1)
  })

  it('强平：多头被强平往下（负）、空头被强平往上（正），没有强平的柱是空', () => {
    const output = LIQUIDATIONS.compute([bar(0, { liqLong: 3, liqShort: 1 }), bar(1)], {}, env)
    const byKey = Object.fromEntries(output.plots.map((plot) => [plot.key, plot.values]))
    expect(byKey.long).toEqual([-3, null])
    expect(byKey.short).toEqual([1, null])
  })

  it('三个指标都在注册表里（图上才加得出来）', () => {
    for (const id of ['open-interest', 'funding-rate', 'liquidations']) expect(studyDef(id), id).toBeDefined()
  })
})
