// SPDX-License-Identifier: AGPL-3.0-only
//! 扁平 IR CPU 解释器、多线程批量参数执行器（`std::thread::scope`）与上游 `Session` 对照/回退桥接。

use std::any::Any;
use std::collections::HashMap;
use std::panic::{self, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

/// 按宿主机逻辑核数计算默认工作线程数：至少为本机交易/账户服务留出一个核。
pub fn worker_threads_for_cores(cores: usize) -> usize {
    cores.saturating_sub(1).max(1)
}

/// 默认工作线程数：`max(1, available_parallelism - 1)`，避免回测占满全部核心拖慢交易服务。
pub fn default_worker_threads() -> usize {
    let cores = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    worker_threads_for_cores(cores)
}

/// 将 `catch_unwind` 捕获的 panic 载荷转为可读错误文本。
pub(crate) fn panic_payload_message(payload: Box<dyn Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_owned()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic".to_owned()
    }
}

use crate::broker::{CompactBroker, CompactOrder, PriceTick, TradeRecord, resolve_str};
use crate::ir::{
    Bar, BinOp, BuiltinField, CastOp, FallbackReason, FlatProgram, HistorySource, Instr, MathOp,
    NO_STR, ParamBinding, ParamValue, SourceField, UnOp, Value,
};
use crate::lower::lower_program;
use crate::ta::{TaState, true_range};
use katana_pine_wasm::model::Kline;
use katana_pine_wasm::pine::Limits;
use katana_pine_wasm::pine::compiler::program::{CompiledProgram, InputValue, SymbolInfo};
use katana_pine_wasm::pine::compiler::{self, NoLibraries};
use katana_pine_wasm::pine::runtime::session::{RunError, Session};
use katana_pine_wasm::pine::strategy::Ruin;
use katana_pine_wasm::pine::strategy::broker::{OcaKind, OrderKind, RiskLimit};
use serde::{Deserialize, Serialize};

/// 实际执行的引擎路径（供测试断言零回退、诊断与阶段 B 仲裁器记录）。
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum ExecutionPath {
    FlatIrCpu,
    UpstreamCpuFallback(FallbackReason),
}

/// 单组参数的回测输出汇总（以及可选逐笔成交与净值曲线）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BacktestResult {
    pub execution_path: ExecutionPath,
    pub initial_capital: f64,
    pub net_profit: f64,
    pub open_profit: f64,
    pub final_equity: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    /// 按已平仓先后累计的净值最大回撤（`<= 0.0`，与前端 `src/analysis/pine/sweep-cell.ts` 口径逐笔一致）。
    pub closed_trade_drawdown: f64,
    pub max_runup: f64,
    pub max_runup_percent: f64,
    pub closed_trades_count: usize,
    pub open_trades_count: usize,
    pub win_trades: usize,
    pub loss_trades: usize,
    pub gross_profit: f64,
    pub gross_loss: f64,
    pub ruin: Option<RuinInfo>,
    pub trades: Vec<TradeRecord>,
    pub equity_curve: Vec<f64>,
    /// 执行失败原因（如上游回退路径触发运行时错误或超时）；为 `Some` 时结果不可参与参数比较。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl BacktestResult {
    /// 当且仅当本次回测完整执行且无错误时返回 `true`。
    pub fn is_ok(&self) -> bool {
        self.error.is_none()
    }

    /// 构造显式失败结果（清空成交与权益曲线，防止半截结果混入参数比较）。
    pub fn failed(execution_path: ExecutionPath, initial_capital: f64, message: String) -> Self {
        Self {
            execution_path,
            initial_capital,
            net_profit: 0.0,
            open_profit: 0.0,
            final_equity: initial_capital,
            max_drawdown: 0.0,
            max_drawdown_percent: 0.0,
            closed_trade_drawdown: 0.0,
            max_runup: 0.0,
            max_runup_percent: 0.0,
            closed_trades_count: 0,
            open_trades_count: 0,
            win_trades: 0,
            loss_trades: 0,
            gross_profit: 0.0,
            gross_loss: 0.0,
            ruin: None,
            trades: Vec::new(),
            equity_curve: Vec::new(),
            error: Some(message),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RuinInfo {
    pub bar: usize,
    pub time: i64,
    pub short: f64,
}

impl From<&Ruin> for RuinInfo {
    fn from(r: &Ruin) -> Self {
        Self {
            bar: r.bar,
            time: r.time,
            short: r.short,
        }
    }
}

/// 一次编译、批量执行引擎句柄。
#[derive(Clone, Debug)]
pub struct BacktestEngine {
    pub compiled: CompiledProgram,
    pub lowered: Result<FlatProgram, FallbackReason>,
}

impl BacktestEngine {
    /// 编译 Pine 源码并尝试降级为 `FlatProgram`（降级失败不报错，记录 `FallbackReason` 以便透明回退）。
    pub fn compile(source: &str) -> Result<Self, String> {
        let compiled = compiler::compile(source, Limits::default(), &NoLibraries);
        if !compiled.is_valid() {
            let msg = compiled
                .diagnostics
                .iter()
                .map(|d| format!("[{}] {}", d.code, d.message))
                .collect::<Vec<_>>()
                .join("; ");
            return Err(msg);
        }
        let lowered = lower_program(&compiled);
        Ok(Self { compiled, lowered })
    }

    pub fn is_strategy(&self) -> bool {
        matches!(
            self.compiled.declaration.script_type,
            katana_pine_wasm::pine::compiler::program::ScriptType::Strategy
        )
    }

    /// 按 `packages/pine-wasm/src/output.rs::input_overrides` 相同规则将 JSON 参数对象转为 `ParamBinding`。
    pub fn bindings_from_json(&self, given: &serde_json::Value) -> Vec<ParamBinding> {
        let map = katana_pine_wasm::output::input_overrides(&self.compiled, given);
        let mut out = Vec::with_capacity(map.len());
        for input in &self.compiled.input_schema.inputs {
            let Some(val) = map.get(&input.id) else {
                continue;
            };
            let pv = match val {
                InputValue::Int(n) => ParamValue::Int(*n),
                InputValue::Float(f) => ParamValue::Float(*f),
                InputValue::Bool(b) => ParamValue::Bool(*b),
                InputValue::String(s) => ParamValue::String(s.clone()),
                InputValue::Source(s) => match SourceField::from_name(s) {
                    Some(sf) => ParamValue::Source(sf),
                    None => continue,
                },
                InputValue::Color(_) => continue,
            };
            out.push(ParamBinding {
                id: input.id.clone(),
                value: pv,
            });
        }
        out
    }

    pub fn is_flat_ir(&self) -> bool {
        self.lowered.is_ok()
    }

    pub fn fallback_reason(&self) -> Option<&FallbackReason> {
        self.lowered.as_ref().err()
    }

    pub fn flat_program(&self) -> Option<&FlatProgram> {
        self.lowered.as_ref().ok()
    }

    /// 执行单组参数。
    pub fn run_single(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        params: &[ParamBinding],
        collect_trades: bool,
        collect_equity: bool,
    ) -> BacktestResult {
        match &self.lowered {
            Ok(flat) => {
                let mut ws = CpuWorkspace::new(flat);
                let mt = resolve_mintick(bars, mintick);
                if let Some(res) =
                    run_flat_with_workspace(flat, bars, mt, params, collect_trades, collect_equity, &mut ws)
                {
                    return res;
                }
                // 运行期溢出或动态字符串异常等极端情况：fail-closed 透明回退上游 Session。
                run_upstream_reference(
                    &self.compiled,
                    bars,
                    mintick,
                    params,
                    collect_trades,
                    collect_equity,
                    ExecutionPath::UpstreamCpuFallback(FallbackReason::UnsupportedExpression(
                        "runtime_guard_fallback".to_owned(),
                    )),
                )
            }
            Err(reason) => run_upstream_reference(
                &self.compiled,
                bars,
                mintick,
                params,
                collect_trades,
                collect_equity,
                ExecutionPath::UpstreamCpuFallback(reason.clone()),
            ),
        }
    }

    fn default_execution_path(&self) -> ExecutionPath {
        match &self.lowered {
            Ok(_) => ExecutionPath::FlatIrCpu,
            Err(reason) => ExecutionPath::UpstreamCpuFallback(reason.clone()),
        }
    }

    fn initial_capital(&self) -> f64 {
        self.compiled
            .declaration
            .strategy
            .as_ref()
            .map_or(0.0, |s| s.initial_capital)
    }

    fn eval_params_with_workspace(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        mt: f64,
        params: &[ParamBinding],
        collect_trades: bool,
        collect_equity: bool,
        ws: &mut Option<CpuWorkspace>,
    ) -> BacktestResult {
        match &self.lowered {
            Ok(flat) => {
                let workspace = ws.get_or_insert_with(|| CpuWorkspace::new(flat));
                if let Some(res) = run_flat_with_workspace(
                    flat,
                    bars,
                    mt,
                    params,
                    collect_trades,
                    collect_equity,
                    workspace,
                ) {
                    res
                } else {
                    run_upstream_reference(
                        &self.compiled,
                        bars,
                        mintick,
                        params,
                        collect_trades,
                        collect_equity,
                        ExecutionPath::UpstreamCpuFallback(FallbackReason::UnsupportedExpression(
                            "runtime_guard_fallback".to_owned(),
                        )),
                    )
                }
            }
            Err(reason) => run_upstream_reference(
                &self.compiled,
                bars,
                mintick,
                params,
                collect_trades,
                collect_equity,
                ExecutionPath::UpstreamCpuFallback(reason.clone()),
            ),
        }
    }

    /// 通用多线程隔离执行器：每组参数用 `catch_unwind` 独立包住，单格 panic 只返回失败结果（上层转为 `null`），
    /// 重置该线程工作区后其余格继续运行；线程汇合绝不 `expect` 二次抛 panic。
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn run_batch_with_eval_isolated<F>(
        &self,
        param_sets: &[Vec<ParamBinding>],
        num_threads: Option<usize>,
        cancel: Option<&AtomicBool>,
        eval_cell: F,
    ) -> Vec<Option<BacktestResult>>
    where
        F: Fn(usize, &[ParamBinding], &mut Option<CpuWorkspace>) -> BacktestResult + Sync,
    {
        if param_sets.is_empty() {
            return Vec::new();
        }
        if cancel.is_some_and(|c| c.load(Ordering::Relaxed)) {
            return vec![None; param_sets.len()];
        }
        let max_threads = num_threads
            .unwrap_or_else(default_worker_threads)
            .max(1)
            .min(param_sets.len());
        let chunk_size = param_sets.len().div_ceil(max_threads);
        let fallback_path = self.default_execution_path();
        let init_cap = self.initial_capital();
        let eval_ref = &eval_cell;

        let mut chunks_out: Vec<Vec<Option<BacktestResult>>> = thread::scope(|s| {
            let mut handles = Vec::with_capacity(max_threads);
            for (chunk_idx, chunk) in param_sets.chunks(chunk_size).enumerate() {
                let start = chunk_idx * chunk_size;
                let path = fallback_path.clone();
                let handle = s.spawn(move || {
                    let mut out = Vec::with_capacity(chunk.len());
                    let mut ws: Option<CpuWorkspace> = None;
                    for (offset, params) in chunk.iter().enumerate() {
                        if cancel.is_some_and(|c| c.load(Ordering::Relaxed)) {
                            out.push(None);
                            continue;
                        }
                        let cell_index = start + offset;
                        match panic::catch_unwind(AssertUnwindSafe(|| {
                            eval_ref(cell_index, params, &mut ws)
                        })) {
                            Ok(res) => out.push(Some(res)),
                            Err(payload) => {
                                // 丢弃可能处于半修改状态的工作区，避免污染同一线程后续参数格。
                                ws = None;
                                out.push(Some(BacktestResult::failed(
                                    path.clone(),
                                    init_cap,
                                    format!("panic: {}", panic_payload_message(payload)),
                                )));
                            }
                        }
                    }
                    out
                });
                handles.push((chunk.len(), handle));
            }
            handles
                .into_iter()
                .map(|(len, h)| match h.join() {
                    Ok(chunk_out) => chunk_out,
                    Err(payload) => {
                        let msg = format!("worker panic: {}", panic_payload_message(payload));
                        vec![
                            Some(BacktestResult::failed(
                                fallback_path.clone(),
                                init_cap,
                                msg,
                            ));
                            len
                        ]
                    }
                })
                .collect()
        });

        let mut flat_out = Vec::with_capacity(param_sets.len());
        for c in chunks_out.drain(..) {
            flat_out.extend(c);
        }
        flat_out
    }

    /// 使用原生多线程 `std::thread::scope` 批量并行执行多组参数（每线程复用一份 `CpuWorkspace`，每格 `catch_unwind` 隔离）。
    pub fn run_batch_cpu(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        param_sets: &[Vec<ParamBinding>],
        num_threads: Option<usize>,
        collect_trades: bool,
        collect_equity: bool,
    ) -> Vec<BacktestResult> {
        let mt = resolve_mintick(bars, mintick);
        let fallback_path = self.default_execution_path();
        let init_cap = self.initial_capital();
        self.run_batch_with_eval_isolated(param_sets, num_threads, None, |_idx, params, ws| {
            self.eval_params_with_workspace(
                bars,
                mintick,
                mt,
                params,
                collect_trades,
                collect_equity,
                ws,
            )
        })
        .into_iter()
        .map(|opt| {
            opt.unwrap_or_else(|| {
                BacktestResult::failed(
                    fallback_path.clone(),
                    init_cap,
                    "cancelled".to_owned(),
                )
            })
        })
        .collect()
    }

    /// 可随时响应取消标记的原生多线程批量执行（每组参数入口检查一次 `cancel`，每格 `catch_unwind` 隔离，单格 panic 返回含 `error` 的 `Some` 而不误标为取消）。
    #[allow(clippy::too_many_arguments)]
    pub fn run_batch_cpu_cancelable(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        param_sets: &[Vec<ParamBinding>],
        num_threads: Option<usize>,
        collect_trades: bool,
        collect_equity: bool,
        cancel: &AtomicBool,
    ) -> Vec<Option<BacktestResult>> {
        let mt = resolve_mintick(bars, mintick);
        self.run_batch_with_eval_isolated(
            param_sets,
            num_threads,
            Some(cancel),
            |_idx, params, ws| {
                self.eval_params_with_workspace(
                    bars,
                    mintick,
                    mt,
                    params,
                    collect_trades,
                    collect_equity,
                    ws,
                )
            },
        )
    }

    /// 执行单组参数并在遇到运行时错误或超时时显式返回 `Err`。
    pub fn try_run_single(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        params: &[ParamBinding],
        collect_trades: bool,
        collect_equity: bool,
    ) -> Result<BacktestResult, String> {
        let res = self.run_single(bars, mintick, params, collect_trades, collect_equity);
        if let Some(err) = res.error {
            Err(err)
        } else {
            Ok(res)
        }
    }

    /// 批量并行执行多组参数，每组返回 `Result<BacktestResult, String>`，阻止失败组静默混入最优排名。
    pub fn try_run_batch_cpu(
        &self,
        bars: &[Bar],
        mintick: Option<f64>,
        param_sets: &[Vec<ParamBinding>],
        num_threads: Option<usize>,
        collect_trades: bool,
        collect_equity: bool,
    ) -> Vec<Result<BacktestResult, String>> {
        self.run_batch_cpu(
            bars,
            mintick,
            param_sets,
            num_threads,
            collect_trades,
            collect_equity,
        )
        .into_iter()
        .map(|res| {
            if let Some(err) = res.error {
                Err(err)
            } else {
                Ok(res)
            }
        })
        .collect()
    }
}

/// 线程内可复用执行工作区（跨万组参数零重复分配）。
pub struct CpuWorkspace {
    regs: Vec<Value>,
    vars: Vec<Value>,
    var_init: Vec<bool>,
    histories: Vec<Vec<Value>>,
    ta_states: Vec<TaState>,
    resolved_params: Vec<ResolvedParam>,
    broker: CompactBroker,
}

#[derive(Clone, Copy, Debug)]
enum ResolvedParam {
    Scalar(Value),
    Source(SourceField),
}

impl CpuWorkspace {
    pub fn new(flat: &FlatProgram) -> Self {
        Self {
            regs: vec![Value::Na; flat.num_regs as usize],
            vars: vec![Value::Na; flat.num_vars as usize],
            var_init: vec![false; flat.num_vars as usize],
            histories: vec![Vec::new(); flat.history_sources.len()],
            ta_states: vec![TaState::default(); flat.ta_ops.len()],
            resolved_params: vec![ResolvedParam::Scalar(Value::Na); flat.params.len()],
            broker: CompactBroker::new(flat.settings.clone(), false, false),
        }
    }

    fn reset(
        &mut self,
        flat: &FlatProgram,
        params: &[ParamBinding],
        collect_trades: bool,
        collect_equity: bool,
    ) -> bool {
        self.regs.fill(Value::Na);
        self.vars.fill(Value::Na);
        self.var_init.fill(false);
        for h in &mut self.histories {
            h.clear();
        }
        for t in &mut self.ta_states {
            t.reset();
        }
        for (idx, slot) in flat.params.iter().enumerate() {
            let pv = params
                .iter()
                .find(|b| b.id == slot.id)
                .map(|b| &b.value)
                .unwrap_or(&slot.default);
            self.resolved_params[idx] = match pv {
                ParamValue::Int(n) => ResolvedParam::Scalar(Value::Int(*n)),
                ParamValue::Float(f) => ResolvedParam::Scalar(Value::Float(*f)),
                ParamValue::Bool(b) => ResolvedParam::Scalar(Value::Bool(*b)),
                ParamValue::Source(sf) => ResolvedParam::Source(*sf),
                ParamValue::String(s) => {
                    // 若参数串在驻留表内则直接绑定，否则回退上游处理动态字符串参数。
                    if let Some(pos) = flat.strings.iter().position(|x| x == s) {
                        ResolvedParam::Scalar(Value::Str(pos as u16))
                    } else {
                        return false;
                    }
                }
            };
        }
        self.broker
            .reset(flat.settings.clone(), flat.zone, collect_trades, collect_equity);
        true
    }
}

pub fn resolve_mintick(bars: &[Bar], supplied: Option<f64>) -> f64 {
    if let Some(m) = supplied.filter(|m| *m > 0.0 && m.is_finite()) {
        return m;
    }
    inferred_mintick(bars)
}

/// 逐行复刻上游 `Session::inferred_mintick`。
pub fn inferred_mintick(bars: &[Bar]) -> f64 {
    let mut decimals = 0i32;
    for bar in bars.iter().rev().take(200) {
        for price in [bar.open, bar.high, bar.low, bar.close] {
            if !price.is_finite() {
                continue;
            }
            while decimals < 8 {
                let scaled = price * 10f64.powi(decimals);
                if (scaled - scaled.round()).abs() <= (1e-6f64).max(scaled.abs() * 1e-12) {
                    break;
                }
                decimals += 1;
            }
        }
    }
    10f64.powi(-decimals)
}

fn run_flat_with_workspace(
    flat: &FlatProgram,
    bars: &[Bar],
    mintick: f64,
    params: &[ParamBinding],
    collect_trades: bool,
    collect_equity: bool,
    ws: &mut CpuWorkspace,
) -> Option<BacktestResult> {
    if !ws.reset(flat, params, collect_trades, collect_equity) {
        return None;
    }
    let last_bar_index = (bars.len() as i64) - 1;
    let instrs = &flat.instrs;
    let strings = &flat.strings;

    for (bar_index, bar) in bars.iter().enumerate() {
        let prev_close = if bar_index > 0 {
            Some(bars[bar_index - 1].close)
        } else {
            None
        };
        ws.broker.process(*bar, bar_index, mintick);
        if ws.broker.overflowed {
            return None;
        }

        // 执行扁平指令表
        let mut pc = 0usize;
        while pc < instrs.len() {
            match instrs[pc] {
                Instr::LoadConst { dst, val } => {
                    ws.regs[dst as usize] = val;
                }
                Instr::LoadParam { dst, param_idx } => {
                    ws.regs[dst as usize] = match ws.resolved_params[param_idx as usize] {
                        ResolvedParam::Scalar(v) => v,
                        ResolvedParam::Source(sf) => Value::Float(bar.field(sf)),
                    };
                }
                Instr::LoadBuiltin { dst, field } => {
                    ws.regs[dst as usize] = read_builtin(
                        field,
                        bar,
                        bar_index,
                        last_bar_index,
                        prev_close,
                        mintick,
                        &ws.broker,
                    );
                }
                Instr::LoadVar { dst, var_slot } => {
                    ws.regs[dst as usize] = ws.vars[var_slot as usize];
                }
                Instr::StoreVar { var_slot, src } => {
                    ws.vars[var_slot as usize] = ws.regs[src as usize];
                }
                Instr::SkipIfVarInitialized {
                    var_slot,
                    skip_target,
                } => {
                    if ws.var_init[var_slot as usize] {
                        pc = skip_target as usize;
                        continue;
                    }
                }
                Instr::MarkVarInitialized { var_slot } => {
                    ws.var_init[var_slot as usize] = true;
                }
                Instr::LoadBarHistory { dst, field, offset } => {
                    let off_v = ws.regs[offset as usize];
                    ws.regs[dst as usize] = match parse_history_offset(off_v) {
                        OffsetRes::Negative => return None,
                        OffsetRes::Na => Value::Na,
                        OffsetRes::Index(0) => Value::Float(bar.field(field)),
                        OffsetRes::Index(i) => {
                            if i <= bar_index {
                                Value::Float(bars[bar_index - i].field(field))
                            } else {
                                Value::Na
                            }
                        }
                    };
                }
                Instr::LoadVarHistory {
                    dst,
                    var_slot,
                    hist_slot,
                    offset,
                } => {
                    let off_v = ws.regs[offset as usize];
                    ws.regs[dst as usize] = match parse_history_offset(off_v) {
                        OffsetRes::Negative => return None,
                        OffsetRes::Na => Value::Na,
                        OffsetRes::Index(0) => ws.vars[var_slot as usize],
                        OffsetRes::Index(i) => {
                            let hist = &ws.histories[hist_slot as usize];
                            if i <= hist.len() {
                                hist[hist.len() - i]
                            } else {
                                Value::Na
                            }
                        }
                    };
                }
                Instr::LoadBuiltinHistory {
                    dst,
                    field,
                    hist_slot,
                    offset,
                } => {
                    let off_v = ws.regs[offset as usize];
                    ws.regs[dst as usize] = match parse_history_offset(off_v) {
                        OffsetRes::Negative => return None,
                        OffsetRes::Na => Value::Na,
                        OffsetRes::Index(0) => read_builtin(
                            field,
                            bar,
                            bar_index,
                            last_bar_index,
                            prev_close,
                            mintick,
                            &ws.broker,
                        ),
                        OffsetRes::Index(i) => {
                            let hist = &ws.histories[hist_slot as usize];
                            if i <= hist.len() {
                                hist[hist.len() - i]
                            } else {
                                Value::Na
                            }
                        }
                    };
                }
                Instr::Unary { dst, op, src } => {
                    let v = ws.regs[src as usize];
                    ws.regs[dst as usize] = match op {
                        UnOp::Plus => v,
                        UnOp::Neg => match v {
                            Value::Int(x) => Value::Int(0i64.wrapping_sub(x)),
                            _ => v
                                .raw_number()
                                .map_or(Value::Na, |n| Value::Float(-n)),
                        },
                        UnOp::Not => Value::Bool(!v.truth()),
                    };
                }
                Instr::Binary { dst, op, lhs, rhs } => {
                    let a = ws.regs[lhs as usize];
                    let b = ws.regs[rhs as usize];
                    ws.regs[dst as usize] = eval_binary(op, a, b)?;
                }
                Instr::Cast { dst, op, src, alt } => {
                    let v = ws.regs[src as usize];
                    ws.regs[dst as usize] = match op {
                        CastOp::IsNa => Value::Bool(v.is_na()),
                        CastOp::Nz => {
                            if !v.is_na() {
                                v
                            } else {
                                let rep = alt.map_or(Value::Na, |r| ws.regs[r as usize]);
                                if rep.is_na() {
                                    Value::Float(0.0)
                                } else {
                                    rep
                                }
                            }
                        }
                        CastOp::ToInt => match v.raw_number() {
                            Some(n) if n.is_finite() => Value::Int(n.trunc() as i64),
                            _ => Value::Na,
                        },
                        CastOp::ToFloat => v.raw_number().map_or(Value::Na, Value::Float),
                        CastOp::ToBool => match v {
                            Value::Bool(_) => v,
                            _ => Value::Bool(v.raw_number().is_some_and(|n| n != 0.0)),
                        },
                    };
                }
                Instr::Math {
                    dst,
                    op,
                    args,
                    argc,
                } => {
                    let mut vals = [Value::Na; 4];
                    for i in 0..argc as usize {
                        if let Some(r) = args[i] {
                            vals[i] = ws.regs[r as usize];
                        }
                    }
                    ws.regs[dst as usize] = eval_math(op, &vals[..argc as usize], mintick);
                }
                Instr::TaEval {
                    dst,
                    ta_slot,
                    op,
                    args,
                } => {
                    let mut vals = [Value::Na; 4];
                    for i in 0..4 {
                        if let Some(r) = args[i] {
                            vals[i] = ws.regs[r as usize];
                        }
                    }
                    let state = &mut ws.ta_states[ta_slot as usize];
                    let out = state.eval(op, vals, bar, prev_close);
                    if state.runtime_error {
                        return None;
                    }
                    let base = dst as usize;
                    ws.regs[base] = out[0];
                    match op {
                        crate::ir::TaOp::Supertrend => {
                            ws.regs[base + 1] = out[1];
                        }
                        crate::ir::TaOp::Macd | crate::ir::TaOp::Bb => {
                            ws.regs[base + 1] = out[1];
                            ws.regs[base + 2] = out[2];
                        }
                        _ => {}
                    }
                }
                Instr::Jump { target } => {
                    pc = target as usize;
                    continue;
                }
                Instr::JumpIfFalse { cond, target } => {
                    if !ws.regs[cond as usize].truth() {
                        pc = target as usize;
                        continue;
                    }
                }
                Instr::JumpIfTrue { cond, target } => {
                    if ws.regs[cond as usize].truth() {
                        pc = target as usize;
                        continue;
                    }
                }
                Instr::StrategyEntry {
                    is_order,
                    id,
                    direction,
                    qty,
                    limit,
                    stop,
                    oca_name,
                    oca_type,
                    comment,
                } => {
                    if let (Some(id_s), Some(dir_s)) =
                        (ws.regs[id as usize].str_id(), ws.regs[direction as usize].str_id())
                    {
                        let mut ord = CompactOrder {
                            kind: if is_order {
                                OrderKind::Order
                            } else {
                                OrderKind::Entry
                            },
                            id: id_s,
                            is_long: resolve_str(dir_s, strings) == "strategy.long",
                            quantity: qty.and_then(|r| ws.regs[r as usize].positive()),
                            limit: limit.and_then(|r| ws.regs[r as usize].raw_number()),
                            stop: stop.and_then(|r| ws.regs[r as usize].raw_number()),
                            comment: comment
                                .and_then(|r| ws.regs[r as usize].str_id())
                                .unwrap_or(NO_STR),
                            ..CompactOrder::default()
                        };
                        if let (Some(on_r), Some(ot_r)) = (oca_name, oca_type)
                            && let (Some(on_id), Some(ot_id)) = (
                                ws.regs[on_r as usize].str_id(),
                                ws.regs[ot_r as usize].str_id(),
                            )
                            && !resolve_str(on_id, strings).is_empty()
                        {
                            let kind = match resolve_str(ot_id, strings) {
                                "strategy.oca.cancel" => Some(OcaKind::Cancel),
                                "strategy.oca.reduce" => Some(OcaKind::Reduce),
                                _ => None,
                            };
                            if let Some(k) = kind {
                                ord.oca_name = on_id;
                                ord.oca_kind = Some(k);
                            }
                        }
                        ws.broker.place(ord);
                    }
                }
                Instr::StrategyExit {
                    id,
                    from_entry,
                    qty,
                    qty_percent,
                    profit,
                    limit,
                    loss,
                    stop,
                    comment,
                    comment_profit,
                    comment_loss,
                } => {
                    if let Some(id_s) = ws.regs[id as usize].str_id() {
                        let fe = from_entry
                            .and_then(|r| ws.regs[r as usize].str_id())
                            .filter(|&sid| !resolve_str(sid, strings).is_empty())
                            .unwrap_or(NO_STR);
                        let ord = CompactOrder {
                            kind: OrderKind::Exit,
                            id: id_s,
                            is_long: false,
                            quantity: qty.and_then(|r| ws.regs[r as usize].positive()),
                            quantity_percent: qty_percent
                                .and_then(|r| ws.regs[r as usize].positive()),
                            limit: limit.and_then(|r| ws.regs[r as usize].raw_number()),
                            stop: stop.and_then(|r| ws.regs[r as usize].raw_number()),
                            from_entry: fe,
                            profit_ticks: profit.and_then(|r| ws.regs[r as usize].positive()),
                            loss_ticks: loss.and_then(|r| ws.regs[r as usize].positive()),
                            comment: comment
                                .and_then(|r| ws.regs[r as usize].str_id())
                                .unwrap_or(NO_STR),
                            comment_profit: comment_profit
                                .and_then(|r| ws.regs[r as usize].str_id())
                                .unwrap_or(NO_STR),
                            comment_loss: comment_loss
                                .and_then(|r| ws.regs[r as usize].str_id())
                                .unwrap_or(NO_STR),
                            ..CompactOrder::default()
                        };
                        ws.broker.place(ord);
                    }
                }
                Instr::StrategyClose {
                    id,
                    qty,
                    qty_percent,
                    comment,
                } => {
                    if let Some(id_s) = ws.regs[id as usize].str_id() {
                        let ord = CompactOrder {
                            kind: OrderKind::Close,
                            id: id_s,
                            is_long: false,
                            quantity: qty.and_then(|r| ws.regs[r as usize].positive()),
                            quantity_percent: qty_percent
                                .and_then(|r| ws.regs[r as usize].positive()),
                            comment: comment
                                .and_then(|r| ws.regs[r as usize].str_id())
                                .unwrap_or(NO_STR),
                            ..CompactOrder::default()
                        };
                        ws.broker.place(ord);
                    }
                }
                Instr::StrategyCloseAll { comment } => {
                    let ord = CompactOrder {
                        kind: OrderKind::CloseAll,
                        id: NO_STR,
                        comment: comment
                            .and_then(|r| ws.regs[r as usize].str_id())
                            .unwrap_or(NO_STR),
                        ..CompactOrder::default()
                    };
                    ws.broker.place(ord);
                }
                Instr::StrategyCancel { id } => {
                    if let Some(id_s) = ws.regs[id as usize].str_id() {
                        ws.broker.cancel(id_s);
                    }
                }
                Instr::StrategyCancelAll => {
                    ws.broker.cancel_all();
                }
                Instr::StrategyDefaultEntryQty { dst, price } => {
                    ws.regs[dst as usize] = ws.regs[price as usize]
                        .raw_number()
                        .map_or(Value::Na, |p| Value::Float(ws.broker.default_quantity(p)));
                }
                Instr::StrategyRiskAllowEntryIn { direction } => {
                    if let Some(d_id) = ws.regs[direction as usize].str_id() {
                        match resolve_str(d_id, strings) {
                            "strategy.direction.long" => {
                                ws.broker.risk.allowed_direction = Some(true);
                            }
                            "strategy.direction.short" => {
                                ws.broker.risk.allowed_direction = Some(false);
                            }
                            "strategy.direction.all" => {
                                ws.broker.risk.allowed_direction = None;
                            }
                            _ => {}
                        }
                    }
                }
                Instr::StrategyRiskMaxPositionSize { contracts } => {
                    if let Some(c) = ws.regs[contracts as usize].positive() {
                        ws.broker.risk.max_position_size = Some(c);
                    }
                }
                Instr::StrategyRiskMaxDrawdown { value, kind } => {
                    if let Some(lim) =
                        parse_risk_limit(ws.regs[value as usize], ws.regs[kind as usize], strings)
                    {
                        ws.broker.risk.max_drawdown = Some(lim);
                    }
                }
                Instr::StrategyRiskMaxIntradayLoss { value, kind } => {
                    if let Some(lim) =
                        parse_risk_limit(ws.regs[value as usize], ws.regs[kind as usize], strings)
                    {
                        ws.broker.risk.max_intraday_loss = Some(lim);
                    }
                }
                Instr::StrategyRiskMaxIntradayFilledOrders { count } => {
                    if let Some(c) = ws.regs[count as usize]
                        .int_value()
                        .and_then(|n| usize::try_from(n).ok())
                    {
                        ws.broker.risk.max_intraday_filled_orders = Some(c);
                    }
                }
                Instr::StrategyRiskMaxConsLossDays { count } => {
                    if let Some(c) = ws.regs[count as usize]
                        .int_value()
                        .and_then(|n| usize::try_from(n).ok())
                    {
                        ws.broker.risk.max_consecutive_loss_days = Some(c);
                    }
                }
            }
            pc += 1;
        }

        if flat.settings.process_orders_on_close {
            ws.broker.fill_orders_at_close(*bar, bar_index, mintick);
        }
        ws.broker.finish_bar(bar, bar_index, mintick);
        if ws.broker.overflowed {
            return None;
        }

        // 提交被历史索引的变量与非 OHLCV 内建序列历史（与上游 `commit_histories` 同序）。
        for (h_idx, src) in flat.history_sources.iter().enumerate() {
            let v = match *src {
                HistorySource::Var(slot) => ws.vars[slot as usize],
                HistorySource::Builtin(field) => read_builtin(
                    field,
                    bar,
                    bar_index,
                    last_bar_index,
                    prev_close,
                    mintick,
                    &ws.broker,
                ),
            };
            ws.histories[h_idx].push(v);
        }
    }

    let last_close = bars.last().map_or(0.0, |b| b.close);
    let final_equity = if bars.is_empty() {
        flat.settings.initial_capital
    } else {
        ws.broker.equity(last_close)
    };
    let extremes = ws.broker.extremes();
    let trades = if collect_trades {
        ws.broker
            .closed_trades
            .iter()
            .map(|t| t.to_record(strings))
            .collect()
    } else {
        Vec::new()
    };
    let equity_curve = if collect_equity {
        ws.broker.equity_curve.clone()
    } else {
        Vec::new()
    };

    Some(BacktestResult {
        execution_path: ExecutionPath::FlatIrCpu,
        initial_capital: flat.settings.initial_capital,
        net_profit: ws.broker.net_profit,
        open_profit: ws.broker.last_open_profit_net(),
        final_equity,
        max_drawdown: extremes.max_drawdown,
        max_drawdown_percent: extremes.max_drawdown_percent,
        closed_trade_drawdown: ws.broker.closed_trade_drawdown,
        max_runup: extremes.max_runup,
        max_runup_percent: extremes.max_runup_percent,
        closed_trades_count: ws.broker.closed_count,
        open_trades_count: ws.broker.open_len,
        win_trades: ws.broker.win_count,
        loss_trades: ws.broker.loss_count,
        gross_profit: ws.broker.gross_profit,
        gross_loss: ws.broker.gross_loss,
        ruin: ws.broker.ruin.as_ref().map(RuinInfo::from),
        trades,
        equity_curve,
        error: None,
    })
}

enum OffsetRes {
    Negative,
    Na,
    Index(usize),
}

#[inline]
fn parse_history_offset(v: Value) -> OffsetRes {
    let Some(n) = v.raw_number().filter(|x| x.is_finite()) else {
        return OffsetRes::Na;
    };
    let Some(i) = Value::integral(n).int_value() else {
        return if n < 0.0 {
            OffsetRes::Negative
        } else {
            OffsetRes::Na
        };
    };
    if i < 0 {
        OffsetRes::Negative
    } else {
        OffsetRes::Index(i as usize)
    }
}

#[inline]
fn parse_risk_limit(val: Value, kind: Value, strings: &[String]) -> Option<RiskLimit> {
    let v = val.raw_number()?;
    if !v.is_finite() || v < 0.0 {
        return None;
    }
    let k_id = kind.str_id()?;
    match resolve_str(k_id, strings) {
        "strategy.cash" => Some(RiskLimit::Cash(v)),
        "strategy.percent_of_equity" if v <= 100.0 => Some(RiskLimit::PercentOfEquity(v)),
        _ => None,
    }
}

#[inline]
fn read_builtin(
    field: BuiltinField,
    bar: &Bar,
    bar_index: usize,
    last_bar_index: i64,
    prev_close: Option<f64>,
    mintick: f64,
    broker: &CompactBroker,
) -> Value {
    match field {
        BuiltinField::Source(sf) => Value::Float(bar.field(sf)),
        BuiltinField::BarIndex => Value::Int(bar_index as i64),
        BuiltinField::Time => Value::Int(bar.open_time),
        BuiltinField::LastBarIndex => Value::Int(last_bar_index),
        BuiltinField::TaTr => prev_close.map_or(Value::Na, |pc| {
            Value::Float(true_range(bar, Some(pc)))
        }),
        BuiltinField::Mintick => Value::Float(mintick),
        BuiltinField::PointValue => Value::Float(1.0),
        BuiltinField::BarIsFirst => Value::Bool(bar_index == 0),
        BuiltinField::BarIsLast => Value::Bool(bar_index as i64 == last_bar_index),
        BuiltinField::BarIsHistory => Value::Bool(true),
        BuiltinField::BarIsConfirmed => Value::Bool(true),
        BuiltinField::StrategyPositionSize => Value::Float(broker.position_size()),
        BuiltinField::StrategyPositionAvgPrice => {
            if broker.position_size() == 0.0 {
                Value::Na
            } else {
                Value::Float(broker.average_price())
            }
        }
        BuiltinField::StrategyEquity => Value::Float(broker.equity(bar.close)),
        BuiltinField::StrategyNetProfit => Value::Float(broker.net_profit),
        BuiltinField::StrategyOpenProfit => Value::Float(broker.open_profit(bar.close)),
        BuiltinField::StrategyInitialCapital => Value::Float(broker.settings.initial_capital),
        BuiltinField::StrategyClosedTrades => Value::Int(broker.closed_count as i64),
        BuiltinField::StrategyOpenTrades => Value::Int(broker.open_len as i64),
        BuiltinField::StrategyWinTrades => Value::Int(broker.win_count as i64),
        BuiltinField::StrategyLossTrades => Value::Int(broker.loss_count as i64),
        BuiltinField::StrategyGrossProfit => Value::Float(broker.gross_profit),
        BuiltinField::StrategyGrossLoss => Value::Float(broker.gross_loss),
        BuiltinField::StrategyMaxDrawdown => {
            Value::Float(broker.equity_extremes(bar.close).max_drawdown)
        }
        BuiltinField::StrategyMaxDrawdownPct => {
            Value::Float(broker.equity_extremes(bar.close).max_drawdown_percent)
        }
        BuiltinField::StrategyMaxRunup => {
            Value::Float(broker.equity_extremes(bar.close).max_runup)
        }
        BuiltinField::StrategyMaxRunupPct => {
            Value::Float(broker.equity_extremes(bar.close).max_runup_percent)
        }
    }
}

#[inline]
fn eval_binary(op: BinOp, a: Value, b: Value) -> Option<Value> {
    match op {
        BinOp::Add => {
            if matches!((a, b), (Value::Str(_), Value::Str(_))) {
                return None;
            }
            if let (Value::Int(x), Value::Int(y)) = (a, b) {
                return Some(Value::Int(x.wrapping_add(y)));
            }
            Some(match (a.raw_number(), b.raw_number()) {
                (Some(x), Some(y)) => Value::Float(x + y),
                _ => Value::Na,
            })
        }
        BinOp::Sub => {
            if let (Value::Int(x), Value::Int(y)) = (a, b) {
                return Some(Value::Int(x.wrapping_sub(y)));
            }
            Some(match (a.raw_number(), b.raw_number()) {
                (Some(x), Some(y)) => Value::Float(x - y),
                _ => Value::Na,
            })
        }
        BinOp::Mul => {
            if let (Value::Int(x), Value::Int(y)) = (a, b) {
                return Some(Value::Int(x.wrapping_mul(y)));
            }
            Some(match (a.raw_number(), b.raw_number()) {
                (Some(x), Some(y)) => Value::Float(x * y),
                _ => Value::Na,
            })
        }
        BinOp::Div => Some(match (a.raw_number(), b.raw_number()) {
            (Some(x), Some(y)) => {
                if y == 0.0 {
                    Value::Na
                } else {
                    Value::Float(x / y)
                }
            }
            _ => Value::Na,
        }),
        BinOp::Mod => {
            if let (Value::Int(x), Value::Int(y)) = (a, b) {
                return Some(if y == 0 || (x == i64::MIN && y == -1) {
                    Value::Na
                } else {
                    Value::Int(x % y)
                });
            }
            Some(match (a.raw_number(), b.raw_number()) {
                (Some(x), Some(y)) => {
                    if y == 0.0 {
                        Value::Na
                    } else {
                        Value::Float(x % y)
                    }
                }
                _ => Value::Na,
            })
        }
        BinOp::Pow => Some(match (a.raw_number(), b.raw_number()) {
            (Some(x), Some(y)) => Value::Float(x.powf(y)),
            _ => Value::Na,
        }),
        BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
            if a.is_na() || b.is_na() {
                return Some(Value::Bool(false));
            }
            if let (Some(x), Some(y)) = (a.raw_number(), b.raw_number()) {
                return Some(Value::Bool(match op {
                    BinOp::Eq => x == y,
                    BinOp::Ne => x != y,
                    BinOp::Lt => x < y,
                    BinOp::Le => x <= y,
                    BinOp::Gt => x > y,
                    BinOp::Ge => x >= y,
                    _ => false,
                }));
            }
            Some(Value::Bool(if op == BinOp::Eq {
                a == b
            } else {
                a != b
            }))
        }
    }
}

fn eval_math(op: MathOp, vals: &[Value], mintick: f64) -> Value {
    let first = vals.first().copied().unwrap_or(Value::Na);
    match op {
        MathOp::Abs => {
            if let Value::Int(x) = first {
                return Value::Int(if x == i64::MIN { i64::MAX } else { x.abs() });
            }
            first.raw_number().map_or(Value::Na, |x| Value::Float(x.abs()))
        }
        MathOp::Sqrt => first.raw_number().map_or(Value::Na, |x| Value::Float(x.sqrt())),
        MathOp::Ln => first.raw_number().map_or(Value::Na, |x| Value::Float(x.ln())),
        MathOp::Log10 => first.raw_number().map_or(Value::Na, |x| Value::Float(x.log10())),
        MathOp::Exp => first.raw_number().map_or(Value::Na, |x| Value::Float(x.exp())),
        MathOp::Sin => first.raw_number().map_or(Value::Na, |x| Value::Float(x.sin())),
        MathOp::Cos => first.raw_number().map_or(Value::Na, |x| Value::Float(x.cos())),
        MathOp::Tan => first.raw_number().map_or(Value::Na, |x| Value::Float(x.tan())),
        MathOp::Asin => first.raw_number().map_or(Value::Na, |x| Value::Float(x.asin())),
        MathOp::Acos => first.raw_number().map_or(Value::Na, |x| Value::Float(x.acos())),
        MathOp::Atan => first.raw_number().map_or(Value::Na, |x| Value::Float(x.atan())),
        MathOp::ToDegrees => first
            .raw_number()
            .map_or(Value::Na, |x| Value::Float(x * 180.0 / std::f64::consts::PI)),
        MathOp::ToRadians => first
            .raw_number()
            .map_or(Value::Na, |x| Value::Float(x * std::f64::consts::PI / 180.0)),
        MathOp::Floor => match first.raw_number() {
            Some(x) if x.is_finite() => Value::integral(x.floor()),
            _ => Value::Na,
        },
        MathOp::Ceil => match first.raw_number() {
            Some(x) if x.is_finite() => Value::integral(x.ceil()),
            _ => Value::Na,
        },
        MathOp::Round => {
            let Some(x) = first.raw_number().filter(|x| x.is_finite()) else {
                return Value::Na;
            };
            if let Some(prec) = vals.get(1).and_then(|v| v.raw_number()) {
                let scale = 10_f64.powf(prec.round());
                return Value::Float((x * scale).round() / scale);
            }
            Value::integral(x.round())
        }
        MathOp::RoundToMintick => match first.raw_number() {
            Some(x) if x.is_finite() && mintick > 0.0 => Value::Float(PriceTick::new(mintick).snap(x)),
            _ => Value::Na,
        },
        MathOp::Sign => first.raw_number().map_or(Value::Na, |x| {
            Value::Float(if x > 0.0 {
                1.0
            } else if x < 0.0 {
                -1.0
            } else {
                0.0
            })
        }),
        MathOp::Pow => match (first.raw_number(), vals.get(1).and_then(|v| v.raw_number())) {
            (Some(x), Some(y)) => Value::Float(x.powf(y)),
            _ => Value::Na,
        },
        MathOp::Max | MathOp::Min => {
            if vals.is_empty() || vals.iter().any(|v| v.raw_number().is_none()) {
                return Value::Na;
            }
            let is_max = op == MathOp::Max;
            if vals.iter().all(|v| matches!(v, Value::Int(_))) {
                let mut best = match vals[0] {
                    Value::Int(n) => n,
                    _ => unreachable!(),
                };
                for v in &vals[1..] {
                    if let Value::Int(n) = *v {
                        best = if is_max { best.max(n) } else { best.min(n) };
                    }
                }
                return Value::Int(best);
            }
            let mut best = vals[0].raw_number().unwrap();
            for v in &vals[1..] {
                let n = v.raw_number().unwrap();
                best = if is_max { best.max(n) } else { best.min(n) };
            }
            Value::Float(best)
        }
        MathOp::Avg => {
            if vals.is_empty() || vals.iter().any(|v| v.raw_number().is_none()) {
                return Value::Na;
            }
            let sum: f64 = vals.iter().map(|v| v.raw_number().unwrap()).sum();
            Value::Float(sum / vals.len() as f64)
        }
    }
}

/// 直接调用上游 `katana_pine_wasm::pine::runtime::session::Session` 作为权威对照与回退实现。
pub fn run_upstream_reference(
    compiled: &CompiledProgram,
    bars: &[Bar],
    mintick: Option<f64>,
    params: &[ParamBinding],
    collect_trades: bool,
    collect_equity: bool,
    path_tag: ExecutionPath,
) -> BacktestResult {
    run_upstream_reference_with_limits(
        compiled,
        bars,
        mintick,
        params,
        collect_trades,
        collect_equity,
        path_tag,
        Limits::default(),
    )
}

/// 带自定义 `Limits` 的上游回退执行（显式传播运行时错误与超时失败，也便于单测覆盖超限路径）。
#[allow(clippy::too_many_arguments)]
pub fn run_upstream_reference_with_limits(
    compiled: &CompiledProgram,
    bars: &[Bar],
    mintick: Option<f64>,
    params: &[ParamBinding],
    collect_trades: bool,
    collect_equity: bool,
    path_tag: ExecutionPath,
    limits: Limits,
) -> BacktestResult {
    let mut input_map: HashMap<String, InputValue> = HashMap::new();
    for b in params {
        let iv = match &b.value {
            ParamValue::Int(n) => InputValue::Int(*n),
            ParamValue::Float(f) => InputValue::Float(*f),
            ParamValue::Bool(v) => InputValue::Bool(*v),
            ParamValue::String(s) => InputValue::String(s.clone()),
            ParamValue::Source(sf) => InputValue::Source(sf.as_str().to_owned()),
        };
        input_map.insert(b.id.clone(), iv);
    }
    let klines: Vec<Kline> = bars.iter().map(Bar::to_kline).collect();
    let mut session = Session::new(
        compiled.clone(),
        input_map,
        limits,
        mintick,
        SymbolInfo::default(),
        None,
        None,
    );
    let initial_capital = compiled
        .declaration
        .strategy
        .as_ref()
        .map_or(0.0, |s| s.initial_capital);
    if let Err(err) = session.load_history(&klines, false, None) {
        let msg = match err {
            RunError::Rejection => "upstream_rejection: bar timestamp regression or duplicate".to_owned(),
            RunError::Script(diag) => format!("[{}] {}", diag.code, diag.message),
        };
        return BacktestResult::failed(path_tag, initial_capital, msg);
    }
    let out = session.output();
    let Some(report) = out.strategy else {
        return BacktestResult::failed(
            path_tag,
            initial_capital,
            "missing_strategy_report: script produced no StrategyReport".to_owned(),
        );
    };
    let final_equity = report
        .equity
        .last()
        .copied()
        .unwrap_or(report.settings.initial_capital);

    let mut extremes =
        katana_pine_wasm::pine::strategy::EquityExtremes::starting_at(report.settings.initial_capital);
    for &eq in &report.equity {
        extremes.include(eq);
    }

    let mut net_profit = 0.0_f64;
    let mut closed_peak = 0.0_f64;
    let mut closed_trade_drawdown = 0.0_f64;
    for t in &report.trades {
        net_profit += t.profit;
        if net_profit > closed_peak {
            closed_peak = net_profit;
        }
        let dd = net_profit - closed_peak;
        if dd < closed_trade_drawdown {
            closed_trade_drawdown = dd;
        }
    }
    let win_trades = report.trades.iter().filter(|t| t.profit > 0.0).count();
    let loss_trades = report.trades.iter().filter(|t| t.profit < 0.0).count();
    let gross_profit: f64 = report
        .trades
        .iter()
        .filter(|t| t.profit > 0.0)
        .map(|t| t.profit)
        .sum();
    let gross_loss: f64 = -report
        .trades
        .iter()
        .filter(|t| t.profit < 0.0)
        .map(|t| t.profit)
        .sum::<f64>();

    let trades = if collect_trades {
        report
            .trades
            .iter()
            .map(|t| TradeRecord {
                id: t.id,
                entry_id: t.entry_id.clone(),
                exit_id: t.exit_id.clone(),
                entry_comment: t.entry_comment.clone(),
                exit_comment: t.exit_comment.clone(),
                is_long: t.is_long,
                quantity: t.quantity,
                entry_bar: t.entry_bar,
                entry_time: t.entry_time,
                entry_price: t.entry_price,
                exit_bar: t.exit_bar,
                exit_time: t.exit_time,
                exit_price: t.exit_price,
                commission: t.commission,
                profit: t.profit,
                max_runup: t.max_runup,
                max_drawdown: t.max_drawdown,
            })
            .collect()
    } else {
        Vec::new()
    };

    BacktestResult {
        execution_path: path_tag,
        initial_capital: report.settings.initial_capital,
        net_profit,
        open_profit: report.open_profit,
        final_equity,
        max_drawdown: extremes.max_drawdown,
        max_drawdown_percent: extremes.max_drawdown_percent,
        closed_trade_drawdown,
        max_runup: extremes.max_runup,
        max_runup_percent: extremes.max_runup_percent,
        closed_trades_count: report.trades.len(),
        open_trades_count: report.open_trades.len(),
        win_trades,
        loss_trades,
        gross_profit,
        gross_loss,
        ruin: report.ruin.as_ref().map(RuinInfo::from),
        trades,
        equity_curve: if collect_equity {
            report.equity
        } else {
            Vec::new()
        },
        error: None,
    }
}

#[cfg(test)]
mod isolation_tests {
    use super::*;
    use crate::ir::ParamValue;

    fn sample_bars() -> Vec<Bar> {
        (0..80)
            .map(|i| {
                let p = 100.0 + (i as f64 * 0.25).sin() * 5.0 + i as f64 * 0.05;
                Bar {
                    open_time: 1_700_000_000_000 + i as i64 * 60_000,
                    close_time: 1_700_000_000_000 + (i as i64 + 1) * 60_000,
                    open: p,
                    high: p + 1.0,
                    low: p - 1.0,
                    close: p + 0.2,
                    volume: 100.0,
                }
            })
            .collect()
    }

    #[test]
    fn default_worker_threads_leaves_core_for_service() {
        assert_eq!(worker_threads_for_cores(0), 1);
        assert_eq!(worker_threads_for_cores(1), 1);
        assert_eq!(worker_threads_for_cores(2), 1);
        assert_eq!(worker_threads_for_cores(4), 3);
        assert_eq!(worker_threads_for_cores(16), 15);
        let cores = thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
        let workers = default_worker_threads();
        assert!(workers >= 1);
        if cores >= 2 {
            assert_eq!(workers, cores - 1);
        } else {
            assert_eq!(workers, 1);
        }
    }

    #[test]
    fn single_cell_panic_is_isolated_and_other_cells_still_succeed() {
        let src = r#"//@version=6
strategy("PanicIso", overlay=true, initial_capital=10000)
n = input.int(4, "n")
if ta.crossover(ta.ema(close, n), ta.ema(close, 12))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.ema(close, n), ta.ema(close, 12))
    strategy.entry("S", strategy.short)
"#;
        let engine = BacktestEngine::compile(src).expect("compile");
        let bars = sample_bars();
        let mt = resolve_mintick(&bars, Some(0.01));
        let param_sets: Vec<Vec<ParamBinding>> = (2..18)
            .map(|n| {
                vec![ParamBinding {
                    id: "in_0".to_owned(),
                    value: ParamValue::Int(n),
                }]
            })
            .collect();
        let baseline = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, Some(2), false, false);
        let cancel = AtomicBool::new(false);
        let panic_at = 3usize;
        let got = engine.run_batch_with_eval_isolated(
            &param_sets,
            Some(2),
            Some(&cancel),
            |idx, params, ws| {
                if idx == panic_at {
                    panic!("injected test panic at cell 3");
                }
                engine.eval_params_with_workspace(&bars, Some(0.01), mt, params, false, false, ws)
            },
        );
        assert_eq!(got.len(), param_sets.len());
        for (idx, item) in got.iter().enumerate() {
            let res = item.as_ref().expect("not cancelled");
            if idx == panic_at {
                assert!(res.error.as_deref().unwrap_or("").contains("injected test panic at cell 3"));
            } else {
                assert!(res.is_ok(), "cell {idx} should still succeed: {:?}", res.error);
                assert_eq!(res.closed_trades_count, baseline[idx].closed_trades_count);
                assert!((res.net_profit - baseline[idx].net_profit).abs() <= 1e-12);
                assert!((res.closed_trade_drawdown - baseline[idx].closed_trade_drawdown).abs() <= 1e-12);
            }
        }
    }
}
