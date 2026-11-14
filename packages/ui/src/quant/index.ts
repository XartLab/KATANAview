// SPDX-License-Identifier: MIT
// @katanaview/ui/quant 的出口：量化领域的展示件与格式化函数（#1862）。只依赖包里下层（lib、primitives、patterns），不依赖行情、图表包与应用；
// 品种、价格精度、小数位、单位由调用方传最小的普通类型。纯函数另有 `@katanaview/ui/quant/format` 出口（不带 React，画布与 Worker 里用）。
export { ChangeText } from './change-text'
export { DecimalField, type DecimalFieldProps } from './decimal-field'
export { PnlText } from './pnl-text'
export * from './format'

// 第二批（#1929）：KPI 瓦片、仪表、订单流仪表行、状态带、必要条件块。
export { SparkTile, type SparkTileProps, type SparkTileState } from './spark-tile'
export { Meter, type MeterDisplay, type MeterProps, type MeterTone } from './meter'
export {
  FlowGauges,
  type FlowCellState,
  type FlowDivergenceGauge,
  type FlowDomGauge,
  type FlowGaugeData,
  type FlowGaugesProps,
  type FlowSignedGauge,
} from './flow-gauges'
export {
  RegimeBand,
  RegimeStrip,
  type RegimeBandProps,
  type RegimeColor,
  type RegimeSegment,
  type RegimeState,
  type RegimeStripProps,
} from './regime-strip'
export {
  ConsensusBlock,
  countConsensus,
  type ConsensusBlockProps,
  type ConsensusParty,
  type ConsensusState,
  type ConsensusVerdict,
} from './consensus-block'
