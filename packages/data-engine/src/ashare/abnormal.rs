// SPDX-License-Identifier: AGPL-3.0-only AND MIT
//! 异动边缘：个股离交易所「异常波动 / 严重异常波动」披露阈值还有多远。
//!
//! 功能与口径照 tick-stock-panel 的 `backend/app/services/abnormal_moves.py` 的 `build_overview`（shy3130/tick-stock-panel，MIT，2026-12-18 读）：
//! 主板 3 日 ±20%、创业板 / 科创板 ±30%、北交所 ±40%；严重异常波动 10 日 +100% / −50%、30 日 +200% / −70%（各板块相同，负向更严）；
//! 2026-07-06 起主板 ST 与普通股同口径。偏离值 = 个股 N 日累计涨跌幅 − 对应板块基准指数同期涨跌幅；
//! 接近度 = |偏离| ÷ 该方向阈值：≥ 1 已触发，≥ 0.7 边缘，其余是观察（默认只列 ≥ 0.5 的）。
//! 快照还没含今天时叠加「今日涨跌 − 板块基准今日涨跌」。
//! 原许可证（MIT，Copyright (c) 2026 tick-stock-panel contributors）全文见 phase.rs 文件头。

use std::collections::HashMap;

pub const WINDOWS: [usize; 3] = [3, 10, 30];
pub const MIN_CLOSENESS: f64 = 0.5;
pub const LIMIT: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Board {
    Main,
    Chinext,
    Star,
    Bse,
}

impl Board {
    pub fn key(self) -> &'static str {
        match self {
            Board::Main => "main",
            Board::Chinext => "chinext",
            Board::Star => "star",
            Board::Bse => "bse",
        }
    }

    /// 各窗口的（正向，负向）阈值，小数。
    fn thresholds(self) -> [(f64, f64); 3] {
        let three = match self {
            Board::Main => 0.20,
            Board::Chinext | Board::Star => 0.30,
            Board::Bse => 0.40,
        };
        [(three, three), (1.00, 0.50), (2.00, 0.70)]
    }
}

/// 代码.交易所（XSHG / XSHE / BJSE）→ 板块，按代码前缀判。
pub fn board_of(symbol: &str) -> Board {
    let (code, venue) = symbol.split_once('.').unwrap_or((symbol, ""));
    if venue == "BJSE" || ["43", "83", "87", "92"].iter().any(|p| code.starts_with(p)) {
        Board::Bse
    } else if code.starts_with("68") {
        Board::Star
    } else if code.starts_with("30") {
        Board::Chinext
    } else {
        Board::Main
    }
}

/// 板块基准：沪主板 SH、科创板 STAR、深主板 SZ、创业板 GEM、北交所 BJ。
pub fn bench_key(symbol: &str) -> &'static str {
    let (code, venue) = symbol.split_once('.').unwrap_or((symbol, ""));
    match venue {
        "BJSE" => "BJ",
        "XSHG" if code.starts_with("68") => "STAR",
        "XSHG" => "SH",
        "XSHE" if code.starts_with("30") => "GEM",
        "XSHE" => "SZ",
        _ => "",
    }
}

#[derive(Clone, Debug)]
pub struct Snapshot {
    pub symbol: String,
    pub name: String,
    pub close: Option<f64>,
    /// 快照那天的涨跌（小数）。
    pub change: Option<f64>,
    /// 3、10、30 日的历史偏离值（小数）。
    pub deviate: [Option<f64>; 3],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Window {
    pub value: f64,
    pub threshold: f64,
    pub closeness: f64,
}

#[derive(Clone, Debug)]
pub struct EdgeRow {
    pub symbol: String,
    pub name: String,
    pub board: Board,
    pub st: bool,
    pub close: Option<f64>,
    pub change: Option<f64>,
    pub windows: [Option<Window>; 3],
    pub max_closeness: f64,
    pub status: &'static str,
}

fn status_of(closeness: f64) -> &'static str {
    if closeness >= 1.0 {
        "triggered"
    } else if closeness >= 0.7 {
        "edge"
    } else {
        "watch"
    }
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

/// 按接近度从高到低，最多 `limit` 行。`includes_today` 为假时叠加今日涨跌减板块基准。
pub fn overview(
    snapshots: &[Snapshot],
    bench: &HashMap<String, f64>,
    includes_today: bool,
    min_closeness: f64,
    limit: usize,
) -> Vec<EdgeRow> {
    let mut rows: Vec<EdgeRow> = snapshots
        .iter()
        .filter_map(|base| {
            let board = board_of(&base.symbol);
            let delta = if includes_today {
                0.0
            } else {
                base.change.unwrap_or(0.0) - bench.get(bench_key(&base.symbol)).copied().unwrap_or(0.0)
            };
            let mut windows = [None; 3];
            let mut max = 0.0_f64;
            for (i, (up, down)) in board.thresholds().into_iter().enumerate() {
                let Some(history) = base.deviate[i] else { continue };
                let live = history + delta;
                let threshold = if live >= 0.0 { up } else { down };
                let closeness = live.abs() / threshold;
                windows[i] = Some(Window {
                    value: round4(live),
                    threshold,
                    closeness: round4(closeness),
                });
                max = max.max(closeness);
            }
            if windows.iter().all(Option::is_none) || max < min_closeness {
                return None;
            }
            Some(EdgeRow {
                symbol: base.symbol.clone(),
                name: base.name.clone(),
                board,
                st: base.name.to_uppercase().contains("ST"),
                close: base.close,
                change: base.change,
                windows,
                max_closeness: round4(max),
                status: status_of(max),
            })
        })
        .collect();
    rows.sort_by(|a, b| b.max_closeness.total_cmp(&a.max_closeness));
    rows.truncate(limit);
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snap(symbol: &str, deviate: [Option<f64>; 3]) -> Snapshot {
        Snapshot {
            symbol: symbol.into(),
            name: "x".into(),
            close: None,
            change: Some(0.05),
            deviate,
        }
    }

    #[test]
    fn boards_and_benchmarks() {
        assert_eq!(board_of("600000.XSHG"), Board::Main);
        assert_eq!(board_of("300750.XSHE"), Board::Chinext);
        assert_eq!(board_of("688981.XSHG"), Board::Star);
        assert_eq!(board_of("920999.BJSE"), Board::Bse);
        assert_eq!(bench_key("688981.XSHG"), "STAR");
        assert_eq!(bench_key("300750.XSHE"), "GEM");
    }

    #[test]
    fn closeness_uses_side_threshold_and_status() {
        let rows = overview(
            &[
                snap("600000.XSHG", [Some(0.20), None, None]),
                snap("300750.XSHE", [Some(0.21), None, None]),
                snap("000001.XSHE", [None, Some(-0.40), None]),
                snap("000002.XSHE", [Some(0.05), None, None]),
            ],
            &HashMap::new(),
            true,
            MIN_CLOSENESS,
            LIMIT,
        );
        let got: Vec<(&str, f64, &str)> = rows
            .iter()
            .map(|r| (r.symbol.as_str(), r.max_closeness, r.status))
            .collect();
        assert_eq!(
            got,
            vec![
                ("600000.XSHG", 1.0, "triggered"),
                ("000001.XSHE", 0.8, "edge"),
                ("300750.XSHE", 0.7, "edge")
            ]
        );
    }

    #[test]
    fn adds_today_minus_board_benchmark() {
        let bench = HashMap::from([("SH".to_string(), 0.01)]);
        let rows = overview(
            &[snap("600000.XSHG", [Some(0.10), None, None])],
            &bench,
            false,
            0.0,
            LIMIT,
        );
        assert_eq!(rows[0].windows[0].unwrap().value, 0.14);
    }
}
