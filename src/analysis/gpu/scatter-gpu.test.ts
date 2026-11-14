// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { groupColors, scatterOptions, tooltipValue, type GpuTheme } from './scatter-gpu'
import { groupRows, scatterPlan } from './scatter-plan'

const plan = scatterPlan({
  data: { name: 'rows' },
  height: 300,
  mark: { type: 'point', filled: true },
  encoding: {
    x: { field: 'change', type: 'quantitative', axis: { title: '区间涨跌', format: '.1~%' } },
    y: { field: 'volatility', type: 'quantitative', axis: { title: '每根波动' } },
    color: { field: 'side', type: 'nominal', scale: { domain: ['up', 'down'], range: 'tone' } },
    tooltip: [
      { field: 'symbol', type: 'nominal', title: '品种' },
      { field: 'last', type: 'quantitative', title: '最新价', format: ',.6~g' },
      { field: 'change', type: 'quantitative', title: '区间涨跌', format: '+.2%' },
    ],
  },
})!
const rows = [
  { symbol: 'AAA', last: 12.3456789, change: 0.0312, volatility: 0.02, side: 'up' },
  { symbol: 'BBB', last: 1500, change: -0.05, volatility: 0.03, side: 'down' },
]
const tokens: Record<string, string> = {
  '--div-pos': '#00aa00',
  '--div-neg': '#aa0000',
  '--signal-orange': '#ff8800',
  '--ink-300': '#888888',
  '--div-pos-200': '#005500',
  '--div-neg-200': '#550000',
  '--seq-300': '#444444',
}
const read = (name: string) => tokens[name] ?? '#123456'
const theme: GpuTheme = {
  background: '#111',
  text: '#999',
  axis: '#333',
  tick: '#333',
  grid: '#222',
  fontFamily: 'mono',
}

describe('ChartGPU 散点的选项', () => {
  const groups = groupRows(plan, rows)
  const colors = groupColors(plan, groups, read, 'sans', 'mono')
  const options = scatterOptions(plan, groups, { theme, colors })

  it('色按规格的 range 名（tone）取涨、跌色，顺序跟 domain', () => {
    expect(colors).toEqual(['#00aa00', '#aa0000'])
  })

  it('每组一个散点系列，点径取规格、不降采样（每个点是一只品种）；自带提示关掉', () => {
    expect(
      options.series?.map((s) => [
        s.type,
        'sampling' in s ? s.sampling : null,
        'symbolSize' in s ? s.symbolSize : null,
      ]),
    ).toEqual([
      ['scatter', 'none', 9],
      ['scatter', 'none', 9],
    ])
    expect(options.tooltip).toEqual({ show: false })
  })

  it('主题与轴：颜色来自传入的主题，轴标题与格式来自规格', () => {
    expect(options.theme).toMatchObject({ backgroundColor: '#111', textColor: '#999', gridLineColor: '#222' })
    expect(options.xAxis?.name).toBe('区间涨跌')
    expect(options.yAxis?.name).toBe('每根波动')
    expect(options.xAxis?.tickFormatter?.(0.12)).toBe('12%')
  })
})

describe('tooltipValue：跟 Vega 版同一形状', () => {
  it('{ 标题: 值 }，数按 format 写好（与 Vega 的 d3-format 一致）', () => {
    expect(tooltipValue(plan, rows[0])).toEqual({ 品种: 'AAA', 最新价: '12.3457', 区间涨跌: '+3.12%' })
    expect(tooltipValue(plan, rows[1])).toEqual({ 品种: 'BBB', 最新价: '1,500', 区间涨跌: '−5.00%' })
  })
})
