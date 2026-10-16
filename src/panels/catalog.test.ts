import { describe, expect, it } from 'vite-plus/test'
import { CATALOG, CATALOG_ITEMS, PANEL_GROUPS, availableIn, catalogFor } from './catalog'

describe('面板目录', () => {
  it('ATAS 15 + OpenMarket 14 + 我们 21 个入口，kind 不重复', () => {
    const count = (source: string) => CATALOG_ITEMS.filter((item) => item.source === source).length
    expect([count('ATAS X'), count('OpenMarket'), count('KATANA')]).toEqual([15, 14, 21])
    expect(new Set(CATALOG_ITEMS.map((item) => item.kind)).size).toBe(50)
  })

  it('每一项都归一个已知的用途分组；分组都有入口', () => {
    for (const item of CATALOG) expect(PANEL_GROUPS, item.kind).toContain(item.group)
    for (const group of PANEL_GROUPS)
      expect(
        CATALOG.some((item) => item.group === group),
        group,
      ).toBe(true)
  })

  it('名称统一中文：除专有名词外不带英文字母（#352 P0-4）', () => {
    const properNouns = ['订单簿 Delta', 'Hyperliquid 视图']
    for (const item of CATALOG)
      if (!properNouns.includes(item.name)) expect(item.name, item.kind).not.toMatch(/[A-Za-z]/)
  })

  it('ATAS X 的 Bid/Ask Tape 与 Heatmap 改了中文名，参照里还写它的原名', () => {
    const byKind = (kind: string) => CATALOG.find((item) => item.kind === kind)!
    expect([byKind('bidAskTape').name, byKind('bidAskTape').reference]).toEqual([
      '买卖价成交带',
      'ATAS X New widget › Bid/Ask Tape',
    ])
    expect([byKind('heatmap').name, byKind('heatmap').reference]).toEqual(['热力图', 'ATAS X New widget › Heatmap'])
  })

  it('A 股工作区隐藏强平类与加密专属入口', () => {
    const names = catalogFor('cn').map((item) => item.name)
    expect(names).not.toContain('成交与强平')
    expect(names).not.toContain('Hyperliquid 视图')
    expect(names).toContain('涨停梯队')
  })

  it('加密工作区隐藏 A 股入口，跨市场显示全部', () => {
    const names = catalogFor('crypto').map((item) => item.name)
    expect(names).not.toContain('涨停梯队')
    expect(names).toContain('成交与强平')
    expect(catalogFor('all')).toEqual([...CATALOG])
    expect(CATALOG.filter((item) => !availableIn(item, 'crypto')).every((item) => item.group === 'A 股')).toBe(true)
  })
})
