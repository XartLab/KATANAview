// SPDX-License-Identifier: AGPL-3.0-only
//! Zero-JSON WebAssembly linear-memory ABI for `@katanaview/options-wasm`.

use crate::black76::{Black76Input, OptionRight, implied_vol_black76, price_black76};
use crate::rfq_fixed::{eval_otc_loan_act365_i128, eval_spread_to_fix_i128};
use crate::scenario_grid::{
    OptionLeg, fill_greeks_profile_f32, fill_scenario_grid_f32,
};
use crate::vol_surface::{SviParams, SviSlice, fill_svi_surface_grid_f32};

#[unsafe(no_mangle)]
pub extern "C" fn oq_alloc_f64(count: u32) -> *mut f64 {
    let mut buf = Vec::<f64>::with_capacity(count as usize);
    let ptr = buf.as_mut_ptr();
    core::mem::forget(buf);
    ptr
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_free_f64(ptr: *mut f64, count: u32) {
    if !ptr.is_null() {
        // SAFETY: Caller guarantees `ptr` was allocated by `oq_alloc_f64`/`oq_alloc_f32` with capacity `count` and is not aliased.
        drop(unsafe { Vec::from_raw_parts(ptr, 0, count as usize) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn oq_alloc_f32(count: u32) -> *mut f32 {
    let mut buf = Vec::<f32>::with_capacity(count as usize);
    let ptr = buf.as_mut_ptr();
    core::mem::forget(buf);
    ptr
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_free_f32(ptr: *mut f32, count: u32) {
    if !ptr.is_null() {
        // SAFETY: Caller guarantees `ptr` was allocated by `oq_alloc_f64`/`oq_alloc_f32` with capacity `count` and is not aliased.
        drop(unsafe { Vec::from_raw_parts(ptr, 0, count as usize) });
    }
}

/// Writes 14 `f64` outputs `[price_usd, price_coin, intrinsic, time_val, d1, d2, delta, gamma, vega, theta, rho, vanna, volga, charm]`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_price_black76(
    forward: f64,
    strike: f64,
    t_years: f64,
    r: f64,
    sigma: f64,
    is_call: u32,
    out_ptr: *mut f64,
) -> u32 {
    if out_ptr.is_null() {
        return 0;
    }
    let out = price_black76(Black76Input {
        forward,
        strike,
        time_to_expiry_years: t_years,
        risk_free_rate: r,
        volatility: sigma,
        right: if is_call != 0 { OptionRight::Call } else { OptionRight::Put },
    });
    // SAFETY: Caller guarantees `out_ptr` is valid, aligned, non-aliased, and points to at least 14 writable `f64` elements.
    let dst = unsafe { core::slice::from_raw_parts_mut(out_ptr, 14) };
    dst[0] = out.price_usd;
    dst[1] = out.price_coin;
    dst[2] = out.intrinsic_usd;
    dst[3] = out.time_value_usd;
    dst[4] = out.d1;
    dst[5] = out.d2;
    dst[6] = out.delta;
    dst[7] = out.gamma;
    dst[8] = out.vega;
    dst[9] = out.theta;
    dst[10] = out.rho;
    dst[11] = out.vanna;
    dst[12] = out.volga;
    dst[13] = out.charm;
    14
}

#[unsafe(no_mangle)]
pub extern "C" fn oq_implied_vol(
    forward: f64,
    strike: f64,
    t_years: f64,
    r: f64,
    market_price_usd: f64,
    is_call: u32,
) -> f64 {
    implied_vol_black76(
        forward,
        strike,
        t_years,
        r,
        market_price_usd,
        if is_call != 0 { OptionRight::Call } else { OptionRight::Put },
        1e-10,
        80,
    )
    .unwrap_or(f64::NAN)
}

/// Packed slice input: `[t_years, forward, r, a, b, rho, m, sigma] * slice_count`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_fill_svi_grid_f32(
    slices_ptr: *const f64,
    slice_count: u32,
    k_min: f64,
    k_max: f64,
    k_steps: u32,
    out_ptr: *mut f32,
    out_cap: u32,
) -> u32 {
    if slices_ptr.is_null() || out_ptr.is_null() || slice_count == 0 {
        return 0;
    }
    // SAFETY: Caller guarantees `slices_ptr` points to `slice_count * 8` readable, aligned `f64` values in WASM linear memory.
    let raw = unsafe { core::slice::from_raw_parts(slices_ptr, slice_count as usize * 8) };
    let mut slices = Vec::with_capacity(slice_count as usize);
    for chunk in raw.chunks_exact(8) {
        slices.push(SviSlice {
            time_to_expiry_years: chunk[0],
            forward: chunk[1],
            risk_free_rate: chunk[2],
            params: SviParams {
                a: chunk[3],
                b: chunk[4],
                rho: chunk[5],
                m: chunk[6],
                sigma: chunk[7],
            },
        });
    }
    // SAFETY: Caller guarantees `out_ptr` points to `out_cap` writable, aligned, non-aliased `f32` elements.
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, out_cap as usize) };
    fill_svi_surface_grid_f32(&slices, k_min, k_max, k_steps as usize, out) as u32
}

/// Packed leg input: `[is_option, qty, mult, F, K, T, r, sig, is_call] * leg_count`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_fill_scenario_grid_f32(
    legs_ptr: *const f64,
    leg_count: u32,
    spot_ptr: *const f64,
    spot_count: u32,
    vol_ptr: *const f64,
    vol_count: u32,
    horizon_days: f64,
    out_ptr: *mut f32,
    out_cap: u32,
) -> u32 {
    if legs_ptr.is_null() || spot_ptr.is_null() || vol_ptr.is_null() || out_ptr.is_null() {
        return 0;
    }
    // SAFETY: Caller guarantees `legs_ptr` points to `leg_count * 9` readable, aligned `f64` values in WASM linear memory.
    let raw_legs = unsafe { core::slice::from_raw_parts(legs_ptr, leg_count as usize * 9) };
    let mut legs = Vec::with_capacity(leg_count as usize);
    for c in raw_legs.chunks_exact(9) {
        legs.push(OptionLeg {
            is_option: c[0] != 0.0,
            signed_qty: c[1],
            multiplier: c[2],
            forward: c[3],
            strike: c[4],
            time_to_expiry_years: c[5],
            risk_free_rate: c[6],
            volatility: c[7],
            right: if c[8] != 0.0 { OptionRight::Call } else { OptionRight::Put },
        });
    }
    // SAFETY: Caller guarantees `spot_ptr` points to `spot_count` readable, aligned `f64` values in WASM linear memory.
    let spots = unsafe { core::slice::from_raw_parts(spot_ptr, spot_count as usize) };
    // SAFETY: Caller guarantees `vol_ptr` points to `vol_count` readable, aligned `f64` values in WASM linear memory.
    let vols = unsafe { core::slice::from_raw_parts(vol_ptr, vol_count as usize) };
    // SAFETY: Caller guarantees `out_ptr` points to `out_cap` writable, aligned, non-aliased `f32` elements.
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, out_cap as usize) };
    fill_scenario_grid_f32(&legs, spots, vols, horizon_days, out) as u32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn oq_fill_greeks_profile_f32(
    strike: f64,
    t_years: f64,
    r: f64,
    sigma: f64,
    is_call: u32,
    perp_hedge_qty: f64,
    spot_ptr: *const f64,
    spot_count: u32,
    out_ptr: *mut f32,
    out_cap: u32,
) -> u32 {
    if spot_ptr.is_null() || out_ptr.is_null() {
        return 0;
    }
    // SAFETY: Caller guarantees `spot_ptr` points to `spot_count` readable, aligned `f64` values in WASM linear memory.
    let spots = unsafe { core::slice::from_raw_parts(spot_ptr, spot_count as usize) };
    // SAFETY: Caller guarantees `out_ptr` points to `out_cap` writable, aligned, non-aliased `f32` elements.
    let out = unsafe { core::slice::from_raw_parts_mut(out_ptr, out_cap as usize) };
    fill_greeks_profile_f32(
        strike,
        t_years,
        r,
        sigma,
        if is_call != 0 { OptionRight::Call } else { OptionRight::Put },
        perp_hedge_qty,
        spots,
        out,
    ) as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn oq_eval_spread_to_fix_i64(fix_scaled: i64, spread_bps_scaled: i64) -> i64 {
    eval_spread_to_fix_i128(fix_scaled as i128, spread_bps_scaled as i128) as i64
}

#[unsafe(no_mangle)]
pub extern "C" fn oq_eval_loan_act365_i64(
    principal_scaled: i64,
    annual_rate_bps: i64,
    days: i64,
    collateral_scaled: i64,
) -> i64 {
    eval_otc_loan_act365_i128(
        principal_scaled as i128,
        annual_rate_bps as i128,
        days as i128,
        collateral_scaled as i128,
    )
    .accrued_interest_scaled as i64
}
