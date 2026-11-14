// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import {
  CATALOG,
  CATALOG_ITEMS,
  catalogFor,
  catalogItem,
  visibleCatalog,
  type CatalogEntry,
  type CatalogItem,
} from './catalog'
import { isBuilt } from './registry'

const names = (entries: readonly CatalogEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.type === 'item'
      ? [entry.item.name]
      : entry.type === 'group'
        ? [`${entry.name} ›`, ...names(entry.entries)]
        : ['—'],
  )

const items = (entries: readonly CatalogEntry[]): CatalogItem[] =>
  entries.flatMap((entry) =>
    entry.type === 'item' ? [entry.item] : entry.type === 'group' ? items(entry.entries) : [],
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
      'Smart Tape',
      'Bid/Ask Tape',
      'All Prices',
      '热力图',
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

  it('ATAS 15 + OpenMarket 12 + 我们 21 个入口，kind 不重复', () => {
    const count = (source: string) => CATALOG_ITEMS.filter((item) => item.source === source).length
    expect([count('ATAS X'), count('OpenMarket'), count('KATANA')]).toEqual([15, 12, 21])
    // 内置分析工具的入口（经济日历）跟分析组件同一个 kind，靠 tool 区分。
    expect(new Set(CATALOG_ITEMS.map((item) => `${item.kind}:${item.tool ?? ''}`)).size).toBe(48)
    expect(new Set(CATALOG_ITEMS.map((item) => item.kind)).size).toBe(42)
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
    // A 股的内置工具（#448）在 A 股工作区里有。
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

  it('内置工具列在目录里：每份一项，kind 是 analysis，带工具 id；还没接数据源的占位不列', () => {
    const tools = CATALOG_ITEMS.filter((item) => item.tool)
    expect(tools.map((item) => item.tool)).toEqual(
      BUILT_IN_TOOLS.filter((tool) => !tool.pending).map((tool) => tool.id),
    )
    for (const item of tools) expect(item.kind).toBe('analysis')
  })

  it('正式构建只列已实装的面板，裁剪后不留空分组和多余分隔线（#722）', () => {
    const prod = visibleCatalog(true, isBuilt)
    expect(items(prod).length).toBeGreaterThan(0)
    for (const item of items(prod)) expect(isBuilt(item.kind), item.kind).toBe(true)
    expect(prod[0].type).not.toBe('separator')
    expect(prod[prod.length - 1].type).not.toBe('separator')
    const emptyGroups = (entries: readonly CatalogEntry[]): string[] =>
      entries.flatMap((entry) =>
        entry.type === 'group' ? (entry.entries.length ? emptyGroups(entry.entries) : [entry.name]) : [],
      )
    expect(emptyGroups(prod)).toEqual([])
  })

  it('开发构建照旧全列，含未实装的面板（菜单里标「未实装」）', () => {
    const dev = visibleCatalog(false, isBuilt)
    expect(names(dev)).toEqual(names(CATALOG))
    expect(items(dev).some((item) => !isBuilt(item.kind))).toBe(true)
  })

  it('分组只有一层：目录渲染成带小标题的平铺列表（#1832），组里不再套组', () => {
    const nested = (entries: readonly CatalogEntry[]): boolean =>
      entries.some((entry) => entry.type === 'group' && entry.entries.some((inner) => inner.type === 'group'))
    expect(nested(CATALOG)).toBe(false)
    expect(nested(catalogFor('cn'))).toBe(false)
  })
})
