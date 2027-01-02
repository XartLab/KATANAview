// SPDX-License-Identifier: AGPL-3.0-only
//! 模型自动生成对账用例（GV01–GV35）三方交叉验证：
//! AnTT `src/GeneratedVectors.antt`（`refl` 核验）↔ `vectors-generated.json`
//! ↔ `FlatIrCpu` (`CompactBroker`) ↔ 上游 `Session`/`Broker`。

use katana_pine_engine::{
    BacktestEngine, BacktestResult, Bar, ExecutionPath, FallbackReason, run_upstream_reference,
};
use serde::Deserialize;

const GENERATED_JSON: &str =
    include_str!("../../../docs/research/pine-cuda-proofs/vectors-generated.json");

#[derive(Debug, Deserialize)]
struct VectorFile {
    vector_count: usize,
    engine_supported_count: usize,
    vectors: Vec<GeneratedVector>,
}

#[derive(Debug, Deserialize)]
struct GeneratedVector {
    id: String,
    module: String,
    theorem: String,
    category: String,
    title: String,
    engine_supported: bool,
    mintick: f64,
    script: String,
    bars: Vec<BarRow>,
    expected: ExpectedOutcome,
}

#[derive(Debug, Deserialize)]
struct BarRow {
    open: f64,
    high: f64,
    low: f64,
    close: f64,
}

#[derive(Debug, Deserialize)]
struct ExpectedOutcome {
    open_trades_count: usize,
    closed_trades_count: usize,
    net_profit: f64,
    open_profit: f64,
    final_equity: f64,
    #[serde(default)]
    ruin_bar: Option<usize>,
    #[serde(default)]
    ruin_short: Option<f64>,
    #[serde(default)]
    trade_qtys: Option<Vec<f64>>,
    #[serde(default)]
    trade_profits: Option<Vec<f64>>,
    #[serde(default)]
    trade_exit_comments: Option<Vec<String>>,
}

fn make_bar(open_time: i64, ohlc: &BarRow) -> Bar {
    Bar {
        open_time,
        close_time: open_time + 86_400_000,
        open: ohlc.open,
        high: ohlc.high,
        low: ohlc.low,
        close: ohlc.close,
        volume: 1000.0,
    }
}

fn assert_close(label: &str, actual: f64, expected: f64) {
    assert!(
        (actual - expected).abs() < 1e-6,
        "{label}: actual={actual} expected={expected} diff={}",
        (actual - expected).abs()
    );
}

fn assert_result_matches(vec_id: &str, engine_name: &str, res: &BacktestResult, exp: &ExpectedOutcome) {
    assert!(
        res.is_ok(),
        "{vec_id} [{engine_name}]: unexpected error: {:?}",
        res.error
    );
    assert_eq!(
        res.open_trades_count, exp.open_trades_count,
        "{vec_id} [{engine_name}]: open_trades_count"
    );
    assert_eq!(
        res.closed_trades_count, exp.closed_trades_count,
        "{vec_id} [{engine_name}]: closed_trades_count"
    );
    assert_close(&format!("{vec_id} [{engine_name}] net_profit"), res.net_profit, exp.net_profit);
    assert_close(&format!("{vec_id} [{engine_name}] open_profit"), res.open_profit, exp.open_profit);
    assert_close(&format!("{vec_id} [{engine_name}] final_equity"), res.final_equity, exp.final_equity);

    match (exp.ruin_bar, exp.ruin_short) {
        (Some(rb), Some(rs)) => {
            let r = res
                .ruin
                .as_ref()
                .unwrap_or_else(|| panic!("{vec_id} [{engine_name}]: expected ruin"));
            assert_eq!(r.bar, rb, "{vec_id} [{engine_name}]: ruin.bar");
            assert_close(&format!("{vec_id} [{engine_name}] ruin.short"), r.short, rs);
        }
        _ => {
            assert!(
                res.ruin.is_none(),
                "{vec_id} [{engine_name}]: unexpected ruin {:?}",
                res.ruin
            );
        }
    }

    if let Some(ref qtys) = exp.trade_qtys {
        assert_eq!(res.trades.len(), qtys.len(), "{vec_id} [{engine_name}]: trades.len");
        for (i, &q) in qtys.iter().enumerate() {
            assert_close(
                &format!("{vec_id} [{engine_name}] trades[{i}].quantity"),
                res.trades[i].quantity,
                q,
            );
        }
    }
    if let Some(ref profits) = exp.trade_profits {
        assert_eq!(res.trades.len(), profits.len(), "{vec_id} [{engine_name}]: trades.len");
        for (i, &p) in profits.iter().enumerate() {
            assert_close(
                &format!("{vec_id} [{engine_name}] trades[{i}].profit"),
                res.trades[i].profit,
                p,
            );
        }
    }
    if let Some(ref comments) = exp.trade_exit_comments {
        assert_eq!(res.trades.len(), comments.len(), "{vec_id} [{engine_name}]: trades.len");
        for (i, c) in comments.iter().enumerate() {
            assert_eq!(
                res.trades[i].exit_comment, *c,
                "{vec_id} [{engine_name}] trades[{i}].exit_comment"
            );
        }
    }
}

#[test]
fn replay_all_generated_model_vectors_parity() {
    let parsed: VectorFile =
        serde_json::from_str(GENERATED_JSON).expect("parse vectors-generated.json");
    assert_eq!(parsed.vector_count, parsed.vectors.len());

    let mut executed = 0usize;
    for v in &parsed.vectors {
        if !v.engine_supported {
            continue;
        }
        executed += 1;
        let eng = BacktestEngine::compile(&v.script)
            .unwrap_or_else(|e| panic!("{} ({}::{}): compile failed: {:?}", v.id, v.module, v.theorem, e));
        assert!(
            eng.is_flat_ir(),
            "{}: strategy must lower to Flat IR, got {:?}",
            v.id,
            eng.fallback_reason()
        );
        let bars: Vec<Bar> = v
            .bars
            .iter()
            .enumerate()
            .map(|(i, ohlc)| make_bar(1_700_000_000_000 + (i as i64) * 86_400_000, ohlc))
            .collect();

        let flat = eng.run_single(&bars, Some(v.mintick), &[], true, true);
        assert_eq!(
            flat.execution_path,
            ExecutionPath::FlatIrCpu,
            "{}: expected FlatIrCpu (not fallback/overflow), got {:?} ({} / {})",
            v.id,
            flat.execution_path,
            v.category,
            v.title
        );

        let up = run_upstream_reference(
            &eng.compiled,
            &bars,
            Some(v.mintick),
            &[],
            true,
            true,
            ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
        );

        assert_result_matches(&v.id, "FlatIrCpu", &flat, &v.expected);
        assert_result_matches(&v.id, "Upstream", &up, &v.expected);

        assert_eq!(
            flat.trades.len(),
            up.trades.len(),
            "{}: FlatIrCpu vs Upstream trades.len mismatch",
            v.id
        );
        assert_close(
            &format!("{} FlatIrCpu vs Upstream net_profit", v.id),
            flat.net_profit,
            up.net_profit,
        );
        assert_close(
            &format!("{} FlatIrCpu vs Upstream final_equity", v.id),
            flat.final_equity,
            up.final_equity,
        );
    }

    assert_eq!(
        executed, parsed.engine_supported_count,
        "executed vector count must equal engine_supported_count"
    );
    assert!(executed >= 30, "expected at least 30 engine-supported generated vectors");
}
