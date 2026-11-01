// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { activeTool, applyMyToolAction, BUILT_IN_TOOLS, decodeMyTools, type MyTool } from './tools'

const custom = {
  title: '我的读数',
  components: [
    {
      id: 'root',
      component: 'Readout',
      label: '最新价',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } },
    },
  ],
}

describe('面板现在用哪份工具', () => {
  it('没存定义：用选的内置工具，认不出的 id 回到第一份', () => {
    expect(activeTool('watchlist-risk', '').name).toBe('自选的波动与回撤')
    expect(activeTool('watchlist-risk', '').keys.has('watchlist')).toBe(true)
    expect(activeTool('nope', '').definition).toBe(BUILT_IN_TOOLS[0].definition)
  })

  it('存了定义：用它，不管选的是哪份内置工具', () => {
    const tool = activeTool('watchlist-risk', JSON.stringify(custom))
    expect(tool).toMatchObject({ custom: true, name: '我的读数', definition: custom, problems: [] })
    expect([...tool.keys]).toEqual(['symbol'])
  })

  it('存的定义坏了：不回退到内置工具，写原因', () => {
    const tool = activeTool('returns-volatility', '{"title":"x","components":[]}')
    expect(tool.definition).toBeNull()
    expect(tool.problems).toEqual(['没有组件（components）'])
  })
})

describe('我的工具', () => {
  const ids = (() => {
    let n = 0
    return () => `abc${(n += 1)}`
  })()
  const builtIn = BUILT_IN_TOOLS[0]

  it('复制内置工具：新 id、重名自动加序号、周期根数用默认值', () => {
    const first = applyMyToolAction([], { type: 'copy', from: builtIn.id }, ids)
    expect(first.result.ok).toBe(true)
    expect(first.list).toHaveLength(1)
    expect(first.list[0]).toMatchObject({ name: `${builtIn.name} 的副本`, interval: 'H1', count: 200 })
    expect(first.list[0].id).toMatch(/^my-/)
    const second = applyMyToolAction(first.list, { type: 'copy', from: builtIn.id }, ids)
    expect(second.list[1].name).toBe(`${builtIn.name} 的副本 2`)
  })

  it('改名、改参数、删除；坏输入原样返回同一个数组', () => {
    const { list } = applyMyToolAction([], { type: 'copy', from: builtIn.id, name: '甲' }, ids)
    const id = list[0].id
    expect(applyMyToolAction(list, { type: 'rename', id, name: '乙' }, ids).list[0].name).toBe('乙')
    expect(applyMyToolAction(list, { type: 'params', id, count: 50, interval: 'D1' }, ids).list[0]).toMatchObject({
      count: 50,
      interval: 'D1',
    })
    const bad = applyMyToolAction(list, { type: 'params', id, count: 1 }, ids)
    expect(bad.result.ok).toBe(false)
    expect(bad.list).toBe(list)
    expect(applyMyToolAction(list, { type: 'params', id, model: { symbol: 'X' } }, ids).result.ok).toBe(false)
    expect(applyMyToolAction(list, { type: 'copy', from: id, name: '甲' }, ids).result.ok).toBe(false)
    expect(applyMyToolAction(list, { type: 'delete', id }, ids).list).toEqual([])
  })

  it('读出来的偏好：坏项和重复 id 丢掉', () => {
    const { list } = applyMyToolAction([], { type: 'copy', from: builtIn.id, name: '甲' }, ids)
    const good: MyTool = list[0]
    expect(decodeMyTools([good, good, { ...good, id: 'bad id' }, null, { ...good, id: 'my-x', count: 1 }])).toEqual([
      good,
    ])
    expect(decodeMyTools('x')).toEqual([])
  })
})

describe('内置工具的字随界面语言变', () => {
  it('切到英文后名字、读数标签与我的工具的提示都写英文，切回中文写回中文，定义对象按语言各一份', async () => {
    const zh = BUILT_IN_TOOLS[0]
    expect(zh.name).toBe('收益与波动')
    const zhDefinition = zh.definition
    expect(zhDefinition).toBe(zh.definition)
    try {
      await activateLocale('en')
      const en = BUILT_IN_TOOLS[0]
      expect(en.name).toBe('Returns and volatility')
      expect(JSON.stringify(en.definition)).toContain('"label":"Last"')
      expect(JSON.stringify(en.definition)).not.toMatch(/[\u4e00-\u9fff]/)
      expect(en.definition).toBe(en.definition)
      expect(en.definition).not.toBe(zhDefinition)
      const failed = applyMyToolAction([], { type: 'copy', from: 'no-such-tool' }, () => 'x')
      expect(failed.result).toEqual({ ok: false, message: 'No such tool' })
    } finally {
      await activateLocale('zh-CN')
    }
    expect(BUILT_IN_TOOLS[0].name).toBe('收益与波动')
  })
})
