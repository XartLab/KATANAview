// SPDX-License-Identifier: AGPL-3.0-only
//! SVI volatility surface, Gatheral Durrleman butterfly & calendar arbitrage checks, 25D RR/BF,
//! and packed `f32` GPU/Canvas grid generator.

use crate::black76::{Black76Input, OptionRight, price_black76};

/// Packed `f32` stride per surface cell: `[k, t_years, iv, durrleman_g, butterfly_arb, calendar_arb]`.
pub const SVI_CELL_STRIDE: usize = 6;

#[derive(Debug, Clone, Copy)]
pub struct SviParams {
    pub a: f64,
    pub b: f64,
    pub rho: f64,
    pub m: f64,
    pub sigma: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct SviSlice {
    pub time_to_expiry_years: f64,
    pub forward: f64,
    pub risk_free_rate: f64,
    pub params: SviParams,
}

#[derive(Debug, Clone, Copy)]
pub struct SmileSkew25D {
    pub atm_iv: f64,
    pub call_25d_strike: f64,
    pub call_25d_iv: f64,
    pub put_25d_strike: f64,
    pub put_25d_iv: f64,
    pub risk_reversal_25d: f64,
    pub butterfly_25d: f64,
}

#[inline]
pub fn total_variance_svi(k: f64, p: SviParams) -> f64 {
    let dk = k - p.m;
    p.a + p.b * (p.rho * dk + (dk * dk + p.sigma * p.sigma).sqrt())
}

#[inline]
pub fn svi_implied_vol(k: f64, t_years: f64, p: SviParams) -> f64 {
    if t_years <= 0.0 {
        return 0.0;
    }
    let w = total_variance_svi(k, p);
    if w <= 0.0 { 0.0 } else { (w / t_years).sqrt() }
}

/// Gatheral-Jacquier Durrleman butterfly density `g(k)` (arbitrage-free iff `g(k) >= 0`).
pub fn durrleman_density(k: f64, p: SviParams) -> f64 {
    let dk = k - p.m;
    let root = (dk * dk + p.sigma * p.sigma).sqrt();
    let w = p.a + p.b * (p.rho * dk + root);
    if w <= 1e-12 {
        return -1.0;
    }
    let wp = p.b * (p.rho + dk / root);
    let wpp = p.b * (p.sigma * p.sigma) / (root * root * root);
    let term1 = (1.0 - (k * wp) / (2.0 * w)).powi(2);
    let term2 = 0.25 * wp * wp * (1.0 / w + 0.25);
    term1 - term2 + 0.5 * wpp
}

pub fn check_butterfly_arbitrage(p: SviParams, k_min: f64, k_max: f64, steps: usize) -> (bool, f64) {
    let n = steps.max(4);
    let mut min_g = f64::INFINITY;
    let mut i = 0usize;
    while i <= n {
        let k = k_min + (k_max - k_min) * (i as f64 / n as f64);
        let g = durrleman_density(k, p);
        if g < min_g {
            min_g = g;
        }
        i += 1;
    }
    (min_g >= -1e-9, min_g)
}

pub fn check_calendar_arbitrage(slices: &[SviSlice], k_min: f64, k_max: f64, steps: usize) -> bool {
    if slices.len() < 2 {
        return true;
    }
    let n = steps.max(4);
    let mut s = 0usize;
    while s + 1 < slices.len() {
        let near = slices[s];
        let far = slices[s + 1];
        let mut i = 0usize;
        while i <= n {
            let k = k_min + (k_max - k_min) * (i as f64 / n as f64);
            let w_near = total_variance_svi(k, near.params);
            let w_far = total_variance_svi(k, far.params);
            if w_far + 1e-9 < w_near {
                return false;
            }
            i += 1;
        }
        s += 1;
    }
    true
}

fn find_strike_for_delta(slice: SviSlice, target_delta: f64, right: OptionRight) -> (f64, f64) {
    let mut lo_k = -1.5_f64;
    let mut hi_k = 1.5_f64;
    let mut iter = 0usize;
    while iter < 60 {
        let mid_k = 0.5 * (lo_k + hi_k);
        let strike = slice.forward * mid_k.exp();
        let iv = svi_implied_vol(mid_k, slice.time_to_expiry_years, slice.params).max(1e-4);
        let d = price_black76(Black76Input {
            forward: slice.forward,
            strike,
            time_to_expiry_years: slice.time_to_expiry_years,
            risk_free_rate: slice.risk_free_rate,
            volatility: iv,
            right,
        })
        .delta;
        if d > target_delta {
            lo_k = mid_k;
        } else {
            hi_k = mid_k;
        }
        iter += 1;
    }
    let k = 0.5 * (lo_k + hi_k);
    (slice.forward * k.exp(), svi_implied_vol(k, slice.time_to_expiry_years, slice.params))
}

pub fn compute_smile_25d(slice: SviSlice) -> SmileSkew25D {
    let atm_iv = svi_implied_vol(0.0, slice.time_to_expiry_years, slice.params);
    let (call_25d_strike, call_25d_iv) = find_strike_for_delta(slice, 0.25, OptionRight::Call);
    let (put_25d_strike, put_25d_iv) = find_strike_for_delta(slice, -0.25, OptionRight::Put);
    SmileSkew25D {
        atm_iv,
        call_25d_strike,
        call_25d_iv,
        put_25d_strike,
        put_25d_iv,
        risk_reversal_25d: call_25d_iv - put_25d_iv,
        butterfly_25d: 0.5 * (call_25d_iv + put_25d_iv) - atm_iv,
    }
}

/// Fills a flat `f32` surface buffer (`slices.len() * k_steps * SVI_CELL_STRIDE`) for zero-copy Canvas/WebGPU rendering.
pub fn fill_svi_surface_grid_f32(
    slices: &[SviSlice],
    k_min: f64,
    k_max: f64,
    k_steps: usize,
    out: &mut [f32],
) -> usize {
    let cols = k_steps.max(2);
    let total_cells = slices.len() * cols;
    if out.len() < total_cells * SVI_CELL_STRIDE {
        return 0;
    }
    let mut written = 0usize;
    for (s_idx, slice) in slices.iter().enumerate() {
        for c_idx in 0..cols {
            let k = k_min + (k_max - k_min) * (c_idx as f64 / (cols - 1) as f64);
            let w = total_variance_svi(k, slice.params);
            let iv = svi_implied_vol(k, slice.time_to_expiry_years, slice.params);
            let g = durrleman_density(k, slice.params);
            let b_arb = if g < -1e-9 { 1.0_f32 } else { 0.0_f32 };
            let c_arb = if s_idx > 0 {
                let prev_w = total_variance_svi(k, slices[s_idx - 1].params);
                if w + 1e-9 < prev_w { 1.0_f32 } else { 0.0_f32 }
            } else {
                0.0_f32
            };
            let base = written * SVI_CELL_STRIDE;
            out[base] = k as f32;
            out[base + 1] = slice.time_to_expiry_years as f32;
            out[base + 2] = iv as f32;
            out[base + 3] = g as f32;
            out[base + 4] = b_arb;
            out[base + 5] = c_arb;
            written += 1;
        }
    }
    written
}
