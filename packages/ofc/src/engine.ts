// OrderflowChartEngine —— 自研单 canvas 订单流图；密集足迹格 GPU-first，Canvas2D 负责兼容回退与文字/标注叠加层。
// 层序：订单簿热力背景 → 足迹格(bid|ask / delta 色) → K线描边 → POC/VWAP/现价线 → 大单气泡 → 轴 → 十字光标
// 时间轴 = footprint bar 索引对齐;热力列 = 每 bar 聚合的挂单簿均值(当前 bar 实时累积)。
// 框架无关:宿主喂数据(kd-feed lanes 一类)/主题/尺寸,引擎只管画。

import type {
  BigPrint,
  ClusterKind,
  ClusterScaling,
  DepthUpdate,
  EngineTheme,
  FootprintBar,
  NPocStatus,
  OrderBook,
  PrintInput,
  Wall,
} from "./types";
import { groupFootprintLevels, type FootprintView } from "./aggregate";
import {
  computeImbalanceDots,
  type ImbalanceDot,
  type ImbalanceMethod,
  type ImbalanceSide,
} from "./imbalance";
import {
  buildVolumeProfile,
  clampValueAreaPct,
  selectProfileBars,
  type VolumeProfile,
  type VrvpRange,
  type VrvpType,
} from "./volume-profile";
import {
  clampMaPeriod,
  drawVolumeOverlay,
  volumeMa,
  type VolumeColorMode,
} from "./render/volume-overlay";
import {
  computeCvd,
  computeCvdCandles,
  cvdDivergenceClasses,
  detectCvdDivergences,
  type CvdCandle,
  type CvdDivergence,
  type CvdDivergenceFilter,
  type CvdPoint,
  type CvdResetMode,
  type CvdSource,
  type CvdStyle,
} from "./cvd";
import { computeSignals, type Signal, type SignalOptions } from "./signals";
import {
  clusterSearchHits,
  clusterSearchSignals,
  drawClusterSearchHighlights,
  layoutClusterSearch,
  normalizeClusterSearchRules,
  recolorClusterSearchTexts,
  type ClusterSearchRule,
} from "./render/cluster-search";
import {
  drawSignalMarks,
  layoutSignalLabels,
  mergeSignalMarkers,
  SIGNAL_FOOTER_H,
  type SignalLabelColors,
  type SignalMark,
  type SignalMarkerToggles,
} from "./render/signal-labels";
import {
  CLUSTER_KIND_ORDER,
  FOOTPRINT_COLOR_MODES,
  FOOTPRINT_PALETTES,
  LARGE_TRADE_SHAPES,
  LARGE_TRADE_STYLES,
  NUMBER_FORMATS,
  POC_MARKERS,
  isHexColor,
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
} from "./options";
// CERE-342：Tick · Heatmap chart type —— 列排布 / 现价居中行网格 / 时间轴 / 绘图映射（纯模块）；着色与光栅仍走 renderHeatLayer
import {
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
  type TickColumnLayout,
  type TickDepthColumn,
  type TickRowGrid,
} from "./render/tick-heatmap";
import {
  developingPocSeries,
  drawDevelopingPoc,
  drawPocMarkElements,
  drawSessionValueArea,
  type DevelopingPocPoint,
} from "./render/poc-markers";
import {
  FpsEstimator,
  NOOP_TELEMETRY,
  readMemoryHint,
  type RendererDebugStats,
  type TelemetrySink,
} from "./telemetry";
import { deriveTick } from "./scale";
import {
  FootprintInstancedRenderer,
  type InstancedFootprintCell,
} from "./footprint-instanced-renderer";
import {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  intensityToAlpha,
  type HeatColumn,
} from "./heatmap-ring-buffer";
import { VgpuHeatmapRenderer, type VgpuHeatLevel } from "./vgpu-heatmap-renderer";
import { Canvas2DBackend, type DrawBackend } from "./draw-backend";
import {
  flushDrawBackend,
  isGpuBackend,
  tryCreateGpuBackend,
  type GpuBackend,
} from "./gpu-backend";
import { getSharedGpuDeviceManager, type GpuLease } from "./gpu-runtime";
import {
  HEAT_LABEL_COLOR,
  HEAT_LABEL_FONT,
  HEAT_WALL_LABEL_COLOR,
  heatIntensity,
  heatLabelsVisible,
  heatLutHex,
  heatLutPairFor,
  heatWallThreshold,
  normalizeHeatScheme,
  type HeatLutPair,
  type HeatmapColorScheme,
} from "./render/heat-lut";
import { fmt, fmtCoin, fmtNotional, line, pricePill, tooltip, withAlpha } from "./paint";
import {
  FOOTPRINT_FONT_FAMILY,
  FOOTPRINT_FONT_PX,
  layoutFootprintBar,
  lodOf,
  resolveFootprintPalette,
  type FootprintLayoutOpts,
  type FootprintLod,
  type FootprintVisibleMax,
  type FpFill,
  type FpLine,
  type FpOutline,
  type FpRect,
  type FpText,
} from "./render/footprint-layout";
import {
  drawStackBrackets,
  imbalanceMarksByBar,
  imbalanceMinBarTime,
  imbalanceSideColor,
  layoutStackBrackets,
  type StackBracket,
} from "./render/imbalance-overlay";
import {
  clampRayLineWidth,
  computeImbalanceZones,
  drawImbalanceRays,
  drawOriginBoxes,
  layoutImbalanceRays,
  RAY_LINE_STYLES,
  type ImbalanceZone,
  type RayLineStyle,
} from "./render/imbalance-rays";
import {
  layoutPanes,
  PANE_DIVIDER_H,
  PANE_MIN_H,
  PANE_MAX_RATIO,
  paneTooltipLines,
  renderPane,
  type OfcLayout,
  type OfcPane,
  type PaneKind,
  type PaneParams,
} from "./render/panes";
import {
  DELTA_STRIP_STYLES,
  deltaStripCandles,
  type DeltaCandle,
  type DeltaStripStyle,
} from "./render/delta-strip";
import {
  computeStatColumns,
  drawStatisticPane,
  normalizeStatRows,
  STAT_TITLE_H,
  statisticPaneHeight,
  statisticTooltipLines,
  type StatRowKey,
} from "./render/statistic-row";
import {
  buildBarTooltip,
  buildCellTooltip,
  drawTooltip,
  tooltipHeight,
  TOOLTIP_MODES,
  TOOLTIP_W,
  type TooltipMode,
  type TooltipModel,
} from "./render/tooltip";
// CERE-338：Depth Profile / Wall Signals（墙 · 拉单 · 冰山）/ Magnifier —— 纯模块，引擎只做列视图与几何
import {
  aggregateHeatDepth,
  clampProfileLength,
  cumulativeDepthRows,
  depthFromBook,
  drawDepthProfile,
  layoutDepthProfile,
  maxCumOf,
  parseLiveDepth,
  profileBrightnessAlpha,
  profileWidthPx,
  DEPTH_PROFILE_BRIGHTNESS,
  DEPTH_PROFILE_DIM_MUL,
  DEPTH_PROFILE_SOURCES,
  type DepthLevel,
  type DepthProfileBrightness,
  type DepthProfileSource,
} from "./render/heat-depth-profile";
import {
  detectWallMarks,
  drawWallMarks,
  layoutWallMarks,
  wallThresholdOf,
  WALL_SIGNAL_FONT,
  type WallColumn,
  type WallMark,
} from "./render/heat-walls";
import {
  buildMagnifierModel,
  drawMagnifier,
  findHeatCell,
  magnifierText,
} from "./render/heat-magnifier";
import {
  drawPriceAxis,
  drawTimeAxis,
  drawTimeTag,
  drawVolumeProfileSidebar,
  drawVwapAndLast,
  drawWicks,
  type AxisDrawOpts,
  type MainView,
} from "./render/layers";
// CERE-341 Chart Settings 外观项：网格 / 十字光标 / 现价线 / 字号 / 水印 / Session levels / 蜡烛 delta 着色 / 渐变背景 / 时区（纯模块）
import {
  applyChartAppearance,
  candleColorResolver,
  crosshairColor,
  crosshairDash,
  drawChartBackground,
  drawSessionLevels,
  drawVerticalGrid,
  drawWatermark,
  magnetPrice,
  resolveChartAppearance,
  sessionLevelsOf,
  type ChartAppearance,
  type ChartAppearanceInput,
} from "./render/chart-appearance";
import { drawLargeTrades, type LargeTradesOpts } from "./render/large-trades";
import {
  buildSideProfile,
  clampProfileWidthPct,
  drawSideProfile,
  drawSideProfileHover,
  layoutSideProfile,
  PROFILE_BARS,
  PROFILE_TYPES,
  sideProfileRowAt,
  sideProfileTooltip,
  sideProfileWidth,
  type ProfileBar,
  type ProfileType,
  type SideProfile,
  type SideProfileLayout,
} from "./render/side-profile";
import {
  clampPan,
  pixelDeltaToBars,
  pinchFactor,
  pointerDistance,
  pointerMidpoint,
  type PointerPos,
} from "./touch";
import {
  hitTestDrawings,
  renderDrawingHandles,
  renderDrawingLayer,
  type DrawingMappers,
  type DrawingStyle,
  type DrawingTool,
  type OfcDrawing,
  type OfcDrawingAnchor,
} from "./drawings";

// 热图网格常量（对齐 VgpuHeatmapRenderer 的固定 256 列 × 60 行）：引擎按可见 bar 排布，
// 列数 = 可见 bar 数（≤ HEATMAP_COLUMNS），行数固定 60 横跨可见价格范围。
/** 滚轮缩放律的分母：lightweight-charts 5.2.1（Apache-2.0）
 *  `newBarSpacing = barSpacing + scale * (barSpacing / 10)`，见
 *  `node_modules/lightweight-charts/dist/lightweight-charts.development.mjs:6309`。
 *  一格标准滚轮 scale = ±1 → ×1.1 / ×0.9，与目标页实测一致（docs/ux/INTERACTION_MOTION_BASELINE.md A1）。 */
const ZOOM_DIVISOR = 10;
/** WheelEvent.deltaMode 归一系数，同源 `:11082-11087`：整页滚动一格按 120px、整行按 32px 折算。 */
const WHEEL_DELTA_MODE_LINE = 1;
const WHEEL_DELTA_MODE_PAGE = 2;
const WHEEL_LINE_ADJUSTMENT = 32;
const WHEEL_PAGE_ADJUSTMENT = 120;

const HEATMAP_COLUMNS = 256;
const HEATMAP_ROWS = 60;
/** ring buffer 容量：引擎按 bar 落列、容量封顶可证（无无界累积）。256 ≥ 任何可见窗口。 */
const HEAT_RING_CAPACITY = 256;

/** 热力层渲染参数（draw() 局部闭包打包传入，避免重复计算 y/x 映射） */
type HeatLayerParams = {
  dpr: number;
  t: EngineTheme;
  vis: FootprintBar[];
  lo: number;
  hi: number;
  plotW: number;
  plotH: number;
  xAt: (i: number) => number;
};

/** 热图 slot / 行几何（CERE-338：renderHeatLayer 与 Depth Profile / Wall Signals / Magnifier 共用同一套排布，GPU 与 2D 光栅亦由此组格）。
 *  mode：bar = 每 bar 模式（slot = 可见 bar 下标）；grid = 网格模式（右对齐横跨绘图区，HEATMAP_ROWS 行）；
 *  tick = Tick · Heatmap（CERE-342：每 snapshot 一列、列宽 tickColumnWidth、行网格以现价为中心，行数由行高决定 → 恒走 2D 光栅） */
type HeatGeom = {
  mode: "bar" | "grid" | "tick";
  /** 可见列数（网格模式 ≤ HEATMAP_COLUMNS；每 bar 模式 = vis.length） */
  cols: number;
  /** 网格 / tick 模式：ring 里第一可见列的逻辑下标；每 bar 模式恒 0 */
  startIdx: number;
  slotW: number;
  slotX: (slot: number) => number;
  /** 光栅左缘 x（= slotX(0)）：grid 0 / bar plotW − 可见 bar 总宽 / tick plotW − 可见列总宽 */
  x0: number;
  rowH: number;
  /** 行数：bar / grid 恒 HEATMAP_ROWS；tick 由行高决定 */
  rows: number;
  heatRow: (price: number) => number;
};

/** 空热图列（每 bar 模式该 bar 无热图列时占位，保持 slot 下标对齐） */
const EMPTY_HEAT_LEVELS: ReadonlyMap<number, { bid: number; ask: number }> = new Map();

/** Naked POC 状态机单条结果：filledAt = 首个覆盖 POC 价格的后续 bar 时间（秒） */
type NPocEntry = { status: NPocStatus; filledAt?: number };

// issue #8：大单气泡阈值 / 每 bar 气泡上限从"模块级常量"改为"实例可覆盖参数"——
// 出厂默认仍取 OfcOptions（与迁移前行为完全一致），setOptions() 由宿主组件按
// 自己的设置合成传入覆盖值，未调用 setOptions() 时行为不变（见下方 private 字段初始值）。
export type EngineOptions = {
  /** 大单气泡触发阈值（手数），默认 OFC_DEFAULT_OPTIONS.bubbleMinSize */
  bubbleMinSize: number;
  /** 每根 bar 最多画的气泡数，默认 OFC_DEFAULT_OPTIONS.bubblesPerBar */
  bubblesPerBar: number;
  /** Large Trades（CERE-346，render/large-trades.ts）：风格 / 形状 / 半径倍率 / notional 窗口 / 标签 / whale，
   *  默认均取 OFC_DEFAULT_OPTIONS.bubble*（0 = 自动分位数） */
  bubbleStyle: LargeTradeStyle;
  bubbleShape: LargeTradeShape;
  bubbleScale: number;
  bubbleMinNotional: number;
  bubbleMaxNotional: number;
  bubbleShowLabels: boolean;
  bubbleWhaleThreshold: number;
  /** 足迹格每格合并的 tick 数（Phase 1.1 tick 聚合），默认 OFC_DEFAULT_OPTIONS.footprintPriceGrouping */
  footprintPriceGrouping: number;
  /** 是否绘制失衡圆点（Phase 1.2），默认 OFC_DEFAULT_OPTIONS.showImbalance */
  showImbalance: boolean;
  /** 失衡判定方法，默认 OFC_DEFAULT_OPTIONS.imbalanceMethod */
  imbalanceMethod: ImbalanceMethod;
  /** 失衡阈值比例，默认 OFC_DEFAULT_OPTIONS.imbalanceRatio */
  imbalanceRatio: number;
  /** 连续失衡叠加所需最小连续档数，默认 OFC_DEFAULT_OPTIONS.stackedImbalanceMinCount */
  stackedImbalanceMinCount: number;
  /** 失衡渲染距最新 bar 的最大 bar 数窗口（Infinity = All），默认 OFC_DEFAULT_OPTIONS.imbalanceMaxAge */
  imbalanceMaxAge: number;
  /** 堆叠失衡（CERE-344，PRD v2 §6 + ATAS）：min volume / min difference 过滤、只看堆叠、Cell Highlights、Stack Bracket、
   *  买/卖自定义色（'' = 跟随色板），默认见 OFC_DEFAULT_OPTIONS.imbalance* */
  imbalanceMinVolume: number;
  imbalanceMinDifference: number;
  imbalanceOnlyStacked: boolean;
  imbalanceCellHighlights: boolean;
  imbalanceStackBracket: boolean;
  imbalanceBuyColor: string;
  imbalanceSellColor: string;
  /** Retest Ray（CERE-335，render/imbalance-rays.ts）：射线开关 / Keep Filled Rays / Origin Box / 已触及线上限 / 线宽 1–3 / 线型，
   *  默认见 OFC_DEFAULT_OPTIONS.imbalanceRetestRay 等（PRD v2 §11 三开关默认关） */
  imbalanceRetestRay: boolean;
  imbalanceKeepFilledRays: boolean;
  imbalanceOriginBox: boolean;
  imbalanceMaxFilledRays: number;
  imbalanceRayLineWidth: number;
  imbalanceRayLineStyle: RayLineStyle;
  /** 是否显示右缘 VRVP 量分布侧栏，默认 OFC_DEFAULT_OPTIONS.showVolumeProfile */
  showVolumeProfile: boolean;
  /** 量分布侧栏最大像素宽度，默认 OFC_DEFAULT_OPTIONS.volumeProfileWidth */
  volumeProfileWidth: number;
  /** VRVP（CERE-347）：profile type / 价值区百分比 / 范围 / fixed 两端时间 / POC 虚线 / HVN·LVN 标记，默认见 OFC_DEFAULT_OPTIONS */
  vrvpType: VrvpType;
  valueAreaPct: number;
  vrvpRange: VrvpRange;
  vrvpFixedFrom: number;
  vrvpFixedTo: number;
  showVrvpPocLine: boolean;
  showVrvpNodes: boolean;
  /** Volume 叠加（CERE-347）：主图底部 20%；着色模式 / MA 周期 / MA 线 / CLX / 最小量过滤，默认见 OFC_DEFAULT_OPTIONS */
  showVolumeOverlay: boolean;
  volumeColorMode: VolumeColorMode;
  volumeMaPeriod: number;
  showVolumeMa: boolean;
  showClimax: boolean;
  volumeMinFilter: number;
  /** 热图开关，默认 OFC_DEFAULT_OPTIONS.showHeatmap */
  showHeatmap: boolean;
  /** 热图色系（CERE-334 八套色带 + rg/by/br/mono 兼容值；'red-green' 等文档键名自动归一），默认 OFC_DEFAULT_OPTIONS.heatmapColorScheme */
  heatmapColorScheme: HeatmapColorScheme;
  /** 热图强度归一化模式，默认 OFC_DEFAULT_OPTIONS.heatmapIntensityMode */
  heatmapIntensityMode: "adaptive" | "max";
  /** adaptive 模式分位数，默认 OFC_DEFAULT_OPTIONS.heatmapIntensityPercentile */
  heatmapIntensityPercentile: number;
  /** 强度范围 'auto' | {min,max}，默认 OFC_DEFAULT_OPTIONS.heatmapRange */
  heatmapRange: HeatmapRange;
  /** 热图单元格 alpha 上下限，默认 OFC_DEFAULT_OPTIONS.heatmapAlphaMin/Max；alphaMax=0 时整层不渲染（顶栏滑杆 0%） */
  heatmapAlphaMin: number;
  heatmapAlphaMax: number;
  /** 格子标量开关，默认 OFC_DEFAULT_OPTIONS.heatmapLabels */
  heatmapLabels: boolean;
  /** ATAS DOM Levels 风格大单标数阈值（名义价值），默认 OFC_DEFAULT_OPTIONS.bigOrderLabelMinNotional（0 = 关） */
  bigOrderLabelMinNotional: number;
  /** 热图列衰减系数，默认 OFC_DEFAULT_OPTIONS.heatmapColumnDecay */
  heatmapColumnDecay: number;
  /** 挂单墙渲染上限，默认 OFC_DEFAULT_OPTIONS.wallsMax */
  wallsMax: number;
  /** Depth Profile（CERE-338）：开关 / 源 heatmap · live · both / 亮度五档 / 长度 30–200%，默认见 OFC_DEFAULT_OPTIONS.depthProfile* */
  showDepthProfile: boolean;
  depthProfileSource: DepthProfileSource;
  depthProfileBrightness: DepthProfileBrightness;
  depthProfileLength: number;
  /** Wall Signals（CERE-338）：开关 + 墙名义价值阈值（0 = 自动 p90），默认 OFC_DEFAULT_OPTIONS.showWallSignals / wallMinNotional */
  showWallSignals: boolean;
  wallMinNotional: number;
  /** Magnifier（CERE-338）：悬停热图格 tooltip 开关（默认开）+ Depth 单位后缀（默认 ''） */
  showHeatmapMagnifier: boolean;
  heatmapDepthUnit: string;
  /** 绘图工具默认线宽（Phase 4.1），默认 OFC_DEFAULT_OPTIONS.drawingLineWidth */
  drawingLineWidth: number;
  /** 绘图工具默认标记尺寸（px，Phase 4.1），默认 OFC_DEFAULT_OPTIONS.drawingMarkerSize */
  drawingMarkerSize: number;
  /** 绘图工具默认颜色（Phase 4.1）；undefined = 主题 accent，不影响既有渲染 */
  drawingColor?: string;
  /** 主图类型（CERE-342）：candle / footprint（默认）/ tickHeatmap；默认 OFC_DEFAULT_OPTIONS.chartType。切换保留数据、指标子面板与绘图 */
  chartType: ChartType;
  /** Tick · Heatmap：列宽 2–12px / 行高 px（0 = 自动）/ tick 聚合倍数（0 = 自动），默认见 OFC_DEFAULT_OPTIONS.tick* */
  tickColumnWidth: number;
  tickRowHeight: number;
  tickPriceGrouping: number;
  /** Footprint 聚类模式（T1），默认 OFC_DEFAULT_OPTIONS.clusterKind */
  clusterKind: ClusterKind;
  /** Cluster 强度缩放策略（T1），默认 OFC_DEFAULT_OPTIONS.clusterScaling */
  clusterScaling: ClusterScaling;
  /** Naked POC 高亮（T1），默认 OFC_DEFAULT_OPTIONS.showNakedPoc */
  showNakedPoc: boolean;
  /** POC 叠加（CERE-331，render/poc-markers.ts）：POC Marker 四态 / bar 级 Value Area / Session POC·VA 跨图线 + 范围 / developing POC，
   *  默认 OFC_DEFAULT_OPTIONS.pocMarker（both）/ showValueArea（关）/ sessionValueArea（关，session）/ developingPoc（关） */
  pocMarker: PocMarker;
  showValueArea: boolean;
  sessionValueArea: boolean;
  sessionValueAreaRange: SessionVaRange;
  developingPoc: boolean;
  /** PRD v2 Footprint Settings → General */
  cellShape: CellShape;
  footprintColors: FootprintColors;
  colorIntensity: number;
  fontSizeKey: FootprintFontSize;
  volumeUnit: VolumeUnit;
  volumeColoring: VolumeColoring;
  /** General 组（CERE-330）：ATAS Color mode / 自定义双色 / Max volume filter / 最小文本宽 / 数字格式，默认见 OFC_DEFAULT_OPTIONS */
  colorMode: FootprintColorMode;
  customColors: CustomColors;
  maxVolumeFilter: number;
  minTextWidth: number;
  numberFormat: NumberFormat;
  /** bar 底 footer V/D（PRD v2 §7），默认开 */
  showFooter: boolean;
  /** 子面板开关（RENDERING-SPEC §5），默认 OFC_DEFAULT_OPTIONS.showDeltaPane / showCvdPane */
  showDeltaPane: boolean;
  showCvdPane: boolean;
  /** Delta strip（delta-histogram.md §2 / CERE-333），默认 OFC_DEFAULT_OPTIONS.deltaStripStyle / showCumulativeLine / cumulativeReset：
   *  画法 bars / candles；运行累计 delta 线开关；累计重置 never / session / daily */
  deltaStripStyle: DeltaStripStyle;
  showCumulativeLine: boolean;
  cumulativeReset: CvdResetMode;
  /** 底部统计行（CERE-345，render/statistic-row.ts）：面板开关 + 勾选行（顺序即显示顺序，未知键忽略），
   *  默认 OFC_DEFAULT_OPTIONS.showStatsPane / statsRows；行数变化时面板回到自然高度（行数 × 18 + 20） */
  showStatsPane: boolean;
  statsRows: readonly string[];
  /** 两级 tooltip（CERE-336，render/tooltip.ts）：bar = TapeDelta 截图版式（默认）/ cell = 六行单元版；按住 Alt 临时切 cell */
  tooltipMode: TooltipMode;
  /** Side profile（CERE-332，render/side-profile.ts）：右缘独立缩放 profile，锚定 latest / active（十字光标所在 bar）；ATAS type 五选一；
   *  宽度 % 6–20（绘图区随之缩窄），默认 OFC_DEFAULT_OPTIONS.showProfile（关）/ profileBar（latest）/ profileType（volume）/ profileWidthPct（12） */
  showProfile: boolean;
  profileBar: ProfileBar;
  profileType: ProfileType;
  profileWidthPct: number;
  /** 6 种信号标记总开关（signal-markers.md v2 / CERE-337），默认 OFC_DEFAULT_OPTIONS.showSignals */
  showSignals: boolean;
  /** 六种信号各自的渲染开关（只影响标签，检测与 tooltip 不受影响），部分传入即合并，默认全开 */
  signalMarkers: Partial<SignalMarkerToggles>;
  /** ATAS Cluster Search 规则（≤ 5 条；非法条目丢弃），默认 [] */
  clusterSearchRules: readonly ClusterSearchRule[];
  /** CVD 可靠段所需连续非零 bar 数（cvd-indicator.md §2.3），默认 OFC_DEFAULT_OPTIONS.cvdReliableMin */
  cvdReliableMin: number;
  /** CVD 指标（cvd-indicator.md v2 / CERE-339），默认 OFC_DEFAULT_OPTIONS.cvd*：画法 / 源 / 累计重置 / 直方图 / 背离 / reliable 段 */
  cvdStyle: CvdStyle;
  cvdSource: CvdSource;
  cvdReset: CvdResetMode;
  cvdShowDeltaHistogram: boolean;
  cvdShowDivergence: boolean;
  cvdDivergenceKinds: CvdDivergenceFilter;
  cvdDivergenceLookback: number;
  cvdReliableSegments: boolean;
  /** 信号阈值覆盖（signal-markers.md §2 默认阈值） */
  signalOptions: Partial<SignalOptions>;
  /** Chart Settings 外观项（CERE-341，render/chart-appearance.ts）：与 OfcOptions 同名，嵌套对象可部分传入，非法值忽略，
   *  默认见 OFC_DEFAULT_OPTIONS（= 旧画法）；水印文案由宿主传 `SYMBOL · TF` */
  gridHVisible: boolean;
  gridVVisible: boolean;
  crosshairStyle: ChartAppearance["crosshairStyle"];
  crosshairWidth: number;
  crosshairMagnet: ChartAppearance["crosshairMagnet"];
  lastPriceLine: ChartAppearanceInput["lastPriceLine"];
  fontSizes: ChartAppearanceInput["fontSizes"];
  watermark: ChartAppearanceInput["watermark"];
  sessionLevels: ChartAppearanceInput["sessionLevels"];
  candleColorMode: ChartAppearance["candleColorMode"];
  bgGradient: ChartAppearance["bgGradient"];
  timeZone: string;
};

export class OrderflowChartEngine {
  private canvas: HTMLCanvasElement | null = null;
  private backend: DrawBackend | null = null;
  private drawGpu: GpuBackend | null = null;
  private lastGeometryKey = "";
  private geometryFrames = 0;
  private geometryChanges = 0;
  private drawGpuLease: GpuLease | null = null;
  private drawGpuGen = 0;
  private footprintGpu: FootprintInstancedRenderer | null = null;
  private raf = 0;
  private dirty = false;
  private attached = false;

  private opts: OfcOptions;
  private telemetry: TelemetrySink;

  private bars: FootprintBar[] = [];
  // 订单簿热力存储：Phase 1.4 换成迁移来的 HeatmapRingBuffer（固定容量环形缓冲，列数封顶可证、
  // 热路径零分配稳态）。pushBookSample 按 bar 累积进当前列（heatCol），bar 推进时落一列；
  // setHeatmap/appendHeatmapColumn/pushDepth 也写进同一个 ring（见数据面注释）。
  private heatBuffer = new HeatmapRingBuffer(HEAT_RING_CAPACITY);
  private heatCol: HeatColumn | null = null; // 当前累积列（最新 bar / 深度列）
  private heatTs = -1; // heatCol 对应的 barTime
  /** true = 当前列由 pushDepth 建立（连续更新同一列）；pushBookSample 会切回每 bar 模式 */
  private heatDepthMode = false;
  /** true = 网格/深度模式（setHeatmap/appendHeatmapColumn/pushDepth）：渲染右对齐横跨绘图区；
   *  false = 每 bar 模式（pushBookSample）：渲染映射到可见 bar 下标 */
  private heatFixedGrid = false;
  /** 网格模式的每列行数（行价格跨度=(priceMax-priceMin)/(rows-1)） */
  private heatGridRows = HEATMAP_ROWS;
  private heatScaler = new IntensityScaler(HEAT_RING_CAPACITY);
  private heatDataVersion = 0; // 热图数据/窗口变更计数 → 驱动 VgpuHeatmapRenderer 上传
  private heatWindowKey = ""; // 上次已上传的可见窗口形状（startIdx|visCount|barW|plotW）
  private heatGpu: VgpuHeatmapRenderer | null = null;
  private heatGpuCanvas: HTMLCanvasElement | null = null;
  /** 2D 回退光栅缓存：offscreen canvas，数据/几何/样式复合键门控重建，帧循环只 drawImage。 */
  private heatRasterCanvas: HTMLCanvasElement | null = null;
  private heatRasterCtx: CanvasRenderingContext2D | null = null;
  private heatRasterKey = "";
  private walls: Wall[] = []; // pushWalls 最近一组挂单墙
  private prints: BigPrint[] = [];
  private last = 0;
  private vwap = 0;
  private tick = 0.01;

  private barW: number;
  private offset = 0; // 从最右回看的 bar 数（拖拽平移）
  private hover: { x: number; y: number } | null = null;
  private dragX: number | null = null;
  private dragOffset = 0;

  // Phase 1.5 触控：pointer 会话跟踪 + 双指捏合状态机
  private pointers = new Map<number, PointerPos>();
  private dragPointerId: number | null = null;
  private pinchActive = false;
  private pinchStartDist = 0;
  private pinchStartBarW = 0;
  private pinchStartMidX = 0;
  private pinchStartOffset = 0;

  // issue #8：出厂默认取 OfcOptions（与迁移前模块常量同值），setOptions() 可实例覆盖
  private bubbleMinSize: number;
  private bubblesPerBar: number;
  // CERE-346 Large Trades（同款实例可覆盖模式，出厂默认取 OfcOptions）
  private bubbleStyle: LargeTradeStyle;
  private bubbleShape: LargeTradeShape;
  private bubbleScale: number;
  private bubbleMinNotional: number;
  private bubbleMaxNotional: number;
  private bubbleShowLabels: boolean;
  private bubbleWhaleThreshold: number;
  private footprintPriceGrouping: number;
  // Phase 1.1 聚合视图缓存：按 bar.time 键，键含 (grouping, tick)——二者任一变化即整体清空
  private groupingCache = new Map<number, FootprintView>();
  private groupingKey = "";

  // Phase 1.2 失衡圆点（实例可覆盖，出厂默认取 OfcOptions，与 bubbleMinSize 同款模式）
  private showImbalance: boolean;
  private imbalanceMethod: ImbalanceMethod;
  private imbalanceRatio: number;
  private stackedImbalanceMinCount: number;
  private imbalanceMaxAge: number;
  // CERE-344 堆叠失衡：ATAS 过滤 / 只看堆叠 / TapeDelta Display 两层 / 自定义色
  private imbalanceMinVolume: number;
  private imbalanceMinDifference: number;
  private imbalanceOnlyStacked: boolean;
  private imbalanceCellHighlights: boolean;
  private imbalanceStackBracket: boolean;
  private imbalanceBuyColor: string;
  private imbalanceSellColor: string;
  // CERE-335 Retest Ray（TapeDelta Display 层 3 / ATAS Imbalance lines）：区间 + 回测状态按 bars / dots 身份缓存（同 npocCache 模式）
  private imbalanceRetestRay: boolean;
  private imbalanceKeepFilledRays: boolean;
  private imbalanceOriginBox: boolean;
  private imbalanceMaxFilledRays: number;
  private imbalanceRayLineWidth: number;
  private imbalanceRayLineStyle: RayLineStyle;
  private imbZoneCache: {
    bars: FootprintBar[];
    dots: readonly ImbalanceDot[];
    zones: ImbalanceZone[];
  } | null = null;

  // CERE-347 VRVP 量分布侧栏；profile 按 (range/type/VA%/窗口) 键缓存，setBars 整体失效；
  // visible 范围随窗口平移重建（bin 锚在绝对价格网格，同价同桶——见 volume-profile.ts 头部注释）
  private showVolumeProfile: boolean;
  private volumeProfileWidth: number;
  private vrvpType: VrvpType;
  private valueAreaPct: number;
  private vrvpRange: VrvpRange;
  private vrvpFixedFrom: number;
  private vrvpFixedTo: number;
  private showVrvpPocLine: boolean;
  private showVrvpNodes: boolean;
  private vpCache: { key: string; vp: VolumeProfile } | null = null;
  // CERE-347 Volume 叠加（主图底部 20%）；MA 序列按 bars 身份 + 周期缓存
  private showVolumeOverlay: boolean;
  private volumeColorMode: VolumeColorMode;
  private volumeMaPeriod: number;
  private showVolumeMa: boolean;
  private showClimax: boolean;
  private volumeMinFilter: number;
  private volMaCache: { bars: FootprintBar[]; period: number; ma: Float64Array } | null = null;

  // Phase 1.4 热图：色系/自适应强度/alpha/衰减/walls（实例可覆盖，出厂默认取 OfcOptions）
  private showHeatmap: boolean;
  private heatmapColorScheme: HeatmapColorScheme;
  private heatmapIntensityMode: "adaptive" | "max";
  private heatmapIntensityPercentile: number;
  private heatmapRange: HeatmapRange;
  private heatmapAlphaMin: number;
  private heatmapAlphaMax: number;
  private heatmapColumnDecay: number;
  private heatmapLabels: boolean;
  private bigOrderLabelMinNotional: number;
  /** 当前色系 + 主题派生色的 LUT 对（GPU 与 2D 光栅共用；按 key 缓存，setOptions/setTheme 后自然失效） */
  private heatLut: HeatLutPair | null = null;
  private wallsMax: number;
  // CERE-338 Depth Profile / Wall Signals / Magnifier（实例可覆盖，出厂默认取 OfcOptions）
  private showDepthProfile: boolean;
  private depthProfileSource: DepthProfileSource;
  private depthProfileBrightness: DepthProfileBrightness;
  private depthProfileLength: number;
  private showWallSignals: boolean;
  private wallMinNotional: number;
  private showHeatmapMagnifier: boolean;
  private heatmapDepthUnit: string;
  /** live 深度源：setHeatmapProfileLiveDepth 显式喂入优先；否则取最近一次 pushBookSample 的簿（按身份缓存转换结果，热路径零分配） */
  private liveDepth: DepthLevel[] | null = null;
  private liveBook: OrderBook | null = null;
  private liveBookCache: { book: OrderBook; levels: DepthLevel[] } | null = null;
  /** 墙检测结果按（数据版本 | 窗口 | 阈值）键缓存：帧循环（悬停重画）不重扫列 */
  private wallMarksCache: { key: string; marks: WallMark[] } | null = null;
  // CERE-342 主图类型 + Tick · Heatmap 参数；tickGrid = 本帧行网格（draw() 算一次，热图几何 / 十字光标 / 指针侧共用）
  private chartType: ChartType;
  private tickColumnWidth: number;
  private tickRowHeight: number;
  private tickPriceGrouping: number;
  private tickGrid: TickRowGrid | null = null;
  // T1 cluster 模式 / scaling / naked poc
  private clusterKind: ClusterKind;
  // PRD v2 Footprint Settings → General
  private cellShape: CellShape;
  private footprintColors: FootprintColors;
  private colorIntensity: number;
  private fontSizeKey: FootprintFontSize;
  private volumeUnit: VolumeUnit;
  private volumeColoring: VolumeColoring;
  private showFooter: boolean;
  private clusterScaling: ClusterScaling;
  private showNakedPoc: boolean;
  // General 组（CERE-330）
  private colorMode: FootprintColorMode;
  private customColors: CustomColors;
  private maxVolumeFilter: number;
  private minTextWidth: number;
  private numberFormat: NumberFormat;
  // CERE-331 POC 叠加：marker 四态 / bar 级 VA / Session POC·VA（profile 按 range/VA%/窗口键缓存）/ developing POC（按 bars 身份 + tick/聚合键缓存）
  private pocMarker: PocMarker;
  private showValueArea: boolean;
  private sessionValueArea: boolean;
  private sessionValueAreaRange: SessionVaRange;
  private developingPoc: boolean;
  private sessionVaCache: { key: string; vp: VolumeProfile } | null = null;
  private devPocCache: { bars: FootprintBar[]; key: string; data: DevelopingPocPoint[] } | null =
    null;

  // Phase 4.1 绘图：drawings 数据 + draw-mode 状态机（点放锚点/拖手柄/Esc 取消）。
  // drawingStyle 与其余渲染选项同款「实例可覆盖」模式：setOptions/构造函数 option 覆盖，默认透明。
  private drawings: OfcDrawing[] = [];
  private drawingStyle: DrawingStyle = {};
  private drawMode: DrawingTool | null = null;
  private draft: OfcDrawing | null = null; // 进行中的趋势线（首锚点已落、等第二击）
  private draftPreview: OfcDrawingAnchor | null = null; // 悬停预览锚点（仅 trendline）
  private dragHandle: { drawingId: string; anchorIndex: number } | null = null;
  private dragHandlePointerId: number | null = null;
  private onDrawingsChange: ((drawings: OfcDrawing[]) => void) | null = null;
  private onDrawModeChange: ((active: boolean) => void) | null = null;
  /** 键盘 1-4 切换 clusterKind 时通知宿主（宿主据此持久化设置、同步工具栏高亮） */
  private onClusterKindChange: ((kind: ClusterKind) => void) | null = null;
  /** Naked POC 状态缓存：按 bars 身份 + tick/聚合键失效（PRD §2.3 状态机对全部已加载 bars 判定） */
  private npocCache: { bars: FootprintBar[]; key: string; map: Map<number, NPocEntry> } | null =
    null;
  // 子面板（RENDERING-SPEC §5）：开关 + 每块高度（拖分隔手柄可改，双击手柄复位）
  private showDeltaPane: boolean;
  private showCvdPane: boolean;
  // CERE-345 底部统计行：开关 / 勾选行 / 折叠（点标题）；高度走 paneHeights.stats（自然高度 = 行数 × 18 + 20，可拖，双击手柄复位）
  private showStatsPane: boolean;
  private statsRows: StatRowKey[];
  private statsCollapsed = false;
  // CERE-336 两级 tooltip：模式 + Alt 按住态（keydown/keyup 跟踪，松开即回 bar 版式）
  private tooltipMode: TooltipMode;
  private altHeld = false;
  // CERE-332 Side profile：开关 / 锚定 / type / 宽度 %。active 锚点 = 全局 bar 下标（指针在 bar 上时更新、移入 profile 区保持、离开画布回 −1 = 最新）；
  // profile 行按 (bars 身份 + bar.time + type + VA% + tick/聚合) 键缓存；本帧布局留给 drawCrosshair 做行命中 tooltip
  private showProfile: boolean;
  private profileBar: ProfileBar;
  private profileType: ProfileType;
  private profileWidthPct: number;
  private profileAnchorIdx = -1;
  private sideProfileCache: { bars: FootprintBar[]; key: string; profile: SideProfile } | null =
    null;
  private sideProfileFrame: {
    layout: SideProfileLayout;
    profile: SideProfile;
    barIdx: number;
    bar: FootprintBar;
  } | null = null;
  private paneHeights: Record<PaneKind, number>;
  private dragDivider: PaneKind | null = null;
  private dividerStartY = 0;
  private dividerStartH = 0;
  private lastLayout: OfcLayout | null = null;
  /** 已定标的价格窗口（稳定化用）：只有冲破它、或原始跨度缩得太小时才重新定标 */
  private priceWindow: { lo: number; hi: number; tick: number; plotH: number } | null = null;
  /** 上一帧的 LOD 档位，供 lodOf 迟滞判定 */
  private prevLod: FootprintLod | null = null;
  /** 本帧生效的档位合并倍数（footprintPriceGrouping=0 时由格高自动推导） */
  private effGrouping = 1;
  // 信号（signal-markers.md v2 / CERE-337）：总开关 / 阈值 / 六种渲染开关 / Cluster Search 规则；CVD（cvd-indicator.md）缓存
  private showSignals: boolean;
  private signalOptions: Partial<SignalOptions>;
  private signalMarkers: SignalMarkerToggles;
  private clusterSearchRules: ClusterSearchRule[];
  private cvdReliableMin: number;
  // CVD 指标（cvd-indicator.md v2 / CERE-339）：画法 / 源 / 累计重置 / 直方图 / 背离 / reliable 段（实例可覆盖）
  private cvdStyle: CvdStyle;
  private cvdSource: CvdSource;
  private cvdReset: CvdResetMode;
  private cvdShowDeltaHistogram: boolean;
  private cvdShowDivergence: boolean;
  private cvdDivergenceKinds: CvdDivergenceFilter;
  private cvdDivergenceLookback: number;
  private cvdReliableSegments: boolean;
  private cvdCache: { bars: FootprintBar[]; key: string; data: CvdPoint[] } | null = null;
  private cvdCandlesCache: { bars: FootprintBar[]; key: string; data: CvdCandle[] } | null = null;
  private cvdDivCache: { bars: FootprintBar[]; key: string; data: CvdDivergence[] } | null = null;
  // Delta strip（delta-histogram.md §2 / CERE-333）：画法 / 累计线 / 累计重置（实例可覆盖）+ 序列缓存（按 bars 身份 + 键）
  private deltaStripStyle: DeltaStripStyle;
  private showCumulativeLine: boolean;
  private cumulativeReset: CvdResetMode;
  private deltaCumCache: { bars: FootprintBar[]; key: string; data: CvdPoint[] } | null = null;
  private deltaCandlesCache: { bars: FootprintBar[]; data: DeltaCandle[] } | null = null;
  private signalCache: {
    bars: FootprintBar[];
    key: string;
    data: { dots: ImbalanceDot[]; signals: Signal[] };
  } | null = null;
  /** 点击信号面板后把十字光标钉在该 bar（指针再移动即解除） */
  private hoverLock: { barIdx: number; price: number } | null = null;
  // CERE-341 Chart Settings 外观项（一份结构，resolve / apply 在 render/chart-appearance.ts 校验；出厂默认 = 旧画法）
  private appearance: ChartAppearance;

  // 默认主题仅为"宿主尚未接线主题 CSS 变量前"的兜底占位——涨跌色恒由消费方
  // 从 --term-up/--term-down 读取后经 setTheme() 覆盖，这里的字面量绝不会是最终呈现色。
  private theme: EngineTheme = {
    up: "#26a69a",
    down: "#ef5350",
    text: "#9598a1",
    grid: "#2a2e39",
    bg: "#0b0e13",
    accent: "#e0b84c",
    // 足迹格色板 = PRD footprint-panel.md §3.1 / RENDERING-SPEC §2.1 的字面值（宿主可 setTheme 覆盖）
    fpBuy: "#26a69a",
    fpSell: "#ef5350",
    fpNeutral: "#666666",
    fpGrid: "#333333",
    poc: "#ffc107",
    nakedPoc: "#ff9800",
    zeroLine: "#444444",
    fpText: "#f2f2f2",
    paneBg: "#121212",
    paneBorder: "#333333",
    labelText: "#B8BEC8",
    cvdZero: "#555555",
    pocMarker: "#E4B33D",
    sigAbs: "#ef5350",
    sigImbBuy: "#26a69a",
    sigImbSell: "#ef5350",
    // signal-markers.md v2 §2：DIV 金色三角 / EXH 紫色圆环（ABS / IMB 用 footprint 色板买卖色，不走这里）
    sigDivBear: "#E4B33D",
    sigDivBull: "#E4B33D",
    sigExh: "#B388FF",
    sigUa: "#ffc107",
    sigHvn: "#7c4dff",
    // CERE-341：'' = 跟随（crosshair → text alpha 0.55；wick / border → up / down）
    crosshair: "",
    wickUp: "",
    wickDown: "",
    borderUp: "",
    borderDown: "",
  };

  // Renderer Doctrine（issue #10 P0.5 §8）调试遥测：不进 canvas 绘制路径，纯计数/计时。
  private rendererId = `ofc-${Math.random().toString(36).slice(2, 9)}`;
  private objectCount = 0;
  private lastDrawMs = 0;
  private cpuTimeMs = 0;
  private gpuTimeMs: number | null = null;
  private droppedFrames = 0;
  private fpsEstimator = new FpsEstimator();

  private onFootprintGpuTime = (gpuTimeMs: number) => {
    this.gpuTimeMs = gpuTimeMs;
    // Timer results are asynchronous (normally 1–2 submitted frames later). Push them
    // immediately so a non-dirty engine still exposes the latest real GPU duration.
    if (this.attached) {
      this.telemetry.report(
        this.rendererId,
        this.opts.telemetryLabel,
        this.getDebugStats(),
        this.fpsEstimator.fps(),
      );
    }
  };

  constructor(options?: Partial<OfcOptions>, telemetry: TelemetrySink = NOOP_TELEMETRY) {
    this.opts = resolveOptions(options);
    this.telemetry = telemetry;
    this.barW = this.opts.barWidthDefault;
    this.bubbleMinSize = this.opts.bubbleMinSize;
    this.bubblesPerBar = this.opts.bubblesPerBar;
    this.bubbleStyle = this.opts.bubbleStyle;
    this.bubbleShape = this.opts.bubbleShape;
    this.bubbleScale = this.opts.bubbleScale;
    this.bubbleMinNotional = this.opts.bubbleMinNotional;
    this.bubbleMaxNotional = this.opts.bubbleMaxNotional;
    this.bubbleShowLabels = this.opts.bubbleShowLabels;
    this.bubbleWhaleThreshold = this.opts.bubbleWhaleThreshold;
    this.footprintPriceGrouping = this.opts.footprintPriceGrouping;
    this.showImbalance = this.opts.showImbalance;
    this.imbalanceMethod = this.opts.imbalanceMethod;
    this.imbalanceRatio = this.opts.imbalanceRatio;
    this.stackedImbalanceMinCount = this.opts.stackedImbalanceMinCount;
    this.imbalanceMaxAge = this.opts.imbalanceMaxAge;
    this.imbalanceMinVolume = Math.max(0, this.opts.imbalanceMinVolume);
    this.imbalanceMinDifference = Math.max(0, this.opts.imbalanceMinDifference);
    this.imbalanceOnlyStacked = this.opts.imbalanceOnlyStacked;
    this.imbalanceCellHighlights = this.opts.imbalanceCellHighlights;
    this.imbalanceStackBracket = this.opts.imbalanceStackBracket;
    this.imbalanceBuyColor = this.opts.imbalanceBuyColor;
    this.imbalanceSellColor = this.opts.imbalanceSellColor;
    this.imbalanceRetestRay = this.opts.imbalanceRetestRay;
    this.imbalanceKeepFilledRays = this.opts.imbalanceKeepFilledRays;
    this.imbalanceOriginBox = this.opts.imbalanceOriginBox;
    this.imbalanceMaxFilledRays = Math.max(0, Math.round(this.opts.imbalanceMaxFilledRays));
    this.imbalanceRayLineWidth = clampRayLineWidth(this.opts.imbalanceRayLineWidth);
    this.imbalanceRayLineStyle = this.opts.imbalanceRayLineStyle;
    this.showVolumeProfile = this.opts.showVolumeProfile;
    this.volumeProfileWidth = this.opts.volumeProfileWidth;
    this.vrvpType = this.opts.vrvpType;
    this.valueAreaPct = clampValueAreaPct(this.opts.valueAreaPct);
    this.vrvpRange = this.opts.vrvpRange;
    this.vrvpFixedFrom = this.opts.vrvpFixedFrom;
    this.vrvpFixedTo = this.opts.vrvpFixedTo;
    this.showVrvpPocLine = this.opts.showVrvpPocLine;
    this.showVrvpNodes = this.opts.showVrvpNodes;
    this.showVolumeOverlay = this.opts.showVolumeOverlay;
    this.volumeColorMode = this.opts.volumeColorMode;
    this.volumeMaPeriod = clampMaPeriod(this.opts.volumeMaPeriod);
    this.showVolumeMa = this.opts.showVolumeMa;
    this.showClimax = this.opts.showClimax;
    this.volumeMinFilter = Math.max(0, this.opts.volumeMinFilter);
    this.showHeatmap = this.opts.showHeatmap;
    this.heatmapColorScheme = this.opts.heatmapColorScheme;
    this.heatmapIntensityMode = this.opts.heatmapIntensityMode;
    this.heatmapIntensityPercentile = this.opts.heatmapIntensityPercentile;
    this.heatmapRange = this.opts.heatmapRange;
    this.heatmapAlphaMin = this.opts.heatmapAlphaMin;
    this.heatmapAlphaMax = this.opts.heatmapAlphaMax;
    this.heatmapColumnDecay = this.opts.heatmapColumnDecay;
    this.heatmapLabels = this.opts.heatmapLabels;
    this.bigOrderLabelMinNotional = Math.max(0, this.opts.bigOrderLabelMinNotional);
    this.wallsMax = this.opts.wallsMax;
    this.showDepthProfile = this.opts.showDepthProfile;
    this.depthProfileSource = DEPTH_PROFILE_SOURCES.includes(this.opts.depthProfileSource)
      ? this.opts.depthProfileSource
      : "heatmap";
    this.depthProfileBrightness = DEPTH_PROFILE_BRIGHTNESS.includes(
      this.opts.depthProfileBrightness,
    )
      ? this.opts.depthProfileBrightness
      : "normal";
    this.depthProfileLength = clampProfileLength(this.opts.depthProfileLength);
    this.showWallSignals = this.opts.showWallSignals;
    this.wallMinNotional = Math.max(0, this.opts.wallMinNotional);
    this.showHeatmapMagnifier = this.opts.showHeatmapMagnifier;
    this.heatmapDepthUnit =
      typeof this.opts.heatmapDepthUnit === "string" ? this.opts.heatmapDepthUnit : "";
    this.chartType = isChartType(this.opts.chartType) ? this.opts.chartType : "footprint";
    this.tickColumnWidth = clampTickColumnWidth(this.opts.tickColumnWidth);
    this.tickRowHeight = clampTickRowHeight(this.opts.tickRowHeight);
    this.tickPriceGrouping = clampTickGrouping(this.opts.tickPriceGrouping);
    this.clusterKind = this.opts.clusterKind;
    this.clusterScaling = this.opts.clusterScaling;
    this.showNakedPoc = this.opts.showNakedPoc;
    this.pocMarker = this.opts.pocMarker;
    this.showValueArea = this.opts.showValueArea;
    this.sessionValueArea = this.opts.sessionValueArea;
    this.sessionValueAreaRange = this.opts.sessionValueAreaRange;
    this.developingPoc = this.opts.developingPoc;
    this.cellShape = this.opts.cellShape;
    this.footprintColors = this.opts.footprintColors;
    this.colorIntensity = this.opts.colorIntensity;
    this.fontSizeKey = this.opts.fontSizeKey;
    this.volumeUnit = this.opts.volumeUnit;
    this.volumeColoring = this.opts.volumeColoring;
    this.showFooter = this.opts.showFooter;
    this.colorMode = this.opts.colorMode;
    this.customColors = { ...this.opts.customColors };
    this.maxVolumeFilter = Math.max(0, this.opts.maxVolumeFilter);
    this.minTextWidth = Math.max(0, this.opts.minTextWidth);
    this.numberFormat = this.opts.numberFormat;
    this.showDeltaPane = this.opts.showDeltaPane;
    this.showCvdPane = this.opts.showCvdPane;
    this.showStatsPane = this.opts.showStatsPane;
    this.statsRows = normalizeStatRows(this.opts.statsRows);
    this.tooltipMode = this.opts.tooltipMode;
    this.showProfile = this.opts.showProfile;
    this.profileBar = this.opts.profileBar;
    this.profileType = this.opts.profileType;
    this.profileWidthPct = clampProfileWidthPct(this.opts.profileWidthPct);
    this.paneHeights = {
      delta: this.opts.deltaPaneHeight,
      cvd: this.opts.cvdPaneHeight,
      stats: statisticPaneHeight(this.statsRows.length, false),
    };
    this.deltaStripStyle = this.opts.deltaStripStyle;
    this.showCumulativeLine = this.opts.showCumulativeLine;
    this.cumulativeReset = this.opts.cumulativeReset;
    this.showSignals = this.opts.showSignals;
    this.cvdReliableMin = this.opts.cvdReliableMin;
    this.cvdStyle = this.opts.cvdStyle;
    this.cvdSource = this.opts.cvdSource;
    this.cvdReset = this.opts.cvdReset;
    this.cvdShowDeltaHistogram = this.opts.cvdShowDeltaHistogram;
    this.cvdShowDivergence = this.opts.cvdShowDivergence;
    this.cvdDivergenceKinds = this.opts.cvdDivergenceKinds;
    this.cvdDivergenceLookback = this.opts.cvdDivergenceLookback;
    this.cvdReliableSegments = this.opts.cvdReliableSegments;
    this.signalOptions = {
      absExtremeRows: this.opts.absExtremeRows,
      absShare: this.opts.absShare,
      divLookback: this.opts.divLookback,
      exhVolWindow: this.opts.exhVolWindow,
      exhVolRatio: this.opts.exhVolRatio,
      exhWickRatio: this.opts.exhWickRatio,
      hvnWindow: this.opts.hvnWindow,
      hvnRatio: this.opts.hvnRatio,
    };
    this.signalMarkers = mergeSignalMarkers(
      { abs: true, imb: true, div: true, exh: true, ua: true, hvn: true },
      this.opts.signalMarkers,
    );
    this.clusterSearchRules = normalizeClusterSearchRules(this.opts.clusterSearchRules);
    this.effGrouping = Math.max(1, this.opts.footprintPriceGrouping);
    this.drawingStyle = {
      ...(this.opts.drawingColor !== undefined ? { color: this.opts.drawingColor } : {}),
      lineWidth: this.opts.drawingLineWidth,
      markerSize: this.opts.drawingMarkerSize,
    };
    this.appearance = resolveChartAppearance(this.opts);
  }

  attach(canvas: HTMLCanvasElement) {
    if (this.attached) this.detach();
    this.canvas = canvas;
    const raw = canvas.getContext("2d");
    const fallback = raw ? new Canvas2DBackend(raw) : null;
    this.backend = fallback;
    this.attached = true;
    this.gpuTimeMs = null;
    if (
      fallback &&
      this.opts.gpuDrawBackend &&
      typeof navigator !== "undefined" &&
      "gpu" in navigator
    ) {
      const gen = ++this.drawGpuGen;
      void this.tryAttachDrawGpu(canvas, fallback, gen);
    }
    const gpuRenderer = new FootprintInstancedRenderer(this.onFootprintGpuTime);
    this.footprintGpu = gpuRenderer;
    void gpuRenderer.attach().then((enabled) => {
      if (this.footprintGpu !== gpuRenderer || !this.attached) {
        gpuRenderer.detach();
        return;
      }
      if (enabled) this.invalidate();
    });
    // 热力 GPU surface 独立于足迹 GPU：各自 attach、各自回退，互不连坐。
    if (typeof document !== "undefined" && typeof navigator !== "undefined" && "gpu" in navigator) {
      try {
        const heatCanvas = document.createElement("canvas");
        heatCanvas.setAttribute("aria-hidden", "true");
        heatCanvas.style.display = "none";
        this.heatGpuCanvas = heatCanvas;
        const heatRenderer = new VgpuHeatmapRenderer(this.telemetry);
        this.heatGpu = heatRenderer;
        void heatRenderer
          .attach(heatCanvas)
          .then((ready) => {
            if (this.heatGpu !== heatRenderer || !this.attached) {
              heatRenderer.detach();
              return;
            }
            if (!ready) this.heatGpu = null;
          })
          .catch(() => {
            if (this.heatGpu === heatRenderer) this.heatGpu = null;
            heatRenderer.detach();
          });
      } catch {
        this.heatGpu = null;
      }
    }
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("dblclick", this.onReset);
    // Phase 1.5：禁掉浏览器对画布的默认滚动手势，pointer 事件接管缩放/平移
    if (canvas.style) canvas.style.touchAction = "none";
    // Phase 4.1：draw-mode 下 Esc 取消 draft / 退出绘图
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    this.loop();
  }

  detach() {
    if (!this.attached && !this.canvas) return;
    this.attached = false;
    this.releaseDrawGpu();
    const c = this.canvas;
    if (c) {
      c.removeEventListener("wheel", this.onWheel);
      c.removeEventListener("pointermove", this.onPointerMove);
      c.removeEventListener("pointerleave", this.onPointerLeave);
      c.removeEventListener("pointerdown", this.onPointerDown);
      c.removeEventListener("pointercancel", this.onPointerCancel);
      c.removeEventListener("pointerup", this.onPointerUp);
      c.removeEventListener("dblclick", this.onReset);
    }
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.footprintGpu?.detach();
    this.footprintGpu = null;
    this.heatGpu?.detach();
    this.heatGpu = null;
    this.heatGpuCanvas = null;
    this.heatRasterCanvas = null;
    this.heatRasterCtx = null;
    this.canvas = null;
    this.backend = null;
    this.telemetry.clear(this.rendererId);
  }

  /**
   * 当前实际生效的绘制后端。
   * GPU 后端是异步挂上去的，`navigator.gpu` 存在不代表它挂成功了——设备申请失败、
   * 呈现面创建失败都会静默停在 Canvas2D。帧时间基准（CERE-375）必须据此判定某次采集
   * 到底量的是哪条路径，否则两条臂可能量到同一个东西还浑然不觉。
   */
  get renderBackendKind(): "gpu" | "canvas2d" {
    return isGpuBackend(this.backend) ? "gpu" : "canvas2d";
  }

  /**
   * GPU 后端的累计提交与合成次数；Canvas2D 后端下为 null。
   * 合成是一整幅画布的 drawImage 往返，段粒度过细时它就是主要成本——
   * 帧时间基准靠这两个数把「更慢」定位到「每帧合成多少次」。
   */
  /**
   * 几何键的稳定性统计：frames 是采样帧数，changes 是几何键变化的帧数。
   * changes/frames 就是足迹光栅缓存的失效率——接近 1 说明缓存没有意义。
   */
  get geometryStability(): { frames: number; changes: number } {
    return { frames: this.geometryFrames, changes: this.geometryChanges };
  }

  get gpuSubmitCounters(): {
    flushes: number;
    composites: number;
    reasons: Readonly<Record<string, number>>;
  } | null {
    const b = this.backend;
    return isGpuBackend(b)
      ? { flushes: b.flushCount, composites: b.compositeCount, reasons: b.flushReasonCounts }
      : null;
  }

  /** WebGPU/vgpu 可用则把 DrawBackend 换成 GpuBackend；失败保持 Canvas2D。 */
  private async tryAttachDrawGpu(
    canvas: HTMLCanvasElement,
    fallback: Canvas2DBackend,
    gen: number,
  ) {
    const lease = await getSharedGpuDeviceManager().acquire();
    if (!lease) {
      if (process.env.NODE_ENV !== "production")
        console.error("[OrderflowChartEngine] GPU device lease unavailable; staying on Canvas2D");
      return;
    }
    if (
      this.drawGpuGen !== gen ||
      !this.attached ||
      this.canvas !== canvas ||
      this.backend !== fallback
    ) {
      lease.release();
      return;
    }
    const width = Math.max(1, canvas.width || canvas.clientWidth || 1);
    const height = Math.max(1, canvas.height || canvas.clientHeight || 1);
    const gpuBackend = tryCreateGpuBackend(lease.gpu, fallback, [width, height]);
    if (!gpuBackend) {
      lease.release();
      return;
    }
    this.drawGpu = gpuBackend;
    this.drawGpuLease = lease;
    this.backend = gpuBackend;
    this.invalidate();
  }

  private releaseDrawGpu() {
    this.drawGpuGen += 1;
    this.drawGpu?.dispose();
    this.drawGpu = null;
    this.drawGpuLease?.release();
    this.drawGpuLease = null;
  }
  /**
   * Renderer Doctrine（issue #10 P0.5 §8）统一调试接口：resize/setData/appendData/draw/clear/
   * destroy/getDebugStats 中的最后一项——本引擎的 resize 由内部 draw() 按 canvas 尺寸自适应完成，
   * setData/appendData 对应 setBars/pushBookSample/pushPrints，clear/destroy 对应 detach()。
   * 验收要求"给数字不给感觉"：宿主的 debug 面板直接展示这里返回的真实计数，不做美化。
   */
  /** 只读：当前 bar 宽度（px）。宿主状态栏/测试可读，缩放只通过 setOptions/reset/手势改。 */
  get barWidth(): number {
    return this.barW;
  }

  /** 只读：当前鼠标悬停点（画布局部像素）；离开画布后为 null。 */
  get hoverPoint(): { x: number; y: number } | null {
    return this.hover;
  }

  /** 只读：当前平移 offset（距最右端回看的 bar 数）。 */
  get viewOffset(): number {
    return this.offset;
  }

  getDebugStats(): RendererDebugStats {
    return {
      objectCount: this.objectCount,
      lastDrawMs: this.lastDrawMs,
      cpuTimeMs: this.cpuTimeMs,
      gpuTimeMs: this.gpuTimeMs,
      droppedFrames: this.droppedFrames,
      memoryHint: readMemoryHint(),
    };
  }

  /* ---------- 数据面 ---------- */

  setBars(bars: FootprintBar[], tickHint: number) {
    this.bars = bars;
    // tick 推导：数据自证优先，外部 hint/当前值兜底（见 scale.ts#deriveTick 详细注释）。
    this.tick = deriveTick(bars, tickHint, this.tick);
    // 丢弃已滚出窗口的热力列（ring 不支持任意删，做整体压缩：只保留 alive 时间戳的列）。
    // 符号切换时旧符号列若带重叠时间戳会污染新图，必须按 alive 集裁掉（行为对齐旧的 Map 删除）。
    // 只对每 bar 模式做：网格 / snapshot 列（setHeatmap / appendHeatmapColumn / pushDepth / pushBookSnapshot）的时间戳
    // 不是 bar 时间，按 alive 集裁会把它们整段清空（CERE-342：Tick · Heatmap 的列在 setBars 之间必须留住；符号切换走 clearHeatmap）。
    if (!this.heatFixedGrid) this.pruneHeatToAlive(bars);
    // bar 身份已变，聚合视图整体失效
    this.groupingCache.clear();
    this.npocCache = null;
    this.cvdCache = null;
    this.cvdCandlesCache = null;
    this.cvdDivCache = null;
    this.deltaCumCache = null;
    this.deltaCandlesCache = null;
    this.signalCache = null;
    // VRVP profile / Volume MA 缓存整体失效（按需在 draw() 内重建）
    this.vpCache = null;
    this.volMaCache = null;
    this.sessionVaCache = null;
    this.devPocCache = null;
    this.invalidate();
  }

  /**
   * 当前挂单簿采样 → 累积进当前 bar 的热力列（按 bar 平均，均值=各档量/n）。
   * bar 推进时落一列（push 新列）；保留「实时 bar 不满高」不变式——渲染时每个 bar 的
   * 热力价格范围仍被钳制到其 [low, high] ±1.5 tick（见 draw() 热力层）。
   */
  pushBookSample(book: OrderBook, barTime: number) {
    let col = this.heatCol && this.heatTs === barTime ? this.heatCol : null;
    if (!col) {
      // 新 bar 落列（或 feed 从网格/深度模式切回每 bar 模式）
      col = this.heatBuffer.push(barTime, this.last);
      this.heatTs = barTime;
      this.heatCol = col;
      this.heatDepthMode = false;
      this.heatFixedGrid = false;
    }
    col.n += 1;
    const tick = this.tick;
    const key = (price: number) => Math.round(price / tick) * tick;
    for (const [price, qty] of book.bids) addLevel(col, key(price), qty, 0);
    for (const [price, qty] of book.asks) addLevel(col, key(price), 0, qty);
    // colMax 此刻是"原始累加峰值"；除以 n 得到"平均峰值"——与渲染值（lv/n）同量纲，
    // 自适应归一化基准才不会被采样次数放偏（加 scan 重算，不信任 addLevel 的增量值）。
    let peak = 0;
    col.levels.forEach(({ bid, ask }) => {
      const m = bid > ask ? bid : ask;
      if (m > peak) peak = m;
    });
    col.colMax = peak / col.n;
    // CERE-338：最近一次簿快照即 Depth Profile 的 live 源（Orderbook Exchange）；只存引用，draw() 按需转换
    this.liveBook = book;
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /**
   * Depth Profile 实时深度（CERE-338，对齐参考库 setHeatmapProfileLiveDepth 的 API 面，~4Hz）：
   * 扁平数组 [price, size, isAsk, ...] 三元组；显式喂入后优先于 pushBookSample 的簿。空数组 = 清除，回退到簿。
   */
  setHeatmapProfileLiveDepth(flat: ArrayLike<number>) {
    const levels = parseLiveDepth(flat);
    this.liveDepth = levels.length ? levels : null;
    if (this.showDepthProfile && this.depthProfileSource !== "heatmap") this.invalidate();
  }

  /**
   * 批量导入一整张热力网格（对齐参考库 setHeatmap 的 API 面）：清空既有列，按 rows×cols
   * 网格重建。data 为扁平数组，每格两个值 [bid, ask]，共 rows*cols*2 项。网格视为"已平均"
   * （n=1），渲染走固定 60 行网格、按时间右对齐横跨绘图区（heatFixedGrid 模式）。
   */
  setHeatmap(
    data: ArrayLike<number>,
    rows: number,
    cols: number,
    priceMin: number,
    priceMax: number,
    timeStart: number,
    timeEnd: number,
  ) {
    const r = Math.max(1, Math.round(rows));
    const c = Math.max(1, Math.round(cols));
    if (this.heatBuffer.capacity < c) this.heatBuffer.setCapacity(c);
    this.heatBuffer.clear();
    this.heatCol = null;
    this.heatTs = -1;
    this.heatDepthMode = false;
    this.heatFixedGrid = true;
    this.heatGridRows = r;
    const priceStep = r > 1 ? (priceMax - priceMin) / (r - 1) : 0;
    const timeStep = c > 1 ? (timeEnd - timeStart) / (c - 1) : 0;
    for (let ci = 0; ci < c; ci++) {
      const col = this.heatBuffer.push(timeStart + ci * timeStep, this.last);
      col.n = 1;
      for (let ri = 0; ri < r; ri++) {
        const o = (ci * r + ri) * 2;
        const bid = data[o];
        const ask = data[o + 1];
        if (bid > 0 || ask > 0) addLevel(col, priceMin + ri * priceStep, bid, ask);
      }
    }
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /**
   * 追加一列热力列（历史/网格增量入口）：levels 为 [price, bid, ask] 三元组列表。
   * time 缺省取当前时间（秒，与 bar.time 同量纲）。进入 heatFixedGrid 模式。
   */
  appendHeatmapColumn(
    levels: readonly (readonly [price: number, bid: number, ask: number])[],
    time?: number,
  ) {
    const ts = typeof time === "number" ? time : Date.now() / 1000;
    const col = this.heatBuffer.push(ts, this.last);
    col.n = 1;
    const tick = this.tick;
    for (const [price, bid, ask] of levels) {
      if (bid <= 0 && ask <= 0) continue;
      addLevel(col, Math.round(price / tick) * tick, bid, ask);
    }
    this.heatCol = null;
    this.heatTs = -1;
    this.heatDepthMode = false;
    this.heatFixedGrid = true;
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /**
   * 深度增量更新（~4Hz 档）：[price, size, isAsk]。连续更新写入同一个"当前深度列"（Bookmap
   * 语义：最右列 = 实时深度快照）；size=0 表示该价位撤单移除。与 pushBookSample 互斥——
   * 一旦走 pushDepth，热力进入网格/深度模式，每次调用把当前列当作绝对深度重写。
   */
  pushDepth(updates: readonly DepthUpdate[]) {
    let col = this.heatCol && this.heatDepthMode ? this.heatCol : null;
    if (!col) {
      col = this.heatBuffer.push(Date.now() / 1000, this.last);
      this.heatTs = -1;
      this.heatCol = col;
      this.heatDepthMode = true;
      this.heatFixedGrid = true;
      col.n = 1;
    }
    const tick = this.tick;
    for (const [price, size, isAsk] of updates) {
      const p = Math.round(price / tick) * tick;
      if (size <= 0) {
        const lv = col.levels.get(p);
        if (lv) {
          col.levels.delete(p);
          col.pool.push(lv); // 回收到对象池，避免撤单反复建 HeatLevel
        }
        continue;
      }
      addLevel(col, p, isAsk ? 0 : size, isAsk ? size : 0);
    }
    // 重算峰值（绝对深度，n=1）
    let peak = 0;
    col.levels.forEach(({ bid, ask }) => {
      const m = bid > ask ? bid : ask;
      if (m > peak) peak = m;
    });
    col.colMax = peak;
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /**
   * 订单簿 snapshot 落一列（CERE-342 Tick · Heatmap 的数据入口）：与 pushBookSample 的"按 bar 累积均值"不同，
   * 每次调用都新开一列（tick-by-tick，一 snapshot 一列），列时间 = time（秒，缺省当前时间）。进入网格 / snapshot 模式
   * （heatFixedGrid）：footprint 模式下这些列按时间右对齐横跨绘图区；tickHeatmap 模式下每列 tickColumnWidth 宽。
   * 之后再调 pushBookSample 会切回每 bar 模式（snapshot 列因时间戳不是 bar 时间而在下一次 setBars 被裁掉）。
   */
  pushBookSnapshot(book: OrderBook, time?: number) {
    const ts = typeof time === "number" && Number.isFinite(time) ? time : Date.now() / 1000;
    const col = this.heatBuffer.push(ts, this.last);
    col.n = 1;
    const tick = this.tick;
    const key = (price: number) => Math.round(price / tick) * tick;
    for (const [price, qty] of book.bids) if (qty > 0) addLevel(col, key(price), qty, 0);
    for (const [price, qty] of book.asks) if (qty > 0) addLevel(col, key(price), 0, qty);
    this.heatCol = null;
    this.heatTs = -1;
    this.heatDepthMode = false;
    this.heatFixedGrid = true;
    this.liveBook = book;
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /** 清空全部热图列（符号切换 / 数据源切换时由宿主调用；bar / 成交 / 墙不受影响） */
  clearHeatmap() {
    if (this.heatBuffer.size === 0 && !this.heatCol) return;
    this.heatBuffer.clear();
    this.heatCol = null;
    this.heatTs = -1;
    this.heatDepthMode = false;
    this.heatDataVersion += 1;
    this.invalidate();
  }

  /** 挂单墙：全量替换本帧/本窗口要强调的墙。渲染时按 size 取前 wallsMax 个。 */
  pushWalls(walls: readonly Wall[]) {
    this.walls = walls.slice(0, this.wallsMax);
    this.invalidate();
  }

  /** ring 压缩：裁掉不在 alive 时间戳集合里的热力列（保持列的相对顺序）。 */
  private pruneHeatToAlive(bars: FootprintBar[]) {
    if (this.heatBuffer.size === 0) return;
    const alive = new Set<number>();
    for (const b of bars) alive.add(b.time);
    let stale = false;
    for (let i = 0; i < this.heatBuffer.size; i++) {
      const col = this.heatBuffer.at(i);
      if (col && !alive.has(col.ts)) {
        stale = true;
        break;
      }
    }
    if (!stale) return;
    const next = new HeatmapRingBuffer(this.heatBuffer.capacity);
    this.heatBuffer.forEach((col) => {
      if (!alive.has(col.ts)) return;
      const moved = next.push(col.ts, col.lastPrice);
      moved.levels = col.levels;
      moved.pool = col.pool;
      moved.n = col.n;
      moved.colMax = col.colMax;
    });
    this.heatBuffer = next;
    this.heatDataVersion += 1;
  }

  pushPrints(prints: PrintInput[], barTime: number) {
    const printsCap = this.opts.maxTickBubbles - 30; // 保留的近期大单数上限（长时间运行后滚掉旧气泡）；90 = token(120) 的既有历史值，此处保留原有更保守的上限，未改变运行时行为
    for (const p of prints) {
      if (p.size < this.bubbleMinSize) continue;
      this.prints.push({ barTime, price: p.price, size: p.size, side: p.side });
    }
    if (this.prints.length > printsCap) this.prints.splice(0, this.prints.length - printsCap);
    this.invalidate();
  }

  setLast(price: number) {
    this.last = price;
    this.invalidate();
  }

  setVwap(v: number) {
    this.vwap = v;
    this.invalidate();
  }

  /** issue #8：大单气泡阈值 / 每 bar 气泡上限的实例覆盖入口——只传变化的字段即可，未传字段保持现值不变 */
  setOptions(opts: Partial<EngineOptions>) {
    if (typeof opts.bubbleMinSize === "number") this.bubbleMinSize = opts.bubbleMinSize;
    if (typeof opts.bubblesPerBar === "number") this.bubblesPerBar = opts.bubblesPerBar;
    // CERE-346 Large Trades：非法枚举忽略；倍率钳到 [0.25, 4]；阈值 < 0 视为 0（自动）
    if (opts.bubbleStyle !== undefined && LARGE_TRADE_STYLES.includes(opts.bubbleStyle))
      this.bubbleStyle = opts.bubbleStyle;
    if (opts.bubbleShape !== undefined && LARGE_TRADE_SHAPES.includes(opts.bubbleShape))
      this.bubbleShape = opts.bubbleShape;
    if (typeof opts.bubbleScale === "number" && Number.isFinite(opts.bubbleScale)) {
      this.bubbleScale = Math.min(4, Math.max(0.25, opts.bubbleScale));
    }
    if (typeof opts.bubbleMinNotional === "number" && Number.isFinite(opts.bubbleMinNotional)) {
      this.bubbleMinNotional = Math.max(0, opts.bubbleMinNotional);
    }
    if (typeof opts.bubbleMaxNotional === "number" && Number.isFinite(opts.bubbleMaxNotional)) {
      this.bubbleMaxNotional = Math.max(0, opts.bubbleMaxNotional);
    }
    if (typeof opts.bubbleShowLabels === "boolean") this.bubbleShowLabels = opts.bubbleShowLabels;
    if (
      typeof opts.bubbleWhaleThreshold === "number" &&
      Number.isFinite(opts.bubbleWhaleThreshold)
    ) {
      this.bubbleWhaleThreshold = Math.max(0, opts.bubbleWhaleThreshold);
    }
    if (typeof opts.footprintPriceGrouping === "number") {
      // 0 = 自动（按格高推导，见 draw()）；≥1 手动倍数
      const next = Math.max(0, Math.round(opts.footprintPriceGrouping));
      if (next !== this.footprintPriceGrouping) {
        this.footprintPriceGrouping = next;
        if (next >= 1) this.effGrouping = next;
        this.groupingCache.clear();
      }
    }
    if (typeof opts.showDeltaPane === "boolean") this.showDeltaPane = opts.showDeltaPane;
    if (typeof opts.showCvdPane === "boolean") this.showCvdPane = opts.showCvdPane;
    // CERE-333 Delta strip：非法枚举忽略
    if (opts.deltaStripStyle !== undefined && DELTA_STRIP_STYLES.includes(opts.deltaStripStyle))
      this.deltaStripStyle = opts.deltaStripStyle;
    if (typeof opts.showCumulativeLine === "boolean")
      this.showCumulativeLine = opts.showCumulativeLine;
    if (
      opts.cumulativeReset === "never" ||
      opts.cumulativeReset === "session" ||
      opts.cumulativeReset === "daily"
    ) {
      this.cumulativeReset = opts.cumulativeReset;
    }
    // CERE-345 底部统计行：未知键忽略；行集合变了才动（并把面板高度复位到新的自然高度）
    if (typeof opts.showStatsPane === "boolean") this.showStatsPane = opts.showStatsPane;
    // CERE-336：非法枚举忽略
    if (opts.tooltipMode !== undefined && TOOLTIP_MODES.includes(opts.tooltipMode))
      this.tooltipMode = opts.tooltipMode;
    // CERE-332 Side profile：非法枚举忽略；宽度 % 钳到 6–20（缓存键含 type/VA%，参数改变自然失效）
    if (typeof opts.showProfile === "boolean") this.showProfile = opts.showProfile;
    if (opts.profileBar !== undefined && PROFILE_BARS.includes(opts.profileBar))
      this.profileBar = opts.profileBar;
    if (opts.profileType !== undefined && PROFILE_TYPES.includes(opts.profileType))
      this.profileType = opts.profileType;
    if (typeof opts.profileWidthPct === "number" && Number.isFinite(opts.profileWidthPct))
      this.profileWidthPct = clampProfileWidthPct(opts.profileWidthPct);
    if (Array.isArray(opts.statsRows)) {
      const rows = normalizeStatRows(opts.statsRows);
      if (rows.join("|") !== this.statsRows.join("|")) {
        this.statsRows = rows;
        this.paneHeights.stats = statisticPaneHeight(rows.length, false);
      }
    }
    if (typeof opts.showSignals === "boolean") this.showSignals = opts.showSignals;
    if (typeof opts.cvdReliableMin === "number")
      this.cvdReliableMin = Math.max(1, Math.round(opts.cvdReliableMin));
    if (opts.cvdStyle === "line" || opts.cvdStyle === "candles" || opts.cvdStyle === "bars")
      this.cvdStyle = opts.cvdStyle;
    if (opts.cvdSource === "futures" || opts.cvdSource === "spot" || opts.cvdSource === "both")
      this.cvdSource = opts.cvdSource;
    if (opts.cvdReset === "never" || opts.cvdReset === "session" || opts.cvdReset === "daily")
      this.cvdReset = opts.cvdReset;
    if (typeof opts.cvdShowDeltaHistogram === "boolean")
      this.cvdShowDeltaHistogram = opts.cvdShowDeltaHistogram;
    if (typeof opts.cvdShowDivergence === "boolean")
      this.cvdShowDivergence = opts.cvdShowDivergence;
    if (
      opts.cvdDivergenceKinds === "regular" ||
      opts.cvdDivergenceKinds === "hidden" ||
      opts.cvdDivergenceKinds === "both"
    ) {
      this.cvdDivergenceKinds = opts.cvdDivergenceKinds;
    }
    if (typeof opts.cvdDivergenceLookback === "number")
      this.cvdDivergenceLookback = Math.max(2, Math.round(opts.cvdDivergenceLookback));
    if (typeof opts.cvdReliableSegments === "boolean")
      this.cvdReliableSegments = opts.cvdReliableSegments;
    if (opts.signalOptions && typeof opts.signalOptions === "object") {
      this.signalOptions = { ...this.signalOptions, ...opts.signalOptions };
    }
    // CERE-337：六种渲染开关只收布尔；Cluster Search 规则逐条校验（color #rrggbb / style 枚举 / 至少一个条件），最多 5 条
    if (opts.signalMarkers && typeof opts.signalMarkers === "object")
      this.signalMarkers = mergeSignalMarkers(this.signalMarkers, opts.signalMarkers);
    if (opts.clusterSearchRules !== undefined)
      this.clusterSearchRules = normalizeClusterSearchRules(opts.clusterSearchRules);
    if (typeof opts.showImbalance === "boolean") this.showImbalance = opts.showImbalance;
    if (opts.imbalanceMethod === "diagonal" || opts.imbalanceMethod === "horizontal") {
      this.imbalanceMethod = opts.imbalanceMethod;
    }
    if (typeof opts.imbalanceRatio === "number")
      this.imbalanceRatio = Math.max(1, opts.imbalanceRatio);
    if (typeof opts.stackedImbalanceMinCount === "number") {
      this.stackedImbalanceMinCount = Math.max(1, Math.round(opts.stackedImbalanceMinCount));
    }
    if (typeof opts.imbalanceMaxAge === "number" && !Number.isNaN(opts.imbalanceMaxAge)) {
      this.imbalanceMaxAge = Math.max(0, Math.round(opts.imbalanceMaxAge));
    }
    // CERE-344：过滤阈值 < 0 视为 0（关）；颜色只接受字符串（'' = 跟随色板）
    if (typeof opts.imbalanceMinVolume === "number" && Number.isFinite(opts.imbalanceMinVolume)) {
      this.imbalanceMinVolume = Math.max(0, opts.imbalanceMinVolume);
    }
    if (
      typeof opts.imbalanceMinDifference === "number" &&
      Number.isFinite(opts.imbalanceMinDifference)
    ) {
      this.imbalanceMinDifference = Math.max(0, opts.imbalanceMinDifference);
    }
    if (typeof opts.imbalanceOnlyStacked === "boolean")
      this.imbalanceOnlyStacked = opts.imbalanceOnlyStacked;
    if (typeof opts.imbalanceCellHighlights === "boolean")
      this.imbalanceCellHighlights = opts.imbalanceCellHighlights;
    if (typeof opts.imbalanceStackBracket === "boolean")
      this.imbalanceStackBracket = opts.imbalanceStackBracket;
    if (typeof opts.imbalanceBuyColor === "string") this.imbalanceBuyColor = opts.imbalanceBuyColor;
    if (typeof opts.imbalanceSellColor === "string")
      this.imbalanceSellColor = opts.imbalanceSellColor;
    // CERE-335 Retest Ray：上限 < 0 视为 0；线宽钳到 1–3；非法线型忽略
    if (typeof opts.imbalanceRetestRay === "boolean")
      this.imbalanceRetestRay = opts.imbalanceRetestRay;
    if (typeof opts.imbalanceKeepFilledRays === "boolean")
      this.imbalanceKeepFilledRays = opts.imbalanceKeepFilledRays;
    if (typeof opts.imbalanceOriginBox === "boolean")
      this.imbalanceOriginBox = opts.imbalanceOriginBox;
    if (
      typeof opts.imbalanceMaxFilledRays === "number" &&
      Number.isFinite(opts.imbalanceMaxFilledRays)
    ) {
      this.imbalanceMaxFilledRays = Math.max(0, Math.round(opts.imbalanceMaxFilledRays));
    }
    if (
      typeof opts.imbalanceRayLineWidth === "number" &&
      Number.isFinite(opts.imbalanceRayLineWidth)
    ) {
      this.imbalanceRayLineWidth = clampRayLineWidth(opts.imbalanceRayLineWidth);
    }
    if (
      opts.imbalanceRayLineStyle !== undefined &&
      RAY_LINE_STYLES.includes(opts.imbalanceRayLineStyle)
    ) {
      this.imbalanceRayLineStyle = opts.imbalanceRayLineStyle;
    }
    if (typeof opts.showVolumeProfile === "boolean")
      this.showVolumeProfile = opts.showVolumeProfile;
    if (typeof opts.volumeProfileWidth === "number") {
      this.volumeProfileWidth = Math.max(20, Math.round(opts.volumeProfileWidth));
    }
    // VRVP（CERE-347）：profile 参数改变 → 缓存键自然失效（键含 type/VA%/range/fixed 窗口），此处只校验取值
    if (
      opts.vrvpType === "volume" ||
      opts.vrvpType === "delta" ||
      opts.vrvpType === "bidAsk" ||
      opts.vrvpType === "trades"
    ) {
      this.vrvpType = opts.vrvpType;
    }
    if (typeof opts.valueAreaPct === "number")
      this.valueAreaPct = clampValueAreaPct(opts.valueAreaPct);
    if (opts.vrvpRange === "visible" || opts.vrvpRange === "session" || opts.vrvpRange === "fixed")
      this.vrvpRange = opts.vrvpRange;
    if (typeof opts.vrvpFixedFrom === "number" && Number.isFinite(opts.vrvpFixedFrom))
      this.vrvpFixedFrom = opts.vrvpFixedFrom;
    if (typeof opts.vrvpFixedTo === "number" && Number.isFinite(opts.vrvpFixedTo))
      this.vrvpFixedTo = opts.vrvpFixedTo;
    if (typeof opts.showVrvpPocLine === "boolean") this.showVrvpPocLine = opts.showVrvpPocLine;
    if (typeof opts.showVrvpNodes === "boolean") this.showVrvpNodes = opts.showVrvpNodes;
    // Volume 叠加（CERE-347）
    if (typeof opts.showVolumeOverlay === "boolean")
      this.showVolumeOverlay = opts.showVolumeOverlay;
    if (
      opts.volumeColorMode === "classic" ||
      opts.volumeColorMode === "pressure" ||
      opts.volumeColorMode === "delta"
    ) {
      this.volumeColorMode = opts.volumeColorMode;
    }
    if (typeof opts.volumeMaPeriod === "number")
      this.volumeMaPeriod = clampMaPeriod(opts.volumeMaPeriod);
    if (typeof opts.showVolumeMa === "boolean") this.showVolumeMa = opts.showVolumeMa;
    if (typeof opts.showClimax === "boolean") this.showClimax = opts.showClimax;
    if (typeof opts.volumeMinFilter === "number" && Number.isFinite(opts.volumeMinFilter))
      this.volumeMinFilter = Math.max(0, opts.volumeMinFilter);
    if (typeof opts.showHeatmap === "boolean") this.showHeatmap = opts.showHeatmap;
    const scheme = normalizeHeatScheme(opts.heatmapColorScheme);
    if (scheme) this.heatmapColorScheme = scheme;
    if (opts.heatmapIntensityMode === "adaptive" || opts.heatmapIntensityMode === "max") {
      this.heatmapIntensityMode = opts.heatmapIntensityMode;
    }
    if (typeof opts.heatmapIntensityPercentile === "number") {
      this.heatmapIntensityPercentile = Math.min(1, Math.max(0.5, opts.heatmapIntensityPercentile));
    }
    if (opts.heatmapRange === "auto") {
      this.heatmapRange = "auto";
    } else if (opts.heatmapRange && typeof opts.heatmapRange === "object") {
      const { min, max } = opts.heatmapRange;
      // 非法区间（NaN / max ≤ min）忽略，保留现值
      if (Number.isFinite(min) && Number.isFinite(max) && max > min)
        this.heatmapRange = { min: Math.max(0, min), max };
    }
    if (typeof opts.heatmapLabels === "boolean") this.heatmapLabels = opts.heatmapLabels;
    if (
      typeof opts.bigOrderLabelMinNotional === "number" &&
      Number.isFinite(opts.bigOrderLabelMinNotional)
    ) {
      this.bigOrderLabelMinNotional = Math.max(0, opts.bigOrderLabelMinNotional);
    }
    if (typeof opts.heatmapAlphaMin === "number") {
      this.heatmapAlphaMin = Math.min(1, Math.max(0, opts.heatmapAlphaMin));
    }
    if (typeof opts.heatmapAlphaMax === "number") {
      this.heatmapAlphaMax = Math.min(1, Math.max(0, opts.heatmapAlphaMax));
    }
    if (typeof opts.heatmapColumnDecay === "number") {
      this.heatmapColumnDecay = Math.min(1, Math.max(0, opts.heatmapColumnDecay));
    }
    if (typeof opts.wallsMax === "number") {
      this.wallsMax = Math.max(0, Math.round(opts.wallsMax));
      if (this.walls.length > this.wallsMax) this.walls = this.walls.slice(0, this.wallsMax);
    }
    // CERE-338：非法枚举 / 非有限数忽略，保留现值
    if (typeof opts.showDepthProfile === "boolean") this.showDepthProfile = opts.showDepthProfile;
    if (
      opts.depthProfileSource !== undefined &&
      DEPTH_PROFILE_SOURCES.includes(opts.depthProfileSource)
    )
      this.depthProfileSource = opts.depthProfileSource;
    if (
      opts.depthProfileBrightness !== undefined &&
      DEPTH_PROFILE_BRIGHTNESS.includes(opts.depthProfileBrightness)
    ) {
      this.depthProfileBrightness = opts.depthProfileBrightness;
    }
    if (typeof opts.depthProfileLength === "number" && Number.isFinite(opts.depthProfileLength))
      this.depthProfileLength = clampProfileLength(opts.depthProfileLength);
    if (typeof opts.showWallSignals === "boolean") this.showWallSignals = opts.showWallSignals;
    if (typeof opts.wallMinNotional === "number" && Number.isFinite(opts.wallMinNotional))
      this.wallMinNotional = Math.max(0, opts.wallMinNotional);
    if (typeof opts.showHeatmapMagnifier === "boolean")
      this.showHeatmapMagnifier = opts.showHeatmapMagnifier;
    if (typeof opts.heatmapDepthUnit === "string") this.heatmapDepthUnit = opts.heatmapDepthUnit;
    if (typeof opts.drawingLineWidth === "number") {
      this.drawingStyle = { ...this.drawingStyle, lineWidth: opts.drawingLineWidth };
    }
    if (typeof opts.drawingMarkerSize === "number") {
      this.drawingStyle = { ...this.drawingStyle, markerSize: opts.drawingMarkerSize };
    }
    if (opts.drawingColor !== undefined) {
      this.drawingStyle = { ...this.drawingStyle, color: opts.drawingColor };
    }
    // CERE-342 主图类型 / Tick · Heatmap 参数：非法枚举忽略；列宽钳 2–12；行高 ≤ 0 = 自动、否则 2–40；聚合 < 1 = 自动
    if (opts.chartType !== undefined && isChartType(opts.chartType))
      this.chartType = opts.chartType;
    if (typeof opts.tickColumnWidth === "number")
      this.tickColumnWidth = clampTickColumnWidth(opts.tickColumnWidth);
    if (typeof opts.tickRowHeight === "number")
      this.tickRowHeight = clampTickRowHeight(opts.tickRowHeight);
    if (typeof opts.tickPriceGrouping === "number")
      this.tickPriceGrouping = clampTickGrouping(opts.tickPriceGrouping);
    if (opts.clusterKind && CLUSTER_KIND_ORDER.includes(opts.clusterKind))
      this.clusterKind = opts.clusterKind;
    if (opts.cellShape === "basic" || opts.cellShape === "advanced")
      this.cellShape = opts.cellShape;
    if (opts.footprintColors && opts.footprintColors in FOOTPRINT_PALETTES)
      this.footprintColors = opts.footprintColors;
    if (typeof opts.colorIntensity === "number")
      this.colorIntensity = Math.min(150, Math.max(50, opts.colorIntensity));
    if (opts.fontSizeKey && opts.fontSizeKey in FOOTPRINT_FONT_PX)
      this.fontSizeKey = opts.fontSizeKey;
    if (opts.volumeUnit === "usd" || opts.volumeUnit === "coin") this.volumeUnit = opts.volumeUnit;
    if (opts.volumeColoring === "mono" || opts.volumeColoring === "deltaTinted")
      this.volumeColoring = opts.volumeColoring;
    if (typeof opts.showFooter === "boolean") this.showFooter = opts.showFooter;
    if (
      opts.clusterScaling === "visibleRange" ||
      opts.clusterScaling === "datapoint" ||
      typeof opts.clusterScaling === "object"
    ) {
      this.clusterScaling = opts.clusterScaling;
    }
    if (typeof opts.showNakedPoc === "boolean") {
      this.showNakedPoc = opts.showNakedPoc;
    }
    // General 组（CERE-330）：非法枚举忽略；customColors 只接受 #rrggbb；阈值 < 0 / 非有限值视为 0（= 关）
    if (opts.colorMode !== undefined && FOOTPRINT_COLOR_MODES.includes(opts.colorMode))
      this.colorMode = opts.colorMode;
    if (
      opts.customColors &&
      isHexColor(opts.customColors.up) &&
      isHexColor(opts.customColors.down)
    ) {
      this.customColors = { up: opts.customColors.up, down: opts.customColors.down };
    }
    if (typeof opts.maxVolumeFilter === "number")
      this.maxVolumeFilter = Number.isFinite(opts.maxVolumeFilter)
        ? Math.max(0, opts.maxVolumeFilter)
        : 0;
    if (typeof opts.minTextWidth === "number")
      this.minTextWidth = Number.isFinite(opts.minTextWidth) ? Math.max(0, opts.minTextWidth) : 0;
    if (opts.numberFormat !== undefined && NUMBER_FORMATS.includes(opts.numberFormat))
      this.numberFormat = opts.numberFormat;
    // CERE-331 POC 叠加：非法枚举忽略；Session VA / developing POC 的缓存键含范围/tick，改值后自然失效
    if (opts.pocMarker !== undefined && POC_MARKERS.includes(opts.pocMarker))
      this.pocMarker = opts.pocMarker;
    if (typeof opts.showValueArea === "boolean") this.showValueArea = opts.showValueArea;
    if (typeof opts.sessionValueArea === "boolean") this.sessionValueArea = opts.sessionValueArea;
    if (opts.sessionValueAreaRange === "visible" || opts.sessionValueAreaRange === "session")
      this.sessionValueAreaRange = opts.sessionValueAreaRange;
    if (typeof opts.developingPoc === "boolean") this.developingPoc = opts.developingPoc;
    // CERE-341 Chart Settings 外观项：一次合并（非法值忽略 / 数值钳区间 / 嵌套对象逐字段），见 render/chart-appearance.ts
    this.appearance = applyChartAppearance(this.appearance, opts);
    this.invalidate();
  }

  setTheme(t: Partial<EngineTheme>) {
    this.theme = { ...this.theme, ...t };
    this.invalidate();
  }

  /** Large Trades 图层参数（CERE-346）：bubbleMinSize 同时充当渲染期手数阈值 minLots（ATAS 双阈值之"手数"） */
  private largeTradeOpts(): LargeTradesOpts {
    return {
      style: this.bubbleStyle,
      shape: this.bubbleShape,
      bubbleScale: this.bubbleScale,
      minNotional: this.bubbleMinNotional,
      maxNotional: this.bubbleMaxNotional,
      minLots: this.bubbleMinSize,
      showLabels: this.bubbleShowLabels,
      whaleThreshold: this.bubbleWhaleThreshold,
      bubblesPerBar: this.bubblesPerBar,
    };
  }

  /* ---------- Phase 4.1 绘图 API ---------- */

  /** 进入 draw-mode：后续指针点按放置锚点、拖手柄、Esc 取消；draw-mode 压制 pan/zoom。 */
  startDrawing(tool: DrawingTool, style?: DrawingStyle) {
    this.drawMode = tool;
    this.draft = null;
    this.draftPreview = null;
    if (style) this.drawingStyle = { ...this.drawingStyle, ...style };
    this.onDrawModeChange?.(true);
    this.invalidate();
  }

  /** 退出 draw-mode 并丢弃未完成的 draft。 */
  cancelDrawing() {
    this.drawMode = null;
    this.draft = null;
    this.draftPreview = null;
    this.dragHandle = null;
    this.dragHandlePointerId = null;
    this.onDrawModeChange?.(false);
    this.invalidate();
  }

  /** 当前是否处于 draw-mode（宿主工具栏可据此切换按钮高亮）。 */
  get drawingActive(): boolean {
    return this.drawMode !== null;
  }

  /** 全量替换 drawings（导入/恢复）：深拷贝，避免宿主后续 mutate 污染引擎内部数组。 */
  setDrawings(drawings: readonly OfcDrawing[]) {
    this.drawings = drawings.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }));
    this.invalidate();
  }

  /** 导出深拷贝，供宿主序列化/持久化。 */
  exportDrawings(): OfcDrawing[] {
    return this.drawings.map((d) => ({ ...d, anchors: d.anchors.map((a) => ({ ...a })) }));
  }

  /** 导入（与 setDrawings 同义，命名对齐参考库 importDrawings 的 API 面）。 */
  importDrawings(drawings: readonly OfcDrawing[]) {
    this.setDrawings(drawings);
  }

  /** 清空全部 drawings（含未完成 draft）。 */
  clearDrawings() {
    this.drawings = [];
    this.draft = null;
    this.draftPreview = null;
    this.invalidate();
  }

  /** 覆盖绘图样式（颜色/线宽/标记尺寸）；只传变化的字段。 */
  setDrawingStyle(style: DrawingStyle) {
    this.drawingStyle = { ...this.drawingStyle, ...style };
    this.invalidate();
  }

  /** 注册绘图变更回调：用户画线/拖手柄/清除时通知宿主（用于持久化）。传 null 解绑。 */
  setOnDrawingsChange(listener: ((drawings: OfcDrawing[]) => void) | null) {
    this.onDrawingsChange = listener;
  }

  /** 注册 draw-mode 开关回调（Esc 退出时同步宿主工具栏高亮）。传 null 解绑。 */
  setOnDrawModeChange(listener: ((active: boolean) => void) | null) {
    this.onDrawModeChange = listener;
  }

  /** clusterKind 变更回调（键盘 1-4 快捷键触发；setOptions 传入的变更不回调，避免宿主回环） */
  setOnClusterKindChange(listener: ((kind: ClusterKind) => void) | null) {
    this.onClusterKindChange = listener;
  }

  /** 当前 Footprint 聚类模式 */
  get clusterMode(): ClusterKind {
    return this.clusterKind;
  }

  /** 当前主图类型（CERE-342）：candle / footprint / tickHeatmap */
  get chartMode(): ChartType {
    return this.chartType;
  }

  /** Footprint 色板（PRD v2 §5）：inherit = 跟随主题蜡烛色；reversed = Default 买卖互换；
   *  colorMode = custom（CERE-330）时买 / 卖色换成 customColors（与 layout footer 取色共用 resolveFootprintPalette） */
  private footprintPalette(): { sell: string; buy: string; neutral: string } {
    const t = this.theme;
    const base =
      this.footprintColors === "inherit"
        ? { sell: t.down, buy: t.up, neutral: FOOTPRINT_PALETTES.mono.neutral }
        : FOOTPRINT_PALETTES[this.footprintColors];
    return resolveFootprintPalette(base, this.colorMode, this.customColors);
  }

  /** 当前 bars 的 Naked POC 状态（PRD §2.3：POC 价格未被后续任意 bar 的 [low, high] 覆盖即 naked）。
   *  对全部已加载 bars 判定（不只可见窗口——否则向左平移时状态会随窗口漂移），最后一根 bar 天然 naked。
   *  O(n²) 最坏（全 naked），n≤500 时 <1ms；缓存按 bars 身份 + tick/grouping 键失效。 */
  private npocStatusMap(): Map<number, NPocEntry> {
    const key = `${this.tick}|${this.effGrouping}`;
    if (this.npocCache && this.npocCache.bars === this.bars && this.npocCache.key === key)
      return this.npocCache.map;
    const bars = this.bars;
    const map = new Map<number, NPocEntry>();
    for (let i = 0; i < bars.length; i++) {
      const view = this.footprintViewOf(bars[i]);
      if (!view.pocPrice) continue;
      let entry: NPocEntry = { status: "naked" };
      for (let j = i + 1; j < bars.length; j++) {
        const nb = bars[j];
        if (nb.low <= view.pocPrice && nb.high >= view.pocPrice) {
          entry = { status: "filled", filledAt: nb.time };
          break;
        }
      }
      map.set(bars[i].time, entry);
    }
    this.npocCache = { bars, key, map };
    return map;
  }

  /** 堆叠失衡区间 + 回测状态（CERE-335 Retest Ray）：对全部已加载 bars 判定（同 npocStatusMap，不随窗口漂移）；
   *  缓存按 bars 身份 + dots 身份失效（dots 本身已按 bars / tick / 聚合 / 检测参数键缓存，见 signalsOf） */
  private imbalanceZonesOf(dots: readonly ImbalanceDot[]): ImbalanceZone[] {
    const c = this.imbZoneCache;
    if (c && c.bars === this.bars && c.dots === dots) return c.zones;
    const zones = computeImbalanceZones(this.bars, dots, {
      tick: this.tick,
      step: this.tick * Math.max(1, this.effGrouping),
    });
    this.imbZoneCache = { bars: this.bars, dots, zones };
    return zones;
  }

  /** 取某根 bar 的足迹视图：grouping=1 直接返回原始 levels（零拷贝），>1 走聚合缓存。 */
  private footprintViewOf(b: FootprintBar): FootprintView {
    const key = `${this.tick}|${this.effGrouping}`;
    if (key !== this.groupingKey) {
      this.groupingCache.clear();
      this.groupingKey = key;
    }
    let view = this.groupingCache.get(b.time);
    if (!view) {
      view = groupFootprintLevels(b, this.tick, this.effGrouping);
      this.groupingCache.set(b.time, view);
      // 有界兜底：极端场景下可见窗口更换频繁时防止缓存无限增长
      if (this.groupingCache.size > 600) this.groupingCache.clear();
    }
    return view;
  }

  /* ---------- 交互 ---------- */

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    // Phase 4.1：draw-mode 压制 zoom（绘图过程中滚动不缩放视图，避免锚点漂移）
    if (this.drawMode) return;
    // 缩放律取 docs/ux/INTERACTION_MOTION_BASELINE.md A1（引用 lightweight-charts 5.2.1，
    // Apache-2.0）：newBarSpacing = barSpacing + scale * (barSpacing / 10)，一格标准滚轮
    // scale = ±1 即 ×1.1 / ×0.9。目标页 CDP 实测逐格比值与之一致。原实现的 1.18 / 0.85
    // 无出处且不可逆（放大一格再缩回不回到原值），已弃用。
    const adj =
      e.deltaMode === WHEEL_DELTA_MODE_PAGE
        ? WHEEL_PAGE_ADJUSTMENT
        : e.deltaMode === WHEEL_DELTA_MODE_LINE
          ? WHEEL_LINE_ADJUSTMENT
          : 1;
    const normalized = -(adj * e.deltaY) / 100;
    const scale = Math.sign(normalized) * Math.min(1, Math.abs(normalized));
    if (scale === 0) return;
    const prevW = this.barW;
    const nextW = Math.max(
      this.opts.barWidthMin,
      Math.min(this.opts.barWidthMax, prevW + scale * (prevW / ZOOM_DIVISOR)),
    );
    if (nextW === prevW) return;
    this.barW = nextW;
    // 光标锚点：光标下的 bar 索引在缩放前后保持不动。等价于 lightweight-charts 在
    // rightBarStaysOnScroll:false 时对 rightOffset 做的回正。offset 的单位是「距最右端的 bar 数」，
    // 光标距绘图区右缘 d 像素处的索引 = (len - offset) - d / barW，令其守恒解出：
    //   offset' = offset + d * (1 / prevW - 1 / nextW)
    const L = this.lastLayout;
    if (L && this.canvas) {
      const plotRight = L.plotW - this.sideProfilePx(L.plotW);
      const rect = this.canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(plotRight, e.clientX - rect.left));
      const d = plotRight - x;
      this.offset = clampPan(
        Math.round(this.offset + d * (1 / prevW - 1 / nextW)),
        this.bars.length,
      );
    }
    this.invalidate();
  };

  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    const rect = this.canvas!.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    // Phase 4.1：draw-mode 下指针只负责画（点放锚点/拖手柄），不做平移/捏合
    if (this.drawMode) {
      this.handleDrawModePointerDown(p, e);
      return;
    }
    // CERE-345：点统计面板标题 → 折叠 / 展开（不平移）
    if (this.pointers.size === 0 && this.statsTitleAt(p)) {
      this.statsCollapsed = !this.statsCollapsed;
      this.invalidate();
      return;
    }
    // 子面板分隔手柄：命中即进入拖高模式（不平移）
    const div = this.dividerAt(p.y);
    if (div && this.pointers.size === 0) {
      this.dragDivider = div.kind;
      this.dividerStartY = p.y;
      this.dividerStartH = this.paneHeights[div.kind];
      this.tryCapture(e);
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      // 单指（含鼠标）：进入拖拽平移
      this.dragPointerId = e.pointerId;
      this.dragX = p.x;
      this.dragOffset = this.offset;
    } else if (this.pointers.size === 2) {
      this.beginPinch();
    }
    this.tryCapture(e);
  };

  /** 第二根指落下：记录捏合起始距离/barWidth/中点（平移锚点），取消单指拖拽 */
  private beginPinch() {
    const pts = [...this.pointers.values()];
    const d = pointerDistance(pts[0], pts[1]);
    if (d === null) return;
    this.pinchActive = true;
    this.pinchStartDist = d;
    this.pinchStartBarW = this.barW;
    this.pinchStartMidX = pointerMidpoint(pts[0], pts[1])!.x;
    this.pinchStartOffset = this.offset;
    this.dragX = null;
    this.dragPointerId = null;
  }

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.canvas!.getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    this.hoverLock = null;
    if (this.dragDivider) {
      const L = this.lastLayout;
      const maxH = L ? Math.max(PANE_MIN_H, L.axisTop * PANE_MAX_RATIO) : 400;
      this.paneHeights[this.dragDivider] = Math.min(
        maxH,
        Math.max(PANE_MIN_H, Math.round(this.dividerStartH - (p.y - this.dividerStartY))),
      );
      if (this.dragDivider === "stats") this.statsCollapsed = false; // CERE-345：拖折叠中的统计面板手柄 = 展开
      this.invalidate();
      return;
    }
    if (this.canvas?.style)
      this.canvas.style.cursor = this.dividerAt(p.y)
        ? "row-resize"
        : this.statsTitleAt(p)
          ? "pointer"
          : "";
    this.pointers.set(e.pointerId, p);

    // Phase 4.1：拖拽已放置图形的锚点手柄（实时更新 time/price，pointerup 时统一通知宿主）
    if (this.dragHandle) {
      const v = this.currentView();
      if (v) {
        const time = v.timeAtPx(p.x);
        const price = v.priceAtPx(p.y);
        if (time !== null && price !== null) {
          const target = this.drawings.find((d) => d.id === this.dragHandle!.drawingId);
          const anchor = target?.anchors[this.dragHandle.anchorIndex];
          if (anchor) {
            anchor.time = time;
            anchor.price = price;
          }
        }
      }
      this.invalidate();
      return;
    }

    // Phase 4.1：draw-mode 压制平移；trendline 首锚点落定后悬停预览第二点
    if (this.drawMode) {
      if (e.pointerType === "mouse") this.hover = { x: p.x, y: p.y };
      const v = this.currentView();
      if (v && this.draft && this.draft.type === "trendline") {
        const time = v.timeAtPx(p.x);
        const price = v.priceAtPx(p.y);
        this.draftPreview = time !== null && price !== null ? { time, price } : null;
      }
      this.invalidate();
      return;
    }

    if (this.pinchActive && this.pointers.size >= 2) {
      // 双指：距离 → barWidth 缩放；中点位移 → 平移
      const pts = [...this.pointers.values()];
      const d = pointerDistance(pts[0], pts[1]);
      if (d !== null) {
        this.barW = Math.max(
          this.opts.barWidthMin,
          Math.min(
            this.opts.barWidthMax,
            this.pinchStartBarW * pinchFactor(this.pinchStartDist, d),
          ),
        );
      }
      const mid = pointerMidpoint(pts[0], pts[1]);
      if (mid) {
        const dBars = pixelDeltaToBars(mid.x - this.pinchStartMidX, this.barW);
        this.offset = clampPan(this.pinchStartOffset + dBars, this.bars.length);
      }
    } else if (this.dragPointerId === e.pointerId && this.dragX !== null) {
      // 单指拖拽（鼠标/单指触控共用）：沿用迁移前的整数 bar 换算与钳位铁律
      const dBars = Math.round((p.x - this.dragX) / this.barW);
      this.offset = clampPan(this.dragOffset + dBars, this.bars.length);
    }
    if (e.pointerType === "mouse") this.hover = { x: p.x, y: p.y };
    this.invalidate();
  };

  private onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") {
      this.hover = null;
      this.invalidate();
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.dragDivider = null;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchActive = false;
    if (e.pointerId === this.dragPointerId) {
      this.dragPointerId = null;
      this.dragX = null;
    }
    if (e.pointerId === this.dragHandlePointerId) {
      this.dragHandle = null;
      this.dragHandlePointerId = null;
      this.notifyDrawingsChange(); // 手柄拖拽提交：此刻通知宿主持久化
    }
    if (e.pointerType !== "mouse") this.hover = null;
    this.invalidate();
  };

  private onPointerCancel = (e: PointerEvent) => {
    this.dragDivider = null;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchActive = false;
    if (e.pointerId === this.dragPointerId) {
      this.dragPointerId = null;
      this.dragX = null;
    }
    if (e.pointerId === this.dragHandlePointerId) {
      this.dragHandle = null;
      this.dragHandlePointerId = null;
      this.notifyDrawingsChange();
    }
    this.hover = null;
    this.invalidate();
  };

  /** pointer capture：拖拽/捏合移出画布仍收得到 move/up；不可用则静默忽略，退回 window up */
  private tryCapture(e: PointerEvent) {
    const c = this.canvas;
    if (c && typeof c.setPointerCapture === "function") {
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        // 某些浏览器对已结束的 pointer 抛 InvalidStateError，忽略即可
      }
    }
  }

  private onReset = (e?: MouseEvent) => {
    if (this.drawMode) return; // Phase 4.1：draw-mode 下双击不复位视图
    // 双击分隔手柄：复位子面板高度（RENDERING-SPEC §5），不动视图
    if (e && this.canvas) {
      const rect = this.canvas.getBoundingClientRect();
      if (this.dividerAt(e.clientY - rect.top)) {
        this.paneHeights = {
          delta: this.opts.deltaPaneHeight,
          cvd: this.opts.cvdPaneHeight,
          stats: statisticPaneHeight(this.statsRows.length, false),
        };
        this.invalidate();
        return;
      }
    }
    this.barW = this.opts.barWidthDefault; // 迁移前字面量 22 即 token 出厂默认值,此处行为不变
    this.offset = 0;
    this.invalidate();
  };

  /** y 是否落在某个子面板分隔手柄上（±3px 容差） */
  private dividerAt(yPx: number): OfcPane | null {
    const L = this.lastLayout;
    if (!L) return null;
    for (const p of L.panes) {
      if (yPx >= p.dividerTop - 3 && yPx <= p.dividerTop + PANE_DIVIDER_H + 3) return p;
    }
    return null;
  }

  /** CERE-345：指针是否落在统计面板标题条上（面板顶 STAT_TITLE_H 高、绘图区宽内），点击即折叠/展开 */
  private statsTitleAt(p: { x: number; y: number }): OfcPane | null {
    const L = this.lastLayout;
    if (!L || p.x < 0 || p.x >= L.plotW) return null;
    const pane = L.panes.find((q) => q.kind === "stats");
    return pane && p.y >= pane.top && p.y < pane.top + STAT_TITLE_H ? pane : null;
  }

  /** 统计面板是否折叠（点标题切换；宿主/测试可读） */
  get statsPaneCollapsed(): boolean {
    return this.statsCollapsed;
  }

  /** 折叠 / 展开统计面板（与点标题等价） */
  setStatsPaneCollapsed(collapsed: boolean) {
    this.statsCollapsed = collapsed;
    this.invalidate();
  }

  /** 可见窗口 [startIdx, startIdx + count) 的逐 bar 统计（Session Δ 从序列头按 UTC 日累计；POC 取当前聚合视图） */
  private statColumns(startIdx: number, count: number) {
    return computeStatColumns(this.bars, startIdx, count, {
      volumeUnit: this.volumeUnit,
      pocPriceOf: (b) => this.footprintViewOf(b).pocPrice,
    });
  }

  /** 把某根 bar 滚到可见窗口中央并把十字光标钉在其 price 上（宿主信号列表点击用） */
  jumpToBar(barIdx: number, price: number) {
    const L = this.lastLayout;
    const visCount = L ? Math.max(1, Math.ceil(L.plotW / this.barW)) : 20;
    const endIdx = Math.min(this.bars.length, barIdx + Math.ceil(visCount / 2));
    this.offset = clampPan(this.bars.length - endIdx, this.bars.length);
    this.hoverLock = { barIdx, price };
    this.invalidate();
  }

  /** 当前子面板高度（像素），供宿主持久化/测试 */
  get paneLayout(): Record<PaneKind, number> {
    return { ...this.paneHeights };
  }

  private invalidate() {
    this.dirty = true;
  }

  private loop = () => {
    if (!this.attached || !this.canvas || !this.backend) {
      this.raf = 0;
      return;
    }
    this.fpsEstimator.sample();
    if (this.dirty) {
      this.dirty = false;
      const start = performance.now();
      this.draw();
      this.cpuTimeMs = performance.now() - start;
      this.lastDrawMs = this.cpuTimeMs;
      // 一帧预算 ~16.7ms（60fps）；超预算计为一次掉帧，供 DebugPanel 展示累计值
      if (this.lastDrawMs > 16.7) this.droppedFrames += 1;
      this.telemetry.report(
        this.rendererId,
        this.opts.telemetryLabel,
        this.getDebugStats(),
        this.fpsEstimator.fps(),
      );
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  /* ---------- 布局（RENDERING-SPEC §5：主图 flex:1 + Delta / CVD 子面板 + 4px 分隔手柄 + 底部时间轴；Volume 是主图叠加层） ---------- */

  /** 主图/子面板/轴的像素布局（render/panes.ts#layoutPanes）；子面板开关与高度来自实例状态 */
  private layoutOf(w: number, h: number): OfcLayout {
    const enabled: Array<{ kind: PaneKind; height: number }> = [];
    // CERE-345 统计行紧贴主图之下（ATAS Cluster Statistic 位置；列与 bar 同 x），折叠只留标题高
    if (this.showStatsPane)
      enabled.push({
        kind: "stats",
        height: this.statsCollapsed ? STAT_TITLE_H : this.paneHeights.stats,
      });
    if (this.showDeltaPane) enabled.push({ kind: "delta", height: this.paneHeights.delta });
    if (this.showCvdPane) enabled.push({ kind: "cvd", height: this.paneHeights.cvd });
    return layoutPanes(w, h, this.opts.axisWidth, this.opts.axisHeight, enabled);
  }

  /** VRVP profile（CERE-347）：按 range/type/VA%/窗口 键缓存；setBars 整体失效 */
  private volumeProfileFor(startIdx: number, endIdx: number): VolumeProfile {
    const win =
      this.vrvpRange === "visible"
        ? `${startIdx}:${endIdx}`
        : this.vrvpRange === "fixed"
          ? `${this.vrvpFixedFrom}:${this.vrvpFixedTo}`
          : "";
    const key = `${this.tick}|${this.vrvpRange}|${this.vrvpType}|${this.valueAreaPct}|${win}`;
    if (this.vpCache && this.vpCache.key === key) return this.vpCache.vp;
    const bars = selectProfileBars(this.bars, this.vrvpRange, {
      startIdx,
      endIdx,
      fixedFrom: this.vrvpFixedFrom,
      fixedTo: this.vrvpFixedTo,
    });
    const vp = buildVolumeProfile(bars, this.tick, {
      type: this.vrvpType,
      valueAreaPct: this.valueAreaPct,
    });
    this.vpCache = { key, vp };
    return vp;
  }

  /** Side profile 占用的右缘像素宽（CERE-332）：关时 0；开时 round(绘图区宽 × profileWidthPct%)。
   *  Tick · Heatmap 模式（CERE-342）不画 side profile（足迹派生件），绘图区不缩。 */
  private sideProfilePx(plotW: number): number {
    return this.showProfile && this.chartType !== "tickHeatmap"
      ? sideProfileWidth(plotW, this.profileWidthPct)
      : 0;
  }

  /** 锚定 bar 的单 bar profile（CERE-332）：与 chip 同一聚合视图；按 bars 身份 + bar.time/type/VA%/tick/聚合 键缓存 */
  private sideProfileOf(bar: FootprintBar): SideProfile {
    const key = `${bar.time}|${this.profileType}|${this.valueAreaPct}|${this.tick}|${this.effGrouping}`;
    const c = this.sideProfileCache;
    if (c && c.bars === this.bars && c.key === key) return c.profile;
    const view = this.footprintViewOf(bar);
    const profile = buildSideProfile(view.levels, view.pocPrice, {
      type: this.profileType,
      valueAreaPct: this.valueAreaPct,
    });
    this.sideProfileCache = { bars: this.bars, key, profile };
    return profile;
  }

  /**
   * Side profile 图层（CERE-332）：选锚定 bar → profile → 布局 → 画；返回本帧布局供 drawCrosshair 做行命中。
   * latest = 全部已加载 bars 的最后一根（平移看历史时仍读当前 bar）；active = 十字光标所在 bar（jumpToBar 钉住的优先），
   * 指针移入 profile 区 / 子面板时保持上一锚点，离开画布回最新。
   */
  private drawSideProfileLayer(
    ctx: DrawBackend,
    v: NonNullable<ReturnType<OrderflowChartEngine["computeMainView"]>>,
    axisX: number,
    hoverIdx: number,
  ): { layout: SideProfileLayout; profile: SideProfile; barIdx: number; bar: FootprintBar } | null {
    const { vis, startIdx, plotW, plotH, cellTop, cellH } = v;
    let barIdx = this.bars.length - 1;
    if (this.profileBar === "active") {
      if (this.hoverLock) this.profileAnchorIdx = this.hoverLock.barIdx;
      else if (this.hover && this.hover.x < plotW && hoverIdx >= 0 && hoverIdx < vis.length)
        this.profileAnchorIdx = startIdx + hoverIdx;
      else if (!this.hover) this.profileAnchorIdx = -1;
      if (this.profileAnchorIdx >= 0 && this.profileAnchorIdx < this.bars.length)
        barIdx = this.profileAnchorIdx;
    }
    const bar = this.bars[barIdx];
    if (!bar) return null;
    const profile = this.sideProfileOf(bar);
    const pal = this.footprintPalette();
    const t = this.theme;
    const layout = layoutSideProfile(
      profile,
      { x0: plotW, x1: axisX, plotH, cellTop, cellH },
      { buy: pal.buy, sell: pal.sell, neutral: pal.neutral, accent: t.accent, text: t.text },
    );
    drawSideProfile(ctx, layout, t);
    return { layout, profile, barIdx, bar };
  }

  /** Volume 叠加的 MA 序列（CERE-347）：全部已加载 bars 的 totalVolume 滑动平均，按 bars 身份 + 周期缓存 */
  private volumeMaSeries(): Float64Array {
    const c = this.volMaCache;
    if (c && c.bars === this.bars && c.period === this.volumeMaPeriod) return c.ma;
    const ma = volumeMa(
      this.bars.map((b) => b.totalVolume),
      this.volumeMaPeriod,
    );
    this.volMaCache = { bars: this.bars, period: this.volumeMaPeriod, ma };
    return ma;
  }

  /** 当前 bars 的 CVD 序列（PRD cvd-indicator.md），按 bars 身份 + reliableMin + 累计重置模式缓存 */
  private cvdSeries(): CvdPoint[] {
    const key = `${this.cvdReliableMin}|${this.cvdReset}`;
    if (this.cvdCache && this.cvdCache.bars === this.bars && this.cvdCache.key === key)
      return this.cvdCache.data;
    const data = computeCvd(this.bars, { reliableMin: this.cvdReliableMin, reset: this.cvdReset });
    this.cvdCache = { bars: this.bars, key, data };
    return data;
  }

  /** candles 画法所需的累计 delta OHLC（ATAS delta candles），只在 cvdStyle=candles 时计算；同 cvdSeries 缓存规则 */
  private cvdCandlesSeries(): CvdCandle[] | null {
    if (this.cvdStyle !== "candles") return null;
    const key = `${this.cvdReset}`;
    if (
      this.cvdCandlesCache &&
      this.cvdCandlesCache.bars === this.bars &&
      this.cvdCandlesCache.key === key
    )
      return this.cvdCandlesCache.data;
    const data = computeCvdCandles(this.bars, { reset: this.cvdReset });
    this.cvdCandlesCache = { bars: this.bars, key, data };
    return data;
  }

  /** Delta strip 累计线（CERE-333）：computeCvd 按 cumulativeReset 分段，只在 showCumulativeLine 时计算；按 bars 身份 + reset 键缓存 */
  private deltaCumSeries(): CvdPoint[] | null {
    if (!this.showCumulativeLine) return null;
    const key = this.cumulativeReset;
    if (
      this.deltaCumCache &&
      this.deltaCumCache.bars === this.bars &&
      this.deltaCumCache.key === key
    )
      return this.deltaCumCache.data;
    const data = computeCvd(this.bars, { reset: this.cumulativeReset });
    this.deltaCumCache = { bars: this.bars, key, data };
    return data;
  }

  /** Delta strip 蜡烛（ATAS delta candles，每根从 0 起），只在 deltaStripStyle=candles 时计算；按 bars 身份缓存 */
  private deltaCandlesSeries(): DeltaCandle[] | null {
    if (this.deltaStripStyle !== "candles") return null;
    if (this.deltaCandlesCache && this.deltaCandlesCache.bars === this.bars)
      return this.deltaCandlesCache.data;
    const data = deltaStripCandles(this.bars);
    this.deltaCandlesCache = { bars: this.bars, data };
    return data;
  }

  /** 四种 CVD 背离（cvd-indicator.md §2），只在 cvdShowDivergence 时计算；按 bars 身份 + 大类 + lookback + CVD 键缓存 */
  private cvdDivergencesOf(cvd: CvdPoint[]): CvdDivergence[] {
    if (!this.cvdShowDivergence) return [];
    const key = `${this.cvdDivergenceKinds}|${this.cvdDivergenceLookback}|${this.cvdReliableMin}|${this.cvdReset}`;
    if (this.cvdDivCache && this.cvdDivCache.bars === this.bars && this.cvdDivCache.key === key)
      return this.cvdDivCache.data;
    const data = detectCvdDivergences(this.bars, cvd, {
      lookback: this.cvdDivergenceLookback,
      kinds: cvdDivergenceClasses(this.cvdDivergenceKinds),
    });
    this.cvdDivCache = { bars: this.bars, key, data };
    return data;
  }

  /** 全部 bars 的失衡圆点 + 6 种信号（PRD signal-markers.md v2）+ Cluster Search 命中（kind = 'CS'），按 bars 身份 + tick/聚合/阈值/规则缓存。
   *  聚合视图 > 1 时用聚合后的档位判定（与画面上的行一致）。Cluster Search 独立于 showSignals 总开关。 */
  private signalsOf(cvd: CvdPoint[]): { dots: ImbalanceDot[]; signals: Signal[] } {
    const key = [
      this.tick,
      this.effGrouping,
      this.imbalanceMethod,
      this.imbalanceRatio,
      this.stackedImbalanceMinCount,
      this.imbalanceMinVolume,
      this.imbalanceMinDifference,
      this.showSignals ? 1 : 0,
      JSON.stringify(this.signalOptions),
      JSON.stringify(this.clusterSearchRules),
    ].join("|");
    if (this.signalCache && this.signalCache.bars === this.bars && this.signalCache.key === key)
      return this.signalCache.data;
    const bars = this.bars;
    const gbars: FootprintBar[] =
      this.effGrouping > 1
        ? bars.map((b) => {
            const v = this.footprintViewOf(b);
            return { ...b, levels: v.levels, pocPrice: v.pocPrice, pocVolume: v.pocVolume };
          })
        : bars;
    const dots = computeImbalanceDots(gbars, {
      method: this.imbalanceMethod,
      ratio: this.imbalanceRatio,
      stackedMinCount: this.stackedImbalanceMinCount,
      maxAge: Math.max(this.imbalanceMaxAge, bars.length),
      volumeFilter: this.imbalanceMinVolume,
      minimumDifference: this.imbalanceMinDifference,
    });
    const signals = [
      ...(this.showSignals
        ? computeSignals(
            gbars,
            cvd,
            dots,
            this.tick * Math.max(1, this.effGrouping),
            this.signalOptions,
          )
        : []),
      ...clusterSearchSignals(gbars, this.clusterSearchRules),
    ];
    signals.sort((a, b) => a.barIdx - b.barIdx);
    const data = { dots, signals };
    this.signalCache = { bars, key, data };
    return data;
  }

  /**
   * 价格窗口稳定化。旧行为是每帧按「可见 bar 高低 + 现价 + 4% padding」重算 lo/hi，
   * 于是进行中 bar 的 high 每 tick 抬高一点，整条价格轴与全部行的 y 就逐帧微移 ——
   * 真机实测默认工作区里价格轴标签位置约每秒变一次，标签条数在 8～18 之间来回摆。
   *
   * 现在：新范围仍落在已定标窗口内、且原始跨度没缩到窗口跨度的 priceWindowKeepRatio 以下时，
   * 沿用旧窗口（像素完全不动）。冲破窗口时只把被顶破的那一侧推出去 25%，另一侧保持不动，
   * 避免趋势行情里「顶破 → 按 4% 重算 → 立刻又顶破」的反复整窗跳档。
   * 跨度骤缩 / 换 tick / 换容器高度才整窗重新定标。
   *
   * commit=false 供命中测试路径复用，保证鼠标命中与画面用的是同一个窗口。
   */
  private stablePriceWindow(
    lo: number,
    hi: number,
    plotH: number,
    commit: boolean,
  ): { lo: number; hi: number } {
    const keep = this.priceWindow;
    const keepRatio = this.opts.priceWindowKeepRatio;
    const span = hi - lo;
    // plotH 用 ±1px 容差而非精确相等：容器高度在滚动条出现/消失的临界点会 1px 震荡，
    // 精确比对会让稳定化在那里整体失效（参见 a7c968d「stop idle canvas size oscillation」）。
    const sameFrame =
      keep !== null &&
      keepRatio > 0 &&
      keep.tick === this.tick &&
      Math.abs(keep.plotH - plotH) <= 1;
    if (sameFrame && keep !== null) {
      const keepSpan = keep.hi - keep.lo;
      if (lo >= keep.lo && hi <= keep.hi && span >= keepSpan * keepRatio) {
        return { lo: keep.lo, hi: keep.hi };
      }
      // 只顶破一侧时软跟随：推出去 1/4 个窗口跨度，另一侧原地不动
      const grow = keepSpan * 0.25;
      const nlo = lo < keep.lo ? lo - grow : keep.lo;
      const nhi = hi > keep.hi ? hi + grow : keep.hi;
      // 门槛比的是**扩张前**的窗口跨度。拿扩张后的比会自相矛盾：原始跨度约为窗口的 1/1.08（4% pad 双边），
      // 一扩 25% 就必然跌破 0.7 门槛，于是每次顶破都退化成整窗重定标 —— 实测就是这样，
      // 价格轴位置每秒仍变 1.2 次，比不做稳定化还多。
      if (span >= keepSpan * keepRatio) {
        if (commit)
          this.priceWindow = { lo: nlo, hi: nhi, tick: this.tick, plotH: Math.round(plotH) };
        return { lo: nlo, hi: nhi };
      }
    }
    // 首次定标 / 整窗重新定标：算式与稳定化之前逐字相同，首帧几何不变
    const pad = span * 0.04 || this.tick * 4;
    const next = { lo: lo - pad, hi: hi + pad };
    if (commit) this.priceWindow = { ...next, tick: this.tick, plotH: Math.round(plotH) };
    return next;
  }

  /** 每帧的主图像素视图：可见窗口、价格范围、聚合倍数、y/x 映射 */
  private computeMainView(
    L: OfcLayout,
  ):
    | (MainView & {
        startIdx: number;
        grouping: number;
        cellH: number;
        cellTop: (p: number) => number;
        snap: (p: number) => number;
      })
    | null {
    // CERE-332：side profile 开时绘图区右缘缩到 L.plotW − profile 宽（bar 右对齐到这里；价格轴仍在 L.plotW）
    const plotW = L.plotW - this.sideProfilePx(L.plotW);
    const plotH = L.mainH;
    const bars = this.bars;
    // 可见窗口（右对齐 + 平移偏移）
    const visCount = Math.min(bars.length, Math.ceil(plotW / this.barW));
    const endIdx = bars.length - this.offset;
    const startIdx = Math.max(0, endIdx - visCount);
    const vis = bars.slice(startIdx, endIdx);

    // 价格范围：只取可见 bar 的真实高低（+现价），留 4% padding。
    // 热力列刻意不参与定标——挂单簿深度覆盖 mid±30 档，远大于 bar 实际波幅，
    // 若纳入会把 y 轴撑到全簿范围，令进行中 bar 的热力列成为贯穿全图的满高巨柱。
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of vis) {
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low;
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high;
    }
    if (Number.isFinite(this.last) && this.last > 0) {
      lo = Math.min(lo, this.last);
      hi = Math.max(hi, this.last);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    const win = this.stablePriceWindow(lo, hi, plotH, true);
    lo = win.lo;
    hi = win.hi;
    const yOf = (l: number, h2: number) => (price: number) =>
      plotH - ((price - l) / (h2 - l)) * plotH;
    const rawCellH0 = Math.max(1, Math.abs(yOf(lo, hi)(lo) - yOf(lo, hi)(lo + this.tick)));
    // 自动档位合并（PRD §2.4 Tick Size 的自动档）：footprintPriceGrouping=0 时选最小合并倍数，
    // 保证数字放得下；手动值 ≥1 原样使用。
    //
    // 目标格高不能写死 12：进 labels 档要 rowPx = cellH − 1 ≥ fontPx + 2，已在 blocks 档时还要再多跨
    // lodHysteresisPx，默认字号 11 下门槛是 19，而 12 连首帧门槛 13 都够不到。
    // 另外 :hi/:lo 在**选完 grouping 之后**还会各扩半格/整格，所以求解时必须把这一截补偿回去，
    // 否则实际 cellH 永远比目标矮 plotH/(plotH+target) 那一截：
    //   记 X = grouping × rawCellH0，扩张后 cellH = X·plotH/(plotH + X)
    //   要 cellH ≥ T，解得 X ≥ T·plotH/(plotH − T)
    const autoFontPx = FOOTPRINT_FONT_PX[this.fontSizeKey];
    const targetCellPx = Math.max(
      this.opts.footprintMinCellPx,
      autoFontPx + 3 + this.opts.lodHysteresisPx,
    );
    const autoGrouping =
      plotH > targetCellPx
        ? Math.ceil((targetCellPx * plotH) / ((plotH - targetCellPx) * rawCellH0))
        : Math.ceil(targetCellPx / rawCellH0); // 画布比一个格子还矮：退回旧口径，此时怎么合并都放不下数字
    const grouping =
      this.footprintPriceGrouping >= 1 ? this.footprintPriceGrouping : Math.max(1, autoGrouping);
    this.effGrouping = grouping;
    // 聚合桶按 floor 对齐：最高档的格顶可比原始 high 高出 (grouping − 0.5) tick，价格范围要把这一截也留出来，
    // 否则最上一行格子被画布顶边切掉
    hi += (grouping - 0.5) * this.tick;
    lo -= 0.5 * this.tick;
    const y = yOf(lo, hi);
    const rawCellH = Math.max(1, Math.abs(y(lo) - y(lo + this.tick)));
    const cellH = rawCellH * grouping;
    // 几何键：足迹光栅缓存能否复用上一帧的判据。
    // 只要窗口、画幅、bar 宽、价格区间、聚合倍数都没变，已完成 bar 的 chip 几何就一模一样。
    // 统计它每帧变不变，是决定「值不值得做增量重绘」的前置数据——键每帧都变的话缓存是负收益。
    const geometryKey = `${startIdx}|${vis.length}|${plotW}|${plotH}|${this.barW}|${lo}|${hi}|${grouping}`;
    this.geometryFrames += 1;
    if (geometryKey !== this.lastGeometryKey) {
      this.lastGeometryKey = geometryKey;
      this.geometryChanges += 1;
    }
    const xAt = (i: number) => plotW - (vis.length - i) * this.barW;
    /** 档位价（聚合桶最低 tick 价）→ 单元格顶边 y；grouping=1 时即 y(p) − cellH/2 */
    const cellTop = (p: number) => y(p + (grouping - 0.5) * this.tick);
    /** 原始价 → 所在聚合桶的桶价（grouping=1 恒等） */
    const snap = (p: number) =>
      grouping > 1 ? Math.floor(Math.round(p / this.tick) / grouping) * grouping * this.tick : p;
    return {
      t: this.theme,
      vis,
      lo,
      hi,
      plotW,
      plotH,
      barW: this.barW,
      tick: this.tick,
      rawCellH,
      y,
      xAt,
      startIdx,
      grouping,
      cellH,
      cellTop,
      snap,
    };
  }

  private draw() {
    const canvas = this.canvas!;
    const ctx = this.backend!;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w < 40 || h < 40) return;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    if (isGpuBackend(ctx)) ctx.resize(canvas.width, canvas.height);
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = this.theme;
      const ap = this.appearance;
      // 先 clearRect 再铺底色：宿主主题的 --term-chart-bg 可能是 transparent（fillRect 透明色是 no-op），
      // 不清屏的话上一帧（例如 fixture lane 切到实时源之前画的几十根 bar）会永久残留在画布上。
      // CERE-341：底色可为 from → to 纵向渐变（RENDERING-SPEC §1 "背景（纯色/渐变）"），轴列仍铺纯色 bg
      ctx.clearRect(0, 0, w, h);
      drawChartBackground(ctx, w, h, t.bg, ap.bgGradient);
      // objectCount：粗略计数本帧将绘制的主要对象数（bar + 保留气泡），
      // 供 DebugPanel 展示"是否累积泄漏"的真实数字（不是 bars.length 的估算，是实际画的量级）。
      this.objectCount = this.bars.length + this.prints.length;

      const L = this.layoutOf(w, h);
      this.lastLayout = L;
      /* 0.5) 画布水印（CERE-341，RENDERING-SPEC §2 `SYMBOL · TF` opacity 6%）：主图中心、最底层，无数据时也画 */
      drawWatermark(ctx, L.plotW, L.mainH, ap.watermark, t.text);
      // CERE-342：Tick · Heatmap 只要有 snapshot 列就能画（无 bar 的纯 tick 源也成图）
      const tickMode = this.chartType === "tickHeatmap";
      if (!this.bars.length && !(tickMode && this.heatBuffer.size > 0)) {
        ctx.fillStyle = t.text;
        ctx.font = "12px ui-monospace, monospace";
        ctx.fillText(this.opts.emptyText, 12, 24);
        return;
      }
      if (L.plotW < 40 || L.mainH < 40) return;
      const v = this.computeMainView(L);
      if (!v) return;
      const { vis, lo, hi, plotW, plotH, xAt, startIdx } = v;
      /* CERE-342 Tick · Heatmap：本帧行网格（现价居中、可见列深度范围自适应）→ 主图视图换成 tick 视图，价格轴 / 现价线 /
         绘图层 / 十字光标共用；bar 视图 v 只留给子面板（指标随 bar 走，切换保留）。无中心价 → 本帧只画轴与子面板 */
      const tg = tickMode ? this.computeTickGrid(plotW, plotH) : null;
      this.tickGrid = tg;
      const tv: MainView | null = tg
        ? {
            t,
            vis,
            lo: tg.lo,
            hi: tg.hi,
            plotW,
            plotH,
            barW: this.barW,
            tick: this.tick,
            rawCellH: tg.rowH / tg.grouping,
            y: tg.y,
            xAt,
          }
        : null;
      const mv: MainView = tv ?? v;
      /** 轴锚定视图（CERE-332）：side profile 开时绘图区右缘 v.plotW ≠ 价格轴左缘 L.plotW；轴列 / 现价 pill / 子面板刻度用这一份（关时同一对象） */
      const va: MainView = mv.plotW === L.plotW ? mv : { ...mv, plotW: L.plotW };

      const cvd = this.cvdSeries();
      const { dots, signals } = this.signalsOf(cvd);
      const hoverIdx =
        this.hover && this.hover.x < plotW
          ? Math.floor(vis.length - (plotW - this.hover.x) / this.barW)
          : -1;
      const visSignals: Array<{ s: Signal; i: number }> = [];
      for (const s of signals) {
        if (s.kind === "IMB" && !this.showImbalance) continue;
        const i = s.barIdx - startIdx;
        if (i < 0 || i >= vis.length) continue;
        visSignals.push({ s, i });
      }

      /* 0.8) 竖网格（CERE-341）：与时间轴标签同步长，背景之上、热力之下（横网格仍随价格刻度在 drawPriceAxis 画）；tick 模式无 bar 列不画 */
      if (ap.gridVVisible && !tickMode) drawVerticalGrid(ctx, v, t.grid);
      if (tickMode) {
        /* CERE-342 Tick · Heatmap：热图列（每 snapshot 一列）→ 挂单墙 / Wall Signals / VRVP / Depth Profile（价格轴同源）；
           不画影线 / chip / 气泡 / POC 叠加 / side profile / Volume 叠加（都是 bar 下标件） */
        if (tv)
          this.drawTickLayers(
            ctx,
            { dpr, t, vis, lo: tv.lo, hi: tv.hi, plotW, plotH, xAt },
            tv,
            startIdx,
          );
        this.sideProfileFrame = null;
      } else {
        /* 1) 热力背景（Phase 1.4）——ring 列 → 固定 60 行网格，自适应强度归一化 + 色系 + 列衰减。
              每 bar 模式的热力价格范围钳制到 [low, high]±1.5 tick：挂单簿本身覆盖 mid±30 档，
              不钳制时进行中 bar 会画出满高热力柱（「实时 bar 不满高」不变式）。
              GPU 优先（独立 surface，合成在 footprint 格之下）；失败/不可用回退 Canvas2D。
              顶栏可见度滑杆 0%（heatmapAlphaMax=0）= 整层不进入渲染。 */
        if (this.showHeatmap && this.heatmapAlphaMax > 0)
          this.renderHeatLayer(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt });
        // 挂单墙与热力层解耦：不依赖 heat ring 是否有数据（单独喂墙也要能画）
        if (this.walls.length) this.drawWalls(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt });
        /* 1.2) Wall Signals（CERE-338，render/heat-walls.ts）：墙 `W 12.4M` + 竖线 / pulled × / iceberg ↻，热力之上、足迹之下 */
        if (this.showWallSignals)
          this.drawWallSignals(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt });
        /* 1.5) VRVP 量分布侧栏（CERE-347）——画在足迹格之下 */
        if (this.showVolumeProfile) {
          const vp = this.volumeProfileFor(startIdx, startIdx + vis.length);
          if (vp.bins.length)
            drawVolumeProfileSidebar(ctx, v, vp, {
              width: this.volumeProfileWidth,
              showPocLine: this.showVrvpPocLine,
              showNodes: this.showVrvpNodes,
            });
        }
        /* 1.55) Depth Profile（CERE-338，render/heat-depth-profile.ts）：右缘累计 bid（现价下）/ ask（现价上），与 VRVP 同层（足迹之下） */
        if (this.showDepthProfile)
          this.drawDepthProfile(ctx, { dpr, t, vis, lo, hi, plotW, plotH, xAt });
        /* 1.6) Volume 叠加（CERE-347）——主图底部 20%，画在足迹格之下 */
        if (this.showVolumeOverlay) {
          drawVolumeOverlay(ctx, v, {
            ma: this.volumeMaSeries(),
            startIdx,
            colorMode: this.volumeColorMode,
            showMa: this.showVolumeMa,
            showClimax: this.showClimax,
            minFilter: this.volumeMinFilter,
            hoverIdx,
          });
        }
        /* 2) Footprint（PRD v2 footprint-panel.md）：影线 → chip 列（GPU/2D）→ 描边 → Cluster Search 高亮（render/cluster-search.ts）
              → 数字 + footer（render/footprint-layout.ts）→ 堆叠失衡括号（render/imbalance-overlay.ts；tint 已并入 chip 底色）
              → 六种信号标签（render/signal-labels.ts）。chartType = candle 时 LOD 强制 candles（只画蜡烛） */
        this.drawFootprint(ctx, v, w, h, dpr, dots, visSignals);
        /* 2.5) POC 叠加（CERE-331，render/poc-markers.ts）：Session POC / VAH / VAL 跨图虚线 + developing POC 折线，足迹之上、气泡之下 */
        if (this.sessionValueArea || this.developingPoc) this.drawPocOverlays(ctx, v);
        /* 4) 大单气泡（Large Trades，render/large-trades.ts：Flat/3D · 对数半径 · 窗口过滤 · 标签 · whale） */
        drawLargeTrades(ctx, v, this.prints, this.largeTradeOpts());
        /* 4.5) Side profile（CERE-332，render/side-profile.ts）：右缘 [v.plotW, L.plotW) 区域，锚定最新 / 十字光标所在 bar，条长按该 bar 自身最大值归一，
              POC 金框 + VA 淡底；本帧布局留给 drawCrosshair 做行命中 tooltip */
        this.sideProfileFrame = this.showProfile
          ? this.drawSideProfileLayer(ctx, v, L.plotW, hoverIdx)
          : null;
      }
      /* 5) VWAP / 现价线（CERE-341：现价线 enabled / width / dash / 颜色 accent 或随最新 bar 涨跌）+ Session levels SH / SL / PDC */
      const lastBar = vis[vis.length - 1];
      const lp = ap.lastPriceLine;
      const lastColor =
        lp.color === "direction" && lastBar
          ? lastBar.close >= lastBar.open
            ? t.up
            : t.down
          : t.accent;
      drawVwapAndLast(ctx, va, this.vwap, this.last, { ...lp, color: lastColor }, ap.fontSizes);
      const sl = ap.sessionLevels;
      if (sl.high || sl.low || sl.prevClose)
        drawSessionLevels(
          ctx,
          va,
          sessionLevelsOf(this.bars, sl),
          Math.max(7, ap.fontSizes.general - 2),
        );
      /* 6) 轴：右侧价格轴列（贯穿主图 + 子面板）+ 主图价格刻度/网格 */
      const axisOpts: AxisDrawOpts = {
        axisFontPx: ap.fontSizes.axis,
        gridH: ap.gridHVisible,
        timeZone: ap.timeZone,
      };
      drawPriceAxis(ctx, va, L.axisW, h, L.axisTop, axisOpts);
      /* 6.2) 子面板（RENDERING-SPEC §5）——与主图同一 xAt，天然同步；刻度文字贴价格轴左缘（L.plotW） */
      const paneP: PaneParams = {
        t,
        vis,
        startIdx,
        plotW: L.plotW,
        axisW: L.axisW,
        w,
        barW: this.barW,
        xAt,
        hoverIdx,
        cvd,
        dragDivider: this.dragDivider,
        // Delta strip（CERE-333）：bars / candles 画法 + 可选累计线（按 cumulativeReset 分段）
        deltaStripStyle: this.deltaStripStyle,
        deltaCandles: this.deltaCandlesSeries(),
        deltaCum: this.deltaCumSeries(),
        // CVD 指标（CERE-339）：宿主暂无 spot 流 → cvdSpot 恒 null，spot / both 在面板内降级为 futures 并在标签注明
        cvdStyle: this.cvdStyle,
        cvdSource: this.cvdSource,
        cvdSpot: null,
        cvdCandles: this.cvdCandlesSeries(),
        cvdShowDeltaHistogram: this.cvdShowDeltaHistogram,
        cvdShowDivergence: this.cvdShowDivergence,
        cvdDivergences: this.cvdDivergencesOf(cvd),
        cvdReliableSegments: this.cvdReliableSegments,
        legendFontPx: ap.fontSizes.legend,
      };
      for (const pane of L.panes) {
        renderPane(ctx, pane, paneP);
        /* 6.3) 底部统计行（CERE-345，render/statistic-row.ts）：renderPane 只画手柄/底/边框，内容在这里 */
        if (pane.kind === "stats") {
          drawStatisticPane(ctx, pane, {
            t,
            cols: this.statsCollapsed ? [] : this.statColumns(startIdx, vis.length),
            rows: this.statsRows,
            plotW: L.plotW,
            axisW: L.axisW,
            w,
            barW: this.barW,
            xAt,
            hoverIdx,
            collapsed: this.statsCollapsed,
            volumeUnit: this.volumeUnit,
            tick: this.tick,
            palette: this.footprintPalette(),
          });
        }
      }
      /* 6.4) 底部时间轴（tick 模式：列 snapshot 时间 HH:MM:SS，render/tick-heatmap.ts；CERE-341 轴字号 / 时区走 axisOpts） */
      if (tv) this.drawTickTimeAxisLayer(ctx, tv, w, L);
      else drawTimeAxis(ctx, v, w, L.axisTop, L.axisH, axisOpts);
      /* 6.5) 绘图层（Phase 4.1）——footprint/K线/气泡/轴之上、十字光标之下；tick 模式 time→x 按列 snapshot 时间映射（绘图随切换保留） */
      this.renderDrawingsLayer(
        ctx,
        { vis, lo: mv.lo, hi: mv.hi, plotW, plotH, xAt, y: mv.y, barW: this.barW },
        tv ? this.tickXForTimeMapper(plotW) : undefined,
      );
      /* 7) 十字光标 + tooltip */
      this.drawCrosshair(ctx, L, v, cvd, visSignals, dots, tv);
    } finally {
      flushDrawBackend(ctx);
    }
  }

  /* ---------- CERE-342：Tick · Heatmap ---------- */

  /** 可见列排布：全部 ring 列按 tickColumnWidth 从右向左排（放不下的最旧列出屏） */
  private tickColumnLayout(plotW: number): TickColumnLayout {
    return layoutTickColumns(this.heatBuffer.size, plotW, this.tickColumnWidth);
  }

  /** 本帧行网格：中心价 = 现价（无现价取最新列 lastPrice，再无取深度范围中点）；深度范围 = 可见列有挂单的最低 / 最高价 */
  private computeTickGrid(plotW: number, plotH: number): TickRowGrid | null {
    const buf = this.heatBuffer;
    const cl = this.tickColumnLayout(plotW);
    const cols: TickDepthColumn[] = [];
    for (let i = cl.startIdx; i < buf.size; i++) {
      const c = buf.at(i);
      if (c) cols.push(c);
    }
    const depth = tickDepthRange(cols);
    let center = this.last > 0 ? this.last : NaN;
    if (!(center > 0)) {
      const newest = buf.newest();
      if (newest && newest.lastPrice > 0) center = newest.lastPrice;
      else if (depth) center = (depth.lo + depth.hi) / 2;
    }
    if (!Number.isFinite(center) || !(center > 0)) return null;
    return layoutTickRows({
      plotH,
      last: center,
      tick: this.tick,
      depth,
      rowHeight: this.tickRowHeight,
      grouping: this.tickPriceGrouping,
    });
  }

  /** tick 模式主图图层：热图列 → 挂单墙 → Wall Signals → VRVP（价格轴同源）→ Depth Profile */
  private drawTickLayers(ctx: DrawBackend, P: HeatLayerParams, tv: MainView, startIdx: number) {
    if (this.showHeatmap && this.heatmapAlphaMax > 0) this.renderHeatLayer(ctx, P);
    if (this.walls.length) this.drawWalls(ctx, P);
    if (this.showWallSignals) this.drawWallSignals(ctx, P);
    if (this.showVolumeProfile) {
      const vp = this.volumeProfileFor(startIdx, startIdx + P.vis.length);
      if (vp.bins.length)
        drawVolumeProfileSidebar(ctx, tv, vp, {
          width: this.volumeProfileWidth,
          showPocLine: this.showVrvpPocLine,
          showNodes: this.showVrvpNodes,
        });
    }
    if (this.showDepthProfile) this.drawDepthProfile(ctx, P);
  }

  /** 可见列 slot → 列 snapshot 时间（秒） */
  private tickTsAt(cl: TickColumnLayout): (slot: number) => number {
    return (slot) => this.heatBuffer.at(cl.startIdx + slot)?.ts ?? NaN;
  }

  private drawTickTimeAxisLayer(ctx: DrawBackend, tv: MainView, w: number, L: OfcLayout) {
    const cl = this.tickColumnLayout(tv.plotW);
    drawTickTimeAxis(ctx, tv.t, layoutTickTimeLabels(this.tickTsAt(cl), cl), w, L.axisTop, L.axisH);
  }

  /** 绘图层 time → x（tick 模式）：按可见列 snapshot 时间插值 */
  private tickXForTimeMapper(plotW: number): (time: number) => number | null {
    const cl = this.tickColumnLayout(plotW);
    const tsAt = this.tickTsAt(cl);
    return (time) => tickXForTime(time, tsAt, cl);
  }

  /** Footprint 图层：起源框 → 影线 → 每根 bar 交给 layoutFootprintBar → 底色（GPU 实例 / 2D）→ 描边 → Cluster Search 高亮 → 文本 → 堆叠括号 → Retest Ray → 信号标签 */
  private drawFootprint(
    ctx: DrawBackend,
    v: ReturnType<OrderflowChartEngine["computeMainView"]> & object,
    w: number,
    h: number,
    dpr: number,
    dots: readonly ImbalanceDot[],
    visSignals: ReadonlyArray<{ s: Signal; i: number }>,
  ) {
    const { vis, xAt, cellH, cellTop, snap, tick } = v;
    const t = this.theme;
    const pal = this.footprintPalette();
    const fontPx = FOOTPRINT_FONT_PX[this.fontSizeKey];
    const rowPx = Math.max(1, cellH - 1); // 行高（chip 高），行间留 1px
    // CERE-342 chartType = candle：LOD 强制 candles（只画影线 + 细蜡烛，无 chip / 数字 / 括号 / 信号标签）
    const lod =
      this.chartType === "candle"
        ? "candles"
        : lodOf(
            this.barW,
            rowPx,
            fontPx,
            this.opts.lodLabelsMinBarWidth,
            this.opts.lodBlocksMinBarWidth,
            this.prevLod ?? undefined,
            this.opts.lodHysteresisPx,
          );
    this.prevLod = lod;
    const gap = Math.max(6, this.barW * 0.25);
    const chipW = Math.max(4, Math.min(this.barW - gap, this.opts.chipMaxWidth));
    const chipMin = Math.min(this.opts.chipMinWidth, chipW);
    const npocMap = this.showNakedPoc ? this.npocStatusMap() : null;
    const gpu = this.footprintGpu;
    const gpuAttempted = gpu?.isReady === true;
    // 可见范围各量最大值：total 兼作 GPU 脉冲 activity；全部作为 clusterScaling = visibleRange / hybrid 的 alpha 分母（CERE-330）。
    // 默认 datapoint 仍按本 bar 归一（PRD v2 §3），layout 里不读 visibleMax。
    const visibleMax: FootprintVisibleMax = { side: 0, total: 0, absDelta: 0, trades: 0, dwell: 0 };
    for (const b of vis) {
      for (const lv of this.footprintViewOf(b).levels) {
        const total = lv.bidVolume + lv.askVolume;
        if (total > visibleMax.total) visibleMax.total = total;
        const side = lv.bidVolume > lv.askVolume ? lv.bidVolume : lv.askVolume;
        if (side > visibleMax.side) visibleMax.side = side;
        const ad = Math.abs(lv.askVolume - lv.bidVolume);
        if (ad > visibleMax.absDelta) visibleMax.absDelta = ad;
        if ((lv.trades ?? 0) > visibleMax.trades) visibleMax.trades = lv.trades ?? 0;
        if ((lv.dwellMs ?? 0) > visibleMax.dwell) visibleMax.dwell = lv.dwellMs ?? 0;
      }
    }
    const globalMaxTotal = visibleMax.total;
    const fills: FpFill[] = [];
    const outlines: FpOutline[] = [];
    const texts: FpText[] = [];
    const lines: FpLine[] = [];
    const marks: FpRect[] = [];
    // CERE-344 堆叠失衡（PRD v2 §6）：dots → 按 bar 的 (price → mark) 索引；Max Age 以最新 bar 起算；Only stacked 丢单行
    const imbColors = { buy: this.imbalanceBuyColor, sell: this.imbalanceSellColor };
    const imb =
      this.showImbalance && (this.imbalanceCellHighlights || this.imbalanceStackBracket)
        ? imbalanceMarksByBar(dots, {
            onlyStacked: this.imbalanceOnlyStacked,
            minBarTime: imbalanceMinBarTime(this.bars, this.imbalanceMaxAge),
          })
        : null;
    const imbColorOf = (side: ImbalanceSide) => imbalanceSideColor(side, pal, imbColors);
    const brackets: StackBracket[] = [];
    // CERE-335 Retest Ray（render/imbalance-rays.ts）：堆叠区间的回测射线 + 起源框；区间 / 回测状态按全部 bars 判定并缓存，与 LOD 无关
    const rays =
      this.showImbalance && this.imbalanceRetestRay
        ? layoutImbalanceRays(
            this.imbalanceZonesOf(dots),
            {
              startIdx: v.startIdx,
              visCount: vis.length,
              barW: this.barW,
              plotW: v.plotW,
              plotH: v.plotH,
              rowPx,
              cellTop,
              xAt,
            },
            {
              keepFilledRays: this.imbalanceKeepFilledRays,
              maxFilledRays: this.imbalanceMaxFilledRays,
              originBox: this.imbalanceOriginBox,
              minBarTime: imbalanceMinBarTime(this.bars, this.imbalanceMaxAge),
              colorOf: imbColorOf,
            },
          )
        : null;

    // CERE-337：Cluster Search 高亮（fill / border 元素；text 直接改数字色）+ 六种信号标签（只在 labels LOD）
    const csRules = this.clusterSearchRules;
    const csFills: FpRect[] = [];
    const csOutlines: FpOutline[] = [];
    const sigMarks: SignalMark[] = [];
    const sigByBar = new Map<number, Signal[]>();
    for (const { s, i } of visSignals) {
      if (s.kind === "CS") continue;
      const arr = sigByBar.get(i);
      if (arr) arr.push(s);
      else sigByBar.set(i, [s]);
    }
    const sigColors: SignalLabelColors = {
      buy: pal.buy,
      sell: pal.sell,
      div: t.sigDivBull,
      exh: t.sigExh,
      ua: t.sigUa,
      hvn: t.sigHvn,
    };

    // ⓪ 起源框（Origin Box）：压在影线与 chip 之下（TapeDelta "shaded rectangle behind the source candle"）
    if (rays) drawOriginBoxes(ctx, rays.boxes);
    // CERE-341 蜡烛取色：candleColorMode = delta（ATAS）或主题 wick / border 分调时逐 bar 解析；否则 null = 旧的 up / down 路径
    const candleColorOf = candleColorResolver(t, this.appearance.candleColorMode);
    // ① 影线 + （candles LOD）细蜡烛：所有 bar 先画，压在 chip 之下
    drawWicks(ctx, v, lod === "candles", candleColorOf ?? undefined);
    if (lod !== "candles") {
      const opts: FootprintLayoutOpts = {
        shape: this.cellShape,
        mode: this.clusterKind,
        lod,
        palette: pal,
        intensity: this.colorIntensity / 100,
        fontPx,
        fontFamily: FOOTPRINT_FONT_FAMILY,
        volumeUnit: this.volumeUnit,
        volumeColoring: this.volumeColoring,
        showFooter: this.showFooter,
        showNakedPoc: this.showNakedPoc,
        pocMarker: this.pocMarker,
        showValueArea: this.showValueArea,
        valueAreaPct: this.valueAreaPct,
        globalMaxTotal,
        colors: {
          pocMarker: t.pocMarker,
          nakedPoc: t.nakedPoc,
          fpText: t.fpText,
          labelText: t.labelText,
          up: t.up,
          down: t.down,
        },
        withAlpha,
        // General 组（CERE-330）——pal 已经过 resolveFootprintPalette，这里再传 customColors 是幂等的
        colorMode: this.colorMode,
        customColors: this.customColors,
        maxVolumeFilter: this.maxVolumeFilter,
        minTextWidth: this.minTextWidth,
        numberFormat: this.numberFormat,
        scaling: this.clusterScaling,
        visibleMax,
        cellHighlights: this.imbalanceCellHighlights,
        imbalanceColors: imbColors,
      };
      const baseColors = opts.colors;
      for (let i = 0; i < vis.length; i++) {
        const b = vis[i];
        const view = this.footprintViewOf(b);
        const imbMarks = imb?.get(b.time);
        // 实体外框（advanced）取 colors.up / down：delta 着色 / border 分调时把两者都换成本 bar 解析色（layout 模块不改）
        if (candleColorOf) {
          const body = candleColorOf(b).body;
          opts.colors = { ...baseColors, up: body, down: body };
        }
        const out = layoutFootprintBar(
          {
            levels: view.levels,
            pocPrice: view.pocPrice,
            open: b.open,
            close: b.close,
            npoc: npocMap?.get(b.time),
            imbalances: imbMarks,
          },
          { x: xAt(i), barW: this.barW, chipW, chipMin, rowPx, cellH, tick, cellTop, snap },
          opts,
        );
        const chipX = xAt(i) + this.barW / 2 - chipW / 2;
        // Cluster Search（CERE-337）：命中档 fill / border 元素；text 样式在数字入列前改色
        if (csRules.length) {
          const hits = clusterSearchHits(view.levels, csRules);
          if (hits.size) {
            const cs = layoutClusterSearch(
              hits,
              csRules,
              { chipX, chipW, rowPx, cellTop },
              withAlpha,
            );
            csFills.push(...cs.fills);
            csOutlines.push(...cs.outlines);
            if (cs.textColors.size)
              recolorClusterSearchTexts(out.texts, cs.textColors, (p) => cellTop(p) + rowPx / 2);
          }
        }
        fills.push(...out.fills);
        outlines.push(...out.outlines);
        texts.push(...out.texts);
        lines.push(...out.lines);
        marks.push(...out.marks);
        // Stack Bracket 只在 labels LOD（RENDERING-SPEC §4：≥ 64px 才画括号），锚定起源 bar 的 chip 列边缘
        if (imbMarks && this.imbalanceStackBracket && lod === "labels") {
          brackets.push(
            ...layoutStackBrackets(imbMarks, { chipX, chipW, rowPx, cellH, cellTop }, imbColorOf),
          );
        }
        // 六种信号标签（CERE-337）：与括号同档只在 labels LOD；bar 底标签从 footer 块之下开始叠
        const sigs = sigByBar.get(i);
        if (sigs && lod === "labels") {
          const bottomY = Number.isFinite(out.lowestBottom)
            ? out.lowestBottom
            : cellTop(snap(b.low)) + rowPx;
          sigMarks.push(
            ...layoutSignalLabels(
              sigs,
              {
                chipX,
                chipW,
                rowPx,
                cellTop,
                snap,
                topY: cellTop(snap(b.high)),
                bottomY,
                footerBottom: this.showFooter ? bottomY + SIGNAL_FOOTER_H : bottomY,
              },
              sigColors,
              this.signalMarkers,
            ),
          );
        }
      }
    }

    // ② 底色：GPU 实例（side 0/1）+ Canvas2D（中性 side 2 或 GPU 不可用）
    let gpuDrawn = false;
    if (gpu && gpuAttempted && fills.length) {
      const gpuCells: InstancedFootprintCell[] = [];
      for (const f of fills) {
        if (f.side === 2) continue;
        gpuCells.push([f.x, f.y, f.w, f.h, f.side, f.alpha, f.activity, f.phase]);
      }
      gpuDrawn = gpu.render(gpuCells, w, h, dpr, { up: pal.buy, down: pal.sell });
      if (gpuDrawn && gpu.canvas) {
        try {
          ctx.drawImage(gpu.canvas, 0, 0, w, h);
        } catch {
          gpu.detach();
          gpuDrawn = false;
        }
      }
    }
    for (const f of fills) {
      if (gpuDrawn && f.side !== 2) continue;
      ctx.fillStyle = withAlpha(
        f.side === 1 ? pal.buy : f.side === 0 ? pal.sell : pal.neutral,
        f.alpha,
      );
      ctx.fillRect(f.x, f.y, f.w, f.h);
    }
    // ③ 描边（POC glow / POC 金框 / 实体外框 / Naked POC）
    for (const o of outlines) {
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.width;
      ctx.strokeRect(o.x + 0.5, o.y + 0.5, Math.max(1, o.w - 1), Math.max(1, o.h - 1));
    }
    ctx.lineWidth = 1;
    // ③.5 bar 级 VAH/VAL 标记 + POC ticks（CERE-331）
    if (marks.length || lines.length) drawPocMarkElements(ctx, marks, lines);
    // ③.7 Cluster Search 高亮（CERE-337）：fill 铺在 chip 底色之上、数字之下；border 1.5px
    if (csFills.length || csOutlines.length) drawClusterSearchHighlights(ctx, csFills, csOutlines);
    // ④ 文本
    ctx.textBaseline = "middle";
    for (const tx of texts) {
      ctx.font = tx.font;
      ctx.fillStyle = tx.color;
      ctx.textAlign = tx.align;
      ctx.fillText(tx.s, tx.x, tx.y);
    }
    // ⑤ 堆叠括号（CERE-344）：买 `]` 右缘 / 卖 `[` 左缘，画在 chip 列外的留白里
    drawStackBrackets(ctx, brackets);
    // ⑥ Retest Ray（CERE-335）：区间上下沿水平线，压在括号之上
    if (rays)
      drawImbalanceRays(ctx, rays.rays, {
        lineWidth: this.imbalanceRayLineWidth,
        lineStyle: this.imbalanceRayLineStyle,
      });
    // ⑥ 六种信号标签（CERE-337，render/signal-labels.ts）：9px 大写标签 + 圆点 / 圆环 / 三角 / 短横 / 描边，最上层
    drawSignalMarks(ctx, sigMarks);
  }

  /** Session POC / VA 的 profile（CERE-331）：visible 按可见窗口 / session 按最后一根 bar 所在 UTC 日；
   *  与 VRVP 侧栏同一 buildVolumeProfile（POC / VA 永远按总量，与 profile type 无关），按 tick/range/VA%/窗口 键缓存 */
  private sessionValueAreaProfile(startIdx: number, endIdx: number): VolumeProfile {
    const range = this.sessionValueAreaRange;
    const key = `${this.tick}|${range}|${this.valueAreaPct}|${range === "visible" ? `${startIdx}:${endIdx}` : ""}`;
    if (this.sessionVaCache && this.sessionVaCache.key === key) return this.sessionVaCache.vp;
    const vp = buildVolumeProfile(
      selectProfileBars(this.bars, range, { startIdx, endIdx }),
      this.tick,
      { valueAreaPct: this.valueAreaPct },
    );
    this.sessionVaCache = { key, vp };
    return vp;
  }

  /** developing POC 序列（CERE-331）：全部已加载 bars 的聚合视图档位逐 bar 累计，按 bars 身份 + tick/聚合键缓存 */
  private developingPocPoints(): DevelopingPocPoint[] {
    const key = `${this.tick}|${this.effGrouping}`;
    if (this.devPocCache && this.devPocCache.bars === this.bars && this.devPocCache.key === key)
      return this.devPocCache.data;
    const data = developingPocSeries(
      this.bars.map((b) => ({ time: b.time, levels: this.footprintViewOf(b).levels })),
      this.tick,
    );
    this.devPocCache = { bars: this.bars, key, data };
    return data;
  }

  /** POC 叠加层（CERE-331）：Session POC / VAH / VAL 跨图虚线 + developing POC 折线（render/poc-markers.ts） */
  private drawPocOverlays(
    ctx: DrawBackend,
    v: NonNullable<ReturnType<OrderflowChartEngine["computeMainView"]>>,
  ) {
    const { startIdx, vis, cellTop, cellH } = v;
    if (this.sessionValueArea)
      drawSessionValueArea(ctx, v, this.sessionValueAreaProfile(startIdx, startIdx + vis.length));
    if (this.developingPoc)
      drawDevelopingPoc(
        ctx,
        v,
        this.developingPocPoints(),
        startIdx,
        (p) => cellTop(p) + cellH / 2,
      );
  }

  /** 十字光标 + tooltip（sub-pane-sync.md：竖线贯穿主图与全部子面板；横线只在指针所在区域） */
  private drawCrosshair(
    ctx: DrawBackend,
    L: OfcLayout,
    v: NonNullable<ReturnType<OrderflowChartEngine["computeMainView"]>>,
    cvd: CvdPoint[],
    visSignals: Array<{ s: Signal; i: number }>,
    dots: readonly ImbalanceDot[],
    /** CERE-342：tick 模式的主图视图（价格轴 / 行网格）；null = footprint / candle */
    tv: MainView | null = null,
  ) {
    const t = this.theme;
    const { vis, lo, hi, plotW, plotH, xAt, y, startIdx, grouping } = v;
    if (this.hoverLock) {
      const i = this.hoverLock.barIdx - startIdx;
      if (i >= 0 && i < vis.length)
        this.hover = {
          x: xAt(i) + this.barW / 2,
          y: Math.min(plotH - 1, Math.max(0, (tv ? tv.y : y)(this.hoverLock.price))),
        };
    }
    // CERE-332：指针在 side profile 区 → 行高亮 + 横向光标线 + 该档 cell tooltip（render/side-profile.ts），不画竖线 / bar tooltip
    const sp = this.sideProfileFrame;
    if (
      sp &&
      this.hover &&
      this.hover.x >= sp.layout.x0 &&
      this.hover.x < sp.layout.x1 &&
      this.hover.y < plotH
    ) {
      const row = sideProfileRowAt(sp.layout, this.hover.y);
      if (row) {
        const src = sp.profile.rows.find((r) => r.price === row.price);
        const pal = this.footprintPalette();
        const colors = { buy: pal.buy, sell: pal.sell };
        const marks = this.showImbalance
          ? imbalanceMarksByBar(dots, {
              onlyStacked: this.imbalanceOnlyStacked,
              minBarTime: imbalanceMinBarTime(this.bars, this.imbalanceMaxAge),
            }).get(sp.bar.time)
          : undefined;
        if (src) {
          const model = sideProfileTooltip(src, {
            barIdx: sp.barIdx,
            tick: this.tick,
            volumeUnit: this.volumeUnit,
            imbalance: marks?.get(row.price),
            colors,
          });
          drawSideProfileHover(ctx, sp.layout, {
            hover: this.hover,
            row,
            model,
            price: lo + (1 - this.hover.y / plotH) * (hi - lo),
            tick: this.tick,
            t,
            colors,
          });
        }
      }
      return;
    }
    if (!this.hover || this.hover.x >= plotW || this.hover.y >= L.axisTop) return;
    const ap = this.appearance;
    const { x, y: hy0 } = this.hover;
    const inMain = hy0 < plotH;
    const idx = Math.floor(vis.length - (plotW - x) / this.barW);
    const b = vis[idx];
    // CERE-341 Magnet：主图内把横线 / 价格 pill / tooltip 档位吸附到 tick 档（weak）或所在 bar 的 OHLC（strong）；off = 指针原位
    const rawPrice = lo + (1 - hy0 / plotH) * (hi - lo);
    const price = inMain ? magnetPrice(rawPrice, this.tick, ap.crosshairMagnet, b) : rawPrice;
    const hy =
      inMain && ap.crosshairMagnet !== "off" ? Math.min(plotH - 1, Math.max(0, y(price))) : hy0;
    ctx.strokeStyle = crosshairColor(t);
    ctx.lineWidth = ap.crosshairWidth;
    ctx.setLineDash(crosshairDash(ap.crosshairStyle));
    line(ctx, x + 0.5, 0, x + 0.5, L.axisTop);
    const pane = L.panes.find((p) => hy >= p.top && hy < p.top + p.height) ?? null;
    // 横线贯穿到价格轴左缘（L.plotW；side profile 关时 = plotW）
    if (inMain) line(ctx, 0, hy + 0.5, L.plotW, hy + 0.5);
    else if (pane) line(ctx, 0, hy + 0.5, L.plotW, hy + 0.5);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    const axisOpts: AxisDrawOpts = { axisFontPx: ap.fontSizes.axis, timeZone: ap.timeZone };
    if (tv) {
      // CERE-342 Tick · Heatmap：主图内 → 指针所在列的 snapshot 时间标签（HH:MM:SS）+ 行网格价格 pill + Magnifier（该格深度，复用 CERE-338）；
      // 无 bar tooltip（列不是 bar）；子面板悬停仍按 bar 下标查 tooltip（指标随 bar 走）
      const cl = this.tickColumnLayout(plotW);
      const slot = inMain ? tickSlotAt(x, cl) : -1;
      const col = slot >= 0 ? this.heatBuffer.at(cl.startIdx + slot) : null;
      if (col) drawTickTimeTag(ctx, t, col.ts, x, plotW, L.axisTop, L.axisH);
      else if (b) drawTimeTag(ctx, t, b, x, plotW, L.axisTop, L.axisH, axisOpts);
      if (inMain) {
        const price = this.tickGrid
          ? this.tickGrid.priceAt(hy)
          : tv.lo + (1 - hy / plotH) * (tv.hi - tv.lo);
        pricePill(ctx, L.plotW, hy, fmt(price, this.tick), t.text, t.bg);
        const magnifier = this.showHeatmapMagnifier ? this.heatMagnifierModel(x, hy, tv) : null;
        if (magnifier)
          drawMagnifier(ctx, magnifier, { x, y: hy, plotW, plotH }, t, { buy: t.up, sell: t.down });
        return;
      }
    } else if (b) {
      drawTimeTag(ctx, t, b, x, plotW, L.axisTop, L.axisH, axisOpts);
    }
    if (inMain) {
      pricePill(ctx, L.plotW, hy, fmt(price, this.tick), t.text, t.bg, ap.fontSizes.axis);
      // CERE-338 Magnifier（render/heat-magnifier.ts）：指针所在热图格 → `Price | Time | Depth` 单行盒；无格不画
      const magnifier = this.showHeatmapMagnifier ? this.heatMagnifierModel(x, hy, v) : null;
      const magColors = { buy: t.up, sell: t.down };
      if (!b) {
        if (magnifier) drawMagnifier(ctx, magnifier, { x, y: hy, plotW, plotH }, t, magColors);
        return;
      }
      const view = this.footprintViewOf(b);
      const snapped = Math.round(price / this.tick) * this.tick;
      // 聚合档容差随 grouping 加宽：grouping=1 时仍等于 tick/2（与现状一致）
      const halfSpan = (this.tick * grouping) / 2;
      const lv = view.levels.find(
        (l) => Math.abs(l.price + ((grouping - 1) * this.tick) / 2 - snapped) <= halfSpan + 1e-9,
      );
      // CERE-336 两级 tooltip（render/tooltip.ts）：bar 版式（TapeDelta 截图）/ 按住 Alt 或 tooltipMode=cell 时六行单元版
      const gi = startIdx + idx;
      const pal = this.footprintPalette();
      const colors = { buy: pal.buy, sell: pal.sell };
      // SIGNALS 区列出本 bar 全部信号（含 Cluster Search 命中），不受六种渲染开关影响
      const sigs = visSignals.filter(({ s }) => s.barIdx === gi).map(({ s }) => s);
      const marks = this.showImbalance
        ? imbalanceMarksByBar(dots, {
            onlyStacked: this.imbalanceOnlyStacked,
            minBarTime: imbalanceMinBarTime(this.bars, this.imbalanceMaxAge),
          }).get(b.time)
        : undefined;
      const model =
        lv && (this.tooltipMode === "cell" || this.altHeld)
          ? buildCellTooltip({
              price: lv.price,
              level: lv,
              tick: this.tick,
              volumeUnit: this.volumeUnit,
              imbalance: marks?.get(lv.price),
              colors,
            })
          : buildBarTooltip({
              barIdx: gi,
              barTime: b.time,
              levels: view.levels,
              pocPrice: view.pocPrice,
              pocVolume: view.pocVolume,
              trades: b.trades,
              level: lv,
              tick: this.tick,
              volumeUnit: this.volumeUnit,
              valueAreaPct: this.valueAreaPct,
              npoc: this.showNakedPoc ? this.npocStatusMap().get(b.time) : undefined,
              signals: sigs,
              colors,
            });
      const th = tooltipHeight(model);
      const tx = Math.min(x + 12, plotW - TOOLTIP_W - 4);
      const ty = Math.max(4, Math.min(hy - 54, plotH - th - 4));
      drawTooltip(ctx, model, tx, ty, t, colors);
      // Magnifier 画在 bar tooltip 之后（之上）：左侧优先，被迫右侧时避开 bar tooltip 盒
      if (magnifier)
        drawMagnifier(
          ctx,
          magnifier,
          { x, y: hy, plotW, plotH, avoid: { x: tx, y: ty, w: TOOLTIP_W, h: th } },
          t,
          magColors,
        );
    } else if (pane && b) {
      const lines =
        pane.kind === "stats"
          ? statisticTooltipLines(b, startIdx + idx, this.statColumns(startIdx + idx, 1)[0], {
              volumeUnit: this.volumeUnit,
              tick: this.tick,
            })
          : paneTooltipLines(pane, b, startIdx + idx, cvd, {
              cvdSource: this.cvdSource,
              cvdSpot: null,
              cvdReliableSegments: this.cvdReliableSegments,
            });
      if (lines.length)
        tooltip(
          ctx,
          Math.min(x + 12, plotW - 232),
          Math.max(
            pane.top + 4,
            Math.min(hy - 10, pane.top + pane.height - 14 * lines.length - 12),
          ),
          lines,
          t,
        );
    }
  }

  /* ---------- 热力层（Phase 1.4） ---------- */

  /** 按 barTime 找热力列（每帧/每次悬停线性扫描 ring——列数 ≤ 256，代价可忽略） */
  private heatColumnOf(barTime: number): HeatColumn | null {
    for (let i = 0; i < this.heatBuffer.size; i++) {
      const col = this.heatBuffer.at(i);
      if (col && col.ts === barTime) return col;
    }
    return null;
  }

  /** 双色/单色色系的 bid/ask 侧色：rg=涨跌双色（bid 主升/ask 主跌），by=蓝/橙，br=蓝/红，mono=单色密度；
   *  八套色带（viridis…）不分侧，此处返回值不参与取色（heatLutPairFor 忽略）。 */
  private heatScheme(): { bid: string; ask: string } {
    const t = this.theme;
    switch (this.heatmapColorScheme) {
      case "by":
        return { bid: "#22d3ee", ask: "#fb923c" };
      case "br":
        // PRD orderbook-heatmap.md §3.1：bid 蓝系 / ask 红系（中间色调）
        return { bid: "#1565c0", ask: "#c62828" };
      case "mono":
        return { bid: "#4fc3f7", ask: "#4fc3f7" };
      default:
        return { bid: t.up, ask: t.down };
    }
  }

  /** 当前色系的 LUT 对（GPU 着色器与 2D 光栅共用同一张表）；key 变了才重建（引擎不读 CSS 变量，色相固定） */
  private heatLutPair(): HeatLutPair {
    const side = this.heatScheme();
    const key = `${this.heatmapColorScheme}|${side.bid}|${side.ask}`;
    if (!this.heatLut || this.heatLut.key !== key) {
      const pair = heatLutPairFor(this.heatmapColorScheme, side);
      this.heatLut = { bid: pair.bid, ask: pair.ask, key };
    }
    return this.heatLut;
  }

  /** 2D 回退离屏光栅：懒创建、按 dpr 调整后备尺寸、CSS 坐标渲染。ctx 不可用返回 null（静默降级）。 */
  private ensureHeatRaster(
    cssW: number,
    cssH: number,
    dpr: number,
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    if (!this.heatRasterCanvas) {
      if (typeof document === "undefined") return null;
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.display = "none";
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      this.heatRasterCanvas = canvas;
      this.heatRasterCtx = ctx;
    }
    const canvas = this.heatRasterCanvas;
    const ctx = this.heatRasterCtx;
    if (!ctx) return null;
    const W = Math.max(1, Math.round(cssW * dpr));
    const H = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { canvas, ctx };
  }

  /** slot / 行几何（CERE-338 抽出，与抽出前 renderHeatLayer 内联算式逐字相同）：每 bar 模式 slot = 可见 bar 下标（slotX = xAt），
   *  网格模式 slot = 距最旧可见列下标（右对齐横跨绘图区）；行 = HEATMAP_ROWS 行横跨 [lo, hi]。buf 为空时网格模式 cols = 0。
   *  GPU（VgpuHeatmapRenderer cells）与 2D 光栅都由这套 slot/row 组格，Depth Profile / Wall Signals / Magnifier 也只读它——两路天然对齐。 */
  private heatGeom(P: HeatLayerParams): HeatGeom {
    const buf = this.heatBuffer;
    const { vis, lo, hi, plotW, plotH } = P;
    // CERE-342 Tick · Heatmap：列 = snapshot（tickColumnWidth 宽、右对齐）、行 = 本帧以现价为中心的行网格（行数由行高决定）
    const tg = this.chartType === "tickHeatmap" ? this.tickGrid : null;
    if (tg) {
      const cl = this.tickColumnLayout(plotW);
      return {
        mode: "tick",
        cols: cl.cols,
        startIdx: cl.startIdx,
        slotW: cl.slotW,
        slotX: cl.slotX,
        x0: cl.x0,
        rowH: tg.rowH,
        rows: tg.rows,
        heatRow: tg.rowOf,
      };
    }
    const rowSpan = (hi - lo) / HEATMAP_ROWS;
    const rowH = plotH / HEATMAP_ROWS;
    const heatRow = (price: number) => {
      const r = Math.floor((hi - price) / rowSpan);
      return r >= 0 && r < HEATMAP_ROWS ? r : -1;
    };
    if (this.heatFixedGrid) {
      const cols = Math.min(buf.size, HEATMAP_COLUMNS, Math.max(1, Math.floor(plotW / this.barW)));
      const slotW = plotW / cols;
      return {
        mode: "grid",
        cols,
        startIdx: buf.size - cols,
        slotW,
        slotX: (s) => s * slotW,
        x0: 0,
        rowH,
        rows: HEATMAP_ROWS,
        heatRow,
      };
    }
    return {
      mode: "bar",
      cols: vis.length,
      startIdx: 0,
      slotW: this.barW,
      slotX: (s) => P.xAt(s),
      x0: plotW - vis.length * this.barW,
      rowH,
      rows: HEATMAP_ROWS,
      heatRow,
    };
  }

  /**
   * 热力背景主入口：ring 列 → 固定 HEATMAP_ROWS 行网格，自适应强度归一化 + 色系 + 列衰减。
   * 每 bar 模式（heatFixedGrid=false）slot=可见 bar 下标，与足迹格逐像素对齐；网格/深度模式
   * slot=距最新列下标，右对齐横跨绘图区。GPU 优先合成在 footprint 之下；失败/不可用回退 2D。
   */
  private renderHeatLayer(ctx: DrawBackend, P: HeatLayerParams) {
    const buf = this.heatBuffer;
    if (buf.size === 0) return;
    const { dpr, vis, plotW, plotH } = P;
    const g = this.heatGeom(P);
    const { mode, cols: heatVisCols, slotW, slotX, rowH, rows, heatRow } = g;
    const gridMode = mode === "grid";
    // 强度区间：'auto' = [0, 自适应分位/滚动最大值]；{min,max} = 手动。GPU 与 2D 都按 heatIntensity 同式取强度。
    const range = this.heatmapRange;
    const scaleFloor = range === "auto" ? 0 : range.min;
    const scaleBase =
      range === "auto"
        ? this.heatScaler.scale(buf, this.heatmapIntensityMode, this.heatmapIntensityPercentile)
        : range.max;
    const alphaMin = this.heatmapAlphaMin;
    const alphaMax = this.heatmapAlphaMax;
    const decay = this.heatmapColumnDecay;
    const lut = this.heatLutPair();

    // ① 组装网格（VgpuHeatLevel 四元组 [slot, row, bid, ask]，bid/ask 为该列均值）。
    //    同时为标量 / 大单标数收集：每格主导侧的量与价（同一 (slot,row) 多个档位取量最大者）、每列峰值档。
    const cells: VgpuHeatLevel[] = [];
    let maxBid = 0;
    let maxAsk = 0;
    const wantLabels = this.heatmapLabels && heatLabelsVisible(slotW, rowH);
    const wantBigOrders = this.bigOrderLabelMinNotional > 0;
    /** 标量：(slot,row) → 主导侧量 + 价 */
    const labelCells = wantLabels ? new Map<number, { value: number; price: number }>() : null;
    /** 大单标数：每列峰值 [row, value, price] */
    const columnPeaks = wantBigOrders
      ? new Map<number, { row: number; value: number; price: number }>()
      : null;
    const collect = (slot: number, row: number, ab: number, aa: number, price: number) => {
      cells.push([slot, row, ab, aa]);
      if (ab > maxBid) maxBid = ab;
      if (aa > maxAsk) maxAsk = aa;
      const v = ab > aa ? ab : aa;
      if (labelCells) {
        const k = slot * rows + row;
        const cur = labelCells.get(k);
        if (!cur || v > cur.value) labelCells.set(k, { value: v, price });
      }
      if (columnPeaks) {
        const cur = columnPeaks.get(slot);
        if (!cur || v > cur.value) columnPeaks.set(slot, { row, value: v, price });
      }
    };
    if (mode !== "bar") {
      // 网格 / tick 模式：ring 可见切片逐列（startIdx = 第一可见列）
      const startIdx = g.startIdx;
      for (let ci = startIdx; ci < buf.size; ci++) {
        const col = buf.at(ci);
        if (!col) continue;
        const slot = ci - startIdx;
        col.levels.forEach(({ bid, ask }, price) => {
          const row = heatRow(price);
          if (row < 0) return;
          const ab = bid / (col.n || 1);
          const aa = ask / (col.n || 1);
          if (ab <= 0 && aa <= 0) return;
          collect(slot, row, ab, aa, price);
        });
      }
    } else {
      const tick = this.tick;
      for (let i = 0; i < vis.length; i++) {
        const b = vis[i];
        const col = this.heatColumnOf(b.time);
        if (!col || !col.n) continue;
        if (!(b.high >= b.low)) continue; // 退化/未初始化 bar：不画热力
        const pLo = b.low - tick * 1.5;
        const pHi = b.high + tick * 1.5;
        col.levels.forEach(({ bid, ask }, price) => {
          if (price < pLo || price > pHi) return;
          const row = heatRow(price);
          if (row < 0) return;
          const ab = bid / col.n;
          const aa = ask / col.n;
          if (ab <= 0 && aa <= 0) return;
          collect(i, row, ab, aa, price);
        });
      }
    }

    // ② GPU 渲染（独立 surface，合成在 footprint 之下）；空格也 render（清透明底，防旧帧残留）。
    //    VgpuHeatmapRenderer 的实例网格固定 256 × HEATMAP_ROWS：tick 模式行数由行高决定（rows ≠ 60）→ 恒走 2D 光栅
    const heatGpu = this.heatGpu;
    let heatGpuDrawn = false;
    if (heatGpu && this.heatGpuCanvas && heatVisCols <= HEATMAP_COLUMNS && rows === HEATMAP_ROWS) {
      const gpuW = gridMode ? plotW : heatVisCols * this.barW;
      const gpuX = gridMode ? 0 : plotW - gpuW;
      const windowKey = `${gridMode}|${heatVisCols}|${this.barW}|${plotW}|${plotH}`;
      try {
        if (this.heatWindowKey !== windowKey) {
          this.heatDataVersion += 1;
          this.heatWindowKey = windowKey;
        }
        const gpuCanvas = this.heatGpuCanvas;
        gpuCanvas.width = Math.max(1, Math.round(gpuW * dpr));
        gpuCanvas.height = Math.max(1, Math.round(plotH * dpr));
        heatGpu.resize(gpuW, plotH, dpr);
        heatGpu.render(cells, maxBid, maxAsk, {
          visibleColumns: heatVisCols,
          newestColumn: heatVisCols - 1,
          chartRatio: 1,
          columnDecay: decay,
          alphaMin,
          alphaMax,
          // 两路同一归一化基准：'max' 模式的滚动最大值也已算进 scaleBase，故着色器恒走 intensityBase
          //（渲染器自身的 'max' = 按 bid/ask 各自最大值，那是宿主 LHM 面板的语义，引擎不用）
          intensityMode: "adaptive",
          intensityBase: scaleBase,
          intensityFloor: scaleFloor,
          lut,
          vfxIntensity: 0,
          dataVersion: this.heatDataVersion,
          fullUpload: true,
        });
        ctx.drawImage(gpuCanvas, gpuX, 0, gpuW, plotH);
        heatGpuDrawn = true;
      } catch {
        heatGpuDrawn = false;
      }
    }
    if (!heatGpuDrawn) {
      // ②' Canvas2D 回退：offscreen 光栅缓存（与 GPU 同网格、同归一化、同 LUT、同主导侧规则）。
      // 数据或窗口几何变更才重建（heatDataVersion + 几何键门控），帧循环只 drawImage ——
      // 免去逐格 fillRect 的 canvas 状态机开销（原最慢画法）。
      const newestIdx = heatVisCols - 1;
      const rasterW = heatVisCols * slotW;
      // 数据（heatDataVersion）、几何（gridMode/行列/尺寸/dpr）、样式（LUT key 含色系与 theme 派生色 /
      // 强度模式与区间 / alpha / 衰减）任一变更 → 重建。样式不进 heatDataVersion（setOptions/setTheme
      // 不 bump），故并入复合键 —— 与 GPU 每帧按当前 options 渲染的语义一致。
      const rangeKey = range === "auto" ? "auto" : `${range.min}:${range.max}`;
      const cacheKey =
        `${this.heatDataVersion}|${mode}|${heatVisCols}|${slotW}|${rowH}|${rows}|${plotW}|${plotH}|${dpr}|` +
        `${lut.key}|${this.heatmapIntensityMode}|${this.heatmapIntensityPercentile}|${rangeKey}|` +
        `${alphaMin}|${alphaMax}|${decay}`;
      if (this.heatRasterKey !== cacheKey) {
        this.heatRasterKey = cacheKey;
        const raster = this.ensureHeatRaster(rasterW, plotH, dpr);
        if (raster) {
          const rctx = raster.ctx;
          rctx.clearRect(0, 0, rasterW, plotH);
          for (const [slot, row, bid, ask] of cells) {
            // 光栅内坐标从 0 起（合成时整张贴到 x0）；每 bar 模式下 slotX 是主画布坐标，不能直接用
            const x = slot * slotW;
            const y = row * rowH;
            const bi = heatIntensity(bid, scaleFloor, scaleBase);
            const ai = heatIntensity(ask, scaleFloor, scaleBase);
            const isAsk = ai > bi;
            const intensity = isAsk ? ai : bi;
            if (intensity <= 0) continue;
            const decayMul = decay >= 1 ? 1 : Math.pow(decay, newestIdx - slot);
            const alpha = intensityToAlpha(intensity, alphaMin, alphaMax) * decayMul;
            if (alpha <= 0.004) continue;
            rctx.globalAlpha = alpha;
            rctx.fillStyle = heatLutHex(isAsk ? lut.ask : lut.bid, intensity);
            rctx.fillRect(x, y, slotW, Math.max(1, rowH - 0.5));
          }
          rctx.globalAlpha = 1;
        }
      }
      if (this.heatRasterCanvas) {
        // 光栅贴到 slot 0 左缘：grid 0 / bar plotW − 可见 bar 总宽 / tick plotW − 可见列总宽
        ctx.drawImage(this.heatRasterCanvas, g.x0, 0, rasterW, plotH);
      }
    }

    // ③ 格子标量（PRD §1）：格中心写量，墙格（≥ p90）白字；画在热力之上、足迹 chip 之下
    if (labelCells && labelCells.size)
      this.drawHeatLabels(ctx, labelCells, slotX, slotW, rowH, rows, plotW);
    // ④ ATAS DOM Levels：每列峰值挂单名义价值 ≥ 阈值 → 该价位右缘短横 + 数值
    if (columnPeaks && columnPeaks.size)
      this.drawBigOrderLabels(ctx, P, columnPeaks, slotX, slotW, rowH);
  }

  /** 热图格子里的量文本：volumeUnit=usd → fmtNotional(量 × 价)，coin → fmtCoin(量) */
  private heatCellText(value: number, price: number): string {
    return this.volumeUnit === "coin" ? fmtCoin(value) : fmtNotional(value * price);
  }

  private drawHeatLabels(
    ctx: DrawBackend,
    labelCells: Map<number, { value: number; price: number }>,
    slotX: (slot: number) => number,
    slotW: number,
    rowH: number,
    rows: number,
    plotW: number,
  ) {
    const values: number[] = [];
    labelCells.forEach((c) => values.push(c.value));
    const wall = heatWallThreshold(values);
    ctx.font = HEAT_LABEL_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const maxW = slotW - 2;
    labelCells.forEach(({ value, price }, key) => {
      const slot = Math.floor(key / rows);
      const row = key - slot * rows;
      const cx = slotX(slot) + slotW / 2;
      if (cx < 0 || cx > plotW) return;
      const text = this.heatCellText(value, price);
      if (ctx.measureText(text).width > maxW) return;
      ctx.fillStyle = value >= wall ? HEAT_WALL_LABEL_COLOR : HEAT_LABEL_COLOR;
      ctx.fillText(text, cx, row * rowH + rowH / 2);
    });
  }

  private drawBigOrderLabels(
    ctx: DrawBackend,
    P: HeatLayerParams,
    peaks: Map<number, { row: number; value: number; price: number }>,
    slotX: (slot: number) => number,
    slotW: number,
    rowH: number,
  ) {
    const t = P.t;
    const threshold = this.bigOrderLabelMinNotional;
    ctx.font = "9px ui-monospace, monospace";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;
    peaks.forEach(({ row, value, price }, slot) => {
      const notional = value * price;
      if (!(notional >= threshold)) return;
      const xRight = slotX(slot) + slotW;
      if (xRight <= 0 || xRight > P.plotW) return;
      const yc = Math.round(row * rowH + rowH / 2) + 0.5;
      const text = fmtNotional(notional);
      const tw = ctx.measureText(text).width;
      // 右缘短横 + 数值；贴到右侧放不下时翻到格内左侧
      const fits = xRight + 8 + tw <= P.plotW;
      ctx.strokeStyle = withAlpha(t.accent, 0.9);
      ctx.beginPath();
      ctx.moveTo(fits ? xRight : xRight - 6, yc);
      ctx.lineTo(fits ? xRight + 6 : xRight, yc);
      ctx.stroke();
      ctx.fillStyle = t.fpText;
      ctx.textAlign = fits ? "left" : "right";
      ctx.fillText(text, fits ? xRight + 8 : xRight - 8, yc);
    });
  }

  /** 挂单墙标记：accent 色横线段 + 尺寸标签，锚定到墙所在 bar（找不到贴右缘）。
   *  由 draw() 在热力层之后、足迹格之前调用（热力之上、足迹之下）。 */
  private drawWalls(ctx: DrawBackend, P: HeatLayerParams) {
    const { vis, plotW, plotH } = P;
    const t = P.t;
    const visTimes = new Map<number, number>();
    for (let i = 0; i < vis.length; i++) visTimes.set(vis[i].time, i);
    const y = (price: number) => plotH - ((price - P.lo) / (P.hi - P.lo)) * plotH;
    const top = this.walls.slice().sort((a, b) => b[2] - a[2]);
    const barW = this.barW;
    for (const [ts, price, size] of top) {
      const yy = y(price);
      if (!Number.isFinite(yy) || yy < 0 || yy > plotH) continue;
      const barIdx = visTimes.get(ts);
      const cx = barIdx !== undefined ? P.xAt(barIdx) + barW / 2 : plotW - barW / 2;
      const span = Math.min(plotW, Math.max(24, barW * 2));
      ctx.strokeStyle = withAlpha(t.accent, 0.85);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, cx - span / 2), yy);
      ctx.lineTo(Math.min(plotW, cx + span / 2), yy);
      ctx.stroke();
      ctx.fillStyle = withAlpha(t.accent, 0.9);
      ctx.font = "9px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`墙 ${Math.round(size)}`, Math.min(plotW - 44, cx + span / 2 + 3), yy - 4);
    }
  }

  /* ---------- CERE-338：Depth Profile / Wall Signals / Magnifier ---------- */

  /** 热图列视图（墙检测 / 深度聚合共用）：一 slot 一列，与 renderHeatLayer 同一排布与价格钳制。
   *  每 bar 模式：列 = 该 bar 的热图列（无列 / 退化 bar → 空占位），traded = bar low..high，priceLo/Hi = ±1.5 tick 钳制；
   *  网格模式：列 = ring 可见切片，traded = 该列 lastPrice。 */
  private heatWallColumns(P: HeatLayerParams, g: HeatGeom): WallColumn[] {
    const out: WallColumn[] = [];
    if (g.mode !== "bar") {
      for (let ci = g.startIdx; ci < this.heatBuffer.size; ci++) {
        const col = this.heatBuffer.at(ci);
        const last = col?.lastPrice ?? NaN;
        out.push({
          levels: col ? col.levels : EMPTY_HEAT_LEVELS,
          n: col?.n || 1,
          tradedLo: last,
          tradedHi: last,
        });
      }
      return out;
    }
    const tick = this.tick;
    for (let i = 0; i < P.vis.length; i++) {
      const b = P.vis[i];
      const col = this.heatColumnOf(b.time);
      const live = col && col.n > 0 && b.high >= b.low ? col : null;
      out.push({
        levels: live ? live.levels : EMPTY_HEAT_LEVELS,
        n: live ? live.n : 1,
        tradedLo: b.low,
        tradedHi: b.high,
        priceLo: b.low - tick * 1.5,
        priceHi: b.high + tick * 1.5,
      });
    }
    return out;
  }

  /** Wall Signals：列视图 → 阈值（手动 / 自动 p90）→ 墙 · 拉单 · 冰山标记（按数据版本 + 窗口 + 阈值缓存）→ 像素字形 */
  private drawWallSignals(ctx: DrawBackend, P: HeatLayerParams) {
    if (this.heatBuffer.size === 0) return;
    const g = this.heatGeom(P);
    if (g.cols <= 0) return;
    const cols = this.heatWallColumns(P, g);
    const thr = wallThresholdOf(cols, this.wallMinNotional);
    if (!Number.isFinite(thr)) return;
    // 键：数据版本 + 窗口（模式 / 列数 / 首列）+ 进行中 bar 的成交区间（low/high 变 → pulled/吃掉判定变）+ 阈值
    const first = P.vis.length ? P.vis[0].time : g.startIdx;
    const lastBar = P.vis.length ? P.vis[P.vis.length - 1] : null;
    const lastKey = lastBar ? `${lastBar.time}:${lastBar.low}:${lastBar.high}` : "";
    const key = `${this.heatDataVersion}|${g.mode}|${g.cols}|${first}|${lastKey}|${this.tick}|${thr}`;
    let marks: WallMark[];
    if (this.wallMarksCache && this.wallMarksCache.key === key) marks = this.wallMarksCache.marks;
    else {
      marks = detectWallMarks(cols, thr);
      this.wallMarksCache = { key, marks };
    }
    if (!marks.length) return;
    ctx.font = WALL_SIGNAL_FONT;
    const glyphs = layoutWallMarks(marks, {
      slotX: g.slotX,
      slotW: g.slotW,
      rowOf: g.heatRow,
      rowH: g.rowH,
      plotW: P.plotW,
      measure: (s) => ctx.measureText(s).width,
    });
    drawWallMarks(ctx, glyphs);
  }

  /** live 源档位：显式 setHeatmapProfileLiveDepth 优先；否则最近一次 pushBookSample 的簿（按簿身份缓存转换） */
  private liveDepthLevels(): DepthLevel[] {
    if (this.liveDepth) return this.liveDepth;
    const book = this.liveBook;
    if (!book) return [];
    if (!this.liveBookCache || this.liveBookCache.book !== book)
      this.liveBookCache = { book, levels: depthFromBook(book) };
    return this.liveBookCache.levels;
  }

  /** Depth Profile：右缘累计 bid（现价下）/ ask（现价上）；heatmap = 可见列聚合，live = 实时簿，both = live 叠在淡显聚合上（共用归一化分母） */
  private drawDepthProfile(ctx: DrawBackend, P: HeatLayerParams) {
    const { t, vis, lo, hi, plotW } = P;
    const g = this.heatGeom(P);
    const last = this.last > 0 ? this.last : vis.length ? vis[vis.length - 1].close : NaN;
    if (!Number.isFinite(last)) return;
    const lastRow = last >= hi ? -1 : last < lo ? g.rows : g.heatRow(last);
    const src = this.depthProfileSource;
    const heatRows =
      src !== "live" && this.heatBuffer.size > 0 && g.cols > 0
        ? cumulativeDepthRows(
            aggregateHeatDepth(this.heatWallColumns(P, g)),
            lastRow,
            g.heatRow,
            g.rows,
          )
        : null;
    const liveRows =
      src !== "heatmap"
        ? cumulativeDepthRows(this.liveDepthLevels(), lastRow, g.heatRow, g.rows)
        : null;
    const maxCum = maxCumOf(heatRows, liveRows);
    if (!(maxCum > 0)) return;
    const geom = {
      plotW,
      rowH: g.rowH,
      widthPx: profileWidthPx(plotW, this.depthProfileLength),
      maxCum,
    };
    const alpha = profileBrightnessAlpha(this.depthProfileBrightness);
    const colors = { bid: t.up, ask: t.down };
    if (heatRows)
      drawDepthProfile(
        ctx,
        layoutDepthProfile(heatRows, geom).bars,
        colors,
        src === "both" ? alpha * DEPTH_PROFILE_DIM_MUL : alpha,
      );
    if (liveRows) drawDepthProfile(ctx, layoutDepthProfile(liveRows, geom).bars, colors, alpha);
  }

  /** Magnifier 命中：指针 (x, hy) → slot / 行 → 该列该行主导档 → `Price | Time | Depth` 模型；无热图格 → null。
   *  tick 模式（CERE-342）传 tick 视图（lo / hi = 行网格），Time 写 `HH:MM:SS` */
  private heatMagnifierModel(
    x: number,
    hy: number,
    v: Pick<MainView, "vis" | "lo" | "hi" | "plotW" | "plotH" | "xAt">,
  ): TooltipModel | null {
    if (this.heatBuffer.size === 0) return null;
    const { vis, lo, hi, plotW, plotH, xAt } = v;
    const g = this.heatGeom({ dpr: 1, t: this.theme, vis, lo, hi, plotW, plotH, xAt });
    if (g.cols <= 0) return null;
    const row = Math.floor(hy / g.rowH);
    if (row < 0 || row >= g.rows) return null;
    let col: HeatColumn | null;
    let time: number;
    let range: { priceLo?: number; priceHi?: number } = {};
    if (g.mode !== "bar") {
      const slot = Math.floor((x - g.x0) / g.slotW);
      if (slot < 0 || slot >= g.cols) return null;
      col = this.heatBuffer.at(g.startIdx + slot);
      if (!col) return null;
      time = col.ts;
    } else {
      const i = Math.floor(vis.length - (plotW - x) / this.barW);
      const b = vis[i];
      if (!b || !(b.high >= b.low)) return null;
      col = this.heatColumnOf(b.time);
      if (!col || !col.n) return null;
      time = b.time;
      range = { priceLo: b.low - this.tick * 1.5, priceHi: b.high + this.tick * 1.5 };
    }
    const hit = findHeatCell(col.levels, col.n || 1, row, g.heatRow, range);
    if (!hit) return null;
    return buildMagnifierModel(
      magnifierText({
        price: hit.price,
        tick: this.tick,
        time,
        depth: hit.depth,
        unit: this.heatmapDepthUnit,
        ...(g.mode === "tick" ? { timeLabel: tickTimeLabel } : {}),
      }),
    );
  }

  /* ---------- Phase 4.1 绘图 ---------- */

  /** 手柄命中半径（px）：draw-mode 下点按距锚点 ≤ 此值视为拖手柄 */
  private static HANDLE_HIT_RADIUS = 6;

  /**
   * 当前可见窗口的几何（指针事件侧重建，必须与 draw() 的窗口计算保持逐字段一致——
   * 平移/缩放只经 setOptions/手势改 barW 与 offset，此处的 lo/hi/vis 重算结果即 draw() 同款）。
   */
  private currentView(): {
    vis: FootprintBar[];
    lo: number;
    hi: number;
    plotW: number;
    plotH: number;
    barW: number;
    xAt: (i: number) => number;
    y: (price: number) => number;
    priceAtPx: (yPx: number) => number;
    timeAtPx: (x: number) => number | null;
    /** CERE-342 tick 模式：time → x 按列 snapshot 时间（缺省 = 按 bar 槽位插值 xForTime） */
    xForTime?: (time: number) => number | null;
  } | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const L = this.layoutOf(w, h);
    const plotW = L.plotW - this.sideProfilePx(L.plotW); // CERE-332：与 computeMainView 同一绘图区右缘（绘图层 time↔x 映射一致）
    const plotH = L.mainH;
    const bars = this.bars;
    if (!bars.length || plotW < 40 || plotH < 40) return null;
    const visCount = Math.min(bars.length, Math.ceil(plotW / this.barW));
    const endIdx = bars.length - this.offset;
    const startIdx = Math.max(0, endIdx - visCount);
    const vis = bars.slice(startIdx, endIdx);
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of vis) {
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low;
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high;
    }
    if (Number.isFinite(this.last) && this.last > 0) {
      lo = Math.min(lo, this.last);
      hi = Math.max(hi, this.last);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    // 命中测试必须和画面用同一个窗口，否则鼠标位置与画出来的行会错位
    const hitWin = this.stablePriceWindow(lo, hi, plotH, false);
    lo = hitWin.lo;
    hi = hitWin.hi;
    const barW = this.barW;
    const xAt = (i: number) => plotW - (vis.length - i) * barW;
    // CERE-342 Tick · Heatmap：price ↔ y 走上一帧的行网格，time ↔ x 走列 snapshot 时间（绘图锚点 / 手柄命中落在 tick 列上）
    const tg = this.chartType === "tickHeatmap" ? this.tickGrid : null;
    if (tg) {
      const cl = this.tickColumnLayout(plotW);
      const tsAt = this.tickTsAt(cl);
      return {
        vis,
        lo: tg.lo,
        hi: tg.hi,
        plotW,
        plotH,
        barW,
        xAt,
        y: tg.y,
        priceAtPx: tg.priceAt,
        timeAtPx: (x) => tickTimeAtX(x, tsAt, cl),
        xForTime: (time) => tickXForTime(time, tsAt, cl),
      };
    }
    const y = (price: number) => plotH - ((price - lo) / (hi - lo)) * plotH;
    const priceAtPx = (yPx: number) => hi - (yPx / plotH) * (hi - lo);
    const timeAtPx = (x: number): number | null => {
      if (x < 0 || x > plotW) return null;
      const idxF = vis.length - (plotW - x) / barW;
      if (idxF < 0) return vis[0]?.time ?? null;
      if (idxF > vis.length - 1) return vis[vis.length - 1]?.time ?? null;
      const i0 = Math.max(0, Math.floor(idxF));
      const i1 = Math.min(vis.length - 1, Math.ceil(idxF));
      if (i0 === i1) return vis[i0]?.time ?? null;
      const t0 = vis[i0].time;
      const t1 = vis[i1].time;
      return t0 + (t1 - t0) * (idxF - i0);
    };
    return { vis, lo, hi, plotW, plotH, barW, xAt, y, priceAtPx, timeAtPx };
  }

  /** time → x（px）：按可见 bar 的等间距槽位插值（bar 中心代表该 bar 的 time）。 */
  private xForTime(
    time: number,
    v: { vis: FootprintBar[]; xAt: (i: number) => number; barW: number },
  ): number | null {
    const { vis, xAt, barW } = v;
    if (vis.length === 0) return null;
    if (time <= vis[0].time) return xAt(0) + barW / 2;
    if (time >= vis[vis.length - 1].time) return xAt(vis.length - 1) + barW / 2;
    let lo = 0;
    let hi = vis.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (vis[mid].time <= time) lo = mid;
      else hi = mid;
    }
    const t0 = vis[lo].time;
    const t1 = vis[hi].time;
    if (t1 === t0) return xAt(lo) + barW / 2;
    const frac = (time - t0) / (t1 - t0);
    return xAt(lo) + barW / 2 + (xAt(hi) - xAt(lo)) * frac;
  }

  /** 通知宿主 drawings 变更（画线完成/清除/导入/手柄拖拽提交时触发，用于持久化）。 */
  private notifyDrawingsChange() {
    this.onDrawingsChange?.(this.exportDrawings());
  }

  /** draw-mode 下的 pointerdown：拖手柄 / 续 draft 第二锚点 / 新放置。 */
  private handleDrawModePointerDown(p: { x: number; y: number }, e: PointerEvent) {
    const tool = this.drawMode;
    if (!tool) return;
    const v = this.currentView();
    if (!v) return;
    if (p.x < 0 || p.x > v.plotW || p.y < 0 || p.y > v.plotH) return; // 轴区不落锚点
    const mappers: DrawingMappers = {
      xForTime: v.xForTime ?? ((t) => this.xForTime(t, v)),
      yForPrice: (price) => v.y(price),
    };
    const time = v.timeAtPx(p.x);
    const price = v.priceAtPx(p.y);
    if (time === null || price === null) return;

    // 1) 既有锚点手柄：进入拖拽（draw-mode 下也可编辑历史图形）
    const hit = hitTestDrawings(
      this.drawings,
      p.x,
      p.y,
      mappers,
      OrderflowChartEngine.HANDLE_HIT_RADIUS,
    );
    if (hit && hit.anchorIndex >= 0) {
      this.dragHandle = { drawingId: hit.drawing.id, anchorIndex: hit.anchorIndex };
      this.dragHandlePointerId = e.pointerId;
      this.tryCapture(e);
      return;
    }

    const anchor: OfcDrawingAnchor = { time, price };

    // 2) 进行中的 draft：trendline 第二锚点完成；其余类型不应有遗留 draft，直接丢弃
    if (this.draft) {
      if (this.draft.type === "trendline" && this.draft.anchors.length === 1) {
        const completed: OfcDrawing = { ...this.draft, anchors: [this.draft.anchors[0], anchor] };
        this.drawings.push(completed);
        this.draft = null;
        this.draftPreview = null;
        this.notifyDrawingsChange();
        this.invalidate();
        return;
      }
      this.draft = null;
      this.draftPreview = null;
      this.invalidate();
      return;
    }

    // 3) 新放置：trendline 落首锚点等第二击；其余单击即完成
    const draft: OfcDrawing = {
      id: `ofc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      type: tool,
      anchors: [anchor],
      createdAt: Date.now() / 1000,
    };
    if (tool === "trendline") {
      this.draft = draft;
    } else {
      this.drawings.push(draft);
      this.notifyDrawingsChange();
    }
    this.invalidate();
  }

  /** Esc：先取消未完成 draft，再退出 draw-mode。
   *  1-7（指针悬停在本画布上、无修饰键、焦点不在输入框时）：切换 clusterKind，顺序 = CLUSTER_KIND_ORDER（CERE-329 菜单顺序）。 */
  /** CERE-336：Alt 按住 → cell tooltip（松开回 bar）；只在指针悬停本画布时重画 */
  private onKeyUp = (e: KeyboardEvent) => {
    if (e.key === "Alt" && this.altHeld) {
      this.altHeld = false;
      if (this.hover) this.invalidate();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Alt") {
      if (!this.altHeld) {
        this.altHeld = true;
        if (this.hover) this.invalidate();
      }
      return;
    }
    if (
      e.key >= "1" &&
      e.key <= "7" &&
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      if (!this.hover) return;
      const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable)
        return;
      const next = CLUSTER_KIND_ORDER[Number(e.key) - 1];
      if (!next) return;
      if (next !== this.clusterKind) {
        this.clusterKind = next;
        this.onClusterKindChange?.(next);
        this.invalidate();
      }
      return;
    }
    if (e.key !== "Escape") return;
    if (this.draft) {
      this.draft = null;
      this.draftPreview = null;
      this.invalidate();
      return;
    }
    if (this.drawMode) {
      this.cancelDrawing();
    }
  };

  /** draw() 的绘图层 seam：footprint 之上、十字光标之下；含 draft 预览与 draw-mode 手柄。 */
  private renderDrawingsLayer(
    ctx: DrawBackend,
    v: {
      vis: FootprintBar[];
      lo: number;
      hi: number;
      plotW: number;
      plotH: number;
      xAt: (i: number) => number;
      y: (price: number) => number;
      barW: number;
    },
    /** CERE-342 tick 模式：time → x 按列 snapshot 时间（缺省按 bar 槽位插值） */
    xForTime?: (time: number) => number | null,
  ) {
    if (!this.drawings.length && !this.draft) return;
    const mappers: DrawingMappers = {
      xForTime: xForTime ?? ((t) => this.xForTime(t, v)),
      yForPrice: (price) => v.y(price),
      priceFmt: (p) => fmt(p, this.tick),
    };
    const clip = { x: 0, y: 0, w: v.plotW, h: v.plotH };
    renderDrawingLayer(ctx, this.drawings, mappers, this.theme, this.drawingStyle, clip);
    if (this.draft) {
      const preview = this.draftPreview
        ? { ...this.draft, anchors: [this.draft.anchors[0], this.draftPreview] }
        : this.draft;
      renderDrawingLayer(
        ctx,
        [preview],
        mappers,
        this.theme,
        { ...this.drawingStyle, lineDash: [4, 4] },
        clip,
      );
    }
    if (this.drawMode) {
      renderDrawingHandles(ctx, this.drawings, mappers, this.theme);
    }
  }
}
