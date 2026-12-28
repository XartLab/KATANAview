// SPDX-License-Identifier: AGPL-3.0-only
//! Raw WebAssembly linear-memory ABI for `@katanaview/book-wasm`.

use crate::book::{DepthDiff, OrderBook};
use crate::heat_tiles::{HEAT_ROWS, HEAT_TILE_COLUMNS, HeatTileGrid};

pub const DIFF_STRIDE: usize = 3;

pub struct Handle {
    book: OrderBook,
    grid: HeatTileGrid,
    dirty_meta: Vec<f64>,
}

#[unsafe(no_mangle)]
pub extern "C" fn bk_alloc_f64(count: u32) -> *mut f64 {
    let mut buf = Vec::<f64>::with_capacity(count as usize);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr` must have been returned by `bk_alloc_f64(count)` and freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bk_free_f64(ptr: *mut f64, count: u32) {
    if !ptr.is_null() {
        // SAFETY: Caller passes original pointer & capacity from `bk_alloc_f64`.
        drop(unsafe { Vec::from_raw_parts(ptr, 0, count as usize) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn bk_new(tick_size: f64, column_ms: f64, max_spans: u32) -> *mut Handle {
    let (Some(book), Some(grid)) = (
        OrderBook::new(tick_size),
        HeatTileGrid::new(column_ms as i64, max_spans.max(1) as usize),
    ) else {
        return std::ptr::null_mut();
    };
    Box::into_raw(Box::new(Handle {
        book,
        grid,
        dirty_meta: Vec::new(),
    }))
}

/// # Safety
/// `handle` must be a live pointer returned by `bk_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bk_drop(handle: *mut Handle) {
    if !handle.is_null() {
        // SAFETY: Exclusive ownership returned to Rust for deallocation.
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// Applies `count` packed diffs (`[side, price, qty] * count`).
///
/// # Safety
/// `handle` must be valid and `diffs_ptr` must cover `count * 3` readable `f64`s.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bk_apply_diffs(handle: *mut Handle, diffs_ptr: *const f64, count: u32, clear: u32) {
    if handle.is_null() || (count > 0 && diffs_ptr.is_null()) {
        return;
    }
    // SAFETY: Caller guarantees live handle and bounded slice of `count * 3` f64s.
    let h = unsafe { &mut *handle };
    if clear != 0 {
        h.book.clear();
    }
    let n = count as usize;
    if n == 0 {
        return;
    }
    // SAFETY: Non-null pointer covering `n * DIFF_STRIDE` f64 values.
    let raw = unsafe { std::slice::from_raw_parts(diffs_ptr, n * DIFF_STRIDE) };
    let mut batch = Vec::with_capacity(n);
    for chunk in raw.chunks_exact(DIFF_STRIDE) {
        let side = if chunk[0] > 0.5 { 1_i8 } else if chunk[0] < -0.5 { -1_i8 } else { 0_i8 };
        batch.push(DepthDiff { side, price: chunk[1], qty: chunk[2] });
    }
    h.book.apply_diffs(&batch);
}

/// Writes the current L2 book snapshot into the heatmap tile column at `time_ms`.
/// Returns number of dirty tiles updated.
///
/// # Safety
/// `handle` must be a valid live pointer from `bk_new`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bk_write_column(handle: *mut Handle, time_ms: f64) -> u32 {
    if handle.is_null() || !time_ms.is_finite() {
        return 0;
    }
    // SAFETY: Exclusive access during single-threaded WASM invocation.
    let h = unsafe { &mut *handle };
    let count = h.grid.write_column(time_ms as i64, &h.book);
    h.dirty_meta.clear();
    for &(span_idx, base_tick) in h.grid.dirty_keys() {
        if let Some(tile) = h.grid.tile(span_idx, base_tick) {
            h.dirty_meta.extend_from_slice(&[
                span_idx as f64,
                base_tick as f64,
                tile.version as f64,
                tile.data.as_ptr() as usize as f64,
            ]);
        }
    }
    count as u32
}

/// # Safety
/// `handle` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bk_dirty_meta_ptr(handle: *const Handle) -> *const f64 {
    if handle.is_null() {
        return std::ptr::null();
    }
    // SAFETY: Valid until next `bk_write_column` call.
    unsafe { &*handle }.dirty_meta.as_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn bk_tile_floats() -> u32 {
    (HEAT_ROWS * HEAT_TILE_COLUMNS) as u32
}
