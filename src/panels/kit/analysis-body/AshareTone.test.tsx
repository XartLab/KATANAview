// SPDX-License-Identifier: AGPL-3.0-only
// 不在看板里的 A 股件红涨绿跌（#3466）：按定义实际绑的数据集认，单独面板（工具编号）与白板卡片（只给定义）同一个判断。
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { queriedDatasets } from '../../../analysis/definition'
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
  it('单独面板同样按数据认', () => {
    expect(red({ tool: 'cn-period-rank' })).toBe(true)
    expect(red({ tool: 'cn-limit-pools' })).toBe(true)
  })

  it('内置的 A 股工具原样放到白板：有查询的都红涨绿跌（含下拉切数据集的涨停池）', () => {
    const builtIn = BUILT_IN_TOOLS.filter((tool) => tool.id.startsWith('cn-'))
    const queried = builtIn.filter((tool) => queriedDatasets(tool.definition).length > 0)
    expect(queried.map((tool) => tool.id)).toContain('cn-limit-pools')
    expect(queried.filter((tool) => !red(card(JSON.stringify(tool.definition)))).map((tool) => tool.id)).toEqual([])
    // 一个查询都没有的（还没接数据的占位、只调行情函数的评级）：卡片上认不出市场，按编号开的单独面板照旧红涨。
    for (const tool of builtIn.filter((item) => !queried.includes(item))) {
      expect([tool.id, red(card(JSON.stringify(tool.definition)))]).toEqual([tool.id, false])
      expect([tool.id, red({ tool: tool.id })]).toEqual([tool.id, true])
    }
  })

  it('非 A 股的不变', () => {
    expect(red({ tool: 'movers' })).toBe(false)
  })

  it('混了别的市场的卡不变：字面量与参数两种写法', () => {
    for (const dataset of ['crypto.tickers', { '@path': '/params/world' }]) {
      const mixed = JSON.parse(definitionOf('cn-period-rank'))
      mixed.dataModel.params.world = 'crypto.tickers'
      mixed.components.push({
        id: 'world',
        component: 'Table',
        rows: { '@call': 'query', args: { dataset } },
        columns: [{ key: 'symbol', label: 'Symbol' }],
      })
      mixed.components[0].children.push('world')
      expect(activeTool('', JSON.stringify(mixed)).problems).toEqual([])
      expect([dataset, red(card(JSON.stringify(mixed)))]).toEqual([dataset, false])
    }
  })

  it('参数认不出数据集的当不能确认', () => {
    const unknown = JSON.parse(definitionOf('cn-period-rank'))
    const table = unknown.components.find((item: { id: string }) => item.id === 'table')
    table.rows.args.input.args.dataset = { '@path': '/params/nothing' }
    expect(red(card(JSON.stringify(unknown)))).toBe(false)
  })

  it('用户选过颜色时照用户的', () => {
    for (const choice of ['intl', 'cn']) {
      state.prefs.appearance.updownChoice = choice
      expect(red(card(definitionOf('cn-period-rank')))).toBe(false)
    }
    state.prefs.appearance.updownChoice = 'auto'
  })
})
