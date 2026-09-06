// @katana/ofc public surface

export { OrderflowChartEngine } from './engine'
export { GpuRasterCompositor } from './gpu-raster-compositor'
export { GpuDeviceManager, getSharedGpuDeviceManager, NO_GPU_CAPABILITIES, inspectGpuCapabilities } from './gpu-runtime'
export type { GpuCapabilities, GpuLease } from './gpu-runtime'
export { GPU_COMPOSITE_SHADER, GPU_GLOW_SHADER } from './gpu-vfx'

export type { BigPrint, ClusterKind, ClusterScaling, DepthUpdate, EngineTheme, FootprintBar, FootprintLevel, OrderBook, PrintInput, Wall } from './types'
export { groupFootprintLevels, type FootprintView } from './aggregate'
export {
  computeBarImbalances,
  computeImbalanceDots,
  resolveImbalanceOptions,
  type ImbalanceDot,
  type ImbalanceMethod,
  type ImbalanceOptions,
  type ImbalanceSide,
  type LevelImbalance,
} from './imbalance'
export {
  buildVolumeProfile,
  selectProfileBars,
  sessionStartOf,
  clampValueAreaPct,
  valueAreaBounds,
  DEFAULT_VALUE_AREA_PCT,
  VRVP_POC_GOLD,
  type VolumeBin,
  type VolumeProfile,
  type VolumeProfileOptions,
  type VrvpRange,
  type VrvpTier,
  type VrvpType,
} from './volume-profile'
export {
  clampMaPeriod,
  isClimax,
  pressureSide,
  volumeMa,
  volumeTier,
  VOLUME_MA_PERIOD_DEFAULT,
  VOLUME_MA_PERIOD_MAX,
  VOLUME_MA_PERIOD_MIN,
  VOLUME_OVERLAY_RATIO,
  type PressureSide,
  type VolumeColorMode,
  type VolumeTier,
} from './render/volume-overlay'
export {
  computeCvd,
  computeCvdCandles,
  cvdDivergenceClasses,
  detectCvdDivergences,
  DEFAULT_CVD_DIVERGENCE_OPTIONS,
  DEFAULT_CVD_OPTIONS,
  type CvdCandle,
  type CvdDivergence,
  type CvdDivergenceClass,
  type CvdDivergenceFilter,
  type CvdDivergenceKind,
  type CvdDivergenceOptions,
  type CvdOptions,
  type CvdPoint,
  type CvdResetMode,
  type CvdSource,
  type CvdStyle,
} from './cvd'
export { layoutFootprintBar, lodOf, resolveFootprintPalette, FOOTPRINT_FONT_PX, FOOTPRINT_FONT_FAMILY } from './render/footprint-layout'
export type { FootprintBarGeom, FootprintBarInput, FootprintBarLayout, FootprintLayoutOpts, FootprintLod, FootprintPalette, FootprintVisibleMax, FpFill, FpLine, FpOutline, FpRect, FpText } from './render/footprint-layout'
export { fmtCoin, fmtNotional, fmtSigned } from './paint'
// POC 叠加件（CERE-331）：POC Marker 四态 / bar 级 Value Area / Session POC·VA / developing POC
export {
  barValueArea,
  developingPocSeries,
  drawDevelopingPoc,
  drawPocMarkElements,
  drawSessionValueArea,
  layoutPocMarker,
  pocGlowOutline,
  pocMarkerWants,
  pocTickLines,
  valueAreaMarks,
  POC_GLOW_ALPHA,
  POC_GLOW_PX,
  POC_TICK_LEN,
  POC_TICK_WIDTH,
  VA_MARK_W,
} from './render/poc-markers'
export type { BarValueArea, DevelopingPocPoint, PocRect } from './render/poc-markers'
// 堆叠失衡渲染（CERE-344，render/imbalance-overlay.ts）：Cell Highlights tint + Stack Bracket 的纯布局函数
export {
  bracketSegments,
  drawStackBrackets,
  imbalanceMarksByBar,
  imbalanceMinBarTime,
  imbalanceSideColor,
  imbalanceTintAlpha,
  layoutStackBrackets,
  BRACKET_ARM,
  BRACKET_GAP,
  IMBALANCE_TINT_SINGLE,
  IMBALANCE_TINT_STACKED,
} from './render/imbalance-overlay'
export type { BracketGeom, ImbalanceMark, ImbalanceMarks, StackBracket } from './render/imbalance-overlay'
// Retest Ray（CERE-335，render/imbalance-rays.ts）：堆叠区间的回测射线 / Keep Filled Rays / Origin Box（= ATAS Imbalance lines）
export {
  clampRayLineWidth,
  computeImbalanceZones,
  drawImbalanceRays,
  drawOriginBoxes,
  layoutImbalanceRays,
  ORIGIN_BOX_ALPHA,
  RAY_DASH,
  RAY_FILLED_ALPHA,
  RAY_LINE_STYLES,
  RAY_LINE_WIDTH_MAX,
  RAY_LINE_WIDTH_MIN,
} from './render/imbalance-rays'
export type { ImbalanceRay, ImbalanceRayLayout, ImbalanceZone, OriginBox, RayGeom, RayLineStyle, RayOpts, ZoneOpts } from './render/imbalance-rays'
export { layoutPanes, PANE_DIVIDER_H, PANE_MIN_H, PANE_MAX_RATIO, STATS_PANE_MAX_RATIO } from './render/panes'
export type { OfcLayout, OfcPane, PaneKind } from './render/panes'
// Delta strip（CERE-333）：bars / ATAS delta candles + 可选累计线
export { deltaStripCandles, layoutDeltaStrip, DELTA_STRIP_CUM_LINE_WIDTH, DELTA_STRIP_STYLES, DELTA_STRIP_ZERO_LINE } from './render/delta-strip'
export type { DeltaCandle, DeltaStripGeom, DeltaStripInput, DeltaStripStyle } from './render/delta-strip'
// 底部统计行（CERE-345，render/statistic-row.ts）：ATAS Cluster Statistic / TapeDelta 底部表格
export {
  computeBarStats,
  computeStatColumns,
  drawStatisticPane,
  formatStatCell,
  layoutStatisticRows,
  normalizeStatRows,
  sessionDeltaSeries,
  statCellFill,
  statisticPaneHeight,
  statisticTooltipLines,
  statRowHeight,
  statRowMaxAbs,
  DEFAULT_STAT_ROWS,
  STAT_ALPHA_MAX,
  STAT_ALPHA_MIN,
  STAT_ROW_H,
  STAT_ROW_KEYS,
  STAT_ROW_KIND,
  STAT_ROW_LABELS,
  STAT_ROW_MAX_H,
  STAT_ROW_MIN_H,
  STAT_TITLE,
  STAT_TITLE_H,
} from './render/statistic-row'
export type {
  BarStats,
  StatCellLayout,
  StatColumnsOpts,
  StatFormatOpts,
  StatGeom,
  StatisticLayout,
  StatisticPaneParams,
  StatPalette,
  StatRowKey,
  StatRowKind,
  StatRowLayout,
  StatValueOpts,
} from './render/statistic-row'
// 两级 tooltip（CERE-336，render/tooltip.ts）：TapeDelta bar 版式 / cell 六行版
export {
  buildBarTooltip,
  buildCellTooltip,
  drawTooltip,
  fmtPct,
  tooltipHeight,
  TOOLTIP_BG,
  TOOLTIP_BORDER,
  TOOLTIP_MODES,
  TOOLTIP_RATIO_W,
  TOOLTIP_ROW_H,
  TOOLTIP_W,
} from './render/tooltip'
export type { BarTooltipInput, CellTooltipInput, TooltipColors, TooltipMode, TooltipModel, TooltipRow } from './render/tooltip'
// Side profile（CERE-332，render/side-profile.ts）：右缘独立缩放 profile，锚定最新 / 十字光标所在 bar，ATAS 五种 profile type
export {
  buildSideProfile,
  clampProfileWidthPct,
  drawSideProfile,
  drawSideProfileHover,
  layoutSideProfile,
  profileRowValue,
  sideProfileRowAt,
  sideProfileTooltip,
  sideProfileWidth,
  PROFILE_BARS,
  PROFILE_TYPES,
  PROFILE_WIDTH_PCT_DEFAULT,
  PROFILE_WIDTH_PCT_MAX,
  PROFILE_WIDTH_PCT_MIN,
  SIDE_PROFILE_ALPHA,
  SIDE_PROFILE_HOVER_ALPHA,
  SIDE_PROFILE_LABELS,
  SIDE_PROFILE_PAD,
  SIDE_PROFILE_POC_ALPHA,
  SIDE_PROFILE_VA_ALPHA,
} from './render/side-profile'
export type {
  ProfileBar,
  ProfileType,
  SideProfile,
  SideProfileColors,
  SideProfileGeom,
  SideProfileHoverInput,
  SideProfileLayout,
  SideProfileOptions,
  SideProfileRow,
  SideProfileRowLayout,
  SideProfileSegment,
  SideProfileTooltipInput,
} from './render/side-profile'
export {
  bubbleRadius,
  drawLargeTrades,
  layoutLargeTrades,
  percentile,
  resolveWindow,
  AUTO_MIN_PERCENTILE,
  AUTO_WHALE_PERCENTILE,
  BUBBLE_LABEL_MIN_RADIUS,
  BUBBLE_RADIUS_MAX,
  BUBBLE_RADIUS_MIN,
  LARGE_TRADE_COLORS,
  WHALE_ALPHA,
} from './render/large-trades'
export type { LargeTradeBubble, LargeTradesOpts, LargeTradesView, LargeTradesWindow } from './render/large-trades'
// 六种信号检测（signal-markers.md v2 / CERE-337）
export {
  computeSignals,
  detectAbsorption,
  detectDivergence,
  detectExhaustion,
  detectHvn,
  detectImbalanceStacks,
  detectUnfinishedAuction,
  DEFAULT_SIGNAL_OPTIONS,
  SIGNAL_NAMES,
  type Signal,
  type SignalKind,
  type SignalOptions,
} from './signals'
// 信号标签画法（render/signal-labels.ts）：六种独立开关 + 纯布局 / 绘制
export {
  drawSignalMarks,
  layoutSignalLabels,
  mergeSignalMarkers,
  signalLabelWidth,
  signalMarkerKey,
  DEFAULT_SIGNAL_MARKERS,
  SIGNAL_DIV_GOLD,
  SIGNAL_EXH_PURPLE,
  SIGNAL_FOOTER_H,
  SIGNAL_LABEL_FONT,
  SIGNAL_MARKER_KEYS,
  SIGNAL_SIDE_OFFSET,
} from './render/signal-labels'
export type { SignalLabelColors, SignalLabelGeom, SignalMark, SignalMarkerToggles } from './render/signal-labels'
// ATAS Cluster Search（render/cluster-search.ts）：规则 / 逐档匹配 / 高亮布局 / 命中信号
export {
  clusterSearchHits,
  clusterSearchLabel,
  clusterSearchRuleActive,
  clusterSearchSignals,
  describeClusterSearchRule,
  drawClusterSearchHighlights,
  layoutClusterSearch,
  matchClusterSearchLevel,
  normalizeClusterSearchRules,
  recolorClusterSearchTexts,
  CLUSTER_SEARCH_BORDER_WIDTH,
  CLUSTER_SEARCH_FILL_ALPHA,
  CLUSTER_SEARCH_MAX_RULES,
  CLUSTER_SEARCH_STYLES,
} from './render/cluster-search'
export type { ClusterSearchGeom, ClusterSearchLayout, ClusterSearchRule, ClusterSearchStyle } from './render/cluster-search'
export {
  CLUSTER_KIND_ORDER,
  FOOTPRINT_COLOR_MODES,
  FOOTPRINT_PALETTES,
  LARGE_TRADE_SHAPES,
  LARGE_TRADE_STYLES,
  NUMBER_FORMATS,
  IMBALANCE_MAX_AGE_ALL,
  OFC_DEFAULT_OPTIONS,
  isHexColor,
  POC_MARKERS,
  SESSION_VA_RANGES,
  resolveOptions,
  type CellShape,
  type ChartType,
  type CustomColors,
  type FootprintColorMode,
  type FootprintColors,
  type FootprintFontSize,
  type HeatmapRange,
  type LargeTradeShape,
  type LargeTradeStyle,
  type NumberFormat,
  type OfcOptions,
  type PocMarker,
  type SessionVaRange,
  type VolumeColoring,
  type VolumeUnit,
} from './options'
// 订单簿热图调色板 LUT（CERE-334）：八套色带 + Charting Library 兼容色系，GPU 着色器与 2D 光栅共用
export {
  HEAT_LABEL_MIN_CELL_W,
  HEAT_LABEL_MIN_ROW_H,
  HEAT_LUT_SIZE,
  HEAT_LUT_STRIDE,
  HEAT_RAMP_ANCHORS,
  HEAT_RAMP_LUTS,
  HEAT_RAMPS,
  HEAT_SCHEME_ALIASES,
  HEAT_SCHEMES,
  HEAT_SIDE_SCHEMES,
  buildHeatLut,
  flatHeatLut,
  heatIntensity,
  heatLabelsVisible,
  heatLutHex,
  heatLutIndex,
  heatLutPairFor,
  isHeatRamp,
  normalizeHeatScheme,
  parseCssRgb,
  sampleHeatLut,
} from './render/heat-lut'
export type { HeatLutPair, HeatRamp, HeatSideScheme, HeatmapColorScheme, Rgb01 } from './render/heat-lut'
// CERE-338：热图 Depth Profile / Wall Signals（墙 · 拉单 · 冰山）/ Magnifier 纯模块
export {
  aggregateHeatDepth,
  clampProfileLength,
  cumulativeDepthRows,
  depthFromBook,
  drawDepthProfile,
  inColumnRange,
  layoutDepthProfile,
  maxCumOf,
  parseLiveDepth,
  profileBrightnessAlpha,
  profileWidthPx,
  DEPTH_PROFILE_ALPHA,
  DEPTH_PROFILE_BASE_RATIO,
  DEPTH_PROFILE_BRIGHTNESS,
  DEPTH_PROFILE_BRIGHTNESS_MUL,
  DEPTH_PROFILE_DIM_MUL,
  DEPTH_PROFILE_LENGTH_DEFAULT,
  DEPTH_PROFILE_LENGTH_MAX,
  DEPTH_PROFILE_LENGTH_MIN,
  DEPTH_PROFILE_SOURCES,
} from './render/heat-depth-profile'
export type { DepthLevel, DepthProfileBar, DepthProfileBrightness, DepthProfileGeom, DepthProfileRow, DepthProfileSource, HeatDepthColumn } from './render/heat-depth-profile'
export {
  detectWallMarks,
  drawWallMarks,
  layoutWallMarks,
  wallLabel,
  wallThresholdOf,
  ICEBERG_COLOR,
  ICEBERG_GLYPH,
  ICEBERG_MAX_GAP,
  PULLED_COLOR,
  PULLED_GLYPH,
  WALL_GLYPH_FONT,
  WALL_LABEL_PREFIX,
  WALL_LINE_WIDTH,
  WALL_MIN_RUN,
  WALL_SIGNAL_ALPHA,
  WALL_SIGNAL_COLOR,
  WALL_SIGNAL_FONT,
} from './render/heat-walls'
export type { WallColumn, WallDetectOpts, WallGlyph, WallLayoutGeom, WallMark, WallMarkKind, WallSide } from './render/heat-walls'
export { buildMagnifierModel, drawMagnifier, findHeatCell, magnifierPosition, magnifierText, magnifierWidth, MAGNIFIER_MARGIN, MAGNIFIER_OFFSET } from './render/heat-magnifier'
export type { HeatCellHit, MagnifierInput, MagnifierPlacement } from './render/heat-magnifier'
// Tick · Heatmap chart type（CERE-342，render/tick-heatmap.ts）：列排布 / 现价居中行网格 / 时间轴 / 绘图映射的纯函数
export {
  clampTickColumnWidth,
  clampTickGrouping,
  clampTickRowHeight,
  drawTickTimeAxis,
  drawTickTimeTag,
  isChartType,
  layoutTickColumns,
  layoutTickRows,
  layoutTickTimeLabels,
  tickDepthRange,
  tickSlotAt,
  tickTimeAtX,
  tickTimeLabel,
  tickXForTime,
  CHART_TYPES,
  TICK_COLUMN_WIDTH_DEFAULT,
  TICK_COLUMN_WIDTH_MAX,
  TICK_COLUMN_WIDTH_MIN,
  TICK_EMPTY_HALF_ROWS,
  TICK_GROUPING_AUTO,
  TICK_GROUPING_MAX,
  TICK_ROW_HEIGHT_AUTO,
  TICK_ROW_HEIGHT_MAX,
  TICK_ROW_HEIGHT_MIN,
  TICK_ROW_MIN_PX,
  TICK_TIME_LABEL_MIN_PX,
} from './render/tick-heatmap'
export type { TickColumnLayout, TickDepthColumn, TickRowGrid, TickRowGridInput, TickTimeLabel } from './render/tick-heatmap'
// Chart Settings 外观项（CERE-341，render/chart-appearance.ts）：网格 / 十字光标 / 现价线 / 字号 / 水印 / Session levels / 蜡烛 delta 着色 / 渐变背景 / 时区
export {
  applyChartAppearance,
  candleColorsOf,
  crosshairDash,
  formatBarTime,
  isValidTimeZone,
  lastPriceDash,
  magnetPrice,
  resolveChartAppearance,
  sessionLevelsOf,
  timeAxisStep,
  watermarkFontPx,
  CANDLE_COLOR_MODES,
  CROSSHAIR_MAGNETS,
  CROSSHAIR_STYLES,
  CROSSHAIR_WIDTH_RANGE,
  DASH_RANGE,
  DEFAULT_CHART_APPEARANCE,
  FONT_SIZE_RANGE,
  LAST_PRICE_COLORS,
  LINE_WIDTH_RANGE,
  WATERMARK_OPACITY_RANGE,
  WATERMARK_SIZE_RANGE,
} from './render/chart-appearance'
export type {
  BgGradient,
  CandleColorMode,
  ChartAppearance,
  ChartAppearanceInput,
  CrosshairMagnet,
  CrosshairStyle,
  FontSizes,
  LastPriceColor,
  LastPriceLine,
  SessionLevels,
  SessionLevelValues,
  Watermark,
} from './render/chart-appearance'
export type { EngineOptions } from './engine'
export { NOOP_TELEMETRY, type RendererDebugStats, type TelemetrySink } from './telemetry'
export { deriveTick, niceSteps } from './scale'

// 热图通用件（自 lib/ 迁入，host lib/heatmap-ring-buffer.ts、lib/vgpu-heatmap-renderer.ts 已是 re-export 垫片）
export { HeatmapRingBuffer, IntensityScaler, addLevel, intensityToAlpha } from './heatmap-ring-buffer'
export type { HeatColumn, HeatLevel, HeatmapRingStats, IntensityMode } from './heatmap-ring-buffer'
export { VgpuHeatmapRenderer } from './vgpu-heatmap-renderer'
export type { VgpuHeatLevel, VgpuHeatmapPalette, VgpuHeatmapRenderOptions } from './vgpu-heatmap-renderer'
export { clampPan, pixelDeltaToBars, pinchFactor, pointerDistance, pointerMidpoint } from './touch'
export type { PointerPos } from './touch'
export {
  clipLineToRect,
  distanceToPoint,
  distanceToSegment,
  hitTestDrawings,
  renderDrawingHandles,
  renderDrawingLayer,
} from './drawings'
export type {
  DrawHit,
  DrawingMappers,
  DrawingStyle,
  DrawingTool,
  OfcDrawing,
  OfcDrawingAnchor,
  OfcDrawingType,
  Rect,
} from './drawings'

import { OrderflowChartEngine } from './engine'
import type { OfcOptions } from './options'
import type { TelemetrySink } from './telemetry'

/** 一次调用即得：构造引擎 + attach 到 canvas,返回引擎实例供后续喂数据/设置主题 */
export function createOrderflowChart(
  canvas: HTMLCanvasElement,
  options?: Partial<OfcOptions>,
  telemetry?: TelemetrySink,
): OrderflowChartEngine {
  const engine = new OrderflowChartEngine(options, telemetry)
  engine.attach(canvas)
  return engine
}
