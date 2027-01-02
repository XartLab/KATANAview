// SPDX-License-Identifier: AGPL-3.0-only
//! `@katanaview/pine-engine`：Pine Script v6 扁平中间表示、多线程原生 Rust 执行器、CUDA 核函数代码生成、高维参数滚动验证与 NAPI-RS 绑定。

pub mod broker;
pub mod cpu;
pub mod cuda;
pub mod ir;
pub mod lower;
#[cfg(feature = "node")]
pub mod node;
pub mod ta;
pub mod walk_forward;

pub use broker::{CompactBroker, CompactOpenTrade, CompactOrder, PriceTick, TradeRecord};
pub use cpu::{
    BacktestEngine, BacktestResult, CpuWorkspace, ExecutionPath, RuinInfo, inferred_mintick,
    resolve_mintick, run_upstream_reference,
};
pub use ir::{
    Bar, FallbackReason, FlatProgram, Instr, ParamBinding, ParamSlot, ParamValue, SourceField,
    TaOp, Value,
};
pub use lower::lower_program;
pub use walk_forward::{
    GridCandidate, GridCellCompact, GridRankConfig, GridSweepReport, MAX_GRID_AXES,
    MAX_GRID_COMBINATIONS, ObjectiveMetric, OosEvaluationMode, ParamAxis, ParamStabilityEntry,
    WalkForwardConfig, WalkForwardError, WalkForwardFoldBounds, WalkForwardFoldResult,
    WalkForwardMode, WalkForwardReport, WindowSummary, expand_cartesian_grid, generate_folds,
    run_walk_forward, run_walk_forward_with_compile_ms, sweep_grid_nd,
};
