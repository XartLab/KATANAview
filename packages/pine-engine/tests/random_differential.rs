// SPDX-License-Identifier: AGPL-3.0-only
//! 1,000 条随机生成 Pine v6 策略 × 100 组参数（共 100,000 次回测）差分测试：
//! 对比 Flat IR 原生多线程 CPU 执行器与上游 `Session`/`Broker` 逐笔与权益完全一致。

use std::thread;
use std::time::Instant;

use katana_pine_engine::{
    BacktestEngine, BacktestResult, Bar, ExecutionPath, FallbackReason, ParamBinding, ParamValue,
    run_upstream_reference,
};

struct XorShift64(u64);

impl XorShift64 {
    fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn range_usize(&mut self, lo: usize, hi: usize) -> usize {
        lo + (self.next_u64() as usize) % (hi - lo)
    }
    fn next_f64(&mut self) -> f64 {
        (self.next_u64() as f64) / (u64::MAX as f64)
    }
    fn coin(&mut self) -> bool {
        (self.next_u64() & 1) == 1
    }
}

fn generate_bars(seed: u64, n: usize) -> Vec<Bar> {
    let mut rng = XorShift64::new(seed);
    let mut bars = Vec::with_capacity(n);
    let mut price = 100.0_f64;
    let mut ts: i64 = 1_700_000_000_000;
    for i in 0..n {
        let wave = ((i as f64) * 0.18).sin() * 1.3 + ((i as f64) * 0.05).cos() * 0.9;
        let open = ((price + (rng.next_f64() - 0.5) * 1.4).max(15.0) * 100.0).round() / 100.0;
        let close = ((open + wave + (rng.next_f64() - 0.5) * 2.8).max(15.0) * 100.0).round() / 100.0;
        let high = ((open.max(close) + rng.next_f64() * 2.0) * 100.0).round() / 100.0;
        let low = ((open.min(close) - rng.next_f64() * 2.0).max(1.0) * 100.0).round() / 100.0;
        let volume = 200.0 + (rng.next_f64() * 4000.0).round();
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

fn gen_indicator_expr(rng: &mut XorShift64, len_var: &str, src_var: &str) -> String {
    match rng.range_usize(0, 12) {
        0 => format!("ta.sma({src_var}, {len_var})"),
        1 => format!("ta.ema({src_var}, {len_var})"),
        2 => format!("ta.rma({src_var}, {len_var})"),
        3 => format!("ta.wma({src_var}, {len_var})"),
        4 => format!("ta.highest(high, {len_var})"),
        5 => format!("ta.lowest(low, {len_var})"),
        6 => format!("ta.sma({src_var}, {len_var}) + ta.stdev({src_var}, {len_var})"),
        7 => format!("ta.ema({src_var}, {len_var}) - ta.atr({len_var})"),
        8 => format!("ta.sma({src_var}, {len_var}) + ta.mom({src_var}, {len_var}) * 0.25"),
        9 => format!("ta.rsi({src_var}, {len_var})"),
        10 => format!("ta.stoch(close, high, low, {len_var})"),
        _ => format!("ta.linreg({src_var}, {len_var}, 0)"),
    }
}

/// 生成第 `idx` 条合法的随机 Pine v6 策略（确保所有语句覆盖 Flat IR 子集，涵盖多样指标、挂单、离场与风控）。
fn generate_random_strategy(idx: usize) -> (String, Vec<Vec<ParamBinding>>) {
    let mut rng = XorShift64::new(0xD1B5_4A32_D192_ED03_u64.wrapping_add((idx as u64 + 1) * 0x9E37_79B9));

    let qty_type = match rng.range_usize(0, 3) {
        0 => "strategy.fixed, default_qty_value=2",
        1 => "strategy.percent_of_equity, default_qty_value=25",
        _ => "strategy.cash, default_qty_value=5000",
    };
    let comm = match rng.range_usize(0, 3) {
        0 => "commission_type=strategy.commission.percent, commission_value=0.05",
        1 => "commission_type=strategy.commission.cash_per_order, commission_value=1.5",
        _ => "commission_type=strategy.commission.cash_per_contract, commission_value=0.1",
    };
    let pyramiding = rng.range_usize(1, 4);
    let slippage = rng.range_usize(0, 3);
    let on_close = if rng.coin() { "true" } else { "false" };
    let src_name = match rng.range_usize(0, 4) {
        0 => "close",
        1 => "hl2",
        2 => "hlc3",
        _ => "ohlc4",
    };

    let ind_a = gen_indicator_expr(&mut rng, "p1", src_name);
    let ind_b = gen_indicator_expr(&mut rng, "p2", src_name);
    let use_osc = ind_a.contains("rsi") || ind_a.contains("stoch") || ind_b.contains("rsi") || ind_b.contains("stoch");

    let mut script = format!(
        "//@version=6\nstrategy(\"Rand_{idx}\", overlay=true, initial_capital=50000, default_qty_type={qty_type}, {comm}, pyramiding={pyramiding}, slippage={slippage}, process_orders_on_close={on_close})\n"
    );
    script.push_str("p1 = input.int(5, \"P1\")\n");
    script.push_str("p2 = input.int(12, \"P2\")\n");
    script.push_str("mult = input.float(1.0, \"Mult\")\n");

    // 可选日内风控
    if rng.range_usize(0, 4) == 0 {
        script.push_str("strategy.risk.max_intraday_filled_orders(6)\n");
    }
    if rng.range_usize(0, 5) == 0 {
        script.push_str("strategy.risk.max_intraday_loss(5.0, strategy.percent_of_equity)\n");
    }

    // 主信号变量 + 可选辅助指标 + 可选死视觉调用
    script.push_str(&format!("a = {ind_a}\n"));
    script.push_str(&format!("b = {ind_b}\n"));
    script.push_str("trv = ta.atr(p1)\n");
    script.push_str("var int streak = 0\n");
    script.push_str("streak := close > open ? streak + 1 : 0\n");

    // 覆盖额外指标（macd / sar / supertrend / pivot / rising / falling / change）
    let extra_mode = rng.range_usize(0, 6);
    match extra_mode {
        0 => script.push_str("[ml, sl, hist] = ta.macd(close, p1, p2 + 3, 4)\naux_ok = hist > 0\n"),
        1 => script.push_str("[st_val, st_dir] = ta.supertrend(mult, p1)\naux_ok = st_dir < 0\n"),
        2 => script.push_str("ps = ta.sar(0.02, 0.02, 0.2)\naux_ok = close > ps\n"),
        3 => script.push_str("ph = ta.pivothigh(high, 2, 2)\naux_ok = not na(ph) or ta.rising(close, 2)\n"),
        4 => script.push_str("pl = ta.pivotlow(low, 2, 2)\naux_ok = not na(pl) or ta.falling(close, 2)\n"),
        _ => script.push_str("ch = ta.change(close, 1)\naux_ok = nz(ch, 0.0) >= 0.0\n"),
    }

    if rng.coin() {
        script.push_str("p_a = plot(a, \"A\")\nhline(50, \"Mid\")\n");
    }

    // 进场条件
    if use_osc {
        script.push_str("long_cond = (a < 40.0 + mult * 5.0 and aux_ok) or streak >= 3\n");
        script.push_str("short_cond = (a > 60.0 - mult * 5.0 and not aux_ok) or ta.crossunder(close, close[1])\n");
    } else {
        let cond_kind = rng.range_usize(0, 3);
        match cond_kind {
            0 => {
                script.push_str("long_cond = ta.crossover(a, b) or (close > a and aux_ok)\n");
                script.push_str("short_cond = ta.crossunder(a, b) or (close < a and not aux_ok)\n");
            }
            1 => {
                script.push_str("long_cond = close > a + trv * (mult * 0.25)\n");
                script.push_str("short_cond = close < b - trv * (mult * 0.25)\n");
            }
            _ => {
                script.push_str("long_cond = a > b and close > close[1]\n");
                script.push_str("short_cond = a < b and close < close[1]\n");
            }
        }
    }

    // 订单风格：市价 / stop 突破 / limit 挂单 / 止盈止损 exit / cancel / OCA
    let order_mode = rng.range_usize(0, 5);
    match order_mode {
        0 => {
            script.push_str("if long_cond\n    strategy.entry(\"L\", strategy.long)\n");
            script.push_str("if short_cond\n    strategy.entry(\"S\", strategy.short)\n");
        }
        1 => {
            script.push_str("if long_cond\n    strategy.entry(\"L\", strategy.long, stop=high + syminfo.mintick)\nelse\n    strategy.cancel(\"L\")\n");
            script.push_str("if short_cond\n    strategy.entry(\"S\", strategy.short, stop=low - syminfo.mintick)\nelse\n    strategy.cancel(\"S\")\n");
        }
        2 => {
            script.push_str("if long_cond\n    strategy.entry(\"L\", strategy.long, limit=low + (high - low) * 0.35)\n");
            script.push_str("if short_cond\n    strategy.entry(\"S\", strategy.short, limit=high - (high - low) * 0.35)\n");
            script.push_str("if strategy.position_size > 0 and short_cond\n    strategy.close(\"L\")\n");
        }
        3 => {
            script.push_str("if long_cond\n    strategy.entry(\"L\", strategy.long)\n    strategy.exit(\"XL\", \"L\", profit=40, loss=25)\n");
            script.push_str("if short_cond\n    strategy.entry(\"S\", strategy.short)\n    strategy.exit(\"XS\", \"S\", profit=40, loss=25)\n");
        }
        _ => {
            script.push_str("if long_cond\n    strategy.entry(\"L\", strategy.long, stop=high + syminfo.mintick, oca_name=\"G\", oca_type=strategy.oca.cancel)\n");
            script.push_str("if short_cond\n    strategy.entry(\"S\", strategy.short, stop=low - syminfo.mintick, oca_name=\"G\", oca_type=strategy.oca.cancel)\n");
            script.push_str("if not na(trv) and strategy.position_size != 0\n    strategy.exit(\"X\", stop=strategy.position_size > 0 ? close - trv * mult : close + trv * mult, limit=strategy.position_size > 0 ? close + trv * (mult * 1.5) : close - trv * (mult * 1.5))\n");
        }
    }

    // 100 组参数（p1 × p2 × mult = 5 × 5 × 4 = 100）
    let mut param_sets = Vec::with_capacity(100);
    for p1 in [3_i64, 5, 7, 9, 12] {
        for p2 in [6_i64, 10, 14, 18, 22] {
            for mult in [0.5_f64, 1.0, 1.5, 2.0] {
                param_sets.push(vec![
                    ParamBinding { id: "p1".into(), value: ParamValue::Int(p1) },
                    ParamBinding { id: "p2".into(), value: ParamValue::Int(p2) },
                    ParamBinding { id: "mult".into(), value: ParamValue::Float(mult) },
                ]);
            }
        }
    }
    (script, param_sets)
}

fn assert_close_or_exact(label: &str, a: f64, b: f64) {
    if a.is_nan() && b.is_nan() {
        return;
    }
    assert!(
        a.to_bits() == b.to_bits() || (a - b).abs() <= 1e-11,
        "{label} mismatch: flat={a:?} vs upstream={b:?}"
    );
}

fn assert_parity(tag: &str, flat: &BacktestResult, up: &BacktestResult) {
    assert_eq!(flat.closed_trades_count, up.closed_trades_count, "{tag} closed_trades_count");
    assert_eq!(flat.open_trades_count, up.open_trades_count, "{tag} open_trades_count");
    assert_eq!(flat.win_trades, up.win_trades, "{tag} win_trades");
    assert_eq!(flat.loss_trades, up.loss_trades, "{tag} loss_trades");
    assert_eq!(flat.ruin, up.ruin, "{tag} ruin");
    assert_close_or_exact(&format!("{tag} net_profit"), flat.net_profit, up.net_profit);
    assert_close_or_exact(&format!("{tag} open_profit"), flat.open_profit, up.open_profit);
    assert_close_or_exact(&format!("{tag} final_equity"), flat.final_equity, up.final_equity);
    assert_close_or_exact(&format!("{tag} max_drawdown"), flat.max_drawdown, up.max_drawdown);
    assert_close_or_exact(&format!("{tag} gross_profit"), flat.gross_profit, up.gross_profit);
    assert_close_or_exact(&format!("{tag} gross_loss"), flat.gross_loss, up.gross_loss);
    assert_eq!(flat.trades.len(), up.trades.len(), "{tag} trades.len");
    for (ti, (ft, ut)) in flat.trades.iter().zip(up.trades.iter()).enumerate() {
        assert_eq!(ft.entry_id, ut.entry_id, "{tag} trade[{ti}].entry_id");
        assert_eq!(ft.exit_id, ut.exit_id, "{tag} trade[{ti}].exit_id");
        assert_eq!(ft.is_long, ut.is_long, "{tag} trade[{ti}].is_long");
        assert_eq!(ft.entry_bar, ut.entry_bar, "{tag} trade[{ti}].entry_bar");
        assert_eq!(ft.exit_bar, ut.exit_bar, "{tag} trade[{ti}].exit_bar");
        assert_close_or_exact(&format!("{tag} trade[{ti}].quantity"), ft.quantity, ut.quantity);
        assert_close_or_exact(&format!("{tag} trade[{ti}].entry_price"), ft.entry_price, ut.entry_price);
        assert_close_or_exact(&format!("{tag} trade[{ti}].exit_price"), ft.exit_price, ut.exit_price);
        assert_close_or_exact(&format!("{tag} trade[{ti}].commission"), ft.commission, ut.commission);
        assert_close_or_exact(&format!("{tag} trade[{ti}].profit"), ft.profit, ut.profit);
    }
}

#[test]
fn random_1000_strategies_x_100_params_differential_parity() {
    let bars = generate_bars(0xCAFE_BABE_1234_5678, 80);
    let t0 = Instant::now();
    let num_strategies: usize = 1000;
    let workers = thread::available_parallelism().map(|n| n.get()).unwrap_or(2).min(4);

    // 将 1000 条策略切分给多个线程并行执行：每条策略跑 100 组参数（共 100,000 次对照）
    let chunk_size = num_strategies.div_ceil(workers);
    let totals: Vec<(usize, usize)> = thread::scope(|s| {
        let mut handles = Vec::new();
        for w in 0..workers {
            let start = w * chunk_size;
            let end = ((w + 1) * chunk_size).min(num_strategies);
            if start >= end {
                continue;
            }
            let bars_ref = &bars;
            handles.push(s.spawn(move || {
                let mut runs = 0usize;
                let mut trades = 0usize;
                for idx in start..end {
                    let (script, param_sets) = generate_random_strategy(idx);
                    let engine = BacktestEngine::compile(&script)
                        .unwrap_or_else(|e| panic!("strategy {idx} compile failed: {e}\n{script}"));
                    assert!(
                        engine.is_flat_ir(),
                        "strategy {idx} unexpectedly fell back: {:?}\n{script}",
                        engine.fallback_reason()
                    );
                    let flat_results = engine.run_batch_cpu(bars_ref, None, &param_sets, Some(1), true, false);
                    for (p_idx, (flat, params)) in flat_results.iter().zip(&param_sets).enumerate() {
                        assert_eq!(
                            flat.execution_path,
                            ExecutionPath::FlatIrCpu,
                            "strategy {idx} param {p_idx} fell back at runtime\n{script}"
                        );
                        let up = run_upstream_reference(
                            &engine.compiled,
                            bars_ref,
                            None,
                            params,
                            true,
                            false,
                            ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
                        );
                        assert_parity(&format!("strat[{idx}]param[{p_idx}]"), flat, &up);
                        runs += 1;
                        trades += flat.trades.len();
                    }
                }
                (runs, trades)
            }));
        }
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });

    let total_runs: usize = totals.iter().map(|x| x.0).sum();
    let total_trades: usize = totals.iter().map(|x| x.1).sum();
    assert_eq!(total_runs, 100_000, "must verify all 1000 x 100 runs");
    assert!(total_trades > 50_000, "expected substantial trades across random corpus, got {total_trades}");
    eprintln!(
        "random_differential: verified {num_strategies} strategies x 100 params = {total_runs} runs ({total_trades} trades) in {:.2}s",
        t0.elapsed().as_secs_f64()
    );
}
