// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { toolGroup, toolSections } from './tool-groups'
import { BUILT_IN_TOOLS } from './tools'

// 工具选择器的分组与搜索（#2271 第 3 条）。

beforeAll(() => activateLocale('zh-CN'))

const listed = BUILT_IN_TOOLS.filter((tool) => !tool.pending && !tool.brief)
const idsOf = (sections: ReturnType<typeof toolSections<(typeof listed)[number]>>, group: string) =>
  sections.find((section) => section.group === group)?.items.map((tool) => tool.id) ?? []

describe('toolGroup', () => {
  it('cn- 开头的是 A 股，隔夜外盘与全球指数归海外，其余通用', () => {
    expect(toolGroup('returns-volatility')).toBe('general')
    expect(toolGroup('cn-limit-pools')).toBe('cn')
    expect(toolGroup('cn-futures')).toBe('cn')
    expect(toolGroup('cn-overseas')).toBe('overseas')
    expect(toolGroup('cn-global-indices')).toBe('overseas')
  })

  it('目录里每一项都有组：通用的就是那六个不带 cn- 的内置工具', () => {
    const general = listed.filter((tool) => toolGroup(tool.id) === 'general').map((tool) => tool.id)
    expect(general).toEqual(listed.filter((tool) => !tool.id.startsWith('cn-')).map((tool) => tool.id))
    expect(general.length).toBeGreaterThanOrEqual(6)
  })
})

describe('toolSections', () => {
  it('没有搜索词：三组都在，通用的在前，海外在最后；每一项恰好出现一次', () => {
    const sections = toolSections(listed, { market: 'general', query: '' })
    expect(sections.map((section) => section.group)).toEqual(['general', 'cn', 'overseas'])
    expect(sections.map((section) => section.name)).toEqual(['通用', 'A 股', '海外'])
    expect(
      sections
        .flatMap((section) => section.items)
        .map((tool) => tool.id)
        .sort(),
    ).toEqual(listed.map((tool) => tool.id).sort())
  })

  it('A 股语境（当前品种或工作区是 A 股）：A 股组排最前，其后通用，海外在最后', () => {
    expect(toolSections(listed, { market: 'cn', query: '' }).map((section) => section.group)).toEqual([
      'cn',
      'general',
      'overseas',
    ])
  })

  it('按名字搜：只留命中的项，没有项的组不出现', () => {
    const sections = toolSections(listed, { market: 'general', query: '龙虎榜' })
    expect(sections.map((section) => section.group)).toEqual(['cn'])
    expect(idsOf(sections, 'cn')).toEqual(expect.arrayContaining(['cn-dragon-tiger', 'cn-dragon-tiger-seats']))
    expect(sections[0].items.every((tool) => tool.name.includes('龙虎榜'))).toBe(true)
  })

  it('按工具编号搜（敲英文）与不分大小写', () => {
    expect(idsOf(toolSections(listed, { market: 'general', query: 'DRAGON' }), 'cn')).toContain('cn-dragon-tiger')
    expect(idsOf(toolSections(listed, { market: 'general', query: '  波动 ' }), 'general')).toContain(
      'returns-volatility',
    )
  })

  it('搜组名留整组；搜不到任何东西是空', () => {
    expect(idsOf(toolSections(listed, { market: 'general', query: '海外' }), 'overseas')).toEqual([
      'cn-overseas',
      'cn-global-indices',
    ])
    expect(toolSections(listed, { market: 'general', query: '没有这个工具' })).toEqual([])
  })
})
