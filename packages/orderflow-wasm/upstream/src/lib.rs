// SPDX-License-Identifier: AGPL-3.0-only
//! Zero-dependency Rust orderflow bar builder, footprint aggregator, and GPU
//! instance packer for KATANAview.
//!
//! Uses integer tick indices (`i64`) for all price comparisons and cell keys,
//! resets stateful bars at UTC day boundaries (`86_400_000 ms`), and exposes a
//! zero-JSON linear-memory WASM ABI when compiled for `wasm32`.

use std::collections::BTreeMap;

pub mod instances;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// Milliseconds per UTC day (bar reset boundary matching `trade-bars.ts`).
pub const DAY_MS: i64 = 86_400_000;

/// Supported sequential bar aggregation rules.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum BarRule {
    Time { ms: i64 },
    Tick { trades: u32 },
    Volume { volume: f64 },
    Delta { delta: f64 },
    Range { ticks: i64 },
    Renko { ticks: i64 },
    Reversal { probe: i64, value: i64 },
    Trades { merge: bool },
}

/// Single trade tick fed into the orderflow engine.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TradeEvent {
    pub time_ms: f64,
    pub price: f64,
    pub qty: f64,
    /// `+1` aggressive buy, `-1` aggressive sell, `0` unknown.
    pub side: i8,
}

/// Aggregated footprint statistics at one integer price tick.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PriceCell {
    pub tick_idx: i64,
    pub buy_vol: f64,
    pub sell_vol: f64,
    pub total_vol: f64,
    pub trades: u32,
}

/// Completed or in-progress orderflow bar with sorted footprint cells.
#[derive(Clone, Debug, PartialEq)]
pub struct OrderflowBar {
    pub open_time_ms: i64,
    pub close_time_ms: i64,
    pub open_tick: i64,
    pub high_tick: i64,
    pub low_tick: i64,
    pub close_tick: i64,
    pub volume: f64,
    pub buy_vol: f64,
    pub sell_vol: f64,
    pub delta: f64,
    pub min_delta: f64,
    pub max_delta: f64,
    pub trades: u32,
    pub poc_tick: Option<i64>,
    pub va_low_tick: Option<i64>,
    pub va_high_tick: Option<i64>,
    pub cells: Vec<PriceCell>,
}

struct ActiveBar {
    day: i64,
    bucket: i64,
    open_time_ms: i64,
    close_time_ms: i64,
    open_tick: i64,
    high_tick: i64,
    low_tick: i64,
    close_tick: i64,
    volume: f64,
    buy_vol: f64,
    sell_vol: f64,
    delta: f64,
    min_delta: f64,
    max_delta: f64,
    trades: u32,
    last_side: i8,
    renko_dir: i8,
    probe_dir: i8,
    probe_extreme: i64,
    cells: BTreeMap<i64, PriceCell>,
}

impl ActiveBar {
    fn new(open_time_ms: i64, tick: i64, day: i64, bucket: i64) -> Self {
        Self {
            day,
            bucket,
            open_time_ms,
            close_time_ms: open_time_ms,
            open_tick: tick,
            high_tick: tick,
            low_tick: tick,
            close_tick: tick,
            volume: 0.0,
            buy_vol: 0.0,
            sell_vol: 0.0,
            delta: 0.0,
            min_delta: 0.0,
            max_delta: 0.0,
            trades: 0,
            last_side: 0,
            renko_dir: 0,
            probe_dir: 0,
            probe_extreme: tick,
            cells: BTreeMap::new(),
        }
    }

    fn apply_trade(&mut self, t_ms: i64, tick: i64, qty: f64, side: i8) {
        self.close_time_ms = t_ms;
        self.close_tick = tick;
        if tick > self.high_tick {
            self.high_tick = tick;
        }
        if tick < self.low_tick {
            self.low_tick = tick;
        }
        self.volume += qty;
        if side > 0 {
            self.buy_vol += qty;
            self.delta += qty;
        } else if side < 0 {
            self.sell_vol += qty;
            self.delta -= qty;
        }
        if self.trades == 0 {
            self.min_delta = self.delta;
            self.max_delta = self.delta;
        } else {
            if self.delta < self.min_delta {
                self.min_delta = self.delta;
            }
            if self.delta > self.max_delta {
                self.max_delta = self.delta;
            }
        }
        self.trades = self.trades.saturating_add(1);
        self.last_side = side;

        let cell = self.cells.entry(tick).or_insert_with(|| PriceCell {
            tick_idx: tick,
            ..PriceCell::default()
        });
        cell.total_vol += qty;
        if side > 0 {
            cell.buy_vol += qty;
        } else if side < 0 {
            cell.sell_vol += qty;
        }
        cell.trades = cell.trades.saturating_add(1);
    }

    fn snapshot(&self, va_ratio: f64) -> OrderflowBar {
        let cells: Vec<PriceCell> = self.cells.values().copied().collect();
        let (poc_tick, va) = compute_poc_and_value_area(&cells, va_ratio);
        OrderflowBar {
            open_time_ms: self.open_time_ms,
            close_time_ms: self.close_time_ms,
            open_tick: self.open_tick,
            high_tick: self.high_tick,
            low_tick: self.low_tick,
            close_tick: self.close_tick,
            volume: self.volume,
            buy_vol: self.buy_vol,
            sell_vol: self.sell_vol,
            delta: self.delta,
            min_delta: self.min_delta,
            max_delta: self.max_delta,
            trades: self.trades,
            poc_tick,
            va_low_tick: va.map(|(lo, _)| lo),
            va_high_tick: va.map(|(_, hi)| hi),
            cells,
        }
    }
}

/// Computes Point of Control (tie -> lower price) and Value Area expanding from POC.
pub fn compute_poc_and_value_area(cells: &[PriceCell], va_ratio: f64) -> (Option<i64>, Option<(i64, i64)>) {
    if cells.is_empty() {
        return (None, None);
    }
    let total_vol: f64 = cells.iter().map(|c| c.total_vol).sum();
    if !(total_vol > 0.0) {
        return (None, None);
    }
    let mut best_idx = 0usize;
    for (idx, cell) in cells.iter().enumerate().skip(1) {
        if cell.total_vol > cells[best_idx].total_vol {
            best_idx = idx;
        }
    }
    let poc_tick = cells[best_idx].tick_idx;
    let target = total_vol * va_ratio.clamp(0.0, 1.0);
    let mut lo = best_idx;
    let mut hi = best_idx;
    let mut acc = cells[best_idx].total_vol;
    while acc < target && (lo > 0 || hi + 1 < cells.len()) {
        let up_v = if hi + 1 < cells.len() { cells[hi + 1].total_vol } else { -1.0 };
        let dn_v = if lo > 0 { cells[lo - 1].total_vol } else { -1.0 };
        if up_v >= dn_v && hi + 1 < cells.len() {
            hi += 1;
            acc += cells[hi].total_vol;
        } else if lo > 0 {
            lo -= 1;
            acc += cells[lo].total_vol;
        } else {
            break;
        }
    }
    (Some(poc_tick), Some((cells[lo].tick_idx, cells[hi].tick_idx)))
}

/// Detects diagonal Ask/Bid (`+1`) and Bid/Ask (`-1`) imbalances on sorted footprint cells.
pub fn detect_imbalances(
    cells: &[PriceCell],
    ratio: f64,
    min_vol: f64,
    ignore_zero: bool,
) -> Vec<(i64, i8)> {
    let mut out = Vec::new();
    if cells.len() < 2 || !(ratio > 0.0) {
        return out;
    }
    for pair in cells.windows(2) {
        let low_cell = pair[0];
        let high_cell = pair[1];
        if high_cell.tick_idx != low_cell.tick_idx + 1 {
            continue;
        }
        let ask = high_cell.buy_vol;
        let bid = low_cell.sell_vol;
        if ask >= min_vol && ((bid > 0.0 && ask >= bid * ratio) || (!ignore_zero && bid == 0.0 && ask > 0.0)) {
            out.push((high_cell.tick_idx, 1));
        } else if bid >= min_vol && ((ask > 0.0 && bid >= ask * ratio) || (!ignore_zero && ask == 0.0 && bid > 0.0)) {
            out.push((low_cell.tick_idx, -1));
        }
    }
    out
}

/// Stateful orderflow bar aggregator maintaining completed + live bars.
pub struct OrderflowEngine {
    rule: BarRule,
    tick_size: f64,
    va_ratio: f64,
    last_time_ms: i64,
    completed: Vec<OrderflowBar>,
    active: Option<ActiveBar>,
    materialized: Vec<OrderflowBar>,
}

impl OrderflowEngine {
    /// Creates a new engine; returns `None` when `tick_size` is not finite & positive.
    pub fn new(rule: BarRule, tick_size: f64, va_ratio: f64) -> Option<Self> {
        if !tick_size.is_finite() || tick_size <= 0.0 {
            return None;
        }
        Some(Self {
            rule,
            tick_size,
            va_ratio: if va_ratio.is_finite() { va_ratio.clamp(0.0, 1.0) } else { 0.7 },
            last_time_ms: i64::MIN,
            completed: Vec::new(),
            active: None,
            materialized: Vec::new(),
        })
    }

    pub fn tick_size(&self) -> f64 {
        self.tick_size
    }

    pub fn bars(&self) -> &[OrderflowBar] {
        &self.materialized
    }

    fn close_active(&mut self) {
        if let Some(bar) = self.active.take() {
            self.completed.push(bar.snapshot(self.va_ratio));
        }
    }

    fn refresh_materialized(&mut self) {
        self.materialized.clear();
        self.materialized.extend(self.completed.iter().cloned());
        if let Some(ref cur) = self.active {
            self.materialized.push(cur.snapshot(self.va_ratio));
        }
    }

    /// Processes an ascending batch of trades and returns the first modified bar index.
    pub fn push_batch(&mut self, trades: &[TradeEvent]) -> usize {
        let start_changed = self.completed.len();
        let mut touched = false;

        for tr in trades {
            if !tr.time_ms.is_finite() || !tr.price.is_finite() || !tr.qty.is_finite() || tr.qty <= 0.0 {
                continue;
            }
            let t_ms = tr.time_ms as i64;
            if t_ms < self.last_time_ms {
                continue;
            }
            self.last_time_ms = t_ms;
            touched = true;

            let tick = (tr.price / self.tick_size).round() as i64;
            let day = t_ms.div_euclid(DAY_MS);

            if let Some(ref cur) = self.active
                && cur.day != day
            {
                self.close_active();
            }

            match self.rule {
                BarRule::Time { ms } => {
                    let step_ms = ms.max(1);
                    let bucket = t_ms.div_euclid(step_ms);
                    if let Some(ref cur) = self.active
                        && cur.bucket != bucket
                    {
                        self.close_active();
                    }
                    let cur = self
                        .active
                        .get_or_insert_with(|| ActiveBar::new(bucket * step_ms, tick, day, bucket));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                }
                BarRule::Tick { trades: limit } => {
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    if cur.trades >= limit.max(1) {
                        self.close_active();
                    }
                }
                BarRule::Volume { volume } => {
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    if cur.volume >= volume {
                        self.close_active();
                    }
                }
                BarRule::Delta { delta } => {
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    if cur.delta.abs() >= delta {
                        self.close_active();
                    }
                }
                BarRule::Range { ticks } => {
                    let span = ticks.max(1);
                    let exceeds = self.active.as_ref().is_some_and(|cur| {
                        cur.high_tick.max(tick) - cur.low_tick.min(tick) > span
                    });
                    if exceeds {
                        self.close_active();
                    }
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    if cur.high_tick - cur.low_tick >= span {
                        self.close_active();
                    }
                }
                BarRule::Renko { ticks } => {
                    let brick = ticks.max(1);
                    let cur = self.active.get_or_insert_with(|| {
                        let base = tick.div_euclid(brick) * brick;
                        ActiveBar::new(t_ms, base, day, 0)
                    });
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    let diff = tick - cur.open_tick;
                    let threshold = if cur.renko_dir == 0 {
                        brick
                    } else if (diff > 0 && cur.renko_dir > 0) || (diff < 0 && cur.renko_dir < 0) {
                        brick
                    } else {
                        brick * 2
                    };
                    if diff.abs() >= threshold {
                        let dir = if diff > 0 { 1 } else { -1 };
                        cur.close_tick = cur.open_tick + dir * brick;
                        self.close_active();
                        let mut next = ActiveBar::new(t_ms, cur_close_or(self.completed.last(), tick), day, 0);
                        next.renko_dir = dir;
                        self.active = Some(next);
                    }
                }
                BarRule::Reversal { probe, value } => {
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                    if cur.probe_dir == 0 {
                        if tick - cur.open_tick >= probe.max(1) {
                            cur.probe_dir = 1;
                            cur.probe_extreme = tick;
                        } else if cur.open_tick - tick >= probe.max(1) {
                            cur.probe_dir = -1;
                            cur.probe_extreme = tick;
                        }
                    } else if cur.probe_dir > 0 {
                        if tick > cur.probe_extreme {
                            cur.probe_extreme = tick;
                        } else if cur.probe_extreme - tick >= value.max(1) {
                            self.close_active();
                        }
                    } else if tick < cur.probe_extreme {
                        cur.probe_extreme = tick;
                    } else if tick - cur.probe_extreme >= value.max(1) {
                        self.close_active();
                    }
                }
                BarRule::Trades { merge } => {
                    let split = self.active.as_ref().is_some_and(|cur| {
                        !merge || cur.close_time_ms != t_ms || tr.side == 0 || cur.last_side != tr.side
                    });
                    if split {
                        self.close_active();
                    }
                    let cur = self.active.get_or_insert_with(|| ActiveBar::new(t_ms, tick, day, 0));
                    cur.apply_trade(t_ms, tick, tr.qty, tr.side);
                }
            }
        }

        if touched {
            self.refresh_materialized();
            start_changed
        } else {
            self.materialized.len()
        }
    }
}

fn cur_close_or(last: Option<&OrderflowBar>, fallback: i64) -> i64 {
    last.map_or(fallback, |b| b.close_tick)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instances::{FootprintPalette, INSTANCE_FLOATS, PackConfig, pack_footprint_instances};

    fn sample_trades() -> Vec<TradeEvent> {
        vec![
            TradeEvent { time_ms: 86_400_000.0, price: 100.0, qty: 2.0, side: 1 },
            TradeEvent { time_ms: 86_400_100.0, price: 100.5, qty: 5.0, side: 1 },
            TradeEvent { time_ms: 86_400_200.0, price: 100.5, qty: 3.0, side: -1 },
            TradeEvent { time_ms: 86_400_500.0, price: 101.0, qty: 4.0, side: 1 },
            TradeEvent { time_ms: 86_401_100.0, price: 101.5, qty: 6.0, side: -1 },
            TradeEvent { time_ms: 86_401_200.0, price: 100.0, qty: 4.0, side: -1 },
            TradeEvent { time_ms: 172_800_000.0, price: 102.0, qty: 3.0, side: 1 },
        ]
    }

    #[test]
    fn time_bars_split_buckets_and_utc_day() {
        let mut engine = OrderflowEngine::new(BarRule::Time { ms: 1000 }, 0.5, 0.7).expect("valid");
        engine.push_batch(&sample_trades());
        assert_eq!(engine.bars().len(), 3);
        assert_eq!(engine.bars()[0].volume, 14.0);
        assert_eq!(engine.bars()[0].poc_tick, Some(201));
        assert_eq!(engine.bars()[1].delta, -10.0);
        assert_eq!(engine.bars()[2].open_time_ms, 172_800_000);
    }

    #[test]
    fn tick_volume_delta_and_range_bars_match_oracle() {
        let trades = sample_trades();
        let mut tick_eng = OrderflowEngine::new(BarRule::Tick { trades: 3 }, 0.5, 0.7).expect("valid");
        tick_eng.push_batch(&trades);
        assert_eq!(tick_eng.bars().len(), 3);
        assert_eq!(tick_eng.bars()[0].trades, 3);

        let mut vol_eng = OrderflowEngine::new(BarRule::Volume { volume: 10.0 }, 0.5, 0.7).expect("valid");
        vol_eng.push_batch(&trades);
        assert_eq!(vol_eng.bars().len(), 3);

        let mut range_eng = OrderflowEngine::new(BarRule::Range { ticks: 2 }, 0.5, 0.7).expect("valid");
        range_eng.push_batch(&trades);
        assert_eq!(range_eng.bars().len(), 3);
    }

    #[test]
    fn instance_packer_emits_16_float_aligned_buffer() {
        let mut engine = OrderflowEngine::new(BarRule::Time { ms: 1000 }, 0.5, 0.7).expect("valid");
        engine.push_batch(&sample_trades());
        let mut buf = Vec::new();
        let cfg = PackConfig {
            tick_size: 0.5,
            group_ticks: 1,
            base_price: 100.0,
            imbalance_ratio: 1.5,
            min_imbalance_vol: 1.0,
            palette: FootprintPalette::default(),
        };
        let len = pack_footprint_instances(engine.bars(), 0, engine.bars().len(), &cfg, &mut buf);
        assert!(len > 0);
        assert_eq!(len % INSTANCE_FLOATS, 0);
    }
}
