// SPDX-License-Identifier: AGPL-3.0-only
//! Zero-float-drift `i128` (`10^8` fixed-point, IEEE round-half-to-even) institutional RFQ,
//! Spread-to-Fix, 4-bucket TCA, pro-rata allocation, ACT/365 loan/repo, prediction market,
//! and settled-cash Mandate isolation math core.

pub const SCALE: i128 = 100_000_000;

/// Exact integer division with banker's rounding (round half to even).
pub fn div_round_half_even_i128(num: i128, den: i128) -> i128 {
    assert!(den > 0, "denominator must be positive");
    let q = num / den;
    let r = num % den;
    let abs_r2 = r.abs() * 2;
    if abs_r2 > den || (abs_r2 == den && q % 2 != 0) {
        if num >= 0 { q + 1 } else { q - 1 }
    } else {
        q
    }
}

/// Spread-to-Fix exact formula (#2629): `fix * (1 + spread_bps / 10_000)`.
/// `fix_scaled` is in `10^8`; `spread_bps_scaled` is in `10^8` basis points (e.g. `+12 bp = 12 * SCALE`).
pub fn eval_spread_to_fix_i128(fix_scaled: i128, spread_bps_scaled: i128) -> i128 {
    let bps_den = 10_000 * SCALE;
    let factor_num = bps_den + spread_bps_scaled;
    div_round_half_even_i128(fix_scaled * factor_num, bps_den)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RfqTca4BucketScaled {
    pub selection_bps_scaled: i128,
    pub implementation_bps_scaled: i128,
    pub implementation_usd_scaled: i128,
    pub fee_usd_scaled: i128,
    pub residual_usd_scaled: i128,
}

/// 4-bucket RFQ TCA (#2627) for a BUY order (`side_sign = 1`) or SELL order (`side_sign = -1`).
/// Negative cost denotes price improvement; positive cost denotes slippage.
pub fn eval_rfq_tca_4bucket_i128(
    best_eligible_price: i128,
    selected_quote_price: i128,
    fill_price: i128,
    qty_scaled: i128,
    fee_usd_scaled: i128,
    residual_usd_scaled: i128,
    side_sign: i128,
) -> RfqTca4BucketScaled {
    let sel_bps = div_round_half_even_i128(
        side_sign * (selected_quote_price - best_eligible_price) * 10_000 * SCALE,
        best_eligible_price,
    );
    let impl_bps = div_round_half_even_i128(
        side_sign * (fill_price - selected_quote_price) * 10_000 * SCALE,
        selected_quote_price,
    );
    let impl_usd = div_round_half_even_i128(
        side_sign * (fill_price - selected_quote_price) * qty_scaled,
        SCALE,
    );
    RfqTca4BucketScaled {
        selection_bps_scaled: sel_bps,
        implementation_bps_scaled: impl_bps,
        implementation_usd_scaled: impl_usd,
        fee_usd_scaled,
        residual_usd_scaled,
    }
}

/// Pro-rata allocation conservation (#2025): returns `(allocated_qtys, unattributed_qty, allocated_fees, unattributed_fee)`.
/// `weight_bps` are out of `10_000` (e.g. `6000` = 60%, `2500` = 25%; remainder `1500` goes to `unattributed`).
pub fn allocate_prorata_i128(
    total_qty_scaled: i128,
    total_fee_scaled: i128,
    weight_bps: &[i128],
) -> (Vec<i128>, i128, Vec<i128>, i128) {
    let mut qtys = Vec::with_capacity(weight_bps.len());
    let mut fees = Vec::with_capacity(weight_bps.len());
    let mut sum_q = 0_i128;
    let mut sum_f = 0_i128;
    for &w in weight_bps {
        let q = div_round_half_even_i128(total_qty_scaled * w, 10_000);
        let f = div_round_half_even_i128(total_fee_scaled * w, 10_000);
        sum_q += q;
        sum_f += f;
        qtys.push(q);
        fees.push(f);
    }
    (qtys, total_qty_scaled - sum_q, fees, total_fee_scaled - sum_f)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OtcLoanAccrualScaled {
    pub accrued_interest_scaled: i128,
    pub ltv_bps_scaled: i128,
}

/// Exact `ACT/365` OTC Loan / Repo accrual & collateral LTV (#2043, #2039).
pub fn eval_otc_loan_act365_i128(
    principal_scaled: i128,
    annual_rate_bps: i128,
    days: i128,
    collateral_scaled: i128,
) -> OtcLoanAccrualScaled {
    let accrued = div_round_half_even_i128(principal_scaled * annual_rate_bps * days, 10_000 * 365);
    let ltv_bps = if collateral_scaled > 0 {
        div_round_half_even_i128(principal_scaled * 10_000 * SCALE, collateral_scaled)
    } else {
        0
    };
    OtcLoanAccrualScaled {
        accrued_interest_scaled: accrued,
        ltv_bps_scaled: ltv_bps,
    }
}

/// Binary prediction market sum-to-1 invariant & settlement payout PnL (#2043).
pub fn eval_prediction_binary_i128(
    yes_price_scaled: i128,
    no_price_scaled: i128,
    qty_scaled: i128,
    yes_wins: bool,
) -> Option<i128> {
    if yes_price_scaled <= 0 || no_price_scaled <= 0 || yes_price_scaled + no_price_scaled != SCALE {
        return None;
    }
    let payout_per_unit = if yes_wins { SCALE - yes_price_scaled } else { -yes_price_scaled };
    Some(div_round_half_even_i128(payout_per_unit * qty_scaled, SCALE))
}

/// Settled-cash isolation check (#2039, #2041, #2626): unsettled receivables are strictly excluded.
pub fn eval_settled_cash_mandate_i128(
    required_cash_scaled: i128,
    settled_cash_scaled: i128,
    unsettled_receivable_scaled: i128,
) -> (bool, i128) {
    let blocked = required_cash_scaled > settled_cash_scaled;
    (blocked, unsettled_receivable_scaled)
}
