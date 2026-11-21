// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { symbolDetailsSpec } from './spec'

describe('品种详情的面板契约', () => {
  it('没有设置项；工具条只有联动；笔记对话框是共用的那个', () => {
    expect(symbolDetailsSpec.fields).toEqual([])
    expect(symbolDetailsSpec.tabs).toEqual([])
    expect(symbolDetailsSpec.tools?.map((tool) => tool.id)).toEqual(['group'])
    expect(Object.keys(symbolDetailsSpec.dialogs ?? {})).toEqual(['symbolNote'])
  })

  it('头部的标题照常写（工具条只有不占宽的联动灯，#2236）', () => {
    expect(symbolDetailsSpec.titleBesideToolbar).toBe(true)
  })
})
