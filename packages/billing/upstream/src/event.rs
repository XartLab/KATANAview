use serde::{Deserialize, Serialize};

use crate::{Budget, Catalog, Period, Price, Usage};

/// 拒绝原因；预算超限写清是第几个预算、已用多少、差多少。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum Denial {
    UnknownModel,
    Unpriced,
    BudgetExceeded {
        budget: usize,
        principal: String,
        period: Period,
        limit: i64,
        settled: i64,
        in_flight: i64,
        requested: i64,
        short_by: i64,
    },
}

/// 事件账本的格式版本；账本第一条是 Ledger { version }，replay 认不得的版本报 UnsupportedVersion。
pub const FORMAT_VERSION: u64 = 1;

/// 每个状态变化一条；字段里带着算好的数，重放不重新计价。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Ledger { version: u64 },
    CatalogLoaded { catalog: Catalog },
    BudgetsSet { budgets: Vec<Budget>, tz_offset_min: i32 },
    Begun {
        key: String,
        principal: String,
        model: String,
        catalog_revision: u64,
        price: Option<Price>,
        input_bound: i64,
        max_output: i64,
        reserved: i64,
        at: i64,
    },
    Settled { key: String, usage: Usage, cost: i64, at: i64 },
    /// 没有价的调用：记用量，不记费用。
    SettledUnpriced { key: String, usage: Usage, at: i64 },
    Released { key: String, at: i64 },
    Reconciled { key: String, at: i64 },
    /// 宿主明确知道这次调用结束了、却拿不到最终用量：按占用记成 unknown。
    Abandoned { key: String, at: i64 },
    Overrun { key: String, reserved: i64, cost: i64, at: i64 },
    Rejected { key: String, principal: String, model: String, reason: Denial, at: i64 },
}
