// SPDX-License-Identifier: AGPL-3.0-only
// 「+ → 新面板」目录。纯数据：菜单、替换面板、空格子选择、Agent describe 都读这一份。
// 第一段逐字照抄 ATAS X 的新面板目录（顺序与名称不改）；分隔线以下是 OpenMarket 独有功能
// （按它自己 Panels ▾ 的 工具 / 面板 / 终端 分组）和我们自己的功能。分隔线以下挂在哪一级仍待用户裁定。
// 分析组件的内置工具也列在这里（#445，决策记录 0030 第 2 条）：选中就加一个设好工具的分析组件。工具项的 kind 是 'analysis'，
// 靠 tool（工具 id）和面板种类那一项区分；它不能固定到顶栏（固定记的是面板种类，会和「分析组件」那一项撞在一起）。

import { BUILT_IN_TOOLS, type BuiltInTool } from '../analysis/tools'

export type MarketScope = 'all' | 'cn' | 'crypto' | 'us_futures' | 'etf' | 'forex' | 'commodity' | 'global'

export const MARKET_SCOPES: readonly { id: MarketScope; name: string }[] = [
  { id: 'all', name: '跨市场' },
  { id: 'cn', name: 'A 股' },
  { id: 'crypto', name: '加密' },
  { id: 'us_futures', name: '美国期货' },
  { id: 'etf', name: 'ETF' },
  { id: 'forex', name: '外汇' },
  { id: 'commodity', name: '商品' },
  { id: 'global', name: '全球' },
]

export type CatalogSource = 'ATAS X' | 'OpenMarket' | 'KATANA'

export type CatalogItem = {
  kind: string
  name: string
  source: CatalogSource
  /** 参照对象，未实装卡上原样展示。 */
  reference: string
  /** 只在这些市场的工作区出现；省略表示所有市场。跨市场（all）工作区总是显示全部。 */
  markets?: readonly MarketScope[]
  /** 内置分析工具的 id：选中这一项时加一个 kind 面板，并把它的 tool 设置设成这个 id。 */
  tool?: string
}

export type CatalogEntry =
  | { type: 'item'; item: CatalogItem }
  | { type: 'group'; name: string; entries: CatalogEntry[] }
  | { type: 'separator' }

const item = (
  kind: string,
  name: string,
  source: CatalogSource,
  reference: string,
  markets?: MarketScope[],
): CatalogEntry => ({ type: 'item', item: { kind, name, source, reference, ...(markets ? { markets } : {}) } })
const group = (name: string, entries: CatalogEntry[]): CatalogEntry => ({ type: 'group', name, entries })
const separator: CatalogEntry = { type: 'separator' }

const toolItem = (tool: BuiltInTool): CatalogEntry => ({
  type: 'item',
  item: {
    kind: 'analysis',
    name: tool.name,
    source: 'KATANA',
    reference: `KATANA 分析工具 · ${tool.description}`,
    tool: tool.id,
    ...(tool.markets ? { markets: tool.markets as readonly MarketScope[] } : {}),
  },
})

/** 一组内置工具在目录里的分组：这一组没有工具时不出现（「A 股」的六个工具由 #448 加进来）。 */
export const toolCatalogGroup = (name: string, tools: readonly BuiltInTool[] = BUILT_IN_TOOLS): CatalogEntry[] => {
  const inGroup = tools.filter((tool) => tool.group === name)
  return inGroup.length ? [group(name, inGroup.map(toolItem))] : []
}

const atas = (kind: string, name: string) => item(kind, name, 'ATAS X', `ATAS X New widget › ${name}`)
// ATAS 把它放在菜单 › 帮助里；我们没有浮动窗口，做成普通面板，目录里挂在「工具」组，菜单 › 帮助 › 日志 也打开它（#235）。
const atasHelp = (kind: string, name: string, reference: string) => item(kind, name, 'ATAS X', reference)
const om = (kind: string, name: string, reference: string, markets?: MarketScope[]) =>
  item(kind, name, 'OpenMarket', reference, markets)
const ours = (kind: string, name: string, reference: string, markets?: MarketScope[]) =>
  item(kind, name, 'KATANA', reference, markets)

export const CATALOG: readonly CatalogEntry[] = [
  atas('chart', '图表'),
  atas('dom', '市场深度'),
  atas('smartTape', '智能磁带'),
  atas('bidAskTape', 'Bid/Ask Tape'),
  atas('allPrices', '所有价格'),
  atas('heatmap', 'Heatmap'),
  atas('copyTrading', '复制交易'),
  group('表格', [
    atas('accounts', '账户'),
    atas('positions', '仓位'),
    atas('orders', '订单'),
    atas('trades', '交易'),
    atas('journal', '交易日志'),
    atas('riskManager', '风险管理'),
  ]),
  atas('web', '网页'),
  separator,
  group('工具', [
    om('hyperliquid', 'Hyperliquid 视图', 'OpenMarket Panels › Tools › Hyperliquid View', ['crypto']),
    om('calls', '喊单', 'OpenMarket Panels › Tools › Calls'),
    om('goLive', '直播', 'OpenMarket Panels › Tools › Go live'),
    atasHelp('logs', '日志', 'ATAS X Menu › Help › Logs'),
  ]),
  group('面板', [
    om('watchlist', '自选', 'OpenMarket Panels › Watchlist'),
    om('objects', '对象树', 'OpenMarket Panels › Objects'),
    om('news', '新闻', 'OpenMarket Panels › News'),
    om('editor', '脚本编辑器', 'OpenMarket Panels › Editor'),
  ]),
  group('终端', [
    om('orderTicket', '下单面板', 'OpenMarket Trade 面板'),
    om('alerts', '告警', 'OpenMarket Terminal › Alerts'),
    om('bookDelta', '订单簿 Delta', 'OpenMarket Orderbook › Delta'),
    om('tradesLiquidations', '成交与强平', 'OpenMarket Trade & Liquidations', ['crypto']),
    om('volumeStats', '成交量统计', 'OpenMarket Volume Stats'),
    om('liquidityStats', '流动性统计', 'OpenMarket Liquidity Stats'),
    om('marketStats', '市场统计', 'OpenMarket Market Stats'),
  ]),
  separator,
  ...toolCatalogGroup('A 股'),
  ...toolCatalogGroup('分析工具'),
  group('组合', [ours('rebalanceDesk', '再平衡台', 'KATANAview RebalanceDesk 卡（目标组合 vs 当前组合）')]),
  group('研究', [
    ours('analysis', '分析组件', 'KATANA 研究 · A2UI（决策记录 0011）'),
    ours('screener', '选股', 'KATANA 研究'),
    ours('fundamentals', '基本面', 'KATANA 研究'),
    ours('economicCalendar', '经济日历', 'KATANA 研究 · ATAS Economic Calendar'),
  ]),
  group('量化', [
    ours('backtest', '回测', 'KATANA 量化 · OpenMarket Strategy Tester'),
    ours('replayTrading', '回放交易', 'KATANA 量化 · TradingView Replay Trading'),
    ours('riskBoard', '风险看板', 'KATANA 量化 · 设计卡 RiskBoard'),
    ours('factorResearch', '因子研究', 'KATANA 量化'),
    ours('runCenter', '运行中心', 'KATANA 量化'),
  ]),
  group('OpenAlice', [
    ours('aliceSession', '会话', 'OpenAlice'),
    ours('decisionQueue', '决策队列', 'OpenAlice · 人工接受后才生效'),
  ]),
]

const flatten = (entries: readonly CatalogEntry[]): CatalogItem[] =>
  entries.flatMap((entry) =>
    entry.type === 'item' ? [entry.item] : entry.type === 'group' ? flatten(entry.entries) : [],
  )

export const CATALOG_ITEMS: readonly CatalogItem[] = flatten(CATALOG)
/** 面板种类 → 它的目录项；工具项不算（它们的 kind 是 'analysis'，和「分析组件」那一项同名）。 */
const BY_KIND = new Map(CATALOG_ITEMS.filter((entry) => !entry.tool).map((entry) => [entry.kind, entry]))

export type PanelKind = string

export function catalogItem(kind: PanelKind): CatalogItem | undefined {
  return BY_KIND.get(kind)
}

export function isPanelKind(kind: unknown): kind is PanelKind {
  return typeof kind === 'string' && BY_KIND.has(kind)
}

export function availableIn(entry: CatalogItem, market: MarketScope): boolean {
  return market === 'all' || !entry.markets || entry.markets.includes(market)
}

/** 按工作区市场裁掉不适用的入口；空分组与多余分隔线一并去掉。 */
export function catalogFor(market: MarketScope, entries: readonly CatalogEntry[] = CATALOG): CatalogEntry[] {
  const kept: CatalogEntry[] = []
  for (const entry of entries) {
    if (entry.type === 'item') {
      if (availableIn(entry.item, market)) kept.push(entry)
    } else if (entry.type === 'group') {
      const children = catalogFor(market, entry.entries)
      if (children.length) kept.push({ ...entry, entries: children })
    } else if (kept.length && kept[kept.length - 1].type !== 'separator') kept.push(entry)
  }
  while (kept.length && kept[kept.length - 1].type === 'separator') kept.pop()
  return kept
}
