// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { colorStep, layoutTreemap, TREEMAP_H, TREEMAP_W } from './treemap'
import { waterfallBars } from './waterfall'

describe('市场热图的排布', () => {
  const rows = [
    { name: 'A', cap: 600, sector: 'Tech' },
    { name: 'B', cap: 300, sector: 'Tech' },
    { name: 'C', cap: 100, sector: 'Banks' },
    { name: 'D', cap: 0, sector: 'Banks' },
  ]

  it('一格一只票（大小是 0 的不画），按板块分块，大的块在前；面积按大小', () => {
    const groups = layoutTreemap(rows, 'cap', 'sector')
    expect(groups.map((group) => group.name)).toEqual(['Tech', 'Banks'])
    expect(groups.flatMap((group) => group.cells)).toHaveLength(3)
    const area = (cell: { x0: number; x1: number; y0: number; y1: number }) => (cell.x1 - cell.x0) * (cell.y1 - cell.y0)
    const [a, b] = groups[0].cells
    expect(area(a) / area(b)).toBeGreaterThan(1.5)
    for (const group of groups) {
      expect(group.x0).toBeGreaterThanOrEqual(0)
      expect(group.x1).toBeLessThanOrEqual(TREEMAP_W)
      expect(group.y1).toBeLessThanOrEqual(TREEMAP_H)
    }
  })

  it('一样大、不分组', () => {
    const groups = layoutTreemap(rows, null, null)
    expect(groups).toHaveLength(1)
    expect(groups[0].cells).toHaveLength(4)
  })

  it('颜色七档：按 ±3% 切，超出的封顶，没有数是 null', () => {
    expect(colorStep(0)).toBe(0)
    expect(colorStep(0.011)).toBe(1)
    expect(colorStep(-0.02)).toBe(-2)
    expect(colorStep(0.2)).toBe(3)
    expect(colorStep(null)).toBeNull()
  })
})

describe('瀑布', () => {
  it('终点等于起点加各项；加的往上、减的往下，柱子首尾相接', () => {
    const bars = waterfallBars(
      { label: 'Start', value: 1000 },
      [
        { label: 'Realised', value: 250 },
        { label: 'Fees', value: -40 },
        { label: 'Funding', value: -10 },
      ],
      'End',
    )
    expect(bars.map((bar) => bar.kind)).toEqual(['total', 'up', 'down', 'down', 'total'])
    expect(bars.at(-1)).toEqual({ label: 'End', from: 0, to: 1200, kind: 'total' })
    for (let i = 1; i < bars.length - 1; i++) expect(bars[i].from).toBe(bars[i - 1].to)
  })
})
