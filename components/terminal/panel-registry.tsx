// 组件注册表：纯数据来自 lib/panel-meta，组件与 UI 设置在这里绑定。
// 保留既有导出路径，lib / app/api 直接消费 lib/panel-meta。
// 词汇见仓根 CONTEXT.md「面板类型 / 面板实例」。

import type { ComponentType } from 'react'
import { generateSeries, type IndexQuote, type MarketUniverse, type NewsItem, type Quote } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
import type { PanelSpec } from '@/lib/panel-spec'
import { PANEL_SPECS as PANEL_DATA, type PanelType } from '@/lib/panel-meta'
export { PANEL_META, type PanelType } from '@/lib/panel-meta'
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
import type { PanelInstance as WorkspacePanelInstance } from '@/lib/workspace-model'

export type { LinkGroup } from '@/lib/workspace-model'
export type PanelInstance = WorkspacePanelInstance<PanelType>
// 元数据由 lib 定义；这里只绑定组件与 UI 设置，完整映射在编译期检查。
// 组件侧清单：各面板文件仍自带 meta/commands/quoteBound/multiInstance 副本，PANEL_SPECS 合成时被 lib 真源覆盖。
// 导出只为 panel-meta-parity.test.tsx 断言副本与 lib/panel-meta 不漂移；业务代码请读 PANEL_SPECS。
export const COMPONENT_SPECS = {
  watchlist: WATCHLIST_SPEC,
  chart: PRICE_CHART_SPEC,
  orderbook: ORDER_BOOK_SPEC,
  tape: TAPE_SPEC,
  tickstream: TICK_STREAM_SPEC,
  depthprofile: DEPTH_PROFILE_SPEC,
  footprint: FOOTPRINT_SPEC,
  tpo: TPO_PROFILE_SPEC,
  liquidity: LIQUIDITY_HEATMAP_SPEC,
  liquidation: LIQUIDATION_HEATMAP_SPEC,
  news: NEWS_FEED_SPEC,
  screener: SCREENER_SPEC,
  options: OPTION_CHAIN_SPEC,
  ai: AI_ANALYSIS_SPEC,
  prediction: PREDICTION_MARKETS_SPEC,
  order: POSITIONS_ORDERS_SPEC,
  ticket: TRADE_TICKET_SPEC,
  alerts: ALERTS_SPEC,
  heatmap: HEATMAP_SPEC,
  tvterminal: TV_TERMINAL_SPEC,
  backtest: BACKTEST_SPEC,
  viz: VIZ_GALLERY_SPEC,
  financials: FINANCIALS_SPEC,
  fundmetrics: FUNDAMENTAL_METRICS_SPEC,
  shareholding: SHAREHOLDING_SPEC,
  dividends: DIVIDENDS_SPEC,
  sentiment: SENTIMENT_SPEC,
  events: EVENT_CALENDAR_SPEC,
  rotation: SECTOR_ROTATION_SPEC,
  concepts: CONCEPT_MEMBERSHIP_SPEC,
  limitup: LIMIT_UP_LADDER_SPEC,
  pokieticker: POKIE_TICKER_SPEC,
  optanalytics: OPTIONS_ANALYTICS_SPEC,
  portanalytics: PORTFOLIO_ANALYTICS_SPEC,
  correlation: CORRELATION_SPEC,
  stresstest: STRESS_TEST_SPEC,
  intel: INTEL_TIMELINE_SPEC,
  fx: FX_MONITOR_SPEC,
  journal: JOURNAL_SPEC,
  web: WEB_EMBED_SPEC,
  vbtstats: VBT_TEARSHEET_SPEC,
  vbtsweep: VBT_SWEEP_SPEC,
  vbtmonthly: VBT_MONTHLY_SPEC,
  vbtmaemfe: VBT_MAE_MFE_SPEC,
  evidence: EVIDENCE_COMPACT_SPEC,
  flowsummary: FLOW_SUMMARY_SPEC,
  orderflowchart: ORDERFLOW_CHART_SPEC,
  hotkeys: HOTKEY_CENTER_SPEC,
  orderflowdebug: ORDERFLOW_DEBUG_SPEC,
  marketoverview: MARKET_OVERVIEW_SPEC,
  indexstrip: INDEX_STRIP_SPEC,
  marketscan: MARKET_SCAN_SPEC,
  tvsymbolinfo: TV_SYMBOL_INFO_SPEC,
  tvcompany: TV_COMPANY_PROFILE_SPEC,
  tvfundamental: TV_FUNDAMENTAL_DATA_SPEC,
  tvnews: TV_TOP_STORIES_SPEC,
  tvcalendar: TV_ECONOMIC_CALENDAR_SPEC,
  tvmarketoverview: TV_MARKET_OVERVIEW_SPEC,
  tvstockheatmap: TV_STOCK_HEATMAP_SPEC,
  tvcryptoheatmap: TV_CRYPTO_HEATMAP_SPEC,
  tvtickertag: TV_TICKER_TAG_SPEC,
  tvminichart: TV_MINI_CHART_SPEC,
  abnormal: ABNORMAL_MOVES_SPEC,
  regime: MARKET_REGIME_SPEC,
} satisfies { [Type in PanelType]: PanelSpec<Type> }

export const PANEL_SPECS: readonly PanelSpec<PanelType>[] = PANEL_DATA.map((spec) => ({
  ...COMPONENT_SPECS[spec.type],
  ...spec,
}))

type RegistryPanelInstance = WorkspacePanelInstance<PanelType>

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
function resolvePanelQuote(panel: RegistryPanelInstance, ctx: PanelContext): Quote {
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
