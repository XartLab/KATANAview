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
    let remaining = trade.quantity / trade.initial_quantity;
    if trade.is_long { remaining } else { -remaining }
}

impl Broker {
    // 下一笔市价尚未出现。只复制撮合需要的当前状态，历史成交和权益曲线留在正式回测里。
    fn projection(&self) -> Self {
        Self {
            open_trades: self.open_trades.clone(),
            orders: self.orders.clone(),
            net_profit: self.net_profit,
            risk: self.risk.clone(),
            halt: self.halt,
            day: self.day,
            tick: self.tick,
            batch_start: self.batch_start,
            next_sequence: self.next_sequence,
            mark: self.mark,
            ruin: self.ruin.clone(),
            ..Self::new(self.settings.clone())
        }
    }

    fn exits(&self, trade: &OpenTrade) -> Vec<Exit> {
        self.orders.iter().filter(|o| o.kind == OrderKind::Exit && o.covers(trade))
            .map(|o| Exit {
                id: o.id.clone(),
                units: o.exit_quantity(trade).min(trade.quantity) / trade.initial_quantity,
                stop: o.stop,
                limit: o.limit,
                profit: o.profit_ticks,
                loss: o.loss_ticks,
            }).collect()
    }

    pub fn target(&self, bar: &Kline, bar_index: usize, mintick: f64, first: usize) -> Target {
        let context = BarContext { bar: bar.clone(), bar_index, mintick, point: (4, bar.close) };
        let mut market;
        let book = if self.orders.iter().any(Order::is_market) {
            market = self.projection();
            market.fill_market_orders(bar.close, &context);
            &market
        } else { self };
        let lots = book.open_trades.iter().map(|trade| Lot {
            key: trade.entry_key.0,
            id: trade.entry_id.clone(),
            comment: trade.entry_comment.clone(),
            fresh: trade.entry_sequence >= first,
            units: units(trade),
            exits: book.exits(trade),
        }).collect();
        let target_units = book.open_trades.iter().map(units).sum::<f64>();
        let mut pending = Vec::new();
        for order in book.orders.iter().filter(|o| o.kind.is_entry_like()) {
            let mut hit = book.projection();
            let price = order.limit.or(order.stop).unwrap_or(bar.close);
            hit.orders.retain(|o| o.sequence != order.sequence);
            hit.mark = price;
            hit.execute_entry(order.clone(), price, order.limit.is_none(), &context);
            // 另一方向的突破先成交后，本来受 pyramiding 限制的同向挂单可以反手。
            // 保留这张挂单，并用同一个撮合器试算旧仓已平时它能开的份额。
            if order.kind == OrderKind::Entry && !hit.open_trades.is_empty()
                && hit.open_trades.iter().all(|t| t.is_long == order.is_long && t.entry_key != order.entry_key)
                && book.orders.iter().any(|o| o.kind.is_entry_like() && o.is_long != order.is_long)
            {
                hit.open_trades.clear();
                hit.execute_entry(order.clone(), price, order.limit.is_none(), &context);
            }
            let target = hit.open_trades.iter().map(units).sum::<f64>();
            let lot = hit.open_trades.iter().find(|t| t.entry_key == order.entry_key);
            if lot.is_none() && (target - target_units).abs() < EPSILON {
                continue;
            }
            pending.push(Entry {
                key: order.entry_key.0,
                id: order.id.clone(),
                comment: order.comment.clone(),
                fresh: order.sequence >= first,
                long: order.is_long,
                stop: order.stop,
                limit: order.limit,
                cancel: match &order.oca { Some((name, OcaKind::Cancel)) => Some(name.clone()), _ => None },
                target,
                exits: lot.map_or_else(Vec::new, |t| hit.exits(t)),
            });
        }
        Target { position: self.position_size(), target: target_units, lots, pending }
    }
}

impl Order {
    pub(super) fn exit_quantity(&self, trade: &OpenTrade) -> f64 {
        self.quantity
            .or_else(|| self.quantity_percent.map(|p| trade.initial_quantity * p / 100.0))
            .unwrap_or(trade.quantity)
    }
}
