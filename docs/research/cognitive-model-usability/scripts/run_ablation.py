# SPDX-License-Identifier: AGPL-3.0-only
"""UI element ablation study (Task 1 / H4) with 2,000-draw Parametric Monte Carlo Sensitivity Interval.

Evaluates the 12 pre-registered single-factor ablations (A01-A12) defined in
preregistration.md against the KATANAview defaultLayout() baseline at 1920x1080.
Reviewer #2 revisions:
  - M5: Panel-identity-aware SEEV & dynamic panel_rects geometry
  - M6: Transparent 2,000-draw Parametric Monte Carlo Sensitivity Interval covering Tier-1 & Tier-3
        parameters (including wm_overload_odds_mult, device_step_err_coeff,
        unconfirmed_destructive_mult, confirm_mitigation, hold_confirm_mitigation) plus +/-20%
        paired task-frequency jitter
  - M7: Explicit 'harmful_removal' classification when both execution time and error cost worsen,
        and transparent structural annotations for A09/A10 isomorphism and A12 zero-drift check
"""

from __future__ import annotations

import csv
import json
import math
from dataclasses import replace
from typing import Any

import numpy as np

from cognitive_model import (
    DATA_DIR,
    NEUROTYPICAL,
    CognitiveParams,
    build_katanaview_tasks,
    evaluate_task,
)


def compute_portfolio_metrics(
    ui_data: dict[str, Any],
    p: CognitiveParams,
    overrides: dict[str, Any] | None = None,
    freq_multipliers: np.ndarray | None = None,
) -> dict[str, float]:
    tasks = build_katanaview_tasks(ui_data, "default_layout_1920x1080", overrides)
    tot_w = 0.0
    w_time = 0.0
    w_err_cost = 0.0
    t05_delay = 0.0
    t05_miss60 = 0.0
    per_task: dict[str, dict[str, float]] = {}

    for idx, t in enumerate(tasks):
        ev = evaluate_task(t, p)
        per_task[t.task_id] = ev
        w_f = t.freq_per_hour * (float(freq_multipliers[idx]) if freq_multipliers is not None else 1.0)
        tot_w += w_f
        w_time += w_f * ev["total_time_s"]
        w_err_cost += w_f * ev["expected_error_cost"]
        if t.task_id == "T05":
            t05_delay = ev["seev_delay_s"]
            t05_miss60 = ev["seev_miss_60s"]

    return {
        "weighted_time_s": w_time / tot_w,
        "weighted_err_cost": w_err_cost / tot_w,
        "t05_delay_s": t05_delay,
        "t05_miss60": t05_miss60,
        "t16_err_cost": per_task["T16"]["expected_error_cost"],
        "t16_time_s": per_task["T16"]["total_time_s"],
        "t17_err_cost": per_task["T17"]["expected_error_cost"],
        "t17_time_s": per_task["T17"]["total_time_s"],
        "t12_err_cost": per_task["T12"]["expected_error_cost"],
        "t03_time_s": per_task["T03"]["total_time_s"],
        "t06_time_s": per_task["T06"]["total_time_s"],
    }


def sample_params(rng: np.random.Generator) -> tuple[CognitiveParams, np.ndarray]:
    """Sample one paired draw from Tier-1 empirical + Tier-3 engineering parameter uncertainty + +/-20% freq jitter."""
    seev_w = rng.dirichlet([0.30 * 40.0, 0.25 * 40.0, 0.20 * 40.0, 0.25 * 40.0])
    params = replace(
        NEUROTYPICAL,
        # Tier-1 empirical parameters
        t_key=float(np.clip(rng.normal(0.20, 0.03), 0.12, 0.30)),
        t_home=float(np.clip(rng.normal(0.40, 0.04), 0.30, 0.52)),
        t_mental=float(np.clip(rng.normal(1.35, 0.15), 0.95, 1.80)),
        fitts_tp=float(np.clip(rng.normal(4.72, 0.45), 3.50, 6.20)),
        sigma_motor_px=float(np.clip(rng.normal(6.90, 0.80), 4.50, 9.50)),
        expertise_alpha=float(rng.uniform(0.25, 0.75)),
        vs_st_slope=float(np.clip(rng.normal(0.029, 0.005), 0.015, 0.045)),
        vs_un_slope=float(np.clip(rng.normal(0.100, 0.015), 0.065, 0.140)),
        hh_slope=float(np.clip(rng.normal(0.069, 0.010), 0.045, 0.095)),
        wm_capacity=float(np.clip(rng.normal(4.0, 0.40), 3.0, 5.0)),
        # Tier-3 engineering-calibrated error & safety-gate parameters (expanded per M6)
        base_step_error=float(np.clip(rng.normal(0.015, 0.003), 0.007, 0.025)),
        wm_overload_odds_mult=float(np.clip(rng.normal(2.10, 0.30), 1.40, 3.00)),
        device_step_err_coeff=float(np.clip(rng.normal(0.30, 0.08), 0.12, 0.50)),
        mode_switch_error=float(np.clip(rng.normal(0.035, 0.007), 0.018, 0.055)),
        hotkey_conflict_error=float(np.clip(rng.normal(0.060, 0.012), 0.030, 0.095)),
        confirm_mitigation=float(np.clip(rng.normal(0.78, 0.06), 0.60, 0.90)),
        hold_confirm_mitigation=float(np.clip(rng.normal(0.94, 0.03), 0.84, 0.99)),
        unconfirmed_destructive_mult=float(rng.uniform(1.00, 1.50)),
        # SEEV parameters
        seev_s=float(seev_w[0]),
        seev_e=float(seev_w[1]),
        seev_x=float(seev_w[2]),
        seev_v=float(seev_w[3]),
        seev_beta=float(np.clip(rng.normal(5.5, 0.60), 4.0, 7.2)),
    )
    freq_jitter = rng.uniform(0.80, 1.20, size=20)
    return params, freq_jitter


def build_ablation_specs(ui_data: dict[str, Any]) -> list[dict[str, Any]]:
    layout = ui_data["default_layout_1920x1080"]
    p1, p2, p3, p4 = layout["panes"][0], layout["panes"][1], layout["panes"][2], layout["panes"][3]
    p3_dist = math.hypot(float(p3["cx"]) - float(p1["cx"]), float(p3["cy"]) - float(p1["cy"]))
    p4_dist = math.hypot(float(p4["cx"]) - float(p1["cx"]), float(p4["cy"]) - float(p1["cy"]))
    tb_n = int(layout["visible_topbar_controls_default"])

    return [
        {
            "ablation_id": "A01",
            "name_zh": "移除首屏 symbolDetails，将 p3 空间让给 positions（仓位表）",
            "target_tasks": "T03, T04, T20",
            "overrides": {
                "visible_panels": ["chart", "watchlist", "positions", "dom"],
                "tabbed_hidden": ["accounts"],
                "panel_rects": {"chart": p1, "watchlist": p2, "positions": p3, "dom": p4},
                "positions_dist_px": round(p3_dist, 1),
            },
        },
        {
            "ablation_id": "A02",
            "name_zh": "拆开右下角 [dom, accounts] 折叠页签（解除 accounts 隐藏）",
            "target_tasks": "T06, T05(clutter)",
            "overrides": {
                "visible_panels": ["chart", "watchlist", "symbolDetails", "dom", "accounts"],
                "tabbed_hidden": [],
                "panel_rects": {"chart": p1, "watchlist": p2, "symbolDetails": p3, "dom": p4, "accounts": p4},
                "accounts_dist_px": round(p4_dist, 1),
            },
        },
        {
            "ablation_id": "A03",
            "name_zh": "将 115 项 A 股分析工具快捷入口与主 + 面板目录分离（结构化核心目录）",
            "target_tasks": "T03, T04, T10, T18, T20",
            "overrides": {
                "add_menu_rows": 10,
                "add_menu_structured": True,
            },
        },
        {
            "ablation_id": "A04",
            "name_zh": "顶栏 RunCenterButton 补齐实时状态灯/徽标 + 策略停止接入持久 AlertToasts",
            "target_tasks": "T05",
            "overrides": {
                "run_center_badge": True,
                "engine_stop_toast": True,
            },
        },
        {
            "ablation_id": "A05",
            "name_zh": "移除顶栏 GlobalEstop 空态隐藏逻辑（常态常驻顶栏，保留 2s 长按）",
            "target_tasks": "T17 (+1 topbar control)",
            "overrides": {
                "estop_always_visible": True,
                "topbar_controls_n": tb_n + 1,
            },
        },
        {
            "ablation_id": "A06",
            "name_zh": "移除顶栏 TradeLockToggle（交易锁按钮）",
            "target_tasks": "T16, topbar scan",
            "overrides": {
                "trade_lock_visible": False,
                "topbar_controls_n": max(1, tb_n - 1),
            },
        },
        {
            "ablation_id": "A07",
            "name_zh": "移除 ESTOP_HOLD_MS=2000ms 长按防误触（改为单击立即急停）",
            "target_tasks": "T17",
            "overrides": {
                "estop_hold_ms": 0,
            },
        },
        {
            "ablation_id": "A08",
            "name_zh": "移除实盘默认下单/平仓确认弹窗（needsConfirm 改为默认关闭）",
            "target_tasks": "T02, T03, T08, T09, T10, T12",
            "overrides": {
                "live_confirm_default": False,
            },
        },
        {
            "ablation_id": "A09",
            "name_zh": "移除顶栏 DockBook（「拆分盘口」）按钮",
            "target_tasks": "topbar scan (T05, T16, T17, T19; isomorphic to A10)",
            "overrides": {
                "topbar_controls_n": max(1, tb_n - 1),
            },
        },
        {
            "ablation_id": "A10",
            "name_zh": "移除顶栏 WorkspaceQuickMenu（重复工作区快捷入口）",
            "target_tasks": "topbar scan (T05, T16, T17, T19; isomorphic to A09)",
            "overrides": {
                "topbar_controls_n": max(1, tb_n - 1),
            },
        },
        {
            "ablation_id": "A11",
            "name_zh": "消除 R 键跨作用域冲突（图表反手 vs DOM 恢复主动买卖）",
            "target_tasks": "T12",
            "overrides": {
                "r_hotkey_conflict": False,
            },
        },
        {
            "ablation_id": "A12",
            "name_zh": "移除图表静态只读账户标签（零漂移冒烟对照，wm 2->3 <= C_WM）",
            "target_tasks": "T08 (zero-drift smoke check)",
            "overrides": {
                "chart_account_badge_present": False,
            },
        },
    ]


def classify_ablation(
    dt_pct: float,
    dt_ci_lo: float,
    dt_ci_hi: float,
    de_pct: float,
    de_ci_lo: float,
    de_ci_hi: float,
    dl_pct: float,
    dl_ci_hi: float,
) -> str:
    """Apply pre-registered classification criteria + Reviewer #2 M7 harmful_removal distinction."""
    # 1. Necessary safety gate: error cost increases > +20% with 95% sensitivity interval > 0
    if de_pct > 20.0 and de_ci_lo > 0.0:
        return "necessary_safety_gate"

    # 2. Pure burden: improves time or detection latency materially (<= -2% & interval < 0) without worsening other axes
    improves_time = (dt_ci_hi < 0.0) and (dt_pct <= -2.0)
    improves_delay = (dl_ci_hi < 0.0) and (dl_pct <= -2.0)
    improves_err = (de_ci_hi < 0.0) and (de_pct <= -2.0)
    if (improves_time or improves_delay) and (dt_pct <= 0.0) and (de_pct <= 0.0) and (dl_pct <= 0.0):
        return "pure_burden"

    # 3. Null / negligible effect: all 3 absolute relative portfolio changes < 2%
    all_small = (abs(dt_pct) < 2.0) and (abs(de_pct) < 2.0) and (abs(dl_pct) < 2.0)
    if all_small:
        # Check if strictly harmful on both time and error (flag if non-negligible locally, else null_or_negligible)
        if dt_pct > 0.0 and de_pct > 0.0 and dl_pct >= 0.0 and (dt_ci_lo > 0.0 and de_ci_lo > 0.0):
            return "harmful_removal"
        return "null_or_negligible"

    # 4. Strictly harmful removal: worsens both time and error without improving latency (M7)
    if dt_pct > 0.0 and de_pct > 0.0 and dl_pct >= 0.0:
        return "harmful_removal"

    if improves_err and dt_pct <= 0.0 and dl_pct <= 0.0:
        return "risk_reduction_pure_burden"

    return "tradeoff_mixed"


def main() -> None:
    ui_data = json.loads((DATA_DIR / "katanaview-ui-extracted.json").read_text(encoding="utf-8"))
    specs = build_ablation_specs(ui_data)
    base_nom = compute_portfolio_metrics(ui_data, NEUROTYPICAL, None)

    rng = np.random.default_rng(20270103)
    n_draws = 2000
    mc_draws = [sample_params(rng) for _ in range(n_draws)]
    base_mc = [compute_portfolio_metrics(ui_data, bp, None, fj) for bp, fj in mc_draws]

    rows: list[dict[str, Any]] = []
    pure_burden_ids: list[str] = []
    safety_gate_ids: list[str] = []
    harmful_ids: list[str] = []
    null_ids: list[str] = []
    tradeoff_ids: list[str] = []

    for sp in specs:
        ab_nom = compute_portfolio_metrics(ui_data, NEUROTYPICAL, sp["overrides"])
        dt_s = ab_nom["weighted_time_s"] - base_nom["weighted_time_s"]
        de = ab_nom["weighted_err_cost"] - base_nom["weighted_err_cost"]
        dl_s = ab_nom["t05_delay_s"] - base_nom["t05_delay_s"]

        dt_pct = 100.0 * dt_s / base_nom["weighted_time_s"]
        de_pct = 100.0 * de / base_nom["weighted_err_cost"]
        dl_pct = 100.0 * dl_s / base_nom["t05_delay_s"]

        b_dt_s, b_de, b_dl_s = [], [], []
        b_dt_pct, b_de_pct, b_dl_pct = [], [], []
        for (bp, fj), bb in zip(mc_draws, base_mc):
            ab = compute_portfolio_metrics(ui_data, bp, sp["overrides"], fj)
            d_t = ab["weighted_time_s"] - bb["weighted_time_s"]
            d_e = ab["weighted_err_cost"] - bb["weighted_err_cost"]
            d_l = ab["t05_delay_s"] - bb["t05_delay_s"]
            b_dt_s.append(d_t)
            b_de.append(d_e)
            b_dl_s.append(d_l)
            b_dt_pct.append(100.0 * d_t / bb["weighted_time_s"])
            b_de_pct.append(100.0 * d_e / bb["weighted_err_cost"])
            b_dl_pct.append(100.0 * d_l / bb["t05_delay_s"])

        dt_ci = [float(np.percentile(b_dt_s, 2.5)), float(np.percentile(b_dt_s, 97.5))]
        de_ci = [float(np.percentile(b_de, 2.5)), float(np.percentile(b_de, 97.5))]
        dl_ci = [float(np.percentile(b_dl_s, 2.5)), float(np.percentile(b_dl_s, 97.5))]

        dt_pct_ci = [float(np.percentile(b_dt_pct, 2.5)), float(np.percentile(b_dt_pct, 97.5))]
        de_pct_ci = [float(np.percentile(b_de_pct, 2.5)), float(np.percentile(b_de_pct, 97.5))]
        dl_pct_ci = [float(np.percentile(b_dl_pct, 2.5)), float(np.percentile(b_dl_pct, 97.5))]

        cls = classify_ablation(
            dt_pct, dt_pct_ci[0], dt_pct_ci[1],
            de_pct, de_pct_ci[0], de_pct_ci[1],
            dl_pct, dl_pct_ci[1],
        )

        t16_err_ratio = ab_nom["t16_err_cost"] / base_nom["t16_err_cost"]
        t17_err_ratio = ab_nom["t17_err_cost"] / base_nom["t17_err_cost"]
        t12_err_ratio = ab_nom["t12_err_cost"] / base_nom["t12_err_cost"]

        if cls in ("pure_burden", "risk_reduction_pure_burden"):
            pure_burden_ids.append(sp["ablation_id"])
        elif cls == "necessary_safety_gate":
            safety_gate_ids.append(sp["ablation_id"])
        elif cls == "harmful_removal":
            harmful_ids.append(sp["ablation_id"])
        elif cls == "null_or_negligible":
            null_ids.append(sp["ablation_id"])
        else:
            tradeoff_ids.append(sp["ablation_id"])

        rows.append({
            "ablation_id": sp["ablation_id"],
            "name_zh": sp["name_zh"],
            "target_tasks": sp["target_tasks"],
            "delta_time_s": round(dt_s, 4),
            "delta_time_ci_lo_s": round(dt_ci[0], 4),
            "delta_time_ci_hi_s": round(dt_ci[1], 4),
            "delta_time_pct": round(dt_pct, 2),
            "delta_time_pct_ci_lo": round(dt_pct_ci[0], 2),
            "delta_time_pct_ci_hi": round(dt_pct_ci[1], 2),
            "delta_err_cost": round(de, 5),
            "delta_err_cost_ci_lo": round(de_ci[0], 5),
            "delta_err_cost_ci_hi": round(de_ci[1], 5),
            "delta_err_cost_pct": round(de_pct, 2),
            "delta_err_cost_pct_ci_lo": round(de_pct_ci[0], 2),
            "delta_err_cost_pct_ci_hi": round(de_pct_ci[1], 2),
            "delta_seev_delay_s": round(dl_s, 2),
            "delta_seev_delay_ci_lo_s": round(dl_ci[0], 2),
            "delta_seev_delay_ci_hi_s": round(dl_ci[1], 2),
            "delta_seev_delay_pct": round(dl_pct, 2),
            "t16_err_cost_ratio": round(t16_err_ratio, 2),
            "t17_err_cost_ratio": round(t17_err_ratio, 2),
            "t12_err_cost_ratio": round(t12_err_ratio, 2),
            "classification": cls,
        })

    out_csv = DATA_DIR / "ablation-results.csv"
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    strict_pure_burden = [
        r["ablation_id"]
        for r in rows
        if (
            r["delta_time_s"] <= 0.0
            and r["delta_err_cost"] <= 0.0
            and r["delta_seev_delay_s"] <= 0.0
            and (
                (r["delta_time_ci_hi_s"] < 0.0 and r["delta_time_pct"] <= -2.0)
                or (r["delta_seev_delay_ci_hi_s"] < 0.0 and r["delta_seev_delay_pct"] <= -2.0)
            )
        )
    ]
    strict_pure_burden_any_mag = [
        r["ablation_id"]
        for r in rows
        if (
            r["delta_time_s"] <= 0.0
            and r["delta_err_cost"] <= 0.0
            and r["delta_seev_delay_s"] <= 0.0
            and (r["delta_time_ci_hi_s"] < 0.0 or r["delta_seev_delay_ci_hi_s"] < 0.0)
        )
    ]
    h4_pass = (len(strict_pure_burden) >= 3) and (len(safety_gate_ids) >= 1)

    h4_json = {
        "baseline_1920x1080": {
            "weighted_time_s": round(base_nom["weighted_time_s"], 4),
            "weighted_err_cost": round(base_nom["weighted_err_cost"], 5),
            "t05_delay_s": round(base_nom["t05_delay_s"], 2),
        },
        "parametric_mc_draws": n_draws,
        "parametric_mc_sensitivity_scope": "Tier-1 empirical + Tier-3 calibration parameters (incl. wm_overload_odds_mult, device_step_err_coeff, unconfirmed_destructive_mult, confirm_mitigation, hold_confirm_mitigation) + +/-20% paired task-frequency jitter",
        "H4_ablation_pure_burden_vs_safety_gates": {
            "pure_burden_material_ge2pct": strict_pure_burden,
            "pure_burden_ci_only_any_magnitude": strict_pure_burden_any_mag,
            "necessary_safety_gates_gt20pct_err": safety_gate_ids,
            "harmful_removal": harmful_ids,
            "null_or_negligible": null_ids,
            "tradeoff_mixed": tradeoff_ids,
            "verdict": "SUPPORTED" if h4_pass else "FALSIFIED",
        },
    }
    (DATA_DIR / "hypothesis-tests-ablation.json").write_text(
        json.dumps(h4_json, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps(h4_json, indent=2, ensure_ascii=False))
    print("\nAblation summary table:")
    for r in rows:
        print(
            f"  {r['ablation_id']} [{r['classification']:22s}] "
            f"dT={r['delta_time_pct']:+6.2f}% ({r['delta_time_s']:+.3f}s) | "
            f"dE={r['delta_err_cost_pct']:+7.2f}% | "
            f"dL={r['delta_seev_delay_pct']:+6.2f}% ({r['delta_seev_delay_s']:+.1f}s) | {r['name_zh']}"
        )


if __name__ == "__main__":
    main()
