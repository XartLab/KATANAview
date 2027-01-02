// SPDX-License-Identifier: AGPL-3.0-only
//! 全部 19 条 TradingView 内置策略（`src/analysis/pine/tv-strategies.ts`）逐笔、逐权益完全一致验证，
//! 以及死视觉指令剥离与不支持语法透明回退验证。

use std::collections::HashMap;
use std::path::PathBuf;

use katana_pine_engine::{
    BacktestEngine, BacktestResult, Bar, ExecutionPath, FallbackReason, ParamBinding, ParamValue,
    run_upstream_reference,
};

fn parse_tv_strategies() -> Vec<(String, String)> {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let ts_path = manifest.join("../../src/analysis/pine/tv-strategies.ts");
    let content = std::fs::read_to_string(&ts_path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", ts_path.display()));

    // 1. 提取所有 `const NAME = \`...\`` 模板字符串常量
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

    // 2. 提取 TV_STRATEGIES 数组里的 { id: '...', group: '...', source: CONST }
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

/// 生成包含趋势、反转、缺口、跨日换天与剧烈波动的多状态确定性 OHLCV 序列。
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

    // 4 小时 K 线（每天 6 根，确保触发跨日换天与日内风控）
    let mut ts: i64 = 1_700_000_000_000;
    for i in 0..n {
        let regime = (i / 60) % 4;
        let drift = match regime {
            0 => 0.45,
            1 => -0.50,
            2 => ((i as f64) * 0.25).sin() * 1.4,
            _ => ((i as f64) * 0.12).cos() * 2.1,
        };
        let gap = if i % 19 == 0 {
            (next_f64() - 0.5) * 4.0
        } else {
            (next_f64() - 0.5) * 0.6
        };
        let open = ((price + gap).max(10.0) * 100.0).round() / 100.0;
        let delta = drift + (next_f64() - 0.5) * 3.0;
        let close = ((open + delta).max(10.0) * 100.0).round() / 100.0;
        let wick_up = (next_f64() * 2.2 * 100.0).round() / 100.0;
        let wick_dn = (next_f64() * 2.2 * 100.0).round() / 100.0;
        let high = (open.max(close) + wick_up).max(open.max(close));
        let low = (open.min(close) - wick_dn).max(1.0);
        let volume = 500.0 + (next_f64() * 5000.0).round();
        bars.push(Bar {
            open_time: ts,
            close_time: ts + 14_400_000,
            open,
            high,
            low,
            close,
            volume,
        });
        price = close;
        ts += 14_400_000;
    }
    bars
}

fn assert_exact_f64(label: &str, a: f64, b: f64) {
    if a.is_nan() && b.is_nan() {
        return;
    }
    assert!(
        a.to_bits() == b.to_bits() || (a - b).abs() <= 1e-12,
        "{label} mismatch: flat={a:?} ({:#x}) vs upstream={b:?} ({:#x})",
        a.to_bits(),
        b.to_bits()
    );
}

fn assert_results_identical(tag: &str, flat: &BacktestResult, up: &BacktestResult) {
    assert_eq!(flat.error, None, "{tag}: flat unexpected error: {:?}", flat.error);
    assert_eq!(up.error, None, "{tag}: upstream unexpected error: {:?}", up.error);
    assert_eq!(flat.closed_trades_count, up.closed_trades_count, "{tag} closed_trades_count");
    assert_eq!(flat.open_trades_count, up.open_trades_count, "{tag} open_trades_count");
    assert_eq!(flat.win_trades, up.win_trades, "{tag} win_trades");
    assert_eq!(flat.loss_trades, up.loss_trades, "{tag} loss_trades");
    assert_eq!(flat.ruin, up.ruin, "{tag} ruin");
    assert_exact_f64(&format!("{tag} initial_capital"), flat.initial_capital, up.initial_capital);
    assert_exact_f64(&format!("{tag} net_profit"), flat.net_profit, up.net_profit);
    assert_exact_f64(&format!("{tag} open_profit"), flat.open_profit, up.open_profit);
    assert_exact_f64(&format!("{tag} final_equity"), flat.final_equity, up.final_equity);
    assert_exact_f64(&format!("{tag} max_drawdown"), flat.max_drawdown, up.max_drawdown);
    assert_exact_f64(
        &format!("{tag} max_drawdown_percent"),
        flat.max_drawdown_percent,
        up.max_drawdown_percent,
    );
    assert_exact_f64(&format!("{tag} max_runup"), flat.max_runup, up.max_runup);
    assert_exact_f64(
        &format!("{tag} max_runup_percent"),
        flat.max_runup_percent,
        up.max_runup_percent,
    );
    assert_exact_f64(&format!("{tag} gross_profit"), flat.gross_profit, up.gross_profit);
    assert_exact_f64(&format!("{tag} gross_loss"), flat.gross_loss, up.gross_loss);

    assert_eq!(flat.trades.len(), up.trades.len(), "{tag} trades.len");
    for (idx, (ft, ut)) in flat.trades.iter().zip(up.trades.iter()).enumerate() {
        assert_eq!(ft.id, ut.id, "{tag} trade[{idx}].id");
        assert_eq!(ft.entry_id, ut.entry_id, "{tag} trade[{idx}].entry_id");
        assert_eq!(ft.exit_id, ut.exit_id, "{tag} trade[{idx}].exit_id");
        assert_eq!(ft.entry_comment, ut.entry_comment, "{tag} trade[{idx}].entry_comment");
        assert_eq!(ft.exit_comment, ut.exit_comment, "{tag} trade[{idx}].exit_comment");
        assert_eq!(ft.is_long, ut.is_long, "{tag} trade[{idx}].is_long");
        assert_eq!(ft.entry_bar, ut.entry_bar, "{tag} trade[{idx}].entry_bar");
        assert_eq!(ft.entry_time, ut.entry_time, "{tag} trade[{idx}].entry_time");
        assert_eq!(ft.exit_bar, ut.exit_bar, "{tag} trade[{idx}].exit_bar");
        assert_eq!(ft.exit_time, ut.exit_time, "{tag} trade[{idx}].exit_time");
        assert_exact_f64(&format!("{tag} trade[{idx}].quantity"), ft.quantity, ut.quantity);
        assert_exact_f64(&format!("{tag} trade[{idx}].entry_price"), ft.entry_price, ut.entry_price);
        assert_exact_f64(&format!("{tag} trade[{idx}].exit_price"), ft.exit_price, ut.exit_price);
        assert_exact_f64(&format!("{tag} trade[{idx}].commission"), ft.commission, ut.commission);
        assert_exact_f64(&format!("{tag} trade[{idx}].profit"), ft.profit, ut.profit);
        assert_exact_f64(&format!("{tag} trade[{idx}].max_runup"), ft.max_runup, ut.max_runup);
        assert_exact_f64(&format!("{tag} trade[{idx}].max_drawdown"), ft.max_drawdown, ut.max_drawdown);
    }

    assert_eq!(flat.equity_curve.len(), up.equity_curve.len(), "{tag} equity_curve.len");
    for (bar_idx, (&fe, &ue)) in flat.equity_curve.iter().zip(up.equity_curve.iter()).enumerate() {
        assert_exact_f64(&format!("{tag} equity[{bar_idx}]"), fe, ue);
    }
}

#[test]
fn all_19_tv_strategies_zero_fallback_and_exact_parity() {
    let strategies = parse_tv_strategies();
    let bars = generate_multiregime_bars(360);

    let mut total_trades_verified = 0usize;
    for (id, source) in &strategies {
        let engine = BacktestEngine::compile(source)
            .unwrap_or_else(|e| panic!("failed to compile {id}: {e}"));
        assert!(
            engine.is_flat_ir(),
            "strategy {id} unexpectedly fell back: {:?}",
            engine.fallback_reason()
        );

        let flat = engine.run_single(&bars, None, &[], true, true);
        assert_eq!(
            flat.execution_path,
            ExecutionPath::FlatIrCpu,
            "strategy {id} fell back at runtime"
        );
        let up = run_upstream_reference(
            &engine.compiled,
            &bars,
            None,
            &[],
            true,
            true,
            ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
        );
        assert_results_identical(id, &flat, &up);
        total_trades_verified += flat.trades.len();
    }
    assert!(
        total_trades_verified > 100,
        "expected substantial trades across 19 TV strategies, got {total_trades_verified}"
    );
}

#[test]
fn tv_strategies_parameter_sweeps_exact_parity() {
    let strategies: HashMap<String, String> = parse_tv_strategies().into_iter().collect();
    let bars = generate_multiregime_bars(300);

    // 1. tv-bollinger-directed: direction = -1, 0, 1 × length = 10, 20
    {
        let eng = BacktestEngine::compile(&strategies["tv-bollinger-directed"]).unwrap();
        assert!(eng.is_flat_ir());
        let mut param_sets = Vec::new();
        for dir in [-1_i64, 0, 1] {
            for len in [10_i64, 20] {
                param_sets.push(vec![
                    ParamBinding { id: "direction".into(), value: ParamValue::Int(dir) },
                    ParamBinding { id: "length".into(), value: ParamValue::Int(len) },
                ]);
            }
        }
        let batch = eng.run_batch_cpu(&bars, None, &param_sets, Some(2), true, true);
        for (idx, (flat, params)) in batch.iter().zip(&param_sets).enumerate() {
            assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
            let up = run_upstream_reference(
                &eng.compiled,
                &bars,
                None,
                params,
                true,
                true,
                ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
            );
            assert_results_identical(&format!("tv-bollinger-directed[{idx}]"), flat, &up);
        }
    }

    // 2. tv-keltner: useExp = true / false × length = 10, 20 × mult = 1.0, 2.0
    {
        let eng = BacktestEngine::compile(&strategies["tv-keltner"]).unwrap();
        assert!(eng.is_flat_ir());
        let mut param_sets = Vec::new();
        for use_exp in [false, true] {
            for len in [10_i64, 20] {
                for mult in [1.0_f64, 2.0] {
                    param_sets.push(vec![
                        ParamBinding { id: "useExp".into(), value: ParamValue::Bool(use_exp) },
                        ParamBinding { id: "length".into(), value: ParamValue::Int(len) },
                        ParamBinding { id: "mult".into(), value: ParamValue::Float(mult) },
                    ]);
                }
            }
        }
        let batch = eng.run_batch_cpu(&bars, None, &param_sets, Some(2), true, true);
        for (idx, (flat, params)) in batch.iter().zip(&param_sets).enumerate() {
            assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
            let up = run_upstream_reference(
                &eng.compiled,
                &bars,
                None,
                params,
                true,
                true,
                ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
            );
            assert_results_identical(&format!("tv-keltner[{idx}]"), flat, &up);
        }
    }

    // 3. tv-volty-expan-close: length=2, mult=1（对应原 issue 中的对照用例）
    {
        let eng = BacktestEngine::compile(&strategies["tv-volty-expan-close"]).unwrap();
        assert!(eng.is_flat_ir());
        let params = vec![
            ParamBinding { id: "length".into(), value: ParamValue::Int(2) },
            ParamBinding { id: "mult".into(), value: ParamValue::Float(1.0) },
        ];
        let flat = eng.run_single(&bars, None, &params, true, true);
        assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
        let up = run_upstream_reference(
            &eng.compiled,
            &bars,
            None,
            &params,
            true,
            true,
            ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
        );
        assert_results_identical("tv-volty-expan-close(2,1)", &flat, &up);
    }

    // 4. tv-greedy: pyramiding + tp/sl ticks
    {
        let eng = BacktestEngine::compile(&strategies["tv-greedy"]).unwrap();
        assert!(eng.is_flat_ir());
        let params = vec![
            ParamBinding { id: "tp".into(), value: ParamValue::Int(25) },
            ParamBinding { id: "sl".into(), value: ParamValue::Int(15) },
            ParamBinding { id: "maxIntradayFilledOrders".into(), value: ParamValue::Int(5) },
        ];
        let flat = eng.run_single(&bars, None, &params, true, true);
        assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
        let up = run_upstream_reference(
            &eng.compiled,
            &bars,
            None,
            &params,
            true,
            true,
            ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
        );
        assert_results_identical("tv-greedy(25,15,5)", &flat, &up);
    }
}

#[test]
fn dead_visual_stripping_and_cpu_fallback_parity() {
    let bars = generate_multiregime_bars(200);

    // 1. 含 plot/hline/fill/bgcolor 的策略应自动剥离死视觉调用且保持 FlatIrCpu 零误差
    let with_visuals = r#"//@version=6
strategy("Visual Strip Test", overlay=true)
fast = input.int(5, "Fast")
slow = input.int(15, "Slow")
f = ta.sma(close, fast)
s = ta.sma(close, slow)
p1 = plot(f, "Fast", color=color.blue)
p2 = plot(s, "Slow", color=color.red)
fill(p1, p2, color=color.new(color.blue, 85))
hline(100, "Base")
bgcolor(f > s ? color.new(color.green, 90) : na)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;
    let eng = BacktestEngine::compile(with_visuals).unwrap();
    assert!(eng.is_flat_ir(), "visual strategy must lower to Flat IR: {:?}", eng.fallback_reason());
    assert!(
        eng.flat_program().unwrap().stripped_visuals >= 5,
        "expected >= 5 stripped visual statements, got {}",
        eng.flat_program().unwrap().stripped_visuals
    );
    let flat = eng.run_single(&bars, None, &[], true, true);
    assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
    let up = run_upstream_reference(
        &eng.compiled,
        &bars,
        None,
        &[],
        true,
        true,
        ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
    );
    assert_results_identical("dead_visual_stripping", &flat, &up);

    // 2. 不支持语法（for 循环 / 用户函数）应透明回退上游 Session 且结果完全一致
    let with_loop = r#"//@version=6
strategy("Loop Fallback Test", overlay=true)
n = input.int(5, "N")
acc = 0.0
for i = 0 to n - 1
    acc := acc + nz(close[i], close)
avg = acc / n
if close > avg
    strategy.entry("L", strategy.long)
if close < avg
    strategy.close("L")
"#;
    let eng_loop = BacktestEngine::compile(with_loop).unwrap();
    assert!(!eng_loop.is_flat_ir(), "for loop must trigger fallback");
    let res = eng_loop.run_single(&bars, None, &[], true, true);
    assert!(matches!(res.execution_path, ExecutionPath::UpstreamCpuFallback(_)));
    let up = run_upstream_reference(
        &eng_loop.compiled,
        &bars,
        None,
        &[],
        true,
        true,
        ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
    );
    assert_results_identical("loop_fallback", &res, &up);
}


/// 回归测试（Codex P2）：`nz(source, replacement)` 必须保留上游延迟求值语义，
/// 当 `source` 非 `na` 时不得求值带状态的 `replacement`（如 `ta.cum(1.0)`）。
#[test]
fn nz_replacement_is_lazily_evaluated_matching_upstream() {
    let script = r#"
//@version=6
strategy("Lazy Nz Parity", overlay=true, initial_capital=100000)
x = nz(bar_index % 2 == 0 ? 1.0 : na, ta.cum(1.0))
if bar_index % 4 == 1
    strategy.entry("L", strategy.long, qty=x)
if bar_index % 4 == 3
    strategy.close("L")
"#;
    let bars = generate_multiregime_bars(120);
    let eng = BacktestEngine::compile(script).expect("compile lazy nz strategy");
    assert_eq!(
        eng.fallback_reason(),
        None,
        "lazy nz strategy should stay on Flat IR"
    );
    let flat = eng.run_single(&bars, None, &[], true, true);
    assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
    let up = run_upstream_reference(
        &eng.compiled,
        &bars,
        None,
        &[],
        true,
        true,
        ExecutionPath::FlatIrCpu,
    );
    assert!(
        flat.closed_trades_count > 5,
        "expected trades to exercise lazy nz qty"
    );
    assert_results_identical("lazy_nz_ta_cum", &flat, &up);
}

/// 回归测试（Codex P1）：上游回退路径遇到运行时错误或超时必须显式传播失败，
/// 不得把半截历史成交/权益当作完整 `BacktestResult` 混入参数比较。
#[test]
fn fallback_runtime_error_and_timeout_propagate_explicit_failure() {
    let err_script = r#"
//@version=6
strategy("Fallback Runtime Error", overlay=true, initial_capital=100000)
s = 0.0
for i = 0 to 2
    s += i
if bar_index == 2
    strategy.entry("L", strategy.long)
if bar_index == 5
    strategy.close("L")
if bar_index == 10
    runtime.error("intentional boom")
"#;
    let bars = generate_multiregime_bars(30);
    let eng = BacktestEngine::compile(err_script).expect("compile runtime error strategy");
    assert!(
        !eng.is_flat_ir(),
        "loop strategy must enter upstream fallback path"
    );

    let res = eng.run_single(&bars, None, &[], true, true);
    assert!(!res.is_ok(), "runtime error must set BacktestResult.error");
    assert!(
        res.error
            .as_deref()
            .is_some_and(|e| e.contains("intentional boom")),
        "unexpected error message: {:?}",
        res.error
    );
    assert!(res.trades.is_empty(), "failed run must not leak partial trades");
    assert!(
        res.equity_curve.is_empty(),
        "failed run must not leak partial equity"
    );
    assert_eq!(res.closed_trades_count, 0);
    assert_eq!(res.net_profit, 0.0);

    let try_single = eng.try_run_single(&bars, None, &[], true, true);
    assert!(try_single.is_err(), "try_run_single must return Err");

    let try_batch = eng.try_run_batch_cpu(&bars, None, &[vec![], vec![]], Some(2), true, true);
    assert_eq!(try_batch.len(), 2);
    assert!(try_batch.iter().all(Result::is_err));

    // 同时验证超步数/超时上限（Limits）同样传播失败，不返回半截结果。
    let loop_script = r#"
//@version=6
strategy("Fallback Tight Limit", overlay=true, initial_capital=100000)
acc = 0.0
for i = 0 to 500
    acc += close
if bar_index == 1
    strategy.entry("L", strategy.long)
"#;
    let eng_lim = BacktestEngine::compile(loop_script).expect("compile tight limit strategy");
    let mut tight = katana_pine_wasm::pine::Limits::default();
    tight.instructions_per_bar = 10;
    let limited = katana_pine_engine::run_upstream_reference_with_limits(
        &eng_lim.compiled,
        &bars,
        None,
        &[],
        true,
        true,
        ExecutionPath::UpstreamCpuFallback(FallbackReason::UnsupportedStatement("for".to_owned())),
        tight,
    );
    assert!(
        !limited.is_ok(),
        "instructions_per_bar limit breach must propagate explicit error"
    );
    assert!(limited.trades.is_empty());
    assert!(limited.equity_curve.is_empty());
}
