// SPDX-License-Identifier: AGPL-3.0-only
//! 日线的几个基础读数：N 日涨幅、5 日量比、RSI14（脚本扫描的结果列与数值范围）。口径照 tick-stock-panel ee36b0f 的
//! `backend/app/indicators/pipeline.py` `compute_indicators`：momentum_Nd = close / close.shift(N) − 1；
//! vol_ratio_5d = volume / volume.shift(1).rolling_mean(5)（分母是前 5 天、不含当天）；
//! rsi_14 = 涨跌各自 ewm_mean(alpha = 1/14, adjust = False)（Wilder 平滑），第一根没有涨跌记 0 当种子，平均跌幅为 0 时分母取 1e-12。
//! 金样例 `src/basics.vectors.json` 由 TSP 的 compute_indicators 实跑得出。
//!
//! 跟 TSP 不同（缺了不当 0）：序列里的 NaN 是那天没有行情（停牌、存档缺日），跨过它的窗口没有数、RSI 从它之后重新起算；
//! RSI 不到 15 根不给数；当天量是 0 或前 5 天均量是 0 没有量比；价格不大于 0 的根当没有行情。
//! 除权：给了 prevs（交易所口径的前收，除权除息日是参考价）就按「收 ÷ 前收」逐日连乘，没给用前一根收盘。成交量不随送转调整（TSP 也不调）。

pub const RSI_PERIOD: usize = 14;
pub const VOLUME_RATIO_DAYS: usize = 5;
const RSI_FLOOR: f64 = 1e-12;

fn valid(value: f64) -> bool {
    value.is_finite() && value > 0.0
}

/// 第 i 根的前收：给了交易所口径的前收就用它，否则用前一根收盘；前一根没有就是 None。
fn reference(closes: &[f64], prevs: &[f64], i: usize) -> Option<f64> {
    if i == 0 || !valid(closes[i - 1]) {
        return None;
    }
    let given = prevs.get(i).copied().unwrap_or(f64::NAN);
    Some(if valid(given) { given } else { closes[i - 1] })
}

/// N 日涨幅（小数）：最后 N 个交易日逐日「收 ÷ 前收」的连乘 − 1；要有 N + 1 根连续的行情，否则是 NaN。
pub fn momentum(closes: &[f64], prevs: &[f64], days: usize) -> Vec<f64> {
    (0..closes.len())
        .map(|i| {
            if i < days || !valid(closes[i]) {
                return f64::NAN;
            }
            let mut growth = 1.0;
            for k in (i + 1 - days)..=i {
                match reference(closes, prevs, k) {
                    Some(r) if valid(closes[k]) => growth *= closes[k] / r,
                    _ => return f64::NAN,
                }
            }
            growth - 1.0
        })
        .collect()
}

/// 5 日量比：当天量 ÷ 前 5 天平均量（不含当天）。前 5 天缺一天、当天量不大于 0、均量是 0 时是 NaN。
pub fn volume_ratio(volumes: &[f64], days: usize) -> Vec<f64> {
    (0..volumes.len())
        .map(|i| {
            let today = volumes[i];
            if i < days || !valid(today) {
                return f64::NAN;
            }
            let window = &volumes[i - days..i];
            if window.iter().any(|v| !v.is_finite() || *v < 0.0) {
                return f64::NAN;
            }
            let sum: f64 = window.iter().sum();
            if sum > 0.0 {
                today / (sum / days as f64)
            } else {
                f64::NAN
            }
        })
        .collect()
}

/// RSI（0–100）：涨跌各自 Wilder 平滑，遇到没有行情的一天重新起算，一段里不到 period + 1 根是 NaN。
/// 涨跌在复权序列上算：每段从第一根收盘起逐日乘「收 ÷ 前收」，跟 N 日涨幅同一口径——只把除权当天的涨跌按前收算，
/// 平滑里已攒下的平均涨跌还停在除权前的价格尺度上，同一走势除权后 RSI 会变。RSI 只看涨跌的比，整段乘同一个数不变。
pub fn rsi(closes: &[f64], prevs: &[f64], period: usize) -> Vec<f64> {
    let alpha = 1.0 / period as f64;
    let (mut gain, mut loss, mut level, mut length) = (0.0, 0.0, 0.0, 0usize);
    closes
        .iter()
        .enumerate()
        .map(|(i, &close)| {
            if !valid(close) {
                length = 0;
                return f64::NAN;
            }
            let anchor = if length == 0 { None } else { reference(closes, prevs, i) };
            match anchor {
                None => {
                    level = close;
                    gain = 0.0;
                    loss = 0.0;
                }
                Some(r) => {
                    let next = level * close / r;
                    let delta = next - level;
                    level = next;
                    gain = gain * (1.0 - alpha) + delta.max(0.0) * alpha;
                    loss = loss * (1.0 - alpha) + (-delta).max(0.0) * alpha;
                }
            }
            length += 1;
            if length > period {
                100.0 - 100.0 / (1.0 + gain / if loss == 0.0 { RSI_FLOOR } else { loss })
            } else {
                f64::NAN
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAN: f64 = f64::NAN;

    fn same(actual: &[f64], expected: &[f64]) {
        assert_eq!(actual.len(), expected.len());
        for (a, e) in actual.iter().zip(expected) {
            assert!((a.is_nan() && e.is_nan()) || (a - e).abs() < 1e-9, "{a} vs {e}");
        }
    }

    #[test]
    fn momentum_skips_gaps_and_uses_exchange_prev_close() {
        let out = momentum(&[10.0, 10.5, NAN, 11.0, 11.2, 11.5, 12.0, 12.4, 12.1], &[], 5);
        assert!(out[..8].iter().all(|v| v.is_nan()));
        assert!((out[8] - (12.1 / 11.0 - 1.0)).abs() < 1e-12);
        let ex = momentum(&[20.0, 20.0, 10.5], &[NAN, 20.0, 10.0], 2);
        assert!((ex[2] - 0.05).abs() < 1e-12);
        assert!((momentum(&[20.0, 20.0, 10.5], &[], 2)[2] + 0.475).abs() < 1e-12);
    }

    #[test]
    fn volume_ratio_needs_a_full_positive_window() {
        assert!(volume_ratio(&[1.0, 1.0, 1.0, 1.0, 1.0, 0.0], 5)[5].is_nan());
        assert!(volume_ratio(&[0.0, 0.0, 0.0, 0.0, 0.0, 3.0], 5)[5].is_nan());
        assert!(volume_ratio(&[1.0, NAN, 1.0, 1.0, 1.0, 3.0], 5)[5].is_nan());
        assert!((volume_ratio(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0], 5)[5] - 2.0).abs() < 1e-12);
    }

    #[test]
    fn rsi_restarts_after_a_gap_and_survives_ex_rights() {
        let run: Vec<f64> = (0..20).map(|i| 10.0 + (i % 3) as f64 * 0.1).collect();
        let mut gapped = run.clone();
        gapped.push(NAN);
        gapped.extend(&run);
        let out = rsi(&gapped, &[], 14);
        assert!(!out[19].is_nan() && out[20].is_nan());
        assert!(out[21..35].iter().all(|v| v.is_nan()));
        assert!((out[35] - out[14]).abs() < 1e-12);

        let adjusted: Vec<f64> = (0..20).map(|i| [10.0, 10.5, 11.0][i % 3]).collect();
        let plain = rsi(&adjusted, &[], 14)[19];
        assert!((plain - 51.0077).abs() < 1e-4);
        let raw: Vec<f64> = adjusted
            .iter()
            .enumerate()
            .map(|(i, c)| if i < 19 { c * 2.0 } else { *c })
            .collect();
        let prevs: Vec<f64> = (0..20).map(|i| if i == 19 { adjusted[18] } else { NAN }).collect();
        assert!((rsi(&raw, &prevs, 14)[19] - plain).abs() < 1e-9);
    }

    #[test]
    fn non_positive_prices_are_missing() {
        same(&momentum(&[10.0, 0.0, 11.0], &[], 1), &[NAN, NAN, NAN]);
    }
}
