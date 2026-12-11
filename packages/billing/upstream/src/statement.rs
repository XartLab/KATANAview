use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::budget::{day_label, local_day};
use crate::engine::{CallState, Engine};

/// 按调用开始时间过滤，左闭右开（毫秒）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Query {
    pub from: Option<i64>,
    pub to: Option<i64>,
}

impl Query {
    fn contains(&self, at: i64) -> bool {
        self.from.is_none_or(|from| at >= from) && self.to.is_none_or(|to| at < to)
    }
}

/// 一个 principal、一个模型、一个本地日的汇总。在途和已释放的调用不计入 calls。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Row {
    pub principal: String,
    pub model: String,
    pub day: String,
    pub calls: u64,
    pub unknown: u64,
    pub rejected: u64,
    /// 没有价的调用数（结算过的，和被停下、超时记成 unknown 的）；费用不计（不是 0 元）。
    pub unpriced: u64,
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub cache_write_1h: i64,
    pub cost: i64,
}

impl Engine {
    pub fn statement(&self, query: &Query) -> Vec<Row> {
        let mut rows: BTreeMap<(i64, &str, &str), Row> = BTreeMap::new();
        for call in self.calls.values().filter(|call| query.contains(call.started_at)) {
            let (usage, unknown, unpriced) = match &call.state {
                CallState::Settled { usage, .. } => (*usage, 0, 0),
                CallState::SettledUnpriced { usage, .. } => (*usage, 0, 1),
                CallState::Unknown { .. } => (Default::default(), 1, u64::from(call.price.is_none())),
                CallState::InFlight | CallState::Released { .. } => continue,
            };
            let day = local_day(call.started_at, self.tz_offset_min);
            let entry = rows.entry((day, &call.principal, &call.model)).or_default();
            entry.calls += 1;
            entry.unknown += unknown;
            entry.unpriced += unpriced;
            entry.input = entry.input.saturating_add(usage.input);
            entry.output = entry.output.saturating_add(usage.output);
            entry.cache_read = entry.cache_read.saturating_add(usage.cache_read);
            entry.cache_write = entry.cache_write.saturating_add(usage.cache_write);
            entry.cache_write_1h = entry.cache_write_1h.saturating_add(usage.cache_write_1h);
            entry.cost = entry.cost.saturating_add(call.charged());
        }
        for rejection in self.rejections.iter().filter(|r| query.contains(r.at)) {
            let day = local_day(rejection.at, self.tz_offset_min);
            rows.entry((day, &rejection.principal, &rejection.model)).or_default().rejected += 1;
        }
        rows.into_iter()
            .map(|((day, principal, model), row)| Row { principal: principal.into(), model: model.into(), day: day_label(day), ..row })
            .collect()
    }
}
