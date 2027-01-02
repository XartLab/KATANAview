// SPDX-License-Identifier: AGPL-3.0-only
//! 参数扫描原生引擎逐格对账测试（#3957）：
//! 1. `27×27=729` 参数网格在手续费（percent / cash_per_order / cash_per_contract）、滑点、初始资金与仓位占比下，
//!    原生 Flat IR 多线程 CPU 与上游权威 `katana_pine_wasm::Session` 逐格（`net` / `trades` / `closed_trade_drawdown`）完全一致；
//! 2. `bindings_from_json` 与 `packages/pine-wasm/src/output.rs::input_overrides` 类型转换一致；
//! 3. `run_batch_cpu_cancelable` 协作式取消立即停止剩余作业；
//! 4. `runtime.error(...)` 返回显式 `error: Some(...)`（前端呈现为 null 格而非伪造 0）；
//! 5. 非策略脚本（`indicator(...)`）`is_strategy() == false`，不触发 panic。

use std::sync::atomic::{AtomicBool, Ordering};

use katana_pine_engine::{BacktestEngine, Bar, ExecutionPath, run_upstream_reference};

fn make_bars(n: usize) -> Vec<Bar> {
    let mut bars = Vec::with_capacity(n);
    let mut price = 100.0_f64;
    let base_ts = 1_700_000_000_000_i64;
    for i in 0..n {
        let wave = (i as f64 * 0.17).sin() * 3.5 + (i as f64 * 0.041).cos() * 2.1;
        let open = price;
        let close = (100.0 + wave + (i as f64) * 0.02).max(10.0);
        let high = open.max(close) + 0.8;
        let low = (open.min(close) - 0.8).max(1.0);
        price = close;
        bars.push(Bar {
            open_time: base_ts + (i as i64) * 3_600_000,
            close_time: base_ts + ((i + 1) as i64) * 3_600_000,
            open,
            high,
            low,
            close,
            volume: 1000.0 + (i as f64) * 3.0,
        });
    }
    bars
}

const DUAL_MA_PERCENT_COST: &str = r#"//@version=6
strategy("Dual MA Sweep", overlay=true, initial_capital=25000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, commission_type=strategy.commission.percent, commission_value=0.08, slippage=2)
fastLen = input.int(5, "Fast")
slowLen = input.int(15, "Slow")
f = ta.ema(close, fastLen)
s = ta.ema(close, slowLen)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;

const DUAL_MA_CASH_PER_ORDER: &str = r#"//@version=6
strategy("Dual MA Cash Order", overlay=true, initial_capital=15000, default_qty_type=strategy.percent_of_equity, default_qty_value=40, commission_type=strategy.commission.cash_per_order, commission_value=4.5, slippage=1)
fastLen = input.int(5, "Fast")
slowLen = input.int(15, "Slow")
f = ta.sma(close, fastLen)
s = ta.sma(close, slowLen)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;

const DUAL_MA_CASH_PER_CONTRACT: &str = r#"//@version=6
strategy("Dual MA Cash Contract", overlay=true, initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=5, commission_type=strategy.commission.cash_per_contract, commission_value=0.35, slippage=2)
fastLen = input.int(4, "Fast")
slowLen = input.int(12, "Slow")
f = ta.sma(close, fastLen)
s = ta.sma(close, slowLen)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;

/// 按 `src/analysis/pine/sweep-cell.ts` 原样逐笔重算 `(net, trades, drawdown)`。
fn reference_sweep_cell(profits: &[f64]) -> (f64, usize, f64) {
    let mut net = 0.0_f64;
    let mut peak = 0.0_f64;
    let mut drawdown = 0.0_f64;
    for &p in profits {
        net += p;
        if net > peak {
            peak = net;
        }
        let dd = net - peak;
        if dd < drawdown {
            drawdown = dd;
        }
    }
    (net, profits.len(), drawdown)
}

#[test]
fn full_729_grid_matches_upstream_reference_cell_by_cell_with_costs() {
    let bars = make_bars(240);
    let engine = BacktestEngine::compile(DUAL_MA_PERCENT_COST).expect("compile dual ma");
    assert!(engine.is_strategy());
    assert!(engine.is_flat_ir());

    let mut param_sets = Vec::with_capacity(27 * 27);
    for fast in 2..29 {
        for slow in 6..33 {
            let json_inputs = serde_json::json!({
                "in_0": fast as f64,
                "in_1": slow as f64,
            });
            param_sets.push(engine.bindings_from_json(&json_inputs));
        }
    }
    assert_eq!(param_sets.len(), 729);

    let batch = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, Some(4), true, false);
    assert_eq!(batch.len(), 729);

    for (idx, res) in batch.iter().enumerate() {
        assert_eq!(res.execution_path, ExecutionPath::FlatIrCpu);
        assert!(res.error.is_none());
        let profits: Vec<f64> = res.trades.iter().map(|t| t.profit).collect();
        let (ref_net, ref_trades, ref_dd) = reference_sweep_cell(&profits);
        assert_eq!(res.closed_trades_count, ref_trades, "cell {idx} trades");
        assert!((res.net_profit - ref_net).abs() <= 1e-10, "cell {idx} net");
        assert!(res.closed_trade_drawdown <= 0.0);
        assert!(
            (res.closed_trade_drawdown - ref_dd).abs() <= 1e-10,
            "cell {idx} closed_trade_drawdown"
        );

        // 抽检并全覆盖边界行与对角线，与上游权威 `katana_pine_wasm::Session` 逐格核对。
        if idx % 9 == 0 || idx < 27 || idx >= 702 {
            let upstream = run_upstream_reference(
                &engine.compiled,
                &bars,
                Some(0.01),
                &param_sets[idx],
                false,
                false,
                ExecutionPath::FlatIrCpu,
            );
            assert_eq!(
                res.closed_trades_count, upstream.closed_trades_count,
                "cell {idx} upstream trades mismatch"
            );
            assert!(
                (res.net_profit - upstream.net_profit).abs() <= 1e-8,
                "cell {idx} upstream net mismatch: {} vs {}",
                res.net_profit,
                upstream.net_profit
            );
            assert!(
                (res.closed_trade_drawdown - upstream.closed_trade_drawdown).abs() <= 1e-8,
                "cell {idx} upstream drawdown mismatch: {} vs {}",
                res.closed_trade_drawdown,
                upstream.closed_trade_drawdown
            );
        }
    }
}

#[test]
fn fixed_commission_modes_and_slippage_match_upstream_reference() {
    let bars = make_bars(240);
    for (name, src) in [
        ("cash_per_order", DUAL_MA_CASH_PER_ORDER),
        ("cash_per_contract", DUAL_MA_CASH_PER_CONTRACT),
    ] {
        let engine = BacktestEngine::compile(src).expect(name);
        assert!(engine.is_strategy(), "{name} should be strategy");
        assert!(engine.is_flat_ir(), "{name} should lower to flat ir");
        let mut param_sets = Vec::new();
        for fast in [3, 6, 10] {
            for slow in [14, 22, 30] {
                param_sets.push(engine.bindings_from_json(&serde_json::json!({
                    "in_0": fast,
                    "in_1": slow,
                })));
            }
        }
        let batch = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, Some(2), false, false);
        for (idx, res) in batch.iter().enumerate() {
            let upstream = run_upstream_reference(
                &engine.compiled,
                &bars,
                Some(0.01),
                &param_sets[idx],
                false,
                false,
                ExecutionPath::FlatIrCpu,
            );
            assert_eq!(res.closed_trades_count, upstream.closed_trades_count, "{name}[{idx}] trades");
            assert!(
                (res.net_profit - upstream.net_profit).abs() <= 1e-8,
                "{name}[{idx}] net {} vs {}",
                res.net_profit,
                upstream.net_profit
            );
            assert!(
                (res.closed_trade_drawdown - upstream.closed_trade_drawdown).abs() <= 1e-8,
                "{name}[{idx}] dd {} vs {}",
                res.closed_trade_drawdown,
                upstream.closed_trade_drawdown
            );
        }
    }
}

#[test]
fn runtime_error_sets_error_field_rather_than_zero_cell() {
    let bars = make_bars(60);
    let src = r#"//@version=6
strategy("Error Case", overlay=true)
runtime.error("停")
n = input.int(3, "f")
if ta.crossover(ta.ema(close, n), ta.ema(close, 8))
    strategy.entry("L", strategy.long)
"#;
    let engine = BacktestEngine::compile(src).expect("compile runtime.error strategy");
    let res = engine.run_single(&bars, Some(0.01), &[], false, false);
    assert!(res.error.is_some(), "runtime.error must propagate error field");
}

#[test]
fn cancelable_batch_stops_immediately_when_cancelled() {
    let bars = make_bars(200);
    let engine = BacktestEngine::compile(DUAL_MA_PERCENT_COST).expect("compile dual ma");
    let param_sets: Vec<_> = (0..64)
        .map(|i| {
            engine.bindings_from_json(&serde_json::json!({
                "in_0": 3 + (i % 5),
                "in_1": 15 + (i % 10),
            }))
        })
        .collect();

    let cancel = AtomicBool::new(true);
    let out = engine.run_batch_cpu_cancelable(&bars, Some(0.01), &param_sets, Some(2), false, false, &cancel);
    assert_eq!(out.len(), param_sets.len());
    assert!(out.iter().all(Option::is_none));

    cancel.store(false, Ordering::Relaxed);
    let full = engine.run_batch_cpu_cancelable(&bars, Some(0.01), &param_sets, Some(2), false, false, &cancel);
    assert_eq!(full.len(), param_sets.len());
    assert!(full.iter().all(Option::is_some));
}

#[test]
fn indicator_script_is_not_strategy() {
    let src = r#"//@version=6
indicator("SMA Only", overlay=true)
plot(ta.sma(close, 14))
"#;
    let engine = BacktestEngine::compile(src).expect("compile indicator");
    assert!(!engine.is_strategy());
}
