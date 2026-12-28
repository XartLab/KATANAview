// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { domColumns, domDensity, domGrid, domTracks } from './dom-layout'

describe('DOM 价梯布局', () => {
  const columns = ['bids', 'buys', 'price', 'sells', 'asks', 'delta', 'total'].map((id) => ({
    id,
    width: 100,
    visible: true,
  }))
  it('加高一档后绘制与命中仍然一致', () => {
    const { rowHeight, bestHeight } = domDensity({ density: 'compact', fontSize: 12 })
    const grid = domGrid(rowHeight, bestHeight, 2)
    expect([0, 1, 2, 3, 4].map(grid.topOf)).toEqual([0, 16, 32, 60, 76])
    expect([31, 32, 59, 60, 76].map(grid.indexAt)).toEqual([1, 2, 2, 3, 4])
  })
  it('合列保留首个位置，回到分列恢复原配置', () => {
    const merged = domColumns(columns, { flowLayout: 'merged', depthLayout: 'merged' })
    expect(merged.map((c) => c.id)).toEqual(['size', 'buys', 'price', 'delta', 'total'])
    expect(domColumns(columns, {}).map((c) => c.id)).toEqual([
      'bids',
      'buys',
      'price',
      'sells',
      'asks',
      'delta',
      'total',
    ])
    const { tracks } = domTracks(merged, { flowLayout: 'merged' }, '11300.00')
    expect(tracks[1].width).toBeGreaterThanOrEqual(2 * tracks[0].width)
  })
  it('窄屏能放下三列报价，多列保持足够的数字宽度，价格不截断', () => {
    const quote = columns.filter((c) => ['price', 'bids', 'asks'].includes(c.id))
    expect(domTracks(quote, { fontSize: 12 }, '11300.00').minWidth).toBeLessThanOrEqual(320)
    const { minWidth, tracks } = domTracks(columns, { fontSize: 12 }, '0.00000001234')
    expect(minWidth).toBeGreaterThan(320)
    expect(tracks[2].width).toBeGreaterThan(tracks[3].width)
  })
})
