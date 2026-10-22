// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tabKeyAction } from './pane-tabs'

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
