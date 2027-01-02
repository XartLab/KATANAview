// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createPluginHost } from '../../plugins/host'
import { CATALOG_ITEMS, visibleCatalog, type CatalogEntry } from '../catalog'
import { PANELS } from '../kit/points'
import { panelName, specFor } from '../registry'
import { DEFAULT_PROFILE } from './profile'

// 基线：重构前（origin/main b984dc9a，registry.ts 里 40 行静态 import 的 BUILT 数组）在 zh-CN 下数出来的
// 「目录里已实装的面板种类 → 名字」，按目录次序。重构只搬登记，这张表一项都不许变。
const BASELINE: readonly (readonly [string, string])[] = [
  ['chart', '图表'],
  ['dom', '市场深度'],
  ['smartTape', 'Smart Tape'],
  ['bidAskTape', 'Bid/Ask Tape'],
  ['allPrices', 'All Prices'],
  ['heatmap', '热力图'],
  ['accounts', '账户'],
  ['positions', '仓位'],
  ['orders', '订单'],
  ['trades', '交易'],
  ['journal', '交易日志'],
  ['riskManager', '风险管理'],
  ['web', '外部小组件'],
  ['logs', '日志'],
  ['help', '帮助'],
  ['watchlist', '自选'],
  ['symbolDetails', '品种详情'],
  ['tickerTape', '跑马灯'],
  ['multiMinute', '多股分时'],
  ['extensionWidget', '扩展部件'],
  ['objects', '对象树'],
  ['news', '新闻'],
  ['editor', '脚本编辑器'],
  ['orderTicket', '下单面板'],
  ['limitUpOrders', '打板'],
  ['alerts', '提醒'],
  ['orderBook', '订单簿'],
  ['bookDelta', '订单簿 Delta'],
  ['tradesLiquidations', '成交与强平'],
  ['volumeStats', '成交量统计'],
  ['liquidityStats', '流动性统计'],
  ['marketStats', '市场统计'],
  ['depthChart', '深度曲线'],
  ['analysis', '分析组件'],
  ['rebalanceDesk', '再平衡台'],
  ['screener', '筛选器'],
  ['paramMap', '参数地图'],
  ['scriptScreener', '脚本扫描'],
  ['backtest', '图表脚本回测'],
  ['replayTrading', '回放交易'],
  ['today', '今天怎么样'],
  ['riskBoard', '风险看板'],
  ['runCenter', '运行中心'],
  ['cnWatchRules', 'A 股异动规则'],
  ['whiteboard', '研究白板'],
  ['inbox', '收件箱'],
  ['dataStatus', '数据'],
  ['aliceSession', '会话'],
]

// 「五」里有面板的内置包与它们的面板清单，合计数以逐项核对过的目录为准。
const PACK_PANELS: Readonly<Record<string, readonly string[]>> = {
  workbench: ['logs', 'help', 'dataStatus'],
  widgets: ['extensionWidget', 'web'],
  'core-chart': ['chart', 'objects'],
  'market-watch': ['watchlist', 'symbolDetails', 'tickerTape', 'multiMinute', 'screener', 'news'],
  orderflow: [
    'dom',
    'smartTape',
    'bidAskTape',
    'allPrices',
    'heatmap',
    'orderBook',
    'bookDelta',
    'tradesLiquidations',
    'volumeStats',
    'liquidityStats',
    'marketStats',
    'depthChart',
  ],
  'core-trading': [
    'orderTicket',
    'limitUpOrders',
    'accounts',
    'positions',
    'orders',
    'trades',
    'journal',
    'riskManager',
    'riskBoard',
    'rebalanceDesk',
    'replayTrading',
    'today',
  ],
  alerts: ['alerts', 'inbox'],
  analysis: ['analysis', 'whiteboard'],
  scripting: ['backtest', 'paramMap', 'scriptScreener'],
  pine: ['editor'],
  agent: ['aliceSession'],
  automation: ['runCenter', 'cnWatchRules'],
}

const activated = () => {
  const host = createPluginHost()
  host.activateAll(DEFAULT_PROFILE)
  return host
}

const listed = (entries: readonly CatalogEntry[]): string[] =>
  entries.flatMap((e) => (e.type === 'item' ? [e.item.kind] : e.type === 'group' ? listed(e.entries) : []))

describe('内置包登记面板', () => {
  it('激活全部内置包后，登记的面板种类与名字跟重构前逐项相同', () => {
    const host = activated()
    const registered = new Set(host.items(PANELS).map((r) => r.id))
    const kinds = [...new Set(CATALOG_ITEMS.map((item) => item.kind))].filter((kind) => registered.has(kind))
    expect(kinds.map((kind) => [kind, panelName(kind)])).toEqual(BASELINE)
    // 目录里没有的 kind 也不许登记
    expect([...registered].sort()).toEqual(BASELINE.map(([kind]) => kind).sort())
    expect(registered.size).toBe(BASELINE.length)
  })

  it('每个面板的 spec.kind 就是它在宿主里的项 id，且与 registry 取到的是同一个对象', () => {
    for (const row of activated().items(PANELS)) {
      expect(row.value.kind).toBe(row.id)
      expect(specFor(row.id)).toBe(row.value)
    }
  })

  it('每个面板恰好属于一个包，包的面板与 0056「五」的表一致', () => {
    const host = activated()
    const byPack = new Map<string, string[]>()
    for (const row of host.items(PANELS)) byPack.set(row.pack, [...(byPack.get(row.pack) ?? []), row.id])
    expect(Object.fromEntries([...byPack].map(([pack, kinds]) => [pack, [...kinds].sort()]))).toEqual(
      Object.fromEntries(Object.entries(PACK_PANELS).map(([pack, kinds]) => [pack, [...kinds].sort()])),
    )
    const all = Object.values(PACK_PANELS).flat()
    expect(all).toHaveLength(BASELINE.length)
    expect(new Set(all).size).toBe(BASELINE.length)
  })

  it('DEFAULT_PROFILE：包 id 不重复、都是内置，次序固定', () => {
    expect(DEFAULT_PROFILE.map((p) => p.id)).toEqual([
      'workbench',
      'widgets',
      'core-chart',
      'market-watch',
      'core-trading',
      'orderflow',
      'alerts',
      'analysis',
      'scripting',
      'pine',
      'agent',
      'automation',
    ])
    expect(DEFAULT_PROFILE.every((p) => p.builtin)).toBe(true)
    // orderflow 写了 after core-trading，次序里它在后面
    expect(
      activated()
        .packs()
        .map((p) => p.id),
    ).toEqual(DEFAULT_PROFILE.map((p) => p.id))
  })

  it('dump 每一行都写着来自哪个包', () => {
    const rows = activated().dump()
    expect(rows).toHaveLength(BASELINE.length)
    for (const row of rows) expect(row.layers).toEqual([`pack:${row.pack}`])
  })
})

describe('停用内置包', () => {
  it('停用 alerts：它的两个面板从登记表与（正式构建的）面板目录里消失，别的不受影响；再激活又回来', () => {
    const host = activated()
    const isBuilt = (kind: string) => host.get(PANELS, kind) !== undefined
    const menu = () => listed(visibleCatalog(true, isBuilt))
    const before = menu()
    expect(before).toEqual(expect.arrayContaining(['alerts', 'inbox']))

    host.deactivate('alerts')
    expect(host.get(PANELS, 'alerts')).toBeUndefined()
    expect(host.get(PANELS, 'inbox')).toBeUndefined()
    expect(host.items(PANELS)).toHaveLength(BASELINE.length - PACK_PANELS.alerts!.length)
    expect(host.packs().map((p) => p.id)).not.toContain('alerts')
    expect(menu()).toEqual(before.filter((kind) => kind !== 'alerts' && kind !== 'inbox'))
    expect(host.get(PANELS, 'chart')).toBeDefined()

    const alerts = DEFAULT_PROFILE.find((p) => p.id === 'alerts')!
    host.activate(alerts)
    expect(host.items(PANELS)).toHaveLength(BASELINE.length)
    expect(menu().slice().sort()).toEqual(before.slice().sort())
  })
})
