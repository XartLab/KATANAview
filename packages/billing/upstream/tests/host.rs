use katana_billing::{Host, Op};
use serde_json::{json, Value};

fn run(host: &mut Host, op: Op, input: Value) -> Value {
    serde_json::from_slice(&host.call(op, input.to_string().as_bytes()).unwrap()).unwrap()
}

#[test]
fn json_round_trip_begin_settle_statement_replay() {
    let mut host = Host::new();
    let mut events = vec![json!({ "type": "ledger", "version": 1 })];
    let mut keep = |out: &Value| events.extend(out["events"].as_array().unwrap().clone());

    keep(&run(&mut host, Op::LoadCatalog, json!({
        "revision": 1,
        "models": { "claude-x": { "input": 3000000, "output": 15000000, "cache_read": 300000, "cache_write": 3750000, "max_output": 64000 } },
    })));
    keep(&run(&mut host, Op::SetBudgets, json!({ "budgets": [{ "principal": "*", "period": "Day", "limit": 5000000 }], "tz_offset_min": 480 })));
    let begun = run(&mut host, Op::Begin, json!({ "key": "k1", "principal": "ui", "model": "claude-x", "input_bound": 10000, "max_output": 2000, "now": 1800000000000i64 }));
    keep(&begun);
    assert_eq!(begun["value"]["status"], "granted");
    assert_eq!(begun["value"]["state"]["status"], "in_flight");

    let raw = json!({ "promptTokens": 1000, "completionTokens": 100, "totalTokens": 1100, "promptTokensDetails": { "cachedTokens": 500 } });
    let settled = run(&mut host, Op::Settle, json!({ "key": "k1", "raw_usage": raw, "now": 1800000001000i64 }));
    keep(&settled);
    assert_eq!(settled["value"]["state"]["cost"], 1500 + 150 + 1500);

    let rows = run(&mut host, Op::Statement, json!({}));
    assert_eq!(rows["rows"][0]["cost"], 3150);
    assert_eq!(rows["rows"][0]["day"], "2027-01-15");

    let denied = run(&mut host, Op::Begin, json!({ "key": "k2", "principal": "ui", "model": "claude-x", "input_bound": 2000000, "max_output": 0, "now": 1800000002000i64 }));
    assert_eq!(denied["value"]["status"], "denied");
    assert_eq!(denied["value"]["reason"], "budget_exceeded");
    keep(&denied);

    let mut other = Host::new();
    assert_eq!(run(&mut other, Op::Replay, Value::Array(events))["calls"], 1);
    assert_eq!(other.engine(), host.engine());
}

#[test]
fn errors_come_back_as_text() {
    let mut host = Host::new();
    assert!(host.call(Op::Begin, b"{").is_err());
    let both = json!({ "key": "k", "usage": {}, "raw_usage": {}, "now": 0 }).to_string();
    assert!(host.call(Op::Settle, both.as_bytes()).is_err());
    let unknown = json!({ "key": "k", "raw_usage": { "prompt_tokens": 1 }, "now": 0 }).to_string();
    assert!(host.call(Op::Settle, unknown.as_bytes()).unwrap_err().message.contains("unknown call"));
    assert!(host.call(Op::Statement, b"").is_ok());
}

#[test]
fn replay_failures_say_whether_the_version_or_the_content_is_wrong() {
    let mut host = Host::new();
    let failure = |host: &mut Host, events: Value| host.call(Op::Replay, events.to_string().as_bytes()).unwrap_err();
    assert_eq!(run(&mut host, Op::Replay, json!([]))["version"], 1);
    assert_eq!(failure(&mut host, json!([{ "type": "ledger", "version": 2 }, { "type": "from_the_future" }])).kind, "unsupported_version");
    assert_eq!(failure(&mut host, json!([{ "type": "ledger", "version": 1 }, { "type": "from_the_future" }])).kind, "corrupt");
    assert_eq!(failure(&mut host, json!([{ "type": "ledger", "version": 1 }, { "type": "released", "key": "ghost", "at": 0 }])).kind, "corrupt");
    assert_eq!(failure(&mut host, json!([{ "type": "released", "key": "ghost", "at": 0 }])).kind, "corrupt");
    assert_eq!(host.call(Op::Begin, b"{").unwrap_err().kind, "invalid");
}

#[test]
fn budget_status_and_abandon_are_exposed() {
    let mut host = Host::new();
    run(&mut host, Op::LoadCatalog, json!({ "revision": 1, "models": { "m": { "input": 1000000, "output": 1000000, "max_output": 1000 } } }));
    run(&mut host, Op::SetBudgets, json!({ "budgets": [{ "principal": "ui", "period": "Day", "limit": 5000000 }], "tz_offset_min": 0 }));
    let begun = run(&mut host, Op::Begin, json!({ "key": "k", "principal": "ui", "model": "m", "input_bound": 1000, "max_output": 1000, "now": 1800000000000i64 }));
    let reserved = begun["value"]["reserved"].as_i64().unwrap();
    let status = run(&mut host, Op::BudgetStatus, json!({ "now": 1800000000000i64 }));
    assert_eq!((status["budgets"][0]["in_flight"].as_i64().unwrap(), status["budgets"][0]["settled"].as_i64().unwrap()), (reserved, 0));
    assert_eq!(status["in_flight_total"].as_i64().unwrap(), reserved);
    let abandoned = run(&mut host, Op::Abandon, json!({ "key": "k", "now": 1800000001000i64 }));
    assert_eq!(abandoned["value"]["state"]["status"], "unknown");
    assert_eq!(abandoned["events"][0]["type"], "abandoned");
    let status = run(&mut host, Op::BudgetStatus, json!({ "now": 1800000000000i64 }));
    assert_eq!((status["budgets"][0]["in_flight"].as_i64().unwrap(), status["budgets"][0]["settled"].as_i64().unwrap()), (0, reserved));
}
