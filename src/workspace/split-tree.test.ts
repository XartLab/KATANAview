// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createAccountHomeTree, horizontalNeighbour } from './split-tree'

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
