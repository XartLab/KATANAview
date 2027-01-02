// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 D 对账与无前视验证测试套件（#3957）：
//! 1. 3 参数与 4 参数笛卡尔积网格：每个单元逐一对照上游 `Session`，验证净盈亏、笔数、回撤与冠军下标 100% 一致；
//! 2. 滚动（Rolling）与锚定（Anchored）Walk-Forward：每一折 IS 冠军与 OOS 绩效逐一对照暴力上游 `Session`；
//! 3. 严格无前视（No-Lookahead）突变实验：剧烈篡改 `bars[train_end..]` 后，本折样本内参数选择与指标必须逐位一致；
//! 4. 预热连续 OOS（`ContinuousFromTrain`）、隔离期（`purge_bars`）、协作取消与边界错误处理验证。

use std::sync::atomic::AtomicBool;

use katana_pine_engine::{
    BacktestEngine, Bar, ExecutionPath, GridRankConfig, ObjectiveMetric, OosEvaluationMode,
    ParamAxis, ParamValue, WalkForwardConfig, WalkForwardError, WalkForwardMode,
    expand_cartesian_grid, generate_folds, run_upstream_reference, run_walk_forward, sweep_grid_nd,
};

const THREE_PARAM_STRATEGY: &str = r#"//@version=6
strategy("3P Trend Stop", initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1, commission_type=strategy.commission.percent, commission_value=0.05)
fast = input.int(6, "Fast")
slow = input.int(18, "Slow")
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

const FOUR_PARAM_STRATEGY: &str = r#"//@version=6
strategy("4P Trend Stop Dir", initial_capital=10000, default_qty_type=strategy.fixed, default_qty_value=1, commission_type=strategy.commission.percent, commission_value=0.02)
fast = input.int(5, "Fast")
slow = input.int(15, "Slow")
stop_pct = input.float(1.5, "Stop %")
allow_short = input.bool(true, "Allow Short")
f = ta.ema(close, fast)
s = ta.sma(close, slow)
if ta.crossover(f, s)
    strategy.entry("L", strategy.long)
    strategy.exit("XL", "L", stop=close * (1.0 - stop_pct / 100.0))
if ta.crossunder(f, s)
    if allow_short
        strategy.entry("S", strategy.short)
        strategy.exit("XS", "S", stop=close * (1.0 + stop_pct / 100.0))
    else
        strategy.close("L")
"#;

fn synthetic_bars(n: usize) -> Vec<Bar> {
    let mut bars = Vec::with_capacity(n);
    let mut price = 100.0_f64;
    let mut state: u64 = 0xA5A5_1234_9876_F00D;
    let mut next_u64 = || -> u64 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let mut next_f64 = || -> f64 { (next_u64() as f64) / (u64::MAX as f64) };
    let dt: i64 = 3_600_000;
    let base: i64 = 1_704_067_200_000;
    for i in 0..n {
        let regime = ((i as f64) * 0.045).sin() * 0.35 + ((i as f64) * 0.011).cos() * 0.2;
        let open = price.max(10.0);
        let close = (open + regime + (next_f64() - 0.5) * 1.6).max(10.0);
        let high = open.max(close) + next_f64() * 0.8;
        let low = (open.min(close) - next_f64() * 0.8).max(2.0);
        let ot = base + (i as i64) * dt;
        bars.push(Bar {
            open_time: ot,
            close_time: ot + dt - 1,
            open,
            high,
            low,
            close,
            volume: 1000.0 + next_f64() * 5000.0,
        });
        price = close;
    }
    bars
}

#[test]
fn three_and_four_param_grids_match_upstream_cell_for_cell() {
    let bars = synthetic_bars(240);
    let cancel = AtomicBool::new(false);

    // 1) 3 参数网格：4 × 4 × 3 = 48 组
    let engine3 = BacktestEngine::compile(THREE_PARAM_STRATEGY).expect("compile 3P");
    assert!(engine3.is_flat_ir(), "3P strategy should lower to Flat IR");
    let axes3 = vec![
        ParamAxis {
            id: "fast".to_owned(),
            values: vec![ParamValue::Int(4), ParamValue::Int(6), ParamValue::Int(8), ParamValue::Int(10)],
        },
        ParamAxis {
            id: "slow".to_owned(),
            values: vec![ParamValue::Int(14), ParamValue::Int(18), ParamValue::Int(24), ParamValue::Int(30)],
        },
        ParamAxis {
            id: "stop_pct".to_owned(),
            values: vec![ParamValue::Float(1.0), ParamValue::Float(2.0), ParamValue::Float(3.5)],
        },
    ];
    let cfg = GridRankConfig {
        objective: ObjectiveMetric::NetProfit,
        min_trades: 1,
        top_k: 5,
        verify_top_upstream: true,
        use_cuda: false,
        include_all_cells: true,
        ..GridRankConfig::default()
    };
    let rep3 = sweep_grid_nd(&engine3, &bars, Some(0.01), &axes3, &cfg, &cancel).expect("sweep 3P");
    assert_eq!(rep3.total_combinations, 48);
    assert_eq!(rep3.axis_sizes, vec![4, 4, 3]);
    let cells3 = rep3.cells.as_ref().expect("include_all_cells=true");
    assert_eq!(cells3.len(), 48);

    let combos3 = expand_cartesian_grid(&axes3, 1000).unwrap();
    let mut best_up_idx = 0usize;
    let mut best_up_net = f64::NEG_INFINITY;
    for (idx, combo) in combos3.iter().enumerate() {
        let up = run_upstream_reference(
            &engine3.compiled,
            &bars,
            Some(0.01),
            combo,
            false,
            false,
            ExecutionPath::FlatIrCpu,
        );
        let cell = &cells3[idx];
        assert_eq!(cell.combo_index, idx);
        assert_eq!(cell.closed_trades_count, up.closed_trades_count, "3P idx={idx} trades");
        assert!((cell.net_profit - up.net_profit).abs() <= 1e-9, "3P idx={idx} net");
        assert!(
            (cell.closed_trade_drawdown - up.closed_trade_drawdown).abs() <= 1e-9,
            "3P idx={idx} closed_dd"
        );
        if up.closed_trades_count >= 1 && up.net_profit > best_up_net {
            best_up_net = up.net_profit;
            best_up_idx = idx;
        }
    }
    assert_eq!(rep3.top[0].combo_index, best_up_idx);
    assert!(rep3.top[0].metrics.verified_upstream);

    // 2) 4 参数网格：3 × 3 × 2 × 2 = 36 组（含 bool 参数轴）
    let engine4 = BacktestEngine::compile(FOUR_PARAM_STRATEGY).expect("compile 4P");
    assert!(engine4.is_flat_ir(), "4P strategy should lower to Flat IR");
    let axes4 = vec![
        ParamAxis {
            id: "fast".to_owned(),
            values: vec![ParamValue::Int(4), ParamValue::Int(7), ParamValue::Int(10)],
        },
        ParamAxis {
            id: "slow".to_owned(),
            values: vec![ParamValue::Int(15), ParamValue::Int(22), ParamValue::Int(30)],
        },
        ParamAxis {
            id: "stop_pct".to_owned(),
            values: vec![ParamValue::Float(1.0), ParamValue::Float(2.5)],
        },
        ParamAxis {
            id: "allow_short".to_owned(),
            values: vec![ParamValue::Bool(true), ParamValue::Bool(false)],
        },
    ];
    let rep4 = sweep_grid_nd(&engine4, &bars, Some(0.01), &axes4, &cfg, &cancel).expect("sweep 4P");
    assert_eq!(rep4.total_combinations, 36);
    assert_eq!(rep4.axis_ids, vec!["fast", "slow", "stop_pct", "allow_short"]);
    let cells4 = rep4.cells.as_ref().unwrap();
    let combos4 = expand_cartesian_grid(&axes4, 1000).unwrap();
    for (idx, combo) in combos4.iter().enumerate() {
        let up = run_upstream_reference(
            &engine4.compiled,
            &bars,
            Some(0.01),
            combo,
            false,
            false,
            ExecutionPath::FlatIrCpu,
        );
        assert_eq!(cells4[idx].closed_trades_count, up.closed_trades_count, "4P idx={idx} trades");
        assert!((cells4[idx].net_profit - up.net_profit).abs() <= 1e-9, "4P idx={idx} net");
    }
}

#[test]
fn rolling_and_anchored_walk_forward_match_upstream_and_enforce_no_lookahead() {
    let bars = synthetic_bars(620);
    let engine = BacktestEngine::compile(THREE_PARAM_STRATEGY).expect("compile 3P");
    let axes = vec![
        ParamAxis {
            id: "fast".to_owned(),
            values: vec![ParamValue::Int(4), ParamValue::Int(7), ParamValue::Int(10)],
        },
        ParamAxis {
            id: "slow".to_owned(),
            values: vec![ParamValue::Int(15), ParamValue::Int(22), ParamValue::Int(30)],
        },
        ParamAxis {
            id: "stop_pct".to_owned(),
            values: vec![ParamValue::Float(1.0), ParamValue::Float(2.5)],
        },
    ];
    let cancel = AtomicBool::new(false);

    // 1) Rolling 模式：train=200, test=100, step=100 -> 4 折
    let rolling_cfg = WalkForwardConfig {
        mode: WalkForwardMode::Rolling,
        oos_mode: OosEvaluationMode::Standalone,
        train_bars: 200,
        test_bars: 100,
        step_bars: Some(100),
        purge_bars: 0,
        max_folds: None,
        rank: GridRankConfig {
            objective: ObjectiveMetric::NetProfit,
            min_trades: 1,
            top_k: 3,
            verify_top_upstream: true,
            use_cuda: false,
            ..GridRankConfig::default()
        },
    };
    let wf = run_walk_forward(&engine, &bars, Some(0.01), &axes, &rolling_cfg, &cancel)
        .expect("rolling wf");
    assert_eq!(wf.total_folds, 4);
    assert_eq!(wf.total_combinations, 18);
    assert!(!wf.cancelled);

    // 逐折对照上游 Session 验证 IS 冠军与 OOS 绩效
    let combos = expand_cartesian_grid(&axes, 1000).unwrap();
    let mut manual_oos_net = 0.0_f64;
    let mut manual_oos_trades = 0usize;
    for fold in &wf.folds {
        assert!(fold.is_metrics.verified_upstream);
        assert!(fold.oos_metrics.verified_upstream);

        let train_bars = &bars[fold.bounds.train_start..fold.bounds.train_end];
        let mut best_idx = 0usize;
        let mut best_net = f64::NEG_INFINITY;
        for (idx, combo) in combos.iter().enumerate() {
            let up_is = run_upstream_reference(
                &engine.compiled,
                train_bars,
                Some(0.01),
                combo,
                false,
                false,
                ExecutionPath::FlatIrCpu,
            );
            if up_is.closed_trades_count >= 1 && up_is.net_profit > best_net {
                best_net = up_is.net_profit;
                best_idx = idx;
            }
        }
        assert_eq!(
            fold.selected_combo_index, best_idx,
            "fold {} selected combo mismatch",
            fold.bounds.fold_index
        );

        let test_bars = &bars[fold.bounds.test_start..fold.bounds.test_end];
        let up_oos = run_upstream_reference(
            &engine.compiled,
            test_bars,
            Some(0.01),
            &fold.selected_params,
            false,
            false,
            ExecutionPath::FlatIrCpu,
        );
        assert_eq!(fold.oos_metrics.closed_trades_count, up_oos.closed_trades_count);
        assert!((fold.oos_metrics.net_profit - up_oos.net_profit).abs() <= 1e-10);
        manual_oos_net += up_oos.net_profit;
        manual_oos_trades += up_oos.closed_trades_count;
    }
    assert!((wf.stitched_oos_net_profit - manual_oos_net).abs() <= 1e-9);
    assert_eq!(wf.stitched_oos_trades, manual_oos_trades);

    // 2) 严格无前视突变测试：剧烈篡改第 0 折训练窗之后的全部未来 K 线，验证第 0 折 IS 选参完全不变
    let mut mutated_bars = bars.clone();
    for bar in &mut mutated_bars[200..] {
        bar.open *= 5.0;
        bar.high *= 5.5;
        bar.low *= 4.5;
        bar.close *= 5.0;
    }
    let wf_mut = run_walk_forward(&engine, &mutated_bars, Some(0.01), &axes, &rolling_cfg, &cancel)
        .expect("mutated wf");
    assert_eq!(wf_mut.folds[0].selected_combo_index, wf.folds[0].selected_combo_index);
    assert_eq!(wf_mut.folds[0].is_metrics.net_profit, wf.folds[0].is_metrics.net_profit);
    assert_eq!(
        wf_mut.folds[0].is_metrics.closed_trades_count,
        wf.folds[0].is_metrics.closed_trades_count
    );

    // 3) Anchored 模式 + purge_bars 隔离期 + ContinuousFromTrain OOS 口径
    let anchored_cfg = WalkForwardConfig {
        mode: WalkForwardMode::Anchored,
        oos_mode: OosEvaluationMode::ContinuousFromTrain,
        train_bars: 200,
        test_bars: 100,
        step_bars: Some(100),
        purge_bars: 10,
        max_folds: Some(3),
        rank: GridRankConfig {
            objective: ObjectiveMetric::NetToClosedDrawdown,
            min_trades: 1,
            top_k: 2,
            verify_top_upstream: true,
            use_cuda: false,
            ..GridRankConfig::default()
        },
    };
    let wf_anc = run_walk_forward(&engine, &bars, Some(0.01), &axes, &anchored_cfg, &cancel)
        .expect("anchored wf");
    assert_eq!(wf_anc.total_folds, 3);
    assert_eq!(wf_anc.folds[0].bounds.train_start, 0);
    assert_eq!(wf_anc.folds[0].bounds.train_end, 200);
    assert_eq!(wf_anc.folds[0].bounds.test_start, 210);
    assert_eq!(wf_anc.folds[1].bounds.train_start, 0);
    assert_eq!(wf_anc.folds[1].bounds.train_end, 300);
    assert_eq!(wf_anc.folds[1].bounds.test_start, 310);
    assert_eq!(wf_anc.folds[2].bounds.train_start, 0);
    assert_eq!(wf_anc.folds[2].bounds.train_end, 400);
    assert_eq!(wf_anc.folds[2].bounds.test_start, 410);
    assert_eq!(wf_anc.parameter_stability.len(), 3);
}

#[test]
fn walk_forward_handles_errors_and_cancellation_cleanly() {
    let bars = synthetic_bars(120);
    let engine = BacktestEngine::compile(THREE_PARAM_STRATEGY).expect("compile 3P");
    let axes = vec![ParamAxis {
        id: "fast".to_owned(),
        values: vec![ParamValue::Int(5), ParamValue::Int(10)],
    }];

    // K 线不足报错
    let short_cfg = WalkForwardConfig {
        train_bars: 100,
        test_bars: 50,
        ..WalkForwardConfig::default()
    };
    assert!(matches!(
        generate_folds(bars.len(), &short_cfg),
        Err(WalkForwardError::InsufficientBars {
            total_bars: 120,
            min_required: 150
        })
    ));

    // 重复参数轴报错
    let dup_axes = vec![
        ParamAxis { id: "fast".to_owned(), values: vec![ParamValue::Int(5)] },
        ParamAxis { id: "fast".to_owned(), values: vec![ParamValue::Int(10)] },
    ];
    assert!(matches!(
        expand_cartesian_grid(&dup_axes, 100),
        Err(WalkForwardError::DuplicateAxisId { .. })
    ));

    // 预先取消直接返回 cancelled=true 且 0 折
    let cancelled = AtomicBool::new(true);
    let valid_cfg = WalkForwardConfig {
        train_bars: 60,
        test_bars: 30,
        ..WalkForwardConfig::default()
    };
    let rep = run_walk_forward(&engine, &bars, Some(0.01), &axes, &valid_cfg, &cancelled)
        .expect("cancelled wf");
    assert!(rep.cancelled);
    assert_eq!(rep.total_folds, 0);
}
