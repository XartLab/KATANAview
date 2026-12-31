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
    () => i18n._({ id: 'panel.web.reference', message: '网页小组件' }),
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
            message: '随应用打包的用户文档（应用内版）',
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
        () => i18n._({ id: 'panel.symbolDetails.reference', message: 'Watchlist 下方的品种详情区' }),
      ),
      ours(
        'tickerTape',
        () => i18n._({ id: 'panel.tickerTape.title', message: '跑马灯' }),
        () => i18n._({ id: 'panel.tickerTape.reference', message: 'Ticker Tape 小组件' }),
      ),
      ours(
        'multiMinute',
        () => i18n._({ id: 'panel.multiMinute.title', message: '多股分时' }),
        () =>
          i18n._({
            id: 'panel.multiMinute.reference',
            message: '自选分组并排的今日分时，支持多股同列和多图布局',
          }),
      ),
      ours(
        'extensionWidget',
        () => i18n._({ id: 'panel.extensionWidget.title', message: '扩展部件' }),
        () =>
          i18n._({
            id: 'panel.extensionWidget.reference',
            message: '扩展包自带的前端部件，在沙箱里运行',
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
            message: 'Pine 编辑器',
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
              message: '按规则选好股票、写好草稿单，点了确认才下到本机的 A 股模拟账户',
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
            message: 'Market Depth：买卖两侧的累计挂单量',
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
            message: '联动品种的最新价、涨跌、波动和最大回撤',
          }),
      ),
      tool(
        () => i18n._({ id: 'panel.analysis-tool.watchlist-risk.title', message: '自选的波动与回撤' }),
        'watchlist-risk',
        () =>
          i18n._({
            id: 'panel.analysis-tool.watchlist-risk.reference',
            message: '自选列表里每个品种的涨跌、波动和最大回撤',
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
            message: '自选列表里每个品种的区间涨跌和逐根波动',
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
            message: '缺口回补、前日高低突破、当天收阳的历史频率，带有样本数和 95% 区间',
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
            message: '再平衡卡：目标组合与当前组合对比',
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
        () => i18n._({ id: 'panel.scriptScreener.reference', message: 'Pine 脚本筛选器' }),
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
            message: 'A 股主要指数的点位、涨跌幅和成交额',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-breadth.title', message: '市场宽度' }),
        'cn-market-breadth',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-breadth.reference',
            message: '主要指数、市场全景条、情绪分和六个维度',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-stats.title', message: '大盘指标' }),
        'cn-market-stats',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-stats.reference',
            message: '涨平跌和强弱势比例条、平均涨跌和中位涨跌、涨跌超过 5% 的家数、换手与量比，看往日数据',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-trend.title', message: '趋势强度' }),
        'cn-market-trend',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-trend.reference',
            message: '站上均线的占比、60 日新高和新低的逐日走势与逐日表',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-pulse.title', message: '市场全景' }),
        'cn-market-pulse',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-pulse.reference',
            message: '把涨跌家数、涨停、炸板、跌停、最高板、成交额和涨跌分布合成一条',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-focus-today.title', message: '今天看什么' }),
        'cn-focus-today',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-focus-today.reference',
            message: '涨停最多的题材和领头两只票的日 K，是「盘前盘中盘后」盘前页的主格',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-prev-today.title', message: '昨天涨停的' }),
        'cn-prev-today',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-prev-today.reference',
            message: '昨天涨停的股票按板数分档，底色深浅按今天涨跌来分',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-recap-head.title', message: '收盘一览' }),
        'cn-recap-head',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-recap-head.reference',
            message: '盘后页的报头：一排收盘数字带着近 20 天的小柱图，一天分五段看看每段封住几只',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-desk-pulse.title', message: '全景与情绪' }),
        'cn-desk-pulse',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-desk-pulse.reference',
            message: '盘中页的报头：市场全景条和情绪分并排显示在一条里',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-breadth-distribution.title', message: '涨跌分布' }),
        'cn-breadth-distribution',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-breadth-distribution.reference',
            message: '当天全市场的涨跌幅分布柱状图，市场宽度里只保留这一块',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-breadth-day.title', message: '涨跌分布（按日）' }),
        'cn-breadth-day',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-breadth-day.reference',
            message: '选一个交易日，看本机存档的涨跌家数和涨跌幅分布',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-ladder.title', message: '涨停梯队' }),
        'cn-limit-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-ladder.reference',
            message: '涨停股按连板数分组',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-ladder-groups.title', message: '连板梯队' }),
        'cn-ladder-groups',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-ladder-groups.reference',
            message: '涨停梯队不画最高板和封板率，适合报头已有这两个数的看板',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-pool.title', message: '最强题材' }),
        'cn-theme-pool',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-pool.reference',
            message: '题材卡和池子明细，点一个题材就只看这个题材',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-times.title', message: '封板时点分布' }),
        'cn-seal-times',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-times.reference',
            message: '今天封住的股票按首封时刻每半小时分一档',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-fear-greed.title', message: '恐贪指数' }),
        'cn-fear-greed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-fear-greed.reference',
            message: '情绪总分当作恐惧贪婪读数看，带着档位和六个维度',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-quotes.title', message: '行情明细' }),
        'cn-quotes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-quotes.reference',
            message: '全市场行情全表，点表头就能排序，也可以只看一个交易所',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-pools.title', message: '涨停池' }),
        'cn-limit-pools',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-pools.reference',
            message: '涨停、炸板、跌停和昨日涨停的四个池子',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-book.title', message: '封板盘口' }),
        'cn-seal-book',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-book.reference',
            message: '涨停池、跌停池用五档数据修正封板的真假、封单额和封单量、骤减与炸板翘板',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-hot-boards.title', message: '热门板块' }),
        'cn-hot-boards',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-hot-boards.reference',
            message: '概念和行业板块按涨跌幅排序',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-changes.title', message: '盘中异动' }),
        'cn-market-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-changes.reference',
            message: '涨停、炸板、翘板、跌停、新高、新低和放量信号的聚合，可以切换到盘口异动时间流',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger.title', message: '龙虎榜' }),
        'cn-dragon-tiger',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger.reference',
            message: '上榜个股的一排席位，报头显示机构和北向净买入，可按封板、营业部净买卖、合力和机构筛选',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-traders.title', message: '龙虎榜席位榜' }),
        'cn-dragon-tiger-traders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-traders.reference',
            message: '当天上榜的每个席位碰过几只股票，还有买卖情况和净额',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-seats.title', message: '龙虎榜席位' }),
        'cn-dragon-tiger-seats',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-seats.reference',
            message: '联动品种的买卖前五席位',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-top.title', message: '龙虎榜 Top5' }),
        'cn-dragon-tiger-top',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-top.reference',
            message: '机构净买入前五的股票和营业部净买入前五的席位，还有营业部碰过的股票',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dragon-tiger-seat-view.title', message: '龙虎榜席位透视' }),
        'cn-dragon-tiger-seat-view',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dragon-tiger-seat-view.reference',
            message: '一个营业部当天的股票、近三个月的战绩、近 30 天的上榜记录，不编游资外号',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-fund-flow.title', message: '资金流向' }),
        'cn-fund-flow',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-fund-flow.reference',
            message: '行业和概念板块的资金净流入排行',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-stock-flow.title', message: '个股资金' }),
        'cn-stock-flow',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-stock-flow.reference',
            message: '个股主力资金净流入和净流出排行（数据来自新浪）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-popularity.title', message: '人气榜' }),
        'cn-popularity',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-popularity.reference',
            message: '一小时热度排前 100 的股票，带着几天几板和所属概念（数据来自同花顺热榜）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-soaring.title', message: '飙升榜' }),
        'cn-soaring',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-soaring.reference',
            message: '一小时里热度升得最快的股票（数据来自同花顺热榜）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-intraday.title', message: '分时' }),
        'cn-intraday',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-intraday.reference',
            message: '四个指数的分时和两市成交今昨对比（数据来自腾讯分时）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-news.title', message: '大盘直播' }),
        'cn-news',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-news.reference',
            message: '7×24 财经快讯，新的在上面（数据来自金十、财联社和东方财富）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-gainers.title', message: '涨幅榜' }),
        'cn-gainers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-gainers.reference',
            message: '全市场涨幅前 50',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-losers.title', message: '跌幅榜' }),
        'cn-losers',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-losers.reference',
            message: '全市场跌幅前 50',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-amount.title', message: '成交额榜' }),
        'cn-amount',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-amount.reference',
            message: '全市场成交额前 50',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-turnover.title', message: '换手榜' }),
        'cn-turnover',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-turnover.reference',
            message: '全市场换手率前 50',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-strip.title', message: '市场状态' }),
        'cn-market-strip',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-strip.reference',
            message: '一排大号数字：指数、涨平跌、涨停炸板跌停、封板率、成交额和情绪',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-themes.title', message: '题材热点' }),
        'cn-themes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-themes.reference',
            message: '涨停按题材归并计数，带有最高板和龙头',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-rotation.title', message: '题材轮动' }),
        'cn-theme-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-rotation.reference',
            message: '题材与最近 5 个交易日涨停只数的矩阵',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rank.title', message: '板块排行' }),
        'cn-board-rank',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rank.reference',
            message: '板块按涨跌幅排序，带着领涨股',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-up-feed.title', message: '最新涨停' }),
        'cn-limit-up-feed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-up-feed.reference',
            message: '涨停的时间流，带有几天几板和涨停原因',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-resealed.title', message: '回封' }),
        'cn-resealed',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-resealed.reference',
            message: '开板后又回封的涨停股票',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-broken-drop.title', message: '炸板回落' }),
        'cn-broken-drop',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-broken-drop.reference',
            message: '炸板后回落最深的票',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-speed-up.title', message: '涨速' }),
        'cn-speed-up',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-speed-up.reference',
            message: '全市场 5 分钟涨幅排行',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-speed-down.title', message: '跌速' }),
        'cn-speed-down',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-speed-down.reference',
            message: '全市场 5 分钟跌幅排行',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-rocket-changes.title', message: '拉升异动' }),
        'cn-rocket-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-rocket-changes.reference',
            message: '盘口异动中的火箭发射和快速反弹',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-dive-changes.title', message: '跳水异动' }),
        'cn-dive-changes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-dive-changes.reference',
            message: '盘口异动中的加速下跌和高台跳水',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sector-map.title', message: '行业云图' }),
        'cn-sector-map',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sector-map.reference',
            message: '行业板块的云图',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-concept-map.title', message: '概念云图' }),
        'cn-concept-map',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-concept-map.reference',
            message: '概念板块的云图',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-big-orders.title', message: '大单异动' }),
        'cn-big-orders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-big-orders.reference',
            message: '盘中大单异动的时间流',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-overseas.title', message: '隔夜外盘' }),
        'cn-overseas',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-overseas.reference',
            message: '美股、港股、亚太、外盘期货和 VIX，每项都写明报价时刻',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-global-indices.title', message: '全球指数' }),
        'cn-global-indices',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-global-indices.reference',
            message: '中国、亚洲、美洲和欧非的主要指数（数据来自腾讯和新浪行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-futures.title', message: '期货涨幅' }),
        'cn-futures',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-futures.reference',
            message: '国内期货主连按今天、3 日和 7 日的涨幅排序（数据来自新浪行情）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-futures-oi.title', message: '期指持仓' }),
        'cn-futures-oi',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-futures-oi.reference',
            message: '中金所股指期货会员持仓的排名和增减变化',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-announcements.title', message: '公告与增减持' }),
        'cn-announcements',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-announcements.reference',
            message: '上市公司公告和增减持消息，新的在上面（数据来自巨潮资讯）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-reminders.title', message: '今日重要提醒' }),
        'cn-reminders',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-reminders.reference',
            message: '公告里的退市风险、监管、异常波动、停复牌和增减持，按类别分组可搜索，写清读取时刻和查没查完',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-events.title', message: 'A 股事件日历' }),
        'cn-events',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-events.reference',
            message: '限售解禁、新股、分红送转、业绩预约和停复牌，按交易日排成两周',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction.title', message: '竞价' }),
        'cn-auction',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction.reference',
            message: '竞价榜带有题材、层级、走势和当日、次日收益，看竞价强的票后来怎样',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction-score.title', message: '竞价评分' }),
        'cn-auction-score',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction-score.reference',
            message: '竞价按可改的规则打分，分成四档，带高开波动和放量高开徽记（规则自定，未历史校准）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sentiment-history.title', message: '情绪走势' }),
        'cn-sentiment-history',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sentiment-history.reference',
            message: '每日高度、压力高度、大面、大肉、涨跌停、炸板、封板率等，可叠指数日 K，点数看是哪几只票',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-phase.title', message: '情绪周期' }),
        'cn-market-phase',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-phase.reference',
            message: '从冰点到高潮的周期阶段和驱动量',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-mainline.title', message: '市场主线' }),
        'cn-mainline',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-mainline.reference',
            message: '按题材聚合涨停梯队，再按主线分给它们排个名',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-day-ladder.title', message: '日线梯队' }),
        'cn-day-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-day-ladder.reference',
            message: '由日线推算的连板和连跌梯队',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rank-rotation.title', message: '板块涨幅轮动' }),
        'cn-board-rank-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rank-rotation.reference',
            message: '板块每天的涨幅排名和轮动信号',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-members.title', message: '题材成分' }),
        'cn-theme-members',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-members.reference',
            message: '联动板块的成分股',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-abnormal-edge.title', message: '异动边缘' }),
        'cn-abnormal-edge',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-abnormal-edge.reference',
            message: '离交易所异常波动阈值最近的票',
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
            message: '今昨两天指数、成交额、涨跌家数、涨停跌停、炸板率、连板、赚钱效应和温度并排，带差值和好坏',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-market-regime.title', message: '环境总览' }),
        'cn-market-regime',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-market-regime.reference',
            message: '环境综合分和五档评分、情绪周期阶段、四个子分与「然后呢」',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-trend.title', message: '环境走势' }),
        'cn-regime-trend',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-trend.reference',
            message: '综合分走势、情绪周期阶段色带、涨停、跌停和梯队分项走势',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-ladder.title', message: '梯队五项' }),
        'cn-regime-ladder',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-ladder.reference',
            message: '梯队五项当天的数值和百分位',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-regime-phases.title', message: '阶段规律' }),
        'cn-regime-phases',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-regime-phases.reference',
            message: '情绪周期各阶段有几段、平均多少天、最长多少天，还有每段的起止时间',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-similar-days.title', message: '历史上类似的日子' }),
        'cn-similar-days',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-similar-days.reference',
            message: '当天的情绪指标在存档里找接近的交易日，看看它们次日的涨停、炸板和溢价情况',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-period-rank.title', message: '区间涨跌' }),
        'cn-period-rank',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-period-rank.reference',
            message: '5、10、20、30、60 日的涨幅榜和跌幅榜',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-rps.title', message: 'RPS 强度' }),
        'cn-rps',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-rps.reference',
            message: '50、120、250 日相对强度，三线变红没有，还有今天新入池和出池的',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-new-high.title', message: '百日新高' }),
        'cn-new-high',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-new-high.reference',
            message: '当天收盘创了 100 个交易日新高的股票（数据由本机存的全市场日线算出）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-bull-history.title', message: '历史牛股' }),
        'cn-bull-history',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-bull-history.reference',
            message: '日线存档里 10、20、60 日最大涨幅的票，启动见顶、涨停路径、题材与同期对照',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-sina-boards.title', message: '新浪板块' }),
        'cn-sina-boards',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-sina-boards.reference',
            message: '新浪的行业和概念板块涨跌、资金净流入情况，点一行就能联动看它的成分股',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-members.title', message: '板块成分' }),
        'cn-board-members',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-members.reference',
            message: '联动组当前板块里的票和最新涨停标记',
          }),
      ),
      // 指数页（#2661）
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-day.title', message: '当日盘面' }),
        'cn-index-day',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-day.reference',
            message: '选中那天的涨跌家数、成交额、涨停和跌停，往日按存档回算',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-daily.title', message: '日 K' }),
        'cn-index-daily',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-daily.reference',
            message: '联动品种的日 K，点一根可以换交易日',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-intraday.title', message: '分时（按日）' }),
        'cn-index-intraday',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-intraday.reference',
            message: '联动品种在交易日当天的分时',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-index-compare.title', message: '分时对比' }),
        'cn-index-compare',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-index-compare.reference',
            message: '四只指数在某个交易日的涨跌幅叠加在一起，再看谁强谁弱（数据来自腾讯分时）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-hot-overview.title', message: '热点概览' }),
        'cn-hot-overview',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-hot-overview.reference',
            message: '上证分时和每分钟成交额，板块异动的那分钟立旗（板块、涨跌幅、龙头股），点旗联动看板块',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-earning-effect.title', message: '赚钱效应' }),
        'cn-earning-effect',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-earning-effect.reference',
            message: '涨停对比、昨日涨停股的平均涨幅和分段、市值分档涨幅与 30 日曲线',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-strength.title', message: '强弱对比' }),
        'cn-strength',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-strength.reference',
            message: '技术面和资金面各打 1–10 分，还有强势和弱势的家数',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-short-term.title', message: '短线情绪' }),
        'cn-short-term',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-short-term.reference',
            message: '昨天大涨的股票今天平均涨跌幅如何，还有大肉、大面和压力高度',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-review-regime.title', message: '市场环境' }),
        'cn-review-regime',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-review-regime.reference',
            message: '情绪分曲线和档位色带、涨停数、六个周期阶段、梯队五项和历史分位',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-top-concepts.title', message: '前三概念' }),
        'cn-top-concepts',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-top-concepts.reference',
            message: '当天涨幅最高的三个概念板块（来自东方财富）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-real-heat.title', message: '市场真实热度' }),
        'cn-real-heat',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-real-heat.reference',
            message: '未实装：口径和来源没定，只写原因',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-rotation.title', message: '板块盘中轮动' }),
        'cn-board-rotation',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-rotation.reference',
            message: '板块盘中净流入和涨跌幅曲线、走势切换和盘中板块榜，还可以重放',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-money-shift.title', message: '资金轮动' }),
        'cn-money-shift',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-money-shift.reference',
            message: '框选一段时间，就能看板块净流入从哪边流到哪边，可以拖动也可以重放',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-ladder-replay.title', message: '连板回放' }),
        'cn-ladder-replay',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-ladder-replay.reference',
            message: '拖动时间就能回看一天里连板梯队怎么变（时刻来自东方财富盘口异动和涨停池）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-quadrant.title', message: '板块强弱图' }),
        'cn-board-quadrant',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-quadrant.reference',
            message: '板块四象限：横着比跟大盘比谁强，竖着看是在变强还是变弱，拖日期能看它们怎么转',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-next-seal.title', message: '明日连板概率' }),
        'cn-next-seal',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-next-seal.reference',
            message: '今天涨停的个股按封板时刻和封单占流通盘的比例排开，框选后能看过去一年次日再涨停的比例',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-auction-hold.title', message: '涨停留存' }),
        'cn-auction-hold',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-auction-hold.reference',
            message: '竞价时挂在涨停价上的票，拖动 9:15 到 9:25，看谁掉队了',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-near-limit.title', message: '临近涨停' }),
        'cn-near-limit',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-near-limit.reference',
            message: '离涨停价只差一点、还没封住的票，可以拖动门槛和时间，看谁冲上去了',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-theme-lanes.title', message: '题材龙头' }),
        'cn-theme-lanes',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-theme-lanes.reference',
            message: '涨停按题材分成跑道，拖动时间看谁先封板、谁跟进（涨停原因来自同花顺）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-seal-outcome.title', message: '打板盈亏' }),
        'cn-seal-outcome',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-seal-outcome.reference',
            message: '封板时刻和赚了多少钱的关系，框选一段时间就能看结果（涨停池来自东方财富公开网页）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-up-list.title', message: '涨停明细' }),
        'cn-limit-up-list',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-up-list.reference',
            message: '今天涨停和炸板的股票一只一行，带着分时小图和题材',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-board-strength.title', message: '概念强度' }),
        'cn-board-strength',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-board-strength.reference',
            message: '概念和行业板块的领涨榜、领跌榜，板块矩阵和龙头分拆解',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-formula-screen.title', message: '选股公式' }),
        'cn-formula-screen',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-formula-screen.reference',
            message: '18 条选股公式的卡片、策略池和合并结果，能看每只股票为什么命中',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-financials.title', message: '财务分析' }),
        'cn-financials',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-financials.reference',
            message: '核心指标、三张表和报告期对比，按公告日对齐（数据来自东方财富 F10）',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-technical-rating.title', message: '技术评级' }),
        'cn-technical-rating',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-technical-rating.reference',
            message: '把联动品种的 26 项技术指标读数合成一个分数，可以展开看每一项',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-limit-desk.title', message: '题材涨停' }),
        'cn-limit-desk',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-limit-desk.reference',
            message: '涨停按题材归卡（家数、最高板、首板、炸板、催化）与涨停瀑布图，可搜索',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-turnover-forecast.title', message: '预测成交' }),
        'cn-turnover-forecast',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-turnover-forecast.reference',
            message: '按近几日分时节奏估算两市全天成交额，附带昨天涨停的股票今天表现如何',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-key-news.title', message: '重点资讯' }),
        'cn-key-news',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-key-news.reference',
            message: '快讯和公告去重后分出重点，首屏 6 张卡片，还可以按来源、重点、自选和关键字筛选',
          }),
      ),
      cnTool(
        () => i18n._({ id: 'panel.analysis-tool.cn-minute-signals.title', message: '分钟信号' }),
        'cn-minute-signals',
        () =>
          i18n._({
            id: 'panel.analysis-tool.cn-minute-signals.reference',
            message: '一分钟 K 线逐分钟的均价、涨跌幅、放量比、距高点低点和距涨停，条件回放写触发、读数和依据',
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
        () => i18n._({ id: 'panel.backtest.reference', message: '策略回测' }),
      ),
      ours(
        'replayTrading',
        () => i18n._({ id: 'panel.replayTrading.title', message: '回放交易' }),
        () => i18n._({ id: 'panel.replayTrading.reference', message: '回放交易' }),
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
            message: 'Excalidraw 无限画布，AI 的内容先只是建议',
          }),
      ),
      ours(
        'inbox',
        () => i18n._({ id: 'panel.inbox.title', message: '收件箱' }),
        () => i18n._({ id: 'panel.inbox.reference', message: '收件箱' }),
      ),
      ours(
        'dataStatus',
        () => i18n._({ id: 'panel.dataStatus.title', message: '数据' }),
        () =>
          i18n._({
            id: 'panel.dataStatus.reference',
            message: 'KATANA · 本地仓库的覆盖、缺口与取数',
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
