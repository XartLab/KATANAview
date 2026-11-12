// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BOARD_GROUPS, BUILT_IN_BOARDS } from '../analysis/board'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import { WORKSPACE_TEMPLATES } from './templates'
import { parseWorkspaceSpec } from './workspace-spec'

describe('工作区模板（#1801，照复盘吧的页面分组）', () => {
  it('每份模板的规格都过校验，编号不重复，都归在菜单的某一组里', () => {
    const ids = WORKSPACE_TEMPLATES.map((template) => template.id)
    expect(new Set(ids).size).toBe(ids.length)
    const groups = new Set(BOARD_GROUPS.map((group) => group.id))
    for (const template of WORKSPACE_TEMPLATES) {
      expect(groups.has(template.group)).toBe(true)
      const parsed = parseWorkspaceSpec(template.spec())
      expect(parsed.ok ? [] : parsed.problems).toEqual([])
      expect(template.name()).not.toBe('')
    }
  })

  it('每份内置看板都是一份模板；六组每组至少一份', () => {
    for (const board of BUILT_IN_BOARDS) expect(WORKSPACE_TEMPLATES.some((item) => item.id === board.id)).toBe(true)
    for (const group of BOARD_GROUPS)
      expect(WORKSPACE_TEMPLATES.filter((template) => template.group === group.id).length).toBeGreaterThan(0)
  })

  it('还没接数据源的模块只在看板里占位：标了 pending，写「未接数据源」，没有数据调用', () => {
    const pending = BUILT_IN_TOOLS.filter((tool) => tool.pending)
    expect(pending.length).toBeGreaterThan(0)
    for (const tool of pending) {
      const text = JSON.stringify(tool.definition)
      expect(text).toContain('未接数据源')
      expect(text).not.toContain('"call"')
    }
    // 每个占位都至少用在一份内置看板里：不用的占位是该删的。
    const used = new Set(BUILT_IN_BOARDS.flatMap((board) => board.board.tiles.flatMap((tile) => tile.tools)))
    for (const tool of pending) expect(used.has(tool.id)).toBe(true)
  })
})
