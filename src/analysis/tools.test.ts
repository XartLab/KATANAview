// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activeTool, BUILT_IN_TOOLS } from './tools'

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
