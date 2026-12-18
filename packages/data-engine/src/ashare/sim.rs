// SPDX-License-Identifier: AGPL-3.0-only
//! 模拟 A 股全市场（只给开发与测试，不是真实行情，决策记录 0009）：五千只票逐日的连板、炸板、概念归属、偏离值，
//! 都由（交易日、票的序号）确定地算出来，同一天取两次逐项相等。情绪有一条约 41 个交易日的周期，冰点到高潮都会出现；
//! 每 7 个交易日换一个领涨概念，主线跟着轮动。前六只用模拟行情目录里那六只 A 股的代码与名字，点一行能联动。

use std::collections::HashMap;

use polars::prelude::*;

use super::abnormal::{self, EdgeRow, Snapshot};
use super::ladder::{self, Direction, LadderRow};
use super::mainline::{self, DayRanking, Kind, Leader, MainlineRow, SegmentMainline};
use super::phase::{self, LadderDay, Phase, Segment};
use super::rotation::{self, MemberTrend};
use crate::Result;
use crate::error::invalid;

pub const UNIVERSE: usize = 5000;

const KNOWN: [(&str, &str); 6] = [
    ("605990.XSHG", "模拟沪主板"),
    ("004998.XSHE", "模拟深主板"),
    ("309790.XSHE", "模拟创业板"),
    ("689990.XSHG", "模拟科创板"),
    ("920999.BJSE", "模拟北交所"),
    ("004997.XSHE", "ST模拟主板"),
];

const CONCEPTS: [&str; 48] = [
    "机器人",
    "半导体",
    "算力",
    "低空经济",
    "固态电池",
    "创新药",
    "数据要素",
    "卫星互联网",
    "消费电子",
    "智能驾驶",
    "光伏",
    "军工信息化",
    "铜缆高速连接",
    "AI 应用",
    "人形机器人",
    "存储芯片",
    "光模块",
    "液冷服务器",
    "华为概念",
    "鸿蒙",
    "信创",
    "网络安全",
    "量子科技",
    "6G",
    "商业航天",
    "无人机",
    "稀土永磁",
    "有色金属",
    "黄金",
    "锂矿",
    "储能",
    "风电",
    "核电",
    "特高压",
    "充电桩",
    "汽车零部件",
    "医疗器械",
    "中药",
    "CRO",
    "白酒",
    "食品饮料",
    "旅游酒店",
    "跨境电商",
    "游戏",
    "影视传媒",
    "短剧",
    "券商",
    "保险",
];
/// 成分数千只的宽基标签：主线不该把它算进去（成分数上限 600）。
const BROAD: &str = "融资融券";
const INDUSTRIES: [&str; 10] = [
    "电子-半导体-数字芯片设计",
    "电子-消费电子-品牌消费电子",
    "计算机-软件开发-垂直应用软件",
    "计算机-IT服务-IT服务Ⅲ",
    "机械设备-自动化设备-机器人",
    "国防军工-航空装备-航天装备Ⅲ",
    "医药生物-化学制药-创新药",
    "电力设备-电池-锂电池",
    "电力设备-光伏设备-光伏电池组件",
    "通信-通信设备-通信线缆及配套",
];

fn mix(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

fn unit(a: u64, b: u64, salt: u64) -> f64 {
    (mix(a.wrapping_mul(1_000_003) ^ mix(b.wrapping_add(salt << 40))) >> 11) as f64 / (1u64 << 53) as f64
}

/// YYYY-MM-DD → 1970-01-01 起的天数。
fn day_number(date: &str) -> Result<i64> {
    let parts: Vec<i64> = date.split('-').filter_map(|p| p.parse().ok()).collect();
    let [y, m, d] = parts[..] else {
        return invalid(format!("日期不对：{date}"));
    };
    let (y, m) = if m <= 2 { (y - 1, m + 12) } else { (y, m) };
    let era_days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * (m - 3) + 2) / 5 + d;
    Ok(era_days - 719_469)
}

fn intensity(n: i64) -> f64 {
    let t = n as f64;
    (0.5 + 0.35 * (std::f64::consts::TAU * t / 41.0).sin() + 0.15 * (std::f64::consts::TAU * t / 13.0).sin())
        .clamp(0.0, 1.0)
}

fn state_of(i: f64) -> &'static str {
    match i {
        i if i > 0.8 => "strong",
        i if i > 0.6 => "lean_strong",
        i if i > 0.35 => "neutral",
        i if i > 0.2 => "lean_weak",
        _ => "weak",
    }
}

pub struct Stock {
    pub symbol: String,
    pub name: String,
    concepts: Vec<usize>,
    industry: usize,
}

pub fn universe() -> Vec<Stock> {
    (0..UNIVERSE)
        .map(|i| {
            let (symbol, name) = match KNOWN.get(i) {
                Some((symbol, name)) => (symbol.to_string(), name.to_string()),
                None => {
                    // 代码段照交易所：沪主板 60、深主板 00、创业板 300–301、科创板 688、北交所 920。
                    let code = match i % 10 {
                        0..=2 => format!("{}.XSHG", 600_000 + i),
                        3..=5 => format!("{:06}.XSHE", i),
                        6 | 7 => format!("{}.XSHE", 300_000 + i / 10 * 2 + i % 10 - 6),
                        8 => format!("{}.XSHG", 688_000 + i / 10),
                        _ => format!("{}.BJSE", 920_000 + i / 10),
                    };
                    let name = if i % 97 == 13 {
                        format!("ST模拟{i:04}")
                    } else {
                        format!("模拟{i:04}")
                    };
                    (code, name)
                }
            };
            let h = mix(i as u64 + 7);
            let mut concepts = vec![(h % CONCEPTS.len() as u64) as usize];
            if h >> 20 & 1 == 1 {
                concepts.push(((h >> 8) % CONCEPTS.len() as u64) as usize);
            }
            Stock {
                symbol,
                name,
                concepts,
                industry: ((h >> 32) % INDUSTRIES.len() as u64) as usize,
            }
        })
        .collect()
}

/// 每只票的主概念当天有没有被炒（每 7 个交易日换一个领涨概念）。
fn hot_concept(n: i64) -> usize {
    (n.div_euclid(7) as usize * 5) % CONCEPTS.len()
}

/// 逐日逐票的连板数（`dates` 从早到晚）。
fn simulate(stocks: &[Stock], dates: &[String]) -> Result<(Vec<i64>, Vec<Vec<u8>>)> {
    let days: Vec<i64> = dates.iter().map(|d| day_number(d)).collect::<Result<_>>()?;
    let mut previous = vec![0u8; stocks.len()];
    let mut out = Vec::with_capacity(days.len());
    for &n in &days {
        let level = intensity(n);
        let hot = hot_concept(n);
        let today: Vec<u8> = stocks
            .iter()
            .enumerate()
            .map(|(s, stock)| {
                let u = unit(s as u64, n as u64, 1);
                let prev = previous[s];
                let boost: f64 = if stock.concepts[0] == hot { 3.0 } else { 1.0 };
                if prev >= 1 {
                    let keep = (if prev == 1 {
                        0.06 + 0.26 * level
                    } else {
                        0.2 + 0.4 * level
                    }) * boost.min(1.4);
                    if u < keep { prev.saturating_add(1) } else { 0 }
                } else if u < (0.002 + 0.025 * level * level) * boost {
                    1
                } else {
                    0
                }
            })
            .collect();
        previous.clone_from(&today);
        out.push(today);
    }
    Ok((days, out))
}

fn amount(s: usize, n: i64) -> f64 {
    1e8 + unit(s as u64, n as u64, 2) * 5e9
}

/// 情绪周期阶段：`dates` 含预热的日子，只回最后 `keep` 天。
pub fn market_phase(dates: &[String], keep: usize) -> Result<Vec<(LadderDay, Phase)>> {
    let stocks = universe();
    let (days, ladder) = simulate(&stocks, dates)?;
    market_phase_from(&stocks, dates, &days, &ladder, keep)
}

fn market_phase_from(
    stocks: &[Stock],
    dates: &[String],
    days: &[i64],
    ladder: &[Vec<u8>],
    keep: usize,
) -> Result<Vec<(LadderDay, Phase)>> {
    let (mut symbols, mut on, mut consec) = (Vec::new(), Vec::new(), Vec::new());
    for (d, today) in ladder.iter().enumerate() {
        for (s, &c) in today.iter().enumerate() {
            let prev = if d > 0 { ladder[d - 1][s] } else { 0 };
            if c >= 1 || prev >= 1 {
                symbols.push(stocks[s].symbol.as_str());
                on.push(dates[d].as_str());
                consec.push(i32::from(c));
            }
        }
    }
    let frame = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("consecutive_limit_ups".into(), consec),
    ])?;
    let mut rows = phase::ladder_days(frame, dates)?;
    for (row, &n) in rows.iter_mut().zip(days) {
        let level = intensity(n);
        let limit_up = f64::from(row.first_board + row.ge2);
        let broken = (limit_up * (0.15 + 0.55 * (1.0 - level)) * (0.8 + 0.4 * unit(n as u64, 0, 3))).round();
        row.seal_rate =
            (limit_up + broken > 0.0).then(|| ((limit_up / (limit_up + broken)) * 10_000.0).round() / 10_000.0);
        row.state = Some(state_of(level).to_string());
    }
    let labels = phase::classify(&rows);
    let skip = rows.len().saturating_sub(keep);
    Ok(rows.into_iter().zip(labels).skip(skip).collect())
}

fn membership(stocks: &[Stock], kind: Kind) -> Result<DataFrame> {
    let mut pairs = Vec::new();
    for (s, stock) in stocks.iter().enumerate() {
        match kind {
            Kind::Concept => {
                for &c in &stock.concepts {
                    pairs.push((stock.symbol.clone(), CONCEPTS[c].to_string()));
                }
                if s % 3 != 0 {
                    pairs.push((stock.symbol.clone(), BROAD.to_string()));
                }
            }
            Kind::Industry => pairs.push((stock.symbol.clone(), INDUSTRIES[stock.industry].to_string())),
        }
    }
    mainline::membership_frame(&pairs)
}

fn rank_day(stocks: &[Stock], today: &[u8], n: i64, members: &DataFrame, kind: Kind) -> Result<Vec<MainlineRow>> {
    let picked: Vec<usize> = (0..stocks.len()).filter(|&s| today[s] >= 1).collect();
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
            picked.iter().map(|&s| i32::from(today[s])).collect::<Vec<_>>(),
        ),
        Column::new(
            "amount".into(),
            picked.iter().map(|&s| amount(s, n)).collect::<Vec<_>>(),
        ),
    ])?;
    mainline::rank_mainline(limit_ups, members.clone(), kind, true)
}

/// 最后 `keep` 天每天的主线排行（前面的日子用来走出连板数）。
fn mainline_history(
    stocks: &[Stock],
    dates: &[String],
    days: &[i64],
    ladder: &[Vec<u8>],
    kind: Kind,
    keep: usize,
) -> Result<Vec<DayRanking>> {
    let members = membership(stocks, kind)?;
    let skip = dates.len().saturating_sub(keep);
    (skip..dates.len())
        .map(|d| {
            Ok(DayRanking {
                date: dates[d].clone(),
                rows: rank_day(stocks, &ladder[d], days[d], &members, kind)?,
            })
        })
        .collect()
}

pub fn names() -> HashMap<String, String> {
    universe().into_iter().map(|s| (s.symbol, s.name)).collect()
}

/// 主线：`dates` 的最后一天的排行。
pub fn mainline(dates: &[String], kind: Kind) -> Result<(Vec<MainlineRow>, HashMap<String, String>)> {
    let stocks = universe();
    let (days, ladder) = simulate(&stocks, dates)?;
    let rows = mainline_history(&stocks, dates, &days, &ladder, kind, 1)?
        .pop()
        .map(|d| d.rows)
        .unwrap_or_default();
    Ok((rows, names()))
}

/// 窗口（最后 `keep` 天）里当过第一的主线。
pub fn mainline_leaders(dates: &[String], keep: usize, kind: Kind) -> Result<Vec<Leader>> {
    let stocks = universe();
    let (days, ladder) = simulate(&stocks, dates)?;
    Ok(mainline::leaders(&mainline_history(
        &stocks, dates, &days, &ladder, kind, keep,
    )?))
}

/// 阶段段：最后 `keep` 天的阶段合段，每段附段内主导概念主线前 3。
pub fn phase_segments(dates: &[String], keep: usize) -> Result<Vec<(Segment, Vec<SegmentMainline>)>> {
    let stocks = universe();
    let (days, ladder) = simulate(&stocks, dates)?;
    let tail = market_phase_from(&stocks, dates, &days, &ladder, keep)?;
    let (window, labels): (Vec<LadderDay>, Vec<Phase>) = tail.into_iter().unzip();
    let history = mainline_history(&stocks, dates, &days, &ladder, Kind::Concept, keep)?;
    Ok(phase::segments(&window, &labels)
        .into_iter()
        .map(|segment| {
            let top = mainline::segment_mainlines(&history, &segment.start, &segment.end, 3);
            (segment, top)
        })
        .collect())
}

/// 逐日逐票的连跌数：当天涨停的票不跌停。
fn simulate_down(stocks: &[Stock], days: &[i64], up: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let mut previous = vec![0u8; stocks.len()];
    let mut out = Vec::with_capacity(days.len());
    for (d, &n) in days.iter().enumerate() {
        let calm = 1.0 - intensity(n);
        let today: Vec<u8> = (0..stocks.len())
            .map(|s| {
                let u = unit(s as u64, n as u64, 30);
                let prev = previous[s];
                if up[d][s] >= 1 {
                    0
                } else if prev >= 1 {
                    if u < 0.15 + 0.35 * calm {
                        prev.saturating_add(1)
                    } else {
                        0
                    }
                } else if u < 0.0005 + 0.012 * calm * calm {
                    1
                } else {
                    0
                }
            })
            .collect();
        previous.clone_from(&today);
        out.push(today);
    }
    out
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// 连板 / 连跌梯队：`dates` 的最后一天，前面的日子用来走出连板数。当天的日线按每只票的状态造（封住、炸板、跌停、翘板、平常），
/// 梯队由 [`ladder::ladder`] 从日线判，不直接拿造数时的状态。
pub fn limit_ladder(dates: &[String], direction: Direction) -> Result<Vec<LadderRow>> {
    let stocks = universe();
    let (days, up) = simulate(&stocks, dates)?;
    let down = simulate_down(&stocks, &days, &up);
    let last = days
        .len()
        .checked_sub(1)
        .ok_or_else(|| crate::EngineError::Invalid("没有交易日".into()))?;
    let n = days[last] as u64;
    let level = intensity(days[last]);
    let prev = |series: &[Vec<u8>], s: usize| if last > 0 { series[last - 1][s] } else { 0 };
    let mut columns: [Vec<f64>; 7] = Default::default();
    let (mut consec, mut prev_consec) = (Vec::new(), Vec::new());
    for (s, stock) in stocks.iter().enumerate() {
        let u = |salt: u64| unit(s as u64, n, salt);
        let limit = match abnormal::board_of(&stock.symbol) {
            abnormal::Board::Main => 0.10,
            abnormal::Board::Chinext | abnormal::Board::Star => 0.20,
            abnormal::Board::Bse => 0.30,
        };
        let prev_close = round2(4.0 + u(31) * 60.0);
        let (lu, ld) = (round2(prev_close * (1.0 + limit)), round2(prev_close * (1.0 - limit)));
        let (up_now, down_now) = (up[last][s], down[last][s]);
        let one_word = u(32) < 0.2;
        let (open, high, low, close) = if up_now >= 1 {
            if one_word {
                (lu, lu, lu, lu)
            } else {
                (
                    round2(prev_close * (1.0 + u(33) * 0.05)),
                    lu,
                    round2(prev_close * 0.99),
                    lu,
                )
            }
        } else if down_now >= 1 {
            if one_word {
                (ld, ld, ld, ld)
            } else {
                (
                    round2(prev_close * (1.0 - u(33) * 0.04)),
                    round2(prev_close * 1.01),
                    ld,
                    ld,
                )
            }
        } else if u(34) < if prev(&up, s) >= 1 { 0.3 } else { 0.004 + 0.02 * level } {
            let close = round2(lu * (0.94 + u(35) * 0.05));
            (
                round2(prev_close * (1.0 + u(33) * 0.03)),
                lu,
                round2(prev_close * 0.99),
                close,
            )
        } else if u(36)
            < if prev(&down, s) >= 1 {
                0.35
            } else {
                0.001 + 0.002 * (1.0 - level)
            }
        {
            let open = round2(ld * 1.005);
            let close = round2(open * (1.01 + u(35) * 0.03));
            (open, close, ld, close)
        } else {
            let close = round2(prev_close * (1.0 + (u(37) - 0.5) * limit * 1.6));
            let open = round2(prev_close * (1.0 + (u(38) - 0.5) * 0.02));
            (
                open,
                round2(open.max(close) * 1.008).min(lu - 0.01),
                round2(open.min(close) * 0.992).max(ld + 0.01),
                close,
            )
        };
        for (column, value) in columns.iter_mut().zip([open, high, low, close, prev_close, lu, ld]) {
            column.push(value);
        }
        let (today, yesterday) = match direction {
            Direction::Up => (up_now, prev(&up, s)),
            Direction::Down => (down_now, prev(&down, s)),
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

fn limit_of(symbol: &str) -> f64 {
    match abnormal::board_of(symbol) {
        abnormal::Board::Main => 0.10,
        abnormal::Board::Chinext | abnormal::Board::Star => 0.20,
        abnormal::Board::Bse => 0.30,
    }
}

/// 每个概念有自己的节奏（周期 9–15 个交易日），涨跌在成分股里叠一层，板块名次就会轮动。
fn concept_drift(concept: usize, n: i64) -> f64 {
    let period = 9.0 + (concept % 7) as f64;
    0.02 * (std::f64::consts::TAU * n as f64 / period + concept as f64).sin()
}

/// 某天一只票的涨跌幅（小数）：封住涨停（跌停）是涨跌停幅度，其余是主概念的节奏加噪声，压在涨跌停以内。
fn change_of(stock: &Stock, s: usize, n: i64, up: u8, down: u8) -> f64 {
    let limit = limit_of(&stock.symbol);
    if up >= 1 {
        return limit;
    }
    if down >= 1 {
        return -limit;
    }
    let hot = if stock.concepts[0] == hot_concept(n) {
        0.015
    } else {
        0.0
    };
    // 大盘一层：情绪弱的日子整体往下，免得涨停股把板块均值都抬成正的。
    let market = (intensity(n) - 0.6) * 0.03;
    let raw = (unit(s as u64, n as u64, 40) - 0.5) * 0.06 + concept_drift(stock.concepts[0], n) + hot + market;
    round4(raw.clamp(-limit * 0.95, limit * 0.95))
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

/// 板块涨幅轮动：最后 `keep` 天每天的排名与各成员的轮动信号。
pub fn board_rotation(dates: &[String], keep: usize, kind: Kind) -> Result<Vec<MemberTrend>> {
    let stocks = universe();
    let (days, up) = simulate(&stocks, dates)?;
    let down = simulate_down(&stocks, &days, &up);
    let skip = days.len().saturating_sub(keep);
    let (mut symbols, mut on, mut pcts) = (Vec::new(), Vec::new(), Vec::new());
    for d in skip..days.len() {
        for (s, stock) in stocks.iter().enumerate() {
            symbols.push(stock.symbol.as_str());
            on.push(dates[d].as_str());
            pcts.push(change_of(stock, s, days[d], up[d][s], down[d][s]));
        }
    }
    let changes = DataFrame::new_infer_height(vec![
        Column::new("symbol".into(), symbols),
        Column::new("date".into(), on),
        Column::new("change_pct".into(), pcts),
    ])?;
    Ok(rotation::trends(&rotation::matrix(
        changes,
        membership(&stocks, kind)?,
    )?))
}

/// 板块成分：`dates` 最后一天，一个概念（行业）里的票，按涨跌幅从高到低。
pub struct MemberStock {
    pub symbol: String,
    pub name: String,
    pub change: f64,
    pub boards: u32,
    pub amount: f64,
}

pub fn board_members(dates: &[String], member: &str) -> Result<Vec<MemberStock>> {
    let stocks = universe();
    let (days, up) = simulate(&stocks, dates)?;
    let down = simulate_down(&stocks, &days, &up);
    let Some(last) = days.len().checked_sub(1) else {
        return Ok(Vec::new());
    };
    let n = days[last];
    let mut out: Vec<MemberStock> = stocks
        .iter()
        .enumerate()
        .filter(|(_, stock)| {
            stock.concepts.iter().any(|&c| CONCEPTS[c] == member)
                || INDUSTRIES[stock.industry] == member
                || INDUSTRIES[stock.industry].starts_with(&format!("{member}-"))
        })
        .map(|(s, stock)| MemberStock {
            symbol: stock.symbol.clone(),
            name: stock.name.clone(),
            change: change_of(stock, s, n, up[last][s], down[last][s]),
            boards: u32::from(up[last][s]),
            amount: amount(s, n),
        })
        .collect();
    out.sort_by(|a, b| b.change.total_cmp(&a.change).then(a.symbol.cmp(&b.symbol)));
    Ok(out)
}

/// 异动边缘：快照是 `date` 那天收盘前的历史偏离，叠加当天涨跌减板块基准。
pub fn abnormal_edge(date: &str) -> Result<Vec<EdgeRow>> {
    let n = day_number(date)? as u64;
    let snapshots: Vec<Snapshot> = universe()
        .into_iter()
        .enumerate()
        .map(|(s, stock)| {
            let u = |salt: u64| unit(s as u64, n, salt);
            let d3 = (u(10) + u(11) + u(12) - 1.5) * 0.105;
            let d10 = d3 * 1.5 + (u(13) - 0.5) * 0.28;
            let d30 = d10 * 1.2 + (u(14) - 0.5) * 0.45;
            Snapshot {
                symbol: stock.symbol,
                name: stock.name,
                close: Some(((3.0 + u(15) * 90.0) * 100.0).round() / 100.0),
                change: Some(((u(16) - 0.5) * 0.16 * 10_000.0).round() / 10_000.0),
                deviate: [Some(d3), (u(17) > 0.05).then_some(d10), (u(18) > 0.1).then_some(d30)],
            }
        })
        .collect();
    let bench = ["SH", "SZ", "GEM", "STAR", "BJ"]
        .iter()
        .enumerate()
        .map(|(i, key)| (key.to_string(), (unit(n, i as u64, 19) - 0.5) * 0.03))
        .collect();
    Ok(abnormal::overview(
        &snapshots,
        &bench,
        false,
        abnormal::MIN_CLOSENESS,
        abnormal::LIMIT,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trading_days(count: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut n = day_number("2026-06-01").unwrap();
        while out.len() < count {
            if (n + 3).rem_euclid(7) < 5 {
                let (y, m, d) = civil(n);
                out.push(format!("{y:04}-{m:02}-{d:02}"));
            }
            n += 1;
        }
        out
    }

    fn civil(z: i64) -> (i64, i64, i64) {
        let z = z + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        (yoe + era * 400 + i64::from(m <= 2), m, d)
    }

    #[test]
    fn day_number_matches_epoch() {
        assert_eq!(day_number("1970-01-01").unwrap(), 0);
        assert_eq!(day_number("2026-12-18").unwrap(), 20_805);
        assert_eq!(civil(20_805), (2026, 12, 18));
    }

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
    fn mainline_excludes_broad_tags() {
        let (rows, names) = mainline(&trading_days(30), Kind::Concept).unwrap();
        assert!(!rows.is_empty());
        assert!(rows.iter().all(|r| r.member != BROAD));
        assert!(rows.iter().all(|r| names.contains_key(&r.leader_symbol)));
        let (industry, _) = mainline(&trading_days(30), Kind::Industry).unwrap();
        assert!(industry.iter().all(|r| r.member.matches('-').count() == 1));
    }

    #[test]
    fn segments_cover_the_window_and_carry_mainlines() {
        let dates = trading_days(160);
        let segments = phase_segments(&dates, 120).unwrap();
        assert_eq!(segments.iter().map(|(s, _)| s.days).sum::<u32>(), 120);
        assert!(segments.windows(2).all(|w| w[0].0.next == Some(w[1].0.phase)));
        assert!(segments.iter().any(|(_, top)| !top.is_empty()));
        let leaders = mainline_leaders(&dates, 60, Kind::Concept).unwrap();
        assert!(!leaders.is_empty() && leaders.len() <= 10);
        assert!(leaders.iter().map(|l| l.top1_days).sum::<u32>() <= 60);
    }

    #[test]
    fn ladders_have_every_status_and_match_the_phase_counts() {
        let dates = trading_days(60);
        let up = limit_ladder(&dates, Direction::Up).unwrap();
        for status in ["limit_up", "broken", "failed"] {
            assert!(up.iter().any(|r| r.status == status), "{status}");
        }
        let day = market_phase(&dates, 1).unwrap().pop().unwrap().0;
        let sealed = |b: u32| up.iter().filter(|r| r.status == "limit_up" && r.boards == b).count() as u32;
        assert_eq!(sealed(1), day.first_board);
        let down = limit_ladder(&dates, Direction::Down).unwrap();
        assert!(down.iter().any(|r| r.status == "limit_down"));
        assert!(
            down.iter()
                .all(|r| ["limit_down", "recovery", "failed"].contains(&r.status))
        );
    }

    #[test]
    fn rotation_ranks_every_concept_and_flags_some() {
        let dates = trading_days(60);
        let trends = board_rotation(&dates, 12, Kind::Concept).unwrap();
        assert_eq!(trends.len(), CONCEPTS.len());
        assert!(trends.iter().all(|t| t.ranks.len() == 12));
        assert!(trends.iter().any(|t| !t.signals.is_empty()));
        let members = board_members(&dates, CONCEPTS[0]).unwrap();
        assert!(members.len() >= 50);
        assert!(members.windows(2).all(|w| w[0].change >= w[1].change));
    }

    #[test]
    fn abnormal_edge_sorted_and_capped() {
        let rows = abnormal_edge("2026-12-18").unwrap();
        assert_eq!(rows.len(), abnormal::LIMIT);
        assert!(rows.windows(2).all(|w| w[0].max_closeness >= w[1].max_closeness));
        assert_eq!(rows[0].status, "triggered");
    }
}
