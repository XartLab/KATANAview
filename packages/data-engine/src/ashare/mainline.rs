// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//! 市场主线（概念 / 行业）：按概念聚合当天的涨停梯队，截面排名归一后加权成主线分。
//!
//! 功能与口径照 tick-stock-panel 的 `backend/app/services/market_mainline.py`（shy3130/tick-stock-panel，MIT，2026-12-18 读）：
//! 权重（涨停家数 0.35、最高连板 0.25、梯队档位 0.25、二板以上 0.15）、单概念至少 3 家涨停、每日取前 30、行业取前两级、
//! 成分数 4–600 之外的标签（宽基、风格）不参与、默认剔除 ST、龙头 = 连板最高再看成交额。
//! 原许可证（MIT，Copyright (c) 2026 tick-stock-panel contributors）全文见 phase.rs 文件头。

use std::collections::{HashMap, HashSet};

use polars::prelude::*;

use crate::Result;

const WEIGHTS: [(&str, f64); 4] = [
    ("limit_up_count", 0.35),
    ("max_boards", 0.25),
    ("rungs_filled", 0.25),
    ("ge2_count", 0.15),
];
pub const TOP_PER_DAY: usize = 30;
const INDUSTRY_LEVEL: usize = 2;
const MIN_LIMIT_UP: u32 = 3;
pub const MIN_MEMBERS: usize = 4;
pub const MAX_MEMBERS: usize = 600;

/// 主线的标签过滤（TSP 的 mainline filter，默认 4–600、黑名单空）：成分数不在区间里的标签与黑名单里的不参与排名。
#[derive(Clone, Debug, PartialEq)]
pub struct Filter {
    pub min_members: usize,
    pub max_members: usize,
    pub blacklist: Vec<String>,
}

impl Default for Filter {
    fn default() -> Self {
        Filter {
            min_members: MIN_MEMBERS,
            max_members: MAX_MEMBERS,
            blacklist: Vec::new(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Concept,
    Industry,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MainlineRow {
    pub member: String,
    pub limit_up_count: u32,
    pub ge2_count: u32,
    pub max_boards: u32,
    pub boards_sum: u32,
    pub rungs_filled: u32,
    pub leader_symbol: String,
    pub score: f64,
    pub rank: u32,
}

/// 行业取前两级（如「计算机-软件开发」）；概念原样。
fn member_of(name: &str, kind: Kind) -> String {
    match kind {
        Kind::Concept => name.to_string(),
        Kind::Industry => name.split('-').take(INDUSTRY_LEVEL).collect::<Vec<_>>().join("-"),
    }
}

/// 平均名次（同值取平均），从 1 起。
fn average_rank(values: &[f64]) -> Vec<f64> {
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|a, b| values[*a].total_cmp(&values[*b]));
    let mut ranks = vec![0.0; values.len()];
    let mut i = 0;
    while i < order.len() {
        let mut j = i;
        while j + 1 < order.len() && values[order[j + 1]] == values[order[i]] {
            j += 1;
        }
        let rank = (i + j) as f64 / 2.0 + 1.0;
        for k in i..=j {
            ranks[order[k]] = rank;
        }
        i = j + 1;
    }
    ranks
}

/// 一个交易日的主线排行。
/// `limit_ups`：当天涨停的票（`symbol`、`name`、`consecutive_limit_ups`、`amount`）；
/// `membership`：票 → 所属概念或行业（`symbol`、`member`，一票多行）。
pub fn rank_mainline(
    limit_ups: DataFrame,
    membership: DataFrame,
    kind: Kind,
    exclude_st: bool,
) -> Result<Vec<MainlineRow>> {
    let mut stocks = limit_ups.lazy().filter(col("consecutive_limit_ups").gt_eq(lit(1)));
    if exclude_st {
        let names = stocks.clone().collect()?;
        let keep: Vec<bool> = names
            .column("name")?
            .str()?
            .iter()
            .map(|n| !n.unwrap_or_default().contains("ST"))
            .collect();
        stocks = names.filter(&BooleanChunked::new("keep".into(), keep))?.lazy();
    }
    let joined = stocks
        .join(
            membership.lazy(),
            [col("symbol")],
            [col("symbol")],
            JoinArgs::new(JoinType::Inner),
        )
        .collect()?;
    let members: Vec<String> = joined
        .column("member")?
        .str()?
        .iter()
        .map(|m| member_of(m.unwrap_or_default(), kind))
        .collect();
    let mut joined = joined;
    joined.with_column(Column::new("member".into(), members))?;
    let joined = joined.lazy();

    let consec = || col("consecutive_limit_ups");
    let aggregated = joined
        .group_by([col("member")])
        .agg([
            len().cast(DataType::Float64).alias("limit_up_count"),
            consec().gt_eq(lit(2)).sum().cast(DataType::Float64).alias("ge2_count"),
            consec().max().cast(DataType::Float64).alias("max_boards"),
            consec().sum().cast(DataType::Float64).alias("boards_sum"),
            consec()
                .filter(consec().gt_eq(lit(2)))
                .n_unique()
                .cast(DataType::Float64)
                .alias("rungs_filled"),
            col("symbol")
                .sort_by(
                    [consec(), col("amount")],
                    SortMultipleOptions::default().with_order_descending(true),
                )
                .first()
                .alias("leader_symbol"),
        ])
        .filter(col("limit_up_count").gt_eq(lit(f64::from(MIN_LIMIT_UP))))
        .sort(["member"], Default::default())
        .collect()?;

    let number = |name: &str| -> Result<Vec<f64>> {
        Ok(aggregated
            .column(name)?
            .f64()?
            .iter()
            .map(|v| v.unwrap_or(0.0))
            .collect())
    };
    let text = |name: &str| -> Result<Vec<String>> {
        Ok(aggregated
            .column(name)?
            .str()?
            .iter()
            .map(|v| v.unwrap_or_default().to_string())
            .collect())
    };
    let names = text("member")?;
    let leaders = text("leader_symbol")?;
    let n = names.len();
    let denominator = (n.max(2) - 1) as f64;
    let mut score = vec![0.0; n];
    for (column, weight) in WEIGHTS {
        for (i, rank) in average_rank(&number(column)?).into_iter().enumerate() {
            score[i] += 100.0 * weight * (rank - 1.0) / denominator;
        }
    }
    let (count, ge2, max, sum, rungs) = (
        number("limit_up_count")?,
        number("ge2_count")?,
        number("max_boards")?,
        number("boards_sum")?,
        number("rungs_filled")?,
    );
    let mut rows: Vec<MainlineRow> = (0..n)
        .map(|i| MainlineRow {
            member: names[i].clone(),
            limit_up_count: count[i] as u32,
            ge2_count: ge2[i] as u32,
            max_boards: max[i] as u32,
            boards_sum: sum[i] as u32,
            rungs_filled: rungs[i] as u32,
            leader_symbol: leaders[i].clone(),
            score: score[i],
            rank: 0,
        })
        .collect();
    rows.sort_by(|a, b| b.score.total_cmp(&a.score));
    rows.truncate(TOP_PER_DAY);
    for (i, row) in rows.iter_mut().enumerate() {
        row.rank = i as u32 + 1;
    }
    Ok(rows)
}

/// 成分表：同一票在同一标签里只算一次；成分数不在 4–600 之间的标签（宽基、风格）去掉。
pub fn membership_frame(pairs: &[(String, String)], filter: &Filter) -> Result<DataFrame> {
    let mut seen = HashSet::new();
    let unique: Vec<&(String, String)> = pairs
        .iter()
        .filter(|pair| seen.insert((pair.0.as_str(), pair.1.as_str())))
        .collect();
    let mut sizes: HashMap<&str, usize> = HashMap::new();
    for pair in &unique {
        *sizes.entry(pair.1.as_str()).or_default() += 1;
    }
    let unique: Vec<&(String, String)> = unique
        .into_iter()
        .filter(|pair| {
            (filter.min_members..=filter.max_members).contains(&sizes[pair.1.as_str()])
                && !filter.blacklist.iter().any(|b| b == &pair.1)
        })
        .collect();
    Ok(DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), unique.iter().map(|p| p.0.as_str()).collect::<Vec<_>>()),
        Column::new("member".into(), unique.iter().map(|p| p.1.as_str()).collect::<Vec<_>>()),
    ])?)
}

/// 一个交易日的主线排行。
#[derive(Clone, Debug)]
pub struct DayRanking {
    pub date: String,
    pub rows: Vec<MainlineRow>,
}

/// 一段日子里的主导主线（照 TSP `api/regime.py` 的 `_segment_mainlines`）：进过当天前 5 的天数多的在前，同天数比累计分。
#[derive(Clone, Debug, PartialEq)]
pub struct SegmentMainline {
    pub member: String,
    pub top5_days: u32,
    pub score_sum: f64,
    pub max_boards: u32,
    pub leader_symbol: String,
}

pub fn segment_mainlines(history: &[DayRanking], start: &str, end: &str, top: usize) -> Vec<SegmentMainline> {
    let mut by_member: Vec<SegmentMainline> = Vec::new();
    for day in history
        .iter()
        .filter(|d| d.date.as_str() >= start && d.date.as_str() <= end)
    {
        for row in day.rows.iter().filter(|r| r.rank <= 5) {
            match by_member.iter_mut().find(|m| m.member == row.member) {
                Some(stat) => {
                    stat.top5_days += 1;
                    stat.score_sum += row.score;
                    stat.max_boards = stat.max_boards.max(row.max_boards);
                }
                None => by_member.push(SegmentMainline {
                    member: row.member.clone(),
                    top5_days: 1,
                    score_sum: row.score,
                    max_boards: row.max_boards,
                    leader_symbol: row.leader_symbol.clone(),
                }),
            }
        }
    }
    by_member.sort_by(|a, b| b.top5_days.cmp(&a.top5_days).then(b.score_sum.total_cmp(&a.score_sum)));
    by_member.truncate(top);
    for stat in &mut by_member {
        stat.score_sum = (stat.score_sum * 10.0).round() / 10.0;
    }
    by_member
}

/// 窗口里的主线排行（照 TSP `regime_mainline` 的 leaders）：当过第一的天数多的在前，同天数比平均分，取前 10。
#[derive(Clone, Debug, PartialEq)]
pub struct Leader {
    pub member: String,
    pub top1_days: u32,
    pub avg_score: f64,
    pub max_boards: u32,
}

pub fn leaders(history: &[DayRanking]) -> Vec<Leader> {
    let mut stats: Vec<(String, u32, f64, u32)> = Vec::new();
    for row in history.iter().flat_map(|d| d.rows.iter().filter(|r| r.rank == 1)) {
        match stats.iter_mut().find(|s| s.0 == row.member) {
            Some(stat) => {
                stat.1 += 1;
                stat.2 += row.score;
                stat.3 = stat.3.max(row.max_boards);
            }
            None => stats.push((row.member.clone(), 1, row.score, row.max_boards)),
        }
    }
    let mut out: Vec<Leader> = stats
        .into_iter()
        .map(|(member, days, sum, max_boards)| Leader {
            member,
            top1_days: days,
            avg_score: (sum / f64::from(days) * 10.0).round() / 10.0,
            max_boards,
        })
        .collect();
    out.sort_by(|a, b| b.top1_days.cmp(&a.top1_days).then(b.avg_score.total_cmp(&a.avg_score)));
    out.truncate(10);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn average_rank_ties() {
        assert_eq!(average_rank(&[3.0, 1.0, 3.0, 2.0]), vec![3.5, 1.0, 3.5, 2.0]);
    }

    #[test]
    fn ranks_concepts_and_picks_leader() {
        let symbols: Vec<String> = (0..10).map(|i| format!("s{i}")).collect();
        let limit_ups = df! {
            "symbol" => &symbols,
            "name" => ["a", "b", "c", "d", "e", "f", "g", "ST h", "i", "j"],
            "consecutive_limit_ups" => [3i32, 1, 1, 2, 1, 1, 1, 5, 0, 0],
            "amount" => [1.0, 2.0, 3.0, 9.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        }
        .unwrap();
        let mut pairs = Vec::new();
        for s in &symbols[0..5] {
            pairs.push((s.clone(), "hot".to_string()));
        }
        for s in &symbols[4..10] {
            pairs.push((s.clone(), "warm".to_string()));
        }
        let rows = rank_mainline(
            limit_ups,
            membership_frame(&pairs, &Filter::default()).unwrap(),
            Kind::Concept,
            true,
        )
        .unwrap();
        assert_eq!(rows[0].member, "hot");
        assert_eq!(
            (
                rows[0].limit_up_count,
                rows[0].max_boards,
                rows[0].leader_symbol.as_str()
            ),
            (5, 3, "s0")
        );
        assert_eq!(rows[1].limit_up_count, 3, "ST 剔除后 warm 剩 3 家");
        assert!((rows[0].score - 100.0).abs() < 1e-9);
    }

    fn row(member: &str, rank: u32, score: f64) -> MainlineRow {
        MainlineRow {
            member: member.into(),
            limit_up_count: 3,
            ge2_count: 0,
            max_boards: rank,
            boards_sum: 3,
            rungs_filled: 0,
            leader_symbol: format!("{member}-lead"),
            score,
            rank,
        }
    }

    #[test]
    fn segment_mainlines_and_leaders() {
        let history = vec![
            DayRanking {
                date: "d1".into(),
                rows: vec![row("a", 1, 90.0), row("b", 2, 80.0), row("c", 6, 10.0)],
            },
            DayRanking {
                date: "d2".into(),
                rows: vec![row("b", 1, 95.0), row("a", 2, 70.0)],
            },
            DayRanking {
                date: "d3".into(),
                rows: vec![row("b", 1, 85.0)],
            },
        ];
        let seg = segment_mainlines(&history, "d1", "d2", 3);
        assert_eq!(
            seg.iter()
                .map(|m| (m.member.as_str(), m.top5_days, m.score_sum))
                .collect::<Vec<_>>(),
            vec![("b", 2, 175.0), ("a", 2, 160.0)]
        );
        let top = leaders(&history);
        assert_eq!(
            top.iter()
                .map(|l| (l.member.as_str(), l.top1_days, l.avg_score))
                .collect::<Vec<_>>(),
            vec![("b", 2, 90.0), ("a", 1, 90.0)]
        );
    }

    #[test]
    fn filter_drops_small_big_and_blacklisted() {
        let pairs: Vec<(String, String)> = (0..10)
            .flat_map(|i| {
                let s = format!("s{i}");
                let mut out = vec![(s.clone(), "all".to_string())];
                if i < 5 {
                    out.push((s.clone(), "five".to_string()));
                }
                if i < 2 {
                    out.push((s, "two".to_string()));
                }
                out
            })
            .collect();
        let members = |f: Filter| {
            let frame = membership_frame(&pairs, &f).unwrap();
            let mut names: Vec<String> = frame
                .column("member")
                .unwrap()
                .str()
                .unwrap()
                .iter()
                .flatten()
                .map(String::from)
                .collect();
            names.sort();
            names.dedup();
            names
        };
        assert_eq!(members(Filter::default()), vec!["all", "five"]);
        assert_eq!(
            members(Filter {
                max_members: 6,
                ..Filter::default()
            }),
            vec!["five"]
        );
        assert_eq!(
            members(Filter {
                min_members: 1,
                blacklist: vec!["five".into()],
                ..Filter::default()
            }),
            vec!["all", "two"]
        );
    }

    #[test]
    fn industry_keeps_two_levels() {
        assert_eq!(member_of("计算机-软件开发-垂直应用", Kind::Industry), "计算机-软件开发");
    }
}
