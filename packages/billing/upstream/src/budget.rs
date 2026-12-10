use serde::{Deserialize, Serialize};

const DAY_MS: i64 = 86_400_000;
const MINUTE_MS: i64 = 60_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Period {
    Day,
    Month,
}

/// principal 为 "*" 表示所有调用方合计。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Budget {
    pub principal: String,
    pub period: Period,
    pub limit: i64,
}

pub(crate) fn local_day(at_ms: i64, tz_offset_min: i32) -> i64 {
    at_ms.saturating_add(i64::from(tz_offset_min) * MINUTE_MS).div_euclid(DAY_MS)
}

impl Period {
    /// 时间点所在窗口的编号：Day 是本地日序号，Month 是 年×12+月-1。
    pub(crate) fn window(self, at_ms: i64, tz_offset_min: i32) -> i64 {
        let day = local_day(at_ms, tz_offset_min);
        match self {
            Period::Day => day,
            Period::Month => {
                let (year, month, _) = civil_from_days(day);
                year * 12 + i64::from(month) - 1
            }
        }
    }
}

// Howard Hinnant 的 civil_from_days（1970-01-01 为第 0 天）。
pub(crate) fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

pub(crate) fn day_label(day: i64) -> String {
    let (year, month, date) = civil_from_days(day);
    format!("{year:04}-{month:02}-{date:02}")
}
