// SPDX-License-Identifier: GPL-3.0-only
use super::*;
use serde::Serialize;

#[derive(Serialize)]
pub struct Target {
    position: f64,
    target: f64,
    lots: Vec<Lot>,
    pending: Vec<Entry>,
}

#[derive(Serialize)]
struct Lot {
    key: usize,
    id: String,
    comment: String,
    fresh: bool,
    units: f64,
    exits: Vec<Exit>,
}

#[derive(Serialize)]
struct Entry {
    key: usize,
    id: String,
    comment: String,
    fresh: bool,
    long: bool,
    stop: Option<f64>,
    limit: Option<f64>,
    cancel: Option<String>,
    target: f64,
    exits: Vec<Exit>,
}

#[derive(Serialize)]
struct Exit {
    id: String,
    units: f64,
    stop: Option<f64>,
    limit: Option<f64>,
    profit: Option<f64>,
    loss: Option<f64>,
}

fn units(trade: &OpenTrade) -> f64 {
    let remaining = if trade.initial_quantity > EPSILON {
        trade.quantity / trade.initial_quantity
    } else {
        1.0
    };
    if trade.is_long { remaining } else { -remaining }
}

impl Broker {
    fn projection(&self) -> Self {
        Self {
            open_trades: self.open_trades.clone(),
            lots: self.lots.clone(),
            orders: self.orders.clone(),
            realized: self.realized,
            point_value: self.point_value,
            quantity_step: self.quantity_step,
            grid: self.grid,
            risk: self.risk.clone(),
            halt: self.halt,
            day: self.day,
            mintick: self.mintick,
            next_sequence: self.next_sequence,
            mark: self.mark,
            bar_time: self.bar_time,
            ruin: self.ruin.clone(),
            ..Self::new(self.settings.clone())
        }
    }

    fn exits(&self, trade: &OpenTrade) -> Vec<Exit> {
        let Some(lot) = self.lots.iter().find(|l| l.number == trade.number) else {
            return Vec::new();
        };
        let denom = if trade.initial_quantity > EPSILON {
            trade.initial_quantity
        } else {
            trade.quantity.max(EPSILON)
        };
        self.orders
            .iter()
            .filter(|o| o.kind == OrderKind::Exit && o.covers(lot))
            .map(|o| Exit {
                id: o.id.clone(),
                units: self.exit_quantity(o, lot).min(trade.quantity) / denom,
                stop: o.stop,
                limit: o.limit,
                profit: o.profit_ticks,
                loss: o.loss_ticks,
            })
            .collect()
    }

    pub fn target(&self, bar: &Kline, bar_index: usize, mintick: f64, first: usize) -> Target {
        let context = BarContext {
            bar: bar.clone(),
            bar_index,
            mintick,
            point: (4, bar.close),
        };
        let mut market;
        let book = if self.orders.iter().any(Order::is_market) {
            market = self.projection();
            market.fill_market_orders(bar.close, false, &context);
            &market
        } else {
            self
        };
        let lots = book
            .open_trades
            .iter()
            .map(|trade| Lot {
                key: trade.number,
                id: trade.entry_id.clone(),
                comment: trade.entry_comment.clone(),
                fresh: trade.entry_sequence >= first,
                units: units(trade),
                exits: book.exits(trade),
            })
            .collect();
        let target_units = book.open_trades.iter().map(units).sum::<f64>();
        let mut pending = Vec::new();
        for order in book.orders.iter().filter(|o| o.kind.is_entry_like()) {
            let mut hit = book.projection();
            let price = order.limit.or(order.stop).unwrap_or(bar.close);
            hit.orders.retain(|o| o.sequence != order.sequence);
            hit.mark = price;
            hit.execute_entry(order.clone(), price, order.limit.is_none(), &context);
            if order.kind == OrderKind::Entry
                && !hit.open_trades.is_empty()
                && hit
                    .open_trades
                    .iter()
                    .all(|t| t.is_long == order.is_long && t.number != order.sequence)
                && book
                    .orders
                    .iter()
                    .any(|o| o.kind.is_entry_like() && o.is_long != order.is_long)
            {
                hit.open_trades.clear();
                hit.lots.clear();
                hit.execute_entry(order.clone(), price, order.limit.is_none(), &context);
            }
            let target = hit.open_trades.iter().map(units).sum::<f64>();
            let lot = hit.open_trades.iter().find(|t| t.number == order.sequence);
            if lot.is_none() && (target - target_units).abs() < EPSILON {
                continue;
            }
            pending.push(Entry {
                key: order.sequence,
                id: order.id.clone(),
                comment: order.comment.clone(),
                fresh: order.sequence >= first,
                long: order.is_long,
                stop: order.stop,
                limit: order.limit,
                cancel: match &order.oca {
                    Some((name, OcaKind::Cancel)) => Some(name.clone()),
                    _ => None,
                },
                target,
                exits: lot.map_or_else(Vec::new, |t| hit.exits(t)),
            });
        }
        Target {
            position: self.position_size(),
            target: target_units,
            lots,
            pending,
        }
    }
}
