// SPDX-License-Identifier: AGPL-3.0-only
//! 运行时 CUDA 调度器（`cudarc` 动态加载 + NVRTC `--fmad=false` + PTX 缓存 + 显存自动分批 +
//! Praxis CPU 抽样仲裁器 fail-closed + 无卡/异常自动回退 CPU）。

use std::time::Instant;

#[cfg(feature = "cuda")]
use crate::cpu::{ExecutionPath, resolve_mintick};
use crate::cpu::{BacktestEngine, BacktestResult};
use crate::cuda::arbiter::{ArbiterConfig, ArbiterMismatch, ArbiterVerdict};
use crate::cuda::cache::PtxCacheOrigin;
use crate::cuda::layout::{DEFAULT_GPU_HIST_CAP, VramBatchPlan};
use crate::ir::{Bar, FallbackReason, ParamBinding};
use serde::{Deserialize, Serialize};

/// 检测到的 CUDA GPU 设备信息。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CudaDeviceInfo {
    pub ordinal: usize,
    pub name: String,
    pub compute_capability: (i32, i32),
    pub total_vram_bytes: usize,
    pub free_vram_bytes: usize,
}

/// CUDA 批量回测运行配置。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CudaRunConfig {
    pub device_ordinal: usize,
    /// 可用显存安全预算比例（默认 `0.75`，为驱动/桌面留足余量，保证零 OOM）。
    pub vram_safety_ratio: f64,
    /// 非 OHLCV 变量历史环形槽深度（默认 `256`，越界 fail-closed 回退 CPU）。
    pub hist_cap: usize,
    /// 每个 CUDA block 的线程数（默认 `128`）。
    pub block_size: u32,
    /// Praxis TCB CPU 抽样仲裁器配置。
    pub arbiter: ArbiterConfig,
    /// 是否启用 Praxis 抽样仲裁（默认 `true`，仅基准对比时可显式关闭）。
    pub enable_arbiter: bool,
    /// CPU 回退/单行溢出重算时的线程数（`None` 表示自动检测逻辑核数）。
    pub cpu_threads: Option<usize>,
}

impl Default for CudaRunConfig {
    fn default() -> Self {
        Self {
            device_ordinal: 0,
            vram_safety_ratio: 0.75,
            hist_cap: DEFAULT_GPU_HIST_CAP,
            block_size: 128,
            arbiter: ArbiterConfig::default(),
            enable_arbiter: true,
            cpu_threads: None,
        }
    }
}

/// CUDA 执行遥测与回退报告（供基准测试与阶段 C 服务层原样输出）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CudaExecutionReport {
    pub backend_used: String,
    pub device: Option<CudaDeviceInfo>,
    pub cache_origin: Option<PtxCacheOrigin>,
    pub cache_key: Option<String>,
    pub nvrtc_compile_ms: f64,
    pub h2d_ms: f64,
    pub kernel_ms: f64,
    pub d2h_ms: f64,
    pub arbiter_ms: f64,
    pub total_ms: f64,
    pub batch_plan: Option<VramBatchPlan>,
    pub overflow_cpu_reruns: usize,
    pub arbiter_verdict: Option<ArbiterVerdict>,
    pub fallback_detail: Option<String>,
}

impl Default for CudaExecutionReport {
    fn default() -> Self {
        Self {
            backend_used: "unknown".to_owned(),
            device: None,
            cache_origin: None,
            cache_key: None,
            nvrtc_compile_ms: 0.0,
            h2d_ms: 0.0,
            kernel_ms: 0.0,
            d2h_ms: 0.0,
            arbiter_ms: 0.0,
            total_ms: 0.0,
            batch_plan: None,
            overflow_cpu_reruns: 0,
            arbiter_verdict: None,
            fallback_detail: None,
        }
    }
}

/// CUDA 路径失败原因。
#[derive(Clone, Debug, thiserror::Error)]
pub enum CudaError {
    #[error("当前构建未启用 `cuda` feature")]
    FeatureDisabled,
    #[error("当前环境未检测到可用 CUDA 驱动或 NVRTC 动态库：{0}")]
    NoCudaRuntime(String),
    #[error("脚本未降级到 Flat IR，需走上游 CPU 回退：{0}")]
    NotLowered(FallbackReason),
    #[error("暂不支持非 UTC 时区在 GPU 上执行：{0}")]
    UnsupportedTimezone(String),
    #[error("NVRTC 编译失败：{0}")]
    NvrtcCompile(String),
    #[error("CUDA 驱动调用失败：{0}")]
    Driver(String),
    #[error("Praxis CPU 抽样仲裁未通过（param_idx={}, field={}, first_diverging_bar={:?}, abs_diff={}）", .0.param_idx, .0.field, .0.first_diverging_bar, .0.abs_diff)]
    ArbiterRejected(ArbiterMismatch),
}

/// 无 panic 探测本机 CUDA 驱动与 NVRTC 动态库是否就绪。
pub fn probe_cuda_device(ordinal: usize) -> Result<CudaDeviceInfo, CudaError> {
    #[cfg(not(feature = "cuda"))]
    {
        let _ = ordinal;
        Err(CudaError::FeatureDisabled)
    }
    #[cfg(feature = "cuda")]
    {
        // 关键：cudarc 的 `culib()` 在缺库时会直接 panic，必须先用 `is_culib_present()` 零 panic 探测！
        let driver_ok = unsafe { cudarc::driver::sys::is_culib_present() };
        if !driver_ok {
            return Err(CudaError::NoCudaRuntime(
                "libcuda / nvcuda.dll not present".to_owned(),
            ));
        }
        let nvrtc_ok = unsafe { cudarc::nvrtc::sys::is_culib_present() };
        if !nvrtc_ok {
            return Err(CudaError::NoCudaRuntime(
                "libnvrtc / nvrtc64_*.dll not present".to_owned(),
            ));
        }
        let count = cudarc::driver::CudaContext::device_count()
            .map_err(|e| CudaError::NoCudaRuntime(e.to_string()))?;
        if count <= 0 || (ordinal as i32) >= count {
            return Err(CudaError::NoCudaRuntime(format!(
                "requested ordinal {ordinal}, detected {count} CUDA device(s)"
            )));
        }
        let ctx = cudarc::driver::CudaContext::new(ordinal)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let name = ctx
            .name()
            .unwrap_or_else(|_| format!("CUDA Device #{ordinal}"));
        let compute_capability = ctx
            .compute_capability()
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let (free_vram_bytes, total_vram_bytes) = ctx
            .mem_get_info()
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        Ok(CudaDeviceInfo {
            ordinal,
            name,
            compute_capability,
            total_vram_bytes,
            free_vram_bytes,
        })
    }
}

/// 严格 CUDA 批量执行：不回退 CPU，失败时返回具体 `CudaError`（供基准与诊断明确区分硬件路径）。
pub fn run_batch_cuda_strict(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    cfg: &CudaRunConfig,
) -> Result<(Vec<BacktestResult>, CudaExecutionReport), CudaError> {
    #[cfg(not(feature = "cuda"))]
    {
        let _ = (engine, bars, mintick, param_sets, cfg);
        Err(CudaError::FeatureDisabled)
    }
    #[cfg(feature = "cuda")]
    {
        run_batch_cuda_impl(engine, bars, mintick, param_sets, cfg)
    }
}

/// 自动调度批量回测：优先使用 CUDA + Praxis fail-closed 仲裁，无卡/未降级/仲裁拒收时透明回退原生多线程 CPU。
pub fn run_batch_auto(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    cfg: &CudaRunConfig,
) -> (Vec<BacktestResult>, CudaExecutionReport) {
    let t0 = Instant::now();
    if param_sets.is_empty() {
        let report = CudaExecutionReport {
            backend_used: "empty".to_owned(),
            total_ms: t0.elapsed().as_secs_f64() * 1000.0,
            ..CudaExecutionReport::default()
        };
        return (Vec::new(), report);
    }

    match run_batch_cuda_strict(engine, bars, mintick, param_sets, cfg) {
        Ok(res) => res,
        Err(err) => {
            let backend_used = match &err {
                CudaError::FeatureDisabled | CudaError::NoCudaRuntime(_) => "cpu_fallback_no_cuda",
                CudaError::NotLowered(_) => "cpu_fallback_not_flat_ir",
                CudaError::ArbiterRejected(_) => "cpu_fallback_arbiter_rejected",
                CudaError::UnsupportedTimezone(_)
                | CudaError::NvrtcCompile(_)
                | CudaError::Driver(_) => "cpu_fallback_runtime_error",
            };
            let arbiter_verdict = match &err {
                CudaError::ArbiterRejected(m) => Some(ArbiterVerdict::Rejected {
                    checked_indices: vec![m.param_idx],
                    mismatch: m.clone(),
                }),
                _ => None,
            };
            let results =
                engine.run_batch_cpu(bars, mintick, param_sets, cfg.cpu_threads, false, false);
            let report = CudaExecutionReport {
                backend_used: backend_used.to_owned(),
                total_ms: t0.elapsed().as_secs_f64() * 1000.0,
                arbiter_verdict,
                fallback_detail: Some(err.to_string()),
                ..CudaExecutionReport::default()
            };
            (results, report)
        }
    }
}

#[cfg(feature = "cuda")]
fn run_batch_cuda_impl(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    cfg: &CudaRunConfig,
) -> Result<(Vec<BacktestResult>, CudaExecutionReport), CudaError> {
    use cudarc::driver::{CudaContext, LaunchConfig};
    use cudarc::nvrtc::{CompileOptions, Ptx, compile_ptx_with_opts};

    use crate::cuda::arbiter::verify_gpu_batch;
    use crate::cuda::cache::PtxCache;
    use crate::cuda::codegen::emit_cuda_kernel;
    use crate::cuda::layout::{GpuBarArrays, GpuBrokerCaps, GpuParamTable, GpuSummary, plan_vram_batches};

    let t_total = Instant::now();
    let flat = match &engine.lowered {
        Ok(f) => f,
        Err(reason) => return Err(CudaError::NotLowered(reason.clone())),
    };
    if let Some(z) = flat.zone {
        return Err(CudaError::UnsupportedTimezone(z.to_owned()));
    }

    let dev_info = probe_cuda_device(cfg.device_ordinal)?;
    let ctx = CudaContext::new(cfg.device_ordinal).map_err(|e| CudaError::Driver(e.to_string()))?;
    let stream = ctx.default_stream();

    // 1. 生成不含参数值的纯双精度 CUDA C++ 源码，并用 SHA-256 命中二层 PTX 缓存
    let generated = emit_cuda_kernel(flat);
    let (major, minor) = dev_info.compute_capability;
    let arch = format!("compute_{major}{minor}");
    let cache_flags = ["--fmad=false", "--ftz=false", "--prec-div=true", "--prec-sqrt=true"];
    let cache_key = PtxCache::cache_key(&generated.source, &arch, &cache_flags);

    let t_compile = Instant::now();
    let (ptx_src, cache_origin) = PtxCache::global().get_or_compile(&cache_key, || {
        let opts = CompileOptions {
            fmad: Some(false),
            ftz: Some(false),
            prec_div: Some(true),
            prec_sqrt: Some(true),
            options: vec![format!("--gpu-architecture={arch}")],
            name: Some("pine_backtest.cu".to_owned()),
            ..Default::default()
        };
        let ptx = compile_ptx_with_opts(&generated.source, opts)
            .map_err(|e| CudaError::NvrtcCompile(format!("{e:?}")))?;
        Ok::<String, CudaError>(ptx.to_src())
    })?;
    let nvrtc_compile_ms = t_compile.elapsed().as_secs_f64() * 1000.0;

    let module = ctx
        .load_module(Ptx::from_src(ptx_src.as_str()))
        .map_err(|e| CudaError::Driver(e.to_string()))?;
    let kernel_fn = module
        .load_function(generated.entry_name)
        .map_err(|e| CudaError::Driver(e.to_string()))?;

    // 2. 一次性上传只读共享 K 线 SoA 缓冲
    let mt = resolve_mintick(bars, mintick);
    let bar_soa = GpuBarArrays::from_bars(bars);
    let mut h2d_ms = 0.0_f64;
    let mut kernel_ms = 0.0_f64;
    let mut d2h_ms = 0.0_f64;

    let t_bars_h2d = Instant::now();
    let d_open_time = upload_nonempty_i64(&stream, &bar_soa.open_time)?;
    let d_close_time = upload_nonempty_i64(&stream, &bar_soa.close_time)?;
    let d_open = upload_nonempty_f64(&stream, &bar_soa.open)?;
    let d_high = upload_nonempty_f64(&stream, &bar_soa.high)?;
    let d_low = upload_nonempty_f64(&stream, &bar_soa.low)?;
    let d_close = upload_nonempty_f64(&stream, &bar_soa.close)?;
    let d_volume = upload_nonempty_f64(&stream, &bar_soa.volume)?;
    stream.synchronize().map_err(|e| CudaError::Driver(e.to_string()))?;
    h2d_ms += t_bars_h2d.elapsed().as_secs_f64() * 1000.0;

    // 3. 估算全批次 TA 环形窗口并按真实剩余显存自动分批
    let full_probe_table = GpuParamTable::build(flat, param_sets);
    let ta_ring_cap = full_probe_table.recommended_ta_ring_cap(flat);
    let hist_cap = cfg.hist_cap.max(1);
    let (free_after_bars, _) = ctx
        .mem_get_info()
        .map_err(|e| CudaError::Driver(e.to_string()))?;
    // `plan_vram_batches` 会扣减 `shared_bars_bytes`，故传入含已占 K 线在内的可用基数
    let effective_free = free_after_bars.saturating_add(bar_soa.total_bytes());
    let batch_plan = plan_vram_batches(
        flat,
        bars.len(),
        param_sets.len(),
        ta_ring_cap,
        hist_cap,
        effective_free,
        cfg.vram_safety_ratio,
    );

    let launch_one_batch = |sub_bars_len: usize,
                            sub_params: &[Vec<ParamBinding>],
                            h2d_acc: &mut f64,
                            kern_acc: &mut f64,
                            d2h_acc: &mut f64|
     -> Result<Vec<GpuSummary>, CudaError> {
        let batch_len = sub_params.len();
        let ptable = GpuParamTable::build(flat, sub_params);
        let t_h = Instant::now();
        let d_pf64 = upload_nonempty_f64(&stream, &ptable.f64_vals)?;
        let d_pi64 = upload_nonempty_i64(&stream, &ptable.i64_vals)?;
        let d_ptag = upload_nonempty_u8(&stream, &ptable.tags)?;
        let d_psrc = upload_nonempty_u8(&stream, &ptable.source_codes)?;

        let broker_bytes = (batch_len * generated.broker_stride_bytes).max(16);
        let ta_meta_bytes = (flat.ta_ops.len().max(1) * batch_len * GpuBrokerCaps::TA_SLOT_STATE_BYTES).max(128);
        let ta_ring_elems = (flat.ta_ops.len().max(1) * ta_ring_cap * batch_len).max(1);
        let hist_elems = (flat.history_sources.len().max(1) * hist_cap * batch_len).max(1);

        let mut d_broker = stream
            .alloc_zeros::<u8>(broker_bytes)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_ta_meta = stream
            .alloc_zeros::<u8>(ta_meta_bytes)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_ta_ring_a = stream
            .alloc_zeros::<f64>(ta_ring_elems)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_ta_ring_b = stream
            .alloc_zeros::<f64>(ta_ring_elems)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_hist_f64 = stream
            .alloc_zeros::<f64>(hist_elems)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_hist_i64 = stream
            .alloc_zeros::<i64>(hist_elems)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_hist_tag = stream
            .alloc_zeros::<u8>(hist_elems)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        let mut d_out = stream
            .alloc_zeros::<GpuSummary>(batch_len)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        stream.synchronize().map_err(|e| CudaError::Driver(e.to_string()))?;
        *h2d_acc += t_h.elapsed().as_secs_f64() * 1000.0;

        let block_dim = cfg.block_size.clamp(32, 1024);
        let grid_dim = (batch_len as u32).div_ceil(block_dim).max(1);
        let launch_cfg = LaunchConfig {
            grid_dim: (grid_dim, 1, 1),
            block_dim: (block_dim, 1, 1),
            shared_mem_bytes: 0,
        };
        let num_bars_u32 = sub_bars_len as u32;
        let batch_len_u32 = batch_len as u32;
        let ta_ring_cap_u32 = ta_ring_cap as u32;
        let hist_cap_u32 = hist_cap as u32;

        let t_k = Instant::now();
        launch_pine_kernel(
            &stream,
            &kernel_fn,
            launch_cfg,
            &num_bars_u32,
            &batch_len_u32,
            &ta_ring_cap_u32,
            &hist_cap_u32,
            &mt,
            &d_open_time,
            &d_close_time,
            &d_open,
            &d_high,
            &d_low,
            &d_close,
            &d_volume,
            &d_pf64,
            &d_pi64,
            &d_ptag,
            &d_psrc,
            &mut d_broker,
            &mut d_ta_meta,
            &mut d_ta_ring_a,
            &mut d_ta_ring_b,
            &mut d_hist_f64,
            &mut d_hist_i64,
            &mut d_hist_tag,
            &mut d_out,
        )?;
        stream.synchronize().map_err(|e| CudaError::Driver(e.to_string()))?;
        *kern_acc += t_k.elapsed().as_secs_f64() * 1000.0;

        let t_d = Instant::now();
        let mut host_out = stream
            .clone_dtoh(&d_out)
            .map_err(|e| CudaError::Driver(e.to_string()))?;
        *d2h_acc += t_d.elapsed().as_secs_f64() * 1000.0;

        for (i, &need_host) in ptable.host_fallback_mask.iter().enumerate() {
            if need_host {
                host_out[i].overflowed = 1;
            }
        }
        Ok(host_out)
    };

    // 4. 分批执行 GPU 核函数
    let mut all_summaries = Vec::with_capacity(param_sets.len());
    for range in &batch_plan.batches {
        let batch_out = launch_one_batch(
            bars.len(),
            &param_sets[range.clone()],
            &mut h2d_ms,
            &mut kernel_ms,
            &mut d2h_ms,
        )?;
        all_summaries.extend(batch_out);
    }

    // 5. Praxis CPU 抽样仲裁（任何超差 fail-closed 并通过前缀二分定位 `(param_idx, first_diverging_bar)`）
    let mut arbiter_ms = 0.0_f64;
    let arbiter_verdict = if cfg.enable_arbiter {
        let t_a = Instant::now();
        let mut dummy_h = 0.0;
        let mut dummy_k = 0.0;
        let mut dummy_d = 0.0;
        let verdict = verify_gpu_batch(
            engine,
            bars,
            mintick,
            param_sets,
            &all_summaries,
            &cfg.arbiter,
            Some(|p_idx: usize, prefix: &[Bar]| {
                let single = [param_sets[p_idx].clone()];
                launch_one_batch(prefix.len(), &single, &mut dummy_h, &mut dummy_k, &mut dummy_d)
                    .ok()
                    .and_then(|v| v.into_iter().next())
            }),
        );
        arbiter_ms = t_a.elapsed().as_secs_f64() * 1000.0;
        if let ArbiterVerdict::Rejected { mismatch, .. } = verdict {
            return Err(CudaError::ArbiterRejected(mismatch));
        }
        Some(verdict)
    } else {
        None
    };

    // 6. 单行溢出（如极端动态历史偏移或动态字符串参数）走 CPU 重算补齐
    let mut overflow_cpu_reruns = 0usize;
    let mut results = Vec::with_capacity(all_summaries.len());
    for (idx, summary) in all_summaries.iter().enumerate() {
        if summary.overflowed != 0 {
            overflow_cpu_reruns += 1;
            results.push(engine.run_single(bars, mintick, &param_sets[idx], false, false));
        } else {
            results.push(summary.to_backtest_result(ExecutionPath::FlatIrCuda));
        }
    }

    let report = CudaExecutionReport {
        backend_used: "cuda".to_owned(),
        device: Some(dev_info),
        cache_origin: Some(cache_origin),
        cache_key: Some(cache_key),
        nvrtc_compile_ms,
        h2d_ms,
        kernel_ms,
        d2h_ms,
        arbiter_ms,
        total_ms: t_total.elapsed().as_secs_f64() * 1000.0,
        batch_plan: Some(batch_plan),
        overflow_cpu_reruns,
        arbiter_verdict,
        fallback_detail: None,
    };
    Ok((results, report))
}

#[cfg(feature = "cuda")]
fn upload_nonempty_f64(
    stream: &std::sync::Arc<cudarc::driver::CudaStream>,
    data: &[f64],
) -> Result<cudarc::driver::CudaSlice<f64>, CudaError> {
    if data.is_empty() {
        stream
            .alloc_zeros::<f64>(1)
            .map_err(|e| CudaError::Driver(e.to_string()))
    } else {
        stream
            .clone_htod(data)
            .map_err(|e| CudaError::Driver(e.to_string()))
    }
}

#[cfg(feature = "cuda")]
fn upload_nonempty_i64(
    stream: &std::sync::Arc<cudarc::driver::CudaStream>,
    data: &[i64],
) -> Result<cudarc::driver::CudaSlice<i64>, CudaError> {
    if data.is_empty() {
        stream
            .alloc_zeros::<i64>(1)
            .map_err(|e| CudaError::Driver(e.to_string()))
    } else {
        stream
            .clone_htod(data)
            .map_err(|e| CudaError::Driver(e.to_string()))
    }
}

#[cfg(feature = "cuda")]
fn upload_nonempty_u8(
    stream: &std::sync::Arc<cudarc::driver::CudaStream>,
    data: &[u8],
) -> Result<cudarc::driver::CudaSlice<u8>, CudaError> {
    if data.is_empty() {
        stream
            .alloc_zeros::<u8>(1)
            .map_err(|e| CudaError::Driver(e.to_string()))
    } else {
        stream
            .clone_htod(data)
            .map_err(|e| CudaError::Driver(e.to_string()))
    }
}

#[cfg(feature = "cuda")]
#[allow(clippy::too_many_arguments)]
fn launch_pine_kernel(
    stream: &std::sync::Arc<cudarc::driver::CudaStream>,
    func: &cudarc::driver::CudaFunction,
    cfg: cudarc::driver::LaunchConfig,
    num_bars: &u32,
    batch_len: &u32,
    ta_ring_cap: &u32,
    hist_cap: &u32,
    mintick: &f64,
    bar_open_time: &cudarc::driver::CudaSlice<i64>,
    bar_close_time: &cudarc::driver::CudaSlice<i64>,
    bar_open: &cudarc::driver::CudaSlice<f64>,
    bar_high: &cudarc::driver::CudaSlice<f64>,
    bar_low: &cudarc::driver::CudaSlice<f64>,
    bar_close: &cudarc::driver::CudaSlice<f64>,
    bar_volume: &cudarc::driver::CudaSlice<f64>,
    param_f64: &cudarc::driver::CudaSlice<f64>,
    param_i64: &cudarc::driver::CudaSlice<i64>,
    param_tag: &cudarc::driver::CudaSlice<u8>,
    param_src: &cudarc::driver::CudaSlice<u8>,
    broker_arena: &mut cudarc::driver::CudaSlice<u8>,
    ta_meta: &mut cudarc::driver::CudaSlice<u8>,
    ta_ring_a: &mut cudarc::driver::CudaSlice<f64>,
    ta_ring_b: &mut cudarc::driver::CudaSlice<f64>,
    hist_f64: &mut cudarc::driver::CudaSlice<f64>,
    hist_i64: &mut cudarc::driver::CudaSlice<i64>,
    hist_tag: &mut cudarc::driver::CudaSlice<u8>,
    out_summaries: &mut cudarc::driver::CudaSlice<crate::cuda::layout::GpuSummary>,
) -> Result<(), CudaError> {
    use cudarc::driver::PushKernelArg;
    let mut builder = stream.launch_builder(func);
    builder
        .arg(num_bars)
        .arg(batch_len)
        .arg(ta_ring_cap)
        .arg(hist_cap)
        .arg(mintick)
        .arg(bar_open_time)
        .arg(bar_close_time)
        .arg(bar_open)
        .arg(bar_high)
        .arg(bar_low)
        .arg(bar_close)
        .arg(bar_volume)
        .arg(param_f64)
        .arg(param_i64)
        .arg(param_tag)
        .arg(param_src)
        .arg(broker_arena)
        .arg(ta_meta)
        .arg(ta_ring_a)
        .arg(ta_ring_b)
        .arg(hist_f64)
        .arg(hist_i64)
        .arg(hist_tag)
        .arg(out_summaries);
    unsafe { builder.launch(cfg) }.map_err(|e| CudaError::Driver(e.to_string()))?;
    Ok(())
}
