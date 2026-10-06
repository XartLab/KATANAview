// 公开出口：包外只从这里引入（门禁里由 dependency-cruiser 把关）。

export { createChart } from './api/create-chart'
export type { ChartApi } from './api/chart-api'
export { attachDatafeed, type AttachOptions, type BarsRequest, type Datafeed, type FeedStatus } from './data/datafeed'
export { heikinAshi, inferPrecision } from './model/bars'
export { formatValue } from './model/format'
export type { PaneInfo } from './model/panes'
export { formatCrosshairTime } from './model/time-ticks'
export { DEFAULT_COLORS, DEFAULT_OPTIONS, SERIES_TYPES, type AxisLabelMode, type Bar, type ChartColors, type ChartMouseEvent, type ChartOptions, type CrosshairEvent, type CrosshairMode, type DeepPartial, type GridMode, type LineStyle, type MaximaMode, type PriceScaleMode, type SeriesType, type VisibleRangeEvent } from './model/types'
export type { PriceLine, PriceLineInput, PriceLineOptions } from './primitives/price-line'
export type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveHit, PrimitiveHost, PrimitiveLayer, PrimitiveScope } from './primitives/primitive'
export { computeStudy, resolveInputs, STUDIES, studyDef } from './studies/registry'
export { SOURCES, type Source, type StudyDef, type StudyInput, type StudyInputs, type StudyOutput, type StudyReadout, type StudySpec } from './studies/types'
