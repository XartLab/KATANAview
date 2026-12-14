// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { amplitude, AMPLITUDE } from './amplitude'
import golden from './fixtures/tsp-volume-price.json'
import { ChartModel } from '../model/chart-model'
import { computeStudy } from './registry'

// 金样例：fixtures/tsp-volume-price.json 由 tick-stock-panel@51f0929 的 compute_indicators 真跑出来（主板、停牌缺日、
// 昨收为 0、新股首日、创业板地天板 / 天地板、盘中几种时刻）。TSP 存比值，这里 ×100，所以对的是 ours ÷ 100。

const barsOf = (rows: (typeof golden.cases)[number]['bars']): Bar[] =>
  rows.map((row) => ({ time: Date.parse(`${row.date}T00:00:00Z`), ...row, date: undefined }) as unknown as Bar)

describe('amplitude 对 TSP 金样例', () => {
  for (const sample of golden.cases)
    it(sample.name, () => {
      const ours = amplitude(barsOf(sample.bars))
      const expected = sample.expected.amplitude
      expect(ours).toHaveLength(expected.length)
      ours.forEach((value, index) => {
        if (expected[index] === null) expect(value, `#${index}`).toBeNull()
        else expect(value! / 100, `#${index}`).toBeCloseTo(expected[index]!, 12)
      })
    })

  it('创业板地天板那一根振幅约 40%（= 2 × 20% 的涨跌停参考线）', () => {
    const sample = golden.cases.find((item) => item.name === 'chinext-20cm')!
    expect(amplitude(barsOf(sample.bars))[12]).toBeCloseTo(40, 1)
  })
})

describe('amplitude 副图', () => {
  const sample = golden.cases.find((item) => item.name === 'main-board')!
  const bars = barsOf(sample.bars)
  const market = (priceLimitPercent: number | null) => ({
    priceLimitPercent,
    timeZone: 'Asia/Shanghai',
    tradingSessions: [],
  })

  it('按板别在 1 × 与 2 × 涨跌幅处画虚线：主板 10/20、创业板 20/40、北交所 30/60；没有涨跌幅不画', () => {
    const at = (limit: number | null) =>
      computeStudy(AMPLITUDE, bars, {}, { tick: 0, visible: null, market: market(limit) }).levels.map(
        (level) => level.value,
      )
    expect(at(10)).toEqual([10, 20])
    expect(at(20)).toEqual([20, 40])
    expect(at(30)).toEqual([30, 60])
    expect(at(null)).toEqual([])
    expect(
      computeStudy(AMPLITUDE, bars, { limitLine: false }, { tick: 0, visible: null, market: market(10) }).levels,
    ).toEqual([])
  })

  it('参考线不撑价格轴：日常振幅几个点时副图的轴不到 20%', () => {
    // 主板样例 40 根，每根 10 像素正好放下；它的最大振幅约 13%（不到一个板 10% 的两倍，超过一个板），轴顶跟着柱、不到 20。
    const model = new ChartModel({ market: market(10), timeScale: { barSpacing: 10, rightOffset: 0 } })
    model.time.setWidth(400)
    model.layoutPanes(400)
    model.setData(bars)
    model.setStudies([{ id: 'amp', type: 'amplitude' }])
    model.ensureStudies()
    model.fit(model.display, 'snap', 400, () => {})
    const pane = model.panes.find((item) => item.id === 'amp')!
    const top = Math.max(...amplitude(bars).filter((value): value is number => value !== null))
    expect(top).toBeLessThan(20)
    expect(pane.price.priceRange().high).toBeLessThan(20)
  })

  it('读数与副图价格轴的刻度带「%」（StudyDef.unit），跟图例上的涨跌百分比一个写法；导出数据是原值', () => {
    const model = new ChartModel({ market: market(10) })
    model.setData(bars)
    model.setStudies([{ id: 'amp', type: 'amplitude' }])
    const last = bars.length - 1
    const value = amplitude(bars)[last]!
    expect(model.studyReadout(null)[0].values[0].text).toBe(`${value.toFixed(2)}%`)
    const pane = model.panes.find((item) => item.id === 'amp')!
    expect(model.paneFormat(pane)(4)).toBe('4.00%')
    expect(model.studyData()[0].plots[0].values[last]).toBe(value)
  })

  it('柱的颜色跟着图表的涨跌色走（红涨绿跌时涨是红）', () => {
    const red = '#f2607c'
    const green = '#5fae8c'
    const plot = computeStudy(AMPLITUDE, bars, {}, { tick: 0, visible: null, colors: { up: red, down: green } })
      .plots[0]
    bars.forEach((bar, index) =>
      expect(plot.colors![index]).toBe(bar.close >= bar.open ? 'rgba(242,96,124,0.55)' : 'rgba(95,174,140,0.55)'),
    )
  })
})
