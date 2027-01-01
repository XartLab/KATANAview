# SPDX-License-Identifier: AGPL-3.0-only
"""Constrained multi-objective default workspace layout optimization (Task 2 / H5 & H6)
plus exact combined product-roadmap simulations (M11).

Reviewer #2 revisions implemented:
  - M5: Full dynamic split-tree panel_rects & chart_rect passed into cognitive_model.py,
        plus panel-identity-aware SEEV excluding runCenter self-distraction
  - M8: Explicit reporting of all 3 pre-registered H5 roles (speed_first,
        safety_supervision_first = min(0.5*n2+0.5*n3), atas_integrated_balanced) alongside
        supplemental practical variants (supervision_min_j3, compact_balanced_5p,
        watchlist_kept_balanced); dual scalarization H6 audit evaluating BOTH weighted Euclidean
        distance from Utopia and linear weighted sum across 1,000 perturbations, plus explicit
        Pareto-only Dirichlet rho & P05
  - M11: Exact simulation of staged product roadmap (P0, P1, P0+P1, P0+P1+P2, P0+P1+P2+P3)
        saved to data/roadmap-predictions.json (zero hand-estimated numbers)
  - m7: Includes dense/narrow-column topologies (T_3col_narrow_6p, T_4col_dense_7p) so
        1920x1080 and 1600x900 readability constraints genuinely filter infeasible candidates
"""

from __future__ import annotations

import csv
import itertools
import json
import math
from typing import Any

import numpy as np
from scipy.stats import spearmanr

from cognitive_model import (
    ADHD_HIGH,
    DATA_DIR,
    NEUROTYPICAL,
    build_katanaview_tasks,
    evaluate_task,
    simulate_task_mc,
)

TOPBAR_H = 36.0


def build_topology_rects(topo_id: str, vw: float, vh: float) -> dict[str, dict[str, float]]:
    """Return exact pixel rectangles (x, y, w, h, cx, cy) for each slot in a binary split-tree."""
    ch = vh - TOPBAR_H
    rects: dict[str, dict[str, float]] = {}

    def add(slot: str, x: float, y: float, w: float, h: float) -> None:
        rects[slot] = {
            "x": x,
            "y": TOPBAR_H + y,
            "w": w,
            "h": h,
            "cx": x + w / 2.0,
            "cy": TOPBAR_H + y + h / 2.0,
        }

    if topo_id == "T_current_2col_4p":
        wl = vw * 0.62
        wr = vw - wl
        add("chart", 0, 0, wl, ch)
        add("S1", wl, 0, wr, ch * 0.26)
        add("S2", wl, ch * 0.26, wr, ch * 0.38)
        add("S3", wl, ch * 0.64, wr, ch * 0.36)
    elif topo_id == "T_2col_minimal_3p":
        wl = vw * 0.72
        wr = vw - wl
        add("chart", 0, 0, wl, ch * 0.72)
        add("S1", 0, ch * 0.72, wl, ch * 0.28)
        add("S2", wl, 0, wr, ch)
    elif topo_id == "T_2col_bottom_4p":
        wl = vw * 0.68
        wr = vw - wl
        add("chart", 0, 0, wl, ch * 0.72)
        add("S1", 0, ch * 0.72, wl, ch * 0.28)
        add("S2", wl, 0, wr, ch * 0.44)
        add("S3", wl, ch * 0.44, wr, ch * 0.56)
    elif topo_id == "T_2col_splitbot_5p":
        wl = vw * 0.68
        wr = vw - wl
        add("chart", 0, 0, wl, ch * 0.72)
        add("S1", 0, ch * 0.72, wl * 0.55, ch * 0.28)
        add("S2", wl * 0.55, ch * 0.72, wl * 0.45, ch * 0.28)
        add("S3", wl, 0, wr, ch * 0.44)
        add("S4", wl, ch * 0.44, wr, ch * 0.56)
    elif topo_id == "T_3col_cockpit_5p":
        w1, w2 = vw * 0.18, vw * 0.56
        w3 = vw - w1 - w2
        add("S1", 0, 0, w1, ch * 0.50)
        add("S2", 0, ch * 0.50, w1, ch * 0.50)
        add("chart", w1, 0, w2, ch * 0.72)
        add("S3", w1, ch * 0.72, w2, ch * 0.28)
        add("S4", w1 + w2, 0, w3, ch)
    elif topo_id == "T_3col_full_6p":
        w1, w2 = vw * 0.18, vw * 0.54
        w3 = vw - w1 - w2
        add("S1", 0, 0, w1, ch * 0.50)
        add("S2", 0, ch * 0.50, w1, ch * 0.50)
        add("chart", w1, 0, w2, ch * 0.72)
        add("S3", w1, ch * 0.72, w2, ch * 0.28)
        add("S4", w1 + w2, 0, w3, ch * 0.46)
        add("S5", w1 + w2, ch * 0.46, w3, ch * 0.54)
    elif topo_id == "T_3col_splitbot_6p":
        w1, w2 = vw * 0.18, vw * 0.56
        w3 = vw - w1 - w2
        add("S1", 0, 0, w1, ch)
        add("chart", w1, 0, w2, ch * 0.72)
        add("S2", w1, ch * 0.72, w2 * 0.55, ch * 0.28)
        add("S3", w1 + w2 * 0.55, ch * 0.72, w2 * 0.45, ch * 0.28)
        add("S4", w1 + w2, 0, w3, ch * 0.45)
        add("S5", w1 + w2, ch * 0.45, w3, ch * 0.55)
    elif topo_id == "T_3col_narrow_6p":
        # Deliberately narrow left column (14% vw = 268.8px < 280px at 1920px) to exercise min_w constraint (m7)
        w1, w2 = vw * 0.14, vw * 0.62
        w3 = vw - w1 - w2
        add("S1", 0, 0, w1, ch * 0.50)
        add("S2", 0, ch * 0.50, w1, ch * 0.50)
        add("chart", w1, 0, w2, ch * 0.72)
        add("S3", w1, ch * 0.72, w2, ch * 0.28)
        add("S4", w1 + w2, 0, w3, ch * 0.46)
        add("S5", w1 + w2, ch * 0.46, w3, ch * 0.54)
    elif topo_id == "T_4col_dense_7p":
        # Deliberately exceeds n_panes <= 6 & min_w >= 280px to exercise both cardinality & width filters (m7)
        w1, w2, w3 = vw * 0.14, vw * 0.44, vw * 0.22
        w4 = vw - w1 - w2 - w3
        add("S1", 0, 0, w1, ch * 0.50)
        add("S2", 0, ch * 0.50, w1, ch * 0.50)
        add("chart", w1, 0, w2, ch * 0.70)
        add("S3", w1, ch * 0.70, w2, ch * 0.30)
        add("S4", w1 + w2, 0, w3, ch * 0.50)
        add("S5", w1 + w2, ch * 0.50, w3, ch * 0.50)
        add("S6", w1 + w2 + w3, 0, w4, ch)
    else:
        raise ValueError(f"Unknown topology: {topo_id}")
    return rects


def check_constraints(rects: dict[str, dict[str, float]], vw: float, vh: float) -> dict[str, Any]:
    ch = vh - TOPBAR_H
    chart_r = rects["chart"]
    chart_area_frac = (chart_r["w"] * chart_r["h"]) / (vw * ch)
    min_w = min(r["w"] for r in rects.values())
    min_h = min(r["h"] for r in rects.values())
    n_panes = len(rects)
    fail_reasons: list[str] = []
    if chart_area_frac < 0.35:
        fail_reasons.append("chart_area<0.35")
    if min_w < 280.0:
        fail_reasons.append("min_w<280px")
    if min_h < 180.0:
        fail_reasons.append("min_h<180px")
    if n_panes > 6:
        fail_reasons.append("n_panes>6")
    return {
        "feasible": len(fail_reasons) == 0,
        "fail_reasons": fail_reasons,
        "chart_area_frac": round(chart_area_frac, 4),
        "min_w_px": round(min_w, 1),
        "min_h_px": round(min_h, 1),
        "n_panes": n_panes,
    }


def build_overrides(ui_data: dict[str, Any], cand: dict[str, Any], rects_1920: dict[str, dict[str, float]]) -> dict[str, Any]:
    """Pass complete dynamic split-tree geometry (panel_rects & chart_rect) into build_katanaview_tasks()."""
    slot_map: dict[str, str] = cand["slot_map"]
    panel_to_rect = {panel: rects_1920[slot] for slot, panel in slot_map.items()}
    chart_r = rects_1920["chart"]

    tb_n = int(ui_data["default_layout_1920x1080"]["visible_topbar_controls_default"])
    overrides: dict[str, Any] = {
        "visible_panels": list(slot_map.values()),
        "tabbed_hidden": list(cand["tabbed_hidden"]),
        "panel_rects": panel_to_rect,
        "chart_rect": chart_r,
    }
    if cand["shell_mode"] == "topbar_status_switches":
        overrides.update({
            "run_center_badge": True,
            "engine_stop_toast": True,
            "estop_always_visible": True,
            "topbar_controls_n": tb_n + 1,
        })
    return overrides


def evaluate_candidate(ui_data: dict[str, Any], cand: dict[str, Any]) -> dict[str, Any]:
    rects_1920 = build_topology_rects(cand["topo_id"], 1920.0, 1080.0)
    rects_1600 = build_topology_rects(cand["topo_id"], 1600.0, 900.0)
    c1920 = check_constraints(rects_1920, 1920.0, 1080.0)
    c1600 = check_constraints(rects_1600, 1600.0, 900.0)

    overrides = build_overrides(ui_data, cand, rects_1920)
    tasks = build_katanaview_tasks(ui_data, "default_layout_1920x1080", overrides)

    per_task_time = []
    per_task_err = []
    freqs = []
    t05_delay = 0.0
    t05_miss60 = 0.0

    for t in tasks:
        ev = evaluate_task(t, NEUROTYPICAL)
        per_task_time.append(ev["total_time_s"])
        per_task_err.append(ev["expected_error_cost"])
        freqs.append(t.freq_per_hour)
        if t.task_id == "T05":
            t05_delay = ev["seev_delay_s"]
            t05_miss60 = ev["seev_miss_60s"]

    freqs_arr = np.array(freqs, dtype=float)
    times_arr = np.array(per_task_time, dtype=float)
    errs_arr = np.array(per_task_err, dtype=float)

    j1_time = float(np.dot(freqs_arr, times_arr) / freqs_arr.sum())
    j2_err = float(np.dot(freqs_arr, errs_arr) / freqs_arr.sum())
    j3_delay = float(t05_delay)

    return {
        **cand,
        "feasible_1920": c1920["feasible"],
        "feasible_1600": c1600["feasible"],
        "fail_reasons_1920": c1920["fail_reasons"],
        "fail_reasons_1600": c1600["fail_reasons"],
        "chart_area_frac": c1920["chart_area_frac"],
        "min_w_1920": c1920["min_w_px"],
        "min_h_1920": c1920["min_h_px"],
        "n_panes": c1920["n_panes"],
        "J1_time_s": round(j1_time, 4),
        "J2_err_cost": round(j2_err, 5),
        "J3_seev_delay_s": round(j3_delay, 2),
        "t05_miss_60s": round(t05_miss60, 4),
        "_times": times_arr,
        "_errs": errs_arr,
        "_freqs": freqs_arr,
    }


def evaluate_adhd_high_for_layout(ui_data: dict[str, Any], cand: dict[str, Any]) -> dict[str, float]:
    rects_1920 = build_topology_rects(cand["topo_id"], 1920.0, 1080.0)
    overrides = build_overrides(ui_data, cand, rects_1920)
    tasks = build_katanaview_tasks(ui_data, "default_layout_1920x1080", overrides)
    tot_w = sum(t.freq_per_hour for t in tasks)
    w_time = 0.0
    w_err = 0.0
    t05_delay = 0.0
    t05_miss60 = 0.0
    for t in tasks:
        ev = evaluate_task(t, ADHD_HIGH)
        w_time += t.freq_per_hour * ev["total_time_s"]
        w_err += t.freq_per_hour * ev["expected_error_cost"]
        if t.task_id == "T05":
            t05_delay = ev["seev_delay_s"]
            t05_miss60 = ev["seev_miss_60s"]
    return {
        "adhd_high_J1_time_s": round(w_time / tot_w, 4),
        "adhd_high_J2_err_cost": round(w_err / tot_w, 5),
        "adhd_high_J3_seev_delay_s": round(t05_delay, 2),
        "adhd_high_t05_miss_60s": round(t05_miss60, 4),
    }


def generate_candidates() -> list[dict[str, Any]]:
    panel_pool = [
        "watchlist",
        "symbolDetails",
        "dom",
        "accounts",
        "positions",
        "orders",
        "orderTicket",
        "runCenter",
        "alerts",
        "journal",
    ]
    topo_slots = {
        "T_current_2col_4p": ["S1", "S2", "S3"],
        "T_2col_minimal_3p": ["S1", "S2"],
        "T_2col_bottom_4p": ["S1", "S2", "S3"],
        "T_2col_splitbot_5p": ["S1", "S2", "S3", "S4"],
        "T_3col_cockpit_5p": ["S1", "S2", "S3", "S4"],
        "T_3col_full_6p": ["S1", "S2", "S3", "S4", "S5"],
        "T_3col_splitbot_6p": ["S1", "S2", "S3", "S4", "S5"],
        "T_3col_narrow_6p": ["S1", "S2", "S3", "S4", "S5"],
        "T_4col_dense_7p": ["S1", "S2", "S3", "S4", "S5", "S6"],
    }

    candidates: list[dict[str, Any]] = []
    seen_keys: set[tuple[Any, ...]] = set()

    candidates.append({
        "layout_id": "L000_BASELINE_DEFAULT",
        "topo_id": "T_current_2col_4p",
        "slot_map": {"chart": "chart", "S1": "watchlist", "S2": "symbolDetails", "S3": "dom"},
        "tabbed_hidden": ["accounts"],
        "shell_mode": "baseline_shell",
        "linked_group": "A",
        "is_baseline": True,
    })
    seen_keys.add(("T_current_2col_4p", ("watchlist", "symbolDetails", "dom"), ("accounts",), "baseline_shell"))

    candidates.append({
        "layout_id": "L001_BASELINE_WITH_BADGE",
        "topo_id": "T_current_2col_4p",
        "slot_map": {"chart": "chart", "S1": "watchlist", "S2": "symbolDetails", "S3": "dom"},
        "tabbed_hidden": ["accounts"],
        "shell_mode": "topbar_status_switches",
        "linked_group": "A",
        "is_baseline": False,
    })
    seen_keys.add(("T_current_2col_4p", ("watchlist", "symbolDetails", "dom"), ("accounts",), "topbar_status_switches"))

    def assign_slots_for_topo(topo_id: str, subset: tuple[str, ...]) -> dict[str, str]:
        slots = topo_slots[topo_id]
        wide_pref = ["positions", "journal", "orders", "runCenter", "alerts", "accounts", "watchlist", "symbolDetails", "orderTicket", "dom"]
        exec_pref = ["dom", "orderTicket", "accounts", "runCenter", "alerts", "positions", "watchlist", "symbolDetails", "journal", "orders"]

        rem = list(subset)
        mapping: dict[str, str] = {"chart": "chart"}

        def pop_pref(pref_list: list[str]) -> str:
            for item in pref_list:
                if item in rem:
                    rem.remove(item)
                    return item
            return rem.pop(0)

        if topo_id == "T_2col_minimal_3p":
            mapping["S1"] = pop_pref(wide_pref)
            mapping["S2"] = pop_pref(exec_pref)
        elif topo_id == "T_2col_bottom_4p":
            mapping["S1"] = pop_pref(wide_pref)
            mapping["S3"] = pop_pref(exec_pref)
            mapping["S2"] = pop_pref(["watchlist", "orderTicket", "runCenter", "alerts", "accounts", "symbolDetails"] + wide_pref)
        elif topo_id == "T_2col_splitbot_5p":
            mapping["S1"] = pop_pref(wide_pref)
            mapping["S2"] = pop_pref(["runCenter", "alerts", "journal", "accounts", "orders"] + wide_pref)
            mapping["S4"] = pop_pref(exec_pref)
            mapping["S3"] = pop_pref(["watchlist", "orderTicket", "accounts", "alerts", "runCenter"] + wide_pref)
        elif topo_id == "T_3col_cockpit_5p":
            mapping["S3"] = pop_pref(wide_pref)
            mapping["S4"] = pop_pref(exec_pref)
            mapping["S1"] = pop_pref(["watchlist", "accounts", "alerts", "runCenter", "orderTicket"] + wide_pref)
            mapping["S2"] = pop_pref(["orderTicket", "accounts", "alerts", "runCenter", "symbolDetails"] + wide_pref)
        elif topo_id in ("T_3col_full_6p", "T_3col_narrow_6p"):
            mapping["S3"] = pop_pref(wide_pref)
            mapping["S5"] = pop_pref(exec_pref)
            mapping["S4"] = pop_pref(["orderTicket", "accounts", "runCenter", "alerts", "watchlist"] + wide_pref)
            mapping["S1"] = pop_pref(["watchlist", "alerts", "runCenter", "accounts", "symbolDetails"] + wide_pref)
            mapping["S2"] = pop_pref(["alerts", "runCenter", "accounts", "journal", "orders", "symbolDetails"] + wide_pref)
        elif topo_id == "T_3col_splitbot_6p":
            mapping["S1"] = pop_pref(["watchlist", "alerts", "runCenter", "accounts"] + wide_pref)
            mapping["S2"] = pop_pref(wide_pref)
            mapping["S3"] = pop_pref(["runCenter", "alerts", "journal", "accounts", "orders"] + wide_pref)
            mapping["S5"] = pop_pref(exec_pref)
            mapping["S4"] = pop_pref(["orderTicket", "accounts", "alerts", "runCenter", "symbolDetails"] + wide_pref)
        elif topo_id == "T_4col_dense_7p":
            mapping["S3"] = pop_pref(wide_pref)
            mapping["S6"] = pop_pref(exec_pref)
            mapping["S4"] = pop_pref(["orderTicket", "accounts", "runCenter", "alerts"] + wide_pref)
            mapping["S5"] = pop_pref(["runCenter", "alerts", "accounts", "journal"] + wide_pref)
            mapping["S1"] = pop_pref(["watchlist", "symbolDetails", "orders"] + wide_pref)
            mapping["S2"] = pop_pref(wide_pref)
        elif topo_id == "T_current_2col_4p":
            mapping["S3"] = pop_pref(exec_pref)
            mapping["S2"] = pop_pref(wide_pref)
            mapping["S1"] = pop_pref(["watchlist", "accounts", "alerts", "runCenter", "symbolDetails"] + wide_pref)
        else:
            for s in slots:
                mapping[s] = rem.pop(0)
        return mapping

    tab_options = [
        (),
        ("accounts",),
        ("positions",),
        ("accounts", "journal"),
    ]

    idx = 2
    for topo_id, slots in topo_slots.items():
        k = len(slots)
        # For deliberately infeasible constraint-test topologies, enumerate core subsets (1 tab option) to keep runtime crisp
        use_tabs = [()] if topo_id in ("T_3col_narrow_6p", "T_4col_dense_7p") else tab_options
        for subset in itertools.combinations(panel_pool, k):
            slot_map = assign_slots_for_topo(topo_id, subset)
            vis_set = set(subset)
            for tab_opt in use_tabs:
                tabs = tuple(p for p in tab_opt if p not in vis_set)
                for shell_mode in ("baseline_shell", "topbar_status_switches"):
                    key = (topo_id, tuple(slot_map[s] for s in slots), tabs, shell_mode)
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    candidates.append({
                        "layout_id": f"L{idx:04d}",
                        "topo_id": topo_id,
                        "slot_map": slot_map,
                        "tabbed_hidden": list(tabs),
                        "shell_mode": shell_mode,
                        "linked_group": "A",
                        "is_baseline": False,
                    })
                    idx += 1
    return candidates


def extract_pareto_frontier(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    def tie_key(x: dict[str, Any]) -> tuple[int, int, float, str]:
        has_wl = 0 if "watchlist" in x["slot_map"].values() else 1
        return (x["n_panes"], has_wl, -x["chart_area_frac"], x["layout_id"])

    by_obj: dict[tuple[float, float, float], dict[str, Any]] = {}
    for it in items:
        obj = (it["J1_time_s"], it["J2_err_cost"], it["J3_seev_delay_s"])
        if obj not in by_obj or tie_key(it) < tie_key(by_obj[obj]):
            by_obj[obj] = it
    uniq = list(by_obj.values())

    frontier: list[dict[str, Any]] = []
    for i, a in enumerate(uniq):
        dominated = False
        for j, b in enumerate(uniq):
            if i == j:
                continue
            if (
                b["J1_time_s"] <= a["J1_time_s"]
                and b["J2_err_cost"] <= a["J2_err_cost"]
                and b["J3_seev_delay_s"] <= a["J3_seev_delay_s"]
                and (
                    b["J1_time_s"] < a["J1_time_s"]
                    or b["J2_err_cost"] < a["J2_err_cost"]
                    or b["J3_seev_delay_s"] < a["J3_seev_delay_s"]
                )
            ):
                dominated = True
                break
        if not dominated:
            frontier.append(a)
    frontier.sort(key=lambda x: (x["J1_time_s"], x["J2_err_cost"], x["J3_seev_delay_s"]))
    return frontier


def select_three_representatives(
    frontier: list[dict[str, Any]],
    ref_pool: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Select exact pre-registered H5 roles + supplemental practical variants."""
    ref_j1 = np.array([x["J1_time_s"] for x in ref_pool])
    ref_j2 = np.array([x["J2_err_cost"] for x in ref_pool])
    ref_j3 = np.array([x["J3_seev_delay_s"] for x in ref_pool])

    def norm(val: np.ndarray, ref: np.ndarray) -> np.ndarray:
        span = ref.max() - ref.min()
        return (val - ref.min()) / span if span > 1e-12 else np.zeros_like(val)

    f_j1 = np.array([x["J1_time_s"] for x in frontier])
    f_j2 = np.array([x["J2_err_cost"] for x in frontier])
    f_j3 = np.array([x["J3_seev_delay_s"] for x in frontier])
    n1, n2, n3 = norm(f_j1, ref_j1), norm(f_j2, ref_j2), norm(f_j3, ref_j3)

    # Pre-registered H5 Role 1: Execution Speed-First (min J1)
    idx_speed = int(np.lexsort((n2 + n3, f_j1))[0])

    # Pre-registered H5 Role 2: Safety & Supervision-First (min 0.5*n2 + 0.5*n3 per preregistration.md Sec 6)
    safety_sup = 0.5 * n2 + 0.5 * n3
    idx_safety_sup = int(np.lexsort((n1, safety_sup))[0])

    # Pre-registered H5 Role 3: ATAS-Integrated Balanced (min Euclidean distance to Utopia)
    euclid = np.sqrt(n1**2 + n2**2 + n3**2)
    idx_bal = int(np.lexsort((n1, euclid))[0])

    # Supplemental variant A: Strict min J3 (lowest visual clutter / fastest T05)
    idx_min_j3 = int(np.lexsort((n1 + n2, f_j3))[0])

    # Supplemental variant B: Compact 4-5 pane balanced layout
    compact_4_5 = [i for i, x in enumerate(frontier) if x["n_panes"] in (4, 5)]
    idx_compact = min(compact_4_5, key=lambda i: euclid[i]) if compact_4_5 else idx_bal

    return {
        "atas_integrated_balanced": frontier[idx_bal],
        "speed_first": frontier[idx_speed],
        "safety_supervision_first": frontier[idx_safety_sup],
        "supervision_min_j3": frontier[idx_min_j3],
        "compact_balanced_5p": frontier[idx_compact],
    }


def run_weight_robustness(
    eval_pool: list[dict[str, Any]],
    target_id: str,
    n_dirichlet: int = 500,
    n_uniform30: int = 500,
    seed: int = 20270104,
) -> dict[str, Any]:
    """Run 1,000 weight and task-frequency perturbations under BOTH linear & Euclidean scalarization (M8)."""
    rng = np.random.default_rng(seed)
    n = len(eval_pool)
    times_mat = np.vstack([x["_times"] for x in eval_pool])
    errs_mat = np.vstack([x["_errs"] for x in eval_pool])
    base_freqs = eval_pool[0]["_freqs"]
    j3_vec = np.array([x["J3_seev_delay_s"] for x in eval_pool], dtype=float)
    ids = [x["layout_id"] for x in eval_pool]
    tgt_idx = ids.index(target_id)

    def norm(v: np.ndarray) -> np.ndarray:
        span = v.max() - v.min()
        return (v - v.min()) / span if span > 1e-12 else np.zeros_like(v)

    def score_pool(freqs: np.ndarray, weights: np.ndarray, mode: str) -> np.ndarray:
        j1 = norm((times_mat @ freqs) / freqs.sum())
        j2 = norm((errs_mat @ freqs) / freqs.sum())
        j3 = norm(j3_vec)
        if mode == "euclidean":
            return np.sqrt(weights[0] * (j1**2) + weights[1] * (j2**2) + weights[2] * (j3**2))
        return weights[0] * j1 + weights[1] * j2 + weights[2] * j3

    # Pre-draw identical perturbations so linear and Euclidean modes are paired on exact same draws
    dir_weights = [rng.dirichlet([2.0, 2.0, 2.0]) for _ in range(n_dirichlet)]
    uni_draws = []
    for _ in range(n_uniform30):
        f_pert = base_freqs * rng.uniform(0.70, 1.30, size=len(base_freqs))
        w_pert = rng.uniform(0.70, 1.30, size=3)
        w_pert = w_pert / w_pert.sum()
        uni_draws.append((f_pert, w_pert))

    eq_w = np.array([1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0])

    def eval_mode(mode: str) -> dict[str, Any]:
        nom_sc = score_pool(base_freqs, eq_w, mode)
        nom_rank = int(np.argsort(nom_sc).tolist().index(tgt_idx)) + 1

        rhos_dir, top3_dir, top1_dir = [], [], []
        for w in dir_weights:
            sc = score_pool(base_freqs, w, mode)
            rho = float(spearmanr(nom_sc, sc).statistic)
            if not math.isnan(rho):
                rhos_dir.append(rho)
            rank = int(np.argsort(sc).tolist().index(tgt_idx)) + 1
            top3_dir.append(rank <= 3)
            top1_dir.append(rank == 1)

        rhos_uni, top3_uni, top1_uni = [], [], []
        for f_pert, w_pert in uni_draws:
            sc = score_pool(f_pert, w_pert, mode)
            rho = float(spearmanr(nom_sc, sc).statistic)
            if not math.isnan(rho):
                rhos_uni.append(rho)
            rank = int(np.argsort(sc).tolist().index(tgt_idx)) + 1
            top3_uni.append(rank <= 3)
            top1_uni.append(rank == 1)

        all_rhos = rhos_dir + rhos_uni
        all_top3 = top3_dir + top3_uni
        all_top1 = top1_dir + top1_uni
        return {
            "scalarization": mode,
            "nominal_equal_weight_rank": nom_rank,
            "dirichlet_mean_spearman_rho": round(float(np.mean(rhos_dir)), 4),
            "dirichlet_p05_spearman_rho": round(float(np.percentile(rhos_dir, 5)), 4),
            "dirichlet_top3_survival": round(float(np.mean(top3_dir)), 4),
            "uniform30_mean_spearman_rho": round(float(np.mean(rhos_uni)), 4),
            "uniform30_p05_spearman_rho": round(float(np.percentile(rhos_uni, 5)), 4),
            "uniform30_top3_survival": round(float(np.mean(top3_uni)), 4),
            "overall_mean_spearman_rho": round(float(np.mean(all_rhos)), 4),
            "overall_p05_spearman_rho": round(float(np.percentile(all_rhos, 5)), 4),
            "overall_top3_survival": round(float(np.mean(all_top3)), 4),
            "overall_top1_survival": round(float(np.mean(all_top1)), 4),
        }

    lin = eval_mode("linear")
    euc = eval_mode("euclidean")
    return {
        "n_evaluated_layouts": n,
        "target_layout_id": target_id,
        "n_perturbations_total": n_dirichlet + n_uniform30,
        # Keep top-level linear keys for backward compatibility & direct table access
        **lin,
        "euclidean_utopia_scalarization": euc,
    }


def simulate_roadmap_stages(
    ui_data: dict[str, Any],
    baseline: dict[str, Any],
    bal_joint: dict[str, Any],
    compact_joint: dict[str, Any],
    wl_joint: dict[str, Any],
) -> dict[str, Any]:
    """Run exact simulations for every staged product roadmap intervention (M11 — zero hand estimates)."""
    tb_n = int(ui_data["default_layout_1920x1080"]["visible_topbar_controls_default"])
    rng = np.random.default_rng(20270107)

    def layout_ov(cand: dict[str, Any], extra: dict[str, Any] | None = None) -> dict[str, Any]:
        rects = build_topology_rects(cand["topo_id"], 1920.0, 1080.0)
        ov = build_overrides(ui_data, cand, rects)
        if extra:
            ov.update(extra)
        return ov

    stages: list[tuple[str, str, dict[str, Any]]] = [
        ("baseline", "当前 defaultLayout() + 现状顶栏", layout_ov(baseline)),
        (
            "P0_only",
            "仅 P0（RunCenter 实时徽标 + 策略停止持久 Toast + GlobalEstop 常驻 + 消除 R 键冲突）",
            layout_ov(
                baseline,
                {
                    "run_center_badge": True,
                    "engine_stop_toast": True,
                    "estop_always_visible": True,
                    "topbar_controls_n": tb_n + 1,
                    "r_hotkey_conflict": False,
                },
            ),
        ),
        (
            "P1_balanced_pure",
            f"仅 P1 布局（{bal_joint['layout_id']} 平衡布局，现状顶栏不改）",
            layout_ov({**bal_joint, "shell_mode": "baseline_shell"}),
        ),
        (
            "P0_plus_P1_balanced",
            f"P0 + P1（{bal_joint['layout_id']} 6 面板平衡布局）",
            layout_ov(bal_joint, {"r_hotkey_conflict": False}),
        ),
        (
            "P0_plus_P1_compact5p",
            f"P0 + P1（{compact_joint['layout_id']} 5 面板紧凑布局）",
            layout_ov(compact_joint, {"r_hotkey_conflict": False}),
        ),
        (
            "P0_plus_P1_watchlist",
            f"P0 + P1（{wl_joint['layout_id']} 保留 Watchlist 6 面板布局）",
            layout_ov(wl_joint, {"r_hotkey_conflict": False}),
        ),
        (
            "P0_P1_P2",
            f"P0 + P1（{bal_joint['layout_id']}）+ P2（分离 115 项 A 股分析快捷入口，+ 菜单 10 行结构化）",
            layout_ov(bal_joint, {"r_hotkey_conflict": False, "add_menu_rows": 10, "add_menu_structured": True}),
        ),
        (
            "P0_P1_P2_P3",
            f"P0 + P1（{bal_joint['layout_id']}）+ P2 + P3（合并 DockBook/WorkspaceQuickMenu 冗余顶栏控件）",
            layout_ov(
                bal_joint,
                {
                    "r_hotkey_conflict": False,
                    "add_menu_rows": 10,
                    "add_menu_structured": True,
                    "topbar_controls_n": max(1, tb_n - 1),
                },
            ),
        ),
    ]

    key_tasks = ["T03", "T04", "T05", "T06", "T10", "T12", "T17", "T18", "T20"]
    results: dict[str, Any] = {}
    base_metrics: dict[str, float] | None = None

    for sid, desc, ov in stages:
        tasks = build_katanaview_tasks(ui_data, "default_layout_1920x1080", ov)
        tot_w = sum(t.freq_per_hour for t in tasks)
        nt_t, nt_e, nt_l, nt_m = 0.0, 0.0, 0.0, 0.0
        ad_t, ad_e, ad_l, ad_m = 0.0, 0.0, 0.0, 0.0
        per_task_out: dict[str, Any] = {}
        complex_abs_deltas = []

        for t in tasks:
            ev_nt = evaluate_task(t, NEUROTYPICAL)
            ev_ad = evaluate_task(t, ADHD_HIGH)
            mc_nt = simulate_task_mc(t, NEUROTYPICAL, 4000, rng)
            mc_ad = simulate_task_mc(t, ADHD_HIGH, 4000, rng)
            nt_t += t.freq_per_hour * ev_nt["total_time_s"]
            nt_e += t.freq_per_hour * ev_nt["expected_error_cost"]
            ad_t += t.freq_per_hour * ev_ad["total_time_s"]
            ad_e += t.freq_per_hour * ev_ad["expected_error_cost"]
            if t.task_id == "T05":
                nt_l, nt_m = ev_nt["seev_delay_s"], ev_nt["seev_miss_60s"]
                ad_l, ad_m = ev_ad["seev_delay_s"], ev_ad["seev_miss_60s"]
            if t.mode_switches >= 1 or t.menu_items >= 10 or t.is_supervisory:
                complex_abs_deltas.append(mc_ad["mc_p95_s"] - mc_nt["mc_p95_s"])
            if t.task_id in key_tasks:
                per_task_out[t.task_id] = {
                    "time_s": round(ev_nt["total_time_s"], 3),
                    "p_exec_err": round(ev_nt["p_exec_err"], 4),
                    "expected_error_cost": round(ev_nt["expected_error_cost"], 4),
                    "adhd_high_p95_s": round(mc_ad["mc_p95_s"], 2),
                }

        j1 = nt_t / tot_w
        j2 = nt_e / tot_w
        ad_j1 = ad_t / tot_w
        ad_j2 = ad_e / tot_w
        if base_metrics is None:
            base_metrics = {"j1": j1, "j2": j2, "j3": nt_l, "ad_j1": ad_j1, "ad_j2": ad_j2, "ad_j3": ad_l}

        results[sid] = {
            "description_zh": desc,
            "neurotypical": {
                "J1_time_s": round(j1, 4),
                "J2_err_cost": round(j2, 5),
                "J3_seev_delay_s": round(nt_l, 2),
                "t05_miss_60s": round(nt_m, 4),
                "delta_J1_pct": round(100.0 * (j1 - base_metrics["j1"]) / base_metrics["j1"], 2),
                "delta_J2_pct": round(100.0 * (j2 - base_metrics["j2"]) / base_metrics["j2"], 2),
                "delta_J3_pct": round(100.0 * (nt_l - base_metrics["j3"]) / base_metrics["j3"], 2),
            },
            "adhd_high": {
                "J1_time_s": round(ad_j1, 4),
                "J2_err_cost": round(ad_j2, 5),
                "J3_seev_delay_s": round(ad_l, 2),
                "t05_miss_60s": round(ad_m, 4),
                "delta_J1_pct": round(100.0 * (ad_j1 - base_metrics["ad_j1"]) / base_metrics["ad_j1"], 2),
                "delta_J2_pct": round(100.0 * (ad_j2 - base_metrics["ad_j2"]) / base_metrics["ad_j2"], 2),
                "delta_J3_pct": round(100.0 * (ad_l - base_metrics["ad_j3"]) / base_metrics["ad_j3"], 2),
                "complex_tasks_count": len(complex_abs_deltas),
                "complex_mean_abs_p95_delta_s": round(float(np.mean(complex_abs_deltas)), 2) if complex_abs_deltas else 0.0,
            },
            "key_tasks": per_task_out,
        }

    return results


def main() -> None:
    ui_data = json.loads((DATA_DIR / "katanaview-ui-extracted.json").read_text(encoding="utf-8"))
    raw_cands = generate_candidates()
    evaluated = [evaluate_candidate(ui_data, c) for c in raw_cands]
    feasible = [x for x in evaluated if x["feasible_1920"]]
    infeasible_1920 = [x for x in evaluated if not x["feasible_1920"]]

    baseline = next(x for x in evaluated if x["is_baseline"])
    pure_feasible = [x for x in feasible if x["shell_mode"] == "baseline_shell"]

    frontier_joint = extract_pareto_frontier(feasible)
    frontier_pure = extract_pareto_frontier(pure_feasible)

    def build_uniq_pool(items: list[dict[str, Any]], force_keep: list[dict[str, Any]]) -> list[dict[str, Any]]:
        m: dict[tuple[float, float, float], dict[str, Any]] = {}
        for it in items:
            obj = (it["J1_time_s"], it["J2_err_cost"], it["J3_seev_delay_s"])
            if obj not in m or it["n_panes"] < m[obj]["n_panes"]:
                m[obj] = it
        for fk in force_keep:
            m[(fk["J1_time_s"], fk["J2_err_cost"], fk["J3_seev_delay_s"])] = fk
        return list(m.values())

    pool_all_uniq = build_uniq_pool(feasible, frontier_joint + [baseline])
    pool_pure_uniq = build_uniq_pool(pure_feasible, frontier_pure + [baseline])

    reps_joint = select_three_representatives(frontier_joint, pool_all_uniq)
    reps_pure = select_three_representatives(frontier_pure, pool_pure_uniq)

    wl_feasible = [x for x in feasible if "watchlist" in x["slot_map"].values()]
    frontier_wl = extract_pareto_frontier(wl_feasible)
    reps_wl = select_three_representatives(frontier_wl, pool_all_uniq)

    def strict_dominators(pool: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for x in pool:
            if (
                x["J1_time_s"] < baseline["J1_time_s"]
                and x["J2_err_cost"] < baseline["J2_err_cost"]
                and x["J3_seev_delay_s"] < baseline["J3_seev_delay_s"]
            ):
                t_red = 100.0 * (baseline["J1_time_s"] - x["J1_time_s"]) / baseline["J1_time_s"]
                e_red = 100.0 * (baseline["J2_err_cost"] - x["J2_err_cost"]) / baseline["J2_err_cost"]
                l_red = 100.0 * (baseline["J3_seev_delay_s"] - x["J3_seev_delay_s"]) / baseline["J3_seev_delay_s"]
                if t_red >= 15.0 and l_red >= 50.0:
                    out.append({**x, "t_red_pct": t_red, "e_red_pct": e_red, "l_red_pct": l_red})
        return out

    dom_joint = strict_dominators(frontier_joint)
    dom_pure = strict_dominators(frontier_pure)

    bal_joint = reps_joint["atas_integrated_balanced"]
    bal_pure = reps_pure["atas_integrated_balanced"]

    rob_all_uniq = run_weight_robustness(pool_all_uniq, bal_joint["layout_id"], 500, 500, seed=20270104)
    rob_frontier_joint = run_weight_robustness(frontier_joint, bal_joint["layout_id"], 500, 500, seed=20270105)
    rob_pure_all = run_weight_robustness(pool_pure_uniq, bal_pure["layout_id"], 500, 500, seed=20270106)

    def serialize_row(x: dict[str, Any], role: str = "", include_adhd: bool = False) -> dict[str, Any]:
        row = {
            "layout_id": x["layout_id"],
            "role": role,
            "topo_id": x["topo_id"],
            "shell_mode": x["shell_mode"],
            "n_panes": x["n_panes"],
            "visible_panels": "|".join(x["slot_map"].values()),
            "slot_assignment": ";".join(f"{k}={v}" for k, v in x["slot_map"].items()),
            "tabbed_hidden": "|".join(x["tabbed_hidden"]),
            "chart_area_frac": x["chart_area_frac"],
            "feasible_1920": x["feasible_1920"],
            "feasible_1600": x["feasible_1600"],
            "J1_time_s": x["J1_time_s"],
            "J2_err_cost": x["J2_err_cost"],
            "J3_seev_delay_s": x["J3_seev_delay_s"],
            "t05_miss_60s": x["t05_miss_60s"],
            "delta_J1_pct_vs_base": round(100.0 * (x["J1_time_s"] - baseline["J1_time_s"]) / baseline["J1_time_s"], 2),
            "delta_J2_pct_vs_base": round(100.0 * (x["J2_err_cost"] - baseline["J2_err_cost"]) / baseline["J2_err_cost"], 2),
            "delta_J3_pct_vs_base": round(100.0 * (x["J3_seev_delay_s"] - baseline["J3_seev_delay_s"]) / baseline["J3_seev_delay_s"], 2),
        }
        if include_adhd:
            row.update(evaluate_adhd_high_for_layout(ui_data, x))
        return row

    cand_rows = [
        serialize_row(x, "baseline" if x["is_baseline"] else "")
        for x in sorted(pool_all_uniq, key=lambda r: (r["J1_time_s"], r["J2_err_cost"], r["J3_seev_delay_s"]))
    ]
    with (DATA_DIR / "layout-candidates.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(cand_rows[0].keys()))
        w.writeheader()
        w.writerows(cand_rows)

    role_map_joint: dict[str, list[str]] = {}
    for rk, rv in reps_joint.items():
        role_map_joint.setdefault(rv["layout_id"], []).append(f"joint:{rk}")
    role_map_pure: dict[str, list[str]] = {}
    for rk, rv in reps_pure.items():
        role_map_pure.setdefault(rv["layout_id"], []).append(f"pure:{rk}")

    pareto_rows = []
    for x in frontier_joint:
        rlabel = "+".join(role_map_joint.get(x["layout_id"], ["joint:pareto"]))
        pareto_rows.append(serialize_row(x, rlabel, include_adhd=True))
    for x in frontier_pure:
        rlabel = "+".join(role_map_pure.get(x["layout_id"], ["pure:pareto"]))
        pareto_rows.append(serialize_row(x, rlabel, include_adhd=True))
    pareto_rows.append(serialize_row(reps_wl["atas_integrated_balanced"], "watchlist_kept:balanced", include_adhd=True))
    pareto_rows.append(serialize_row(baseline, "baseline_defaultLayout", include_adhd=True))

    with (DATA_DIR / "pareto-frontier.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(pareto_rows[0].keys()))
        w.writeheader()
        w.writerows(pareto_rows)

    # Summarize constraint rejections explicitly (m7)
    rej_1920_by_rule: dict[str, int] = {}
    for x in infeasible_1920:
        for reason in x["fail_reasons_1920"]:
            rej_1920_by_rule[reason] = rej_1920_by_rule.get(reason, 0) + 1
    rej_1600_among_1920_feas: dict[str, int] = {}
    for x in feasible:
        if not x["feasible_1600"]:
            for reason in x["fail_reasons_1600"]:
                rej_1600_among_1920_feas[reason] = rej_1600_among_1920_feas.get(reason, 0) + 1

    h5_pass = len(dom_joint) >= 1
    h5_pure_pass = len(dom_pure) >= 1
    h6_lin_pass = (
        rob_all_uniq["overall_mean_spearman_rho"] >= 0.85
        and rob_all_uniq["overall_top3_survival"] >= 0.80
    )
    h6_euc = rob_all_uniq["euclidean_utopia_scalarization"]
    h6_euc_pass = (
        h6_euc["overall_mean_spearman_rho"] >= 0.85
        and h6_euc["overall_top3_survival"] >= 0.80
    )

    rob_out = {
        "search_space_summary": {
            "total_enumerated_candidates": len(evaluated),
            "feasible_1920x1080": len(feasible),
            "infeasible_1920x1080": len(infeasible_1920),
            "infeasible_1920_by_rule": rej_1920_by_rule,
            "feasible_1600x900_among_1920_feasible": sum(1 for x in feasible if x["feasible_1600"]),
            "infeasible_1600_among_1920_feasible_by_rule": rej_1600_among_1920_feas,
            "unique_objective_feasible_layouts": len(pool_all_uniq),
            "joint_pareto_frontier_size": len(frontier_joint),
            "pure_layout_pareto_frontier_size": len(frontier_pure),
        },
        "baseline_defaultLayout": serialize_row(baseline, "baseline", include_adhd=True),
        "selected_joint_candidates": {k: serialize_row(v, f"joint:{k}", include_adhd=True) for k, v in reps_joint.items()},
        "selected_pure_layout_candidates": {k: serialize_row(v, f"pure:{k}", include_adhd=True) for k, v in reps_pure.items()},
        "selected_watchlist_kept_balanced": serialize_row(reps_wl["atas_integrated_balanced"], "watchlist_kept:balanced", include_adhd=True),
        "robustness_full_unique_feasible": rob_all_uniq,
        "robustness_joint_pareto_only": rob_frontier_joint,
        "robustness_pure_layout_unique_feasible": rob_pure_all,
    }
    (DATA_DIR / "layout-robustness.json").write_text(
        json.dumps(rob_out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    h56_out = {
        "H5_pareto_strict_dominance": {
            "joint_dominators_meeting_t15_l50": len(dom_joint),
            "pure_layout_dominators_meeting_t15_l50": len(dom_pure),
            "best_joint_balanced_id": bal_joint["layout_id"],
            "best_joint_balanced_deltas_pct": {
                "J1_time": serialize_row(bal_joint)["delta_J1_pct_vs_base"],
                "J2_err_cost": serialize_row(bal_joint)["delta_J2_pct_vs_base"],
                "J3_seev_delay": serialize_row(bal_joint)["delta_J3_pct_vs_base"],
            },
            "best_pure_balanced_id": bal_pure["layout_id"],
            "best_pure_balanced_deltas_pct": {
                "J1_time": serialize_row(bal_pure)["delta_J1_pct_vs_base"],
                "J2_err_cost": serialize_row(bal_pure)["delta_J2_pct_vs_base"],
                "J3_seev_delay": serialize_row(bal_pure)["delta_J3_pct_vs_base"],
            },
            "verdict_joint": "SUPPORTED" if h5_pass else "FALSIFIED",
            "verdict_pure_layout_only": "SUPPORTED" if h5_pure_pass else "FALSIFIED",
        },
        "H6_weight_perturbation_robustness": {
            "linear_mean_spearman_rho_1000": rob_all_uniq["overall_mean_spearman_rho"],
            "linear_p05_spearman_rho_1000": rob_all_uniq["overall_p05_spearman_rho"],
            "linear_balanced_top3_survival_1000": rob_all_uniq["overall_top3_survival"],
            "linear_balanced_top1_survival_1000": rob_all_uniq["overall_top1_survival"],
            "euclidean_mean_spearman_rho_1000": h6_euc["overall_mean_spearman_rho"],
            "euclidean_p05_spearman_rho_1000": h6_euc["overall_p05_spearman_rho"],
            "euclidean_balanced_top3_survival_1000": h6_euc["overall_top3_survival"],
            "euclidean_balanced_top1_survival_1000": h6_euc["overall_top1_survival"],
            "frontier_only_linear_mean_rho_1000": rob_frontier_joint["overall_mean_spearman_rho"],
            "frontier_only_linear_dirichlet_rho": rob_frontier_joint["dirichlet_mean_spearman_rho"],
            "frontier_only_linear_dirichlet_p05": rob_frontier_joint["dirichlet_p05_spearman_rho"],
            "frontier_only_linear_top3_survival_1000": rob_frontier_joint["overall_top3_survival"],
            "frontier_only_euclidean_mean_rho_1000": rob_frontier_joint["euclidean_utopia_scalarization"]["overall_mean_spearman_rho"],
            "frontier_only_euclidean_top3_survival_1000": rob_frontier_joint["euclidean_utopia_scalarization"]["overall_top3_survival"],
            "pure_layout_linear_mean_rho_1000": rob_pure_all["overall_mean_spearman_rho"],
            "pure_layout_linear_top3_survival_1000": rob_pure_all["overall_top3_survival"],
            "verdict_linear": "SUPPORTED" if h6_lin_pass else "FALSIFIED",
            "verdict_euclidean": "SUPPORTED" if h6_euc_pass else "FALSIFIED",
        },
    }
    (DATA_DIR / "hypothesis-tests-optimization.json").write_text(
        json.dumps(h56_out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    # Exact staged roadmap predictions (M11)
    roadmap_out = simulate_roadmap_stages(
        ui_data,
        baseline,
        bal_joint,
        reps_joint["compact_balanced_5p"],
        reps_wl["atas_integrated_balanced"],
    )
    (DATA_DIR / "roadmap-predictions.json").write_text(
        json.dumps(roadmap_out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print(json.dumps(h56_out, indent=2, ensure_ascii=False))
    print("\n=== Search Space Constraint Filtering (m7) ===")
    print(json.dumps(rob_out["search_space_summary"], indent=2, ensure_ascii=False))
    print("\n=== Representative Candidates (with ADHD-High metrics) ===")
    for label, obj in [
        ("BASELINE", baseline),
        ("JOINT_BALANCED", reps_joint["atas_integrated_balanced"]),
        ("JOINT_SPEED_FIRST", reps_joint["speed_first"]),
        ("JOINT_SAFETY_SUP", reps_joint["safety_supervision_first"]),
        ("JOINT_MIN_J3", reps_joint["supervision_min_j3"]),
        ("JOINT_COMPACT_5P", reps_joint["compact_balanced_5p"]),
        ("WATCHLIST_KEPT_BALANCED", reps_wl["atas_integrated_balanced"]),
        ("PURE_BALANCED", reps_pure["atas_integrated_balanced"]),
    ]:
        s = serialize_row(obj, label, include_adhd=True)
        print(
            f"  {label:25s} | {s['layout_id']} {s['topo_id']} ({s['shell_mode']}) | "
            f"J1={s['J1_time_s']:.3f}s ({s['delta_J1_pct_vs_base']:+.1f}%) "
            f"J2={s['J2_err_cost']:.4f} ({s['delta_J2_pct_vs_base']:+.1f}%) "
            f"J3={s['J3_seev_delay_s']:.2f}s ({s['delta_J3_pct_vs_base']:+.1f}%) | "
            f"ADHD-Hi: T={s['adhd_high_J1_time_s']:.3f}s L={s['adhd_high_J3_seev_delay_s']:.1f}s miss60={s['adhd_high_t05_miss_60s']:.3f} | "
            f"{s['visible_panels']} (tab:{s['tabbed_hidden']})"
        )


if __name__ == "__main__":
    main()
