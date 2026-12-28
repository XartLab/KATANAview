// SPDX-License-Identifier: AGPL-3.0-only
// 不在看板里的 A 股件红涨绿跌（#3466）：按定义实际绑的数据集认，单独面板（工具编号）与白板卡片（只给定义）同一个判断。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { activeTool, BUILT_IN_TOOLS } from '../../../analysis/tools'
import { AshareTone } from './AshareTone'

const state = { prefs: { appearance: { updownChoice: 'auto' }, myTools: [] } }
vi.mock('@tanstack/react-store', () => ({
  useSelector: (_: unknown, pick: (s: typeof state) => unknown) => pick(state),
}))
vi.mock('../host', () => ({ usePanelHost: () => ({ store: {} }) }))

const definitionOf = (id: string) => JSON.stringify(BUILT_IN_TOOLS.find((tool) => tool.id === id)!.definition)
const red = (settings: Record<string, unknown>) =>
  renderToStaticMarkup(<AshareTone settings={settings}>x</AshareTone>).includes('data-updown="cn"')

/** 白板卡片给件的设置：没有工具编号，只有定义。 */
const card = (definition: string) => ({ tool: '', definition })

describe('A 股件的涨跌颜色', () => {
  it('单独面板与白板卡片：数据全是 cn.* 的红涨绿跌', () => {
    expect(red({ tool: 'cn-period-rank' })).toBe(true)
    expect(red(card(definitionOf('cn-period-rank')))).toBe(true)
  })

  it('不绑数据集的 A 股工具按编号认', () => {
    expect(red({ tool: 'cn-limit-pools' })).toBe(true)
  })

  it('非 A 股的、A 股与别的市场混着的不变', () => {
    const cn = JSON.parse(definitionOf('cn-period-rank'))
    cn.components.push({
      id: 'world',
      component: 'Table',
      rows: { '@call': 'query', args: { dataset: 'market.movers' } },
      columns: [{ key: 'name', label: 'Name' }],
    })
    cn.components[0].children.push('world')
    const mixed = JSON.stringify(cn)
    expect([...activeTool('', mixed).datasets].sort()).toEqual(['cn.periodRank', 'market.movers'])
    expect(red({ tool: 'movers' })).toBe(false)
    expect(red(card(mixed))).toBe(false)
  })

  it('用户选过颜色时照用户的', () => {
    for (const choice of ['intl', 'cn']) {
      state.prefs.appearance.updownChoice = choice
      expect(red(card(definitionOf('cn-period-rank')))).toBe(false)
    }
    state.prefs.appearance.updownChoice = 'auto'
  })
})
