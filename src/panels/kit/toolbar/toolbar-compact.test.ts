// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { noteToolbarCompact, toolbarCompactOf } from './toolbar-compact'

describe('工具条的「全收进 »」标记', () => {
  it('按面板 id 记，互不影响；关掉就清掉', () => {
    noteToolbarCompact('a', true)
    expect(toolbarCompactOf('a')).toBe(true)
    expect(toolbarCompactOf('b')).toBe(false)
    noteToolbarCompact('a', false)
    expect(toolbarCompactOf('a')).toBe(false)
  })
})
