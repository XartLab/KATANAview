// SPDX-License-Identifier: AGPL-3.0-only
//! Zero-dependency Rust quantitative engine & authoritative mathematical oracle suite
//! for KATANAview Talos RFQ and institutional options analytics.

pub mod black76;
pub mod rfq_fixed;
pub mod scenario_grid;
pub mod vol_surface;

#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(test)]
mod oracle_tests {
    use crate::black76::{Black76Input, OptionRight, implied_vol_black76, price_black76};
    use crate::rfq_fixed::{
        SCALE, allocate_prorata_i128, eval_otc_loan_act365_i128, eval_prediction_binary_i128,
        eval_rfq_tca_4bucket_i128, eval_settled_cash_mandate_i128, eval_spread_to_fix_i128,
    };
    use crate::scenario_grid::{
        GREEKS_PROFILE_STRIDE, OptionLeg, SCENARIO_CELL_STRIDE, aggregate_portfolio_greeks,
        fill_greeks_profile_f32, fill_scenario_grid_f32,
    };
    use crate::vol_surface::{
        SVI_CELL_STRIDE, SviParams, SviSlice, check_butterfly_arbitrage, check_calendar_arbitrage,
        compute_smile_25d, fill_svi_surface_grid_f32,
    };

    #[test]
    fn oracle_01_golden_btc_30d_atm_call_and_put_call_parity() {
        let f = 100_000.0;
        let k = 100_000.0;
        let t = 30.0 / 365.0;
        let call = price_black76(Black76Input {
            forward: f,
            strike: k,
            time_to_expiry_years: t,
            risk_free_rate: 0.0,
            volatility: 0.50,
            right: OptionRight::Call,
        });
        let put = price_black76(Black76Input {
            forward: f,
            strike: k,
            time_to_expiry_years: t,
            risk_free_rate: 0.0,
            volatility: 0.50,
            right: OptionRight::Put,
        });
        assert_eq!(format!("{:.2}", call.price_usd), "5713.77");
        assert_eq!(format!("{:.6}", call.delta), "0.528569");
        assert!(((call.price_usd - put.price_usd) - (f - k)).abs() < 1e-10);
    }

    #[test]
    fn oracle_02_all_8_greeks_match_central_finite_differences() {
        let f = 100_000.0;
        let k = 105_000.0;
        let t = 45.0 / 365.0;
        let r = 0.05;
        let sig = 0.55;
        let g = price_black76(Black76Input {
            forward: f,
            strike: k,
            time_to_expiry_years: t,
            risk_free_rate: r,
            volatility: sig,
            right: OptionRight::Call,
        });
        let p = |fv, tv, rv, sv| {
            price_black76(Black76Input {
                forward: fv,
                strike: k,
                time_to_expiry_years: tv,
                risk_free_rate: rv,
                volatility: sv,
                right: OptionRight::Call,
            })
        };
        let (hf, hs, ht, hr) = (1e-2, 1e-5, 1e-6, 1e-6);
        let checks = [
            (g.delta, (p(f + hf, t, r, sig).price_usd - p(f - hf, t, r, sig).price_usd) / (2.0 * hf)),
            (g.gamma, (p(f + hf, t, r, sig).delta - p(f - hf, t, r, sig).delta) / (2.0 * hf)),
            (g.vega, (p(f, t, r, sig + hs).price_usd - p(f, t, r, sig - hs).price_usd) / (2.0 * hs)),
            (g.theta, -(p(f, t + ht, r, sig).price_usd - p(f, t - ht, r, sig).price_usd) / (2.0 * ht)),
            (g.rho, (p(f, t, r + hr, sig).price_usd - p(f, t, r - hr, sig).price_usd) / (2.0 * hr)),
            (g.vanna, (p(f, t, r, sig + hs).delta - p(f, t, r, sig - hs).delta) / (2.0 * hs)),
            (g.volga, (p(f, t, r, sig + hs).vega - p(f, t, r, sig - hs).vega) / (2.0 * hs)),
            (g.charm, -(p(f, t + ht, r, sig).delta - p(f, t - ht, r, sig).delta) / (2.0 * ht)),
        ];
        for (a, fd) in checks {
            let rel = (a - fd).abs() / a.abs().max(1e-12);
            assert!(rel < 1e-8, "Greek mismatch: analytical={a}, fd={fd}, rel={rel}");
        }
    }

    #[test]
    fn oracle_03_implied_vol_roundtrip() {
        let out = price_black76(Black76Input {
            forward: 100_000.0,
            strike: 110_000.0,
            time_to_expiry_years: 60.0 / 365.0,
            risk_free_rate: 0.04,
            volatility: 0.635,
            right: OptionRight::Call,
        });
        let iv = implied_vol_black76(100_000.0, 110_000.0, 60.0 / 365.0, 0.04, out.price_usd, OptionRight::Call, 1e-11, 80)
            .expect("converged iv");
        assert!((iv - 0.635).abs() < 1e-10);
    }

    #[test]
    fn oracle_04_svi_butterfly_calendar_and_25d_skew() {
        let clean = SviParams { a: 0.04, b: 0.12, rho: -0.35, m: 0.0, sigma: 0.25 };
        let bad = SviParams { a: 0.005, b: 0.90, rho: -0.95, m: 0.0, sigma: 0.05 };
        let (ok_clean, min_g_clean) = check_butterfly_arbitrage(clean, -1.2, 1.2, 96);
        let (ok_bad, min_g_bad) = check_butterfly_arbitrage(bad, -1.2, 1.2, 96);
        assert!(ok_clean && min_g_clean > 0.30);
        assert!(!ok_bad && min_g_bad < -2.0);
        let s1 = SviSlice { time_to_expiry_years: 30.0 / 365.0, forward: 100_000.0, risk_free_rate: 0.0, params: clean };
        let s2 = SviSlice {
            time_to_expiry_years: 90.0 / 365.0,
            forward: 100_000.0,
            risk_free_rate: 0.0,
            params: SviParams { a: 0.09, b: 0.14, rho: -0.30, m: 0.0, sigma: 0.28 },
        };
        assert!(check_calendar_arbitrage(&[s1, s2], -1.2, 1.2, 96));
        let skew = compute_smile_25d(s1);
        assert!(skew.risk_reversal_25d < 0.0);
        let mut grid = vec![0.0_f32; 2 * 17 * SVI_CELL_STRIDE];
        assert_eq!(fill_svi_surface_grid_f32(&[s1, s2], -0.8, 0.8, 17, &mut grid), 34);
    }

    #[test]
    fn oracle_05_2d_full_reval_nonlinearity_gap_and_perp_hedge() {
        let leg = OptionLeg {
            is_option: true,
            signed_qty: 1.0,
            multiplier: 1.0,
            forward: 100_000.0,
            strike: 100_000.0,
            time_to_expiry_years: 30.0 / 365.0,
            risk_free_rate: 0.0,
            volatility: 0.50,
            right: OptionRight::Call,
        };
        let pg = aggregate_portfolio_greeks(&[leg]);
        assert!((pg.net_delta + pg.perp_hedge_qty).abs() < 1e-12);
        let mut buf = vec![0.0_f32; SCENARIO_CELL_STRIDE];
        assert_eq!(fill_scenario_grid_f32(&[leg], &[-0.20], &[0.20], 0.0, &mut buf), 1);
        assert!((buf[2] as f64 - (-4514.78)).abs() < 0.05);
        assert!((buf[4] as f64 - (-1776.89)).abs() < 0.05);
    }

    #[test]
    fn oracle_06_greeks_profile_spot_sweep_buffer() {
        let spots = [80_000.0, 90_000.0, 100_000.0, 110_000.0, 120_000.0];
        let mut out = vec![0.0_f32; spots.len() * GREEKS_PROFILE_STRIDE];
        let n = fill_greeks_profile_f32(100_000.0, 30.0 / 365.0, 0.0, 0.50, OptionRight::Call, -0.528569, &spots, &mut out);
        assert_eq!(n, 5);
        assert!(out[2 * GREEKS_PROFILE_STRIDE + 9].abs() < 1e-5);
    }

    #[test]
    fn oracle_07_spread_to_fix_exact_i128() {
        let settled = eval_spread_to_fix_i128(100 * SCALE, 12 * SCALE);
        assert_eq!(settled, 100_1200_0000);
    }

    #[test]
    fn oracle_08_rfq_tca_4bucket_exact_i128() {
        let tca = eval_rfq_tca_4bucket_i128(
            100 * SCALE,
            100 * SCALE,
            99_9800_0000,
            10_000 * SCALE,
            25 * SCALE,
            5 * SCALE,
            1,
        );
        assert_eq!(tca.selection_bps_scaled, 0);
        assert_eq!(tca.implementation_bps_scaled, -2 * SCALE);
        assert_eq!(tca.implementation_usd_scaled, -200 * SCALE);
    }

    #[test]
    fn oracle_09_prorata_allocation_conservation_i128() {
        let (qtys, unattr_q, fees, unattr_f) = allocate_prorata_i128(10 * SCALE, 100 * SCALE, &[6000, 2500]);
        assert_eq!(qtys, vec![6 * SCALE, 2_5000_0000]);
        assert_eq!(unattr_q, 1_5000_0000);
        assert_eq!(fees, vec![60 * SCALE, 25 * SCALE]);
        assert_eq!(unattr_f, 15 * SCALE);
    }

    #[test]
    fn oracle_10_otc_loan_act365_exact_i128() {
        let res = eval_otc_loan_act365_i128(10_000_000 * SCALE, 730, 30, 12_500_000 * SCALE);
        assert_eq!(res.accrued_interest_scaled, 60_000 * SCALE);
        assert_eq!(res.ltv_bps_scaled, 8_000 * SCALE);
    }

    #[test]
    fn oracle_11_prediction_binary_sum_to_one() {
        let pnl = eval_prediction_binary_i128(62_000_000, 38_000_000, 1_000 * SCALE, true).expect("valid");
        assert_eq!(pnl, 380 * SCALE);
        assert!(eval_prediction_binary_i128(60_000_000, 45_000_000, 1_000 * SCALE, true).is_none());
    }

    #[test]
    fn oracle_12_settled_cash_mandate_isolation() {
        let (blocked, excluded) = eval_settled_cash_mandate_i128(600_000 * SCALE, 500_000 * SCALE, 300_000 * SCALE);
        assert!(blocked);
        assert_eq!(excluded, 300_000 * SCALE);
    }
}
