// SPDX-License-Identifier: AGPL-3.0-only
//! 每日数据汇总与今昨对比：情绪走势的逐日行加当天的派生（百日新低、三大指数、温度、前三题材），算炸板率、成交额较前日；
//! 再拿最后两天比 12 项，给差值与好坏。口径见 docs/user/ashare-metrics.md「每日数据汇总与今昨对比」。

/// 一天里前几个题材做成标签。
pub const THEMES: usize = 3;
/// 差多少以内当没变：只吸收浮点误差。
const EPSILON: f64 = 1e-9;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DayInput {
    pub date: String,
    pub rising: Option<f64>,
    pub unchanged: Option<f64>,
    pub falling: Option<f64>,
    pub limit_up: Option<f64>,
    pub limit_down: Option<f64>,
    pub broken: Option<f64>,
    pub seal_rate: Option<f64>,
    pub max_streak: Option<f64>,
    pub prev_limit_up_change: Option<f64>,
    pub amount: Option<f64>,
    pub new_high100: Option<f64>,
    pub new_low100: Option<f64>,
    pub sh_change: Option<f64>,
    pub sz_change: Option<f64>,
    pub cyb_change: Option<f64>,
    pub emotion_score: Option<f64>,
    /// 当天的题材（已按涨停只数排好）与只数。
    pub themes: Vec<(String, Option<f64>)>,
    pub missing: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct DigestRow {
    pub day: DayInput,
    /// 炸板 ÷（涨停 + 炸板），%。
    pub broken_rate: Option<f64>,
    /// 成交额 ÷ 前一个交易日 − 1，%。
    pub amount_change: Option<f64>,
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn finite(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite())
}

/// 到 end 为止（含）最后 keep 行，从早到晚。end 之后的输入丢掉（PIT）；第一行的「较前日」用 end 之前多给的那天。
pub fn rows(history: &[DayInput], end: &str, keep: usize) -> Vec<DigestRow> {
    let mut upto: Vec<&DayInput> = history.iter().filter(|d| d.date.as_str() <= end).collect();
    upto.sort_by(|a, b| a.date.cmp(&b.date));
    let out: Vec<DigestRow> = upto
        .iter()
        .enumerate()
        .map(|(i, day)| {
            let (up, broken) = (finite(day.limit_up), finite(day.broken));
            let broken_rate = match (up, broken) {
                (Some(u), Some(b)) if u + b > 0.0 => Some(round2(b / (u + b) * 100.0)),
                _ => None,
            };
            let previous = i.checked_sub(1).and_then(|p| finite(upto[p].amount));
            let amount_change = match (finite(day.amount), previous) {
                (Some(a), Some(p)) if p > 0.0 => Some(round2((a / p - 1.0) * 100.0)),
                _ => None,
            };
            let mut day = (*day).clone();
            day.themes.truncate(THEMES);
            DigestRow {
                day,
                broken_rate,
                amount_change,
            }
        })
        .collect();
    let skip = out.len().saturating_sub(keep);
    out.into_iter().skip(skip).collect()
}

/// 数变大算变好、变差，还是只给方向（成交额：放量可能是普涨也可能是恐慌）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Higher {
    Better,
    Worse,
    Neutral,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Count,
    Percent,
    Amount,
    Score,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Better,
    Worse,
    Flat,
    Neutral,
}

impl Verdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Verdict::Better => "better",
            Verdict::Worse => "worse",
            Verdict::Flat => "flat",
            Verdict::Neutral => "neutral",
        }
    }
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Count => "count",
            Kind::Percent => "percent",
            Kind::Amount => "amount",
            Kind::Score => "score",
        }
    }
}

/// 比哪几项、按什么次序：先指数，再量能、宽度、涨跌停结构、高度与温度。
pub const METRICS: [(&str, Kind, Higher); 12] = [
    ("shChange", Kind::Percent, Higher::Better),
    ("szChange", Kind::Percent, Higher::Better),
    ("cybChange", Kind::Percent, Higher::Better),
    ("amount", Kind::Amount, Higher::Neutral),
    ("rising", Kind::Count, Higher::Better),
    ("falling", Kind::Count, Higher::Worse),
    ("limitUp", Kind::Count, Higher::Better),
    ("limitDown", Kind::Count, Higher::Worse),
    ("brokenRate", Kind::Percent, Higher::Worse),
    ("maxStreak", Kind::Count, Higher::Better),
    ("prevLimitUpChange", Kind::Percent, Higher::Better),
    ("emotionScore", Kind::Score, Higher::Better),
];

fn metric(row: &DigestRow, key: &str) -> Option<f64> {
    let d = &row.day;
    finite(match key {
        "shChange" => d.sh_change,
        "szChange" => d.sz_change,
        "cybChange" => d.cyb_change,
        "amount" => d.amount,
        "rising" => d.rising,
        "falling" => d.falling,
        "limitUp" => d.limit_up,
        "limitDown" => d.limit_down,
        "brokenRate" => row.broken_rate,
        "maxStreak" => d.max_streak,
        "prevLimitUpChange" => d.prev_limit_up_change,
        "emotionScore" => d.emotion_score,
        _ => None,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct CompareItem {
    pub key: &'static str,
    pub kind: Kind,
    pub higher: Higher,
    pub today: Option<f64>,
    pub before: Option<f64>,
    /// 今天 − 昨天；百分比项是百分点。
    pub delta: Option<f64>,
    /// 成交额的相对变化（%）。
    pub ratio: Option<f64>,
    pub verdict: Option<Verdict>,
}

pub fn compare(today: Option<&DigestRow>, before: Option<&DigestRow>) -> Vec<CompareItem> {
    METRICS
        .iter()
        .map(|&(key, kind, higher)| {
            let a = today.and_then(|r| metric(r, key));
            let b = before.and_then(|r| metric(r, key));
            let delta = a.zip(b).map(|(a, b)| a - b);
            let ratio = match (kind, a, b) {
                (Kind::Amount, Some(a), Some(b)) if b > 0.0 => Some(round2((a / b - 1.0) * 100.0)),
                _ => None,
            };
            let verdict = delta.map(|d| {
                if d.abs() <= EPSILON {
                    Verdict::Flat
                } else if higher == Higher::Neutral {
                    Verdict::Neutral
                } else if (d > 0.0) == (higher == Higher::Better) {
                    Verdict::Better
                } else {
                    Verdict::Worse
                }
            });
            CompareItem {
                key,
                kind,
                higher,
                today: a,
                before: b,
                delta,
                ratio,
                verdict,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(date: &str, up: f64, broken: f64, down: f64, amount: f64) -> DayInput {
        DayInput {
            date: date.into(),
            limit_up: Some(up),
            broken: Some(broken),
            limit_down: Some(down),
            amount: Some(amount),
            ..Default::default()
        }
    }

    #[test]
    fn derived_columns_and_pit() {
        let history = [
            day("2026-12-01", 40.0, 10.0, 5.0, 100.0),
            day("2026-12-02", 30.0, 30.0, 8.0, 120.0),
            day("2026-12-03", 99.0, 0.0, 0.0, 999.0),
        ];
        let out = rows(&history, "2026-12-02", 1);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].day.date, "2026-12-02");
        assert_eq!(out[0].broken_rate, Some(50.0));
        assert_eq!(out[0].amount_change, Some(20.0));
        let first = rows(&history, "2026-12-01", 5);
        assert_eq!(first[0].amount_change, None);
    }

    #[test]
    fn compare_judges_by_metric_direction() {
        let out = rows(
            &[
                day("2026-12-01", 40.0, 10.0, 5.0, 100.0),
                day("2026-12-02", 50.0, 10.0, 9.0, 80.0),
            ],
            "2026-12-02",
            2,
        );
        let items = compare(out.last(), out.first());
        let verdict = |key: &str| items.iter().find(|i| i.key == key).unwrap().verdict;
        assert_eq!(verdict("limitUp"), Some(Verdict::Better));
        assert_eq!(verdict("limitDown"), Some(Verdict::Worse));
        assert_eq!(verdict("brokenRate"), Some(Verdict::Better));
        assert_eq!(verdict("amount"), Some(Verdict::Neutral));
        assert_eq!(verdict("rising"), None);
        let amount = items.iter().find(|i| i.key == "amount").unwrap();
        assert_eq!(amount.ratio, Some(-20.0));
        assert_eq!(
            compare(out.last(), None).iter().filter(|i| i.verdict.is_some()).count(),
            0
        );
    }
}
