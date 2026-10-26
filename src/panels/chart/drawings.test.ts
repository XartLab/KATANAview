// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findOverlaySpec } from '@katanaview/chart'
import { ALL_DRAWING_TOOLS, CURSOR_GROUP, DRAWING_GROUPS, MEASURE_GROUP, toolIcon } from './drawings'

// 绘图栏的清单（#1037）：每个有 kind 的工具都是引擎里有的种类，id 不重复，一个 kind 只出现一次，
// 并且只接点几下就落的种类（手绘、变长折线留给 #1036）；文字、图片、表格由 #1038 的行内编辑框与对话框接，只许在「文本」组里。

const withKind = ALL_DRAWING_TOOLS.filter((tool) => tool.kind)

describe('绘图栏清单', () => {
  it('每个 kind 都在引擎的 OVERLAY_SPECS 里', () => {
    for (const tool of withKind) expect(findOverlaySpec(tool.kind!), tool.id).toBeDefined()
  })

  it('id 不重复（含光标组），一个 kind 只出现一次', () => {
    const ids = [...CURSOR_GROUP.tools, ...ALL_DRAWING_TOOLS].map((tool) => tool.id)
    expect(new Set(ids).size).toBe(ids.length)
    // 唯一的例外：图标、表情、贴图三个入口都画 font-icon（照 OpenTrader，差别只在字形面板先开哪一页，#1041）。
    const kinds = withKind.filter((tool) => tool.kind !== 'font-icon').map((tool) => tool.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(withKind.filter((tool) => tool.kind === 'font-icon').map((tool) => tool.id)).toEqual([
      'icon',
      'emoji',
      'sticker',
    ])
  })

  it('不含手绘、变长的种类；文字、图片、表格只在「文本」组里', () => {
    const annotation = new Set(DRAWING_GROUPS.find((group) => group.id === 'text')!.tools)
    for (const tool of withKind) {
      const spec = findOverlaySpec(tool.kind!)!
      expect(spec.freehand ?? false, tool.id).toBe(false)
      expect(spec.variableLength ?? false, tool.id).toBe(false)
      if (annotation.has(tool)) continue
      expect(spec.textEditable ?? false, tool.id).toBe(false)
      expect(['image', 'table'], tool.id).not.toContain(tool.kind)
    }
    const kinds = [...annotation].map((tool) => tool.kind)
    expect(kinds).toEqual(
      expect.arrayContaining(['text', 'note', 'callout', 'comment', 'pin', 'signpost', 'price-note', 'table', 'image']),
    )
  })

  it('同一组里小节连在一起，每个工具都有图标', () => {
    for (const group of [...DRAWING_GROUPS, MEASURE_GROUP]) {
      const titles = group.tools.map((tool) => tool.section).filter((title, at, all) => title !== all[at - 1])
      expect(new Set(titles).size, group.id).toBe(titles.length)
      for (const tool of group.tools) expect(toolIcon(tool.id), tool.id).toBeTruthy()
    }
  })
})
