// SPDX-License-Identifier: AGPL-3.0-only
//! VBT Pro 风格轻量量化投研核心（纯 Rust、确定性、支持多线程与取消）：
//! 1. 1 策略 × N 标的并行扫描（`run_multi_symbol_scan`）；
//! 2. 组合净化交叉验证 CPCV + 过拟合概率 PBO（`run_cpcv`）；
//! 3. 交易序列 Monte Carlo 排列与 Bootstrap 置信区间（`run_monte_carlo`）；
//! 4. 参数高原邻域稳健度（`analyze_grid_plateau`）与滑点/手续费成本压力测试（`run_cost_stress`）；
//! 5. 多策略/多标的独立资金池组合净值合成（`combine_portfolios`）。

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::broker::{ExitOverlayConfig, TradeRecord};
use crate::cpu::{BacktestEngine, ExecutionOptions, ExecutionPath, StrategyOverrides, TestWindow};
use crate::ir::{Bar, ParamBinding};
use crate::report::{
    DEFAULT_RISK_FREE_PERCENT, DEFAULT_TIMEZONE_OFFSET_MS, FullBacktestOptions, build_full_report,
    compute_risk_ratios, daily_returns, infer_periods_per_year,
};
use crate::walk_forward::{
    GridCellCompact, GridRankConfig, MAX_GRID_COMBINATIONS, ObjectiveMetric, ParamAxis,
    expand_cartesian_grid,
};

pub const MAX_CPCV_GROUPS: usize = 10;
pub const MAX_CPCV_SPLITS: usize = 252;
pub const MAX_MC_SIMULATIONS: usize = 50_000;

/// 分位数汇总（P5 / P25 / P50 / P75 / P95）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct QuantileSummary {
    pub mean: f64,
    pub p5: f64,
    pub p25: f64,
    pub p50: f64,
    pub p75: f64,
    pub p95: f64,
}

fn percentile_sorted(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let pos = q.clamp(0.0, 1.0) * (sorted.len() - 1) as f64;
    let lo = pos.floor() as usize;
    let hi = pos.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        let frac = pos - lo as f64;
        sorted[lo] * (1.0 - frac) + sorted[hi] * frac
    }
}

fn summarize_quantiles(values: &[f64]) -> QuantileSummary {
    let mut finite: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
    if finite.is_empty() {
        return QuantileSummary::default();
    }
    finite.sort_by(|a, b| a.total_cmp(b));
    let mean = finite.iter().sum::<f64>() / finite.len() as f64;
    QuantileSummary {
        mean,
        p5: percentile_sorted(&finite, 0.05),
        p25: percentile_sorted(&finite, 0.25),
        p50: percentile_sorted(&finite, 0.50),
        p75: percentile_sorted(&finite, 0.75),
        p95: percentile_sorted(&finite, 0.95),
    }
}

/// 确定性 SplitMix64 伪随机数生成器（零额外依赖、跨平台逐比特可复现）。
#[derive(Clone, Copy, Debug)]
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    #[inline]
    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    #[inline]
    fn next_usize(&mut self, bound: usize) -> usize {
        if bound <= 1 {
            return 0;
        }
        (self.next_u64() as usize) % bound
    }
}

// ============================================================================
// 1. 1 策略 × N 标的并行扫描（Multi-Symbol Batch Scan）
// ============================================================================

#[derive(Clone, Debug)]
pub struct SymbolSeries {
    pub symbol: String,
    pub bars: Vec<Bar>,
    pub mintick: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiSymbolScanOptions {
    #[serde(default)]
    pub overrides: StrategyOverrides,
    #[serde(default)]
    pub window: Option<TestWindow>,
    #[serde(default)]
    pub exit_overlay: ExitOverlayConfig,
    #[serde(default)]
    pub risk_free_percent: Option<f64>,
    #[serde(default)]
    pub per_year: Option<f64>,
    #[serde(default)]
    pub timezone_offset_ms: Option<i64>,
    #[serde(default)]
    pub num_threads: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SymbolScanEntry {
    pub symbol: String,
    pub ok: bool,
    pub error: Option<String>,
    pub total_bars: usize,
    pub active_bars: usize,
    pub execution_path: Option<ExecutionPath>,
    pub net_profit: f64,
    pub return_percent: f64,
    pub buy_and_hold_return_percent: f64,
    pub max_drawdown_percent: f64,
    pub closed_trades_count: usize,
    pub win_rate: Option<f64>,
    pub profit_factor: Option<f64>,
    pub sharpe: Option<f64>,
    pub sortino: Option<f64>,
    pub calmar: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MultiSymbolScanReport {
    pub total_symbols: usize,
    pub completed_symbols: usize,
    pub profitable_symbols: usize,
    pub profitable_ratio: f64,
    pub return_quantiles: QuantileSummary,
    pub mean_sharpe: Option<f64>,
    pub median_sharpe: Option<f64>,
    pub best_symbol: Option<String>,
    pub worst_symbol: Option<String>,
    pub entries: Vec<SymbolScanEntry>,
    pub elapsed_ms: f64,
    pub cancelled: bool,
}

/// 在原生多线程上对 N 个标的并行运行同一份 Pine 策略与参数，输出跨品种泛化分布。
pub fn run_multi_symbol_scan(
    engine: &BacktestEngine,
    symbols: &[SymbolSeries],
    params: &[ParamBinding],
    options: &MultiSymbolScanOptions,
    cancel: &AtomicBool,
) -> Result<MultiSymbolScanReport, String> {
    let t0 = Instant::now();
    if !engine.is_strategy() {
        return Err("script is not a strategy()".to_owned());
    }
    let effective_engine = engine.with_overrides(&options.overrides)?;
    let mut exit_overlay = options.exit_overlay;
    if let Some(ticks) = options.overrides.backtest_fill_limits_assumption {
        exit_overlay.fill_limits_ticks = ticks;
    }
    let settings = effective_engine
        .effective_settings()
        .cloned()
        .unwrap_or_default();

    if symbols.is_empty() {
        return Ok(MultiSymbolScanReport {
            total_symbols: 0,
            completed_symbols: 0,
            profitable_symbols: 0,
            profitable_ratio: 0.0,
            return_quantiles: QuantileSummary::default(),
            mean_sharpe: None,
            median_sharpe: None,
            best_symbol: None,
            worst_symbol: None,
            entries: Vec::new(),
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            cancelled: cancel.load(Ordering::Relaxed),
        });
    }

    let max_threads = options
        .num_threads
        .unwrap_or_else(|| thread::available_parallelism().map(|n| n.get()).unwrap_or(1))
        .max(1)
        .min(symbols.len());
    let chunk_size = symbols.len().div_ceil(max_threads);

    let report_opts = FullBacktestOptions {
        overrides: options.overrides.clone(),
        window: options.window,
        exit_overlay,
        risk_free_percent: options.risk_free_percent,
        per_year: options.per_year,
        timezone_offset_ms: options.timezone_offset_ms,
        include_trades: false,
        include_curves: false,
    };
    let exec_opts = ExecutionOptions {
        window: options.window,
        exit_overlay,
    };

    let chunks_out: Vec<Vec<Option<SymbolScanEntry>>> = thread::scope(|s| {
        let mut handles = Vec::with_capacity(max_threads);
        for chunk in symbols.chunks(chunk_size) {
            let eng = &effective_engine;
            let cfg = &settings;
            let rep_opts = &report_opts;
            handles.push(s.spawn(move || {
                let mut out = Vec::with_capacity(chunk.len());
                for item in chunk {
                    if cancel.load(Ordering::Relaxed) {
                        out.push(None);
                        continue;
                    }
                    if item.bars.is_empty() {
                        out.push(Some(SymbolScanEntry {
                            symbol: item.symbol.clone(),
                            ok: false,
                            error: Some("empty bars".to_owned()),
                            total_bars: 0,
                            active_bars: 0,
                            execution_path: None,
                            net_profit: 0.0,
                            return_percent: 0.0,
                            buy_and_hold_return_percent: 0.0,
                            max_drawdown_percent: 0.0,
                            closed_trades_count: 0,
                            win_rate: None,
                            profit_factor: None,
                            sharpe: None,
                            sortino: None,
                            calmar: None,
                        }));
                        continue;
                    }
                    match eng.run_single_with_options(
                        &item.bars,
                        item.mintick,
                        params,
                        true,
                        true,
                        &exec_opts,
                    ) {
                        Ok((res, win)) => {
                            let full = build_full_report(
                                &res,
                                &item.bars,
                                win,
                                cfg,
                                exit_overlay,
                                rep_opts,
                            );
                            out.push(Some(SymbolScanEntry {
                                symbol: item.symbol.clone(),
                                ok: true,
                                error: None,
                                total_bars: win.total_bars,
                                active_bars: win.active_bars,
                                execution_path: Some(full.execution_path),
                                net_profit: full.risk.net_profit,
                                return_percent: full.risk.total_return * 100.0,
                                buy_and_hold_return_percent: full.buy_and_hold.total_return * 100.0,
                                max_drawdown_percent: full.risk.max_drawdown_percent,
                                closed_trades_count: full.all.total_trades,
                                win_rate: full.all.win_rate,
                                profit_factor: full.all.profit_factor,
                                sharpe: full.risk.sharpe,
                                sortino: full.risk.sortino,
                                calmar: full.risk.calmar,
                            }));
                        }
                        Err(err) => {
                            out.push(Some(SymbolScanEntry {
                                symbol: item.symbol.clone(),
                                ok: false,
                                error: Some(err),
                                total_bars: item.bars.len(),
                                active_bars: 0,
                                execution_path: None,
                                net_profit: 0.0,
                                return_percent: 0.0,
                                buy_and_hold_return_percent: 0.0,
                                max_drawdown_percent: 0.0,
                                closed_trades_count: 0,
                                win_rate: None,
                                profit_factor: None,
                                sharpe: None,
                                sortino: None,
                                calmar: None,
                            }));
                        }
                    }
                }
                out
            }));
        }
        handles
            .into_iter()
            .map(|h| h.join().expect("multi-symbol worker panicked"))
            .collect()
    });

    let mut entries = Vec::with_capacity(symbols.len());
    let mut cancelled = cancel.load(Ordering::Relaxed);
    for c in chunks_out {
        for item in c {
            if let Some(e) = item {
                entries.push(e);
            } else {
                cancelled = true;
            }
        }
    }

    let ok_entries: Vec<&SymbolScanEntry> = entries.iter().filter(|e| e.ok).collect();
    let completed_symbols = ok_entries.len();
    let profitable_symbols = ok_entries.iter().filter(|e| e.net_profit > 0.0).count();
    let profitable_ratio = if completed_symbols > 0 {
        profitable_symbols as f64 / completed_symbols as f64
    } else {
        0.0
    };
    let returns: Vec<f64> = ok_entries.iter().map(|e| e.return_percent).collect();
    let return_quantiles = summarize_quantiles(&returns);
    let mut sharpes: Vec<f64> = ok_entries.iter().filter_map(|e| e.sharpe).collect();
    let (mean_sharpe, median_sharpe) = if sharpes.is_empty() {
        (None, None)
    } else {
        sharpes.sort_by(|a, b| a.total_cmp(b));
        let m = sharpes.iter().sum::<f64>() / sharpes.len() as f64;
        (Some(m), Some(percentile_sorted(&sharpes, 0.5)))
    };
    let best_symbol = ok_entries
        .iter()
        .max_by(|a, b| a.return_percent.total_cmp(&b.return_percent))
        .map(|e| e.symbol.clone());
    let worst_symbol = ok_entries
        .iter()
        .min_by(|a, b| a.return_percent.total_cmp(&b.return_percent))
        .map(|e| e.symbol.clone());

    Ok(MultiSymbolScanReport {
        total_symbols: symbols.len(),
        completed_symbols,
        profitable_symbols,
        profitable_ratio,
        return_quantiles,
        mean_sharpe,
        median_sharpe,
        best_symbol,
        worst_symbol,
        entries,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        cancelled,
    })
}

// ============================================================================
// 2. CPCV（Combinatorial Purged Cross-Validation）+ PBO（过拟合概率）
// ============================================================================

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpcvConfig {
    /// 将历史 K 线均分为 `n_groups` 个连续时间块（3..=10，默认 6）。
    pub n_groups: usize,
    /// 每次切分抽取 `k_test` 个时间块作为样本外测试集（1..n_groups，默认 2，C(6,2)=15 折）。
    pub k_test: usize,
    /// 训练集紧邻测试集前的净化缓冲 K 线数（防止持仓/标签跨越边界泄露）。
    #[serde(default)]
    pub purge_bars: usize,
    /// 测试集紧邻后续训练集前的隔离禁区 K 线数（embargo）。
    #[serde(default)]
    pub embargo_bars: usize,
    #[serde(default)]
    pub objective: ObjectiveMetric,
    #[serde(default)]
    pub min_trades: usize,
    #[serde(default)]
    pub max_combinations: usize,
}

impl Default for CpcvConfig {
    fn default() -> Self {
        Self {
            n_groups: 6,
            k_test: 2,
            purge_bars: 0,
            embargo_bars: 0,
            objective: ObjectiveMetric::NetProfit,
            min_trades: 0,
            max_combinations: MAX_GRID_COMBINATIONS,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CpcvSplitResult {
    pub split_index: usize,
    pub test_groups: Vec<usize>,
    pub train_groups: Vec<usize>,
    pub selected_combo_index: usize,
    pub selected_params: Vec<ParamBinding>,
    pub is_score: f64,
    pub is_return_percent: f64,
    pub oos_score: f64,
    pub oos_return_percent: f64,
    pub oos_rank: usize,
    pub relative_oos_rank: f64,
    pub logit: f64,
    pub is_overfit_split: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CpcvReport {
    pub n_groups: usize,
    pub k_test: usize,
    pub total_splits: usize,
    pub purge_bars: usize,
    pub embargo_bars: usize,
    pub objective: ObjectiveMetric,
    pub axis_ids: Vec<String>,
    pub axis_sizes: Vec<usize>,
    pub total_combinations: usize,
    /// 过拟合概率 PBO（Bailey et al. 2014：样本内最优参数在样本外低于中位数的切分占比）。
    pub pbo: f64,
    pub median_logit: f64,
    pub mean_is_return_percent: f64,
    pub mean_oos_return_percent: f64,
    pub oos_profitable_ratio: f64,
    pub splits: Vec<CpcvSplitResult>,
    pub elapsed_ms: f64,
    pub cancelled: bool,
}

fn generate_combinations(n: usize, k: usize) -> Vec<Vec<usize>> {
    fn rec(start: usize, n: usize, k: usize, cur: &mut Vec<usize>, out: &mut Vec<Vec<usize>>) {
        if cur.len() == k {
            out.push(cur.clone());
            return;
        }
        let rem = k - cur.len();
        for i in start..=(n - rem) {
            cur.push(i);
            rec(i + 1, n, k, cur, out);
            cur.pop();
        }
    }
    let mut out = Vec::new();
    let mut cur = Vec::with_capacity(k);
    if k > 0 && k <= n {
        rec(0, n, k, &mut cur, &mut out);
    }
    out
}

fn score_block_result(
    metric: ObjectiveMetric,
    net: f64,
    initial: f64,
    gross_profit: f64,
    gross_loss: f64,
    closed_dd: f64,
    max_dd_pct: f64,
) -> f64 {
    let ret_pct = if initial > 0.0 {
        net / initial * 100.0
    } else {
        0.0
    };
    match metric {
        ObjectiveMetric::NetProfit => net,
        ObjectiveMetric::ReturnPercent => ret_pct,
        ObjectiveMetric::ProfitFactor => {
            if gross_loss > 0.0 {
                gross_profit / gross_loss
            } else if gross_profit > 0.0 {
                1e6
            } else {
                0.0
            }
        }
        ObjectiveMetric::NetToClosedDrawdown => {
            let dd = closed_dd.abs();
            if dd > 1e-12 {
                net / dd
            } else if net > 0.0 {
                1e6
            } else {
                0.0
            }
        }
        ObjectiveMetric::ReturnToMaxDrawdown => {
            if max_dd_pct > 1e-12 {
                ret_pct / max_dd_pct
            } else if ret_pct > 0.0 {
                1e6
            } else {
                0.0
            }
        }
    }
}

/// 运行组合净化交叉验证（CPCV）并计算过拟合概率（PBO）。
/// 为保证零信息泄露且高速复用，先一次性并行评估每个时间块（及净化/隔离后的有效训练子块）上的所有参数组合，
/// 再按所有 `C(n_groups, k_test)` 切分精确聚合 IS 与 OOS 排名。
pub fn run_cpcv(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    axes: &[ParamAxis],
    config: &CpcvConfig,
    cancel: &AtomicBool,
) -> Result<CpcvReport, String> {
    let t0 = Instant::now();
    if !engine.is_strategy() {
        return Err("script is not a strategy()".to_owned());
    }
    if config.n_groups < 3 || config.n_groups > MAX_CPCV_GROUPS {
        return Err(format!(
            "n_groups must be in 3..={MAX_CPCV_GROUPS}, got {}",
            config.n_groups
        ));
    }
    if config.k_test == 0 || config.k_test >= config.n_groups {
        return Err(format!(
            "k_test must be in 1..n_groups ({}), got {}",
            config.n_groups, config.k_test
        ));
    }
    let test_combos = generate_combinations(config.n_groups, config.k_test);
    if test_combos.len() > MAX_CPCV_SPLITS {
        return Err(format!(
            "CPCV splits ({}) exceed limit {MAX_CPCV_SPLITS}",
            test_combos.len()
        ));
    }
    let max_combos = if config.max_combinations == 0 {
        MAX_GRID_COMBINATIONS
    } else {
        config.max_combinations.min(MAX_GRID_COMBINATIONS)
    };
    let axis_ids: Vec<String> = axes.iter().map(|a| a.id.clone()).collect();
    let axis_sizes: Vec<usize> = axes.iter().map(|a| a.values.len()).collect();
    let param_sets = expand_cartesian_grid(axes, max_combos).map_err(|e| e.to_string())?;
    let m = param_sets.len();
    if m < 2 {
        return Err("CPCV requires at least 2 parameter combinations to estimate PBO".to_owned());
    }

    let n = bars.len();
    let base_len = n / config.n_groups;
    if base_len < 4 {
        return Err(format!(
            "bars ({n}) too short for {} CPCV groups (need >= {})",
            config.n_groups,
            config.n_groups * 4
        ));
    }
    let mut group_bounds: Vec<(usize, usize)> = Vec::with_capacity(config.n_groups);
    for g in 0..config.n_groups {
        let start = g * base_len;
        let end = if g + 1 == config.n_groups {
            n
        } else {
            (g + 1) * base_len
        };
        group_bounds.push((start, end));
    }

    // 预计算每个唯一的区间切片 `(start, end)` 上所有参数组合的指标（每个区间只跑一遍）。
    #[derive(Clone, Copy, Default)]
    struct SliceCell {
        net: f64,
        gross_profit: f64,
        gross_loss: f64,
        closed_dd: f64,
        max_dd_pct: f64,
        trades: usize,
    }

    let mut needed_slices: BTreeSet<(usize, usize)> = BTreeSet::new();
    for &(s, e) in &group_bounds {
        needed_slices.insert((s, e));
    }
    // 收集所有切分中经 purge/embargo 裁剪后的训练块
    let mut split_specs: Vec<(Vec<usize>, Vec<usize>, Vec<(usize, usize)>)> =
        Vec::with_capacity(test_combos.len());
    for test_groups in &test_combos {
        let test_set: BTreeSet<usize> = test_groups.iter().copied().collect();
        let mut train_groups = Vec::with_capacity(config.n_groups - config.k_test);
        let mut train_slices = Vec::new();
        for g in 0..config.n_groups {
            if test_set.contains(&g) {
                continue;
            }
            train_groups.push(g);
            let (mut s, mut e) = group_bounds[g];
            if g > 0 && test_set.contains(&(g - 1)) {
                s = s.saturating_add(config.embargo_bars);
            }
            if g + 1 < config.n_groups && test_set.contains(&(g + 1)) {
                e = e.saturating_sub(config.purge_bars);
            }
            if s < e {
                needed_slices.insert((s, e));
                train_slices.push((s, e));
            }
        }
        if train_slices.is_empty() {
            return Err(
                "purge_bars + embargo_bars left zero training bars in a CPCV split".to_owned(),
            );
        }
        split_specs.push((test_groups.clone(), train_groups, train_slices));
    }

    let mut slice_cache: BTreeMap<(usize, usize), Vec<SliceCell>> = BTreeMap::new();
    let mut cancelled = false;
    for &(s, e) in &needed_slices {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        let batch = engine.run_batch_cpu_cancelable(
            &bars[s..e],
            mintick,
            &param_sets,
            None,
            false,
            false,
            cancel,
        );
        let mut cells = Vec::with_capacity(m);
        for item in batch {
            match item {
                Some(r) => cells.push(SliceCell {
                    net: r.net_profit,
                    gross_profit: r.gross_profit,
                    gross_loss: r.gross_loss,
                    closed_dd: r.closed_trade_drawdown,
                    max_dd_pct: r.max_drawdown_percent,
                    trades: r.closed_trades_count,
                }),
                None => {
                    cancelled = true;
                    break;
                }
            }
        }
        if cancelled {
            break;
        }
        slice_cache.insert((s, e), cells);
    }

    if cancelled {
        return Ok(CpcvReport {
            n_groups: config.n_groups,
            k_test: config.k_test,
            total_splits: test_combos.len(),
            purge_bars: config.purge_bars,
            embargo_bars: config.embargo_bars,
            objective: config.objective,
            axis_ids,
            axis_sizes,
            total_combinations: m,
            pbo: 0.0,
            median_logit: 0.0,
            mean_is_return_percent: 0.0,
            mean_oos_return_percent: 0.0,
            oos_profitable_ratio: 0.0,
            splits: Vec::new(),
            elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
            cancelled: true,
        });
    }

    let initial_capital = engine
        .effective_settings()
        .map_or(1_000_000.0, |s| s.initial_capital);

    let mut splits = Vec::with_capacity(split_specs.len());
    let mut logits = Vec::with_capacity(split_specs.len());
    let mut overfit_count = 0usize;
    let mut sum_is_ret = 0.0_f64;
    let mut sum_oos_ret = 0.0_f64;
    let mut oos_prof = 0usize;

    for (split_index, (test_groups, train_groups, train_slices)) in
        split_specs.into_iter().enumerate()
    {
        let mut is_scores = vec![0.0_f64; m];
        let mut is_rets = vec![0.0_f64; m];
        let mut is_trades = vec![0usize; m];
        for c in 0..m {
            let mut net = 0.0;
            let mut gp = 0.0;
            let mut gl = 0.0;
            let mut cdd = 0.0_f64;
            let mut mdd = 0.0_f64;
            let mut tr = 0usize;
            for sl in &train_slices {
                let cell = slice_cache[sl][c];
                net += cell.net;
                gp += cell.gross_profit;
                gl += cell.gross_loss;
                cdd = cdd.min(cell.closed_dd);
                mdd = mdd.max(cell.max_dd_pct);
                tr += cell.trades;
            }
            is_trades[c] = tr;
            is_rets[c] = if initial_capital > 0.0 {
                net / initial_capital * 100.0
            } else {
                0.0
            };
            is_scores[c] =
                score_block_result(config.objective, net, initial_capital, gp, gl, cdd, mdd);
        }

        let mut oos_scores = vec![0.0_f64; m];
        let mut oos_rets = vec![0.0_f64; m];
        for c in 0..m {
            let mut net = 0.0;
            let mut gp = 0.0;
            let mut gl = 0.0;
            let mut cdd = 0.0_f64;
            let mut mdd = 0.0_f64;
            for &tg in &test_groups {
                let sl = group_bounds[tg];
                let cell = slice_cache[&sl][c];
                net += cell.net;
                gp += cell.gross_profit;
                gl += cell.gross_loss;
                cdd = cdd.min(cell.closed_dd);
                mdd = mdd.max(cell.max_dd_pct);
            }
            oos_rets[c] = if initial_capital > 0.0 {
                net / initial_capital * 100.0
            } else {
                0.0
            };
            oos_scores[c] =
                score_block_result(config.objective, net, initial_capital, gp, gl, cdd, mdd);
        }

        // 在满足 min_trades 的候选中选 IS 最优；若全不满足则回退到全体最高分。
        let best_c = (0..m)
            .filter(|&c| is_trades[c] >= config.min_trades)
            .max_by(|&a, &b| is_scores[a].total_cmp(&is_scores[b]).then_with(|| b.cmp(&a)))
            .unwrap_or_else(|| {
                (0..m)
                    .max_by(|&a, &b| is_scores[a].total_cmp(&is_scores[b]).then_with(|| b.cmp(&a)))
                    .unwrap_or(0)
            });

        // OOS 排名（1 = 最差，M = 最好，采用中位并列秩避免零方差偏差）
        let target_oos = oos_scores[best_c];
        let strictly_less = oos_scores.iter().filter(|&&s| s < target_oos).count();
        let equal = oos_scores
            .iter()
            .filter(|&&s| (s - target_oos).abs() <= 1e-12)
            .count();
        let avg_rank = strictly_less as f64 + (equal as f64 + 1.0) / 2.0;
        let relative_oos_rank = (avg_rank / (m as f64 + 1.0)).clamp(1e-6, 1.0 - 1e-6);
        let logit = (relative_oos_rank / (1.0 - relative_oos_rank)).ln();
        let is_overfit_split = relative_oos_rank <= 0.5;
        if is_overfit_split {
            overfit_count += 1;
        }
        if oos_rets[best_c] > 0.0 {
            oos_prof += 1;
        }
        sum_is_ret += is_rets[best_c];
        sum_oos_ret += oos_rets[best_c];
        logits.push(logit);

        splits.push(CpcvSplitResult {
            split_index,
            test_groups,
            train_groups,
            selected_combo_index: best_c,
            selected_params: param_sets[best_c].clone(),
            is_score: is_scores[best_c],
            is_return_percent: is_rets[best_c],
            oos_score: oos_scores[best_c],
            oos_return_percent: oos_rets[best_c],
            oos_rank: strictly_less + equal,
            relative_oos_rank,
            logit,
            is_overfit_split,
        });
    }

    let total_splits = splits.len();
    logits.sort_by(|a, b| a.total_cmp(b));
    let median_logit = percentile_sorted(&logits, 0.5);
    let pbo = if total_splits > 0 {
        overfit_count as f64 / total_splits as f64
    } else {
        0.0
    };

    Ok(CpcvReport {
        n_groups: config.n_groups,
        k_test: config.k_test,
        total_splits,
        purge_bars: config.purge_bars,
        embargo_bars: config.embargo_bars,
        objective: config.objective,
        axis_ids,
        axis_sizes,
        total_combinations: m,
        pbo,
        median_logit,
        mean_is_return_percent: sum_is_ret / total_splits as f64,
        mean_oos_return_percent: sum_oos_ret / total_splits as f64,
        oos_profitable_ratio: oos_prof as f64 / total_splits as f64,
        splits,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        cancelled: false,
    })
}

// ============================================================================
// 3. 交易序列 Monte Carlo（随机重排 Permutation + 有放回抽样 Bootstrap）
// ============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonteCarloConfig {
    pub n_simulations: usize,
    pub seed: u64,
    /// 可选爆仓阈值（期末权益 <= ruin_equity_fraction * initial_capital 视为破产，默认 0.0）。
    #[serde(default)]
    pub ruin_equity_fraction: f64,
}

impl Default for MonteCarloConfig {
    fn default() -> Self {
        Self {
            n_simulations: 2_000,
            seed: 42,
            ruin_equity_fraction: 0.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MonteCarloReport {
    pub trade_count: usize,
    pub initial_capital: f64,
    pub n_simulations: usize,
    pub seed: u64,
    pub observed_final_equity: f64,
    pub observed_return_percent: f64,
    pub observed_max_drawdown_percent: f64,
    pub permutation_max_drawdown_percent: QuantileSummary,
    pub bootstrap_final_equity: QuantileSummary,
    pub bootstrap_return_percent: QuantileSummary,
    pub bootstrap_max_drawdown_percent: QuantileSummary,
    pub prob_profit: f64,
    pub prob_dd_exceeds_observed: f64,
    pub prob_ruin: f64,
}

fn eval_pnl_path(pnls: &[f64], initial_capital: f64) -> (f64, f64, f64) {
    let mut eq = initial_capital;
    let mut peak = initial_capital;
    let mut max_dd_pct = 0.0_f64;
    let mut min_eq = initial_capital;
    for &p in pnls {
        eq += p;
        if eq < min_eq {
            min_eq = eq;
        }
        if eq > peak {
            peak = eq;
        }
        if peak > 0.0 {
            let dd = ((peak - eq) / peak * 100.0).min(100.0);
            if dd > max_dd_pct {
                max_dd_pct = dd;
            }
        }
    }
    (eq, max_dd_pct, min_eq)
}

/// 对已平仓交易净盈亏序列执行确定性 Permutation 与 Bootstrap 蒙特卡洛模拟。
pub fn run_monte_carlo(
    trades: &[TradeRecord],
    initial_capital: f64,
    config: &MonteCarloConfig,
) -> Result<MonteCarloReport, String> {
    if !initial_capital.is_finite() || initial_capital <= 0.0 {
        return Err(format!("invalid initial_capital: {initial_capital}"));
    }
    let n_sims = config.n_simulations.clamp(1, MAX_MC_SIMULATIONS);
    let pnls: Vec<f64> = trades.iter().map(|t| t.profit).collect();
    let (obs_eq, obs_dd, _) = eval_pnl_path(&pnls, initial_capital);
    let obs_ret = (obs_eq - initial_capital) / initial_capital * 100.0;

    if pnls.is_empty() {
        let z = QuantileSummary::default();
        return Ok(MonteCarloReport {
            trade_count: 0,
            initial_capital,
            n_simulations: n_sims,
            seed: config.seed,
            observed_final_equity: initial_capital,
            observed_return_percent: 0.0,
            observed_max_drawdown_percent: 0.0,
            permutation_max_drawdown_percent: z,
            bootstrap_final_equity: QuantileSummary {
                mean: initial_capital,
                p5: initial_capital,
                p25: initial_capital,
                p50: initial_capital,
                p75: initial_capital,
                p95: initial_capital,
            },
            bootstrap_return_percent: z,
            bootstrap_max_drawdown_percent: z,
            prob_profit: 0.0,
            prob_dd_exceeds_observed: 0.0,
            prob_ruin: 0.0,
        });
    }

    let mut rng = SplitMix64::new(config.seed);
    let mut perm_buf = pnls.clone();
    let mut boot_buf = vec![0.0_f64; pnls.len()];
    let mut perm_dds = Vec::with_capacity(n_sims);
    let mut boot_eqs = Vec::with_capacity(n_sims);
    let mut boot_rets = Vec::with_capacity(n_sims);
    let mut boot_dds = Vec::with_capacity(n_sims);
    let mut prof_count = 0usize;
    let mut dd_exceed_count = 0usize;
    let mut ruin_count = 0usize;
    let ruin_level = initial_capital * config.ruin_equity_fraction.clamp(0.0, 0.99);

    for _ in 0..n_sims {
        // Fisher-Yates 无放回排列
        perm_buf.copy_from_slice(&pnls);
        for i in (1..perm_buf.len()).rev() {
            let j = rng.next_usize(i + 1);
            perm_buf.swap(i, j);
        }
        let (_, p_dd, _) = eval_pnl_path(&perm_buf, initial_capital);
        perm_dds.push(p_dd);
        if p_dd > obs_dd + 1e-12 {
            dd_exceed_count += 1;
        }

        // 有放回 Bootstrap 抽样
        for slot in &mut boot_buf {
            let j = rng.next_usize(pnls.len());
            *slot = pnls[j];
        }
        let (b_eq, b_dd, b_min) = eval_pnl_path(&boot_buf, initial_capital);
        boot_eqs.push(b_eq);
        boot_rets.push((b_eq - initial_capital) / initial_capital * 100.0);
        boot_dds.push(b_dd);
        if b_eq > initial_capital {
            prof_count += 1;
        }
        if b_min <= ruin_level {
            ruin_count += 1;
        }
    }

    Ok(MonteCarloReport {
        trade_count: pnls.len(),
        initial_capital,
        n_simulations: n_sims,
        seed: config.seed,
        observed_final_equity: obs_eq,
        observed_return_percent: obs_ret,
        observed_max_drawdown_percent: obs_dd,
        permutation_max_drawdown_percent: summarize_quantiles(&perm_dds),
        bootstrap_final_equity: summarize_quantiles(&boot_eqs),
        bootstrap_return_percent: summarize_quantiles(&boot_rets),
        bootstrap_max_drawdown_percent: summarize_quantiles(&boot_dds),
        prob_profit: prof_count as f64 / n_sims as f64,
        prob_dd_exceeds_observed: dd_exceed_count as f64 / n_sims as f64,
        prob_ruin: ruin_count as f64 / n_sims as f64,
    })
}

// ============================================================================
// 4. 参数高原稳健度（Grid Plateau）与 成本/滑点压力测试（Cost Stress）
// ============================================================================

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlateauScoreEntry {
    pub combo_index: usize,
    pub center_score: f64,
    pub neighbor_count: usize,
    pub profitable_neighbor_ratio: f64,
    pub within_tolerance_ratio: f64,
    pub neighbor_mean_score: f64,
    /// 综合高原稳健度（`0.0..=1.0`，接近 1 表示平滑高原，接近 0 表示孤岛尖峰）。
    pub plateau_score: f64,
}

/// 评估 N 维参数网格中候选点在直接 ±1 邻域（每轴 ±1 步）内的平滑高原稳健度。
pub fn analyze_grid_plateau(
    axis_sizes: &[usize],
    cells: &[GridCellCompact],
    target_combo_indices: &[usize],
    tolerance_ratio: f64,
) -> Vec<PlateauScoreEntry> {
    let total: usize = axis_sizes.iter().product();
    if total == 0 || cells.len() != total {
        return Vec::new();
    }
    let tol = tolerance_ratio.clamp(0.0, 1.0);
    let mut strides = vec![1usize; axis_sizes.len()];
    for i in (0..axis_sizes.len().saturating_sub(1)).rev() {
        strides[i] = strides[i + 1] * axis_sizes[i + 1];
    }

    let mut out = Vec::with_capacity(target_combo_indices.len());
    for &idx in target_combo_indices {
        if idx >= total {
            continue;
        }
        let center = &cells[idx];
        let mut coords = vec![0usize; axis_sizes.len()];
        let mut rem = idx;
        for (d, &st) in strides.iter().enumerate() {
            coords[d] = rem / st;
            rem %= st;
        }

        let mut neighbor_indices = Vec::new();
        for d in 0..axis_sizes.len() {
            if coords[d] > 0 {
                neighbor_indices.push(idx - strides[d]);
            }
            if coords[d] + 1 < axis_sizes[d] {
                neighbor_indices.push(idx + strides[d]);
            }
        }
        let n_cnt = neighbor_indices.len();
        if n_cnt == 0 {
            out.push(PlateauScoreEntry {
                combo_index: idx,
                center_score: center.score,
                neighbor_count: 0,
                profitable_neighbor_ratio: if center.net_profit > 0.0 { 1.0 } else { 0.0 },
                within_tolerance_ratio: 1.0,
                neighbor_mean_score: center.score,
                plateau_score: 1.0,
            });
            continue;
        }
        let mut prof = 0usize;
        let mut within = 0usize;
        let mut sum_s = 0.0_f64;
        let threshold = if center.score >= 0.0 {
            center.score * (1.0 - tol)
        } else {
            center.score * (1.0 + tol)
        };
        for &nidx in &neighbor_indices {
            let nc = &cells[nidx];
            if nc.net_profit > 0.0 {
                prof += 1;
            }
            if nc.score >= threshold {
                within += 1;
            }
            sum_s += nc.score;
        }
        let prof_ratio = prof as f64 / n_cnt as f64;
        let within_ratio = within as f64 / n_cnt as f64;
        let mean_s = sum_s / n_cnt as f64;
        let plateau_score = 0.5 * prof_ratio + 0.5 * within_ratio;
        out.push(PlateauScoreEntry {
            combo_index: idx,
            center_score: center.score,
            neighbor_count: n_cnt,
            profitable_neighbor_ratio: prof_ratio,
            within_tolerance_ratio: within_ratio,
            neighbor_mean_score: mean_s,
            plateau_score,
        });
    }
    out
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostStressConfig {
    #[serde(default)]
    pub base_overrides: StrategyOverrides,
    #[serde(default)]
    pub window: Option<TestWindow>,
    #[serde(default)]
    pub exit_overlay: ExitOverlayConfig,
    /// 手续费与滑点联动放大倍率（默认 `[0.0, 1.0, 1.5, 2.0, 3.0]`）。
    #[serde(default)]
    pub cost_multipliers: Vec<f64>,
    /// 额外附加不利滑点跳数（与倍率叠加，默认 `[0]`）。
    #[serde(default)]
    pub extra_slippage_ticks: Vec<usize>,
    #[serde(default)]
    pub risk_free_percent: Option<f64>,
    #[serde(default)]
    pub per_year: Option<f64>,
    #[serde(default)]
    pub timezone_offset_ms: Option<i64>,
}

impl Default for CostStressConfig {
    fn default() -> Self {
        Self {
            base_overrides: StrategyOverrides::default(),
            window: None,
            exit_overlay: ExitOverlayConfig::default(),
            cost_multipliers: vec![0.0, 1.0, 1.5, 2.0, 3.0],
            extra_slippage_ticks: vec![0],
            risk_free_percent: None,
            per_year: None,
            timezone_offset_ms: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CostStressPoint {
    pub cost_multiplier: f64,
    pub extra_slippage_ticks: usize,
    pub commission_value: f64,
    pub slippage: usize,
    pub net_profit: f64,
    pub return_percent: f64,
    pub max_drawdown_percent: f64,
    pub closed_trades_count: usize,
    pub profit_factor: Option<f64>,
    pub sharpe: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CostStressReport {
    pub base_commission_value: f64,
    pub base_slippage: usize,
    pub points: Vec<CostStressPoint>,
    pub survives_2x_cost: bool,
    pub elapsed_ms: f64,
}

/// 一键多档手续费/滑点压力测试（检查策略在 1× / 1.5× / 2× / 3× 交易成本下是否仍然稳健盈利）。
pub fn run_cost_stress(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    params: &[ParamBinding],
    config: &CostStressConfig,
) -> Result<CostStressReport, String> {
    let t0 = Instant::now();
    if !engine.is_strategy() {
        return Err("script is not a strategy()".to_owned());
    }
    let base_engine = engine.with_overrides(&config.base_overrides)?;
    let base_settings = base_engine
        .effective_settings()
        .cloned()
        .unwrap_or_default();
    let mults = if config.cost_multipliers.is_empty() {
        vec![0.0, 1.0, 1.5, 2.0, 3.0]
    } else {
        config.cost_multipliers.clone()
    };
    let extras = if config.extra_slippage_ticks.is_empty() {
        vec![0usize]
    } else {
        config.extra_slippage_ticks.clone()
    };

    let mut exit_overlay = config.exit_overlay;
    if let Some(ticks) = config.base_overrides.backtest_fill_limits_assumption {
        exit_overlay.fill_limits_ticks = ticks;
    }

    let mut points = Vec::with_capacity(mults.len() * extras.len());
    for &m in &mults {
        if !m.is_finite() || m < 0.0 {
            return Err(format!("invalid cost_multiplier: {m}"));
        }
        for &extra_sl in &extras {
            let comm = base_settings.commission_value * m;
            let slip = ((base_settings.slippage as f64) * m).round() as usize + extra_sl;
            let mut ov = config.base_overrides.clone();
            ov.commission_value = Some(comm);
            ov.slippage = Some(slip);
            let stressed_engine = engine.with_overrides(&ov)?;
            let exec_opts = ExecutionOptions {
                window: config.window,
                exit_overlay,
            };
            let (res, win) = stressed_engine.run_single_with_options(
                bars,
                mintick,
                params,
                true,
                true,
                &exec_opts,
            )?;
            let rep_opts = FullBacktestOptions {
                overrides: ov,
                window: config.window,
                exit_overlay,
                risk_free_percent: config.risk_free_percent,
                per_year: config.per_year,
                timezone_offset_ms: config.timezone_offset_ms,
                include_trades: false,
                include_curves: false,
            };
            let eff_settings = stressed_engine
                .effective_settings()
                .cloned()
                .unwrap_or_default();
            let full = build_full_report(&res, bars, win, &eff_settings, exit_overlay, &rep_opts);
            points.push(CostStressPoint {
                cost_multiplier: m,
                extra_slippage_ticks: extra_sl,
                commission_value: comm,
                slippage: slip,
                net_profit: full.risk.net_profit,
                return_percent: full.risk.total_return * 100.0,
                max_drawdown_percent: full.risk.max_drawdown_percent,
                closed_trades_count: full.all.total_trades,
                profit_factor: full.all.profit_factor,
                sharpe: full.risk.sharpe,
            });
        }
    }

    let survives_2x_cost = points
        .iter()
        .find(|p| (p.cost_multiplier - 2.0).abs() < 1e-9 && p.extra_slippage_ticks == 0)
        .or_else(|| {
            points
                .iter()
                .filter(|p| p.cost_multiplier >= 2.0)
                .min_by(|a, b| a.cost_multiplier.total_cmp(&b.cost_multiplier))
        })
        .is_some_and(|p| p.net_profit > 0.0);

    Ok(CostStressReport {
        base_commission_value: base_settings.commission_value,
        base_slippage: base_settings.slippage,
        points,
        survives_2x_cost,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
    })
}

// ============================================================================
// 5. 轻量组合净值合成（独立资金池等权 / 自定义权重 / 波动率倒数加权 + 相关性矩阵）
// ============================================================================

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PortfolioWeighting {
    #[default]
    EqualWeight,
    CustomWeights,
    InverseVolatility,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortfolioComponentInput {
    pub id: String,
    pub timestamps: Vec<i64>,
    pub equity: Vec<f64>,
    pub initial_capital: f64,
    #[serde(default)]
    pub weight: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortfolioCombineConfig {
    #[serde(default)]
    pub weighting: PortfolioWeighting,
    #[serde(default = "default_portfolio_capital")]
    pub initial_capital: f64,
    #[serde(default)]
    pub risk_free_percent: Option<f64>,
    #[serde(default)]
    pub per_year: Option<f64>,
    #[serde(default)]
    pub timezone_offset_ms: Option<i64>,
}

fn default_portfolio_capital() -> f64 {
    100_000.0
}

impl Default for PortfolioCombineConfig {
    fn default() -> Self {
        Self {
            weighting: PortfolioWeighting::EqualWeight,
            initial_capital: default_portfolio_capital(),
            risk_free_percent: None,
            per_year: None,
            timezone_offset_ms: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PortfolioComponentSummary {
    pub id: String,
    pub weight: f64,
    pub total_return_percent: f64,
    pub max_drawdown_percent: f64,
    pub daily_volatility: Option<f64>,
    pub sharpe: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CombinedPortfolioReport {
    pub weighting: PortfolioWeighting,
    pub initial_capital: f64,
    pub final_equity: f64,
    pub net_profit: f64,
    pub total_return_percent: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    pub annual_return: Option<f64>,
    pub sharpe: Option<f64>,
    pub sortino: Option<f64>,
    pub calmar: Option<f64>,
    pub diversification_ratio: Option<f64>,
    pub components: Vec<PortfolioComponentSummary>,
    pub correlation_matrix: Vec<Vec<Option<f64>>>,
    pub timestamps: Vec<i64>,
    pub equity_curve: Vec<f64>,
    pub drawdown_curve: Vec<f64>,
}

fn std_sample(xs: &[f64]) -> Option<f64> {
    if xs.len() < 2 {
        return None;
    }
    let m = xs.iter().sum::<f64>() / xs.len() as f64;
    let var = xs
        .iter()
        .map(|x| {
            let d = *x - m;
            d * d
        })
        .sum::<f64>()
        / (xs.len() - 1) as f64;
    Some(var.sqrt())
}

fn pearson_corr(a: &[f64], b: &[f64]) -> Option<f64> {
    let n = a.len().min(b.len());
    if n < 2 {
        return None;
    }
    let ma = a[..n].iter().sum::<f64>() / n as f64;
    let mb = b[..n].iter().sum::<f64>() / n as f64;
    let mut cov = 0.0;
    let mut va = 0.0;
    let mut vb = 0.0;
    for i in 0..n {
        let da = a[i] - ma;
        let db = b[i] - mb;
        cov += da * db;
        va += da * da;
        vb += db * db;
    }
    let denom = (va * vb).sqrt();
    if denom > 1e-15 {
        Some((cov / denom).clamp(-1.0, 1.0))
    } else {
        None
    }
}

/// 合并多条策略或标的的净值曲线（时间轴并集前向填充），输出组合净值、风险比率、分散度比率与相关性矩阵。
pub fn combine_portfolios(
    components: &[PortfolioComponentInput],
    config: &PortfolioCombineConfig,
) -> Result<CombinedPortfolioReport, String> {
    if components.is_empty() {
        return Err("at least one portfolio component is required".to_owned());
    }
    if !config.initial_capital.is_finite() || config.initial_capital <= 0.0 {
        return Err(format!("invalid initial_capital: {}", config.initial_capital));
    }
    for c in components {
        if c.timestamps.len() != c.equity.len() {
            return Err(format!(
                "component `{}` timestamps ({}) != equity ({})",
                c.id,
                c.timestamps.len(),
                c.equity.len()
            ));
        }
        if !c.initial_capital.is_finite() || c.initial_capital <= 0.0 {
            return Err(format!(
                "component `{}` has invalid initial_capital {}",
                c.id, c.initial_capital
            ));
        }
    }

    let mut ts_set = BTreeSet::new();
    for c in components {
        for &t in &c.timestamps {
            ts_set.insert(t);
        }
    }
    let timestamps: Vec<i64> = ts_set.into_iter().collect();
    if timestamps.is_empty() {
        return Err("portfolio components contain zero timestamps".to_owned());
    }

    let tz = config
        .timezone_offset_ms
        .unwrap_or(DEFAULT_TIMEZONE_OFFSET_MS);
    let rf = config
        .risk_free_percent
        .unwrap_or(DEFAULT_RISK_FREE_PERCENT);
    let dummy_bars: Vec<Bar> = timestamps
        .iter()
        .map(|&t| Bar {
            open_time: t,
            close_time: t,
            ..Bar::default()
        })
        .collect();
    let per_year = config
        .per_year
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or_else(|| infer_periods_per_year(&dummy_bars, tz));

    // 将每条子曲线归一化并对齐到统一时间轴（起点前为 1.0，中间缺口前向填充）
    let mut aligned_norm: Vec<Vec<f64>> = Vec::with_capacity(components.len());
    let mut comp_daily_rets: Vec<Vec<f64>> = Vec::with_capacity(components.len());
    let mut comp_vols: Vec<Option<f64>> = Vec::with_capacity(components.len());
    let mut comp_dds: Vec<f64> = Vec::with_capacity(components.len());
    let mut comp_sharpes: Vec<Option<f64>> = Vec::with_capacity(components.len());

    for c in components {
        let mut map = BTreeMap::new();
        for (&t, &eq) in c.timestamps.iter().zip(c.equity.iter()) {
            map.insert(t, eq / c.initial_capital);
        }
        let mut curve = Vec::with_capacity(timestamps.len());
        let mut last = 1.0_f64;
        for &t in &timestamps {
            if let Some(&v) = map.get(&t) {
                last = v;
            }
            curve.push(last);
        }
        let mut peak = 1.0_f64;
        let mut max_dd_pct = 0.0_f64;
        for &v in &curve {
            peak = peak.max(v);
            if peak > 0.0 {
                max_dd_pct = max_dd_pct.max((peak - v) / peak * 100.0);
            }
        }
        let dr = daily_returns(&timestamps, &curve, 1.0, tz);
        let vol = std_sample(&dr);
        let final_ratio = curve.last().copied().unwrap_or(1.0);
        let (_, sh, _) = compute_risk_ratios(&dr, final_ratio, per_year, rf);
        aligned_norm.push(curve);
        comp_daily_rets.push(dr);
        comp_vols.push(vol);
        comp_dds.push(max_dd_pct);
        comp_sharpes.push(sh);
    }

    // 确定权重并归一化到总和 = 1.0
    let raw_weights: Vec<f64> = match config.weighting {
        PortfolioWeighting::EqualWeight => vec![1.0; components.len()],
        PortfolioWeighting::CustomWeights => {
            let mut ws = Vec::with_capacity(components.len());
            for c in components {
                let w = c.weight.unwrap_or(1.0);
                if !w.is_finite() || w < 0.0 {
                    return Err(format!("invalid custom weight for `{}`: {w}", c.id));
                }
                ws.push(w);
            }
            ws
        }
        PortfolioWeighting::InverseVolatility => comp_vols
            .iter()
            .map(|v| match *v {
                Some(sd) if sd > 1e-12 => 1.0 / sd,
                _ => 1.0,
            })
            .collect(),
    };
    let w_sum: f64 = raw_weights.iter().sum();
    if w_sum <= 0.0 {
        return Err("sum of portfolio weights must be positive".to_owned());
    }
    let weights: Vec<f64> = raw_weights.iter().map(|w| *w / w_sum).collect();

    // 合成组合净值曲线（独立资金池加权）
    let mut equity_curve = Vec::with_capacity(timestamps.len());
    let mut drawdown_curve = Vec::with_capacity(timestamps.len());
    let mut peak = config.initial_capital;
    let mut max_dd = 0.0_f64;
    let mut max_dd_pct = 0.0_f64;
    for t_idx in 0..timestamps.len() {
        let mut factor = 0.0_f64;
        for (c_idx, &w) in weights.iter().enumerate() {
            factor += w * aligned_norm[c_idx][t_idx];
        }
        let eq = config.initial_capital * factor;
        equity_curve.push(eq);
        peak = peak.max(eq);
        let drop = peak - eq;
        if drop > max_dd {
            max_dd = drop;
        }
        let dd_pct = if peak > 0.0 { drop / peak * 100.0 } else { 0.0 };
        if dd_pct > max_dd_pct {
            max_dd_pct = dd_pct;
        }
        drawdown_curve.push(-dd_pct);
    }

    let final_equity = equity_curve
        .last()
        .copied()
        .unwrap_or(config.initial_capital);
    let net_profit = final_equity - config.initial_capital;
    let total_return_percent = net_profit / config.initial_capital * 100.0;
    let port_dr = daily_returns(&timestamps, &equity_curve, config.initial_capital, tz);
    let (annual_return, sharpe, sortino) = compute_risk_ratios(
        &port_dr,
        final_equity / config.initial_capital,
        per_year,
        rf,
    );
    let calmar = match annual_return {
        Some(ar) if max_dd_pct > 0.0 => Some(ar / (max_dd_pct / 100.0)),
        _ => None,
    };

    let port_vol = std_sample(&port_dr);
    let weighted_vol_sum: f64 = weights
        .iter()
        .zip(comp_vols.iter())
        .map(|(&w, v)| w * v.unwrap_or(0.0))
        .sum();
    let diversification_ratio = match port_vol {
        Some(pv) if pv > 1e-12 && weighted_vol_sum > 0.0 => Some(weighted_vol_sum / pv),
        _ => None,
    };

    let k = components.len();
    let mut correlation_matrix = vec![vec![None; k]; k];
    for i in 0..k {
        for j in 0..k {
            correlation_matrix[i][j] = if i == j {
                Some(1.0)
            } else {
                pearson_corr(&comp_daily_rets[i], &comp_daily_rets[j])
            };
        }
    }

    let comp_summaries = components
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let ret_pct = (aligned_norm[i].last().copied().unwrap_or(1.0) - 1.0) * 100.0;
            PortfolioComponentSummary {
                id: c.id.clone(),
                weight: weights[i],
                total_return_percent: ret_pct,
                max_drawdown_percent: comp_dds[i],
                daily_volatility: comp_vols[i],
                sharpe: comp_sharpes[i],
            }
        })
        .collect();

    Ok(CombinedPortfolioReport {
        weighting: config.weighting,
        initial_capital: config.initial_capital,
        final_equity,
        net_profit,
        total_return_percent,
        max_drawdown: max_dd,
        max_drawdown_percent: max_dd_pct,
        annual_return,
        sharpe,
        sortino,
        calmar,
        diversification_ratio,
        components: comp_summaries,
        correlation_matrix,
        timestamps,
        equity_curve,
        drawdown_curve,
    })
}

/// 便捷封装：给定 N 维网格配置，一键跑完网格并附带 Top-K 候选的高原稳健度评分。
pub fn score_grid_top_plateaus(
    axis_sizes: &[usize],
    cells: &[GridCellCompact],
    rank_cfg: &GridRankConfig,
    tolerance_ratio: f64,
) -> Vec<PlateauScoreEntry> {
    let mut ranked: Vec<&GridCellCompact> = cells.iter().filter(|c| c.qualified).collect();
    ranked.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| a.combo_index.cmp(&b.combo_index))
    });
    let top_indices: Vec<usize> = ranked
        .into_iter()
        .take(rank_cfg.top_k.max(1))
        .map(|c| c.combo_index)
        .collect();
    analyze_grid_plateau(axis_sizes, cells, &top_indices, tolerance_ratio)
}
