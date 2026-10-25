// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import { CATALOG, CATALOG_ITEMS, catalogFor, type CatalogEntry } from './catalog'

const names = (entries: readonly CatalogEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.type === 'item'
      ? [entry.item.name]
      : entry.type === 'group'
        ? [`${entry.name} ›`, ...names(entry.entries)]
        : ['—'],
  )

describe('新面板目录', () => {
  it('第一段逐字照抄 ATAS X 的目录与顺序', () => {
    const atas = CATALOG.slice(
      0,
      CATALOG.findIndex((entry) => entry.type === 'separator'),
    )
    expect(names(atas)).toEqual([
      '图表',
      '市场深度',
      '智能磁带',
      'Bid/Ask Tape',
      '所有价格',
      'Heatmap',
      '复制交易',
      '表格 ›',
      '账户',
      '仓位',
      '订单',
      '交易',
      '交易日志',
      '风险管理',
      '网页',
    ])
  })

  it('ATAS 15 + OpenMarket 14 + 我们 18 个入口，kind 不重复', () => {
    const count = (source: string) => CATALOG_ITEMS.filter((item) => item.source === source).length
    expect([count('ATAS X'), count('OpenMarket'), count('KATANA')]).toEqual([15, 14, 14])
    expect(new Set(CATALOG_ITEMS.map((item) => item.kind)).size).toBe(41)
  })

  it('A 股工作区隐藏强平类与加密专属入口', () => {
    const cn = names(catalogFor('cn'))
    expect(cn).not.toContain('成交与强平')
    expect(cn).not.toContain('Hyperliquid 视图')
    expect(cn).not.toContain('涨停梯队')
  })

  it('加密工作区隐藏 A 股分组，跨市场显示全部', () => {
    expect(names(catalogFor('crypto'))).not.toContain('A 股 ›')
    expect(names(catalogFor('crypto'))).toContain('成交与强平')
    expect(names(catalogFor('all'))).toEqual(names(CATALOG))
  })

  it('裁剪后不留空分组和多余分隔线', () => {
    for (const market of ['cn', 'crypto', 'us_futures', 'forex'] as const) {
      const entries = catalogFor(market)
      expect(entries[0].type).not.toBe('separator')
      expect(entries[entries.length - 1].type).not.toBe('separator')
      entries.forEach((entry, index) => {
        if (entry.type === 'separator') expect(entries[index + 1]?.type).not.toBe('separator')
      })
    }
  })

  it('内置工具列在目录里：每份一项，kind 是 analysis，带工具 id，市场取值合法', () => {
    const tools = CATALOG_ITEMS.filter((item) => item.tool)
    expect(tools.map((item) => item.tool)).toEqual(BUILT_IN_TOOLS.map((tool) => tool.id))
    for (const item of tools) expect(item.kind).toBe('analysis')
    for (const tool of BUILT_IN_TOOLS)
      for (const market of tool.markets ?? [])
        expect(['all', 'cn', 'crypto', 'us_futures', 'etf', 'forex', 'commodity', 'global']).toContain(market)
  })
})
