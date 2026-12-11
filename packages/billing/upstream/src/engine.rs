use std::collections::BTreeMap;

use serde::Serialize;

use crate::budget::Period;
use crate::{Budget, Catalog, Denial, Error, Event, FORMAT_VERSION, Price, Usage};

const ALL: &str = "*";
const MAX_TZ_MIN: i32 = 24 * 60;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CallState {
    InFlight,
    Settled { usage: Usage, cost: i64, at: i64 },
    /// 没有价：用量记下，费用不是 0 元而是没算。
    SettledUnpriced { usage: Usage, at: i64 },
    Released { at: i64 },
    /// 超时没结算，按占用额记成已花费。
    Unknown { at: i64 },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Call {
    pub key: String,
    pub principal: String,
    pub model: String,
    pub catalog_revision: u64,
    pub price: Option<Price>,
    pub input_bound: i64,
    pub max_output: i64,
    pub reserved: i64,
    pub started_at: i64,
    pub state: CallState,
}

impl Call {
    /// 计入已结算的费用。
    pub fn charged(&self) -> i64 {
        match self.state {
            CallState::Settled { cost, .. } => cost,
            CallState::Unknown { .. } => self.reserved,
            CallState::SettledUnpriced { .. } | CallState::InFlight | CallState::Released { .. } => 0,
        }
    }

    /// 还回预算的占用额；在途的还没还。
    pub fn released(&self) -> i64 {
        match self.state {
            CallState::Settled { cost, .. } => (self.reserved - cost).max(0),
            CallState::Released { .. } | CallState::SettledUnpriced { .. } => self.reserved,
            CallState::InFlight | CallState::Unknown { .. } => 0,
        }
    }

    pub fn is_in_flight(&self) -> bool {
        matches!(self.state, CallState::InFlight)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Admission {
    Granted(Call),
    Denied(Denial),
}

/// 操作的结果加上要交给宿主存的事件。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Outcome<T> {
    pub value: T,
    pub events: Vec<Event>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BudgetStatus {
    pub index: usize,
    pub principal: String,
    pub period: Period,
    pub limit: i64,
    pub settled: i64,
    pub in_flight: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Totals {
    pub settled: i64,
    pub in_flight: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Rejection {
    pub principal: String,
    pub model: String,
    pub at: i64,
}

type Windows = BTreeMap<(String, Period, i64), Totals>;

/// 金额累加到 i64::MAX 就不再涨（远超任何预算），不会 panic。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Engine {
    pub(crate) catalog: Catalog,
    pub(crate) budgets: Vec<Budget>,
    pub(crate) tz_offset_min: i32,
    pub(crate) calls: BTreeMap<String, Call>,
    pub(crate) rejections: Vec<Rejection>,
    totals: Windows,
}

impl Engine {
    pub fn new() -> Self {
        Self::default()
    }

    /// 账本第一条必须是 Ledger { version }，版本不是 FORMAT_VERSION 报 UnsupportedVersion；空账本得到空引擎。
    pub fn replay(events: &[Event]) -> Result<Engine, Error> {
        let mut engine = Engine::new();
        match events.split_first() {
            None => {}
            Some((Event::Ledger { version }, rest)) if *version == FORMAT_VERSION => {
                rest.iter().try_for_each(|event| engine.apply(event))?;
            }
            Some((Event::Ledger { version }, _)) => return Err(Error::UnsupportedVersion(*version)),
            Some(_) => return Err(Error::Replay("ledger header missing")),
        }
        Ok(engine)
    }

    pub fn call(&self, key: &str) -> Option<&Call> {
        self.calls.get(key)
    }

    pub fn calls(&self) -> impl Iterator<Item = &Call> {
        self.calls.values()
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    /// 所有在途调用的占用合计。
    pub fn in_flight_total(&self) -> i64 {
        self.totals
            .iter()
            .filter(|((scope, period, _), _)| scope == ALL && *period == Period::Day)
            .fold(0i64, |sum, (_, totals)| sum.saturating_add(totals.in_flight))
    }

    /// 每个预算在 now 所在窗口里的已结算和在途。
    pub fn budget_status(&self, now: i64) -> Vec<BudgetStatus> {
        self.budgets
            .iter()
            .enumerate()
            .map(|(index, budget)| {
                let totals = self.window_totals(&budget.principal, budget.period, now);
                BudgetStatus {
                    index,
                    principal: budget.principal.clone(),
                    period: budget.period,
                    limit: budget.limit,
                    settled: totals.settled,
                    in_flight: totals.in_flight,
                }
            })
            .collect()
    }

    pub fn load_catalog(&mut self, catalog: Catalog) -> Result<Outcome<()>, Error> {
        catalog.validate()?;
        let events = if catalog == self.catalog { vec![] } else { vec![Event::CatalogLoaded { catalog }] };
        self.commit((), events)
    }

    /// 时区偏移（分钟，东正西负）决定日和月怎么切。
    pub fn set_budgets(&mut self, budgets: Vec<Budget>, tz_offset_min: i32) -> Result<Outcome<()>, Error> {
        if tz_offset_min.abs() > MAX_TZ_MIN {
            return Err(Error::Invalid("tz_offset_min"));
        }
        if budgets.iter().any(|b| b.principal.is_empty() || b.limit < 0) {
            return Err(Error::Invalid("budget"));
        }
        let unchanged = budgets == self.budgets && tz_offset_min == self.tz_offset_min;
        let events = if unchanged { vec![] } else { vec![Event::BudgetsSet { budgets, tz_offset_min }] };
        self.commit((), events)
    }

    pub fn begin(&mut self, key: &str, principal: &str, model: &str, input_bound: i64, max_output: i64, now: i64) -> Result<Outcome<Admission>, Error> {
        if key.is_empty() || principal.is_empty() || principal == ALL || model.is_empty() {
            return Err(Error::Invalid("key, principal or model"));
        }
        if input_bound < 0 || max_output < 0 {
            return Err(Error::Negative);
        }
        if let Some(call) = self.calls.get(key) {
            return Ok(Outcome { value: Admission::Granted(call.clone()), events: vec![] });
        }
        let event = self.plan_begin(key, principal, model, input_bound, max_output, now)?;
        let denial = match &event {
            Event::Rejected { reason, .. } => Some(reason.clone()),
            _ => None,
        };
        self.apply(&event)?;
        let value = match denial {
            Some(reason) => Admission::Denied(reason),
            None => Admission::Granted(self.calls[key].clone()),
        };
        Ok(Outcome { value, events: vec![event] })
    }

    /// 已经结算、释放或记成 unknown 的调用，再结算只交回原记录（晚到的用量不改账）。
    pub fn settle(&mut self, key: &str, usage: &Usage, now: i64) -> Result<Outcome<Call>, Error> {
        let call = self.calls.get(key).ok_or_else(|| Error::UnknownCall(key.into()))?;
        if !call.is_in_flight() {
            return Ok(Outcome { value: call.clone(), events: vec![] });
        }
        let Some(price) = call.price else {
            return self.commit_call(key, vec![Event::SettledUnpriced { key: key.into(), usage: *usage, at: now }]);
        };
        let cost = price.cost(usage)?;
        let mut events = vec![Event::Settled { key: key.into(), usage: *usage, cost, at: now }];
        if cost > call.reserved {
            events.push(Event::Overrun { key: key.into(), reserved: call.reserved, cost, at: now });
        }
        self.commit_call(key, events)
    }

    pub fn release(&mut self, key: &str, now: i64) -> Result<Outcome<Call>, Error> {
        let call = self.calls.get(key).ok_or_else(|| Error::UnknownCall(key.into()))?;
        let events = if call.is_in_flight() { vec![Event::Released { key: key.into(), at: now }] } else { vec![] };
        self.commit_call(key, events)
    }

    /// 宿主知道这次调用已经结束却拿不到最终用量：立刻按占用额记成已花费、标 unknown，不等 reconcile。
    pub fn abandon(&mut self, key: &str, now: i64) -> Result<Outcome<Call>, Error> {
        let call = self.calls.get(key).ok_or_else(|| Error::UnknownCall(key.into()))?;
        let events = if call.is_in_flight() { vec![Event::Abandoned { key: key.into(), at: now }] } else { vec![] };
        self.commit_call(key, events)
    }

    /// 开始超过 ttl_ms 还在途的调用：按占用额记成已花费、标 unknown。
    pub fn reconcile(&mut self, now: i64, ttl_ms: i64) -> Result<Outcome<Vec<Call>>, Error> {
        if ttl_ms < 0 {
            return Err(Error::Negative);
        }
        let events: Vec<Event> = self
            .calls
            .values()
            .filter(|call| call.is_in_flight() && now.saturating_sub(call.started_at) > ttl_ms)
            .map(|call| Event::Reconciled { key: call.key.clone(), at: now })
            .collect();
        let calls = events
            .iter()
            .filter_map(|event| match event {
                Event::Reconciled { key, .. } => Some(key.clone()),
                _ => None,
            })
            .collect::<Vec<_>>();
        events.iter().try_for_each(|event| self.apply(event))?;
        Ok(Outcome { value: calls.iter().map(|key| self.calls[key].clone()).collect(), events })
    }

    pub fn apply(&mut self, event: &Event) -> Result<(), Error> {
        match event {
            Event::Ledger { .. } => return Err(Error::Replay("ledger header out of place")),
            Event::CatalogLoaded { catalog } => self.catalog = catalog.clone(),
            Event::BudgetsSet { budgets, tz_offset_min } => {
                self.budgets = budgets.clone();
                if *tz_offset_min != self.tz_offset_min {
                    self.tz_offset_min = *tz_offset_min;
                    self.rebuild_totals();
                }
            }
            Event::Begun { key, principal, model, catalog_revision, price, input_bound, max_output, reserved, at } => {
                if self.calls.contains_key(key) {
                    return Err(Error::Replay("call begun twice"));
                }
                let call = Call {
                    key: key.clone(),
                    principal: principal.clone(),
                    model: model.clone(),
                    catalog_revision: *catalog_revision,
                    price: *price,
                    input_bound: *input_bound,
                    max_output: *max_output,
                    reserved: *reserved,
                    started_at: *at,
                    state: CallState::InFlight,
                };
                adjust(&mut self.totals, self.tz_offset_min, &call, 0, *reserved);
                self.calls.insert(key.clone(), call);
            }
            Event::Settled { key, usage, cost, at } => {
                self.close(key, CallState::Settled { usage: *usage, cost: *cost, at: *at })?;
            }
            Event::SettledUnpriced { key, usage, at } => self.close(key, CallState::SettledUnpriced { usage: *usage, at: *at })?,
            Event::Released { key, at } => self.close(key, CallState::Released { at: *at })?,
            Event::Reconciled { key, at } | Event::Abandoned { key, at } => self.close(key, CallState::Unknown { at: *at })?,
            // overrun 由 Settled 的 cost 和占用推得出，这条只是交给宿主的记录。
            Event::Overrun { .. } => {}
            Event::Rejected { principal, model, at, .. } => {
                self.rejections.push(Rejection { principal: principal.clone(), model: model.clone(), at: *at });
            }
        }
        Ok(())
    }

    fn close(&mut self, key: &str, state: CallState) -> Result<(), Error> {
        let call = self.calls.get_mut(key).ok_or(Error::Replay("unknown call"))?;
        if !call.is_in_flight() {
            return Err(Error::Replay("call already closed"));
        }
        call.state = state;
        let (reserved, charged) = (call.reserved, call.charged());
        let call = call.clone();
        adjust(&mut self.totals, self.tz_offset_min, &call, charged, -reserved);
        Ok(())
    }

    fn commit<T>(&mut self, value: T, events: Vec<Event>) -> Result<Outcome<T>, Error> {
        events.iter().try_for_each(|event| self.apply(event))?;
        Ok(Outcome { value, events })
    }

    fn commit_call(&mut self, key: &str, events: Vec<Event>) -> Result<Outcome<Call>, Error> {
        events.iter().try_for_each(|event| self.apply(event))?;
        Ok(Outcome { value: self.calls[key].clone(), events })
    }

    fn plan_begin(&self, key: &str, principal: &str, model: &str, input_bound: i64, max_output: i64, now: i64) -> Result<Event, Error> {
        let reject = |reason| Event::Rejected { key: key.into(), principal: principal.into(), model: model.into(), reason, at: now };
        let governing: Vec<(usize, &Budget)> =
            self.budgets.iter().enumerate().filter(|(_, budget)| budget.principal == ALL || budget.principal == principal).collect();
        let entry = self.catalog.models.get(model);
        let begun = |price, max_output, reserved| Event::Begun {
            key: key.into(),
            principal: principal.into(),
            model: model.into(),
            catalog_revision: self.catalog.revision,
            price,
            input_bound,
            max_output,
            reserved,
            at: now,
        };
        let Some(price) = entry.and_then(|entry| entry.price()) else {
            if !governing.is_empty() {
                return Ok(reject(if entry.is_some() { Denial::Unpriced } else { Denial::UnknownModel }));
            }
            return Ok(begun(None, entry.map_or(max_output, |entry| max_output.min(entry.max_output)), 0));
        };
        let max_output = max_output.min(entry.map_or(max_output, |entry| entry.max_output));
        let reserved = price.upper_bound(input_bound, max_output)?;

        let worst = governing
            .into_iter()
            .filter_map(|(index, budget)| {
                let totals = self.window_totals(&budget.principal, budget.period, now);
                let needed = totals.settled.saturating_add(totals.in_flight).saturating_add(reserved);
                (needed > budget.limit).then(|| Denial::BudgetExceeded {
                    budget: index,
                    principal: budget.principal.clone(),
                    period: budget.period,
                    limit: budget.limit,
                    settled: totals.settled,
                    in_flight: totals.in_flight,
                    requested: reserved,
                    short_by: needed - budget.limit,
                })
            })
            .max_by_key(|denial| match denial {
                Denial::BudgetExceeded { short_by, budget, .. } => (*short_by, std::cmp::Reverse(*budget)),
                _ => (0, std::cmp::Reverse(0)),
            });
        if let Some(reason) = worst {
            return Ok(reject(reason));
        }
        Ok(begun(Some(price), max_output, reserved))
    }

    fn window_totals(&self, scope: &str, period: Period, at: i64) -> Totals {
        let window = period.window(at, self.tz_offset_min);
        self.totals.get(&(scope.to_owned(), period, window)).copied().unwrap_or_default()
    }

    fn rebuild_totals(&mut self) {
        let mut totals = Windows::new();
        for call in self.calls.values() {
            let in_flight = if call.is_in_flight() { call.reserved } else { 0 };
            adjust(&mut totals, self.tz_offset_min, call, call.charged(), in_flight);
        }
        self.totals = totals;
    }
}

fn adjust(totals: &mut Windows, tz_offset_min: i32, call: &Call, settled: i64, in_flight: i64) {
    for period in [Period::Day, Period::Month] {
        let window = period.window(call.started_at, tz_offset_min);
        for scope in [call.principal.as_str(), ALL] {
            let entry = totals.entry((scope.to_owned(), period, window)).or_default();
            entry.settled = entry.settled.saturating_add(settled);
            entry.in_flight = entry.in_flight.saturating_add(in_flight);
        }
    }
}
