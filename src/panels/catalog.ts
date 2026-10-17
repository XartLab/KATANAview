// 面板目录。纯数据：「新面板」菜单、空格子选择、右键替换、Agent describe 都读这一份。
// 目录里每一项属于一个用途分组（PANEL_GROUPS）。菜单照 OpenMarket 的「面板」菜单按用途分组（工具 / 列表 / 订单流 / 统计……，
// 2026-10-17 在用户浏览器里实测，截图见 #352），不再按来源（ATAS X / OpenMarket / 我们）分级；来源只留在 source 与 reference 里，
// 未实装卡写「参照」用。名称统一中文，专有名词（Delta、Hyperliquid、OpenAlice）除外。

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

/** 菜单里分组的先后顺序：工具、列表、订单流、交易、统计、研究是通用的，量化、OpenAlice、A 股在后（A 股只在 A 股与跨市场工作区出现）。 */
export const PANEL_GROUPS = [
  '工具',
  '列表',
  '订单流',
  '交易',
  '组合与风险',
  '统计',
  '研究',
  '量化',
  'OpenAlice',
  'A 股',
] as const
export type PanelGroup = (typeof PANEL_GROUPS)[number]

export type CatalogSource = 'ATAS X' | 'OpenMarket' | 'KATANA'

export type CatalogItem = {
  kind: string
  name: string
  group: PanelGroup
  source: CatalogSource
  /** 参照对象，未实装卡上原样展示。 */
  reference: string
  /** 只在这些市场的工作区出现；省略表示所有市场。跨市场（all）工作区总是显示全部。 */
  markets?: readonly MarketScope[]
}

const item = (
  kind: string,
  name: string,
  group: PanelGroup,
  source: CatalogSource,
  reference: string,
  markets?: MarketScope[],
): CatalogItem => ({ kind, name, group, source, reference, ...(markets ? { markets } : {}) })

// ATAS 的原名在「ATAS X New widget」里是英文（Bid/Ask Tape、Heatmap），这里统一成中文。
const atas = (kind: string, name: string, group: PanelGroup, original = name) =>
  item(kind, name, group, 'ATAS X', `ATAS X New widget › ${original}`)
// ATAS 把它放在菜单 › 帮助里；我们没有浮动窗口，做成普通面板，菜单 › 帮助 › 日志 也打开它（#235）。
const atasHelp = (kind: string, name: string, group: PanelGroup, reference: string) =>
  item(kind, name, group, 'ATAS X', reference)
const om = (kind: string, name: string, group: PanelGroup, reference: string, markets?: MarketScope[]) =>
  item(kind, name, group, 'OpenMarket', reference, markets)
const ours = (kind: string, name: string, group: PanelGroup, reference: string, markets?: MarketScope[]) =>
  item(kind, name, group, 'KATANA', reference, markets)

/** 菜单里同组的先后就是这里的先后；分组的先后看 PANEL_GROUPS。 */
export const CATALOG: readonly CatalogItem[] = [
  // 工具
  atas('chart', '图表', '工具'),
  atas('heatmap', '热力图', '工具', 'Heatmap'),
  atasHelp('logs', '日志', '工具', 'ATAS X Menu › Help › Logs'),
  om('objects', '对象树', '工具', 'OpenMarket Panels › Objects'),
  om('editor', '脚本编辑器', '工具', 'OpenMarket Panels › Editor'),
  atas('web', '网页', '工具'),
  om('hyperliquid', 'Hyperliquid 视图', '工具', 'OpenMarket Panels › Tools › Hyperliquid View', ['crypto']),
  om('goLive', '直播', '工具', 'OpenMarket Panels › Tools › Go live'),
  // 列表
  om('watchlist', '自选', '列表', 'OpenMarket Panels › Watchlist'),
  om('alerts', '告警', '列表', 'OpenMarket Terminal › Alerts'),
  ours('screener', '选股', '列表', 'KATANA 研究'),
  // 订单流
  atas('dom', '市场深度', '订单流'),
  atas('smartTape', '智能磁带', '订单流'),
  atas('bidAskTape', '买卖价成交带', '订单流', 'Bid/Ask Tape'),
  atas('allPrices', '所有价格', '订单流'),
  om('bookDelta', '订单簿 Delta', '订单流', 'OpenMarket Orderbook › Delta'),
  om('tradesLiquidations', '成交与强平', '订单流', 'OpenMarket Trade & Liquidations', ['crypto']),
  // 交易
  om('orderTicket', '下单面板', '交易', 'OpenMarket Trade 面板'),
  ours('replayTrading', '回放交易', '交易', 'KATANA 量化 · TradingView Replay Trading'),
  atas('accounts', '账户', '交易'),
  atas('positions', '仓位', '交易'),
  atas('orders', '订单', '交易'),
  atas('trades', '交易', '交易'),
  atas('journal', '交易日志', '交易'),
  atas('riskManager', '风险管理', '组合与风险'),
  ours('riskBoard', '风险看板', '组合与风险', 'KATANA 量化 · 设计卡 RiskBoard'),
  ours('rebalanceDesk', '再平衡台', '组合与风险', 'KATANAview RebalanceDesk 卡（目标组合 vs 当前组合）'),
  atas('copyTrading', '复制交易', '交易'),
  // 统计
  om('marketStats', '市场统计', '统计', 'OpenMarket Market Stats'),
  om('volumeStats', '成交量统计', '统计', 'OpenMarket Volume Stats'),
  om('liquidityStats', '流动性统计', '统计', 'OpenMarket Liquidity Stats'),
  // 研究
  ours('analysis', '分析组件', '研究', 'KATANA 研究 · A2UI（决策记录 0011）'),
  ours('fundamentals', '基本面', '研究', 'KATANA 研究'),
  ours('economicCalendar', '经济日历', '研究', 'KATANA 研究 · ATAS Economic Calendar'),
  om('news', '新闻', '研究', 'OpenMarket Panels › News'),
  om('calls', '喊单', '研究', 'OpenMarket Panels › Tools › Calls'),
  // 量化
  ours('backtest', '回测', '量化', 'KATANA 量化 · OpenMarket Strategy Tester'),
  ours('factorResearch', '因子研究', '量化', 'KATANA 量化'),
  ours('runCenter', '运行中心', '量化', 'KATANA 量化'),
  ours('datasets', '数据集', '量化', 'KATANA 模型'),
  ours('modelTraining', '模型训练', '量化', 'KATANA 模型'),
  ours('modelCard', '模型卡', '量化', 'KATANA 模型'),
  // OpenAlice
  ours('aliceSession', '会话', 'OpenAlice', 'OpenAlice'),
  ours('decisionQueue', '决策队列', 'OpenAlice', 'OpenAlice · 人工接受后才生效'),
  // A 股
  ours('cnLimitLadder', '涨停梯队', 'A 股', 'KATANA A 股盯盘', ['cn']),
  ours('cnDragonTiger', '龙虎榜', 'A 股', 'KATANA A 股复盘', ['cn']),
  ours('cnSectorRotation', '板块轮动', 'A 股', 'KATANA A 股研究', ['cn']),
  ours('cnSentiment', '情绪周期', 'A 股', 'KATANA A 股研究', ['cn']),
  ours('cnIntradayMoves', '盘中异动', 'A 股', 'KATANA A 股盯盘', ['cn']),
  ours('cnAuction', '集合竞价', 'A 股', 'KATANA A 股盯盘', ['cn']),
]

export const CATALOG_ITEMS: readonly CatalogItem[] = CATALOG
const BY_KIND = new Map(CATALOG.map((entry) => [entry.kind, entry]))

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

/** 按工作区市场裁掉不适用的入口（Agent 的 catalog 读它；菜单还要再去掉未实装的，见 panel-menu.ts）。 */
export function catalogFor(market: MarketScope): CatalogItem[] {
  return CATALOG.filter((entry) => availableIn(entry, market))
}
