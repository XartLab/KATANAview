// SPDX-License-Identifier: AGPL-3.0-only
//! Raw WebAssembly linear-memory ABI (no wasm-bindgen, no JSON serialization).

use crate::instances::{FootprintPalette, PackConfig, pack_footprint_instances};
use crate::{BarRule, OrderflowEngine, TradeEvent};

/// Stride of each packed trade in `of_push_batch`: `[time_ms, price, qty, side]`.
pub const TRADE_STRIDE: usize = 4;
/// Stride of each bar summary written to `summary_buf`: 12 f64 values per bar.
pub const BAR_SUMMARY_STRIDE: usize = 12;

pub struct Handle {
    engine: OrderflowEngine,
    summary_buf: Vec<f64>,
    instance_buf: Vec<f32>,
}

fn decode_rule(rule_kind: u32, param_a: f64, param_b: f64) -> Option<BarRule> {
    match rule_kind {
        0 => (param_a.is_finite() && param_a >= 1.0).then_some(BarRule::Time { ms: param_a as i64 }),
        1 => (param_a.is_finite() && param_a >= 1.0).then_some(BarRule::Tick { trades: param_a as u32 }),
        2 => (param_a.is_finite() && param_a > 0.0).then_some(BarRule::Volume { volume: param_a }),
        3 => (param_a.is_finite() && param_a > 0.0).then_some(BarRule::Delta { delta: param_a }),
        4 => (param_a.is_finite() && param_a >= 1.0).then_some(BarRule::Range { ticks: param_a as i64 }),
        5 => (param_a.is_finite() && param_a >= 1.0).then_some(BarRule::Renko { ticks: param_a as i64 }),
        6 => (param_a.is_finite() && param_a >= 1.0 && param_b.is_finite() && param_b >= 1.0).then_some(
            BarRule::Reversal {
                probe: param_a as i64,
                value: param_b as i64,
            },
        ),
        7 => Some(BarRule::Trades { merge: param_a >= 0.5 }),
        _ => None,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn of_alloc_f64(count: u32) -> *mut f64 {
    let mut buf = Vec::<f64>::with_capacity(count as usize);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must have been allocated by `of_alloc_f64` with the same `count`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_free_f64(ptr: *mut f64, count: u32) {
    if !ptr.is_null() {
        // SAFETY: Caller guarantees `ptr` came from `of_alloc_f64(count)` and is freed once.
        drop(unsafe { Vec::from_raw_parts(ptr, 0, count as usize) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn of_new(rule_kind: u32, param_a: f64, param_b: f64, tick_size: f64, va_ratio: f64) -> *mut Handle {
    let Some(rule) = decode_rule(rule_kind, param_a, param_b) else {
        return std::ptr::null_mut();
    };
    match OrderflowEngine::new(rule, tick_size, va_ratio) {
        Some(engine) => Box::into_raw(Box::new(Handle {
            engine,
            summary_buf: Vec::new(),
            instance_buf: Vec::new(),
        })),
        None => std::ptr::null_mut(),
    }
}

/// # Safety
/// `handle` must be a valid pointer returned by `of_new` and not previously dropped.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_drop(handle: *mut Handle) {
    if !handle.is_null() {
        // SAFETY: Exclusive ownership transferred back from host via `of_drop`.
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// Pushes a packed batch of `trade_count` trades (`[time_ms, price, qty, side] * trade_count`).
/// Returns the first bar index modified by this batch.
///
/// # Safety
/// `handle` must be valid, and `trades_ptr` must point to `trade_count * 4` readable `f64` values.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_push_batch(handle: *mut Handle, trades_ptr: *const f64, trade_count: u32) -> u32 {
    if handle.is_null() || (trade_count > 0 && trades_ptr.is_null()) {
        return 0;
    }
    // SAFETY: Caller guarantees valid live handle and readable flat slice of `trade_count * 4` f64s.
    let h = unsafe { &mut *handle };
    let n = trade_count as usize;
    let raw = if n == 0 {
        &[][..]
    } else {
        // SAFETY: Bounded slice verified non-null with `n * TRADE_STRIDE` elements.
        unsafe { std::slice::from_raw_parts(trades_ptr, n * TRADE_STRIDE) }
    };

    let mut batch = Vec::with_capacity(n);
    for chunk in raw.chunks_exact(TRADE_STRIDE) {
        let side = if chunk[3] > 0.5 {
            1_i8
        } else if chunk[3] < -0.5 {
            -1_i8
        } else {
            0_i8
        };
        batch.push(TradeEvent {
            time_ms: chunk[0],
            price: chunk[1],
            qty: chunk[2],
            side,
        });
    }
    let first_changed = h.engine.push_batch(&batch);
    h.sync_summary();
    first_changed as u32
}

impl Handle {
    fn sync_summary(&mut self) {
        let bars = self.engine.bars();
        self.summary_buf.clear();
        self.summary_buf.reserve(bars.len() * BAR_SUMMARY_STRIDE);
        for bar in bars {
            self.summary_buf.extend_from_slice(&[
                bar.open_time_ms as f64,
                bar.close_time_ms as f64,
                bar.open_tick as f64,
                bar.high_tick as f64,
                bar.low_tick as f64,
                bar.close_tick as f64,
                bar.volume,
                bar.buy_vol,
                bar.sell_vol,
                bar.delta,
                bar.poc_tick.map_or(f64::NAN, |v| v as f64),
                bar.trades as f64,
            ]);
        }
    }
}

/// # Safety
/// `handle` must be a valid pointer returned by `of_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_bar_count(handle: *const Handle) -> u32 {
    if handle.is_null() {
        return 0;
    }
    // SAFETY: Shared read access while single-threaded WASM host queries state.
    unsafe { &*handle }.engine.bars().len() as u32
}

/// # Safety
/// `handle` must be a valid pointer returned by `of_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_bars_summary_ptr(handle: *const Handle) -> *const f64 {
    if handle.is_null() {
        return std::ptr::null();
    }
    // SAFETY: Pointer remains valid until the next mutating call on `handle`.
    unsafe { &*handle }.summary_buf.as_ptr()
}

/// # Safety
/// `handle` must be a valid pointer returned by `of_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_bars_summary_len(handle: *const Handle) -> u32 {
    if handle.is_null() {
        return 0;
    }
    // SAFETY: Shared read access to cached summary buffer length.
    unsafe { &*handle }.summary_buf.len() as u32
}

/// Packs 16-float GPU footprint instances for bars `[from_bar, to_bar)` and returns float length.
///
/// # Safety
/// `handle` must be a valid pointer returned by `of_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_pack_instances(
    handle: *mut Handle,
    from_bar: u32,
    to_bar: u32,
    group_ticks: u32,
    base_price: f64,
    imbalance_ratio: f64,
    min_imbalance_vol: f64,
) -> u32 {
    if handle.is_null() {
        return 0;
    }
    // SAFETY: Exclusive mutable access to populate `instance_buf`.
    let h = unsafe { &mut *handle };
    let cfg = PackConfig {
        tick_size: h.engine.tick_size(),
        group_ticks: group_ticks.max(1) as i64,
        base_price,
        imbalance_ratio,
        min_imbalance_vol,
        palette: FootprintPalette::default(),
    };
    pack_footprint_instances(
        h.engine.bars(),
        from_bar as usize,
        to_bar as usize,
        &cfg,
        &mut h.instance_buf,
    ) as u32
}

/// # Safety
/// `handle` must be a valid pointer returned by `of_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn of_instances_ptr(handle: *const Handle) -> *const f32 {
    if handle.is_null() {
        return std::ptr::null();
    }
    // SAFETY: Pointer remains valid until the next `of_pack_instances` call.
    unsafe { &*handle }.instance_buf.as_ptr()
}
