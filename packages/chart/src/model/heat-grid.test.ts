// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HEAT_ROWS, HEAT_TILE_COLUMNS, HEAT_UNWRITTEN, HeatGrid } from './heat-grid'

const cell = (grid: HeatGrid, column: number, level: number) => {
  const tile = grid.tilesAt(column).find((item) => level >= item.base && level < item.base + HEAT_ROWS)
  return tile ? tile.data[(level - tile.base) * HEAT_TILE_COLUMNS + (column % HEAT_TILE_COLUMNS)] : undefined
}

describe('订单簿热力格子', () => {
  it('列号是绝对的：时间落到第几列，列从第几毫秒起', () => {
    const grid = new HeatGrid(100, 4)
    expect(grid.columnOf(1_234)).toBe(12)
    expect(grid.timeOf(12)).toBe(1_200)
  })

  it('写一列：只记中间档上下各一半；瓦片按价位从 0 档起对齐切，一列最多落在两块里', () => {
    const grid = new HeatGrid(100, 4)
    grid.write(
      5,
      [
        [1000, 3],
        [1001, 7],
        [1000 + HEAT_ROWS, 9],
      ],
      1000,
      1001,
      1000,
    )
    expect(grid.amount(5, 1000)).toBe(3)
    expect(grid.amount(5, 1001)).toBe(7)
    expect(grid.amount(5, 1000 + HEAT_ROWS)).toBe(0)
    // 记的范围是 [872, 1128)：落在 [768, 1024) 与 [1024, 1280) 两块里。
    expect(grid.tilesAt(5).map((tile) => tile.base)).toEqual([768, 1024])
    expect(grid.quote(5)).toEqual({ bid: 1000, ask: 1001 })
    expect(grid.quote(6)).toEqual({ bid: null, ask: null })
    expect(grid.has(5)).toBe(true)
    expect(grid.has(6)).toBe(false)
    expect(grid.latest).toBe(5)
    expect(grid.earliest()).toBe(5)
  })

  it('写过的列在记的范围里是 0（盖住下面那层），范围外与没写过的列是 HEAT_UNWRITTEN（透明）', () => {
    const grid = new HeatGrid(100, 4)
    grid.write(5, [[1000, 3]], 1000, 1001, 1000)
    expect(cell(grid, 5, 1100)).toBe(0)
    expect(cell(grid, 5, 1200)).toBe(HEAT_UNWRITTEN)
    expect(cell(grid, 6, 1000)).toBe(HEAT_UNWRITTEN)
  })

  it('价格走多远都有瓦片接着：同一段时间里中间档跳了几千档，照样记得下', () => {
    const grid = new HeatGrid(100, 4)
    grid.write(0, [[100, 1]], 100, 101, 100)
    grid.write(1, [[5_000, 2]], 5_000, 5_001, 5_000)
    expect(grid.amount(0, 100)).toBe(1)
    expect(grid.amount(1, 5_000)).toBe(2)
  })

  it('整列写会把上一次的清掉；合并写每档取较大的，之前没碰过的格子从 0 算', () => {
    const grid = new HeatGrid(1000, 4)
    grid.write(
      0,
      [
        [10, 5],
        [11, 2],
      ],
      10,
      11,
      10,
    )
    grid.write(0, [[10, 1]], 10, 11, 10)
    expect(grid.amount(0, 10)).toBe(1)
    expect(grid.amount(0, 11)).toBe(0)
    grid.write(
      0,
      [
        [10, 4],
        [12, 6],
      ],
      10,
      12,
      10,
      true,
    )
    expect(grid.amount(0, 10)).toBe(4)
    expect(grid.amount(0, 12)).toBe(6)
    expect(grid.quote(0)).toEqual({ bid: 10, ask: 12 })
    // 合并写到一块新的价位瓦片：范围里没挂单的格子是 0，不是透明。
    grid.write(0, [[400, 3]], 400, 401, 400, true)
    expect(cell(grid, 0, 420)).toBe(0)
  })

  it('每改一次版本加一；时间段超过上限丢最老的，比最老的还老的列不建', () => {
    const grid = new HeatGrid(100, 2)
    grid.write(0, [], null, null, 200)
    expect(grid.tilesAt(0)[0].version).toBe(1)
    grid.write(HEAT_TILE_COLUMNS, [], null, null, 200)
    grid.write(HEAT_TILE_COLUMNS * 2, [], null, null, 200)
    expect([...new Set(grid.allTiles().map((tile) => tile.index))]).toEqual([1, 2])
    grid.write(0, [[200, 1]], null, null, 200)
    expect(grid.tilesAt(0)).toEqual([])
    expect(grid.has(0)).toBe(false)
  })

  it('按列范围走瓦片：两端都算，范围比网格大也只走有的；丢了最老的能查出来', () => {
    const grid = new HeatGrid(100, 2)
    const indexes = (from: number, to: number) => {
      const seen: number[] = []
      grid.forEachVisibleTile(from, to, (tile) => seen.push(tile.index))
      return [...new Set(seen)].sort((a, b) => a - b)
    }
    grid.write(0, [], null, null, 200)
    grid.write(HEAT_TILE_COLUMNS, [], null, null, 200)
    const oldest = grid.tilesAt(0)[0]
    expect(indexes(HEAT_TILE_COLUMNS - 1, HEAT_TILE_COLUMNS)).toEqual([0, 1])
    expect(indexes(HEAT_TILE_COLUMNS, HEAT_TILE_COLUMNS)).toEqual([1])
    expect(indexes(-1e6, 1e6)).toEqual([0, 1])
    expect([grid.evictions, grid.hasTile(oldest)]).toEqual([0, true])
    grid.write(HEAT_TILE_COLUMNS * 2, [], null, null, 200)
    expect([grid.evictions, grid.hasTile(oldest)]).toEqual([1, false])
  })

  it('百分位只算区域里写过的非零格', () => {
    const grid = new HeatGrid(100, 4)
    for (let column = 0; column < 10; column += 1)
      grid.write(
        column,
        [
          [100, column + 1],
          [101, 0],
        ],
        null,
        null,
        100,
      )
    expect(grid.percentiles(0, 9, 100, 101, [0, 50, 100])).toEqual([1, 6, 10])
    expect(grid.percentiles(0, 4, 100, 100, [100])).toEqual([5])
    expect(grid.percentiles(20, 30, 100, 101, [50])).toBeNull()
  })

  it('写空列：已有瓦片里那一列回到没写过、记成写过，不建新瓦片；先空再写能清掉上一次落在别的瓦片里的', () => {
    const grid = new HeatGrid(1000, 4)
    grid.write(0, [[1000, 3]], null, null, 1000)
    const bases = grid.allTiles().map((tile) => tile.base)
    grid.blank(1)
    expect(grid.allTiles().map((tile) => tile.base)).toEqual(bases)
    expect(grid.has(1)).toBe(true)
    expect(grid.latest).toBe(1)
    expect(cell(grid, 1, 1000)).toBe(HEAT_UNWRITTEN)
    // 第 0 列改到 5000 档附近：整列换写只清新范围，先空一次，1000 档那格才回到没写过。
    grid.blank(0)
    grid.write(0, [[5_000, 2]], null, null, 5_000)
    expect(cell(grid, 0, 1000)).toBe(HEAT_UNWRITTEN)
    expect(grid.amount(0, 5_000)).toBe(2)
  })
})
