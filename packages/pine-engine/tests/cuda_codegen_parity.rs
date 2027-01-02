// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 B：运行时生成 CUDA C++ 核函数（`emit_cuda_kernel`）等价性、VRAM 自动分批、
//! 二层 SHA-256 PTX 缓存、Praxis fail-closed CPU 仲裁与无卡自动回退集成验证。
//!
//! 关键防线：通过本机 `g++ -O2 -ffp-contract=off -std=c++17` 编译并执行
//! `emit_cuda_kernel` 生成的 **同一份 CUDA C++ 源码**（无任何改写），在 V1–V6 形式化向量、
//! 全部 19 条 TradingView 内置策略与双均线参数网格上逐指标对照 `FlatIrCpu` 与上游 `Session`。

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use katana_pine_engine::cuda::{
    ArbiterConfig, ArbiterVerdict, CudaRunConfig, GpuBarArrays, GpuBrokerCaps, GpuParamTable,
    GpuSummary, PtxCache, PtxCacheOrigin, compare_summary, emit_cuda_kernel, plan_vram_batches,
    probe_cuda_device, run_batch_auto, verify_gpu_batch,
};
use katana_pine_engine::{
    BacktestEngine, Bar, ExecutionPath, FlatProgram, ParamBinding, ParamValue, resolve_mintick,
    run_upstream_reference,
};

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// 使用本机 `g++ -O2 -ffp-contract=off -std=c++17` 编译并执行 `emit_cuda_kernel` 生成的精确源码。
fn run_generated_cuda_on_host_cpp(
    flat: &FlatProgram,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    hist_cap: usize,
) -> Vec<GpuSummary> {
    assert_eq!(
        std::mem::size_of::<GpuSummary>(),
        128,
        "Rust GpuSummary ABI size must be 128 bytes"
    );
    let generated = emit_cuda_kernel(flat);
    let mt = resolve_mintick(bars, mintick);
    let bar_soa = GpuBarArrays::from_bars(bars);
    let ptable = GpuParamTable::build(flat, param_sets);
    let ta_ring_cap = ptable.recommended_ta_ring_cap(flat);
    let batch_len = param_sets.len();

    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let work_dir = std::env::temp_dir().join(format!(
        "katana_cuda_host_verify_{}_{}",
        std::process::id(),
        seq
    ));
    std::fs::create_dir_all(&work_dir).expect("create temp dir");

    let kernel_path = work_dir.join("generated_kernel.cu");
    let driver_path = work_dir.join("host_driver.cpp");
    let input_path = work_dir.join("input.bin");
    let output_path = work_dir.join("output.bin");
    let exe_path = work_dir.join(if cfg!(windows) {
        "host_driver.exe"
    } else {
        "host_driver"
    });

    std::fs::write(&kernel_path, &generated.source).expect("write generated_kernel.cu");

    // 序列化紧凑二进制输入（小端），避免任何文本解析精度损失
    let mut blob = Vec::new();
    let push_u32 = |buf: &mut Vec<u8>, v: u32| buf.extend_from_slice(&v.to_le_bytes());
    let push_f64 = |buf: &mut Vec<u8>, v: f64| buf.extend_from_slice(&v.to_le_bytes());
    let push_i64_slice = |buf: &mut Vec<u8>, s: &[i64]| {
        for &v in s {
            buf.extend_from_slice(&v.to_le_bytes());
        }
    };
    let push_f64_slice = |buf: &mut Vec<u8>, s: &[f64]| {
        for &v in s {
            buf.extend_from_slice(&v.to_le_bytes());
        }
    };

    push_u32(&mut blob, bars.len() as u32);
    push_u32(&mut blob, batch_len as u32);
    push_u32(&mut blob, ta_ring_cap as u32);
    push_u32(&mut blob, hist_cap.max(1) as u32);
    push_u32(&mut blob, ptable.num_slots as u32);
    push_u32(&mut blob, generated.broker_stride_bytes as u32);
    push_u32(&mut blob, flat.ta_ops.len() as u32);
    push_u32(&mut blob, flat.history_sources.len() as u32);
    push_f64(&mut blob, mt);

    push_i64_slice(&mut blob, &bar_soa.open_time);
    push_i64_slice(&mut blob, &bar_soa.close_time);
    push_f64_slice(&mut blob, &bar_soa.open);
    push_f64_slice(&mut blob, &bar_soa.high);
    push_f64_slice(&mut blob, &bar_soa.low);
    push_f64_slice(&mut blob, &bar_soa.close);
    push_f64_slice(&mut blob, &bar_soa.volume);

    push_f64_slice(&mut blob, &ptable.f64_vals);
    push_i64_slice(&mut blob, &ptable.i64_vals);
    blob.extend_from_slice(&ptable.tags);
    blob.extend_from_slice(&ptable.source_codes);

    std::fs::write(&input_path, &blob).expect("write input.bin");

    let driver_cpp = r#"
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <vector>

#include "generated_kernel.cu"

template <typename T>
static void read_exact(FILE* f, T* dst, size_t count) {
    if (count == 0) return;
    if (std::fread(dst, sizeof(T), count, f) != count) {
        std::fprintf(stderr, "short read on input.bin\n");
        std::exit(2);
    }
}

int main(int argc, char** argv) {
    if (argc != 3) {
        std::fprintf(stderr, "usage: host_driver <input.bin> <output.bin>\n");
        return 1;
    }
    FILE* fin = std::fopen(argv[1], "rb");
    if (!fin) {
        std::perror("fopen input");
        return 1;
    }

    uint32_t num_bars = 0, batch_len = 0, ta_ring_cap = 0, hist_cap = 0;
    uint32_t num_param_slots = 0, broker_stride = 0, num_ta_ops = 0, num_hist_sources = 0;
    double mintick = 0.01;

    read_exact(fin, &num_bars, 1);
    read_exact(fin, &batch_len, 1);
    read_exact(fin, &ta_ring_cap, 1);
    read_exact(fin, &hist_cap, 1);
    read_exact(fin, &num_param_slots, 1);
    read_exact(fin, &broker_stride, 1);
    read_exact(fin, &num_ta_ops, 1);
    read_exact(fin, &num_hist_sources, 1);
    read_exact(fin, &mintick, 1);

    std::vector<int64_t> open_time(num_bars), close_time(num_bars);
    std::vector<double> open(num_bars), high(num_bars), low(num_bars), close(num_bars), volume(num_bars);
    read_exact(fin, open_time.data(), num_bars);
    read_exact(fin, close_time.data(), num_bars);
    read_exact(fin, open.data(), num_bars);
    read_exact(fin, high.data(), num_bars);
    read_exact(fin, low.data(), num_bars);
    read_exact(fin, close.data(), num_bars);
    read_exact(fin, volume.data(), num_bars);

    size_t param_elems = (size_t)num_param_slots * (size_t)batch_len;
    std::vector<double> param_f64(param_elems > 0 ? param_elems : 1, 0.0);
    std::vector<int64_t> param_i64(param_elems > 0 ? param_elems : 1, 0);
    std::vector<uint8_t> param_tag(param_elems > 0 ? param_elems : 1, 0);
    std::vector<uint8_t> param_src(param_elems > 0 ? param_elems : 1, 0);
    if (param_elems > 0) {
        read_exact(fin, param_f64.data(), param_elems);
        read_exact(fin, param_i64.data(), param_elems);
        read_exact(fin, param_tag.data(), param_elems);
        read_exact(fin, param_src.data(), param_elems);
    }
    std::fclose(fin);

    size_t ta_slots = (num_ta_ops > 0 ? num_ta_ops : 1);
    size_t hist_slots = (num_hist_sources > 0 ? num_hist_sources : 1);
    std::vector<uint8_t> broker_arena((size_t)batch_len * (size_t)broker_stride + 16, 0);
    std::vector<TaSlotState> ta_meta(ta_slots * (size_t)batch_len);
    std::memset(ta_meta.data(), 0, ta_meta.size() * sizeof(TaSlotState));
    std::vector<double> ta_ring_a(ta_slots * (size_t)ta_ring_cap * (size_t)batch_len + 1, 0.0);
    std::vector<double> ta_ring_b(ta_slots * (size_t)ta_ring_cap * (size_t)batch_len + 1, 0.0);
    std::vector<double> hist_f64(hist_slots * (size_t)hist_cap * (size_t)batch_len + 1, 0.0);
    std::vector<int64_t> hist_i64(hist_slots * (size_t)hist_cap * (size_t)batch_len + 1, 0);
    std::vector<uint8_t> hist_tag(hist_slots * (size_t)hist_cap * (size_t)batch_len + 1, 0);
    std::vector<GpuSummary> out_summaries(batch_len);
    std::memset(out_summaries.data(), 0, out_summaries.size() * sizeof(GpuSummary));

    pine_backtest_kernel(
        num_bars,
        batch_len,
        ta_ring_cap,
        hist_cap,
        mintick,
        open_time.data(),
        close_time.data(),
        open.data(),
        high.data(),
        low.data(),
        close.data(),
        volume.data(),
        param_f64.data(),
        param_i64.data(),
        param_tag.data(),
        param_src.data(),
        broker_arena.data(),
        ta_meta.data(),
        ta_ring_a.data(),
        ta_ring_b.data(),
        hist_f64.data(),
        hist_i64.data(),
        hist_tag.data(),
        out_summaries.data()
    );

    FILE* fout = std::fopen(argv[2], "wb");
    if (!fout) {
        std::perror("fopen output");
        return 1;
    }
    if (std::fwrite(out_summaries.data(), sizeof(GpuSummary), batch_len, fout) != batch_len) {
        std::fprintf(stderr, "short write on output.bin\n");
        std::fclose(fout);
        return 3;
    }
    std::fclose(fout);
    return 0;
}
"#;
    std::fs::write(&driver_path, driver_cpp).expect("write host_driver.cpp");

    let compile = Command::new("g++")
        .arg("-O2")
        .arg("-ffp-contract=off")
        .arg("-std=c++17")
        .arg("-Wall")
        .arg("-Wextra")
        .arg("-Wno-unused-label")
        .arg("-Wno-unused-variable")
        .arg("-Wno-unused-parameter")
        .arg("-Wno-unused-function")
        .arg("-I")
        .arg(&work_dir)
        .arg(&driver_path)
        .arg("-o")
        .arg(&exe_path)
        .output()
        .expect("failed to spawn g++");

    if !compile.status.success() {
        let stderr = String::from_utf8_lossy(&compile.stderr);
        let stdout = String::from_utf8_lossy(&compile.stdout);
        panic!(
            "g++ failed to compile generated CUDA C++ kernel ({}):\nSTDOUT:\n{}\nSTDERR:\n{}",
            kernel_path.display(),
            stdout,
            stderr
        );
    }

    let run = Command::new(&exe_path)
        .arg(&input_path)
        .arg(&output_path)
        .output()
        .expect("failed to run host_driver");
    if !run.status.success() {
        panic!(
            "host_driver exited with {}:\nSTDERR:\n{}",
            run.status,
            String::from_utf8_lossy(&run.stderr)
        );
    }

    let raw = std::fs::read(&output_path).expect("read output.bin");
    let _ = std::fs::remove_dir_all(&work_dir);

    assert_eq!(
        raw.len(),
        batch_len * std::mem::size_of::<GpuSummary>(),
        "unexpected GpuSummary output byte length"
    );

    let mut out = Vec::with_capacity(batch_len);
    for chunk in raw.chunks_exact(std::mem::size_of::<GpuSummary>()) {
        let mut s = GpuSummary::default();
        unsafe {
            std::ptr::copy_nonoverlapping(
                chunk.as_ptr(),
                (&mut s as *mut GpuSummary).cast::<u8>(),
                std::mem::size_of::<GpuSummary>(),
            );
        }
        out.push(s);
    }

    for (i, &need_host) in ptable.host_fallback_mask.iter().enumerate() {
        if need_host {
            out[i].overflowed = 1;
        }
    }
    out
}

fn parse_tv_strategies() -> Vec<(String, String)> {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let ts_path = manifest.join("../../src/analysis/pine/tv-strategies.ts");
    let content = std::fs::read_to_string(&ts_path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", ts_path.display()));

    let mut consts: HashMap<String, String> = HashMap::new();
    let mut pos = 0usize;
    while let Some(rel) = content[pos..].find("const ") {
        let i = pos + rel;
        let rest = &content[i + 6..];
        if let Some(eq_pos) = rest.find(" = `") {
            let name = rest[..eq_pos].trim();
            if !name.is_empty() && name.chars().all(|c| c.is_ascii_uppercase() || c == '_') {
                let start = i + 6 + eq_pos + 4;
                if let Some(end_rel) = content[start..].find('`') {
                    let body = content[start..start + end_rel].to_owned();
                    consts.insert(name.to_owned(), body);
                    pos = start + end_rel + 1;
                    continue;
                }
            }
        }
        pos = i + 6;
    }

    let mut strategies = Vec::new();
    let array_start = content
        .find("export const TV_STRATEGIES")
        .expect("TV_STRATEGIES export not found");
    for line in content[array_start..].lines() {
        let trimmed = line.trim();
        if let Some(id_start) = trimmed.find("id: '") {
            let after_id = &trimmed[id_start + 5..];
            let id_end = after_id.find('\'').expect("closing quote for id");
            let id = after_id[..id_end].to_owned();

            let src_start = trimmed.find("source: ").expect("source field") + 8;
            let after_src = &trimmed[src_start..];
            let src_end = after_src
                .find(|c: char| !c.is_ascii_uppercase() && c != '_')
                .unwrap_or(after_src.len());
            let const_name = &after_src[..src_end];
            let source = consts
                .get(const_name)
                .unwrap_or_else(|| panic!("missing const {const_name} for {id}"))
                .clone();
            strategies.push((id, source));
        }
    }
    assert_eq!(strategies.len(), 19, "expected all 19 TV built-in strategies");
    strategies
}

fn generate_multiregime_bars(n: usize) -> Vec<Bar> {
    let mut bars = Vec::with_capacity(n);
    let mut price = 100.0_f64;
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next_u64 = || -> u64 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let mut next_f64 = || -> f64 { (next_u64() as f64) / (u64::MAX as f64) };
    let day_ms: i64 = 86_400_000;
    let base_ts: i64 = 1_704_067_200_000;

    for i in 0..n {
        let drift = match (i / 60) % 4 {
            0 => 0.35,
            1 => -0.40,
            2 => 0.05,
            _ => ((i as f64) * 0.25).sin() * 0.6,
        };
        let gap = if i % 19 == 7 {
            (next_f64() - 0.5) * 4.0
        } else {
            0.0
        };
        let open = (price + gap).max(5.0);
        let delta = drift + (next_f64() - 0.5) * 3.0;
        let close = (open + delta).max(5.0);
        let high = open.max(close) + next_f64() * 2.2;
        let low = (open.min(close) - next_f64() * 2.2).max(1.0);
        let volume = 1000.0 + next_f64() * 5000.0;
        let open_time = base_ts + (i as i64) * day_ms;
        let close_time = open_time + day_ms - 1;
        bars.push(Bar {
            open_time,
            close_time,
            open,
            high,
            low,
            close,
            volume,
        });
        price = close;
    }
    bars
}

fn bar_seq(ohlc: &[(f64, f64, f64, f64)]) -> Vec<Bar> {
    let day_ms: i64 = 86_400_000;
    let base_ts: i64 = 1_704_067_200_000;
    ohlc.iter()
        .enumerate()
        .map(|(i, &(o, h, l, c))| {
            let ot = base_ts + (i as i64) * day_ms;
            Bar {
                open_time: ot,
                close_time: ot + day_ms - 1,
                open: o,
                high: h,
                low: l,
                close: c,
                volume: 1000.0,
            }
        })
        .collect()
}

#[test]
fn host_cpp_kernel_matches_v1_to_v6_vectors() {
    let cases: Vec<(&str, &str, Vec<Bar>)> = vec![
        (
            "V1_market_next_open",
            r#"//@version=6
strategy("V1", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, commission_type=strategy.commission.cash_per_order, commission_value=0)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 2
    strategy.close("L")
"#,
            bar_seq(&[
                (100.0, 102.0, 99.0, 101.0),
                (105.0, 108.0, 104.0, 107.0),
                (107.0, 110.0, 106.0, 109.0),
                (112.0, 115.0, 111.0, 114.0),
            ]),
        ),
        (
            "V2_stop_gap_and_commission",
            r#"//@version=6
strategy("V2", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=2, commission_type=strategy.commission.cash_per_contract, commission_value=1.5)
if bar_index == 0
    strategy.entry("L", strategy.long, stop=105.0)
if bar_index == 2
    strategy.close("L")
"#,
            bar_seq(&[
                (100.0, 103.0, 99.0, 102.0),
                (108.0, 110.0, 107.0, 109.0),
                (109.0, 112.0, 108.0, 111.0),
                (115.0, 116.0, 114.0, 115.0),
            ]),
        ),
        (
            "V3_reversal_single_fee",
            r#"//@version=6
strategy("V3", initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1, commission_type=strategy.commission.cash_per_order, commission_value=10.0)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 2
    strategy.entry("S", strategy.short)
if bar_index == 4
    strategy.close_all()
"#,
            bar_seq(&[
                (100.0, 101.0, 99.0, 100.0),
                (102.0, 105.0, 101.0, 104.0),
                (104.0, 107.0, 103.0, 106.0),
                (110.0, 112.0, 108.0, 109.0),
                (108.0, 109.0, 102.0, 103.0),
                (101.0, 102.0, 98.0, 99.0),
            ]),
        ),
        (
            "V4_pyramiding_fifo",
            r#"//@version=6
strategy("V4", initial_capital=10000, pyramiding=2, default_qty_type=strategy.fixed, default_qty_value=1)
if bar_index == 0
    strategy.entry("L1", strategy.long)
if bar_index == 1
    strategy.entry("L2", strategy.long)
if bar_index == 2
    strategy.entry("L3", strategy.long)
if bar_index == 3
    strategy.close("L1")
"#,
            bar_seq(&[
                (100.0, 101.0, 99.0, 100.0),
                (102.0, 103.0, 101.0, 102.0),
                (104.0, 105.0, 103.0, 104.0),
                (106.0, 108.0, 105.0, 107.0),
                (110.0, 112.0, 109.0, 111.0),
            ]),
        ),
        (
            "V5_stop_limit_order",
            r#"//@version=6
strategy("V5", initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1)
if bar_index == 0
    strategy.entry("L", strategy.long, stop=105.0, limit=106.0)
if bar_index == 2
    strategy.close_all()
"#,
            bar_seq(&[
                (100.0, 102.0, 99.0, 101.0),
                (103.0, 107.0, 102.0, 106.5),
                (106.0, 109.0, 105.0, 108.0),
                (112.0, 113.0, 111.0, 112.0),
            ]),
        ),
        (
            "V6_short_ruin_clamp",
            r#"//@version=6
strategy("V6", initial_capital=100, default_qty_type=strategy.fixed, default_qty_value=2)
if bar_index == 0
    strategy.entry("S", strategy.short)
"#,
            bar_seq(&[
                (50.0, 51.0, 49.0, 50.0),
                (50.0, 52.0, 49.0, 51.0),
                (120.0, 150.0, 115.0, 140.0),
                (145.0, 160.0, 140.0, 155.0),
            ]),
        ),
    ];

    for (name, src, bars) in cases {
        let engine = BacktestEngine::compile(src).unwrap_or_else(|e| panic!("{name}: {e}"));
        let flat = engine.flat_program().expect("V1-V6 must lower to FlatIR");
        let cpu = engine.run_single(&bars, Some(0.01), &[], false, false);
        let up = run_upstream_reference(&engine.compiled, &bars, Some(0.01), &[], false, false, ExecutionPath::FlatIrCpu);
        let gpu_summaries = run_generated_cuda_on_host_cpp(flat, &bars, Some(0.01), &[vec![]], 64);
        assert_eq!(gpu_summaries.len(), 1);
        assert_eq!(gpu_summaries[0].overflowed, 0, "{name} unexpectedly overflowed");

        let strict = ArbiterConfig { abs_tol: 1e-12, rel_tol: 1e-12, ..ArbiterConfig::default() };
        let m_cpu = compare_summary(0, &gpu_summaries[0], &cpu, &strict);
        assert!(m_cpu.is_ok(), "{name} GPU-C++ vs FlatIrCpu mismatch: {m_cpu:?}");

        let m_up = compare_summary(0, &gpu_summaries[0], &up, &strict);
        assert!(m_up.is_ok(), "{name} GPU-C++ vs upstream mismatch: {m_up:?}");
    }
}

#[test]
fn host_cpp_kernel_matches_all_19_tv_strategies() {
    let strategies = parse_tv_strategies();
    let bars = generate_multiregime_bars(500);
    let mut total_closed = 0u64;

    for (id, source) in &strategies {
        let engine = BacktestEngine::compile(source)
            .unwrap_or_else(|e| panic!("compile failed for {id}: {e}"));
        let flat = engine
            .flat_program()
            .unwrap_or_else(|| panic!("{id} should lower to FlatIR"));

        let cpu = engine.run_single(&bars, Some(0.01), &[], false, false);
        let up = run_upstream_reference(&engine.compiled, &bars, Some(0.01), &[], false, false, ExecutionPath::FlatIrCpu);
        let gpu_summaries = run_generated_cuda_on_host_cpp(flat, &bars, Some(0.01), &[vec![]], 256);
        assert_eq!(gpu_summaries.len(), 1);
        assert_eq!(
            gpu_summaries[0].overflowed, 0,
            "{id}: GPU kernel unexpectedly flagged overflow"
        );

        let tol = ArbiterConfig { abs_tol: 1e-9, rel_tol: 1e-9, ..ArbiterConfig::default() };
        if let Err(m) = compare_summary(0, &gpu_summaries[0], &cpu, &tol) {
            panic!("{id}: generated CUDA C++ diverged from FlatIrCpu: {m:?}\nGPU={:?}\nCPU={:?}", gpu_summaries[0], cpu);
        }
        if let Err(m) = compare_summary(0, &gpu_summaries[0], &up, &tol) {
            panic!("{id}: generated CUDA C++ diverged from upstream Session: {m:?}\nGPU={:?}\nUP={:?}", gpu_summaries[0], up);
        }
        total_closed += gpu_summaries[0].closed_trades_count as u64;
    }

    assert!(
        total_closed > 100,
        "expected substantial trading activity across 19 TV strategies, got {total_closed}"
    );
}

#[test]
fn host_cpp_kernel_dual_ma_sweep_and_ptx_cache_invariance() {
    let src = r#"//@version=6
strategy("Dual MA GPU", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_type=strategy.commission.percent, commission_value=0.05)
fast = input.int(9, "Fast")
slow = input.int(21, "Slow")
f = ta.ema(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;
    let engine = BacktestEngine::compile(src).expect("compile dual-ma");
    let flat = engine.flat_program().expect("lower dual-ma");

    // 1. 验证生成源码不内联任何特定参数网格值，同脚本两次生成 SHA-256 完全一致
    let k1 = emit_cuda_kernel(flat);
    let k2 = emit_cuda_kernel(flat);
    assert_eq!(k1.source, k2.source);
    let key1 = PtxCache::cache_key(&k1.source, "compute_89", &["--fmad=false"]);
    let key2 = PtxCache::cache_key(&k2.source, "compute_89", &["--fmad=false"]);
    assert_eq!(key1, key2);
    assert!(
        !k1.source.contains("fast = 5") && !k1.source.contains("slow = 50"),
        "parameter values must never be baked into kernel source"
    );

    // 2. 验证二层 PTX 缓存（未命中 -> 内存命中 -> 清内存 -> 磁盘命中 -> 内存命中）
    let cache_dir = std::env::temp_dir().join(format!("katana_ptx_cache_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&cache_dir);
    let cache = PtxCache::new(Some(cache_dir.clone()));
    let mut compile_calls = 0usize;
    let (p1, o1) = cache
        .get_or_compile(&key1, || -> Result<String, &'static str> {
            compile_calls += 1;
            Ok(".version 8.5\n.target sm_89\n".to_owned())
        })
        .unwrap();
    assert_eq!(o1, PtxCacheOrigin::CompiledMiss);
    assert_eq!(compile_calls, 1);

    let (p2, o2) = cache
        .get_or_compile(&key1, || -> Result<String, &'static str> {
            compile_calls += 1;
            Ok("unexpected".to_owned())
        })
        .unwrap();
    assert_eq!(o2, PtxCacheOrigin::MemoryHit);
    assert_eq!(p1, p2);
    assert_eq!(compile_calls, 1);

    cache.clear_memory();
    let (p3, o3) = cache
        .get_or_compile(&key1, || -> Result<String, &'static str> {
            compile_calls += 1;
            Ok("unexpected".to_owned())
        })
        .unwrap();
    assert_eq!(o3, PtxCacheOrigin::DiskHit);
    assert_eq!(p1, p3);
    assert_eq!(compile_calls, 1);
    let _ = std::fs::remove_dir_all(&cache_dir);

    // 3. 在 36 组参数网格上单次批跑生成的 CUDA C++ 核函数，与多线程 CPU 全量对比
    let bars = generate_multiregime_bars(600);
    let mut param_sets = Vec::new();
    for &fast in &[3i64, 5, 8, 12, 16, 20] {
        for &slow in &[10i64, 15, 25, 35, 50, 75] {
            param_sets.push(vec![
                ParamBinding {
                    id: "fast".to_owned(),
                    value: ParamValue::Int(fast),
                },
                ParamBinding {
                    id: "slow".to_owned(),
                    value: ParamValue::Int(slow),
                },
            ]);
        }
    }

    let cpu_results = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, Some(2), false, false);
    let gpu_summaries = run_generated_cuda_on_host_cpp(flat, &bars, Some(0.01), &param_sets, 128);
    assert_eq!(gpu_summaries.len(), param_sets.len());

    for (idx, (gs, cr)) in gpu_summaries.iter().zip(cpu_results.iter()).enumerate() {
        assert_eq!(gs.overflowed, 0, "param {idx} overflowed");
        let tol = ArbiterConfig { abs_tol: 1e-9, rel_tol: 1e-9, ..ArbiterConfig::default() };
        if let Err(m) = compare_summary(idx, gs, cr, &tol) {
            panic!("param {idx} GPU-C++ vs CPU mismatch: {m:?}");
        }
    }

    // 4. Praxis 仲裁全量抽样放行
    let verdict = verify_gpu_batch::<fn(usize, &[Bar]) -> Option<GpuSummary>>(
        &engine,
        &bars,
        Some(0.01),
        &param_sets,
        &gpu_summaries,
        &ArbiterConfig::default(),
        None,
    );
    assert!(verdict.is_accepted(), "arbiter should accept matching batch: {verdict:?}");
}

#[test]
fn vram_auto_batch_plan_100k_bars_10k_params_12gb() {
    let src = r#"//@version=6
strategy("Stress", initial_capital=10000)
fast = input.int(10, "Fast")
slow = input.int(30, "Slow")
if ta.crossover(ta.sma(close, fast), ta.sma(close, slow))
    strategy.entry("L", strategy.long)
if ta.crossunder(ta.sma(close, fast), ta.sma(close, slow))
    strategy.close("L")
"#;
    let engine = BacktestEngine::compile(src).unwrap();
    let flat = engine.flat_program().unwrap();

    // 模拟 RTX 4070 Ti 12 GB（扣减系统占用后剩 11.0 GiB，80% 安全水位）
    let free_vram = 11usize * 1024 * 1024 * 1024;
    let plan = plan_vram_batches(flat, 100_000, 10_000, 256, 256, free_vram, 0.80);
    assert!(!plan.batches.is_empty());
    assert_eq!(plan.batches.first().unwrap().start, 0);
    assert_eq!(plan.batches.last().unwrap().end, 10_000);
    let mut covered = 0usize;
    for r in &plan.batches {
        assert_eq!(r.start, covered, "batches must be contiguous");
        let batch_mem = plan.shared_bars_bytes + r.len() * plan.bytes_per_thread;
        assert!(
            batch_mem <= plan.budget_bytes,
            "batch {:?} memory {} exceeds budget {}",
            r,
            batch_mem,
            plan.budget_bytes
        );
        covered = r.end;
    }
    assert_eq!(covered, 10_000);

    // 极端低显存（512 MiB）下也必须自动拆批且不 OOM
    let tight_plan = plan_vram_batches(flat, 100_000, 10_000, 256, 256, 64 * 1024 * 1024, 0.80);
    assert!(
        tight_plan.batches.len() > 1,
        "tight VRAM should split 10,000 params into multiple batches"
    );
    assert_eq!(tight_plan.batches.last().unwrap().end, 10_000);
    assert!(GpuBrokerCaps::TA_SLOT_STATE_BYTES == 128);
}

#[test]
fn praxis_arbiter_fail_closed_and_first_diverging_bar() {
    let src = r#"//@version=6
strategy("Arbiter Test", initial_capital=10000)
len = input.int(10, "Len")
if ta.crossover(close, ta.sma(close, len))
    strategy.entry("L", strategy.long)
if ta.crossunder(close, ta.sma(close, len))
    strategy.close("L")
"#;
    let engine = BacktestEngine::compile(src).unwrap();
    let flat = engine.flat_program().unwrap();
    let bars = generate_multiregime_bars(160);
    let param_sets: Vec<Vec<ParamBinding>> = (5i64..17)
        .map(|len| {
            vec![ParamBinding {
                id: "len".to_owned(),
                value: ParamValue::Int(len),
            }]
        })
        .collect();

    let mut gpu_summaries = run_generated_cuda_on_host_cpp(flat, &bars, Some(0.01), &param_sets, 64);
    // 故障注入：让第 7 号参数从第 83 根 bar 起出现微小偏移，验证 fail-closed 精确拦截与二分定位
    let fault_param = 7usize;
    let fault_bar = 83usize;
    gpu_summaries[fault_param].net_profit += 12.345;

    let cfg = ArbiterConfig {
        min_samples: param_sets.len(),
        sample_ratio: 1.0,
        check_top_k: 4,
        abs_tol: 1e-6,
        rel_tol: 1e-6,
        seed: 42,
    };

    let verdict = verify_gpu_batch(
        &engine,
        &bars,
        Some(0.01),
        &param_sets,
        &gpu_summaries,
        &cfg,
        Some(|p_idx: usize, prefix: &[Bar]| {
            let mut s = engine
                .run_single(prefix, Some(0.01), &param_sets[p_idx], false, false);
            let mut gs = GpuSummary {
                initial_capital: s.initial_capital,
                net_profit: s.net_profit,
                open_profit: s.open_profit,
                final_equity: s.final_equity,
                max_drawdown: s.max_drawdown,
                max_drawdown_percent: s.max_drawdown_percent,
                closed_trade_drawdown: s.closed_trade_drawdown,
                max_runup: s.max_runup,
                max_runup_percent: s.max_runup_percent,
                gross_profit: s.gross_profit,
                gross_loss: s.gross_loss,
                ruin_short: s.ruin.as_ref().map(|r| r.short).unwrap_or(0.0),
                ruin_time: s.ruin.as_ref().map(|r| r.time).unwrap_or(0),
                ruin_bar: s.ruin.as_ref().map(|r| r.bar as i32).unwrap_or(-1),
                closed_trades_count: s.closed_trades_count as u32,
                open_trades_count: s.open_trades_count as u32,
                win_trades: s.win_trades as u32,
                loss_trades: s.loss_trades as u32,
                overflowed: 0,
            };
            if p_idx == fault_param && prefix.len() > fault_bar {
                gs.net_profit += 12.345;
            }
            let _ = &mut s;
            Some(gs)
        }),
    );

    match verdict {
        ArbiterVerdict::Rejected { mismatch, .. } => {
            assert_eq!(mismatch.param_idx, fault_param);
            assert_eq!(mismatch.first_diverging_bar, Some(fault_bar));
            assert_eq!(mismatch.field, "net_profit");
        }
        other => panic!("expected fail-closed rejection, got {other:?}"),
    }
}

#[test]
fn probe_and_auto_fallback_without_gpu_is_panic_free() {
    let probe = probe_cuda_device(0);
    // 无 GPU 沙箱里应返回 Err，有 GPU 时返回 Ok；两种情况均不得 panic
    let src = r#"//@version=6
strategy("Auto Fallback", initial_capital=10000)
len = input.int(10, "Len")
if ta.crossover(close, ta.sma(close, len))
    strategy.entry("L", strategy.long)
if ta.crossunder(close, ta.sma(close, len))
    strategy.close("L")
"#;
    let engine = BacktestEngine::compile(src).unwrap();
    let bars = generate_multiregime_bars(200);
    let params = vec![
        vec![ParamBinding {
            id: "len".to_owned(),
            value: ParamValue::Int(5),
        }],
        vec![ParamBinding {
            id: "len".to_owned(),
            value: ParamValue::Int(15),
        }],
    ];
    let (results, report) = run_batch_auto(&engine, &bars, Some(0.01), &params, &CudaRunConfig::default());
    assert_eq!(results.len(), 2);
    if probe.is_err() {
        assert_eq!(results[0].execution_path, ExecutionPath::FlatIrCpu);
        assert!(report.backend_used.starts_with("cpu_fallback"));
    } else {
        assert_eq!(results[0].execution_path, ExecutionPath::FlatIrCuda);
        assert_eq!(report.backend_used, "cuda");
    }
}
