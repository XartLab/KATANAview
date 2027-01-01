// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//! 市场情绪周期阶段（冰点 / 启动 / 主升 / 高潮 / 退潮 / 修复）。
//!
//! 功能与口径照 tick-stock-panel 的 `backend/app/services/market_phase.py`（shy3130/tick-stock-panel，MIT，2026-12-18 读）：
//! 驱动量（高度、首板、二板以上、晋级率、封板率、梯队完整度）、阈值、判定优先级、EMA 平滑、两日确认、大盘弱档否决都照原样。
//! 原许可证：
//!   MIT License
//!   Copyright (c) 2026 tick-stock-panel contributors
//!   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//!   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//!   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//!   persons to whom the Software is furnished to do so, subject to the following conditions:
//!   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//!   Software.
//!   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//!   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//!   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//!   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

use std::collections::HashMap;

use polars::prelude::*;

use crate::Result;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Ice,
    Ignite,
    Rally,
    Climax,
    Ebb,
    Repair,
}

impl Phase {
    pub fn key(self) -> &'static str {
        match self {
            Phase::Ice => "ice",
            Phase::Ignite => "ignite",
            Phase::Rally => "rally",
            Phase::Climax => "climax",
            Phase::Ebb => "ebb",
            Phase::Repair => "repair",
        }
    }

    fn positive(self) -> bool {
        matches!(self, Phase::Climax | Phase::Rally | Phase::Ignite)
    }
}

// 阈值：TSP 用 2020-08 至 2026-08 全市场 1454 个交易日的分位数标定。
const CLIMAX_GE2: f64 = 50.0;
const CLIMAX_FIRST_BOARD: f64 = 220.0;
const RALLY_HEIGHT: f64 = 7.0;
const RALLY_GE2: f64 = 15.0;
const RALLY_PROMO: f64 = 0.23;
const RALLY_PROMO_ALT: f64 = 0.30;
const RALLY_GE2_ALT: f64 = 12.0;
const RALLY_HEIGHT_ALT: f64 = 5.0;
const EBB_PROMO: f64 = 0.15;
const EBB_PROMO_STRICT: f64 = 0.13;
const EBB_SEAL: f64 = 0.57;
const EBB_RECENT_GE2: f64 = 12.0;
const EBB_RECENT_HEIGHT: f64 = 6.0;
const IGNITE_GE2_DELTA: f64 = 3.0;
const IGNITE_GE2: f64 = 8.0;
const IGNITE_PROMO: f64 = 0.20;
const IGNITE_HEIGHT_DELTA: f64 = 1.0;
const IGNITE_HEIGHT: f64 = 5.0;
const IGNITE_PROMO_SOFT: f64 = 0.19;
const ICE_HEIGHT: f64 = 4.0;
const ICE_GE2: f64 = 6.0;
const ICE_FIRST_BOARD: f64 = 24.0;

pub const PROMO_MIN_POOL: u32 = 10;
const EMA_ALPHA: f64 = 1.0 / 3.0;
const CONFIRM_DAYS: u32 = 2;
const LOOKBACK: usize = 5;

/// 一个交易日的梯队驱动量。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LadderDay {
    pub date: String,
    pub height: u32,
    pub first_board: u32,
    pub ge2: u32,
    pub ge3: u32,
    pub ge5: u32,
    /// 2 板到最高板之间有票的档位占比；最高板不到 3 板时没有（TSP 文档 docs/market-phase.md）。
    pub completeness: Option<f64>,
    pub promo_pool: u32,
    pub promo_rate: Option<f64>,
    pub seal_rate: Option<f64>,
    /// 大盘五档（strong / lean_strong / neutral / lean_weak / weak）；没有就不做否决。
    pub state: Option<String>,
}

/// 由逐票的连板数（`symbol`、`date`、`consecutive_limit_ups`）按日聚合出梯队驱动量。
/// `dates` 是要出的交易日（从早到晚）；某天一只涨停都没有也照样出一行（全是 0）。
pub fn ladder_days(frame: DataFrame, dates: &[String]) -> Result<Vec<LadderDay>> {
    let consec = || col("consecutive_limit_ups");
    let prev = || col("prev_consec");
    let aggregated = frame
        .lazy()
        .sort(["symbol", "date"], Default::default())
        .with_column(consec().shift(lit(1)).over([col("symbol")])?.alias("prev_consec"))
        .group_by([col("date")])
        .agg([
            consec().max().cast(DataType::Float64).alias("height"),
            consec().eq(lit(1)).sum().cast(DataType::Float64).alias("first_board"),
            consec().gt_eq(lit(2)).sum().cast(DataType::Float64).alias("ge2"),
            consec().gt_eq(lit(3)).sum().cast(DataType::Float64).alias("ge3"),
            consec().gt_eq(lit(5)).sum().cast(DataType::Float64).alias("ge5"),
            consec()
                .filter(consec().gt_eq(lit(2)))
                .n_unique()
                .cast(DataType::Float64)
                .alias("rungs"),
            prev().gt_eq(lit(1)).sum().cast(DataType::Float64).alias("promo_pool"),
            (prev().gt_eq(lit(1)).and(consec().eq(prev() + lit(1))))
                .sum()
                .cast(DataType::Float64)
                .alias("promo_ok"),
        ])
        .collect()?;

    let get = |name: &str| -> Result<Vec<f64>> {
        Ok(aggregated
            .column(name)?
            .f64()?
            .iter()
            .map(|v| v.unwrap_or(0.0))
            .collect())
    };
    let keys: Vec<String> = aggregated
        .column("date")?
        .str()?
        .iter()
        .map(|v| v.unwrap_or_default().to_string())
        .collect();
    let (height, first, ge2, ge3, ge5, rungs, pool, ok) = (
        get("height")?,
        get("first_board")?,
        get("ge2")?,
        get("ge3")?,
        get("ge5")?,
        get("rungs")?,
        get("promo_pool")?,
        get("promo_ok")?,
    );
    let by_date: HashMap<&str, usize> = keys.iter().enumerate().map(|(i, k)| (k.as_str(), i)).collect();

    Ok(dates
        .iter()
        .map(|date| {
            let Some(&i) = by_date.get(date.as_str()) else {
                return LadderDay {
                    date: date.clone(),
                    ..Default::default()
                };
            };
            let h = height[i] as u32;
            let promo_pool = pool[i] as u32;
            LadderDay {
                date: date.clone(),
                height: h,
                first_board: first[i] as u32,
                ge2: ge2[i] as u32,
                ge3: ge3[i] as u32,
                ge5: ge5[i] as u32,
                completeness: (h >= 3).then(|| round4(rungs[i] / f64::from(h - 1))),
                promo_pool,
                promo_rate: (promo_pool >= PROMO_MIN_POOL).then(|| round4(ok[i] / pool[i])),
                seal_rate: None,
                state: None,
            }
        })
        .collect())
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

/// 缺数沿用上一个平滑值，开头的缺数用第一个有效值回填；整列都缺是 0。
fn ema(values: &[Option<f64>]) -> Vec<f64> {
    let mut out: Vec<Option<f64>> = Vec::with_capacity(values.len());
    let mut current: Option<f64> = None;
    for value in values {
        match (value.filter(|v| !v.is_nan()), current) {
            (Some(v), None) => current = Some(v),
            (Some(v), Some(c)) => current = Some(c + EMA_ALPHA * (v - c)),
            (None, _) => {}
        }
        out.push(current);
    }
    let first = out.iter().find_map(|v| *v);
    out.into_iter().map(|v| v.or(first).unwrap_or(0.0)).collect()
}

/// 给整段日序打阶段标签（输入从早到晚）。
pub fn classify(days: &[LadderDay]) -> Vec<Phase> {
    let series = |pick: fn(&LadderDay) -> Option<f64>| ema(&days.iter().map(pick).collect::<Vec<_>>());
    let height = series(|d| Some(f64::from(d.height)));
    let first = series(|d| Some(f64::from(d.first_board)));
    let ge2 = series(|d| Some(f64::from(d.ge2)));
    let promo = series(|d| d.promo_rate);
    let seal = series(|d| d.seal_rate);

    let raw = |i: usize| -> Phase {
        let (h, fb, g2, pr, sr) = (height[i], first[i], ge2[i], promo[i], seal[i]);
        let back = i.saturating_sub(LOOKBACK);
        let (g2_prev, h_prev) = (ge2[back], height[back]);
        if g2 >= CLIMAX_GE2 || fb >= CLIMAX_FIRST_BOARD {
            return Phase::Climax;
        }
        if h >= RALLY_HEIGHT && g2 >= RALLY_GE2 && pr >= RALLY_PROMO {
            return Phase::Rally;
        }
        if pr >= RALLY_PROMO_ALT && g2 >= RALLY_GE2_ALT && h >= RALLY_HEIGHT_ALT {
            return Phase::Rally;
        }
        // 冰点先于退潮：长期死寂是冰点，不是「自高位退潮」。
        if h <= ICE_HEIGHT && g2 <= ICE_GE2 && fb <= ICE_FIRST_BOARD {
            return Phase::Ice;
        }
        let from_high = g2_prev >= EBB_RECENT_GE2 || h_prev >= EBB_RECENT_HEIGHT;
        if from_high && pr <= EBB_PROMO && g2 < g2_prev {
            return Phase::Ebb;
        }
        if pr <= EBB_PROMO_STRICT && sr <= EBB_SEAL {
            return Phase::Ebb;
        }
        if g2 - g2_prev >= IGNITE_GE2_DELTA && g2 >= IGNITE_GE2 && pr >= IGNITE_PROMO {
            return Phase::Ignite;
        }
        if h - h_prev >= IGNITE_HEIGHT_DELTA && h >= IGNITE_HEIGHT && pr >= IGNITE_PROMO_SOFT {
            return Phase::Ignite;
        }
        Phase::Repair
    };

    let mut labels = Vec::with_capacity(days.len());
    let mut current: Option<Phase> = None;
    let mut pending: Option<(Phase, u32)> = None;
    for (i, day) in days.iter().enumerate() {
        let mut label = raw(i);
        if label.positive() && matches!(day.state.as_deref(), Some("weak" | "lean_weak")) {
            label = Phase::Repair;
        }
        let Some(now) = current else {
            current = Some(label);
            labels.push(label);
            continue;
        };
        if label == now {
            pending = None;
            labels.push(now);
            continue;
        }
        let run = match pending {
            Some((p, n)) if p == label => n + 1,
            _ => 1,
        };
        if run >= CONFIRM_DAYS {
            current = Some(label);
            pending = None;
            labels.push(label);
        } else {
            pending = Some((label, run));
            labels.push(now);
        }
    }
    labels
}

/// 连续同阶段合成的一段，附段内均值（照 TSP `api/regime.py` 的 `regime_phases`）。
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub phase: Phase,
    pub start: String,
    pub end: String,
    pub days: u32,
    pub avg_height: f64,
    pub avg_first_board: f64,
    pub avg_ge2: f64,
    /// 只平均有晋级率的日子；一天都没有是 None。
    pub avg_promo: Option<f64>,
    /// 缺封板率的日子按 0 算（同 TSP）。
    pub avg_seal_rate: f64,
    pub next: Option<Phase>,
}

fn round_to(value: f64, digits: i32) -> f64 {
    let scale = 10f64.powi(digits);
    (value * scale).round() / scale
}

pub fn segments(days: &[LadderDay], labels: &[Phase]) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    let mut sums = (0.0, 0.0, 0.0, 0.0, 0u32, 0.0);
    let close = |segment: &mut Segment, sums: (f64, f64, f64, f64, u32, f64)| {
        let n = f64::from(segment.days);
        segment.avg_height = round_to(sums.0 / n, 1);
        segment.avg_first_board = round_to(sums.1 / n, 1);
        segment.avg_ge2 = round_to(sums.2 / n, 1);
        segment.avg_promo = (sums.4 > 0).then(|| round_to(sums.3 / f64::from(sums.4), 3));
        segment.avg_seal_rate = round_to(sums.5 / n, 3);
    };
    for (day, &phase) in days.iter().zip(labels) {
        if out.last().is_none_or(|last| last.phase != phase) {
            if let Some(last) = out.last_mut() {
                close(last, sums);
                last.next = Some(phase);
            }
            sums = (0.0, 0.0, 0.0, 0.0, 0, 0.0);
            out.push(Segment {
                phase,
                start: day.date.clone(),
                end: day.date.clone(),
                days: 0,
                avg_height: 0.0,
                avg_first_board: 0.0,
                avg_ge2: 0.0,
                avg_promo: None,
                avg_seal_rate: 0.0,
                next: None,
            });
        }
        let Some(segment) = out.last_mut() else {
            continue;
        };
        segment.end = day.date.clone();
        segment.days += 1;
        sums.0 += f64::from(day.height);
        sums.1 += f64::from(day.first_board);
        sums.2 += f64::from(day.ge2);
        if let Some(promo) = day.promo_rate {
            sums.3 += promo;
            sums.4 += 1;
        }
        sums.5 += day.seal_rate.unwrap_or(0.0);
    }
    if let Some(last) = out.last_mut() {
        close(last, sums);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(height: u32, first: u32, ge2: u32, promo: f64, seal: f64) -> LadderDay {
        LadderDay {
            height,
            first_board: first,
            ge2,
            promo_rate: Some(promo),
            seal_rate: Some(seal),
            ..Default::default()
        }
    }

    #[test]
    fn ice_then_needs_two_days_to_switch() {
        let mut days = vec![day(3, 20, 4, 0.2, 0.7); 6];
        days.extend(vec![day(9, 120, 60, 0.35, 0.8); 6]);
        let labels = classify(&days);
        assert_eq!(labels[0], Phase::Ice);
        assert!(labels.contains(&Phase::Climax));
        let first_change = labels.iter().position(|p| *p != Phase::Ice).unwrap();
        assert!(first_change >= 7, "切换要两日确认：{labels:?}");
    }

    #[test]
    fn weak_market_vetoes_positive_phases() {
        let mut days = vec![day(9, 120, 60, 0.35, 0.8); 4];
        for d in &mut days {
            d.state = Some("weak".into());
        }
        assert!(classify(&days).iter().all(|p| *p == Phase::Repair));
    }

    #[test]
    fn segments_merge_runs_and_average() {
        let days = vec![
            LadderDay {
                date: "d1".into(),
                height: 2,
                promo_rate: Some(0.2),
                seal_rate: Some(0.6),
                ..Default::default()
            },
            LadderDay {
                date: "d2".into(),
                height: 4,
                promo_rate: None,
                seal_rate: None,
                ..Default::default()
            },
            LadderDay {
                date: "d3".into(),
                height: 9,
                ..Default::default()
            },
        ];
        let got = segments(&days, &[Phase::Ice, Phase::Ice, Phase::Rally]);
        assert_eq!(got.len(), 2);
        assert_eq!(
            (got[0].days, got[0].avg_height, got[0].avg_promo, got[0].avg_seal_rate),
            (2, 3.0, Some(0.2), 0.3)
        );
        assert_eq!(
            (got[0].start.as_str(), got[0].end.as_str(), got[0].next),
            ("d1", "d2", Some(Phase::Rally))
        );
        assert_eq!((got[1].avg_promo, got[1].next), (None, None));
    }

    #[test]
    fn ema_backfills_and_carries_missing() {
        assert_eq!(ema(&[None, Some(3.0), None, Some(6.0)]), vec![3.0, 3.0, 3.0, 4.0]);
        assert_eq!(ema(&[None, None]), vec![0.0, 0.0]);
    }

    #[test]
    fn ladder_aggregates_and_promotion() {
        let frame = df! {
            "symbol" => ["a", "a", "b", "b", "c"],
            "date" => ["d1", "d2", "d1", "d2", "d2"],
            "consecutive_limit_ups" => [1i32, 2, 1, 0, 1],
        }
        .unwrap();
        let days = ladder_days(frame, &["d1".into(), "d2".into(), "d3".into()]).unwrap();
        assert_eq!((days[0].first_board, days[0].height), (2, 1));
        assert_eq!((days[1].first_board, days[1].ge2, days[1].promo_pool), (1, 1, 2));
        assert_eq!(days[1].promo_rate, None, "池子不足 10 家不算晋级率");
        assert_eq!(
            days[2],
            LadderDay {
                date: "d3".into(),
                ..Default::default()
            }
        );
    }
}
