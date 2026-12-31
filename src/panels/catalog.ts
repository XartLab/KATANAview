// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
// 「+ → 新面板」目录。纯数据：菜单、替换面板、空格子选择、Agent describe 都读这一份。
// 第一段照抄 ATAS X 的新面板目录（顺序不改；名称只有「网页」一格改叫外部小组件，#727）；分隔线以下是 OpenMarket 独有功能
// （按它自己 Panels ▾ 的 工具 / 面板 / 终端 分组）和我们自己的功能。分隔线以下挂在哪一级仍待用户裁定。
// 分析组件的内置工具也列在这里（#445，决策记录 0030 第 2 条）：选中就加一个设好工具的分析组件。工具项的 kind 是 'analysis'，
// 靠 tool（工具 id）和面板种类那一项区分；它不能固定到顶栏（固定记的是面板种类，会和「分析组件」那一项撞在一起）。

export type MarketScope = 'all' | 'cn' | 'crypto' | 'us_futures' | 'etf' | 'forex' | 'commodity' | 'global'

// name 现读当前界面语言（getter，切语言跟着变）；不要展开复制本表的对象。
export const MARKET_SCOPES: readonly { id: MarketScope; readonly name: string }[] = [
  {
    id: 'all',
    get name() {
      return i18n._({ id: 'market.scope.all.name', message: '跨市场' })
    },
  },
  {
    id: 'cn',
    get name() {
      return i18n._({ id: 'market.scope.cn.name', message: 'A 股' })
    },
  },
  {
    id: 'crypto',
    get name() {
      return i18n._({ id: 'market.scope.crypto.name', message: '加密' })
    },
  },
  {
    id: 'us_futures',
    get name() {
      return i18n._({ id: 'market.scope.us_futures.name', message: '美国期货' })
    },
  },
  { id: 'etf', name: 'ETF' },
  {
    id: 'forex',
    get name() {
      return i18n._({ id: 'market.scope.forex.name', message: '外汇' })
    },
  },
  {
    id: 'commodity',
    get name() {
      return i18n._({ id: 'market.scope.commodity.name', message: '商品' })
    },
  },
  {
    id: 'global',
    get name() {
      return i18n._({ id: 'market.scope.global.name', message: '全球' })
    },
  },
]

export type CatalogSource = 'ATAS X' | 'OpenMarket' | 'KATANA' | 'Extension'

export type CatalogItem = {
  kind: string
  /** 名字的文案，现读当前界面语言：面板是 panel.<kind>.title，内置分析工具入口是 panel.analysis-tool.<工具>.title。 */
  readonly title: () => string
  /** 当前界面语言的名字（现读，切语言跟着变；不要展开复制本对象，展开会把它定死）。 */
  readonly name: string
  source: CatalogSource
  /** 参照对象，未实装卡上展示；含中文的现读当前界面语言（面板是 panel.<kind>.reference）。 */
  readonly reference: string
  /** 只在这些市场的工作区出现；省略表示所有市场。跨市场（all）工作区总是显示全部。 */
  markets?: readonly MarketScope[]
  /**
   * 一个工作区里只放一份（#2348，OKX 的组件都是这样）：已经有一份时，添加组件的目录里这一项置灰、写「已添加此组件」。
   * 图表、DOM 这类能多开（不同品种并排看）的不设；只有放两份没意义、还会让人以为是两个独立的东西的才设（下单面板、账户）。
   */
  singleton?: true
  /**
   * 内置分析工具的编号（analysis/tools.ts）：给了就不是一种面板，是「分析组件 + 这个工具」的快捷入口（决策记录 0030 第 2 条），
   * kind 写 analysis；选中它加一个分析组件、设好这个工具。不能固定到工具栏（工具栏按面板种类存）。
   */
  tool?: string
  /** 名字以外还该搜到它的说法，现读当前界面语言，用顿号或逗号隔开。 */
  keywords?: () => string
  /** 扩展包登记的项（#2058）：来源写在这里（内置包也是）；面板目录自己的项没有。 */
  pack?: { id: string; version: string | null; builtin: boolean }
}

export type CatalogEntry =
  | { type: 'item'; item: CatalogItem }
  | { type: 'group'; title: () => string; readonly name: string; entries: CatalogEntry[] }
  | { type: 'separator' }

const item = (
  kind: string,
  title: () => string,
  source: CatalogSource,
  reference: string | (() => string),
  markets?: MarketScope[],
  tool?: string,
): CatalogEntry => ({
  type: 'item',
  item: {
    kind,
    title,
    get name() {
      return title()
    },
    source,
    get reference() {
      return typeof reference === 'function' ? reference() : reference
    },
    ...(markets ? { markets } : {}),
    ...(tool ? { tool } : {}),
  },
})
const group = (title: () => string, entries: CatalogEntry[]): CatalogEntry => ({
  type: 'group',
  title,
  get name() {
    return title()
  },
  entries,
})
const separator: CatalogEntry = { type: 'separator' }
/** 声明这一项在一个工作区里只放一份（CatalogItem.singleton）。 */
const single = (entry: CatalogEntry): CatalogEntry => {
  if (entry.type === 'item') entry.item.singleton = true
  return entry
}

/** 给一项补上搜索别名（CatalogItem.keywords）。 */
const searchable = (entry: CatalogEntry, keywords: () => string): CatalogEntry => {
  if (entry.type === 'item') entry.item.keywords = keywords
  return entry
}
/** 一项的搜索别名（目录与命令搜索共用）。 */
export const catalogKeywords = (item: CatalogItem): string[] => item.keywords?.().split(/\s*[、,，]\s*/) ?? []

// 参照是 ATAS 菜单里的路径，菜单项用 ATAS 的英文名（第三个参数），不跟界面语言。
const atas = (kind: string, title: () => string, atasName: string) =>
  item(kind, title, 'ATAS X', `ATAS X New widget › ${atasName}`)
// ATAS 把它放在菜单 › 帮助里；我们没有浮动窗口，做成普通面板，目录里挂在「工具」组，菜单 › 帮助 › 日志 也打开它（#235）。
const atasHelp = (kind: string, title: () => string, reference: string | (() => string)) =>
  item(kind, title, 'ATAS X', reference)
const om = (kind: string, title: () => string, reference: string | (() => string), markets?: MarketScope[]) =>
  item(kind, title, 'OpenMarket', reference, markets)
const ours = (kind: string, title: () => string, reference: string | (() => string), markets?: MarketScope[]) =>
  item(kind, title, 'KATANA', reference, markets)
const tool = (
  title: () => string,
  toolId: string,
  reference: string | (() => string),
  markets?: MarketScope[],
): CatalogEntry => item('analysis', title, 'KATANA', reference, markets, toolId)
/** A 股的内置工具（#448）：只在 A 股与跨市场的工作区出现；参照是 tick-stock-panel 的同名功能（只当功能清单，版式是我们自己的）。 */
const cnTool = (title: () => string, toolId: string, reference: () => string): CatalogEntry =>
  tool(title, toolId, reference, ['cn'])

export const CATALOG: readonly CatalogEntry[] = [
  atas('chart', () => i18n._({ id: 'panel.chart.title', message: '图表' }), 'Chart'),
  atas('dom', () => i18n._({ id: 'panel.dom.title', message: '市场深度' }), 'DOM'),
  atas('smartTape', () => i18n._({ id: 'panel.smartTape.title', message: 'Smart Tape' }), 'Smart Tape'),
  atas('bidAskTape', () => i18n._({ id: 'panel.bidAskTape.title', message: 'Bid/Ask Tape' }), 'Bid/Ask Tape'),
  atas('allPrices', () => i18n._({ id: 'panel.allPrices.title', message: 'All Prices' }), 'All Prices'),
  atas('heatmap', () => i18n._({ id: 'panel.heatmap.title', message: '热力图' }), 'Heatmap'),
  atas('copyTrading', () => i18n._({ id: 'panel.copyTrading.title', message: '复制交易' }), 'Copy Trading'),
  group(
    () => i18n._({ id: 'panel.group.tables.title', message: '表格' }),
    [
      single(atas('accounts', () => i18n._({ id: 'panel.accounts.title', message: '账户' }), 'Accounts')),
      atas('positions', () => i18n._({ id: 'panel.positions.title', message: '仓位' }), 'Positions'),
      atas('orders', () => i18n._({ id: 'panel.orders.title', message: '订单' }), 'Orders'),
      atas('trades', () => i18n._({ id: 'panel.trades.title', message: '交易' }), 'Trades'),
      atas('journal', () => i18n._({ id: 'panel.journal.title', message: '交易日志' }), 'Trading Journal'),
      atas('riskManager', () => i18n._({ id: 'panel.riskManager.title', message: '风险管理' }), 'Risk Management'),
    ],
  ),
  // ATAS 的「网页」那一格做成外部小组件（#727，决策记录 0040）：嵌 TradingView 的官方小组件，只做参考。
  atasHelp(
    'web',
    () => i18n._({ id: 'panel.web.title', message: '外部小组件' }),
    () => i18n._({ id: 'panel.web.reference', message: 'ATAS X New widget › 网页 · TradingView 小组件' }),
  ),
  separator,
  group(
    () => i18n._({ id: 'panel.group.tools.title', message: '工具' }),
    [
      om(
        'hyperliquid',
        () => i18n._({ id: 'panel.hyperliquid.title', message: 'Hyperliquid 视图' }),
        'OpenMarket Panels › Tools › Hyperliquid View',
        ['crypto'],
      ),
      atasHelp('logs', () => i18n._({ id: 'panel.logs.title', message: '日志' }), 'ATAS X Menu › Help › Logs'),
      ours(
        'help',
        () => i18n._({ id: 'panel.help.title', message: '帮助' }),
        () =>
          i18n._({
            id: 'panel.help.reference',
            message: 'KATANA · 随应用打包的用户文档（ATAS X Menu › Help › Help center 的应用内版）',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.panels.title', message: '面板' }),
    [
      om('watchlist', () => i18n._({ id: 'panel.watchlist.title', message: '自选' }), 'OpenMarket Panels › Watchlist'),
      ours(
        'symbolDetails',
        () => i18n._({ id: 'panel.symbolDetails.title', message: '品种详情' }),
        () =>
          i18n._({ id: 'panel.symbolDetails.reference', message: 'KATANA · TradingView Watchlist 下方的品种详情区' }),
      ),
      ours(
        'tickerTape',
        () => i18n._({ id: 'panel.tickerTape.title', message: '跑马灯' }),
        () => i18n._({ id: 'panel.tickerTape.reference', message: 'KATANA · TradingView Ticker Tape 小组件' }),
      ),
      ours(
        'multiMinute',
        () => i18n._({ id: 'panel.multiMinute.title', message: '多股分时' }),
        () =>
          i18n._({
            id: 'panel.multiMinute.reference',
            message: 'KATANA · 通达信「多股同列」、TradingView 多图布局（自选分组并排的今日分时）',
          }),
      ),
      ours(
        'extensionWidget',
        () => i18n._({ id: 'panel.extensionWidget.title', message: '扩展部件' }),
        () =>
          i18n._({
            id: 'panel.extensionWidget.reference',
            message: 'KATANA · 扩展包带的前端部件，在沙箱里运行（规格 #2056）',
          }),
      ),
      om('objects', () => i18n._({ id: 'panel.objects.title', message: '对象树' }), 'OpenMarket Panels › Objects'),
      om('news', () => i18n._({ id: 'panel.news.title', message: '新闻' }), 'OpenMarket Panels › News'),
      ours(
        'editor',
        () => i18n._({ id: 'panel.editor.title', message: '脚本编辑器' }),
        () =>
          i18n._({
            id: 'panel.editor.reference',
            message: 'KATANA 研究 · TradingView Pine 编辑器；OpenMarket Panels › Editor',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.terminal.title', message: '终端' }),
    [
      single(
        om(
          'orderTicket',
          () => i18n._({ id: 'panel.orderTicket.title', message: '下单面板' }),
          () => i18n._({ id: 'panel.orderTicket.reference', message: 'OpenMarket Trade 面板' }),
        ),
      ),
      single(
        ours(
          'limitUpOrders',
          () => i18n._({ id: 'panel.limitUpOrders.title', message: '打板' }),
          () =>
            i18n._({
              id: 'panel.limitUpOrders.reference',
              message: 'KATANA · 按规则选票、写草稿单，点确认才下到本机 A 股模拟账户（#2453）',
            }),
          ['cn'],
        ),
      ),
      om('alerts', () => i18n._({ id: 'panel.alerts.title', message: '提醒' }), 'OpenMarket Terminal › Alerts'),
      om('orderBook', () => i18n._({ id: 'panel.orderBook.title', message: '订单簿' }), 'OpenMarket Orderbook'),
      om(
        'bookDelta',
        () => i18n._({ id: 'panel.bookDelta.title', message: '订单簿 Delta' }),
        'OpenMarket Orderbook › Delta',
      ),
      om(
        'tradesLiquidations',
        () => i18n._({ id: 'panel.tradesLiquidations.title', message: '成交与强平' }),
        'OpenMarket Trade & Liquidations',
        ['crypto'],
      ),
      om(
        'volumeStats',
        () => i18n._({ id: 'panel.volumeStats.title', message: '成交量统计' }),
        'OpenMarket Volume Stats',
      ),
      om(
        'liquidityStats',
        () => i18n._({ id: 'panel.liquidityStats.title', message: '流动性统计' }),
        'OpenMarket Liquidity Stats',
      ),
      om(
        'marketStats',
        () => i18n._({ id: 'panel.marketStats.title', message: '市场统计' }),
        'OpenMarket Market Stats',
      ),
      ours(
        'depthChart',
        () => i18n._({ id: 'panel.depthChart.title', message: '深度曲线' }),
        () =>
          i18n._({
            id: 'panel.depthChart.reference',
            message: 'KATANA · order-flow-screener Market Depth（买卖两侧的累计挂单量）',
          }),
      ),
    ],
  ),
  separator,
  // 通用的内置分析工具直接列在目录里（#445）。
  group(
    () => i18n._({ id: 'panel.group.analysis-tools.title', message: '分析工具' }),
    [
      tool(
        () => i18n._({ id: 'panel.analysis-tool.returns-volatility.title', message: '收益与波动' }),
        'returns-volatility',
        () =>
          i18n._({
            id: 'panel.analysis-tool.returns-volatility.reference',
            message: 'KATANA 内置分析工具 · 联动品种的最新价、涨跌、波动、最大回撤',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.watchlist-risk.title', message: '自选的波动与回撤' }),
        'watchlist-risk',
        () =>
          i18n._({
            id: 'panel.analysis-tool.watchlist-risk.reference',
            message: 'KATANA 内置分析工具 · 自选列表里每个品种的涨跌、波动、最大回撤',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.watchlist-peers.title', message: '同业对比 · A2UI' }),
        'watchlist-peers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.watchlist-peers.reference',
            message: '按当前周期比较自选品种的涨跌、波动、回撤与同业中位数',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.watchlist-scatter.title', message: '强弱象限' }),
        'watchlist-scatter',
        () =>
          i18n._({
            id: 'panel.analysis-tool.watchlist-scatter.reference',
            message: 'KATANA 内置分析工具 · 自选列表里每个品种的区间涨跌对每根波动',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.return-histogram.title', message: '收益分布：当前在哪' }),
        'return-histogram',
        () =>
          i18n._({
            id: 'panel.analysis-tool.return-histogram.reference',
            message: 'KATANA 内置分析工具 · 联动品种每根收益的分布',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.position-calculator.title', message: '仓位计算器' }),
        'position-calculator',
        () =>
          i18n._({
            id: 'panel.analysis-tool.position-calculator.reference',
            message: 'KATANA 内置分析工具 · 按权益、风险比例、入场价和止损价算仓位',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.session-stats.title', message: '时段统计' }),
        'session-stats',
        () =>
          i18n._({
            id: 'panel.analysis-tool.session-stats.reference',
            message: 'KATANA 内置分析工具 · 缺口回补、前日高低突破、当天收阳的历史频率，带样本数与 95% 区间',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.portfolio.title', message: '组合' }),
    [
      ours(
        'rebalanceDesk',
        () => i18n._({ id: 'panel.rebalanceDesk.title', message: '再平衡台' }),
        () =>
          i18n._({
            id: 'panel.rebalanceDesk.reference',
            message: 'KATANAview RebalanceDesk 卡（目标组合 vs 当前组合）',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.research.title', message: '研究' }),
    [
      ours(
        'analysis',
        () => i18n._({ id: 'panel.analysis.title', message: '分析组件' }),
        () => i18n._({ id: 'panel.analysis.reference', message: 'KATANA 研究 · A2UI（决策记录 0011）' }),
      ),
      ours(
        'screener',
        () => i18n._({ id: 'panel.screener.title', message: '筛选器' }),
        () => i18n._({ id: 'panel.screener.reference', message: 'KATANA 研究 · TradingView 加密筛选器' }),
      ),
      ours(
        'scriptScreener',
        () => i18n._({ id: 'panel.scriptScreener.title', message: '脚本扫描' }),
        () => i18n._({ id: 'panel.scriptScreener.reference', message: 'KATANA 研究 · TradingView Pine Screener' }),
      ),
      ours(
        'fundamentals',
        () => i18n._({ id: 'panel.fundamentals.title', message: '基本面' }),
        () => i18n._({ id: 'panel.fundamentals.reference', message: 'KATANA 研究' }),
      ),
    ],
  ),
  // A 股的内置工具（#448）：数来自 A 股的标准数据集（连上「A 股公开数据」就有）。
  group(
    () => i18n._({ id: 'panel.group.ashare.title', message: 'A 股' }),
    [
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-snapshot-peers.title', message: 'A 股横向对比 · A2UI' }),
        'cn-snapshot-peers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-snapshot-peers.reference',
            message: 'A 股行情快照，比较涨跌幅、换手率和量比',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-indices.title', message: 'A 股指数' }),
        'cn-indices',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-indices.reference',
            message: 'KATANA 内置分析工具 · A 股主要指数的点位、涨跌幅、成交额（照 tick-stock-panel 的看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-breadth.title', message: '市场宽度' }),
        'cn-market-breadth',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-breadth.reference',
            message: 'KATANA 内置分析工具 · 主要指数、市场全景条、情绪分与六个维度（功能参照 tick-stock-panel 看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-stats.title', message: '大盘指标' }),
        'cn-market-stats',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-stats.reference',
            message:
              'KATANA 内置分析工具 · 涨平跌与强弱势比例条、平均与中位涨跌、涨跌超 5% 家数、换手与量比，可看往日（照 tick-stock-panel 看板的大盘指标）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-trend.title', message: '趋势强度' }),
        'cn-market-trend',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-trend.reference',
            message:
              'KATANA 内置分析工具 · 站上均线占比与 60 日新高新低的逐日走势与逐日表，由本机全市场日线算（照 tick-stock-panel 看板的趋势强度）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-pulse.title', message: '市场全景' }),
        'cn-market-pulse',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-pulse.reference',
            message:
              'KATANA 内置分析工具 · 涨跌家数、涨停炸板跌停、最高板、成交额与涨跌分布合成一条（信息结构参照复盘吧看盘工作台首屏）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-focus-today.title', message: '今天看什么' }),
        'cn-focus-today',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-focus-today.reference',
            message: 'KATANA 内置分析工具 · 涨停最多的题材和它领头两只票的日 K，「盘前盘中盘后」盘前页的主格',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-prev-today.title', message: '昨天涨停的' }),
        'cn-prev-today',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-prev-today.reference',
            message: 'KATANA 内置分析工具 · 昨天涨停的票按几板分档，底色按今天涨跌深浅',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-recap-head.title', message: '收盘一览' }),
        'cn-recap-head',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-recap-head.reference',
            message:
              'KATANA 内置分析工具 · 收盘的一排数带近 20 天小柱，加一天五段各封住几只，「盘前盘中盘后」盘后页的报头',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-desk-pulse.title', message: '全景与情绪' }),
        'cn-desk-pulse',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-desk-pulse.reference',
            message: 'KATANA 内置分析工具 · 市场全景条与情绪分并排一条，「盘前盘中盘后」盘中页的报头',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-breadth-distribution.title', message: '涨跌分布' }),
        'cn-breadth-distribution',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-breadth-distribution.reference',
            message: 'KATANA 内置分析工具 · 当天全市场涨跌幅分布柱（市场宽度里只留分布这一块）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-breadth-day.title', message: '涨跌分布（按日）' }),
        'cn-breadth-day',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-breadth-day.reference',
            message: 'KATANA 内置分析工具 · 选一个交易日看本机存档的涨跌家数与涨跌幅分布',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-ladder.title', message: '涨停梯队' }),
        'cn-limit-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-ladder.reference',
            message: 'KATANA 内置分析工具 · 按连板数分组的涨停股（功能参照 tick-stock-panel 连板梯队）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-ladder-groups.title', message: '连板梯队' }),
        'cn-ladder-groups',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-ladder-groups.reference',
            message: 'KATANA 内置分析工具 · 涨停梯队不画最高板与封板率（报头已有这两个数的看板用）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-pool.title', message: '最强题材' }),
        'cn-theme-pool',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-pool.reference',
            message: 'KATANA 内置分析工具 · 题材卡加池子明细，点题材只看这个题材（功能参照复盘吧寻龙看盘的最强题材页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-times.title', message: '封板时点分布' }),
        'cn-seal-times',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-times.reference',
            message: 'KATANA 内置分析工具 · 今天封住的票按首封时刻半小时一档（功能参照复盘吧寻龙看盘）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-fear-greed.title', message: '恐贪指数' }),
        'cn-fear-greed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-fear-greed.reference',
            message: 'KATANA 内置分析工具 · 情绪总分当恐贪读数，带档位与六个维度（口径照 tick-stock-panel）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-quotes.title', message: '行情明细' }),
        'cn-quotes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-quotes.reference',
            message:
              'KATANA 内置分析工具 · 全市场行情全表，点表头排序、可只看一个交易所（列照 TradingView 筛选器的概览）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-pools.title', message: '涨停池' }),
        'cn-limit-pools',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-pools.reference',
            message: 'KATANA 内置分析工具 · 涨停、炸板、跌停、昨日涨停四个池子',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-book.title', message: '封板盘口' }),
        'cn-seal-book',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-book.reference',
            message: 'KATANA 内置分析工具 · 涨停池、跌停池用五档修正封板真假、封单额与量、骤减与炸板翘板',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-hot-boards.title', message: '热门板块' }),
        'cn-hot-boards',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-hot-boards.reference',
            message: 'KATANA 内置分析工具 · 概念与行业板块按涨跌幅排（功能参照 tick-stock-panel 概念热度）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-changes.title', message: '盘中异动' }),
        'cn-market-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-changes.reference',
            message:
              'KATANA 内置分析工具 · 涨停、炸板、翘板、跌停、新高新低、放量的信号聚合，可切到盘口异动时间流（功能参照 tick-stock-panel 异动监控）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger.title', message: '龙虎榜' }),
        'cn-dragon-tiger',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger.reference',
            message:
              'KATANA 内置分析工具 · 上榜个股带一排席位，报头有机构与北向净买，可按封板、营业部净买净卖、合力、机构筛（结构照复盘吧龙虎榜的个股视图）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-traders.title', message: '龙虎榜席位榜' }),
        'cn-dragon-tiger-traders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-traders.reference',
            message: 'KATANA 内置分析工具 · 当天上榜的每个席位碰了几只票、买卖与净额（结构照复盘吧龙虎榜的游资视图）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-seats.title', message: '龙虎榜席位' }),
        'cn-dragon-tiger-seats',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-seats.reference',
            message: 'KATANA 内置分析工具 · 联动品种的买卖前五席位（功能参照 tick-stock-panel 复盘）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-top.title', message: '龙虎榜 Top5' }),
        'cn-dragon-tiger-top',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-top.reference',
            message:
              'KATANA 内置分析工具 · 机构净买前五的票与营业部净买前五的席位，营业部带它碰的票（功能参照 tick-stock-panel 复盘的龙虎榜卡片）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-seat-view.title', message: '龙虎榜席位透视' }),
        'cn-dragon-tiger-seat-view',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-seat-view.reference',
            message:
              'KATANA 内置分析工具 · 一个营业部当天的票、近三月战绩与近 30 天的上榜（功能参照复盘吧的游资席位透视，不编游资外号）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-fund-flow.title', message: '资金流向' }),
        'cn-fund-flow',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-fund-flow.reference',
            message: 'KATANA 内置分析工具 · 行业与概念板块的资金净流入排行（照复盘吧资金流向，数据来自新浪资金流向）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-stock-flow.title', message: '个股资金' }),
        'cn-stock-flow',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-stock-flow.reference',
            message: 'KATANA 内置分析工具 · 个股主力资金净流入与净流出排行（照复盘吧个股资金，数据来自新浪资金流向）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-popularity.title', message: '人气榜' }),
        'cn-popularity',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-popularity.reference',
            message: 'KATANA 内置分析工具 · 一小时热度前 100，带几天几板与概念（照复盘吧人气榜，数据来自同花顺热榜）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-soaring.title', message: '飙升榜' }),
        'cn-soaring',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-soaring.reference',
            message: 'KATANA 内置分析工具 · 一小时里热度升得最快的票（照复盘吧飙升榜，数据来自同花顺热榜）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-intraday.title', message: '分时' }),
        'cn-intraday',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-intraday.reference',
            message: 'KATANA 内置分析工具 · 四个指数的分时与两市成交今昨对比（照复盘吧分时，数据来自腾讯分时）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-news.title', message: '大盘直播' }),
        'cn-news',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-news.reference',
            message:
              'KATANA 内置分析工具 · 7×24 财经快讯，新的在上面（照复盘吧大盘直播，数据来自金十、财联社与东方财富快讯）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-gainers.title', message: '涨幅榜' }),
        'cn-gainers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-gainers.reference',
            message: 'KATANA 内置分析工具 · 全市场涨幅前 50（照 tick-stock-panel 的看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-losers.title', message: '跌幅榜' }),
        'cn-losers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-losers.reference',
            message: 'KATANA 内置分析工具 · 全市场跌幅前 50（照 tick-stock-panel 的看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-amount.title', message: '成交额榜' }),
        'cn-amount',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-amount.reference',
            message: 'KATANA 内置分析工具 · 全市场成交额前 50（照 tick-stock-panel 的看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-turnover.title', message: '换手榜' }),
        'cn-turnover',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-turnover.reference',
            message: 'KATANA 内置分析工具 · 全市场换手率前 50（照 tick-stock-panel 的看板）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-strip.title', message: '市场状态' }),
        'cn-market-strip',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-strip.reference',
            message:
              'KATANA 内置分析工具 · 一排大号的数：指数、涨平跌、涨停炸板跌停、封板率、成交额、情绪（照复盘吧看盘工作台顶上的概况）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-themes.title', message: '题材热点' }),
        'cn-themes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-themes.reference',
            message: 'KATANA 内置分析工具 · 涨停按题材归并计数，带最高板与龙头（照复盘吧看盘工作台）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-rotation.title', message: '题材轮动' }),
        'cn-theme-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-rotation.reference',
            message: 'KATANA 内置分析工具 · 题材 × 最近 5 个交易日的涨停只数矩阵（#448）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rank.title', message: '板块排行' }),
        'cn-board-rank',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rank.reference',
            message: 'KATANA 内置分析工具 · 板块按涨跌幅排，带领涨股（照复盘吧看盘工作台）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-up-feed.title', message: '最新涨停' }),
        'cn-limit-up-feed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-up-feed.reference',
            message: 'KATANA 内置分析工具 · 涨停的时间流，带几天几板与涨停原因（照复盘吧看盘工作台）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-resealed.title', message: '回封' }),
        'cn-resealed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-resealed.reference',
            message: 'KATANA 内置分析工具 · 开板后回封的涨停（照复盘吧看盘工作台）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-broken-drop.title', message: '炸板回落' }),
        'cn-broken-drop',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-broken-drop.reference',
            message: 'KATANA 内置分析工具 · 炸板后回落最深的（照复盘吧看盘工作台的亏钱效应）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-speed-up.title', message: '涨速' }),
        'cn-speed-up',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-speed-up.reference',
            message: 'KATANA 内置分析工具 · 全市场 5 分钟涨幅排行（照复盘吧看盘工作台的短时异动）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-speed-down.title', message: '跌速' }),
        'cn-speed-down',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-speed-down.reference',
            message: 'KATANA 内置分析工具 · 全市场 5 分钟跌幅排行（照复盘吧看盘工作台的短时异动）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-rocket-changes.title', message: '拉升异动' }),
        'cn-rocket-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-rocket-changes.reference',
            message: 'KATANA 内置分析工具 · 盘口异动里的火箭发射与快速反弹',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dive-changes.title', message: '跳水异动' }),
        'cn-dive-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dive-changes.reference',
            message: 'KATANA 内置分析工具 · 盘口异动里的加速下跌与高台跳水',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sector-map.title', message: '行业云图' }),
        'cn-sector-map',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sector-map.reference',
            message: 'KATANA 内置分析工具 · 行业板块的云图（照复盘吧大盘云图）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-concept-map.title', message: '概念云图' }),
        'cn-concept-map',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-concept-map.reference',
            message: 'KATANA 内置分析工具 · 概念板块的云图（照复盘吧题材星图）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-big-orders.title', message: '大单异动' }),
        'cn-big-orders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-big-orders.reference',
            message: 'KATANA 内置分析工具 · 盘中大单异动的时间流（照复盘吧行情异动）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-overseas.title', message: '隔夜外盘' }),
        'cn-overseas',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-overseas.reference',
            message:
              'KATANA 内置分析工具 · 美股、港股、亚太、外盘期货与 VIX，每项写自己的报价时刻（照复盘吧隔夜市场，数据来自腾讯与新浪行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-global-indices.title', message: '全球指数' }),
        'cn-global-indices',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-global-indices.reference',
            message:
              'KATANA 内置分析工具 · 中国、亚洲、美洲、欧非的主要指数（照复盘吧全球与期货，数据来自腾讯与新浪行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-futures.title', message: '期货涨幅' }),
        'cn-futures',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-futures.reference',
            message:
              'KATANA 内置分析工具 · 国内期货主连按今日、3 日、7 日涨幅排（照复盘吧全球与期货，数据来自新浪行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-futures-oi.title', message: '期指持仓' }),
        'cn-futures-oi',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-futures-oi.reference',
            message:
              'KATANA 内置分析工具 · 中金所股指期货会员持仓排名与增减（照复盘吧期指持仓，数据来自中金所每日持仓文件）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-announcements.title', message: '公告与增减持' }),
        'cn-announcements',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-announcements.reference',
            message: 'KATANA 内置分析工具 · 上市公司公告与增减持，新的在上面（照复盘吧公告与增减持，数据来自巨潮资讯）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-reminders.title', message: '今日重要提醒' }),
        'cn-reminders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-reminders.reference',
            message:
              'KATANA 内置分析工具 · 公告里的退市风险、监管、异常波动、停复牌、增减持，按类别分组、可搜索，写明读取时刻与查没查完（功能参照复盘吧今日重要提醒，按公告标题归类，数据来自巨潮资讯）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-events.title', message: 'A 股事件日历' }),
        'cn-events',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-events.reference',
            message: 'KATANA 内置分析工具 · 限售解禁、新股、分红送转、业绩预约、停复牌，按交易日排的两周',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction.title', message: '竞价' }),
        'cn-auction',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction.reference',
            message:
              'KATANA 内置分析工具 · 竞价榜带题材、层级、走势与当日 / 次日收益，竞价强的票后来怎样（照复盘吧集合竞价与 TSP 风向标，数据来自本机服务竞价时段存下的快照）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction-score.title', message: '竞价评分' }),
        'cn-auction-score',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction-score.reference',
            message:
              'KATANA 内置分析工具 · 竞价按可改的规则打分、分四档，高开波动与放量高开徽记（规则评分 · 未历史校准；功能参照复盘吧竞价牛与 TSP 高开标记，口径我们自定）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sentiment-history.title', message: '情绪走势' }),
        'cn-sentiment-history',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sentiment-history.reference',
            message:
              'KATANA 内置分析工具 · 每个交易日的最新高度、压力高度、大面、大肉，与涨停、跌停、炸板、封板率、上涨比例、百日新高，可叠指数日 K，点数看是哪几只票（照复盘吧情绪数据，数据来自本机服务的每日存档）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-phase.title', message: '情绪周期' }),
        'cn-market-phase',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-phase.reference',
            message: 'KATANA 内置分析工具 · 冰点到高潮的周期阶段与驱动量（照 tick-stock-panel 的 market_phase）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-mainline.title', message: '市场主线' }),
        'cn-mainline',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-mainline.reference',
            message: 'KATANA 内置分析工具 · 按题材聚合涨停梯队的主线分排行（照 tick-stock-panel 的 market_mainline）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-day-ladder.title', message: '日线梯队' }),
        'cn-day-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-day-ladder.reference',
            message: 'KATANA 内置分析工具 · 由日线推的连板与连跌梯队（照 tick-stock-panel 的 limit_ladder）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rank-rotation.title', message: '板块涨幅轮动' }),
        'cn-board-rank-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rank-rotation.reference',
            message:
              'KATANA 内置分析工具 · 板块每日涨幅排名与轮动信号（照 tick-stock-panel 的 rps_rotation 与轮动信号）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-members.title', message: '题材成分' }),
        'cn-theme-members',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-members.reference',
            message: 'KATANA 内置分析工具 · 联动板块的成分股（照 tick-stock-panel 的板块成分）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-abnormal-edge.title', message: '异动边缘' }),
        'cn-abnormal-edge',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-abnormal-edge.reference',
            message: 'KATANA 内置分析工具 · 离交易所异常波动阈值近的票（照 tick-stock-panel 的 abnormal_moves）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-daily-digest.title', message: '每日数据汇总' }),
        'cn-daily-digest',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-daily-digest.reference',
            message:
              'KATANA 内置分析工具 · 一个交易日一行的涨跌家数、涨停跌停、炸板率、赚钱效应、成交额、新高新低、三大指数、温度与前三题材，题材点开看个股、导出通达信板块',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-close-compare.title', message: '今昨对比' }),
        'cn-close-compare',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-close-compare.reference',
            message:
              'KATANA 内置分析工具 · 今天与上一交易日的指数、成交额、涨跌家数、涨停跌停、炸板率、连板、赚钱效应、温度并排，带差值与好坏',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-regime.title', message: '环境总览' }),
        'cn-market-regime',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-regime.reference',
            message:
              'KATANA 内置分析工具 · 环境综合分与五档、情绪周期阶段、四个子分与「然后呢」（照 tick-stock-panel 的市场环境页，数由本机存的全市场日线逐日算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-trend.title', message: '环境走势' }),
        'cn-regime-trend',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-trend.reference',
            message:
              'KATANA 内置分析工具 · 综合分走势与情绪周期阶段色带、涨停跌停与梯队分项走势（照 tick-stock-panel 的市场环境页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-ladder.title', message: '梯队五项' }),
        'cn-regime-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-ladder.reference',
            message: 'KATANA 内置分析工具 · 梯队五项今天的值与百分位（照 tick-stock-panel 的情绪周期页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-phases.title', message: '阶段规律' }),
        'cn-regime-phases',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-phases.reference',
            message:
              'KATANA 内置分析工具 · 情绪周期各阶段的段数、平均与最长天数与逐段起止（照 tick-stock-panel 的情绪周期页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-similar-days.title', message: '历史上类似的日子' }),
        'cn-similar-days',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-similar-days.reference',
            message:
              'KATANA 内置分析工具 · 当天的一个情绪指标在存档里接近的交易日，与它们次日的涨停、炸板、溢价（KATANA 自有）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-period-rank.title', message: '区间涨跌' }),
        'cn-period-rank',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-period-rank.reference',
            message:
              'KATANA 内置分析工具 · 5、10、20、30、60 日涨幅榜与跌幅榜（照复盘吧区间榜单，数据由本机存的全市场日线算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-rps.title', message: 'RPS 强度' }),
        'cn-rps',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-rps.reference',
            message:
              'KATANA 内置分析工具 · 50、120、250 日相对强度，三线红与今日新入池、出池（照复盘吧强度排行，数据由本机存的全市场日线算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-new-high.title', message: '百日新高' }),
        'cn-new-high',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-new-high.reference',
            message:
              'KATANA 内置分析工具 · 当天收盘创 100 个交易日新高的票（照复盘吧百日新高，数据由本机存的全市场日线算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-bull-history.title', message: '历史牛股' }),
        'cn-bull-history',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-bull-history.reference',
            message:
              'KATANA 内置分析工具 · 日线存档里 10、20、60 日最大涨幅的票，启动与见顶、涨停路径、题材与同期对照（照复盘吧历史牛股，数据由本机存的全市场日线算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sina-boards.title', message: '新浪板块' }),
        'cn-sina-boards',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sina-boards.reference',
            message:
              'KATANA 内置分析工具 · 新浪的行业与概念板块涨跌与资金净流入，点一行联动板块成分（数据来自新浪财经）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-members.title', message: '板块成分' }),
        'cn-board-members',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-members.reference',
            message:
              'KATANA 内置分析工具 · 联动组当前（新浪）板块里的票与最新涨停标记（照复盘吧板块成分，数据来自新浪财经）',
          }),
      ),
      // 指数页（#2661）
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-day.title', message: '当日盘面' }),
        'cn-index-day',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-day.reference',
            message:
              'KATANA 内置分析工具 · 选中那天的涨跌家数、成交额与涨停跌停，往日按存档回算（照 tick-stock-panel 看板日期切换）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-daily.title', message: '日 K' }),
        'cn-index-daily',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-daily.reference',
            message:
              'KATANA 内置分析工具 · 联动品种的日 K，点一根换交易日（照 tick-stock-panel 指数页，数据来自腾讯 K 线）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-intraday.title', message: '分时（按日）' }),
        'cn-index-intraday',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-intraday.reference',
            message: 'KATANA 内置分析工具 · 联动品种在交易日那天的分时（照 tick-stock-panel 指数页，数据来自腾讯分时）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-compare.title', message: '分时对比' }),
        'cn-index-compare',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-compare.reference',
            message: 'KATANA 内置分析工具 · 四只指数在交易日那天的涨跌幅叠加与强弱（照复盘吧四分时，数据来自腾讯分时）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-hot-overview.title', message: '热点概览' }),
        'cn-hot-overview',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-hot-overview.reference',
            message:
              'KATANA 内置分析工具 · 上证分时加每分钟成交额，板块异动在那一分钟立旗（板块、涨跌幅、龙头股），点旗联动板块（口径照通达信在线说明书 7-2 板块攻击图）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-earning-effect.title', message: '赚钱效应' }),
        'cn-earning-effect',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-earning-effect.reference',
            message:
              'KATANA 内置分析工具 · 涨停对比、昨日涨停股平均涨幅与分段、市值分档涨幅与 30 日曲线（口径照通达信在线说明书 6-15）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-strength.title', message: '强弱对比' }),
        'cn-strength',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-strength.reference',
            message:
              'KATANA 内置分析工具 · 技术面与资金面各 1 到 10 分、强弱势家数（口径照通达信在线说明书 6-15 与 TSP）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-short-term.title', message: '短线情绪' }),
        'cn-short-term',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-short-term.reference',
            message:
              'KATANA 内置分析工具 · 昨日大涨股今日平均涨跌幅、大肉、大面、压力高度（口径照通达信在线说明书 7-3）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-review-regime.title', message: '市场环境' }),
        'cn-review-regime',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-review-regime.reference',
            message:
              'KATANA 内置分析工具 · 情绪分曲线与档位色带、涨停数、六个周期阶段、梯队五项与历史分位（照 TSP 市场环境页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-top-concepts.title', message: '前三概念' }),
        'cn-top-concepts',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-top-concepts.reference',
            message: 'KATANA 内置分析工具 · 当天涨幅最高的三个概念板块（东方财富）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-real-heat.title', message: '市场真实热度' }),
        'cn-real-heat',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-real-heat.reference',
            message: 'KATANA 内置分析工具 · 未实装：口径与来源还没有，只写原因',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rotation.title', message: '板块盘中轮动' }),
        'cn-board-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rotation.reference',
            message:
              'KATANA 内置分析工具 · 板块盘中净流入与涨跌幅曲线、切换走势与盘中板块榜，可重放（照复盘吧盘中资金动向与 TSP 板块切换，数据是本机存的新浪板块资金流向分钟快照）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-money-shift.title', message: '资金轮动' }),
        'cn-money-shift',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-money-shift.reference',
            message:
              'KATANA 内置分析工具 · 框一段时间看板块净流入从哪边到哪边，可拖可重放（照复盘吧盘中资金动向、板块联动与 TSP 板块切换，数据是本机存的新浪板块资金流向分钟快照）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-ladder-replay.title', message: '连板回放' }),
        'cn-ladder-replay',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-ladder-replay.reference',
            message:
              'KATANA 内置分析工具 · 拖动时间，回看一天里连板梯队的变化（照 TSP 连板梯队与复盘吧盘面梳理、个股梳理，时刻来自东方财富盘口异动与涨停池）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-quadrant.title', message: '板块强弱图' }),
        'cn-board-quadrant',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-quadrant.reference',
            message:
              'KATANA 内置分析工具 · 板块四象限：横着比大盘强弱、竖着在变强还是变弱，拖日期看怎么转（带 TSP 的轮动信号，照复盘吧往回翻日期、点板块看票；数据跟「板块涨幅轮动」同一份）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-next-seal.title', message: '明日连板概率' }),
        'cn-next-seal',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-next-seal.reference',
            message:
              'KATANA 内置分析工具 · 今天涨停的个股按封板时刻和封单占流通盘的比例排开，框选后看过去一年次日再涨停的比例（带 TSP 的晋级率，参照复盘吧「昨日计划今日核对」验证准不准）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction-hold.title', message: '涨停留存' }),
        'cn-auction-hold',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction-hold.reference',
            message:
              'KATANA 内置分析工具 · 集合竞价里挂在涨停价上的票，拖 9:15 到 9:25 看谁掉了（带 TSP「竞价异动」的事后对照，照复盘吧竞价按昨天几板分开；数据是本机服务每分钟存的）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-near-limit.title', message: '临近涨停' }),
        'cn-near-limit',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-near-limit.reference',
            message:
              'KATANA 内置分析工具 · 离涨停价只差一点、还没封住的票，拖门槛和时间看谁冲上去了（价格来自腾讯公开行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-lanes.title', message: '题材龙头' }),
        'cn-theme-lanes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-lanes.reference',
            message:
              'KATANA 内置分析工具 · 涨停按题材分成跑道，拖动时间看谁先封板、谁跟进（涨停原因来自同花顺公开网页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-outcome.title', message: '打板盈亏' }),
        'cn-seal-outcome',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-outcome.reference',
            message: 'KATANA 内置分析工具 · 封板时刻对赚了多少，框一段时间看结果（涨停池来自东方财富公开网页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-up-list.title', message: '涨停明细' }),
        'cn-limit-up-list',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-up-list.reference',
            message: 'KATANA 内置分析工具 · 今天涨停与炸板的票一只一行，带分时小图与题材',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-strength.title', message: '概念强度' }),
        'cn-board-strength',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-strength.reference',
            message: 'KATANA 内置分析工具 · 概念或行业板块的领涨与领跌两榜、板块矩阵、龙头分拆解',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-formula-screen.title', message: '选股公式' }),
        'cn-formula-screen',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-formula-screen.reference',
            message:
              'KATANA 内置分析工具 · 18 条选股公式的卡片、策略池与合并结果，看每只票为什么命中（照复盘吧公式库与 tick-stock-panel 策略卡片，数据由本机存的全市场日线算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-financials.title', message: '财务分析' }),
        'cn-financials',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-financials.reference',
            message:
              'KATANA 内置分析工具 · 核心指标、三表与报告期对比，按公告日对齐（数据来自东方财富 F10 或自接的同形数据）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-technical-rating.title', message: '技术评级' }),
        'cn-technical-rating',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-technical-rating.reference',
            message:
              'KATANA 内置分析工具 · 联动品种 26 项技术指标的机械读数合成一个分数，可展开到每一项（照 TradingView Technical Ratings 的口径，由品种的 K 线现算）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-desk.title', message: '题材涨停' }),
        'cn-limit-desk',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-desk.reference',
            message: 'KATANA 内置分析工具 · 涨停按题材归卡（家数、最高板、首板、炸板、催化）与涨停瀑布图，可搜索',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-turnover-forecast.title', message: '预测成交' }),
        'cn-turnover-forecast',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-turnover-forecast.reference',
            message: 'KATANA 内置分析工具 · 两市成交额按近几日分时节奏估全天，附昨日涨停今日表现',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-key-news.title', message: '重点资讯' }),
        'cn-key-news',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-key-news.reference',
            message: 'KATANA 内置分析工具 · 快讯与公告去重后分出重点，首屏 6 张卡加更多，按来源、重点、自选与关键字筛',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-minute-signals.title', message: '分钟信号' }),
        'cn-minute-signals',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-minute-signals.reference',
            message:
              'KATANA 内置分析工具 · 一分钟 K 逐分钟的均价、涨跌幅、放量比、距高低与距涨停，条件回放写触发时刻、读数与依据（功能参照 tick-stock-panel 盘中信号）',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.quant.title', message: '量化' }),
    [
      ours(
        'backtest',
        () => i18n._({ id: 'panel.backtest.title', message: '图表脚本回测' }),
        () => i18n._({ id: 'panel.backtest.reference', message: 'KATANA 量化 · OpenMarket Strategy Tester' }),
      ),
      ours(
        'replayTrading',
        () => i18n._({ id: 'panel.replayTrading.title', message: '回放交易' }),
        () => i18n._({ id: 'panel.replayTrading.reference', message: 'KATANA 量化 · TradingView Replay Trading' }),
      ),
      ours(
        'today',
        () => i18n._({ id: 'panel.today.title', message: '今天怎么样' }),
        () => i18n._({ id: 'panel.today.reference', message: 'KATANA 量化 · 当日交易概览' }),
      ),
      ours(
        'riskBoard',
        () => i18n._({ id: 'panel.riskBoard.title', message: '风险看板' }),
        () => i18n._({ id: 'panel.riskBoard.reference', message: 'KATANA 量化 · 设计卡 RiskBoard' }),
      ),
      ours(
        'factorResearch',
        () => i18n._({ id: 'panel.factorResearch.title', message: '因子研究' }),
        () => i18n._({ id: 'panel.factorResearch.reference', message: 'KATANA 量化' }),
      ),
      searchable(
        ours(
          'runCenter',
          () => i18n._({ id: 'panel.runCenter.title', message: '运行中心' }),
          () => i18n._({ id: 'panel.runCenter.reference', message: 'KATANA 量化' }),
        ),
        () =>
          i18n._({
            id: 'panel.runCenter.keywords',
            message: '策略运行、运行策略、挂策略、启动策略、停止策略、自动交易、实盘、模拟盘',
          }),
      ),
      ours(
        'cnWatchRules',
        () => i18n._({ id: 'panel.cnWatchRules.title', message: 'A 股异动规则' }),
        () =>
          i18n._({ id: 'panel.cnWatchRules.reference', message: 'KATANA 量化 · 涨停、炸板、板块与封单的服务端提醒' }),
        ['cn'],
      ),
      ours(
        'whiteboard',
        () => i18n._({ id: 'panel.whiteboard.title', message: '研究白板' }),
        () =>
          i18n._({
            id: 'panel.whiteboard.reference',
            message: 'KATANA 研究 · Excalidraw 无限画布，AI 的内容先是建议（#319）',
          }),
      ),
      ours(
        'inbox',
        () => i18n._({ id: 'panel.inbox.title', message: '收件箱' }),
        () => i18n._({ id: 'panel.inbox.reference', message: 'KATANA · 参照 OpenAlice 收件箱（#1915）' }),
      ),
      ours(
        'dataStatus',
        () => i18n._({ id: 'panel.dataStatus.title', message: '数据' }),
        () =>
          i18n._({
            id: 'panel.dataStatus.reference',
            message: 'KATANA · 本地仓库的覆盖、缺口与取数（参照 tick-stock-panel 数据页，#2377）',
          }),
      ),
    ],
  ),
  group(
    () => i18n._({ id: 'panel.group.openalice.title', message: 'OpenAlice' }),
    [
      ours('aliceSession', () => i18n._({ id: 'panel.aliceSession.title', message: '会话' }), 'OpenAlice'),
      ours(
        'decisionQueue',
        () => i18n._({ id: 'panel.decisionQueue.title', message: '决策队列' }),
        () => i18n._({ id: 'panel.decisionQueue.reference', message: 'OpenAlice · 人工接受后才生效' }),
      ),
    ],
  ),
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

export function availableIn(entry: Pick<CatalogItem, 'markets'>, market: MarketScope): boolean {
  return market === 'all' || !entry.markets || entry.markets.includes(market)
}

/** 这一项为什么在添加组件的目录里是灰的（不可选）；能选是 null。市场不适用先于「已添加」：不适用的组件谈不上已添加。 */
export type CatalogOff = 'market' | 'singleton'

/**
 * 添加组件的目录里一项能不能选（#2348）。不适用的、单例已经有一份的照样列出来，只是置灰并写原因，不再滤掉（OKX 的做法，2026-11-26 实操）。
 * has 是「工作区里已经有这一项」（catalog-view 的 catalogKey 认）；没有工作区信息（单测、别处借用目录）就不判已添加。
 */
export function catalogOff(
  item: Pick<CatalogItem, 'markets' | 'singleton'>,
  market: MarketScope,
  has: boolean,
): CatalogOff | null {
  if (!availableIn(item, market)) return 'market'
  return item.singleton && has ? 'singleton' : null
}

/** 留下 keep 认的条目；空分组与多余分隔线一并去掉。 */
function pruneCatalog(entries: readonly CatalogEntry[], keep: (item: CatalogItem) => boolean): CatalogEntry[] {
  const kept: CatalogEntry[] = []
  for (const entry of entries) {
    if (entry.type === 'item') {
      if (keep(entry.item)) kept.push(entry)
    } else if (entry.type === 'group') {
      const children = pruneCatalog(entry.entries, keep)
      if (children.length) kept.push(group(entry.title, children))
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
  // #2983 订单簿内切换 Delta 和 DOM。保留原面板登记与已有工作区，新建只给一个入口。
  const insideBook = isBuilt('orderBook')
  return pruneCatalog(entries, (item) => {
    if (insideBook && (item.kind === 'bookDelta' || item.kind === 'dom')) return false
    return !isProd || isBuilt(item.kind)
  })
}
