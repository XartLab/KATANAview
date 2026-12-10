use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Budget, Catalog, Engine, Event, Query, Usage};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    LoadCatalog,
    SetBudgets,
    Replay,
    Begin,
    Settle,
    Release,
    Reconcile,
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

    pub fn call(&mut self, op: Op, input: &[u8]) -> Result<Vec<u8>, String> {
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
                let events: Vec<Event> = parse(input)?;
                self.engine = Engine::replay(&events).map_err(|e| e.to_string())?;
                json!({ "calls": self.engine.calls().count() })
            }
            Op::Begin => {
                let req: BeginIn = parse(input)?;
                to_value(self.engine.begin(&req.key, &req.principal, &req.model, req.input_bound, req.max_output, req.now))?
            }
            Op::Settle => {
                let req: SettleIn = parse(input)?;
                let usage = match (req.usage, req.raw_usage) {
                    (Some(usage), None) => usage,
                    (None, Some(raw)) => Usage::from_value(&raw).map_err(|e| e.to_string())?,
                    _ => return Err("settle needs exactly one of usage and raw_usage".into()),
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
            Op::Statement => {
                let query: Query = if input.is_empty() { Query::default() } else { parse(input)? };
                json!({ "rows": self.engine.statement(&query) })
            }
        };
        serde_json::to_vec(&out).map_err(|e| e.to_string())
    }
}

fn parse<'a, T: Deserialize<'a>>(input: &'a [u8]) -> Result<T, String> {
    serde_json::from_slice(input).map_err(|e| e.to_string())
}

fn to_value<T: serde::Serialize>(result: Result<T, crate::Error>) -> Result<Value, String> {
    serde_json::to_value(result.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
