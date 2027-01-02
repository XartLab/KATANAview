// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 C 接口语义对齐测试：
//! 1. `closed_trade_drawdown` 与前端 `src/analysis/pine/sweep-cell.ts` 逐笔公式完全一致；
//! 2. `bindings_from_json` 与 `packages/pine-wasm/src/output.rs::input_overrides` 类型转换一致；
//! 3. `run_batch_cpu_cancelable` 协作式取消立即停止剩余作业；
//! 4. 非策略脚本（`indicator(...)`）`is_strategy() == false`，不触发 panic。

use std::sync::atomic::{AtomicBool, Ordering};

use katana_pine_engine::{BacktestEngine, Bar};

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

const DUAL_MA_SCRIPT: &str = r#"//@version=6
strategy("Dual MA Sweep", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, commission_type=strategy.commission.percent, commission_value=0.05)
fastLen = input.int(5, "Fast")
slowLen = input.int(15, "Slow")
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
fn closed_trade_drawdown_matches_sweep_cell_formula_and_json_bindings() {
    let bars = make_bars(400);
    let engine = BacktestEngine::compile(DUAL_MA_SCRIPT).expect("compile dual ma");
    assert!(engine.is_strategy());
    assert!(engine.is_flat_ir());

    let mut param_sets = Vec::new();
    for fast in [3, 5, 8, 12] {
        for slow in [15, 22, 30, 45] {
            if fast >= slow {
                continue;
            }
            // 故意传入 JSON 浮点数（与 JS `number` 序列化一致），验证 `bindings_from_json` 按 `round() as i64` 转换。
            let json_inputs = serde_json::json!({
                "in_0": fast as f64,
                "in_1": slow as f64,
            });
            param_sets.push(engine.bindings_from_json(&json_inputs));
        }
    }
    assert!(param_sets.len() >= 12);

    let batch = engine.run_batch_cpu(&bars, Some(0.01), &param_sets, Some(2), true, false);
    for (idx, res) in batch.iter().enumerate() {
        let profits: Vec<f64> = res.trades.iter().map(|t| t.profit).collect();
        let (ref_net, ref_trades, ref_dd) = reference_sweep_cell(&profits);
        assert_eq!(res.closed_trades_count, ref_trades, "param {idx} trade count");
        assert!(
            (res.net_profit - ref_net).abs() <= 1e-10,
            "param {idx} net mismatch: {} vs {}",
            res.net_profit,
            ref_net
        );
        assert!(res.closed_trade_drawdown <= 0.0);
        assert!(
            (res.closed_trade_drawdown - ref_dd).abs() <= 1e-10,
            "param {idx} closed_trade_drawdown mismatch: {} vs {}",
            res.closed_trade_drawdown,
            ref_dd
        );
    }
}

#[test]
fn cancelable_batch_stops_immediately_when_cancelled() {
    let bars = make_bars(200);
    let engine = BacktestEngine::compile(DUAL_MA_SCRIPT).expect("compile dual ma");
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
