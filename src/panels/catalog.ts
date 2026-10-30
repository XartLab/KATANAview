// SPDX-License-Identifier: AGPL-3.0-only
// 「+ → 新面板」目录。纯数据：菜单、替换面板、空格子选择、Agent describe 都读这一份。
// 第一段照抄 ATAS X 的新面板目录（顺序不改；名称只有「网页」一格改叫外部小组件，#727）；分隔线以下是 OpenMarket 独有功能
// （按它自己 Panels ▾ 的 工具 / 面板 / 终端 分组）和我们自己的功能。分隔线以下挂在哪一级仍待用户裁定。
// 分析组件的内置工具也列在这里（#445，决策记录 0030 第 2 条）：选中就加一个设好工具的分析组件。工具项的 kind 是 'analysis'，
// 靠 tool（工具 id）和面板种类那一项区分；它不能固定到顶栏（固定记的是面板种类，会和「分析组件」那一项撞在一起）。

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
  /**
   * 内置分析工具的编号（analysis/tools.ts）：给了就不是一种面板，是「分析组件 + 这个工具」的快捷入口（决策记录 0030 第 2 条），
   * kind 写 analysis；选中它加一个分析组件、设好这个工具。不能固定到工具栏（工具栏按面板种类存）。
   */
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

const atas = (kind: string, name: string) => item(kind, name, 'ATAS X', `ATAS X New widget › ${name}`)
// ATAS 把它放在菜单 › 帮助里；我们没有浮动窗口，做成普通面板，目录里挂在「工具」组，菜单 › 帮助 › 日志 也打开它（#235）。
const atasHelp = (kind: string, name: string, reference: string) => item(kind, name, 'ATAS X', reference)
const om = (kind: string, name: string, reference: string, markets?: MarketScope[]) =>
  item(kind, name, 'OpenMarket', reference, markets)
const ours = (kind: string, name: string, reference: string, markets?: MarketScope[]) =>
  item(kind, name, 'KATANA', reference, markets)
const tool = (name: string, toolId: string, reference: string): CatalogEntry => ({
  type: 'item',
  item: { kind: 'analysis', name, source: 'KATANA', reference, tool: toolId },
})

export const CATALOG: readonly CatalogEntry[] = [
  atas('chart', '图表'),
  atas('dom', '市场深度'),
  atas('smartTape', 'Smart Tape'),
  atas('bidAskTape', 'Bid/Ask Tape'),
  atas('allPrices', 'All Prices'),
  atas('heatmap', '热力图'),
  atas('copyTrading', '复制交易'),
  group('表格', [
    atas('accounts', '账户'),
    atas('positions', '仓位'),
    atas('orders', '订单'),
    atas('trades', '交易'),
    atas('journal', '交易日志'),
    atas('riskManager', '风险管理'),
  ]),
  // ATAS 的「网页」那一格做成外部小组件（#727，决策记录 0040）：嵌 TradingView 的官方小组件，只做参考。
  atasHelp('web', '外部小组件', 'ATAS X New widget › 网页 · TradingView 小组件'),
  separator,
  group('工具', [
    om('hyperliquid', 'Hyperliquid 视图', 'OpenMarket Panels › Tools › Hyperliquid View', ['crypto']),
    atasHelp('logs', '日志', 'ATAS X Menu › Help › Logs'),
    ours('help', '帮助', 'KATANA · 随应用打包的用户文档（ATAS X Menu › Help › Help center 的应用内版）'),
  ]),
  group('面板', [
    om('watchlist', '自选', 'OpenMarket Panels › Watchlist'),
    ours('tickerTape', '跑马灯', 'KATANA · TradingView Ticker Tape 小组件'),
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
  // 内置分析工具直接列在目录里（#445）；A 股的六个占位种类删了，六个工具由 #448 加进来（那时再开「A 股」一组）。
  group('分析工具', [
    tool('收益与波动', 'returns-volatility', 'KATANA 内置分析工具 · 联动品种的最新价、涨跌、波动、最大回撤'),
    tool('自选的波动与回撤', 'watchlist-risk', 'KATANA 内置分析工具 · 自选列表里每个品种的涨跌、波动、最大回撤'),
    tool('强弱象限', 'watchlist-scatter', 'KATANA 内置分析工具 · 自选列表里每个品种的区间涨跌对每根波动'),
    tool('收益分布：当前在哪', 'return-histogram', 'KATANA 内置分析工具 · 联动品种每根收益的分布'),
    tool('仓位计算器', 'position-calculator', 'KATANA 内置分析工具 · 按权益、风险比例、入场价和止损价算仓位'),
  ]),
  group('组合', [ours('rebalanceDesk', '再平衡台', 'KATANAview RebalanceDesk 卡（目标组合 vs 当前组合）')]),
  group('研究', [
    ours('analysis', '分析组件', 'KATANA 研究 · A2UI（决策记录 0011）'),
    ours('screener', '筛选器', 'KATANA 研究 · TradingView 加密筛选器'),
    ours('fundamentals', '基本面', 'KATANA 研究'),
    tool('经济日历', 'economic-calendar', 'KATANA 研究 · 内置分析工具（ATAS Economic Calendar、TradingView 经济日历）'),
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
    ours('aliceReports', 'Agent 报告', 'OpenAlice · 收件箱（#662）'),
    ours('decisionQueue', '决策队列', 'OpenAlice · 人工接受后才生效'),
  ]),
]

const flatten = (entries: readonly CatalogEntry[]): CatalogItem[] =>
  entries.flatMap((entry) =>
    entry.type === 'item' ? [entry.item] : entry.type === 'group' ? flatten(entry.entries) : [],
  )

export const CATALOG_ITEMS: readonly CatalogItem[] = flatten(CATALOG)
// 工具入口跟「分析组件」同一个 kind，按 kind 找时认面板那一项。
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

/** 留下 keep 认的条目；空分组与多余分隔线一并去掉。 */
function pruneCatalog(entries: readonly CatalogEntry[], keep: (item: CatalogItem) => boolean): CatalogEntry[] {
  const kept: CatalogEntry[] = []
  for (const entry of entries) {
    if (entry.type === 'item') {
      if (keep(entry.item)) kept.push(entry)
    } else if (entry.type === 'group') {
      const children = pruneCatalog(entry.entries, keep)
      if (children.length) kept.push({ ...entry, entries: children })
    } else if (kept.length && kept[kept.length - 1].type !== 'separator') kept.push(entry)
  }
  while (kept.length && kept[kept.length - 1].type === 'separator') kept.pop()
  return kept
}

/** 按工作区市场裁掉不适用的入口；空分组与多余分隔线一并去掉。 */
export function catalogFor(market: MarketScope, entries: readonly CatalogEntry[] = CATALOG): CatalogEntry[] {
  return pruneCatalog(entries, (item) => availableIn(item, market))
}

/**
 * 菜单里列哪些面板（#722，产品稿「路线」：点了没反应的入口先藏起来）：正式构建只列已实装的；开发构建全列，未实装的由菜单标「未实装」。
 * isBuilt 由调用方给（registry 的 isBuilt）：目录是纯数据，不反过来引用面板实现。工作区存档里的未实装面板不受影响，照旧显示未实装卡。
 */
export function visibleCatalog(
  isProd: boolean,
  isBuilt: (kind: PanelKind) => boolean,
  entries: readonly CatalogEntry[] = CATALOG,
): CatalogEntry[] {
  return isProd ? pruneCatalog(entries, (item) => isBuilt(item.kind)) : [...entries]
}
