// SPDX-License-Identifier: AGPL-3.0-only
//! 模拟全市场（market.rs）上的各张表：情绪周期、主线、梯队、轮动、成分、异动边缘（算在 cycle.rs，跟真实数据同一套），加给模拟行情源的当天全市场、板块与涨跌分布。
//! `dates` 一律是从模拟市场起点（服务定）到要的那天的全部交易日，从早到晚。

use std::collections::HashMap;

use super::abnormal::{self, EdgeRow, bench_key};
use super::cycle::{self, DayBar, MemberStock, Members, Tape};
use super::emotion;
use super::ladder::{Direction, LadderRow};
use super::mainline::{Filter, Kind, Leader, MainlineRow, SegmentMainline};
use super::market::{
    BROAD, Bar, INDUSTRIES, Market, Status, Stock, concepts, intensity, limit_prices, round4, state_of, universe,
};
use super::phase::{LadderDay, Phase, Segment};
use super::rotation::MemberTrend;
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

/// 模拟市场是一份 [`Tape`]：连板、涨停炸板由生成时定，不按价格再判一遍；日 K 只有最后 SHARED_KEEP 天。
impl Tape for Market {
    fn dates(&self) -> &[String] {
        &self.dates
    }
    fn stocks(&self) -> usize {
        universe().len()
    }
    fn symbol(&self, s: usize) -> &str {
        &universe()[s].symbol
    }
    fn name(&self, s: usize, _: usize) -> &str {
        &universe()[s].name
    }
    fn up(&self, s: usize, d: usize) -> Option<u32> {
        Some(u32::from(self.up[d][s]))
    }
    fn down(&self, s: usize, d: usize) -> Option<u32> {
        Some(u32::from(self.down[d][s]))
    }
    fn day(&self, s: usize, d: usize) -> Option<DayBar> {
        let bars = &self.bars[s];
        let bar = bars.get(d.checked_sub(self.dates.len() - bars.len())?)?;
        Some(DayBar {
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            prev_close: bar.prev_close,
            amount: bar.amount,
            limits: Some(limit_prices(&universe()[s], bar.prev_close)),
        })
    }
    fn sealed(&self, d: usize) -> (u32, u32) {
        self.sealed[d]
    }
    fn state(&self, d: usize) -> Option<String> {
        Some(state_of(intensity(self.days[d])).to_string())
    }
}

/// 情绪周期阶段：`dates` 含预热的日子，只回最后 `keep` 天。
pub fn market_phase(dates: &[String], keep: usize) -> Result<Vec<(LadderDay, Phase)>> {
    cycle::market_phase(&*Market::shared(dates)?, keep)
}

/// 全市场的概念与行业成分；`broad` 为真时带上宽基、风格标签（主线要靠过滤去掉它们，轮动不看它们）。
fn members(broad: bool) -> Members {
    let names = concepts();
    let mut out = Members::default();
    for stock in universe() {
        let tags = stock.concepts.iter().map(|&c| names[c].clone());
        let wide = stock.broad.iter().filter(|_| broad).map(|&b| BROAD[b].to_string());
        out.concept
            .extend(tags.chain(wide).map(|name| (stock.symbol.clone(), name)));
        out.industry.push((stock.symbol.clone(), industry_two(stock)));
    }
    out
}

pub fn mainline(dates: &[String], kind: Kind, filter: &Filter) -> Result<(Vec<MainlineRow>, HashMap<String, String>)> {
    let market = Market::shared(dates)?;
    let rows = cycle::mainline_history(&*market, 1, &members(true), kind, filter)?
        .pop()
        .map(|d| d.rows)
        .unwrap_or_default();
    Ok((rows, names()))
}

pub fn mainline_leaders(dates: &[String], keep: usize, kind: Kind, filter: &Filter) -> Result<Vec<Leader>> {
    cycle::mainline_leaders(&*Market::shared(dates)?, keep, &members(true), kind, filter)
}

/// 阶段段：最后 `keep` 天的阶段合段，每段附段内主导概念主线前 3。
pub fn phase_segments(
    dates: &[String],
    keep: usize,
    filter: &Filter,
) -> Result<Vec<(Segment, Option<Vec<SegmentMainline>>)>> {
    cycle::phase_segments(&*Market::shared(dates)?, keep, Some(&members(true)), filter)
}

/// `dates` 最后一天的连板 / 连跌梯队。
pub fn limit_ladder(dates: &[String], direction: Direction) -> Result<Vec<LadderRow>> {
    cycle::limit_ladder(&*Market::shared(dates)?, direction)
}

/// 板块涨幅轮动：最后 `keep` 天每天的排名与各成员的轮动信号。
pub fn board_rotation(dates: &[String], keep: usize, kind: Kind) -> Result<Vec<MemberTrend>> {
    cycle::board_rotation(&*Market::shared(dates)?, keep, &members(false), kind)
}

/// `dates` 最后一天一个概念（或行业的前一两级、第二级）里的票，按涨跌幅从高到低；没有这个板块是空的。
pub fn board_members(dates: &[String], member: &str) -> Result<Vec<MemberStock>> {
    let market = Market::shared(dates)?;
    Ok(cycle::board_members(&*market, &members(false), member).unwrap_or_default())
}

/// 异动边缘：模拟市场没有指数，板块基准是同一块板的票等权平均的同期涨跌幅。
pub fn abnormal_edge(dates: &[String]) -> Result<Vec<EdgeRow>> {
    let market = Market::shared(dates)?;
    let last = market.dates.len() - 1;
    let mut bench: HashMap<(&'static str, usize), (f64, f64)> = HashMap::new();
    for (s, stock) in universe().iter().enumerate() {
        for from in abnormal::WINDOWS.into_iter().filter_map(|n| (last + 1).checked_sub(n)) {
            let Some(start) = market.day(s, from) else { continue };
            let entry = bench.entry((bench_key(&stock.symbol), from)).or_default();
            entry.0 += market.last(s).close / start.prev_close - 1.0;
            entry.1 += 1.0;
        }
    }
    Ok(cycle::abnormal_edge(&*market, |key, from| {
        bench.get(&(key, from)).map(|(sum, count)| sum / count)
    }))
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
        assert!(segments.iter().any(|(_, top)| !top.as_ref().unwrap().is_empty()));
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
