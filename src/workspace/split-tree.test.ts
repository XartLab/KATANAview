// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  clampSplitRatio,
  createAccountHomeTree,
  createPresetTree,
  horizontalNeighbour,
  LAYOUT_PRESETS,
  replaceSplitLeaf,
  splitCells,
  splitLeaves,
  type LayoutPresetId,
} from './split-tree'

// 默认版面：row(column(accounts, column(run, book)), chart)。
const tree = createAccountHomeTree(['accounts', 'run', 'book', 'chart'])

describe('水平邻居（窗格「移到左 / 右」）', () => {
  it('左列里上中下三格的右邻居都是图表，图表的左邻居是左列最上面的账户', () => {
    expect(horizontalNeighbour(tree, 'accounts', 'right')).toBe('chart')
    expect(horizontalNeighbour(tree, 'run', 'right')).toBe('chart')
    expect(horizontalNeighbour(tree, 'book', 'right')).toBe('chart')
    expect(horizontalNeighbour(tree, 'chart', 'left')).toBe('accounts')
  })

  it('那一侧没有窗格（最左、最右、不存在）返回 null', () => {
    expect(horizontalNeighbour(tree, 'accounts', 'left')).toBeNull()
    expect(horizontalNeighbour(tree, 'run', 'left')).toBeNull()
    expect(horizontalNeighbour(tree, 'book', 'left')).toBeNull()
    expect(horizontalNeighbour(tree, 'chart', 'right')).toBeNull()
    expect(horizontalNeighbour(tree, 'nope', 'right')).toBeNull()
  })
})

// 多图排列预设（#706）：每一种的格子位置按 TradingView 菜单截图的图标逐个写出来（出处见 split-tree.ts 的 LAYOUT_PRESETS），
// 跟分格树算出来的格子比。格子是单位正方形里的 [x, y, 宽, 高]，按阅读顺序。
type Box = [number, number, number, number]
/** 一条横带（y、高）里左右等分 n 格（x、宽默认整宽）。 */
const across = (y: number, h: number, n: number, x = 0, w = 1): Box[] =>
  Array.from({ length: n }, (_, i) => [x + (i * w) / n, y, w / n, h])
/** 一条竖带（x、宽）里上下等分 n 格。 */
const down = (x: number, w: number, n: number, y = 0, h = 1): Box[] =>
  Array.from({ length: n }, (_, i) => [x, y + (i * h) / n, w, h / n])
/** 网格：rows 行、每行 cols 格，阅读顺序。 */
const gridBoxes = (cols: number, rows: number): Box[] =>
  Array.from({ length: rows }, (_, r) => across(r / rows, 1 / rows, cols)).flat()

const EXPECTED: Record<LayoutPresetId, Box[]> = {
  '1': [[0, 0, 1, 1]],
  '2-cols': across(0, 1, 2),
  '2-rows': down(0, 1, 2),
  '3-rows': down(0, 1, 3),
  '3-cols': across(0, 1, 3),
  '3-left1-right2': [[0, 0, 0.5, 1], ...down(0.5, 0.5, 2)],
  '3-top2-bottom1': [...across(0, 0.5, 2), [0, 0.5, 1, 0.5]],
  '3-top1-bottom2': [[0, 0, 1, 0.5], ...across(0.5, 0.5, 2)],
  '3-left2-right1': [...down(0, 0.5, 2), [0.5, 0, 0.5, 1]],
  '4-grid': gridBoxes(2, 2),
  '4-cols': across(0, 1, 4),
  '4-rows': down(0, 1, 4),
  '4-left1-right3': [[0, 0, 0.5, 1], ...down(0.5, 0.5, 3)],
  '4-left3-right1': [...down(0, 0.5, 3), [0.5, 0, 0.5, 1]],
  '4-top1-bottom3': [[0, 0, 1, 0.5], ...across(0.5, 0.5, 3)],
  '4-top2-bottom1-1': [...across(0, 0.5, 2), [0, 0.5, 1, 0.25], [0, 0.75, 1, 0.25]],
  '4-cols2-right2': [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], ...down(2 / 3, 1 / 3, 2)],
  '5-top1-bottom4': [[0, 0, 1, 0.5], ...across(0.5, 0.5, 4)],
  '5-left1-right4': [[0, 0, 0.5, 1], ...down(0.5, 0.5, 4)],
  '5-top2-bottom3': [...across(0, 0.5, 2), ...across(0.5, 0.5, 3)],
  '5-top3-bottom2': [...across(0, 0.5, 3), ...across(0.5, 0.5, 2)],
  '5-cols': across(0, 1, 5),
  '5-rows': down(0, 1, 5),
  '6-grid-3x2': gridBoxes(3, 2),
  '6-grid-2x3': gridBoxes(2, 3),
  '6-top2-bottom4': [...across(0, 0.5, 2), ...across(0.5, 0.5, 4)],
  '6-cols': across(0, 1, 6),
  '6-rows': down(0, 1, 6),
  '7-cols': across(0, 1, 7),
  '8-grid-4x2': gridBoxes(4, 2),
  '8-grid-2x4': gridBoxes(2, 4),
  '8-cols': across(0, 1, 8),
  '8-rows': down(0, 1, 8),
  '9-grid': gridBoxes(3, 3),
  '9-cols': across(0, 1, 9),
  '9-rows': down(0, 1, 9),
}

describe('多图排列预设的分格树', () => {
  it('预设覆盖 1–9 图，每种图数都有，同一预设 id 不重复', () => {
    expect(new Set(LAYOUT_PRESETS.map((preset) => preset.id)).size).toBe(LAYOUT_PRESETS.length)
    expect([...new Set(LAYOUT_PRESETS.map((preset) => preset.count))]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(Object.keys(EXPECTED).sort()).toEqual(LAYOUT_PRESETS.map((preset) => preset.id).sort())
  })

  for (const preset of LAYOUT_PRESETS) {
    it(`${preset.id}：${preset.count} 格，位置照 TradingView 的图标，窗格按阅读顺序`, () => {
      const ids = Array.from({ length: preset.count }, (_, index) => `c${index}`)
      const tree = createPresetTree(preset.id, ids)!
      expect(tree).not.toBeNull()
      expect(splitLeaves(tree)).toEqual(ids)
      const cells = splitCells(tree)
      const expected = EXPECTED[preset.id]
      expect(cells).toHaveLength(expected.length)
      cells.forEach((cell, index) => {
        const [x, y, width, height] = expected[index]
        expect(cell.x, `${preset.id} 第 ${index + 1} 格 x`).toBeCloseTo(x, 6)
        expect(cell.y, `${preset.id} 第 ${index + 1} 格 y`).toBeCloseTo(y, 6)
        expect(cell.width, `${preset.id} 第 ${index + 1} 格宽`).toBeCloseTo(width, 6)
        expect(cell.height, `${preset.id} 第 ${index + 1} 格高`).toBeCloseTo(height, 6)
      })
    })
  }

  it('窗格个数不对或有重复 id 时不建树', () => {
    expect(createPresetTree('4-grid', ['a', 'b', 'c'])).toBeNull()
    expect(createPresetTree('2-cols', ['a', 'a'])).toBeNull()
  })

  it('把一个窗格换成一棵子树：它原来的位置整块给子树，别的分支不动', () => {
    const grid = createPresetTree('4-grid', ['g1', 'g2', 'g3', 'g4'])!
    const next = replaceSplitLeaf(tree, 'chart', grid)
    expect(splitLeaves(next)).toEqual(['accounts', 'run', 'book', 'g1', 'g2', 'g3', 'g4'])
    expect(next.kind === 'split' && next.ratio).toBe(0.38)
    expect(replaceSplitLeaf(tree, 'nope', grid)).toBe(tree)
  })
})

describe('分隔比例夹在两边最小尺寸之间', () => {
  it('放得下：夹在两边最小尺寸之间', () => {
    expect(clampSplitRatio(0.05, 1000, 200, 200)).toBe(0.2)
    expect(clampSplitRatio(0.5, 1000, 200, 200)).toBe(0.5)
  })

  it('放不下：按两边最小尺寸的比例分，9 列那种向一边嵌套的树也是等宽，不一层层减半', () => {
    expect(clampSplitRatio(0.3, 300, 200, 200)).toBe(0.5)
    // 9 列的第一层：左边 1 列，右边 8 列（加 7 道缝）。
    const ratio = clampSplitRatio(1 / 9, 1000, 200, 8 * 200 + 7 * 6)
    expect(ratio * 1000).toBeCloseTo(1000 * (200 / (200 + 8 * 200 + 7 * 6)))
    expect(ratio).toBeLessThan(0.15)
  })
})
