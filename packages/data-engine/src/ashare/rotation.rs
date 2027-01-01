// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//! 板块涨幅轮动：每天把所有概念（行业）按成分股平均涨幅排名，再从名次的走势里认主线、新晋、退潮、稳定、波动。
//!
//! 功能与口径照 tick-stock-panel 的 `backend/app/services/rps_rotation.py` 的 `build_rps_rotation`（成分股涨跌幅简单平均、每天各自排序）
//! 与 `concept_rotation_analyzer.py` 的 `_compute_rotation_signals`（shy3130/tick-stock-panel，MIT，2026-12-18 读）：
//! 某天没上榜的名次记 999、涨幅记 0；主线 = 最近 3 天平均名次与最新名次都在前 10；新晋 = 最早名次在 30 外、最新进前 20 且升了至少 20 名；
//! 退潮 = 最早在前 10、最新掉到 30 外且降了至少 20 名；稳定 = 名次标准差 ≤ 5 且平均名次在前 20；波动 = 名次标准差 ≥ 20。每类取前 8。
//! 原许可证（MIT，Copyright (c) 2026 tick-stock-panel contributors）全文见 phase.rs 文件头。

use std::collections::HashMap;

use polars::prelude::*;

use crate::Result;

const MISSING_RANK: u32 = 999;
const TOP_N: usize = 8;

/// 一天的排名：成员与平均涨幅，从高到低。
#[derive(Clone, Debug)]
pub struct DayColumn {
    pub date: String,
    pub items: Vec<(String, f64)>,
}

/// 一天的板块涨幅 → 从高到低的一列（真实源给的是板块指数的涨幅，不用从成分股平均）；同涨幅按名字，跟 `matrix` 一样。
pub fn column(date: String, mut items: Vec<(String, f64)>) -> DayColumn {
    items.retain(|(_, change)| change.is_finite());
    items.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    DayColumn { date, items }
}

/// `changes`：逐日逐票涨跌幅（`symbol`、`date`、`change_pct`，小数）；`membership`：票 → 成员（`symbol`、`member`）。
/// 回从早到晚的每日排名。
pub fn matrix(changes: DataFrame, membership: DataFrame) -> Result<Vec<DayColumn>> {
    let aggregated = changes
        .lazy()
        .join(
            membership.lazy(),
            [col("symbol")],
            [col("symbol")],
            JoinArgs::new(JoinType::Inner),
        )
        .group_by([col("date"), col("member")])
        .agg([col("change_pct").mean().alias("avg_pct")])
        .filter(col("avg_pct").is_not_null().and(col("avg_pct").is_not_nan()))
        .sort_by_exprs(
            [col("date"), col("avg_pct"), col("member")],
            SortMultipleOptions::default().with_order_descending_multi([false, true, false]),
        )
        .collect()?;
    let dates = aggregated.column("date")?.str()?;
    let members = aggregated.column("member")?.str()?;
    let pcts = aggregated.column("avg_pct")?.f64()?;
    let mut out: Vec<DayColumn> = Vec::new();
    for i in 0..aggregated.height() {
        let date = dates.get(i).unwrap_or_default();
        if out.last().is_none_or(|c| c.date != date) {
            out.push(DayColumn {
                date: date.to_string(),
                items: Vec::new(),
            });
        }
        if let Some(column) = out.last_mut() {
            column.items.push((
                members.get(i).unwrap_or_default().to_string(),
                pcts.get(i).unwrap_or(0.0),
            ));
        }
    }
    Ok(out)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Signal {
    Persistent,
    Rising,
    Fading,
    Institutional,
    HotMoney,
}

impl Signal {
    pub fn key(self) -> &'static str {
        match self {
            Signal::Persistent => "persistent",
            Signal::Rising => "rising",
            Signal::Fading => "fading",
            Signal::Institutional => "institutional",
            Signal::HotMoney => "hot_money",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct MemberTrend {
    pub member: String,
    /// 从早到晚的名次（没上榜是 999）与平均涨幅（没上榜是 0）。
    pub ranks: Vec<u32>,
    pub pcts: Vec<f64>,
    pub avg_rank: f64,
    pub rank_std: f64,
    /// 进了哪几类的前 8，按主线、新晋、退潮、稳定、波动的顺序。
    pub signals: Vec<Signal>,
}

fn round_to(value: f64, digits: i32) -> f64 {
    let scale = 10f64.powi(digits);
    (value * scale).round() / scale
}

/// 每个成员一行，按最新名次从前到后。
pub fn trends(columns: &[DayColumn]) -> Vec<MemberTrend> {
    let mut by_member: HashMap<&str, HashMap<usize, (u32, f64)>> = HashMap::new();
    for (d, column) in columns.iter().enumerate() {
        for (i, (member, pct)) in column.items.iter().enumerate() {
            by_member.entry(member).or_default().insert(d, (i as u32 + 1, *pct));
        }
    }
    let mut out: Vec<MemberTrend> = by_member
        .into_iter()
        .map(|(member, days)| {
            let (ranks, pcts): (Vec<u32>, Vec<f64>) = (0..columns.len())
                .map(|d| days.get(&d).copied().unwrap_or((MISSING_RANK, 0.0)))
                .unzip();
            let n = ranks.len().max(1) as f64;
            let avg = ranks.iter().map(|&r| f64::from(r)).sum::<f64>() / n;
            let var = ranks.iter().map(|&r| (f64::from(r) - avg).powi(2)).sum::<f64>() / n;
            MemberTrend {
                member: member.to_string(),
                ranks,
                pcts: pcts.into_iter().map(|p| round_to(p, 4)).collect(),
                avg_rank: round_to(avg, 1),
                rank_std: round_to(var.sqrt(), 1),
                signals: Vec::new(),
            }
        })
        .collect();

    let rank_at = |t: &MemberTrend, i: usize| f64::from(t.ranks[i]);
    let mut lists: Vec<(Signal, Vec<usize>)> = Vec::new();
    let pick = |test: &dyn Fn(&MemberTrend) -> bool| (0..out.len()).filter(|&i| test(&out[i])).collect::<Vec<_>>();
    let latest = |t: &MemberTrend| rank_at(t, t.ranks.len() - 1);
    let earliest = |t: &MemberTrend| rank_at(t, 0);
    let recent_avg = |t: &MemberTrend| {
        let tail = &t.ranks[t.ranks.len() - t.ranks.len().min(3)..];
        tail.iter().map(|&r| f64::from(r)).sum::<f64>() / tail.len() as f64
    };
    if columns.is_empty() {
        return out;
    }
    let mut persistent = pick(&|t| recent_avg(t) <= 10.0 && latest(t) <= 10.0);
    persistent.sort_by(|&a, &b| out[a].avg_rank.total_cmp(&out[b].avg_rank));
    let mut rising = pick(&|t| earliest(t) > 30.0 && latest(t) <= 20.0 && earliest(t) - latest(t) >= 20.0);
    rising.sort_by(|&a, &b| (earliest(&out[b]) - latest(&out[b])).total_cmp(&(earliest(&out[a]) - latest(&out[a]))));
    let mut fading = pick(&|t| earliest(t) <= 10.0 && latest(t) > 30.0 && latest(t) - earliest(t) >= 20.0);
    fading.sort_by(|&a, &b| (latest(&out[b]) - earliest(&out[b])).total_cmp(&(latest(&out[a]) - earliest(&out[a]))));
    let mut institutional = pick(&|t| t.rank_std <= 5.0 && t.avg_rank <= 20.0);
    institutional.sort_by(|&a, &b| {
        out[a]
            .rank_std
            .total_cmp(&out[b].rank_std)
            .then(out[a].avg_rank.total_cmp(&out[b].avg_rank))
    });
    let mut hot = pick(&|t| t.rank_std >= 20.0);
    hot.sort_by(|&a, &b| out[b].rank_std.total_cmp(&out[a].rank_std));
    lists.extend([
        (Signal::Persistent, persistent),
        (Signal::Rising, rising),
        (Signal::Fading, fading),
        (Signal::Institutional, institutional),
        (Signal::HotMoney, hot),
    ]);
    for (signal, members) in lists {
        for i in members.into_iter().take(TOP_N) {
            out[i].signals.push(signal);
        }
    }
    out.sort_by(|a, b| a.ranks.last().cmp(&b.ranks.last()).then(a.member.cmp(&b.member)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ranked(date: &str, names: &[&str]) -> DayColumn {
        DayColumn {
            date: date.into(),
            items: names
                .iter()
                .enumerate()
                .map(|(i, n)| (n.to_string(), 0.05 - i as f64 * 0.001))
                .collect(),
        }
    }

    #[test]
    fn matrix_averages_members_and_sorts_each_day() {
        let changes = df! {
            "symbol" => ["a", "b", "c", "a", "b", "c"],
            "date" => ["d1", "d1", "d1", "d2", "d2", "d2"],
            "change_pct" => [0.10, 0.00, -0.02, -0.01, 0.03, 0.05],
        }
        .unwrap();
        let membership = df! { "symbol" => ["a", "b", "c", "c"], "member" => ["x", "x", "y", "x"] }.unwrap();
        let got = matrix(changes, membership).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(
            got[0].items.iter().map(|(m, _)| m.as_str()).collect::<Vec<_>>(),
            vec!["x", "y"]
        );
        assert!((got[0].items[0].1 - 0.08 / 3.0).abs() < 1e-12);
        assert_eq!(got[1].items[0].0, "y");
    }

    #[test]
    fn signals_follow_rank_rules() {
        let names: Vec<String> = (0..50).map(|i| format!("m{i:02}")).collect();
        let base: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut late = base.clone();
        let riser = late.remove(45);
        late.insert(2, riser);
        let faller = late.remove(4);
        late.insert(40, faller);
        let columns = vec![ranked("d1", &base), ranked("d2", &base), ranked("d3", &late)];
        let got = trends(&columns);
        let of = |m: &str| got.iter().find(|t| t.member == m).unwrap();
        assert_eq!(of("m45").ranks, vec![46, 46, 3]);
        assert!(of("m45").signals.contains(&Signal::Rising));
        assert!(of("m03").signals.contains(&Signal::Fading));
        assert!(of("m00").signals.contains(&Signal::Persistent));
        assert!(of("m00").signals.contains(&Signal::Institutional));
        assert_eq!(got[0].ranks.last(), Some(&1));
    }

    #[test]
    fn column_sorts_and_drops_missing() {
        let got = column(
            "d1".into(),
            vec![
                ("b".into(), 0.01),
                ("c".into(), f64::NAN),
                ("a".into(), 0.01),
                ("d".into(), 0.02),
            ],
        );
        assert_eq!(
            got.items.iter().map(|(m, _)| m.as_str()).collect::<Vec<_>>(),
            vec!["d", "a", "b"]
        );
    }
}
