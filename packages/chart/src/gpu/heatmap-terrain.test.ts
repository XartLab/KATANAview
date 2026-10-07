import { describe, expect, it } from 'vitest'
import { HEAT_ROWS, HEAT_TILE_COLUMNS, HeatGrid } from '../model/heat-grid'
import { liftAt, showLevels, terrainLayers, terrainLift, terrainView, tileTerrainGeometry, type TerrainExtend } from './heatmap-terrain'

// 地形高度（气泡浮在它上面一个半径）：跟着色器里抬顶点的是同一条规矩。
describe('热力图 3D 的地形高度', () => {
  it('跟颜色同一个归一化位置 t 的平方乘最大高度；低于下截断或没挂单的贴地，超过上截断的封顶', () => {
    expect(terrainLift(100, 20, 100, 90)).toBe(90)
    expect(terrainLift(60, 20, 100, 90)).toBeCloseTo(0.25 * 90)
    expect(terrainLift(500, 20, 100, 90)).toBe(90)
    expect(terrainLift(10, 20, 100, 90)).toBe(0)
    expect(terrainLift(0, 0, 100, 90)).toBe(0)
  })

  // 粗的历史 1 秒一列写了 0–29 秒，档 100 挂 100；细的实时 0.1 秒一列从 20 秒起写到 24.9 秒，档 100 挂 60，22–22.9 秒没写（空洞）。
  const history = new HeatGrid(1_000, 4)
  for (let column = 0; column < 30; column += 1) history.write(column, [[100, 100]], 99, 101, 100)
  const live = new HeatGrid(100, 4)
  for (let column = 200; column < 250; column += 1) if (column < 220 || column >= 230) live.write(column, [[100, 60]], 99, 101, 100)
  const layers = terrainLayers([history, live])
  const at = (time: number, extend: TerrainExtend | null = null, level = 100) => liftAt({ layers, extend, lower: 20, upper: 100, height: 90 }, time, level)

  it('多层格子：上面那层最早有数据的地方往右归它，下面那层画到那里为止；最下面那层从头画', () => {
    expect(layers.map((layer) => layer.from)).toEqual([-Infinity, 20_000])
    expect(terrainLayers([history, new HeatGrid(100, 4)])[1].from).toBe(Infinity)
  })

  it('找高度跟画出来的一样：归哪层就看哪层，沿时间在列中间之间插值；那层这一列没写过是空洞、贴地；没写过的档贴地', () => {
    expect(at(10_000)).toBe(90)
    expect(at(21_000)).toBeCloseTo(0.25 * 90)
    // 实时那层的空洞：下面那层已经裁掉了，不能拿它的高度。
    expect(at(22_500)).toBe(0)
    // 空洞边上：第 219 列（21.95 秒）有、第 220 列（22.05 秒）没有，22.0 秒在两列中间。
    expect(at(22_000)).toBeCloseTo(0.25 * 90 / 2)
    expect(at(10_000, null, 103)).toBe(0)
    expect(liftAt({ layers: [], extend: null, lower: 20, upper: 100, height: 90 }, 10_000, 100)).toBe(0)
  })

  it('「现在」往右延伸那段取最新一列', () => {
    const extend = { grid: live, column: 249, from: 25_000 }
    expect(at(26_000, extend)).toBeCloseTo(0.25 * 90)
    expect(at(10_000, extend)).toBe(90)
  })

  it('瓦片接缝：地形网格在接缝两边各半列是平的（取靠边那列的量），接缝处上下', () => {
    const tiles = new HeatGrid(1_000, 4)
    for (let column = 120; column < 136; column += 1) tiles.write(column, [[100, column < 128 ? 100 : 50]], 99, 101, 100)
    const surface = { layers: terrainLayers([tiles]), extend: null, lower: 20, upper: 100, height: 90 }
    expect(liftAt(surface, 127_900, 100)).toBe(90)
    expect(liftAt(surface, 128_100, 100)).toBeCloseTo((30 / 80) ** 2 * 90)
  })

  it('档取整：第 L 档占 [L − 0.5, L + 0.5)', () => {
    expect(at(10_000, null, 100.4)).toBe(90)
  })
})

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
