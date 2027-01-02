// SPDX-License-Identifier: AGPL-3.0-only
//! 统一撮合适配器：直接复用 `packages/pine-wasm` 的 `pine::strategy::broker::Broker` 单一源码，
//! 编成网页（WASM）与本机（原生 Rust）两套目标，保证零撮合分叉（见 #3987）。

use crate::ir::NO_STR;
pub use katana_pine_wasm::pine::strategy::broker::{
    Broker, OcaKind, Order, OrderKind, RiskLimit,
};
use katana_pine_wasm::pine::strategy::Trade;
use serde::{Deserialize, Serialize};

/// 历史名称别名，指向统一撮合器 `Broker`。
pub type CompactBroker = Broker;

/// 从驻留表取字符串切片。
#[inline]
pub fn resolve_str(id: u16, strings: &[String]) -> &str {
    if id == NO_STR {
        ""
    } else {
        strings.get(id as usize).map(String::as_str).unwrap_or("")
    }
}

/// 构造默认字段齐全的上游 `Order`，交由统一 `Broker::place` 处理。
pub fn new_order(kind: OrderKind, id: String, is_long: bool) -> Order {
    Order {
        kind,
        id,
        is_long,
        quantity: None,
        quantity_percent: None,
        reversal: 0.0,
        waiting: 0.0,
        limit: None,
        stop: None,
        from_entry: None,
        profit_ticks: None,
        loss_ticks: None,
        sequence: 0,
        called: 0,
        comment: String::new(),
        comment_profit: None,
        comment_loss: None,
        oca: None,
        placed: None,
        covered_side: None,
        overridden: Vec::new(),
        immediately: false,
    }
}

/// 对外暴露的已平仓交易记录（与上游 `strategy::Trade` 字段逐一对应）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TradeRecord {
    pub id: usize,
    pub entry_id: String,
    pub exit_id: String,
    pub entry_comment: String,
    pub exit_comment: String,
    pub is_long: bool,
    pub quantity: f64,
    pub entry_bar: usize,
    pub entry_time: i64,
    pub entry_price: f64,
    pub exit_bar: usize,
    pub exit_time: i64,
    pub exit_price: f64,
    pub commission: f64,
    pub profit: f64,
    pub max_runup: f64,
    pub max_drawdown: f64,
}

impl From<&Trade> for TradeRecord {
    fn from(t: &Trade) -> Self {
        Self {
            id: t.id,
            entry_id: t.entry_id.clone(),
            exit_id: t.exit_id.clone(),
            entry_comment: t.entry_comment.clone(),
            exit_comment: t.exit_comment.clone(),
            is_long: t.is_long,
            quantity: t.quantity,
            entry_bar: t.entry_bar,
            entry_time: t.entry_time,
            entry_price: t.entry_price,
            exit_bar: t.exit_bar,
            exit_time: t.exit_time,
            exit_price: t.exit_price,
            commission: t.commission,
            profit: t.profit,
            max_runup: t.max_runup,
            max_drawdown: t.max_drawdown,
        }
    }
}
