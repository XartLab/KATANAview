// @katana/ofc options —— 引擎「手感」参数的包内默认值。
// 迁移前这些魔法数字全部改读宿主应用的 lib/interactionTokens.ts（issue #10 P0.5 §2 的收口成果）；
// 包本身不认识 interactionTokens（那是宿主应用的概念），所以把当时的具体取值原样复制为
// OFC_DEFAULT_OPTIONS——出厂行为与迁移前逐字节一致。宿主若想让 interactionTokens 继续做
// "唯一真源"，在构造引擎时把 token 值铺进 Partial<OfcOptions> 覆盖即可（见 createOrderflowChart 用法）。
//
// bubbleMinSize / bubblesPerBar 历史上是"实例可覆盖参数"（而非模块级常量）——
// 出厂默认取值与其余 token 同源，setOptions()/构造参数允许运行期按实例覆盖
// （对应宿主同类型两个 OFC 面板互不干扰地设置不同气泡阈值的场景）。

import type { ClusterKind, ClusterScaling } from './types'
import type { NumberFormat } from './paint'

/** chart-type 菜单顺序 = 快捷键 1–7（CERE-329）：TapeDelta 三种在前，ATAS 四种在后 */
export const CLUSTER_KIND_ORDER: readonly ClusterKind[] = ['bidAsk', 'delta', 'deltaCentered', 'volume', 'table', 'trades', 'time'] as const

/** PRD v2 footprint-panel.md §3：basic = 等宽 cluster cell、强度随量；advanced = 变宽 profile 条、三档色 */
export type CellShape = 'basic' | 'advanced'
/** PRD v2 §5 六套色板 */
export type FootprintColors = 'default' | 'classic' | 'sapphire' | 'mono' | 'reversed' | 'inherit'
export type FootprintFontSize = 'xs' | 's' | 'default' | 'l' | 'xl'
export type VolumeUnit = 'usd' | 'coin'
export type VolumeColoring = 'mono' | 'deltaTinted'
/** ATAS Color mode（CERE-330）：default = 各簇类型自己的规则；volume / delta / trades / time = 强制 chip 底色强度按该量归一
 *  （delta 额外按 Δ 符号取色）；custom = 沿用 default 规则，只把买/卖色换成 customColors */
export type FootprintColorMode = 'default' | 'volume' | 'delta' | 'trades' | 'time' | 'custom'
export const FOOTPRINT_COLOR_MODES: readonly FootprintColorMode[] = ['default', 'volume', 'delta', 'trades', 'time', 'custom'] as const
/** Color mode = custom 的双色：up = 主动买 / 正 Δ，down = 主动卖 / 负 Δ（hex） */
export type CustomColors = { up: string; down: string }
/** customColors 合法值：#rrggbb（withAlpha 只解析 6 位 hex） */
export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)
}
/** 足迹数字格式（CERE-330，定义在 paint.ts 与 fmtNotional/fmtCoin 同处）：auto = 现行 K/M 缩写；raw = 原始不缩写；k = 一律千位 K（≥1e6 仍 M） */
export type { NumberFormat } from './paint'
export const NUMBER_FORMATS: readonly NumberFormat[] = ['auto', 'raw', 'k'] as const
/** Large Trades 气泡风格（PRD large-trades.md §1）：flat = 实心哑光盘（默认）；3d = 径向渐变 + 柔光 + 高光 */
export type LargeTradeStyle = 'flat' | '3d'
/** Large Trades marker 形状（ATAS Big Trades）：circle / square / triangle（triangle 买朝上、卖朝下） */
export type LargeTradeShape = 'circle' | 'square' | 'triangle'
export const LARGE_TRADE_STYLES: readonly LargeTradeStyle[] = ['flat', '3d'] as const
export const LARGE_TRADE_SHAPES: readonly LargeTradeShape[] = ['circle', 'square', 'triangle'] as const
/** POC Marker 四态（PRD footprint-panel.md §7 / CERE-331）：off = 只保留 S1 的 1px 金框；glow = chip 外 4px 同色 alpha 0.35 光晕；
 *  ticks = POC 行左右各 6px 金色短横；both = 二者都画（默认） */
export type PocMarker = 'off' | 'glow' | 'ticks' | 'both'
export const POC_MARKERS: readonly PocMarker[] = ['off', 'glow', 'ticks', 'both'] as const
/** Session POC / VA 跨图线的统计范围：visible 可见窗口 / session 最后一根 bar 所在 UTC 日 */
export type SessionVaRange = 'visible' | 'session'
export const SESSION_VA_RANGES: readonly SessionVaRange[] = ['visible', 'session'] as const

/** 色板字面值（PRD v2 §5）：sell = 主动卖（bid 列 / 负 delta），buy = 主动买（ask 列 / 正 delta） */
export const FOOTPRINT_PALETTES: Record<Exclude<FootprintColors, 'inherit'>, { sell: string; buy: string; neutral: string }> = {
  default: { sell: '#F23645', buy: '#0FBF9F', neutral: '#8A93A6' },
  classic: { sell: '#EF5350', buy: '#26A69A', neutral: '#8A93A6' },
  sapphire: { sell: '#E23A78', buy: '#3B7DD8', neutral: '#8A93A6' },
  mono: { sell: '#8A8F98', buy: '#C9CED6', neutral: '#8A93A6' },
  reversed: { sell: '#0FBF9F', buy: '#F23645', neutral: '#8A93A6' },
} as const
import type { ImbalanceMethod } from './imbalance'
import type { CvdDivergenceFilter, CvdResetMode, CvdSource, CvdStyle } from './cvd'

/** imbalanceMaxAge 的"All"取值（PRD v2 §6 Max Age：All / 50 / 100 / 200）：不限 bar 数 */
export const IMBALANCE_MAX_AGE_ALL = Number.POSITIVE_INFINITY
import type { HeatmapColorScheme } from './render/heat-lut'
import type { DeltaStripStyle } from './render/delta-strip'
import type { RayLineStyle } from './render/imbalance-rays'
import type { DepthProfileBrightness, DepthProfileSource } from './render/heat-depth-profile'

export type { HeatmapColorScheme, HeatRamp, HeatSideScheme } from './render/heat-lut'
export type { DepthProfileBrightness, DepthProfileSource }

/** 热图强度范围（PRD orderbook-heatmap.md §1）：'auto' = 自适应分位（heatmapIntensityPercentile）；{min,max} = 手动区间 */
export type HeatmapRange = 'auto' | { min: number; max: number }

import type { VolumeColorMode } from './render/volume-overlay'
import type { TooltipMode } from './render/tooltip'
import type { ProfileBar, ProfileType } from './render/side-profile'
import type { VrvpRange, VrvpType } from './volume-profile'
import type { SignalMarkerToggles } from './render/signal-labels'
import type { ClusterSearchRule } from './render/cluster-search'
import type { ChartType } from './render/tick-heatmap'

export type { ChartType }
import type { BgGradient, CandleColorMode, CrosshairMagnet, CrosshairStyle, FontSizes, LastPriceLine, SessionLevels, Watermark } from './render/chart-appearance'

export type { BgGradient, CandleColorMode, CrosshairMagnet, CrosshairStyle, FontSizes, LastPriceLine, SessionLevels, Watermark }
export type { VolumeColorMode, VrvpRange, VrvpType }
export type { TooltipMode }
export type { ProfileBar, ProfileType }
export type { SignalMarkerToggles, ClusterSearchRule }

export type OfcOptions = {
  /** 单根 bar 的最小/最大宽度（px） */
  barWidthMin: number
  barWidthMax: number
  /** 默认 bar 宽度（px） */
  /**
   * 是否把整条 DrawBackend 换成 GpuBackend（CERE-353）。默认关闭。
   *
   * 实测（docs/rendering/panel-scaling.md、frame-timing.md）该路径在每个基准场景都比
   * Canvas2D 慢，且成本随同屏面板数线性放大，4 个面板即超出 PRD §8 的 16.7ms 帧预算。
   * 保留开关是为了让基准能同时采两条臂，不是为了在产品里打开它。
   *
   * 注意：这个开关只管 DrawBackend 这一层。足迹实例渲染器与热图 GPU 渲染器是独立的，
   * 不受它影响。
   */
  gpuDrawBackend: boolean
  barWidthDefault: number
  /** 价格轴/时间轴的像素宽高 */
  axisWidth: number
  axisHeight: number
  /** 显示足迹格内 bid|ask 数字所需的最小 bar 宽度（px） */
  footprintTextMinBarWidth: number
  /** 足迹格每格合并的 tick 数（tick 聚合）。0 = 自动（按 footprintMinCellPx 推导，PRD §2.4 的"Tick Size"自动档）；
   *  1 = 原始档位；>1 按 span=tick*N 合并相邻档。只影响单元格内容，价格轴/十字光标仍按原始 tick 定标。 */
  footprintPriceGrouping: number
  /** 堆叠失衡总开关（PRD v2 §6 Detection → Stacked Imbalances；CERE-344 起渲染为 Cell Highlights tint + Stack Bracket），默认开 */
  showImbalance: boolean
  /** 失衡判定方法：diagonal（对角线，ATAS 经典）| horizontal（同档 bid vs ask） */
  imbalanceMethod: ImbalanceMethod
  /** 失衡阈值比例：某档量 ≥ 对侧量 × ratio 视为失衡（PRD v2 §6 Default 250% → 2.5；Standard 3 / Strict 5 / Extreme 10） */
  imbalanceRatio: number
  /** 连续失衡叠加所需的最小连续档数（PRD v2 §6 Min Rows in Stack 2–6，默认 3） */
  stackedImbalanceMinCount: number
  /** 失衡渲染距最新 bar 的最大 bar 数窗口（0 = 仅最新 bar；IMBALANCE_MAX_AGE_ALL = 全部，PRD v2 §11 默认 All） */
  imbalanceMaxAge: number
  /** ATAS Volume filter：某档双边量之和 < N 不参与失衡判定（0 = 不过滤） */
  imbalanceMinVolume: number
  /** ATAS Minimum difference：分子 − 分母的绝对差 < N 不触发（0 = 不过滤） */
  imbalanceMinDifference: number
  /** ATAS Only stacked：隐藏单行失衡，只渲染堆叠 */
  imbalanceOnlyStacked: boolean
  /** TapeDelta Display → Cell Highlights：失衡档该侧 chip 加浓（单行 +0.15 / 堆叠 +0.35 + 1px 同侧色边）+ 失衡数字取失衡色，默认开 */
  imbalanceCellHighlights: boolean
  /** TapeDelta Display → Stack Bracket：起源 bar chip 列边缘三段短线括号（买 `]` 右缘 / 卖 `[` 左缘），默认开 */
  imbalanceStackBracket: boolean
  /** 失衡买 / 卖自定义色（ATAS bidColor/askColor）；'' = 跟随 footprint 色板同侧色 */
  imbalanceBuyColor: string
  imbalanceSellColor: string
  /** TapeDelta Display → Retest Ray（CERE-335，render/imbalance-rays.ts = ATAS Imbalance lines）：堆叠区间上下沿两条水平线从起源 bar
   *  右缘向右延伸，价格回测即终止（未触及延到轴列前）；PRD v2 §6 / §11 默认关 */
  imbalanceRetestRay: boolean
  /** Keep Filled Rays：已触及线以 alpha 0.35 淡显保留（默认关） */
  imbalanceKeepFilledRays: boolean
  /** Origin Box：起源 bar 后画 alpha 0.12 同色矩形（默认关） */
  imbalanceOriginBox: boolean
  /** 已触及线保留数上限（ATAS；最近触及者优先，0 = 不保留），默认 20 */
  imbalanceMaxFilledRays: number
  /** 射线线宽 1–3 px（ATAS），默认 1；线型 solid / dashed，默认 solid */
  imbalanceRayLineWidth: number
  imbalanceRayLineStyle: RayLineStyle
  /** 是否显示右缘 VRVP 量分布侧栏（CERE-347；TapeDelta 默认关） */
  showVolumeProfile: boolean
  /** 量分布侧栏最大像素宽度（量柱横向延伸的最大长度，叠在绘图区右缘，不缩绘图区） */
  volumeProfileWidth: number
  /** VRVP profile type（ATAS）：volume / delta / bidAsk（买右卖左）/ trades */
  vrvpType: VrvpType
  /** 价值区覆盖总量百分比（1–100，默认 70） */
  valueAreaPct: number
  /** 统计范围：visible 可见窗口 / session 最后一根 bar 所在 UTC 日 / fixed 两根 bar 时间之间 */
  vrvpRange: VrvpRange
  /** fixed 范围的两端 bar 时间（秒；顺序无关；都为 0 时退回 visible） */
  vrvpFixedFrom: number
  vrvpFixedTo: number
  /** POC 金带之外再画跨图虚线 */
  showVrvpPocLine: boolean
  /** HVN ▲ / LVN ▼ 行左缘标记 */
  showVrvpNodes: boolean
  /** Volume 叠加（CERE-347；主图底部 20%，非独立面板；TapeDelta 默认关） */
  showVolumeOverlay: boolean
  /** classic 蜡烛方向 + 三档亮度 / pressure 收盘位置三色 / delta 按 delta 符号 */
  volumeColorMode: VolumeColorMode
  /** MA 周期（2–200，默认 20）与 MA 线开关 */
  volumeMaPeriod: number
  showVolumeMa: boolean
  /** CLX 高潮标记：量 > MA×2.5 且影线 ≥ 40% range */
  showClimax: boolean
  /** 低于此量的 bar 不画柱（0 = 不过滤） */
  volumeMinFilter: number
  /** 订单簿热图开关（TapeDelta 顶栏 Heatmap 可见度滑杆另走 heatmapAlphaMax；两者都保留） */
  showHeatmap: boolean
  /** 订单簿热图色系（CERE-334，render/heat-lut.ts）：八套 TapeDelta 色带 viridis（默认）/ thermal / ocean /
   *  plasma / inferno / cyanFire / greenGlow / magma（单条强度 → 颜色的 LUT，不分 bid/ask 色相），
   *  以及 Charting Library 兼容的双色/单色值 'rg'=涨跌双色（bid 主升/ask 主跌，取 theme.up/down）、
   *  'by'=蓝/橙、'br'=蓝/红、'mono'=单色密度。'red-green' / 'blue-yellow' 等文档键名经 setOptions 自动归一。 */
  heatmapColorScheme: HeatmapColorScheme
  /** 热图强度归一化模式（Phase 1.4）：'adaptive'=滚动分位数（抗单面大墙污染全局），
   *  'max'=滚动最大值。默认值镜像 lib/interactionTokens.ts 的 heatmapIntensityMode 语义。 */
  heatmapIntensityMode: 'adaptive' | 'max'
  /** adaptive 模式的归一化分位数（0..1）；PRD orderbook-heatmap.md §1 默认自适应 95 分位 */
  heatmapIntensityPercentile: number
  /** 强度范围：'auto' 走上面的自适应分位；{min,max} 手动区间（Mobile 双滑杆 / Full·Soft·Medium·Sharp 预设的落点） */
  heatmapRange: HeatmapRange
  /** 热图单元格 alpha 下限（强度 0 恒不画，避免给空白格上底色） */
  heatmapAlphaMin: number
  /** 热图单元格 alpha 上限（最热格子的最高透明度）；宿主顶栏可见度滑杆 0–100% 映射到此，0 = 整层不画 */
  heatmapAlphaMax: number
  /** 格子标量（PRD §1）：格宽 ≥ 28px 且行高 ≥ 12px 时在格中心写 fmtNotional（10px 等宽 #B8BEC8，墙格白字） */
  heatmapLabels: boolean
  /** ATAS DOM Levels 风格大单标数：每列峰值挂单的名义价值（量 × 价）≥ 此阈值时在该价位右缘标数值 + 短横；0 = 关 */
  bigOrderLabelMinNotional: number
  /** 热图列衰减系数（0..1，=1 不衰减）。镜像 token heatmapColumnDecay=0.998：
   *  0.998^n，满窗最老一列衰减到 ~30% 亮度，历史可读但不与新列争焦点 */
  heatmapColumnDecay: number
  /** 挂单墙渲染上限：pushWalls 后每帧只画 size 最大的前 N 个墙 */
  wallsMax: number
  /** Depth Profile（CERE-338，render/heat-depth-profile.ts；TapeDelta 默认关）：图右缘水平 profile，累计 bid 在现价下 / 累计 ask 在现价上。
   *  源 heatmap = 可见热图列聚合（OB Heatmap）/ live = setHeatmapProfileLiveDepth（~4Hz）或最近一次 pushBookSample 的簿（Orderbook Exchange）/
   *  both = live 叠在淡显聚合上；亮度 dim 60% / soft 80% / normal 100% / bright 140% / vivid 180%；长度 30–200%（100% = 绘图区宽 9%） */
  showDepthProfile: boolean
  depthProfileSource: DepthProfileSource
  depthProfileBrightness: DepthProfileBrightness
  depthProfileLength: number
  /** Wall Signals（CERE-338，render/heat-walls.ts；TapeDelta 默认关）：同价位同侧名义价值 ≥ wallMinNotional 连续 ≥ 3 列 = 墙（格右缘 `W 12.4M` + 竖线）；
   *  墙消失且价格未触及 = pulled（灰 ×）；被吃掉后 ≤ 2 列内同价回填 = iceberg（蓝 ↻）。wallMinNotional 0 = 自动（可见档 p90） */
  showWallSignals: boolean
  wallMinNotional: number
  /** Magnifier（CERE-338，render/heat-magnifier.ts；默认开）：悬停热图格 tooltip `Price: 67500 | Time: 12:35 | Depth: 250 BTC`；
   *  heatmapDepthUnit = Depth 的单位后缀（宿主按品种给，'' = 不带） */
  showHeatmapMagnifier: boolean
  heatmapDepthUnit: string
  /** 绘图工具（Phase 4.1）默认线宽；仅作用于 drawing 层，不影响既有渲染 */
  drawingLineWidth: number
  /** 绘图工具（Phase 4.1）默认标记尺寸（px）；仅作用于 drawing 层 */
  drawingMarkerSize: number
  /** 绘图工具（Phase 4.1）默认颜色；缺省走主题 accent（setTheme 色板），不参与既有渲染 */
  drawingColor?: string
  /** 全局保留的近期大单气泡数上限（滚动窗口）；printsCap 派生为 maxTickBubbles - 30
   *  （90 = 迁移前既有的更保守历史值，保持这个派生关系不变运行时行为） */
  maxTickBubbles: number
  /** 大单气泡触发阈值（手数）——既是 pushPrints 的入池门槛，也是渲染期的 minLots（ATAS 双阈值之"手数"） */
  bubbleMinSize: number
  /** 每根 bar 最多画的气泡数 */
  bubblesPerBar: number
  /** Large Trades（PRD large-trades.md / CERE-346）：风格 flat（默认）/ 3d */
  bubbleStyle: LargeTradeStyle
  /** marker 形状（ATAS Big Trades）：circle（默认）/ square / triangle */
  bubbleShape: LargeTradeShape
  /** 半径倍率（TapeDelta Bubble scale 50–200% → 0.5–2），默认 1 */
  bubbleScale: number
  /** notional（size × price）过滤窗口下/上限；0 = 自动（可见成交 80 / 100 分位）。窗口外的成交不画 */
  bubbleMinNotional: number
  bubbleMaxNotional: number
  /** 气泡内 USD 缩写标签（半径 ≥ 12px 时写 fmtNotional） */
  bubbleShowLabels: boolean
  /** Whale 变体阈值（notional）；0 = 自动（可见成交前 5%）。达标者 alpha 0.95，重叠时先看到大单 */
  bubbleWhaleThreshold: number
  /** 主图类型（CERE-342，TapeDelta chart-type 菜单）：candle = 只画蜡烛（footprint LOD 强制 candles）；footprint（默认，再按 clusterKind 分七种）；
   *  tickHeatmap = Tick · Heatmap——不画 bar / chip，每个深度 snapshot（pushBookSnapshot / appendHeatmapColumn / pushDepth 列）一列，
   *  列宽 tickColumnWidth，价格轴按可见列深度范围自适应并把现价放在正中；行高 / tick 聚合见 tickRowHeight / tickPriceGrouping */
  chartType: ChartType
  /** Tick · Heatmap 列宽 2–12px（默认 4） */
  tickColumnWidth: number
  /** Tick · Heatmap 行高（Smart DOM Row height）px：0 = 自动（深度范围铺满绘图区）；手动 2–40 */
  tickRowHeight: number
  /** Tick · Heatmap tick 聚合倍数（Smart DOM Tick aggregation）：0 = 自动（按行高推导）；≥ 1 手动。独立于足迹的 footprintPriceGrouping */
  tickPriceGrouping: number
  /** Footprint 显示模式（PRD v2 §2 + CERE-329）：bidAsk（默认）/ delta / deltaCentered / volume / table / trades / time */
  clusterKind: ClusterKind
  /** PRD v2 §3 Cell Shape：basic / advanced（默认 advanced，官方截图形态） */
  cellShape: CellShape
  /** PRD v2 §5 色板 / 强度 50–150 / 字号 / 量单位 / Volume 着色 */
  footprintColors: FootprintColors
  colorIntensity: number
  fontSizeKey: FootprintFontSize
  volumeUnit: VolumeUnit
  volumeColoring: VolumeColoring
  /** ATAS Color mode（CERE-330）：default = 各簇类型自己的规则；其余强制底色强度按该量归一（见 FootprintColorMode） */
  colorMode: FootprintColorMode
  /** colorMode = custom 时的买 / 卖色（hex） */
  customColors: CustomColors
  /** ATAS Max volume filter：档位总量（交易所原始量，与 Volume Unit 无关）< N 的档不画 chip 也不画数字；0 = 不过滤 */
  maxVolumeFilter: number
  /** ATAS Min cluster width for text：chip 可用宽 < N px 不画数字；0 = 只按"放得下才画"（默认） */
  minTextWidth: number
  /** 足迹数字格式：auto（K/M 缩写）/ raw（原始）/ k（一律千位） */
  numberFormat: NumberFormat
  /** bar 底 footer V/D（PRD v2 §7） */
  showFooter: boolean
  /** chip 几何（RENDERING-SPEC §3）：最大宽 96px、Advanced 最小宽 14px */
  chipMaxWidth: number
  chipMinWidth: number
  /** LOD 阈值（RENDERING-SPEC §4）：≥ 64px labels，≥ 24px blocks，否则只画蜡烛 */
  lodLabelsMinBarWidth: number
  lodBlocksMinBarWidth: number
  /** LOD 换档迟滞（px）：已在某一档时要越过阈值这么多才换档，消除阈值附近逐帧翻转 */
  lodHysteresisPx: number
  /** 价格窗口保持比例（0 = 关闭稳定化，退回逐帧重算）。
   *  新范围仍落在已定标窗口内、且原始跨度 ≥ 窗口跨度 × 此比例时，沿用旧窗口，
   *  价格轴刻度与全部行的 y 因此逐帧不动。跌破比例或冲破窗口才重新定标。 */
  priceWindowKeepRatio: number
  /** Cluster 强度缩放策略（Phase T1）：visibleRange=全局最大归一化 / datapoint=单根 bar 最大归一化 / hybrid=加权混合 */
  clusterScaling: ClusterScaling
  /** Naked POC 判断：POC 被后续 bar 覆盖时标记为 Filled（默认关闭） */
  showNakedPoc: boolean
  /** POC Marker（PRD §7 / CERE-331，render/poc-markers.ts）：off / glow / ticks / both（默认 both） */
  pocMarker: PocMarker
  /** bar 级价值区（ATAS Value Area）：按 bar 内档量从 POC 向两侧贪心扩到 valueAreaPct%，VAH/VAL 行在 chip 左缘画 3px 淡金标记（默认关） */
  showValueArea: boolean
  /** Session POC / VAH / VAL 三条跨图虚线（复用 volume-profile.ts 的 VA 算法；默认关）及其范围（默认 session） */
  sessionValueArea: boolean
  sessionValueAreaRange: SessionVaRange
  /** developing POC：从 session 起点逐 bar 累计 profile 的 POC 连成折线（默认关） */
  developingPoc: boolean
  /** 足迹格底色 alpha 下限/上限（PRD footprint-panel.md §3.1：低量 0.1 / 高量 0.8），
   *  alpha = min + norm × (max - min)，norm 由 clusterScaling 策略给出 */
  footprintAlphaMin: number
  footprintAlphaMax: number
  /** 足迹格数值字号（PRD §3.2：9px 等宽）与 POC 行字号（10px bold） */
  footprintFontSize: number
  footprintPocFontSize: number
  /** 足迹格内边距（PRD §3.3：4px 横向 / 2px 纵向） */
  footprintCellPaddingX: number
  footprintCellPaddingY: number
  /** VolumeProfile 模式线段宽度上下限（RENDERING-SPEC §4.2：最大 80px / 最小 4px） */
  footprintVolumeBarMaxWidth: number
  footprintVolumeBarMinWidth: number
  /** 自动档位合并（footprintPriceGrouping=0）时的格高下限（px）。
   *  注意这只是**下限**：自动档真正的目标格高由字号与 lodHysteresisPx 推导
   *  （见 engine.ts computeMainView），因为进 labels 档要 rowPx = cellH − 1 ≥ fontPx + 2，
   *  已在 blocks 档时还要再多跨 lodHysteresisPx。这个 12 是按 xs 字号（9px）定的历史值，
   *  对默认字号 11px 不够用 —— 光靠它会让自动档永远进不了 labels，簇内数字不出现。 */
  footprintMinCellPx: number
  /** 子面板开关与默认高度（RENDERING-SPEC §5：Delta strip 72 / CVD 150，可拖动，下限 PANE_MIN_H=40；Volume 已改为主图叠加层） */
  showDeltaPane: boolean
  showCvdPane: boolean
  deltaPaneHeight: number
  cvdPaneHeight: number
  /** Delta strip（delta-histogram.md §2 / CERE-333）：画法 bars（TapeDelta 默认）/ candles（ATAS delta candles，bar 内 delta OHLC）；
   *  可选运行累计 delta 折线（1.5px）及其累计重置 never / session / daily（复用 cvd.ts 的 reset 语义） */
  deltaStripStyle: DeltaStripStyle
  showCumulativeLine: boolean
  cumulativeReset: CvdResetMode
  /** 底部统计行（CERE-345；ATAS Cluster Statistic = TapeDelta 首页图底部表格，render/statistic-row.ts）：
   *  面板开关（引擎出厂关——既有黄金快照 / 热图·量叠加单测按 plotH = h − 时间轴 定标；宿主 defaultOrderflowChartSettings 默认开）
   *  + 勾选行（顺序即显示顺序，未知键忽略；键集见 STAT_ROW_KEYS，默认 Volume / Delta / Delta% = DEFAULT_STAT_ROWS） */
  showStatsPane: boolean
  statsRows: readonly string[]
  /** 两级 tooltip（CERE-336，render/tooltip.ts）：bar = TapeDelta 截图版式（默认）/ cell = 六行单元版；按住 Alt 临时切 cell */
  tooltipMode: TooltipMode
  /** Side profile（CERE-332，render/side-profile.ts；PRD v2 §8 Display → Show profile，TapeDelta 默认关）：右缘保留
   *  profileWidthPct% × 绘图区宽的独立缩放 profile（绘图区随之缩窄，不叠在 chip 上），锚定 latest（最新 bar）/ active
   *  （十字光标所在 bar）；ATAS profile type 五选一 volume / delta / bidAsk / trades / time；宽度 % 6–20（默认 12） */
  showProfile: boolean
  profileBar: ProfileBar
  profileType: ProfileType
  profileWidthPct: number
  /** 6 种信号标记总开关（signal-markers.md v2 / CERE-337）：关 = 不检测也不画（Cluster Search 不受此开关影响） */
  showSignals: boolean
  /** 六种信号各自的渲染开关（PRD footprint-panel.md §11 Display → signals.{abs,imb,div,exh,ua,hvn}，默认全开）；
   *  关掉只是不画标签，检测照常、tooltip SIGNALS 区照列 */
  signalMarkers: SignalMarkerToggles
  /** ATAS Cluster Search（render/cluster-search.ts）：≤ 5 条规则，命中档按 style 高亮并进 SIGNALS 区（`CS#n`）；默认无规则 */
  clusterSearchRules: readonly ClusterSearchRule[]
  /** CVD 可靠段所需连续非零 delta bar 数（cvd-indicator.md §2.3，默认 2） */
  cvdReliableMin: number
  /** CVD 指标（cvd-indicator.md v2 / ATAS Cumulative Delta，CERE-339）：
   *  曲线画法 line / candles / bars；数据源 futures / spot / both（宿主无 spot 流时降级为 futures，标签注明）；
   *  累计重置 never / session / daily；底部 delta 直方图（默认开）；背离线（默认关）及其大类；
   *  reliable 段（Flowsurface 附加，默认关——关时整条实线） */
  cvdStyle: CvdStyle
  cvdSource: CvdSource
  cvdReset: CvdResetMode
  cvdShowDeltaHistogram: boolean
  cvdShowDivergence: boolean
  cvdDivergenceKinds: CvdDivergenceFilter
  /** 背离两个摆动点的最大 bar 间距（默认 20） */
  cvdDivergenceLookback: number
  cvdReliableSegments: boolean
  /** 信号阈值（signal-markers.md v2 §1 默认值；语义见 signals.ts 头注释） */
  absExtremeRows: number
  absShare: number
  divLookback: number
  exhVolWindow: number
  exhVolRatio: number
  exhWickRatio: number
  hvnWindow: number
  hvnRatio: number
  /** Chart Settings 外观项（CERE-341，render/chart-appearance.ts；RENDERING-SPEC §1 层序 / §2 主题默认）——出厂默认全部等价于旧画法：
   *  主图横 / 竖网格开关（竖线此前不存在 → 默认关）；十字光标线型 solid / dashed / dotted、宽 1–3、Magnet off / weak / strong；
   *  现价线 {enabled, width, dashLen, gapLen, color: accent | direction}（默认 accent 色 dash 4/3）；三档字号 general / legend / axis（11/11/10）；
   *  水印 {enabled, text, opacity 2–30, size 50–200}（默认关，文案由宿主给 `SYMBOL · TF`）；Session levels SH / SL / PDC（默认关）；
   *  蜡烛取色 direction / delta（ATAS）；渐变背景 {from, to} | null；时间轴时区 'local' | 'utc' | IANA */
  gridHVisible: boolean
  gridVVisible: boolean
  crosshairStyle: CrosshairStyle
  crosshairWidth: number
  crosshairMagnet: CrosshairMagnet
  lastPriceLine: LastPriceLine
  fontSizes: FontSizes
  watermark: Watermark
  sessionLevels: SessionLevels
  candleColorMode: CandleColorMode
  bgGradient: BgGradient
  timeZone: string
  /** 渲染器上报遥测时使用的 panelType 标签 */
  telemetryLabel: string
  /** 无数据时画布左上角提示文案——通用默认是"等待数据…"，宿主可注入自己的领域文案 */
  emptyText: string
}

export const OFC_DEFAULT_OPTIONS: OfcOptions = {
  barWidthMin: 6,
  barWidthMax: 48,
  gpuDrawBackend: false,
  barWidthDefault: 22,
  axisWidth: 64,
  axisHeight: 20,
  footprintTextMinBarWidth: 26,
  footprintPriceGrouping: 1,
  showImbalance: true,
  imbalanceMethod: 'diagonal',
  imbalanceRatio: 2.5,
  stackedImbalanceMinCount: 3,
  imbalanceMaxAge: IMBALANCE_MAX_AGE_ALL,
  imbalanceMinVolume: 0,
  imbalanceMinDifference: 0,
  imbalanceOnlyStacked: false,
  imbalanceCellHighlights: true,
  imbalanceStackBracket: true,
  imbalanceBuyColor: '',
  imbalanceSellColor: '',
  imbalanceRetestRay: false,
  imbalanceKeepFilledRays: false,
  imbalanceOriginBox: false,
  imbalanceMaxFilledRays: 20,
  imbalanceRayLineWidth: 1,
  imbalanceRayLineStyle: 'solid',
  showVolumeProfile: false,
  volumeProfileWidth: 80,
  vrvpType: 'volume',
  valueAreaPct: 70,
  vrvpRange: 'visible',
  vrvpFixedFrom: 0,
  vrvpFixedTo: 0,
  showVrvpPocLine: true,
  showVrvpNodes: true,
  showVolumeOverlay: false,
  volumeColorMode: 'classic',
  volumeMaPeriod: 20,
  showVolumeMa: true,
  showClimax: true,
  volumeMinFilter: 0,
  showHeatmap: true,
  heatmapColorScheme: 'viridis',
  heatmapIntensityMode: 'adaptive',
  heatmapIntensityPercentile: 0.95,
  heatmapRange: 'auto',
  heatmapAlphaMin: 0.08,
  heatmapAlphaMax: 0.78,
  heatmapLabels: true,
  bigOrderLabelMinNotional: 0,
  heatmapColumnDecay: 0.998,
  wallsMax: 6,
  showDepthProfile: false,
  depthProfileSource: 'heatmap',
  depthProfileBrightness: 'normal',
  depthProfileLength: 100,
  showWallSignals: false,
  wallMinNotional: 0,
  showHeatmapMagnifier: true,
  heatmapDepthUnit: '',
  drawingLineWidth: 1.5,
  drawingMarkerSize: 6,
  maxTickBubbles: 120,
  bubbleMinSize: 300,
  bubblesPerBar: 3,
  bubbleStyle: 'flat',
  bubbleShape: 'circle',
  bubbleScale: 1,
  bubbleMinNotional: 0,
  bubbleMaxNotional: 0,
  bubbleShowLabels: true,
  bubbleWhaleThreshold: 0,
  chartType: 'footprint',
  tickColumnWidth: 4, // = TICK_COLUMN_WIDTH_DEFAULT（字面值：避免 options ↔ render 运行时环依赖；一致性由 tick-heatmap.test.ts 断言）
  tickRowHeight: 0,
  tickPriceGrouping: 0,
  clusterKind: 'bidAsk',
  cellShape: 'advanced',
  footprintColors: 'default',
  colorIntensity: 100,
  fontSizeKey: 'default',
  volumeUnit: 'usd',
  volumeColoring: 'mono',
  colorMode: 'default',
  customColors: { up: FOOTPRINT_PALETTES.default.buy, down: FOOTPRINT_PALETTES.default.sell },
  maxVolumeFilter: 0,
  minTextWidth: 0,
  numberFormat: 'auto',
  showFooter: true,
  chipMaxWidth: 96,
  chipMinWidth: 14,
  lodLabelsMinBarWidth: 64,
  lodBlocksMinBarWidth: 24,
  lodHysteresisPx: 6,
  priceWindowKeepRatio: 0.7,
  clusterScaling: 'datapoint',
  showNakedPoc: false,
  pocMarker: 'both',
  showValueArea: false,
  sessionValueArea: false,
  sessionValueAreaRange: 'session',
  developingPoc: false,
  footprintAlphaMin: 0.1,
  footprintAlphaMax: 0.8,
  footprintFontSize: 9,
  footprintPocFontSize: 10,
  footprintCellPaddingX: 4,
  footprintCellPaddingY: 2,
  footprintVolumeBarMaxWidth: 80,
  footprintVolumeBarMinWidth: 4,
  footprintMinCellPx: 12,
  showDeltaPane: false,
  showCvdPane: false,
  deltaPaneHeight: 72,
  cvdPaneHeight: 150,
  deltaStripStyle: 'bars',
  showCumulativeLine: false,
  cumulativeReset: 'never',
  showStatsPane: false,
  statsRows: ['volume', 'delta', 'deltaPct'], // = DEFAULT_STAT_ROWS（字面值：避免 options ↔ render 运行时环依赖；一致性由 statistic-row.test.ts 断言）
  tooltipMode: 'bar',
  showProfile: false,
  profileBar: 'latest',
  profileType: 'volume',
  profileWidthPct: 12, // = PROFILE_WIDTH_PCT_DEFAULT（字面值：避免 options ↔ render 运行时环依赖；一致性由 side-profile.test.ts 断言）
  showSignals: false,
  signalMarkers: { abs: true, imb: true, div: true, exh: true, ua: true, hvn: true }, // = DEFAULT_SIGNAL_MARKERS（字面值：避免 options ↔ render 运行时环依赖）
  clusterSearchRules: [],
  cvdReliableMin: 2,
  cvdStyle: 'line',
  cvdSource: 'futures',
  cvdReset: 'never',
  cvdShowDeltaHistogram: true,
  cvdShowDivergence: false,
  cvdDivergenceKinds: 'regular',
  cvdDivergenceLookback: 20,
  cvdReliableSegments: false,
  absExtremeRows: 3,
  absShare: 0.4,
  divLookback: 20,
  exhVolWindow: 20,
  exhVolRatio: 1.8,
  exhWickRatio: 0.4,
  hvnWindow: 20,
  hvnRatio: 2.0,
  // = DEFAULT_CHART_APPEARANCE（字面值：避免 options ↔ render 运行时环依赖；一致性由 render/chart-appearance.test.ts 断言）
  gridHVisible: true,
  gridVVisible: false,
  crosshairStyle: 'dashed',
  crosshairWidth: 1,
  crosshairMagnet: 'off',
  lastPriceLine: { enabled: true, width: 1, dashLen: 4, gapLen: 3, color: 'accent' },
  fontSizes: { general: 11, legend: 11, axis: 10 },
  watermark: { enabled: false, text: '', opacity: 6, size: 100 },
  sessionLevels: { high: false, low: false, prevClose: false },
  candleColorMode: 'direction',
  bgGradient: null,
  timeZone: 'local',
  telemetryLabel: 'orderflowchart',
  emptyText: '等待数据…',
}

/** 合并出完整 OfcOptions：未传的字段落回 OFC_DEFAULT_OPTIONS */
export function resolveOptions(partial?: Partial<OfcOptions>): OfcOptions {
  return { ...OFC_DEFAULT_OPTIONS, ...partial }
}
