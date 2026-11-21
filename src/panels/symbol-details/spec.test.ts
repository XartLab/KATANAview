// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { groupTool, onlyGroupTool } from '../kit/common-tools'
import { symbolDetailsSpec } from './spec'

describe('品种详情的面板契约', () => {
  it('没有设置项；工具条只有联动；笔记对话框是共用的那个', () => {
    expect(symbolDetailsSpec.fields).toEqual([])
    expect(symbolDetailsSpec.tabs).toEqual([])
    expect(symbolDetailsSpec.tools?.map((tool) => tool.id)).toEqual(['group'])
    expect(Object.keys(symbolDetailsSpec.dialogs ?? {})).toEqual(['symbolNote'])
  })

  it('头部只有联动灯，标题写在头部；别的面板的工具条占着头部，标题不写（#2236）', () => {
    expect(onlyGroupTool(symbolDetailsSpec)).toBe(true)
    const crowded = {
      ...symbolDetailsSpec,
      tools: [...(symbolDetailsSpec.tools ?? []), { ...groupTool, id: 'settings' }],
    }
    expect(onlyGroupTool(crowded)).toBe(false)
  })
})
