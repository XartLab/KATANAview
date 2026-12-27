// SPDX-License-Identifier: AGPL-3.0-only
//! Linear & inverse Black-76 pricing, 1st+2nd order analytical Greeks, and Newton+bisection IV solver.

use core::f64::consts::{FRAC_1_SQRT_2, PI};

const INV_SQRT_2PI: f64 = 0.398_942_280_401_432_7;
const INV_SQRT_PI: f64 = 0.564_189_583_547_756_3;

/// Machine-precision `erf(x)` via Cody (1969) Chebyshev rational `erfc` + 16-term Taylor series.
pub fn erf_exact(x: f64) -> f64 {
    if x == 0.0 {
        return 0.0;
    }
    let sign = if x < 0.0 { -1.0 } else { 1.0 };
    let ax = x.abs();
    if ax <= 0.46875 {
        let x2 = ax * ax;
        let mut term = ax;
        let mut sum = ax;
        let mut k = 1usize;
        while k <= 16 {
            let kf = k as f64;
            term *= -x2 / kf;
            sum += term / (2.0 * kf + 1.0);
            k += 1;
        }
        return sign * (2.0 * INV_SQRT_PI) * sum;
    }
    sign * (1.0 - erfc_cody(ax))
}

fn erfc_cody(ax: f64) -> f64 {
    if ax >= 27.0 {
        return 0.0;
    }
    if ax <= 4.0 {
        const C: [f64; 9] = [
            5.641_884_969_886_701e-1,
            8.883_149_794_388_376,
            6.611_919_063_714_163e1,
            2.986_351_381_974_001e2,
            8.819_522_212_417_691e2,
            1.712_047_612_634_071e3,
            2.051_078_377_826_071e3,
            1.230_339_354_797_997e3,
            2.153_115_354_744_038e-8,
        ];
        const D: [f64; 8] = [
            1.574_492_611_070_983e1,
            1.176_939_508_913_125e2,
            5.371_811_018_620_099e2,
            1.621_389_574_566_690e3,
            3.290_799_235_733_460e3,
            4.362_619_090_143_247e3,
            3.439_367_674_143_722e3,
            1.230_339_354_803_749e3,
        ];
        let mut xnum = C[8] * ax;
        let mut xden = ax;
        let mut i = 0usize;
        while i < 7 {
            xnum = (xnum + C[i]) * ax;
            xden = (xden + D[i]) * ax;
            i += 1;
        }
        let res = (xnum + C[7]) / (xden + D[7]);
        let sq = (ax * 16.0).floor() / 16.0;
        let del = (ax - sq) * (ax + sq);
        return (-sq * sq).exp() * (-del).exp() * res;
    }
    const P: [f64; 6] = [
        3.053_266_349_612_323e-1,
        3.603_448_999_498_044e-1,
        1.257_817_261_112_292e-1,
        1.608_378_514_874_228e-2,
        6.587_491_615_298_378e-4,
        1.631_538_713_730_210e-2,
    ];
    const Q: [f64; 5] = [
        2.568_520_192_289_822,
        1.872_952_849_923_460,
        5.279_051_029_514_284e-1,
        6.051_834_131_244_132e-2,
        2.335_204_976_268_692e-3,
    ];
    let x2 = 1.0 / (ax * ax);
    let mut xnum = P[5] * x2;
    let mut xden = x2;
    let mut i = 0usize;
    while i < 4 {
        xnum = (xnum + P[i]) * x2;
        xden = (xden + Q[i]) * x2;
        i += 1;
    }
    let res = x2 * (xnum + P[4]) / (xden + Q[4]);
    let corr = (INV_SQRT_PI - res) / ax;
    let sq = (ax * 16.0).floor() / 16.0;
    let del = (ax - sq) * (ax + sq);
    (-sq * sq).exp() * (-del).exp() * corr
}

#[inline]
pub fn norm_cdf(x: f64) -> f64 {
    0.5 * (1.0 + erf_exact(x * FRAC_1_SQRT_2))
}

#[inline]
pub fn norm_pdf(x: f64) -> f64 {
    INV_SQRT_2PI * (-0.5 * x * x).exp()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OptionRight {
    Call = 1,
    Put = -1,
}

#[derive(Debug, Clone, Copy)]
pub struct Black76Input {
    pub forward: f64,
    pub strike: f64,
    pub time_to_expiry_years: f64,
    pub risk_free_rate: f64,
    pub volatility: f64,
    pub right: OptionRight,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Black76Output {
    pub price_usd: f64,
    pub price_coin: f64,
    pub intrinsic_usd: f64,
    pub time_value_usd: f64,
    pub d1: f64,
    pub d2: f64,
    pub delta: f64,
    pub gamma: f64,
    pub vega: f64,
    pub theta: f64,
    pub rho: f64,
    pub vanna: f64,
    pub volga: f64,
    pub charm: f64,
}

pub fn price_black76(input: Black76Input) -> Black76Output {
    let f = input.forward;
    let k = input.strike;
    let t = input.time_to_expiry_years;
    let r = input.risk_free_rate;
    let sig = input.volatility;
    let is_call = input.right == OptionRight::Call;

    if !(f.is_finite() && k.is_finite() && t.is_finite() && r.is_finite() && sig.is_finite())
        || f <= 0.0
        || k <= 0.0
    {
        return Black76Output::default();
    }

    let df = (-r * t.max(0.0)).exp();
    let intrinsic_raw = if is_call { (f - k).max(0.0) } else { (k - f).max(0.0) };
    let intrinsic_usd = df * intrinsic_raw;

    if t <= 0.0 || sig <= 0.0 {
        let delta = if is_call {
            if f > k { df } else { 0.0 }
        } else if f < k {
            -df
        } else {
            0.0
        };
        return Black76Output {
            price_usd: intrinsic_usd,
            price_coin: intrinsic_usd / f,
            intrinsic_usd,
            time_value_usd: 0.0,
            delta,
            ..Black76Output::default()
        };
    }

    let sq_t = t.sqrt();
    let vol_sq_t = sig * sq_t;
    let d1 = ((f / k).ln() + 0.5 * sig * sig * t) / vol_sq_t;
    let d2 = d1 - vol_sq_t;
    let nd1 = norm_cdf(d1);
    let nd2 = norm_cdf(d2);
    let pdf1 = norm_pdf(d1);

    let price_usd = if is_call {
        df * (f * nd1 - k * nd2)
    } else {
        df * (k * norm_cdf(-d2) - f * norm_cdf(-d1))
    };

    let delta = if is_call { df * nd1 } else { df * (nd1 - 1.0) };
    let gamma = (df * pdf1) / (f * vol_sq_t);
    let vega = df * f * pdf1 * sq_t;
    let theta = -(df * f * pdf1 * sig) / (2.0 * sq_t) + r * price_usd;
    let rho = -t * price_usd;
    let vanna = -(df * pdf1 * d2) / sig;
    let volga = (vega * d1 * d2) / sig;
    let charm_core = df * pdf1 * (-d2 / (2.0 * t));
    let charm = if is_call {
        r * df * nd1 - charm_core
    } else {
        r * df * (nd1 - 1.0) - charm_core
    };

    let _pi_check = PI; // keep math import clean across targets
    Black76Output {
        price_usd,
        price_coin: price_usd / f,
        intrinsic_usd,
        time_value_usd: (price_usd - intrinsic_usd).max(0.0),
        d1,
        d2,
        delta,
        gamma,
        vega,
        theta,
        rho,
        vanna,
        volga,
        charm,
    }
}

pub fn implied_vol_black76(
    forward: f64,
    strike: f64,
    time_to_expiry_years: f64,
    risk_free_rate: f64,
    market_price_usd: f64,
    right: OptionRight,
    tol: f64,
    max_iter: usize,
) -> Option<f64> {
    if forward <= 0.0 || strike <= 0.0 || time_to_expiry_years <= 0.0 || market_price_usd <= 0.0 {
        return None;
    }
    let df = (-risk_free_rate * time_to_expiry_years).exp();
    let intrinsic = df * if right == OptionRight::Call {
        (forward - strike).max(0.0)
    } else {
        (strike - forward).max(0.0)
    };
    if market_price_usd < intrinsic - tol {
        return None;
    }

    let mut lo = 1e-6_f64;
    let mut hi = 6.0_f64;
    let p_hi = price_black76(Black76Input {
        forward,
        strike,
        time_to_expiry_years,
        risk_free_rate,
        volatility: hi,
        right,
    })
    .price_usd;
    if market_price_usd > p_hi {
        return None;
    }

    let mut sig = 0.50_f64;
    let mut iter = 0usize;
    while iter < max_iter {
        let out = price_black76(Black76Input {
            forward,
            strike,
            time_to_expiry_years,
            risk_free_rate,
            volatility: sig,
            right,
        });
        let diff = out.price_usd - market_price_usd;
        if diff.abs() <= tol {
            return Some(sig);
        }
        if diff > 0.0 {
            hi = sig;
        } else {
            lo = sig;
        }
        let next = if out.vega > 1e-10 {
            sig - diff / out.vega
        } else {
            0.5 * (lo + hi)
        };
        sig = if next > lo && next < hi { next } else { 0.5 * (lo + hi) };
        iter += 1;
    }
    Some(0.5 * (lo + hi))
}
