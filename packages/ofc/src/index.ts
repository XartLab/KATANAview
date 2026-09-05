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
export { computeCvd, type CvdPoint } from './cvd'
export { layoutFootprintBar, lodOf, FOOTPRINT_FONT_PX, FOOTPRINT_FONT_FAMILY } from './render/footprint-layout'
export type { FootprintBarGeom, FootprintBarInput, FootprintBarLayout, FootprintLayoutOpts, FootprintLod, FpFill, FpOutline, FpText } from './render/footprint-layout'
export { layoutPanes, PANE_DIVIDER_H, PANE_MIN_H, PANE_MAX_RATIO } from './render/panes'
export type { OfcLayout, OfcPane, PaneKind } from './render/panes'
export {
  computeSignals,
  computeAtr,
  detectAbsorption,
  detectDivergence,
  detectExhaustion,
  detectHvn,
  detectImbalanceStacks,
  detectUnfinishedAuction,
  DEFAULT_SIGNAL_OPTIONS,
  type Signal,
  type SignalKind,
  type SignalOptions,
} from './signals'
export { FOOTPRINT_PALETTES, OFC_DEFAULT_OPTIONS, resolveOptions, type CellShape, type FootprintColors, type FootprintFontSize, type OfcOptions, type VolumeColoring, type VolumeUnit } from './options'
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
