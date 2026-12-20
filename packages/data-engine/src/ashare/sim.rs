// SPDX-License-Identifier: AGPL-3.0-only
//! 模拟全市场（market.rs）上的各张表：情绪周期、主线、梯队、轮动、成分、异动边缘，加给模拟行情源的当天全市场、板块与涨跌分布。
//! `dates` 一律是从模拟市场起点（服务定）到要的那天的全部交易日，从早到晚。

use std::collections::HashMap;

use polars::prelude::*;

use super::abnormal::{self, EdgeRow, Snapshot, bench_key};
use super::emotion;
use super::ladder::{self, Direction, LadderRow};
use super::mainline::{self, DayRanking, Filter, Kind, Leader, MainlineRow, SegmentMainline};
use super::market::{
    BROAD, Bar, INDUSTRIES, Market, Status, Stock, concepts, intensity, limit_prices, round4, state_of, universe,
};
use super::phase::{self, LadderDay, Phase, Segment};
use super::rotation::{self, MemberTrend};
use crate::Result;

pub fn names() -> HashMap<String, String> {
    universe().iter().map(|s| (s.symbol.clone(), s.name.clone())).collect()
}

/// 行业的前两级（「电子-半导体」）。
pub fn industry_two(stock: &Stock) -> String {
    INDUSTRIES[stock.industry]
        .split('-')
        .take(2)
        .collect::<Vec<_>>()
        .join("-")
}

/// 行业的第二级（「半导体」）：涨停池的行业列、行业板块用它。
pub fn industry_name(stock: &Stock) -> &'static str {
    INDUSTRIES[stock.industry].split('-').nth(1).unwrap_or_default()
}

fn ladder_frame(market: &Market) -> Result<DataFrame> {
    let stocks = universe();
    let (mut symbols, mut on, mut consec) = (Vec::new(), Vec::new(), Vec::new());
    for (d, today) in market.up.iter().enumerate() {
        for (s, &c) in today.iter().enumerate() {
            let prev = if d > 0 { market.up[d - 1][s] } else { 0 };
            if c >= 1 || prev >= 1 {
                symbols.push(stocks[s].symbol.as_str());
                on.push(market.dates[d].as_str());
                consec.push(i32::from(c));
            }
        }
    }
    Ok(DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("consecutive_limit_ups".into(), consec),
    ])?)
}

fn phase_rows(market: &Market) -> Result<Vec<LadderDay>> {
    let mut rows = phase::ladder_days(ladder_frame(market)?, &market.dates)?;
    for ((row, &n), &(up, broken)) in rows.iter_mut().zip(&market.days).zip(&market.sealed) {
        let (up, broken) = (f64::from(up), f64::from(broken));
        row.seal_rate = (up + broken > 0.0).then(|| round4(up / (up + broken)));
        row.state = Some(state_of(intensity(n)).to_string());
    }
    Ok(rows)
}

/// 情绪周期阶段：`dates` 含预热的日子，只回最后 `keep` 天。
pub fn market_phase(dates: &[String], keep: usize) -> Result<Vec<(LadderDay, Phase)>> {
    let market = Market::shared(dates)?;
    let rows = phase_rows(&market)?;
    let labels = phase::classify(&rows);
    let skip = rows.len().saturating_sub(keep);
    Ok(rows.into_iter().zip(labels).skip(skip).collect())
}

fn pairs(kind: Kind) -> Vec<(String, String)> {
    let names = concepts();
    let mut out = Vec::new();
    for stock in universe() {
        match kind {
            Kind::Concept => {
                for &c in &stock.concepts {
                    out.push((stock.symbol.clone(), names[c].clone()));
                }
                for &b in &stock.broad {
                    out.push((stock.symbol.clone(), BROAD[b].to_string()));
                }
            }
            Kind::Industry => out.push((stock.symbol.clone(), INDUSTRIES[stock.industry].to_string())),
        }
    }
    out
}

fn rank_day(market: &Market, d: usize, members: &DataFrame, kind: Kind) -> Result<Vec<MainlineRow>> {
    let stocks = universe();
    let picked: Vec<usize> = (0..stocks.len()).filter(|&s| market.bars[s][d].up >= 1).collect();
    let limit_ups = DataFrame::new_infer_height(vec![
        Column::new(
            "symbol".into(),
            picked.iter().map(|&s| stocks[s].symbol.as_str()).collect::<Vec<_>>(),
        ),
        Column::new(
            "name".into(),
            picked.iter().map(|&s| stocks[s].name.as_str()).collect::<Vec<_>>(),
        ),
        Column::new(
            "consecutive_limit_ups".into(),
            picked
                .iter()
                .map(|&s| i32::from(market.bars[s][d].up))
                .collect::<Vec<_>>(),
        ),
        Column::new(
            "amount".into(),
            picked.iter().map(|&s| market.bars[s][d].amount).collect::<Vec<_>>(),
        ),
    ])?;
    mainline::rank_mainline(limit_ups, members.clone(), kind, true)
}

/// 最后 keep 天每天的主线排行。
fn mainline_history(market: &Market, keep: usize, kind: Kind, filter: &Filter) -> Result<Vec<DayRanking>> {
    let members = mainline::membership_frame(&pairs(kind), filter)?;
    let kept = market.bars[0].len();
    let offset = market.dates.len() - kept;
    (market.tail(keep)..kept)
        .map(|d| {
            Ok(DayRanking {
                date: market.dates[offset + d].clone(),
                rows: rank_day(market, d, &members, kind)?,
            })
        })
        .collect()
}

pub fn mainline(dates: &[String], kind: Kind, filter: &Filter) -> Result<(Vec<MainlineRow>, HashMap<String, String>)> {
    let market = Market::shared(dates)?;
    let rows = mainline_history(&market, 1, kind, filter)?
        .pop()
        .map(|d| d.rows)
        .unwrap_or_default();
    Ok((rows, names()))
}

pub fn mainline_leaders(dates: &[String], keep: usize, kind: Kind, filter: &Filter) -> Result<Vec<Leader>> {
    let market = Market::shared(dates)?;
    Ok(mainline::leaders(&mainline_history(&market, keep, kind, filter)?))
}

/// 阶段段：最后 `keep` 天的阶段合段，每段附段内主导概念主线前 3。
pub fn phase_segments(dates: &[String], keep: usize, filter: &Filter) -> Result<Vec<(Segment, Vec<SegmentMainline>)>> {
    let market = Market::shared(dates)?;
    let rows = phase_rows(&market)?;
    let labels = phase::classify(&rows);
    let skip = rows.len().saturating_sub(keep);
    let (window, labels): (Vec<LadderDay>, Vec<Phase>) = rows.into_iter().zip(labels).skip(skip).unzip();
    let history = mainline_history(&market, keep, Kind::Concept, filter)?;
    Ok(phase::segments(&window, &labels)
        .into_iter()
        .map(|segment| {
            let top = mainline::segment_mainlines(&history, &segment.start, &segment.end, 3);
            (segment, top)
        })
        .collect())
}

/// 连板 / 连跌梯队：`dates` 最后一天的日 K 交给 [`ladder::ladder`] 判。
pub fn limit_ladder(dates: &[String], direction: Direction) -> Result<Vec<LadderRow>> {
    let market = Market::shared(dates)?;
    let stocks = universe();
    let mut columns: [Vec<f64>; 7] = Default::default();
    let (mut consec, mut prev_consec) = (Vec::new(), Vec::new());
    for (s, stock) in stocks.iter().enumerate() {
        let bars = &market.bars[s];
        let bar = bars.last().expect("至少一天");
        let prev = bars.len().checked_sub(2).map(|i| bars[i]);
        let (lu, ld) = limit_prices(stock, bar.prev_close);
        for (column, value) in columns
            .iter_mut()
            .zip([bar.open, bar.high, bar.low, bar.close, bar.prev_close, lu, ld])
        {
            column.push(value);
        }
        let (today, yesterday) = match direction {
            Direction::Up => (bar.up, prev.map_or(0, |p| p.up)),
            Direction::Down => (bar.down, prev.map_or(0, |p| p.down)),
        };
        consec.push(i32::from(today));
        prev_consec.push(i32::from(yesterday));
    }
    let [open, high, low, close, prev_close, lu, ld] = columns;
    let frame = DataFrame::new_infer_height(vec![
        Column::new(
            "symbol".into(),
            stocks.iter().map(|s| s.symbol.as_str()).collect::<Vec<_>>(),
        ),
        Column::new(
            "name".into(),
            stocks.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(),
        ),
        Column::new("open".into(), open),
        Column::new("high".into(), high),
        Column::new("low".into(), low),
        Column::new("close".into(), close),
        Column::new("prev_close".into(), prev_close),
        Column::new("limit_up_price".into(), lu),
        Column::new("limit_down_price".into(), ld),
        Column::new("consec".into(), consec),
        Column::new("prev_consec".into(), prev_consec),
    ])?;
    ladder::ladder(frame, direction)
}

fn member_names(stock: &Stock, kind: Kind) -> Vec<String> {
    match kind {
        Kind::Concept => stock.concepts.iter().map(|&c| concepts()[c].clone()).collect(),
        Kind::Industry => vec![industry_two(stock)],
    }
}

/// 板块涨幅轮动：最后 `keep` 天每天的排名与各成员的轮动信号。
pub fn board_rotation(dates: &[String], keep: usize, kind: Kind) -> Result<Vec<MemberTrend>> {
    let market = Market::shared(dates)?;
    let stocks = universe();
    let offset = dates.len() - market.bars[0].len();
    let from = market.tail(keep);
    let (mut symbols, mut on, mut pcts) = (Vec::new(), Vec::new(), Vec::new());
    for (s, stock) in stocks.iter().enumerate() {
        for (d, bar) in market.bars[s].iter().enumerate().skip(from) {
            symbols.push(stock.symbol.as_str());
            on.push(dates[offset + d].as_str());
            pcts.push(round4(bar.change()));
        }
    }
    let changes = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("change_pct".into(), pcts),
    ])?;
    let pairs: Vec<(String, String)> = stocks
        .iter()
        .flat_map(|stock| member_names(stock, kind).into_iter().map(|m| (stock.symbol.clone(), m)))
        .collect();
    let membership = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), pairs.iter().map(|p| p.0.as_str()).collect::<Vec<_>>()),
        Column::new("member".into(), pairs.iter().map(|p| p.1.as_str()).collect::<Vec<_>>()),
    ])?;
    Ok(rotation::trends(&rotation::matrix(changes, membership)?))
}

pub struct MemberStock {
    pub symbol: String,
    pub name: String,
    pub change: f64,
    pub boards: u32,
    pub amount: f64,
}

/// 板块成分：`dates` 最后一天，一个概念（或行业的前一两级、第二级）里的票，按涨跌幅从高到低。
pub fn board_members(dates: &[String], member: &str) -> Result<Vec<MemberStock>> {
    let market = Market::shared(dates)?;
    let mut out: Vec<MemberStock> = universe()
        .iter()
        .enumerate()
        .filter(|(_, stock)| {
            let industry = INDUSTRIES[stock.industry];
            stock.concepts.iter().any(|&c| concepts()[c] == member)
                || industry == member
                || industry.starts_with(&format!("{member}-"))
                || industry_name(stock) == member
        })
        .map(|(s, stock)| {
            let bar = market.last(s);
            MemberStock {
                symbol: stock.symbol.clone(),
                name: stock.name.clone(),
                change: round4(bar.change()),
                boards: u32::from(bar.up),
                amount: bar.amount,
            }
        })
        .collect();
    out.sort_by(|a, b| b.change.total_cmp(&a.change).then(a.symbol.cmp(&b.symbol)));
    Ok(out)
}

/// 异动边缘：3、10、30 日累计涨跌幅减去同一组票（板块基准）等权平均的同期涨跌幅。
pub fn abnormal_edge(dates: &[String]) -> Result<Vec<EdgeRow>> {
    let market = Market::shared(dates)?;
    let stocks = universe();
    let ret = |bars: &[Bar], n: usize| -> Option<f64> {
        let end = bars.last()?.close;
        let start = bars.len().checked_sub(n + 1).map(|i| bars[i].close)?;
        Some(end / start - 1.0)
    };
    let mut bench: HashMap<&str, [(f64, f64); 3]> = HashMap::new();
    for (s, stock) in stocks.iter().enumerate() {
        let entry = bench.entry(bench_key(&stock.symbol)).or_insert([(0.0, 0.0); 3]);
        for (i, n) in abnormal::WINDOWS.into_iter().enumerate() {
            if let Some(r) = ret(&market.bars[s], n) {
                entry[i].0 += r;
                entry[i].1 += 1.0;
            }
        }
    }
    let snapshots: Vec<Snapshot> = stocks
        .iter()
        .enumerate()
        .map(|(s, stock)| {
            let bars = &market.bars[s];
            let b = bench[bench_key(&stock.symbol)];
            let mut deviate = [None; 3];
            for (i, n) in abnormal::WINDOWS.into_iter().enumerate() {
                deviate[i] = ret(bars, n).map(|r| r - if b[i].1 > 0.0 { b[i].0 / b[i].1 } else { 0.0 });
            }
            let bar = market.last(s);
            Snapshot {
                symbol: stock.symbol.clone(),
                name: stock.name.clone(),
                close: Some(bar.close),
                change: Some(round4(bar.change())),
                deviate,
            }
        })
        .collect();
    Ok(abnormal::overview(
        &snapshots,
        &HashMap::new(),
        true,
        abnormal::MIN_CLOSENESS,
        abnormal::LIMIT,
    ))
}

/// 当天全市场一只一行（模拟行情的快照、涨停池都从它出）。
pub struct DayRow {
    pub index: usize,
    pub bar: Bar,
    pub prev: Option<Bar>,
    pub limit_up: f64,
    pub limit_down: f64,
}

pub fn universe_day(dates: &[String]) -> Result<Vec<DayRow>> {
    let market = Market::shared(dates)?;
    Ok(universe()
        .iter()
        .enumerate()
        .map(|(s, stock)| {
            let bars = &market.bars[s];
            let bar = *bars.last().expect("至少一天");
            let (limit_up, limit_down) = limit_prices(stock, bar.prev_close);
            DayRow {
                index: s,
                bar,
                prev: bars.len().checked_sub(2).map(|i| bars[i]),
                limit_up,
                limit_down,
            }
        })
        .collect())
}

/// 板块（概念，或行业的第二级）当天的行情：成分股等权的涨跌幅、涨跌家数、领涨股、成交额、流通市值、换手、资金净流入（按涨跌摊的成交额估）。
pub struct BoardRow {
    pub code: String,
    pub name: String,
    pub change: f64,
    pub rising: u32,
    pub falling: u32,
    pub leader: usize,
    pub leader_change: f64,
    pub amount: f64,
    pub float_cap: f64,
    pub turnover: f64,
    pub net_inflow: f64,
    pub limit_ups: u32,
}

pub fn boards(dates: &[String], kind: Kind) -> Result<Vec<BoardRow>> {
    let market = Market::shared(dates)?;
    let stocks = universe();
    let names: Vec<String> = match kind {
        Kind::Concept => concepts().to_vec(),
        Kind::Industry => {
            let mut v: Vec<String> = Vec::new();
            for i in INDUSTRIES {
                let name = i.split('-').nth(1).unwrap_or_default().to_string();
                if !v.contains(&name) {
                    v.push(name);
                }
            }
            v
        }
    };
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); names.len()];
    for (s, stock) in stocks.iter().enumerate() {
        match kind {
            Kind::Concept => stock.concepts.iter().for_each(|&c| groups[c].push(s)),
            Kind::Industry => {
                if let Some(i) = names.iter().position(|n| n == industry_name(stock)) {
                    groups[i].push(s);
                }
            }
        }
    }
    let prefix = if kind == Kind::Concept { "BK1" } else { "BK0" };
    let mut rows: Vec<BoardRow> = names
        .iter()
        .zip(groups)
        .enumerate()
        .filter(|(_, (_, members))| !members.is_empty())
        .map(|(i, (name, members))| {
            let bars: Vec<&Bar> = members.iter().map(|&s| market.last(s)).collect();
            let n = bars.len() as f64;
            let change = bars.iter().map(|b| b.change()).sum::<f64>() / n;
            let leader = *members
                .iter()
                .max_by(|&&a, &&b| market.last(a).change().total_cmp(&market.last(b).change()))
                .expect("非空");
            let float_cap: f64 = members
                .iter()
                .map(|&s| stocks[s].float_shares * market.last(s).close)
                .sum();
            let volume: f64 = bars.iter().map(|b| b.volume).sum();
            let float: f64 = members.iter().map(|&s| stocks[s].float_shares).sum();
            BoardRow {
                code: format!("{prefix}{i:03}"),
                name: name.clone(),
                change: round4(change),
                rising: bars.iter().filter(|b| b.change() > 0.0).count() as u32,
                falling: bars.iter().filter(|b| b.change() < 0.0).count() as u32,
                leader,
                leader_change: round4(market.last(leader).change()),
                amount: bars.iter().map(|b| b.amount).sum(),
                float_cap: float_cap.round(),
                turnover: round4(volume / float),
                net_inflow: bars.iter().map(|b| (b.amount * b.change() * 3.0).round()).sum(),
                limit_ups: bars.iter().filter(|b| b.status == Status::LimitUp).count() as u32,
            }
        })
        .collect();
    rows.sort_by(|a, b| b.change.total_cmp(&a.change));
    Ok(rows)
}

/// 当天的涨跌分布：涨停、>7%、5–7%、3–5%、0–3%、平、0–3%、3–5%、5–7%、<−7%、跌停各几家（同 cn.breadth 的档），加两市成交额。
pub fn breadth(dates: &[String]) -> Result<([u32; 11], f64)> {
    let market = Market::shared(dates)?;
    let mut out = [0u32; 11];
    let mut amount = 0.0;
    for s in 0..universe().len() {
        let bar = market.last(s);
        amount += bar.amount;
        let pct = round4(bar.change()) * 100.0;
        let slot = match bar.status {
            Status::LimitUp => 0,
            Status::LimitDown => 10,
            _ if pct > 7.0 => 1,
            _ if pct > 5.0 => 2,
            _ if pct > 3.0 => 3,
            _ if pct > 0.0 => 4,
            _ if pct == 0.0 => 5,
            _ if pct > -3.0 => 6,
            _ if pct > -5.0 => 7,
            _ if pct > -7.0 => 8,
            _ => 9,
        };
        out[slot] += 1;
    }
    Ok((out, amount))
}

#[cfg(test)]
mod tests {
    use super::super::market::tests::trading_days;
    use super::*;

    #[test]
    fn phase_cycle_visits_several_phases_and_is_deterministic() {
        let dates = trading_days(200);
        let first = market_phase(&dates, 160).unwrap();
        assert_eq!(first.len(), 160);
        let seen: std::collections::HashSet<&str> = first.iter().map(|(_, p)| p.key()).collect();
        assert!(seen.len() >= 4, "{seen:?}");
        let again = market_phase(&dates, 160).unwrap();
        assert!(first.iter().zip(&again).all(|(a, b)| a.0 == b.0 && a.1 == b.1));
    }

    #[test]
    fn everything_agrees_on_today_s_limit_ups() {
        let dates = trading_days(80);
        let day = universe_day(&dates).unwrap();
        let sealed = day.iter().filter(|r| r.bar.status == Status::LimitUp).count() as u32;
        let first_boards = day.iter().filter(|r| r.bar.up == 1).count() as u32;
        let phase = market_phase(&dates, 1).unwrap().pop().unwrap().0;
        assert_eq!(phase.first_board, first_boards);
        assert_eq!(phase.first_board + phase.ge2, sealed);
        let ladder = limit_ladder(&dates, Direction::Up).unwrap();
        assert_eq!(ladder.iter().filter(|r| r.status == "limit_up").count() as u32, sealed);
        assert_eq!(breadth(&dates).unwrap().0[0], sealed);
    }

    #[test]
    fn mainline_filter_and_leaders() {
        let dates = trading_days(40);
        let (rows, names) = mainline(&dates, Kind::Concept, &Filter::default()).unwrap();
        assert!(!rows.is_empty());
        assert!(rows.iter().all(|r| !BROAD.contains(&r.member.as_str())));
        assert!(rows.iter().all(|r| names.contains_key(&r.leader_symbol)));
        let top = rows[0].member.clone();
        let blocked = mainline(
            &dates,
            Kind::Concept,
            &Filter {
                blacklist: vec![top.clone()],
                ..Filter::default()
            },
        )
        .unwrap()
        .0;
        assert!(blocked.iter().all(|r| r.member != top));
        let wide = mainline(
            &dates,
            Kind::Concept,
            &Filter {
                max_members: 10_000,
                ..Filter::default()
            },
        )
        .unwrap()
        .0;
        assert!(wide.iter().any(|r| BROAD.contains(&r.member.as_str())));
        let leaders = mainline_leaders(&dates, 20, Kind::Concept, &Filter::default()).unwrap();
        assert!(leaders.iter().map(|l| l.top1_days).sum::<u32>() <= 20);
    }

    #[test]
    fn segments_cover_the_window() {
        let dates = trading_days(160);
        let segments = phase_segments(&dates, 120, &Filter::default()).unwrap();
        assert_eq!(segments.iter().map(|(s, _)| s.days).sum::<u32>(), 120);
        assert!(segments.windows(2).all(|w| w[0].0.next == Some(w[1].0.phase)));
        assert!(segments.iter().any(|(_, top)| !top.is_empty()));
    }

    #[test]
    fn ladders_have_every_status() {
        let dates = trading_days(60);
        let up = limit_ladder(&dates, Direction::Up).unwrap();
        for status in ["limit_up", "broken", "failed"] {
            assert!(up.iter().any(|r| r.status == status), "{status}");
        }
        let down = limit_ladder(&dates, Direction::Down).unwrap();
        assert!(down.iter().any(|r| r.status == "limit_down"));
    }

    #[test]
    fn rotation_flags_every_kind_of_signal() {
        let dates = trading_days(80);
        let trends = board_rotation(&dates, 12, Kind::Concept).unwrap();
        assert_eq!(trends.len(), concepts().len());
        let seen: std::collections::HashSet<&str> =
            trends.iter().flat_map(|t| t.signals.iter().map(|s| s.key())).collect();
        let mut best: Vec<(f64, f64, &str)> = trends
            .iter()
            .map(|t| (t.avg_rank, t.rank_std, t.member.as_str()))
            .collect();
        best.sort_by(|a, b| a.0.total_cmp(&b.0));
        for key in ["persistent", "rising", "fading", "institutional", "hot_money"] {
            assert!(seen.contains(key), "{key} 没出现：{seen:?} {:?}", &best[..12]);
        }
        let members = board_members(&dates, &concepts()[0]).unwrap();
        assert!(!members.is_empty());
        assert!(members.windows(2).all(|w| w[0].change >= w[1].change));
    }

    #[test]
    fn boards_and_breadth_add_up() {
        let dates = trading_days(40);
        let (b, amount) = breadth(&dates).unwrap();
        assert_eq!(b.iter().sum::<u32>(), universe().len() as u32);
        assert!(amount > 0.0);
        let industries = boards(&dates, Kind::Industry).unwrap();
        assert!(industries.windows(2).all(|w| w[0].change >= w[1].change));
        assert!(boards(&dates, Kind::Concept).unwrap().len() > 300);
    }

    #[test]
    fn abnormal_edge_sorted_and_capped() {
        let rows = abnormal_edge(&trading_days(60)).unwrap();
        assert!(rows.len() <= abnormal::LIMIT);
        assert!(rows.windows(2).all(|w| w[0].max_closeness >= w[1].max_closeness));
    }
}

/// 情绪曲线（大面、大肉、压力高度、最新高度）：最后 `keep` 天，每天一份，从早到晚。
pub fn emotion(dates: &[String], keep: usize) -> Result<Vec<(String, emotion::Day)>> {
    let market = Market::shared(dates)?;
    let stocks = universe();
    let start = market.tail(keep);
    let kept = market.bars[0].len();
    let offset = market.dates.len() - kept;
    Ok((start..kept)
        .map(|i| {
            let d = offset + i;
            let rows: Vec<emotion::Bar> = stocks
                .iter()
                .enumerate()
                .map(|(s, stock)| {
                    let bar = market.bars[s][i];
                    let (limit_up, limit_down) = limit_prices(stock, bar.prev_close);
                    emotion::Bar {
                        symbol: stock.symbol.clone(),
                        name: stock.name.clone(),
                        board: stock.board.key().to_string(),
                        limit_percent: Some(stock.limit() * 100.0),
                        limit_up,
                        limit_down,
                        prev_close: Some(bar.prev_close),
                        high: Some(bar.high),
                        low: Some(bar.low),
                        close: Some(bar.close),
                        prev_streak: (d > 0).then(|| u32::from(market.up[d - 1][s])),
                    }
                })
                .collect();
            (
                market.dates[d].clone(),
                emotion::day(&rows, emotion::DEFAULT_RATIO, emotion::DEFAULT_RATIO),
            )
        })
        .collect())
}
