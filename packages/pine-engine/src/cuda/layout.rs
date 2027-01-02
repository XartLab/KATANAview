// SPDX-License-Identifier: AGPL-3.0-only
//! GPU SoA（Structure of Arrays）数据排布、参数表编码与显存自动分批计算。

use std::collections::HashMap;
use std::ops::Range;

use crate::cpu::{BacktestResult, ExecutionPath, RuinInfo};
use crate::ir::{Bar, FlatProgram, NO_STR, ParamBinding, ParamValue, SourceField};
use serde::{Deserialize, Serialize};

/// 标量值类型标签（CPU 编码与 CUDA C++ `KVal.tag` 共享同一定义）。
pub const TAG_NA: u8 = 0;
pub const TAG_INT: u8 = 1;
pub const TAG_FLOAT: u8 = 2;
pub const TAG_BOOL: u8 = 3;
pub const TAG_STR: u8 = 4;

/// GPU 共享只读 K 线 SoA 缓冲（跨所有参数线程广播读取，L1/L2 命中率最大化）。
#[derive(Clone, Debug)]
pub struct GpuBarArrays {
    pub len: usize,
    pub open_time: Vec<i64>,
    pub close_time: Vec<i64>,
    pub open: Vec<f64>,
    pub high: Vec<f64>,
    pub low: Vec<f64>,
    pub close: Vec<f64>,
    pub volume: Vec<f64>,
}

impl GpuBarArrays {
    pub fn from_bars(bars: &[Bar]) -> Self {
        let len = bars.len();
        let mut open_time = Vec::with_capacity(len);
        let mut close_time = Vec::with_capacity(len);
        let mut open = Vec::with_capacity(len);
        let mut high = Vec::with_capacity(len);
        let mut low = Vec::with_capacity(len);
        let mut close = Vec::with_capacity(len);
        let mut volume = Vec::with_capacity(len);
        for b in bars {
            open_time.push(b.open_time);
            close_time.push(b.close_time);
            open.push(b.open);
            high.push(b.high);
            low.push(b.low);
            close.push(b.close);
            volume.push(b.volume);
        }
        Self {
            len,
            open_time,
            close_time,
            open,
            high,
            low,
            close,
            volume,
        }
    }

    pub fn total_bytes(&self) -> usize {
        self.len * (2 * std::mem::size_of::<i64>() + 5 * std::mem::size_of::<f64>())
    }
}

/// GPU 批量参数表（纯 SoA：`slot_idx * batch_len + tid`，保证 warp 合并访存）。
/// 参数以 kernel 参数指针传入，不烘焙进源码，改参数网格绝不触发 NVRTC 重编。
#[derive(Clone, Debug)]
pub struct GpuParamTable {
    pub num_slots: usize,
    pub batch_len: usize,
    pub f64_vals: Vec<f64>,
    pub i64_vals: Vec<i64>,
    pub tags: Vec<u8>,
    /// 对应 `SourceField` 参数的源字段编码（`0..=8`，非 Source 参数为 `0xFF`）。
    pub source_codes: Vec<u8>,
    /// 若某组参数出现未驻留的动态字符串，标记对应 `tid` 需走 CPU 回退。
    pub host_fallback_mask: Vec<bool>,
}

pub fn source_field_code(f: SourceField) -> u8 {
    match f {
        SourceField::Open => 0,
        SourceField::High => 1,
        SourceField::Low => 2,
        SourceField::Close => 3,
        SourceField::Volume => 4,
        SourceField::Hl2 => 5,
        SourceField::Hlc3 => 6,
        SourceField::Ohlc4 => 7,
        SourceField::Hlcc4 => 8,
    }
}

impl GpuParamTable {
    pub fn build(flat: &FlatProgram, param_sets: &[Vec<ParamBinding>]) -> Self {
        let num_slots = flat.params.len();
        let batch_len = param_sets.len();
        let total = num_slots * batch_len;
        let mut f64_vals = vec![0.0_f64; total];
        let mut i64_vals = vec![0_i64; total];
        let mut tags = vec![TAG_NA; total];
        let mut source_codes = vec![0xFF_u8; total];
        let mut host_fallback_mask = vec![false; batch_len];

        let mut str_to_id: HashMap<&str, u16> = HashMap::with_capacity(flat.strings.len());
        for (i, s) in flat.strings.iter().enumerate() {
            str_to_id.insert(s.as_str(), i as u16);
        }

        let mut slot_by_id: HashMap<&str, usize> = HashMap::with_capacity(num_slots);
        for (i, slot) in flat.params.iter().enumerate() {
            slot_by_id.insert(slot.id.as_str(), i);
        }

        for (tid, bindings) in param_sets.iter().enumerate() {
            // 先填默认值
            for (slot_idx, slot) in flat.params.iter().enumerate() {
                let off = slot_idx * batch_len + tid;
                encode_param_value(
                    &slot.default,
                    &str_to_id,
                    off,
                    &mut f64_vals,
                    &mut i64_vals,
                    &mut tags,
                    &mut source_codes,
                    &mut host_fallback_mask[tid],
                );
            }
            // 再覆盖本组绑定
            for b in bindings {
                if let Some(&slot_idx) = slot_by_id.get(b.id.as_str()) {
                    let off = slot_idx * batch_len + tid;
                    encode_param_value(
                        &b.value,
                        &str_to_id,
                        off,
                        &mut f64_vals,
                        &mut i64_vals,
                        &mut tags,
                        &mut source_codes,
                        &mut host_fallback_mask[tid],
                    );
                }
            }
        }

        Self {
            num_slots,
            batch_len,
            f64_vals,
            i64_vals,
            tags,
            source_codes,
            host_fallback_mask,
        }
    }

    /// 按本批次整型参数最大值动态估算 `ta.*` 环形窗口容量，既省显存又避免溢出回退。
    pub fn recommended_ta_ring_cap(&self, flat: &FlatProgram) -> usize {
        if flat.ta_ops.is_empty() {
            return 1;
        }
        let mut max_len: i64 = 64;
        for (i, &tag) in self.tags.iter().enumerate() {
            if tag == TAG_INT {
                let v = self.i64_vals[i];
                if v > max_len && v <= 4096 {
                    max_len = v;
                }
            }
        }
        // 留出 pivot left+right 等双窗口余量，并向上取整到 32 的倍数
        let needed = (max_len as usize).saturating_mul(2).clamp(64, 4096);
        needed.div_ceil(32) * 32
    }
}

#[allow(clippy::too_many_arguments)]
fn encode_param_value(
    val: &ParamValue,
    str_to_id: &HashMap<&str, u16>,
    off: usize,
    f64_vals: &mut [f64],
    i64_vals: &mut [i64],
    tags: &mut [u8],
    source_codes: &mut [u8],
    fallback: &mut bool,
) {
    source_codes[off] = 0xFF;
    match val {
        ParamValue::Int(n) => {
            tags[off] = TAG_INT;
            i64_vals[off] = *n;
            f64_vals[off] = *n as f64;
        }
        ParamValue::Float(f) => {
            tags[off] = if f.is_nan() { TAG_NA } else { TAG_FLOAT };
            f64_vals[off] = *f;
            i64_vals[off] = 0;
        }
        ParamValue::Bool(b) => {
            tags[off] = TAG_BOOL;
            i64_vals[off] = if *b { 1 } else { 0 };
            f64_vals[off] = 0.0;
        }
        ParamValue::String(s) => {
            if let Some(&id) = str_to_id.get(s.as_str()) {
                tags[off] = TAG_STR;
                i64_vals[off] = id as i64;
                f64_vals[off] = 0.0;
            } else {
                tags[off] = TAG_STR;
                i64_vals[off] = NO_STR as i64;
                *fallback = true;
            }
        }
        ParamValue::Source(sf) => {
            tags[off] = TAG_FLOAT;
            source_codes[off] = source_field_code(*sf);
            i64_vals[off] = 0;
            f64_vals[off] = 0.0;
        }
    }
}

/// GPU 核函数写回的每组参数回测汇总（`#[repr(C)]`，与 CUDA C++ `GpuSummary` 逐字节对齐）。
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct GpuSummary {
    pub initial_capital: f64,
    pub net_profit: f64,
    pub open_profit: f64,
    pub final_equity: f64,
    pub max_drawdown: f64,
    pub max_drawdown_percent: f64,
    pub closed_trade_drawdown: f64,
    pub max_runup: f64,
    pub max_runup_percent: f64,
    pub gross_profit: f64,
    pub gross_loss: f64,
    pub ruin_short: f64,
    pub ruin_time: i64,
    pub ruin_bar: i32,
    pub closed_trades_count: u32,
    pub open_trades_count: u32,
    pub win_trades: u32,
    pub loss_trades: u32,
    pub overflowed: u32,
}

#[cfg(feature = "cuda")]
unsafe impl cudarc::driver::DeviceRepr for GpuSummary {}
#[cfg(feature = "cuda")]
unsafe impl cudarc::driver::ValidAsZeroBits for GpuSummary {}

impl GpuSummary {
    pub fn to_backtest_result(&self, path: ExecutionPath) -> BacktestResult {
        let ruin = if self.ruin_bar >= 0 {
            Some(RuinInfo {
                bar: self.ruin_bar as usize,
                time: self.ruin_time,
                short: self.ruin_short,
            })
        } else {
            None
        };
        BacktestResult {
            execution_path: path,
            initial_capital: self.initial_capital,
            net_profit: self.net_profit,
            open_profit: self.open_profit,
            final_equity: self.final_equity,
            max_drawdown: self.max_drawdown,
            max_drawdown_percent: self.max_drawdown_percent,
            closed_trade_drawdown: self.closed_trade_drawdown,
            max_runup: self.max_runup,
            max_runup_percent: self.max_runup_percent,
            closed_trades_count: self.closed_trades_count as usize,
            open_trades_count: self.open_trades_count as usize,
            win_trades: self.win_trades as usize,
            loss_trades: self.loss_trades as usize,
            gross_profit: self.gross_profit,
            gross_loss: self.gross_loss,
            ruin,
            trades: Vec::new(),
            open_trades: Vec::new(),
            rejected_entries: Vec::new(),
            equity_curve: Vec::new(),
        }
    }
}

/// 按策略 `pyramiding` 特化的 GPU 撮合槽位容量（保持零堆分配，溢出时 `overflowed=1` 触发 CPU 回退）。
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct GpuBrokerCaps {
    pub open_cap: usize,
    pub order_cap: usize,
    pub binding_cap: usize,
}

impl GpuBrokerCaps {
    pub fn for_program(flat: &FlatProgram) -> Self {
        let pyr = flat.settings.pyramiding.max(1);
        if pyr <= 4 {
            Self {
                open_cap: (pyr + 3).clamp(4, 16),
                order_cap: 16,
                binding_cap: 8,
            }
        } else {
            Self {
                open_cap: (pyr + 4).clamp(16, 128),
                order_cap: 64,
                binding_cap: (pyr + 4).clamp(16, 128),
            }
        }
    }

    /// 单个 `TaSlotState` 的固定字节大小（与 `kernel-prelude.cu` `static_assert` 对齐）。
    pub const TA_SLOT_STATE_BYTES: usize = 128;

    /// 每线程 `GpuBroker` 在全局显存竞技场中的对齐步长（8 字节对齐，编译期由 `static_assert(sizeof(GpuBroker) <= GPU_BROKER_STRIDE)` 兜底）。
    pub fn broker_stride_bytes(self) -> usize {
        // GpuOpenTrade = 40 B, GpuOrder = 72 + 8 * binding_cap B, 标量与风控字段 <= 384 B
        let raw = 512 + self.open_cap * 48 + self.order_cap * (88 + self.binding_cap * 8);
        raw.div_ceil(16) * 16
    }

    /// 保守估计单线程 `GpuBroker` 在全局显存中的字节占用（含对齐余量）。
    pub fn estimated_broker_bytes(self) -> usize {
        self.broker_stride_bytes()
    }
}

/// 单次批量扫参的显存占用明细与分批规划。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct VramBatchPlan {
    pub free_vram_bytes: usize,
    pub budget_bytes: usize,
    pub shared_bars_bytes: usize,
    pub bytes_per_thread: usize,
    pub ta_ring_cap: usize,
    pub hist_cap: usize,
    pub broker_caps: GpuBrokerCaps,
    pub max_batch_params: usize,
    pub batches: Vec<Range<usize>>,
}

/// 默认变量历史深度（仅当 `flat.history_sources` 非空时分配；越界时 fail-closed 回退 CPU）。
pub const DEFAULT_GPU_HIST_CAP: usize = 256;

/// 计算满足显存预算的分批方案（保证 100,000 根 K 线 × 10,000 组参数在 12 GB 显存内零 OOM）。
pub fn plan_vram_batches(
    flat: &FlatProgram,
    num_bars: usize,
    num_params: usize,
    ta_ring_cap: usize,
    hist_cap: usize,
    free_vram_bytes: usize,
    safety_ratio: f64,
) -> VramBatchPlan {
    let broker_caps = GpuBrokerCaps::for_program(flat);
    let shared_bars_bytes = num_bars * 56;
    let ta_slots = flat.ta_ops.len();
    let hist_slots = flat.history_sources.len();
    let param_slots = flat.params.len();

    // 每线程显存工作区：
    // - 参数 SoA：param_slots * (8 + 8 + 1 + 1) ≈ param_slots * 24 B
    // - TA 环形缓冲（双槽兼容 stoch/pivot 等双数组）：ta_slots * ta_ring_cap * 16 B + ta_slots * 128 B
    // - 变量历史环形缓冲：hist_slots * hist_cap * 24 B
    // - 撮合状态：broker_caps.estimated_broker_bytes()
    // - 输出汇总：size_of::<GpuSummary>()
    let per_thread_param = param_slots * 24;
    let per_thread_ta = ta_slots * (ta_ring_cap * 16 + 128);
    let per_thread_hist = hist_slots * hist_cap * 24;
    let per_thread_broker = broker_caps.estimated_broker_bytes();
    let per_thread_summary = std::mem::size_of::<GpuSummary>();
    let bytes_per_thread =
        (per_thread_param + per_thread_ta + per_thread_hist + per_thread_broker + per_thread_summary)
            .max(256);

    let clamped_ratio = safety_ratio.clamp(0.10, 0.90);
    let budget_bytes = ((free_vram_bytes as f64) * clamped_ratio) as usize;
    let usable_for_threads = budget_bytes.saturating_sub(shared_bars_bytes);
    let raw_max = (usable_for_threads / bytes_per_thread).max(1);
    // 向 32（warp 大小）向下对齐，若不足 32 则保持 raw_max
    let max_batch_params = if raw_max >= 32 {
        (raw_max / 32) * 32
    } else {
        raw_max
    }
    .min(num_params.max(1));

    let mut batches = Vec::new();
    let mut start = 0usize;
    while start < num_params {
        let end = (start + max_batch_params).min(num_params);
        batches.push(start..end);
        start = end;
    }

    VramBatchPlan {
        free_vram_bytes,
        budget_bytes,
        shared_bars_bytes,
        bytes_per_thread,
        ta_ring_cap,
        hist_cap,
        broker_caps,
        max_batch_params,
        batches,
    }
}
