// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tabIndexAfterMove, tabInsertGap, tabKeyAction } from './pane-tabs'

describe('格子 Tab 条的键盘操作（WAI-ARIA APG Tabs）', () => {
  it('左右箭头循环切换，Home / End 到头尾', () => {
    expect(tabKeyAction('ArrowRight', 0, 3)).toEqual({ type: 'select', index: 1 })
    expect(tabKeyAction('ArrowRight', 2, 3)).toEqual({ type: 'select', index: 0 })
    expect(tabKeyAction('ArrowLeft', 0, 3)).toEqual({ type: 'select', index: 2 })
    expect(tabKeyAction('Home', 2, 3)).toEqual({ type: 'select', index: 0 })
    expect(tabKeyAction('End', 0, 3)).toEqual({ type: 'select', index: 2 })
  })

  it('Delete 关掉当前标签；别的键不管', () => {
    expect(tabKeyAction('Delete', 1, 3)).toEqual({ type: 'close', index: 1 })
    expect(tabKeyAction('Enter', 1, 3)).toBeNull()
    expect(tabKeyAction('a', 1, 3)).toBeNull()
  })
})

describe('拖标签的落点（#1928）', () => {
  it('越过标签中线才算过了它：缝按指针在各中线的哪一边定', () => {
    const mids = [50, 150, 250]
    expect(tabInsertGap(mids, 10)).toBe(0)
    expect(tabInsertGap(mids, 50)).toBe(0)
    expect(tabInsertGap(mids, 51)).toBe(1)
    expect(tabInsertGap(mids, 200)).toBe(2)
    expect(tabInsertGap(mids, 999)).toBe(3)
  })
  it('同一条里自己先被拿走：缝在它后面的，放进去以后少数一个', () => {
    expect(tabIndexAfterMove(0, 3)).toBe(2)
    expect(tabIndexAfterMove(2, 0)).toBe(0)
    expect(tabIndexAfterMove(1, 1)).toBe(1)
    expect(tabIndexAfterMove(1, 2)).toBe(1)
  })
})
