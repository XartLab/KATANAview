// SPDX-License-Identifier: AGPL-3.0-only
//! 可直接运行的 Pine Script v6 CPU / CUDA 批量回测基准与真机一致性自检工具。
//!
//! 典型用法（Windows RTX 4070 Ti + CUDA 13.4）：
//! - 双均线基准（4320 bars × 729 参数，冷编译 + 热缓存 + CPU 对比）：
//!   `cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario dual-ma --bars 4320 --params 729`
//! - 显存自动分批压测（100,000 bars × 10,000 参数，12 GB 显存零 OOM）：
//!   `cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario stress --bars 100000 --params 10000`
//! - 全部 19 条 TradingView 内置策略 CUDA vs CPU 逐指标核对：
//!   `cargo run --release --features cuda --manifest-path packages/pine-engine/Cargo.toml --bin pine-bench -- --scenario tv-all --bars 2000`

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Instant;

use katana_pine_engine::cuda::{
    ArbiterConfig, CudaExecutionReport, CudaRunConfig, PtxCache, emit_cuda_kernel,
    probe_cuda_device, run_batch_auto, run_batch_cuda_strict,
};
use std::sync::atomic::AtomicBool;
use katana_pine_engine::{
    BacktestEngine, BacktestResult, Bar, GridRankConfig, ObjectiveMetric, OosEvaluationMode,
    ParamAxis, ParamBinding, ParamValue, WalkForwardConfig, WalkForwardMode,
    run_walk_forward_with_compile_ms, sweep_grid_nd,
};
use serde::Serialize;

const DUAL_MA_SCRIPT: &str = r#"//@version=6
strategy("Dual MA Bench", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_type=strategy.commission.percent, commission_value=0.05)
fast = input.int(9, "Fast")
slow = input.int(21, "Slow")
f = ta.ema(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;

const STRESS_SCRIPT: &str = r#"//@version=6
strategy("Stress Bench", initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1)
fast = input.int(10, "Fast")
slow = input.int(30, "Slow")
f = ta.sma(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.close("L")
"#;


const GRID_3D_SCRIPT: &str = r#"//@version=6
strategy("3D Trend & Stop Bench", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_type=strategy.commission.percent, commission_value=0.05)
fast = input.int(9, "Fast")
slow = input.int(21, "Slow")
stop_pct = input.float(2.0, "Stop %")
f = ta.ema(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
    strategy.exit("XL", "L", stop=close * (1.0 - stop_pct / 100.0))
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
    strategy.exit("XS", "S", stop=close * (1.0 + stop_pct / 100.0))
"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scenario {
    DualMa,
    Stress,
    TvAll,
    Grid3d,
    WalkForward,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BackendMode {
    Auto,
    Cuda,
    Cpu,
}

struct CliArgs {
    scenario: Scenario,
    backend: BackendMode,
    bars: usize,
    params: usize,
    threads: Option<usize>,
    enable_arbiter: bool,
    vram_ratio: f64,
    dump_cu: Option<PathBuf>,
    json: bool,
    skip_cpu_baseline: bool,
    train_bars: usize,
    test_bars: usize,
    step_bars: Option<usize>,
    purge_bars: usize,
    wf_mode: WalkForwardMode,
    oos_mode: OosEvaluationMode,
}

fn parse_args() -> CliArgs {
    let mut args = CliArgs {
        scenario: Scenario::DualMa,
        backend: BackendMode::Auto,
        bars: 4320,
        params: 729,
        threads: None,
        enable_arbiter: true,
        vram_ratio: 0.80,
        dump_cu: None,
        json: false,
        skip_cpu_baseline: false,
        train_bars: 1500,
        test_bars: 500,
        step_bars: None,
        purge_bars: 0,
        wf_mode: WalkForwardMode::Rolling,
        oos_mode: OosEvaluationMode::Standalone,
    };

    let raw: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0usize;
    while i < raw.len() {
        match raw[i].as_str() {
            "--scenario" => {
                i += 1;
                let v = raw.get(i).expect("--scenario requires dual-ma|stress|tv-all");
                args.scenario = match v.as_str() {
                    "dual-ma" => Scenario::DualMa,
                    "stress" => Scenario::Stress,
                    "tv-all" => Scenario::TvAll,
                    "grid-3d" => Scenario::Grid3d,
                    "walk-forward" => Scenario::WalkForward,
                    other => panic!("unknown --scenario: {other}"),
                };
            }
            "--backend" => {
                i += 1;
                let v = raw.get(i).expect("--backend requires auto|cuda|cpu");
                args.backend = match v.as_str() {
                    "auto" => BackendMode::Auto,
                    "cuda" => BackendMode::Cuda,
                    "cpu" => BackendMode::Cpu,
                    other => panic!("unknown --backend: {other}"),
                };
            }
            "--bars" => {
                i += 1;
                args.bars = raw
                    .get(i)
                    .expect("--bars requires usize")
                    .parse()
                    .expect("invalid --bars");
            }
            "--params" => {
                i += 1;
                args.params = raw
                    .get(i)
                    .expect("--params requires usize")
                    .parse()
                    .expect("invalid --params");
            }
            "--threads" => {
                i += 1;
                args.threads = Some(
                    raw.get(i)
                        .expect("--threads requires usize")
                        .parse()
                        .expect("invalid --threads"),
                );
            }
            "--arbiter" => {
                i += 1;
                let v = raw.get(i).expect("--arbiter requires on|off");
                args.enable_arbiter = match v.as_str() {
                    "on" | "true" | "1" => true,
                    "off" | "false" | "0" => false,
                    other => panic!("unknown --arbiter: {other}"),
                };
            }
            "--vram-ratio" => {
                i += 1;
                args.vram_ratio = raw
                    .get(i)
                    .expect("--vram-ratio requires f64")
                    .parse()
                    .expect("invalid --vram-ratio");
            }
            "--dump-cu" => {
                i += 1;
                args.dump_cu = Some(PathBuf::from(raw.get(i).expect("--dump-cu requires path")));
            }
            "--skip-cpu-baseline" => {
                args.skip_cpu_baseline = true;
            }
            "--train" => {
                i += 1;
                args.train_bars = raw.get(i).expect("--train requires usize").parse().expect("invalid --train");
            }
            "--test" => {
                i += 1;
                args.test_bars = raw.get(i).expect("--test requires usize").parse().expect("invalid --test");
            }
            "--step" => {
                i += 1;
                args.step_bars = Some(raw.get(i).expect("--step requires usize").parse().expect("invalid --step"));
            }
            "--purge" => {
                i += 1;
                args.purge_bars = raw.get(i).expect("--purge requires usize").parse().expect("invalid --purge");
            }
            "--wf-mode" => {
                i += 1;
                let v = raw.get(i).expect("--wf-mode requires rolling|anchored");
                args.wf_mode = WalkForwardMode::parse_str(v).expect("invalid --wf-mode");
            }
            "--oos-mode" => {
                i += 1;
                let v = raw.get(i).expect("--oos-mode requires standalone|continuous");
                args.oos_mode = OosEvaluationMode::parse_str(v).expect("invalid --oos-mode");
            }
            "--json" => {
                args.json = true;
            }
            "--help" | "-h" => {
                println!(
                    "pine-bench — Pine Script v6 Rust CPU / CUDA 批量回测基准工具\n\
                     选项:\n\
                       --scenario dual-ma|stress|tv-all|grid-3d|walk-forward   场景（默认 dual-ma）\n\
                       --backend  auto|cuda|cpu           执行后端（默认 auto）\n\
                       --bars     <N>                     K 线根数（默认 4320）\n\
                       --params   <M>                     参数组数（默认 729）\n\
                       --threads  <T>                     CPU 线程数（默认逻辑核数）\n\
                       --arbiter  on|off                  Praxis fail-closed CPU 抽样仲裁（默认 on）\n\
                       --vram-ratio <0.1..0.95>           显存安全水位比例（默认 0.80）\n\
                       --dump-cu  <path>                  导出生成的 CUDA C++ 源码\n\
                       --skip-cpu-baseline                跳过全量 CPU 对照计时（stress 大压测可选）\n\
                       --json                             以 JSON 输出结果"
                );
                std::process::exit(0);
            }
            other => panic!("unknown argument: {other} (try --help)"),
        }
        i += 1;
    }
    args
}

fn generate_bars(n: usize) -> Vec<Bar> {
    let mut bars = Vec::with_capacity(n);
    let mut price = 100.0_f64;
    let mut state: u64 = 0xD1B5_4A32_D192_ED03;
    let mut next_u64 = || -> u64 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let mut next_f64 = || -> f64 { (next_u64() as f64) / (u64::MAX as f64) };
    let hour_ms: i64 = 3_600_000;
    let base_ts: i64 = 1_704_067_200_000;

    for i in 0..n {
        let wave = ((i as f64) * 0.03).sin() * 0.18;
        let open = price.max(5.0);
        let delta = wave + (next_f64() - 0.5) * 1.4;
        let close = (open + delta).max(5.0);
        let high = open.max(close) + next_f64() * 0.9;
        let low = (open.min(close) - next_f64() * 0.9).max(1.0);
        let volume = 500.0 + next_f64() * 4000.0;
        let ot = base_ts + (i as i64) * hour_ms;
        bars.push(Bar {
            open_time: ot,
            close_time: ot + hour_ms - 1,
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

fn build_ma_grid(count: usize) -> Vec<Vec<ParamBinding>> {
    let side = (count as f64).sqrt().ceil() as usize;
    let mut out = Vec::with_capacity(count);
    for a in 0..side {
        let fast = 3i64 + (a as i64) * 2;
        for b in 0..side {
            if out.len() >= count {
                break;
            }
            let slow = 10i64 + (b as i64) * 3;
            out.push(vec![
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
    out
}

fn max_equity_diff(a: &[BacktestResult], b: &[BacktestResult]) -> (f64, usize) {
    let mut max_diff = 0.0_f64;
    let mut trade_mismatches = 0usize;
    for (x, y) in a.iter().zip(b.iter()) {
        let d = (x.final_equity - y.final_equity)
            .abs()
            .max((x.net_profit - y.net_profit).abs());
        if d > max_diff {
            max_diff = d;
        }
        if x.closed_trades_count != y.closed_trades_count
            || x.open_trades_count != y.open_trades_count
        {
            trade_mismatches += 1;
        }
    }
    (max_diff, trade_mismatches)
}

#[derive(Serialize)]
struct BenchSummary {
    scenario: String,
    bars: usize,
    params: usize,
    cuda_probe: String,
    cpu_ms: Option<f64>,
    cuda_cold: Option<CudaExecutionReport>,
    cuda_warm: Option<CudaExecutionReport>,
    max_equity_diff_vs_cpu: Option<f64>,
    trade_count_mismatches_vs_cpu: Option<usize>,
    total_closed_trades_sample: usize,
}

fn run_grid_scenario(args: &CliArgs, name: &str, script: &str) {
    let bars = generate_bars(args.bars);
    let param_sets = build_ma_grid(args.params);
    let engine = BacktestEngine::compile(script).expect("compile strategy");

    if let Some(dump_path) = &args.dump_cu {
        let flat = engine.flat_program().expect("strategy must lower to FlatIR");
        let generated = emit_cuda_kernel(flat);
        std::fs::write(dump_path, &generated.source).expect("write --dump-cu");
        eprintln!(
            "[pine-bench] 已导出 CUDA C++ 核函数源码 ({} bytes) -> {}",
            generated.source.len(),
            dump_path.display()
        );
    }

    let probe = probe_cuda_device(0);
    let probe_str = match &probe {
        Ok(d) => format!(
            "{} (sm_{}{}, free {:.2} GiB / total {:.2} GiB)",
            d.name,
            d.compute_capability.0,
            d.compute_capability.1,
            d.free_vram_bytes as f64 / (1024.0 * 1024.0 * 1024.0),
            d.total_vram_bytes as f64 / (1024.0 * 1024.0 * 1024.0),
        ),
        Err(e) => format!("unavailable ({e})"),
    };

    let run_cpu = args.backend == BackendMode::Cpu
        || (!args.skip_cpu_baseline && args.scenario != Scenario::Stress);
    let (cpu_res, cpu_ms) = if run_cpu {
        let t = Instant::now();
        let r = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, args.threads, false, false);
        (Some(r), Some(t.elapsed().as_secs_f64() * 1000.0))
    } else {
        (None, None)
    };

    let cfg = CudaRunConfig {
        vram_safety_ratio: args.vram_ratio,
        enable_arbiter: args.enable_arbiter,
        arbiter: ArbiterConfig::default(),
        cpu_threads: args.threads,
        ..CudaRunConfig::default()
    };

    let (cuda_cold_res, cuda_cold_rep, cuda_warm_rep) = match args.backend {
        BackendMode::Cpu => (None, None, None),
        BackendMode::Cuda => {
            PtxCache::global().clear_memory();
            let (r_cold, rep_cold) =
                run_batch_cuda_strict(&engine, &bars, Some(0.01), &param_sets, &cfg)
                    .expect("strict CUDA run failed");
            let (_r_warm, rep_warm) =
                run_batch_cuda_strict(&engine, &bars, Some(0.01), &param_sets, &cfg)
                    .expect("strict CUDA warm run failed");
            (Some(r_cold), Some(rep_cold), Some(rep_warm))
        }
        BackendMode::Auto => {
            PtxCache::global().clear_memory();
            let (r_cold, rep_cold) = run_batch_auto(&engine, &bars, Some(0.01), &param_sets, &cfg);
            let rep_warm = if rep_cold.backend_used == "cuda" {
                let (_r_warm, rw) = run_batch_auto(&engine, &bars, Some(0.01), &param_sets, &cfg);
                Some(rw)
            } else {
                None
            };
            (Some(r_cold), Some(rep_cold), rep_warm)
        }
    };

    let (max_diff, trade_mm) = match (&cpu_res, &cuda_cold_res) {
        (Some(c), Some(g)) => {
            let (d, m) = max_equity_diff(c, g);
            (Some(d), Some(m))
        }
        _ => (None, None),
    };

    let total_closed = cuda_cold_res
        .as_ref()
        .or(cpu_res.as_ref())
        .map(|v| v.iter().map(|r| r.closed_trades_count).sum())
        .unwrap_or(0);

    let summary = BenchSummary {
        scenario: name.to_owned(),
        bars: args.bars,
        params: args.params,
        cuda_probe: probe_str,
        cpu_ms,
        cuda_cold: cuda_cold_rep,
        cuda_warm: cuda_warm_rep,
        max_equity_diff_vs_cpu: max_diff,
        trade_count_mismatches_vs_cpu: trade_mm,
        total_closed_trades_sample: total_closed,
    };

    if args.json {
        println!("{}", serde_json::to_string_pretty(&summary).unwrap());
        return;
    }

    println!("=== pine-bench: {} ({} bars × {} params) ===", summary.scenario, summary.bars, summary.params);
    println!("CUDA 设备探针 : {}", summary.cuda_probe);
    if let Some(ms) = summary.cpu_ms {
        println!(
            "原生多线程 CPU : {:.2} ms ({:.0} param-bars/ms)",
            ms,
            (summary.bars as f64 * summary.params as f64) / ms.max(1e-6)
        );
    }
    if let Some(cold) = &summary.cuda_cold {
        println!(
            "CUDA 冷运行    : backend={} total={:.2} ms (nvrtc={:.2}, h2d={:.2}, kernel={:.2}, d2h={:.2}, arbiter={:.2}, cache={:?}, overflow_cpu={})",
            cold.backend_used,
            cold.total_ms,
            cold.nvrtc_compile_ms,
            cold.h2d_ms,
            cold.kernel_ms,
            cold.d2h_ms,
            cold.arbiter_ms,
            cold.cache_origin,
            cold.overflow_cpu_reruns,
        );
        if let Some(plan) = &cold.batch_plan {
            println!(
                "VRAM 自动分批  : batches={} max_batch={} bytes_per_thread={} budget={:.2} GiB",
                plan.batches.len(),
                plan.max_batch_params,
                plan.bytes_per_thread,
                plan.budget_bytes as f64 / (1024.0 * 1024.0 * 1024.0),
            );
        }
        if let Some(fb) = &cold.fallback_detail {
            println!("回退原因       : {fb}");
        }
    }
    if let Some(warm) = &summary.cuda_warm {
        println!(
            "CUDA 热缓存    : backend={} total={:.2} ms (nvrtc={:.2}, h2d={:.2}, kernel={:.2}, d2h={:.2}, arbiter={:.2}, cache={:?})",
            warm.backend_used,
            warm.total_ms,
            warm.nvrtc_compile_ms,
            warm.h2d_ms,
            warm.kernel_ms,
            warm.d2h_ms,
            warm.arbiter_ms,
            warm.cache_origin,
        );
        if let Some(cpu_ms) = summary.cpu_ms {
            println!("加速比 (CPU/热CUDA): {:.2}x", cpu_ms / warm.total_ms.max(1e-6));
        }
    }
    if let (Some(d), Some(m)) = (summary.max_equity_diff_vs_cpu, summary.trade_count_mismatches_vs_cpu) {
        println!("一致性核对     : max_abs_diff={:.3e}, trade_count_mismatches={}", d, m);
    }
    println!("成交总笔数     : {}", summary.total_closed_trades_sample);
}

fn load_tv_strategies() -> Vec<(String, String)> {
    let candidates = [
        PathBuf::from("src/analysis/pine/tv-strategies.ts"),
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src/analysis/pine/tv-strategies.ts"),
    ];
    let ts_path = candidates
        .iter()
        .find(|p| p.exists())
        .expect("could not locate src/analysis/pine/tv-strategies.ts");
    let content = std::fs::read_to_string(ts_path).expect("read tv-strategies.ts");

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
                    consts.insert(name.to_owned(), content[start..start + end_rel].to_owned());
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
            let id_end = after_id.find('\'').unwrap();
            let id = after_id[..id_end].to_owned();
            let src_start = trimmed.find("source: ").unwrap() + 8;
            let after_src = &trimmed[src_start..];
            let src_end = after_src
                .find(|c: char| !c.is_ascii_uppercase() && c != '_')
                .unwrap_or(after_src.len());
            let const_name = &after_src[..src_end];
            if let Some(source) = consts.get(const_name) {
                strategies.push((id, source.clone()));
            }
        }
    }
    strategies
}

fn run_tv_all(args: &CliArgs) {
    let strategies = load_tv_strategies();
    let bars = generate_bars(args.bars);
    let cfg = CudaRunConfig {
        vram_safety_ratio: args.vram_ratio,
        enable_arbiter: args.enable_arbiter,
        cpu_threads: args.threads,
        ..CudaRunConfig::default()
    };
    println!(
        "=== pine-bench: tv-all ({} strategies × {} bars) ===",
        strategies.len(),
        bars.len()
    );
    let mut failures = 0usize;
    for (id, source) in &strategies {
        let engine = BacktestEngine::compile(source).expect("compile TV strategy");
        let cpu = engine.run_single(&bars, Some(0.01), &[], false, false);
        let (gpu_res, rep) = match args.backend {
            BackendMode::Cpu => (vec![cpu.clone()], CudaExecutionReport::default()),
            BackendMode::Cuda => {
                run_batch_cuda_strict(&engine, &bars, Some(0.01), &[vec![]], &cfg)
                    .unwrap_or_else(|e| panic!("{id}: strict CUDA failed: {e}"))
            }
            BackendMode::Auto => run_batch_auto(&engine, &bars, Some(0.01), &[vec![]], &cfg),
        };
        let (d, m) = max_equity_diff(&[cpu.clone()], &gpu_res);
        let ok = d <= 1e-8 && m == 0;
        if !ok {
            failures += 1;
        }
        println!(
            "  {:<28} backend={:<22} trades={:<4} equity={:>10.2} diff={:.2e} {}",
            id,
            rep.backend_used,
            gpu_res[0].closed_trades_count,
            gpu_res[0].final_equity,
            d,
            if ok { "OK" } else { "MISMATCH" }
        );
    }
    if failures > 0 {
        eprintln!("FAILED: {failures} strategies mismatched");
        std::process::exit(1);
    }
}


fn build_3d_axes(target_params: usize) -> Vec<ParamAxis> {
    let side = ((target_params as f64).cbrt().round() as usize).max(3);
    let fast_vals: Vec<ParamValue> = (0..side).map(|k| ParamValue::Int(4 + (k as i64) * 2)).collect();
    let slow_vals: Vec<ParamValue> = (0..side).map(|k| ParamValue::Int(14 + (k as i64) * 4)).collect();
    let stop_vals: Vec<ParamValue> = (0..side).map(|k| ParamValue::Float(0.5 + (k as f64) * 0.5)).collect();
    vec![
        ParamAxis { id: "fast".to_owned(), values: fast_vals },
        ParamAxis { id: "slow".to_owned(), values: slow_vals },
        ParamAxis { id: "stop_pct".to_owned(), values: stop_vals },
    ]
}

fn run_grid_3d_scenario(args: &CliArgs) {
    let bars = generate_bars(args.bars);
    let axes = build_3d_axes(args.params);
    let engine = BacktestEngine::compile(GRID_3D_SCRIPT).expect("compile 3D strategy");
    let cancel = AtomicBool::new(false);
    let cfg = GridRankConfig {
        objective: ObjectiveMetric::NetProfit,
        min_trades: 1,
        top_k: 5,
        verify_top_upstream: true,
        use_cuda: args.backend != BackendMode::Cpu,
        cuda_config: CudaRunConfig {
            vram_safety_ratio: args.vram_ratio,
            enable_arbiter: args.enable_arbiter,
            cpu_threads: args.threads,
            ..CudaRunConfig::default()
        },
        ..GridRankConfig::default()
    };
    let report = sweep_grid_nd(&engine, &bars, Some(0.01), &axes, &cfg, &cancel)
        .expect("run 3D grid sweep");
    if args.json {
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
        return;
    }
    println!(
        "=== pine-bench: grid-3d ({} bars × {} combos = {:?}) ===",
        bars.len(),
        report.total_combinations,
        report.axis_sizes
    );
    println!(
        "后端={} device={:?} 合格组合={}/{} 耗时={:.2} ms",
        report.backend,
        report.device_name,
        report.qualified_combinations,
        report.total_combinations,
        report.elapsed_ms
    );
    if let Some(best) = report.top.first() {
        println!(
            "最优参数 (上游复核={}): {:?} -> net={:.2}, ret={:.2}%, trades={}, dd={:.2}%",
            best.metrics.verified_upstream,
            best.params,
            best.metrics.net_profit,
            best.metrics.return_percent,
            best.metrics.closed_trades_count,
            best.metrics.max_drawdown_percent
        );
    }
}

fn run_walk_forward_scenario(args: &CliArgs) {
    let bars = generate_bars(args.bars);
    let axes = build_3d_axes(args.params);
    let t_compile = Instant::now();
    let engine = BacktestEngine::compile(GRID_3D_SCRIPT).expect("compile walk-forward strategy");
    let compile_ms = t_compile.elapsed().as_secs_f64() * 1000.0;
    let cancel = AtomicBool::new(false);
    let wf_cfg = WalkForwardConfig {
        mode: args.wf_mode,
        oos_mode: args.oos_mode,
        train_bars: args.train_bars,
        test_bars: args.test_bars,
        step_bars: args.step_bars,
        purge_bars: args.purge_bars,
        max_folds: None,
        rank: GridRankConfig {
            objective: ObjectiveMetric::NetProfit,
            min_trades: 1,
            top_k: 3,
            verify_top_upstream: true,
            use_cuda: args.backend != BackendMode::Cpu,
            cuda_config: CudaRunConfig {
                vram_safety_ratio: args.vram_ratio,
                enable_arbiter: args.enable_arbiter,
                cpu_threads: args.threads,
                ..CudaRunConfig::default()
            },
            ..GridRankConfig::default()
        },
    };
    let report = run_walk_forward_with_compile_ms(
        &engine,
        &bars,
        Some(0.01),
        &axes,
        &wf_cfg,
        &cancel,
        compile_ms,
    )
    .expect("run walk-forward");
    if args.json {
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
        return;
    }
    println!(
        "=== pine-bench: walk-forward ({:?}/{:?}, {} bars, {} folds × {} combos) ===",
        report.mode,
        report.oos_mode,
        bars.len(),
        report.total_folds,
        report.total_combinations
    );
    println!(
        "后端={} device={:?} compile={:.2} ms is_total={:.2} ms oos_total={:.2} ms total={:.2} ms",
        report.backend,
        report.device_name,
        report.compile_ms,
        report.total_is_ms,
        report.total_oos_ms,
        report.total_ms
    );
    println!(
        "拼接 OOS: net={:.2}, ret={:.2}%, max_dd={:.2}%, trades={}, 盈利折={}/{}, WFE={:?}",
        report.stitched_oos_net_profit,
        report.stitched_oos_return_percent,
        report.stitched_oos_max_drawdown_percent,
        report.stitched_oos_trades,
        report.profitable_folds,
        report.total_folds,
        report.walk_forward_efficiency
    );
    for f in &report.folds {
        println!(
            "  fold {:>2}: train=[{}..{}) test=[{}..{}) IS={:>7.2}% ({}t) OOS={:>7.2}% ({}t) is_ms={:.1}",
            f.bounds.fold_index,
            f.bounds.train_start,
            f.bounds.train_end,
            f.bounds.test_start,
            f.bounds.test_end,
            f.is_metrics.return_percent,
            f.is_metrics.closed_trades_count,
            f.oos_metrics.return_percent,
            f.oos_metrics.closed_trades_count,
            f.is_elapsed_ms
        );
    }
}

fn main() {
    let args = parse_args();
    match args.scenario {
        Scenario::DualMa => run_grid_scenario(&args, "dual-ma", DUAL_MA_SCRIPT),
        Scenario::Stress => run_grid_scenario(&args, "stress", STRESS_SCRIPT),
        Scenario::TvAll => run_tv_all(&args),
        Scenario::Grid3d => run_grid_3d_scenario(&args),
        Scenario::WalkForward => run_walk_forward_scenario(&args),
    }
}
