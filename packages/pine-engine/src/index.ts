// SPDX-License-Identifier: AGPL-3.0-only
/**
 * `@katanaview/pine-engine` Node 原生模块加载入口（NAPI-RS）。
 * 二进制产物未构建时返回 `null`，由上层本机服务返回不可用并由前端透明回退到浏览器 WASM Worker。
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface PineCudaProbe {
  readonly compiledWithCuda: boolean
  readonly cudaAvailable: boolean
  readonly deviceName?: string
  readonly totalVramBytes?: number
  readonly freeVramBytes?: number
  readonly computeCapability?: string
  readonly reason?: string
}

export interface PineSweepCell {
  readonly net: number
  readonly trades: number
  readonly drawdown: number
}

export interface PineSweepItemResult {
  readonly index: number
  readonly cell: PineSweepCell | null
}

export interface PineSweepChunkOutput {
  readonly backend: string
  readonly deviceName?: string
  readonly items: readonly PineSweepItemResult[]
  readonly cancelled: boolean
}

export interface PineCancelToken {
  cancel(): void
  isCancelled(): boolean
}

export interface PineSweepSession {
  backendHint(): string
  deviceName(): string | null
  recommendedChunkSize(): number
  runChunk(
    indices: number[],
    sourceIndices: number[],
    inputsJson: string[],
    cancel?: PineCancelToken | null,
  ): Promise<PineSweepChunkOutput>
}

export type PineObjectiveMetric =
  | 'net_profit'
  | 'return_percent'
  | 'profit_factor'
  | 'net_to_closed_drawdown'
  | 'return_to_max_drawdown'

export type PineWalkForwardMode = 'rolling' | 'anchored'

export type PineOosEvaluationMode = 'standalone' | 'continuous_from_train'

export interface PineParamAxis {
  readonly id: string
  readonly values: readonly (number | boolean | string)[]
}

export interface PineGridNdOptions {
  readonly axes: readonly PineParamAxis[]
  readonly objective?: PineObjectiveMetric
  readonly minTrades?: number
  readonly maxDrawdownPercent?: number
  readonly topK?: number
  readonly verifyTopUpstream?: boolean
  readonly useCuda?: boolean
  readonly includeAllCells?: boolean
  readonly maxCombinations?: number
}

export interface PineWalkForwardOptions {
  readonly axes: readonly PineParamAxis[]
  readonly mode?: PineWalkForwardMode
  readonly oosMode?: PineOosEvaluationMode
  readonly trainBars: number
  readonly testBars: number
  readonly stepBars?: number
  readonly purgeBars?: number
  readonly maxFolds?: number
  readonly objective?: PineObjectiveMetric
  readonly minTrades?: number
  readonly maxDrawdownPercent?: number
  readonly topK?: number
  readonly verifyTopUpstream?: boolean
  readonly useCuda?: boolean
  readonly maxCombinations?: number
}

export interface PineWindowSummary {
  readonly initial_capital: number
  readonly net_profit: number
  readonly return_percent: number
  readonly final_equity: number
  readonly max_drawdown: number
  readonly max_drawdown_percent: number
  readonly closed_trade_drawdown: number
  readonly closed_trades_count: number
  readonly win_trades: number
  readonly loss_trades: number
  readonly gross_profit: number
  readonly gross_loss: number
  readonly profit_factor: number
  readonly score: number
  readonly verified_upstream: boolean
}

export interface PineParamBindingRecord {
  readonly id: string
  readonly value: unknown
}

export interface PineGridCandidate {
  readonly combo_index: number
  readonly params: readonly PineParamBindingRecord[]
  readonly metrics: PineWindowSummary
  readonly qualified: boolean
}

export interface PineGridCellCompact {
  readonly combo_index: number
  readonly net_profit: number
  readonly return_percent: number
  readonly closed_trades_count: number
  readonly max_drawdown_percent: number
  readonly closed_trade_drawdown: number
  readonly score: number
  readonly qualified: boolean
}

export interface PineGridSweepReport {
  readonly axis_ids: readonly string[]
  readonly axis_sizes: readonly number[]
  readonly total_combinations: number
  readonly qualified_combinations: number
  readonly backend: string
  readonly device_name: string | null
  readonly top: readonly PineGridCandidate[]
  readonly cells: readonly PineGridCellCompact[] | null
  readonly elapsed_ms: number
  readonly cancelled: boolean
}

export interface PineWalkForwardFoldBounds {
  readonly fold_index: number
  readonly train_start: number
  readonly train_end: number
  readonly test_start: number
  readonly test_end: number
}

export interface PineWalkForwardFoldResult {
  readonly bounds: PineWalkForwardFoldBounds
  readonly selected_combo_index: number
  readonly selected_params: readonly PineParamBindingRecord[]
  readonly qualified_candidates: number
  readonly is_metrics: PineWindowSummary
  readonly oos_metrics: PineWindowSummary
  readonly top_is_candidates: readonly PineGridCandidate[]
  readonly fold_wfe: number | null
  readonly backend: string
  readonly is_elapsed_ms: number
  readonly oos_elapsed_ms: number
}

export interface PineParamStabilityEntry {
  readonly id: string
  readonly unique_values: number
  readonly transitions: number
  readonly stability_ratio: number
}

export interface PineWalkForwardReport {
  readonly mode: PineWalkForwardMode
  readonly oos_mode: PineOosEvaluationMode
  readonly objective: PineObjectiveMetric
  readonly axis_ids: readonly string[]
  readonly axis_sizes: readonly number[]
  readonly total_combinations: number
  readonly folds: readonly PineWalkForwardFoldResult[]
  readonly stitched_oos_net_profit: number
  readonly stitched_oos_return_percent: number
  readonly stitched_oos_max_drawdown_percent: number
  readonly stitched_oos_trades: number
  readonly stitched_oos_win_trades: number
  readonly stitched_oos_loss_trades: number
  readonly profitable_folds: number
  readonly total_folds: number
  readonly mean_is_return_percent: number
  readonly mean_oos_return_percent: number
  readonly walk_forward_efficiency: number | null
  readonly parameter_stability: readonly PineParamStabilityEntry[]
  readonly backend: string
  readonly device_name: string | null
  readonly compile_ms: number
  readonly total_is_ms: number
  readonly total_oos_ms: number
  readonly total_ms: number
  readonly cancelled: boolean
}

export interface PineNativeEngine {
  probeCuda(): PineCudaProbe
  createCancelToken(): PineCancelToken
  createSweepSession(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    sources: string[],
    useCuda?: boolean,
  ): PineSweepSession
  runGridNd(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    options: PineGridNdOptions,
    cancel?: PineCancelToken | null,
  ): Promise<PineGridSweepReport>
  runWalkForward(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    options: PineWalkForwardOptions,
    cancel?: PineCancelToken | null,
  ): Promise<PineWalkForwardReport>
}

interface RawNativeBinding {
  probeCuda(): PineCudaProbe
  NativeCancelToken: new () => PineCancelToken
  NativePineSweepSession: new (
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    sources: string[],
    useCuda?: boolean,
  ) => PineSweepSession
  runPineGridNd(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    configJson: string,
    cancel?: PineCancelToken | null,
  ): Promise<string>
  runPineWalkForward(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    configJson: string,
    cancel?: PineCancelToken | null,
  ): Promise<string>
}

let cached: PineNativeEngine | null | undefined

function tryLoadRaw(): RawNativeBinding | null {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidate = resolve(here, '..', 'native', `pine-engine.${process.platform}-${process.arch}.node`)
  if (!existsSync(candidate)) return null
  try {
    const req = createRequire(import.meta.url)
    return req(candidate) as RawNativeBinding
  } catch {
    return null
  }
}

/** 加载已编译的 Rust/CUDA NAPI-RS 模块；未构建或当前平台不可用时返回 `null`。 */
export function loadNativePineEngine(): PineNativeEngine | null {
  if (cached !== undefined) return cached
  const raw = tryLoadRaw()
  if (!raw) {
    cached = null
    return null
  }
  cached = {
    probeCuda: () => raw.probeCuda(),
    createCancelToken: () => new raw.NativeCancelToken(),
    createSweepSession: (bars, intervalMs, tick, sources, useCuda) =>
      new raw.NativePineSweepSession(bars, intervalMs, tick, sources, useCuda),
    runGridNd: async (bars, intervalMs, tick, source, options, cancel) => {
      const json = await raw.runPineGridNd(bars, intervalMs, tick, source, JSON.stringify(options), cancel ?? null)
      return JSON.parse(json) as PineGridSweepReport
    },
    runWalkForward: async (bars, intervalMs, tick, source, options, cancel) => {
      const json = await raw.runPineWalkForward(bars, intervalMs, tick, source, JSON.stringify(options), cancel ?? null)
      return JSON.parse(json) as PineWalkForwardReport
    },
  }
  return cached
}
