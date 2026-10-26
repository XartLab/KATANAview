// SPDX-License-Identifier: AGPL-3.0-only
// 公开出口：包外只从这里引入（门禁里由 dependency-cruiser 把关）。

export { createChart } from './api/create-chart'
export type { ChartApi, SeriesApi, SeriesDataApi } from './api/chart-api'
export {
  attachDatafeed,
  type AttachOptions,
  type BarsRequest,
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
  type Quote,
  type Trade,
  type TradesRequest,
  type VolumeAtPriceRequest,
} from './data/datafeed'
export { attachBidAsk } from './data/attach-bid-ask'
export { OrderBook } from './data/order-book'
export { tradeBars, type BarProgress, type TradeBarRule, type TradeBars } from './data/trade-bars'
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
export { DAY_MS, barEndTime, dayBreakIndices, previousDayClose, utcDayStart } from './model/session'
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
export {
  barTimeParts,
  formatBarTime,
  formatCrosshairTime,
  formatDate,
  formatTimeOfDay,
  type BarTimeParts,
} from './model/time-ticks'
export {
  DATE_FORMAT_IDS,
  DEFAULT_COLORS,
  DEFAULT_FOOTPRINT,
  DEFAULT_OPTIONS,
  DEFAULT_ORDER_FLOW,
  DEFAULT_TIME_FORMAT,
  DEFAULT_TPO,
  PRICE_VOLUME,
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
  type LegendBox,
  type ChartRegion,
  type FillMarker,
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
  type MaximaMode,
  type OrderFlowOptions,
  type PriceScaleMode,
  type PriceVolume,
  type PriceVolumes,
  type ScaleSide,
  type SeriesType,
  type TimeFormat,
  type TpoOptions,
  type PriceRange,
  type VisibleRangeEvent,
} from './model/types'
export { parseDrawings } from './drawings/serialize'
export { applyOpacity, hexToRgb, parseColor } from './drawings/color'
export {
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
} from './drawings/specs'
export type { Drawing, DrawingKind, DrawingStyle, GannLine, LevelDef } from './drawings/types'
export { cacheImage, setImageReader, type LoadedImage } from './drawings/kinds/images'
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
  PriceLineChip,
  PriceLineDragEvent,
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
} from './primitives/primitive'
export { PINE_CATALOG, type PineInfo } from './studies/pine'
export { computeStudy, resolveInputs, STUDIES, studyDef } from './studies/registry'
export {
  SOURCES,
  type HudAnchor,
  type HudColor,
  type HudTile,
  type Source,
  type StudyData,
  type StudyDef,
  type StudyInput,
  type StudyInputs,
  type StudyHud,
  type StudyInputsEvent,
  type StudyOutput,
  type StudyReadout,
  type StudySpec,
  type StudyTable,
  type TableFormat,
  type TableRow,
} from './studies/types'
