// SPDX-License-Identifier: AGPL-3.0-only
//! `@katanaview/pine-engine`：Pine Script v6 扁平中间表示与多线程原生 Rust 回测执行器。

pub mod broker;
pub mod cpu;
pub mod ir;
pub mod lower;
#[cfg(feature = "node")]
pub mod node;
pub mod ta;

pub use broker::{CompactBroker, CompactOpenTrade, CompactOrder, PriceTick, TradeRecord};
pub use cpu::{
    BacktestEngine, BacktestResult, CpuWorkspace, ExecutionPath, RuinInfo, inferred_mintick,
    resolve_mintick, run_upstream_reference, run_upstream_reference_with_limits,
};
pub use ir::{
    Bar, FallbackReason, FlatProgram, Instr, ParamBinding, ParamSlot, ParamValue, SourceField,
    TaOp, Value,
};
pub use lower::lower_program;
