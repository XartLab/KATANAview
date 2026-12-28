// SPDX-License-Identifier: AGPL-3.0-only
//! Integer-tick L2 incremental orderbook with O(log N) updates and top-N queries.

use std::collections::BTreeMap;

/// Single incremental depth update (`side = +1` bid, `-1` ask; `qty <= 0` deletes level).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DepthDiff {
    pub side: i8,
    pub price: f64,
    pub qty: f64,
}

/// Best bid/ask readout in integer tick coordinates.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TopOfBookTicks {
    pub best_bid_tick: Option<i64>,
    pub best_bid_qty: f64,
    pub best_ask_tick: Option<i64>,
    pub best_ask_qty: f64,
}

/// Incremental L2 orderbook indexed by exact integer tick.
pub struct OrderBook {
    tick_size: f64,
    bids: BTreeMap<i64, f64>,
    asks: BTreeMap<i64, f64>,
}

impl OrderBook {
    pub fn new(tick_size: f64) -> Option<Self> {
        if !tick_size.is_finite() || tick_size <= 0.0 {
            return None;
        }
        Some(Self {
            tick_size,
            bids: BTreeMap::new(),
            asks: BTreeMap::new(),
        })
    }

    pub fn clear(&mut self) {
        self.bids.clear();
        self.asks.clear();
    }

    pub fn price_to_tick(&self, price: f64) -> Option<i64> {
        price.is_finite().then(|| (price / self.tick_size).round() as i64)
    }

    pub fn apply_diffs(&mut self, diffs: &[DepthDiff]) {
        for diff in diffs {
            let Some(tick) = self.price_to_tick(diff.price) else {
                continue;
            };
            let side_map = if diff.side > 0 {
                &mut self.bids
            } else if diff.side < 0 {
                &mut self.asks
            } else {
                continue;
            };
            if !diff.qty.is_finite() || diff.qty <= 0.0 {
                side_map.remove(&tick);
            } else {
                side_map.insert(tick, diff.qty);
            }
        }
    }

    pub fn top(&self) -> TopOfBookTicks {
        let best_bid = self.bids.iter().next_back();
        let best_ask = self.asks.iter().next();
        TopOfBookTicks {
            best_bid_tick: best_bid.map(|(&t, _)| t),
            best_bid_qty: best_bid.map_or(0.0, |(_, &q)| q),
            best_ask_tick: best_ask.map(|(&t, _)| t),
            best_ask_qty: best_ask.map_or(0.0, |(_, &q)| q),
        }
    }

    pub fn qty_at(&self, tick: i64) -> f64 {
        self.bids.get(&tick).copied().unwrap_or(0.0) + self.asks.get(&tick).copied().unwrap_or(0.0)
    }

    pub fn bid_count(&self) -> usize {
        self.bids.len()
    }

    pub fn ask_count(&self) -> usize {
        self.asks.len()
    }
}
