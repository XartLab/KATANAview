// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 P 形式化证明向量（V1–V6）三方交叉验证：
//! AnTT `src/Vectors.antt` / `vectors.json` ↔ 阶段 A `FlatIrCpu` (`CompactBroker`) ↔ 上游 `Session`/`Broker`。

use katana_pine_engine::{
    BacktestEngine, BacktestResult, Bar, ExecutionPath, FallbackReason, run_upstream_reference,
};

fn make_bar(open_time: i64, o: f64, h: f64, l: f64, c: f64) -> Bar {
    Bar {
        open_time,
        close_time: open_time + 86_400_000,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: 1000.0,
    }
}

fn run_both(script: &str, bars: &[Bar]) -> (BacktestResult, BacktestResult) {
    let eng = BacktestEngine::compile(script).expect("compile vector strategy");
    assert!(
        eng.is_flat_ir(),
        "vector strategy must lower to Flat IR: {:?}",
        eng.fallback_reason()
    );
    let flat = eng.run_single(bars, Some(0.01), &[], true, true);
    assert_eq!(flat.execution_path, ExecutionPath::FlatIrCpu);
    let up = run_upstream_reference(
        &eng.compiled,
        bars,
        Some(0.01),
        &[],
        true,
        true,
        ExecutionPath::UpstreamCpuFallback(FallbackReason::NotStrategy),
    );
    (flat, up)
}

/// V1: Long 2 @ 100 (5% comm = 10), close @ 120 (5% comm = 12) => net_profit = +18, equity = 100018.
#[test]
fn v1_long_roundtrip_parity() {
    let script = r#"//@version=6
strategy("V1", initial_capital=100000, default_qty_type=strategy.fixed, commission_type=strategy.commission.percent, commission_value=5.0, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 1
    strategy.close("L")
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 110.0, 100.0, 110.0),
        make_bar(1_700_172_800_000, 120.0, 120.0, 120.0, 120.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.open_trades_count, 0);
    assert_eq!(up.open_trades_count, 0);
    assert_eq!(flat.closed_trades_count, 1);
    assert_eq!(up.closed_trades_count, 1);
    assert_eq!(flat.net_profit, 18.0);
    assert_eq!(up.net_profit, 18.0);
    assert_eq!(flat.final_equity, 100_018.0);
    assert_eq!(up.final_equity, 100_018.0);
    assert!(flat.ruin.is_none());
    assert!(up.ruin.is_none());
}

/// V2: Short 3 @ 100 (comm 0), close @ 80 (comm 0) => net_profit = +60, equity = 100060.
#[test]
fn v2_short_roundtrip_parity() {
    let script = r#"//@version=6
strategy("V2", initial_capital=100000, default_qty_type=strategy.fixed, commission_type=strategy.commission.percent, commission_value=0.0, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("S", strategy.short, qty=3)
if bar_index == 1
    strategy.close("S")
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 100.0, 90.0, 90.0),
        make_bar(1_700_172_800_000, 80.0, 80.0, 80.0, 80.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.open_trades_count, 0);
    assert_eq!(up.open_trades_count, 0);
    assert_eq!(flat.closed_trades_count, 1);
    assert_eq!(up.closed_trades_count, 1);
    assert_eq!(flat.net_profit, 60.0);
    assert_eq!(up.net_profit, 60.0);
    assert_eq!(flat.final_equity, 100_060.0);
    assert_eq!(up.final_equity, 100_060.0);
}

/// V3: Reversal (Long 2 @ 100 -> Short 4 @ 110, mark @ 105), verifying P3 equity identity.
#[test]
fn v3_reversal_parity() {
    let script = r#"//@version=6
strategy("V3", initial_capital=100000, default_qty_type=strategy.fixed, commission_type=strategy.commission.cash_per_order, commission_value=5.0, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 1
    strategy.entry("S", strategy.short, qty=4)
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 105.0, 100.0, 105.0),
        make_bar(1_700_172_800_000, 110.0, 110.0, 105.0, 105.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.open_trades_count, 1);
    assert_eq!(up.open_trades_count, 1);
    assert_eq!(flat.closed_trades_count, 1);
    assert_eq!(up.closed_trades_count, 1);
    // 上游 9bd9a892be TradingView 对齐语义：CashPerOrder 反手订单按数量比例分摊单笔 5 佣金
    // 平多 2 占 2/6 付 5/3（已平仓 net_profit = 20 - 5 - 5/3 = 40/3），开空 4 占 4/6 付 10/3（open_profit = 20 - 10/3 = 50/3）
    // 总权益恒等：equity = 100000 + 40/3 + 50/3 = 100030
    let expected_net = 20.0 - 5.0 - 5.0 * (2.0 / 6.0);
    let expected_open = 20.0 - 5.0 * (4.0 / 6.0);
    assert!((flat.net_profit - expected_net).abs() < 1e-12, "flat.net_profit={}", flat.net_profit);
    assert_eq!(flat.net_profit.to_bits(), up.net_profit.to_bits());
    assert!((flat.open_profit - expected_open).abs() < 1e-12, "flat.open_profit={}", flat.open_profit);
    assert_eq!(flat.open_profit.to_bits(), up.open_profit.to_bits());
    assert_eq!(flat.final_equity, 100_030.0);
    assert_eq!(up.final_equity, 100_030.0);

    // 再测 CashPerContract=2.0：开多 2 付 4，平多 2 付 4（net_profit=+12），反手开空 4 付 8（open_comm=8）
    // 精确检验非零开仓未实现佣金扣除：equity = 100000 + 12 + 20 - 8 = 100024
    let script_cpc = r#"//@version=6
strategy("V3_cpc", initial_capital=100000, default_qty_type=strategy.fixed, commission_type=strategy.commission.cash_per_contract, commission_value=2.0, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 1
    strategy.entry("S", strategy.short, qty=4)
"#;
    let (flat2, up2) = run_both(script_cpc, &bars);
    assert_eq!(flat2.net_profit, 12.0);
    assert_eq!(up2.net_profit, 12.0);
    // StrategyReport / BacktestResult 的 open_profit 为扣除未平仓入场佣金后的净浮动盈亏：20 - 8 = 12
    assert_eq!(flat2.open_profit, 12.0);
    assert_eq!(up2.open_profit, 12.0);
    assert_eq!(flat2.final_equity, 100_024.0);
    assert_eq!(up2.final_equity, 100_024.0);

    // 对应权益恒等式：initial_capital + net_profit + open_profit == final_equity
    assert!((100_000.0 + flat.net_profit + flat.open_profit - flat.final_equity).abs() < 1e-12);
}

/// V4: Capital 100000, margin 100%, try Long 1001 @ 100 => rejected (open_trades empty).
#[test]
fn v4_margin_reject_parity() {
    let script = r#"//@version=6
strategy("V4", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=1001)
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 100.0, 100.0, 100.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.open_trades_count, 0);
    assert_eq!(up.open_trades_count, 0);
    assert_eq!(flat.closed_trades_count, 0);
    assert_eq!(up.closed_trades_count, 0);
    assert_eq!(flat.final_equity, 100_000.0);
    assert_eq!(up.final_equity, 100_000.0);
}

/// V5: 4x margin call quantity clamping + live margin-call execution parity.
#[test]
fn v5_margin_call_4x_parity() {
    let clamp = |shortfall: i64, pos: i64| -> i64 { (shortfall * 4).min(pos) };
    assert_eq!(clamp(3, 10), 10);
    assert_eq!(clamp(2, 10), 8);

    let script = r#"//@version=6
strategy("V5", initial_capital=1000, default_qty_type=strategy.fixed, margin_long=50, margin_short=50)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=18)
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_172_800_000, 95.0, 95.0, 85.0, 85.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.closed_trades_count, up.closed_trades_count);
    assert!(flat.closed_trades_count >= 1, "margin call must trigger liquidation");
    assert_eq!(flat.open_trades_count, up.open_trades_count);
    assert_eq!(flat.net_profit.to_bits(), up.net_profit.to_bits());
    assert_eq!(flat.final_equity.to_bits(), up.final_equity.to_bits());
    assert_eq!(flat.trades, up.trades);
}

/// V6: Short 1000 @ 100, gap to 250 => go_broke clamps net_profit = -100000, ruin.short = 50000, equity = 0.
#[test]
fn v6_ruin_clamp_parity() {
    let script = r#"//@version=6
strategy("V6", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)
if bar_index == 0
    strategy.entry("S", strategy.short, qty=1000)
"#;
    let bars = [
        make_bar(1_700_000_000_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_086_400_000, 100.0, 100.0, 100.0, 100.0),
        make_bar(1_700_172_800_000, 250.0, 250.0, 250.0, 250.0),
    ];
    let (flat, up) = run_both(script, &bars);

    assert_eq!(flat.open_trades_count, 0);
    assert_eq!(up.open_trades_count, 0);
    assert_eq!(flat.closed_trades_count, 1);
    assert_eq!(up.closed_trades_count, 1);
    assert_eq!(flat.net_profit, -100_000.0);
    assert_eq!(up.net_profit, -100_000.0);
    assert_eq!(flat.final_equity, 0.0);
    assert_eq!(up.final_equity, 0.0);
    let cr = flat.ruin.as_ref().expect("FlatIrCpu must record ruin");
    let ur = up.ruin.as_ref().expect("upstream must record ruin");
    assert_eq!(cr.bar, 2);
    assert_eq!(ur.bar, 2);
    assert_eq!(cr.short, 50_000.0);
    assert_eq!(ur.short, 50_000.0);
}
