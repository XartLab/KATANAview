// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 D：3+ 参数高维网格批量扫描与单遍滚动/锚定 Walk-Forward 样本外验证（#3957）。
//!
//! 设计要点：
//! 1. **编译一次、全折复用**：Pine 源码只解析/降级一次（CUDA PTX 由内容哈希全局缓存），
//!    N 维参数笛卡尔积在所有滚动窗口间复用同一份 `BacktestEngine`，无需重复编译。
//! 2. **严格不偷看未来（对齐阶段 P 的 P4 证明）**：每一折样本内优化只传入 `bars[train_start..train_end]`，
//!    引擎在物理上完全接触不到 `>= train_end` 的行情。
//! 3. **CPU 是裁判（Praxis 协议）**：网格加速后端（CUDA 或原生多线程 Flat IR CPU）负责批量筛选，
//!    但每一折选出的最优参数（以及可选 Top-K）与样本外 OOS 评估一律由上游规范 `Session` 复核定案。

use std::cmp::Ordering as CmpOrdering;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::cpu::{BacktestEngine, BacktestResult, ExecutionPath, run_upstream_reference};
use crate::cuda::runtime::{CudaRunConfig, run_batch_auto};
use crate::ir::{Bar, ParamBinding, ParamValue};

/// 高维参数网格默认轴数上限（覆盖常见 3–16 维策略参数空间）。
pub const MAX_GRID_AXES: usize = 16;
/// 高维参数网格默认最大组合数上限（对齐 #3957 十万级参数规模）。
pub const MAX_GRID_COMBINATIONS: usize = 100_000;

/// 阶段 D 网格展开与滚动验证的显式错误类型。
#[derive(Clone, Debug, Error, PartialEq)]
pub enum WalkForwardError {
    #[error("参数轴不能为空")]
    EmptyAxes,
    #[error("参数轴数量 {count} 超过上限 {max}")]
    TooManyAxes { count: usize, max: usize },
    #[error("第 {index} 条参数轴的 id 不能为空")]
    EmptyAxisId { index: usize },
    #[error("参数轴 `{id}` 重复出现")]
    DuplicateAxisId { id: String },
    #[error("参数轴 `{id}` 至少需要 1 个候选值")]
    EmptyAxisValues { id: String },
    #[error("参数网格组合总数 {requested} 超过上限 {max}")]
    TooManyCombinations { requested: usize, max: usize },
    #[error("参数网格组合总数发生整数溢出")]
    CombinationOverflow,
    #[error("滚动验证窗口配置非法：{0}")]
    InvalidWindowConfig(String),
    #[error("K 线数量不足：共有 {total_bars} 根，至少需要 {min_required} 根才能构成 1 折（train + purge + test）")]
    InsufficientBars {
        total_bars: usize,
        min_required: usize,
    },
    #[error("脚本不是策略（缺少 strategy() 声明），无法执行参数扫描或滚动验证")]
    NotAStrategy,
}

/// 单条参数轴（支持整数、浮点、布尔、字符串与行情源）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ParamAxis {
    pub id: String,
    pub values: Vec<ParamValue>,
}

/// 排序目标函数。
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ObjectiveMetric {
    /// 已平仓净盈亏（金额）。
    #[default]
    NetProfit,
    /// 总权益收益率（%）。
    ReturnPercent,
    /// 盈亏比（总盈利 / |总亏损|）。
    ProfitFactor,
    /// 收益回撤比（净盈亏 / |已平仓累计回撤|，Calmar 风格）。
    NetToClosedDrawdown,
    /// 收益率与逐根最大回撤百分比之比。
    ReturnToMaxDrawdown,
}

impl ObjectiveMetric {
    pub fn parse_str(s: &str) -> Option<Self> {
        match s {
            "net_profit" | "netProfit" => Some(Self::NetProfit),
            "return_percent" | "returnPercent" => Some(Self::ReturnPercent),
            "profit_factor" | "profitFactor" => Some(Self::ProfitFactor),
            "net_to_closed_drawdown" | "netToClosedDrawdown" | "calmar" => {
                Some(Self::NetToClosedDrawdown)
            }
            "return_to_max_drawdown" | "returnToMaxDrawdown" => Some(Self::ReturnToMaxDrawdown),
            _ => None,
        }
    }
}

/// 滚动验证切窗模式。
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WalkForwardMode {
    /// 固定长度训练窗按 `step_bars` 向前滑动：`[k*step, k*step + train)`。
    #[default]
    Rolling,
    /// 锚定起点 0 的扩展训练窗：`[0, train + k*step)`。
    Anchored,
}

impl WalkForwardMode {
    pub fn parse_str(s: &str) -> Option<Self> {
        match s {
            "rolling" => Some(Self::Rolling),
            "anchored" => Some(Self::Anchored),
            _ => None,
        }
    }
}

/// 样本外（OOS）窗口评估口径。
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OosEvaluationMode {
    /// 严格独立 OOS：仅传入 `bars[test_start..test_end]`，以初始本金重新独立回测（零跨窗持仓干扰）。
    #[default]
    Standalone,
    /// 预热连续 OOS（对齐决策记录 0065）：对选出的最优参数运行 `bars[train_start..test_end]`，
    /// 保持长周期指标状态连续，再严格截取 `exit_bar >= test_start` 的成交与 `[test_start, test_end)` 权益变化。
    ContinuousFromTrain,
}

impl OosEvaluationMode {
    pub fn parse_str(s: &str) -> Option<Self> {
        match s {
            "standalone" => Some(Self::Standalone),
            "continuous_from_train" | "continuousFromTrain" | "continuous" => {
                Some(Self::ContinuousFromTrain)
            }
            _ => None,
        }
    }
}

/// 高维网格扫描与排序配置。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridRankConfig {
    pub objective: ObjectiveMetric,
    /// 合格参数组合的最少平仓笔数门槛（默认 1，过滤零交易退化解）。
    pub min_trades: usize,
    /// 可选最大回撤百分比上限（正数，例如 `25.0` 表示最大回撤不超过 25%）。
    pub max_drawdown_percent: Option<f64>,
    /// 返回的 Top-K 排名数量（至少 1）。
    pub top_k: usize,
    /// 是否将 Top-K 胜出参数交由上游规范 `Session` 复核（默认 `true`，Praxis 仲裁原则）。
    pub verify_top_upstream: bool,
    /// 是否允许优先尝试 CUDA 后端（默认 `true`，无卡或未降级时透明回退多线程 CPU）。
    pub use_cuda: bool,
    /// 是否在报告中附带全部组合的紧凑结果数组（默认 `false` 以节省内存）。
    pub include_all_cells: bool,
    /// 最大允许组合数上限。
    pub max_combinations: usize,
    /// CUDA 调度参数（显存水位、块大小、Praxis 抽样仲裁等）。
    pub cuda_config: CudaRunConfig,
}

impl Default for GridRankConfig {
    fn default() -> Self {
        Self {
            objective: ObjectiveMetric::NetProfit,
            min_trades: 1,
            max_drawdown_percent: None,
            top_k: 10,
            verify_top_upstream: true,
            use_cuda: true,
            include_all_cells: false,
            max_combinations: MAX_GRID_COMBINATIONS,
            cuda_config: CudaRunConfig::default(),
        }
    }
}

/// 滚动验证配置。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WalkForwardConfig {
    pub mode: WalkForwardMode,
    pub oos_mode: OosEvaluationMode,
    /// 样本内训练窗长度（根数）。
    pub train_bars: usize,
    /// 样本外验证窗长度（根数）。
    pub test_bars: usize,
    /// 相邻两折步长（默认等于 `test_bars`，构成无重叠连续 OOS 拼接）。
    pub step_bars: Option<usize>,
    /// 训练窗与测试窗之间的隔离期根数（默认 0，防跨边界持仓/标签泄露）。
    pub purge_bars: usize,
    /// 可选最大折数上限。
    pub max_folds: Option<usize>,
    /// 每折样本内参数网格的筛选与排序配置。
    pub rank: GridRankConfig,
}

impl Default for WalkForwardConfig {
    fn default() -> Self {
        Self {
            mode: WalkForwardMode::Rolling,
            oos_mode: OosEvaluationMode::Standalone,
            train_bars: 500,
            test_bars: 200,
            step_bars: None,
            purge_bars: 0,
            max_folds: None,
            rank: GridRankConfig::default(),
        }
    }
}

/// 单窗口（IS 或 OOS）核心绩效摘要。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowSummary {
    pub initial_capital: f64,
    pub net_profit: f64,
    pub return_percent: f64,
    pub final_equity: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    pub closed_trade_drawdown: f64,
    pub closed_trades_count: usize,
    pub win_trades: usize,
    pub loss_trades: usize,
    pub gross_profit: f64,
    pub gross_loss: f64,
    pub profit_factor: f64,
    pub score: f64,
    pub verified_upstream: bool,
}

/// 全量网格扫描时的紧凑单元记录。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridCellCompact {
    pub combo_index: usize,
    pub net_profit: f64,
    pub return_percent: f64,
    pub closed_trades_count: usize,
    pub max_drawdown_percent: f64,
    pub closed_trade_drawdown: f64,
    pub score: f64,
    pub qualified: bool,
}

/// 排序后的单个参数组合候选。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridCandidate {
    pub combo_index: usize,
    pub params: Vec<ParamBinding>,
    pub metrics: WindowSummary,
    pub qualified: bool,
}

/// N 维参数网格扫描完整报告。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridSweepReport {
    pub axis_ids: Vec<String>,
    pub axis_sizes: Vec<usize>,
    pub total_combinations: usize,
    pub qualified_combinations: usize,
    pub backend: String,
    pub device_name: Option<String>,
    pub top: Vec<GridCandidate>,
    pub cells: Option<Vec<GridCellCompact>>,
    pub elapsed_ms: f64,
    pub cancelled: bool,
}

/// 单折样本内/样本外 K 线切片边界（左闭右开）。
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct WalkForwardFoldBounds {
    pub fold_index: usize,
    pub train_start: usize,
    pub train_end: usize,
    pub test_start: usize,
    pub test_end: usize,
}

/// 单折滚动验证输出。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WalkForwardFoldResult {
    pub bounds: WalkForwardFoldBounds,
    pub selected_combo_index: usize,
    pub selected_params: Vec<ParamBinding>,
    pub qualified_candidates: usize,
    pub is_metrics: WindowSummary,
    pub oos_metrics: WindowSummary,
    pub top_is_candidates: Vec<GridCandidate>,
    /// 本折 Walk-Forward Efficiency（单根 OOS 收益率 / 单根 IS 收益率；IS <= 0 时为 `None`）。
    pub fold_wfe: Option<f64>,
    pub backend: String,
    pub is_elapsed_ms: f64,
    pub oos_elapsed_ms: f64,
}

/// 跨折参数稳定性统计（衡量最优参数是否随滚动窗剧烈漂移）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ParamStabilityEntry {
    pub id: String,
    pub unique_values: usize,
    pub transitions: usize,
    pub stability_ratio: f64,
}

/// 完整滚动验证汇总报告。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WalkForwardReport {
    pub mode: WalkForwardMode,
    pub oos_mode: OosEvaluationMode,
    pub objective: ObjectiveMetric,
    pub axis_ids: Vec<String>,
    pub axis_sizes: Vec<usize>,
    pub total_combinations: usize,
    pub folds: Vec<WalkForwardFoldResult>,
    pub stitched_oos_net_profit: f64,
    /// 各折 OOS 复利拼接收益率（%）：`(∏(1 + r_k / 100) - 1) * 100`。
    pub stitched_oos_return_percent: f64,
    /// 拼接后的 OOS 归一化净值曲线最大回撤百分比（`>= 0.0`）。
    pub stitched_oos_max_drawdown_percent: f64,
    pub stitched_oos_trades: usize,
    pub stitched_oos_win_trades: usize,
    pub stitched_oos_loss_trades: usize,
    pub profitable_folds: usize,
    pub total_folds: usize,
    pub mean_is_return_percent: f64,
    pub mean_oos_return_percent: f64,
    /// 总体 Pardo Walk-Forward Efficiency（OOS 均根收益 / IS 均根收益；IS <= 0 时为 `None`）。
    pub walk_forward_efficiency: Option<f64>,
    pub parameter_stability: Vec<ParamStabilityEntry>,
    pub backend: String,
    pub device_name: Option<String>,
    pub compile_ms: f64,
    pub total_is_ms: f64,
    pub total_oos_ms: f64,
    pub total_ms: f64,
    pub cancelled: bool,
}

/// 展开任意维度参数轴（支持 3、4、5…16 维）的确定性笛卡尔积。
pub fn expand_cartesian_grid(
    axes: &[ParamAxis],
    max_combinations: usize,
) -> Result<Vec<Vec<ParamBinding>>, WalkForwardError> {
    if axes.is_empty() {
        return Err(WalkForwardError::EmptyAxes);
    }
    if axes.len() > MAX_GRID_AXES {
        return Err(WalkForwardError::TooManyAxes {
            count: axes.len(),
            max: MAX_GRID_AXES,
        });
    }

    let mut seen = HashSet::with_capacity(axes.len());
    let mut total: usize = 1;
    for (idx, axis) in axes.iter().enumerate() {
        if axis.id.trim().is_empty() {
            return Err(WalkForwardError::EmptyAxisId { index: idx });
        }
        if !seen.insert(axis.id.as_str()) {
            return Err(WalkForwardError::DuplicateAxisId {
                id: axis.id.clone(),
            });
        }
        if axis.values.is_empty() {
            return Err(WalkForwardError::EmptyAxisValues {
                id: axis.id.clone(),
            });
        }
        total = total
            .checked_mul(axis.values.len())
            .ok_or(WalkForwardError::CombinationOverflow)?;
        if total > max_combinations {
            return Err(WalkForwardError::TooManyCombinations {
                requested: total,
                max: max_combinations,
            });
        }
    }

    let mut out = Vec::with_capacity(total);
    let mut indices = vec![0usize; axes.len()];
    for _ in 0..total {
        let mut combo = Vec::with_capacity(axes.len());
        for (dim, axis) in axes.iter().enumerate() {
            combo.push(ParamBinding {
                id: axis.id.clone(),
                value: axis.values[indices[dim]].clone(),
            });
        }
        out.push(combo);

        // 末维优先递增（字典序展开）
        for dim in (0..axes.len()).rev() {
            indices[dim] += 1;
            if indices[dim] < axes[dim].values.len() {
                break;
            }
            indices[dim] = 0;
        }
    }
    Ok(out)
}

/// 生成滚动或锚定 Walk-Forward 的所有合法窗口边界。
pub fn generate_folds(
    total_bars: usize,
    cfg: &WalkForwardConfig,
) -> Result<Vec<WalkForwardFoldBounds>, WalkForwardError> {
    if cfg.train_bars == 0 {
        return Err(WalkForwardError::InvalidWindowConfig(
            "train_bars 必须 >= 1".to_owned(),
        ));
    }
    if cfg.test_bars == 0 {
        return Err(WalkForwardError::InvalidWindowConfig(
            "test_bars 必须 >= 1".to_owned(),
        ));
    }
    let step = cfg.step_bars.unwrap_or(cfg.test_bars);
    if step == 0 {
        return Err(WalkForwardError::InvalidWindowConfig(
            "step_bars 必须 >= 1".to_owned(),
        ));
    }
    let min_required = cfg
        .train_bars
        .checked_add(cfg.purge_bars)
        .and_then(|v| v.checked_add(cfg.test_bars))
        .ok_or_else(|| WalkForwardError::InvalidWindowConfig("窗口参数溢出".to_owned()))?;

    if total_bars < min_required {
        return Err(WalkForwardError::InsufficientBars {
            total_bars,
            min_required,
        });
    }

    let mut folds = Vec::new();
    let mut cursor = 0usize;
    while let Some(train_end) = cursor.checked_add(cfg.train_bars) {
        let Some(test_start) = train_end.checked_add(cfg.purge_bars) else {
            break;
        };
        let Some(test_end) = test_start.checked_add(cfg.test_bars) else {
            break;
        };
        if test_end > total_bars {
            break;
        }
        let train_start = match cfg.mode {
            WalkForwardMode::Rolling => cursor,
            WalkForwardMode::Anchored => 0,
        };
        folds.push(WalkForwardFoldBounds {
            fold_index: folds.len(),
            train_start,
            train_end,
            test_start,
            test_end,
        });
        if let Some(max_f) = cfg.max_folds
            && folds.len() >= max_f
        {
            break;
        }
        let Some(next_cursor) = cursor.checked_add(step) else {
            break;
        };
        cursor = next_cursor;
    }

    if folds.is_empty() {
        return Err(WalkForwardError::InsufficientBars {
            total_bars,
            min_required,
        });
    }
    Ok(folds)
}

fn compute_profit_factor(gross_profit: f64, gross_loss: f64) -> f64 {
    let loss_abs = gross_loss.abs();
    if loss_abs > 1e-12 {
        gross_profit / loss_abs
    } else if gross_profit > 1e-12 {
        // 无亏损但有盈利时给定有限高上限，避免 Inf 破坏 JSON 序列化与排序比较。
        1_000_000.0
    } else {
        0.0
    }
}

fn compute_return_percent(initial_capital: f64, final_equity: f64) -> f64 {
    if initial_capital.is_finite() && initial_capital.abs() > 1e-12 && final_equity.is_finite() {
        ((final_equity - initial_capital) / initial_capital) * 100.0
    } else {
        0.0
    }
}

fn score_summary(
    objective: ObjectiveMetric,
    net_profit: f64,
    return_percent: f64,
    profit_factor: f64,
    closed_trade_drawdown: f64,
    max_drawdown_percent: f64,
) -> f64 {
    let raw = match objective {
        ObjectiveMetric::NetProfit => net_profit,
        ObjectiveMetric::ReturnPercent => return_percent,
        ObjectiveMetric::ProfitFactor => profit_factor,
        ObjectiveMetric::NetToClosedDrawdown => {
            if net_profit > 0.0 {
                net_profit / closed_trade_drawdown.abs().max(1.0)
            } else {
                net_profit
            }
        }
        ObjectiveMetric::ReturnToMaxDrawdown => {
            if return_percent > 0.0 {
                return_percent / max_drawdown_percent.abs().max(0.1)
            } else {
                return_percent
            }
        }
    };
    if raw.is_finite() {
        raw
    } else {
        f64::NEG_INFINITY
    }
}

fn summary_from_result(
    res: &BacktestResult,
    objective: ObjectiveMetric,
    verified_upstream: bool,
) -> WindowSummary {
    let return_percent = compute_return_percent(res.initial_capital, res.final_equity);
    let profit_factor = compute_profit_factor(res.gross_profit, res.gross_loss);
    let score = score_summary(
        objective,
        res.net_profit,
        return_percent,
        profit_factor,
        res.closed_trade_drawdown,
        res.max_drawdown_percent,
    );
    WindowSummary {
        initial_capital: res.initial_capital,
        net_profit: res.net_profit,
        return_percent,
        final_equity: res.final_equity,
        max_drawdown: res.max_drawdown,
        max_drawdown_percent: res.max_drawdown_percent,
        closed_trade_drawdown: res.closed_trade_drawdown,
        closed_trades_count: res.closed_trades_count,
        win_trades: res.win_trades,
        loss_trades: res.loss_trades,
        gross_profit: res.gross_profit,
        gross_loss: res.gross_loss,
        profit_factor,
        score,
        verified_upstream,
    }
}

fn is_qualified(res: &BacktestResult, cfg: &GridRankConfig) -> bool {
    if !res.net_profit.is_finite() || !res.final_equity.is_finite() {
        return false;
    }
    if res.closed_trades_count < cfg.min_trades {
        return false;
    }
    if let Some(max_dd_pct) = cfg.max_drawdown_percent
        && res.max_drawdown_percent.abs() > max_dd_pct
    {
        return false;
    }
    true
}

fn cmp_candidate_desc(
    a_qual: bool,
    a_score: f64,
    a_net: f64,
    a_trades: usize,
    a_idx: usize,
    b_qual: bool,
    b_score: f64,
    b_net: f64,
    b_trades: usize,
    b_idx: usize,
) -> CmpOrdering {
    b_qual
        .cmp(&a_qual)
        .then_with(|| b_score.total_cmp(&a_score))
        .then_with(|| b_net.total_cmp(&a_net))
        .then_with(|| b_trades.cmp(&a_trades))
        .then_with(|| a_idx.cmp(&b_idx))
}

fn execute_batch_for_window(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    cfg: &GridRankConfig,
    cancel: &AtomicBool,
) -> (Vec<Option<BacktestResult>>, String, Option<String>, bool) {
    if cancel.load(Ordering::Relaxed) {
        return (vec![None; param_sets.len()], "cancelled".to_owned(), None, true);
    }
    if cfg.use_cuda && engine.is_flat_ir() && param_sets.len() >= 16 {
        let (results, report) =
            run_batch_auto(engine, bars, mintick, param_sets, &cfg.cuda_config);
        let device_name = report.device.as_ref().map(|d| d.name.clone());
        let cancelled = cancel.load(Ordering::Relaxed);
        return (
            results.into_iter().map(Some).collect(),
            report.backend_used,
            device_name,
            cancelled,
        );
    }

    let results = engine.run_batch_cpu_cancelable(
        bars,
        mintick,
        param_sets,
        cfg.cuda_config.cpu_threads,
        false,
        false,
        cancel,
    );
    let cancelled = cancel.load(Ordering::Relaxed) || results.iter().any(Option::is_none);
    let backend = if engine.is_flat_ir() {
        "flat_ir_cpu".to_owned()
    } else {
        "upstream_cpu_fallback".to_owned()
    };
    (results, backend, None, cancelled)
}

fn rank_results_and_verify_top(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    param_sets: &[Vec<ParamBinding>],
    raw_results: &[Option<BacktestResult>],
    cfg: &GridRankConfig,
) -> (Vec<GridCandidate>, usize, Option<Vec<GridCellCompact>>) {
    let mut ranked_entries: Vec<(usize, bool, WindowSummary)> = Vec::with_capacity(param_sets.len());
    let mut qualified_count = 0usize;
    let mut compact_cells = if cfg.include_all_cells {
        Some(Vec::with_capacity(param_sets.len()))
    } else {
        None
    };

    for (idx, maybe_res) in raw_results.iter().enumerate() {
        let Some(res) = maybe_res else {
            continue;
        };
        let qual = is_qualified(res, cfg);
        if qual {
            qualified_count += 1;
        }
        let summary = summary_from_result(
            res,
            cfg.objective,
            matches!(res.execution_path, ExecutionPath::UpstreamCpuFallback(_)),
        );
        if let Some(cells) = compact_cells.as_mut() {
            cells.push(GridCellCompact {
                combo_index: idx,
                net_profit: summary.net_profit,
                return_percent: summary.return_percent,
                closed_trades_count: summary.closed_trades_count,
                max_drawdown_percent: summary.max_drawdown_percent,
                closed_trade_drawdown: summary.closed_trade_drawdown,
                score: summary.score,
                qualified: qual,
            });
        }
        ranked_entries.push((idx, qual, summary));
    }

    ranked_entries.sort_by(|a, b| {
        cmp_candidate_desc(
            a.1,
            a.2.score,
            a.2.net_profit,
            a.2.closed_trades_count,
            a.0,
            b.1,
            b.2.score,
            b.2.net_profit,
            b.2.closed_trades_count,
            b.0,
        )
    });

    let keep = cfg.top_k.max(1).min(ranked_entries.len());
    let mut top = Vec::with_capacity(keep);
    for (idx, qual, mut summary) in ranked_entries.into_iter().take(keep) {
        if cfg.verify_top_upstream && !summary.verified_upstream {
            let verified = run_upstream_reference(
                &engine.compiled,
                bars,
                mintick,
                &param_sets[idx],
                false,
                false,
                ExecutionPath::FlatIrCpu,
            );
            summary = summary_from_result(&verified, cfg.objective, true);
        }
        top.push(GridCandidate {
            combo_index: idx,
            params: param_sets[idx].clone(),
            metrics: summary,
            qualified: qual,
        });
    }

    (top, qualified_count, compact_cells)
}

/// 在单段行情上对任意 3+ 维参数轴执行批量网格扫描、排序与 Top-K 上游复核。
pub fn sweep_grid_nd(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    axes: &[ParamAxis],
    cfg: &GridRankConfig,
    cancel: &AtomicBool,
) -> Result<GridSweepReport, WalkForwardError> {
    if !engine.is_strategy() {
        return Err(WalkForwardError::NotAStrategy);
    }
    let t0 = Instant::now();
    let param_sets = expand_cartesian_grid(axes, cfg.max_combinations)?;
    let axis_ids: Vec<String> = axes.iter().map(|a| a.id.clone()).collect();
    let axis_sizes: Vec<usize> = axes.iter().map(|a| a.values.len()).collect();
    let total_combinations = param_sets.len();

    let (raw_results, backend, device_name, cancelled) =
        execute_batch_for_window(engine, bars, mintick, &param_sets, cfg, cancel);
    let (top, qualified_combinations, cells) =
        rank_results_and_verify_top(engine, bars, mintick, &param_sets, &raw_results, cfg);

    Ok(GridSweepReport {
        axis_ids,
        axis_sizes,
        total_combinations,
        qualified_combinations,
        backend,
        device_name,
        top,
        cells,
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        cancelled,
    })
}

/// 计算单折 OOS 绩效与归一化权益序列（用于全折拼接最大回撤）。
/// 无论采用独立 OOS 还是连续预热 OOS，均直接调用上游规范 `Session`（Praxis 仲裁保证）。
fn evaluate_oos_fold(
    engine: &BacktestEngine,
    all_bars: &[Bar],
    mintick: Option<f64>,
    bounds: WalkForwardFoldBounds,
    params: &[ParamBinding],
    oos_mode: OosEvaluationMode,
    objective: ObjectiveMetric,
) -> (WindowSummary, Vec<f64>) {
    match oos_mode {
        OosEvaluationMode::Standalone => {
            let oos_bars = &all_bars[bounds.test_start..bounds.test_end];
            let res = run_upstream_reference(
                &engine.compiled,
                oos_bars,
                mintick,
                params,
                false,
                true,
                ExecutionPath::FlatIrCpu,
            );
            let summary = summary_from_result(&res, objective, true);
            let init = res.initial_capital.max(1e-12);
            let norm_curve: Vec<f64> = if res.equity_curve.is_empty() {
                vec![1.0 + summary.return_percent / 100.0]
            } else {
                res.equity_curve.iter().map(|&e| (e / init).max(0.0)).collect()
            };
            (summary, norm_curve)
        }
        OosEvaluationMode::ContinuousFromTrain => {
            let slice = &all_bars[bounds.train_start..bounds.test_end];
            let rel_test_start = bounds.test_start - bounds.train_start;
            let res = run_upstream_reference(
                &engine.compiled,
                slice,
                mintick,
                params,
                true,
                true,
                ExecutionPath::FlatIrCpu,
            );
            let base_equity = if rel_test_start > 0 && rel_test_start <= res.equity_curve.len() {
                res.equity_curve[rel_test_start - 1]
            } else {
                res.initial_capital
            };
            let oos_curve_slice = if rel_test_start < res.equity_curve.len() {
                &res.equity_curve[rel_test_start..]
            } else {
                &[]
            };
            let final_equity = oos_curve_slice.last().copied().unwrap_or(base_equity);

            let mut net_profit = 0.0_f64;
            let mut gross_profit = 0.0_f64;
            let mut gross_loss = 0.0_f64;
            let mut win_trades = 0usize;
            let mut loss_trades = 0usize;
            let mut closed_trades_count = 0usize;
            let mut closed_peak = 0.0_f64;
            let mut closed_trade_drawdown = 0.0_f64;
            for t in &res.trades {
                if t.exit_bar >= rel_test_start {
                    closed_trades_count += 1;
                    net_profit += t.profit;
                    if t.profit > 0.0 {
                        win_trades += 1;
                        gross_profit += t.profit;
                    } else if t.profit < 0.0 {
                        loss_trades += 1;
                        gross_loss += t.profit;
                    }
                    if net_profit > closed_peak {
                        closed_peak = net_profit;
                    }
                    let dd = net_profit - closed_peak;
                    if dd < closed_trade_drawdown {
                        closed_trade_drawdown = dd;
                    }
                }
            }

            let mut peak_eq = base_equity;
            let mut max_drawdown = 0.0_f64;
            let mut max_drawdown_percent = 0.0_f64;
            for &eq in oos_curve_slice {
                if eq > peak_eq {
                    peak_eq = eq;
                }
                let dd = peak_eq - eq;
                if dd > max_drawdown {
                    max_drawdown = dd;
                }
                if peak_eq > 1e-12 {
                    let dd_pct = (dd / peak_eq) * 100.0;
                    if dd_pct > max_drawdown_percent {
                        max_drawdown_percent = dd_pct;
                    }
                }
            }

            let return_percent = compute_return_percent(base_equity, final_equity);
            let profit_factor = compute_profit_factor(gross_profit, gross_loss);
            let score = score_summary(
                objective,
                net_profit,
                return_percent,
                profit_factor,
                closed_trade_drawdown,
                max_drawdown_percent,
            );
            let summary = WindowSummary {
                initial_capital: base_equity,
                net_profit,
                return_percent,
                final_equity,
                max_drawdown,
                max_drawdown_percent,
                closed_trade_drawdown,
                closed_trades_count,
                win_trades,
                loss_trades,
                gross_profit,
                gross_loss,
                profit_factor,
                score,
                verified_upstream: true,
            };
            let denom = base_equity.abs().max(1e-12);
            let norm_curve: Vec<f64> = if oos_curve_slice.is_empty() {
                vec![1.0 + return_percent / 100.0]
            } else {
                oos_curve_slice.iter().map(|&e| (e / denom).max(0.0)).collect()
            };
            (summary, norm_curve)
        }
    }
}

fn param_value_key(val: &ParamValue) -> String {
    match val {
        ParamValue::Int(n) => format!("i:{n}"),
        ParamValue::Float(f) => format!("f:{:.12}", f),
        ParamValue::Bool(b) => format!("b:{b}"),
        ParamValue::String(s) => format!("s:{s}"),
        ParamValue::Source(sf) => format!("src:{}", sf.as_str()),
    }
}

fn compute_parameter_stability(
    axes: &[ParamAxis],
    folds: &[WalkForwardFoldResult],
) -> Vec<ParamStabilityEntry> {
    let mut out = Vec::with_capacity(axes.len());
    for (dim, axis) in axes.iter().enumerate() {
        let mut unique = HashSet::new();
        let mut transitions = 0usize;
        let mut prev: Option<String> = None;
        for fold in folds {
            if let Some(binding) = fold.selected_params.get(dim) {
                let key = param_value_key(&binding.value);
                if let Some(ref p) = prev
                    && p != &key
                {
                    transitions += 1;
                }
                prev = Some(key.clone());
                unique.insert(key);
            }
        }
        let stability_ratio = if folds.len() >= 2 {
            1.0 - (transitions as f64) / ((folds.len() - 1) as f64)
        } else {
            1.0
        };
        out.push(ParamStabilityEntry {
            id: axis.id.clone(),
            unique_values: unique.len(),
            transitions,
            stability_ratio,
        });
    }
    out
}

/// 单遍运行完整滚动/锚定 Walk-Forward 验证（一次编译，多折批量寻优 + 上游样本外验证 + OOS 复利拼接）。
pub fn run_walk_forward(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    axes: &[ParamAxis],
    cfg: &WalkForwardConfig,
    cancel: &AtomicBool,
) -> Result<WalkForwardReport, WalkForwardError> {
    run_walk_forward_with_compile_ms(engine, bars, mintick, axes, cfg, cancel, 0.0)
}

/// 附带外部编译耗时记录的滚动验证入口（供 CLI 与 N-API 完整报告端到端耗时）。
pub fn run_walk_forward_with_compile_ms(
    engine: &BacktestEngine,
    bars: &[Bar],
    mintick: Option<f64>,
    axes: &[ParamAxis],
    cfg: &WalkForwardConfig,
    cancel: &AtomicBool,
    compile_ms: f64,
) -> Result<WalkForwardReport, WalkForwardError> {
    if !engine.is_strategy() {
        return Err(WalkForwardError::NotAStrategy);
    }
    let t_total = Instant::now();
    let param_sets = expand_cartesian_grid(axes, cfg.rank.max_combinations)?;
    let fold_bounds = generate_folds(bars.len(), cfg)?;
    let axis_ids: Vec<String> = axes.iter().map(|a| a.id.clone()).collect();
    let axis_sizes: Vec<usize> = axes.iter().map(|a| a.values.len()).collect();
    let total_combinations = param_sets.len();

    let mut folds_out = Vec::with_capacity(fold_bounds.len());
    let mut stitched_oos_net_profit = 0.0_f64;
    let mut stitched_equity_factor = 1.0_f64;
    let mut stitched_peak = 1.0_f64;
    let mut stitched_max_dd_pct = 0.0_f64;
    let mut stitched_oos_trades = 0usize;
    let mut stitched_oos_win_trades = 0usize;
    let mut stitched_oos_loss_trades = 0usize;
    let mut profitable_folds = 0usize;
    let mut sum_is_return = 0.0_f64;
    let mut sum_oos_return = 0.0_f64;
    let mut sum_is_ret_per_bar = 0.0_f64;
    let mut sum_oos_ret_per_bar = 0.0_f64;
    let mut total_is_ms = 0.0_f64;
    let mut total_oos_ms = 0.0_f64;
    let mut backend_seen: Option<String> = None;
    let mut device_name_seen: Option<String> = None;
    let mut cancelled = false;

    for bounds in fold_bounds {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        // 严格因果切片：IS 网格寻优仅能看到 `bars[train_start..train_end]`。
        let train_slice = &bars[bounds.train_start..bounds.train_end];
        let t_is = Instant::now();
        let (raw_results, fold_backend, fold_device, fold_cancelled) =
            execute_batch_for_window(engine, train_slice, mintick, &param_sets, &cfg.rank, cancel);
        let is_elapsed_ms = t_is.elapsed().as_secs_f64() * 1000.0;
        total_is_ms += is_elapsed_ms;

        if backend_seen.is_none() && fold_backend != "cancelled" {
            backend_seen = Some(fold_backend.clone());
        }
        if device_name_seen.is_none() {
            device_name_seen = fold_device;
        }
        if fold_cancelled {
            cancelled = true;
            break;
        }

        let (top_is_candidates, qualified_candidates, _) = rank_results_and_verify_top(
            engine,
            train_slice,
            mintick,
            &param_sets,
            &raw_results,
            &cfg.rank,
        );
        let Some(winner) = top_is_candidates.first() else {
            break;
        };

        let t_oos = Instant::now();
        let (oos_metrics, norm_curve) = evaluate_oos_fold(
            engine,
            bars,
            mintick,
            bounds,
            &winner.params,
            cfg.oos_mode,
            cfg.rank.objective,
        );
        let oos_elapsed_ms = t_oos.elapsed().as_secs_f64() * 1000.0;
        total_oos_ms += oos_elapsed_ms;

        let train_len = (bounds.train_end - bounds.train_start).max(1) as f64;
        let test_len = (bounds.test_end - bounds.test_start).max(1) as f64;
        let is_rpb = winner.metrics.return_percent / train_len;
        let oos_rpb = oos_metrics.return_percent / test_len;
        let fold_wfe = if is_rpb > 1e-12 {
            Some(oos_rpb / is_rpb)
        } else {
            None
        };

        stitched_oos_net_profit += oos_metrics.net_profit;
        stitched_oos_trades += oos_metrics.closed_trades_count;
        stitched_oos_win_trades += oos_metrics.win_trades;
        stitched_oos_loss_trades += oos_metrics.loss_trades;
        if oos_metrics.net_profit > 0.0 {
            profitable_folds += 1;
        }
        sum_is_return += winner.metrics.return_percent;
        sum_oos_return += oos_metrics.return_percent;
        sum_is_ret_per_bar += is_rpb;
        sum_oos_ret_per_bar += oos_rpb;

        // 拼接各折 OOS 归一化净值曲线并计算组合最大回撤
        for &rel_eq in &norm_curve {
            let stitched_eq = stitched_equity_factor * rel_eq;
            if stitched_eq > stitched_peak {
                stitched_peak = stitched_eq;
            }
            if stitched_peak > 1e-12 {
                let dd_pct = ((stitched_peak - stitched_eq) / stitched_peak) * 100.0;
                if dd_pct > stitched_max_dd_pct {
                    stitched_max_dd_pct = dd_pct;
                }
            }
        }
        let fold_mult = (1.0 + oos_metrics.return_percent / 100.0).max(0.0);
        stitched_equity_factor *= fold_mult;

        folds_out.push(WalkForwardFoldResult {
            bounds,
            selected_combo_index: winner.combo_index,
            selected_params: winner.params.clone(),
            qualified_candidates,
            is_metrics: winner.metrics.clone(),
            oos_metrics,
            top_is_candidates,
            fold_wfe,
            backend: fold_backend,
            is_elapsed_ms,
            oos_elapsed_ms,
        });
    }

    let total_folds = folds_out.len();
    let mean_is_return_percent = if total_folds > 0 {
        sum_is_return / (total_folds as f64)
    } else {
        0.0
    };
    let mean_oos_return_percent = if total_folds > 0 {
        sum_oos_return / (total_folds as f64)
    } else {
        0.0
    };
    let walk_forward_efficiency = if total_folds > 0 {
        let mean_is_rpb = sum_is_ret_per_bar / (total_folds as f64);
        let mean_oos_rpb = sum_oos_ret_per_bar / (total_folds as f64);
        if mean_is_rpb > 1e-12 {
            Some(mean_oos_rpb / mean_is_rpb)
        } else {
            None
        }
    } else {
        None
    };

    let parameter_stability = compute_parameter_stability(axes, &folds_out);
    let stitched_oos_return_percent = (stitched_equity_factor - 1.0) * 100.0;

    Ok(WalkForwardReport {
        mode: cfg.mode,
        oos_mode: cfg.oos_mode,
        objective: cfg.rank.objective,
        axis_ids,
        axis_sizes,
        total_combinations,
        folds: folds_out,
        stitched_oos_net_profit,
        stitched_oos_return_percent,
        stitched_oos_max_drawdown_percent: stitched_max_dd_pct,
        stitched_oos_trades,
        stitched_oos_win_trades,
        stitched_oos_loss_trades,
        profitable_folds,
        total_folds,
        mean_is_return_percent,
        mean_oos_return_percent,
        walk_forward_efficiency,
        parameter_stability,
        backend: backend_seen.unwrap_or_else(|| "none".to_owned()),
        device_name: device_name_seen,
        compile_ms,
        total_is_ms,
        total_oos_ms,
        total_ms: compile_ms + t_total.elapsed().as_secs_f64() * 1000.0,
        cancelled,
    })
}
