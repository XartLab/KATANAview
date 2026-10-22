// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createDefaultTree, horizontalNeighbour } from './split-tree'

// 默认版面：column(row(chart, column(side, depth)), bottom)。
const tree = createDefaultTree(['chart', 'side', 'depth', 'bottom'])

describe('水平邻居（窗格「移到左 / 右」）', () => {
  it('同一行里左右相邻的窗格互为邻居；右列里上下两格的左邻居都是图表', () => {
    expect(horizontalNeighbour(tree, 'chart', 'right')).toBe('side')
    expect(horizontalNeighbour(tree, 'side', 'left')).toBe('chart')
    expect(horizontalNeighbour(tree, 'depth', 'left')).toBe('chart')
  })

  it('那一侧没有窗格（最左、最右、通栏）返回 null', () => {
    expect(horizontalNeighbour(tree, 'chart', 'left')).toBeNull()
    expect(horizontalNeighbour(tree, 'side', 'right')).toBeNull()
    expect(horizontalNeighbour(tree, 'depth', 'right')).toBeNull()
    expect(horizontalNeighbour(tree, 'bottom', 'left')).toBeNull()
    expect(horizontalNeighbour(tree, 'bottom', 'right')).toBeNull()
    expect(horizontalNeighbour(tree, 'nope', 'right')).toBeNull()
  })
})
