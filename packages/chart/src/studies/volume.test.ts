// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import golden from './fixtures/tsp-volume-price.json'
import { computeStudy } from './registry'
import { VOLUME } from './volume'

// 成交量均线对 TSP 的 vol_ma5 / vol_ma10（tick-stock-panel@51f0929 compute_indicators 真跑出来的金样例）。

const barsOf = (rows: (typeof golden.cases)[number]['bars']): Bar[] =>
  rows.map((row) => ({ time: Date.parse(`${row.date}T00:00:00Z`), ...row, date: undefined }) as unknown as Bar)

describe('成交量副图的两条均线对 TSP 金样例（设成 5、10）', () => {
  for (const sample of golden.cases)
    it(sample.name, () => {
      const output = computeStudy(VOLUME, barsOf(sample.bars), { ma: 5, ma2: 10 })
      const plot = (key: string) => output.plots.find((item) => item.key === key)!.values
      for (const [key, expected] of [
        ['ma', sample.expected.volMa5],
        ['ma2', sample.expected.volMa10],
      ] as const)
        plot(key).forEach((value, index) => {
          if (expected[index] === null) expect(value, `${key} #${index}`).toBeNull()
          else expect(value, `${key} #${index}`).toBeCloseTo(expected[index]!, 6)
        })
    })

  it('第二条默认关；柱跟着图表的涨跌色', () => {
    const bars = barsOf(golden.cases[0].bars)
    expect(computeStudy(VOLUME, bars).plots.map((plot) => plot.key)).toEqual(['volume', 'ma'])
    const plot = computeStudy(VOLUME, bars, {}, { tick: 0, visible: null, colors: { up: '#ff0000', down: '#00ff00' } })
      .plots[0]
    expect(plot.colors![0]).toBe(bars[0].close >= bars[0].open ? 'rgba(255,0,0,0.55)' : 'rgba(0,255,0,0.55)')
  })
})
