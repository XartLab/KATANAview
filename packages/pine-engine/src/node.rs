// SPDX-License-Identifier: AGPL-3.0-only
//! `napi-rs` 原生 Node 绑定：面向本机服务（`packages/service`）的异步可取消 Pine 参数扫描接口。
//!
//! 执行路径自动分级（原生多线程 Rust Flat IR CPU -> 上游 Rust Session）：
//! - 同一脚本的多组 `input.*` 参数只编译与降级一次，按 chunk 异步在 libuv 线程池执行，不阻塞 Node HTTP 事件循环；
//! - 若参数网格包含字面量改写（多个 `sourceIndex`），自动按源码分组并跨线程并行执行；
//! - 单元格结果 `{ net, trades, drawdown }` 严格匹配前端 `src/analysis/pine/sweep-cell.ts` 的已平仓累计回撤口径（`drawdown <= 0`），
//!   运行出错时返回 `None`（前端显示为不可用格位，与 WASM Worker 保持一致）。

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use napi::bindgen_prelude::{AsyncTask, Float64Array};
use napi::{Env, Task};
use napi_derive::napi;

use crate::cpu::{BacktestEngine, BacktestResult, ExecutionPath};
use crate::ir::{Bar, ParamBinding};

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
#[derive(Clone)]
#[napi(object)]
pub struct NativeSweepCell {
    pub net: f64,
    pub trades: u32,
    pub drawdown: f64,
}

/// 批内单条作业的输出。
#[napi(object)]
pub struct NativeSweepItemResult {
    pub index: u32,
    pub cell: Option<NativeSweepCell>,
}

/// 单次分块执行的返回包。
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

/// 一次参数扫描会话：K 线与去重后的脚本源码在构造时解析/编译一次，后续按 `order` 分块异步执行。
#[napi]
pub struct NativePineSweepSession {
    bars: Arc<Vec<Bar>>,
    mintick: Option<f64>,
    sources: Arc<Vec<CompiledSourceEntry>>,
}

#[napi]
impl NativePineSweepSession {
    /// 创建扫描会话：
    /// - `bars`：每根 6 个 `f64`（`time, open, high, low, close, volume`）；
    /// - `interval_ms`：单根 K 线时长（毫秒）；
    /// - `tick`：最小变动价位（`<= 0` 或非有限值时由引擎按收盘价推断）；
    /// - `sources`：去重后的 Pine 源码表（单脚本 `input.*` 扫描时长度为 1）；
    /// - `use_cuda`：保留参数以保持后续 GPU PR 接口前向兼容（当前忽略，走多线程 CPU）。
    #[napi(constructor)]
    pub fn new(
        bars: Float64Array,
        interval_ms: f64,
        tick: f64,
        sources: Vec<String>,
        _use_cuda: Option<bool>,
    ) -> napi::Result<Self> {
        let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
        let mintick = if tick.is_finite() && tick > 0.0 {
            Some(tick)
        } else {
            None
        };

        let mut compiled_sources = Vec::with_capacity(sources.len());
        for src in sources {
            let engine = BacktestEngine::compile(&src)
                .ok()
                .filter(BacktestEngine::is_strategy);
            compiled_sources.push(CompiledSourceEntry { engine });
        }

        Ok(Self {
            bars: Arc::new(unpacked),
            mintick,
            sources: Arc::new(compiled_sources),
        })
    }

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

impl Task for SweepChunkTask {
    type Output = NativeSweepChunkOutput;
    type JsValue = NativeSweepChunkOutput;

    fn compute(&mut self) -> napi::Result<Self::Output> {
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
            // 单源码（纯 input.* 扫描）：直接将所有作业交给 engine.run_batch_cpu_cancelable 多线程执行。
            let (src_idx, positions) = groups.into_iter().next().expect("non-empty groups");
            if let Some(engine) = self.sources.get(src_idx).and_then(|e| e.engine.as_ref()) {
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
            // 多源码（含字面量改写轴）：跨源码分组并行执行，充分利用多核 CPU。
            let group_list: Vec<(usize, Vec<usize>)> = groups.into_iter().collect();
            let max_threads = thread::available_parallelism()
                .map(|t| t.get())
                .unwrap_or(1)
                .max(1)
                .min(group_list.len());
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
                                let Some(engine) = sources.get(*src_idx).and_then(|e| e.engine.as_ref()) else {
                                    continue;
                                };
                                let mut param_sets: Vec<Vec<ParamBinding>> =
                                    Vec::with_capacity(positions.len());
                                for &pos in positions {
                                    let parsed: serde_json::Value =
                                        serde_json::from_str(&inputs_json[pos])
                                            .unwrap_or(serde_json::Value::Null);
                                    param_sets.push(engine.bindings_from_json(&parsed));
                                }
                                // 外层已跨源码并行，内层单线程复用同一份 CpuWorkspace 避免线程过度订阅。
                                let results = engine.run_batch_cpu_cancelable(
                                    bars,
                                    mintick,
                                    &param_sets,
                                    Some(1),
                                    false,
                                    false,
                                    cancel,
                                );
                                for (&pos, maybe_res) in positions.iter().zip(results.into_iter()) {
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
                            local
                        }));
                    }
                    handles
                        .into_iter()
                        .map(|h| h.join().expect("pine-engine group worker panicked"))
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

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}
