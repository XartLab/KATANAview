// SPDX-License-Identifier: AGPL-3.0-only
//! V1 全量功能集成测试：
//! 1. 脚本静态内省与 GPU/Flat-IR 加速兼容性诊断
//! 2. 运行时 StrategyOverrides（免改源码，与上游源码字面量逐笔对齐）
//! 3. 预热与测试区间分离（TestWindow）+ 严格无前视泄露断言
//! 4. TradingView 三列绩效报告（All/Long/Short + R1–R8 + Buy&Hold + 月度表 + 未平仓/拒单）
//! 5. VBT Pro 可选引擎级出场覆盖（SL/TP/TSL+tsl_th/TD_stop）与限价穿透（fill_limits_ticks）
//! 6. 1 策略 × N 标的并行批量扫描与取消令牌
//! 7. 抗过拟合三件套（CPCV+PBO、确定性蒙特卡洛、参数高原、成本压力测试）
//! 8. 轻量多曲线组合净值合成（等权/自定义/逆波动率、相关性矩阵、分散度比率）

use std::sync::atomic::AtomicBool;

use katana_pine_engine::{
    BacktestEngine, Bar, CostStressConfig, CpcvConfig, ExecutionPath, ExitOverlayConfig, FallbackReason,
    FullBacktestOptions, GridCellCompact, MonteCarloConfig, MultiSymbolScanOptions,
    ObjectiveMetric, ParamAxis, ParamBinding, ParamValue, PortfolioCombineConfig,
    PortfolioComponentInput, PortfolioWeighting, StrategyOverrides, SymbolSeries, TestWindow,
    analyze_grid_plateau, combine_portfolios, introspect_script, run_cost_stress, run_cpcv,
    run_full_backtest, run_monte_carlo, run_multi_symbol_scan, run_upstream_reference,
};

const DAY_MS: i64 = 86_400_000;
const BASE_TS: i64 = 1_672_531_200_000; // 2023-01-01 00:00:00 UTC

fn make_oscillating_bars(n: usize, seed_phase: f64, drift: f64, amp: f64) -> Vec<Bar> {
    let mut bars = Vec::with_capacity(n);
    let mut prev_close: f64 = 100.0;
    for i in 0..n {
        let t = i as f64;
        let target = (100.0 + drift * t + amp * (t * 0.22 + seed_phase).sin()
            + (amp * 0.35) * (t * 0.07 + seed_phase * 1.7).cos())
            .max(10.0);
        let open = prev_close;
        let close = target;
        let high = open.max(close) + 1.2 + 0.4 * ((i % 5) as f64);
        let low = (open.min(close) - 1.2 - 0.3 * ((i % 4) as f64)).max(1.0);
        bars.push(Bar {
            open_time: BASE_TS + (i as i64) * DAY_MS,
            close_time: BASE_TS + ((i + 1) as i64) * DAY_MS,
            open,
            high,
            low,
            close,
            volume: 1_000.0 + (i as f64) * 5.0,
        });
        prev_close = close;
    }
    bars
}

const EMA_CROSS_PINE: &str = r#"//@version=6
strategy("EMA Cross V1", overlay=true, initial_capital=10000, default_qty_value=1, commission_value=0, slippage=0)
fast_len = input.int(5, "Fast", minval=2, maxval=50)
slow_len = input.int(15, "Slow", minval=5, maxval=100)
f = ta.ema(close, fast_len)
s = ta.ema(close, slow_len)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
plot(f)
plot(s)
"#;

#[test]
fn introspection_reports_gpu_tier_inputs_and_fallback_hints() {
    // 1) 标准 Flat-IR / CUDA 兼容策略
    let ok = introspect_script(EMA_CROSS_PINE);
    assert!(ok.valid, "diagnostics: {:?}", ok.diagnostics);
    assert_eq!(ok.declaration.script_type, "strategy");
    assert_eq!(ok.declaration.title, "EMA Cross V1");
    assert!(ok.declaration.strategy_settings.is_some());
    assert!(ok.acceleration.flat_ir_supported);
    assert!(ok.acceleration.cuda_supported);
    assert_eq!(ok.acceleration.execution_tier, "cuda_or_flat_cpu");
    assert!(ok.acceleration.stripped_visuals >= 2);
    assert_eq!(ok.inputs.len(), 2);
    assert!(ok.inputs.iter().all(|i| i.sweepable));

    // 2) 含用户自定义函数 -> 自动识别为 CPU 回落并给出可操作提示
    let udf_src = r#"//@version=6
strategy("UDF Strat")
len = input.int(10, "Len")
my_ma(x, n) => ta.ema(x, n)
m = my_ma(close, len)
if close > m
    strategy.entry("L", strategy.long)
"#;
    let udf = introspect_script(udf_src);
    assert!(udf.valid);
    assert!(!udf.acceleration.flat_ir_supported);
    assert!(!udf.acceleration.cuda_supported);
    assert_eq!(
        udf.acceleration.fallback_reason,
        Some(FallbackReason::HasUserFunctions)
    );
    assert!(udf.acceleration.optimization_hint.is_some());

    // 3) 非策略脚本 indicator()
    let ind = introspect_script("//@version=6\nindicator(\"Ind\")\nplot(close)\n");
    assert!(ind.valid);
    assert_eq!(ind.declaration.script_type, "indicator");
    assert_eq!(
        ind.acceleration.fallback_reason,
        Some(FallbackReason::NotStrategy)
    );

    // 4) 语法错误脚本
    let broken = introspect_script("//@version=6\nstrategy(\"Bad\")\nif (close >\n");
    assert!(!broken.valid);
    assert!(!broken.diagnostics.is_empty());
}

#[test]
fn runtime_strategy_overrides_match_literal_upstream_source_bit_for_bit() {
    let bars = make_oscillating_bars(240, 0.3, 0.08, 12.0);
    let base_engine = BacktestEngine::compile(EMA_CROSS_PINE).expect("compile base");
    let overrides = StrategyOverrides {
        initial_capital: Some(25_000.0),
        quantity_type: Some("percent_of_equity".to_owned()),
        quantity_value: Some(50.0),
        commission_type: Some("percent".to_owned()),
        commission_value: Some(0.15),
        slippage: Some(2),
        pyramiding: Some(2),
        process_orders_on_close: Some(true),
        margin_long: Some(100.0),
        margin_short: Some(100.0),
        backtest_fill_limits_assumption: Some(0),
    };
    let overridden = base_engine.with_overrides(&overrides).expect("apply overrides");

    let literal_src = r#"//@version=6
strategy("EMA Cross V1", overlay=true, initial_capital=25000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, commission_type=strategy.commission.percent, commission_value=0.15, slippage=2, pyramiding=2, process_orders_on_close=true, margin_long=100, margin_short=100)
fast_len = input.int(5, "Fast", minval=2, maxval=50)
slow_len = input.int(15, "Slow", minval=5, maxval=100)
f = ta.ema(close, fast_len)
s = ta.ema(close, slow_len)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
if ta.crossunder(f, s)
    strategy.entry("S", strategy.short)
"#;
    let literal_engine = BacktestEngine::compile(literal_src).expect("compile literal");

    let r_override = overridden.run_single(&bars, Some(0.01), &[], true, true);
    let r_literal = run_upstream_reference(&literal_engine.compiled, &bars, Some(0.01), &[], true, true, ExecutionPath::FlatIrCpu);

    assert!(r_override.trades.len() >= 4, "expected active trades");
    assert_eq!(r_override.trades.len(), r_literal.trades.len());
    assert!((r_override.net_profit - r_literal.net_profit).abs() < 1e-6);
    assert!((r_override.final_equity - r_literal.final_equity).abs() < 1e-6);
    for (a, b) in r_override.trades.iter().zip(r_literal.trades.iter()) {
        assert_eq!(a.is_long, b.is_long);
        assert_eq!(a.entry_bar, b.entry_bar);
        assert_eq!(a.exit_bar, b.exit_bar);
        assert!((a.entry_price - b.entry_price).abs() < 1e-8);
        assert!((a.exit_price - b.exit_price).abs() < 1e-8);
        assert!((a.quantity - b.quantity).abs() < 1e-8);
        assert!((a.commission - b.commission).abs() < 1e-8);
        assert!((a.profit - b.profit).abs() < 1e-6);
    }
}

#[test]
fn test_window_separates_warmup_and_enforces_strict_no_lookahead() {
    let bars = make_oscillating_bars(260, 0.7, 0.05, 14.0);
    let engine = BacktestEngine::compile(EMA_CROSS_PINE).expect("compile");

    let opts = FullBacktestOptions {
        window: Some(TestWindow {
            start_bar: Some(60),
            end_bar: Some(180),
            start_time: None,
            end_time: None,
        }),
        ..FullBacktestOptions::default()
    };
    let rep_a = run_full_backtest(&engine, &bars, Some(0.01), &[], &opts).expect("window run A");
    assert_eq!(rep_a.window.warmup_bars, 60);
    assert_eq!(rep_a.window.active_start, 60);
    assert_eq!(rep_a.window.active_end, 180);
    assert_eq!(rep_a.window.active_bars, 120);
    assert_eq!(rep_a.equity_curve.len(), 120);
    assert!(!rep_a.trades.is_empty());
    assert!(rep_a.trades.iter().all(|t| t.entry_bar >= 60 && t.exit_bar < 180));

    // 暴力篡改 active_end 之后的未来 K 线，验证结果 100% 不变（零前视泄露）
    let mut mutated = bars.clone();
    for b in &mut mutated[180..] {
        b.open *= 10.0;
        b.high *= 12.0;
        b.low *= 8.0;
        b.close *= 11.0;
    }
    let rep_b = run_full_backtest(&engine, &mutated, Some(0.01), &[], &opts).expect("window run B");
    assert_eq!(rep_a.trades, rep_b.trades);
    assert_eq!(rep_a.equity_curve, rep_b.equity_curve);
    assert_eq!(rep_a.risk, rep_b.risk);

    // 时间戳形式窗口与按索引窗口应解析出相同边界与结果
    let opts_ts = FullBacktestOptions {
        window: Some(TestWindow {
            start_bar: None,
            end_bar: None,
            start_time: Some(bars[60].open_time),
            end_time: Some(bars[179].open_time),
        }),
        ..FullBacktestOptions::default()
    };
    let rep_ts = run_full_backtest(&engine, &bars, Some(0.01), &[], &opts_ts).expect("window ts");
    assert_eq!(rep_ts.window, rep_a.window);
    assert_eq!(rep_ts.risk.net_profit, rep_a.risk.net_profit);
}

#[test]
fn full_report_all_long_short_risk_benchmark_monthly_and_rejected() {
    let bars = make_oscillating_bars(420, 0.2, 0.12, 15.0);
    let engine = BacktestEngine::compile(EMA_CROSS_PINE).expect("compile");
    let opts = FullBacktestOptions {
        overrides: StrategyOverrides {
            initial_capital: Some(100_000.0),
            quantity_type: Some("percent_of_equity".to_owned()),
            quantity_value: Some(25.0),
            commission_type: Some("percent".to_owned()),
            commission_value: Some(0.05),
            ..StrategyOverrides::default()
        },
        ..FullBacktestOptions::default()
    };
    let rep = run_full_backtest(&engine, &bars, Some(0.01), &[], &opts).expect("full report");

    // All == Long + Short 一致性
    assert!(rep.long.total_trades > 0 && rep.short.total_trades > 0);
    assert_eq!(
        rep.all.total_trades,
        rep.long.total_trades + rep.short.total_trades
    );
    assert!((rep.all.net_profit - (rep.long.net_profit + rep.short.net_profit)).abs() < 1e-6);
    assert!(
        (rep.all.total_commission - (rep.long.total_commission + rep.short.total_commission)).abs()
            < 1e-6
    );
    assert!(rep.all.win_rate.is_some());
    assert!(rep.all.profit_factor.is_some());
    assert!(rep.all.avg_bars_in_trades.is_some());
    assert!(rep.risk.sharpe.is_some());
    assert!(rep.risk.sortino.is_some());
    assert!(rep.risk.sqn.is_some());
    assert_eq!(rep.equity_curve.len(), bars.len());
    assert_eq!(rep.drawdown_curve.len(), bars.len());
    assert_eq!(rep.timestamps.len(), bars.len());

    // Buy & Hold 基准校验（R7）
    let expected_bh = (bars.last().unwrap().close - bars[0].open) / bars[0].open;
    assert!((rep.buy_and_hold.total_return - expected_bh).abs() < 1e-6);
    assert_eq!(rep.buy_and_hold.equity_curve.len(), bars.len());

    // 420 天跨 2023 & 2024 两年，月度收益表应包含两年数据
    assert!(rep.monthly_returns.years.contains(&2023));
    assert!(rep.monthly_returns.years.contains(&2024));
    assert_eq!(rep.monthly_returns.years.len(), rep.monthly_returns.rows.len());
    assert!(rep.monthly_returns.rows[0].annual_percent.is_some());

    // 保证金不足拒单记录验证
    let huge_order_opts = FullBacktestOptions {
        overrides: StrategyOverrides {
            initial_capital: Some(1_000.0),
            quantity_type: Some("fixed".to_owned()),
            quantity_value: Some(1_000.0), // 需要 ~100,000 保证金，远超 1,000
            margin_long: Some(100.0),
            margin_short: Some(100.0),
            ..StrategyOverrides::default()
        },
        ..FullBacktestOptions::default()
    };
    let rep_rej =
        run_full_backtest(&engine, &bars[..80], Some(0.01), &[], &huge_order_opts).expect("rej");
    assert!(
        !rep_rej.rejected_entries.is_empty(),
        "expected margin rejection records"
    );
}

#[test]
fn exit_overlays_sl_tp_tsl_th_td_stop_and_fill_limits_ticks() {
    // 构造精确价格路径：bar 0 下单 -> bar 1 开盘 100 成交做多，之后按测试场景走价
    let buy_once_src = r#"//@version=6
strategy("BuyOnce", initial_capital=10000, default_qty_value=1, commission_value=0, slippage=0)
if bar_index == 0
    strategy.entry("L", strategy.long)
"#;
    let engine = BacktestEngine::compile(buy_once_src).expect("compile buy once");

    let mk_bars = |rows: &[(f64, f64, f64, f64)]| -> Vec<Bar> {
        rows.iter()
            .enumerate()
            .map(|(i, &(o, h, l, c))| Bar {
                open_time: BASE_TS + (i as i64) * DAY_MS,
                close_time: BASE_TS + ((i + 1) as i64) * DAY_MS,
                open: o,
                high: h,
                low: l,
                close: c,
                volume: 100.0,
            })
            .collect()
    };

    // A) 固定止损 5%（入场 100 -> 止损价 95，bar 2 下探 92 触发）
    let sl_bars = mk_bars(&[
        (100.0, 101.0, 99.0, 100.0),
        (100.0, 101.0, 99.0, 100.0),
        (99.0, 100.0, 92.0, 94.0),
        (94.0, 96.0, 93.0, 95.0),
    ]);
    let rep_sl = run_full_backtest(
        &engine,
        &sl_bars,
        Some(0.01),
        &[],
        &FullBacktestOptions {
            exit_overlay: ExitOverlayConfig {
                sl_stop_pct: Some(5.0),
                ..ExitOverlayConfig::default()
            },
            ..FullBacktestOptions::default()
        },
    )
    .expect("sl run");
    assert_eq!(rep_sl.trades.len(), 1);
    assert_eq!(rep_sl.trades[0].exit_id, "Overlay SL");
    assert_eq!(rep_sl.trades[0].exit_bar, 2);
    assert!((rep_sl.trades[0].exit_price - 95.0).abs() < 1e-6);

    // B) 固定止盈 8%（入场 100 -> 止盈价 108，bar 2 上冲 110 触发）
    let tp_bars = mk_bars(&[
        (100.0, 101.0, 99.0, 100.0),
        (100.0, 102.0, 99.0, 101.0),
        (102.0, 110.0, 101.0, 109.0),
        (109.0, 110.0, 108.0, 109.0),
    ]);
    let rep_tp = run_full_backtest(
        &engine,
        &tp_bars,
        Some(0.01),
        &[],
        &FullBacktestOptions {
            exit_overlay: ExitOverlayConfig {
                tp_stop_pct: Some(8.0),
                ..ExitOverlayConfig::default()
            },
            ..FullBacktestOptions::default()
        },
    )
    .expect("tp run");
    assert_eq!(rep_tp.trades.len(), 1);
    assert_eq!(rep_tp.trades[0].exit_id, "Overlay TP");
    assert!((rep_tp.trades[0].exit_price - 108.0).abs() < 1e-6);

    // C) 移动止损 + 激活阈值 tsl_th：tsl_stop_pct=3%, tsl_activation_pct=10%
    // bar 1 入场 100；bar 2 涨至 105 回落 100（未达 110 激活门槛 -> 不触发）；
    // bar 3 涨至 115（激活，峰值 115）；bar 4 跌至 110（跌破 115 * 0.97 = 111.55 -> 触发）
    let tsl_bars = mk_bars(&[
        (100.0, 101.0, 99.0, 100.0),
        (100.0, 101.0, 99.5, 100.0),
        (101.0, 105.0, 100.0, 104.0),
        (105.0, 115.0, 104.0, 114.0),
        (114.0, 114.5, 110.0, 111.0),
        (111.0, 112.0, 110.0, 111.0),
    ]);
    let rep_tsl = run_full_backtest(
        &engine,
        &tsl_bars,
        Some(0.01),
        &[],
        &FullBacktestOptions {
            exit_overlay: ExitOverlayConfig {
                tsl_stop_pct: Some(3.0),
                tsl_activation_pct: Some(10.0),
                ..ExitOverlayConfig::default()
            },
            ..FullBacktestOptions::default()
        },
    )
    .expect("tsl run");
    assert_eq!(rep_tsl.trades.len(), 1);
    assert_eq!(rep_tsl.trades[0].exit_id, "Overlay TSL");
    assert_eq!(rep_tsl.trades[0].exit_bar, 4);
    assert!((rep_tsl.trades[0].exit_price - 115.0 * 0.97).abs() < 1e-6);

    // D) 时间止损 td_stop_bars = 3（bar 1 入场 -> bar 4 收盘强平）
    let flat_bars = mk_bars(&[
        (100.0, 101.0, 99.0, 100.0),
        (100.0, 101.0, 99.0, 100.5),
        (100.5, 101.0, 99.5, 100.2),
        (100.2, 101.0, 99.5, 100.4),
        (100.4, 101.0, 99.5, 100.8),
        (100.8, 101.0, 99.5, 101.0),
    ]);
    let rep_td = run_full_backtest(
        &engine,
        &flat_bars,
        Some(0.01),
        &[],
        &FullBacktestOptions {
            exit_overlay: ExitOverlayConfig {
                td_stop_bars: Some(3),
                ..ExitOverlayConfig::default()
            },
            ..FullBacktestOptions::default()
        },
    )
    .expect("td run");
    assert_eq!(rep_td.trades.len(), 1);
    assert_eq!(rep_td.trades[0].exit_id, "Overlay TimeStop");
    assert_eq!(rep_td.trades[0].exit_bar, 4);
    assert!((rep_td.trades[0].exit_price - 100.8).abs() < 1e-6);

    // E) 限价穿透 backtest_fill_limits_assumption：买限价 98.0，bar 1 最低恰好触及 98.0
    // ticks=0 时成交；ticks=2 (tick=0.1, 需 <= 97.8) 时不成交！
    let limit_src = r#"//@version=6
strategy("LimitTouch", initial_capital=10000, default_qty_value=1, commission_value=0, slippage=0)
if bar_index == 0
    strategy.entry("Lim", strategy.long, limit=98.0)
if bar_index == 2
    strategy.close_all()
"#;
    let lim_engine = BacktestEngine::compile(limit_src).expect("compile limit");
    let lim_bars = mk_bars(&[
        (100.0, 101.0, 99.0, 100.0),
        (99.5, 100.0, 98.0, 99.0),
        (99.0, 101.0, 98.5, 100.5),
        (100.5, 101.0, 100.0, 100.5),
    ]);
    let rep_t0 = run_full_backtest(
        &lim_engine,
        &lim_bars,
        Some(0.1),
        &[],
        &FullBacktestOptions::default(),
    )
    .expect("lim t0");
    assert_eq!(rep_t0.trades.len(), 1);

    let rep_t2 = run_full_backtest(
        &lim_engine,
        &lim_bars,
        Some(0.1),
        &[],
        &FullBacktestOptions {
            overrides: StrategyOverrides {
                backtest_fill_limits_assumption: Some(2),
                ..StrategyOverrides::default()
            },
            ..FullBacktestOptions::default()
        },
    )
    .expect("lim t2");
    assert_eq!(rep_t2.trades.len(), 0);
    assert_eq!(rep_t2.open_trades.len(), 0);
}

#[test]
fn multi_symbol_parallel_scan_aggregates_and_respects_cancel() {
    let engine = BacktestEngine::compile(EMA_CROSS_PINE).expect("compile");
    let symbols = vec![
        SymbolSeries {
            symbol: "SYM_UP".to_owned(),
            bars: make_oscillating_bars(200, 0.1, 0.25, 10.0),
            mintick: Some(0.01),
        },
        SymbolSeries {
            symbol: "SYM_DOWN".to_owned(),
            bars: make_oscillating_bars(200, 1.2, -0.15, 10.0),
            mintick: Some(0.01),
        },
        SymbolSeries {
            symbol: "SYM_CHOP".to_owned(),
            bars: make_oscillating_bars(200, 2.3, 0.0, 18.0),
            mintick: Some(0.01),
        },
        SymbolSeries {
            symbol: "SYM_SLOW".to_owned(),
            bars: make_oscillating_bars(200, 0.6, 0.08, 6.0),
            mintick: Some(0.01),
        },
    ];
    let cancel = AtomicBool::new(false);
    let rep = run_multi_symbol_scan(
        &engine,
        &symbols,
        &[],
        &MultiSymbolScanOptions::default(),
        &cancel,
    )
    .expect("multi-symbol scan");
    assert!(!rep.cancelled);
    assert_eq!(rep.total_symbols, 4);
    assert_eq!(rep.completed_symbols, 4);
    assert_eq!(rep.entries.len(), 4);
    assert_eq!(
        rep.entries.iter().map(|e| e.symbol.as_str()).collect::<Vec<_>>(),
        vec!["SYM_UP", "SYM_DOWN", "SYM_CHOP", "SYM_SLOW"]
    );
    assert!(rep.best_symbol.is_some());
    assert!(rep.worst_symbol.is_some());
    assert!(rep.return_quantiles.p5 <= rep.return_quantiles.p50);
    assert!(rep.return_quantiles.p50 <= rep.return_quantiles.p95);

    // 预取消令牌应短路返回 cancelled = true
    let pre_cancel = AtomicBool::new(true);
    let cancelled_rep = run_multi_symbol_scan(
        &engine,
        &symbols,
        &[],
        &MultiSymbolScanOptions::default(),
        &pre_cancel,
    )
    .expect("cancelled scan");
    assert!(cancelled_rep.cancelled);
}

#[test]
fn anti_overfitting_triad_cpcv_monte_carlo_plateau_and_cost_stress() {
    let bars = make_oscillating_bars(360, 0.4, 0.06, 15.0);
    let engine = BacktestEngine::compile(EMA_CROSS_PINE).expect("compile");

    // 1) CPCV C(6,2)=15 + PBO + purge/embargo
    let axes = vec![
        ParamAxis {
            id: "in_0".to_owned(),
            values: vec![ParamValue::Int(4), ParamValue::Int(6), ParamValue::Int(8)],
        },
        ParamAxis {
            id: "in_1".to_owned(),
            values: vec![ParamValue::Int(14), ParamValue::Int(20)],
        },
    ];
    let cpcv_cfg = CpcvConfig {
        n_groups: 6,
        k_test: 2,
        purge_bars: 5,
        embargo_bars: 3,
        objective: ObjectiveMetric::NetProfit,
        min_trades: 0,
        max_combinations: 64,
    };
    let cancel = AtomicBool::new(false);
    let cpcv = run_cpcv(&engine, &bars, Some(0.01), &axes, &cpcv_cfg, &cancel).expect("cpcv");
    assert!(!cpcv.cancelled);
    assert_eq!(cpcv.total_splits, 15);
    assert_eq!(cpcv.splits.len(), 15);
    assert_eq!(cpcv.total_combinations, 6);
    assert!((0.0..=1.0).contains(&cpcv.pbo));
    for sp in &cpcv.splits {
        assert_eq!(sp.test_groups.len(), 2);
        assert_eq!(sp.train_groups.len(), 4);
        assert!(sp.test_groups.iter().all(|g| !sp.train_groups.contains(g)));
        assert!(sp.logit.is_finite());
        assert!(sp.relative_oos_rank > 0.0 && sp.relative_oos_rank < 1.0);
    }

    // 2) Monte Carlo 确定性可复现 + 分位数单调性
    let base_rep = run_full_backtest(
        &engine,
        &bars,
        Some(0.01),
        &[],
        &FullBacktestOptions::default(),
    )
    .expect("base rep");
    assert!(base_rep.trades.len() >= 6);
    let mc_cfg = MonteCarloConfig {
        n_simulations: 500,
        seed: 20270102,
        ruin_equity_fraction: 0.5,
    };
    let mc1 = run_monte_carlo(&base_rep.trades, base_rep.risk.initial_capital, &mc_cfg).expect("mc1");
    let mc2 = run_monte_carlo(&base_rep.trades, base_rep.risk.initial_capital, &mc_cfg).expect("mc2");
    assert_eq!(mc1, mc2, "SplitMix64 Monte Carlo must be deterministic");
    assert!(mc1.bootstrap_return_percent.p5 <= mc1.bootstrap_return_percent.p25);
    assert!(mc1.bootstrap_return_percent.p25 <= mc1.bootstrap_return_percent.p50);
    assert!(mc1.bootstrap_return_percent.p50 <= mc1.bootstrap_return_percent.p75);
    assert!(mc1.bootstrap_return_percent.p75 <= mc1.bootstrap_return_percent.p95);
    assert!((0.0..=1.0).contains(&mc1.prob_profit));
    assert!((0.0..=1.0).contains(&mc1.prob_dd_exceeds_observed));
    assert!((0.0..=1.0).contains(&mc1.prob_ruin));

    // 3) 参数高原分析：平滑高原 vs 孤岛尖峰
    // 5×5 网格：
    // - (1, 1) 周围全为 ~90..100（稳定高原）
    // - (3, 3) 中心为 100，邻域全为 -20（孤岛尖峰）
    let mut cells = Vec::with_capacity(25);
    for r in 0..5usize {
        for c in 0..5usize {
            let idx = r * 5 + c;
            let score = if r <= 2 && c <= 2 {
                if r == 1 && c == 1 { 100.0 } else { 92.0 }
            } else if r == 3 && c == 3 {
                100.0
            } else {
                -20.0
            };
            cells.push(GridCellCompact {
                combo_index: idx,
                net_profit: score,
                return_percent: score / 100.0,
                closed_trades_count: 10,
                max_drawdown_percent: 2.0,
                closed_trade_drawdown: -10.0,
                score,
                qualified: true,
            });
        }
    }
    let plateaus = analyze_grid_plateau(&[5, 5], &cells, &[1 * 5 + 1, 3 * 5 + 3], 0.7);
    assert_eq!(plateaus.len(), 2);
    assert!(
        plateaus[0].plateau_score > 0.85,
        "smooth plateau should score high: {:?}",
        plateaus[0]
    );
    assert!(
        plateaus[1].plateau_score < 0.25,
        "isolated spike should score low: {:?}",
        plateaus[1]
    );

    // 4) 成本/滑点压力测试：交易成本升高时净利单调不增
    let stress = run_cost_stress(
        &engine,
        &bars,
        Some(0.01),
        &[ParamBinding {
            id: "in_0".to_owned(),
            value: ParamValue::Int(5),
        }],
        &CostStressConfig {
            base_overrides: StrategyOverrides {
                commission_type: Some("percent".to_owned()),
                commission_value: Some(0.1),
                slippage: Some(1),
                ..StrategyOverrides::default()
            },
            cost_multipliers: vec![0.0, 1.0, 2.0, 4.0],
            extra_slippage_ticks: vec![0],
            ..CostStressConfig::default()
        },
    )
    .expect("cost stress");
    assert_eq!(stress.points.len(), 4);
    assert!(stress.points[0].net_profit >= stress.points[1].net_profit - 1e-6);
    assert!(stress.points[1].net_profit >= stress.points[2].net_profit - 1e-6);
    assert!(stress.points[2].net_profit >= stress.points[3].net_profit - 1e-6);
}

#[test]
fn portfolio_combiner_weighting_correlation_and_diversification() {
    let n = 120usize;
    let mut ts = Vec::with_capacity(n);
    let mut eq_a = Vec::with_capacity(n);
    let mut eq_b = Vec::with_capacity(n);
    let mut a = 10_000.0;
    let mut b = 10_000.0;
    for i in 0..n {
        ts.push(BASE_TS + (i as i64) * DAY_MS);
        // 构造显著负相关的两条正漂移净值曲线，且 B 波动率约为 A 的 2 倍
        let shock = if i % 2 == 0 { 0.015 } else { -0.012 };
        a *= 1.0 + 0.002 + shock;
        b *= 1.0 + 0.003 - 2.0 * shock;
        eq_a.push(a);
        eq_b.push(b);
    }

    let components = vec![
        PortfolioComponentInput {
            id: "STRAT_A".to_owned(),
            timestamps: ts.clone(),
            equity: eq_a,
            initial_capital: 10_000.0,
            weight: Some(0.7),
        },
        PortfolioComponentInput {
            id: "STRAT_B".to_owned(),
            timestamps: ts,
            equity: eq_b,
            initial_capital: 10_000.0,
            weight: Some(0.3),
        },
    ];

    // EqualWeight
    let eq_rep = combine_portfolios(
        &components,
        &PortfolioCombineConfig {
            weighting: PortfolioWeighting::EqualWeight,
            initial_capital: 100_000.0,
            ..PortfolioCombineConfig::default()
        },
    )
    .expect("equal weight");
    assert_eq!(eq_rep.components.len(), 2);
    assert!((eq_rep.components[0].weight - 0.5).abs() < 1e-9);
    assert!((eq_rep.components[1].weight - 0.5).abs() < 1e-9);
    assert!((eq_rep.correlation_matrix[0][0].unwrap() - 1.0).abs() < 1e-9);
    let corr_ab = eq_rep.correlation_matrix[0][1].unwrap();
    assert!(corr_ab < -0.5, "expected negative correlation, got {corr_ab}");
    assert!((corr_ab - eq_rep.correlation_matrix[1][0].unwrap()).abs() < 1e-9);
    assert!(
        eq_rep.diversification_ratio.unwrap() > 1.2,
        "negative correlation must lift diversification ratio > 1.2, got {:?}",
        eq_rep.diversification_ratio
    );
    let avg_dd =
        0.5 * (eq_rep.components[0].max_drawdown_percent + eq_rep.components[1].max_drawdown_percent);
    assert!(
        eq_rep.max_drawdown_percent < avg_dd,
        "combined max DD ({}) should beat average component DD ({avg_dd})",
        eq_rep.max_drawdown_percent
    );

    // CustomWeights
    let custom_rep = combine_portfolios(
        &components,
        &PortfolioCombineConfig {
            weighting: PortfolioWeighting::CustomWeights,
            initial_capital: 100_000.0,
            ..PortfolioCombineConfig::default()
        },
    )
    .expect("custom weight");
    assert!((custom_rep.components[0].weight - 0.7).abs() < 1e-9);
    assert!((custom_rep.components[1].weight - 0.3).abs() < 1e-9);

    // InverseVolatility（A 波动率更低，故 A 权重应显著高于 B）
    let iv_rep = combine_portfolios(
        &components,
        &PortfolioCombineConfig {
            weighting: PortfolioWeighting::InverseVolatility,
            initial_capital: 100_000.0,
            ..PortfolioCombineConfig::default()
        },
    )
    .expect("inv vol");
    assert!(
        iv_rep.components[0].weight > iv_rep.components[1].weight,
        "lower-vol STRAT_A must get larger InverseVolatility weight: {:?}",
        iv_rep.components
    );
    assert!((iv_rep.components[0].weight + iv_rep.components[1].weight - 1.0).abs() < 1e-9);
}
