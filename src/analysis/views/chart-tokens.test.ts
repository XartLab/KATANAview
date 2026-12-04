// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { alpha, chartStyle, type ChartTokens } from './chart-tokens'

// 指数页图表的颜色（#2661 审查）：换涨跌颜色时重读的 token 原样进图，K 线、量柱、分时的涨跌色跟读数一致。
const tokens = (up: string, down: string): ChartTokens => ({
  background: '#000000',
  text: '#a0a0a0',
  up,
  down,
  crosshairLabel: '#222222',
  crosshairLabelText: '#ffffff',
  selection: 'rgba(255,255,255,0.12)',
  average: '#d6a548',
  series: ['#111111', '#222222', '#333333'],
})

describe('chartStyle', () => {
  it('涨跌色对调（红涨绿跌）后，K 线、影线、量柱与分时的涨跌色都跟着对调', () => {
    const intl = chartStyle(tokens('#00ff00', '#ff0000'), 'candles').colors
    const cn = chartStyle(tokens('#ff0000', '#00ff00'), 'candles').colors
    expect([intl.up, intl.upWick, intl.volumeUp]).toEqual(['#00ff00', '#00ff00', alpha('#00ff00', 0.32)])
    expect([cn.up, cn.down, cn.upBorder, cn.downWick, cn.volumeDown]).toEqual([
      '#ff0000',
      '#00ff00',
      '#ff0000',
      '#00ff00',
      alpha('#00ff00', 0.32),
    ])
    const single = chartStyle(tokens('#ff0000', '#00ff00'), 'single').colors
    expect([single.baselineUp, single.baselineDown]).toEqual(['#ff0000', '#00ff00'])
  })

  it('单只分时加上的线是均价线；对比时第 i 条加上的线是第 i + 1 只的系列色，超过系列色数就轮回', () => {
    expect(chartStyle(tokens('#0f0', '#f00'), 'single').line(0)).toBe('#d6a548')
    const compare = chartStyle(tokens('#0f0', '#f00'), 'compare')
    expect(compare.colors.lineSeries).toBe('#111111')
    expect([compare.line(0), compare.line(1), compare.line(2)]).toEqual(['#222222', '#333333', '#111111'])
  })
})
