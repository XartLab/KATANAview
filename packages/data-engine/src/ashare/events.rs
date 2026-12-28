// SPDX-License-Identifier: AGPL-3.0-only
//! A 股事件日历：事件日归到上海交易日（非交易日顺延）、只留窗口里的、去重、解禁按占流通比例分档、相对锚定日分组、排序。
//! 交易日历由调用方给（TS 的规则表），这里不认节假日。口径见 docs/user/ashare-metrics.md「事件日历」。

use std::collections::HashSet;

use super::market::day_number;

/// 解禁分档的下界（含）：占解禁前流通股 5%、25%。依据：2026-12-06 实测 RPT_LIFT_STAGE 近一年 1598 条，P50 2.9%、P75 23.0%；待定，测量票 #2700。
pub const TIER_MEDIUM: f64 = 0.05;
pub const TIER_LARGE: f64 = 0.25;

/// 类别与细分，次序就是排序的次序。
pub const CATEGORIES: [&str; 5] = ["unlock", "ipo", "dividend", "earnings", "suspension"];
pub const KINDS: [(&str, &str); 9] = [
    ("unlock", "unlock"),
    ("ipoApply", "ipo"),
    ("ipoBallot", "ipo"),
    ("ipoListing", "ipo"),
    ("dividendRecord", "dividend"),
    ("dividendEx", "dividend"),
    ("earnings", "earnings"),
    ("suspend", "suspension"),
    ("resume", "suspension"),
];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct RawEvent {
    pub kind: String,
    pub symbol: String,
    pub name: String,
    pub date: String,
    pub value: Option<f64>,
    pub unit: Option<String>,
    pub shares: Option<f64>,
    pub ratio: Option<f64>,
    pub bonus: Option<f64>,
    pub period: Option<String>,
    pub detail: Option<String>,
    pub source: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Event {
    pub raw: RawEvent,
    pub id: String,
    pub category: &'static str,
    pub trade_date: String,
    pub shifted: bool,
    pub tier: Option<&'static str>,
    pub group: &'static str,
}

pub fn tier(ratio: Option<f64>) -> Option<&'static str> {
    let r = ratio.filter(|r| r.is_finite() && *r >= 0.0)?;
    Some(if r >= TIER_LARGE {
        "large"
    } else if r >= TIER_MEDIUM {
        "medium"
    } else {
        "small"
    })
}

/// 交易日历：从早到晚的交易日。
pub struct Calendar<'a> {
    days: &'a [String],
}

impl<'a> Calendar<'a> {
    pub fn new(days: &'a [String]) -> Self {
        Self { days }
    }

    fn is_trading(&self, date: &str) -> bool {
        self.days.binary_search_by(|d| d.as_str().cmp(date)).is_ok()
    }

    /// 不早于 date 的第一个交易日；日历里没有是 None。
    fn on_or_after(&self, date: &str) -> Option<&'a str> {
        let at = self.days.partition_point(|d| d.as_str() < date);
        self.days.get(at).map(String::as_str)
    }

    /// 晚于 date 的第一个交易日。
    fn after(&self, date: &str) -> Option<&'a str> {
        let at = self.days.partition_point(|d| d.as_str() <= date);
        self.days.get(at).map(String::as_str)
    }

    /// 事件日归到的交易日与是否顺延；早于日历头一天的判不了（不知道之前哪天开市），是 None。
    pub fn trade_date(&self, date: &str) -> Option<(&'a str, bool)> {
        if self.days.first().is_none_or(|first| date < first.as_str()) {
            return None;
        }
        let day = self.on_or_after(date)?;
        Some((day, day != date))
    }
}

/// 相对锚定日：today（锚定日是交易日时）、next（之后第一个交易日）、thisWeek、nextWeek（按锚定日所在的周一）、earlier、later。
pub fn group(calendar: &Calendar, trade_date: &str, anchor: &str) -> &'static str {
    if trade_date == anchor && calendar.is_trading(anchor) {
        return "today";
    }
    if calendar.after(anchor) == Some(trade_date) {
        return "next";
    }
    let (Ok(day), Ok(a)) = (day_number(trade_date), day_number(anchor)) else {
        return "later";
    };
    // 1970-01-01 是周四：(n + 3) % 7 是周一起的序号。
    let monday = a - (a + 3).rem_euclid(7);
    match day - monday {
        d if d < 0 => "earlier",
        d if d < 7 => "thisWeek",
        d if d < 14 => "nextWeek",
        _ => "later",
    }
}

/// 归一：只留归到的交易日落在 [from, to] 里的；同一票同一种事件同一天只留一条；
/// 次序：交易日、类别、细分、数值大的在前、代码。
pub fn normalize(raw: Vec<RawEvent>, calendar: &Calendar, from: &str, to: &str, anchor: &str) -> Vec<Event> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for event in raw {
        let Some(&(_, category)) = KINDS.iter().find(|(k, _)| *k == event.kind) else {
            continue;
        };
        if day_number(&event.date).is_err() || event.date.len() != 10 {
            continue;
        }
        let Some((trade_date, shifted)) = calendar.trade_date(&event.date) else {
            continue;
        };
        if trade_date < from || trade_date > to {
            continue;
        }
        let id = format!("{}:{}:{}", event.kind, event.symbol, event.date);
        if !seen.insert(id.clone()) {
            continue;
        }
        let ratio = event.ratio.filter(|r| r.is_finite());
        out.push(Event {
            tier: if category == "unlock" { tier(ratio) } else { None },
            group: group(calendar, trade_date, anchor),
            raw: RawEvent { ratio, ..event },
            id,
            category,
            trade_date: trade_date.to_string(),
            shifted,
        });
    }
    let rank = |list: &[&str], key: &str| list.iter().position(|k| *k == key).unwrap_or(usize::MAX);
    let kinds: Vec<&str> = KINDS.iter().map(|(k, _)| *k).collect();
    out.sort_by(|a, b| {
        a.trade_date
            .cmp(&b.trade_date)
            .then(rank(&CATEGORIES, a.category).cmp(&rank(&CATEGORIES, b.category)))
            .then(rank(&kinds, &a.raw.kind).cmp(&rank(&kinds, &b.raw.kind)))
            .then(
                b.raw
                    .value
                    .unwrap_or(f64::NEG_INFINITY)
                    .total_cmp(&a.raw.value.unwrap_or(f64::NEG_INFINITY)),
            )
            .then(a.raw.symbol.cmp(&b.raw.symbol))
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn days() -> Vec<String> {
        [
            "2026-12-07",
            "2026-12-08",
            "2026-12-09",
            "2026-12-10",
            "2026-12-11",
            "2026-12-14",
            "2026-12-15",
        ]
        .iter()
        .map(|d| d.to_string())
        .collect()
    }

    fn raw(kind: &str, symbol: &str, date: &str, value: Option<f64>, ratio: Option<f64>) -> RawEvent {
        RawEvent {
            kind: kind.into(),
            symbol: symbol.into(),
            date: date.into(),
            value,
            ratio,
            source: "t".into(),
            ..Default::default()
        }
    }

    #[test]
    fn weekend_moves_to_monday_and_tiers() {
        let d = days();
        let cal = Calendar::new(&d);
        assert_eq!(cal.trade_date("2026-12-12"), Some(("2026-12-14", true)));
        assert_eq!(cal.trade_date("2026-12-08"), Some(("2026-12-08", false)));
        assert_eq!(tier(Some(0.0499)), Some("small"));
        assert_eq!(tier(Some(0.05)), Some("medium"));
        assert_eq!(tier(Some(0.25)), Some("large"));
        assert_eq!(tier(None), None);
        assert_eq!(tier(Some(-0.1)), None);
    }

    #[test]
    fn groups_relative_to_anchor() {
        let d = days();
        let cal = Calendar::new(&d);
        let a = "2026-12-08";
        assert_eq!(group(&cal, "2026-12-08", a), "today");
        assert_eq!(group(&cal, "2026-12-09", a), "next");
        assert_eq!(group(&cal, "2026-12-07", a), "thisWeek");
        assert_eq!(group(&cal, "2026-12-14", a), "nextWeek");
        assert_eq!(group(&cal, "2026-12-01", a), "earlier");
    }

    #[test]
    fn normalize_dedupes_filters_and_sorts() {
        let d = days();
        let cal = Calendar::new(&d);
        let rows = normalize(
            vec![
                raw("dividendEx", "B", "2026-12-07", Some(1.0), None),
                raw("unlock", "A", "2026-12-07", Some(5.0), Some(0.3)),
                raw("unlock", "A", "2026-12-07", Some(5.0), Some(0.3)),
                raw("unlock", "C", "2026-12-12", Some(9.0), None),
                raw("unlock", "D", "2026-11-01", Some(9.0), None),
                raw("bogus", "E", "2026-12-08", None, None),
            ],
            &cal,
            "2026-12-07",
            "2026-12-20",
            "2026-12-08",
        );
        let got: Vec<(&str, &str, bool, Option<&str>)> = rows
            .iter()
            .map(|r| (r.id.as_str(), r.trade_date.as_str(), r.shifted, r.tier))
            .collect();
        assert_eq!(
            got,
            vec![
                ("unlock:A:2026-12-07", "2026-12-07", false, Some("large")),
                ("dividendEx:B:2026-12-07", "2026-12-07", false, None),
                ("unlock:C:2026-12-12", "2026-12-14", true, None),
            ]
        );
    }
}
