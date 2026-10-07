import { describe, expect, it } from 'vitest'
import { HEAT_ROWS, HEAT_TILE_COLUMNS } from '../model/heat-grid'
import { showLevels, terrainView, tileTerrainGeometry } from './heatmap-terrain'

// 地形网格的形状：四周一圈贴地的围边（瓦片拼接处高度不一样时各自立墙，不留缝），按横带只画看得见的几档。
describe('热力图 3D 的地形网格', () => {
  const geometry = tileTerrainGeometry()
  const floor = geometry.getAttribute('terrainFloor')
  const rows = HEAT_ROWS * 2 + 2
  const columns = floor.count / rows

  it('每列中间一列顶点，两头补到瓦片边上，再各一圈贴地的围边；上下两头也各一圈', () => {
    expect(columns).toBe(HEAT_TILE_COLUMNS + 4)
    const isFloor = (column: number, row: number) => floor.getX(column * rows + row) === 1
    for (let row = 0; row < rows; row += 1) {
      expect(isFloor(0, row)).toBe(true)
      expect(isFloor(columns - 1, row)).toBe(true)
    }
    for (let column = 0; column < columns; column += 1) {
      expect(isFloor(column, 0)).toBe(true)
      expect(isFloor(column, rows - 1)).toBe(true)
    }
    expect(isFloor(1, 1)).toBe(false)
    expect(isFloor(columns - 2, rows - 2)).toBe(false)
  })

  it('只画看得见的几档：连同上下两道墙；超出瓦片的夹到边上，一档都没有就不画', () => {
    const view = terrainView(geometry)
    const strip = (columns - 1) * 6
    showLevels(view, 10, 12)
    // 第 10 档下面的墙是第 20 条横带，第 12 档上面的墙是第 26 条。
    expect(view.drawRange).toEqual({ start: 20 * strip, count: 7 * strip })
    showLevels(view, -5, 0)
    expect(view.drawRange).toEqual({ start: 0, count: 3 * strip })
    showLevels(view, 300, 400)
    expect(view.drawRange.count).toBe(0)
    expect(view.getIndex()).toBe(geometry.getIndex())
  })
})
