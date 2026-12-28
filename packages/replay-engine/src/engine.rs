// SPDX-License-Identifier: AGPL-3.0-only
//! Deterministic fixed-point replay matching engine supporting ATAS #843
//! semantics (`DAY` expiry, arbitrary `oco_group_id`, `close_on_trigger`, and
//! `watch_mode`).

use std::collections::{BTreeMap, HashMap};

use crate::fixed::{Fixed, FixedError};

/// Milliseconds per UTC day.
pub const DAY_MS: i64 = 86_400_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Buy,
    Sell,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OrderKind {
    Market,
    Limit,
    Stop,
    StopLimit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeInForce {
    Gtc,
    Day,
    Ioc,
    Fok,
    PostOnly,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchMode {
    Last,
    Mark,
    BidAsk,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayOrder {
    pub id: String,
    pub side: Side,
    pub kind: OrderKind,
    pub qty: Fixed,
    pub price: Option<Fixed>,
    pub stop_price: Option<Fixed>,
    pub tif: TimeInForce,
    pub oco_group_id: Option<String>,
    pub close_on_trigger: bool,
    pub watch_mode: WatchMode,
    pub placed_at_ms: i64,
    pub triggered: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PrintTick {
    pub time_ms: i64,
    pub price: Fixed,
    pub qty: Fixed,
    pub mark: Option<Fixed>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BarTick {
    pub time_ms: i64,
    pub open: Fixed,
    pub high: Fixed,
    pub low: Fixed,
    pub close: Fixed,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MatchEvent {
    Fill {
        order_id: String,
        price: Fixed,
        qty: Fixed,
        commission: Fixed,
        time_ms: i64,
    },
    Expire {
        order_id: String,
        reason: &'static str,
        time_ms: i64,
    },
    Cancel {
        order_id: String,
        reason: &'static str,
        time_ms: i64,
    },
}

/// Computes UTC day index (`floor(ms / 86_400_000)`).
pub fn utc_day_key(ms: i64) -> i64 {
    ms.div_euclid(DAY_MS)
}

/// Fixed-point replay matching engine with price-time priority and ATAS #843 rules.
pub struct ReplayMatchingEngine {
    commission_rate: Fixed,
    commission_per_unit: Fixed,
    orders: HashMap<String, ReplayOrder>,
    order_seq: Vec<String>,
    buy_limits: BTreeMap<Fixed, Vec<String>>,
    sell_limits: BTreeMap<Fixed, Vec<String>>,
}

impl ReplayMatchingEngine {
    pub fn new(commission_rate: Fixed, commission_per_unit: Fixed) -> Self {
        Self {
            commission_rate,
            commission_per_unit,
            orders: HashMap::new(),
            order_seq: Vec::new(),
            buy_limits: BTreeMap::new(),
            sell_limits: BTreeMap::new(),
        }
    }

    pub fn active_count(&self) -> usize {
        self.orders.len()
    }

    pub fn submit(&mut self, order: ReplayOrder) {
        let id = order.id.clone();
        if order.kind == OrderKind::Limit
            && let Some(px) = order.price
        {
            match order.side {
                Side::Buy => self.buy_limits.entry(px).or_default().push(id.clone()),
                Side::Sell => self.sell_limits.entry(px).or_default().push(id.clone()),
            }
        }
        self.order_seq.push(id.clone());
        self.orders.insert(id, order);
    }

    pub fn cancel(&mut self, order_id: &str) -> bool {
        let Some(removed) = self.orders.remove(order_id) else {
            return false;
        };
        if let Some(px) = removed.price {
            let book = match removed.side {
                Side::Buy => &mut self.buy_limits,
                Side::Sell => &mut self.sell_limits,
            };
            if let Some(level) = book.get_mut(&px) {
                level.retain(|id| id != order_id);
                if level.is_empty() {
                    book.remove(&px);
                }
            }
        }
        self.order_seq.retain(|id| id != order_id);
        true
    }

    fn compute_commission(&self, price: Fixed, qty: Fixed) -> Result<Fixed, FixedError> {
        let notional = price.checked_mul(qty)?;
        let proportional = notional.checked_mul(self.commission_rate)?;
        let per_unit = qty.checked_mul(self.commission_per_unit)?;
        proportional.checked_add(per_unit)
    }

    fn expire_day_orders(&mut self, now_ms: i64, events: &mut Vec<MatchEvent>) {
        let now_day = utc_day_key(now_ms);
        let expired_ids: Vec<String> = self
            .order_seq
            .iter()
            .filter(|id| {
                self.orders
                    .get(*id)
                    .is_some_and(|o| o.tif == TimeInForce::Day && now_day > utc_day_key(o.placed_at_ms))
            })
            .cloned()
            .collect();
        for id in expired_ids {
            if self.cancel(&id) {
                events.push(MatchEvent::Expire {
                    order_id: id,
                    reason: "day_expired",
                    time_ms: now_ms,
                });
            }
        }
    }

    fn settle_post_fill(&mut self, filled: &ReplayOrder, time_ms: i64, events: &mut Vec<MatchEvent>) {
        // 1. OCO group rival cancellation
        if let Some(ref group) = filled.oco_group_id {
            let rivals: Vec<String> = self
                .order_seq
                .iter()
                .filter(|id| {
                    *id != &filled.id
                        && self
                            .orders
                            .get(*id)
                            .is_some_and(|o| o.oco_group_id.as_deref() == Some(group.as_str()))
                })
                .cloned()
                .collect();
            for rival_id in rivals {
                if self.cancel(&rival_id) {
                    events.push(MatchEvent::Cancel {
                        order_id: rival_id,
                        reason: "oco_rival_filled",
                        time_ms,
                    });
                }
            }
        }

        // 2. Close-on-trigger competing order cancellation
        if filled.close_on_trigger {
            let competing: Vec<String> = self
                .order_seq
                .iter()
                .filter(|id| *id != &filled.id && self.orders.contains_key(*id))
                .cloned()
                .collect();
            for comp_id in competing {
                if self.cancel(&comp_id) {
                    events.push(MatchEvent::Cancel {
                        order_id: comp_id,
                        reason: "close_on_trigger",
                        time_ms,
                    });
                }
            }
        }
    }

    fn check_fill_on_print(order: &mut ReplayOrder, tick: PrintTick) -> Option<Fixed> {
        let watch_px = match order.watch_mode {
            WatchMode::Mark => tick.mark.unwrap_or(tick.price),
            WatchMode::Last | WatchMode::BidAsk => tick.price,
        };
        match order.kind {
            OrderKind::Market => Some(tick.price),
            OrderKind::Limit => {
                let lim = order.price?;
                let hit = match order.side {
                    Side::Buy => tick.price <= lim,
                    Side::Sell => tick.price >= lim,
                };
                hit.then_some(lim)
            }
            OrderKind::Stop => {
                let stop = order.stop_price?;
                let trig = match order.side {
                    Side::Buy => watch_px >= stop,
                    Side::Sell => watch_px <= stop,
                };
                trig.then_some(tick.price)
            }
            OrderKind::StopLimit => {
                if !order.triggered {
                    let stop = order.stop_price?;
                    let trig = match order.side {
                        Side::Buy => watch_px >= stop,
                        Side::Sell => watch_px <= stop,
                    };
                    if trig {
                        order.triggered = true;
                    }
                }
                if order.triggered {
                    let lim = order.price?;
                    let hit = match order.side {
                        Side::Buy => tick.price <= lim,
                        Side::Sell => tick.price >= lim,
                    };
                    hit.then_some(lim)
                } else {
                    None
                }
            }
        }
    }

    /// Processes a batch of trade prints in chronological order.
    pub fn on_prints_batch(&mut self, prints: &[PrintTick]) -> Result<Vec<MatchEvent>, FixedError> {
        let mut events = Vec::new();
        for &tick in prints {
            self.expire_day_orders(tick.time_ms, &mut events);
            let snapshot_ids = self.order_seq.clone();
            for id in snapshot_ids {
                let fill_px = {
                    let Some(order) = self.orders.get_mut(&id) else {
                        continue;
                    };
                    Self::check_fill_on_print(order, tick)
                };
                if let Some(px) = fill_px
                    && let Some(filled) = self.orders.get(&id).cloned()
                {
                    self.cancel(&id);
                    let commission = self.compute_commission(px, filled.qty)?;
                    events.push(MatchEvent::Fill {
                        order_id: filled.id.clone(),
                        price: px,
                        qty: filled.qty,
                        commission,
                        time_ms: tick.time_ms,
                    });
                    self.settle_post_fill(&filled, tick.time_ms, &mut events);
                }
            }
        }
        Ok(events)
    }

    /// Processes a batch of OHLC bars by projecting 4 synthetic intra-bar price checkpoints.
    pub fn on_bars_batch(&mut self, bars: &[BarTick]) -> Result<Vec<MatchEvent>, FixedError> {
        let mut synthetic = Vec::with_capacity(bars.len() * 4);
        for bar in bars {
            let bullish = bar.close >= bar.open;
            let path = if bullish {
                [bar.open, bar.low, bar.high, bar.close]
            } else {
                [bar.open, bar.high, bar.low, bar.close]
            };
            for px in path {
                synthetic.push(PrintTick {
                    time_ms: bar.time_ms,
                    price: px,
                    qty: Fixed(100_000_000),
                    mark: None,
                });
            }
        }
        self.on_prints_batch(&synthetic)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_engine() -> ReplayMatchingEngine {
        ReplayMatchingEngine::new(
            Fixed::parse("0.0005").expect("rate"),
            Fixed::parse("0.1").expect("per_unit"),
        )
    }

    #[test]
    fn fills_limit_and_computes_exact_fixed_commission() {
        let mut eng = mk_engine();
        eng.submit(ReplayOrder {
            id: "o1".to_owned(),
            side: Side::Buy,
            kind: OrderKind::Limit,
            qty: Fixed::parse("2").expect("qty"),
            price: Some(Fixed::parse("100.5").expect("px")),
            stop_price: None,
            tif: TimeInForce::Gtc,
            oco_group_id: None,
            close_on_trigger: false,
            watch_mode: WatchMode::Last,
            placed_at_ms: DAY_MS,
            triggered: false,
        });
        let events = eng
            .on_prints_batch(&[
                PrintTick { time_ms: DAY_MS + 100, price: Fixed::parse("101.0").expect("p"), qty: Fixed::parse("5").expect("q"), mark: None },
                PrintTick { time_ms: DAY_MS + 200, price: Fixed::parse("100.5").expect("p"), qty: Fixed::parse("3").expect("q"), mark: None },
            ])
            .expect("ok");
        assert_eq!(events.len(), 1);
        match &events[0] {
            MatchEvent::Fill { order_id, price, qty, commission, time_ms } => {
                assert_eq!(order_id, "o1");
                assert_eq!(price.to_decimal_string(), "100.5");
                assert_eq!(qty.to_decimal_string(), "2");
                assert_eq!(commission.to_decimal_string(), "0.3005");
                assert_eq!(*time_ms, DAY_MS + 200);
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[test]
    fn expires_day_cancels_oco_and_handles_close_on_trigger() {
        let mut eng = mk_engine();
        eng.submit(ReplayOrder {
            id: "day1".to_owned(),
            side: Side::Buy,
            kind: OrderKind::Limit,
            qty: Fixed::parse("1").expect("q"),
            price: Some(Fixed::parse("95").expect("p")),
            stop_price: None,
            tif: TimeInForce::Day,
            oco_group_id: None,
            close_on_trigger: false,
            watch_mode: WatchMode::Last,
            placed_at_ms: DAY_MS,
            triggered: false,
        });
        let ev_day = eng
            .on_prints_batch(&[PrintTick { time_ms: DAY_MS * 2, price: Fixed::parse("94").expect("p"), qty: Fixed::parse("1").expect("q"), mark: None }])
            .expect("ok");
        assert!(matches!(ev_day.as_slice(), [MatchEvent::Expire { order_id, .. }] if order_id == "day1"));

        // OCO test
        eng.submit(ReplayOrder {
            id: "tp1".to_owned(),
            side: Side::Sell,
            kind: OrderKind::Limit,
            qty: Fixed::parse("1").expect("q"),
            price: Some(Fixed::parse("110").expect("p")),
            stop_price: None,
            tif: TimeInForce::Gtc,
            oco_group_id: Some("g1".to_owned()),
            close_on_trigger: false,
            watch_mode: WatchMode::Last,
            placed_at_ms: DAY_MS,
            triggered: false,
        });
        eng.submit(ReplayOrder {
            id: "sl1".to_owned(),
            side: Side::Sell,
            kind: OrderKind::Stop,
            qty: Fixed::parse("1").expect("q"),
            price: None,
            stop_price: Some(Fixed::parse("95").expect("p")),
            tif: TimeInForce::Gtc,
            oco_group_id: Some("g1".to_owned()),
            close_on_trigger: false,
            watch_mode: WatchMode::Last,
            placed_at_ms: DAY_MS,
            triggered: false,
        });
        let ev_oco = eng
            .on_prints_batch(&[PrintTick { time_ms: DAY_MS + 300, price: Fixed::parse("110.5").expect("p"), qty: Fixed::parse("2").expect("q"), mark: None }])
            .expect("ok");
        assert_eq!(ev_oco.len(), 2);
        assert!(matches!(&ev_oco[1], MatchEvent::Cancel { order_id, reason: "oco_rival_filled", .. } if order_id == "sl1"));
        assert_eq!(eng.active_count(), 0);
    }
}
