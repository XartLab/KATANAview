use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Budget, Catalog, Engine, Error, Event, FORMAT_VERSION, Query, Usage};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    LoadCatalog,
    SetBudgets,
    Replay,
    Begin,
    Settle,
    Release,
    Reconcile,
    Abandon,
    BudgetStatus,
    Statement,
}

#[derive(Deserialize)]
struct BudgetsIn {
    budgets: Vec<Budget>,
    tz_offset_min: i32,
}

#[derive(Deserialize)]
struct BeginIn {
    key: String,
    principal: String,
    model: String,
    input_bound: i64,
    max_output: i64,
    now: i64,
}

/// usage 是已归一化的五桶，raw_usage 是各家回包里的 usage 原样；二选一。
#[derive(Deserialize)]
struct SettleIn {
    key: String,
    usage: Option<Usage>,
    raw_usage: Option<Value>,
    now: i64,
}

#[derive(Deserialize)]
struct ReleaseIn {
    key: String,
    now: i64,
}

#[derive(Deserialize)]
struct NowIn {
    now: i64,
}

/// 失败的种类：invalid 是这次调用的参数不对，corrupt 是账本内容坏了，unsupported_version 是账本版本不认识。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Failure {
    pub kind: &'static str,
    pub message: String,
}

impl Failure {
    fn invalid(message: impl ToString) -> Self {
        Failure { kind: "invalid", message: message.to_string() }
    }
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        Failure { kind: error.kind(), message: error.to_string() }
    }
}

#[derive(Deserialize)]
struct ReconcileIn {
    now: i64,
    ttl: i64,
}

/// JSON 进 JSON 出的引擎外壳，wasm 出口和原生测试共用。
#[derive(Debug, Default)]
pub struct Host {
    engine: Engine,
}

impl Host {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn engine(&self) -> &Engine {
        &self.engine
    }

    pub fn call(&mut self, op: Op, input: &[u8]) -> Result<Vec<u8>, Failure> {
        let out = match op {
            Op::LoadCatalog => {
                let catalog: Catalog = parse(input)?;
                to_value(self.engine.load_catalog(catalog))?
            }
            Op::SetBudgets => {
                let req: BudgetsIn = parse(input)?;
                to_value(self.engine.set_budgets(req.budgets, req.tz_offset_min))?
            }
            Op::Replay => {
                let raw: Vec<Value> = serde_json::from_slice(input).map_err(|e| Failure { kind: "corrupt", message: e.to_string() })?;
                if let Some(version) = raw.first().filter(|first| first["type"] == "ledger").map(|first| first["version"].as_u64()) {
                    match version {
                        Some(version) if version != FORMAT_VERSION => return Err(Error::UnsupportedVersion(version).into()),
                        None => return Err(Error::Replay("ledger header has no version").into()),
                        _ => {}
                    }
                }
                let events = raw
                    .into_iter()
                    .enumerate()
                    .map(|(index, value)| serde_json::from_value::<Event>(value).map_err(|e| Failure { kind: "corrupt", message: format!("event {index}: {e}") }))
                    .collect::<Result<Vec<_>, _>>()?;
                self.engine = Engine::replay(&events)?;
                json!({ "calls": self.engine.calls().count(), "version": FORMAT_VERSION })
            }
            Op::Begin => {
                let req: BeginIn = parse(input)?;
                to_value(self.engine.begin(&req.key, &req.principal, &req.model, req.input_bound, req.max_output, req.now))?
            }
            Op::Settle => {
                let req: SettleIn = parse(input)?;
                let usage = match (req.usage, req.raw_usage) {
                    (Some(usage), None) => usage,
                    (None, Some(raw)) => Usage::from_value(&raw)?,
                    _ => return Err(Failure::invalid("settle needs exactly one of usage and raw_usage")),
                };
                to_value(self.engine.settle(&req.key, &usage, req.now))?
            }
            Op::Release => {
                let req: ReleaseIn = parse(input)?;
                to_value(self.engine.release(&req.key, req.now))?
            }
            Op::Reconcile => {
                let req: ReconcileIn = parse(input)?;
                to_value(self.engine.reconcile(req.now, req.ttl))?
            }
            Op::Abandon => {
                let req: ReleaseIn = parse(input)?;
                to_value(self.engine.abandon(&req.key, req.now))?
            }
            Op::BudgetStatus => {
                let req: NowIn = parse(input)?;
                json!({ "budgets": self.engine.budget_status(req.now), "in_flight_total": self.engine.in_flight_total() })
            }
            Op::Statement => {
                let query: Query = if input.is_empty() { Query::default() } else { parse(input)? };
                json!({ "rows": self.engine.statement(&query) })
            }
        };
        serde_json::to_vec(&out).map_err(Failure::invalid)
    }
}

fn parse<'a, T: Deserialize<'a>>(input: &'a [u8]) -> Result<T, Failure> {
    serde_json::from_slice(input).map_err(Failure::invalid)
}

fn to_value<T: serde::Serialize>(result: Result<T, Error>) -> Result<Value, Failure> {
    serde_json::to_value(result?).map_err(Failure::invalid)
}
