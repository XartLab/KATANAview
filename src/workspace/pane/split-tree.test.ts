// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  clampSplitRatio,
  createMarketHomeTree,
  minimumSpan,
  ORDER_TICKET_MIN_HEIGHT_PX,
  createPresetTree,
  LAYOUT_PRESETS,
  mergeSplitLeaf,
  paneNeighbour,
  replaceSplitLeaf,
  replaceSplitRatio,
  splitCells,
  splitLeaves,
  type LayoutPresetId,
  type SplitNode,
} from './split-tree'

// 默认版面：row(chart, column(watch, column(details, tabs)))。
const tree = createMarketHomeTree(['chart', 'watch', 'details', 'tabs'])

describe('十字交点分段调整', () => {
  it('未动的半段保留按面板最小尺寸夹取后的实际位置，子树和默认值不丢', () => {
    const grid = createPresetTree('4-grid', ['ticket', 'watch', 'chart', 'details'])
    if (grid?.kind !== 'split') throw new Error('四格布局应可切分')
    const actual = clampSplitRatio(grid.ratio, 800, ORDER_TICKET_MIN_HEIGHT_PX, 32)
    const segment = { index: 0 as const, start: actual, joint: 0.5 }
    expect(replaceSplitRatio(grid, [], actual, segment)).toBe(grid)
    const changed = replaceSplitRatio(grid, [], 0.75, segment)
    if (changed.kind !== 'split') throw new Error('调整后应保留四格')
    expect(changed.axis).toBe('row')
    expect(changed.children.map((child) => child.kind === 'split' && child.ratio * 800)).toEqual([600, 520])
    expect(changed.children.map((child) => child.kind === 'split' && child.defaultRatio)).toEqual([0.5, 0.5])
    expect(splitLeaves(changed)).toEqual(['ticket', 'chart', 'watch', 'details'])
  })

  it('只转置命中的嵌套分支，保留交点与吸附的精确比例', () => {
    const grid = createPresetTree('4-grid', ['a', 'b', 'c', 'd'])
    if (!grid) throw new Error('四格布局应可切分')
    const nested: SplitNode = { kind: 'split', axis: 'row', ratio: 0.6, defaultRatio: 0.6, children: [grid, tree] }
    const changed = replaceSplitRatio(nested, [0], 0.475218, { index: 1, start: 0.5, joint: 0.677 })
    if (changed.kind !== 'split') throw new Error('调整后应保留分支')
    expect(changed.children[1]).toBe(tree)
    expect(changed.children[0]).toMatchObject({
      axis: 'row',
      ratio: 0.677,
      children: [{ ratio: 0.5 }, { ratio: 0.475218 }],
    })
  })
})

describe('水平邻居（窗格「移到左 / 右」）', () => {
  it('图表的右邻居是右列最上面的自选，右列三格的左邻居都是图表', () => {
    expect(paneNeighbour(tree, 'chart', 'right')).toBe('watch')
    expect(paneNeighbour(tree, 'watch', 'left')).toBe('chart')
    expect(paneNeighbour(tree, 'details', 'left')).toBe('chart')
    expect(paneNeighbour(tree, 'tabs', 'left')).toBe('chart')
  })

  it('那一侧没有窗格（最左、最右、不存在）返回 null', () => {
    expect(paneNeighbour(tree, 'chart', 'left')).toBeNull()
    expect(paneNeighbour(tree, 'watch', 'right')).toBeNull()
    expect(paneNeighbour(tree, 'details', 'right')).toBeNull()
    expect(paneNeighbour(tree, 'tabs', 'right')).toBeNull()
    expect(paneNeighbour(tree, 'nope', 'right')).toBeNull()
  })
})

describe('上下邻居（窗格「移到上 / 下」）', () => {
  it('右列三格上下相邻；图表上下都没有', () => {
    expect(paneNeighbour(tree, 'watch', 'down')).toBe('details')
    expect(paneNeighbour(tree, 'details', 'up')).toBe('watch')
    expect(paneNeighbour(tree, 'details', 'down')).toBe('tabs')
    expect(paneNeighbour(tree, 'tabs', 'up')).toBe('details')
    expect(paneNeighbour(tree, 'watch', 'up')).toBeNull()
    expect(paneNeighbour(tree, 'tabs', 'down')).toBeNull()
    expect(paneNeighbour(tree, 'chart', 'up')).toBeNull()
    expect(paneNeighbour(tree, 'chart', 'down')).toBeNull()
  })

  it('下面那块左右分过：取紧贴分割线、最左的那格', () => {
    const grid = createPresetTree('4-grid', ['a', 'b', 'c', 'd'])!
    expect(paneNeighbour(grid, 'a', 'down')).toBe('c')
    expect(paneNeighbour(grid, 'b', 'down')).toBe('d')
    expect(paneNeighbour(grid, 'd', 'up')).toBe('b')
  })
})

describe('合并相邻格子（Join Areas）', () => {
  const cells = (node: ReturnType<typeof createMarketHomeTree>) =>
    splitCells(node).map((cell) => [cell.x, cell.y, cell.width, cell.height].map((value) => Math.round(value * 1000)))

  it('两格是兄弟：分割整个换成留下的那一格', () => {
    const two = createPresetTree('2-cols', ['a', 'b'])!
    expect(mergeSplitLeaf(two, 'a', 'right')).toEqual({ tree: { kind: 'pane', instanceId: 'a' }, removed: 'b' })
    expect(mergeSplitLeaf(two, 'b', 'left')).toEqual({ tree: { kind: 'pane', instanceId: 'b' }, removed: 'a' })
    expect(mergeSplitLeaf(two, 'a', 'left')).toBeNull()
    expect(mergeSplitLeaf(two, 'a', 'down')).toBeNull()
  })

  it('默认版面：自选吞掉下面的品种详情，占下两格的高度，页签那格不动', () => {
    const merged = mergeSplitLeaf(tree, 'watch', 'down')!
    expect(merged.removed).toBe('details')
    expect(splitLeaves(merged.tree)).toEqual(['chart', 'watch', 'tabs'])
    // 原来：自选 0.26、详情 0.74 × 0.514、页签余下；合完自选占前两段之和。
    const before = cells(tree)
    const after = cells(merged.tree)
    expect(after[0]).toEqual(before[0])
    expect(after[1]).toEqual([before[1][0], before[1][1], before[1][2], before[1][3] + before[2][3]])
    expect(after[2]).toEqual(before[3])
  })

  it('页签那格往上吞品种详情，两段并成一段，自选不动', () => {
    const merged = mergeSplitLeaf(tree, 'tabs', 'up')!
    expect(merged.removed).toBe('details')
    const before = cells(tree)
    const after = cells(merged.tree)
    expect(after[1]).toEqual(before[1])
    expect(after[2]).toEqual([before[3][0], before[2][1], before[3][2], before[2][3] + before[3][3]])
  })

  it('共用不了整条边就不合：图表的右边是三格，右列的格子左边只占图表的一段', () => {
    expect(mergeSplitLeaf(tree, 'chart', 'right')).toBeNull()
    expect(mergeSplitLeaf(tree, 'watch', 'left')).toBeNull()
    expect(mergeSplitLeaf(tree, 'nope', 'left')).toBeNull()
    const grid = createPresetTree('4-grid', ['a', 'b', 'c', 'd'])!
    expect(mergeSplitLeaf(grid, 'a', 'down')).toBeNull()
    expect(mergeSplitLeaf(grid, 'a', 'right')).toMatchObject({ removed: 'b' })
  })

  it('重新串起来的分割带回默认位置：拖过分割线再合，双击回默认时剩下那条线回到原来的默认处（PR #2298 审查）', () => {
    // 右列：自选 0.26 | 详情、页签（0.514）；把两条线都拖过，默认位置不变。
    const dragged = replaceSplitRatio(replaceSplitRatio(tree, [1], 0.4), [1, 1], 0.3)
    const merged = mergeSplitLeaf(dragged, 'watch', 'down')!
    expect(merged.tree).toMatchObject({ kind: 'split', axis: 'row', ratio: 0.62, defaultRatio: 0.62 })
    const column = (merged.tree as Extract<SplitNode, { kind: 'split' }>).children[1]
    // 自选与详情合成一段：现在占 0.4 + 0.6 × 0.3 = 0.58，默认占 0.26 + 0.74 × 0.514 ≈ 0.64。
    expect(column).toMatchObject({ kind: 'split', axis: 'column', ratio: 0.58, defaultRatio: 0.64 })
  })

  it('三列里合中间和右边：左边那列宽度不变，合出来的占两列', () => {
    const three = createPresetTree('3-cols', ['a', 'b', 'c'])!
    const merged = mergeSplitLeaf(three, 'b', 'right')!
    expect(merged.removed).toBe('c')
    expect(cells(merged.tree)).toEqual([
      [0, 0, 333, 1000],
      [333, 0, 667, 1000],
    ])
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
    expect(splitLeaves(next)).toEqual(['g1', 'g2', 'g3', 'g4', 'watch', 'details', 'tabs'])
    expect(next.kind === 'split' && next.ratio).toBe(0.62)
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

describe('下单面板纵向保底高度（#3879）', () => {
  it('高度紧张时右栏先让出盘口给下单面板，1080 高下保持默认比例', () => {
    const column: SplitNode = {
      kind: 'split',
      axis: 'column',
      ratio: 0.45,
      defaultRatio: 0.45,
      children: [
        { kind: 'pane', instanceId: 'book' },
        { kind: 'pane', instanceId: 'ticket' },
      ],
    }
    const minOf = (id: string, axis: 'row' | 'column') =>
      axis === 'column' && id === 'ticket' ? ORDER_TICKET_MIN_HEIGHT_PX : 160
    const bookMin = minimumSpan(column.children[0], 'column', 1, minOf)
    const ticketMin = minimumSpan(column.children[1], 'column', 1, minOf)
    expect(bookMin).toBe(160)
    expect(ticketMin).toBe(ORDER_TICKET_MIN_HEIGHT_PX)

    // 768 与 900 高窗口（右栏分别约 685px 与 817px）：盘口先让出高度，下单面板拿到保底高度
    for (const span of [685, 817]) {
      const clamped = clampSplitRatio(column.ratio, span, bookMin, ticketMin)
      expect(Math.round(span * (1 - clamped))).toBeGreaterThanOrEqual(ORDER_TICKET_MIN_HEIGHT_PX)
      expect(clamped).toBeLessThan(column.ratio)
    }
    // 1080 高窗口（右栏约 997px）：默认 0.45 已够用，保持不变
    expect(clampSplitRatio(column.ratio, 997, bookMin, ticketMin)).toBe(column.ratio)
  })
})
