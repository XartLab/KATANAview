// SPDX-License-Identifier: AGPL-3.0-only
//! Praxis 可信计算基（TCB）CPU 抽样仲裁器：
//! GPU 输出视为 100% 不可信建议（untrusted advice），每批次必须经 CPU 确定性抽样核对；
//! 任一抽样指标偏离容差即 fail-closed 判废整批结果，并精确定位 `(param_idx, bar_idx)`。

use std::collections::BTreeSet;

use crate::cpu::{BacktestEngine, BacktestResult};
use crate::cuda::layout::GpuSummary;
use crate::ir::{Bar, ParamBinding};
use serde::{Deserialize, Serialize};

/// CPU 仲裁器配置。
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ArbiterConfig {
    /// 至少抽检的参数组数（默认 `min(N, max(8, N / 100))`）。
    pub min_samples: usize,
    /// 按总参数量比例抽检（默认 `0.01`，即 1%）。
    pub sample_ratio: f64,
    /// 必检收益/权益排名前 K 组（避免最优参数被 GPU 静默算错）。
    pub check_top_k: usize,
    /// 绝对浮点误差容忍上限（`--fmad=false` 双精度下默认 `1e-9`）。
    pub abs_tol: f64,
    /// 相对浮点误差容忍上限（默认 `1e-9`）。
    pub rel_tol: f64,
    /// 确定性抽样种子。
    pub seed: u64,
}

impl Default for ArbiterConfig {
    fn default() -> Self {
        Self {
            min_samples: 8,
            sample_ratio: 0.01,
            check_top_k: 4,
            abs_tol: 1e-9,
            rel_tol: 1e-9,
            seed: 0x5052_4158_4953_0001, // "PRAXIS\0\1"
        }
    }
}

/// 仲裁失败记录（精确定位出错的参数下标与首根偏离 K 线下标）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ArbiterMismatch {
    pub param_idx: usize,
    /// 若可逐根定位（如传入 GPU 权益曲线或通过前缀二分），给出首根偏离 K 线索引。
    pub first_diverging_bar: Option<usize>,
    pub field: String,
    pub gpu_value: f64,
    pub cpu_value: f64,
    pub abs_diff: f64,
}

/// 批次仲裁结论。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum ArbiterVerdict {
    Accepted {
        checked_indices: Vec<usize>,
        max_abs_err: f64,
    },
    Rejected {
        checked_indices: Vec<usize>,
        mismatch: ArbiterMismatch,
    },
}

impl ArbiterVerdict {
    pub fn is_accepted(&self) -> bool {
        matches!(self, Self::Accepted { .. })
    }
}

/// 确定性抽样：必含首尾、按 `net_profit` 与 `final_equity` 的前 `check_top_k`，再用确定性伪随机补齐。
pub fn select_sample_indices(summaries: &[GpuSummary], cfg: &ArbiterConfig) -> Vec<usize> {
    let n = summaries.len();
    if n == 0 {
        return Vec::new();
    }
    let ratio_target = ((n as f64) * cfg.sample_ratio).ceil() as usize;
    let target = cfg.min_samples.max(ratio_target).min(n);
    if target >= n {
        return (0..n).collect();
    }

    let mut chosen = BTreeSet::new();
    chosen.insert(0);
    chosen.insert(n - 1);

    // 必检净利最高的前 K 组与权益最高的前 K 组
    if cfg.check_top_k > 0 {
        let mut by_profit: Vec<usize> = (0..n).collect();
        by_profit.sort_by(|&a, &b| {
            summaries[b]
                .net_profit
                .total_cmp(&summaries[a].net_profit)
                .then_with(|| a.cmp(&b))
        });
        for &idx in by_profit.iter().take(cfg.check_top_k) {
            chosen.insert(idx);
        }

        let mut by_equity: Vec<usize> = (0..n).collect();
        by_equity.sort_by(|&a, &b| {
            summaries[b]
                .final_equity
                .total_cmp(&summaries[a].final_equity)
                .then_with(|| a.cmp(&b))
        });
        for &idx in by_equity.iter().take(cfg.check_top_k) {
            chosen.insert(idx);
        }
    }

    // 确定性 XorShift64 补齐剩余抽样配额
    let mut state = cfg.seed ^ (n as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    if state == 0 {
        state = 1;
    }
    let mut attempts = 0usize;
    while chosen.len() < target && attempts < n * 4 {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        chosen.insert((state as usize) % n);
        attempts += 1;
    }

    chosen.into_iter().collect()
}

fn within_tol(gpu: f64, cpu: f64, abs_tol: f64, rel_tol: f64) -> (bool, f64) {
    if gpu.is_nan() && cpu.is_nan() {
        return (true, 0.0);
    }
    if gpu.is_nan() || cpu.is_nan() || gpu.is_infinite() || cpu.is_infinite() {
        return (gpu == cpu, f64::INFINITY);
    }
    let diff = (gpu - cpu).abs();
    let scale = gpu.abs().max(cpu.abs());
    let ok = diff <= abs_tol.max(rel_tol * scale);
    (ok, diff)
}

/// 比对单组 GPU 汇总与 CPU TCB 参考结果，返回 `(最大绝对误差, 首个超差字段)`。
pub fn compare_summary(
    param_idx: usize,
    gpu: &GpuSummary,
    cpu: &BacktestResult,
    cfg: &ArbiterConfig,
) -> Result<f64, ArbiterMismatch> {
    // 整数计数与破产状态必须精确一致
    let int_checks: [(&str, i64, i64); 6] = [
        ("closed_trades_count", gpu.closed_trades_count as i64, cpu.closed_trades_count as i64),
        ("open_trades_count", gpu.open_trades_count as i64, cpu.open_trades_count as i64),
        ("win_trades", gpu.win_trades as i64, cpu.win_trades as i64),
        ("loss_trades", gpu.loss_trades as i64, cpu.loss_trades as i64),
        ("ruin_bar", gpu.ruin_bar as i64, cpu.ruin.as_ref().map_or(-1, |r| r.bar as i64)),
        ("ruin_time", gpu.ruin_time, cpu.ruin.as_ref().map_or(0, |r| r.time)),
    ];
    for (field, gv, cv) in int_checks {
        if gv != cv {
            return Err(ArbiterMismatch {
                param_idx,
                first_diverging_bar: None,
                field: field.to_owned(),
                gpu_value: gv as f64,
                cpu_value: cv as f64,
                abs_diff: (gv - cv).abs() as f64,
            });
        }
    }

    let float_checks: [(&str, f64, f64); 12] = [
        ("initial_capital", gpu.initial_capital, cpu.initial_capital),
        ("net_profit", gpu.net_profit, cpu.net_profit),
        ("open_profit", gpu.open_profit, cpu.open_profit),
        ("final_equity", gpu.final_equity, cpu.final_equity),
        ("max_drawdown", gpu.max_drawdown, cpu.max_drawdown),
        ("max_drawdown_percent", gpu.max_drawdown_percent, cpu.max_drawdown_percent),
        ("closed_trade_drawdown", gpu.closed_trade_drawdown, cpu.closed_trade_drawdown),
        ("max_runup", gpu.max_runup, cpu.max_runup),
        ("max_runup_percent", gpu.max_runup_percent, cpu.max_runup_percent),
        ("gross_profit", gpu.gross_profit, cpu.gross_profit),
        ("gross_loss", gpu.gross_loss, cpu.gross_loss),
        ("ruin_short", gpu.ruin_short, cpu.ruin.as_ref().map_or(0.0, |r| r.short)),
    ];
    let mut max_err = 0.0_f64;
    for (field, gv, cv) in float_checks {
        let (ok, diff) = within_tol(gv, cv, cfg.abs_tol, cfg.rel_tol);
        if !ok {
            return Err(ArbiterMismatch {
                param_idx,
                first_diverging_bar: None,
                field: field.to_owned(),
                gpu_value: gv,
                cpu_value: cv,
                abs_diff: diff,
            });
        }
        if diff > max_err {
            max_err = diff;
        }
    }
    Ok(max_err)
}

/// 当仲裁失败时，通过单参数前缀二分调用 `gpu_prefix_eval`（若提供）精确定位首根偏离 K 线下标 `bar_idx`。
pub fn locate_first_diverging_bar<F>(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    params: &[ParamBinding],
    param_idx: usize,
    cfg: &ArbiterConfig,
    mut gpu_prefix_eval: F,
) -> Option<usize>
where
    F: FnMut(&[Bar]) -> Option<GpuSummary>,
{
    if bars.is_empty() {
        return None;
    }
    let mut lo = 0usize;
    let mut hi = bars.len() - 1;
    let mut first_bad: Option<usize> = None;
    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        let prefix = &bars[..=mid];
        let Some(gpu_sub) = gpu_prefix_eval(prefix) else {
            break;
        };
        let cpu_sub = engine.run_single(prefix, mintick, params, false, false);
        if compare_summary(param_idx, &gpu_sub, &cpu_sub, cfg).is_err() {
            first_bad = Some(mid);
            if mid == 0 {
                break;
            }
            hi = mid - 1;
        } else {
            lo = mid + 1;
        }
    }
    first_bad
}

/// 对整批 GPU 输出执行 Praxis 抽样仲裁；任何超差立即 fail-closed 返回 `ArbiterVerdict::Rejected`。
pub fn verify_gpu_batch<F>(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    summaries: &[GpuSummary],
    cfg: &ArbiterConfig,
    mut gpu_prefix_eval: Option<F>,
) -> ArbiterVerdict
where
    F: FnMut(usize, &[Bar]) -> Option<GpuSummary>,
{
    let checked_indices = select_sample_indices(summaries, cfg);
    let mut max_abs_err = 0.0_f64;

    for &idx in &checked_indices {
        let gpu = &summaries[idx];
        // 已标记溢出的组由外层 CPU 重算，不计入 GPU 算错
        if gpu.overflowed != 0 {
            continue;
        }
        let cpu = engine.run_single(bars, mintick, &param_sets[idx], false, false);
        match compare_summary(idx, gpu, &cpu, cfg) {
            Ok(err) => {
                if err > max_abs_err {
                    max_abs_err = err;
                }
            }
            Err(mut mismatch) => {
                if let Some(ref mut eval) = gpu_prefix_eval {
                    mismatch.first_diverging_bar = locate_first_diverging_bar(
                        engine,
                        bars,
                        mintick,
                        &param_sets[idx],
                        idx,
                        cfg,
                        |prefix| eval(idx, prefix),
                    );
                }
                return ArbiterVerdict::Rejected {
                    checked_indices,
                    mismatch,
                };
            }
        }
    }

    ArbiterVerdict::Accepted {
        checked_indices,
        max_abs_err,
    }
}
