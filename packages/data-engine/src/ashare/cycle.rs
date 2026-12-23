// SPDX-License-Identifier: AGPL-3.0-only
//! 情绪周期、梯队、主线、轮动、成分、异动边缘的计算入口：吃一份全市场日线（[`Tape`]），出各张表。
//! 模拟行情（market.rs 的 `Market`）与真实的日线存档（tape.rs 的 `Archive`）各自实现 `Tape`，算的都是这里的同一套函数；
//! 单项的口径在 phase.rs、ladder.rs、mainline.rs、rotation.rs、abnormal.rs。

use std::collections::HashMap;

use polars::prelude::*;

use super::abnormal::{self, EdgeRow, Snapshot, bench_key};
use super::ladder::{self, Direction, LadderRow};
use super::mainline::{self, DayRanking, Filter, Kind, Leader, MainlineRow, SegmentMainline};
use super::phase::{self, LadderDay, Phase, Segment};
use super::rotation::{self, MemberTrend};
use crate::Result;

/// 一只票在有成交的一天。
#[derive(Clone, Copy, Debug)]
pub struct DayBar {
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub prev_close: f64,
    pub amount: f64,
    /// （涨停价，跌停价）；那天不设涨跌幅（新股头几天）是 None。
    pub limits: Option<(f64, f64)>,
}

impl DayBar {
    fn change(&self) -> f64 {
        self.close / self.prev_close - 1.0
    }
}

/// 一份全市场日线：`dates` 从早到晚、中间不缺日，最后一天就是要看的那天。票按下标 0..stocks()，天按 `dates` 的下标。
/// 停牌、还没上市的日子 `day` 是 None、`up` 与 `down` 也是 None：照 tick-stock-panel 的 indicators/pipeline.py（算之前先去掉停牌日，
/// @2fcd397，2026-12-22 读），一只票的「前一天」是它前一个有成交的日子，停牌不打断连板。
pub trait Tape {
    fn dates(&self) -> &[String];
    fn stocks(&self) -> usize;
    fn symbol(&self, s: usize) -> &str;
    /// 那天的简称（ST 按它认）。
    fn name(&self, s: usize, d: usize) -> &str;
    /// 到那天为止的连板数、连跌数。
    fn up(&self, s: usize, d: usize) -> Option<u32>;
    fn down(&self, s: usize, d: usize) -> Option<u32>;
    fn day(&self, s: usize, d: usize) -> Option<DayBar>;
    /// 那天（涨停，炸板）的只数。
    fn sealed(&self, d: usize) -> (u32, u32);
    /// 大盘五档；没有是 None，不做否决。
    fn state(&self, d: usize) -> Option<String>;
}

/// 票 → 板块的成分（代码，板块名）：概念，与写成「一级-二级」的行业。
#[derive(Clone, Debug, Default)]
pub struct Members {
    pub concept: Vec<(String, String)>,
    pub industry: Vec<(String, String)>,
}

impl Members {
    fn pairs(&self, kind: Kind) -> &[(String, String)] {
        match kind {
            Kind::Concept => &self.concept,
            Kind::Industry => &self.industry,
        }
    }
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

fn tail(tape: &impl Tape, keep: usize) -> usize {
    tape.dates().len().saturating_sub(keep)
}

fn ladder_frame(tape: &impl Tape) -> Result<DataFrame> {
    let (mut symbols, mut on, mut consec) = (Vec::new(), Vec::new(), Vec::new());
    for s in 0..tape.stocks() {
        let mut prev = 0;
        for (d, date) in tape.dates().iter().enumerate() {
            let Some(c) = tape.up(s, d) else { continue };
            // 没涨停的日子只留断板那天（晋级率的分母要它），免得全市场每天都进表。
            if c >= 1 || prev >= 1 {
                symbols.push(tape.symbol(s));
                on.push(date.as_str());
                consec.push(c as i32);
            }
            prev = c;
        }
    }
    Ok(DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("consecutive_limit_ups".into(), consec),
    ])?)
}

/// 最后 `keep` 天的驱动量与阶段；前面的日子只用来走连板与平滑。
fn labelled(tape: &impl Tape, keep: usize) -> Result<(Vec<LadderDay>, Vec<Phase>)> {
    let mut rows = phase::ladder_days(ladder_frame(tape)?, tape.dates())?;
    for (d, row) in rows.iter_mut().enumerate() {
        let (up, broken) = tape.sealed(d);
        row.seal_rate = (up + broken > 0).then(|| round4(f64::from(up) / f64::from(up + broken)));
        row.state = tape.state(d);
    }
    let labels = phase::classify(&rows);
    let skip = tail(tape, keep);
    Ok(rows.into_iter().zip(labels).skip(skip).unzip())
}

/// 情绪周期阶段：最后 `keep` 天，从早到晚。
pub fn market_phase(tape: &impl Tape, keep: usize) -> Result<Vec<(LadderDay, Phase)>> {
    let (rows, labels) = labelled(tape, keep)?;
    Ok(rows.into_iter().zip(labels).collect())
}

fn rank_day(tape: &impl Tape, d: usize, members: &DataFrame, kind: Kind) -> Result<Vec<MainlineRow>> {
    let (mut symbols, mut names, mut consec, mut amounts) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for s in 0..tape.stocks() {
        let Some(boards) = tape.up(s, d).filter(|&c| c >= 1) else {
            continue;
        };
        symbols.push(tape.symbol(s));
        names.push(tape.name(s, d));
        consec.push(boards as i32);
        amounts.push(tape.day(s, d).map_or(0.0, |bar| bar.amount));
    }
    let limit_ups = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("name".into(), names),
        Column::new("consecutive_limit_ups".into(), consec),
        Column::new("amount".into(), amounts),
    ])?;
    mainline::rank_mainline(limit_ups, members.clone(), kind, true)
}

/// 最后 `keep` 天每天的主线排行，从早到晚。
pub fn mainline_history(
    tape: &impl Tape,
    keep: usize,
    members: &Members,
    kind: Kind,
    filter: &Filter,
) -> Result<Vec<DayRanking>> {
    let frame = mainline::membership_frame(members.pairs(kind), filter)?;
    (tail(tape, keep)..tape.dates().len())
        .map(|d| {
            Ok(DayRanking {
                date: tape.dates()[d].clone(),
                rows: rank_day(tape, d, &frame, kind)?,
            })
        })
        .collect()
}

pub fn mainline_leaders(
    tape: &impl Tape,
    keep: usize,
    members: &Members,
    kind: Kind,
    filter: &Filter,
) -> Result<Vec<Leader>> {
    Ok(mainline::leaders(&mainline_history(tape, keep, members, kind, filter)?))
}

/// 阶段段：最后 `keep` 天的阶段合段，每段附段内主导概念主线前 3；没有成分是 None。
pub fn phase_segments(
    tape: &impl Tape,
    keep: usize,
    members: Option<&Members>,
    filter: &Filter,
) -> Result<Vec<(Segment, Option<Vec<SegmentMainline>>)>> {
    let (rows, labels) = labelled(tape, keep)?;
    let history = members
        .map(|members| mainline_history(tape, keep, members, Kind::Concept, filter))
        .transpose()?;
    Ok(phase::segments(&rows, &labels)
        .into_iter()
        .map(|segment| {
            let top = history
                .as_ref()
                .map(|history| mainline::segment_mainlines(history, &segment.start, &segment.end, 3));
            (segment, top)
        })
        .collect())
}

/// 连板 / 连跌梯队：最后一天的日 K 交给 [`ladder::ladder`] 判。不设涨跌幅的票不进。
pub fn limit_ladder(tape: &impl Tape, direction: Direction) -> Result<Vec<LadderRow>> {
    let last = tape.dates().len() - 1;
    let count = |s: usize, d: usize| match direction {
        Direction::Up => tape.up(s, d),
        Direction::Down => tape.down(s, d),
    };
    let (mut symbols, mut names, mut consec, mut prev_consec) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut columns: [Vec<f64>; 7] = Default::default();
    for s in 0..tape.stocks() {
        let Some(bar) = tape.day(s, last) else { continue };
        let Some((limit_up, limit_down)) = bar.limits else {
            continue;
        };
        symbols.push(tape.symbol(s));
        names.push(tape.name(s, last));
        consec.push(count(s, last).unwrap_or(0) as i32);
        prev_consec.push((0..last).rev().find_map(|d| count(s, d)).unwrap_or(0) as i32);
        let values = [
            bar.open,
            bar.high,
            bar.low,
            bar.close,
            bar.prev_close,
            limit_up,
            limit_down,
        ];
        for (column, value) in columns.iter_mut().zip(values) {
            column.push(value);
        }
    }
    let [open, high, low, close, prev_close, limit_up, limit_down] = columns;
    let frame = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("name".into(), names),
        Column::new("open".into(), open),
        Column::new("high".into(), high),
        Column::new("low".into(), low),
        Column::new("close".into(), close),
        Column::new("prev_close".into(), prev_close),
        Column::new("limit_up_price".into(), limit_up),
        Column::new("limit_down_price".into(), limit_down),
        Column::new("consec".into(), consec),
        Column::new("prev_consec".into(), prev_consec),
    ])?;
    ladder::ladder(frame, direction)
}

/// 板块涨幅轮动：最后 `keep` 天每天的排名与各成员的轮动信号。不设涨跌幅的日子不进平均：
/// 新股首日动辄涨几倍，一只就能把几十只票的板块顶到第一。
pub fn board_rotation(tape: &impl Tape, keep: usize, members: &Members, kind: Kind) -> Result<Vec<MemberTrend>> {
    let from = tail(tape, keep);
    let (mut symbols, mut on, mut pcts) = (Vec::new(), Vec::new(), Vec::new());
    for s in 0..tape.stocks() {
        for (d, date) in tape.dates().iter().enumerate().skip(from) {
            let Some(bar) = tape.day(s, d).filter(|bar| bar.limits.is_some()) else {
                continue;
            };
            symbols.push(tape.symbol(s));
            on.push(date.as_str());
            pcts.push(round4(bar.change()));
        }
    }
    let changes = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("change_pct".into(), pcts),
    ])?;
    let pairs = members.pairs(kind);
    let membership = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), pairs.iter().map(|p| p.0.as_str()).collect::<Vec<_>>()),
        Column::new("member".into(), pairs.iter().map(|p| p.1.as_str()).collect::<Vec<_>>()),
    ])?;
    Ok(rotation::trends(&rotation::matrix(changes, membership)?))
}

pub struct MemberStock {
    pub symbol: String,
    pub name: String,
    /// 停牌是 None。
    pub change: Option<f64>,
    pub boards: u32,
    pub amount: Option<f64>,
}

/// 板块成分在最后一天的样子，按涨跌幅从高到低，停牌的在最后。`member` 先当概念名找，没有再当行业（整名、一级或二级）；都没有是 None。
pub fn board_members(tape: &impl Tape, members: &Members, member: &str) -> Option<Vec<MemberStock>> {
    let mut symbols: Vec<&str> = members
        .concept
        .iter()
        .filter(|(_, name)| name == member)
        .map(|(symbol, _)| symbol.as_str())
        .collect();
    if symbols.is_empty() {
        symbols = members
            .industry
            .iter()
            .filter(|(_, name)| name == member || name.split('-').any(|level| level == member))
            .map(|(symbol, _)| symbol.as_str())
            .collect();
    }
    if symbols.is_empty() {
        return None;
    }
    let index: HashMap<&str, usize> = (0..tape.stocks()).map(|s| (tape.symbol(s), s)).collect();
    let last = tape.dates().len() - 1;
    let mut out: Vec<MemberStock> = symbols
        .into_iter()
        .filter_map(|symbol| {
            // 那天还没上市（日线里从没出现过）的不列。
            let s = *index.get(symbol)?;
            let traded = |d: usize| tape.up(s, d).is_some();
            if !(0..=last).rev().any(traded) {
                return None;
            }
            let bar = tape.day(s, last);
            Some(MemberStock {
                symbol: symbol.to_string(),
                name: tape.name(s, last).to_string(),
                change: bar.map(|bar| round4(bar.change())),
                boards: tape.up(s, last).unwrap_or(0),
                amount: bar.map(|bar| bar.amount),
            })
        })
        .collect();
    out.sort_by(|a, b| {
        b.change
            .unwrap_or(f64::MIN)
            .total_cmp(&a.change.unwrap_or(f64::MIN))
            .then(a.symbol.cmp(&b.symbol))
    });
    Some(out)
}

/// 异动边缘：最后一天有成交的票，3、10、30 日累计涨跌幅减板块基准同期涨跌幅。
/// `bench(键, 天)` 是那块板的基准从那天的前收到最后一天收盘的涨跌幅；没有是 None，那个窗口就没有数。
/// 窗口是这只票自己有成交的 N 天（同 TSP），基准取同一段日历：中间停过牌时，基准从这 N 天的头一天算起，
/// 照交易所《交易规则》期间偏离值「期末收盘价 ÷ 期初前收盘价」的写法（TSP 一律取基准最近 N 天）。
/// 窗口碰到不设涨跌幅的日子也没有数：交易所规定无涨跌幅限制的股票不纳入异常波动指标的计算（TSP 没排除）。
pub fn abnormal_edge(tape: &impl Tape, bench: impl Fn(&'static str, usize) -> Option<f64>) -> Vec<EdgeRow> {
    let last = tape.dates().len() - 1;
    let longest = abnormal::WINDOWS[abnormal::WINDOWS.len() - 1];
    let snapshots: Vec<Snapshot> = (0..tape.stocks())
        .filter_map(|s| {
            let today = tape.day(s, last)?;
            let key = bench_key(tape.symbol(s));
            let mut deviate = [None; 3];
            let (mut product, mut count) = (1.0, 0);
            for d in (0..=last).rev() {
                let Some(bar) = tape.day(s, d) else { continue };
                if bar.limits.is_none() || count == longest {
                    break;
                }
                product *= bar.close / bar.prev_close;
                count += 1;
                if let Some(i) = abnormal::WINDOWS.iter().position(|&n| n == count) {
                    deviate[i] = bench(key, d).map(|b| product - 1.0 - b);
                }
            }
            Some(Snapshot {
                symbol: tape.symbol(s).to_string(),
                name: tape.name(s, last).to_string(),
                close: Some(today.close),
                change: Some(round4(today.change())),
                deviate,
            })
        })
        .collect();
    abnormal::overview(
        &snapshots,
        &HashMap::new(),
        true,
        abnormal::MIN_CLOSENESS,
        abnormal::LIMIT,
    )
}
