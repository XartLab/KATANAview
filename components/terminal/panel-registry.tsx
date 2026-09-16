// 面板清单（PanelSpec）注册表：从 spec 数组推导全部接线（type union / META / 命令映射 / 渲染查找）。
// dashboard.tsx 只消费这个模块——加一个面板 = 在下面加一行 import + 一行数组条目 + 面板文件自己的 spec。
// 词汇见仓根 CONTEXT.md「面板清单 / 面板实例」。

import type { ComponentType } from 'react'
import { generateSeries, type IndexQuote, type MarketUniverse, type NewsItem, type Quote } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
import type { PanelMeta, PanelSpec } from '@/lib/panel-spec'
import type { ExecutionGateway } from '@/lib/execution-gateway'

import { WATCHLIST_SPEC } from './watchlist'
import { PRICE_CHART_SPEC } from './price-chart'
import { ORDER_BOOK_SPEC } from './panels/order-book'
import { TAPE_SPEC } from './panels/tape'
import { TICK_STREAM_SPEC } from './panels/tick-stream'
import { DEPTH_PROFILE_SPEC } from './panels/depth-profile'
import { FOOTPRINT_SPEC } from './panels/footprint'
import { TPO_PROFILE_SPEC } from './panels/tpo-profile'
import { LIQUIDITY_HEATMAP_SPEC } from './panels/liquidity-heatmap'
import { LIQUIDATION_HEATMAP_SPEC } from './panels/liquidation-heatmap'
import { NEWS_FEED_SPEC } from './news-feed'
import { SCREENER_SPEC } from './panels/screener'
import { OPTION_CHAIN_SPEC } from './panels/option-chain'
import { AI_ANALYSIS_SPEC } from './panels/ai-analysis'
import { PREDICTION_MARKETS_SPEC } from './panels/prediction-markets'
import { POSITIONS_ORDERS_SPEC } from './panels/positions-orders'
import { TRADE_TICKET_SPEC } from './panels/trade-ticket'
import { ALERTS_SPEC } from './panels/alerts'
import { HEATMAP_SPEC } from './panels/heatmap'
import { TV_TERMINAL_SPEC } from './panels/tv-terminal'
import { BACKTEST_SPEC } from './panels/backtest'
import { VIZ_GALLERY_SPEC } from './panels/viz-gallery'
import { FINANCIALS_SPEC } from './panels/financials'
import { FUNDAMENTAL_METRICS_SPEC } from './panels/fundamental-metrics'
import { SHAREHOLDING_SPEC } from './panels/shareholding'
import { DIVIDENDS_SPEC } from './panels/dividends'
import { SENTIMENT_SPEC } from './panels/sentiment'
import { EVENT_CALENDAR_SPEC } from './panels/event-calendar'
import { SECTOR_ROTATION_SPEC } from './panels/sector-rotation'
import { CONCEPT_MEMBERSHIP_SPEC } from './panels/concept-membership'
import { LIMIT_UP_LADDER_SPEC } from './panels/limit-up-ladder'
import { POKIE_TICKER_SPEC } from './panels/pokie-ticker'
import { OPTIONS_ANALYTICS_SPEC } from './panels/options-analytics'
import { PORTFOLIO_ANALYTICS_SPEC } from './panels/portfolio-analytics'
import { CORRELATION_SPEC } from './panels/correlation'
import { STRESS_TEST_SPEC } from './panels/stress-test'
import { INTEL_TIMELINE_SPEC } from './panels/intel-timeline'
import { FX_MONITOR_SPEC } from './panels/fx-monitor'
import { JOURNAL_SPEC } from './panels/journal'
import { WEB_EMBED_SPEC } from './panels/web-embed'
import { VBT_TEARSHEET_SPEC } from './panels/vbt-tearsheet'
import { VBT_SWEEP_SPEC } from './panels/vbt-sweep'
import { VBT_MONTHLY_SPEC } from './panels/vbt-monthly'
import { VBT_MAE_MFE_SPEC } from './panels/vbt-maemfe'
import { EVIDENCE_COMPACT_SPEC } from './panels/evidence-compact'
import { FLOW_SUMMARY_SPEC } from './panels/flow-summary'
import { ORDERFLOW_CHART_SPEC } from './panels/orderflow-chart'
import { HOTKEY_CENTER_SPEC } from './panels/hotkey-center'
import { HotkeyRegistry } from '@/lib/hotkey-registry'
import { ORDERFLOW_DEBUG_SPEC } from './panels/orderflow-debug'
import { MARKET_OVERVIEW_SPEC } from './panels/market-overview'
import { INDEX_STRIP_SPEC } from './panels/index-strip'
import { MARKET_SCAN_SPEC } from './panels/market-scan'
import { TV_SYMBOL_INFO_SPEC } from './panels/tv-symbol-info'
import { TV_COMPANY_PROFILE_SPEC } from './panels/tv-company-profile'
import { TV_FUNDAMENTAL_DATA_SPEC } from './panels/tv-fundamental-data'
import { TV_TOP_STORIES_SPEC } from './panels/tv-top-stories'
import { TV_ECONOMIC_CALENDAR_SPEC } from './panels/tv-economic-calendar'
import { TV_MARKET_OVERVIEW_SPEC } from './panels/tv-market-overview'
import { TV_STOCK_HEATMAP_SPEC } from './panels/tv-stock-heatmap'
import { TV_CRYPTO_HEATMAP_SPEC } from './panels/tv-crypto-heatmap'
import { TV_TICKER_TAG_SPEC } from './panels/tv-ticker-tag'
import { TV_MINI_CHART_SPEC } from './panels/tv-mini-chart'
import { ABNORMAL_MOVES_SPEC } from './panels/abnormal-moves'
import { MARKET_REGIME_SPEC } from './panels/market-regime'
import { resolveInstanceSymbol, type GroupQuoteMap } from './link-groups'
import type { AlternativeDataStore } from './alternative-data-context'

// 全部面板清单（PanelSpec）数组——顺序与迁移前 PANEL_META / renderPanel 一致，纯为方便 diff 审阅
export const PANEL_SPECS = [
  WATCHLIST_SPEC,
  PRICE_CHART_SPEC,
  ORDER_BOOK_SPEC,
  TAPE_SPEC,
  TICK_STREAM_SPEC,
  DEPTH_PROFILE_SPEC,
  FOOTPRINT_SPEC,
  TPO_PROFILE_SPEC,
  LIQUIDITY_HEATMAP_SPEC,
  LIQUIDATION_HEATMAP_SPEC,
  NEWS_FEED_SPEC,
  SCREENER_SPEC,
  OPTION_CHAIN_SPEC,
  AI_ANALYSIS_SPEC,
  PREDICTION_MARKETS_SPEC,
  POSITIONS_ORDERS_SPEC,
  TRADE_TICKET_SPEC,
  ALERTS_SPEC,
  HEATMAP_SPEC,
  TV_TERMINAL_SPEC,
  BACKTEST_SPEC,
  VIZ_GALLERY_SPEC,
  FINANCIALS_SPEC,
  FUNDAMENTAL_METRICS_SPEC,
  SHAREHOLDING_SPEC,
  DIVIDENDS_SPEC,
  SENTIMENT_SPEC,
  EVENT_CALENDAR_SPEC,
  SECTOR_ROTATION_SPEC,
  CONCEPT_MEMBERSHIP_SPEC,
  LIMIT_UP_LADDER_SPEC,
  POKIE_TICKER_SPEC,
  OPTIONS_ANALYTICS_SPEC,
  PORTFOLIO_ANALYTICS_SPEC,
  CORRELATION_SPEC,
  STRESS_TEST_SPEC,
  INTEL_TIMELINE_SPEC,
  FX_MONITOR_SPEC,
  JOURNAL_SPEC,
  WEB_EMBED_SPEC,
  VBT_TEARSHEET_SPEC,
  VBT_SWEEP_SPEC,
  VBT_MONTHLY_SPEC,
  VBT_MAE_MFE_SPEC,
  EVIDENCE_COMPACT_SPEC,
  FLOW_SUMMARY_SPEC,
  ORDERFLOW_CHART_SPEC,
  HOTKEY_CENTER_SPEC,
  ORDERFLOW_DEBUG_SPEC,
  MARKET_OVERVIEW_SPEC,
  INDEX_STRIP_SPEC,
  MARKET_SCAN_SPEC,
  // CERE-357 补丁式追加：TradingView 官方 widget 首批复用面板（外部参考视图，不替代内部数据源）
  TV_SYMBOL_INFO_SPEC,
  TV_COMPANY_PROFILE_SPEC,
  TV_FUNDAMENTAL_DATA_SPEC,
  TV_TOP_STORIES_SPEC,
  TV_ECONOMIC_CALENDAR_SPEC,
  TV_MARKET_OVERVIEW_SPEC,
  TV_STOCK_HEATMAP_SPEC,
  TV_CRYPTO_HEATMAP_SPEC,
  TV_TICKER_TAG_SPEC,
  TV_MINI_CHART_SPEC,
  // CERE-399 R2-B：市场级 TSP 面板。这两个面板不绑单一交易品种，走 universe 级 A 股门控
  // （marketUniverseIncludesAShares），因此必须由 ctx.universe 显式喂当前工作区市场范围。
  ABNORMAL_MOVES_SPEC,
  MARKET_REGIME_SPEC,
] as const satisfies readonly PanelSpec[]

// ---------- 推导 1：PanelType union（从 spec 数组元素的 type 字段推导，新增面板无需手动扩展 union） ----------
export type PanelType = (typeof PANEL_SPECS)[number]['type']

// 联动组（link-group，issue #7 落地联动语义，详见 ./link-groups.ts 与仓根 CONTEXT.md「联动组/主组」）。
// null = 独立面板（不属于任何组，品种钉在自己的 PanelInstance.config.symbol 上）；
// 新建实例默认 'A'（主组，GO bar bare-symbol 与自选股点击的路由目标）。
export type LinkGroup = 'A' | 'B' | 'C' | 'D' | null

// 面板实例（PanelInstance）：工作区里的一个具体面板。
// containerId 指向所属的 PanelContainer（tab 组容器，见 panel-container.tsx）；
// 同一 containerId 下可堆叠多个实例（tab 栈），uniqueness 由 container 的 memberIds 顺序决定。
// config 按面板 spec 的 settings schema 存值（issue #8 设置抽屉消费），本片默认 {}。
export type PanelInstance = {
  id: string
  type: PanelType
  containerId: string
  group: LinkGroup
  config: Record<string, unknown>
}

// ---------- 推导 2：META 查找（label / icon / 尺寸 / lane），供网格布局与面板菜单使用 ----------
export const PANEL_META: Record<PanelType, PanelMeta> = Object.fromEntries(
  PANEL_SPECS.map((spec) => [spec.type, spec.meta]),
) as Record<PanelType, PanelMeta>

// quoteBound 查找（issue #7 面板头部组徽章 UI 消费）：只有 quoteBound:true 的面板类型才参与联动组，
// 非 quote-bound 面板（新闻/热键中心等）头部不显示组色点/品种，见 PanelContainer isQuoteBound(type)。
export const QUOTE_BOUND_TYPES: Record<PanelType, boolean> = Object.fromEntries(
  PANEL_SPECS.map((spec) => [spec.type, spec.quoteBound]),
) as Record<PanelType, boolean>

// ---------- 推导 3：命令别名 → 面板类型（供命令行 & 命令面板搜索共用） ----------
// 迁移前 COMMAND_PANELS 的 51 个别名逐条来自各 spec.commands 的展开；此处不做去重容错——
// 完整性测试（registry.test.ts）负责断言无碰撞。
export const COMMAND_PANELS: Record<string, PanelType> = Object.fromEntries(
  PANEL_SPECS.flatMap((spec) => spec.commands.map((code) => [code, spec.type])),
) as Record<string, PanelType>

export type PanelContext = {
  quotes: Quote[]
  indices: IndexQuote[]
  news: NewsItem[]
  predictions: PredictionMarket[]
  /** Shared alternative-data query/cache; NewsFeed and PriceChart never fetch the same slice themselves. */
  alternativeData?: AlternativeDataStore
  /** 联动组（A/B/C/D）当前品种表（issue #7）；quoteBound 面板不再吃单一全局 selectedQuote，
   *  改由 renderPanel 按各自 panel.group 从这张表（或独立面板自己的 config.symbol）解析。 */
  groupQuotes: GroupQuoteMap
  /** 全局入口（GO bar bare-symbol / 自选股·筛选器·热力图点击）永远只驱动 A 主组——
   *  语义见仓根 CONTEXT.md「主组(A 组)」，实现见 ./link-groups.ts routeGlobalEntrySymbol。 */
  onSelect: (s: string) => void
  /** HotkeyRegistry 当前快照（issue #20），仅热键中心面板消费；其余面板不感知本字段是否存在 */
  hotkeyRegistry?: HotkeyRegistry
  /** 热键中心面板"修改键位"提交回调；未传入时面板退化为只读展示 */
  onRebindHotkey?: (id: string, newKey: string | null) => void
  /** 每个 Terminal 唯一的执行权威；所有交易表面必须消费同一个实例。 */
  executionGateway: ExecutionGateway
  /** 当前工作区 id：TV 布局持久化按工作区分命名空间，工作区删除时随之清理 */
  workspaceId?: string
  /** 当前工作区的市场范围（CERE-399 R2-B）。市场级 TSP 面板不绑单一交易品种，
   *  门控只能按 universe 判定；缺省时 marketUniverseIncludesAShares 会按「含 A 股」
   *  兼容旧存档，因此调用方必须显式传入，否则加密/美股工作区会误调 TSP。 */
  universe?: MarketUniverse
}

// 面板自身当前应显示的品种：quoteBound 面板按 panel.group 解析（组内广播/独立隔离，issue #7）；
// 找不到对应 Quote 对象时兜底成 ctx.quotes[0]（防御性，正常路径下 group/独立品种总能在 quotes 里找到）。
function resolvePanelQuote(panel: PanelInstance, ctx: PanelContext): Quote {
  const fallback = ctx.quotes[0]
  const symbol = resolveInstanceSymbol(panel, ctx.groupQuotes, fallback?.symbol ?? '')
  return ctx.quotes.find((q) => q.symbol === symbol) ?? fallback
}

// ---------- 推导 4：渲染查找 ----------
// 大多数面板的 props 只由 quoteBound 决定（true → quote={按面板自身 group 解析的 Quote}，
// false → 无额外 ctx 字段），直接从 spec 推导即可；其余 6 个消费的是 ctx 里别的字段
// （quotes/news/predictions/onSelect 的具体组合），那是各自组件天生的多字段签名，不是
// "面板清单"契约要覆盖的东西——用一张小的显式适配表兜底，和当初 renderPanel switch 里这几个
// case 一一对应，其余全部走通用规则。
const CUSTOM_PROPS: Partial<
  Record<PanelType, (ctx: PanelContext, panel: PanelInstance, onClose: () => void) => Record<string, unknown>>
> = {
  watchlist: (ctx, panel, onClose) => ({
    quotes: ctx.quotes,
    selected: resolvePanelQuote(panel, ctx).symbol,
    onSelect: ctx.onSelect,
    onClose,
  }),
  news: (ctx, _panel, onClose) => ({ news: ctx.news, symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '', alternativeData: ctx.alternativeData, onClose }),
  chart: (ctx, panel, onClose) => ({ quote: resolvePanelQuote(panel, ctx), alternativeData: ctx.alternativeData, onClose }),
  // 筛选面板的 A 股门控同 concepts：取主组品种，非 A 股时面板显式「不适用」。
  screener: (ctx, _panel, onClose) => ({
    symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '',
    onSelect: ctx.onSelect,
    onClose,
  }),
  heatmap: (ctx, _panel, onClose) => ({ onSelect: ctx.onSelect, onClose }),
  // 轮动矩阵与涨停梯队都按主组品种做 A 股门控：非 A 股交易品种显式「不适用」，不读 TSP。
  rotation: (ctx, _panel, onClose) => ({ symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '', onClose }),
  limitup: (ctx, _panel, onClose) => ({
    symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '',
    onSelect: ctx.onSelect,
    onClose,
  }),
  prediction: (ctx, _panel, onClose) => ({ markets: ctx.predictions, onClose }),
  marketoverview: (ctx, _panel, onClose) => ({ quotes: ctx.quotes, onClose }),
  indexstrip: (ctx, _panel, onClose) => ({
    indices: ctx.indices,
    seriesBySymbol: new Map(ctx.indices.map((index) => [index.symbol, generateSeries(index.symbol, '1D', index.price)])),
    onClose,
  }),
  marketscan: (ctx, _panel, onClose) => ({
    symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '',
    onClose,
  }),
  // A 股门控需要当前主组品种：非 A 股交易品种时面板显式「不适用」，不读 TSP、不回落 fixture。
  concepts: (ctx, _panel, onClose) => ({
    symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '',
    onSelect: ctx.onSelect,
    onClose,
  }),
  // CERE-399 R2-B 市场级面板：门控走 universe 而非单一品种（marketUniverseIncludesAShares）。
  // 必须显式透传 ctx.universe —— 缺省会被当作「含 A 股」，加密/美股工作区就会误调 TSP。
  abnormal: (ctx, _panel, onClose) => ({
    universe: ctx.universe,
    onSelect: ctx.onSelect,
    onClose,
  }),
  regime: (ctx, _panel, onClose) => ({
    universe: ctx.universe,
    onSelect: ctx.onSelect,
    onClose,
  }),
  // 告警面板是 TSP 监控推送的订阅端：symbol 供 A 股门控判定，onSelect 让点击告警驱动主组。
  alerts: (ctx, _panel, onClose) => ({
    symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? '',
    onSelect: ctx.onSelect,
    onClose,
  }),
  pokieticker: (ctx, panel, onClose) => ({
    quote: resolvePanelQuote(panel, ctx),
    news: ctx.news,
    onClose,
  }),
  orderbook: (ctx, panel, onClose) => ({
    quote: resolvePanelQuote(panel, ctx),
    executionGateway: ctx.executionGateway,
    onClose,
  }),
  ticket: (ctx, panel, onClose) => ({
    quote: resolvePanelQuote(panel, ctx),
    executionGateway: ctx.executionGateway,
    onClose,
  }),
  tvterminal: (ctx, panel, onClose) => ({
    quote: resolvePanelQuote(panel, ctx),
    executionGateway: ctx.executionGateway,
    workspaceId: ctx.workspaceId,
    onClose,
  }),
  // hotkeys 面板理论上总有 ctx.hotkeyRegistry（terminal.tsx 持有并传入）；字段设为 optional
  // 只是为了不强迫其余面板的调用方都感知这个新字段，这里兜底一个空注册表防止渲染崩溃。
  hotkeys: (ctx, _panel, onClose) => ({
    registry: ctx.hotkeyRegistry ?? HotkeyRegistry.empty(),
    onRebind: ctx.onRebindHotkey,
    onClose,
  }),
}

function defaultProps(
  spec: PanelSpec,
  panel: PanelInstance,
  ctx: PanelContext,
  onClose: () => void,
): Record<string, unknown> {
  return spec.quoteBound ? { quote: resolvePanelQuote(panel, ctx), onClose } : { onClose }
}

const SPEC_BY_TYPE = new Map<PanelType, PanelSpec>(PANEL_SPECS.map((spec) => [spec.type, spec]))

// config/onConfigChange（issue #19 设置抽屉消费）：只在 spec.settings 非空时才注入这两个 prop——
// 既有面板 settings:[] 保持零改动（不会突然收到用不到的 config prop）；'chart' 面板
// （settings 非空，本片新增）会收到 config（默认 {}）与 onConfigChange 回调，自行决定怎么用。
function withSettingsProps(
  spec: PanelSpec,
  panel: PanelInstance,
  onConfigChange: ((config: Record<string, unknown>) => void) | undefined,
  props: Record<string, unknown>,
): Record<string, unknown> {
  if (spec.settings.length === 0) return props
  return { ...props, config: panel.config, onConfigChange }
}

export function renderPanel(
  panel: PanelInstance,
  ctx: PanelContext,
  onClose: () => void,
  onConfigChange?: (instanceId: string, config: Record<string, unknown>) => void,
) {
  const spec = SPEC_BY_TYPE.get(panel.type)
  if (!spec) return null
  const propsFn = CUSTOM_PROPS[panel.type]
  const baseProps = propsFn ? propsFn(ctx, panel, onClose) : defaultProps(spec, panel, ctx, onClose)
  const props = withSettingsProps(
    spec,
    panel,
    onConfigChange ? (next) => onConfigChange(panel.id, next) : undefined,
    baseProps,
  )
  const Component = spec.component as ComponentType<Record<string, unknown>>
  return <Component {...props} />
}
