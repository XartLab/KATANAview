// SPDX-License-Identifier: AGPL-3.0-only
//! 存储接口（#2499「分层」第 1 条）：`scan(表, 列, 日期范围, 代码集合) → Arrow`、`append(表, 交易日, Arrow)`、`days(表)`。
//! 日期与代码的筛选下推给后端，别的计算不下推。计算层（Polars）只认这个接口，不知道底下是本地湖还是 ClickHouse。

use polars::prelude::{DataFrame, LazyFrame};

use crate::error::Result;

#[derive(Debug, Clone, Default)]
pub struct ScanRequest {
    /// 要哪些列；空 = 全部。
    pub columns: Vec<String>,
    /// 起止交易日（`YYYY-MM-DD`，含两端）；`None` = 不限。
    pub from: Option<String>,
    pub to: Option<String>,
    /// 只要这些代码；`None` = 全市场。
    pub symbols: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppendOutcome {
    pub rows: usize,
    /// 这一天原来就有数、这次整天换掉了。
    pub replaced: bool,
}

pub trait Storage: Send + Sync {
    /// 惰性的帧：大查询由 Polars 流式执行，不把多年数据整个读进内存。没有数的日子就是没有行，不补。
    /// 行序：先交易日（从早到晚）后代码；调用方在这之上只做保序的操作（筛、选列）时不用再排。
    fn scan(&self, table: &str, request: &ScanRequest) -> Result<LazyFrame>;
    /// 写一个交易日。整天原子替换：要么这一天全是新的，要么还是旧的。
    fn append(&self, table: &str, day: &str, frame: DataFrame) -> Result<AppendOutcome>;
    /// 已有数的交易日，从早到晚。
    fn days(&self, table: &str) -> Result<Vec<String>>;
}

/// `YYYY-MM-DD`，并且是真实存在的日期。
pub(crate) fn valid_day(day: &str) -> bool {
    let bytes = day.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let number = |range: std::ops::Range<usize>| day[range].parse::<u32>().ok();
    let (Some(year), Some(month), Some(date)) = (number(0..4), number(5..7), number(8..10)) else {
        return false;
    };
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    (1..=days).contains(&date)
}

/// `YYYY-MM-DD` → 从 1970-01-01 起的天数（Arrow 的 Date32）。算法：Howard Hinnant 的 days_from_civil（公有领域）。
pub(crate) fn day_to_epoch(day: &str) -> Option<i32> {
    if !valid_day(day) {
        return None;
    }
    let year: i64 = day[0..4].parse().ok()?;
    let month: i64 = day[5..7].parse().ok()?;
    let date: i64 = day[8..10].parse().ok()?;
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year.rem_euclid(400);
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + date - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    i32::try_from(era * 146_097 + day_of_era - 719_468).ok()
}

/// 天数 → `YYYY-MM-DD`（civil_from_days，同上出处）。
pub(crate) fn epoch_to_day(days: i32) -> String {
    let shifted = i64::from(days) + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let date = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{date:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 日期与天数互转() {
        assert_eq!(day_to_epoch("1970-01-01"), Some(0));
        assert_eq!(day_to_epoch("2026-11-30"), Some(20_787));
        assert_eq!(day_to_epoch("2024-02-29"), Some(19_782));
        for day in ["1999-12-31", "2000-02-29", "2024-02-29", "2026-11-30"] {
            assert_eq!(epoch_to_day(day_to_epoch(day).unwrap()), day);
        }
    }

    #[test]
    fn 不存在的日期不认() {
        for day in [
            "2026-02-30",
            "2025-02-29",
            "2026-13-01",
            "2026-1-01",
            "20261130",
            "2026-11-31",
        ] {
            assert!(!valid_day(day), "{day}");
            assert_eq!(day_to_epoch(day), None);
        }
    }
}
