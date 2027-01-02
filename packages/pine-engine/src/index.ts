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

export type PineQuantityType = 'fixed' | 'cash' | 'percent_of_equity'

export type PineCommissionType = 'percent' | 'cash_per_order' | 'cash_per_contract'

export type PinePortfolioWeighting = 'equal_weight' | 'custom_weights' | 'inverse_volatility'

/** 运行时策略属性覆盖（免改 Pine 源码，对标 TradingView Properties 面板）。 */
export interface PineStrategyOverrides {
  readonly initialCapital?: number
  readonly quantityType?: PineQuantityType
  readonly quantityValue?: number
  readonly commissionType?: PineCommissionType
  readonly commissionValue?: number
  readonly slippage?: number
  readonly pyramiding?: number
  readonly processOrdersOnClose?: boolean
  readonly marginLong?: number
  readonly marginShort?: number
  readonly backtestFillLimitsAssumption?: number
}

/** 指标预热与交易统计区间分离配置。 */
export interface PineTestWindow {
  readonly startBar?: number
  readonly endBar?: number
  readonly startTime?: number
  readonly endTime?: number
}

export interface PineResolvedWindow {
  readonly total_bars: number
  readonly active_start: number
  readonly active_end: number
  readonly warmup_bars: number
  readonly active_bars: number
}

/** 可选引擎级附加止盈/止损/移动止损/时间止损与限价穿透覆盖（对标 VBT Pro & TradingView）。 */
export interface PineExitOverlayConfig {
  readonly slStopPct?: number
  readonly tpStopPct?: number
  readonly tslStopPct?: number
  readonly tslActivationPct?: number
  readonly tdStopBars?: number
  readonly fillLimitsTicks?: number
}

export interface PineParamAxis {
  readonly id: string
  readonly values: readonly (number | boolean | string)[]
}

export interface PineGridNdOptions {
  readonly axes: readonly PineParamAxis[]
  readonly overrides?: PineStrategyOverrides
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
  readonly overrides?: PineStrategyOverrides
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

// ============================================================================
// V1-Step 1：脚本静态内省 + TradingView 全量三列策略绩效报告
// ============================================================================

export type PineExecutionPath = 'FlatIrCpu' | 'FlatIrCuda' | { readonly UpstreamCpuFallback: unknown }

export interface PineDiagnosticRecord {
  readonly code: string
  readonly severity: string
  readonly message: string
  readonly start_line: number
  readonly start_column: number
  readonly end_line: number
  readonly end_column: number
}

export interface PineStrategySettingsSnapshot {
  readonly initial_capital: number
  readonly quantity_type: string
  readonly quantity_value: number
  readonly commission_type: string
  readonly commission_value: number
  readonly slippage: number
  readonly pyramiding: number
  readonly currency: string | null
  readonly process_orders_on_close: boolean
  readonly calc_on_every_tick: boolean
  readonly margin_long: number
  readonly margin_short: number
  readonly backtest_fill_limits_assumption: number
}

export interface PineDeclarationSummary {
  readonly script_type: string
  readonly title: string
  readonly short_title: string | null
  readonly overlay: boolean
  readonly pine_version: number | null
  readonly strategy_settings: PineStrategySettingsSnapshot | null
}

export interface PineInputDefRecord {
  readonly id: string
  readonly kind: string
  readonly control: string
  readonly title: string | null
  readonly tooltip: string | null
  readonly group: string | null
  readonly inline: string | null
  readonly default_value: unknown
  readonly min: number | null
  readonly max: number | null
  readonly step: number | null
  readonly options: readonly unknown[] | null
  readonly option_titles: readonly string[] | null
  readonly sweepable: boolean
}

export interface PineAccelerationDiagnostics {
  readonly flat_ir_supported: boolean
  readonly cuda_supported: boolean
  readonly execution_tier: string
  readonly fallback_reason: unknown | null
  readonly fallback_message: string | null
  readonly optimization_hint: string | null
  readonly num_instrs: number
  readonly num_regs: number
  readonly num_vars: number
  readonly num_ta_ops: number
  readonly ta_ops_used: readonly string[]
  readonly stripped_visuals: number
  readonly param_count: number
}

export interface PineScriptIntrospection {
  readonly valid: boolean
  readonly diagnostics: readonly PineDiagnosticRecord[]
  readonly declaration: PineDeclarationSummary
  readonly inputs: readonly PineInputDefRecord[]
  readonly acceleration: PineAccelerationDiagnostics
}

export interface PineSideStats {
  readonly total_trades: number
  readonly winning_trades: number
  readonly losing_trades: number
  readonly even_trades: number
  readonly win_rate: number | null
  readonly net_profit: number
  readonly net_profit_percent: number
  readonly gross_profit: number
  readonly gross_loss: number
  readonly profit_factor: number | null
  readonly avg_trade: number | null
  readonly avg_trade_percent: number | null
  readonly avg_win: number | null
  readonly avg_loss: number | null
  readonly win_loss_ratio: number | null
  readonly expectancy: number | null
  readonly largest_win: number
  readonly largest_win_percent: number
  readonly largest_loss: number
  readonly largest_loss_percent: number
  readonly avg_bars_in_trades: number | null
  readonly avg_bars_in_wins: number | null
  readonly avg_bars_in_losses: number | null
  readonly max_consecutive_wins: number
  readonly max_consecutive_losses: number
  readonly total_commission: number
  readonly avg_runup: number | null
  readonly avg_drawdown: number | null
  readonly max_trade_runup: number
  readonly max_trade_drawdown: number
}

export interface PineRiskMetrics {
  readonly initial_capital: number
  readonly final_equity: number
  readonly open_profit: number
  readonly net_profit: number
  readonly total_return: number
  readonly max_drawdown: number
  readonly max_drawdown_percent: number
  readonly max_runup: number
  readonly max_runup_percent: number
  readonly closed_trade_drawdown: number
  readonly periods: number
  readonly per_year: number
  readonly risk_free_percent: number
  readonly annual_return: number | null
  readonly sharpe: number | null
  readonly sortino: number | null
  readonly calmar: number | null
  readonly sqn: number | null
  readonly recovery_factor: number | null
  readonly held_days: number
  readonly low_sample_warning: boolean
}

export interface PineBenchmarkMetrics {
  readonly first_open: number
  readonly last_close: number
  readonly net_profit: number
  readonly total_return: number
  readonly max_drawdown: number
  readonly max_drawdown_percent: number
  readonly annual_return: number | null
  readonly sharpe: number | null
  readonly sortino: number | null
  readonly equity_curve: readonly number[]
}

export interface PineMonthlyReturnRow {
  readonly year: number
  readonly months: readonly (number | null)[]
  readonly annual_percent: number | null
}

export interface PineMonthlyReturnsTable {
  readonly years: readonly number[]
  readonly rows: readonly PineMonthlyReturnRow[]
}

export interface PineRuinInfo {
  readonly bar: number
  readonly time: number
  readonly short: number
}

export interface PineTradeRecord {
  readonly id: number
  readonly entry_id: string
  readonly exit_id: string
  readonly entry_comment: string
  readonly exit_comment: string
  readonly is_long: boolean
  readonly quantity: number
  readonly entry_bar: number
  readonly entry_time: number
  readonly entry_price: number
  readonly exit_bar: number
  readonly exit_time: number
  readonly exit_price: number
  readonly commission: number
  readonly profit: number
  readonly max_runup: number
  readonly max_drawdown: number
}

export interface PineOpenTradeRecord {
  readonly entry_id: string
  readonly entry_comment: string
  readonly is_long: boolean
  readonly quantity: number
  readonly entry_bar: number
  readonly entry_time: number
  readonly entry_price: number
  readonly entry_commission: number
  readonly unrealized_profit: number
  readonly max_runup: number
  readonly max_drawdown: number
}

export interface PineRejectedEntryRecord {
  readonly bar: number
  readonly time: number
  readonly id: string
  readonly is_long: boolean
  readonly quantity: number
  readonly price: number
  readonly needed: number
  readonly available: number
}

export interface PineBacktestOptions {
  readonly inputs?: Readonly<Record<string, unknown>>
  readonly overrides?: PineStrategyOverrides
  readonly window?: PineTestWindow
  readonly exitOverlay?: PineExitOverlayConfig
  readonly riskFreePercent?: number
  readonly perYear?: number
  readonly timezoneOffsetMs?: number
  readonly includeTrades?: boolean
  readonly includeCurves?: boolean
}

export interface PineFullBacktestReport {
  readonly execution_path: PineExecutionPath
  readonly effective_settings: PineStrategySettingsSnapshot
  readonly exit_overlay: PineExitOverlayConfig
  readonly window: PineResolvedWindow
  readonly all: PineSideStats
  readonly long: PineSideStats
  readonly short: PineSideStats
  readonly risk: PineRiskMetrics
  readonly buy_and_hold: PineBenchmarkMetrics
  readonly monthly_returns: PineMonthlyReturnsTable
  readonly ruin: PineRuinInfo | null
  readonly trades: readonly PineTradeRecord[]
  readonly open_trades: readonly PineOpenTradeRecord[]
  readonly rejected_entries: readonly PineRejectedEntryRecord[]
  readonly equity_curve: readonly number[]
  readonly drawdown_curve: readonly number[]
  readonly timestamps: readonly number[]
}

// ============================================================================
// V1-Step 2：VBT Pro 高频轻量量化核心（多标的扫描、CPCV、稳健度压测、参数高原、组合合成）
// ============================================================================

export interface PineQuantileSummary {
  readonly mean: number
  readonly p5: number
  readonly p25: number
  readonly p50: number
  readonly p75: number
  readonly p95: number
}

export interface PineSymbolSeriesMeta {
  readonly symbol: string
  readonly intervalMs: number
  readonly tick?: number
}

export interface PineMultiSymbolOptions {
  readonly symbols: readonly PineSymbolSeriesMeta[]
  readonly inputs?: Readonly<Record<string, unknown>>
  readonly options?: {
    readonly overrides?: PineStrategyOverrides
    readonly window?: PineTestWindow
    readonly exitOverlay?: PineExitOverlayConfig
    readonly riskFreePercent?: number
    readonly perYear?: number
    readonly timezoneOffsetMs?: number
    readonly numThreads?: number
  }
}

export interface PineSymbolScanEntry {
  readonly symbol: string
  readonly ok: boolean
  readonly error: string | null
  readonly total_bars: number
  readonly active_bars: number
  readonly execution_path: PineExecutionPath | null
  readonly net_profit: number
  readonly return_percent: number
  readonly buy_and_hold_return_percent: number
  readonly max_drawdown_percent: number
  readonly closed_trades_count: number
  readonly win_rate: number | null
  readonly profit_factor: number | null
  readonly sharpe: number | null
  readonly sortino: number | null
  readonly calmar: number | null
}

export interface PineMultiSymbolScanReport {
  readonly total_symbols: number
  readonly completed_symbols: number
  readonly profitable_symbols: number
  readonly profitable_ratio: number
  readonly return_quantiles: PineQuantileSummary
  readonly mean_sharpe: number | null
  readonly median_sharpe: number | null
  readonly best_symbol: string | null
  readonly worst_symbol: string | null
  readonly entries: readonly PineSymbolScanEntry[]
  readonly elapsed_ms: number
  readonly cancelled: boolean
}

export interface PineCpcvOptions {
  readonly axes: readonly PineParamAxis[]
  readonly overrides?: PineStrategyOverrides
  readonly nGroups?: number
  readonly kTest?: number
  readonly purgeBars?: number
  readonly embargoBars?: number
  readonly objective?: PineObjectiveMetric
  readonly minTrades?: number
  readonly maxCombinations?: number
}

export interface PineCpcvSplitResult {
  readonly split_index: number
  readonly test_groups: readonly number[]
  readonly train_groups: readonly number[]
  readonly selected_combo_index: number
  readonly selected_params: readonly PineParamBindingRecord[]
  readonly is_score: number
  readonly is_return_percent: number
  readonly oos_score: number
  readonly oos_return_percent: number
  readonly oos_rank: number
  readonly relative_oos_rank: number
  readonly logit: number
  readonly is_overfit_split: boolean
}

export interface PineCpcvReport {
  readonly n_groups: number
  readonly k_test: number
  readonly total_splits: number
  readonly purge_bars: number
  readonly embargo_bars: number
  readonly objective: PineObjectiveMetric
  readonly axis_ids: readonly string[]
  readonly axis_sizes: readonly number[]
  readonly total_combinations: number
  readonly pbo: number
  readonly median_logit: number
  readonly mean_is_return_percent: number
  readonly mean_oos_return_percent: number
  readonly oos_profitable_ratio: number
  readonly splits: readonly PineCpcvSplitResult[]
  readonly elapsed_ms: number
  readonly cancelled: boolean
}

export interface PineMonteCarloOptions {
  readonly nSimulations?: number
  readonly seed?: number
  readonly ruinEquityFraction?: number
}

export interface PineCostStressOptions {
  readonly baseOverrides?: PineStrategyOverrides
  readonly window?: PineTestWindow
  readonly exitOverlay?: PineExitOverlayConfig
  readonly costMultipliers?: readonly number[]
  readonly extraSlippageTicks?: readonly number[]
  readonly riskFreePercent?: number
  readonly perYear?: number
  readonly timezoneOffsetMs?: number
}

export interface PineRobustnessOptions {
  readonly inputs?: Readonly<Record<string, unknown>>
  readonly overrides?: PineStrategyOverrides
  readonly window?: PineTestWindow
  readonly exitOverlay?: PineExitOverlayConfig
  readonly monteCarlo?: PineMonteCarloOptions
  readonly costStress?: PineCostStressOptions
}

export interface PineMonteCarloReport {
  readonly trade_count: number
  readonly initial_capital: number
  readonly n_simulations: number
  readonly seed: number
  readonly observed_final_equity: number
  readonly observed_return_percent: number
  readonly observed_max_drawdown_percent: number
  readonly permutation_max_drawdown_percent: PineQuantileSummary
  readonly bootstrap_final_equity: PineQuantileSummary
  readonly bootstrap_return_percent: PineQuantileSummary
  readonly bootstrap_max_drawdown_percent: PineQuantileSummary
  readonly prob_profit: number
  readonly prob_dd_exceeds_observed: number
  readonly prob_ruin: number
}

export interface PineCostStressPoint {
  readonly cost_multiplier: number
  readonly extra_slippage_ticks: number
  readonly commission_value: number
  readonly slippage: number
  readonly net_profit: number
  readonly return_percent: number
  readonly max_drawdown_percent: number
  readonly closed_trades_count: number
  readonly profit_factor: number | null
  readonly sharpe: number | null
}

export interface PineCostStressReport {
  readonly base_commission_value: number
  readonly base_slippage: number
  readonly points: readonly PineCostStressPoint[]
  readonly survives_2x_cost: boolean
  readonly elapsed_ms: number
}

export interface PineRobustnessReport {
  readonly monte_carlo: PineMonteCarloReport
  readonly cost_stress: PineCostStressReport
}

export interface PinePlateauOptions {
  readonly axisSizes: readonly number[]
  readonly cells: readonly PineGridCellCompact[]
  readonly targetComboIndices?: readonly number[]
  readonly toleranceRatio?: number
}

export interface PinePlateauScoreEntry {
  readonly combo_index: number
  readonly center_score: number
  readonly neighbor_count: number
  readonly profitable_neighbor_ratio: number
  readonly within_tolerance_ratio: number
  readonly neighbor_mean_score: number
  readonly plateau_score: number
}

export interface PinePortfolioComponentInput {
  readonly id: string
  readonly timestamps: readonly number[]
  readonly equity: readonly number[]
  readonly initialCapital: number
  readonly weight?: number
}

export interface PinePortfolioCombineOptions {
  readonly components: readonly PinePortfolioComponentInput[]
  readonly config?: {
    readonly weighting?: PinePortfolioWeighting
    readonly initialCapital?: number
    readonly riskFreePercent?: number
    readonly perYear?: number
    readonly timezoneOffsetMs?: number
  }
}

export interface PinePortfolioComponentSummary {
  readonly id: string
  readonly weight: number
  readonly total_return_percent: number
  readonly max_drawdown_percent: number
  readonly daily_volatility: number | null
  readonly sharpe: number | null
}

export interface PineCombinedPortfolioReport {
  readonly weighting: PinePortfolioWeighting
  readonly initial_capital: number
  readonly final_equity: number
  readonly net_profit: number
  readonly total_return_percent: number
  readonly max_drawdown: number
  readonly max_drawdown_percent: number
  readonly annual_return: number | null
  readonly sharpe: number | null
  readonly sortino: number | null
  readonly calmar: number | null
  readonly diversification_ratio: number | null
  readonly components: readonly PinePortfolioComponentSummary[]
  readonly correlation_matrix: readonly (readonly (number | null)[])[]
  readonly timestamps: readonly number[]
  readonly equity_curve: readonly number[]
  readonly drawdown_curve: readonly number[]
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
  introspectScript(source: string): PineScriptIntrospection
  runBacktest(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    options?: PineBacktestOptions,
    cancel?: PineCancelToken | null,
  ): Promise<PineFullBacktestReport>
  runMultiSymbol(
    source: string,
    options: PineMultiSymbolOptions,
    barsList: Float64Array[],
    cancel?: PineCancelToken | null,
  ): Promise<PineMultiSymbolScanReport>
  runCpcv(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    options: PineCpcvOptions,
    cancel?: PineCancelToken | null,
  ): Promise<PineCpcvReport>
  runRobustness(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    options?: PineRobustnessOptions,
    cancel?: PineCancelToken | null,
  ): Promise<PineRobustnessReport>
  analyzeGridPlateau(options: PinePlateauOptions): readonly PinePlateauScoreEntry[]
  combinePortfolios(options: PinePortfolioCombineOptions): PineCombinedPortfolioReport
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
  introspectPineScript(source: string): string
  runPineBacktest(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    configJson: string,
    cancel?: PineCancelToken | null,
  ): Promise<string>
  runPineMultiSymbol(
    source: string,
    configJson: string,
    barsList: Float64Array[],
    cancel?: PineCancelToken | null,
  ): Promise<string>
  runPineCpcv(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    configJson: string,
    cancel?: PineCancelToken | null,
  ): Promise<string>
  runPineRobustness(
    bars: Float64Array,
    intervalMs: number,
    tick: number,
    source: string,
    configJson: string,
    cancel?: PineCancelToken | null,
  ): Promise<string>
  analyzePineGridPlateau(configJson: string): string
  combinePinePortfolios(configJson: string): string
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
    introspectScript: (source) => JSON.parse(raw.introspectPineScript(source)) as PineScriptIntrospection,
    runBacktest: async (bars, intervalMs, tick, source, options, cancel) => {
      const json = await raw.runPineBacktest(
        bars,
        intervalMs,
        tick,
        source,
        JSON.stringify(options ?? {}),
        cancel ?? null,
      )
      return JSON.parse(json) as PineFullBacktestReport
    },
    runMultiSymbol: async (source, options, barsList, cancel) => {
      const json = await raw.runPineMultiSymbol(source, JSON.stringify(options), barsList, cancel ?? null)
      return JSON.parse(json) as PineMultiSymbolScanReport
    },
    runCpcv: async (bars, intervalMs, tick, source, options, cancel) => {
      const json = await raw.runPineCpcv(bars, intervalMs, tick, source, JSON.stringify(options), cancel ?? null)
      return JSON.parse(json) as PineCpcvReport
    },
    runRobustness: async (bars, intervalMs, tick, source, options, cancel) => {
      const json = await raw.runPineRobustness(
        bars,
        intervalMs,
        tick,
        source,
        JSON.stringify(options ?? {}),
        cancel ?? null,
      )
      return JSON.parse(json) as PineRobustnessReport
    },
    analyzeGridPlateau: (options) =>
      JSON.parse(raw.analyzePineGridPlateau(JSON.stringify(options))) as readonly PinePlateauScoreEntry[],
    combinePortfolios: (options) =>
      JSON.parse(raw.combinePinePortfolios(JSON.stringify(options))) as PineCombinedPortfolioReport,
  }
  return cached
}
