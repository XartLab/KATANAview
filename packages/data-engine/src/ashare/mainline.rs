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
pub fn membership_frame(pairs: &[(String, String)]) -> Result<DataFrame> {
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
        .filter(|pair| (MIN_MEMBERS..=MAX_MEMBERS).contains(&sizes[pair.1.as_str()]))
        .collect();
    Ok(DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), unique.iter().map(|p| p.0.as_str()).collect::<Vec<_>>()),
        Column::new("member".into(), unique.iter().map(|p| p.1.as_str()).collect::<Vec<_>>()),
    ])?)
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
        let rows = rank_mainline(limit_ups, membership_frame(&pairs).unwrap(), Kind::Concept, true).unwrap();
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

    #[test]
    fn industry_keeps_two_levels() {
        assert_eq!(member_of("计算机-软件开发-垂直应用", Kind::Industry), "计算机-软件开发");
    }
}
