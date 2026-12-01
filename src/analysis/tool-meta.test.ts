// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { applyBoardAction, BOARD_COLS, tileMinSize, type Board } from './board'
import { TOOL_CATEGORIES, toolCategory, toolSize } from './tool-meta'
import { BUILT_IN_TOOLS } from './tools'

beforeAll(() => activateLocale('zh-CN'))

describe('内置工具的分类与默认大小（#2194）', () => {
  it('每个能放进看板的 A 股工具都有分类；每个分类都有工具；不是 A 股的不分到 A 股的类里', () => {
    const cn = BUILT_IN_TOOLS.filter((tool) => tool.id.startsWith('cn-') && !tool.pending)
    expect(cn.length).toBeGreaterThan(40)
    for (const tool of cn) expect(toolCategory(tool.id), tool.id).toBeDefined()
    for (const category of TOOL_CATEGORIES)
      expect(
        cn.some((tool) => toolCategory(tool.id) === category.id),
        category.id,
      ).toBe(true)
    for (const tool of BUILT_IN_TOOLS.filter((item) => !item.id.startsWith('cn-')))
      expect(toolCategory(tool.id), tool.id).toBeUndefined()
  })

  it('表里登记的都是真有的工具；默认大小放得进 40 列的网格、不小于最小格', () => {
    const known = new Set(BUILT_IN_TOOLS.map((tool) => tool.id))
    for (const tool of BUILT_IN_TOOLS) {
      const size = toolSize(tool.id)
      if (!size) continue
      expect(known.has(tool.id)).toBe(true)
      expect(size.w).toBeLessThanOrEqual(BOARD_COLS)
      expect(size.h).toBeLessThanOrEqual(24)
      const min = tileMinSize({ id: 'x', x: 0, y: 0, w: size.w, h: size.h, tools: [tool.id], active: 0 })
      expect(size.w).toBeGreaterThanOrEqual(min.w)
      expect(size.h).toBeGreaterThanOrEqual(min.h)
    }
    expect(toolSize('cn-market-pulse')).toEqual({ w: 40, h: 5 })
    expect(toolSize('cn-limit-up-feed')).toBeDefined()
  })

  it('添加组件时新格子按工具的默认大小；没给大小用 8 × 6；给了不合法的大小也用 8 × 6', () => {
    const empty: Board = { tiles: [] }
    const sized = applyBoardAction(empty, { type: 'add', tool: 'cn-market-pulse', size: toolSize('cn-market-pulse') })
    expect(sized.tiles[0]).toMatchObject({ x: 0, y: 0, w: 40, h: 5 })
    const plain = applyBoardAction(empty, { type: 'add', tool: 'cn-breadth-distribution' })
    expect(plain.tiles[0]).toMatchObject({ w: 8, h: 6 })
    const bad = applyBoardAction(empty, { type: 'add', tool: 'cn-indices', size: { w: 99, h: 0 } })
    expect(bad.tiles[0]).toMatchObject({ w: 8, h: 6 })
    // 后加的格子不压着已有的：全景条占了第 0 到 4 行，下一格从第 5 行起。
    const second = applyBoardAction(sized, { type: 'add', tool: 'cn-themes', size: toolSize('cn-themes') })
    expect(second.tiles[1]).toMatchObject({ x: 0, y: 5, w: 20, h: 10 })
  })
})
