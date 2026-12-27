// SPDX-License-Identifier: AGPL-3.0-only
//! Multi-leg portfolio Greeks, 2D Spot x Vol full-revaluation stress grid (with Taylor nonlinearity gap),
//! 8-Greek spot-sweep profile buffer, and perp delta-hedge neutralization.

use crate::black76::{Black76Input, OptionRight, price_black76};

/// Stride per 2D scenario cell: `[spot_shift, vol_shift, full_reval_pnl, taylor_pnl, gap, shocked_delta, shocked_gamma]`.
pub const SCENARIO_CELL_STRIDE: usize = 7;

/// Stride per spot-sweep profile sample: `[spot, price, delta, gamma, vega, theta, vanna, volga, charm, hedged_delta]`.
pub const GREEKS_PROFILE_STRIDE: usize = 10;

#[derive(Debug, Clone, Copy)]
pub struct OptionLeg {
    pub is_option: bool,
    pub signed_qty: f64,
    pub multiplier: f64,
    pub forward: f64,
    pub strike: f64,
    pub time_to_expiry_years: f64,
    pub risk_free_rate: f64,
    pub volatility: f64,
    pub right: OptionRight,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct PortfolioGreeks {
    pub mark_value_usd: f64,
    pub net_delta: f64,
    pub net_gamma: f64,
    pub net_vega: f64,
    pub net_theta_per_day: f64,
    pub net_rho: f64,
    pub net_vanna: f64,
    pub net_volga: f64,
    pub net_charm_per_day: f64,
    pub perp_hedge_qty: f64,
}

pub fn aggregate_portfolio_greeks(legs: &[OptionLeg]) -> PortfolioGreeks {
    let mut acc = PortfolioGreeks::default();
    for leg in legs {
        let scale = leg.signed_qty * leg.multiplier;
        if !leg.is_option {
            acc.mark_value_usd += scale * leg.forward;
            acc.net_delta += scale;
            continue;
        }
        let out = price_black76(Black76Input {
            forward: leg.forward,
            strike: leg.strike,
            time_to_expiry_years: leg.time_to_expiry_years,
            risk_free_rate: leg.risk_free_rate,
            volatility: leg.volatility,
            right: leg.right,
        });
        acc.mark_value_usd += scale * out.price_usd;
        acc.net_delta += scale * out.delta;
        acc.net_gamma += scale * out.gamma;
        acc.net_vega += scale * out.vega;
        acc.net_theta_per_day += scale * (out.theta / 365.0);
        acc.net_rho += scale * out.rho;
        acc.net_vanna += scale * out.vanna;
        acc.net_volga += scale * out.volga;
        acc.net_charm_per_day += scale * (out.charm / 365.0);
    }
    acc.perp_hedge_qty = -acc.net_delta;
    acc
}

/// Fills flat `f32` 2D Spot x Vol full-revaluation grid (`spot_shifts.len() * vol_shifts.len() * 7`).
pub fn fill_scenario_grid_f32(
    legs: &[OptionLeg],
    spot_shifts: &[f64],
    vol_shifts: &[f64],
    horizon_days: f64,
    out: &mut [f32],
) -> usize {
    let total = spot_shifts.len() * vol_shifts.len();
    if out.len() < total * SCENARIO_CELL_STRIDE {
        return 0;
    }
    let base = aggregate_portfolio_greeks(legs);
    let dt_years = (horizon_days / 365.0).max(0.0);
    let mut idx = 0usize;
    for &ds_pct in spot_shifts {
        for &dv in vol_shifts {
            let mut shocked_val = 0.0_f64;
            let mut shocked_delta = 0.0_f64;
            let mut shocked_gamma = 0.0_f64;
            let mut taylor_pnl = 0.0_f64;

            for leg in legs {
                let scale = leg.signed_qty * leg.multiplier;
                let df = leg.forward * ds_pct;
                let f_new = (leg.forward + df).max(1e-6);
                if !leg.is_option {
                    shocked_val += scale * f_new;
                    shocked_delta += scale;
                    taylor_pnl += scale * df;
                    continue;
                }
                let base_leg = price_black76(Black76Input {
                    forward: leg.forward,
                    strike: leg.strike,
                    time_to_expiry_years: leg.time_to_expiry_years,
                    risk_free_rate: leg.risk_free_rate,
                    volatility: leg.volatility,
                    right: leg.right,
                });
                let t_new = (leg.time_to_expiry_years - dt_years).max(0.0);
                let v_new = (leg.volatility + dv).max(1e-4);
                let shock_leg = price_black76(Black76Input {
                    forward: f_new,
                    strike: leg.strike,
                    time_to_expiry_years: t_new,
                    risk_free_rate: leg.risk_free_rate,
                    volatility: v_new,
                    right: leg.right,
                });
                shocked_val += scale * shock_leg.price_usd;
                shocked_delta += scale * shock_leg.delta;
                shocked_gamma += scale * shock_leg.gamma;
                taylor_pnl += scale
                    * (base_leg.delta * df
                        + 0.5 * base_leg.gamma * df * df
                        + base_leg.vega * dv
                        + (base_leg.theta / 365.0) * horizon_days);
            }
            let full_reval_pnl = shocked_val - base.mark_value_usd;
            let gap = full_reval_pnl - taylor_pnl;
            let b = idx * SCENARIO_CELL_STRIDE;
            out[b] = ds_pct as f32;
            out[b + 1] = dv as f32;
            out[b + 2] = full_reval_pnl as f32;
            out[b + 3] = taylor_pnl as f32;
            out[b + 4] = gap as f32;
            out[b + 5] = shocked_delta as f32;
            out[b + 6] = shocked_gamma as f32;
            idx += 1;
        }
    }
    idx
}

/// Fills flat `f32` Greeks profile across a spot sweep (`spot_points.len() * 10`).
pub fn fill_greeks_profile_f32(
    strike: f64,
    time_to_expiry_years: f64,
    risk_free_rate: f64,
    volatility: f64,
    right: OptionRight,
    perp_hedge_qty: f64,
    spot_points: &[f64],
    out: &mut [f32],
) -> usize {
    if out.len() < spot_points.len() * GREEKS_PROFILE_STRIDE {
        return 0;
    }
    for (i, &spot) in spot_points.iter().enumerate() {
        let g = price_black76(Black76Input {
            forward: spot,
            strike,
            time_to_expiry_years,
            risk_free_rate,
            volatility,
            right,
        });
        let b = i * GREEKS_PROFILE_STRIDE;
        out[b] = spot as f32;
        out[b + 1] = g.price_usd as f32;
        out[b + 2] = g.delta as f32;
        out[b + 3] = g.gamma as f32;
        out[b + 4] = g.vega as f32;
        out[b + 5] = (g.theta / 365.0) as f32;
        out[b + 6] = g.vanna as f32;
        out[b + 7] = g.volga as f32;
        out[b + 8] = (g.charm / 365.0) as f32;
        out[b + 9] = (g.delta + perp_hedge_qty) as f32;
    }
    spot_points.len()
}
