// SPDX-License-Identifier: AGPL-3.0-only
//! `napi-rs` 原生 Node 绑定：面向本机服务（`packages/service`）的异步可取消 Pine 参数扫描接口。
//!
//! 执行路径自动分级（CUDA -> 原生多线程 Rust Flat IR CPU -> 上游 Rust Session）：
//! - 同一脚本的多组 `input.*` 参数只编译与降级一次，按 chunk 异步在 libuv 线程池执行，不阻塞 Node HTTP 事件循环；
//! - 若参数网格包含字面量改写（不同 `source`），按 `sourceIndex` 自动分组，每组共享一次编译与并行执行；
//! - 单元格结果 `{ net, trades, drawdown }` 严格匹配前端 `src/analysis/pine/sweep-cell.ts` 的已平仓累计回撤口径（`drawdown <= 0`）。

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use napi::bindgen_prelude::{AsyncTask, Float64Array};
use napi::{Env, Task};
use napi_derive::napi;

use std::time::Instant;

use crate::broker::ExitOverlayConfig;
use crate::cpu::{BacktestEngine, BacktestResult, ExecutionPath, StrategyOverrides, TestWindow};
use crate::cuda::runtime::{CudaRunConfig, probe_cuda_device, run_batch_auto};
use crate::ir::{Bar, ParamBinding, ParamValue, SourceField};
use crate::report::{FullBacktestOptions, introspect_script, run_full_backtest};
use crate::vbt::{
    CostStressConfig, CostStressReport, CpcvConfig, MonteCarloConfig, MonteCarloReport,
    MultiSymbolScanOptions, PortfolioCombineConfig, PortfolioComponentInput, SymbolSeries,
    analyze_grid_plateau, combine_portfolios, run_cost_stress, run_cpcv, run_monte_carlo,
    run_multi_symbol_scan,
};
use crate::walk_forward::{
    GridCellCompact,
    GridRankConfig, MAX_GRID_COMBINATIONS, ObjectiveMetric, OosEvaluationMode, ParamAxis,
    WalkForwardConfig, WalkForwardMode, run_walk_forward_with_compile_ms, sweep_grid_nd,
};
use katana_pine_wasm::pine::compiler::program::InputValue;

/// 运行期 CUDA 设备探测结果（永不 panic）。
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

/// 探测本机 CUDA 驱动与 NVRTC 可用性（无 GPU 或未编入 `cuda` 特性时安全返回 `cuda_available: false`）。
#[napi]
pub fn probe_cuda() -> NativeCudaProbe {
    let compiled_with_cuda = cfg!(feature = "cuda");
    match probe_cuda_device(0) {
        Ok(info) => NativeCudaProbe {
            compiled_with_cuda,
            cuda_available: true,
            device_name: Some(info.name),
            total_vram_bytes: Some(info.total_vram_bytes as f64),
            free_vram_bytes: Some(info.free_vram_bytes as f64),
            compute_capability: Some(format!("{}.{}", info.compute_capability.0, info.compute_capability.1)),
            reason: None,
        },
        Err(err) => NativeCudaProbe {
            compiled_with_cuda,
            cuda_available: false,
            device_name: None,
            total_vram_bytes: None,
            free_vram_bytes: None,
            compute_capability: None,
            reason: Some(err.to_string()),
        },
    }
}

fn unpack_bars(flat: &[f64], interval_ms: f64) -> napi::Result<Vec<Bar>> {
    if flat.len() % 6 != 0 {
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
    if !res.net_profit.is_finite() || !res.closed_trade_drawdown.is_finite() {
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
        ExecutionPath::FlatIrCuda => "cuda",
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
    use_cuda: bool,
    cuda_available: bool,
    device_name: Option<String>,
}

#[napi]
impl NativePineSweepSession {
    /// 创建扫描会话：
    /// - `bars`：每根 6 个 `f64`（`time, open, high, low, close, volume`）；
    /// - `interval_ms`：单根 K 线时长（毫秒）；
    /// - `tick`：最小变动价位（`<= 0` 或非有限值时由引擎按收盘价推断）；
    /// - `sources`：去重后的 Pine 源码表（单脚本 `input.*` 扫描时长度为 1）；
    /// - `use_cuda`：是否优先尝试 CUDA（默认 `true`，不可用时静默回退多线程 CPU）。
    #[napi(constructor)]
    pub fn new(
        bars: Float64Array,
        interval_ms: f64,
        tick: f64,
        sources: Vec<String>,
        use_cuda: Option<bool>,
    ) -> napi::Result<Self> {
        let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
        let mintick = if tick.is_finite() && tick > 0.0 {
            Some(tick)
        } else {
            None
        };

        let mut compiled_sources = Vec::with_capacity(sources.len());
        for src in sources {
            let engine = BacktestEngine::compile(&src).ok().filter(BacktestEngine::is_strategy);
            compiled_sources.push(CompiledSourceEntry { engine });
        }

        let want_cuda = use_cuda.unwrap_or(true);
        let (cuda_available, device_name) = if want_cuda {
            match probe_cuda_device(0) {
                Ok(info) => (true, Some(info.name)),
                Err(_) => (false, None),
            }
        } else {
            (false, None)
        };

        Ok(Self {
            bars: Arc::new(unpacked),
            mintick,
            sources: Arc::new(compiled_sources),
            use_cuda: want_cuda,
            cuda_available,
            device_name,
        })
    }

    /// 预估主执行后端提示（`"cuda"` / `"flat_ir_cpu"` / `"upstream_cpu_fallback"`）。
    #[napi]
    pub fn backend_hint(&self) -> String {
        let any_flat = self
            .sources
            .iter()
            .any(|s| s.engine.as_ref().is_some_and(BacktestEngine::is_flat_ir));
        if self.use_cuda && self.cuda_available && any_flat {
            "cuda".to_owned()
        } else if any_flat {
            "flat_ir_cpu".to_owned()
        } else {
            "upstream_cpu_fallback".to_owned()
        }
    }

    /// 若探测到可用 CUDA 设备则返回其名称。
    #[napi]
    pub fn device_name(&self) -> Option<String> {
        self.device_name.clone()
    }

    /// 建议的单次流式分块大小（CUDA 单源码大批量优先吞吐；CPU 优先渐进回报与低延迟取消）。
    #[napi]
    pub fn recommended_chunk_size(&self) -> u32 {
        let single_flat = self.sources.len() == 1
            && self.sources[0]
                .engine
                .as_ref()
                .is_some_and(BacktestEngine::is_flat_ir);
        if self.use_cuda && self.cuda_available && single_flat {
            4096
        } else if single_flat {
            128
        } else {
            32
        }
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
            use_cuda: self.use_cuda && self.cuda_available,
            device_name: self.device_name.clone(),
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
    use_cuda: bool,
    device_name: Option<String>,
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
                device_name: self.device_name.clone(),
                items: Vec::new(),
                cancelled: self.cancel.load(Ordering::Relaxed),
            });
        }

        // 按 source_index 分组，保留每条作业在当前分块中的位置，使相同源码的作业共享同一批执行。
        let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (pos, &sidx) in self.source_indices.iter().enumerate() {
            groups.entry(sidx as usize).or_default().push(pos);
        }

        let mut cells: Vec<Option<NativeSweepCell>> = vec![None; n];
        let mut seen_cuda = false;
        let mut seen_flat_cpu = false;
        let mut seen_upstream = false;
        let mut cancelled = false;

        for (src_idx, positions) in groups {
            if self.cancel.load(Ordering::Relaxed) {
                cancelled = true;
                break;
            }
            let Some(entry) = self.sources.get(src_idx) else {
                continue;
            };
            let Some(engine) = entry.engine.as_ref() else {
                continue;
            };

            let mut param_sets: Vec<Vec<ParamBinding>> = Vec::with_capacity(positions.len());
            for &pos in &positions {
                let parsed: serde_json::Value =
                    serde_json::from_str(&self.inputs_json[pos]).unwrap_or(serde_json::Value::Null);
                param_sets.push(engine.bindings_from_json(&parsed));
            }

            if self.use_cuda && engine.is_flat_ir() && positions.len() >= 16 {
                let cfg = CudaRunConfig::default();
                let (results, report) =
                    run_batch_auto(engine, &self.bars, self.mintick, &param_sets, &cfg);
                if report.backend_used == "cuda" {
                    seen_cuda = true;
                }
                for (pos, res) in positions.into_iter().zip(results.iter()) {
                    match backend_label(&res.execution_path) {
                        "cuda" => seen_cuda = true,
                        "flat_ir_cpu" => seen_flat_cpu = true,
                        _ => seen_upstream = true,
                    }
                    cells[pos] = result_to_cell(res);
                }
            } else {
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
                            "cuda" => seen_cuda = true,
                            "flat_ir_cpu" => seen_flat_cpu = true,
                            _ => seen_upstream = true,
                        }
                        cells[pos] = result_to_cell(&res);
                    } else {
                        cancelled = true;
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

        let backend = match (seen_cuda, seen_flat_cpu, seen_upstream) {
            (true, false, false) => "cuda",
            (false, true, false) => "flat_ir_cpu",
            (false, false, true) => "upstream_cpu_fallback",
            (false, false, false) => "none",
            _ => "mixed",
        }
        .to_owned();

        Ok(NativeSweepChunkOutput {
            backend,
            device_name: self.device_name.clone(),
            items,
            cancelled,
        })
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}


#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsParamAxis {
    id: String,
    values: Vec<serde_json::Value>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsGridConfig {
    axes: Vec<JsParamAxis>,
    #[serde(default)]
    overrides: StrategyOverrides,
    #[serde(default)]
    objective: Option<String>,
    #[serde(default)]
    min_trades: Option<usize>,
    #[serde(default)]
    max_drawdown_percent: Option<f64>,
    #[serde(default)]
    top_k: Option<usize>,
    #[serde(default)]
    verify_top_upstream: Option<bool>,
    #[serde(default)]
    use_cuda: Option<bool>,
    #[serde(default)]
    include_all_cells: Option<bool>,
    #[serde(default)]
    max_combinations: Option<usize>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsWalkForwardConfig {
    axes: Vec<JsParamAxis>,
    #[serde(default)]
    overrides: StrategyOverrides,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    oos_mode: Option<String>,
    train_bars: usize,
    test_bars: usize,
    #[serde(default)]
    step_bars: Option<usize>,
    #[serde(default)]
    purge_bars: Option<usize>,
    #[serde(default)]
    max_folds: Option<usize>,
    #[serde(default)]
    objective: Option<String>,
    #[serde(default)]
    min_trades: Option<usize>,
    #[serde(default)]
    max_drawdown_percent: Option<f64>,
    #[serde(default)]
    top_k: Option<usize>,
    #[serde(default)]
    verify_top_upstream: Option<bool>,
    #[serde(default)]
    use_cuda: Option<bool>,
    #[serde(default)]
    max_combinations: Option<usize>,
}

fn coerce_axes_for_engine(
    engine: &BacktestEngine,
    js_axes: &[JsParamAxis],
) -> napi::Result<Vec<ParamAxis>> {
    let mut axes = Vec::with_capacity(js_axes.len());
    for axis in js_axes {
        let mut values = Vec::with_capacity(axis.values.len());
        for raw in &axis.values {
            // 复用上游 input_overrides 规则进行强类型收敛，确保与 pine-wasm 完全一致。
            let mut obj = serde_json::Map::new();
            obj.insert(axis.id.clone(), raw.clone());
            let map = katana_pine_wasm::output::input_overrides(
                &engine.compiled,
                &serde_json::Value::Object(obj),
            );
            let pv = if let Some(val) = map.get(&axis.id) {
                match val {
                    InputValue::Int(n) => ParamValue::Int(*n),
                    InputValue::Float(f) => ParamValue::Float(*f),
                    InputValue::Bool(b) => ParamValue::Bool(*b),
                    InputValue::String(s) => ParamValue::String(s.clone()),
                    InputValue::Source(s) => SourceField::from_name(s)
                        .map(ParamValue::Source)
                        .ok_or_else(|| {
                            napi::Error::new(
                                napi::Status::InvalidArg,
                                format!("unsupported source value `{s}` on axis `{}`", axis.id),
                            )
                        })?,
                    InputValue::Color(_) => {
                        return Err(napi::Error::new(
                            napi::Status::InvalidArg,
                            format!("color input `{}` is not supported as a sweep axis", axis.id),
                        ));
                    }
                }
            } else {
                // 未在 input_schema 中声明或类型需按 JSON 原始值回退推断
                match raw {
                    serde_json::Value::Bool(b) => ParamValue::Bool(*b),
                    serde_json::Value::Number(n) => {
                        if let Some(i) = n.as_i64() {
                            ParamValue::Int(i)
                        } else if let Some(f) = n.as_f64() {
                            ParamValue::Float(f)
                        } else {
                            return Err(napi::Error::new(
                                napi::Status::InvalidArg,
                                format!("non-finite number on axis `{}`", axis.id),
                            ));
                        }
                    }
                    serde_json::Value::String(s) => ParamValue::String(s.clone()),
                    _ => {
                        return Err(napi::Error::new(
                            napi::Status::InvalidArg,
                            format!("unsupported value on axis `{}`", axis.id),
                        ));
                    }
                }
            };
            values.push(pv);
        }
        axes.push(ParamAxis {
            id: axis.id.clone(),
            values,
        });
    }
    Ok(axes)
}

fn parse_objective(raw: Option<&str>) -> napi::Result<ObjectiveMetric> {
    match raw {
        None => Ok(ObjectiveMetric::NetProfit),
        Some(s) => ObjectiveMetric::parse_str(s).ok_or_else(|| {
            napi::Error::new(
                napi::Status::InvalidArg,
                format!("unknown objective metric: {s}"),
            )
        }),
    }
}

pub struct GridNdTask {
    bars: Vec<Bar>,
    mintick: Option<f64>,
    source: String,
    config_json: String,
    cancel: Arc<AtomicBool>,
}

impl Task for GridNdTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        let js_cfg: JsGridConfig = serde_json::from_str(&self.config_json).map_err(|e| {
            napi::Error::new(napi::Status::InvalidArg, format!("invalid grid config: {e}"))
        })?;
        let base_engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let engine = base_engine.with_overrides(&js_cfg.overrides).map_err(|e| {
            napi::Error::new(napi::Status::InvalidArg, format!("invalid overrides: {e}"))
        })?;
        let axes = coerce_axes_for_engine(&engine, &js_cfg.axes)?;
        let rank_cfg = GridRankConfig {
            objective: parse_objective(js_cfg.objective.as_deref())?,
            min_trades: js_cfg.min_trades.unwrap_or(1),
            max_drawdown_percent: js_cfg.max_drawdown_percent,
            top_k: js_cfg.top_k.unwrap_or(10).max(1),
            verify_top_upstream: js_cfg.verify_top_upstream.unwrap_or(true),
            use_cuda: js_cfg.use_cuda.unwrap_or(true),
            include_all_cells: js_cfg.include_all_cells.unwrap_or(false),
            max_combinations: js_cfg
                .max_combinations
                .unwrap_or(MAX_GRID_COMBINATIONS)
                .min(MAX_GRID_COMBINATIONS),
            cuda_config: CudaRunConfig::default(),
        };
        let report = sweep_grid_nd(
            &engine,
            &self.bars,
            self.mintick,
            &axes,
            &rank_cfg,
            &self.cancel,
        )
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;

        serde_json::to_string(&report)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 在 libuv 线程池异步运行任意 3+ 维参数笛卡尔积网格扫描并返回 JSON 报告。
#[napi]
pub fn run_pine_grid_nd(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    source: String,
    config_json: String,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<GridNdTask>> {
    let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
    let mintick = if tick.is_finite() && tick > 0.0 {
        Some(tick)
    } else {
        None
    };
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(GridNdTask {
        bars: unpacked,
        mintick,
        source,
        config_json,
        cancel: cancel_flag,
    }))
}

pub struct WalkForwardTask {
    bars: Vec<Bar>,
    mintick: Option<f64>,
    source: String,
    config_json: String,
    cancel: Arc<AtomicBool>,
}

impl Task for WalkForwardTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        let js_cfg: JsWalkForwardConfig =
            serde_json::from_str(&self.config_json).map_err(|e| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("invalid walk-forward config: {e}"),
                )
            })?;
        let t_compile = Instant::now();
        let base_engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let engine = base_engine.with_overrides(&js_cfg.overrides).map_err(|e| {
            napi::Error::new(napi::Status::InvalidArg, format!("invalid overrides: {e}"))
        })?;
        let compile_ms = t_compile.elapsed().as_secs_f64() * 1000.0;

        let axes = coerce_axes_for_engine(&engine, &js_cfg.axes)?;
        let mode = match js_cfg.mode.as_deref() {
            None => WalkForwardMode::Rolling,
            Some(s) => WalkForwardMode::parse_str(s).ok_or_else(|| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("unknown walk-forward mode: {s}"),
                )
            })?,
        };
        let oos_mode = match js_cfg.oos_mode.as_deref() {
            None => OosEvaluationMode::Standalone,
            Some(s) => OosEvaluationMode::parse_str(s).ok_or_else(|| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("unknown oos mode: {s}"),
                )
            })?,
        };
        let wf_cfg = WalkForwardConfig {
            mode,
            oos_mode,
            train_bars: js_cfg.train_bars,
            test_bars: js_cfg.test_bars,
            step_bars: js_cfg.step_bars,
            purge_bars: js_cfg.purge_bars.unwrap_or(0),
            max_folds: js_cfg.max_folds,
            rank: GridRankConfig {
                objective: parse_objective(js_cfg.objective.as_deref())?,
                min_trades: js_cfg.min_trades.unwrap_or(1),
                max_drawdown_percent: js_cfg.max_drawdown_percent,
                top_k: js_cfg.top_k.unwrap_or(5).max(1),
                verify_top_upstream: js_cfg.verify_top_upstream.unwrap_or(true),
                use_cuda: js_cfg.use_cuda.unwrap_or(true),
                include_all_cells: false,
                max_combinations: js_cfg
                    .max_combinations
                    .unwrap_or(MAX_GRID_COMBINATIONS)
                    .min(MAX_GRID_COMBINATIONS),
                cuda_config: CudaRunConfig::default(),
            },
        };
        let report = run_walk_forward_with_compile_ms(
            &engine,
            &self.bars,
            self.mintick,
            &axes,
            &wf_cfg,
            &self.cancel,
            compile_ms,
        )
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e.to_string()))?;

        serde_json::to_string(&report)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 在 libuv 线程池异步运行单遍多折滚动/锚定 Walk-Forward 样本外验证并返回 JSON 报告。
#[napi]
pub fn run_pine_walk_forward(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    source: String,
    config_json: String,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<WalkForwardTask>> {
    let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
    let mintick = if tick.is_finite() && tick > 0.0 {
        Some(tick)
    } else {
        None
    };
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(WalkForwardTask {
        bars: unpacked,
        mintick,
        source,
        config_json,
        cancel: cancel_flag,
    }))
}

// ============================================================================
// V1-Step 1 & Step 2：脚本内省、全量三列策略报告、多标的扫描、CPCV、稳健度压测与组合净值合成
// ============================================================================

/// 静态内省 Pine 源码：返回编译诊断、声明、参数表与 GPU/Flat-IR 加速兼容性报告（JSON）。
#[napi]
pub fn introspect_pine_script(source: String) -> napi::Result<String> {
    let info = introspect_script(&source);
    serde_json::to_string(&info)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsBacktestConfig {
    #[serde(default)]
    inputs: serde_json::Value,
    #[serde(default)]
    overrides: StrategyOverrides,
    #[serde(default)]
    window: Option<TestWindow>,
    #[serde(default)]
    exit_overlay: ExitOverlayConfig,
    #[serde(default)]
    risk_free_percent: Option<f64>,
    #[serde(default)]
    per_year: Option<f64>,
    #[serde(default)]
    timezone_offset_ms: Option<i64>,
    #[serde(default)]
    include_trades: Option<bool>,
    #[serde(default)]
    include_curves: Option<bool>,
}

pub struct BacktestReportTask {
    bars: Vec<Bar>,
    mintick: Option<f64>,
    source: String,
    config_json: String,
    cancel: Arc<AtomicBool>,
}

impl Task for BacktestReportTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(napi::Error::new(napi::Status::Cancelled, "aborted"));
        }
        let js_cfg: JsBacktestConfig = if self.config_json.trim().is_empty() {
            serde_json::from_str("{}").unwrap()
        } else {
            serde_json::from_str(&self.config_json).map_err(|e| {
                napi::Error::new(napi::Status::InvalidArg, format!("invalid backtest config: {e}"))
            })?
        };
        let engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let params = if js_cfg.inputs.is_object() {
            engine.bindings_from_json(&js_cfg.inputs)
        } else {
            Vec::new()
        };
        let opts = FullBacktestOptions {
            overrides: js_cfg.overrides,
            window: js_cfg.window,
            exit_overlay: js_cfg.exit_overlay,
            risk_free_percent: js_cfg.risk_free_percent,
            per_year: js_cfg.per_year,
            timezone_offset_ms: js_cfg.timezone_offset_ms,
            include_trades: js_cfg.include_trades.unwrap_or(true),
            include_curves: js_cfg.include_curves.unwrap_or(true),
        };
        let report = run_full_backtest(&engine, &self.bars, self.mintick, &params, &opts)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;
        serde_json::to_string(&report)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 异步运行单次全量策略回测，返回 All/Long/Short 三列绩效、R1–R8 风险指标、基准曲线与月度收益表（JSON）。
#[napi]
pub fn run_pine_backtest(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    source: String,
    config_json: String,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<BacktestReportTask>> {
    let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
    let mintick = if tick.is_finite() && tick > 0.0 {
        Some(tick)
    } else {
        None
    };
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(BacktestReportTask {
        bars: unpacked,
        mintick,
        source,
        config_json,
        cancel: cancel_flag,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsSymbolMeta {
    symbol: String,
    interval_ms: f64,
    #[serde(default)]
    tick: f64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsMultiSymbolConfig {
    symbols: Vec<JsSymbolMeta>,
    #[serde(default)]
    inputs: serde_json::Value,
    #[serde(default)]
    options: MultiSymbolScanOptions,
}

pub struct MultiSymbolTask {
    source: String,
    symbols: Vec<SymbolSeries>,
    inputs: serde_json::Value,
    options: MultiSymbolScanOptions,
    cancel: Arc<AtomicBool>,
}

impl Task for MultiSymbolTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        let engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let params = if self.inputs.is_object() {
            engine.bindings_from_json(&self.inputs)
        } else {
            Vec::new()
        };
        let report =
            run_multi_symbol_scan(&engine, &self.symbols, &params, &self.options, &self.cancel)
                .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;
        serde_json::to_string(&report)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 异步运行 1 策略 × N 标的并行扫描，各标的 K 线通过 `bars_list` 零拷贝传入。
#[napi]
pub fn run_pine_multi_symbol(
    source: String,
    config_json: String,
    bars_list: Vec<Float64Array>,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<MultiSymbolTask>> {
    let js_cfg: JsMultiSymbolConfig = serde_json::from_str(&config_json).map_err(|e| {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("invalid multi-symbol config: {e}"),
        )
    })?;
    if js_cfg.symbols.len() != bars_list.len() {
        return Err(napi::Error::new(
            napi::Status::InvalidArg,
            format!(
                "symbols length ({}) != barsList length ({})",
                js_cfg.symbols.len(),
                bars_list.len()
            ),
        ));
    }
    let mut series = Vec::with_capacity(js_cfg.symbols.len());
    for (meta, raw_bars) in js_cfg.symbols.into_iter().zip(bars_list.iter()) {
        let unpacked = unpack_bars(raw_bars.as_ref(), meta.interval_ms)?;
        let mintick = if meta.tick.is_finite() && meta.tick > 0.0 {
            Some(meta.tick)
        } else {
            None
        };
        series.push(SymbolSeries {
            symbol: meta.symbol,
            bars: unpacked,
            mintick,
        });
    }
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(MultiSymbolTask {
        source,
        symbols: series,
        inputs: js_cfg.inputs,
        options: js_cfg.options,
        cancel: cancel_flag,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsCpcvConfig {
    axes: Vec<JsParamAxis>,
    #[serde(default)]
    overrides: StrategyOverrides,
    #[serde(default)]
    n_groups: Option<usize>,
    #[serde(default)]
    k_test: Option<usize>,
    #[serde(default)]
    purge_bars: Option<usize>,
    #[serde(default)]
    embargo_bars: Option<usize>,
    #[serde(default)]
    objective: Option<String>,
    #[serde(default)]
    min_trades: Option<usize>,
    #[serde(default)]
    max_combinations: Option<usize>,
}

pub struct CpcvTask {
    bars: Vec<Bar>,
    mintick: Option<f64>,
    source: String,
    config_json: String,
    cancel: Arc<AtomicBool>,
}

impl Task for CpcvTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        let js_cfg: JsCpcvConfig = serde_json::from_str(&self.config_json).map_err(|e| {
            napi::Error::new(napi::Status::InvalidArg, format!("invalid cpcv config: {e}"))
        })?;
        let base_engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let engine = base_engine.with_overrides(&js_cfg.overrides).map_err(|e| {
            napi::Error::new(napi::Status::InvalidArg, format!("invalid overrides: {e}"))
        })?;
        let axes = coerce_axes_for_engine(&engine, &js_cfg.axes)?;
        let cfg = CpcvConfig {
            n_groups: js_cfg.n_groups.unwrap_or(6),
            k_test: js_cfg.k_test.unwrap_or(2),
            purge_bars: js_cfg.purge_bars.unwrap_or(0),
            embargo_bars: js_cfg.embargo_bars.unwrap_or(0),
            objective: parse_objective(js_cfg.objective.as_deref())?,
            min_trades: js_cfg.min_trades.unwrap_or(0),
            max_combinations: js_cfg
                .max_combinations
                .unwrap_or(MAX_GRID_COMBINATIONS)
                .min(MAX_GRID_COMBINATIONS),
        };
        let report = run_cpcv(&engine, &self.bars, self.mintick, &axes, &cfg, &self.cancel)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;
        serde_json::to_string(&report)
            .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 异步运行组合净化交叉验证（CPCV）与 PBO 过拟合概率计算。
#[napi]
pub fn run_pine_cpcv(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    source: String,
    config_json: String,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<CpcvTask>> {
    let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
    let mintick = if tick.is_finite() && tick > 0.0 {
        Some(tick)
    } else {
        None
    };
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(CpcvTask {
        bars: unpacked,
        mintick,
        source,
        config_json,
        cancel: cancel_flag,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsRobustnessConfig {
    #[serde(default)]
    inputs: serde_json::Value,
    #[serde(default)]
    overrides: StrategyOverrides,
    #[serde(default)]
    window: Option<TestWindow>,
    #[serde(default)]
    exit_overlay: ExitOverlayConfig,
    #[serde(default)]
    monte_carlo: Option<MonteCarloConfig>,
    #[serde(default)]
    cost_stress: Option<CostStressConfig>,
}

#[derive(serde::Serialize)]
struct RobustnessBundle {
    monte_carlo: MonteCarloReport,
    cost_stress: CostStressReport,
}

pub struct RobustnessTask {
    bars: Vec<Bar>,
    mintick: Option<f64>,
    source: String,
    config_json: String,
    cancel: Arc<AtomicBool>,
}

impl Task for RobustnessTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(napi::Error::new(napi::Status::Cancelled, "aborted"));
        }
        let js_cfg: JsRobustnessConfig = if self.config_json.trim().is_empty() {
            serde_json::from_str("{}").unwrap()
        } else {
            serde_json::from_str(&self.config_json).map_err(|e| {
                napi::Error::new(
                    napi::Status::InvalidArg,
                    format!("invalid robustness config: {e}"),
                )
            })?
        };
        let engine = BacktestEngine::compile(&self.source).map_err(|e| {
            napi::Error::new(napi::Status::GenericFailure, format!("script_error: {e}"))
        })?;
        let params = if js_cfg.inputs.is_object() {
            engine.bindings_from_json(&js_cfg.inputs)
        } else {
            Vec::new()
        };
        let full_opts = FullBacktestOptions {
            overrides: js_cfg.overrides.clone(),
            window: js_cfg.window,
            exit_overlay: js_cfg.exit_overlay,
            include_trades: true,
            include_curves: false,
            ..FullBacktestOptions::default()
        };
        let base_report = run_full_backtest(&engine, &self.bars, self.mintick, &params, &full_opts)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;

        let mc_cfg = js_cfg.monte_carlo.unwrap_or_default();
        let monte_carlo =
            run_monte_carlo(&base_report.trades, base_report.risk.initial_capital, &mc_cfg)
                .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;

        let mut stress_cfg = js_cfg.cost_stress.unwrap_or_default();
        if stress_cfg.base_overrides.is_empty() {
            stress_cfg.base_overrides = js_cfg.overrides;
        }
        if stress_cfg.window.is_none() {
            stress_cfg.window = js_cfg.window;
        }
        if !stress_cfg.exit_overlay.is_active() {
            stress_cfg.exit_overlay = js_cfg.exit_overlay;
        }
        let cost_stress = run_cost_stress(&engine, &self.bars, self.mintick, &params, &stress_cfg)
            .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;

        serde_json::to_string(&RobustnessBundle {
            monte_carlo,
            cost_stress,
        })
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(output)
    }
}

/// 异步运行交易序列 Monte Carlo（重排 + Bootstrap）与手续费/滑点成本压力测试。
#[napi]
pub fn run_pine_robustness(
    bars: Float64Array,
    interval_ms: f64,
    tick: f64,
    source: String,
    config_json: String,
    cancel: Option<&NativeCancelToken>,
) -> napi::Result<AsyncTask<RobustnessTask>> {
    let unpacked = unpack_bars(bars.as_ref(), interval_ms)?;
    let mintick = if tick.is_finite() && tick > 0.0 {
        Some(tick)
    } else {
        None
    };
    let cancel_flag = cancel
        .map(|c| Arc::clone(&c.cancelled))
        .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
    Ok(AsyncTask::new(RobustnessTask {
        bars: unpacked,
        mintick,
        source,
        config_json,
        cancel: cancel_flag,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsPortfolioCombineRequest {
    components: Vec<PortfolioComponentInput>,
    #[serde(default)]
    config: PortfolioCombineConfig,
}

/// 合并多条策略或标的净值曲线，返回组合风险指标、分散度比率与相关性矩阵（JSON）。
#[napi]
pub fn combine_pine_portfolios(config_json: String) -> napi::Result<String> {
    let req: JsPortfolioCombineRequest = serde_json::from_str(&config_json).map_err(|e| {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("invalid portfolio combine config: {e}"),
        )
    })?;
    let report = combine_portfolios(&req.components, &req.config)
        .map_err(|e| napi::Error::new(napi::Status::InvalidArg, e))?;
    serde_json::to_string(&report)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsPlateauRequest {
    axis_sizes: Vec<usize>,
    cells: Vec<GridCellCompact>,
    #[serde(default)]
    target_combo_indices: Vec<usize>,
    #[serde(default = "default_plateau_tolerance")]
    tolerance_ratio: f64,
}

fn default_plateau_tolerance() -> f64 {
    0.7
}

/// 评估 N 维参数网格中候选点在直接 ±1 邻域内的平滑高原稳健度（识别孤岛尖峰与稳定高原）。
#[napi]
pub fn analyze_pine_grid_plateau(config_json: String) -> napi::Result<String> {
    let req: JsPlateauRequest = serde_json::from_str(&config_json).map_err(|e| {
        napi::Error::new(
            napi::Status::InvalidArg,
            format!("invalid plateau config: {e}"),
        )
    })?;
    let targets: Vec<usize> = if req.target_combo_indices.is_empty() {
        (0..req.cells.len()).collect()
    } else {
        req.target_combo_indices
    };
    let scores = analyze_grid_plateau(
        &req.axis_sizes,
        &req.cells,
        &targets,
        req.tolerance_ratio,
    );
    serde_json::to_string(&scores)
        .map_err(|e| napi::Error::new(napi::Status::GenericFailure, e.to_string()))
}
