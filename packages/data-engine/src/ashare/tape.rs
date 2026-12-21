// SPDX-License-Identifier: AGPL-3.0-only
//! 真实的全市场日线存档（服务 exchanges/ashare/day-bars.ts，通达信盘后包）摆成 cycle.rs 要的 [`Tape`]：涨跌停价由调用方按规则表给，
//! 这里判每只票每天的涨停、炸板、跌停与连板、连跌数；看哪一天就从那天往回取一段（[`Archive::until`]）。
//! 存档一直是同一份，补进一天只交那一天的格子（[`Archive::update`]），头一次也是同一个入口，把存下的日子一起交；连板数每次从格子整份重数，不会跟着旧数走。
//!
//! 口径照 tick-stock-panel 的 `backend/app/indicators/pipeline.py`（@2fcd397，2026-12-22 读）：涨停 = 收盘 ≥ 涨停价，炸板 = 最高 ≥ 涨停价而收盘没封住，
//! 跌停 = 收盘 ≤ 跌停价；停牌日先去掉，所以停牌前后的涨停接着数；不设涨跌幅的日子不算涨停，连板从 0 起。
//! 价格与系数存 f32：A 股的价是两位小数，取出来按分取整就是原值，5600 只 × 260 天约省一半内存。

use std::collections::HashMap;

use super::cycle::{DayBar, Tape};
use super::market::round2;
use crate::Result;
use crate::error::invalid;

/// 从那天往回要留的交易日：阶段先做约 5 日平滑（系数 1/3，20 天后初值只剩 (2/3)^20 ≈ 0.03%），连板数也从存档头一天才开始数。
/// 2026-12-22 用真实存档实测：到 2025-12-26 为止的 238 个交易日里最长 18 连板。
pub const WARMUP: usize = 20;

/// 要写进存档的一批：这一刻的日历、名单与基准整份给（都很小），格子只给 `days` 这几天。
#[derive(Default)]
pub struct Update {
    pub dates: Vec<String>,
    /// 每天存没存；没存的日子前后接不上，往回取一段时到它为止。
    pub stored: Vec<bool>,
    pub symbols: Vec<String>,
    /// 每只票到哪一天（下标，不含）为止不设涨跌幅。
    pub free: Vec<u32>,
    /// 简称的变动：（票，从哪天起，简称），同一只票按天从早到晚。
    pub names: Vec<(u32, u32, String)>,
    /// 板块基准（abnormal.rs 的 bench_key）→ 每天的（收，昨收），没有是 NaN。
    pub bench: HashMap<String, Vec<(f64, f64)>>,
    /// 下面各列给的是哪几天（日历里的下标）；列按 [第几天][票] 摊平：`第几天 * 票数 + 票`，那天没有这只票是 NaN。
    pub days: Vec<u32>,
    pub open: Vec<f32>,
    pub high: Vec<f32>,
    pub low: Vec<f32>,
    pub close: Vec<f32>,
    pub prev_close: Vec<f32>,
    /// 涨跌停价；没有规则是 NaN。不设涨跌幅的那几天由 `free` 管，这里照给。
    pub limit_up: Vec<f32>,
    pub limit_down: Vec<f32>,
    pub amount: Vec<f64>,
}

/// 一只票一天。
#[derive(Clone, Copy)]
struct Cell {
    open: f32,
    high: f32,
    low: f32,
    close: f32,
    prev_close: f32,
    limit_up: f32,
    limit_down: f32,
    /// 连板、连跌数；那天没成交是 IDLE。
    up: u16,
    down: u16,
    amount: f64,
}

const IDLE: u16 = u16::MAX;

const BLANK: Cell = Cell {
    open: f32::NAN,
    high: f32::NAN,
    low: f32::NAN,
    close: f32::NAN,
    prev_close: f32::NAN,
    limit_up: f32::NAN,
    limit_down: f32::NAN,
    up: IDLE,
    down: IDLE,
    amount: f64::NAN,
};

#[derive(Clone)]
struct Stock {
    symbol: String,
    names: Vec<(u32, String)>,
    free: u32,
    cells: Vec<Cell>,
}

#[derive(Clone, Default)]
pub struct Archive {
    dates: Vec<String>,
    stored: Vec<bool>,
    bench: HashMap<String, Vec<(f64, f64)>>,
    stocks: Vec<Stock>,
    /// 每天的（涨停，炸板）家数。
    sealed: Vec<(u32, u32)>,
}

fn price(value: f32) -> f64 {
    round2(f64::from(value))
}

impl Stock {
    /// 有成交的那天才有；停牌日盘后包的开高低是 0、收盘抄昨收。
    fn bar(&self, d: usize) -> Option<DayBar> {
        let cell = &self.cells[d];
        let limited = d >= self.free as usize && cell.limit_up.is_finite() && cell.limit_down.is_finite();
        let bar = DayBar {
            open: price(cell.open),
            high: price(cell.high),
            low: price(cell.low),
            close: price(cell.close),
            prev_close: price(cell.prev_close),
            amount: cell.amount,
            limits: limited.then(|| (price(cell.limit_up), price(cell.limit_down))),
        };
        (bar.high > 0.0 && bar.close > 0.0 && bar.prev_close > 0.0).then_some(bar)
    }
}

impl Archive {
    /// 写进一批：日历移了就按日期把旧格子搬过去，名单变了就按代码对上，再盖掉 `days` 这几天，最后重数连板。
    /// 给的东西对不上是报错，这时存档一格没动。
    pub fn update(&mut self, update: Update) -> Result<()> {
        let (days, stocks) = (update.dates.len(), update.symbols.len());
        let cells = update.days.len() * stocks;
        let prices = [
            &update.open,
            &update.high,
            &update.low,
            &update.close,
            &update.prev_close,
            &update.limit_up,
            &update.limit_down,
        ];
        if prices.iter().any(|column| column.len() != cells)
            || update.amount.len() != cells
            || update.stored.len() != days
            || update.free.len() != stocks
        {
            return invalid(format!("日线存档的列长不对：{stocks} 只 × {} 天", update.days.len()));
        }
        if update.days.iter().any(|&d| d as usize >= days) || update.names.iter().any(|n| n.0 as usize >= stocks) {
            return invalid("日线存档的下标越界");
        }

        if self.dates != update.dates {
            let at: HashMap<&str, usize> = self
                .dates
                .iter()
                .enumerate()
                .map(|(d, date)| (date.as_str(), d))
                .collect();
            let from: Vec<Option<usize>> = update.dates.iter().map(|date| at.get(date.as_str()).copied()).collect();
            for stock in &mut self.stocks {
                stock.cells = from.iter().map(|d| d.map_or(BLANK, |d| stock.cells[d])).collect();
            }
        }
        let mut known: HashMap<String, Vec<Cell>> = std::mem::take(&mut self.stocks)
            .into_iter()
            .map(|stock| (stock.symbol, stock.cells))
            .collect();
        self.stocks = update
            .symbols
            .into_iter()
            .zip(update.free)
            .map(|(symbol, free)| Stock {
                cells: known.remove(&symbol).unwrap_or_else(|| vec![BLANK; days]),
                symbol,
                names: Vec::new(),
                free,
            })
            .collect();
        for (s, from, name) in update.names {
            self.stocks[s as usize].names.push((from, name));
        }
        for (row, &d) in update.days.iter().enumerate() {
            for (s, stock) in self.stocks.iter_mut().enumerate() {
                let i = row * stocks + s;
                stock.cells[d as usize] = Cell {
                    open: update.open[i],
                    high: update.high[i],
                    low: update.low[i],
                    close: update.close[i],
                    prev_close: update.prev_close[i],
                    limit_up: update.limit_up[i],
                    limit_down: update.limit_down[i],
                    amount: update.amount[i],
                    ..BLANK
                };
            }
        }
        self.dates = update.dates;
        self.stored = update.stored;
        self.bench = update.bench;
        self.count();
        Ok(())
    }

    /// 从头数连板、连跌与每天的涨停、炸板家数。
    fn count(&mut self) {
        self.sealed = vec![(0, 0); self.dates.len()];
        for stock in &mut self.stocks {
            let (mut up, mut down) = (0u16, 0u16);
            for (d, sealed) in self.sealed.iter_mut().enumerate() {
                let bar = if self.stored[d] {
                    stock.bar(d)
                } else {
                    (up, down) = (0, 0);
                    None
                };
                let counts = bar.map(|bar| {
                    let (mut is_up, mut is_down) = (false, false);
                    if let Some((limit_up, limit_down)) = bar.limits {
                        is_up = bar.close >= limit_up;
                        is_down = bar.close <= limit_down;
                        if is_up {
                            sealed.0 += 1;
                        } else if bar.high >= limit_up {
                            sealed.1 += 1;
                        }
                    }
                    up = if is_up { up + 1 } else { 0 };
                    down = if is_down { down + 1 } else { 0 };
                    (up, down)
                });
                (stock.cells[d].up, stock.cells[d].down) = counts.unwrap_or((IDLE, IDLE));
            }
        }
    }

    /// 看 `end` 这一天：从它往回到最近一个没存的日子（或存档开头）为止的一段；那天没存是 None。
    pub fn until(&self, end: usize) -> Option<Until<'_>> {
        let stored = self.stored.get(..=end)?;
        if !stored[end] {
            return None;
        }
        let start = stored.iter().rposition(|&kept| !kept).map_or(0, |gap| gap + 1);
        Some(Until {
            archive: self,
            start,
            dates: &self.dates[start..=end],
        })
    }
}

/// 存档里到某一天为止、中间不缺日的一段。
pub struct Until<'a> {
    archive: &'a Archive,
    start: usize,
    dates: &'a [String],
}

impl Until<'_> {
    /// 去掉前面 [`WARMUP`] 天以后还能出几天。
    pub fn usable(&self) -> usize {
        self.dates.len().saturating_sub(WARMUP)
    }

    /// 板块基准从第 `from` 天的前收到最后一天收盘的涨跌幅；两头有一头没存是 None。
    pub fn bench(&self, key: &str, from: usize) -> Option<f64> {
        let days = self.archive.bench.get(key)?;
        let (_, before) = *days.get(self.start + from)?;
        let (close, _) = *days.get(self.start + self.dates.len() - 1)?;
        (before > 0.0 && close > 0.0).then(|| close / before - 1.0)
    }

    fn cell(&self, s: usize, d: usize) -> &Cell {
        &self.archive.stocks[s].cells[self.start + d]
    }
}

fn traded(count: u16) -> Option<u32> {
    (count != IDLE).then_some(u32::from(count))
}

impl Tape for Until<'_> {
    fn dates(&self) -> &[String] {
        self.dates
    }
    fn stocks(&self) -> usize {
        self.archive.stocks.len()
    }
    fn symbol(&self, s: usize) -> &str {
        &self.archive.stocks[s].symbol
    }
    fn name(&self, s: usize, d: usize) -> &str {
        let (names, day) = (&self.archive.stocks[s].names, (self.start + d) as u32);
        let at = names.partition_point(|(from, _)| *from <= day).saturating_sub(1);
        names.get(at).map_or("", |(_, name)| name.as_str())
    }
    fn up(&self, s: usize, d: usize) -> Option<u32> {
        traded(self.cell(s, d).up)
    }
    fn down(&self, s: usize, d: usize) -> Option<u32> {
        traded(self.cell(s, d).down)
    }
    fn day(&self, s: usize, d: usize) -> Option<DayBar> {
        self.archive.stocks[s].bar(self.start + d)
    }
    fn sealed(&self, d: usize) -> (u32, u32) {
        self.archive.sealed[self.start + d]
    }
    /// 真实数据没有往日的综合分，不拿近似的顶。
    fn state(&self, _: usize) -> Option<String> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::super::cycle;
    use super::super::ladder::Direction;
    use super::*;

    /// 一只票一天：开高低收同一个价、昨收、涨跌停价（没有就是不设涨跌幅）。
    type Point = Option<(f32, f32, Option<(f32, f32)>)>;

    const HALT: Point = None;
    fn up(prev: f32) -> Point {
        let limit = (prev * 110.0).round() / 100.0;
        Some((limit, prev, Some((limit, (prev * 90.0).round() / 100.0))))
    }
    fn flat(prev: f32) -> Point {
        Some((prev, prev, Some((prev * 1.1, prev * 0.9))))
    }
    fn free(close: f32, prev: f32) -> Point {
        Some((close, prev, None))
    }

    /// 把 `days` 这几天的格子写成一批；日历、名单、基准照整份的给。
    fn update(dates: Vec<String>, stored: Vec<bool>, days: &[usize], stocks: &[(&str, Vec<Point>)]) -> Update {
        let mut update = Update {
            bench: HashMap::from([(
                "SH".to_string(),
                (0..dates.len()).map(|d| (101.0 + d as f64, 100.0 + d as f64)).collect(),
            )]),
            dates,
            stored,
            symbols: stocks.iter().map(|(symbol, _)| symbol.to_string()).collect(),
            free: vec![0; stocks.len()],
            names: (0u32..)
                .zip(stocks)
                .map(|(s, (symbol, _))| (s, 0, symbol.to_string()))
                .collect(),
            days: days.iter().map(|&d| d as u32).collect(),
            ..Update::default()
        };
        for &d in days {
            for (_, cells) in stocks {
                let (price, prev, limits) = cells[d].map_or((0.0, f32::NAN, None), |c| c);
                for column in [&mut update.open, &mut update.high, &mut update.low, &mut update.close] {
                    column.push(price);
                }
                update.prev_close.push(prev);
                update.limit_up.push(limits.map_or(f32::NAN, |l| l.0));
                update.limit_down.push(limits.map_or(f32::NAN, |l| l.1));
                update.amount.push(1.0);
            }
        }
        update
    }

    fn dates(days: usize) -> Vec<String> {
        (0..days).map(|d| format!("d{d:02}")).collect()
    }

    fn archive(days: usize, stocks: Vec<(&str, Vec<Point>)>, stored: impl Fn(usize) -> bool) -> Archive {
        let mut archive = Archive::default();
        let all: Vec<usize> = (0..days).collect();
        archive
            .update(update(
                dates(days),
                all.iter().map(|&d| stored(d)).collect(),
                &all,
                &stocks,
            ))
            .unwrap();
        archive
    }

    #[test]
    fn a_halt_does_not_break_a_streak_but_a_missing_day_does() {
        let stock = || vec![("600000.XSHG", vec![up(10.0), up(11.0), HALT, up(12.1)])];
        let whole = archive(4, stock(), |_| true);
        let tape = whole.until(3).unwrap();
        assert_eq!(
            (0..4).map(|d| tape.up(0, d)).collect::<Vec<_>>(),
            vec![Some(1), Some(2), None, Some(3)]
        );
        let row = &cycle::limit_ladder(&tape, Direction::Up).unwrap()[0];
        assert_eq!((row.boards, row.status), (3, "limit_up"));

        let holed = archive(4, stock(), |d| d != 2);
        assert!(holed.until(2).is_none());
        let tape = holed.until(3).unwrap();
        assert_eq!((tape.dates().len(), tape.up(0, 0)), (1, Some(1)), "只往回看到缺的那天");
    }

    #[test]
    fn days_without_a_price_limit_never_count() {
        // 第一天涨一倍、不设涨跌幅：不是涨停，也不进梯队。
        let tape = archive(2, vec![("600000.XSHG", vec![free(20.0, 10.0), up(20.0)])], |_| true);
        assert_eq!(tape.until(1).unwrap().up(0, 1), Some(1));
        let first = tape.until(0).unwrap();
        assert_eq!((first.up(0, 0), first.sealed(0)), (Some(0), (0, 0)));
        assert!(cycle::limit_ladder(&first, Direction::Up).unwrap().is_empty());
    }

    #[test]
    fn deviation_follows_the_stock_s_own_trading_days() {
        // 三个有成交的日子跨过一天停牌：基准从第 1 天的前收（101）算到第 4 天的收盘（105）。
        let cells = vec![flat(10.0), up(10.0), up(11.0), HALT, up(12.1)];
        let tape = archive(5, vec![("600000.XSHG", cells)], |_| true);
        let tape = tape.until(4).unwrap();
        let rows = cycle::abnormal_edge(&tape, |key, from| tape.bench(key, from));
        let window = rows[0].windows[0].unwrap();
        let want: f64 = 13.31 / 10.0 - 1.0 - (105.0 / 101.0 - 1.0);
        assert!((window.value - want).abs() < 1e-4, "{} {want}", window.value);
        assert_eq!(rows[0].windows[1], None, "不到 10 天没有数");
    }

    #[test]
    fn deviation_windows_stop_at_the_free_days_of_a_new_stock_and_at_a_missing_benchmark() {
        let fresh = vec![free(20.0, 10.0), up(20.0), up(22.0), up(24.2)];
        let listed = archive(4, vec![("600000.XSHG", fresh.clone())], |_| true);
        let edge = |archive: &Archive, end| {
            let tape = archive.until(end).unwrap();
            cycle::abnormal_edge(&tape, |key, from| tape.bench(key, from))
        };
        assert!(edge(&listed, 2).is_empty(), "三日窗口里有不设涨跌幅的那天");
        assert_eq!(edge(&listed, 3).len(), 1);
        // 创业板的基准没给：这只票没有偏离值，不当 0。
        let other = archive(4, vec![("300001.XSHE", fresh)], |_| true);
        assert!(edge(&other, 3).is_empty());
    }

    #[test]
    fn names_follow_the_day() {
        let mut archive = Archive::default();
        archive
            .update(Update {
                names: vec![(0, 0, "甲".into()), (0, 2, "ST甲".into())],
                ..update(dates(3), vec![true; 3], &[0, 1, 2], &[("a", vec![flat(10.0); 3])])
            })
            .unwrap();
        let tape = archive.until(2).unwrap();
        assert_eq!([0, 1, 2].map(|d| tape.name(0, d)), ["甲", "甲", "ST甲"]);
    }

    /// 各张表与每一格，写成一段字好整份比（没有数的格子是 NaN，不能直接比相等）。
    fn tables(archive: &Archive) -> String {
        let mut out = format!("{:?} {:?} {:?}", archive.dates, archive.stored, archive.sealed);
        for end in 0..archive.dates.len() {
            let Some(tape) = archive.until(end) else { continue };
            let cells: Vec<_> = (0..tape.stocks())
                .map(|s| {
                    (
                        tape.symbol(s),
                        tape.name(s, tape.dates.len() - 1),
                        tape.up(s, tape.dates.len() - 1),
                    )
                })
                .collect();
            out += &format!(
                "\n{end} {cells:?} {:?} {:?} {:?} {:?}",
                cycle::market_phase(&tape, 60).unwrap(),
                cycle::limit_ladder(&tape, Direction::Up).unwrap(),
                cycle::limit_ladder(&tape, Direction::Down).unwrap(),
                cycle::abnormal_edge(&tape, |key, from| tape.bench(key, from)),
            );
        }
        out
    }

    /// 四只票 × 八天：涨停连着几天、一直没动、停牌一天、第五天才上市（头两天不设涨跌幅）。
    fn market() -> Vec<(&'static str, Vec<Point>)> {
        let mut rising = vec![flat(10.0), flat(10.0)];
        let mut close = 10.0f32;
        while rising.len() < 8 {
            rising.push(up(close));
            close = (close * 110.0).round() / 100.0;
        }
        let mut halted = rising.clone();
        halted[4] = HALT;
        let mut fresh = vec![None; 4];
        fresh.extend([free(20.0, 10.0), up(20.0), up(22.0), up(24.2)]);
        vec![
            ("600000.XSHG", rising),
            ("600001.XSHG", vec![flat(5.0); 8]),
            ("600002.XSHG", halted),
            ("600003.XSHG", fresh),
        ]
    }

    #[test]
    fn writing_day_by_day_in_any_order_equals_one_batch() {
        let (days, listed) = (8, 4);
        let whole_market = market();
        for order in [[7, 6, 5, 4, 3, 2, 1, 0], [3, 7, 0, 5, 1, 6, 4, 2]] {
            let mut grown = Archive::default();
            let mut stored = vec![false; days];
            for (count, &d) in order.iter().enumerate() {
                stored[d] = true;
                // 上市那只的日子还没写到时名单里没有它，写到了才插进来。
                let known = order[..=count].iter().any(|&d| d >= listed);
                let stocks: Vec<_> = whole_market
                    .iter()
                    .filter(|(symbol, _)| known || *symbol != "600003.XSHG")
                    .cloned()
                    .collect();
                grown
                    .update(update(dates(days), stored.clone(), &[d], &stocks))
                    .unwrap();
                let written: Vec<usize> = (0..days).filter(|&d| stored[d]).collect();
                let mut whole = Archive::default();
                whole
                    .update(update(dates(days), stored.clone(), &written, &stocks))
                    .unwrap();
                assert_eq!(tables(&grown), tables(&whole), "{order:?} 写到第 {count} 个");
            }
            assert!(tables(&grown).contains("limit_up"), "造的市场里要真有涨停");
        }
    }

    #[test]
    fn the_calendar_moves_by_date_and_the_roster_by_symbol() {
        let mut moved = archive(8, market(), |_| true);
        // 往前走一天：最早一天掉出去，新的一天写在最后；第二只退了市，不在名单里了。
        let later: Vec<_> = market()
            .into_iter()
            .filter(|(symbol, _)| *symbol != "600001.XSHG")
            .map(|(symbol, mut cells)| {
                cells.remove(0);
                cells.push(flat(17.7));
                (symbol, cells)
            })
            .collect();
        let next = || (1..9).map(|d| format!("d{d:02}")).collect::<Vec<_>>();
        moved.update(update(next(), vec![true; 8], &[7], &later)).unwrap();
        let mut whole = Archive::default();
        let all: Vec<usize> = (0..8).collect();
        whole.update(update(next(), vec![true; 8], &all, &later)).unwrap();
        assert_eq!(tables(&moved), tables(&whole));
    }

    #[test]
    fn the_free_days_follow_the_latest_update() {
        // 往回补到更早的日子才知道第五天那只是新上市的：格子没重写，也要跟着改判。
        let mut archive = archive(8, market(), |_| true);
        assert_eq!(archive.until(7).unwrap().up(3, 6), Some(2));
        archive
            .update(Update {
                free: vec![0, 0, 0, 7],
                ..update(dates(8), vec![true; 8], &[], &market())
            })
            .unwrap();
        assert_eq!(archive.until(7).unwrap().up(3, 6), Some(0));
    }

    #[test]
    fn a_batch_that_does_not_fit_changes_nothing() {
        let mut archive = archive(8, market(), |_| true);
        let before = tables(&archive);
        let mut short = update(dates(8), vec![true; 8], &[7], &market());
        short.close.pop();
        assert!(archive.update(short).is_err());
        let beyond = Update {
            days: vec![8],
            ..update(dates(8), vec![true; 8], &[7], &market())
        };
        assert!(archive.update(beyond).is_err());
        assert_eq!(tables(&archive), before);
    }
}
