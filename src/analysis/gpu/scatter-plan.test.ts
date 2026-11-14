// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isUnavailable } from '../format'
import { rowsOf } from '../tables'
import { groupRows, scatterPlan, tableRowLimit, vegaRowsProblem } from './scatter-plan'

const point = {
  data: { name: 'rows' },
  height: 300,
  mark: { type: 'point', filled: true },
  encoding: {
    x: { field: 'change', type: 'quantitative', axis: { title: '区间涨跌', format: '.1~%', tickCount: 5 } },
    y: { field: 'volatility', type: 'quantitative', axis: { title: '每根波动', format: '.2~%' } },
    color: { field: 'side', type: 'nominal', scale: { domain: ['up', 'down'], range: 'tone' }, legend: null },
    size: { value: 49 },
    tooltip: [
      { field: 'symbol', type: 'nominal', title: '品种' },
      { field: 'change', type: 'quantitative', title: '区间涨跌', format: '+.2%' },
    ],
  },
}

describe('scatterPlan：认得的散点', () => {
  it('单层 point：字段、标题、格式、色分组、提示都读出来；size 是面积，换成直径', () => {
    const plan = scatterPlan(point)
    expect(plan).toEqual({
      table: 'rows',
      height: 300,
      x: { field: 'change', title: '区间涨跌', format: '.1~%' },
      y: { field: 'volatility', title: '每根波动', format: '.2~%' },
      diameter: 7,
      color: { field: 'side', domain: ['up', 'down'], range: 'tone' },
      tooltip: [
        { field: 'symbol', title: '品种', format: undefined },
        { field: 'change', title: '区间涨跌', format: '+.2%' },
      ],
    })
  })

  it('layer 里只有一层 point 也算；没写 size 取 plot-theme 的 81（9px）；没写高度取 240', () => {
    const { height: _height, ...rest } = point
    const { size: _size, ...encoding } = point.encoding
    const plan = scatterPlan({ data: rest.data, layer: [{ mark: 'point', encoding }] })
    expect(plan?.diameter).toBe(9)
    expect(plan?.height).toBe(240)
  })
})

describe('scatterPlan：不认的一律回落（返回 null）', () => {
  const clone = () => structuredClone(point) as Record<string, any>
  const cases: [string, (spec: Record<string, any>) => void][] = [
    ['多层（强弱象限那样的七层）', (s) => (s.layer = [{ mark: 'rule' }, { mark: 'point', encoding: s.encoding }])],
    ['不是 point 标记', (s) => (s.mark = 'bar')],
    ['空心点', (s) => (s.mark = { type: 'point', filled: false })],
    ['标记上写了别的属性', (s) => (s.mark = { type: 'point', filled: true, opacity: 0.3 })],
    ['transform', (s) => (s.transform = [{ filter: 'datum.change > 0' }])],
    ['params', (s) => (s.params = [{ name: 'p', value: 1 }])],
    ['x 不是定量', (s) => (s.encoding.x.type = 'nominal')],
    ['x 带 scale', (s) => (s.encoding.x.scale = { zero: false })],
    ['y 带聚合', (s) => (s.encoding.y.aggregate = 'mean')],
    ['条件编码', (s) => (s.encoding.size = { condition: { test: 'datum.a', value: 9 }, value: 4 })],
    ['size 是字段', (s) => (s.encoding.size = { field: 'last', type: 'quantitative' })],
    ['多余的通道（stroke）', (s) => (s.encoding.stroke = { value: 'red' })],
    ['色字段是定量', (s) => (s.encoding.color = { field: 'last', type: 'quantitative' })],
    ['数据不是按名字取', (s) => (s.data = { values: [] })],
  ]
  for (const [name, change] of cases)
    it(name, () => {
      const spec = clone()
      change(spec)
      expect(scatterPlan(spec)).toBeNull()
    })
})

describe('groupRows', () => {
  const plan = scatterPlan(point)!
  const rows = [
    { symbol: 'A', change: 0.1, volatility: 0.02, side: 'up' },
    { symbol: 'B', change: -0.1, volatility: 0.03, side: 'down' },
    { symbol: 'C', change: Number.NaN, volatility: 0.03, side: 'up' },
    { symbol: 'D', change: 0.2, volatility: null, side: 'up' },
    { symbol: 'E', change: 0.3, volatility: 0.04, side: 'up' },
  ]

  it('按色字段分组，组序按规格的 domain；x 或 y 不是有限数的行不画（Vega 也不画）', () => {
    const groups = groupRows(plan, rows)
    expect(groups.map((g) => g.key)).toEqual(['up', 'down'])
    expect(groups[0].rows.map((r) => r.symbol)).toEqual(['A', 'E'])
    expect([...groups[0].points]).toEqual([
      expect.closeTo(0.1),
      expect.closeTo(0.02),
      expect.closeTo(0.3),
      expect.closeTo(0.04),
    ])
    expect(groups[1].rows.map((r) => r.symbol)).toEqual(['B'])
  })

  it('domain 里写了但没有行的组不出（空系列画不出东西）', () => {
    const groups = groupRows(plan, [rows[0]])
    expect(groups.map((g) => g.key)).toEqual(['up'])
  })

  it('没有色字段：一组', () => {
    const { color: _color, ...encoding } = point.encoding
    const flat = scatterPlan({ ...point, encoding })!
    expect(groupRows(flat, rows)).toHaveLength(1)
    expect(groupRows(flat, rows)[0].rows).toHaveLength(3)
  })
})

describe('行数上限（#1922）', () => {
  const plan = scatterPlan({
    data: { name: 'rows' },
    mark: 'point',
    encoding: { x: { field: 'a', type: 'quantitative' }, y: { field: 'b', type: 'quantitative' } },
  })

  it('只有走 ChartGPU 的散点（有计划且 WebGPU 可用）放开到 1e6，别的一律 50_000', () => {
    expect(plan).not.toBeNull()
    expect(tableRowLimit(plan, true)).toBe(1_000_000)
    expect(tableRowLimit(plan, false)).toBe(50_000)
    expect(tableRowLimit(null, true)).toBe(50_000)
  })

  it('rowsOf 按给的上限拒绝，原因照旧写 50000 行那句', () => {
    const big = Array.from({ length: 60_000 }, (_, i) => ({ a: i, b: i }))
    expect(isUnavailable(rowsOf(big))).toBe(true)
    expect(isUnavailable(rowsOf(big, tableRowLimit(plan, true)))).toBe(false)
    expect(isUnavailable(rowsOf(big, tableRowLimit(plan, false)))).toBe(true)
  })
})

describe('GPU 建图失败回落 Vega（#1922）', () => {
  it('超过 50_000 行不交给 Vega，写原因；不超过照常画', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ a: i }))
    expect(vegaRowsProblem(rows(50_001))?.unavailable).toBeDefined()
    expect(vegaRowsProblem(rows(50_000))).toBeNull()
    expect(vegaRowsProblem(undefined)).toBeNull()
  })
})
