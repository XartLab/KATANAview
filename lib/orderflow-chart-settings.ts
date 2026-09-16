// OFC（订单流图 OrderflowChartEngine）设置 schema —— issue #8 第二个试点面板。
// 把 engine.ts 里原本硬编码的模块级常量 BUBBLE_MIN_SIZE / BUBBLES_PER_BAR
// （均来自 interactionTokens.visibility 全局 token）改造成"实例可覆盖"的参数：
// FieldSpec.default 取 token 现值，用户在设置抽屉里改动后经 PanelInstance.config 持久化，
// 同类型两个 OFC 实例可各自覆盖，互不影响（对齐 issue #8 端到端演示：气泡阈值 300 vs 600）。
//
// 铁律对齐 lib/interactionTokens.ts 顶部注释：token = 全局专业默认值，config = 用户按面板覆盖值。
// engine.ts 本体保持只读——本文件只新增"读 config 合成 engine 选项"的纯函数，
// 不改变 engine 内部常量的默认取值来源（仍是 INTERACTION_TOKENS），只是新增一层可覆盖入口。
//
// PRD-高级订单流渲染 / footprint-panel.md 落地（2026-09-05）：新增 Footprint 面板四项设置——
// clusterKind（4 种 Cluster 模式，§2.1）、clusterScaling（3 种强度缩放，§2.2）、
// showNakedPoc（Naked POC 高亮，§2.3）、footprintPriceGrouping（tick 聚合倍数，§2.4 Tick Size 的宿主映射）。
//
// CERE-346 Large Trades（PRD large-trades.md）：设置抽屉 "Large Trades ·" 组——风格 flat/3d、marker 形状、
// Bubble scale（%）、Min/Max notional 窗口（USD，0 = 自动分位）、气泡内标签、whale 阈值。历史键
// largeTradeMinNotional 实为"手数"入池阈值（对应 engine bubbleMinSize，同时充当渲染期 minLots），名字沿用不改。
//
// CERE-331 POC（PRD footprint-panel.md §7 / §9）："POC ·" 组——POC Marker 四态（默认 both）、bar 级 Value Area
//（百分比与 VRVP 共用 valueAreaPct，引擎只有一个）、Session POC/VA 跨图线 + 范围、developing POC；
// Naked POC（showNakedPoc，持久化键不变）从 Footprint 组归到本组（Display），默认仍关。

import {
  FOOTPRINT_COLOR_MODES,
  DEFAULT_STAT_ROWS,
  DEPTH_PROFILE_BRIGHTNESS,
  DEPTH_PROFILE_LENGTH_DEFAULT,
  DEPTH_PROFILE_LENGTH_MAX,
  DEPTH_PROFILE_LENGTH_MIN,
  DEPTH_PROFILE_SOURCES,
  HEAT_SCHEMES,
  NUMBER_FORMATS,
  IMBALANCE_MAX_AGE_ALL,
  OFC_DEFAULT_OPTIONS,
  isHexColor,
  STAT_ROW_KEYS,
  STAT_ROW_LABELS,
  normalizeHeatScheme,
  TICK_COLUMN_WIDTH_DEFAULT,
  TICK_COLUMN_WIDTH_MAX,
  TICK_COLUMN_WIDTH_MIN,
  TICK_ROW_HEIGHT_AUTO,
  TICK_ROW_HEIGHT_MAX,
  TICK_ROW_HEIGHT_MIN,
  TICK_GROUPING_AUTO,
  TICK_GROUPING_MAX,
  CLUSTER_SEARCH_MAX_RULES,
  CLUSTER_SEARCH_STYLES,
  clusterSearchRuleActive,
  type ClusterSearchRule,
  type ClusterSearchStyle,
  type SignalMarkerToggles,
  type StatRowKey,
  type CellShape,
  type ChartType,
  type ImbalanceMethod,
  type ClusterKind,
  type CvdDivergenceFilter,
  type CvdResetMode,
  type CvdSource,
  type CvdStyle,
  type DeltaStripStyle,
  type DepthProfileBrightness,
  type DepthProfileSource,
  type FootprintColorMode,
  type FootprintColors,
  type FootprintFontSize,
  type HeatmapColorScheme,
  type LargeTradeShape,
  type LargeTradeStyle,
  type NumberFormat,
  type PocMarker,
  type RayLineStyle,
  type ProfileBar,
  type ProfileType,
  type SessionVaRange,
  type TooltipMode,
  type VolumeColorMode,
  type VolumeColoring,
  type VolumeUnit,
  type VrvpRange,
  type VrvpType,
} from '@katana/ofc'
import { INTERACTION_TOKENS } from './interactionTokens'
import type { FieldSpec } from './panel-spec'

/** clusterScaling 设置项落盘值（引擎侧 hybrid 是对象 {hybrid: weight}，设置抽屉只存字符串键） */
export type ClusterScalingSetting = 'visibleRange' | 'datapoint' | 'hybrid'

/** Hybrid 缩放的固定权重（PRD §2.2：visible × weight + datapoint × (1 − weight)） */
export const HYBRID_SCALING_WEIGHT = 0.5

/** 与 `@katana/ofc` 的 `CLUSTER_KIND_ORDER` 保持一致（快捷键 1–7 顺序）；此处只用类型不做值导入，避免宿主测试 mock `@katana/ofc` 时炸掉。
 *  一致性由 orderflow-chart-settings.test.ts 断言。 */
export const CLUSTER_KINDS: readonly ClusterKind[] = ['bidAsk', 'delta', 'deltaCentered', 'volume', 'table', 'trades', 'time'] as const
const CELL_SHAPES: readonly CellShape[] = ['basic', 'advanced'] as const
const FOOTPRINT_COLORS: readonly FootprintColors[] = ['default', 'classic', 'sapphire', 'mono', 'reversed', 'inherit'] as const
const FONT_SIZES: readonly FootprintFontSize[] = ['xs', 's', 'default', 'l', 'xl'] as const
const COLOR_INTENSITIES = [50, 75, 100, 125, 150] as const
const CLUSTER_SCALINGS: readonly ClusterScalingSetting[] = ['visibleRange', 'datapoint', 'hybrid'] as const
const LARGE_TRADE_STYLES: readonly LargeTradeStyle[] = ['flat', '3d'] as const
const LARGE_TRADE_SHAPES: readonly LargeTradeShape[] = ['circle', 'square', 'triangle'] as const
/** Bubble scale 百分比区间（TapeDelta 滑杆 50–200%，默认 100） */
export const LARGE_TRADE_SCALE_RANGE = { min: 50, max: 200, default: 100 } as const

/** 顶栏 Heatmap 可见度滑杆 0–100%（CERE-334）：出厂值镜像引擎 heatmapAlphaMax（0.78 → 78），0 = 整层关 */
export const HEATMAP_VISIBILITY_DEFAULT = Math.round(OFC_DEFAULT_OPTIONS.heatmapAlphaMax * 100)

/** 可见度百分比 → 引擎 heatmapAlphaMax（0 = 不渲染热图层） */
export function heatmapVisibilityToAlphaMax(visibility: number): number {
  const v = Number.isFinite(visibility) ? Math.min(100, Math.max(0, visibility)) : HEATMAP_VISIBILITY_DEFAULT
  return v / 100
}

/** 色系下拉文案（PRD orderbook-heatmap.md §1：八套色带 + Charting Library 双色/单色） */
export const HEAT_SCHEME_LABELS: Record<HeatmapColorScheme, string> = {
  viridis: 'Viridis（默认）',
  thermal: 'Thermal',
  ocean: 'Ocean',
  plasma: 'Plasma',
  inferno: 'Inferno',
  cyanFire: 'Cyan Fire',
  greenGlow: 'Green Glow',
  magma: 'Magma',
  rg: 'Red / Green（Charting Library：bid 涨色 / ask 跌色）',
  by: 'Blue / Yellow（Charting Library）',
  br: 'Blue / Red',
  mono: 'Mono（单色密度）',
}

/** CVD 指标（cvd-indicator.md §3）的枚举值集：抽屉里选得到的都存得下，未知字符串落回默认 */
/** Heatmap 组（CERE-338，PRD orderbook-heatmap.md §3 Depth Profile / Walls 组）：设置抽屉键的连续顺序（紧随 bigOrderLabelMinNotional 之后） */
export const HEATMAP_GROUP_KEYS = [
  'showDepthProfile',
  'depthProfileSource',
  'depthProfileBrightness',
  'depthProfileLength',
  'showWallSignals',
  'wallMinNotional',
  'showHeatmapMagnifier',
] as const
export const DEPTH_PROFILE_LENGTH_RANGE = { min: DEPTH_PROFILE_LENGTH_MIN, max: DEPTH_PROFILE_LENGTH_MAX, default: DEPTH_PROFILE_LENGTH_DEFAULT } as const
export const DEPTH_PROFILE_SOURCE_LABELS: Record<DepthProfileSource, string> = {
  heatmap: 'OB Heatmap — 可见热图列聚合',
  live: 'Orderbook Exchange — 实时深度（最近簿 / setHeatmapProfileLiveDepth）',
  both: 'Both — live 叠在淡显聚合上',
}
export const DEPTH_PROFILE_BRIGHTNESS_LABELS: Record<DepthProfileBrightness, string> = {
  dim: 'Dim 60%',
  soft: 'Soft 80%',
  normal: 'Normal 100%',
  bright: 'Bright 140%',
  vivid: 'Vivid 180%',
}

/** 常见计价后缀（长的在前，保证 'USDT' 先于 'USD' 匹配） */
const QUOTE_SUFFIXES = ['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'USD', 'PERP', 'BTC', 'ETH', 'EUR', 'JPY'] as const

/** Magnifier `Depth: 250 BTC` 的单位后缀：从品种代码剥掉计价币（BTCUSDT / BTC-PERP / ETH/USDT → BTC / BTC / ETH）；
 *  剥不出基础币（股票代码 AAPL 等）→ ''（不带单位） */
export function depthUnitFromSymbol(symbol: string): string {
  const raw = String(symbol ?? '')
    .toUpperCase()
    .replace(/\.P$/, '')
  // 交易所前缀（BINANCE:ETHUSDT）只取冒号后的品种段
  const s = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw
  const parts = s.split(/[-/_]/).filter(Boolean)
  const head = parts[0] ?? ''
  if (parts.length >= 2 && (QUOTE_SUFFIXES as readonly string[]).includes(parts[parts.length - 1])) return head
  for (const q of QUOTE_SUFFIXES) {
    if (head.length > q.length && head.endsWith(q)) return head.slice(0, -q.length)
  }
  return ''
}

export const CVD_STYLES: readonly CvdStyle[] = ['line', 'candles', 'bars'] as const
export const CVD_SOURCES: readonly CvdSource[] = ['futures', 'spot', 'both'] as const
export const CVD_RESETS: readonly CvdResetMode[] = ['never', 'session', 'daily'] as const
export const CVD_DIVERGENCE_KINDS: readonly CvdDivergenceFilter[] = ['regular', 'hidden', 'both'] as const

/** CERE-347 Volume 叠加 / VRVP 的枚举值集（与 @katana/ofc 类型一致；抽屉里选得到的都存得下） */
export const VOLUME_COLOR_MODES: readonly VolumeColorMode[] = ['classic', 'pressure', 'delta'] as const
export const VRVP_TYPES: readonly VrvpType[] = ['volume', 'delta', 'bidAsk', 'trades'] as const
export const VRVP_RANGES: readonly VrvpRange[] = ['visible', 'session', 'fixed'] as const
/** MA 周期允许区间（镜像 @katana/ofc VOLUME_MA_PERIOD_MIN/MAX；这里不引运行时依赖，只存字面值） */
export const VOLUME_MA_PERIOD_RANGE = { min: 2, max: 200, default: 20 } as const
/** 两级 tooltip 模式（CERE-336；与 @katana/ofc TOOLTIP_MODES 一致，测试断言） */
export const TOOLTIP_MODE_OPTIONS: readonly TooltipMode[] = ['bar', 'cell'] as const
/** Side profile（CERE-332；与 @katana/ofc PROFILE_BARS / PROFILE_TYPES / PROFILE_WIDTH_PCT_* 一致，测试断言）：锚定 bar / ATAS 五种 type / 宽度 % 6–20 */
export const PROFILE_BAR_OPTIONS: readonly ProfileBar[] = ['latest', 'active'] as const
export const PROFILE_TYPE_OPTIONS: readonly ProfileType[] = ['volume', 'delta', 'bidAsk', 'trades', 'time'] as const
export const PROFILE_WIDTH_PCT_RANGE = { min: 6, max: 20, default: 12 } as const
export const VALUE_AREA_PCT_RANGE = { min: 1, max: 100, default: 70 } as const
/** Delta strip 画法（CERE-333；镜像 @katana/ofc DELTA_STRIP_STYLES，一致性由单测断言）；累计重置复用 CVD_RESETS */
export const DELTA_STRIP_STYLES: readonly DeltaStripStyle[] = ['bars', 'candles'] as const

/** General 组（CERE-330）Color mode = Custom 的买 / 卖色预设：FieldSpec 只有 select，没有取色器；
 *  值 = #rrggbb，readOrderflowChartSettings 接受任何合法 hex（手改 config 也能存） */
export const CUSTOM_COLOR_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '#0FBF9F', label: 'Teal 青 #0FBF9F（Default 买）' },
  { value: '#26A69A', label: 'Green 绿 #26A69A（Classic 买）' },
  { value: '#089981', label: 'Green 蜡烛绿 #089981' },
  { value: '#3B7DD8', label: 'Sapphire 石板蓝 #3B7DD8' },
  { value: '#F23645', label: 'Red 红 #F23645（Default 卖）' },
  { value: '#EF5350', label: 'Red 经典红 #EF5350（Classic 卖）' },
  { value: '#E23A78', label: 'Magenta 洋红 #E23A78' },
  { value: '#FF9800', label: 'Orange 橙 #FF9800' },
  { value: '#E4B33D', label: 'Gold 金 #E4B33D' },
  { value: '#C9CED6', label: 'Light gray 浅灰 #C9CED6' },
  { value: '#8A8F98', label: 'Gray 灰 #8A8F98' },
]

/** CERE-331 POC 组的枚举值集（与 @katana/ofc POC_MARKERS / SESSION_VA_RANGES 一致，由单测断言） */
export const POC_MARKERS: readonly PocMarker[] = ['off', 'glow', 'ticks', 'both'] as const
export const SESSION_VA_RANGES: readonly SessionVaRange[] = ['visible', 'session'] as const

/** Imbalance 组（CERE-344 / PRD v2 footprint-panel.md §6 + ATAS）：枚举值集与区间 */
export const IMBALANCE_MODES: readonly ImbalanceMethod[] = ['diagonal', 'horizontal'] as const
/** Ratio 百分比滑杆 250–1000（PRD v2 §6）；预设 Default 250 / Standard 300 / Strict 500 / Extreme 1000 */
export const IMBALANCE_RATIO_RANGE = { min: 250, max: 1000, default: 250 } as const
export const IMBALANCE_RATIO_PRESETS = { default: 250, standard: 300, strict: 500, extreme: 1000 } as const
/** Min Rows in Stack 2–6，默认 3 */
export const IMBALANCE_MIN_ROWS = [2, 3, 4, 5, 6] as const
/** Max Age：All / 50 / 100 / 200 bars（select 落盘为字符串；PRD v2 §11 默认 All） */
export type ImbalanceMaxAgeSetting = 'all' | '50' | '100' | '200'
export const IMBALANCE_MAX_AGES: readonly ImbalanceMaxAgeSetting[] = ['all', '50', '100', '200'] as const
/** 失衡买/卖自定义色预设（FieldSpec 没有 color 类型，抽屉用 select 给常用色；'' = 跟随 footprint 色板同侧色；
 *  config 里手写的任意 #rrggbb 也接受） */
export const IMBALANCE_COLOR_PRESETS: { value: string; label: string }[] = [
  { value: '', label: 'Auto（跟随色板同侧色）' },
  { value: '#0FBF9F', label: 'Teal 青' },
  { value: '#26A69A', label: 'Green 绿' },
  { value: '#3B7DD8', label: 'Blue 蓝' },
  { value: '#E4B33D', label: 'Gold 金' },
  { value: '#FF9800', label: 'Orange 橙' },
  { value: '#F23645', label: 'Red 红' },
  { value: '#E23A78', label: 'Magenta 洋红' },
  { value: '#C9CED6', label: 'Light 浅灰' },
  { value: '#FFFFFF', label: 'White 白' },
]
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i
/** Retest Ray（CERE-335 / PRD v2 §6 Display 层 3 = ATAS Imbalance lines）：线型 / 线宽 1–3 / 已触及线上限
 *  （镜像 @katana/ofc RAY_LINE_STYLES / RAY_LINE_WIDTH_MIN..MAX；这里不引运行时依赖，一致性由单测断言） */
export const IMBALANCE_RAY_LINE_STYLES: readonly RayLineStyle[] = ['solid', 'dashed'] as const
export const IMBALANCE_RAY_LINE_WIDTHS = [1, 2, 3] as const
export const IMBALANCE_MAX_FILLED_RAYS_RANGE = { min: 0, max: 500, default: 20 } as const

/** Ratio 百分比 → 引擎 imbalanceRatio 倍数（250 → 2.5） */
export function imbalanceRatioOption(pct: number): number {
  return pct / 100
}

/** Max Age 设置 → 引擎 imbalanceMaxAge（'all' → IMBALANCE_MAX_AGE_ALL；其余为 bar 数） */
export function imbalanceMaxAgeOption(setting: ImbalanceMaxAgeSetting): number {
  return setting === 'all' ? IMBALANCE_MAX_AGE_ALL : Number(setting)
}

// ---- Signals 组（CERE-337 / signal-markers.md v2 §2 + ATAS Cluster Search）----
// 六种标签各一个渲染开关（PRD footprint-panel.md §11 signals.{abs,imb,div,exh,ua,hvn}，默认全开；总开关仍是 showSignals）；
// Cluster Search 最多 5 条规则：FieldSpec 只有 boolean / select / number，每条规则展开成 10 个键
// clusterSearch{n}{Enabled|VolumeGte|DeltaGte|DeltaLte|TradesGte|TimeGte|BidAskRatioGte|AskBidRatioGte|Color|Style}，
// "增 / 删规则" = 启用 / 停用一槽；停用或没有任何条件的槽不下发引擎。
export const CLUSTER_SEARCH_SLOTS = [1, 2, 3, 4, 5] as const
export type ClusterSearchSlot = (typeof CLUSTER_SEARCH_SLOTS)[number]
export const CLUSTER_SEARCH_NUMBER_FIELDS = ['VolumeGte', 'DeltaGte', 'DeltaLte', 'TradesGte', 'TimeGte', 'BidAskRatioGte', 'AskBidRatioGte'] as const
export type ClusterSearchNumberField = (typeof CLUSTER_SEARCH_NUMBER_FIELDS)[number]
export type ClusterSearchSettings = Record<`clusterSearch${ClusterSearchSlot}Enabled`, boolean> &
  Record<`clusterSearch${ClusterSearchSlot}${ClusterSearchNumberField}`, number> &
  Record<`clusterSearch${ClusterSearchSlot}Color`, string> &
  Record<`clusterSearch${ClusterSearchSlot}Style`, ClusterSearchStyle>
export type ClusterSearchSettingKey = keyof ClusterSearchSettings
/** 每槽的默认高亮色（互不相同，都在 CUSTOM_COLOR_PRESETS 里） */
export const CLUSTER_SEARCH_SLOT_COLORS: Record<ClusterSearchSlot, string> = { 1: '#E4B33D', 2: '#3B7DD8', 3: '#FF9800', 4: '#E23A78', 5: '#C9CED6' }
/** 抽屉里的样式选项（与 @katana/ofc CLUSTER_SEARCH_STYLES 一致，由单测断言） */
export const CLUSTER_SEARCH_STYLE_OPTIONS: ReadonlyArray<{ value: ClusterSearchStyle; label: string }> = [
  { value: 'fill', label: 'Fill — 整格铺规则色（alpha 0.35）' },
  { value: 'border', label: 'Border — 1.5px 规则色边' },
  { value: 'text', label: 'Text — 该档数字着规则色' },
]
export const SIGNAL_MARKER_SETTING_KEYS = ['signalAbs', 'signalImb', 'signalDiv', 'signalExh', 'signalUa', 'signalHvn'] as const
export type SignalMarkerSettingKey = (typeof SIGNAL_MARKER_SETTING_KEYS)[number]

export const csKey = <S extends 'Enabled' | ClusterSearchNumberField | 'Color' | 'Style'>(slot: ClusterSearchSlot, suffix: S) =>
  `clusterSearch${slot}${suffix}` as `clusterSearch${ClusterSearchSlot}${S}`

// ---- Tick Heatmap 组（CERE-342 / PRD v2 复刻范围表 S5 最后一项）----
// 顶栏 chart-type 菜单：Candle / Footprint（七种簇）/ 分隔线下的 Tick · Heatmap（逐 snapshot 深度热图替代蜡烛）。
// 设置抽屉 "Tick Heatmap ·" 组排在 schema 最末（TICK_HEATMAP_GROUP_KEYS 连续）：主图类型、列宽 2–12px、
// 行高 px（0 = 自动）、tick 聚合倍数（0 = 自动，Smart DOM 风格，独立于足迹的 footprintTickSize）。
/** 抽屉 / 顶栏可选的主图类型（与 @katana/ofc CHART_TYPES 一致，由单测断言） */
export const CHART_TYPE_OPTIONS: readonly ChartType[] = ['candle', 'footprint', 'tickHeatmap'] as const
export const CHART_TYPE_LABELS: Record<ChartType, { short: string; label: string }> = {
  candle: { short: 'Candle', label: 'Candles — 只画蜡烛（无足迹 chip）' },
  footprint: { short: 'Footprint', label: 'Footprint — 足迹（Cluster 模式七选一）' },
  tickHeatmap: { short: 'Tick·Heat', label: 'Tick · Heatmap — 逐 snapshot 订单簿深度热图替代蜡烛' },
}
export const TICK_HEATMAP_GROUP_KEYS = ['chartType', 'tickColumnWidth', 'tickRowHeight', 'tickPriceGrouping'] as const
export const TICK_COLUMN_WIDTH_RANGE = { min: TICK_COLUMN_WIDTH_MIN, max: TICK_COLUMN_WIDTH_MAX, default: TICK_COLUMN_WIDTH_DEFAULT } as const
/** 行高 px：0 = 自动，手动 2–40 */
export const TICK_ROW_HEIGHT_RANGE = { min: TICK_ROW_HEIGHT_MIN, max: TICK_ROW_HEIGHT_MAX, auto: TICK_ROW_HEIGHT_AUTO } as const
/** tick 聚合倍数：0 = 自动，手动 1–1000 */
export const TICK_GROUPING_RANGE = { min: 1, max: TICK_GROUPING_MAX, auto: TICK_GROUPING_AUTO } as const

function clusterSearchDefaults(): ClusterSearchSettings {
  const out: Record<string, boolean | number | string> = {}
  for (const slot of CLUSTER_SEARCH_SLOTS) {
    out[csKey(slot, 'Enabled')] = false
    for (const f of CLUSTER_SEARCH_NUMBER_FIELDS) out[csKey(slot, f)] = 0
    out[csKey(slot, 'Color')] = CLUSTER_SEARCH_SLOT_COLORS[slot]
    out[csKey(slot, 'Style')] = 'fill'
  }
  return out as ClusterSearchSettings
}

/** 六个开关 → 引擎 signalMarkers */
export function signalMarkersFromSettings(s: Record<SignalMarkerSettingKey, boolean>): SignalMarkerToggles {
  return { abs: s.signalAbs, imb: s.signalImb, div: s.signalDiv, exh: s.signalExh, ua: s.signalUa, hvn: s.signalHvn }
}

/**
 * 五槽 → 引擎 clusterSearchRules：只取启用且至少有一个条件的槽；Volume / Trades / Time / 两种 ratio 与 Delta ≥ 在 > 0 时生效，
 * Delta ≤ 在 < 0 时生效（0 = 不限）；label 固定 `#槽号`，tooltip 行读作 `• CS #n …`（槽号不随停用的槽重排）
 */
export function clusterSearchRulesFromSettings(s: ClusterSearchSettings): ClusterSearchRule[] {
  const rules: ClusterSearchRule[] = []
  const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : undefined)
  const neg = (v: number) => (Number.isFinite(v) && v < 0 ? v : undefined)
  for (const slot of CLUSTER_SEARCH_SLOTS) {
    if (!s[csKey(slot, 'Enabled')]) continue
    const rule: ClusterSearchRule = { color: s[csKey(slot, 'Color')], style: s[csKey(slot, 'Style')], label: `#${slot}` }
    const volumeGte = pos(s[csKey(slot, 'VolumeGte')])
    const deltaGte = pos(s[csKey(slot, 'DeltaGte')])
    const deltaLte = neg(s[csKey(slot, 'DeltaLte')])
    const tradesGte = pos(s[csKey(slot, 'TradesGte')])
    const timeGte = pos(s[csKey(slot, 'TimeGte')])
    const bidAskRatioGte = pos(s[csKey(slot, 'BidAskRatioGte')])
    const askBidRatioGte = pos(s[csKey(slot, 'AskBidRatioGte')])
    if (volumeGte !== undefined) rule.volumeGte = volumeGte
    if (deltaGte !== undefined) rule.deltaGte = deltaGte
    if (deltaLte !== undefined) rule.deltaLte = deltaLte
    if (tradesGte !== undefined) rule.tradesGte = tradesGte
    if (timeGte !== undefined) rule.timeGte = timeGte
    if (bidAskRatioGte !== undefined) rule.bidAskRatioGte = bidAskRatioGte
    if (askBidRatioGte !== undefined) rule.askBidRatioGte = askBidRatioGte
    if (!clusterSearchRuleActive(rule)) continue
    rules.push(rule)
    if (rules.length >= CLUSTER_SEARCH_MAX_RULES) break
  }
  return rules
}

/** OFC 引擎可由实例 config 覆盖的参数 */
export type OrderflowChartSettings = {
  /** 大单气泡触发阈值（手数）——低于此值的成交不画气泡，对应 engine.ts BUBBLE_MIN_SIZE */
  largeTradeMinNotional: number
  /** 每根 bar 最多画的气泡数（取最大者）——对应 engine.ts BUBBLES_PER_BAR */
  maxBubblesPerBar: number
  /** Large Trades（CERE-346）：风格 flat（默认）/ 3d */
  largeTradeStyle: LargeTradeStyle
  /** marker 形状（ATAS Big Trades）：circle / square / triangle */
  largeTradeShape: LargeTradeShape
  /** Bubble scale（%），50–200，默认 100 → 引擎 bubbleScale = /100 */
  largeTradeBubbleScale: number
  /** notional 过滤窗口（USD）；0 = 自动（可见成交 80 / 100 分位） */
  largeTradeNotionalMin: number
  largeTradeNotionalMax: number
  /** 气泡内 USD 缩写标签（半径 ≥ 12px 时） */
  largeTradeShowLabels: boolean
  /** Whale 阈值（USD）；0 = 自动（可见成交前 5%） */
  largeTradeWhaleThreshold: number
  /** Footprint 显示模式（PRD v2 §2 + CERE-329 七种） */
  clusterKind: ClusterKind
  /** PRD v2 §3 Cell Shape */
  cellShape: CellShape
  /** PRD v2 §5：色板 / 强度 / 字号 / 量单位 / Volume 着色 */
  footprintColors: FootprintColors
  colorIntensity: number
  fontSize: FootprintFontSize
  volumeUnit: VolumeUnit
  volumeColoring: VolumeColoring
  /** Cluster 强度缩放（PRD §2.2）：visibleRange 可见范围 / datapoint 单 bar / hybrid 混合 */
  clusterScaling: ClusterScalingSetting
  /** General 组（CERE-330，ATAS）：Color mode / Custom 买卖色（hex）/ Max volume filter / 最小文本宽（px）/ 数字格式 */
  colorMode: FootprintColorMode
  customColorUp: string
  customColorDown: string
  maxVolumeFilter: number
  minTextWidth: number
  numberFormat: NumberFormat
  /** Naked POC 高亮（PRD §2.3） */
  showNakedPoc: boolean
  /** Footprint Tick（PRD v2 §12 / CERE-328）：0 = 自动（交易所 tick × 行高自动合并倍数）；>0 = 手动价格步长，
   *  宿主按 resolveFootprintTick 折算成引擎的 (baseTick, grouping) */
  footprintTickSize: number
  /** 订单簿热图开关（保留）；顶栏可见度滑杆另走 heatmapVisibility */
  showHeatmap: boolean
  /** 顶栏 Heatmap 可见度 0–100%（→ 引擎 heatmapAlphaMax；0 = 关） */
  heatmapVisibility: number
  /** 热图色系：八套色带（viridis 默认）+ rg/by/br/mono 兼容值 */
  heatmapColorScheme: HeatmapColorScheme
  /** 格子够大时直接标量（PRD §1） */
  heatmapLabels: boolean
  /** ATAS DOM Levels 风格大单标数阈值（名义价值 = 量 × 价；0 = 关） */
  bigOrderLabelMinNotional: number
  /** Heatmap 组（CERE-338）：Depth Profile（默认关；源 / 亮度五档 / 长度 30–200%）、Wall Signals（默认关；墙阈值 0 = 自动 p90）、Magnifier（默认开） */
  showDepthProfile: boolean
  depthProfileSource: DepthProfileSource
  depthProfileBrightness: DepthProfileBrightness
  depthProfileLength: number
  showWallSignals: boolean
  wallMinNotional: number
  showHeatmapMagnifier: boolean
  /** 子面板开关（RENDERING-SPEC §5）：Delta 直方图 / CVD（Volume 已改为主图叠加层，见下） */
  showDeltaPane: boolean
  showCvdPane: boolean
  /** 6 种 TapeDelta 信号标记 + 信号面板（signal-markers.md） */
  showSignals: boolean
  /** CVD 指标（cvd-indicator.md v2 / CERE-339）：曲线画法 / 源 / 累计重置 / delta 直方图 / 背离 + 大类 / reliable 段 */
  cvdStyle: CvdStyle
  cvdSource: CvdSource
  cvdReset: CvdResetMode
  cvdShowDeltaHistogram: boolean
  cvdShowDivergence: boolean
  cvdDivergenceKinds: CvdDivergenceFilter
  cvdReliableSegments: boolean
  /** Volume 组（CERE-347）：主图底部 20% 叠加；着色 / MA 周期 / MA 线 / CLX / 最小量过滤 */
  showVolumeOverlay: boolean
  volumeColorMode: VolumeColorMode
  volumeMaPeriod: number
  showVolumeMa: boolean
  showClimax: boolean
  volumeMinFilter: number
  /** VRVP 组（CERE-347）：右缘量分布；profile type / 价值区 % / 范围 / POC 虚线 / 宽度 */
  showVolumeProfile: boolean
  vrvpType: VrvpType
  valueAreaPct: number
  vrvpRange: VrvpRange
  showVrvpPocLine: boolean
  volumeProfileWidth: number
  /** Delta strip 组（delta-histogram.md §2 / CERE-333；开关仍是 showDeltaPane）：画法 bars / candles、运行累计 delta 线、累计重置 */
  deltaStripStyle: DeltaStripStyle
  showCumulativeLine: boolean
  cumulativeReset: CvdResetMode
  /** POC 组（CERE-331）：Marker 四态 / bar 级 Value Area（% 共用 valueAreaPct）/ Session POC·VA + 范围 / developing POC */
  pocMarker: PocMarker
  showValueArea: boolean
  sessionValueArea: boolean
  sessionValueAreaRange: SessionVaRange
  developingPoc: boolean
  /** Imbalance 组（CERE-344）：PRD v2 §6 Detection（总开关 / Mode / Ratio % / Min Rows / Max Age）+ ATAS（最小量 / 最小差 /
   *  只看堆叠 / 买卖自定义色）+ Display（Cell Highlights / Stack Bracket） */
  showImbalance: boolean
  imbalanceMode: ImbalanceMethod
  imbalanceRatio: number
  minRowsInStack: number
  imbalanceMaxAge: ImbalanceMaxAgeSetting
  imbalanceMinVolume: number
  imbalanceMinDifference: number
  imbalanceOnlyStacked: boolean
  imbalanceCellHighlights: boolean
  imbalanceStackBracket: boolean
  imbalanceBuyColor: string
  imbalanceSellColor: string
  /** Display 层 3 Retest Ray（CERE-335 = ATAS Imbalance lines）：射线 / Keep Filled Rays / Origin Box（PRD v2 §11 默认关）
   *  + 已触及线上限（默认 20）/ 线宽 1–3 / 线型 solid · dashed */
  imbalanceRetestRay: boolean
  imbalanceKeepFilledRays: boolean
  imbalanceOriginBox: boolean
  imbalanceMaxFilledRays: number
  imbalanceRayLineWidth: number
  imbalanceRayLineStyle: RayLineStyle
  /** 底部统计行（CERE-345；ATAS Cluster Statistic = TapeDelta 首页图底部表格）：面板开关（默认开）+ 十二行勾选
   *  （默认 Volume / Delta / Delta%；引擎 statsRows 由 statsRowsFromSettings 按 STAT_ROW_KEYS 规范序合成） */
  showStatsPane: boolean
  statsRowVolume: boolean
  statsRowDelta: boolean
  statsRowDeltaPct: boolean
  statsRowSessionDelta: boolean
  statsRowMaxDelta: boolean
  statsRowMinDelta: boolean
  statsRowBid: boolean
  statsRowAsk: boolean
  statsRowTrades: boolean
  statsRowTime: boolean
  statsRowMaxVolumePrice: boolean
  statsRowVwap: boolean
  /** 两级 tooltip（CERE-336）：bar = TapeDelta 截图版式 / cell = 六行单元版（按住 Alt 临时切 cell） */
  tooltipMode: TooltipMode
  /** Side profile 组（CERE-332；PRD §8 Display → Show profile，默认关）：右缘独立缩放 profile（绘图区按宽度 % 缩窄），
   *  锚定 latest / active（十字光标所在 bar），ATAS profile type 五选一，宽度 % 6–20 */
  showProfile: boolean
  profileBar: ProfileBar
  profileType: ProfileType
  profileWidthPct: number
  /** Signals 组（CERE-337）：六种标签各自的渲染开关（总开关 showSignals；关掉只是不画，tooltip SIGNALS 区照列） */
  signalAbs: boolean
  signalImb: boolean
  signalDiv: boolean
  signalExh: boolean
  signalUa: boolean
  signalHvn: boolean
  /** Tick Heatmap 组（CERE-342）：主图类型 candle / footprint（默认）/ tickHeatmap；列宽 2–12px；行高 px（0 = 自动）；tick 聚合倍数（0 = 自动） */
  chartType: ChartType
  tickColumnWidth: number
  tickRowHeight: number
  tickPriceGrouping: number
} & ClusterSearchSettings

/** 统计行键 → 设置抽屉布尔键（FieldSpec 只有 boolean / select / number，十二行各一个开关） */
export const STATS_ROW_SETTING_KEYS = {
  volume: 'statsRowVolume',
  delta: 'statsRowDelta',
  deltaPct: 'statsRowDeltaPct',
  sessionDelta: 'statsRowSessionDelta',
  maxDelta: 'statsRowMaxDelta',
  minDelta: 'statsRowMinDelta',
  bid: 'statsRowBid',
  ask: 'statsRowAsk',
  trades: 'statsRowTrades',
  time: 'statsRowTime',
  maxVolumePrice: 'statsRowMaxVolumePrice',
  vwap: 'statsRowVwap',
} as const satisfies Record<StatRowKey, keyof OrderflowChartSettings>
export type StatsRowSettingKey = (typeof STATS_ROW_SETTING_KEYS)[StatRowKey]

function statsRowDefaults(): Record<StatsRowSettingKey, boolean> {
  const out = {} as Record<StatsRowSettingKey, boolean>
  for (const k of STAT_ROW_KEYS) out[STATS_ROW_SETTING_KEYS[k]] = DEFAULT_STAT_ROWS.includes(k)
  return out
}

/** 设置 → 引擎 statsRows（按 STAT_ROW_KEYS 规范序，只含勾选行） */
export function statsRowsFromSettings(s: Pick<OrderflowChartSettings, StatsRowSettingKey>): StatRowKey[] {
  return STAT_ROW_KEYS.filter((k) => s[STATS_ROW_SETTING_KEYS[k]])
}

/** 出厂默认 OrderflowChartSettings：气泡两项取自 interactionTokens.visibility；Footprint 四项按 PRD 默认 */
export function defaultOrderflowChartSettings(): OrderflowChartSettings {
  return {
    largeTradeMinNotional: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    maxBubblesPerBar: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
    // Large Trades（PRD large-trades.md §2 默认：Flat / 100% / 自动窗口 / 标签开 / whale 自动）
    largeTradeStyle: 'flat',
    largeTradeShape: 'circle',
    largeTradeBubbleScale: LARGE_TRADE_SCALE_RANGE.default,
    largeTradeNotionalMin: 0,
    largeTradeNotionalMax: 0,
    largeTradeShowLabels: true,
    largeTradeWhaleThreshold: 0,
    clusterKind: 'bidAsk',
    cellShape: 'advanced',
    footprintColors: 'default',
    colorIntensity: 100,
    fontSize: 'default',
    volumeUnit: 'usd',
    volumeColoring: 'mono',
    // Flowsurface 附加项默认关（PRD v2 §9）；tick 自动合并例外：交易所 tick 表接入前，0 = 自动是唯一让 BTC 行高可读的默认
    clusterScaling: 'datapoint',
    // General 组（CERE-330）默认 = 引擎默认（Color mode default / 双色 = Default 色板 / 不过滤 / 放得下才画 / auto）
    colorMode: 'default',
    customColorUp: OFC_DEFAULT_OPTIONS.customColors.up,
    customColorDown: OFC_DEFAULT_OPTIONS.customColors.down,
    maxVolumeFilter: 0,
    minTextWidth: 0,
    numberFormat: 'auto',
    showNakedPoc: false,
    footprintTickSize: 0,
    showHeatmap: true,
    // 热图（PRD orderbook-heatmap.md §3）：Viridis 默认、可见度镜像引擎 alphaMax、标量默认开、大单标数默认关（Wall Signals 默认关）
    heatmapVisibility: HEATMAP_VISIBILITY_DEFAULT,
    heatmapColorScheme: 'viridis',
    heatmapLabels: true,
    bigOrderLabelMinNotional: 0,
    // Heatmap 组（CERE-338，PRD §3）：Depth Profile 关 / OB Heatmap / Normal / 100%；Wall Signals 关（阈值自动）；Magnifier 开
    showDepthProfile: false,
    depthProfileSource: 'heatmap',
    depthProfileBrightness: 'normal',
    depthProfileLength: DEPTH_PROFILE_LENGTH_RANGE.default,
    showWallSignals: false,
    wallMinNotional: 0,
    showHeatmapMagnifier: true,
    // 子面板 / 信号：TapeDelta 默认关（PRD v2 §8）；S3 再接
    showDeltaPane: false,
    showCvdPane: false,
    showSignals: false,
    // CVD 指标（cvd-indicator.md §3 默认值）：line / futures / never / 直方图开 / 背离关（regular）/ reliable 段关
    cvdStyle: 'line',
    cvdSource: 'futures',
    cvdReset: 'never',
    cvdShowDeltaHistogram: true,
    cvdShowDivergence: false,
    cvdDivergenceKinds: 'regular',
    cvdReliableSegments: false,
    // Volume 叠加 / VRVP：TapeDelta 默认关；参数默认镜像 @katana/ofc OFC_DEFAULT_OPTIONS
    showVolumeOverlay: false,
    volumeColorMode: 'classic',
    volumeMaPeriod: VOLUME_MA_PERIOD_RANGE.default,
    showVolumeMa: true,
    showClimax: true,
    volumeMinFilter: 0,
    showVolumeProfile: false,
    vrvpType: 'volume',
    valueAreaPct: VALUE_AREA_PCT_RANGE.default,
    vrvpRange: 'visible',
    showVrvpPocLine: true,
    volumeProfileWidth: 80,
    // Delta strip（CERE-333）：TapeDelta 默认 bars、累计线关、累计不重置
    deltaStripStyle: 'bars',
    showCumulativeLine: false,
    cumulativeReset: 'never',
    // POC（PRD §7 默认 Both；VA / Session VA / developing POC 为 ATAS 附加，默认关）
    pocMarker: 'both',
    showValueArea: false,
    sessionValueArea: false,
    sessionValueAreaRange: 'session',
    developingPoc: false,
    // Imbalance（PRD v2 §6 / §11 默认）：开 / Diagonal / 250% / 3 行 / All；ATAS 过滤关、只看堆叠关；Highlights + Bracket 开；色跟随色板
    showImbalance: true,
    imbalanceMode: 'diagonal',
    imbalanceRatio: IMBALANCE_RATIO_RANGE.default,
    minRowsInStack: 3,
    imbalanceMaxAge: 'all',
    imbalanceMinVolume: 0,
    imbalanceMinDifference: 0,
    imbalanceOnlyStacked: false,
    imbalanceCellHighlights: true,
    imbalanceStackBracket: true,
    imbalanceBuyColor: '',
    imbalanceSellColor: '',
    // Retest Ray（CERE-335；PRD v2 §11 三开关默认关；上限 / 线宽 / 线型镜像 OFC_DEFAULT_OPTIONS）
    imbalanceRetestRay: false,
    imbalanceKeepFilledRays: false,
    imbalanceOriginBox: false,
    imbalanceMaxFilledRays: IMBALANCE_MAX_FILLED_RAYS_RANGE.default,
    imbalanceRayLineWidth: 1,
    imbalanceRayLineStyle: 'solid',
    // 底部统计行（CERE-345）：默认开（TapeDelta 首页图形态），默认行 = DEFAULT_STAT_ROWS
    showStatsPane: true,
    tooltipMode: 'bar',
    // Side profile（CERE-332）：TapeDelta 默认关；参数镜像 @katana/ofc OFC_DEFAULT_OPTIONS（latest / volume / 12%）
    showProfile: false,
    profileBar: 'latest',
    profileType: 'volume',
    profileWidthPct: PROFILE_WIDTH_PCT_RANGE.default,
    // Signals（CERE-337）：六种标签默认全开（PRD §11），Cluster Search 五槽默认停用
    signalAbs: true,
    signalImb: true,
    signalDiv: true,
    signalExh: true,
    signalUa: true,
    signalHvn: true,
    // Tick Heatmap（CERE-342）：出厂 footprint；列宽 / 行高 / 聚合镜像 @katana/ofc OFC_DEFAULT_OPTIONS（4 / 自动 / 自动）
    chartType: 'footprint',
    tickColumnWidth: TICK_COLUMN_WIDTH_RANGE.default,
    tickRowHeight: TICK_ROW_HEIGHT_RANGE.auto,
    tickPriceGrouping: TICK_GROUPING_RANGE.auto,
    ...statsRowDefaults(),
    ...clusterSearchDefaults(),
  }
}

/** '' 或 #rrggbb 原样返回，其余落回 fallback（失衡自定义色） */
function hexOrAuto(v: unknown, fallback: string): string {
  return typeof v === 'string' && (v === '' || HEX_COLOR_RE.test(v)) ? v : fallback
}

function clampNumber(v: unknown, min: number, max: number, fallback: number, integer = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  const c = Math.min(max, Math.max(min, v))
  return integer ? Math.round(c) : c
}

/** "0 = 自动"的整数设置（Tick Heatmap 行高 / 聚合，与引擎 clampTickRowHeight / clampTickGrouping 同口径）：
 *  v < autoBelow → 0（自动）；其余有限值钳到 [min, max] 取整；非法回 fallback。行高 autoBelow = 0 之上任意正数都算手动（1 → 2）；
 *  聚合 autoBelow = 1（0.4 也是自动） */
function autoOrClamped(v: unknown, min: number, max: number, fallback: number, autoBelow: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  if (v <= 0 || v < autoBelow) return 0
  return Math.min(max, Math.max(min, Math.round(v)))
}

/**
 * config 落盘值 → OrderflowChartSettings，缺字段/非法类型落回默认值（纯函数，供设置抽屉与面板组件
 * 共用，亦供本文件单测独立验证——不依赖 React/canvas）。
 */
/** 有限且 ≥ 0 的数字原样返回，否则落回 fallback（notional 窗口 / whale 阈值：0 = 自动） */
function nonNegative(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback
}

export function readOrderflowChartSettings(
  config: Record<string, unknown> | undefined,
): OrderflowChartSettings {
  const base = defaultOrderflowChartSettings()
  if (!config) return base
  const c = config as Partial<OrderflowChartSettings>
  return {
    largeTradeMinNotional:
      typeof c.largeTradeMinNotional === 'number' && Number.isFinite(c.largeTradeMinNotional) && c.largeTradeMinNotional >= 0
        ? c.largeTradeMinNotional
        : base.largeTradeMinNotional,
    maxBubblesPerBar:
      typeof c.maxBubblesPerBar === 'number' && Number.isFinite(c.maxBubblesPerBar) && c.maxBubblesPerBar >= 1
        ? Math.floor(c.maxBubblesPerBar)
        : base.maxBubblesPerBar,
    largeTradeStyle: LARGE_TRADE_STYLES.includes(c.largeTradeStyle as LargeTradeStyle) ? (c.largeTradeStyle as LargeTradeStyle) : base.largeTradeStyle,
    largeTradeShape: LARGE_TRADE_SHAPES.includes(c.largeTradeShape as LargeTradeShape) ? (c.largeTradeShape as LargeTradeShape) : base.largeTradeShape,
    largeTradeBubbleScale:
      typeof c.largeTradeBubbleScale === 'number' &&
      Number.isFinite(c.largeTradeBubbleScale) &&
      c.largeTradeBubbleScale >= LARGE_TRADE_SCALE_RANGE.min &&
      c.largeTradeBubbleScale <= LARGE_TRADE_SCALE_RANGE.max
        ? Math.round(c.largeTradeBubbleScale)
        : base.largeTradeBubbleScale,
    largeTradeNotionalMin: nonNegative(c.largeTradeNotionalMin, base.largeTradeNotionalMin),
    largeTradeNotionalMax: nonNegative(c.largeTradeNotionalMax, base.largeTradeNotionalMax),
    largeTradeShowLabels: typeof c.largeTradeShowLabels === 'boolean' ? c.largeTradeShowLabels : base.largeTradeShowLabels,
    largeTradeWhaleThreshold: nonNegative(c.largeTradeWhaleThreshold, base.largeTradeWhaleThreshold),
    clusterKind: CLUSTER_KINDS.includes(c.clusterKind as ClusterKind) ? (c.clusterKind as ClusterKind) : base.clusterKind,
    cellShape: CELL_SHAPES.includes(c.cellShape as CellShape) ? (c.cellShape as CellShape) : base.cellShape,
    footprintColors: FOOTPRINT_COLORS.includes(c.footprintColors as FootprintColors) ? (c.footprintColors as FootprintColors) : base.footprintColors,
    colorIntensity: (COLOR_INTENSITIES as readonly number[]).includes(Number(c.colorIntensity)) ? Number(c.colorIntensity) : base.colorIntensity,
    fontSize: FONT_SIZES.includes(c.fontSize as FootprintFontSize) ? (c.fontSize as FootprintFontSize) : base.fontSize,
    volumeUnit: c.volumeUnit === 'usd' || c.volumeUnit === 'coin' ? c.volumeUnit : base.volumeUnit,
    volumeColoring: c.volumeColoring === 'mono' || c.volumeColoring === 'deltaTinted' ? c.volumeColoring : base.volumeColoring,
    clusterScaling: CLUSTER_SCALINGS.includes(c.clusterScaling as ClusterScalingSetting)
      ? (c.clusterScaling as ClusterScalingSetting)
      : base.clusterScaling,
    colorMode: FOOTPRINT_COLOR_MODES.includes(c.colorMode as FootprintColorMode) ? (c.colorMode as FootprintColorMode) : base.colorMode,
    customColorUp: isHexColor(c.customColorUp) ? c.customColorUp : base.customColorUp,
    customColorDown: isHexColor(c.customColorDown) ? c.customColorDown : base.customColorDown,
    maxVolumeFilter: nonNegative(c.maxVolumeFilter, base.maxVolumeFilter),
    minTextWidth: nonNegative(c.minTextWidth, base.minTextWidth),
    numberFormat: NUMBER_FORMATS.includes(c.numberFormat as NumberFormat) ? (c.numberFormat as NumberFormat) : base.numberFormat,
    showNakedPoc: typeof c.showNakedPoc === 'boolean' ? c.showNakedPoc : base.showNakedPoc,
    footprintTickSize:
      typeof c.footprintTickSize === 'number' && Number.isFinite(c.footprintTickSize) && c.footprintTickSize >= 0
        ? c.footprintTickSize
        : base.footprintTickSize,
    showHeatmap: typeof c.showHeatmap === 'boolean' ? c.showHeatmap : base.showHeatmap,
    heatmapVisibility:
      typeof c.heatmapVisibility === 'number' && Number.isFinite(c.heatmapVisibility)
        ? Math.round(Math.min(100, Math.max(0, c.heatmapVisibility)))
        : base.heatmapVisibility,
    heatmapColorScheme: normalizeHeatScheme(c.heatmapColorScheme) ?? base.heatmapColorScheme,
    heatmapLabels: typeof c.heatmapLabels === 'boolean' ? c.heatmapLabels : base.heatmapLabels,
    bigOrderLabelMinNotional:
      typeof c.bigOrderLabelMinNotional === 'number' && Number.isFinite(c.bigOrderLabelMinNotional) && c.bigOrderLabelMinNotional >= 0
        ? c.bigOrderLabelMinNotional
        : base.bigOrderLabelMinNotional,
    // Heatmap 组（CERE-338）：枚举只收合法值；长度 30–200 取整；阈值有限 ≥ 0（0 = 自动）
    showDepthProfile: typeof c.showDepthProfile === 'boolean' ? c.showDepthProfile : base.showDepthProfile,
    depthProfileSource: DEPTH_PROFILE_SOURCES.includes(c.depthProfileSource as DepthProfileSource) ? (c.depthProfileSource as DepthProfileSource) : base.depthProfileSource,
    depthProfileBrightness: DEPTH_PROFILE_BRIGHTNESS.includes(c.depthProfileBrightness as DepthProfileBrightness)
      ? (c.depthProfileBrightness as DepthProfileBrightness)
      : base.depthProfileBrightness,
    depthProfileLength: clampNumber(c.depthProfileLength, DEPTH_PROFILE_LENGTH_RANGE.min, DEPTH_PROFILE_LENGTH_RANGE.max, base.depthProfileLength, true),
    showWallSignals: typeof c.showWallSignals === 'boolean' ? c.showWallSignals : base.showWallSignals,
    wallMinNotional: nonNegative(c.wallMinNotional, base.wallMinNotional),
    showHeatmapMagnifier: typeof c.showHeatmapMagnifier === 'boolean' ? c.showHeatmapMagnifier : base.showHeatmapMagnifier,
    showDeltaPane: typeof c.showDeltaPane === 'boolean' ? c.showDeltaPane : base.showDeltaPane,
    showCvdPane: typeof c.showCvdPane === 'boolean' ? c.showCvdPane : base.showCvdPane,
    showSignals: typeof c.showSignals === 'boolean' ? c.showSignals : base.showSignals,
    cvdStyle: CVD_STYLES.includes(c.cvdStyle as CvdStyle) ? (c.cvdStyle as CvdStyle) : base.cvdStyle,
    cvdSource: CVD_SOURCES.includes(c.cvdSource as CvdSource) ? (c.cvdSource as CvdSource) : base.cvdSource,
    cvdReset: CVD_RESETS.includes(c.cvdReset as CvdResetMode) ? (c.cvdReset as CvdResetMode) : base.cvdReset,
    cvdShowDeltaHistogram: typeof c.cvdShowDeltaHistogram === 'boolean' ? c.cvdShowDeltaHistogram : base.cvdShowDeltaHistogram,
    cvdShowDivergence: typeof c.cvdShowDivergence === 'boolean' ? c.cvdShowDivergence : base.cvdShowDivergence,
    cvdDivergenceKinds: CVD_DIVERGENCE_KINDS.includes(c.cvdDivergenceKinds as CvdDivergenceFilter)
      ? (c.cvdDivergenceKinds as CvdDivergenceFilter)
      : base.cvdDivergenceKinds,
    cvdReliableSegments: typeof c.cvdReliableSegments === 'boolean' ? c.cvdReliableSegments : base.cvdReliableSegments,
    showVolumeOverlay: typeof c.showVolumeOverlay === 'boolean' ? c.showVolumeOverlay : base.showVolumeOverlay,
    volumeColorMode: VOLUME_COLOR_MODES.includes(c.volumeColorMode as VolumeColorMode) ? (c.volumeColorMode as VolumeColorMode) : base.volumeColorMode,
    volumeMaPeriod: clampNumber(c.volumeMaPeriod, VOLUME_MA_PERIOD_RANGE.min, VOLUME_MA_PERIOD_RANGE.max, base.volumeMaPeriod, true),
    showVolumeMa: typeof c.showVolumeMa === 'boolean' ? c.showVolumeMa : base.showVolumeMa,
    showClimax: typeof c.showClimax === 'boolean' ? c.showClimax : base.showClimax,
    volumeMinFilter: clampNumber(c.volumeMinFilter, 0, Number.MAX_SAFE_INTEGER, base.volumeMinFilter),
    showVolumeProfile: typeof c.showVolumeProfile === 'boolean' ? c.showVolumeProfile : base.showVolumeProfile,
    vrvpType: VRVP_TYPES.includes(c.vrvpType as VrvpType) ? (c.vrvpType as VrvpType) : base.vrvpType,
    valueAreaPct: clampNumber(c.valueAreaPct, VALUE_AREA_PCT_RANGE.min, VALUE_AREA_PCT_RANGE.max, base.valueAreaPct),
    vrvpRange: VRVP_RANGES.includes(c.vrvpRange as VrvpRange) ? (c.vrvpRange as VrvpRange) : base.vrvpRange,
    showVrvpPocLine: typeof c.showVrvpPocLine === 'boolean' ? c.showVrvpPocLine : base.showVrvpPocLine,
    volumeProfileWidth: clampNumber(c.volumeProfileWidth, 20, 400, base.volumeProfileWidth, true),
    deltaStripStyle: DELTA_STRIP_STYLES.includes(c.deltaStripStyle as DeltaStripStyle) ? (c.deltaStripStyle as DeltaStripStyle) : base.deltaStripStyle,
    showCumulativeLine: typeof c.showCumulativeLine === 'boolean' ? c.showCumulativeLine : base.showCumulativeLine,
    cumulativeReset: CVD_RESETS.includes(c.cumulativeReset as CvdResetMode) ? (c.cumulativeReset as CvdResetMode) : base.cumulativeReset,
    pocMarker: POC_MARKERS.includes(c.pocMarker as PocMarker) ? (c.pocMarker as PocMarker) : base.pocMarker,
    showValueArea: typeof c.showValueArea === 'boolean' ? c.showValueArea : base.showValueArea,
    sessionValueArea: typeof c.sessionValueArea === 'boolean' ? c.sessionValueArea : base.sessionValueArea,
    sessionValueAreaRange: SESSION_VA_RANGES.includes(c.sessionValueAreaRange as SessionVaRange)
      ? (c.sessionValueAreaRange as SessionVaRange)
      : base.sessionValueAreaRange,
    developingPoc: typeof c.developingPoc === 'boolean' ? c.developingPoc : base.developingPoc,
    // Imbalance 组（CERE-344）：select 项落盘为字符串，数值型用 Number() 归一；越界/非法一律回默认
    showImbalance: typeof c.showImbalance === 'boolean' ? c.showImbalance : base.showImbalance,
    imbalanceMode: IMBALANCE_MODES.includes(c.imbalanceMode as ImbalanceMethod) ? (c.imbalanceMode as ImbalanceMethod) : base.imbalanceMode,
    imbalanceRatio: clampNumber(c.imbalanceRatio, IMBALANCE_RATIO_RANGE.min, IMBALANCE_RATIO_RANGE.max, base.imbalanceRatio, true),
    minRowsInStack: (IMBALANCE_MIN_ROWS as readonly number[]).includes(Number(c.minRowsInStack)) ? Number(c.minRowsInStack) : base.minRowsInStack,
    imbalanceMaxAge: IMBALANCE_MAX_AGES.includes(String(c.imbalanceMaxAge) as ImbalanceMaxAgeSetting)
      ? (String(c.imbalanceMaxAge) as ImbalanceMaxAgeSetting)
      : base.imbalanceMaxAge,
    imbalanceMinVolume: nonNegative(c.imbalanceMinVolume, base.imbalanceMinVolume),
    imbalanceMinDifference: nonNegative(c.imbalanceMinDifference, base.imbalanceMinDifference),
    imbalanceOnlyStacked: typeof c.imbalanceOnlyStacked === 'boolean' ? c.imbalanceOnlyStacked : base.imbalanceOnlyStacked,
    imbalanceCellHighlights: typeof c.imbalanceCellHighlights === 'boolean' ? c.imbalanceCellHighlights : base.imbalanceCellHighlights,
    imbalanceStackBracket: typeof c.imbalanceStackBracket === 'boolean' ? c.imbalanceStackBracket : base.imbalanceStackBracket,
    imbalanceBuyColor: hexOrAuto(c.imbalanceBuyColor, base.imbalanceBuyColor),
    imbalanceSellColor: hexOrAuto(c.imbalanceSellColor, base.imbalanceSellColor),
    // Retest Ray（CERE-335）：布尔只认布尔；上限钳到 0–500 取整；线宽只接受 1/2/3（select 落盘的字符串也接受）；线型只接受枚举
    imbalanceRetestRay: typeof c.imbalanceRetestRay === 'boolean' ? c.imbalanceRetestRay : base.imbalanceRetestRay,
    imbalanceKeepFilledRays: typeof c.imbalanceKeepFilledRays === 'boolean' ? c.imbalanceKeepFilledRays : base.imbalanceKeepFilledRays,
    imbalanceOriginBox: typeof c.imbalanceOriginBox === 'boolean' ? c.imbalanceOriginBox : base.imbalanceOriginBox,
    imbalanceMaxFilledRays: clampNumber(c.imbalanceMaxFilledRays, IMBALANCE_MAX_FILLED_RAYS_RANGE.min, IMBALANCE_MAX_FILLED_RAYS_RANGE.max, base.imbalanceMaxFilledRays, true),
    imbalanceRayLineWidth: (IMBALANCE_RAY_LINE_WIDTHS as readonly number[]).includes(Number(c.imbalanceRayLineWidth))
      ? Number(c.imbalanceRayLineWidth)
      : base.imbalanceRayLineWidth,
    imbalanceRayLineStyle: IMBALANCE_RAY_LINE_STYLES.includes(c.imbalanceRayLineStyle as RayLineStyle)
      ? (c.imbalanceRayLineStyle as RayLineStyle)
      : base.imbalanceRayLineStyle,
    showStatsPane: typeof c.showStatsPane === 'boolean' ? c.showStatsPane : base.showStatsPane,
    tooltipMode: TOOLTIP_MODE_OPTIONS.includes(c.tooltipMode as TooltipMode) ? (c.tooltipMode as TooltipMode) : base.tooltipMode,
    // Side profile 组（CERE-332）：布尔只认布尔；枚举只认枚举；宽度 % 钳到 6–20 取整
    showProfile: typeof c.showProfile === 'boolean' ? c.showProfile : base.showProfile,
    profileBar: PROFILE_BAR_OPTIONS.includes(c.profileBar as ProfileBar) ? (c.profileBar as ProfileBar) : base.profileBar,
    profileType: PROFILE_TYPE_OPTIONS.includes(c.profileType as ProfileType) ? (c.profileType as ProfileType) : base.profileType,
    profileWidthPct: clampNumber(c.profileWidthPct, PROFILE_WIDTH_PCT_RANGE.min, PROFILE_WIDTH_PCT_RANGE.max, base.profileWidthPct, true),
    signalAbs: typeof c.signalAbs === 'boolean' ? c.signalAbs : base.signalAbs,
    signalImb: typeof c.signalImb === 'boolean' ? c.signalImb : base.signalImb,
    signalDiv: typeof c.signalDiv === 'boolean' ? c.signalDiv : base.signalDiv,
    signalExh: typeof c.signalExh === 'boolean' ? c.signalExh : base.signalExh,
    signalUa: typeof c.signalUa === 'boolean' ? c.signalUa : base.signalUa,
    signalHvn: typeof c.signalHvn === 'boolean' ? c.signalHvn : base.signalHvn,
    // Tick Heatmap 组（CERE-342）：枚举只认枚举；列宽钳 2–12 取整；行高 0 = 自动、否则钳 2–40 取整；聚合 0 = 自动、否则钳 1–1000 取整
    chartType: CHART_TYPE_OPTIONS.includes(c.chartType as ChartType) ? (c.chartType as ChartType) : base.chartType,
    tickColumnWidth: clampNumber(c.tickColumnWidth, TICK_COLUMN_WIDTH_RANGE.min, TICK_COLUMN_WIDTH_RANGE.max, base.tickColumnWidth, true),
    tickRowHeight: autoOrClamped(c.tickRowHeight, TICK_ROW_HEIGHT_RANGE.min, TICK_ROW_HEIGHT_RANGE.max, base.tickRowHeight, 0),
    tickPriceGrouping: autoOrClamped(c.tickPriceGrouping, TICK_GROUPING_RANGE.min, TICK_GROUPING_RANGE.max, base.tickPriceGrouping, TICK_GROUPING_RANGE.min),
    ...readStatsRows(c, base),
    ...readClusterSearch(config, base),
  }
}

/** Cluster Search 五槽：启用只收布尔；数值只收有限数字（Delta ≤ 允许负数，其余负数原样存但不生效）；色只收 #rrggbb；样式只收枚举 */
function readClusterSearch(c: Record<string, unknown>, base: ClusterSearchSettings): ClusterSearchSettings {
  const out: Record<string, boolean | number | string> = {}
  for (const slot of CLUSTER_SEARCH_SLOTS) {
    const en = c[csKey(slot, 'Enabled')]
    out[csKey(slot, 'Enabled')] = typeof en === 'boolean' ? en : base[csKey(slot, 'Enabled')]
    for (const f of CLUSTER_SEARCH_NUMBER_FIELDS) {
      const v = c[csKey(slot, f)]
      out[csKey(slot, f)] = typeof v === 'number' && Number.isFinite(v) ? v : base[csKey(slot, f)]
    }
    const color = c[csKey(slot, 'Color')]
    out[csKey(slot, 'Color')] = isHexColor(color) ? color : base[csKey(slot, 'Color')]
    const style = c[csKey(slot, 'Style')]
    out[csKey(slot, 'Style')] = CLUSTER_SEARCH_STYLES.includes(style as ClusterSearchStyle) ? (style as ClusterSearchStyle) : base[csKey(slot, 'Style')]
  }
  return out as ClusterSearchSettings
}

/** 十二个统计行开关：只有布尔值覆盖默认 */
function readStatsRows(c: Partial<OrderflowChartSettings>, base: OrderflowChartSettings): Record<StatsRowSettingKey, boolean> {
  const out = {} as Record<StatsRowSettingKey, boolean>
  for (const k of STAT_ROW_KEYS) {
    const key = STATS_ROW_SETTING_KEYS[k]
    const v = c[key]
    out[key] = typeof v === 'boolean' ? v : base[key]
  }
  return out
}

/** 设置值 → 引擎 clusterScaling 选项（hybrid 展开为 {hybrid: weight}） */
export function clusterScalingOption(setting: ClusterScalingSetting): 'visibleRange' | 'datapoint' | { hybrid: number } {
  return setting === 'hybrid' ? { hybrid: HYBRID_SCALING_WEIGHT } : setting
}

/** Cluster 模式的工具栏文案（PRD §2.1 表格：模式名 + 快捷键 1-4） */
export const CLUSTER_KIND_LABELS: Record<ClusterKind, { short: string; label: string; key: string }> = {
  bidAsk: { short: 'B×A', label: 'Footprint — Bid×Ask', key: '1' },
  delta: { short: 'Δ', label: 'Footprint — Delta', key: '2' },
  deltaCentered: { short: 'Δc', label: 'Footprint — Delta Centered（ATAS：零线居中双向条）', key: '3' },
  volume: { short: 'Vol', label: 'Footprint — Volume', key: '4' },
  table: { short: 'Tbl', label: 'Footprint — Table（ATAS：bid | ask | vol | Δ 四列）', key: '5' },
  trades: { short: 'Trd', label: 'Footprint — Trades（ATAS：每档成交笔数，需数据源提供）', key: '6' },
  time: { short: 'Time', label: 'Footprint — Time（ATAS：每档驻留秒，需数据源提供）', key: '7' },
}

// 设置抽屉 FieldSpec schema（issue #8 契约，FieldSpecForm 通用渲染器消费）——
// 非空 settings 数组是 panel-registry.tsx withSettingsProps() 判断"该面板需要 config/onConfigChange
// prop"的唯一信号（见 footprint.tsx / order-book.tsx 同款用法）。
export const ORDERFLOW_CHART_FIELD_SPECS: FieldSpec[] = [
  // ---- Large Trades 组（PRD large-trades.md §2 / CERE-346）：FieldSpec 无分组概念，用 "Large Trades ·" 前缀连成一组 ----
  {
    key: 'largeTradeMinNotional',
    label: 'Large Trades · 入池阈值（手数）',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
  },
  {
    key: 'maxBubblesPerBar',
    label: 'Large Trades · 每根 bar 最多气泡数',
    kind: 'number',
    default: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
  },
  { key: 'largeTradeStyle', label: 'Large Trades · 风格', kind: 'select', default: 'flat', options: [
    { value: 'flat', label: 'Flat — 实心哑光盘（默认）' },
    { value: '3d', label: '3D — 径向渐变 + 高光' },
  ] },
  { key: 'largeTradeShape', label: 'Large Trades · Marker 形状', kind: 'select', default: 'circle', options: [
    { value: 'circle', label: 'Circle 圆' },
    { value: 'square', label: 'Square 方' },
    { value: 'triangle', label: 'Triangle 三角（买朝上 / 卖朝下）' },
  ] },
  { key: 'largeTradeBubbleScale', label: `Large Trades · Bubble scale（%，${LARGE_TRADE_SCALE_RANGE.min}–${LARGE_TRADE_SCALE_RANGE.max}）`, kind: 'number', default: LARGE_TRADE_SCALE_RANGE.default },
  { key: 'largeTradeNotionalMin', label: 'Large Trades · Min notional（USD，0 = 自动 80 分位）', kind: 'number', default: 0 },
  { key: 'largeTradeNotionalMax', label: 'Large Trades · Max notional（USD，0 = 自动最大值）', kind: 'number', default: 0 },
  { key: 'largeTradeShowLabels', label: 'Large Trades · 气泡内 USD 标签', kind: 'boolean', default: true },
  { key: 'largeTradeWhaleThreshold', label: 'Large Trades · Whale 阈值（USD，0 = 自动前 5%）', kind: 'number', default: 0 },
  {
    key: 'clusterKind',
    label: 'Cluster 模式',
    kind: 'select',
    default: 'bidAsk',
    options: CLUSTER_KINDS.map((k) => ({ value: k, label: `${CLUSTER_KIND_LABELS[k].label}（${CLUSTER_KIND_LABELS[k].key}）` })),
  },
  // ---- General 组（footprint-panel.md §11 General + CERE-330 ATAS 项）：TapeDelta 的 Cell Shape / Colors / Intensity / Font / Unit /
  //      Volume Coloring 与 ATAS 的 Cluster Scaling / Color mode / Custom 双色 / Max volume filter / 最小文本宽 / 数字格式合成一组 ----
  { key: 'cellShape', label: 'General · Cell Shape', kind: 'select', default: 'advanced', options: [
    { value: 'basic', label: 'Basic — 等宽 cluster cell，强度随量' },
    { value: 'advanced', label: 'Advanced — 变宽 profile 条（默认）' },
  ] },
  { key: 'footprintColors', label: 'General · Footprint Colors', kind: 'select', default: 'default', options: [
    { value: 'default', label: 'Default（红 / 青）' },
    { value: 'classic', label: 'Classic（红 / 绿）' },
    { value: 'sapphire', label: 'Sapphire（洋红 / 石板蓝）' },
    { value: 'mono', label: 'Mono' },
    { value: 'reversed', label: 'Reversed' },
    { value: 'inherit', label: 'Inherit（跟随蜡烛色）' },
  ] },
  { key: 'colorIntensity', label: 'General · Color Intensity', kind: 'select', default: '100', options: COLOR_INTENSITIES.map((v) => ({ value: String(v), label: `${v}%` })) },
  { key: 'fontSize', label: 'General · Font Size', kind: 'select', default: 'default', options: FONT_SIZES.map((v) => ({ value: v, label: v.toUpperCase() })) },
  { key: 'volumeUnit', label: 'General · Volume Unit', kind: 'select', default: 'usd', options: [
    { value: 'usd', label: 'USD（名义价值）' },
    { value: 'coin', label: 'Coin（交易所原始量）' },
  ] },
  { key: 'volumeColoring', label: 'General · Volume Coloring（Volume / Trades / Time 模式）', kind: 'select', default: 'mono', options: [
    { value: 'mono', label: 'Mono' },
    { value: 'deltaTinted', label: 'Delta-tinted' },
  ] },
  {
    key: 'clusterScaling',
    label: 'General · Cluster Scaling（ATAS：chip 底色强度的归一分母）',
    kind: 'select',
    default: 'datapoint',
    options: [
      { value: 'visibleRange', label: 'Visible range — 可见 bars 最大档量' },
      { value: 'datapoint', label: 'Data point — 本 bar 最大档量（默认）' },
      { value: 'hybrid', label: `Hybrid — visible × ${HYBRID_SCALING_WEIGHT} + bar × ${1 - HYBRID_SCALING_WEIGHT}` },
    ],
  },
  { key: 'colorMode', label: 'General · Color mode（ATAS）', kind: 'select', default: 'default', options: [
    { value: 'default', label: 'Default — 各簇类型自己的规则' },
    { value: 'volume', label: 'Volume — 底色强度按档位总量' },
    { value: 'delta', label: 'Delta — 按 Δ 符号取色、强度按 |Δ|' },
    { value: 'trades', label: 'Trades — 强度按成交笔数（需数据源提供）' },
    { value: 'time', label: 'Time — 强度按驻留时间（需数据源提供）' },
    { value: 'custom', label: 'Custom — 自定义买 / 卖双色' },
  ] },
  { key: 'customColorUp', label: 'General · Custom 买色（Color mode = Custom）', kind: 'select', default: OFC_DEFAULT_OPTIONS.customColors.up, options: [...CUSTOM_COLOR_PRESETS] },
  { key: 'customColorDown', label: 'General · Custom 卖色（Color mode = Custom）', kind: 'select', default: OFC_DEFAULT_OPTIONS.customColors.down, options: [...CUSTOM_COLOR_PRESETS] },
  { key: 'maxVolumeFilter', label: 'General · Max volume filter（档位原始量 < N 不画；0 = 关）', kind: 'number', default: 0 },
  { key: 'minTextWidth', label: 'General · 最小文本宽（px；chip 可用宽 < N 不画数字；0 = 放得下才画）', kind: 'number', default: 0 },
  { key: 'numberFormat', label: 'General · 数字格式', kind: 'select', default: 'auto', options: [
    { value: 'auto', label: 'Auto — ≥1K 缩写 K / M（默认）' },
    { value: 'raw', label: 'Raw — 原始数字' },
    { value: 'k', label: 'K — 一律千位（≥1M 仍 M）' },
  ] },
  {
    key: 'footprintTickSize',
    label: 'Tick（价格步长；0 = 自动 = 交易所 tick × 行高合并；BTC 建议 5–25）',
    kind: 'number',
    default: 0,
  },
  { key: 'showHeatmap', label: 'Orderbook Heatmap（背景）', kind: 'boolean', default: true },
  { key: 'heatmapVisibility', label: 'Heatmap 可见度 %（0 = 关；顶栏滑杆同值）', kind: 'number', default: HEATMAP_VISIBILITY_DEFAULT },
  {
    key: 'heatmapColorScheme',
    label: 'Heatmap Color Scheme',
    kind: 'select',
    default: 'viridis',
    options: HEAT_SCHEMES.map((s) => ({ value: s, label: HEAT_SCHEME_LABELS[s] })),
  },
  { key: 'heatmapLabels', label: 'Heatmap 格子标量（格宽 ≥ 28px 且行高 ≥ 12px）', kind: 'boolean', default: true },
  { key: 'bigOrderLabelMinNotional', label: '大单标数阈值（名义价值，0 = 关；ATAS DOM Levels）', kind: 'number', default: 0 },
  // ---- Heatmap 组（CERE-338，PRD orderbook-heatmap.md §3 Depth Profile / Walls；顺序 = HEATMAP_GROUP_KEYS） ----
  { key: 'showDepthProfile', label: 'Heatmap · Depth Profile（右缘累计 bid 现价下 / ask 现价上）', kind: 'boolean', default: false },
  {
    key: 'depthProfileSource',
    label: 'Heatmap · Profile Source',
    kind: 'select',
    default: 'heatmap',
    options: DEPTH_PROFILE_SOURCES.map((s) => ({ value: s, label: DEPTH_PROFILE_SOURCE_LABELS[s] })),
  },
  {
    key: 'depthProfileBrightness',
    label: 'Heatmap · Profile Brightness',
    kind: 'select',
    default: 'normal',
    options: DEPTH_PROFILE_BRIGHTNESS.map((b) => ({ value: b, label: DEPTH_PROFILE_BRIGHTNESS_LABELS[b] })),
  },
  {
    key: 'depthProfileLength',
    label: `Heatmap · Profile Length %（${DEPTH_PROFILE_LENGTH_RANGE.min}–${DEPTH_PROFILE_LENGTH_RANGE.max}；100 = 绘图区宽 9%）`,
    kind: 'number',
    default: DEPTH_PROFILE_LENGTH_RANGE.default,
  },
  { key: 'showWallSignals', label: 'Heatmap · Wall Signals（连续 ≥ 3 列 = 墙 `W 12.4M`；消失未触及 = pulled ×；吃掉后 ≤ 2 列回填 = iceberg ↻）', kind: 'boolean', default: false },
  { key: 'wallMinNotional', label: 'Heatmap · 墙阈值（名义价值，0 = 自动 p90）', kind: 'number', default: 0 },
  { key: 'showHeatmapMagnifier', label: 'Heatmap · Magnifier（悬停热图格 Price | Time | Depth）', kind: 'boolean', default: true },
  { key: 'showDeltaPane', label: 'Delta · Show delta strip（主图下方 72px 薄面板，可拖；画法 / 累计线见 Delta · 组）', kind: 'boolean', default: false },
  { key: 'showCvdPane', label: 'CVD 子面板（S4 接入前为旧版面板）', kind: 'boolean', default: false },
  { key: 'showSignals', label: '信号标记总开关（TapeDelta 六种标签 ABS / IMB / DIV / EXH / UA / HVN；细项见 Signals · 组）', kind: 'boolean', default: false },
  // CVD 组（cvd-indicator.md §3 / CERE-339）——只在 showCvdPane 开时生效
  { key: 'cvdStyle', label: 'CVD · Style', kind: 'select', default: 'line', options: [
    { value: 'line', label: 'Line（折线）' },
    { value: 'candles', label: 'Candles（累计 delta OHLC）' },
    { value: 'bars', label: 'Bars（零线起柱）' },
  ] },
  { key: 'cvdSource', label: 'CVD · Source（宿主暂无 spot 流：spot / both 降级为 futures）', kind: 'select', default: 'futures', options: [
    { value: 'futures', label: 'Futures' },
    { value: 'spot', label: 'Spot' },
    { value: 'both', label: 'Both（两条线 + 分歧标记）' },
  ] },
  { key: 'cvdReset', label: 'CVD · 累计重置（ATAS）', kind: 'select', default: 'never', options: [
    { value: 'never', label: 'Never' },
    { value: 'session', label: 'Session（bar 间隔 ≥ 4h 视为新 session）' },
    { value: 'daily', label: 'Daily（UTC 日界）' },
  ] },
  { key: 'cvdShowDeltaHistogram', label: 'CVD · 底部 delta 直方图', kind: 'boolean', default: true },
  { key: 'cvdShowDivergence', label: 'CVD · 背离线', kind: 'boolean', default: false },
  { key: 'cvdDivergenceKinds', label: 'CVD · 背离类型', kind: 'select', default: 'regular', options: [
    { value: 'regular', label: 'Regular（常规）' },
    { value: 'hidden', label: 'Hidden（隐藏）' },
    { value: 'both', label: 'Regular + Hidden' },
  ] },
  { key: 'cvdReliableSegments', label: 'CVD · reliable 段虚线（Flowsurface 附加）', kind: 'boolean', default: false },
  // Volume 组（CERE-347）：主图底部 20% 叠加
  { key: 'showVolumeOverlay', label: 'Volume · 叠加（主图底部 20%）', kind: 'boolean', default: false },
  { key: 'volumeColorMode', label: 'Volume · 着色', kind: 'select', default: 'classic', options: [
    { value: 'classic', label: 'Classic — 蜡烛方向 + 量级三档亮度' },
    { value: 'pressure', label: 'Pressure — 收盘位置三色' },
    { value: 'delta', label: 'Delta — 按 delta 符号' },
  ] },
  { key: 'volumeMaPeriod', label: `Volume · MA 周期（${VOLUME_MA_PERIOD_RANGE.min}–${VOLUME_MA_PERIOD_RANGE.max}）`, kind: 'number', default: VOLUME_MA_PERIOD_RANGE.default },
  { key: 'showVolumeMa', label: 'Volume · MA 线', kind: 'boolean', default: true },
  { key: 'showClimax', label: 'Volume · CLX 高潮标记（量 > MA×2.5 且影线 ≥ 40%）', kind: 'boolean', default: true },
  { key: 'volumeMinFilter', label: 'Volume · 最小量过滤（0 = 不过滤）', kind: 'number', default: 0 },
  // VRVP 组（CERE-347）：右缘量分布
  { key: 'showVolumeProfile', label: 'VRVP · 量分布侧栏', kind: 'boolean', default: false },
  { key: 'vrvpType', label: 'VRVP · Profile type', kind: 'select', default: 'volume', options: [
    { value: 'volume', label: 'Volume（总量）' },
    { value: 'delta', label: 'Delta（|买−卖|，按符号着色）' },
    { value: 'bidAsk', label: 'Bid×Ask（买右卖左分色）' },
    { value: 'trades', label: 'Trades（成交笔数）' },
  ] },
  { key: 'valueAreaPct', label: `VRVP · 价值区 %（${VALUE_AREA_PCT_RANGE.min}–${VALUE_AREA_PCT_RANGE.max}）`, kind: 'number', default: VALUE_AREA_PCT_RANGE.default },
  { key: 'vrvpRange', label: 'VRVP · 范围', kind: 'select', default: 'visible', options: [
    { value: 'visible', label: 'Visible — 可见窗口' },
    { value: 'session', label: 'Session — 当前交易日（UTC）' },
    { value: 'fixed', label: 'Fixed — 两根 bar 之间（引擎 vrvpFixedFrom/To）' },
  ] },
  { key: 'showVrvpPocLine', label: 'VRVP · POC 跨图虚线', kind: 'boolean', default: true },
  { key: 'volumeProfileWidth', label: 'VRVP · 最大宽度（px）', kind: 'number', default: 80 },
  // Delta strip 组（delta-histogram.md §2 / CERE-333）——只在 showDeltaPane 开时生效
  { key: 'deltaStripStyle', label: 'Delta · Style', kind: 'select', default: 'bars', options: [
    { value: 'bars', label: 'Bars — 每根 bar 一根 delta 柱（TapeDelta）' },
    { value: 'candles', label: 'Candles — ATAS delta candles（bar 内 delta OHLC）' },
  ] },
  { key: 'showCumulativeLine', label: 'Delta · 累计线（运行累计 delta，1.5px）', kind: 'boolean', default: false },
  { key: 'cumulativeReset', label: 'Delta · 累计重置（ATAS）', kind: 'select', default: 'never', options: [
    { value: 'never', label: 'Never' },
    { value: 'session', label: 'Session（bar 间隔 ≥ 4h 视为新 session）' },
    { value: 'daily', label: 'Daily（UTC 日界）' },
  ] },
  // POC 组（CERE-331；PRD §7 Display → POC Marker + ATAS Value Area / Session VA / developing POC + Naked POC 转正）
  { key: 'pocMarker', label: 'POC · Marker', kind: 'select', default: 'both', options: [
    { value: 'off', label: 'Off — 只保留 1px 金框' },
    { value: 'glow', label: 'Glow — chip 外 4px 同色光晕' },
    { value: 'ticks', label: 'Ticks — POC 行左右各 6px 短横' },
    { value: 'both', label: 'Both — 光晕 + 短横（默认）' },
  ] },
  { key: 'showValueArea', label: 'POC · Value Area（bar 级 VAH/VAL 左缘标记；百分比共用 VRVP · 价值区 %）', kind: 'boolean', default: false },
  { key: 'sessionValueArea', label: 'POC · Session VA（POC / VAH / VAL 跨图虚线）', kind: 'boolean', default: false },
  { key: 'sessionValueAreaRange', label: 'POC · Session VA 范围', kind: 'select', default: 'session', options: [
    { value: 'session', label: 'Session — 当前交易日（UTC）' },
    { value: 'visible', label: 'Visible — 可见窗口' },
  ] },
  { key: 'developingPoc', label: 'POC · Developing POC（session 内逐 bar 累计 POC 折线）', kind: 'boolean', default: false },
  { key: 'showNakedPoc', label: 'POC · Naked POC 高亮（未被后续 bar 覆盖 = Naked 橙 2px 边 / Filled 1px）', kind: 'boolean', default: false },
  // Imbalance 组（CERE-344 / PRD v2 §6）：Detection（总开关 / Mode / Ratio / Min Rows / Max Age + ATAS 最小量·最小差·只看堆叠）
  // + Display（Cell Highlights / Stack Bracket / 买卖自定义色）
  { key: 'showImbalance', label: 'Imbalance · Stacked Imbalances（总开关）', kind: 'boolean', default: true },
  { key: 'imbalanceMode', label: 'Imbalance · Mode', kind: 'select', default: 'diagonal', options: [
    { value: 'diagonal', label: 'Diagonal — P 档买 vs P−1 档卖（默认）' },
    { value: 'horizontal', label: 'Horizontal — 同档买 vs 卖（更松、更多噪音）' },
  ] },
  {
    key: 'imbalanceRatio',
    label: `Imbalance · Ratio %（${IMBALANCE_RATIO_RANGE.min}–${IMBALANCE_RATIO_RANGE.max}；Default ${IMBALANCE_RATIO_PRESETS.default} / Standard ${IMBALANCE_RATIO_PRESETS.standard} / Strict ${IMBALANCE_RATIO_PRESETS.strict} / Extreme ${IMBALANCE_RATIO_PRESETS.extreme}）`,
    kind: 'number',
    default: IMBALANCE_RATIO_RANGE.default,
  },
  { key: 'minRowsInStack', label: 'Imbalance · Min Rows in Stack', kind: 'select', default: '3', options: IMBALANCE_MIN_ROWS.map((v) => ({ value: String(v), label: String(v) })) },
  { key: 'imbalanceMaxAge', label: 'Imbalance · Max Age（bars）', kind: 'select', default: 'all', options: [
    { value: 'all', label: 'All — 不限' },
    { value: '50', label: '50' },
    { value: '100', label: '100' },
    { value: '200', label: '200' },
  ] },
  { key: 'imbalanceMinVolume', label: 'Imbalance · 最小量（ATAS Volume filter；双边之和 < N 不判，0 = 关）', kind: 'number', default: 0 },
  { key: 'imbalanceMinDifference', label: 'Imbalance · 最小差（ATAS Minimum difference；绝对差 < N 不判，0 = 关）', kind: 'number', default: 0 },
  { key: 'imbalanceOnlyStacked', label: 'Imbalance · 只看堆叠（ATAS；隐藏单行失衡）', kind: 'boolean', default: false },
  { key: 'imbalanceCellHighlights', label: 'Imbalance · Cell Highlights（失衡格加浓 + 数字变色）', kind: 'boolean', default: true },
  { key: 'imbalanceStackBracket', label: 'Imbalance · Stack Bracket（起源 bar 边缘 ] / [ 括号）', kind: 'boolean', default: true },
  { key: 'imbalanceBuyColor', label: 'Imbalance · 买失衡色', kind: 'select', default: '', options: [...IMBALANCE_COLOR_PRESETS] },
  { key: 'imbalanceSellColor', label: 'Imbalance · 卖失衡色', kind: 'select', default: '', options: [...IMBALANCE_COLOR_PRESETS] },
  // Display 层 3 Retest Ray（CERE-335 = ATAS Imbalance lines）：射线 / Keep Filled Rays / Origin Box + 上限 / 线宽 / 线型
  { key: 'imbalanceRetestRay', label: 'Imbalance · Retest Ray（区间上下沿向右延伸，价格回测即终止；ATAS Imbalance lines）', kind: 'boolean', default: false },
  { key: 'imbalanceKeepFilledRays', label: 'Imbalance · Keep Filled Rays（已触及线淡显保留）', kind: 'boolean', default: false },
  { key: 'imbalanceOriginBox', label: 'Imbalance · Origin Box（起源 bar 后加阴影框）', kind: 'boolean', default: false },
  { key: 'imbalanceMaxFilledRays', label: `Imbalance · 已触及线保留上限（${IMBALANCE_MAX_FILLED_RAYS_RANGE.min}–${IMBALANCE_MAX_FILLED_RAYS_RANGE.max}，最近触及者优先）`, kind: 'number', default: IMBALANCE_MAX_FILLED_RAYS_RANGE.default },
  { key: 'imbalanceRayLineWidth', label: 'Imbalance · 射线线宽（px）', kind: 'select', default: '1', options: IMBALANCE_RAY_LINE_WIDTHS.map((v) => ({ value: String(v), label: `${v} px` })) },
  { key: 'imbalanceRayLineStyle', label: 'Imbalance · 射线线型', kind: 'select', default: 'solid', options: [
    { value: 'solid', label: 'Solid 实线' },
    { value: 'dashed', label: 'Dashed 虚线' },
  ] },
  // Statistic 组（CERE-345）：底部统计行开关 + 十二行勾选（顺序 = STAT_ROW_KEYS = 面板行序）
  { key: 'showStatsPane', label: 'Statistic · 底部统计行（ATAS Cluster Statistic；点标题折叠、拖手柄调高）', kind: 'boolean', default: true },
  ...STAT_ROW_KEYS.map(
    (k): FieldSpec => ({
      key: STATS_ROW_SETTING_KEYS[k],
      label: `Statistic · 行 · ${STAT_ROW_LABELS[k]}${k === 'trades' || k === 'time' ? '（需数据源提供，历史为 —）' : ''}`,
      kind: 'boolean',
      default: DEFAULT_STAT_ROWS.includes(k),
    }),
  ),
  // Tooltip 组（CERE-336）：bar / cell 两级
  { key: 'tooltipMode', label: 'Tooltip · 模式（bar = TapeDelta 截图版式；cell = 六行单元版；按住 Alt 临时切 cell）', kind: 'select', default: 'bar', options: [
    { value: 'bar', label: 'Bar — Bar #n · 时间 / LEVEL / Bid Ask Δ / Volume / Delta + 比例条 / POC / Max Δ / Levels / Trades·Time / VAH·VAL / SIGNALS' },
    { value: 'cell', label: 'Cell — Price level / Bid / Ask / Delta / Imbalance ratio / Aggressor side' },
  ] },
  // Side profile 组（CERE-332 / PRD §8 Display → Show profile）：右缘独立缩放 profile，锚定当前 bar；ATAS profile type 五选一
  { key: 'showProfile', label: 'Side profile · Show profile（右缘独立缩放 profile，锚定当前 bar；绘图区按宽度 % 缩窄，不叠在 chip 上）', kind: 'boolean', default: false },
  { key: 'profileBar', label: 'Side profile · 锚定 bar', kind: 'select', default: 'latest', options: [
    { value: 'latest', label: 'Latest — 最新 bar（看历史时仍读当前 bar）' },
    { value: 'active', label: 'Active — 十字光标所在 bar（移入 profile 区保持）' },
  ] },
  { key: 'profileType', label: 'Side profile · Profile type（ATAS）', kind: 'select', default: 'volume', options: [
    { value: 'volume', label: 'Volume（总量，单色）' },
    { value: 'delta', label: 'Delta（|买−卖|，按符号双色）' },
    { value: 'bidAsk', label: 'Bid×Ask（左卖右买）' },
    { value: 'trades', label: 'Trades（成交笔数，需数据源提供）' },
    { value: 'time', label: 'Time（驻留时间，需数据源提供）' },
  ] },
  { key: 'profileWidthPct', label: `Side profile · 宽度 %（${PROFILE_WIDTH_PCT_RANGE.min}–${PROFILE_WIDTH_PCT_RANGE.max}，占绘图区宽）`, kind: 'number', default: PROFILE_WIDTH_PCT_RANGE.default },
  // Signals 组（CERE-337 / signal-markers.md v2 §2 + ATAS Cluster Search）：六种标签独立开关（总开关 = 上面的 showSignals）
  // + 五槽 Cluster Search 规则（启用 / 七个条件 / 高亮色 / 样式；命中进 tooltip SIGNALS 区 `CS #n`）
  { key: 'signalAbs', label: 'Signals · ABS 吸收（极值端 chip 描边 + 标签）', kind: 'boolean', default: true },
  { key: 'signalImb', label: 'Signals · IMB 失衡堆叠（圆点 + 标签，买右卖左）', kind: 'boolean', default: true },
  { key: 'signalDiv', label: 'Signals · DIV 背离（bar 底金色 ▲ / ▼ + 标签）', kind: 'boolean', default: true },
  { key: 'signalExh', label: 'Signals · EXH 衰竭（bar 顶 / 底紫色圆环 + 标签）', kind: 'boolean', default: true },
  { key: 'signalUa', label: 'Signals · UA 未完成拍卖（极值档右侧短横 + 标签）', kind: 'boolean', default: true },
  { key: 'signalHvn', label: 'Signals · HVN 高量节点（POC 行右侧标签）', kind: 'boolean', default: true },
  ...CLUSTER_SEARCH_SLOTS.flatMap((slot): FieldSpec[] => [
    { key: csKey(slot, 'Enabled'), label: `Signals · Cluster Search #${slot} · 启用`, kind: 'boolean', default: false },
    { key: csKey(slot, 'VolumeGte'), label: `Signals · Cluster Search #${slot} · Volume ≥（档位原始量；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'DeltaGte'), label: `Signals · Cluster Search #${slot} · Delta ≥（> 0 生效；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'DeltaLte'), label: `Signals · Cluster Search #${slot} · Delta ≤（< 0 生效；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'TradesGte'), label: `Signals · Cluster Search #${slot} · Trades ≥（需数据源提供；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'TimeGte'), label: `Signals · Cluster Search #${slot} · Time ≥（秒，需数据源提供；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'BidAskRatioGte'), label: `Signals · Cluster Search #${slot} · Bid:Ask ≥（主动卖占优；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'AskBidRatioGte'), label: `Signals · Cluster Search #${slot} · Ask:Bid ≥（主动买占优；0 = 不限）`, kind: 'number', default: 0 },
    { key: csKey(slot, 'Color'), label: `Signals · Cluster Search #${slot} · 高亮色`, kind: 'select', default: CLUSTER_SEARCH_SLOT_COLORS[slot], options: [...CUSTOM_COLOR_PRESETS] },
    { key: csKey(slot, 'Style'), label: `Signals · Cluster Search #${slot} · 样式`, kind: 'select', default: 'fill', options: [...CLUSTER_SEARCH_STYLE_OPTIONS] },
  ]),
  // Tick Heatmap 组（CERE-342）：主图类型（顶栏 chart-type 菜单同值）+ Smart DOM 风格列宽 / 行高 / tick 聚合；顺序 = TICK_HEATMAP_GROUP_KEYS，排在最末
  { key: 'chartType', label: 'Tick Heatmap · 主图类型（顶栏 chart-type 菜单同值）', kind: 'select', default: 'footprint', options: CHART_TYPE_OPTIONS.map((c) => ({ value: c, label: CHART_TYPE_LABELS[c].label })) },
  { key: 'tickColumnWidth', label: `Tick Heatmap · 列宽 px（每 snapshot 一列，${TICK_COLUMN_WIDTH_RANGE.min}–${TICK_COLUMN_WIDTH_RANGE.max}）`, kind: 'number', default: TICK_COLUMN_WIDTH_RANGE.default },
  { key: 'tickRowHeight', label: `Tick Heatmap · 行高 px（0 = 自动铺满深度范围；${TICK_ROW_HEIGHT_RANGE.min}–${TICK_ROW_HEIGHT_RANGE.max}）`, kind: 'number', default: TICK_ROW_HEIGHT_RANGE.auto },
  { key: 'tickPriceGrouping', label: 'Tick Heatmap · tick 聚合倍数（0 = 自动按行高推导；≥ 1 每行合并 N tick）', kind: 'number', default: TICK_GROUPING_RANGE.auto },
]

// ---- CERE-340 Footprint Settings 四 tab 对话框（PRD footprint-panel.md §10 / §11）----
// FieldSpec 契约（lib/panel-spec.ts）没有 tab / group 字段，而 ORDERFLOW_CHART_FIELD_SPECS 的顺序是单测断言的 key 列表，
// 所以 tab 归属与分组标题由这一节的纯函数从 key / 标签前缀推导，schema 本身不动、引擎与落盘语义不变。
// 规则：§11 点名的键 + 无 "前缀 · " 的键走显式表；其余按标签前缀——General → General、Signals → Signals、
// Imbalance → Detection（Display 层的键在显式表里改归 Display）、其它前缀（Large Trades / Heatmap / Delta / CVD / Volume / VRVP /
// POC / Statistic / Side profile）→ Display。§11 表格（同文件）由 orderflow-chart-settings.test.ts 与本表逐键核对。

export const SETTINGS_TABS = ['general', 'detection', 'display', 'signals'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]
export type SettingsValue = FieldSpec['default']

export const SETTINGS_TAB_META: Record<SettingsTab, { label: string; icon: string; hint: string }> = {
  general: { label: 'General', icon: 'tune', hint: 'Cluster 模式 / 色板 / 强度 / 字号 / 量单位 / 数字格式 / Tick' },
  detection: { label: 'Detection', icon: 'radar', hint: '堆叠失衡检测：Mode / Ratio / Min Rows / Max Age / ATAS 过滤' },
  display: { label: 'Display', icon: 'visibility', hint: '失衡视觉 / POC / Profile / Delta strip / 统计行 / 热图 / 大单 / CVD / Volume' },
  signals: { label: 'Signals', icon: 'flag', hint: '六种信号标签开关 + Cluster Search 规则' },
}

/** 显式 tab 归属：§11 点名的 Detection / Display 拆分 + 无前缀键；查不到的走标签前缀 */
const SETTINGS_TAB_BY_KEY: Record<string, SettingsTab> = {
  clusterKind: 'general',
  footprintTickSize: 'general',
  tooltipMode: 'general',
  // Imbalance 组：§6 "检测" 五项 + ATAS 三个检测过滤留在 Detection（前缀规则）；"三层视觉" + 自定义色 + Retest Ray 参数归 Display
  imbalanceCellHighlights: 'display',
  imbalanceStackBracket: 'display',
  imbalanceBuyColor: 'display',
  imbalanceSellColor: 'display',
  imbalanceRetestRay: 'display',
  imbalanceKeepFilledRays: 'display',
  imbalanceOriginBox: 'display',
  imbalanceMaxFilledRays: 'display',
  imbalanceRayLineWidth: 'display',
  imbalanceRayLineStyle: 'display',
}
const SETTINGS_TAB_BY_PREFIX: Record<string, SettingsTab> = { General: 'general', Signals: 'signals', Imbalance: 'detection' }

/** 分组标题的显式表：General tab 按 TapeDelta 版式拆成 Footprint / Colors / Text / Volume Unit；无前缀的热图 / 子面板开关归各自组 */
const SETTINGS_GROUP_BY_KEY: Record<string, string> = {
  clusterKind: 'Footprint',
  cellShape: 'Footprint',
  clusterScaling: 'Footprint',
  footprintTickSize: 'Footprint',
  maxVolumeFilter: 'Footprint',
  footprintColors: 'Colors',
  colorIntensity: 'Colors',
  colorMode: 'Colors',
  customColorUp: 'Colors',
  customColorDown: 'Colors',
  fontSize: 'Text',
  numberFormat: 'Text',
  minTextWidth: 'Text',
  volumeUnit: 'Volume Unit',
  volumeColoring: 'Volume Unit',
  showHeatmap: 'Heatmap',
  heatmapVisibility: 'Heatmap',
  heatmapColorScheme: 'Heatmap',
  heatmapLabels: 'Heatmap',
  bigOrderLabelMinNotional: 'Heatmap',
  showDeltaPane: 'Delta',
  showCvdPane: 'CVD',
  showSignals: 'Signals',
}

/** 分组在 tab 内的排序（TapeDelta settings-01 的 Display 顺序：Highlights / Bracket / Ray → Profile → Delta strip → Stats → POC → Signals，
 *  其后是 ATAS / 热图 / 大单等附加组）；不在表里的组按 schema 首次出现顺序排在最后 */
const SETTINGS_GROUP_ORDER = [
  'Footprint', 'Colors', 'Text', 'Volume Unit', 'Tooltip',
  'Imbalance', 'POC', 'Side profile', 'Delta', 'Statistic', 'Signals', 'CVD', 'Volume', 'VRVP', 'Heatmap', 'Large Trades',
] as const

const CLUSTER_SEARCH_KEY_RE = /^clusterSearch([1-5])(Enabled|VolumeGte|DeltaGte|DeltaLte|TradesGte|TimeGte|BidAskRatioGte|AskBidRatioGte|Color|Style)$/

let fieldByKeyCache: Map<string, FieldSpec> | null = null
function fieldByKey(key: string): FieldSpec | undefined {
  if (!fieldByKeyCache) fieldByKeyCache = new Map(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
  return fieldByKeyCache.get(key)
}

/** 标签 "前缀 · 其余" 的前缀：组名从不含括号——括号里的 " · "（如 "…细项见 Signals · 组）"）不算分隔；无前缀时 null */
export function settingsLabelPrefix(label: string): string | null {
  const i = label.indexOf(' · ')
  if (i <= 0) return null
  const prefix = label.slice(0, i)
  return /[（(]/.test(prefix) ? null : prefix
}

/** Cluster Search 五槽键 → 槽号（非该组键 → null） */
export function clusterSearchSlotOf(key: string): ClusterSearchSlot | null {
  const m = CLUSTER_SEARCH_KEY_RE.exec(key)
  return m ? (Number(m[1]) as ClusterSearchSlot) : null
}

/** 设置键 → 所属 tab（传 key 时按 ORDERFLOW_CHART_FIELD_SPECS 查标签；未知键落 Display） */
export function settingsTabOf(field: string | Pick<FieldSpec, 'key' | 'label'>): SettingsTab {
  const f = typeof field === 'string' ? (fieldByKey(field) ?? { key: field, label: '' }) : field
  const explicit = SETTINGS_TAB_BY_KEY[f.key]
  if (explicit) return explicit
  const prefix = settingsLabelPrefix(f.label)
  return (prefix && SETTINGS_TAB_BY_PREFIX[prefix]) || 'display'
}

/** 设置键 → tab 内分组标题（显式表 → 标签前缀 → Footprint） */
export function settingsGroupOf(field: string | Pick<FieldSpec, 'key' | 'label'>): string {
  const f = typeof field === 'string' ? (fieldByKey(field) ?? { key: field, label: '' }) : field
  return SETTINGS_GROUP_BY_KEY[f.key] ?? settingsLabelPrefix(f.label) ?? 'Footprint'
}

/** 对话框里的字段文案：去掉 "组 · " 前缀（Cluster Search 键再去掉 "Cluster Search #n · "），分组标题已经说明归属 */
export function settingsFieldLabel(field: Pick<FieldSpec, 'key' | 'label'>): string {
  const prefix = settingsLabelPrefix(field.label)
  if (prefix === null) return field.label
  const rest = field.label.slice(prefix.length + ' · '.length)
  return clusterSearchSlotOf(field.key) !== null ? rest.replace(/^Cluster Search #\d · /, '') : rest
}

export type SettingsSection = { group: string; fields: FieldSpec[] }

/**
 * 一个 tab 的渲染清单：按分组聚合（组内保持 schema 顺序，组序按 SETTINGS_GROUP_ORDER，其余按首次出现），
 * Cluster Search 五槽键单独抽出（对话框用增删行子表单渲染，不进分组）。纯函数，供对话框与单测共用。
 */
export function settingsTabSections(schema: readonly FieldSpec[], tab: SettingsTab): { sections: SettingsSection[]; clusterSearch: FieldSpec[] } {
  const byGroup = new Map<string, FieldSpec[]>()
  const clusterSearch: FieldSpec[] = []
  for (const field of schema) {
    if (settingsTabOf(field) !== tab) continue
    if (clusterSearchSlotOf(field.key) !== null) {
      clusterSearch.push(field)
      continue
    }
    const group = settingsGroupOf(field)
    const list = byGroup.get(group)
    if (list) list.push(field)
    else byGroup.set(group, [field])
  }
  const rank = (g: string) => {
    const i = (SETTINGS_GROUP_ORDER as readonly string[]).indexOf(g)
    return i < 0 ? SETTINGS_GROUP_ORDER.length : i
  }
  const sections = [...byGroup.entries()].map(([group, fields]) => ({ group, fields }))
  // 稳定排序：同 rank（都不在表里）保持首次出现顺序
  sections.sort((a, b) => rank(a.group) - rank(b.group))
  return { sections, clusterSearch }
}

/** 一槽 Cluster Search 恢复出厂（"删规则" = 停用 + 十个键回默认；槽号不重排，与 clusterSearchRulesFromSettings 的 `#n` 标签一致） */
export function clusterSearchSlotDefaults(slot: ClusterSearchSlot): Record<string, SettingsValue> {
  const out: Record<string, SettingsValue> = {}
  for (const f of ORDERFLOW_CHART_FIELD_SPECS) if (clusterSearchSlotOf(f.key) === slot) out[f.key] = f.default
  return out
}
