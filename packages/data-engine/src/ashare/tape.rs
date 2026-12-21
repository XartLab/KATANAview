// SPDX-License-Identifier: AGPL-3.0-only
//! 真实的全市场日线存档（服务 exchanges/ashare/day-bars.ts，通达信盘后包）摆成 cycle.rs 要的 [`Tape`]：涨跌停价由调用方按规则表给，
//! 这里判每只票每天的涨停、炸板、跌停与连板、连跌数，一份存档只算一次；看哪一天就从那天往回取一段（[`Archive::until`]）。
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

/// 一份存档的原料，都是 [票][天] 摊平：`票 * 天数 + 天`。
#[derive(Default)]
pub struct Raw {
    pub dates: Vec<String>,
    /// 每天存没存；没存的日子前后接不上，往回取一段时到它为止。
    pub stored: Vec<bool>,
    pub symbols: Vec<String>,
    /// 简称的变动：（票，从哪天起，简称），同一只票按天从早到晚。
    pub names: Vec<(u32, u32, String)>,
    pub open: Vec<f32>,
    pub high: Vec<f32>,
    pub low: Vec<f32>,
    pub close: Vec<f32>,
    pub prev_close: Vec<f32>,
    /// 涨跌停价；那天不设涨跌幅是 NaN。
    pub limit_up: Vec<f32>,
    pub limit_down: Vec<f32>,
    pub amount: Vec<f64>,
    /// 板块基准（abnormal.rs 的 bench_key）→ 每天的（收，昨收），没有是 NaN。
    pub bench: HashMap<String, Vec<(f64, f64)>>,
}

pub struct Archive {
    raw: Raw,
    names: Vec<Vec<(u32, String)>>,
    /// 连板、连跌数；那天没成交是 IDLE。
    up: Vec<u16>,
    down: Vec<u16>,
    sealed: Vec<(u32, u32)>,
}

const IDLE: u16 = u16::MAX;

fn price(value: f32) -> f64 {
    round2(f64::from(value))
}

impl Archive {
    pub fn new(mut raw: Raw) -> Result<Archive> {
        let (days, stocks) = (raw.dates.len(), raw.symbols.len());
        let cells = days * stocks;
        let sized = [
            &raw.open,
            &raw.high,
            &raw.low,
            &raw.close,
            &raw.prev_close,
            &raw.limit_up,
            &raw.limit_down,
        ]
        .iter()
        .all(|column| column.len() == cells);
        if !sized || raw.amount.len() != cells || raw.stored.len() != days {
            return invalid(format!("日线存档的列长不对：{stocks} 只 × {days} 天"));
        }
        let mut names = vec![Vec::new(); stocks];
        for (s, from, name) in std::mem::take(&mut raw.names) {
            let Some(list) = names.get_mut(s as usize) else {
                return invalid(format!("简称的下标越界：{s}"));
            };
            list.push((from, name));
        }
        let mut archive = Archive {
            names,
            up: vec![IDLE; cells],
            down: vec![IDLE; cells],
            sealed: vec![(0, 0); days],
            raw,
        };
        for s in 0..stocks {
            let (mut up, mut down) = (0u16, 0u16);
            for d in 0..days {
                if !archive.raw.stored[d] {
                    (up, down) = (0, 0);
                    continue;
                }
                let Some(bar) = archive.bar(s, d) else { continue };
                let (mut is_up, mut is_down) = (false, false);
                if let Some((limit_up, limit_down)) = bar.limits {
                    is_up = bar.close >= limit_up;
                    is_down = bar.close <= limit_down;
                    if is_up {
                        archive.sealed[d].0 += 1;
                    } else if bar.high >= limit_up {
                        archive.sealed[d].1 += 1;
                    }
                }
                up = if is_up { up + 1 } else { 0 };
                down = if is_down { down + 1 } else { 0 };
                archive.up[s * days + d] = up;
                archive.down[s * days + d] = down;
            }
        }
        Ok(archive)
    }

    /// 有成交的那天才有；停牌日盘后包的开高低是 0、收盘抄昨收。
    fn bar(&self, s: usize, d: usize) -> Option<DayBar> {
        let raw = &self.raw;
        let i = s * raw.dates.len() + d;
        let bar = DayBar {
            open: price(raw.open[i]),
            high: price(raw.high[i]),
            low: price(raw.low[i]),
            close: price(raw.close[i]),
            prev_close: price(raw.prev_close[i]),
            amount: raw.amount[i],
            limits: (raw.limit_up[i].is_finite() && raw.limit_down[i].is_finite())
                .then(|| (price(raw.limit_up[i]), price(raw.limit_down[i]))),
        };
        (bar.high > 0.0 && bar.close > 0.0 && bar.prev_close > 0.0).then_some(bar)
    }

    /// 看 `end` 这一天：从它往回到最近一个没存的日子（或存档开头）为止的一段；那天没存是 None。
    pub fn until(&self, end: usize) -> Option<Until<'_>> {
        let stored = self.raw.stored.get(..=end)?;
        if !stored[end] {
            return None;
        }
        let start = stored.iter().rposition(|&kept| !kept).map_or(0, |gap| gap + 1);
        Some(Until {
            archive: self,
            start,
            dates: &self.raw.dates[start..=end],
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
        let days = self.archive.raw.bench.get(key)?;
        let (_, before) = *days.get(self.start + from)?;
        let (close, _) = *days.get(self.start + self.dates.len() - 1)?;
        (before > 0.0 && close > 0.0).then(|| close / before - 1.0)
    }

    fn count(&self, counts: &[u16], s: usize, d: usize) -> Option<u32> {
        let value = counts[s * self.archive.raw.dates.len() + self.start + d];
        (value != IDLE).then_some(u32::from(value))
    }
}

impl Tape for Until<'_> {
    fn dates(&self) -> &[String] {
        self.dates
    }
    fn stocks(&self) -> usize {
        self.archive.raw.symbols.len()
    }
    fn symbol(&self, s: usize) -> &str {
        &self.archive.raw.symbols[s]
    }
    fn name(&self, s: usize, d: usize) -> &str {
        let (names, day) = (&self.archive.names[s], (self.start + d) as u32);
        let at = names.partition_point(|(from, _)| *from <= day).saturating_sub(1);
        names.get(at).map_or("", |(_, name)| name.as_str())
    }
    fn up(&self, s: usize, d: usize) -> Option<u32> {
        self.count(&self.archive.up, s, d)
    }
    fn down(&self, s: usize, d: usize) -> Option<u32> {
        self.count(&self.archive.down, s, d)
    }
    fn day(&self, s: usize, d: usize) -> Option<DayBar> {
        self.archive.bar(s, self.start + d)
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
    type Cell = Option<(f32, f32, Option<(f32, f32)>)>;

    const HALT: Cell = None;
    fn up(prev: f32) -> Cell {
        let limit = (prev * 110.0).round() / 100.0;
        Some((limit, prev, Some((limit, (prev * 90.0).round() / 100.0))))
    }
    fn flat(prev: f32) -> Cell {
        Some((prev, prev, Some((prev * 1.1, prev * 0.9))))
    }
    fn free(close: f32, prev: f32) -> Cell {
        Some((close, prev, None))
    }

    fn archive(days: usize, stocks: Vec<(&str, Vec<Cell>)>, stored: impl Fn(usize) -> bool) -> Archive {
        let mut raw = Raw {
            dates: (0..days).map(|d| format!("d{d:02}")).collect(),
            stored: (0..days).map(stored).collect(),
            bench: HashMap::from([(
                "SH".to_string(),
                (0..days).map(|d| (101.0 + d as f64, 100.0 + d as f64)).collect(),
            )]),
            ..Raw::default()
        };
        for (s, (symbol, cells)) in stocks.into_iter().enumerate() {
            assert_eq!(cells.len(), days);
            raw.symbols.push(symbol.to_string());
            raw.names.push((s as u32, 0, symbol.to_string()));
            for cell in cells {
                let (price, prev, limits) = cell.map_or((0.0, f32::NAN, None), |c| c);
                for column in [&mut raw.open, &mut raw.high, &mut raw.low, &mut raw.close] {
                    column.push(price);
                }
                raw.prev_close.push(prev);
                raw.limit_up.push(limits.map_or(f32::NAN, |l| l.0));
                raw.limit_down.push(limits.map_or(f32::NAN, |l| l.1));
                raw.amount.push(1.0);
            }
        }
        Archive::new(raw).unwrap()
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
        let archive = archive(3, vec![("a", vec![flat(10.0); 3])], |_| true);
        let archive = Archive {
            names: vec![vec![(0, "甲".into()), (2, "ST甲".into())]],
            ..archive
        };
        let tape = archive.until(2).unwrap();
        assert_eq!([0, 1, 2].map(|d| tape.name(0, d)), ["甲", "甲", "ST甲"]);
    }
}
