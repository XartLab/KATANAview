// @katana/ofc public surface

export { OrderflowChartEngine } from './engine'

export type { BigPrint, EngineTheme, FootprintBar, FootprintLevel, OrderBook, PrintInput } from './types'
export { OFC_DEFAULT_OPTIONS, resolveOptions, type OfcOptions } from './options'
export { NOOP_TELEMETRY, type RendererDebugStats, type TelemetrySink } from './telemetry'
export { deriveTick, niceSteps } from './scale'
export {
  HeatmapRingBuffer,
  IntensityScaler,
  addLevel,
  addLevelMax,
  intensityToAlpha,
  type HeatLevel,
  type HeatColumn,
  type HeatmapRingStats,
  type IntensityMode,
} from './heatmap'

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
