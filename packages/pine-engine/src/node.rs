// SPDX-License-Identifier: AGPL-3.0-only
//! `napi-rs` 原生 Node 绑定：面向本机服务（`packages/service`）的异步可取消 Pine 参数扫描接口。
//!
//! 进程安全与线程约束（见 PR #3994 审查）：
//! - 原生模块运行在管理下单与账户的本机服务进程内，绝不允许 Rust panic 穿越 `extern "C"` 中止进程：
//!   每份源码编译、每组参数执行均以 `catch_unwind` 独立包住（崩的那格返回 `None` / JS `null`，其余格照常产出），
//!   所有 `napi::Task::compute` 最外层再次以 `catch_unwind` 兜底并转为 `napi::Error`，由前端静默退回浏览器 WASM；
//! - 源码批量编译（`create_sweep_session`）与分块计算（`run_chunk`）全部在 libuv 异步工作线程执行，不占用 JS 主线程；
//! - 工作线程数默认取 `max(1, available_parallelism - 1)`，至少为交易与行情服务留出一个核。

use std::collections::BTreeMap;
use std::panic::{self, AssertUnwindSafe};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use napi::bindgen_prelude::{AsyncTask, Float64Array};
use napi::{Env, Task};
use napi_derive::napi;

use crate::cpu::{
    BacktestEngine, BacktestResult, ExecutionPath, default_worker_threads, panic_payload_message,
};
use crate::ir::{Bar, ParamBinding};

/// 包装所有 `napi::Task::compute` 边界：防止任何意外 panic 穿越 `extern "C"` 中止本机服务进程。
fn catch_napi_panic<T, F>(f: F) -> napi::Result<T>
where
    F: FnOnce() -> napi::Result<T>,
{
    match panic::catch_unwind(AssertUnwindSafe(f)) {
        Ok(result) => result,
        Err(payload) => Err(napi::Error::from_reason(format!(
            "pine-engine internal panic: {}",
            panic_payload_message(payload)
        ))),
    }
}

/// 运行期 CUDA 设备探测结果（当前 PR 仅启用多线程 CPU；GPU 加速在后续独立 PR 接入）。
#[napi(object)]
pub struct NativeCudaProbe {
    pub compiled_with_cuda: bool,
    pub cuda_available: bool,
    pub device_name: Option<String>,
    pub total_vram_bytes: Option<f64>,
    pub free_vram_bytes: Option<f64>,
    pub compute_capability: Option<String>,
    pub reason: Option<String>,
}

/// 单个参数单元的已平仓统计（与 `src/analysis/pine/protocol.ts::SweepCell` 逐字段对齐）。
#[derive(Clone, Debug, PartialEq)]
#[napi(object)]
pub struct NativeSweepCell {
    pub net: f64,
    pub trades: u32,
    pub drawdown: f64,
}

/// 批内单条作业的输出。
#[derive(Debug, PartialEq)]
#[napi(object)]
pub struct NativeSweepItemResult {
    pub index: u32,
    pub cell: Option<NativeSweepCell>,
}

/// 单次分块执行的返回包。
#[derive(Debug, PartialEq)]
#[napi(object)]
pub struct NativeSweepChunkOutput {
    pub backend: String,
    pub device_name: Option<String>,
    pub items: Vec<NativeSweepItemResult>,
    pub cancelled: bool,
}

/// 跨线程协作式取消令牌（对应 HTTP 连接 `abortOnDisconnect`）。
#[napi]
pub struct NativeCancelToken {
    cancelled: Arc<AtomicBool>,
}

impl Default for NativeCancelToken {
    fn default() -> Self {
        Self::new()
    }
}

#[napi]
impl NativeCancelToken {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }

    #[napi]
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }

    #[napi]
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

/// 探测本机 CUDA 设备（当前仅包含 CPU 多线程执行器，始终安全返回 `cuda_available: false`）。
#[napi]
pub fn probe_cuda() -> NativeCudaProbe {
    NativeCudaProbe {
        compiled_with_cuda: false,
        cuda_available: false,
        device_name: None,
        total_vram_bytes: None,
        free_vram_bytes: None,
        compute_capability: None,
        reason: Some("cuda_not_enabled".to_owned()),
    }
}

fn unpack_bars(flat: &[f64], interval_ms: f64) -> napi::Result<Vec<Bar>> {
    if !flat.len().is_multiple_of(6) {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!("bars length {} must be a multiple of 6", flat.len()),
        ));
    }
    let dt = if interval_ms.is_finite() && interval_ms > 0.0 {
        interval_ms
    } else {
        0.0
    };
    let mut bars = Vec::with_capacity(flat.len() / 6);
    for chunk in flat.chunks_exact(6) {
        bars.push(Bar {
            open_time: chunk[0] as i64,
            close_time: (chunk[0] + dt) as i64,
            open: chunk[1],
            high: chunk[2],
            low: chunk[3],
            close: chunk[4],
            volume: chunk[5],
        });
    }
    Ok(bars)
}

fn result_to_cell(res: &BacktestResult) -> Option<NativeSweepCell> {
    if res.error.is_some() || !res.net_profit.is_finite() || !res.closed_trade_drawdown.is_finite() {
        return None;
    }
    Some(NativeSweepCell {
        net: res.net_profit,
        trades: res.closed_trades_count.min(u32::MAX as usize) as u32,
        drawdown: res.closed_trade_drawdown,
    })
}

fn backend_label(path: &ExecutionPath) -> &'static str {
    match path {
        ExecutionPath::FlatIrCpu => "flat_ir_cpu",
        ExecutionPath::UpstreamCpuFallback(_) => "upstream_cpu_fallback",
    }
}

struct CompiledSourceEntry {
    engine: Option<BacktestEngine>,
}

fn compile_source_isolated(src: &str) -> CompiledSourceEntry {
    let engine = panic::catch_unwind(AssertUnwindSafe(|| {
        BacktestEngine::compile(src)
            .ok()
            .filter(BacktestEngine::is_strategy)
    }))
    .ok()
    .flatten();
    CompiledSourceEntry { engine }
}

fn compile_sources_parallel(
    sources: &[String],
    cancel: &AtomicBool,
) -> Vec<CompiledSourceEntry> {
    if sources.is_empty() {
        return Vec::new();
    }
    if sources.len() == 1 {
        if cancel.load(Ordering::Relaxed) {
            return vec![CompiledSourceEntry { engine: None }];
        }
        return vec![compile_source_isolated(&sources[0])];
    }
    let max_threads = default_worker_threads().min(sources.len());
    let chunk_size = sources.len().div_ceil(max_threads);
    let mut chunks_out: Vec<Vec<CompiledSourceEntry>> = thread::scope(|s| {
        let mut handles = Vec::with_capacity(max_threads);
        for slice in sources.chunks(chunk_size) {
            let handle = s.spawn(move || {
                let mut local = Vec::with_capacity(slice.len());
                for src in slice {
                    if cancel.load(Ordering::Relaxed) {
                        local.push(CompiledSourceEntry { engine: None });
                    } else {
                        local.push(compile_source_isolated(src));
                    }
                }
                local
            });
            handles.push((slice.len(), handle));
        }
        handles
            .into_iter()
            .map(|(len, h)| match h.join() {
                Ok(v) => v,
                Err(_) => (0..len)
                    .map(|_| CompiledSourceEntry { engine: None })
                    .collect(),
            })
            .collect()
    });
    let mut out = Vec::with_capacity(sources.len());
    for chunk in chunks_out.drain(..) {
        out.extend(chunk);
    }
    out
}

/// 异步创建扫描会话的任务：全部 K 线解包与多源码编译均在 libuv 后台线程池完成，不阻塞 JS 主线程。
pub struct CreateSweepSessionTask {
    bars_flat: Vec<f64>,
    interval_ms: f64,
    tick: f64,
    sources: Vec<String>,
    cancel: Arc<AtomicBool>,
}

impl CreateSweepSessionTask {
    fn compute_inner(&mut self) -> napi::Result<NativePineSweepSession> {
        let unpacked = unpack_bars(&self.bars_flat, self.interval_ms)?;
        let mintick = if self.tick.is_finite() && self.tick > 0.0 {
            Some(self.tick)
        } else {
            None
        };
        let compiled_sources = compile_sources_parallel(&self.sources, &self.cancel);
        Ok(NativePineSweepSession {
            bars: Arc::new(unpacked),
            mintick,
            sources: Arc::new(compiled_sources),
        })
    }
}

impl Task for CreateSweepSessionTask {
    type Output = NativePineSweepSession;
    type JsValue = NativePineSweepSession;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        catch_napi_panic(|| self.compute_inner())
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 异步创建扫描会话：
/// - `bars`：每根 6 个 `f64`（`time, open, high, low, close, volume`）；
/// - `interval_ms`：单根 K 线时长（毫秒）；
/// - `tick`：最小变动价位（`<= 0` 或非有限值时由引擎按收盘价推断）；
/// - `sources`：去重后的 Pine 源码表（单脚本 `input.*` 扫描时长度为 1，多源码在后台线程池并行编译）；
/// - `use_cuda`：保留参数以保持后续 GPU PR 接口前向兼容（当前忽略，走多线程 CPU）；
/// - `cancel`：可选取消令牌，客户端在编译阶段断连时可提前中止编译。
#[napi]
pub fn create_sweep_session(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    sources: Vec<String>,
    _use_cuda: Option<bool>,
    cancel: Option<&NativeCancelToken>,
) -> AsyncTask<CreateSweepSessionTask> {
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    AsyncTask::new(CreateSweepSessionTask {
        bars_flat: bars.as_ref().to_vec(),
        interval_ms,
        tick,
        sources,
        cancel: cancel_flag,
    })
}

/// 一次参数扫描会话：K 线与去重后的脚本源码经 `create_sweep_session` 异步编译一次，后续按 `order` 分块异步执行。
#[napi]
pub struct NativePineSweepSession {
    bars: Arc<Vec<Bar>>,
    mintick: Option<f64>,
    sources: Arc<Vec<CompiledSourceEntry>>,
}

#[napi]
impl NativePineSweepSession {
    /// 预估主执行后端提示（`"flat_ir_cpu"` / `"upstream_cpu_fallback"`）。
    #[napi]
    pub fn backend_hint(&self) -> String {
        let any_flat = self
            .sources
            .iter()
            .any(|s| s.engine.as_ref().is_some_and(BacktestEngine::is_flat_ir));
        if any_flat {
            "flat_ir_cpu".to_owned()
        } else {
            "upstream_cpu_fallback".to_owned()
        }
    }

    /// 设备名（CPU 多线程模式下返回 `None`）。
    #[napi]
    pub fn device_name(&self) -> Option<String> {
        None
    }

    /// 建议的单次流式分块大小（兼顾多线程吞吐、渐进渲染与低延迟取消）。
    #[napi]
    pub fn recommended_chunk_size(&self) -> u32 {
        let any_flat = self
            .sources
            .iter()
            .any(|s| s.engine.as_ref().is_some_and(BacktestEngine::is_flat_ir));
        if any_flat { 128 } else { 32 }
    }

    /// 在 libuv 线程池异步执行一个有序分块，支持跨线程取消。
    #[napi]
    pub fn run_chunk(
        &self,
        indices: Vec<u32>,
        source_indices: Vec<u32>,
        inputs_json: Vec<String>,
        cancel: Option<&NativeCancelToken>,
    ) -> napi::Result<AsyncTask<SweepChunkTask>> {
        let n = indices.len();
        if source_indices.len() != n || inputs_json.len() != n {
            return Err(napi::Error::new(
                napi::Status::InvalidArg,
                "indices, sourceIndices, and inputsJson must have identical length",
            ));
        }
        let cancel_flag = cancel
            .map(|c| Arc::clone(&c.cancelled))
            .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));

        Ok(AsyncTask::new(SweepChunkTask {
            bars: Arc::clone(&self.bars),
            mintick: self.mintick,
            sources: Arc::clone(&self.sources),
            indices,
            source_indices,
            inputs_json,
            cancel: cancel_flag,
        }))
    }
}

pub struct SweepChunkTask {
    bars: Arc<Vec<Bar>>,
    mintick: Option<f64>,
    sources: Arc<Vec<CompiledSourceEntry>>,
    indices: Vec<u32>,
    source_indices: Vec<u32>,
    inputs_json: Vec<String>,
    cancel: Arc<AtomicBool>,
}

impl SweepChunkTask {
    fn compute_inner(&mut self) -> napi::Result<NativeSweepChunkOutput> {
        let n = self.indices.len();
        if n == 0 || self.cancel.load(Ordering::Relaxed) {
            return Ok(NativeSweepChunkOutput {
                backend: "none".to_owned(),
                device_name: None,
                items: Vec::new(),
                cancelled: self.cancel.load(Ordering::Relaxed),
            });
        }

        // 按 source_index 分组，保留每条作业在当前分块中的位置。
        let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (pos, &sidx) in self.source_indices.iter().enumerate() {
            groups.entry(sidx as usize).or_default().push(pos);
        }

        let mut cells: Vec<Option<NativeSweepCell>> = vec![None; n];
        let mut seen_flat_cpu = false;
        let mut seen_upstream = false;
        let mut cancelled = false;

        if groups.len() == 1 {
            // 单源码（纯 input.* 扫描）：交给 engine.run_batch_cpu_cancelable 多线程隔离执行（至少留一个核）。
            if let Some((src_idx, positions)) = groups.into_iter().next()
                && let Some(engine) = self.sources.get(src_idx).and_then(|e| e.engine.as_ref())
            {
                let mut param_sets: Vec<Vec<ParamBinding>> = Vec::with_capacity(positions.len());
                for &pos in &positions {
                    let parsed: serde_json::Value =
                        serde_json::from_str(&self.inputs_json[pos]).unwrap_or(serde_json::Value::Null);
                    param_sets.push(engine.bindings_from_json(&parsed));
                }
                let results = engine.run_batch_cpu_cancelable(
                    &self.bars,
                    self.mintick,
                    &param_sets,
                    None,
                    false,
                    false,
                    &self.cancel,
                );
                for (pos, maybe_res) in positions.into_iter().zip(results.into_iter()) {
                    if let Some(res) = maybe_res {
                        match backend_label(&res.execution_path) {
                            "flat_ir_cpu" => seen_flat_cpu = true,
                            _ => seen_upstream = true,
                        }
                        cells[pos] = result_to_cell(&res);
                    } else {
                        cancelled = true;
                    }
                }
            }
        } else {
            // 多源码（含字面量改写轴）：跨源码分组并行执行，留出至少一个核给服务进程。
            let group_list: Vec<(usize, Vec<usize>)> = groups.into_iter().collect();
            let max_threads = default_worker_threads().min(group_list.len());
            let chunk_len = group_list.len().div_ceil(max_threads);
            let bars = &self.bars;
            let mintick = self.mintick;
            let sources = &self.sources;
            let inputs_json = &self.inputs_json;
            let cancel = &self.cancel;

            let worker_outputs: Vec<Vec<(usize, Option<NativeSweepCell>, &'static str, bool)>> =
                thread::scope(|s| {
                    let mut handles = Vec::with_capacity(max_threads);
                    for slice in group_list.chunks(chunk_len) {
                        handles.push(s.spawn(move || {
                            let mut local = Vec::new();
                            for (src_idx, positions) in slice {
                                if cancel.load(Ordering::Relaxed) {
                                    for &pos in positions {
                                        local.push((pos, None, "none", true));
                                    }
                                    continue;
                                }
                                let Some(engine) =
                                    sources.get(*src_idx).and_then(|e| e.engine.as_ref())
                                else {
                                    continue;
                                };
                                let group_run = panic::catch_unwind(AssertUnwindSafe(|| {
                                    let mut param_sets: Vec<Vec<ParamBinding>> =
                                        Vec::with_capacity(positions.len());
                                    for &pos in positions {
                                        let parsed: serde_json::Value =
                                            serde_json::from_str(&inputs_json[pos])
                                                .unwrap_or(serde_json::Value::Null);
                                        param_sets.push(engine.bindings_from_json(&parsed));
                                    }
                                    // 外层已跨源码并行，内层单线程复用 CpuWorkspace 且每格带 catch_unwind 隔离。
                                    engine.run_batch_cpu_cancelable(
                                        bars,
                                        mintick,
                                        &param_sets,
                                        Some(1),
                                        false,
                                        false,
                                        cancel,
                                    )
                                }));
                                match group_run {
                                    Ok(results) => {
                                        for (&pos, maybe_res) in
                                            positions.iter().zip(results.into_iter())
                                        {
                                            if let Some(res) = maybe_res {
                                                local.push((
                                                    pos,
                                                    result_to_cell(&res),
                                                    backend_label(&res.execution_path),
                                                    false,
                                                ));
                                            } else {
                                                local.push((pos, None, "none", true));
                                            }
                                        }
                                    }
                                    Err(_) => {
                                        // 整组意外 panic 时每格交 None，不拖垮其他分组或服务进程。
                                        for &pos in positions {
                                            local.push((pos, None, "none", false));
                                        }
                                    }
                                }
                            }
                            local
                        }));
                    }
                    handles
                        .into_iter()
                        .filter_map(|h| h.join().ok())
                        .collect()
                });

            for local in worker_outputs {
                for (pos, cell, label, was_cancelled) in local {
                    if was_cancelled {
                        cancelled = true;
                    } else {
                        match label {
                            "flat_ir_cpu" => seen_flat_cpu = true,
                            "upstream_cpu_fallback" => seen_upstream = true,
                            _ => {}
                        }
                        cells[pos] = cell;
                    }
                }
            }
        }

        let mut items = Vec::with_capacity(n);
        for (pos, &idx) in self.indices.iter().enumerate() {
            if cancelled && cells[pos].is_none() && self.cancel.load(Ordering::Relaxed) {
                continue;
            }
            items.push(NativeSweepItemResult {
                index: idx,
                cell: cells[pos].take(),
            });
        }

        let backend = match (seen_flat_cpu, seen_upstream) {
            (true, false) => "flat_ir_cpu",
            (false, true) => "upstream_cpu_fallback",
            (false, false) => "none",
            (true, true) => "mixed",
        }
        .to_owned();

        Ok(NativeSweepChunkOutput {
            backend,
            device_name: None,
            items,
            cancelled,
        })
    }
}

impl Task for SweepChunkTask {
    type Output = NativeSweepChunkOutput;
    type JsValue = NativeSweepChunkOutput;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        catch_napi_panic(|| self.compute_inner())
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catch_napi_panic_converts_panic_to_napi_error() {
        let err = catch_napi_panic::<(), _>(|| {
            panic!("boom inside compute");
        })
        .expect_err("panic must become napi::Error");
        assert!(err.reason.contains("boom inside compute"));
    }

    #[test]
    fn result_to_cell_maps_panicked_backtest_result_to_none() {
        let panicked = BacktestResult::failed(
            ExecutionPath::FlatIrCpu,
            10_000.0,
            "panic: injected".to_owned(),
        );
        assert!(result_to_cell(&panicked).is_none());
    }

    #[test]
    fn create_session_task_compiles_multiple_sources_off_main_thread() {
        let mut flat_bars = Vec::with_capacity(60 * 6);
        for i in 0..60 {
            let p = 100.0 + (i as f64 * 0.2).sin() * 4.0;
            flat_bars.extend_from_slice(&[
                1_700_000_000_000.0 + i as f64 * 60_000.0,
                p,
                p + 1.0,
                p - 1.0,
                p + 0.1,
                100.0,
            ]);
        }
        let sources = vec![
            r#"//@version=6
strategy("A", overlay=true)
if ta.crossover(ta.ema(close, 3), ta.ema(close, 9))
    strategy.entry("L", strategy.long)
"#
            .to_owned(),
            "not valid pine {{{".to_owned(),
            r#"//@version=6
strategy("B", overlay=true)
if ta.crossover(ta.ema(close, 5), ta.ema(close, 13))
    strategy.entry("L", strategy.long)
"#
            .to_owned(),
        ];
        let mut task = CreateSweepSessionTask {
            bars_flat: flat_bars,
            interval_ms: 60_000.0,
            tick: 0.01,
            sources,
            cancel: Arc::new(AtomicBool::new(false)),
        };
        let session = task.compute().expect("create session");
        assert!(session.sources[0].engine.is_some());
        assert!(session.sources[1].engine.is_none());
        assert!(session.sources[2].engine.is_some());
    }
}
