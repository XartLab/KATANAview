// SPDX-License-Identifier: AGPL-3.0-only
//! 两市预测成交：此刻累计成交额 ÷ 典型完成比例 r(t)，r(t) 是过去几个已收盘交易日在同一分钟的完成比例的中位数。
//! 只用严格早于当天的日子（PIT）。口径与阈值见 docs/user/ashare-metrics.md「两市预测成交」。

/// 最少典型完成比例：早于它（开盘头几分钟）不估。
pub const MIN_RATIO: f64 = 0.05;
/// 用几个过去交易日的节奏。待定 · 起始值 5 · #2740（分时一次最多给 5 日）。
pub const DAYS: usize = 5;
/// 少于几天不估。待定 · 起始值 3 · #2740。
pub const MIN_DAYS: usize = 3;

/// 连续竞价的分钟（一天里的第几分钟）：09:30–11:30、13:00–15:00 各含两头，共 242 个。
fn session_minutes() -> Vec<u32> {
    (570..=690).chain(780..=900).collect()
}

/// 「HH:MM」在连续竞价里是第几个点（0 起）。
pub fn session_index(clock: &str) -> Option<usize> {
    let (h, m) = clock.split_once(':')?;
    let minute = h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?;
    session_minutes().iter().position(|&x| x == minute)
}

pub const SESSION_POINTS: usize = 242;

#[derive(Clone, Debug, PartialEq)]
pub struct CumPoint {
    pub clock: String,
    pub cum: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CumDay {
    pub date: String,
    pub points: Vec<CumPoint>,
}

/// 一天的分时节奏：每分钟累计占全天的比例。缺的分钟沿用前一分钟；没有 15:00 的点或全天不是正数时返回 None。
pub fn day_profile(points: &[CumPoint]) -> Option<Vec<f64>> {
    let mut by = vec![None; SESSION_POINTS];
    for p in points {
        if let Some(i) = session_index(&p.clock)
            && p.cum.is_finite()
        {
            by[i] = Some(p.cum);
        }
    }
    let total = by[SESSION_POINTS - 1].filter(|t| *t > 0.0)?;
    let mut running = 0.0;
    Some(
        by.into_iter()
            .map(|v| {
                running = v.unwrap_or(running);
                running / total
            })
            .collect(),
    )
}

pub fn median(values: &mut [f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    let mid = values.len() / 2;
    Some(if values.len() % 2 == 1 {
        values[mid]
    } else {
        (values[mid - 1] + values[mid]) / 2.0
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Ok,
    TooEarly,
    FewDays,
    NoData,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Ok => "ok",
            Status::TooEarly => "too_early",
            Status::FewDays => "few_days",
            Status::NoData => "no_data",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Projection {
    pub projected: Option<f64>,
    pub ratio: Option<f64>,
    pub days: usize,
    pub status: Status,
}

pub fn project(cum_now: Option<f64>, index: usize, profiles: &[Vec<f64>]) -> Projection {
    let days = profiles.len();
    let none = |ratio, status| Projection {
        projected: None,
        ratio,
        days,
        status,
    };
    if days < MIN_DAYS {
        return none(None, Status::FewDays);
    }
    let mut at: Vec<f64> = profiles.iter().filter_map(|p| p.get(index).copied()).collect();
    let Some(ratio) = median(&mut at) else {
        return none(None, Status::FewDays);
    };
    if ratio < MIN_RATIO {
        return none(Some(ratio), Status::TooEarly);
    }
    match cum_now.filter(|v| v.is_finite()) {
        Some(cum) => Projection {
            projected: Some(cum / ratio),
            ratio: Some(ratio),
            days,
            status: Status::Ok,
        },
        None => none(Some(ratio), Status::NoData),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub clock: String,
    pub cum: f64,
    pub projection: Projection,
    pub prev_total: Option<f64>,
}

/// 所选那天每个已有的分钟一行；节奏取严格早于这天、能算节奏的最近 DAYS 天，prev_total 是其中最近一天的全天。
pub fn rows(today: &CumDay, history: &[CumDay]) -> Vec<Row> {
    let mut past: Vec<&CumDay> = history.iter().filter(|d| d.date < today.date).collect();
    past.sort_by(|a, b| b.date.cmp(&a.date));
    let usable: Vec<(Vec<f64>, Option<f64>)> = past
        .into_iter()
        .filter_map(|d| {
            let profile = day_profile(&d.points)?;
            let total = d.points.iter().find(|p| p.clock == "15:00").map(|p| p.cum);
            Some((profile, total))
        })
        .take(DAYS)
        .collect();
    let prev_total = usable.first().and_then(|u| u.1);
    let profiles: Vec<Vec<f64>> = usable.into_iter().map(|u| u.0).collect();
    let mut points: Vec<(usize, &CumPoint)> = today
        .points
        .iter()
        .filter_map(|p| session_index(&p.clock).map(|i| (i, p)))
        .collect();
    points.sort_by_key(|(i, _)| *i);
    points
        .into_iter()
        .map(|(i, p)| Row {
            clock: p.clock.clone(),
            cum: p.cum,
            projection: project(Some(p.cum), i, &profiles),
            prev_total,
        })
        .collect()
}

/// 两个品种的分钟累计按「HH:MM」相加，只留两边都有的分钟。
pub fn sum_by_clock(a: &[CumPoint], b: &[CumPoint]) -> Vec<CumPoint> {
    a.iter()
        .filter_map(|p| {
            b.iter().find(|q| q.clock == p.clock).map(|q| CumPoint {
                clock: p.clock.clone(),
                cum: p.cum + q.cum,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(clock: &str, cum: f64) -> CumPoint {
        CumPoint {
            clock: clock.to_string(),
            cum,
        }
    }

    #[test]
    fn profile_needs_close_and_carries_missing_minutes() {
        assert_eq!(day_profile(&[p("09:30", 1.0)]), None);
        let profile = day_profile(&[p("09:31", 10.0), p("15:00", 100.0)]).unwrap();
        assert_eq!(
            (profile[0], profile[1], profile[100], profile[SESSION_POINTS - 1]),
            (0.0, 0.1, 0.1, 1.0)
        );
    }

    #[test]
    fn median_of_even_count_is_mean_of_middle() {
        assert_eq!(median(&mut [3.0, 1.0, 4.0, 2.0]), Some(2.5));
        assert_eq!(median(&mut []), None);
    }

    #[test]
    fn projection_gates() {
        let flat: Vec<f64> = (0..SESSION_POINTS)
            .map(|i| i as f64 / (SESSION_POINTS - 1) as f64)
            .collect();
        assert_eq!(
            project(Some(1.0), 100, &[flat.clone(), flat.clone()]).status,
            Status::FewDays
        );
        let three = [flat.clone(), flat.clone(), flat.clone()];
        assert_eq!(project(Some(1.0), 1, &three).status, Status::TooEarly);
        let ok = project(Some(50.0), 120, &three);
        assert_eq!(ok.status, Status::Ok);
        assert!((ok.projected.unwrap() - 50.0 / flat[120]).abs() < 1e-9);
        assert_eq!(project(None, 120, &three).status, Status::NoData);
    }

    #[test]
    fn rows_use_only_days_before_today() {
        let day = |date: &str, scale: f64| CumDay {
            date: date.to_string(),
            points: vec![p("09:30", 0.0), p("11:30", 50.0 * scale), p("15:00", 100.0 * scale)],
        };
        let today = CumDay {
            date: "2026-12-04".into(),
            points: vec![p("11:30", 60.0)],
        };
        let history = vec![
            day("2026-12-01", 1.0),
            day("2026-12-02", 1.0),
            day("2026-12-03", 2.0),
            day("2026-12-04", 9.0),
        ];
        let rows = rows(&today, &history);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].projection.days, 3);
        assert_eq!(rows[0].prev_total, Some(200.0));
        assert_eq!(rows[0].projection.projected, Some(120.0));
    }
}
