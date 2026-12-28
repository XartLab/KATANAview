//! 给 KATANAview 用的 WebAssembly 出口：不用 wasm-bindgen，句柄是指针，数组交指针加长度，JS 那边按 Float64Array 读。

use crate::{Bar, Field, Grid, Profile};

pub struct Handle {
    field: Field,
    profile: Profile,
}

#[unsafe(no_mangle)]
pub extern "C" fn vf_new(step: f64, wick_weight: f64, window: u32, value_area: f64) -> *mut Handle {
    match Grid::new(step) {
        Some(grid) => Box::into_raw(Box::new(Handle {
            field: Field::new(grid, wick_weight, window as usize, value_area),
            profile: Profile::default(),
        })),
        None => std::ptr::null_mut(),
    }
}

/// # Safety
/// `handle` 是 vf_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vf_drop(handle: *mut Handle) {
    if !handle.is_null() {
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// 收一根新的（replace = 1 时换掉最后一根，用于还在走的实时那根）。返回这根自己分摊到几格。
///
/// # Safety
/// `handle` 是 vf_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn vf_push(handle: *mut Handle, replace: u32, time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64) -> u32 {
    let handle = unsafe { &mut *handle };
    let bar = Bar { time, open, high, low, close, volume };
    handle.profile = if replace == 1 { handle.field.replace(&bar) } else { handle.field.push(&bar) };
    handle.field.last().map_or(0, |slice| slice.masses.len() as u32)
}

/// 最后一根分摊的第一格的序号（格子 k 是 [k·step, (k+1)·step)）。
///
/// # Safety
/// `handle` 是 vf_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vf_first(handle: *const Handle) -> f64 {
    unsafe { &*handle }.field.last().map_or(f64::NAN, |slice| slice.first as f64)
}

/// 最后一根分摊的量，长度是 vf_push 的返回值；下一次 vf_push 之前有效。
///
/// # Safety
/// `handle` 是 vf_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vf_masses(handle: *const Handle) -> *const f64 {
    unsafe { &*handle }.field.last().map_or(std::ptr::null(), |slice| slice.masses.as_ptr())
}

/// 滚动剖面的 POC、价值区下沿、上沿（格子序号）；没有量时是 NaN。
///
/// # Safety
/// `handle` 是 vf_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vf_levels(handle: *const Handle, out: *mut f64) {
    let profile = &unsafe { &*handle }.profile;
    let (low, high) = profile.value_area.map_or((f64::NAN, f64::NAN), |(low, high)| (low as f64, high as f64));
    let out = unsafe { std::slice::from_raw_parts_mut(out, 3) };
    out.copy_from_slice(&[profile.poc.map_or(f64::NAN, |bin| bin as f64), low, high]);
}

#[unsafe(no_mangle)]
pub extern "C" fn vf_alloc(count: u32) -> *mut f64 {
    let mut buffer = vec![0.0f64; count as usize].into_boxed_slice();
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` 与 `count` 是 vf_alloc 给的那一对。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn vf_free(pointer: *mut f64, count: u32) {
    if !pointer.is_null() {
        drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(pointer, count as usize)) });
    }
}
