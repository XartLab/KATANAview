// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { CATALOG, catalogFor, type PanelKind } from './catalog'
import { catalogKey, catalogSections, openPanels, widgetCatalogKey } from './catalog-view'
import type { PanelInstance } from './kit/types'

// 面板目录的分段（#2280）：按组分段、同市场的组在前、搜索跨组命中名字与别名、未实装单列；已开的面板按目录键找得到所在的格子与页签。

beforeAll(() => activateLocale('zh-CN'))

/** 固定一份「已实装」：只有这几种面板，跟 registry 里眼下装了哪些无关。 */
const BUILT = new Set<PanelKind>(['chart', 'dom', 'positions', 'orders', 'accounts', 'watchlist', 'analysis'])
const isBuilt = (kind: PanelKind) => BUILT.has(kind)
const view = (query = '', market: 'all' | 'cn' | 'crypto' = 'all') =>
  catalogSections(catalogFor(market, CATALOG), { market, query, isBuilt })
const names = (query = '', market: 'all' | 'cn' | 'crypto' = 'all') =>
  view(query, market).sections.map((section) => [section.name, section.items.map((item) => item.name)])

const panel = (kind: string, settings: Record<string, string> = {}): PanelInstance => ({
  id: `w-${kind}-${Object.values(settings).join('-')}`,
  kind,
  symbol: null,
  group: null,
  config: { settings, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})

describe('目录分段', () => {
  it('一组一段：顶层不在组里的项并成第一段（没有组名），之后照目录的组序；分隔线不进段', () => {
    const { sections } = view()
    expect(sections[0].name).toBeNull()
    expect(sections[0].items.map((item) => item.name)).toEqual(['图表', '市场深度'])
    expect(sections.slice(1, 3).map((section) => section.name)).toEqual(['表格', '面板'])
    expect(sections.every((section) => section.items.length > 0)).toBe(true)
  })

  it('未实装的项不进任何段，单独返回（菜单最后「显示未实装（N）」）', () => {
    const { sections, unbuilt } = view()
    const shown = sections.flatMap((section) => section.items)
    expect(shown.every((item) => isBuilt(item.kind))).toBe(true)
    expect(unbuilt.length).toBeGreaterThan(0)
    expect(unbuilt.every((item) => !isBuilt(item.kind))).toBe(true)
    expect(unbuilt.map((item) => item.name)).toContain('Smart Tape')
  })

  it('A 股工作区：整组只在 A 股出现的「A 股」组排到最前；跨市场工作区不调', () => {
    expect(view('', 'cn').sections[0].name).toBe('A 股')
    expect(view('', 'all').sections[0].name).toBeNull()
    expect(view('', 'all').sections.map((section) => section.name)).toContain('A 股')
    // 加密工作区里没有整组只属于加密的组，次序照旧
    expect(view('', 'crypto').sections[0].name).toBeNull()
  })
})

describe('目录搜索', () => {
  it('命中名字，不分大小写；跨组命中时结果按组列', () => {
    expect(names('仓位')).toEqual([
      ['表格', ['仓位']],
      ['分析工具', ['仓位计算器']],
    ])
    expect(names('DOM')).toEqual([[null, ['市场深度']]])
  })

  it('命中别名：面板种类与工具编号（英文）', () => {
    expect(names('positions')).toEqual([['表格', ['仓位']]])
    expect(names('watchlist')[0]).toEqual(['面板', ['自选']])
    const tool = view('cn-market-breadth', 'cn').sections
    expect(tool.map((section) => section.name)).toEqual(['A 股'])
    expect(tool[0].items.map((item) => item.name)).toEqual(['市场宽度'])
  })

  it('命中组名留整组', () => {
    expect(names('表格')).toEqual([['表格', ['账户', '仓位', '订单']]])
  })

  it('搜索也作用在未实装上：只数命中的', () => {
    expect(view('smart').unbuilt.map((item) => item.name)).toEqual(['Smart Tape'])
    expect(view('smart').sections).toEqual([])
  })
})

describe('已开的面板', () => {
  it('按目录键取第一处：面板种类；放着内置工具的分析组件算那个工具的入口', () => {
    const open = openPanels([
      { id: 'p1', widgets: [panel('chart'), panel('positions')] },
      { id: 'p2', widgets: [panel('positions'), panel('analysis', { tool: 'cn-market-breadth' })] },
    ])
    expect(open.get('chart')).toEqual({ paneId: 'p1', index: 0 })
    expect(open.get('positions')).toEqual({ paneId: 'p1', index: 1 })
    expect(open.get('analysis:cn-market-breadth')).toEqual({ paneId: 'p2', index: 1 })
    expect(open.has('analysis')).toBe(false)
    expect(open.has('dom')).toBe(false)
  })

  it('看板、自带定义的分析组件不算哪个工具的入口', () => {
    expect(widgetCatalogKey(panel('analysis', { tool: 'x', board: '{}' }))).toBe('analysis')
    expect(widgetCatalogKey(panel('analysis', { tool: 'x', definition: '{}' }))).toBe('analysis')
    expect(widgetCatalogKey(panel('analysis', { tool: '' }))).toBe('analysis')
  })

  it('目录项的键跟开着的面板对得上', () => {
    const breadth = view('cn-market-breadth', 'cn').sections[0].items[0]
    expect(catalogKey(breadth)).toBe(widgetCatalogKey(panel('analysis', { tool: 'cn-market-breadth' })))
  })
})
