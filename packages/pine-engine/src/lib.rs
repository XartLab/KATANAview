// SPDX-License-Identifier: AGPL-3.0-only
//! `@katanaview/pine-engine`：Pine Script v6 扁平中间表示、多线程原生 Rust 执行器、CUDA 核函数代码生成、高维参数滚动验证、全量策略报告与 NAPI-RS 绑定。

pub mod broker;
pub mod cpu;
pub mod cuda;
pub mod ir;
pub mod lower;
#[cfg(feature = "node")]
pub mod node;
pub mod report;
pub mod ta;
pub mod vbt;
pub mod walk_forward;

pub use broker::{
    CompactBroker, CompactOpenTrade, CompactOrder, ExitOverlayConfig, OpenTradeRecord, PriceTick,
    RejectedEntryRecord, TradeRecord,
};
pub use cpu::{
    BacktestEngine, BacktestResult, CpuWorkspace, ExecutionOptions, ExecutionPath, ResolvedWindow,
    RuinInfo, StrategyOverrides, TestWindow, inferred_mintick, resolve_mintick,
    run_upstream_reference,
};
pub use ir::{
    Bar, FallbackReason, FlatProgram, Instr, ParamBinding, ParamSlot, ParamValue, SourceField,
    TaOp, Value,
};
pub use lower::lower_program;
pub use report::{
    AccelerationDiagnostics, BenchmarkMetrics, DEFAULT_RISK_FREE_PERCENT,
    DEFAULT_TIMEZONE_OFFSET_MS, DeclarationSummary, DiagnosticRecord, FullBacktestOptions,
    FullBacktestReport, InputDefRecord, MonthlyReturnRow, MonthlyReturnsTable, RiskMetrics,
    ScriptIntrospection, SideStats, StrategySettingsSnapshot, build_full_report,
    compute_monthly_returns, compute_risk_ratios, compute_side_stats, daily_returns, half_even,
    infer_periods_per_year, introspect_script, run_full_backtest,
};
pub use walk_forward::{
    GridCandidate, GridCellCompact, GridRankConfig, GridSweepReport, MAX_GRID_AXES,
    MAX_GRID_COMBINATIONS, ObjectiveMetric, OosEvaluationMode, ParamAxis, ParamStabilityEntry,
    WalkForwardConfig, WalkForwardError, WalkForwardFoldBounds, WalkForwardFoldResult,
    WalkForwardMode, WalkForwardReport, WindowSummary, expand_cartesian_grid, generate_folds,
    run_walk_forward, run_walk_forward_with_compile_ms, sweep_grid_nd,
};
pub use vbt::{
    CombinedPortfolioReport, CostStressConfig, CostStressPoint, CostStressReport, CpcvConfig,
    CpcvReport, CpcvSplitResult, MAX_CPCV_GROUPS, MAX_CPCV_SPLITS, MAX_MC_SIMULATIONS,
    MonteCarloConfig, MonteCarloReport, MultiSymbolScanOptions, MultiSymbolScanReport,
    PlateauScoreEntry, PortfolioCombineConfig, PortfolioComponentInput, PortfolioComponentSummary,
    PortfolioWeighting, QuantileSummary, SymbolScanEntry, SymbolSeries, analyze_grid_plateau,
    combine_portfolios, run_cost_stress, run_cpcv, run_monte_carlo, run_multi_symbol_scan,
    score_grid_top_plateaus,
};
