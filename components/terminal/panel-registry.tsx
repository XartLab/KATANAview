// 面板清单（PanelSpec）注册表：从 spec 数组推导全部接线（type union / META / 命令映射 / 渲染查找）。
// dashboard.tsx 只消费这个模块——加一个面板 = 在下面加一行 import + 一行数组条目 + 面板文件自己的 spec。
// 词汇见仓根 CONTEXT.md「面板清单 / 面板实例」。

import type { ComponentType } from 'react'
import type { IndexQuote, NewsItem, Quote } from '@/lib/market-data'
import type { PredictionMarket } from '@/lib/terminal-data'
import type { PanelMeta, PanelSpec } from '@/lib/panel-spec'

import { WATCHLIST_SPEC } from './watchlist'
import { PRICE_CHART_SPEC } from './price-chart'
import { ORDER_BOOK_SPEC } from './panels/order-book'
import { TAPE_SPEC } from './panels/tape'
import { FOOTPRINT_SPEC } from './panels/footprint'
import { LIQUIDITY_HEATMAP_SPEC } from './panels/liquidity-heatmap'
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

// 全部面板清单（PanelSpec）数组——顺序与迁移前 PANEL_META / renderPanel 一致，纯为方便 diff 审阅
export const PANEL_SPECS = [
  WATCHLIST_SPEC,
  PRICE_CHART_SPEC,
  ORDER_BOOK_SPEC,
  TAPE_SPEC,
  FOOTPRINT_SPEC,
  LIQUIDITY_HEATMAP_SPEC,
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
] as const satisfies readonly PanelSpec[]

// ---------- 推导 1：PanelType union（从 spec 数组元素的 type 字段推导，新增面板无需手动扩展 union） ----------
export type PanelType = (typeof PANEL_SPECS)[number]['type']

// 联动组（link-group）：本片（issue #6）只做持久化占位，无联动行为——联动语义见 issue #7。
// null = 独立面板（不属于任何组）；新建实例默认 'A'（主组）。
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
  selectedQuote: Quote
  onSelect: (s: string) => void
  /** HotkeyRegistry 当前快照（issue #20），仅热键中心面板消费；其余面板不感知本字段是否存在 */
  hotkeyRegistry?: HotkeyRegistry
  /** 热键中心面板"修改键位"提交回调；未传入时面板退化为只读展示 */
  onRebindHotkey?: (id: string, newKey: string | null) => void
}

// ---------- 推导 4：渲染查找 ----------
// 39 个面板里 33 个的 props 只由 quoteBound 决定（true → quote={selectedQuote}，false → 无额外 ctx 字段），
// 直接从 spec 推导即可；其余 6 个消费的是 ctx 里别的字段（quotes/news/predictions/onSelect 的具体组合），
// 那是各自组件天生的多字段签名，不是"面板清单"契约要覆盖的东西——用一张小的显式适配表兜底，
// 和当初 renderPanel switch 里这几个 case 一一对应，其余全部走通用规则。
const CUSTOM_PROPS: Partial<
  Record<PanelType, (ctx: PanelContext, onClose: () => void) => Record<string, unknown>>
> = {
  watchlist: (ctx, onClose) => ({
    quotes: ctx.quotes,
    selected: ctx.selectedQuote.symbol,
    onSelect: ctx.onSelect,
    onClose,
  }),
  news: (ctx, onClose) => ({ news: ctx.news, onClose }),
  screener: (ctx, onClose) => ({ quotes: ctx.quotes, onSelect: ctx.onSelect, onClose }),
  prediction: (ctx, onClose) => ({ markets: ctx.predictions, onClose }),
  heatmap: (ctx, onClose) => ({ onSelect: ctx.onSelect, onClose }),
  // hotkeys 面板理论上总有 ctx.hotkeyRegistry（terminal.tsx 持有并传入）；字段设为 optional
  // 只是为了不强迫其余 39 个面板的调用方都感知这个新字段，这里兜底一个空注册表防止渲染崩溃。
  hotkeys: (ctx, onClose) => ({
    registry: ctx.hotkeyRegistry ?? HotkeyRegistry.empty(),
    onRebind: ctx.onRebindHotkey,
    onClose,
  }),
}

function defaultProps(
  spec: PanelSpec,
  ctx: PanelContext,
  onClose: () => void,
): Record<string, unknown> {
  return spec.quoteBound ? { quote: ctx.selectedQuote, onClose } : { onClose }
}

const SPEC_BY_TYPE = new Map<PanelType, PanelSpec>(PANEL_SPECS.map((spec) => [spec.type, spec]))

// config/onConfigChange（issue #19 设置抽屉消费）：只在 spec.settings 非空时才注入这两个 prop——
// 39 个既有面板 settings:[] 保持零改动（不会突然收到用不到的 config prop）；'chart' 面板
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
  const baseProps = propsFn ? propsFn(ctx, onClose) : defaultProps(spec, ctx, onClose)
  const props = withSettingsProps(
    spec,
    panel,
    onConfigChange ? (next) => onConfigChange(panel.id, next) : undefined,
    baseProps,
  )
  const Component = spec.component as ComponentType<Record<string, unknown>>
  return <Component {...props} />
}
