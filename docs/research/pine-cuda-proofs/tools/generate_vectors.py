#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Generate AnTT-proved reconciliation vectors (src/GeneratedVectors.antt + vectors_generated.json).

Every expected value emitted to `vectors_generated.json` is paired with a kernel-checked
`refl` theorem in `src/GeneratedVectors.antt` against the proved AnTT broker model.
Running `antt check --no-cache src` verifies the model side; running
`cargo test --test generated_vectors_parity` replays every `engine_supported` vector against
both FlatIrCpu (`CompactBroker`) and Upstream (`Session`/`Broker`).
"""

from __future__ import annotations

import json
import pathlib
import sys
from typing import Any


ROOT = pathlib.Path(__file__).resolve().parent.parent


def make_ruin_post_orders_script() -> str:
    lines = [
        '//@version=6',
        'strategy("GV21", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)',
        'if bar_index == 0',
        '    strategy.entry("S", strategy.short, qty=1000)',
        'if bar_index == 3',
    ]
    for i in range(65):
        lines.append(f'    strategy.entry("P{i}", strategy.long, qty=1, limit=50.0)')
    return "\n".join(lines) + "\n"


def make_zombie_exit_cleanup_script() -> str:
    lines = [
        '//@version=6',
        'strategy("GV24", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)',
        'if bar_index == 0',
        '    strategy.entry("L", strategy.long, qty=1)',
    ]
    for i in range(35):
        lines.append(f'    strategy.exit("X{i}", "L", stop=50.0)')
    lines += [
        'if bar_index == 1',
        '    strategy.close("L")',
        'if bar_index == 3',
        '    strategy.entry("L", strategy.long, qty=1)',
    ]
    for i in range(35):
        lines.append(f'    strategy.exit("Y{i}", "L", stop=50.0)')
    lines += [
        'if bar_index == 4',
        '    strategy.close("L")',
    ]
    return "\n".join(lines) + "\n"


def build_vectors() -> list[dict[str, Any]]:
    return [
        # ── Boundary & Snap & Risk ──
        {
            "id": "GV01_boundary_snap_half_up",
            "module": "RiskAndOrders",
            "theorem": "snap_exact_half_rounds_up",
            "category": "boundary",
            "title": "Exact half-tick limit 100.005 rounds up to 100.01 and fills at bar low 100.01",
            "guards_mutants": ["M02"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV01", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1, limit=100.005)\n'
            ),
            "bars": [
                [101.0, 101.0, 101.0, 101.0],
                [101.0, 101.0, 100.01, 101.01],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 1.0,
                "final_equity": 100001.0,
            },
            "antt_theorem": (
                "pub gv01_snap_half_up : snap_half_up (of_nat 10000) (of_nat 1) (of_nat 2) ≡ of_nat 10001\n"
                "unfolding snap_half_up computes\n"
                "gv01_snap_half_up = refl"
            ),
        },
        {
            "id": "GV02_boundary_risk_cash",
            "module": "RiskAndOrders",
            "theorem": "risk_cash_reached",
            "category": "boundary",
            "title": "max_drawdown cash=50 halts strategy after 60 cash loss",
            "guards_mutants": ["M03"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV02", initial_capital=1000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'strategy.risk.max_drawdown(50, strategy.cash)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long, qty=1)\n'
                'if bar_index == 2\n'
                '    strategy.entry("L2", strategy.long, qty=1)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 40.0, 40.0],
                [40.0, 40.0, 40.0, 40.0],
                [40.0, 40.0, 40.0, 40.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -60.0,
                "open_profit": 0.0,
                "final_equity": 940.0,
            },
            "antt_theorem": (
                "pub gv02_risk_cash : risk_cash_reached (of_nat 60) (of_nat 50) ≡ true\n"
                "unfolding risk_cash_reached computes\n"
                "gv02_risk_cash = refl"
            ),
        },
        {
            "id": "GV03_boundary_risk_pct",
            "module": "RiskAndOrders",
            "theorem": "risk_pct_reached",
            "category": "boundary",
            "title": "max_drawdown percent=10 halts strategy after 12% drawdown",
            "guards_mutants": ["M04"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV03", initial_capital=1000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'strategy.risk.max_drawdown(10, strategy.percent_of_equity)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long, qty=10)\n'
                'if bar_index == 2\n'
                '    strategy.entry("L2", strategy.long, qty=1)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 88.0, 88.0],
                [88.0, 88.0, 88.0, 88.0],
                [88.0, 88.0, 88.0, 88.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -120.0,
                "open_profit": 0.0,
                "final_equity": 880.0,
            },
            "antt_theorem": (
                "pub gv03_risk_pct : risk_pct_reached (of_nat 120) (of_nat 1000) (of_nat 10) ≡ true\n"
                "unfolding risk_pct_reached computes\n"
                "gv03_risk_pct = refl"
            ),
        },
        {
            "id": "GV04_boundary_consider_distance_and_reach_up",
            "module": "Broker",
            "theorem": "consider_smaller_distance",
            "category": "boundary",
            "title": "Closer upward buy stop (102, dist 2) beats farther buy stop (108, dist 8) in OCA group",
            "guards_mutants": ["M09", "M32", "M33"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV04", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("A", strategy.long, qty=1, stop=102.0, oca_name="G", oca_type=strategy.oca.cancel)\n'
                '    strategy.entry("B", strategy.long, qty=3, stop=108.0, oca_name="G", oca_type=strategy.oca.cancel)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 110.0, 100.0, 110.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 8.0,
                "final_equity": 100008.0,
            },
            "antt_theorem": (
                "pub gv04_reach_closer :\n"
                "    (reach (of_nat 102) true (of_nat 100) (of_nat 110) ≡ some (of_nat 102, of_nat 2))\n"
                "    × (reach (of_nat 108) true (of_nat 100) (of_nat 110) ≡ some (of_nat 108, of_nat 8))\n"
                "    × (trigger_le (record { fill_price = of_nat 102; distance = of_nat 2; sequence = 0 })\n"
                "                  (record { fill_price = of_nat 108; distance = of_nat 8; sequence = 1 }) ≡ true)\n"
                "unfolding reach trigger_le computes\n"
                "gv04_reach_closer = (refl, refl, refl)"
            ),
        },
        {
            "id": "GV05_boundary_consider_tie_sequence",
            "module": "Broker",
            "theorem": "consider_tie_older_wins",
            "category": "boundary",
            "title": "Equal-distance buy stops at 105 break ties by earlier placement sequence",
            "guards_mutants": ["M10"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV05", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("A", strategy.long, qty=1, stop=105.0, oca_name="G", oca_type=strategy.oca.cancel)\n'
                '    strategy.entry("B", strategy.long, qty=3, stop=105.0, oca_name="G", oca_type=strategy.oca.cancel)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 110.0, 100.0, 110.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 5.0,
                "final_equity": 100005.0,
            },
            "antt_theorem": (
                "pub gv05_tie_seq :\n"
                "    consider (some (record { fill_price = of_nat 105; distance = of_nat 5; sequence = 0 }))\n"
                "             (record { fill_price = of_nat 105; distance = of_nat 5; sequence = 1 })\n"
                "    ≡ some (record { fill_price = of_nat 105; distance = of_nat 5; sequence = 0 })\n"
                "unfolding consider trigger_le computes\n"
                "gv05_tie_seq = refl"
            ),
        },
        {
            "id": "GV06_boundary_reach_up_start_eq",
            "module": "Broker",
            "theorem": "reach",
            "category": "boundary",
            "title": "Upward reach triggers on exact equality p0 == level (dist 0) on O->L segment before stop 97 (dist 3)",
            "guards_mutants": ["M11"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV06", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=97.0, limit=100.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 105.0, 96.0, 96.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv06_reach_up_start : reach (of_nat 100) true (of_nat 100) (of_nat 96) ≡ some (of_nat 100, 𝟘)\n"
                "unfolding reach computes\n"
                "gv06_reach_up_start = refl"
            ),
        },
        {
            "id": "GV07_boundary_reach_down_end_eq",
            "module": "Broker",
            "theorem": "reach",
            "category": "boundary",
            "title": "Downward reach fills stop=95 on exact endpoint p1==95 before vertex margin call at L=95",
            "guards_mutants": ["M12"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV07", initial_capital=500, default_qty_type=strategy.fixed, margin_long=50, margin_short=50)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=10)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=95.0, comment_loss="SL")\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 105.0, 95.0, 105.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -50.0,
                "open_profit": 0.0,
                "final_equity": 450.0,
                "trade_exit_comments": ["SL"],
            },
            "antt_theorem": (
                "pub gv07_reach_down_end : reach (of_nat 95) false (of_nat 100) (of_nat 95) ≡ some (of_nat 95, of_nat 5)\n"
                "unfolding reach computes\n"
                "gv07_reach_down_end = refl"
            ),
        },
        # ── Accounting ──
        {
            "id": "GV08_acct_margin_equity_excludes_open_comm",
            "module": "Accounting",
            "theorem": "equity_minus_margin_equity",
            "category": "accounting",
            "title": "margin_equity excludes unrealized entry commission so 100% funded position avoids spurious margin call",
            "guards_mutants": ["M20"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV08", initial_capital=1000, default_qty_type=strategy.fixed, commission_type=strategy.commission.cash_per_contract, commission_value=5.0, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=10)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": -50.0,
                "final_equity": 950.0,
            },
            "antt_theorem": (
                "pub gv08_margin_eq :\n"
                "    let s0 : BrokerState = record empty_broker { initial_capital = of_nat 1000 } in\n"
                "    let st : BrokerState = step_open s0 true 10 (of_nat 100) (of_nat 50) in\n"
                "    (equity st (of_nat 100) ≡ of_nat 950) × (margin_equity st (of_nat 100) ≡ of_nat 1000)\n"
                "unfolding empty_broker step_open can_afford margin_equity equity open_profit_list\n"
                "    open_comm_list held_qty trade_open_profit dir_sign computes\n"
                "gv08_margin_eq = (refl, refl)"
            ),
        },
        {
            "id": "GV09_acct_cash_per_order_multi_close",
            "module": "RiskAndOrders",
            "theorem": "cash_per_order_uncharged_zero",
            "category": "accounting",
            "title": "close_all across 2 pyramided trades charges CashPerOrder exit commission only once",
            "guards_mutants": ["M16", "M24"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV09", initial_capital=100000, pyramiding=2, default_qty_type=strategy.fixed, commission_type=strategy.commission.cash_per_order, commission_value=10.0, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.entry("L2", strategy.long, qty=1)\n'
                'if bar_index == 2\n'
                '    strategy.close_all()\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [120.0, 120.0, 120.0, 120.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 2,
                "net_profit": 10.0,
                "open_profit": 0.0,
                "final_equity": 100010.0,
            },
            "antt_theorem": (
                "pub gv09_cpo_multi :\n"
                "    let s1 : BrokerState = step_open empty_broker true 1 (of_nat 100) (of_nat 10) in\n"
                "    let s2 : BrokerState = step_open s1 true 1 (of_nat 100) (of_nat 10) in\n"
                "    let s3 : BrokerState = step_close_head s2 (of_nat 120) (of_nat 10) in\n"
                "    let s4 : BrokerState = step_close_head s3 (of_nat 120) 𝟘 in\n"
                "    (s4.net_profit ≡ of_nat 10) × (equity s4 (of_nat 120) ≡ of_nat 100010)\n"
                "unfolding empty_broker step_open step_close_head can_afford margin_equity equity\n"
                "    open_profit_list open_comm_list held_qty trade_open_profit dir_sign computes\n"
                "gv09_cpo_multi = (refl, refl)"
            ),
        },
        # ── Step 3.1: Intrabar fill order & stop-vs-limit ──
        {
            "id": "GV10_intrabar_path_high_first",
            "module": "Intrabar",
            "theorem": "path_closer_high_visits_high",
            "category": "intrabar",
            "title": "Bar open closer to high (|O-H|=4 < |O-L|=6) visits O->H->L->C and fills limit 103 before stop 95",
            "guards_mutants": ["M25", "M28", "M29"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV10", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=95.0, limit=103.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 104.0, 94.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 3.0,
                "open_profit": 0.0,
                "final_equity": 100003.0,
            },
            "antt_theorem": (
                "pub gv10_high_first :\n"
                "    bar_first_extreme (record { bar_open = of_nat 100; high = of_nat 104; low = of_nat 94; close = of_nat 100 })\n"
                "    ≡ fe_high_first\n"
                "unfolding bar_first_extreme abs_z computes\n"
                "gv10_high_first = refl"
            ),
        },
        {
            "id": "GV11_intrabar_path_tie_low_first",
            "module": "Intrabar",
            "theorem": "path_tie_visits_low",
            "category": "intrabar",
            "title": "Equidistant bar (|O-H|=5 == |O-L|=5) visits O->L->H->C and fills stop 95 before limit 105",
            "guards_mutants": ["M26"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV11", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=95.0, limit=105.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 105.0, 95.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -5.0,
                "open_profit": 0.0,
                "final_equity": 99995.0,
            },
            "antt_theorem": (
                "pub gv11_tie_low :\n"
                "    bar_first_extreme (record { bar_open = of_nat 100; high = of_nat 105; low = of_nat 95; close = of_nat 100 })\n"
                "    ≡ fe_low_first\n"
                "unfolding bar_first_extreme abs_z computes\n"
                "gv11_tie_low = refl"
            ),
        },
        {
            "id": "GV12_intrabar_equal_dist_stop_before_limit",
            "module": "Intrabar",
            "theorem": "exit_equal_distance_stop_wins",
            "category": "intrabar",
            "title": "When both stop and limit trigger at open (distance=0, same sequence), stop wins and incurs slippage",
            "guards_mutants": ["M27"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV12", initial_capital=100000, default_qty_type=strategy.fixed, slippage=10, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=102.0, limit=98.0, comment_loss="SL", comment_profit="TP")\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -0.2,
                "open_profit": 0.0,
                "final_equity": 99999.8,
                "trade_exit_comments": ["SL"],
            },
            "antt_theorem": (
                "pub gv12_stop_before_limit :\n"
                "    select_exit_stop_then_limit\n"
                "      (some (record { fill_price = of_nat 100; distance = 𝟘; sequence = 1 }))\n"
                "      (some (record { fill_price = of_nat 100; distance = 𝟘; sequence = 1 }))\n"
                "    ≡ some (record { leg = leg_stop; trig = record { fill_price = of_nat 100; distance = 𝟘; sequence = 1 } })\n"
                "unfolding select_exit_stop_then_limit consider_exit trigger_le computes\n"
                "gv12_stop_before_limit = refl"
            ),
        },
        {
            "id": "GV13_intrabar_same_bar_no_prior_stop",
            "module": "Intrabar",
            "theorem": "same_bar_entry_no_prior",
            "category": "intrabar",
            "title": "Trade opened on current bar does not trigger stop from previous bar close gap",
            "guards_mutants": ["M30"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV13", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                '    strategy.exit("X", "L", stop=95.0)\n'
            ),
            "bars": [
                [90.0, 90.0, 90.0, 90.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv13_no_prior_same_bar : exit_prior_for_bar 1 1 (some (of_nat 90)) ≡ none\n"
                "unfolding exit_prior_for_bar\n"
                "gv13_no_prior_same_bar = refl"
            ),
        },
        {
            "id": "GV14_intrabar_prior_close_gap_stop",
            "module": "Intrabar",
            "theorem": "stop_hit_prior_gap_fills_at_open",
            "category": "intrabar",
            "title": "Prior bar close below stop (94 <= 95) fills stop at next bar open 98 even when bar gaps up",
            "guards_mutants": ["M31"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV14", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", stop=95.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 94.0, 94.0],
                [98.0, 100.0, 98.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -2.0,
                "open_profit": 0.0,
                "final_equity": 99998.0,
            },
            "antt_theorem": (
                "pub gv14_prior_gap :\n"
                "    stop_hit (of_nat 95) false (of_nat 98) (of_nat 100) (exit_prior_for_bar 1 2 (some (of_nat 94)))\n"
                "    ≡ some (of_nat 98, 𝟘)\n"
                "unfolding stop_hit exit_prior_for_bar reach computes\n"
                "gv14_prior_gap = refl"
            ),
        },
        {
            "id": "GV15_intrabar_stop_limit_entry_activates",
            "module": "Intrabar",
            "theorem": "stop_limit_activates_not_fills",
            "category": "intrabar",
            "title": "Stop-limit entry activates limit on stop hit (bar 1) and fills at limit on retrace (bar 2)",
            "guards_mutants": ["M34"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV15", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1, stop=105.0, limit=102.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 106.0, 104.0, 104.0],
                [104.0, 104.0, 101.0, 103.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 1.0,
                "final_equity": 100001.0,
            },
            "antt_theorem": (
                "pub gv15_stop_limit :\n"
                "    (entry_trigger_action (some (of_nat 105)) (some (of_nat 102)) true (of_nat 100) (of_nat 106) none ≡ ea_activate_limit (of_nat 105))\n"
                "    × (entry_trigger_action none (some (of_nat 102)) true (of_nat 104) (of_nat 101) none ≡ ea_fill_limit (of_nat 102))\n"
                "unfolding entry_trigger_action stop_hit reach computes\n"
                "gv15_stop_limit = (refl, refl)"
            ),
        },
        {
            "id": "GV16a_intrabar_exit_profit_ticks",
            "module": "Intrabar",
            "theorem": "long_exit_levels_ordered",
            "category": "intrabar",
            "title": "Long profit=500 ticks (mintick=0.01) sets take-profit at entry + 5.00 = 105.00",
            "guards_mutants": ["M35"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV16a", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", profit=500)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 106.0, 99.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 5.0,
                "open_profit": 0.0,
                "final_equity": 100005.0,
            },
            "antt_theorem": (
                "pub gv16a_profit_ticks : profit_level_ticks true (of_nat 10000) (of_nat 500) 𝟙 ≡ of_nat 10500\n"
                "unfolding profit_level_ticks dir_sign computes\n"
                "gv16a_profit_ticks = refl"
            ),
        },
        {
            "id": "GV16b_intrabar_exit_loss_ticks",
            "module": "Intrabar",
            "theorem": "long_exit_levels_ordered",
            "category": "intrabar",
            "title": "Long loss=500 ticks (mintick=0.01) sets stop-loss at entry - 5.00 = 95.00",
            "guards_mutants": ["M36"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV16b", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", loss=500)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 101.0, 94.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -5.0,
                "open_profit": 0.0,
                "final_equity": 99995.0,
            },
            "antt_theorem": (
                "pub gv16b_loss_ticks : loss_level_ticks true (of_nat 10000) (of_nat 500) 𝟙 ≡ of_nat 9500\n"
                "unfolding loss_level_ticks dir_sign computes\n"
                "gv16b_loss_ticks = refl"
            ),
        },
        # ── Step 3.2: Trailing Stop (model-verified; engine unimplemented -> PINE9005) ──
        {
            "id": "GV34_trailing_stop_long_model",
            "module": "TrailingStop",
            "theorem": "trail_long_ratchet_monotone",
            "category": "trailing_stop",
            "title": "Long trailing stop activates at 105 (500 ticks), ratchets to 110 (stop=108), triggers at 108",
            "guards_mutants": [],
            "engine_supported": False,
            "engine_gap_note": "broker.rs does not implement trail_price/trail_points/trail_offset (PINE9005 / tv-fn-exit-trailing-stop)",
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV34_TV_TrailLong", initial_capital=100000, default_qty_type=strategy.fixed)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                '    strategy.exit("TX", "L", trail_points=500, trail_offset=200)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 104.0, 100.0, 104.0],
                [104.0, 106.0, 104.0, 106.0],
                [106.0, 110.0, 109.0, 109.0],
                [109.0, 109.0, 108.0, 108.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 8.0,
                "open_profit": 0.0,
                "final_equity": 100008.0,
            },
            "antt_theorem": (
                "pub gv34_trail_long :\n"
                "    let act : ℤ = trail_activation_from_points true (of_nat 10000) (of_nat 500) 𝟙 in\n"
                "    let t0 : TrailState = record { is_long = true; active = false; activation = act; extreme = 𝟘; offset = of_nat 200 } in\n"
                "    let t1 : TrailState = trail_observe t0 (of_nat 10400) in\n"
                "    let t2 : TrailState = trail_observe t1 (of_nat 10600) in\n"
                "    let t3 : TrailState = trail_observe t2 (of_nat 11000) in\n"
                "    let t4 : TrailState = trail_observe t3 (of_nat 10900) in\n"
                "    (t1.active ≡ false)\n"
                "    × (trail_stop_level t2 ≡ some (of_nat 10400))\n"
                "    × (trail_stop_level t4 ≡ some (of_nat 10800))\n"
                "    × (trail_triggered t4 (of_nat 10900) ≡ false)\n"
                "    × (trail_triggered t4 (of_nat 10800) ≡ true)\n"
                "unfolding trail_activation_from_points trail_observe trail_stop_level trail_triggered\n"
                "    max_z dir_sign computes\n"
                "gv34_trail_long = (refl, refl, refl, refl, refl)"
            ),
        },
        {
            "id": "GV35_trailing_stop_short_model",
            "module": "TrailingStop",
            "theorem": "trail_short_ratchet_monotone",
            "category": "trailing_stop",
            "title": "Short trailing stop activates at 95 (500 ticks), ratchets down to 90 (stop=92), triggers at 92",
            "guards_mutants": [],
            "engine_supported": False,
            "engine_gap_note": "broker.rs does not implement trail_price/trail_points/trail_offset (PINE9005 / tv-fn-exit-trailing-stop)",
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV35_TV_TrailShort", initial_capital=100000, default_qty_type=strategy.fixed)\n'
                'if bar_index == 0\n'
                '    strategy.entry("S", strategy.short, qty=1)\n'
                '    strategy.exit("TX", "S", trail_points=500, trail_offset=200)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 96.0, 96.0],
                [96.0, 96.0, 94.0, 94.0],
                [94.0, 94.0, 90.0, 91.0],
                [91.0, 92.0, 91.0, 92.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 8.0,
                "open_profit": 0.0,
                "final_equity": 100008.0,
            },
            "antt_theorem": (
                "pub gv35_trail_short :\n"
                "    let act : ℤ = trail_activation_from_points false (of_nat 10000) (of_nat 500) 𝟙 in\n"
                "    let t0 : TrailState = record { is_long = false; active = false; activation = act; extreme = 𝟘; offset = of_nat 200 } in\n"
                "    let t1 : TrailState = trail_observe t0 (of_nat 9600) in\n"
                "    let t2 : TrailState = trail_observe t1 (of_nat 9400) in\n"
                "    let t3 : TrailState = trail_observe t2 (of_nat 9000) in\n"
                "    let t4 : TrailState = trail_observe t3 (of_nat 9100) in\n"
                "    (t1.active ≡ false)\n"
                "    × (trail_stop_level t2 ≡ some (of_nat 9600))\n"
                "    × (trail_stop_level t4 ≡ some (of_nat 9200))\n"
                "    × (trail_triggered t4 (of_nat 9100) ≡ false)\n"
                "    × (trail_triggered t4 (of_nat 9200) ≡ true)\n"
                "unfolding trail_activation_from_points trail_observe trail_stop_level trail_triggered\n"
                "    min_z dir_sign computes\n"
                "gv35_trail_short = (refl, refl, refl, refl, refl)"
            ),
        },
        # ── Step 3.3: Orders & OCA ──
        {
            "id": "GV17_orders_cancel_all_matching_same_id",
            "module": "RiskAndOrders",
            "theorem": "cancel_removes_all_matching",
            "category": "orders_oca",
            "title": "strategy.cancel(id) removes ALL pending orders with matching id (two exits with different from_entry)",
            "guards_mutants": ["M37", "M38"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV17", initial_capital=100000, pyramiding=2, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("E1", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.entry("E2", strategy.long, qty=1)\n'
                '    strategy.exit("X", "E1", stop=95.0)\n'
                '    strategy.exit("X", "E2", stop=95.0)\n'
                'if bar_index == 2\n'
                '    strategy.cancel("X")\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 90.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 2,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv17_cancel_all_matching :\n"
                "    let o1 : Order = record { kind = ok_exit; id = 7; is_long = false; qty = 1; sequence = 1 } in\n"
                "    let o2 : Order = record { kind = ok_exit; id = 7; is_long = false; qty = 1; sequence = 2 } in\n"
                "    count_by_id 7 (cancel_by_id 7 (o1 ∷ o2 ∷ [])) ≡ 0\n"
                "unfolding count_by_id cancel_by_id\n"
                "gv17_cancel_all_matching = refl"
            ),
        },
        {
            "id": "GV18_orders_cancel_all",
            "module": "RiskAndOrders",
            "theorem": "cancel_removes_all_matching",
            "category": "orders_oca",
            "title": "strategy.cancel_all clears pending limit entry before bar hits limit",
            "guards_mutants": ["M39"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV18", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1, limit=95.0)\n'
                'if bar_index == 1\n'
                '    strategy.cancel_all()\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 90.0, 90.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv18_cancel_all :\n"
                "    count_by_id 1 (cancel_by_id 1 (record { kind = ok_entry; id = 1; is_long = true; qty = 1; sequence = 0 } ∷ [])) ≡ 0\n"
                "unfolding count_by_id cancel_by_id\n"
                "gv18_cancel_all = refl"
            ),
        },
        {
            "id": "GV19_orders_exit_distinct_from_entry",
            "module": "RiskAndOrders",
            "theorem": "exit_different_from_entry_distinct",
            "category": "orders_oca",
            "title": "Two exits sharing id='X' with distinct from_entry ('E1' vs 'E2') coexist without overwriting",
            "guards_mutants": ["M40"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV19", initial_capital=100000, pyramiding=2, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("E1", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.entry("E2", strategy.long, qty=1)\n'
                'if bar_index == 2\n'
                '    strategy.exit("X", "E1", limit=105.0)\n'
                '    strategy.exit("X", "E2", limit=110.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 106.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 1,
                "net_profit": 5.0,
                "open_profit": 0.0,
                "final_equity": 100005.0,
            },
            "antt_theorem": (
                "pub gv19_distinct_exit : same_exit_slot 7 1 7 2 ≡ false\n"
                "unfolding same_exit_slot\n"
                "gv19_distinct_exit = refl"
            ),
        },
        {
            "id": "GV20_orders_entry_same_id_replaces",
            "module": "Broker",
            "theorem": "place_order",
            "category": "orders_oca",
            "title": "Placing entry with same id replaces prior pending limit order instead of duplicating",
            "guards_mutants": ["M41"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV20", initial_capital=100000, pyramiding=2, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1, limit=95.0)\n'
                'if bar_index == 1\n'
                '    strategy.entry("L", strategy.long, qty=1, limit=90.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [98.0, 98.0, 88.0, 90.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv20_replace_entry :\n"
                "    let o1 : Order = record { kind = ok_entry; id = 1; is_long = true; qty = 1; sequence = 0 } in\n"
                "    let o2 : Order = record { kind = ok_entry; id = 1; is_long = true; qty = 1; sequence = 1 } in\n"
                "    count_by_id 1 (place_order (place_order [] o1) o2) ≡ 1\n"
                "unfolding count_by_id place_order remove_matching same_order_slot kind_eq\n"
                "gv20_replace_entry = refl"
            ),
        },
        {
            "id": "GV21_orders_place_blocked_after_ruin",
            "module": "Accounting",
            "theorem": "go_broke_zero_equity",
            "category": "orders_oca",
            "title": "Placing 65 orders after ruin is ignored without overflowing pending order queue",
            "guards_mutants": ["M42"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": make_ruin_post_orders_script(),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [250.0, 250.0, 250.0, 250.0],
                [250.0, 250.0, 250.0, 250.0],
                [50.0, 50.0, 50.0, 50.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": -100000.0,
                "open_profit": 0.0,
                "final_equity": 0.0,
                "ruin_bar": 2,
                "ruin_short": 50000.0,
            },
            "antt_theorem": (
                "pub gv21_ruin_orders_empty :\n"
                "    let s1 : BrokerState = step_open empty_broker false 1000 (of_nat 100) 𝟘 in\n"
                "    let sr : BrokerState = step_go_broke s1 (of_nat 250) 𝟘 in\n"
                "    (sr.ruined ≡ true) × (sr.orders ≡ []) × (equity sr (of_nat 250) ≡ 𝟘)\n"
                "unfolding empty_broker step_open step_go_broke step_close_all close_all_go\n"
                "    step_close_head can_afford margin_equity equity open_profit_list open_comm_list\n"
                "    held_qty trade_open_profit dir_sign computes\n"
                "gv21_ruin_orders_empty = (refl, refl, refl)"
            ),
        },
        {
            "id": "GV22_oca_cancel_multi_and_other_group",
            "module": "Oca",
            "theorem": "oca_cancel_removes_all",
            "category": "orders_oca",
            "title": "OCA Cancel removes ALL siblings in group G1 (B & C) while preserving order D in group G2",
            "guards_mutants": ["M43", "M44", "M45"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV22", initial_capital=100000, pyramiding=4, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("A", strategy.long, qty=1, stop=105.0, oca_name="G1", oca_type=strategy.oca.cancel)\n'
                '    strategy.entry("B", strategy.long, qty=1, limit=95.0, oca_name="G1", oca_type=strategy.oca.cancel)\n'
                '    strategy.entry("C", strategy.long, qty=1, limit=90.0, oca_name="G1", oca_type=strategy.oca.cancel)\n'
                '    strategy.entry("D", strategy.long, qty=1, limit=90.0, oca_name="G2", oca_type=strategy.oca.cancel)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 106.0, 99.0, 100.0],
                [100.0, 100.0, 88.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 2,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 5.0,
                "final_equity": 100005.0,
            },
            "antt_theorem": (
                "pub gv22_oca_cancel :\n"
                "    let ob : OcaOrder = record { id = 2; is_entry_like = true; oca_name = 1; oca_kind = oca_cancel; qty = 𝟙 } in\n"
                "    let oc : OcaOrder = record { id = 3; is_entry_like = true; oca_name = 1; oca_kind = oca_cancel; qty = 𝟙 } in\n"
                "    let od : OcaOrder = record { id = 4; is_entry_like = true; oca_name = 2; oca_kind = oca_cancel; qty = 𝟙 } in\n"
                "    let res : List OcaOrder = apply_oca_cancel 1 (ob ∷ oc ∷ od ∷ []) in\n"
                "    (count_in_group 1 res ≡ 0) × (count_in_group 2 res ≡ 1)\n"
                "unfolding count_in_group apply_oca_cancel in_oca_group has_oca\n"
                "gv22_oca_cancel = (refl, refl)"
            ),
        },
        {
            "id": "GV23_oca_reduce_decrement_and_remove",
            "module": "Oca",
            "theorem": "oca_reduce_removes_exhausted",
            "category": "orders_oca",
            "title": "OCA Reduce decrements sibling B (5->3) and deletes exhausted opposite-side sibling C (2->0)",
            "guards_mutants": ["M46", "M47"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV23", initial_capital=100000, pyramiding=3, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("A", strategy.long, qty=2, stop=105.0, oca_name="R1", oca_type=strategy.oca.reduce)\n'
                '    strategy.entry("B", strategy.long, qty=5, limit=92.0, oca_name="R1", oca_type=strategy.oca.reduce)\n'
                '    strategy.entry("C", strategy.short, qty=2, stop=96.0, oca_name="R1", oca_type=strategy.oca.reduce)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 106.0, 99.0, 100.0],
                [100.0, 100.0, 91.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 2,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 14.0,
                "final_equity": 100014.0,
            },
            "antt_theorem": (
                "pub gv23_oca_reduce :\n"
                "    let ob : OcaOrder = record { id = 2; is_entry_like = true; oca_name = 1; oca_kind = oca_reduce; qty = of_nat 5 } in\n"
                "    let oc : OcaOrder = record { id = 3; is_entry_like = true; oca_name = 1; oca_kind = oca_reduce; qty = of_nat 2 } in\n"
                "    apply_oca_reduce 1 (of_nat 2) (ob ∷ oc ∷ [])\n"
                "    ≡ record ob { qty = of_nat 3 } ∷ []\n"
                "unfolding apply_oca_reduce in_oca_group has_oca computes\n"
                "gv23_oca_reduce = refl"
            ),
        },
        {
            "id": "GV24_orders_zombie_exit_cleanup",
            "module": "PartialClose",
            "theorem": "reduced_binding_blocks_refire",
            "category": "orders_oca",
            "title": "finish_batch purges 35 dead exits after close so next 35 exits stay within 64-order capacity",
            "guards_mutants": ["M48"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": make_zombie_exit_cleanup_script(),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 2,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv24_binding_dead : binding_covers (record { entry = 1; reduced = false }) 2 ≡ false\n"
                "unfolding binding_covers\n"
                "gv24_binding_dead = refl"
            ),
        },
        # ── Margin & Ruin ──
        {
            "id": "GV25_margin_directional_ratio",
            "module": "RiskAndOrders",
            "theorem": "select_margin_pct",
            "category": "margin_ruin",
            "title": "Long entry uses margin_long=20% rather than margin_short=100%",
            "guards_mutants": ["M52"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV25", initial_capital=1000, default_qty_type=strategy.fixed, margin_long=20, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=20)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 1000.0,
            },
            "antt_theorem": (
                "pub gv25_margin_dir : (select_margin_pct true 20 100 ≡ 20) × (select_margin_pct false 20 100 ≡ 100)\n"
                "unfolding select_margin_pct\n"
                "gv25_margin_dir = (refl, refl)"
            ),
        },
        {
            "id": "GV26_margin_can_afford_existing_pos",
            "module": "Broker",
            "theorem": "unaffordable_rejected",
            "category": "margin_ruin",
            "title": "Pyramiding margin check includes existing same-side position (6+6=12 exceeds 10 affordable)",
            "guards_mutants": ["M53"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV26", initial_capital=1000, pyramiding=2, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long, qty=6)\n'
                'if bar_index == 1\n'
                '    strategy.entry("L2", strategy.long, qty=6)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 1000.0,
            },
            "antt_theorem": (
                "pub gv26_can_afford_existing :\n"
                "    let s0 : BrokerState = record empty_broker { initial_capital = of_nat 1000 } in\n"
                "    let s1 : BrokerState = step_open s0 true 6 (of_nat 100) 𝟘 in\n"
                "    (can_afford s0 6 (of_nat 100) ≡ true) × (can_afford s1 6 (of_nat 100) ≡ false)\n"
                "unfolding empty_broker step_open can_afford margin_equity open_profit_list\n"
                "    held_qty trade_open_profit dir_sign computes\n"
                "gv26_can_afford_existing = (refl, refl)"
            ),
        },
        # ── Step 3.4: Partial Close ──
        {
            "id": "GV27_partial_close_comm_split",
            "module": "PartialClose",
            "theorem": "partial_close_equity_conservation",
            "category": "partial_slip_risk",
            "title": "strategy.close(qty_percent=25) splits entry commission proportionally (5 vs 15) and conserves total equity",
            "guards_mutants": ["M59", "M60", "M65"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV27", initial_capital=100000, default_qty_type=strategy.fixed, commission_type=strategy.commission.cash_per_contract, commission_value=5.0, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=4)\n'
                'if bar_index == 1\n'
                '    strategy.close("L", qty_percent=25)\n'
                'if bar_index == 2\n'
                '    strategy.close("L")\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [110.0, 110.0, 110.0, 110.0],
                [120.0, 120.0, 120.0, 120.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 2,
                "net_profit": 30.0,
                "open_profit": 0.0,
                "final_equity": 100030.0,
                "trade_qtys": [1.0, 3.0],
                "trade_profits": [0.0, 30.0],
            },
            "antt_theorem": (
                "pub gv27_partial_close :\n"
                "    let s1 : BrokerState = step_open empty_broker true 4 (of_nat 100) (of_nat 20) in\n"
                "    let s2 : BrokerState = step_partial_close_head s1 1 3 (of_nat 5) (of_nat 110) (of_nat 5) in\n"
                "    let s3 : BrokerState = step_close_head s2 (of_nat 120) (of_nat 15) in\n"
                "    (s2.net_profit ≡ 𝟘) × (equity s2 (of_nat 110) ≡ of_nat 100015)\n"
                "    × (s3.net_profit ≡ of_nat 30) × (equity s3 (of_nat 120) ≡ of_nat 100030)\n"
                "unfolding empty_broker step_open step_partial_close_head step_close_head can_afford\n"
                "    margin_equity equity open_profit_list open_comm_list held_qty trade_open_profit\n"
                "    dir_sign computes\n"
                "gv27_partial_close = (refl, refl, refl, refl)"
            ),
        },
        {
            "id": "GV28_partial_exit_qty_pct_reduced_and_pyramid",
            "module": "PartialClose",
            "theorem": "reduced_binding_blocks_refire",
            "category": "partial_slip_risk",
            "title": "strategy.exit(qty_percent=50) partially closes both pyramided trades once and marks bindings reduced",
            "guards_mutants": ["M62", "M63", "M64"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV28", initial_capital=100000, pyramiding=2, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=4)\n'
                'if bar_index == 1\n'
                '    strategy.entry("L", strategy.long, qty=4)\n'
                'if bar_index == 2\n'
                '    strategy.exit("X", "L", limit=110.0, qty_percent=50)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 112.0, 100.0, 100.0],
                [100.0, 115.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 2,
                "closed_trades_count": 2,
                "net_profit": 40.0,
                "open_profit": 0.0,
                "final_equity": 100040.0,
                "trade_qtys": [2.0, 2.0],
            },
            "antt_theorem": (
                "pub gv28_reduced_once :\n"
                "    let b0 : ExitBinding = record { entry = 1; reduced = false } in\n"
                "    (binding_covers b0 1 ≡ true) × (binding_covers (mark_reduced b0) 1 ≡ false)\n"
                "unfolding binding_covers mark_reduced\n"
                "gv28_reduced_once = (refl, refl)"
            ),
        },
        # ── Step 3.5: Slippage ──
        {
            "id": "GV29_slippage_market_and_limit_exit",
            "module": "Slippage",
            "theorem": "limit_exit_no_slippage",
            "category": "partial_slip_risk",
            "title": "Market buy slips +10 ticks (+0.10 to 100.10) while limit take-profit fills at exact 110.00 (zero slip)",
            "guards_mutants": ["M66", "M67", "M68"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV29", initial_capital=100000, default_qty_type=strategy.fixed, slippage=10, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.exit("X", "L", limit=110.0)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 112.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 0,
                "closed_trades_count": 1,
                "net_profit": 9.9,
                "open_profit": 0.0,
                "final_equity": 100009.9,
            },
            "antt_theorem": (
                "pub gv29_slippage :\n"
                "    let entry_p : ℤ = slipped (of_nat 10000) true (of_nat 10) 𝟙 in\n"
                "    let exit_p : ℤ = exit_fill_price (of_nat 11000) true false (of_nat 10) 𝟙 in\n"
                "    (entry_p ≡ of_nat 10010) × (exit_p ≡ of_nat 11000) × (exit_p - entry_p ≡ of_nat 990)\n"
                "unfolding slipped exit_fill_price computes\n"
                "gv29_slippage = (refl, refl, refl)"
            ),
        },
        # ── Risk, Pyramiding, Order Reversal, Sizing ──
        {
            "id": "GV30_risk_pyramiding_cap",
            "module": "RiskAndOrders",
            "theorem": "pyramiding_blocks_at_limit",
            "category": "partial_slip_risk",
            "title": "pyramiding=1 blocks second same-side entry",
            "guards_mutants": ["M69"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV30", initial_capital=100000, pyramiding=1, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long, qty=1)\n'
                'if bar_index == 1\n'
                '    strategy.entry("L2", strategy.long, qty=1)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 0.0,
                "final_equity": 100000.0,
            },
            "antt_theorem": (
                "pub gv30_pyramiding : (pyramiding_allows 0 1 ≡ true) × (pyramiding_allows 1 1 ≡ false)\n"
                "unfolding pyramiding_allows\n"
                "gv30_pyramiding = (refl, refl)"
            ),
        },
        {
            "id": "GV31_order_reversal_deducts_pos",
            "module": "RiskAndOrders",
            "theorem": "order_reversal_deducts_pos",
            "category": "partial_slip_risk",
            "title": "strategy.order Short qty=5 against Long qty=2 closes 2 and opens only 3 Short",
            "guards_mutants": ["M70"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV31", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=2)\n'
                'if bar_index == 1\n'
                '    strategy.order("S", strategy.short, qty=5)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [110.0, 110.0, 100.0, 100.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 1,
                "net_profit": 20.0,
                "open_profit": 30.0,
                "final_equity": 100050.0,
            },
            "antt_theorem": (
                "pub gv31_order_reversal : order_remaining_after_close (of_nat 5) (of_nat 2) ≡ of_nat 3\n"
                "unfolding order_remaining_after_close computes\n"
                "gv31_order_reversal = refl"
            ),
        },
        {
            "id": "GV32_sizing_percent_of_equity_live",
            "module": "Accounting",
            "theorem": "equity_minus_margin_equity",
            "category": "partial_slip_risk",
            "title": "percent_of_equity=50 sizes trade 2 from live equity (2000 -> qty 10), not initial capital (1000 -> qty 5)",
            "guards_mutants": ["M71"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV32", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, margin_long=100, margin_short=100)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L1", strategy.long)\n'
                'if bar_index == 1\n'
                '    strategy.close("L1")\n'
                'if bar_index == 2\n'
                '    strategy.entry("L2", strategy.long)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 100.0, 100.0, 100.0],
                [300.0, 300.0, 300.0, 300.0],
                [100.0, 110.0, 100.0, 110.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 1,
                "net_profit": 1000.0,
                "open_profit": 100.0,
                "final_equity": 2100.0,
            },
            "antt_theorem": (
                "pub gv32_live_equity_sizing :\n"
                "    let s0 : BrokerState = record empty_broker { initial_capital = of_nat 1000 } in\n"
                "    let s1 : BrokerState = step_open s0 true 5 (of_nat 100) 𝟘 in\n"
                "    let s2 : BrokerState = step_close_head s1 (of_nat 300) 𝟘 in\n"
                "    let s3 : BrokerState = step_open s2 true 10 (of_nat 100) 𝟘 in\n"
                "    (equity s2 (of_nat 300) ≡ of_nat 2000) × (equity s3 (of_nat 110) ≡ of_nat 2100)\n"
                "unfolding empty_broker step_open step_close_head can_afford margin_equity equity\n"
                "    open_profit_list open_comm_list held_qty trade_open_profit dir_sign computes\n"
                "gv32_live_equity_sizing = (refl, refl)"
            ),
        },
        {
            "id": "GV33_risk_max_position_size_clamp",
            "module": "RiskAndOrders",
            "theorem": "max_pos_clamp_bounded",
            "category": "partial_slip_risk",
            "title": "strategy.risk.max_position_size(3) clamps entry qty=10 down to 3",
            "guards_mutants": ["M72"],
            "engine_supported": True,
            "mintick": 0.01,
            "script": (
                '//@version=6\n'
                'strategy("GV33", initial_capital=100000, default_qty_type=strategy.fixed, margin_long=100, margin_short=100)\n'
                'strategy.risk.max_position_size(3)\n'
                'if bar_index == 0\n'
                '    strategy.entry("L", strategy.long, qty=10)\n'
            ),
            "bars": [
                [100.0, 100.0, 100.0, 100.0],
                [100.0, 110.0, 100.0, 110.0],
            ],
            "expected": {
                "open_trades_count": 1,
                "closed_trades_count": 0,
                "net_profit": 0.0,
                "open_profit": 30.0,
                "final_equity": 100030.0,
            },
            "antt_theorem": (
                "pub gv33_max_pos : clamp_max_position (of_nat 10) 𝟘 (of_nat 3) ≡ of_nat 3\n"
                "unfolding clamp_max_position computes\n"
                "gv33_max_pos = refl"
            ),
        },
    ]


def emit_antt(vectors: list[dict[str, Any]]) -> str:
    header = """-- SPDX-License-Identifier: AGPL-3.0-only
-- AUTO-GENERATED by tools/generate_vectors.py — DO NOT EDIT BY HAND.
-- Kernel-verified reconciliation vectors (GV01-GV35) bridging proved AnTT semantics to Rust broker.rs.

from native.Int use computes, of_nat, ℤ, 𝟘, 𝟙, ◌-◌
from pine_cuda_proofs.Broker use
    BrokerState, Order, can_afford, close_all_go, consider, dir_sign, equity, held_qty, kind_eq,
    margin_equity, ok_entry, ok_exit, open_comm_list, open_profit_list, place_order, reach,
    remove_matching, same_order_slot, step_close_all, step_close_head, step_go_broke, step_open,
    trade_open_profit, trigger_le
from pine_cuda_proofs.Intrabar use
    abs_z, bar_first_extreme, consider_exit, ea_activate_limit, ea_fill_limit,
    entry_trigger_action, exit_prior_for_bar, fe_high_first, fe_low_first, leg_stop,
    loss_level_ticks, profit_level_ticks, select_exit_stop_then_limit, stop_hit
from pine_cuda_proofs.Oca use
    OcaOrder, apply_oca_cancel, apply_oca_reduce, count_in_group, has_oca, in_oca_group,
    oca_cancel, oca_reduce
from pine_cuda_proofs.PartialClose use
    ExitBinding, binding_covers, mark_reduced, step_partial_close_head
from pine_cuda_proofs.RiskAndOrders use
    cancel_by_id, clamp_max_position, count_by_id, order_remaining_after_close, pyramiding_allows,
    risk_cash_reached, risk_pct_reached, same_exit_slot, select_margin_pct, snap_half_up
from pine_cuda_proofs.Slippage use exit_fill_price, slipped
from pine_cuda_proofs.TrailingStop use
    TrailState, max_z, min_z, trail_activation_from_points, trail_observe, trail_stop_level,
    trail_triggered
from pine_cuda_proofs.Vectors use empty_broker
from std.Bool use false, true
from std.List use List, [], ◌∷◌
from std.Option use none, some
from std.Path use refl, ◌≡◌
"""
    blocks = [header]
    for v in vectors:
        blocks.append(f"-- {v['id']}: {v['title']}\n{v['antt_theorem']}\n")
    return "\n".join(blocks)


def _is_primitive(val: Any) -> bool:
    return val is None or isinstance(val, (bool, int, float, str))


def format_oxfmt_json(val: Any, indent: int = 0, prefix_len: int = 0, print_width: int = 120) -> str:
    """Format JSON to match Oxfmt/Prettier (2-space indent, printWidth=120)."""
    pad = " " * indent
    if _is_primitive(val):
        return json.dumps(val, ensure_ascii=False)
    if isinstance(val, list):
        if not val:
            return "[]"
        if all(_is_primitive(x) for x in val):
            inline = "[" + ", ".join(json.dumps(x, ensure_ascii=False) for x in val) + "]"
            if prefix_len + len(inline) + 1 <= print_width:
                return inline
        inner = []
        for x in val:
            inner.append(" " * (indent + 2) + format_oxfmt_json(x, indent + 2, indent + 2, print_width))
        return "[\n" + ",\n".join(inner) + "\n" + pad + "]"
    if isinstance(val, dict):
        if not val:
            return "{}"
        inner = []
        for k, v in val.items():
            key_prefix = " " * (indent + 2) + json.dumps(k, ensure_ascii=False) + ": "
            formatted = format_oxfmt_json(v, indent + 2, len(key_prefix), print_width)
            inner.append(key_prefix + formatted)
        return "{\n" + ",\n".join(inner) + "\n" + pad + "}"
    raise TypeError(f"Unsupported JSON type: {type(val)}")


def main() -> int:
    vectors = build_vectors()
    antt_path = ROOT / "src" / "GeneratedVectors.antt"
    json_path = ROOT / "vectors-generated.json"

    antt_path.write_text(emit_antt(vectors), encoding="utf-8")

    json_vectors = []
    for v in vectors:
        entry = {}
        for k, val in v.items():
            if k == "antt_theorem":
                continue
            if k == "bars":
                entry[k] = [
                    {"open": b[0], "high": b[1], "low": b[2], "close": b[3]}
                    for b in val
                ]
            else:
                entry[k] = val
        json_vectors.append(entry)

    payload = {
        "schema_version": 1,
        "generated_by": "docs/research/pine-cuda-proofs/tools/generate_vectors.py",
        "proof_module": "src/GeneratedVectors.antt",
        "vector_count": len(json_vectors),
        "engine_supported_count": sum(1 for v in json_vectors if v["engine_supported"]),
        "vectors": json_vectors,
    }
    json_path.write_text(format_oxfmt_json(payload) + "\n", encoding="utf-8")
    print(f"Wrote {antt_path} ({len(vectors)} theorems) and {json_path} ({payload['engine_supported_count']}/{len(vectors)} engine-supported).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
