// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CATALOG, CATALOG_ITEMS, catalogFor, catalogItem, type CatalogEntry } from './catalog'

const names = (entries: readonly CatalogEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.type === 'item'
      ? [entry.item.name]
      : entry.type === 'group'
        ? [`${entry.name} ›`, ...names(entry.entries)]
        : ['—'],
  )

describe('新面板目录', () => {
  // 「网页」那一格做成了外部小组件（#727，决策记录 0040），名字随之改；顺序不变。
  it('第一段照抄 ATAS X 的目录与顺序', () => {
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
      '外部小组件',
    ])
  })

  it('ATAS 15 + OpenMarket 12 + 我们 20 个入口，kind 不重复', () => {
    const count = (source: string) => CATALOG_ITEMS.filter((item) => item.source === source).length
    expect([count('ATAS X'), count('OpenMarket'), count('KATANA')]).toEqual([15, 12, 20])
    // 内置分析工具的入口（经济日历）跟分析组件同一个 kind，靠 tool 区分。
    expect(new Set(CATALOG_ITEMS.map((item) => `${item.kind}:${item.tool ?? ''}`)).size).toBe(47)
    expect(new Set(CATALOG_ITEMS.map((item) => item.kind)).size).toBe(46)
  })

  it('经济日历是分析组件加内置工具的入口，不是一种面板；按 kind 找到的还是分析组件', () => {
    const entry = CATALOG_ITEMS.find((item) => item.name === '经济日历')
    expect(entry).toMatchObject({ kind: 'analysis', tool: 'economic-calendar' })
    expect(CATALOG_ITEMS.some((item) => item.kind === 'economicCalendar')).toBe(false)
    expect(catalogItem('analysis')?.name).toBe('分析组件')
  })

  it('A 股工作区隐藏强平类与加密专属入口', () => {
    const cn = names(catalogFor('cn'))
    expect(cn).not.toContain('成交与强平')
    expect(cn).not.toContain('Hyperliquid 视图')
    expect(cn).toContain('涨停梯队')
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
})
