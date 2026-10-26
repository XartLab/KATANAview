// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { analysisGuide } from './agent-guide'
import { COMPONENT_NAMES } from './definition'
import { createKatanaCatalog } from './katana-catalog'
import { splitReply } from './reply-tools'

describe('给 Agent 看的分析工具说明', () => {
  const guide = analysisGuide()

  it('由目录生成：每个组件、每个函数都在，带我们写的中文说明与取值', () => {
    const catalog = createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null })
    for (const name of COMPONENT_NAMES) expect(guide).toContain(`- ${name}：`)
    for (const name of catalog.functions.keys()) expect(guide).toContain(`- ${name}(`)
    expect(guide).toContain('format?（price|percent|number|compact|auto|time|clock；')
    expect(guide).toContain('value（数；数，必须来自平台函数，不许写死）')
    expect(guide).toContain('children（子组件 id 清单；')
    // 协议的英文样板不进来。
    expect(guide).not.toContain('Represents a string')
  })

  it('带的例子本身是一份合规的工具', () => {
    const tools = splitReply(guide).filter((segment) => segment.kind === 'tool')
    expect(tools).toHaveLength(2)
    for (const tool of tools) expect(tool.kind === 'tool' && tool.check.ok).toBe(true)
  })

  it('够短：每个新对话都附一次', () => {
    // 7500 → 7700：Table 加了 groupBy、empty 和列的 map、unitKey、toneVs（经济日历，#634），每条一句话。
    expect(guide.length).toBeLessThan(7700)
  })
})
