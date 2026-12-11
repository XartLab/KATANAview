use std::collections::BTreeMap;

use katana_billing::{bucket_cost, Admission, Budget, Call, CallState, Catalog, Denial, Engine, Event, FORMAT_VERSION, ModelEntry, Period, Price, Query, Usage};
use proptest::array::{uniform4, uniform5};
use proptest::prelude::*;

const ENGINE_CASES: u32 = 1000;
const COST_CASES: u32 = 20000;
const MODELS: [&str; 5] = ["m0", "m1", "m2", "unpriced", "ghost"];
const PRINCIPALS: [&str; 3] = ["ui", "agent-a", "agent-b"];

fn price_opt() -> impl Strategy<Value = Option<i64>> {
    prop_oneof![1 => Just(None), 6 => (0..=150_000_000i64).prop_map(Some)]
}

fn entry() -> impl Strategy<Value = ModelEntry> {
    (price_opt(), price_opt(), price_opt(), price_opt(), price_opt(), 1..=200_000i64)
        .prop_map(|(input, output, cache_read, cache_write, cache_write_1h, max_output)| ModelEntry {
            input: input.or(Some(1)),
            output,
            cache_read,
            cache_write,
            cache_write_1h,
            max_output,
        })
}

fn catalog() -> impl Strategy<Value = Catalog> {
    proptest::collection::vec(entry(), 3).prop_map(|entries| {
        let mut models: BTreeMap<String, ModelEntry> = MODELS.iter().zip(entries).map(|(id, entry)| (id.to_string(), entry)).collect();
        models.insert("unpriced".into(), ModelEntry { input: None, output: None, cache_read: None, cache_write: None, cache_write_1h: None, max_output: 1000 });
        Catalog { revision: 1, models }
    })
}

fn budgets() -> impl Strategy<Value = Vec<Budget>> {
    let one = (prop_oneof![Just("ui"), Just("agent-a"), Just("agent-b"), Just("*")], prop_oneof![Just(Period::Day), Just(Period::Month)], 0..=600_000_000i64)
        .prop_map(|(principal, period, limit)| Budget { principal: principal.into(), period, limit });
    proptest::collection::vec(one, 0..=4)
}

#[derive(Clone, Debug)]
enum Op {
    Begin { key: usize, principal: usize, model: usize, input_bound: i64, max_output: i64 },
    Settle { key: usize, fractions: [i64; 4] },
    Release { key: usize },
    Abandon { key: usize },
    Reconcile { ttl_ms: i64 },
}

fn op() -> impl Strategy<Value = (i64, Op)> {
    let dt = 0..=150_000_000i64;
    let begin = (0..6usize, 0..3usize, 0..5usize, 0..=500_000i64, 0..=300_000i64)
        .prop_map(|(key, principal, model, input_bound, max_output)| Op::Begin { key, principal, model, input_bound, max_output });
    let settle = (0..6usize, uniform4(0..=1000i64)).prop_map(|(key, fractions)| Op::Settle { key, fractions });
    let release = (0..6usize).prop_map(|key| Op::Release { key });
    let abandon = (0..6usize).prop_map(|key| Op::Abandon { key });
    let reconcile = (0..=200_000_000i64).prop_map(|ttl_ms| Op::Reconcile { ttl_ms });
    (dt, prop_oneof![5 => begin, 5 => settle, 1 => release, 1 => abandon, 1 => reconcile])
}

fn scenario() -> impl Strategy<Value = (Catalog, Vec<Budget>, i32, Vec<(i64, Op)>)> {
    (catalog(), budgets(), -720..=840i32, proptest::collection::vec(op(), 1..40))
}

fn key(index: usize) -> String {
    format!("call-{index}")
}

fn usage_within(call: &Call, f: [i64; 4]) -> Usage {
    let a = call.input_bound * f[0] / 1000;
    let b = (call.input_bound - a) * f[1] / 1000;
    let c = (call.input_bound - a - b) * f[2] / 1000;
    let d = (call.input_bound - a - b - c) * f[3] / 1000;
    Usage { input: call.input_bound - a - b - c - d, output: call.max_output * f[0] / 1000, cache_read: a, cache_write: b, cache_write_1h: c }
}

struct Run {
    engine: Engine,
    events: Vec<Event>,
    times: Vec<i64>,
}

fn setup(catalog: &Catalog, budgets: &[Budget], tz: i32) -> Run {
    let mut engine = Engine::new();
    let mut events = vec![Event::Ledger { version: FORMAT_VERSION }];
    events.extend(engine.load_catalog(catalog.clone()).unwrap().events);
    events.extend(engine.set_budgets(budgets.to_vec(), tz).unwrap().events);
    Run { engine, events, times: vec![] }
}

fn step(run: &mut Run, now: i64, op: &Op) {
    run.times.push(now);
    let engine = &mut run.engine;
    let events = match op {
        Op::Begin { key: k, principal, model, input_bound, max_output } => {
            engine.begin(&key(*k), PRINCIPALS[*principal], MODELS[*model], *input_bound, *max_output, now).unwrap().events
        }
        Op::Settle { key: k, fractions } => match engine.call(&key(*k)).cloned() {
            Some(call) => engine.settle(&call.key, &usage_within(&call, *fractions), now).unwrap().events,
            None => {
                assert!(engine.settle(&key(*k), &Usage::default(), now).is_err());
                vec![]
            }
        },
        Op::Release { key: k } => match engine.call(&key(*k)) {
            Some(_) => engine.release(&key(*k), now).unwrap().events,
            None => vec![],
        },
        Op::Abandon { key: k } => match engine.call(&key(*k)) {
            Some(_) => engine.abandon(&key(*k), now).unwrap().events,
            None => vec![],
        },
        Op::Reconcile { ttl_ms } => engine.reconcile(now, *ttl_ms).unwrap().events,
    };
    run.events.extend(events);
}

fn drive(catalog: &Catalog, budgets: &[Budget], tz: i32, ops: &[(i64, Op)], mut check: impl FnMut(&Run)) -> Run {
    let mut run = setup(catalog, budgets, tz);
    let mut now = 1_700_000_000_000i64;
    for (dt, op) in ops {
        now += dt;
        step(&mut run, now, op);
        check(&run);
    }
    run
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(ENGINE_CASES))]

    #[test]
    fn budgets_never_exceeded((catalog, budgets, tz, ops) in scenario()) {
        drive(&catalog, &budgets, tz, &ops, |run| {
            for &at in &run.times {
                for status in run.engine.budget_status(at) {
                    assert!(status.settled + status.in_flight <= status.limit, "{status:?}");
                }
            }
        });
    }

    #[test]
    fn reserved_equals_charged_plus_released((catalog, budgets, tz, ops) in scenario()) {
        let run = drive(&catalog, &budgets, tz, &ops, |_| {});
        assert!(!run.events.iter().any(|e| matches!(e, Event::Overrun { .. })), "usage within the bound must not overrun");
        for call in run.engine.calls() {
            match call.state {
                CallState::InFlight => assert_eq!((call.charged(), call.released()), (0, 0)),
                CallState::Unknown { .. } => assert_eq!((call.charged(), call.released()), (call.reserved, 0)),
                _ => assert_eq!(call.reserved, call.charged() + call.released(), "{call:?}"),
            }
        }
    }

    #[test]
    fn in_flight_total_is_sum_of_open_reservations((catalog, budgets, tz, ops) in scenario()) {
        drive(&catalog, &budgets, tz, &ops, |run| {
            let open: i64 = run.engine.calls().filter(|c| c.is_in_flight()).map(|c| c.reserved).sum();
            assert_eq!(run.engine.in_flight_total(), open);
        });
    }

    #[test]
    fn repeated_begin_settle_release_change_nothing((catalog, budgets, tz, ops) in scenario()) {
        let mut run = setup(&catalog, &budgets, tz);
        let mut now = 1_700_000_000_000i64;
        for (dt, op) in &ops {
            now += dt;
            step(&mut run, now, op);
            let before = run.engine.clone();
            let engine = &mut run.engine;
            let again = match op {
                Op::Begin { key: k, principal, model, input_bound, max_output } if engine.call(&key(*k)).is_some() => {
                    Some(engine.begin(&key(*k), PRINCIPALS[*principal], MODELS[*model], *input_bound, *max_output, now + 1).unwrap().events)
                }
                Op::Settle { key: k, .. } if engine.call(&key(*k)).is_some() => {
                    Some(engine.settle(&key(*k), &Usage { input: 5, output: 5, ..Usage::default() }, now + 1).unwrap().events)
                }
                Op::Release { key: k } if engine.call(&key(*k)).is_some() => Some(engine.release(&key(*k), now + 1).unwrap().events),
                _ => None,
            };
            if let Some(events) = again {
                assert!(events.is_empty());
                assert_eq!(run.engine, before);
            }
        }
    }

    #[test]
    fn replay_equals_direct_execution((catalog, budgets, tz, ops) in scenario()) {
        let run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let wire = serde_json::to_string(&run.events).unwrap();
        let events: Vec<Event> = serde_json::from_str(&wire).unwrap();
        assert_eq!(Engine::replay(&events).unwrap(), run.engine);
    }

    #[test]
    fn without_a_governing_budget_unpriced_models_pass_and_cost_nothing((catalog, budgets, tz, ops) in scenario(), principal in 0..3usize, input_bound in 0..=1_000_000i64, tokens in 0..=1_000_000i64) {
        let mut run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let who = PRINCIPALS[principal];
        let free_of_budgets: Vec<Budget> = budgets.iter().filter(|b| b.principal != "*" && b.principal != who).cloned().collect();
        let now = *run.times.last().unwrap() + 1;
        run.engine.set_budgets(free_of_budgets, tz).unwrap();
        for (index, model) in ["ghost", "unpriced"].into_iter().enumerate() {
            let (before, in_flight, calls) = (run.engine.budget_status(now), run.engine.in_flight_total(), run.engine.calls().count());
            let key = format!("fresh-{index}");
            let Admission::Granted(call) = run.engine.begin(&key, who, model, input_bound, 10, now).unwrap().value else { panic!("{model} must pass") };
            assert_eq!((call.price, call.reserved, call.state.clone()), (None, 0, CallState::InFlight));
            assert_eq!((run.engine.in_flight_total(), run.engine.calls().count()), (in_flight, calls + 1));
            assert_eq!(run.engine.budget_status(now), before);
            let settled = run.engine.settle(&key, &Usage { input: tokens, output: tokens, ..Usage::default() }, now).unwrap().value;
            assert!(matches!(settled.state, CallState::SettledUnpriced { usage, .. } if usage.input == tokens));
            assert_eq!((settled.charged(), settled.released()), (0, 0));
            assert_eq!(run.engine.budget_status(now), before);
        }
    }

    #[test]
    fn unpriced_calls_are_marked_unpriced_in_the_statement_however_they_end((catalog, budgets, tz, ops) in scenario(), principal in 0..3usize, input_bound in 0..=1_000_000i64, tokens in 0..=1_000_000i64) {
        let mut run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let who = PRINCIPALS[principal];
        let now = *run.times.last().unwrap() + 1;
        run.engine.set_budgets(vec![], tz).unwrap();
        run.engine.reconcile(now, 0).unwrap();
        let totals = |engine: &Engine, model: &str| {
            engine.statement(&Query::default()).iter().filter(|r| r.principal == who && r.model == model).fold((0, 0, 0, 0), |a, r| (a.0 + r.calls, a.1 + r.unknown, a.2 + r.unpriced, a.3 + r.cost))
        };
        for model in ["ghost", "unpriced"] {
            for ending in 0..4 {
                let key = format!("end-{model}-{ending}");
                let before = totals(&run.engine, model);
                assert!(matches!(run.engine.begin(&key, who, model, input_bound, 10, now).unwrap().value, Admission::Granted(_)));
                match ending {
                    0 => { run.engine.settle(&key, &Usage { input: tokens, ..Usage::default() }, now).unwrap(); }
                    1 => { run.engine.abandon(&key, now).unwrap(); }
                    2 => { run.engine.reconcile(now + 10, 5).unwrap(); }
                    _ => { run.engine.release(&key, now).unwrap(); }
                }
                let after = totals(&run.engine, model);
                let counted = u64::from(ending != 3);
                let unknown = u64::from(ending == 1 || ending == 2);
                assert_eq!((after.0 - before.0, after.1 - before.1, after.2 - before.2, after.3 - before.3), (counted, unknown, counted, 0));
            }
        }
    }

    #[test]
    fn with_a_governing_budget_unpriced_models_are_denied_without_reservation((catalog, budgets, tz, ops) in scenario(), principal in 0..3usize, input_bound in 0..=1_000_000i64, scope_all in any::<bool>(), limit in 0..=1_000_000i64) {
        let mut run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let now = *run.times.last().unwrap() + 1;
        let who = PRINCIPALS[principal];
        let mut governed = budgets.clone();
        governed.push(Budget { principal: if scope_all { "*".into() } else { who.into() }, period: Period::Day, limit });
        run.engine.set_budgets(governed, tz).unwrap();
        for (model, expected) in [("ghost", Denial::UnknownModel), ("unpriced", Denial::Unpriced)] {
            let (calls, in_flight, status) = (run.engine.calls().count(), run.engine.in_flight_total(), run.engine.budget_status(now));
            let outcome = run.engine.begin("fresh", who, model, input_bound, 10, now).unwrap();
            assert_eq!(outcome.value, Admission::Denied(expected));
            assert_eq!(outcome.events.len(), 1);
            assert!(run.engine.call("fresh").is_none());
            assert_eq!((run.engine.calls().count(), run.engine.in_flight_total(), run.engine.budget_status(now)), (calls, in_flight, status));
        }
    }

    #[test]
    fn priced_models_are_reserved_and_judged_as_before((catalog, budgets, tz, ops) in scenario(), principal in 0..3usize, input_bound in 0..=1_000_000i64, max_output in 0..=400_000i64) {
        let mut run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let now = *run.times.last().unwrap() + 1;
        let who = PRINCIPALS[principal];
        for (index, model) in ["m0", "m1", "m2"].into_iter().enumerate() {
            let entry = &catalog.models[model];
            let Some(price) = entry.price() else { continue };
            let wanted = max_output.min(entry.max_output);
            let reserved = price.upper_bound(input_bound, wanted).unwrap();
            let status = run.engine.budget_status(now);
            let exceeded = status.iter().any(|s| (s.principal == "*" || s.principal == who) && s.settled + s.in_flight + reserved > s.limit);
            match run.engine.begin(&format!("priced-{index}"), who, model, input_bound, max_output, now).unwrap().value {
                Admission::Granted(call) => {
                    assert!(!exceeded);
                    assert_eq!((call.price, call.reserved, call.max_output), (Some(price), reserved, wanted));
                }
                Admission::Denied(reason) => {
                    assert!(exceeded);
                    assert!(matches!(reason, Denial::BudgetExceeded { requested, .. } if requested == reserved));
                }
            }
        }
    }

    #[test]
    fn abandoned_calls_are_charged_in_full_and_replay_the_same((catalog, budgets, tz, ops) in scenario()) {
        let mut run = drive(&catalog, &budgets, tz, &ops, |_| {});
        let now = *run.times.last().unwrap() + 1;
        let open: Vec<String> = run.engine.calls().filter(|c| c.is_in_flight()).map(|c| c.key.clone()).collect();
        for key in &open {
            let reserved = run.engine.call(key).unwrap().reserved;
            let outcome = run.engine.abandon(key, now).unwrap();
            run.events.extend(outcome.events);
            assert_eq!((outcome.value.charged(), outcome.value.released()), (reserved, 0));
            assert!(run.engine.abandon(key, now + 1).unwrap().events.is_empty());
        }
        assert_eq!(run.engine.in_flight_total(), 0);
        assert_eq!(Engine::replay(&run.events).unwrap(), run.engine);
    }
}

fn token_count() -> impl Strategy<Value = i64> {
    prop_oneof![3 => 0..=5_000_000i64, 1 => 0..=i64::MAX, 1 => i64::MAX - 1_000_000..=i64::MAX]
}

fn price_value() -> impl Strategy<Value = i64> {
    prop_oneof![3 => 0..=300_000_000i64, 1 => 0..=i64::MAX]
}

fn any_equal_prices() -> impl Strategy<Value = [i64; 5]> {
    (0..=300_000_000i64).prop_map(|price| [price; 5])
}

fn exact(tokens: i64, price: i64) -> i128 {
    (i128::from(tokens) * i128::from(price) + 999_999) / 1_000_000
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(COST_CASES))]

    #[test]
    fn bucket_cost_is_exact_monotone_and_never_panics(a in token_count(), b in token_count(), p in price_value(), q in price_value()) {
        let (lo, hi) = (a.min(b), a.max(b));
        let (cheap, dear) = (p.min(q), p.max(q));
        match bucket_cost(hi, p) {
            Ok(cost) => {
                assert_eq!(i128::from(cost), exact(hi, p));
                assert!(bucket_cost(lo, p).unwrap() <= cost);
            }
            Err(_) => assert!(exact(hi, p) > i128::from(i64::MAX)),
        }
        if let Ok(cost) = bucket_cost(hi, dear) {
            assert!(bucket_cost(hi, cheap).unwrap() <= cost);
        }
        assert!(bucket_cost(-1, p).is_err() && bucket_cost(hi, -1).is_err());
    }

    #[test]
    fn price_cost_is_monotone_in_every_bucket(
        prices in uniform5(0..=300_000_000i64),
        small in uniform5(0..=1_000_000_000i64),
        extra in uniform5(0..=1_000_000_000i64),
    ) {
        let price = Price { input: prices[0], output: prices[1], cache_read: prices[2], cache_write: prices[3], cache_write_1h: prices[4] };
        let low = Usage { input: small[0], output: small[1], cache_read: small[2], cache_write: small[3], cache_write_1h: small[4] };
        let high = Usage { input: small[0] + extra[0], output: small[1] + extra[1], cache_read: small[2] + extra[2], cache_write: small[3] + extra[3], cache_write_1h: small[4] + extra[4] };
        assert!(price.cost(&low).unwrap() <= price.cost(&high).unwrap());
    }

    #[test]
    fn reservation_bounds_any_usage_within_the_limits(
        prices in prop_oneof![uniform5(0..=300_000_000i64), uniform5(0..=60i64), any_equal_prices()],
        input_bound in prop_oneof![0..=30i64, 0..=3_000_000i64],
        max_output in prop_oneof![0..=30i64, 0..=500_000i64],
        f in uniform4(0..=1000i64),
    ) {
        let price = Price { input: prices[0], output: prices[1], cache_read: prices[2], cache_write: prices[3], cache_write_1h: prices[4] };
        let split = |total: i64, fraction: i64| total * fraction / 1000;
        let (read, rest) = (split(input_bound, f[0]), input_bound - split(input_bound, f[0]));
        let (write, rest) = (split(rest, f[1]), rest - split(rest, f[1]));
        let (write_1h, input) = (split(rest, f[2]), rest - split(rest, f[2]));
        let usage = Usage { input, output: split(max_output, f[3]), cache_read: read, cache_write: write, cache_write_1h: write_1h };
        assert!(price.cost(&usage).unwrap() <= price.upper_bound(input_bound, max_output).unwrap());
    }
}
