// SPDX-License-Identifier: AGPL-3.0-only
//! TradingView 风格全量策略绩效报告（All / Long / Short 三列、风险/基准指标、月度复利收益表）
//! 与脚本内省 / GPU 兼容诊断。
//! 风险指标口径严格对齐 `packages/market/src/backtest-stats.ts`（R1–R8），
//! 月度收益热力表严格对齐 `packages/market/src/backtest-monthly.ts`（pyfolio 复利 + 银行家舍入）。

use std::collections::{BTreeMap, BTreeSet};

use katana_pine_wasm::pine::compiler::program::{InputControl, InputValue, ScriptType};
use katana_pine_wasm::pine::compiler::{self, NoLibraries};
use katana_pine_wasm::pine::strategy::{CommissionType, QuantityType, StrategySettings};
use katana_pine_wasm::pine::{DiagnosticSeverity, Limits, ValueType};
use serde::{Deserialize, Serialize};

use crate::broker::{ExitOverlayConfig, OpenTradeRecord, RejectedEntryRecord, TradeRecord};
use crate::cpu::{
    BacktestEngine, BacktestResult, ExecutionOptions, ExecutionPath, ResolvedWindow, RuinInfo,
    StrategyOverrides, TestWindow,
};
use crate::ir::{Bar, FallbackReason, ParamBinding};
use crate::lower::lower_program;

const DAY_MS: i64 = 86_400_000;
/// 默认北京时间 UTC+8（与 `packages/market/src/backtest-stats.ts` 一致）。
pub const DEFAULT_TIMEZONE_OFFSET_MS: i64 = 8 * 3_600_000;
/// TradingView 默认年化无风险利率 2.0%。
pub const DEFAULT_RISK_FREE_PERCENT: f64 = 2.0;
pub const MIN_SAMPLE_TRADES: usize = 30;
pub const MIN_SAMPLE_HELD_DAYS: usize = 20;

/// 银行家舍入（四舍六入五成双，与 `backtest-monthly.ts::halfEven` 及 NumPy `rint` 一致）。
#[inline]
pub fn half_even(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let frac = (x % 1.0).abs();
    if (frac - 0.5).abs() <= 1e-12 {
        2.0 * (x / 2.0).round()
    } else {
        x.round()
    }
}

/// 按给定偏移量将毫秒时间戳映射到当地日历日序号（0 = 1970-01-01）。
#[inline]
pub fn local_day(time_ms: i64, tz_offset_ms: i64) -> i64 {
    (time_ms + tz_offset_ms).div_euclid(DAY_MS)
}

/// Howard Hinnant 公历日期算法：由 Unix 日序号返回 `(year, month 1..=12, day 1..=31, weekday 0=Mon..6=Sun)`。
pub fn civil_from_days(days_since_epoch: i64) -> (i32, u8, u8, u8) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u8;
    let year = (y + i64::from(m <= 2)) as i32;
    // 1970-01-01 为星期四（3）
    let weekday = (days_since_epoch + 3).rem_euclid(7) as u8;
    (year, m, d, weekday)
}

/// 自动推断年化期数（对齐 R3：样本中出现周六/周日 K 线取 365，否则取 252）。
pub fn infer_periods_per_year(bars: &[Bar], tz_offset_ms: i64) -> f64 {
    let has_weekend = bars.iter().any(|b| {
        let (_, _, _, wd) = civil_from_days(local_day(b.open_time, tz_offset_ms));
        wd >= 5
    });
    if has_weekend { 365.0 } else { 252.0 }
}

/// 按交易日（当地日历日）聚合日频收益率序列（对齐 `backtest-stats.ts::dailyReturns`）。
pub fn daily_returns(
    times: &[i64],
    equity: &[f64],
    initial_capital: f64,
    tz_offset_ms: i64,
) -> Vec<f64> {
    let mut closes: Vec<f64> = Vec::new();
    let mut last_day: Option<i64> = None;
    for (idx, &eq) in equity.iter().enumerate() {
        let t = times.get(idx).copied().unwrap_or(idx as i64 * DAY_MS);
        let day = local_day(t, tz_offset_ms);
        if last_day == Some(day) {
            if let Some(last) = closes.last_mut() {
                *last = eq;
            }
        } else {
            last_day = Some(day);
            closes.push(eq);
        }
    }
    let mut out = Vec::with_capacity(closes.len());
    let mut prev = initial_capital;
    for val in closes {
        out.push(if prev > 0.0 { val / prev - 1.0 } else { 0.0 });
        prev = val;
    }
    out
}

/// 单方向（All / Long / Short）交易明细统计（对标 TradingView 策略测试器三列报表）。
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SideStats {
    pub total_trades: usize,
    pub winning_trades: usize,
    pub losing_trades: usize,
    pub even_trades: usize,
    pub win_rate: Option<f64>,
    pub net_profit: f64,
    pub net_profit_percent: f64,
    pub gross_profit: f64,
    pub gross_loss: f64,
    pub profit_factor: Option<f64>,
    pub avg_trade: Option<f64>,
    pub avg_trade_percent: Option<f64>,
    pub avg_win: Option<f64>,
    pub avg_loss: Option<f64>,
    pub win_loss_ratio: Option<f64>,
    pub expectancy: Option<f64>,
    pub largest_win: f64,
    pub largest_win_percent: f64,
    pub largest_loss: f64,
    pub largest_loss_percent: f64,
    pub avg_bars_in_trades: Option<f64>,
    pub avg_bars_in_wins: Option<f64>,
    pub avg_bars_in_losses: Option<f64>,
    pub max_consecutive_wins: usize,
    pub max_consecutive_losses: usize,
    pub total_commission: f64,
    pub avg_runup: Option<f64>,
    pub avg_drawdown: Option<f64>,
    pub max_trade_runup: f64,
    pub max_trade_drawdown: f64,
}

pub fn compute_side_stats(trades: &[&TradeRecord], initial_capital: f64) -> SideStats {
    let total_trades = trades.len();
    if total_trades == 0 {
        return SideStats::default();
    }
    let mut winning_trades = 0usize;
    let mut losing_trades = 0usize;
    let mut even_trades = 0usize;
    let mut net_profit = 0.0;
    let mut gross_profit = 0.0;
    let mut gross_loss = 0.0;
    let mut total_commission = 0.0;
    let mut largest_win = 0.0_f64;
    let mut largest_win_percent = 0.0_f64;
    let mut largest_loss = 0.0_f64;
    let mut largest_loss_percent = 0.0_f64;
    let mut sum_pct = 0.0_f64;
    let mut bars_all = 0usize;
    let mut bars_wins = 0usize;
    let mut bars_losses = 0usize;
    let mut cur_w = 0usize;
    let mut cur_l = 0usize;
    let mut max_w = 0usize;
    let mut max_l = 0usize;
    let mut sum_runup = 0.0_f64;
    let mut sum_dd = 0.0_f64;
    let mut max_runup = 0.0_f64;
    let mut max_dd = 0.0_f64;

    for t in trades {
        net_profit += t.profit;
        total_commission += t.commission;
        let notional = (t.entry_price * t.quantity).abs();
        let pct = if notional > 0.0 {
            t.profit / notional * 100.0
        } else {
            0.0
        };
        sum_pct += pct;
        let held_bars = t.exit_bar.saturating_sub(t.entry_bar);
        bars_all += held_bars;
        sum_runup += t.max_runup;
        sum_dd += t.max_drawdown;
        max_runup = max_runup.max(t.max_runup);
        max_dd = max_dd.max(t.max_drawdown);

        if t.profit > 0.0 {
            winning_trades += 1;
            gross_profit += t.profit;
            bars_wins += held_bars;
            cur_w += 1;
            cur_l = 0;
            max_w = max_w.max(cur_w);
            if t.profit > largest_win {
                largest_win = t.profit;
                largest_win_percent = pct;
            }
        } else if t.profit < 0.0 {
            losing_trades += 1;
            gross_loss += -t.profit;
            bars_losses += held_bars;
            cur_l += 1;
            cur_w = 0;
            max_l = max_l.max(cur_l);
            if t.profit < largest_loss {
                largest_loss = t.profit;
                largest_loss_percent = pct;
            }
        } else {
            even_trades += 1;
            cur_w = 0;
            cur_l = 0;
        }
    }

    let win_rate = Some(winning_trades as f64 / total_trades as f64);
    let profit_factor = if gross_loss > 0.0 {
        Some(gross_profit / gross_loss)
    } else {
        None
    };
    let avg_trade = Some(net_profit / total_trades as f64);
    let avg_trade_percent = Some(sum_pct / total_trades as f64);
    let avg_win = if winning_trades > 0 {
        Some(gross_profit / winning_trades as f64)
    } else {
        None
    };
    let avg_loss = if losing_trades > 0 {
        Some(gross_loss / losing_trades as f64)
    } else {
        None
    };
    let win_loss_ratio = match (avg_win, avg_loss) {
        (Some(w), Some(l)) if l > 0.0 => Some(w / l),
        _ => None,
    };
    let expectancy = avg_trade;

    SideStats {
        total_trades,
        winning_trades,
        losing_trades,
        even_trades,
        win_rate,
        net_profit,
        net_profit_percent: if initial_capital > 0.0 {
            net_profit / initial_capital * 100.0
        } else {
            0.0
        },
        gross_profit,
        gross_loss,
        profit_factor,
        avg_trade,
        avg_trade_percent,
        avg_win,
        avg_loss,
        win_loss_ratio,
        expectancy,
        largest_win,
        largest_win_percent,
        largest_loss,
        largest_loss_percent,
        avg_bars_in_trades: Some(bars_all as f64 / total_trades as f64),
        avg_bars_in_wins: if winning_trades > 0 {
            Some(bars_wins as f64 / winning_trades as f64)
        } else {
            None
        },
        avg_bars_in_losses: if losing_trades > 0 {
            Some(bars_losses as f64 / losing_trades as f64)
        } else {
            None
        },
        max_consecutive_wins: max_w,
        max_consecutive_losses: max_l,
        total_commission,
        avg_runup: Some(sum_runup / total_trades as f64),
        avg_drawdown: Some(sum_dd / total_trades as f64),
        max_trade_runup: max_runup,
        max_trade_drawdown: max_dd,
    }
}

/// 账户级风险与收益指标（严格对齐 R1–R8 并补齐 Calmar / SQN / Recovery Factor）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RiskMetrics {
    pub initial_capital: f64,
    pub final_equity: f64,
    pub open_profit: f64,
    pub net_profit: f64,
    pub total_return: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    pub max_runup: f64,
    pub max_runup_percent: f64,
    pub closed_trade_drawdown: f64,
    pub periods: usize,
    pub per_year: f64,
    pub risk_free_percent: f64,
    pub annual_return: Option<f64>,
    pub sharpe: Option<f64>,
    pub sortino: Option<f64>,
    pub calmar: Option<f64>,
    pub sqn: Option<f64>,
    pub recovery_factor: Option<f64>,
    pub held_days: usize,
    pub low_sample_warning: bool,
}

/// 按 R4–R6 口径计算 `(annual_return, sharpe, sortino)`。
pub fn compute_risk_ratios(
    returns: &[f64],
    final_over_initial: f64,
    per_year: f64,
    risk_free_percent: f64,
) -> (Option<f64>, Option<f64>, Option<f64>) {
    let n = returns.len();
    let rf = (1.0 + risk_free_percent / 100.0).powf(1.0 / per_year) - 1.0;
    let annual_return = if n > 0 && final_over_initial > 0.0 && per_year > 0.0 {
        Some(final_over_initial.powf(per_year / n as f64) - 1.0)
    } else {
        None
    };
    if n < 2 || per_year <= 0.0 {
        return (annual_return, None, None);
    }
    let avg = returns.iter().sum::<f64>() / n as f64;
    let var = returns
        .iter()
        .map(|r| {
            let d = *r - avg;
            d * d
        })
        .sum::<f64>()
        / (n - 1) as f64;
    let std_dev = var.sqrt();
    let downside_sq_mean = returns
        .iter()
        .map(|r| {
            let d = (*r - rf).min(0.0);
            d * d
        })
        .sum::<f64>()
        / n as f64;
    let downside = downside_sq_mean.sqrt();
    let scale = per_year.sqrt();
    let sharpe = if std_dev > 0.0 {
        Some(((avg - rf) / std_dev) * scale)
    } else {
        None
    };
    let sortino = if downside > 0.0 {
        Some(((avg - rf) / downside) * scale)
    } else {
        None
    };
    (annual_return, sharpe, sortino)
}

fn compute_held_days(
    bars: &[Bar],
    active_start: usize,
    trades: &[TradeRecord],
    open_trades: &[OpenTradeRecord],
    tz_offset_ms: i64,
) -> usize {
    if bars.is_empty() {
        return 0;
    }
    let n = bars.len();
    let mut diff = vec![0i32; n + 1];
    for t in trades {
        let from = t.entry_bar.saturating_sub(active_start);
        let to = t.exit_bar.saturating_sub(active_start).min(n - 1);
        if from < n && from <= to {
            diff[from] += 1;
            diff[to + 1] -= 1;
        }
    }
    for t in open_trades {
        let from = t.entry_bar.saturating_sub(active_start);
        let to = n - 1;
        if from < n && from <= to {
            diff[from] += 1;
            diff[to + 1] -= 1;
        }
    }
    let mut days = BTreeSet::new();
    let mut active = 0i32;
    for (idx, bar) in bars.iter().enumerate() {
        active += diff[idx];
        if active > 0 {
            days.insert(local_day(bar.open_time, tz_offset_ms));
        }
    }
    days.len()
}

/// Buy & Hold 基准汇总（R7 口径：区间首根开盘买入，持有到末根收盘，不计费用）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BenchmarkMetrics {
    pub first_open: f64,
    pub last_close: f64,
    pub net_profit: f64,
    pub total_return: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    pub annual_return: Option<f64>,
    pub sharpe: Option<f64>,
    pub sortino: Option<f64>,
    #[serde(default)]
    pub equity_curve: Vec<f64>,
}

/// 单年 12 个月复利收益行（百分比，保留一位小数，无数据为 null）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MonthlyReturnRow {
    pub year: i32,
    pub months: [Option<f64>; 12],
    pub annual_percent: Option<f64>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct MonthlyReturnsTable {
    pub years: Vec<i32>,
    pub rows: Vec<MonthlyReturnRow>,
}

pub fn compute_monthly_returns(
    times: &[i64],
    equity: &[f64],
    initial_capital: f64,
    tz_offset_ms: i64,
) -> MonthlyReturnsTable {
    let mut grown: BTreeMap<i32, [f64; 12]> = BTreeMap::new();
    let mut prev = initial_capital;
    for (idx, &val) in equity.iter().enumerate() {
        let Some(&t) = times.get(idx) else {
            break;
        };
        let ratio = if prev > 0.0 { val / prev } else { 1.0 };
        prev = val;
        let (year, month, _, _) = civil_from_days(local_day(t, tz_offset_ms));
        let entry = grown.entry(year).or_insert([f64::NAN; 12]);
        let m_idx = (month as usize).saturating_sub(1).min(11);
        entry[m_idx] = if entry[m_idx].is_nan() {
            ratio
        } else {
            entry[m_idx] * ratio
        };
    }
    let mut years = Vec::with_capacity(grown.len());
    let mut rows = Vec::with_capacity(grown.len());
    for (year, factors) in grown {
        years.push(year);
        let mut months = [None; 12];
        let mut year_factor = 1.0;
        let mut has_any = false;
        for (i, f) in factors.iter().enumerate() {
            if !f.is_nan() {
                has_any = true;
                year_factor *= *f;
                months[i] = Some(half_even((*f - 1.0) * 1000.0) / 10.0);
            }
        }
        let annual_percent = if has_any {
            Some(half_even((year_factor - 1.0) * 1000.0) / 10.0)
        } else {
            None
        };
        rows.push(MonthlyReturnRow {
            year,
            months,
            annual_percent,
        });
    }
    MonthlyReturnsTable { years, rows }
}

/// 策略生效设置快照（便于前端 Properties 面板完整回显）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StrategySettingsSnapshot {
    pub initial_capital: f64,
    pub quantity_type: String,
    pub quantity_value: f64,
    pub commission_type: String,
    pub commission_value: f64,
    pub slippage: usize,
    pub pyramiding: usize,
    pub currency: Option<String>,
    pub process_orders_on_close: bool,
    pub calc_on_every_tick: bool,
    pub margin_long: f64,
    pub margin_short: f64,
    pub backtest_fill_limits_assumption: usize,
}

impl StrategySettingsSnapshot {
    pub fn from_settings(s: &StrategySettings, fill_limits_ticks: usize) -> Self {
        let qt = match s.quantity_type {
            QuantityType::Fixed => "fixed",
            QuantityType::Cash => "cash",
            QuantityType::PercentOfEquity => "percent_of_equity",
        };
        let ct = match s.commission_type {
            CommissionType::Percent => "percent",
            CommissionType::CashPerOrder => "cash_per_order",
            CommissionType::CashPerContract => "cash_per_contract",
        };
        Self {
            initial_capital: s.initial_capital,
            quantity_type: qt.to_owned(),
            quantity_value: s.quantity_value,
            commission_type: ct.to_owned(),
            commission_value: s.commission_value,
            slippage: s.slippage,
            pyramiding: s.pyramiding,
            currency: s.currency.clone(),
            process_orders_on_close: s.process_orders_on_close,
            calc_on_every_tick: s.calc_on_every_tick,
            margin_long: s.margin_long,
            margin_short: s.margin_short,
            backtest_fill_limits_assumption: fill_limits_ticks,
        }
    }
}

/// 完整回测报告配置。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullBacktestOptions {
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
    #[serde(default = "default_true")]
    pub include_trades: bool,
    #[serde(default = "default_true")]
    pub include_curves: bool,
}

fn default_true() -> bool {
    true
}

impl Default for FullBacktestOptions {
    fn default() -> Self {
        Self {
            overrides: StrategyOverrides::default(),
            window: None,
            exit_overlay: ExitOverlayConfig::default(),
            risk_free_percent: None,
            per_year: None,
            timezone_offset_ms: None,
            include_trades: true,
            include_curves: true,
        }
    }
}

/// 前端完整策略测试器报告（一次调用返回三列绩效、风险比率、基准、月度热力表与逐笔明细）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FullBacktestReport {
    pub execution_path: ExecutionPath,
    pub effective_settings: StrategySettingsSnapshot,
    pub exit_overlay: ExitOverlayConfig,
    pub window: ResolvedWindow,
    pub all: SideStats,
    pub long: SideStats,
    pub short: SideStats,
    pub risk: RiskMetrics,
    pub buy_and_hold: BenchmarkMetrics,
    pub monthly_returns: MonthlyReturnsTable,
    pub ruin: Option<RuinInfo>,
    pub trades: Vec<TradeRecord>,
    pub open_trades: Vec<OpenTradeRecord>,
    pub rejected_entries: Vec<RejectedEntryRecord>,
    pub equity_curve: Vec<f64>,
    pub drawdown_curve: Vec<f64>,
    pub timestamps: Vec<i64>,
}

/// 运行完整单次回测并组装 TradingView 风格三列报告。
pub fn run_full_backtest(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    params: &[ParamBinding],
    options: &FullBacktestOptions,
) -> Result<FullBacktestReport, String> {
    if !engine.is_strategy() {
        return Err("script is not a strategy()".to_owned());
    }
    let effective_engine = engine.with_overrides(&options.overrides)?;
    let mut exit_overlay = options.exit_overlay;
    if let Some(ticks) = options.overrides.backtest_fill_limits_assumption {
        exit_overlay.fill_limits_ticks = ticks;
    }
    let exec_opts = ExecutionOptions {
        window: options.window,
        exit_overlay,
    };
    let (res, window) = effective_engine.run_single_with_options(
        bars,
        mintick,
        params,
        true,
        true,
        &exec_opts,
    )?;
    let settings = effective_engine
        .effective_settings()
        .cloned()
        .unwrap_or_default();
    Ok(build_full_report(
        &res,
        bars,
        window,
        &settings,
        exit_overlay,
        options,
    ))
}

/// 由 `BacktestResult` 与 K 线组装完整三列策略报告（纯确定性统计）。
pub fn build_full_report(
    res: &BacktestResult,
    bars: &[Bar],
    window: ResolvedWindow,
    settings: &StrategySettings,
    exit_overlay: ExitOverlayConfig,
    options: &FullBacktestOptions,
) -> FullBacktestReport {
    let active_bars = &bars[window.active_start..window.active_end];
    let active_times: Vec<i64> = active_bars.iter().map(|b| b.open_time).collect();

    // 对齐活跃区间的权益曲线（若来自 Flat IR 预热模式，曲线长度为 active_end，裁取 [active_start..active_end]）。
    let active_equity: Vec<f64> = if res.equity_curve.len() == window.active_end {
        res.equity_curve[window.active_start..window.active_end].to_vec()
    } else if res.equity_curve.len() == active_bars.len() {
        res.equity_curve.clone()
    } else {
        vec![res.initial_capital; active_bars.len()]
    };

    let tz = options
        .timezone_offset_ms
        .unwrap_or(DEFAULT_TIMEZONE_OFFSET_MS);
    let rf = options
        .risk_free_percent
        .unwrap_or(DEFAULT_RISK_FREE_PERCENT);
    let per_year = options
        .per_year
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or_else(|| infer_periods_per_year(active_bars, tz));

    let all_refs: Vec<&TradeRecord> = res.trades.iter().collect();
    let long_refs: Vec<&TradeRecord> = res.trades.iter().filter(|t| t.is_long).collect();
    let short_refs: Vec<&TradeRecord> = res.trades.iter().filter(|t| !t.is_long).collect();

    let all = compute_side_stats(&all_refs, res.initial_capital);
    let long = compute_side_stats(&long_refs, res.initial_capital);
    let short = compute_side_stats(&short_refs, res.initial_capital);

    // 活跃窗口回撤曲线（<= 0.0 百分比）与极值
    let mut peak = res.initial_capital;
    let mut drawdown_curve = Vec::with_capacity(active_equity.len());
    for &eq in &active_equity {
        peak = peak.max(eq);
        let pct = if peak > 0.0 {
            ((eq - peak) / peak * 100.0).max(-100.0)
        } else {
            0.0
        };
        drawdown_curve.push(pct);
    }

    let returns = daily_returns(&active_times, &active_equity, res.initial_capital, tz);
    let final_over_initial = if res.initial_capital > 0.0 {
        res.final_equity / res.initial_capital
    } else {
        0.0
    };
    let (annual_return, sharpe, sortino) =
        compute_risk_ratios(&returns, final_over_initial, per_year, rf);
    let calmar = match annual_return {
        Some(ar) if res.max_drawdown_percent > 0.0 => Some(ar / (res.max_drawdown_percent / 100.0)),
        _ => None,
    };
    let recovery_factor = if res.max_drawdown > 0.0 {
        Some(res.net_profit / res.max_drawdown)
    } else {
        None
    };
    let sqn = if res.trades.len() >= 2 {
        let n = res.trades.len() as f64;
        let mean_p = res.trades.iter().map(|t| t.profit).sum::<f64>() / n;
        let var_p = res
            .trades
            .iter()
            .map(|t| {
                let d = t.profit - mean_p;
                d * d
            })
            .sum::<f64>()
            / (n - 1.0);
        let sd = var_p.sqrt();
        if sd > 0.0 {
            Some(n.sqrt() * mean_p / sd)
        } else {
            None
        }
    } else {
        None
    };

    let held_days = compute_held_days(
        active_bars,
        window.active_start,
        &res.trades,
        &res.open_trades,
        tz,
    );
    let total_trade_events = res.trades.len() + res.open_trades.len();
    let risk = RiskMetrics {
        initial_capital: res.initial_capital,
        final_equity: res.final_equity,
        open_profit: res.open_profit,
        net_profit: res.net_profit,
        total_return: if res.initial_capital > 0.0 {
            (res.final_equity - res.initial_capital) / res.initial_capital
        } else {
            0.0
        },
        max_drawdown: res.max_drawdown,
        max_drawdown_percent: res.max_drawdown_percent,
        max_runup: res.max_runup,
        max_runup_percent: res.max_runup_percent,
        closed_trade_drawdown: res.closed_trade_drawdown,
        periods: returns.len(),
        per_year,
        risk_free_percent: rf,
        annual_return,
        sharpe,
        sortino,
        calmar,
        sqn,
        recovery_factor,
        held_days,
        low_sample_warning: total_trade_events < MIN_SAMPLE_TRADES
            || held_days < MIN_SAMPLE_HELD_DAYS,
    };

    // Buy & Hold 基准（R7）
    let first_open = active_bars.first().map_or(0.0, |b| b.open);
    let last_close = active_bars.last().map_or(0.0, |b| b.close);
    let bh_curve: Vec<f64> = if first_open > 0.0 {
        active_bars
            .iter()
            .map(|b| res.initial_capital * b.close / first_open)
            .collect()
    } else {
        vec![res.initial_capital; active_bars.len()]
    };
    let mut bh_peak = res.initial_capital;
    let mut bh_dd = 0.0_f64;
    let mut bh_dd_pct = 0.0_f64;
    for &v in &bh_curve {
        bh_peak = bh_peak.max(v);
        let drop = bh_peak - v;
        if drop > bh_dd {
            bh_dd = drop;
        }
        if bh_peak > 0.0 {
            bh_dd_pct = bh_dd_pct.max(drop / bh_peak * 100.0);
        }
    }
    let bh_final = bh_curve.last().copied().unwrap_or(res.initial_capital);
    let bh_returns = daily_returns(&active_times, &bh_curve, res.initial_capital, tz);
    let bh_ratio = if res.initial_capital > 0.0 {
        bh_final / res.initial_capital
    } else {
        0.0
    };
    let (bh_annual, bh_sharpe, bh_sortino) =
        compute_risk_ratios(&bh_returns, bh_ratio, per_year, rf);
    let buy_and_hold = BenchmarkMetrics {
        first_open,
        last_close,
        net_profit: bh_final - res.initial_capital,
        total_return: if res.initial_capital > 0.0 {
            bh_final / res.initial_capital - 1.0
        } else {
            0.0
        },
        max_drawdown: bh_dd,
        max_drawdown_percent: bh_dd_pct,
        annual_return: bh_annual,
        sharpe: bh_sharpe,
        sortino: bh_sortino,
        equity_curve: if options.include_curves {
            bh_curve
        } else {
            Vec::new()
        },
    };

    let monthly_returns =
        compute_monthly_returns(&active_times, &active_equity, res.initial_capital, tz);

    FullBacktestReport {
        execution_path: res.execution_path.clone(),
        effective_settings: StrategySettingsSnapshot::from_settings(
            settings,
            exit_overlay.fill_limits_ticks,
        ),
        exit_overlay,
        window,
        all,
        long,
        short,
        risk,
        buy_and_hold,
        monthly_returns,
        ruin: res.ruin.clone(),
        trades: if options.include_trades {
            res.trades.clone()
        } else {
            Vec::new()
        },
        open_trades: if options.include_trades {
            res.open_trades.clone()
        } else {
            Vec::new()
        },
        rejected_entries: if options.include_trades {
            res.rejected_entries.clone()
        } else {
            Vec::new()
        },
        equity_curve: if options.include_curves {
            active_equity
        } else {
            Vec::new()
        },
        drawdown_curve: if options.include_curves {
            drawdown_curve
        } else {
            Vec::new()
        },
        timestamps: if options.include_curves {
            active_times
        } else {
            Vec::new()
        },
    }
}

/// 编译诊断明细（供编辑器标红与前端错误提示）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DiagnosticRecord {
    pub code: String,
    pub severity: String,
    pub message: String,
    pub start_line: usize,
    pub start_column: usize,
    pub end_line: usize,
    pub end_column: usize,
}

/// 脚本声明摘要。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DeclarationSummary {
    pub script_type: String,
    pub title: String,
    pub short_title: Option<String>,
    pub overlay: bool,
    pub pine_version: Option<i64>,
    pub strategy_settings: Option<StrategySettingsSnapshot>,
}

/// 单个 `input.*` 参数定义（含是否可扫描标记）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct InputDefRecord {
    pub id: String,
    pub kind: String,
    pub control: String,
    pub title: Option<String>,
    pub tooltip: Option<String>,
    pub group: Option<String>,
    pub inline: Option<String>,
    pub default_value: serde_json::Value,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub options: Option<Vec<serde_json::Value>>,
    pub option_titles: Option<Vec<String>>,
    pub sweepable: bool,
}

/// Flat IR / CUDA 加速兼容性诊断。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AccelerationDiagnostics {
    pub flat_ir_supported: bool,
    pub cuda_supported: bool,
    pub execution_tier: String,
    pub fallback_reason: Option<FallbackReason>,
    pub fallback_message: Option<String>,
    pub optimization_hint: Option<String>,
    pub num_instrs: usize,
    pub num_regs: u16,
    pub num_vars: u16,
    pub num_ta_ops: usize,
    pub ta_ops_used: Vec<String>,
    pub stripped_visuals: usize,
    pub param_count: usize,
}

/// 脚本内省完整返回（供前端渲染参数表单、Properties 默认值与 GPU 加速徽章）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ScriptIntrospection {
    pub valid: bool,
    pub diagnostics: Vec<DiagnosticRecord>,
    pub declaration: DeclarationSummary,
    pub inputs: Vec<InputDefRecord>,
    pub acceleration: AccelerationDiagnostics,
}

fn input_value_to_json(val: &InputValue) -> serde_json::Value {
    match val {
        InputValue::Int(n) => serde_json::json!(n),
        InputValue::Float(f) => serde_json::json!(f),
        InputValue::Bool(b) => serde_json::json!(b),
        InputValue::String(s) | InputValue::Source(s) => serde_json::json!(s),
        InputValue::Color(c) => serde_json::json!(format!("#{c:08x}")),
    }
}

fn hint_for_fallback(reason: &FallbackReason) -> &'static str {
    match reason {
        FallbackReason::InvalidProgram(_) => "请先修复脚本编译错误。",
        FallbackReason::NotStrategy => "仅 strategy() 脚本支持回测与 GPU 参数扫描。",
        FallbackReason::HasImports => "将外部库依赖逻辑内联到当前脚本后即可启用 GPU 加速。",
        FallbackReason::HasUserFunctions => {
            "当前版本用户自定义函数自动回落 CPU；展开或内联为顶层表达式后可启用 GPU 极速路径。"
        }
        FallbackReason::HasUserTypes => "避免使用自定义 type/enum 即可启用 GPU 极速路径。",
        FallbackReason::UnsupportedStatement(_) => {
            "将循环或 switch 替换为向量化 ta.* 或条件表达式（?: / if）即可命中 GPU。"
        }
        FallbackReason::UnsupportedExpression(_) => {
            "将非常规表达式改写为标量算术/条件表达式即可命中 GPU。"
        }
        FallbackReason::UnsupportedCall(_) => {
            "该内建函数暂未接入 GPU，当前由 CPU 权威路径透明兜底。"
        }
        FallbackReason::UnsupportedBuiltin(_) => {
            "该内建变量暂未接入 GPU，当前由 CPU 权威路径透明兜底。"
        }
        FallbackReason::ScopedPersistentVar => {
            "将块内 var 声明提升到脚本顶层即可命中 GPU 极速路径。"
        }
        FallbackReason::CompoundExpressionHistory => {
            "先将复合表达式赋给顶层变量 `x = ...`，再使用 `x[n]` 即可命中 GPU 极速路径。"
        }
        FallbackReason::DynamicStringOp => "避免运行期动态拼接字符串即可命中 GPU 极速路径。",
        FallbackReason::TrailingStop => {
            "如需移动止损加速，可使用引擎内置 exitOverlay.tslStopPct 替代源码参数。"
        }
        FallbackReason::PyramidingExceedsCompactLimit => {
            "将 pyramiding 调整至 ≤ 100 即可启用定长 GPU 撮合核心。"
        }
    }
}

/// 静态内省 Pine 源码：零执行开销返回诊断、声明、参数表与 GPU 加速兼容性报告。
pub fn introspect_script(source: &str) -> ScriptIntrospection {
    let compiled = compiler::compile(source, Limits::default(), &NoLibraries);
    let valid = compiled.is_valid();
    let diagnostics = compiled
        .diagnostics
        .iter()
        .map(|d| DiagnosticRecord {
            code: d.code.clone(),
            severity: match d.severity {
                DiagnosticSeverity::Error => "error",
                DiagnosticSeverity::Warning => "warning",
            }
            .to_owned(),
            message: d.message.clone(),
            start_line: d.range.start.line,
            start_column: d.range.start.column,
            end_line: d.range.end.line,
            end_column: d.range.end.column,
        })
        .collect();

    let decl = &compiled.declaration;
    let script_type = match decl.script_type {
        ScriptType::Indicator => "indicator",
        ScriptType::Strategy => "strategy",
        ScriptType::Library => "library",
    }
    .to_owned();
    let declaration = DeclarationSummary {
        script_type,
        title: decl.title.clone(),
        short_title: decl.short_title.clone(),
        overlay: decl.overlay,
        pine_version: decl.pine_version,
        strategy_settings: decl
            .strategy
            .as_ref()
            .map(|s| StrategySettingsSnapshot::from_settings(s, 0)),
    };

    let inputs = compiled
        .input_schema
        .inputs
        .iter()
        .map(|inp| {
            let kind_str = match inp.kind {
                ValueType::Int => "int",
                ValueType::Float => "float",
                ValueType::Bool => "bool",
                ValueType::String => "string",
                ValueType::Color => "color",
                ValueType::Time => "time",
                _ => "other",
            };
            let is_source = matches!(inp.default_value, InputValue::Source(_));
            let kind = if is_source { "source" } else { kind_str }.to_owned();
            let control = match inp.control {
                InputControl::Standard => "standard",
                InputControl::Price => "price",
                InputControl::Symbol => "symbol",
                InputControl::Timeframe => "timeframe",
                InputControl::Session => "session",
                InputControl::TextArea => "text_area",
            }
            .to_owned();
            let has_options = inp.options.as_ref().is_some_and(|o| !o.is_empty());
            let sweepable = matches!(inp.control, InputControl::Standard | InputControl::Price)
                && (matches!(inp.kind, ValueType::Int | ValueType::Float | ValueType::Bool)
                    || is_source
                    || (matches!(inp.kind, ValueType::String) && has_options));
            InputDefRecord {
                id: inp.id.clone(),
                kind,
                control,
                title: inp.title.clone(),
                tooltip: inp.tooltip.clone(),
                group: inp.group.clone(),
                inline: inp.inline.clone(),
                default_value: input_value_to_json(&inp.default_value),
                min: inp.min_value,
                max: inp.max_value,
                step: inp.step,
                options: inp
                    .options
                    .as_ref()
                    .map(|opts| opts.iter().map(input_value_to_json).collect()),
                option_titles: inp.option_titles.clone(),
                sweepable,
            }
        })
        .collect();

    let acceleration = match lower_program(&compiled) {
        Ok(flat) => {
            let mut ta_set = BTreeSet::new();
            for op in &flat.ta_ops {
                ta_set.insert(format!("{op:?}"));
            }
            AccelerationDiagnostics {
                flat_ir_supported: true,
                cuda_supported: true,
                execution_tier: "cuda_or_flat_cpu".to_owned(),
                fallback_reason: None,
                fallback_message: None,
                optimization_hint: None,
                num_instrs: flat.instrs.len(),
                num_regs: flat.num_regs,
                num_vars: flat.num_vars,
                num_ta_ops: flat.ta_ops.len(),
                ta_ops_used: ta_set.into_iter().collect(),
                stripped_visuals: flat.stripped_visuals,
                param_count: flat.params.len(),
            }
        }
        Err(reason) => {
            let msg = reason.to_string();
            let hint = hint_for_fallback(&reason).to_owned();
            AccelerationDiagnostics {
                flat_ir_supported: false,
                cuda_supported: false,
                execution_tier: "upstream_cpu_fallback".to_owned(),
                fallback_reason: Some(reason),
                fallback_message: Some(msg),
                optimization_hint: Some(hint),
                num_instrs: 0,
                num_regs: 0,
                num_vars: 0,
                num_ta_ops: 0,
                ta_ops_used: Vec::new(),
                stripped_visuals: 0,
                param_count: 0,
            }
        }
    };

    ScriptIntrospection {
        valid,
        diagnostics,
        declaration,
        inputs,
        acceleration,
    }
}
