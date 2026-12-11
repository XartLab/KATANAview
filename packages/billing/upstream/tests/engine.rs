use katana_billing::{Admission, Budget, CallState, Catalog, Denial, Engine, Error, Event, FORMAT_VERSION, ModelEntry, Period, Query, Usage};

const T0: i64 = 1_800_000_000_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

fn catalog() -> Catalog {
    let entry = |input, output, cache_read, cache_write| ModelEntry {
        input: Some(input),
        output: Some(output),
        cache_read: Some(cache_read),
        cache_write: Some(cache_write),
        cache_write_1h: None,
        max_output: 8000,
    };
    let mut catalog = Catalog { revision: 7, ..Catalog::default() };
    catalog.models.insert("claude".into(), entry(3_000_000, 15_000_000, 300_000, 3_750_000));
    catalog.models.insert("free".into(), entry(0, 0, 0, 0));
    catalog.models.insert("sparse".into(), ModelEntry { input: Some(2_000_000), output: Some(8_000_000), cache_read: None, cache_write: None, cache_write_1h: None, max_output: 100 });
    catalog.models.insert("no-output".into(), ModelEntry { input: Some(2_000_000), output: None, cache_read: Some(1), cache_write: None, cache_write_1h: None, max_output: 100 });
    catalog.models.insert("nothing".into(), ModelEntry { input: None, output: None, cache_read: None, cache_write: None, cache_write_1h: Some(5), max_output: 100 });
    catalog
}

fn engine(budgets: Vec<Budget>, tz: i32) -> Engine {
    let mut engine = Engine::new();
    engine.load_catalog(catalog()).unwrap();
    engine.set_budgets(budgets, tz).unwrap();
    engine
}

fn budget(principal: &str, period: Period, limit: i64) -> Budget {
    Budget { principal: principal.into(), period, limit }
}

#[test]
fn reservation_uses_the_highest_input_side_price() {
    let mut engine = engine(vec![], 0);
    let Admission::Granted(call) = engine.begin("a", "ui", "claude", 1_000_000, 100_000, T0).unwrap().value else { panic!() };
    // 输入 1M × 1h 写单价 6.0 = 6_000_000，输出封顶到模型 max_output 8000 × 15 = 120_000，再加 3 个输入桶的取整余量 3
    assert_eq!(call.max_output, 8000);
    assert_eq!(call.price.unwrap().cache_write_1h, 6_000_000);
    assert_eq!(call.reserved, 6_000_000 + 120_000 + 3);
    assert_eq!(call.catalog_revision, 7);
}

#[test]
fn missing_cache_prices_fall_back_to_provider_upper_bounds() {
    let mut engine = engine(vec![], 0);
    let Admission::Granted(call) = engine.begin("a", "ui", "sparse", 10, 10, T0).unwrap().value else { panic!() };
    assert_eq!({ let price = call.price.unwrap(); (price.cache_read, price.cache_write, price.cache_write_1h) }, (2_000_000, 2_500_000, 4_000_000));
    let mut governed = engine;
    governed.set_budgets(vec![budget("ui", Period::Day, 1_000_000)], 0).unwrap();
    assert_eq!(governed.begin("b", "ui", "no-output", 10, 10, T0).unwrap().value, Admission::Denied(Denial::Unpriced));
}

#[test]
fn denies_unknown_unpriced_and_names_the_budget() {
    let mut engine = engine(vec![budget("*", Period::Day, 1_000_000), budget("ui", Period::Month, 500_000)], 0);
    assert_eq!(engine.begin("a", "ui", "nope", 1, 1, T0).unwrap().value, Admission::Denied(Denial::UnknownModel));
    assert_eq!(engine.begin("b", "ui", "nothing", 1, 1, T0).unwrap().value, Admission::Denied(Denial::Unpriced));
    let Admission::Denied(Denial::BudgetExceeded { budget, principal, period, limit, settled, in_flight, requested, short_by }) =
        engine.begin("c", "ui", "claude", 1_000_000, 0, T0).unwrap().value
    else {
        panic!()
    };
    assert_eq!((budget, principal.as_str(), period, limit, settled, in_flight), (1, "ui", Period::Month, 500_000, 0, 0));
    assert_eq!(short_by, requested - 500_000);
    assert!(engine.calls().next().is_none());
}

#[test]
fn budget_boundary_is_inclusive() {
    // 10 个输入 token 按最高的 1h 写单价 6.0 算 60，再加 3 个输入桶的取整余量，共 63
    let mut engine = engine(vec![budget("ui", Period::Day, 63)], 0);
    assert!(matches!(engine.begin("a", "ui", "claude", 10, 0, T0).unwrap().value, Admission::Granted(_)));
    assert!(matches!(engine.begin("b", "ui", "claude", 0, 0, T0).unwrap().value, Admission::Granted(_)));
    let Admission::Denied(Denial::BudgetExceeded { short_by, .. }) = engine.begin("c", "ui", "claude", 1, 0, T0).unwrap().value else { panic!() };
    assert_eq!(short_by, 6);
    assert!(matches!(engine.begin("d", "ui", "free", 1_000_000, 8000, T0).unwrap().value, Admission::Granted(_)));
}

#[test]
fn settle_frees_the_unused_reservation_and_is_idempotent() {
    let mut engine = engine(vec![budget("ui", Period::Day, 10_000_000)], 0);
    engine.begin("a", "ui", "claude", 1_000_000, 8000, T0).unwrap();
    let usage = Usage { input: 1000, output: 200, cache_read: 5000, cache_write: 100, cache_write_1h: 10 };
    let outcome = engine.settle("a", &usage, T0 + 5).unwrap();
    // 3000 + 3000 + 1500 + 375 + 60
    assert_eq!(outcome.value.charged(), 3_000 + 3_000 + 1_500 + 375 + 60);
    assert_eq!(outcome.events.len(), 1);
    assert_eq!(engine.budget_status(T0)[0].in_flight, 0);
    let again = engine.settle("a", &Usage { input: 9, ..Usage::default() }, T0 + 9).unwrap();
    assert!(again.events.is_empty());
    assert_eq!(again.value.charged(), 7935);
    assert_eq!(engine.settle("zzz", &usage, T0), Err(Error::UnknownCall("zzz".into())));
}

#[test]
fn overrun_is_recorded_not_clamped() {
    let mut engine = engine(vec![budget("ui", Period::Day, 10_000_000)], 0);
    let Admission::Granted(call) = engine.begin("a", "ui", "claude", 10, 10, T0).unwrap().value else { panic!() };
    let outcome = engine.settle("a", &Usage { input: 1_000_000, ..Usage::default() }, T0).unwrap();
    assert_eq!(outcome.value.charged(), 3_000_000);
    assert!(matches!(outcome.events.as_slice(), [Event::Settled { .. }, Event::Overrun { reserved, cost: 3_000_000, .. }] if *reserved == call.reserved));
    assert_eq!(engine.budget_status(T0)[0].settled, 3_000_000);
}

#[test]
fn release_costs_nothing() {
    let mut engine = engine(vec![budget("*", Period::Day, 10_000_000)], 0);
    engine.begin("a", "ui", "claude", 100_000, 100, T0).unwrap();
    assert!(engine.budget_status(T0)[0].in_flight > 0);
    let outcome = engine.release("a", T0 + 1).unwrap();
    assert_eq!((outcome.value.charged(), outcome.value.released()), (0, outcome.value.reserved));
    assert_eq!((engine.budget_status(T0)[0].in_flight, engine.budget_status(T0)[0].settled), (0, 0));
    assert!(engine.release("a", T0 + 2).unwrap().events.is_empty());
    assert!(engine.settle("a", &Usage::default(), T0 + 3).unwrap().events.is_empty());
}

#[test]
fn reconcile_charges_the_full_reservation_as_unknown() {
    let mut engine = engine(vec![budget("ui", Period::Day, 10_000_000)], 0);
    engine.begin("old", "ui", "claude", 100_000, 100, T0).unwrap();
    engine.begin("new", "ui", "claude", 100_000, 100, T0 + 50 * 60_000).unwrap();
    let outcome = engine.reconcile(T0 + 60 * 60_000, 30 * 60_000).unwrap();
    assert_eq!(outcome.value.len(), 1);
    let old = engine.call("old").unwrap();
    assert!(matches!(old.state, CallState::Unknown { .. }));
    assert_eq!(old.charged(), old.reserved);
    assert!(engine.call("new").unwrap().is_in_flight());
    assert_eq!(engine.budget_status(T0)[0].settled, old.reserved);
    let rows = engine.statement(&Query::default());
    assert_eq!((rows[0].calls, rows[0].unknown, rows[0].cost), (1, 1, old.reserved));
    assert!(engine.reconcile(T0 + 60 * 60_000, 30 * 60_000).unwrap().events.is_empty());
    assert!(engine.settle("old", &Usage { input: 1, ..Usage::default() }, T0 + 2 * HOUR).unwrap().events.is_empty());
    assert_eq!(engine.reconcile(0, -1), Err(Error::Negative));
}

#[test]
fn begin_again_returns_the_original_without_reserving_twice() {
    let mut engine = engine(vec![budget("ui", Period::Day, 10_000_000)], 0);
    let first = engine.begin("a", "ui", "claude", 1000, 10, T0).unwrap();
    let second = engine.begin("a", "agent", "other-model", 5, 5, T0 + 1).unwrap();
    assert_eq!(first.value, second.value);
    assert!(second.events.is_empty());
    assert_eq!(engine.calls().count(), 1);
}

#[test]
fn days_and_months_follow_the_timezone_offset() {
    // 2027-01-31 23:30 UTC 在东八区已经是 2027-02-01
    let at = 1_801_438_200_000;
    let mut utc = engine(vec![budget("ui", Period::Month, 10_000_000)], 0);
    let mut east = engine(vec![budget("ui", Period::Month, 10_000_000)], 480);
    for engine in [&mut utc, &mut east] {
        engine.begin("a", "ui", "claude", 1000, 10, at).unwrap();
        engine.settle("a", &Usage { input: 1000, ..Usage::default() }, at).unwrap();
    }
    let next_day = at + 40 * 60_000;
    assert_eq!(utc.budget_status(next_day)[0].settled, 0);
    assert_eq!(east.budget_status(next_day)[0].settled, 3000);
    assert_eq!(utc.statement(&Query::default())[0].day, "2027-01-31");
    assert_eq!(east.statement(&Query::default())[0].day, "2027-02-01");
}

#[test]
fn changing_the_offset_regroups_existing_calls() {
    let mut engine = Engine::new();
    let mut events = vec![Event::Ledger { version: FORMAT_VERSION }];
    events.extend(engine.load_catalog(catalog()).unwrap().events);
    events.extend(engine.set_budgets(vec![budget("ui", Period::Day, 10_000_000)], 0).unwrap().events);
    events.extend(engine.begin("a", "ui", "claude", 1000, 10, T0).unwrap().events);
    let before = engine.budget_status(T0)[0].in_flight;
    events.extend(engine.set_budgets(vec![budget("ui", Period::Day, 10_000_000)], 600).unwrap().events);
    assert_eq!(engine.budget_status(T0)[0].in_flight, before);
    assert_eq!(Engine::replay(&events).unwrap(), engine);
}

#[test]
fn price_snapshot_survives_a_catalog_change() {
    let mut engine = engine(vec![], 0);
    engine.begin("a", "ui", "claude", 1000, 10, T0).unwrap();
    let mut changed = catalog();
    changed.revision = 8;
    changed.models.get_mut("claude").unwrap().input = Some(30_000_000);
    engine.load_catalog(changed).unwrap();
    let settled = engine.settle("a", &Usage { input: 1_000_000, ..Usage::default() }, T0).unwrap().value;
    assert_eq!((settled.charged(), settled.catalog_revision), (3_000_000, 7));
    let Admission::Granted(next) = engine.begin("b", "ui", "claude", 1000, 10, T0).unwrap().value else { panic!() };
    assert_eq!((next.price.unwrap().input, next.catalog_revision), (30_000_000, 8));
}

#[test]
fn statement_groups_by_principal_model_day_and_filters_by_time() {
    let mut engine = engine(vec![budget("ui", Period::Day, 1_000)], 0);
    for (i, (principal, model, offset)) in [("ui", "claude", 0), ("ui", "claude", HOUR), ("agent", "free", 2 * HOUR), ("ui", "claude", DAY)].into_iter().enumerate() {
        let key = format!("k{i}");
        engine.begin(&key, principal, model, 10, 10, T0 + offset).unwrap();
        engine.settle(&key, &Usage { input: 100, output: 10, ..Usage::default() }, T0 + offset).unwrap();
    }
    engine.begin("denied", "ui", "claude", 10_000_000, 0, T0 + 3 * HOUR).unwrap();
    let rows = engine.statement(&Query::default());
    assert_eq!(rows.len(), 3);
    let ui_first_day = rows.iter().find(|r| r.principal == "ui" && r.day != rows.last().unwrap().day).unwrap();
    assert_eq!((ui_first_day.calls, ui_first_day.input, ui_first_day.output, ui_first_day.cost, ui_first_day.rejected), (2, 200, 20, 2 * (300 + 150), 1));
    let narrow = engine.statement(&Query { from: Some(T0 + HOUR), to: Some(T0 + DAY) });
    assert_eq!(narrow.iter().map(|r| r.calls).sum::<u64>(), 2);
}

#[test]
fn invalid_arguments_are_errors_and_leave_no_trace() {
    let mut engine = engine(vec![], 0);
    assert!(engine.begin("", "ui", "claude", 1, 1, T0).is_err());
    assert!(engine.begin("a", "*", "claude", 1, 1, T0).is_err());
    assert_eq!(engine.begin("a", "ui", "claude", -1, 1, T0), Err(Error::Negative));
    assert_eq!(engine.begin("a", "ui", "claude", i64::MAX, 1, T0), Err(Error::Overflow));
    assert!(engine.set_budgets(vec![budget("ui", Period::Day, -1)], 0).is_err());
    assert!(engine.set_budgets(vec![], 24 * 60 + 1).is_err());
    let mut bad = catalog();
    bad.models.get_mut("claude").unwrap().max_output = 0;
    assert!(engine.load_catalog(bad).is_err());
    assert_eq!(engine.calls().count(), 0);
    assert_eq!(engine.settle("x", &Usage::default(), 0), Err(Error::UnknownCall("x".into())));
}

#[test]
fn replay_rejects_inconsistent_logs() {
    let events = vec![Event::Released { key: "ghost".into(), at: 0 }];
    assert!(Engine::replay(&events).is_err());
}

#[test]
fn unpriced_is_admitted_without_a_governing_budget_and_logged_as_unpriced() {
    let mut engine = engine(vec![budget("agent", Period::Day, 1)], 0);
    for (key, model) in [("a", "nope"), ("b", "nothing"), ("c", "no-output")] {
        let Admission::Granted(call) = engine.begin(key, "ui", model, 1_000_000, 500, T0).unwrap().value else { panic!("{model}") };
        assert_eq!((call.price, call.reserved), (None, 0));
        let settled = engine.settle(key, &Usage { input: 7, output: 3, ..Usage::default() }, T0 + 1).unwrap();
        assert!(matches!(settled.value.state, CallState::SettledUnpriced { .. }));
        assert_eq!((settled.value.charged(), settled.value.released()), (0, 0));
        assert!(matches!(settled.events.as_slice(), [Event::SettledUnpriced { .. }]));
    }
    assert_eq!(engine.budget_status(T0)[0].settled, 0);
    let rows = engine.statement(&Query::default());
    assert_eq!(rows.iter().map(|r| (r.model.as_str(), r.calls, r.unpriced, r.input, r.output, r.cost)).collect::<Vec<_>>(), vec![("no-output", 1, 1, 7, 3, 0), ("nope", 1, 1, 7, 3, 0), ("nothing", 1, 1, 7, 3, 0)]);
    assert!(engine.settle("a", &Usage { input: 99, ..Usage::default() }, T0 + 2).unwrap().events.is_empty());
}

#[test]
fn a_governing_budget_arriving_later_does_not_charge_earlier_unpriced_calls() {
    let mut engine = engine(vec![], 0);
    engine.begin("a", "ui", "nothing", 10, 10, T0).unwrap();
    engine.set_budgets(vec![budget("*", Period::Day, 100)], 0).unwrap();
    engine.settle("a", &Usage { input: 10, ..Usage::default() }, T0).unwrap();
    assert_eq!(engine.budget_status(T0)[0].settled, 0);
    assert_eq!(engine.begin("b", "ui", "nothing", 10, 10, T0).unwrap().value, Admission::Denied(Denial::Unpriced));
    assert_eq!(engine.begin("c", "ui", "nope", 10, 10, T0).unwrap().value, Admission::Denied(Denial::UnknownModel));
}

#[test]
fn abandon_charges_the_reservation_at_once_and_is_idempotent() {
    let mut engine = engine(vec![budget("ui", Period::Day, 10_000_000)], 0);
    engine.begin("a", "ui", "claude", 100_000, 100, T0).unwrap();
    let outcome = engine.abandon("a", T0 + 1).unwrap();
    assert!(matches!(outcome.value.state, CallState::Unknown { .. }));
    assert_eq!(outcome.value.charged(), outcome.value.reserved);
    let status = &engine.budget_status(T0)[0];
    assert_eq!((status.in_flight, status.settled), (0, outcome.value.reserved));
    assert!(engine.abandon("a", T0 + 2).unwrap().events.is_empty());
    assert!(engine.settle("a", &Usage { input: 1, ..Usage::default() }, T0 + 3).unwrap().events.is_empty());
    assert_eq!(engine.abandon("zzz", T0), Err(Error::UnknownCall("zzz".into())));
    assert_eq!(engine.statement(&Query::default())[0].unknown, 1);
}

#[test]
fn replay_demands_a_known_ledger_version_first() {
    let header = Event::Ledger { version: FORMAT_VERSION };
    assert_eq!(Engine::replay(&[]).unwrap(), Engine::new());
    assert_eq!(Engine::replay(std::slice::from_ref(&header)).unwrap(), Engine::new());
    assert_eq!(Engine::replay(&[Event::Ledger { version: FORMAT_VERSION + 1 }]), Err(Error::UnsupportedVersion(FORMAT_VERSION + 1)));
    assert_eq!(Engine::replay(&[Event::Released { key: "a".into(), at: 0 }]), Err(Error::Replay("ledger header missing")));
    assert_eq!(Engine::replay(&[header.clone(), header]), Err(Error::Replay("ledger header out of place")));
}
