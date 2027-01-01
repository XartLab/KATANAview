// SPDX-License-Identifier: AGPL-3.0-only
//! 模拟 A 股全市场（只给开发与测试，不是真实行情，决策记录 0009）：五千只票、约 380 个概念，从 `dates` 的第一天起逐日走出
//! 开高低收、量额、连板与连跌、涨停 / 炸板 / 跌停 / 翘板。同一（交易日、票）取几次都一样。模拟行情的 A 股只有这一套：
//! 目录、日 K、分钟 K、涨停池、板块、涨跌分布、情绪周期、主线、梯队、轮动都从这里取。
//! 情绪有一条约 41 个交易日的周期；每 7 个交易日换一批领涨概念；少数概念有长期的强或弱，轮动里才有「稳定」。

use std::sync::{Arc, Mutex, OnceLock};

use super::board::{Board, board_of};
use crate::Result;
use crate::error::invalid;

pub const UNIVERSE: usize = 5000;
/// 一天的分钟 K 根数（上午 120、下午 120）。
pub const MINUTES: usize = 240;
/// 共用的那份市场留几天日 K：最长的窗是阶段段的 120 天，加一点余量。
pub const SHARED_KEEP: usize = 130;

const KNOWN: [(&str, &str); 6] = [
    ("605990.XSHG", "模拟沪主板"),
    ("004998.XSHE", "模拟深主板"),
    ("309790.XSHE", "模拟创业板"),
    ("689990.XSHG", "模拟科创板"),
    ("920999.BJSE", "模拟北交所"),
    ("004997.XSHE", "ST模拟主板"),
];

const DOMAINS: [&str; 38] = [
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
    "军工",
    "铜缆连接",
    "AI",
    "存储芯片",
    "光模块",
    "液冷",
    "华为",
    "鸿蒙",
    "信创",
    "网络安全",
    "量子科技",
    "6G",
    "商业航天",
    "无人机",
    "稀土",
    "黄金",
    "锂电",
    "储能",
    "风电",
    "核电",
    "特高压",
    "医疗器械",
    "中药",
    "白酒",
    "游戏",
    "短剧",
    "券商",
];
const QUALIFIERS: [&str; 10] = [
    "",
    "概念",
    "产业链",
    "设备",
    "材料",
    "应用",
    "服务",
    "芯片",
    "出海",
    "零部件",
];

/// 成分数千只的宽基与风格标签：主线默认按成分数上限把它们去掉。
pub const BROAD: [&str; 3] = ["融资融券", "沪股通", "深股通"];

pub const INDUSTRIES: [&str; 10] = [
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

pub fn concepts() -> &'static [String] {
    static NAMES: OnceLock<Vec<String>> = OnceLock::new();
    NAMES.get_or_init(|| {
        QUALIFIERS
            .iter()
            .flat_map(|q| DOMAINS.iter().map(move |d| format!("{d}{q}")))
            .collect()
    })
}

pub fn mix(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^ (x >> 31)
}

pub fn unit(a: u64, b: u64, salt: u64) -> f64 {
    (mix(a.wrapping_mul(1_000_003) ^ mix(b.wrapping_add(salt << 40))) >> 11) as f64 / (1u64 << 53) as f64
}

/// YYYY-MM-DD → 1970-01-01 起的天数。
pub fn day_number(date: &str) -> Result<i64> {
    let parts: Vec<i64> = date.split('-').filter_map(|p| p.parse().ok()).collect();
    let [y, m, d] = parts[..] else {
        return invalid(format!("日期不对：{date}"));
    };
    let (y, m) = if m <= 2 { (y - 1, m + 12) } else { (y, m) };
    let era_days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * (m - 3) + 2) / 5 + d;
    Ok(era_days - 719_469)
}

pub fn intensity(n: i64) -> f64 {
    let t = n as f64;
    (0.5 + 0.35 * (std::f64::consts::TAU * t / 41.0).sin() + 0.15 * (std::f64::consts::TAU * t / 13.0).sin())
        .clamp(0.0, 1.0)
}

pub fn state_of(i: f64) -> &'static str {
    match i {
        i if i > 0.8 => "strong",
        i if i > 0.6 => "lean_strong",
        i if i > 0.35 => "neutral",
        i if i > 0.2 => "lean_weak",
        _ => "weak",
    }
}

pub fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

pub fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

pub struct Stock {
    pub symbol: String,
    pub name: String,
    pub board: Board,
    pub st: bool,
    pub concepts: Vec<usize>,
    pub industry: usize,
    /// 标签（宽基 / 风格）的序号，见 BROAD。
    pub broad: Vec<usize>,
    base_price: f64,
    /// 一天的平均成交股数。
    base_volume: f64,
    pub float_shares: f64,
}

impl Stock {
    pub fn limit(&self) -> f64 {
        match self.board {
            Board::Main => 0.10,
            Board::Chinext | Board::Star => 0.20,
            Board::Bse => 0.30,
        }
    }
}

pub fn universe() -> &'static [Stock] {
    static STOCKS: OnceLock<Vec<Stock>> = OnceLock::new();
    STOCKS.get_or_init(|| {
        let n_concepts = concepts().len() as u64;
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
                let extra = 1 + (h >> 40) % 3;
                let concepts: Vec<usize> =
                    (0..=extra)
                        .map(|k| (mix(h ^ (k * 977)) % n_concepts) as usize)
                        .fold(Vec::new(), |mut acc, c| {
                            if !acc.contains(&c) {
                                acc.push(c);
                            }
                            acc
                        });
                let broad = (0..BROAD.len()).filter(|&b| (h >> (8 + b * 3)) % 3 != 0).collect();
                let base_volume = 2e6 + unit(i as u64, 0, 50) * 4e7;
                Stock {
                    board: board_of(&symbol),
                    st: name.contains("ST"),
                    symbol,
                    name,
                    concepts,
                    industry: ((h >> 32) % INDUSTRIES.len() as u64) as usize,
                    broad,
                    base_price: round2(4.0 + unit(i as u64, 0, 51) * 60.0),
                    base_volume,
                    float_shares: base_volume * (20.0 + unit(i as u64, 0, 52) * 80.0),
                }
            })
            .collect()
    })
}

pub fn index_of(symbol: &str) -> Option<usize> {
    universe().iter().position(|s| s.symbol == symbol)
}

/// 这一天领涨的一批概念（约 5 个，每 7 个交易日换一批）。
pub fn is_hot(concept: usize, n: i64) -> bool {
    (concept as i64 + n.div_euclid(7) * 7).rem_euclid(76) == 0
}

/// 每个概念自己的节奏（周期 9–15 个交易日）。
pub fn concept_drift(concept: usize, n: i64) -> f64 {
    let period = 9.0 + (concept % 7) as f64;
    0.02 * (std::f64::consts::TAU * n as f64 / period + concept as f64).sin()
}

/// 每 90 天换三个概念长期强、三个长期弱：成分股每天整份带上，轮动里才有名次稳定的「稳定」与稳居前排的「主线」。
/// 按段换是因为价格会被拉回基准价：同一批一直强下去，过几个月就被拉平了。
pub fn concept_trend(concept: usize, n: i64) -> f64 {
    match (concept as i64 * 7 + n.div_euclid(90)).rem_euclid(127) {
        3 => 0.03,
        7 => -0.02,
        _ => 0.0,
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Status {
    #[default]
    None,
    LimitUp,
    Broken,
    LimitDown,
    Recovery,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Bar {
    pub prev_close: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    pub amount: f64,
    pub up: u8,
    pub down: u8,
    pub status: Status,
    pub one_word: bool,
    /// 第一次摸到涨停（跌停）价的分钟（0–239）；没摸到是 0。
    pub touch: u16,
    /// 封住以后又打开的次数。
    pub breaks: u8,
}

impl Bar {
    pub fn change(&self) -> f64 {
        if self.prev_close > 0.0 {
            self.close / self.prev_close - 1.0
        } else {
            0.0
        }
    }
}

/// 涨跌停价：按分取整、四舍五入（交易所口径，同市场包 rules.ts 的 limitPrices）；直接乘小数会让半分的价差一分。
pub fn limit_prices(stock: &Stock, prev_close: f64) -> (f64, f64) {
    let cents = (prev_close * 100.0).round() as i64;
    let percent = (stock.limit() * 100.0).round() as i64;
    let price = |numerator: i64| ((cents * numerator + 50) / 100) as f64 / 100.0;
    (price(100 + percent), price(100 - percent))
}

/// 一只票在 n 这天的日 K。`prev` 是上一个交易日的（第一天没有）。
fn step(stock: &Stock, s: usize, n: i64, prev: Option<&Bar>) -> Bar {
    let u = |salt: u64| unit(s as u64, n as u64, salt);
    let level = intensity(n);
    let hot = is_hot(stock.concepts[0], n);
    let prev_close = prev.map_or(stock.base_price, |b| b.close);
    let (prev_up, prev_down) = prev.map_or((0, 0), |b| (b.up, b.down));
    let (lu, ld) = limit_prices(stock, prev_close);
    let boost: f64 = if hot { 4.0 } else { 1.0 };
    let up = if prev_up >= 1 {
        let keep = (if prev_up == 1 {
            0.06 + 0.26 * level
        } else {
            0.2 + 0.4 * level
        }) * boost.min(1.4);
        if u(1) < keep { prev_up.saturating_add(1) } else { 0 }
    } else if u(1) < (0.002 + 0.025 * level * level) * boost {
        1
    } else {
        0
    };
    let calm = 1.0 - level;
    let down = if up >= 1 {
        0
    } else if prev_down >= 1 {
        if u(30) < 0.15 + 0.35 * calm {
            prev_down.saturating_add(1)
        } else {
            0
        }
    } else if u(30) < 0.0005 + 0.012 * calm * calm {
        1
    } else {
        0
    };
    let volume = (stock.base_volume * (0.6 + u(53)) * if up + down > 0 { 1.8 } else { 1.0 }).round();
    let mut bar = Bar {
        prev_close,
        up,
        down,
        volume,
        ..Bar::default()
    };
    let one_word = u(32) < 0.2;
    if up >= 1 {
        bar.status = Status::LimitUp;
        bar.one_word = one_word;
        if one_word {
            (bar.open, bar.high, bar.low, bar.close) = (lu, lu, lu, lu);
        } else {
            bar.open = round2((prev_close * (1.0 + u(33) * 0.05)).min(lu));
            (bar.high, bar.close) = (lu, lu);
            bar.low = round2(bar.open.min(prev_close * (1.0 - u(35) * 0.02))).max(ld);
            bar.touch = 10 + (u(36) * 190.0) as u16;
            bar.breaks = if u(37) < 0.3 { 1 + (u(38) * 3.0) as u8 } else { 0 };
        }
    } else if down >= 1 {
        bar.status = Status::LimitDown;
        bar.one_word = one_word;
        if one_word {
            (bar.open, bar.high, bar.low, bar.close) = (ld, ld, ld, ld);
        } else {
            bar.open = round2((prev_close * (1.0 - u(33) * 0.04)).max(ld));
            (bar.low, bar.close) = (ld, ld);
            bar.high = round2(bar.open.max(prev_close * (1.0 + u(35) * 0.01))).min(lu);
            bar.touch = 10 + (u(36) * 190.0) as u16;
        }
    } else if u(34) < if prev_up >= 1 { 0.2 } else { 0.002 + 0.01 * level } {
        bar.status = Status::Broken;
        bar.open = round2((prev_close * (1.0 + u(33) * 0.03)).min(lu - 0.01));
        bar.high = lu;
        bar.close = round2((lu * (0.94 + u(35) * 0.05)).clamp(ld + 0.01, lu - 0.01));
        bar.low = round2(bar.open.min(bar.close) * (1.0 - u(39) * 0.01)).max(ld);
        bar.touch = 10 + (u(36) * 200.0) as u16;
        bar.breaks = 1 + (u(38) * 3.0) as u8;
    } else if u(31) < if prev_down >= 1 { 0.35 } else { 0.001 + 0.002 * calm } {
        bar.status = Status::Recovery;
        bar.low = ld;
        bar.open = round2((ld * 1.005).min(lu));
        bar.close = round2((bar.open * (1.01 + u(35) * 0.03)).min(lu - 0.01));
        bar.high = bar.close;
        bar.touch = 5 + (u(36) * 150.0) as u16;
    } else {
        let market = (level - 0.5) * 0.03 - 0.001;
        // 票跟着它所有概念的节奏走（取平均），概念里的票才同涨同跌。
        let drift = stock.concepts.iter().map(|&c| concept_drift(c, n)).sum::<f64>() / stock.concepts.len() as f64
            + stock.concepts.iter().map(|&c| concept_trend(c, n)).sum::<f64>();
        // 拉回基准价：长期强弱的概念停在基准价的几倍、几分之一，价格不会一路飞或一路贴着 1 块。
        let revert = -0.01 * (prev_close / stock.base_price).ln();
        let raw = (u(40) - 0.5) * 0.06 + drift + if hot { 0.015 } else { 0.0 } + market + revert;
        let limit = stock.limit();
        bar.close = round2((prev_close * (1.0 + raw.clamp(-limit * 0.95, limit * 0.95))).max(1.0));
        bar.open = round2(prev_close * (1.0 + (u(41) - 0.5) * 0.02));
        bar.high = round2(bar.open.max(bar.close) * (1.0 + u(42) * 0.012))
            .min(lu - 0.01)
            .max(bar.open.max(bar.close));
        bar.low = round2(bar.open.min(bar.close) * (1.0 - u(43) * 0.012))
            .max(ld + 0.01)
            .min(bar.open.min(bar.close));
    }
    bar.amount = (bar.volume * (bar.open + bar.high + bar.low + bar.close) / 4.0).round();
    bar
}

/// 全市场跑一遍：每天每只的连板、连跌（[天][票]），每只票最后 `keep` 天的日 K（[票][天]）。
pub struct Market {
    pub dates: Vec<String>,
    pub days: Vec<i64>,
    pub up: Vec<Vec<u8>>,
    pub down: Vec<Vec<u8>>,
    /// 每天的（涨停，炸板）只数。
    pub sealed: Vec<(u32, u32)>,
    pub bars: Vec<Vec<Bar>>,
    last_bars: Vec<Bar>,
    last_day_num: i64,
}

impl Market {
    pub fn run(dates: &[String], keep: usize) -> Result<Market> {
        let days: Vec<i64> = dates.iter().map(|d| day_number(d)).collect::<Result<_>>()?;
        let Some(&last_day_num) = days.last() else {
            return invalid("至少需要一个交易日");
        };
        let stocks = universe();
        let mut up = vec![vec![0u8; stocks.len()]; days.len()];
        let mut down = vec![vec![0u8; stocks.len()]; days.len()];
        let mut sealed = vec![(0u32, 0u32); days.len()];
        let skip = days.len().saturating_sub(keep);
        let mut bars = Vec::with_capacity(stocks.len());
        let mut last_bars = Vec::with_capacity(stocks.len());
        for (s, stock) in stocks.iter().enumerate() {
            let mut prev: Option<Bar> = None;
            let mut kept = Vec::with_capacity(keep.min(days.len()));
            for (d, &n) in days.iter().enumerate() {
                let bar = step(stock, s, n, prev.as_ref());
                up[d][s] = bar.up;
                down[d][s] = bar.down;
                match bar.status {
                    Status::LimitUp => sealed[d].0 += 1,
                    Status::Broken => sealed[d].1 += 1,
                    _ => {}
                }
                if d >= skip {
                    kept.push(bar);
                }
                prev = Some(bar);
            }
            if let Some(last_bar) = prev {
                last_bars.push(last_bar);
            }
            bars.push(kept);
        }
        Ok(Market {
            dates: dates.to_vec(),
            days,
            up,
            down,
            sealed,
            bars,
            last_bars,
            last_day_num,
        })
    }

    /// 同一串交易日跑过一次就记下（留最后 SHARED_KEEP 天的日 K）：看板几格、几张表都要这个市场，服务里不重跑。
    pub fn shared(dates: &[String]) -> Result<Arc<Market>> {
        static CACHE: Mutex<Option<Arc<Market>>> = Mutex::new(None);
        if let Some(market) = CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .as_ref()
            .filter(|m| m.dates == dates)
        {
            return Ok(Arc::clone(market));
        }
        let market = Arc::new(Market::run(dates, SHARED_KEEP)?);
        *CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(Arc::clone(&market));
        Ok(market)
    }

    /// 留下的日 K 里最后 keep 天从第几个起。
    pub fn tail(&self, keep: usize) -> usize {
        self.bars[0].len().saturating_sub(keep)
    }

    /// 最后一天的日 K。
    pub fn last(&self, s: usize) -> &Bar {
        &self.last_bars[s]
    }

    pub fn last_day(&self) -> i64 {
        self.last_day_num
    }
}

/// 一只票从 `dates` 第一天起的全部日 K。
pub fn history(s: usize, dates: &[String]) -> Result<Vec<Bar>> {
    let stock = &universe()[s];
    let mut out: Vec<Bar> = Vec::with_capacity(dates.len());
    for date in dates {
        let bar = step(stock, s, day_number(date)?, out.last());
        out.push(bar);
    }
    Ok(out)
}

/// 两点之间的一段布朗桥：从 a 走到 b，中间的起伏由（票、天、段）定。
fn bridge(out: &mut [f64], from: usize, to: usize, a: f64, b: f64, scale: f64, seed: u64) {
    if to <= from {
        if let Some(slot) = out.get_mut(from) {
            *slot = b;
        }
        return;
    }
    let len = to - from;
    let mut walk = vec![0.0; len + 1];
    for k in 1..=len {
        walk[k] = walk[k - 1] + (unit(seed, k as u64, 60) - 0.5);
    }
    let end = walk[len];
    for k in 0..=len {
        let t = k as f64 / len as f64;
        out[from + k] = a + (b - a) * t + (walk[k] - end * t) * scale;
    }
}

/// 一只票 `dates` 最后一天的 240 根分钟 K：[开, 高, 低, 收, 量]。开在日 K 的开、收在日 K 的收、最高最低正好是日 K 的高低；
/// 封住涨停（跌停）的从第一次摸到那一分钟起停在涨停（跌停）价，开过板的中间有几段离开；炸板、翘板是摸到以后再走到收盘价。
pub fn minutes(s: usize, dates: &[String]) -> Result<Vec<[f64; 5]>> {
    let all = history(s, dates)?;
    let (Some(bar), Some(last_date)) = (all.last().copied(), dates.last()) else {
        return Ok(Vec::new());
    };
    let n = day_number(last_date)?;
    Ok(minutes_from_bar(s, n, bar))
}

/// 全市场到某一分钟为止的几列，与 universe 同序。
#[derive(Default)]
pub struct IntradayQuotes {
    pub open: Vec<f64>,
    pub high: Vec<f64>,
    pub low: Vec<f64>,
    pub last: Vec<f64>,
    pub volume: Vec<f64>,
    pub amount: Vec<f64>,
}

/// 快照和个股走同一条分钟路径。全市场已有每只票的日 K，不能再逐只从起点重放历史。
pub fn intraday_quotes(dates: &[String], count: usize) -> Result<IntradayQuotes> {
    if dates.is_empty() || !(1..=MINUTES).contains(&count) {
        return invalid("需要交易日和当日已开始的分钟数");
    }
    let market = Market::shared(dates)?;
    let mut out = IntradayQuotes::default();
    for s in 0..UNIVERSE {
        let bars = minutes_from_bar(s, market.last_day(), *market.last(s));
        let so_far = &bars[..count];
        out.open.push(bars[0][0]);
        out.high.push(so_far.iter().fold(f64::NEG_INFINITY, |max, b| max.max(b[1])));
        out.low.push(so_far.iter().fold(f64::INFINITY, |min, b| min.min(b[2])));
        out.last.push(bars[count - 1][3]);
        out.volume.push(so_far.iter().map(|b| b[4]).sum());
        let total: f64 = so_far.iter().map(|b| b[4] * (b[0] + b[3]) / 2.0).sum();
        out.amount.push(total.round());
    }
    Ok(out)
}

fn minutes_from_bar(s: usize, n: i64, bar: Bar) -> Vec<[f64; 5]> {
    let stock = &universe()[s];
    let seed = mix(s as u64 ^ (n as u64) << 20);
    let mut p = vec![0.0; MINUTES + 1];
    let span = (bar.high - bar.low).max(0.01);
    let scale = span * 0.08;
    let touch = (bar.touch as usize).clamp(1, MINUTES - 1);
    match bar.status {
        _ if bar.one_word => p.iter_mut().for_each(|v| *v = bar.close),
        Status::LimitUp | Status::LimitDown => {
            bridge(&mut p, 0, touch, bar.open, bar.close, scale, seed);
            for v in &mut p[touch..] {
                *v = bar.close;
            }
            let (lu, ld) = limit_prices(stock, bar.prev_close);
            let away = if bar.status == Status::LimitUp { -1.0 } else { 1.0 };
            for k in 0..bar.breaks as usize {
                let start = touch + 5 + (unit(seed, k as u64, 61) * (MINUTES - touch - 15) as f64) as usize;
                let depth = bar.close * (0.005 + unit(seed, k as u64, 62) * 0.02);
                for m in start..(start + 4).min(MINUTES) {
                    p[m] = (bar.close + away * depth).clamp(ld, lu);
                }
            }
        }
        Status::Broken | Status::Recovery => {
            let limit = if bar.status == Status::Broken {
                bar.high
            } else {
                bar.low
            };
            bridge(&mut p, 0, touch, bar.open, limit, scale, seed);
            bridge(&mut p, touch, MINUTES, limit, bar.close, scale, seed ^ 1);
        }
        Status::None => bridge(&mut p, 0, MINUTES, bar.open, bar.close, scale, seed),
    }
    // 压到日 K 的高低之间，再让最高、最低各落在一分钟上。
    for v in &mut p {
        *v = round2(v.clamp(bar.low, bar.high));
    }
    if !bar.one_word {
        // 最高、最低没走到的，在一段 30 分钟的窗里平滑地拉过去（三角形的权重），不戳一根针。封住的票只在封板之前拉。
        let limit = if matches!(bar.status, Status::LimitUp | Status::LimitDown) {
            touch
        } else {
            MINUTES
        };
        let reach = |p: &mut Vec<f64>, target: f64, up: bool| {
            let pick = (1..limit).max_by(|&a, &b| {
                if up {
                    p[a].total_cmp(&p[b])
                } else {
                    p[b].total_cmp(&p[a])
                }
            });
            let Some(at) = pick else { return };
            let gap = target - p[at];
            if (up && gap <= 0.0) || (!up && gap >= 0.0) {
                return;
            }
            for (i, v) in p.iter_mut().enumerate().take(limit).skip(1) {
                let w = 1.0 - (i as f64 - at as f64).abs() / 15.0;
                if w > 0.0 {
                    *v += gap * w;
                }
            }
        };
        // 封住涨停的最高在封板以后，封住跌停的最低在封板以后，不用再拉。
        let need_high = bar.status != Status::LimitUp;
        let need_low = bar.status != Status::LimitDown;
        for _ in 0..3 {
            if need_high {
                reach(&mut p, bar.high, true);
            }
            if need_low {
                reach(&mut p, bar.low, false);
            }
            for v in &mut p {
                *v = round2(v.clamp(bar.low, bar.high));
            }
        }
        // 两个窗叠在一起拉不到时，最后一手直接放到那一分钟上。
        let room = limit.max(2) - 1;
        if need_high && !p[..limit].iter().any(|&v| v >= bar.high) {
            p[1 + (unit(seed, 0, 63) * room as f64) as usize] = bar.high;
        }
        if need_low && !p[..limit].iter().any(|&v| v <= bar.low) {
            let mut at = 1 + (unit(seed, 0, 64) * room as f64) as usize;
            if p[at] >= bar.high {
                at = if at > 1 { at - 1 } else { at + 1 };
            }
            p[at] = bar.low;
        }
    }
    p[0] = bar.open;
    p[MINUTES] = bar.close;
    let weights: Vec<f64> = (0..MINUTES)
        .map(|m| {
            let x = m as f64 / (MINUTES - 1) as f64;
            1.0 + 2.0 * (x - 0.5).powi(2) * 4.0 + unit(seed, m as u64, 65) * 0.5
        })
        .collect();
    let total: f64 = weights.iter().sum();
    (0..MINUTES)
        .map(|m| {
            let (o, c) = (p[m], p[m + 1]);
            let wiggle = span * 0.01 * unit(seed, m as u64, 66);
            let high = round2((o.max(c) + wiggle).min(bar.high));
            let low = round2((o.min(c) - wiggle).max(bar.low));
            [o, high, low, c, (bar.volume * weights[m] / total).round()]
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn trading_days(count: usize) -> Vec<String> {
        let mut out = Vec::new();
        let mut n = day_number("2026-01-05").unwrap();
        while out.len() < count {
            if (n + 3).rem_euclid(7) < 5 {
                let z = n + 719_468;
                let era = z.div_euclid(146_097);
                let doe = z - era * 146_097;
                let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
                let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
                let mp = (5 * doy + 2) / 153;
                let d = doy - (153 * mp + 2) / 5 + 1;
                let m = if mp < 10 { mp + 3 } else { mp - 9 };
                out.push(format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2)));
            }
            n += 1;
        }
        out
    }

    #[test]
    fn intraday_snapshot_matches_every_symbol() {
        let dates = trading_days(6);
        let count = MINUTES / 2 + 1; // 午后第一根
        let quotes = intraday_quotes(&dates, count).unwrap();
        for column in [&quotes.open, &quotes.high, &quotes.low, &quotes.last, &quotes.volume, &quotes.amount] {
            assert_eq!(column.len(), UNIVERSE);
        }
        for s in 0..UNIVERSE {
            let bars = minutes(s, &dates).unwrap();
            let (mut total, mut sum, mut high, mut low) = (0.0, 0.0, f64::NEG_INFINITY, f64::INFINITY);
            for [open, top, bottom, close, volume] in &bars[..count] {
                total += volume * (open + close) / 2.0;
                sum += volume;
                high = top.max(high);
                low = bottom.min(low);
            }
            assert_eq!(quotes.open[s], bars[0][0], "票 {s}");
            assert_eq!((quotes.high[s], quotes.low[s]), (high, low), "票 {s}");
            assert_eq!(quotes.volume[s], sum, "票 {s}");
            assert_eq!(quotes.last[s], bars[count - 1][3], "票 {s}");
            assert_eq!(quotes.amount[s], total.round(), "票 {s}");
        }
        assert!(intraday_quotes(&[], 1).is_err());
        assert!(intraday_quotes(&dates, 0).is_err());
        assert!(intraday_quotes(&dates, MINUTES + 1).is_err());
    }

    #[test]
    fn shared_market_distinguishes_calendars_with_the_same_end_and_length() {
        let dates = trading_days(3);
        let earlier = vec![dates[0].clone(), dates[2].clone()];
        let later = &dates[1..];
        let first = Market::shared(&earlier).unwrap();
        let second = Market::shared(later).unwrap();
        assert_eq!(first.dates, earlier);
        assert_eq!(second.dates, later);
        assert_eq!(second.last(0).close, history(0, later).unwrap().last().unwrap().close);
    }

    #[test]
    fn about_380_concepts_and_sane_universe() {
        assert_eq!(concepts().len(), 380);
        let stocks = universe();
        assert_eq!(stocks[0].symbol, "605990.XSHG");
        assert!(stocks.iter().all(|s| !s.concepts.is_empty()));
    }

    #[test]
    fn bars_are_continuous_and_within_limits() {
        let dates = trading_days(120);
        let market = Market::run(&dates, 120).unwrap();
        for (s, bars) in market.bars.iter().enumerate().take(300) {
            for w in bars.windows(2) {
                assert_eq!(w[1].prev_close, w[0].close, "票 {s}");
                let (lu, ld) = limit_prices(&universe()[s], w[1].prev_close);
                let b = &w[1];
                assert!(
                    b.low <= b.open && b.open <= b.high && b.low <= b.close && b.close <= b.high,
                    "{b:?}"
                );
                assert!(b.high <= lu + 1e-9 && b.low >= ld - 1e-9, "{b:?} {lu} {ld}");
                assert_eq!(b.status == Status::LimitUp, b.close >= lu - 1e-9, "{b:?} {lu}");
            }
        }
        assert_eq!(
            history(42, &dates).unwrap().last().unwrap().close,
            market.last(42).close
        );
    }

    #[test]
    fn minutes_match_the_day_bar() {
        let dates = trading_days(80);
        let market = Market::run(&dates, 1).unwrap();
        for s in [0, 7, 42, 999] {
            let bar = market.last(s);
            let m = minutes(s, &dates).unwrap();
            assert_eq!(m.len(), MINUTES);
            assert_eq!(m[0][0], bar.open);
            assert_eq!(m[MINUTES - 1][3], bar.close);
            let high = m.iter().map(|x| x[1]).fold(f64::MIN, f64::max);
            let low = m.iter().map(|x| x[2]).fold(f64::MAX, f64::min);
            assert!(
                (high - bar.high).abs() < 1e-9 && (low - bar.low).abs() < 1e-9,
                "{s} {high} {low} {bar:?}"
            );
        }
    }
}
