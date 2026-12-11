//! 由 OHLCV 估算的价位成交量场。
//!
//! K 线只有四个价和一个总量，没有逐笔，所以这里给出的是**估算**：界面上必须标明「由 OHLCV 估算」，不冒充逐笔的成交分布。
//! 也不推断主动方向（K 线里没有这个信息）。
//!
//! 做法（自己的，不来自任何参照的代码）：
//! - **格子按绝对价位划**：第 k 格是 `[k·step, (k+1)·step)`，与可见范围无关，所以平移视图、往前加载历史都不会让已算好的值变。
//! - **逐根分摊**：一根的成交量只分摊在 `[low, high]` 里，按分段常数的密度：实体那段密度 1，上下影线那段密度 `wick_weight`
//!   （0 到 1，默认 0.5：假设成交更多发生在开收之间，依据是假设，不是测量，所以做成参数）。按格子与密度的交叠长度精确积分，
//!   所以每根分摊前后总量相等（到浮点误差为止）。平盘（high = low）整根落在收盘价那一格。
//! - **滚动剖面**：最近 `window` 根的分摊逐格相加，按根的先后加（结果可复现）；每一根都从这 `window` 根重算，不做增减，免得误差累积。
//! - **POC 与价值区**：POC 是量最大的格（并列取价低的）；价值区从 POC 起，每次并入上下两侧相邻格里量大的那一格（并列取上面），
//!   直到不少于总量的 `value_area` 比例（默认 0.7，市场剖面的通行取法）。
//! - **上限**：一根跨过 [`MAX_BINS`] 格、或价位换成格子序号后超出 2^53 的，整根当空根（拒绝，不截断：截断会把量挪到它没成交过的价位）；
//!   窗口里的根跨过 [`MAX_PROFILE_BINS`] 格时，这一根的剖面是空的。坏价、量纲错的一根因此不会撑爆内存。

use std::collections::VecDeque;

/// 一根最多摊到几格。热力一列能画 256 档，这是它的 16 倍；剖面窗口 1000 根时最坏 1000 × 4096 × 8 字节 = 32 MB。
pub const MAX_BINS: i64 = 4096;
/// 滚动剖面最多跨几格：2^20 格的剖面是 8 MB。
pub const MAX_PROFILE_BINS: i64 = 1 << 20;
/// f64 能精确表示的最大整数：格子序号超过它就算不准。
const EXACT_INDEX: f64 = 9_007_199_254_740_992.0;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// 一根 K 线。time 是开盘时间（毫秒 epoch）。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bar {
    pub time: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

/// 一段连续格子上的量：第 `first` 格起，依次是 `masses`。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Slice {
    pub first: i64,
    pub masses: Vec<f64>,
}

impl Slice {
    pub fn total(&self) -> f64 {
        self.masses.iter().sum()
    }
    pub fn last(&self) -> i64 {
        self.first + self.masses.len() as i64 - 1
    }
    pub fn is_empty(&self) -> bool {
        self.masses.is_empty()
    }
}

/// 价位格子：第 k 格是 `[k·step, (k+1)·step)`。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    pub step: f64,
}

impl Grid {
    /// step 要是正的有限数，否则 None。
    pub fn new(step: f64) -> Option<Self> {
        (step.is_finite() && step > 0.0).then_some(Self { step })
    }
    pub fn bin(&self, price: f64) -> i64 {
        (price / self.step).floor() as i64
    }
    pub fn lower(&self, bin: i64) -> f64 {
        bin as f64 * self.step
    }
    pub fn upper(&self, bin: i64) -> f64 {
        (bin + 1) as f64 * self.step
    }
}

/// 一根的量按「实体密度 1、影线密度 wick_weight」分摊到格子上。量不是正的有限数、价不是有限数时是空的。
pub fn spread(bar: &Bar, grid: &Grid, wick_weight: f64) -> Slice {
    let prices = [bar.open, bar.high, bar.low, bar.close];
    if !(bar.volume.is_finite() && bar.volume > 0.0) || prices.iter().any(|price| !price.is_finite()) {
        return Slice::default();
    }
    let wick = if wick_weight.is_finite() { wick_weight.clamp(0.0, 1.0) } else { 0.5 };
    // 数据不自洽（开收落在高低之外）时以高低为准。
    let (low, high) = (bar.low.min(bar.high), bar.low.max(bar.high));
    if (low / grid.step).abs() >= EXACT_INDEX || (high / grid.step).abs() >= EXACT_INDEX {
        return Slice::default();
    }
    if high <= low {
        return Slice { first: grid.bin(bar.close.clamp(low, high)), masses: vec![bar.volume] };
    }
    let body_low = bar.open.min(bar.close).clamp(low, high);
    let body_high = bar.open.max(bar.close).clamp(low, high);
    // 三段：[low, body_low) 影线、[body_low, body_high] 实体、(body_high, high] 影线。
    let mut segments = [(low, body_low, wick), (body_low, body_high, 1.0), (body_high, high, wick)];
    let mut weight: f64 = segments.iter().map(|(from, to, density)| (to - from) * density).sum();
    if weight <= 0.0 {
        // 十字星又不给影线权重：退回整段均匀。
        segments = [(low, high, 1.0), (high, high, 0.0), (high, high, 0.0)];
        weight = high - low;
    }
    let first = grid.bin(low);
    let mut last = grid.bin(high);
    if last > first && grid.lower(last) >= high {
        last -= 1; // high 正好落在格子下沿：那一格的交叠长度是 0，不占位。
    }
    if last - first >= MAX_BINS {
        return Slice::default();
    }
    let masses = (first..=last)
        .map(|bin| {
            let (from, to) = (grid.lower(bin), grid.upper(bin));
            let covered: f64 = segments
                .iter()
                .map(|(start, end, density)| (end.min(to) - start.max(from)).max(0.0) * density)
                .sum();
            bar.volume * covered / weight
        })
        .collect();
    Slice { first, masses }
}

/// 一根时刻的滚动剖面：格子上的量，加 POC 与价值区（都是格子序号；没有量时是 None）。
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Profile {
    pub slice: Slice,
    pub poc: Option<i64>,
    pub value_area: Option<(i64, i64)>,
}

/// POC：量最大的格，并列取价低的。
pub fn poc(slice: &Slice) -> Option<i64> {
    let mut best: Option<(usize, f64)> = None;
    for (index, &mass) in slice.masses.iter().enumerate() {
        if mass > 0.0 && best.is_none_or(|(_, top)| mass > top) {
            best = Some((index, mass));
        }
    }
    best.map(|(index, _)| slice.first + index as i64)
}

/// 价值区：从 POC 起每次并入上下相邻格里量大的一格（并列取上面），直到不少于总量的 `fraction`。
pub fn value_area(slice: &Slice, fraction: f64) -> Option<(i64, i64)> {
    let center = poc(slice)?;
    let total = slice.total();
    let target = total * fraction.clamp(0.0, 1.0);
    let at = |bin: i64| slice.masses[(bin - slice.first) as usize];
    let (mut low, mut high) = (center, center);
    let mut covered = at(center);
    while covered < target && (low > slice.first || high < slice.last()) {
        let below = (low > slice.first).then(|| at(low - 1));
        let above = (high < slice.last()).then(|| at(high + 1));
        match (below, above) {
            (Some(down), Some(up)) if down > up => {
                low -= 1;
                covered += down;
            }
            (_, Some(up)) => {
                high += 1;
                covered += up;
            }
            (Some(down), None) => {
                low -= 1;
                covered += down;
            }
            (None, None) => break,
        }
    }
    Some((low, high))
}

/// 最近 `window` 根的滚动剖面。逐根推进，每根交回当时的剖面。
pub struct Field {
    grid: Grid,
    wick_weight: f64,
    window: usize,
    value_area: f64,
    recent: VecDeque<Slice>,
}

impl Field {
    pub fn new(grid: Grid, wick_weight: f64, window: usize, value_area: f64) -> Self {
        let window = window.max(1);
        Self { grid, wick_weight, window, value_area, recent: VecDeque::with_capacity(window) }
    }

    pub fn push(&mut self, bar: &Bar) -> Profile {
        if self.recent.len() == self.window {
            self.recent.pop_front();
        }
        self.recent.push_back(spread(bar, &self.grid, self.wick_weight));
        self.profile()
    }

    /// 实时那根还在变：换掉最后一根再算。还没有根时等于 push。
    pub fn replace(&mut self, bar: &Bar) -> Profile {
        if self.recent.pop_back().is_none() {
            return self.push(bar);
        }
        self.recent.push_back(spread(bar, &self.grid, self.wick_weight));
        self.profile()
    }

    /// 最后一根自己的分摊。
    pub fn last(&self) -> Option<&Slice> {
        self.recent.back()
    }

    fn profile(&self) -> Profile {
        let filled = self.recent.iter().filter(|slice| !slice.is_empty());
        let (Some(first), Some(last)) =
            (filled.clone().map(|slice| slice.first).min(), filled.clone().map(Slice::last).max())
        else {
            return Profile::default();
        };
        if last - first >= MAX_PROFILE_BINS {
            return Profile::default();
        }
        let mut masses = vec![0.0; (last - first + 1) as usize];
        for slice in filled {
            for (offset, mass) in slice.masses.iter().enumerate() {
                masses[(slice.first - first) as usize + offset] += mass;
            }
        }
        let slice = Slice { first, masses };
        Profile { poc: poc(&slice), value_area: value_area(&slice, self.value_area), slice }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 固定种子的线性同余，测试里造随机 K 线不用外部 crate。
    struct Lcg(u64);
    impl Lcg {
        fn next(&mut self) -> f64 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    fn bars(count: usize, seed: u64) -> Vec<Bar> {
        let mut random = Lcg(seed);
        let mut close = 100.0;
        (0..count)
            .map(|index| {
                let open = close;
                close = open * (1.0 + (random.next() - 0.5) * 0.04);
                let high = open.max(close) * (1.0 + random.next() * 0.01);
                let low = open.min(close) * (1.0 - random.next() * 0.01);
                let volume = if index % 17 == 0 { 0.0 } else { (random.next() * 1e6).round() };
                Bar { time: index as f64 * 60_000.0, open, high, low, close, volume }
            })
            .collect()
    }

    fn close_enough(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-9 * a.abs().max(b.abs()).max(1.0)
    }

    #[test]
    fn spreading_conserves_each_bars_volume() {
        for (step, wick) in [(0.01, 0.5), (0.37, 0.0), (5.0, 1.0), (0.001, 0.25)] {
            let grid = Grid::new(step).unwrap_or(Grid { step: 1.0 });
            for bar in bars(400, 7) {
                let slice = spread(&bar, &grid, wick);
                if bar.volume > 0.0 && grid.bin(bar.high) - grid.bin(bar.low) < MAX_BINS {
                    assert!(close_enough(slice.total(), bar.volume), "step {step} wick {wick}: {} ≠ {}", slice.total(), bar.volume);
                } else if bar.volume > 0.0 {
                    assert!(slice.is_empty() || slice.masses.len() as i64 == MAX_BINS, "超上限的整根不收");
                } else {
                    assert!(slice.is_empty(), "零量不该有分摊");
                }
            }
        }
    }

    #[test]
    fn mass_stays_between_low_and_high_and_is_never_negative() {
        let grid = Grid { step: 0.05 };
        for bar in bars(400, 11) {
            let slice = spread(&bar, &grid, 0.5);
            if slice.is_empty() {
                continue;
            }
            assert!(slice.masses.iter().all(|mass| *mass >= 0.0));
            assert!(slice.first >= grid.bin(bar.low) && slice.last() <= grid.bin(bar.high));
            // 两端的格子都要真的碰到 [low, high]。
            assert!(grid.upper(slice.first) > bar.low && grid.lower(slice.last()) <= bar.high);
        }
    }

    #[test]
    fn flat_bar_lands_in_one_bin() {
        let bar = Bar { time: 0.0, open: 5.0, high: 5.0, low: 5.0, close: 5.0, volume: 42.0 };
        let slice = spread(&bar, &Grid { step: 0.1 }, 0.5);
        assert_eq!(slice.masses, vec![42.0]);
        assert_eq!(slice.first, Grid { step: 0.1 }.bin(5.0));
    }

    #[test]
    fn body_is_denser_than_wicks() {
        // 实体 [10, 11]，影线 [9, 10) 与 (11, 12]；格宽 1：中间那格应是两边的两倍（wick_weight = 0.5）。
        let bar = Bar { time: 0.0, open: 10.0, high: 12.0, low: 9.0, close: 11.0, volume: 400.0 };
        let slice = spread(&bar, &Grid { step: 1.0 }, 0.5);
        assert_eq!(slice.first, 9);
        assert_eq!(slice.masses, vec![100.0, 200.0, 100.0]);
    }

    #[test]
    fn prepending_history_does_not_change_profiles_already_computed() {
        let all = bars(600, 3);
        let (window, cut) = (50, 120);
        let grid = Grid { step: 0.1 };
        let mut full = Field::new(grid, 0.5, window, 0.7);
        let mut late = Field::new(grid, 0.5, window, 0.7);
        let full_profiles: Vec<Profile> = all.iter().map(|bar| full.push(bar)).collect();
        let late_profiles: Vec<Profile> = all[cut..].iter().map(|bar| late.push(bar)).collect();
        // 窗口完全落在两份数据里的那些根，剖面逐位相同。
        for index in cut + window - 1..all.len() {
            assert_eq!(full_profiles[index], late_profiles[index - cut], "第 {index} 根");
        }
    }

    #[test]
    fn value_area_contains_poc_and_enough_volume() {
        let grid = Grid { step: 0.2 };
        let mut field = Field::new(grid, 0.5, 80, 0.7);
        for bar in bars(500, 5) {
            let profile = field.push(&bar);
            let (Some(center), Some((low, high))) = (profile.poc, profile.value_area) else { continue };
            assert!(low <= center && center <= high);
            let slice = &profile.slice;
            let inside: f64 = (low..=high).map(|bin| slice.masses[(bin - slice.first) as usize]).sum();
            assert!(inside >= 0.7 * slice.total() - 1e-9 * slice.total());
            let biggest = slice.masses.iter().copied().fold(0.0, f64::max);
            assert_eq!(slice.masses[(center - slice.first) as usize], biggest);
        }
    }

    #[test]
    fn replacing_the_live_bar_equals_pushing_its_final_state() {
        let all = bars(300, 9);
        let grid = Grid { step: 0.1 };
        let mut streamed = Field::new(grid, 0.5, 40, 0.7);
        let mut direct = Field::new(grid, 0.5, 40, 0.7);
        for bar in &all {
            let early = Bar { high: bar.open.max(bar.close), low: bar.open.min(bar.close), volume: bar.volume * 0.3, ..*bar };
            streamed.push(&early);
            let a = streamed.replace(bar);
            let b = direct.push(bar);
            assert_eq!(a, b);
            assert_eq!(streamed.last(), direct.last());
        }
    }

    #[test]
    fn bad_input_gives_nothing_instead_of_panicking() {
        let grid = Grid { step: 0.5 };
        for bar in [
            Bar { time: 0.0, open: f64::NAN, high: 1.0, low: 0.0, close: 1.0, volume: 10.0 },
            Bar { time: 0.0, open: 1.0, high: 1.0, low: 0.0, close: 1.0, volume: f64::INFINITY },
            Bar { time: 0.0, open: 1.0, high: 1.0, low: 0.0, close: 1.0, volume: -5.0 },
        ] {
            assert!(spread(&bar, &grid, 0.5).is_empty());
        }
        // 开收在高低之外：按高低夹住，总量照样守恒。
        let odd = Bar { time: 0.0, open: 3.0, high: 2.0, low: 1.0, close: 0.5, volume: 9.0 };
        assert!(close_enough(spread(&odd, &grid, 0.5).total(), 9.0));
        assert!(Grid::new(0.0).is_none() && Grid::new(f64::NAN).is_none());
    }

    #[test]
    fn a_bar_wider_than_max_bins_is_rejected_whole() {
        let grid = Grid { step: 1.0 };
        let fits = Bar { time: 0.0, open: 10.0, high: 10.0 + MAX_BINS as f64 - 0.5, low: 10.0, close: 11.0, volume: 7.0 };
        let slice = spread(&fits, &grid, 0.5);
        assert_eq!(slice.masses.len() as i64, MAX_BINS);
        assert!(close_enough(slice.total(), 7.0));
        let wide = Bar { high: fits.high + 1.0, ..fits };
        assert!(spread(&wide, &grid, 0.5).is_empty());
        for high in [1e7, 1e9, 1e12, 1e300, f64::MAX] {
            assert!(spread(&Bar { high, ..fits }, &Grid { step: 0.5 }, 0.5).is_empty(), "high {high}");
        }
        let far = Bar { open: 1e300, high: 1e300, low: 1e300, close: 1e300, ..fits };
        assert!(spread(&far, &Grid { step: 0.5 }, 0.5).is_empty());
    }

    #[test]
    fn a_rejected_bar_keeps_the_window_aligned() {
        let grid = Grid { step: 0.5 };
        let all = bars(60, 13);
        let mut streamed = Field::new(grid, 0.5, 10, 0.7);
        let mut direct = Field::new(grid, 0.5, 10, 0.7);
        for (index, bar) in all.iter().enumerate() {
            let wild = Bar { high: 1e9, ..*bar };
            if index % 7 == 3 {
                streamed.push(&wild);
                direct.push(&Bar { volume: 0.0, ..*bar });
                continue;
            }
            streamed.push(&wild);
            assert_eq!(streamed.replace(bar), direct.push(bar), "第 {index} 根");
        }
    }

    #[test]
    fn a_window_spread_too_far_has_no_profile() {
        let grid = Grid { step: 0.5 };
        let mut field = Field::new(grid, 0.5, 2, 0.7);
        let near = Bar { time: 0.0, open: 100.0, high: 101.0, low: 99.0, close: 100.5, volume: 10.0 };
        let far = Bar { open: 1e7, high: 1e7, low: 1e7, close: 1e7, ..near };
        assert!(field.push(&near).poc.is_some());
        let profile = field.push(&far);
        assert_eq!(profile, Profile::default());
        assert_eq!(field.last().map(Slice::total), Some(10.0));
        field.push(&near);
        assert!(field.push(&near).poc.is_some());
    }
}
