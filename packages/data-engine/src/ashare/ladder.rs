// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//! 连板 / 连跌梯队：由当天日线与昨天的连板（连跌）数判每只票的状态与所在的档。
//!
//! 功能与口径照 tick-stock-panel 的 `backend/app/api/screener.py` 的 `limit_ladder` 与 `strategy/signal_seeds.py` 的涨跌停信号
//! （shy3130/tick-stock-panel，MIT，2026-12-18 读）：
//! 涨停 = 收盘 ≥ 涨停价；炸板 = 收盘 < 涨停价且最高 ≥ 涨停价；跌停 = 收盘 ≤ 跌停价；
//! 翘板 = 最低 ≤ 跌停价、收盘 > 跌停价且收阳。涨停（跌停）的档是当天的连板（连跌）数；炸板（翘板）与断板（止跌：昨天在梯队里、今天两样都不是）
//! 记在昨天的数 + 1 那一档。一字板 = 封住且开高低收相同。
//! 原许可证（MIT，Copyright (c) 2026 tick-stock-panel contributors）全文见 phase.rs 文件头。

use polars::prelude::*;

use crate::Result;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Up,
    Down,
}

impl Direction {
    fn statuses(self) -> [&'static str; 3] {
        match self {
            Direction::Up => ["limit_up", "broken", "failed"],
            Direction::Down => ["limit_down", "recovery", "failed"],
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct LadderRow {
    pub symbol: String,
    pub name: String,
    pub boards: u32,
    pub status: &'static str,
    pub change: Option<f64>,
    pub close: f64,
    pub one_word: bool,
    /// 这一档封住的只数。
    pub tier_sealed: u32,
    /// 这一档的候选（昨天在下一档的）只数；首板档没有。
    pub tier_candidates: Option<u32>,
}

/// `day`：当天每只票一行，列 `symbol`、`name`、`open`、`high`、`low`、`close`、`prev_close`、`limit_up_price`、`limit_down_price`、
/// `consec`（当天这个方向的连板 / 连跌数）、`prev_consec`（昨天的）。从高档到低档，档内先封住、再炸板（翘板）、再断板，同状态按涨跌幅。
pub fn ladder(day: DataFrame, direction: Direction) -> Result<Vec<LadderRow>> {
    let [main, half, failed] = direction.statuses();
    let close = || col("close");
    let (is_main, is_half) = match direction {
        Direction::Up => (
            close().gt(lit(0.0)).and(close().gt_eq(col("limit_up_price"))),
            close()
                .lt(col("limit_up_price"))
                .and(col("high").gt_eq(col("limit_up_price"))),
        ),
        Direction::Down => (
            close().gt(lit(0.0)).and(close().lt_eq(col("limit_down_price"))),
            col("low")
                .gt(lit(0.0))
                .and(close().gt(col("limit_down_price")))
                .and(col("low").lt_eq(col("limit_down_price")))
                .and(close().gt(col("open"))),
        ),
    };
    let prev = || col("prev_consec").fill_null(lit(0));
    let is_failed = is_main.clone().not().and(is_half.clone().not()).and(prev().gt(lit(0)));
    let frame = day
        .lazy()
        .with_columns([
            when(is_main.clone())
                .then(lit(main))
                .when(is_half.clone())
                .then(lit(half))
                .when(is_failed.clone())
                .then(lit(failed))
                .otherwise(lit(NULL))
                .alias("status"),
            when(is_main)
                .then(col("consec"))
                .when(is_half.or(is_failed))
                .then(prev() + lit(1))
                .otherwise(lit(0))
                .cast(DataType::Float64)
                .alias("boards"),
            ((close() / col("prev_close")) - lit(1.0)).alias("change"),
        ])
        .filter(col("status").is_not_null().and(col("boards").gt(lit(0.0))))
        .with_column(
            col("status")
                .eq(lit(main))
                .and(col("open").eq(col("high")))
                .and(col("high").eq(col("low")))
                .and(col("low").eq(close()))
                .alias("one_word"),
        )
        .collect()?;

    let text = |name: &str| -> Result<Vec<String>> {
        Ok(frame
            .column(name)?
            .str()?
            .iter()
            .map(|v| v.unwrap_or_default().to_string())
            .collect())
    };
    let number = |name: &str| -> Result<Vec<f64>> {
        Ok(frame
            .column(name)?
            .cast(&DataType::Float64)?
            .f64()?
            .iter()
            .map(|v| v.unwrap_or(f64::NAN))
            .collect())
    };
    let (symbols, names, statuses) = (text("symbol")?, text("name")?, text("status")?);
    let (boards, change, closes) = (number("boards")?, number("change")?, number("close")?);
    let one_word: Vec<bool> = frame
        .column("one_word")?
        .bool()?
        .iter()
        .map(|v| v.unwrap_or(false))
        .collect();
    let status_of = |s: &str| [main, half, failed].into_iter().find(|k| *k == s).unwrap_or(failed);
    let mut rows: Vec<LadderRow> = (0..frame.height())
        .map(|i| LadderRow {
            symbol: symbols[i].clone(),
            name: names[i].clone(),
            boards: boards[i] as u32,
            status: status_of(&statuses[i]),
            change: change[i]
                .is_finite()
                .then_some((change[i] * 10_000.0).round() / 10_000.0),
            close: closes[i],
            one_word: one_word[i],
            tier_sealed: 0,
            tier_candidates: None,
        })
        .collect();
    let order = |s: &str| [main, half, failed].iter().position(|k| *k == s).unwrap_or(3);
    rows.sort_by(|a, b| {
        b.boards
            .cmp(&a.boards)
            .then(order(a.status).cmp(&order(b.status)))
            .then(b.change.unwrap_or(f64::MIN).total_cmp(&a.change.unwrap_or(f64::MIN)))
    });
    let summary: Vec<(u32, u32)> = rows
        .iter()
        .map(|row| {
            let tier = rows.iter().filter(|r| r.boards == row.boards);
            (
                tier.clone().filter(|r| r.status == main).count() as u32,
                tier.count() as u32,
            )
        })
        .collect();
    for (row, (sealed, total)) in rows.iter_mut().zip(summary) {
        row.tier_sealed = sealed;
        row.tier_candidates = (row.boards >= 2).then_some(total);
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(rows: &[(&str, f64, f64, f64, f64, i32, i32)]) -> DataFrame {
        let n = rows.len();
        df! {
            "symbol" => rows.iter().map(|r| r.0).collect::<Vec<_>>(),
            "name" => rows.iter().map(|r| r.0).collect::<Vec<_>>(),
            "open" => rows.iter().map(|r| r.1).collect::<Vec<_>>(),
            "high" => rows.iter().map(|r| r.2).collect::<Vec<_>>(),
            "low" => rows.iter().map(|r| r.3).collect::<Vec<_>>(),
            "close" => rows.iter().map(|r| r.4).collect::<Vec<_>>(),
            "prev_close" => vec![10.0; n],
            "limit_up_price" => vec![11.0; n],
            "limit_down_price" => vec![9.0; n],
            "consec" => rows.iter().map(|r| r.5).collect::<Vec<_>>(),
            "prev_consec" => rows.iter().map(|r| r.6).collect::<Vec<_>>(),
        }
        .unwrap()
    }

    #[test]
    fn up_ladder_statuses_and_tiers() {
        let rows = ladder(
            day(&[
                ("sealed2", 11.0, 11.0, 11.0, 11.0, 2, 1),
                ("broken2", 10.2, 11.0, 10.1, 10.6, 0, 1),
                ("failed2", 10.0, 10.3, 9.8, 10.1, 0, 1),
                ("first", 10.1, 11.0, 10.0, 11.0, 1, 0),
                ("plain", 10.0, 10.2, 9.9, 10.1, 0, 0),
            ]),
            Direction::Up,
        )
        .unwrap();
        let got: Vec<(&str, u32, &str, bool)> = rows
            .iter()
            .map(|r| (r.symbol.as_str(), r.boards, r.status, r.one_word))
            .collect();
        assert_eq!(
            got,
            vec![
                ("sealed2", 2, "limit_up", true),
                ("broken2", 2, "broken", false),
                ("failed2", 2, "failed", false),
                ("first", 1, "limit_up", false),
            ]
        );
        assert_eq!((rows[0].tier_sealed, rows[0].tier_candidates), (1, Some(3)));
        assert_eq!((rows[3].tier_sealed, rows[3].tier_candidates), (1, None));
    }

    #[test]
    fn down_ladder_recovery_needs_a_green_close() {
        let rows = ladder(
            day(&[
                ("down", 9.0, 9.0, 9.0, 9.0, 3, 2),
                ("recover", 9.1, 9.6, 9.0, 9.5, 0, 1),
                ("red", 9.6, 9.7, 9.0, 9.2, 0, 1),
            ]),
            Direction::Down,
        )
        .unwrap();
        let got: Vec<(&str, u32, &str)> = rows.iter().map(|r| (r.symbol.as_str(), r.boards, r.status)).collect();
        assert_eq!(
            got,
            vec![
                ("down", 3, "limit_down"),
                ("recover", 2, "recovery"),
                ("red", 2, "failed")
            ]
        );
    }
}
