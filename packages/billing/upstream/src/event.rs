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

/// 每个状态变化一条；字段里带着算好的数，重放不重新计价。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    CatalogLoaded { catalog: Catalog },
    BudgetsSet { budgets: Vec<Budget>, tz_offset_min: i32 },
    Begun {
        key: String,
        principal: String,
        model: String,
        catalog_revision: u64,
        price: Price,
        input_bound: i64,
        max_output: i64,
        reserved: i64,
        at: i64,
    },
    Settled { key: String, usage: Usage, cost: i64, at: i64 },
    Released { key: String, at: i64 },
    Reconciled { key: String, at: i64 },
    Overrun { key: String, reserved: i64, cost: i64, at: i64 },
    Rejected { key: String, principal: String, model: String, reason: Denial, at: i64 },
}
