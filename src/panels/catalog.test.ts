// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BUILT_IN_TOOLS } from '../analysis/tools'
import {
  CATALOG,
  CATALOG_ITEMS,
  catalogFor,
  catalogItem,
  catalogOff,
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

  it('ATAS 15 + OpenMarket 12 都在，每个登记项的 kind 与工具不重复', () => {
    const count = (source: string) => CATALOG_ITEMS.filter((item) => item.source === source).length
    expect([count('ATAS X'), count('OpenMarket')]).toEqual([15, 12])
    // 我们自己的不写死总数：两个 PR 各加几个面板，单独都绿，合在一起就红
    expect(count('ATAS X') + count('OpenMarket') + count('KATANA')).toBe(CATALOG_ITEMS.length)
    expect(new Set(CATALOG_ITEMS.map((item) => `${item.kind}:${item.tool ?? ''}`)).size).toBe(CATALOG_ITEMS.length)
    expect(new Set(CATALOG_ITEMS.map((item) => item.kind)).size).toBe(51)
  })

  it('经济日历不在内置目录里（它由内置扩展包登记，经 withPackTools 并进来）；按 kind 找到的还是分析组件', () => {
    expect(CATALOG_ITEMS.some((item) => item.name === '经济日历' || item.tool === 'economic-calendar')).toBe(false)
    expect(CATALOG_ITEMS.some((item) => item.kind === 'economicCalendar')).toBe(false)
    expect(catalogItem('analysis')?.name).toBe('分析组件')
  })

  it('A 股内置工具在目录里的名字跟工具自己的名字一样（两边各有一份译文，改名要一起改）', () => {
    const title = new Map<string, string>(BUILT_IN_TOOLS.map((tool) => [tool.id, tool.name]))
    const listed = CATALOG_ITEMS.filter((item) => item.tool?.startsWith('cn-') && title.has(item.tool))
    expect(listed.length).toBeGreaterThan(50)
    expect(listed.filter((item) => item.name !== title.get(item.tool!)).map((item) => item.name)).toEqual([])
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

  it('内置工具列在目录里：每份一项，kind 是 analysis，带工具 id；还没接数据源的占位、稿件格、网页格与监控通知格（只在看板里）不列', () => {
    const tools = CATALOG_ITEMS.filter((item) => item.tool)
    expect(tools.map((item) => item.tool)).toEqual(
      BUILT_IN_TOOLS.filter((tool) => !tool.pending && !tool.brief && !tool.web && !tool.monitor).map(
        (tool) => tool.id,
      ),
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

  it('开发构建保留未实装的面板，订单簿内的视图不重复列出', () => {
    const dev = visibleCatalog(false, isBuilt)
    expect(items(dev)).toEqual(items(CATALOG).filter((item) => item.kind !== 'dom' && item.kind !== 'bookDelta'))
    for (const list of [dev, visibleCatalog(true, isBuilt)]) {
      const kinds = items(list).map((item) => item.kind)
      expect(kinds).toContain('orderBook')
      expect(kinds).not.toContain('bookDelta')
      expect(kinds).not.toContain('dom')
    }
    expect(isBuilt('dom') && isBuilt('bookDelta')).toBe(true)
    expect(items(dev).some((item) => !isBuilt(item.kind))).toBe(true)
  })

  it('分组只有一层：目录渲染成带小标题的平铺列表（#1832），组里不再套组', () => {
    const nested = (entries: readonly CatalogEntry[]): boolean =>
      entries.some((entry) => entry.type === 'group' && entry.entries.some((inner) => inner.type === 'group'))
    expect(nested(CATALOG)).toBe(false)
    expect(nested(catalogFor('cn'))).toBe(false)
  })

  // 添加组件的目录不再滤掉不适用的，置灰并写原因；单例已经有一份也置灰（#2348）。
  it('单例只有下单面板、账户与打板；图表、DOM 能多开，不设', () => {
    expect(CATALOG_ITEMS.filter((item) => item.singleton).map((item) => item.kind)).toEqual([
      'accounts',
      'orderTicket',
      'limitUpOrders',
    ])
    expect(catalogItem('chart')?.singleton).toBeUndefined()
    expect(catalogItem('dom')?.singleton).toBeUndefined()
  })

  it('catalogOff：市场不适用 → market；单例已有一份 → singleton；其余能选', () => {
    const cnOnly = CATALOG_ITEMS.find((item) => item.tool === 'cn-limit-ladder')!
    const liquidations = catalogItem('tradesLiquidations')!
    const ticket = catalogItem('orderTicket')!
    const chart = catalogItem('chart')!
    expect(catalogOff(cnOnly, 'crypto', false)).toBe('market')
    expect(catalogOff(cnOnly, 'cn', false)).toBeNull()
    expect(catalogOff(liquidations, 'cn', false)).toBe('market')
    expect(catalogOff(liquidations, 'all', false)).toBeNull()
    expect(catalogOff(ticket, 'crypto', true)).toBe('singleton')
    expect(catalogOff(ticket, 'crypto', false)).toBeNull()
    // 图表已经有了照样能再加；单例已有一份但市场不适用时，原因写市场（不适用的谈不上已添加）。
    expect(catalogOff(chart, 'crypto', true)).toBeNull()
    expect(catalogOff({ markets: ['cn'], singleton: true }, 'crypto', true)).toBe('market')
  })
})
