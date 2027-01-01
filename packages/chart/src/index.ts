// SPDX-License-Identifier: AGPL-3.0-only
// 公开出口：包外只从这里引入（门禁里由 dependency-cruiser 把关）。

export { createChart } from './api/create-chart'
/** 单击 / 双击事件里 hovered 以它开头就是点中了成交箭头，后面是 FillMarker.id。 */
export { FILL_MARKER_HIT } from './primitives/fill-markers'
export type { ChartApi, SeriesApi, SeriesDataApi } from './api/chart-api'
export {
  attachDatafeed,
  type Adjust,
  type AttachOptions,
  type BarsRequest,
  type OfflineData,
  type Datafeed,
  type DatafeedHandle,
  type DepthHistoryRequest,
  type DepthLevel,
  type DepthSnapshot,
  type DepthUpdate,
  type FeedStatus,
  type FeedStatusListener,
  type HistoryReach,
  type Liquidation,
  type OrderEvent,
  type Quote,
  type Trade,
  type TradesRequest,
  type VolumeAtPriceRequest,
  type RecordedBars,
  type TradeBarsRequest,
  type TradeCoverage,
  type TradeCoverageRequest,
} from './data/datafeed'
export { attachBidAsk } from './data/attach-bid-ask'
export { OrderBook } from './data/order-book'
export { tradeBars, type BarProgress, type TradeBarOptions, type TradeBarRule, type TradeBars } from './data/trade-bars'
export { heikinAshi, inferPrecision, type UpdateKind } from './model/bars'
export { formatAxisPrice, formatValue } from './model/format'
export {
  HEAT_LUT_SIZE,
  heatColor,
  heatLut,
  heatPosition,
  paletteColor,
  type HeatStop,
  type Rgb,
} from './model/heat-color'
export { HEAT_ROWS, HEAT_TILE_COLUMNS, HEAT_UNWRITTEN, HeatGrid, type HeatTile } from './model/heat-grid'
export { COLLAPSED_HEIGHT, NO_PANE_LAYOUT, type PaneChange, type PaneInfo, type PaneLayout } from './model/panes'
export { ADDED_SERIES_TYPES, DEFAULT_SERIES_OPTIONS, type AddedSeriesType, type SeriesOptions } from './model/series'
export { DAY_MS, dayBreakIndices, previousDayClose, utcDayStart } from './model/session'
export { barEndTime } from './studies/bar-time'
export {
  formatUtcOffset,
  isValidTimeZone,
  zoneOffsetMs,
  zonedParts,
  zonedWallToTime,
  type TimeZoneMode,
  type WallClock,
  type ZonedParts,
} from './model/zone'
export { DEFAULT_LABELS, type ChartLabelId, type ChartLabels, type StudyLabelId } from './model/labels'
export {
  barTimeParts,
  formatBarTime,
  formatCrosshairTime,
  formatDate,
  formatTimeOfDay,
  TimeMarks,
  type BarTimeParts,
  type TimeTick,
} from './model/time-ticks'
export {
  DATE_FORMAT_IDS,
  DEFAULT_COLORS,
  DEFAULT_FOOTPRINT,
  DEFAULT_OPTIONS,
  DEFAULT_ORDER_FLOW,
  DEFAULT_TIME_FORMAT,
  DEFAULT_TPO,
  BIG_ORDER,
  ORDER_SIZE,
  PRICE_VOLUME,
  SPREAD,
  priceVolumeRows,
  SERIES_TYPES,
  type AxisLabelMode,
  type Bar,
  type BidAsk,
  type ButtonsMode,
  type WheelMode,
  type ChartColors,
  type ChartMouseEvent,
  type ChartOptions,
  type StudyMarket,
  type PriceLimitSpan,
  type LegendBox,
  type ChartRegion,
  type FillMarker,
  type MarkInfo,
  type SeriesMarker,
  type SeriesMarkerPosition,
  type SeriesMarkerShape,
  type TimescaleMark,
  type TimescaleGroupStyle,
  type TipLine,
  type TipRun,
  type Tooltip,
  type TradeLink,
  type CrosshairEvent,
  type CrosshairMode,
  type CrosshairSnap,
  type DateFormat,
  type DeepPartial,
  type ExternalCrosshair,
  type FootprintColors,
  type FootprintContent,
  type FootprintMode,
  type FootprintOptions,
  type GridMode,
  type HourFormat,
  type LineStyle,
  type Localization,
  type MaximaMode,
  type OrderFlowOptions,
  type PriceScaleMode,
  type PriceVolume,
  type PriceVolumes,
  type Spreads,
  type ScaleSide,
  type SeriesType,
  type TimeFormat,
  type TpoOptions,
  type PriceRange,
  type VisibleRangeEvent,
} from './model/types'
export { tooltipText } from './primitives/hover-tip'
export { TIMESCALE_BAND, timescaleGroupIds } from './primitives/timescale-marks'
export { eventFlagTarget, eventFlagsPrimitive, type EventFlagItem } from './primitives/event-flags'
export { parseDrawings } from './drawings/serialize'
export { applyOpacity, hexToRgb, parseColor } from './drawings/color'
export {
  defaultStyleFor,
  ELLIOTT_DEFAULT_DEGREE,
  ELLIOTT_DEGREE_NAMES,
  factoryStyleFor,
  FIB_CIRCLE_LEVEL_DEFAULTS,
  FIB_LEVEL_DEFAULTS,
  FIB_TIMEZONE_LEVEL_DEFAULTS,
  FIB_TREND_LINE_DEFAULT,
  FIB_WEDGE_LEVEL_DEFAULTS,
  FIB_WEDGE_TREND_LINE_DEFAULT,
  findOverlaySpec,
  GANN_ARC_DEFAULTS,
  GANN_BOX_LEVEL_DEFAULTS,
  GANN_FAN_DEFAULTS,
  GANN_FAN_LEVEL_DEFAULTS,
  GANN_LEVEL_DEFAULTS,
  GHOST_CANDLE_DEFAULTS,
  OVERLAY_SPECS,
  PARALLEL_CHANNEL_LEVEL_DEFAULTS,
  PITCHFAN_LEVEL_DEFAULTS,
  PITCHFORK_LEVEL_DEFAULTS,
  REGRESSION_LINE_DEFAULTS,
  setDefaultStyleOverride,
  SPEED_ARC_LEVEL_DEFAULTS,
  SPEED_FAN_GRID_DEFAULT,
  SPEED_FAN_LEVEL_DEFAULTS,
  TREND_FIB_TIME_LEVEL_DEFAULTS,
  TREND_FIB_TIME_TREND_DEFAULT,
  volumeProfileStyle,
  VWAP_BAND_DEFAULTS,
} from './drawings/specs'
export { vwapBandLine } from './drawings/kinds/data-series'
export {
  levelFromPrice,
  POSITION_DEFAULTS,
  POSITION_STATS,
  positionLevels,
  positionRiskSize,
  positionStatOn,
  reversePosition,
} from './drawings/kinds/position'
export { DEFAULT_VISIBILITY } from './drawings/types'
export { paintLabelBox } from './render/canvas'
export type { Coords } from './drawings/coords'
export type {
  DataPoint,
  Drawing,
  DrawingKind,
  DrawingStyle,
  GannLine,
  GannRatioLine,
  GhostCandleStyle,
  IntervalVisibility,
  LevelDef,
  PositionStatKey,
  RegressionLine,
  UnitVisibility,
  VolumeProfileStyle,
} from './drawings/types'
export { cacheImage, setImageReader, type LoadedImage } from './drawings/kinds/images'
export { isAnchorable } from './drawings/interact/anchor'
export { tableNextCell, type TableCellRef, type TableUi } from './drawings/kinds/table'
export type { NewDrawing } from './drawings/types'
export {
  DRAWING_HIT,
  drawingLayer,
  type DrawingLayer,
  type DrawingLayerOptions,
  type MagnetMode,
  type TableOp,
} from './primitives/drawings'
export type {
  PriceLine,
  PriceLineButton,
  PriceLineChip,
  PriceLineDragEvent,
  PriceLineGhost,
  PriceLineInput,
  PriceLineOptions,
} from './primitives/price-line'
export type {
  ChartPrimitive,
  PrimitiveAxisLabel,
  PrimitiveDrag,
  PrimitiveHit,
  PrimitiveHost,
  PrimitiveLayer,
  PrimitiveScope,
  StudyShapeBox,
} from './primitives/primitive'
export {
  computeKeyLevels,
  KEY_LEVEL_GROUPS,
  nearbyLevels,
  type KeyLevel,
  type KeyLevelGroup,
  type KeyLevelOptions,
  type KeyLevels,
  type KeyLevelSide,
  type KeyLevelStrength,
  type NearbyLevel,
} from './studies/key-levels'
export { limitDays, type LimitDay, type LimitKind } from './studies/limit-board'
export { PINE_CATALOG, type PineInfo } from './studies/pine/meta'
export { loadPineStudies } from './studies/pine'
export { loadCommunityStudies } from './studies/pine/community'
export { subscribeStudyModules } from './studies/pine/subscribe'
export { computeStudy, needsTrades, resolveInputs, STUDIES, studyDef } from './studies/registry'
export { linePrices, lineShapeOf } from './drawings/line-geometry'
export { studyAhead, watchBlock, watchKeys, watchSeries, type WatchBlock } from './studies/watch-series'
export { drawingMarks, type DrawnBox, type DrawnLabel, type DrawnLine, type Drawings } from './studies/drawings'
export { sourceOptions, studyInputList, studyLabelId, studyPlotTitle, studyShortName } from './studies/study-labels'
export {
  SOURCES,
  type HudAnchor,
  type HudColor,
  type HudTile,
  type MarkRect,
  type MarkText,
  type MarkSegment,
  type Source,
  type StudyData,
  type StudyDef,
  type StudyInput,
  type StudyInputs,
  type StudyHud,
  type StudyInputsEvent,
  type StudyMarks,
  type StudyOutput,
  type StudyReadout,
  type StudySpec,
  type StudyTable,
  type TableFormat,
  type TableRow,
} from './studies/types'
