# SPDX-License-Identifier: AGPL-3.0-only
"""Computational cognitive model for KATANAview vs official-doc-verified competitors.

Implements pre-registered equations (preregistration.md) with Reviewer #2 revisions:
  - KLM-GOMS base operators (Al-Megren 2018; Al-Megren et al. 2018; Jorritsma et al. 2015)
  - Fitts's Law with 2D min-dimension width & Gaussian motor-slip probability
    (Wobbrock & Gajos 2009; Madou et al. 2023; Burno et al. 2015; Yamanaka & MacKenzie 2026),
    dynamically computed from actual split-tree panel rectangles and chart center
  - Search-Decision-Pointing menu model (Cockburn et al. 2007; Large et al. 2017;
    Sleimen-Malkoun et al. 2013; Silva 2019)
  - Panel-identity-aware SEEV / N-SEEV supervisory attention allocation & anomaly detection
    latency excluding self-distraction when the monitored channel is visible on screen
    (Steelman 2011; Cassavaugh et al. 2013; Niemann 2013; Imbert et al. 2014;
    Eisma 2021; Politowicz 2024)
  - Working memory load, mutual interference, and mode/device-specific error model
    (Oberauer & Kliegl 2006; Cowan 2010; Ament et al. 2010; Oberauer et al. 2016; Moon et al. 2016)
  - Adult ADHD parameter sensitivity via Ex-Gaussian attentional drift, distractibility,
    and time-on-task omission scaling (Kofler et al. 2013; Gmehlin et al. 2014; Tucha et al. 2015;
    Gu et al. 2018; Galloway-Long et al. 2021; Mohamed et al. 2021; Moses et al. 2022;
    Bella-Fernandez et al. 2023; Superbia-Guimaraes et al. 2026)
"""

from __future__ import annotations

import csv
import json
import math
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import numpy as np

STUDY_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = STUDY_DIR / "data"

# Panel-identity-aware SEEV distractor profiles: (salience, effort, expectancy, value)
# Differentiates high-motion dynamic feeds (chart, DOM, watchlist) from low-salience static panels
# (accounts, orderTicket, journal, symbolDetails). When a panel is the monitored target itself
# (e.g., runCenter in T05), it is excluded from competing distractors.
PANEL_SEEV_PROFILE: dict[str, tuple[float, float, float, float]] = {
    "chart": (0.72, 0.10, 0.85, 0.80),          # Central candlestick/orderflow canvas
    "dom": (0.68, 0.25, 0.65, 0.65),            # Rapidly flashing bid/ask price ladder
    "watchlist": (0.52, 0.30, 0.50, 0.45),      # Streaming multi-symbol price ticks
    "positions": (0.48, 0.22, 0.60, 0.65),      # Live unrealized PnL & exposure rows
    "alerts": (0.46, 0.30, 0.42, 0.48),         # Triggered alerts stream
    "orders": (0.40, 0.28, 0.45, 0.45),         # Active working orders list
    "symbolDetails": (0.35, 0.35, 0.30, 0.35),  # Mostly static contract/symbol specs
    "orderTicket": (0.28, 0.25, 0.35, 0.40),    # Static order entry form
    "accounts": (0.24, 0.35, 0.25, 0.30),       # Low-motion account selector / balance card
    "journal": (0.22, 0.35, 0.20, 0.25),        # Static historical trade audit log
    "runCenter": (0.55, 0.28, 0.50, 0.70),      # Strategy engine status (excluded when target)
}

DESTRUCTIVE_TASK_IDS: frozenset[str] = frozenset({"T02", "T03", "T08", "T09", "T10", "T12", "T17"})


@dataclass(frozen=True)
class CognitiveParams:
    """Literature-grounded cognitive parameters (frozen in preregistration.md)."""

    # Tier 1: KLM-GOMS (s)
    t_key: float = 0.20          # Skilled typist 55 wpm (Al-Megren 2018)
    t_home: float = 0.40         # Hand homing keyboard <-> mouse
    t_mental: float = 1.35       # Mental preparation operator M
    # Tier 3: Controlled price-line drag calibration
    t_drag_per_px: float = 0.0022
    t_drag_settle: float = 0.35

    # Tier 1: Fitts's Law (desktop mouse)
    fitts_a: float = 0.1112      # Madou et al. 2023 (111.2 ms)
    fitts_tp: float = 4.72       # Wobbrock & Gajos 2009 (4.72 bits/s)
    sigma_motor_px: float = 6.9  # Yields ~4.2% boundary slip at W=28 px (Madou et al. 2023: 95.8% hit)

    # Tier 1: Menu Visual Search + Hick-Hyman (Cockburn et al. 2007; Large et al. 2017)
    expertise_alpha: float = 0.50
    vs_st_slope: float = 0.029   # Structured menu: 29 ms/item (Large et al. 2017, R^2=0.97)
    vs_st_intercept: float = 0.44
    vs_un_slope: float = 0.100   # Unstructured/mixed menu: 100 ms/item (Large et al. 2017, R^2=0.99)
    hh_slope: float = 0.069      # Experienced structured Hick-Hyman: 69 ms/bit (Large et al. 2017, R^2=0.84)
    hh_intercept: float = 0.094

    # Tier 1 (WM capacity) & Tier 3 (procedural error / safety-gate calibration)
    wm_capacity: float = 4.0     # Cowan 2010
    base_step_error: float = 0.015
    wm_overload_odds_mult: float = 2.1
    device_step_err_coeff: float = 0.30   # Ament et al. 2010 device-specific step error scaling
    mode_switch_error: float = 0.035
    hotkey_conflict_error: float = 0.060  # Cross-scope semantic collision (e.g. R: Reverse vs Restore)
    confirm_mitigation: float = 0.78      # Confirmation dialog catches 78% of slips
    hold_confirm_mitigation: float = 0.94 # 2s hold-to-confirm catches 94% of accidental triggers
    unconfirmed_destructive_mult: float = 1.35  # Unmitigated destructive action multiplier

    # Tier 1/3: SEEV / N-SEEV attention allocation (Niemann 2013; Eisma 2021; Imbert et al. 2014)
    seev_s: float = 0.30
    seev_e: float = 0.25
    seev_x: float = 0.20
    seev_v: float = 0.25
    seev_beta: float = 5.5       # Softmax temperature calibrated so S=0.85 banner -> ~4-6s, S=0 hidden -> >60s
    scan_interval_s: float = 2.0

    # Tier 1: Adult ADHD profile modifiers (1.0 / 0.0 for neurotypical baseline)
    adhd_tau_per_step_s: float = 0.0     # Ex-Gaussian exponential attentional lapse tail per cognitive op
    adhd_sigma_mult: float = 1.0         # Gaussian RT variability multiplier
    adhd_distract_search_mult: float = 1.0  # Unstructured visual search & clutter penalty (Mohamed 2021)
    adhd_tot_miss_mult: float = 1.0      # Time-on-task sustained attention omission multiplier (Tucha 2015)
    adhd_interruption_err_mult: float = 1.0  # Everyday slip/omission multiplier on multi-step nested tasks


NEUROTYPICAL = CognitiveParams()

ADHD_MODERATE = replace(
    NEUROTYPICAL,
    adhd_tau_per_step_s=0.22,       # Gmehlin 2014 (tau d=0.68), Kofler 2013 (adult RTV g=0.46)
    adhd_sigma_mult=1.22,           # Gmehlin 2014 (sigma d=0.54)
    adhd_distract_search_mult=1.35, # Mohamed 2021 (distractibility r=-0.39, selective attn r=-0.34)
    adhd_tot_miss_mult=1.45,        # Tucha 2015 (TOT omission increase)
    adhd_interruption_err_mult=1.40,
)

ADHD_HIGH = replace(
    NEUROTYPICAL,
    adhd_tau_per_step_s=0.42,       # Severe / unmedicated upper adult ADHD bound
    adhd_sigma_mult=1.42,
    adhd_distract_search_mult=1.65,
    adhd_tot_miss_mult=1.90,
    adhd_interruption_err_mult=1.85,
)

ADHD_HIGH_LOW_WM = replace(
    ADHD_HIGH,
    wm_capacity=3.2,                # Sensitivity boundary if WM capacity is also reduced (Gu et al. 2018)
)


@dataclass
class TaskSpec:
    task_id: str
    name_zh: str
    category: str
    freq_per_hour: float
    severity_weight: float          # 1.0 benign, 4.0-6.0 financial friction, 8.0-10.0 severe/catastrophic
    mouse_clicks: int
    keystrokes: int
    homing_ops: int
    mental_ops: int
    menu_items: int                 # Set size of primary menu/list scanned (0/1 if none)
    menu_structured: bool
    wm_chunks: int
    mode_switches: int              # Tab switches, pane opens, dialog switches, scope switches
    device_specific_steps: int      # Steps tied to UI structure rather than trading goal (Ament et al. 2010)
    confirm_dialogs: int
    hold_ms: int = 0
    drag_px: float = 0.0
    hotkey_conflict: bool = False
    unconfirmed_destructive: bool = False
    pointer_targets: list[dict[str, float]] = field(default_factory=list)
    # Supervisory anomaly detection attributes (for T05 / monitoring tasks)
    is_supervisory: bool = False
    salience: float = 0.0
    expectancy: float = 0.15
    value: float = 0.90
    effort_between: float = 0.80
    clutter_aois: int = 4
    visible_panels: tuple[str, ...] = ("chart", "watchlist", "symbolDetails", "dom")
    target_panel: str = "runCenter"


def fitts_time(dist_px: float, width_px: float, height_px: float, p: CognitiveParams) -> float:
    w_eff = max(min(width_px, height_px), 8.0)
    id_bits = math.log2(max(dist_px, 1.0) / w_eff + 1.0)
    return p.fitts_a + id_bits / p.fitts_tp


def fitts_slip_prob(width_px: float, height_px: float, p: CognitiveParams) -> float:
    w_eff = max(min(width_px, height_px), 8.0)
    # Gaussian 1D miss probability along constrained axis (Silva 2019; Burno et al. 2015)
    z = w_eff / (2.0 * math.sqrt(2.0) * p.sigma_motor_px)
    return max(0.001, 1.0 - math.erf(z))


def menu_search_decision_time(n_items: int, structured: bool, p: CognitiveParams) -> float:
    if n_items <= 1:
        return 0.0
    if structured:
        t_vs = p.vs_st_slope * n_items + p.vs_st_intercept
        t_vs *= 1.0 + 0.35 * (p.adhd_distract_search_mult - 1.0)
        t_hh = p.hh_slope * math.log2(n_items + 1.0) + p.hh_intercept
        return (1.0 - p.expertise_alpha) * t_vs + p.expertise_alpha * t_hh
    else:
        # Unstructured / multi-origin mixed menu: linear visual search persists (Large et al. 2017)
        t_vs = p.vs_un_slope * n_items * p.adhd_distract_search_mult
        t_hh = (p.hh_slope * 1.4) * math.log2(n_items + 1.0) + p.hh_intercept
        alpha_eff = p.expertise_alpha * 0.35
        return (1.0 - alpha_eff) * t_vs + alpha_eff * t_hh


def seev_detection_metrics(
    salience: float,
    expectancy: float,
    value: float,
    effort_between: float,
    clutter_aois: int,
    p: CognitiveParams,
    visible_panels: tuple[str, ...] | None = None,
    target_panel: str | None = "runCenter",
) -> dict[str, float]:
    """Compute panel-identity-aware SEEV attention probability, detection latency (s), and 60s miss prob."""
    u_target = p.seev_s * salience - p.seev_e * effort_between + p.seev_x * expectancy + p.seev_v * value

    active_comps: list[float] = []
    if visible_panels:
        for pan in visible_panels:
            if target_panel and pan == target_panel:
                # Never count the monitored target panel as a competing distractor against itself
                continue
            s_i, e_i, x_i, v_i = PANEL_SEEV_PROFILE.get(pan, (0.45, 0.35, 0.40, 0.40))
            u_i = (
                p.seev_s * (s_i * p.adhd_distract_search_mult)
                - p.seev_e * e_i
                + p.seev_x * x_i
                + p.seev_v * v_i
            )
            active_comps.append(u_i)
    if not active_comps:
        # Fallback if only target panel exists or visible_panels omitted
        fallback_panels = ("chart", "dom", "watchlist", "symbolDetails")
        for idx in range(max(1, clutter_aois)):
            pan = fallback_panels[idx] if idx < len(fallback_panels) else "generic"
            s_i, e_i, x_i, v_i = PANEL_SEEV_PROFILE.get(pan, (0.45, 0.35, 0.40, 0.40))
            active_comps.append(
                p.seev_s * (s_i * p.adhd_distract_search_mult)
                - p.seev_e * e_i
                + p.seev_x * x_i
                + p.seev_v * v_i
            )

    all_u = [u_target] + active_comps
    max_u = max(all_u)
    exps = [math.exp(p.seev_beta * (u - max_u)) for u in all_u]
    p_aoi = exps[0] / sum(exps)

    # Time-on-task sustained attention omission scaling when salience is low (Tucha 2015)
    tot_penalty = 1.0 + (p.adhd_tot_miss_mult - 1.0) * max(0.0, 1.0 - salience)
    p_aoi_eff = max(1e-4, min(0.95, p_aoi / tot_penalty))

    expected_delay_s = p.scan_interval_s / p_aoi_eff
    n_scans_60s = 60.0 / p.scan_interval_s
    p_miss_60s = (1.0 - p_aoi_eff) ** n_scans_60s
    return {
        "p_aoi": p_aoi_eff,
        "expected_delay_s": expected_delay_s,
        "p_miss_60s": p_miss_60s,
    }


def evaluate_task(task: TaskSpec, p: CognitiveParams) -> dict[str, float]:
    """Analytical expected execution time, component breakdown, error prob, and SEEV latency."""
    t_klm_base = (
        task.keystrokes * p.t_key
        + task.homing_ops * p.t_home
        + task.mental_ops * p.t_mental
        + task.hold_ms / 1000.0
    )
    t_fitts = sum(fitts_time(pt["dist_px"], pt["width_px"], pt["height_px"], p) for pt in task.pointer_targets)
    t_drag = (task.drag_px * p.t_drag_per_px + p.t_drag_settle) if task.drag_px > 0 else 0.0
    t_menu = menu_search_decision_time(task.menu_items, task.menu_structured, p)

    # Attentional drift expectation from Ex-Gaussian tau across cognitive steps
    n_cog_steps = max(1, task.mental_ops + task.mode_switches + task.device_specific_steps)
    t_adhd_drift = n_cog_steps * p.adhd_tau_per_step_s

    total_time_s = t_klm_base + t_fitts + t_drag + t_menu + t_adhd_drift

    # 1. Motor slip across clicks (Fitts)
    p_no_slip = 1.0
    for pt in task.pointer_targets:
        p_no_slip *= 1.0 - fitts_slip_prob(pt["width_px"], pt["height_px"], p)
    p_motor_err = 1.0 - p_no_slip

    # 2. Working memory + device-specific step error (Ament et al. 2010; Oberauer et al. 2016)
    overload = max(0.0, task.wm_chunks - p.wm_capacity)
    odds_wm = (p.base_step_error / (1.0 - p.base_step_error)) * (p.wm_overload_odds_mult ** overload)
    odds_wm *= 1.0 + p.device_step_err_coeff * task.device_specific_steps
    odds_wm *= 1.0 + (p.adhd_interruption_err_mult - 1.0) * (0.25 * task.mode_switches + 0.20 * task.device_specific_steps)
    p_wm_err = odds_wm / (1.0 + odds_wm)

    # 3. Mode-switch & hotkey-conflict error
    p_mode_err = 1.0 - ((1.0 - p.mode_switch_error * p.adhd_interruption_err_mult) ** task.mode_switches)
    if task.hotkey_conflict:
        p_mode_err = 1.0 - (1.0 - p_mode_err) * (1.0 - p.hotkey_conflict_error * p.adhd_interruption_err_mult)

    p_raw_err = 1.0 - (1.0 - p_motor_err) * (1.0 - p_wm_err) * (1.0 - p_mode_err)

    # Safety gates mitigate execution error into a caught/recoverable slip
    if task.hold_ms >= 1500:
        p_exec_err = p_raw_err * (1.0 - p.hold_confirm_mitigation)
    elif task.confirm_dialogs > 0:
        p_exec_err = p_raw_err * (1.0 - p.confirm_mitigation)
    else:
        p_exec_err = p_raw_err
        if task.unconfirmed_destructive:
            p_exec_err = min(0.95, p_exec_err * p.unconfirmed_destructive_mult)

    seev = (
        seev_detection_metrics(
            task.salience,
            task.expectancy,
            task.value,
            task.effort_between,
            task.clutter_aois,
            p,
            visible_panels=task.visible_panels,
            target_panel=task.target_panel,
        )
        if task.is_supervisory
        else {"p_aoi": math.nan, "expected_delay_s": 0.0, "p_miss_60s": 0.0}
    )

    return {
        "total_time_s": total_time_s,
        "t_klm_base": t_klm_base,
        "t_fitts": t_fitts,
        "t_drag": t_drag,
        "t_menu": t_menu,
        "t_adhd_drift": t_adhd_drift,
        "p_motor_err": p_motor_err,
        "p_wm_err": p_wm_err,
        "p_mode_err": p_mode_err,
        "p_raw_err": p_raw_err,
        "p_exec_err": p_exec_err,
        "expected_error_cost": p_exec_err * task.severity_weight,
        "seev_delay_s": seev["expected_delay_s"],
        "seev_miss_60s": seev["p_miss_60s"],
        "n_cog_steps": float(n_cog_steps),
    }


def simulate_task_mc(task: TaskSpec, p: CognitiveParams, n_trials: int, rng: np.random.Generator) -> dict[str, float]:
    """Monte Carlo simulation capturing Ex-Gaussian reaction-time tails for neurotypical vs ADHD."""
    det = evaluate_task(task, p)
    base_mu = det["total_time_s"] - det["t_adhd_drift"]
    base_sd = max(0.08, 0.112 * base_mu * p.adhd_sigma_mult)
    gauss = np.clip(rng.normal(base_mu, base_sd, size=n_trials), base_mu * 0.45, None)

    n_steps = int(det["n_cog_steps"])
    if p.adhd_tau_per_step_s > 0.0:
        drift = rng.gamma(shape=n_steps, scale=p.adhd_tau_per_step_s, size=n_trials)
    else:
        drift = rng.gamma(shape=n_steps, scale=0.04, size=n_trials)

    slips = rng.random(size=n_trials) < det["p_raw_err"]
    rework = np.where(slips, rng.uniform(1.2, 3.0, size=n_trials), 0.0)

    samples = gauss + drift + rework
    return {
        "mc_mean_s": float(np.mean(samples)),
        "mc_median_s": float(np.median(samples)),
        "mc_sd_s": float(np.std(samples, ddof=1)),
        "mc_p95_s": float(np.percentile(samples, 95)),
    }


def build_katanaview_tasks(
    ui_data: dict[str, Any],
    viewport_key: str = "default_layout_1920x1080",
    overrides: dict[str, Any] | None = None,
) -> list[TaskSpec]:
    """Construct the 20 KATANAview real tasks grounded in extracted UI JSON.

    Supports overrides for ablation study (run_ablation.py) and layout optimization (optimize_layout.py),
    including dynamic split-tree panel_rects and chart_rect geometry.
    """
    ov = overrides or {}
    layout = ui_data[viewport_key]
    css = ui_data["css_and_constants"]
    flags = ui_data["architecture_flags"]
    cat = ui_data["catalog"]

    vw = float(layout["viewport"]["width"])
    tool_h = float(css["panel_tool_height_px"])       # 28 px
    topbar_h = float(css["topbar_control_height_px"]) # 28 px
    group_w = float(css["panel_group_min_width_px"])  # 28 px
    estop_hold_ms = int(ov.get("estop_hold_ms", css["estop_hold_ms"]))

    visible_list: list[str] = list(ov.get("visible_panels", ["chart", "watchlist", "symbolDetails", "dom"]))
    visible_panels: set[str] = set(visible_list)
    visible_tuple: tuple[str, ...] = tuple(visible_list)
    tabbed_hidden: set[str] = set(ov.get("tabbed_hidden", ["accounts"]))
    topbar_controls_n: int = int(ov.get("topbar_controls_n", layout["visible_topbar_controls_default"]))
    clutter_aois: int = int(ov.get("clutter_aois", len(visible_panels)))
    add_menu_rows: int = int(ov.get("add_menu_rows", cat["top_level_menu_rows"]))  # 18
    add_menu_structured: bool = bool(ov.get("add_menu_structured", False))
    run_center_badge: bool = bool(ov.get("run_center_badge", flags["run_center_button_has_live_badge"]))
    engine_stop_toast: bool = bool(ov.get("engine_stop_toast", flags["alert_toasts_subscribes_engine_stop"]))
    estop_always_visible: bool = bool(ov.get("estop_always_visible", not flags["global_estop_hidden_when_idle"]))
    trade_lock_visible: bool = bool(ov.get("trade_lock_visible", True))
    live_confirm_default: bool = bool(ov.get("live_confirm_default", flags["live_account_confirms_by_default_when_threshold_empty"]))
    r_hotkey_conflict: bool = bool(ov.get("r_hotkey_conflict", True))
    chart_account_badge_present: bool = bool(ov.get("chart_account_badge_present", True))

    # Dynamic chart center & panel rectangles (falls back to defaultLayout panes when not overridden)
    panel_rects: dict[str, dict[str, float]] = dict(ov.get("panel_rects", {}))
    if not panel_rects:
        default_panes = layout["panes"]
        panel_rects = {
            "chart": default_panes[0],
            "watchlist": default_panes[1],
            "symbolDetails": default_panes[2],
            "dom": default_panes[3],
        }
    chart_rect = ov.get("chart_rect") or panel_rects.get("chart") or layout["panes"][0]
    cx, cy = float(chart_rect["cx"]), float(chart_rect["cy"])

    def dist_to(x: float, y: float) -> float:
        return math.hypot(x - cx, y - cy)

    def panel_dist(panel_name: str, fallback: float) -> float:
        r = panel_rects.get(panel_name)
        if r is not None:
            return dist_to(float(r["cx"]), float(r["cy"]))
        return fallback

    def panel_tab_dist(host_panel: str, fallback_pane: dict[str, Any]) -> float:
        r = panel_rects.get(host_panel) or fallback_pane
        return dist_to(float(r["x"]) + 110.0, float(r["y"]) + 14.0)

    # Dynamic topbar and panel distances from the actual chart center
    add_btn_dist = dist_to(180.0, 18.0)
    main_menu_dist = dist_to(26.0, 18.0)
    run_btn_dist = dist_to(vw - 306.0, 18.0)
    dock_sync_dist = dist_to(vw - 142.0, 18.0)
    lock_btn_dist = dist_to(vw - 20.0, 18.0)
    estop_btn_dist = dist_to(vw - 80.0, 18.0)

    p4_fallback = layout["panes"][3]
    p4_center_dist = dist_to(float(p4_fallback["cx"]), float(p4_fallback["cy"]))
    p4_tab_dist = panel_tab_dist("dom", p4_fallback)

    dom_visible_dist = panel_dist("dom", p4_center_dist)
    pos_visible_dist = float(ov.get("positions_dist_px", panel_dist("positions", 420.0)))
    journal_visible_dist = panel_dist("journal", pos_visible_dist)
    ticket_visible_dist = float(ov.get("ticket_dist_px", panel_dist("orderTicket", 460.0)))
    accounts_visible_dist = float(
        ov.get("accounts_dist_px", panel_dist("accounts", panel_dist("orderTicket", p4_center_dist)))
    )
    run_center_visible_dist = panel_dist("runCenter", 480.0)
    alerts_visible_dist = panel_dist("alerts", 460.0)

    confirm_flag = 1 if live_confirm_default else 0
    confirm_target = {"dist_px": 260.0, "width_px": 88.0, "height_px": 32.0}

    tasks: list[TaskSpec] = []

    # T01: 换品种 (direct typing on chart opens SymbolSearch -> 4 chars + Enter, linked group A auto-syncs)
    tasks.append(TaskSpec(
        task_id="T01", name_zh="换品种（从当前图切到另一品种并同步联动面板）",
        category="navigation_analysis", freq_per_hour=18.0, severity_weight=1.0,
        mouse_clicks=0, keystrokes=5, homing_ops=0, mental_ops=1,
        menu_items=5, menu_structured=True, wm_chunks=1, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=0, pointer_targets=[]
    ))

    # T02: 图上改止损 (drag SL pill on chart; live account defaults to confirmation dialog)
    t02_targets = [{"dist_px": 340.0, "width_px": 72.0, "height_px": 22.0}]
    if confirm_flag:
        t02_targets.append(confirm_target)
    tasks.append(TaskSpec(
        task_id="T02", name_zh="图上改止损（拖动已有止损线到新价位）",
        category="position_risk_control", freq_per_hour=6.0, severity_weight=6.0,
        mouse_clicks=1 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=1 + confirm_flag,
        menu_items=1, menu_structured=True, wm_chunks=2, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=confirm_flag, drag_px=120.0,
        unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t02_targets
    ))

    # T03: 全平 (Flatten all positions)
    if "positions" in visible_panels:
        t03_targets = [{"dist_px": pos_visible_dist, "width_px": 72.0, "height_px": tool_h}]
        if confirm_flag:
            t03_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T03", name_zh="全平（平掉当前或全部账户未平持仓并撤挂单）",
            category="emergency_risk", freq_per_hour=1.2, severity_weight=10.0,
            mouse_clicks=1 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=1 + confirm_flag,
            menu_items=4, menu_structured=True, wm_chunks=2, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t03_targets
        ))
    elif "positions" in tabbed_hidden:
        t03_targets = [
            {"dist_px": p4_tab_dist, "width_px": 84.0, "height_px": tool_h},
            {"dist_px": 220.0, "width_px": 72.0, "height_px": tool_h},
        ]
        if confirm_flag:
            t03_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T03", name_zh="全平（平掉当前或全部账户未平持仓并撤挂单）",
            category="emergency_risk", freq_per_hour=1.2, severity_weight=10.0,
            mouse_clicks=2 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=2 + confirm_flag,
            menu_items=5, menu_structured=True, wm_chunks=3, mode_switches=1,
            device_specific_steps=1, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t03_targets
        ))
    else:
        t03_targets = [
            {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
            {"dist_px": 180.0, "width_px": 180.0, "height_px": 30.0},
            {"dist_px": 170.0, "width_px": 160.0, "height_px": 30.0},
            {"dist_px": 460.0, "width_px": 72.0, "height_px": tool_h},
        ]
        if confirm_flag:
            t03_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T03", name_zh="全平（平掉当前或全部账户未平持仓并撤挂单）",
            category="emergency_risk", freq_per_hour=1.2, severity_weight=10.0,
            mouse_clicks=4 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=3 + confirm_flag,
            menu_items=add_menu_rows + 6, menu_structured=add_menu_structured, wm_chunks=4,
            mode_switches=2, device_specific_steps=3, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t03_targets
        ))

    # T04: 查某笔为什么买 (Audit why a trade was bought)
    if "positions" in visible_panels or "trades" in visible_panels or "journal" in visible_panels:
        t04_anchor_dist = pos_visible_dist if "positions" in visible_panels else journal_visible_dist
        tasks.append(TaskSpec(
            task_id="T04", name_zh="查某笔为什么买（追溯订单来源、策略信号、网关判定与成交明细）",
            category="audit_review", freq_per_hour=1.5, severity_weight=3.0,
            mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=6, menu_structured=True, wm_chunks=3, mode_switches=1,
            device_specific_steps=1, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": t04_anchor_dist, "width_px": 220.0, "height_px": 28.0},
                {"dist_px": 140.0, "width_px": 160.0, "height_px": 28.0},
                {"dist_px": 280.0, "width_px": 200.0, "height_px": 28.0},
            ]
        ))
    else:
        tasks.append(TaskSpec(
            task_id="T04", name_zh="查某笔为什么买（追溯订单来源、策略信号、网关判定与成交明细）",
            category="audit_review", freq_per_hour=1.5, severity_weight=3.0,
            mouse_clicks=5, keystrokes=4, homing_ops=1, mental_ops=4,
            menu_items=add_menu_rows + 6, menu_structured=add_menu_structured, wm_chunks=5,
            mode_switches=3, device_specific_steps=3, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
                {"dist_px": 180.0, "width_px": 180.0, "height_px": 30.0},
                {"dist_px": 170.0, "width_px": 160.0, "height_px": 30.0},
                {"dist_px": 420.0, "width_px": 220.0, "height_px": 28.0},
                {"dist_px": 180.0, "width_px": 160.0, "height_px": 28.0},
            ]
        ))

    # T05: 发现策略停了 (Detect strategy stopped / risk halt while supervising on default workspace)
    if "runCenter" in visible_panels:
        t05_sal = 0.86 if engine_stop_toast else 0.72
        t05_ef = 0.18
        t05_ex = 0.55
        t05_clicks = 1
        t05_modes = 0
        t05_dev = 0
        t05_targets = [{"dist_px": run_center_visible_dist, "width_px": 220.0, "height_px": 36.0}]
    elif run_center_badge and engine_stop_toast:
        t05_sal = 0.90
        t05_ef = 0.20
        t05_ex = 0.45
        t05_clicks = 1
        t05_modes = 1
        t05_dev = 0
        t05_targets = [{"dist_px": run_btn_dist, "width_px": 96.0, "height_px": topbar_h}]
    elif run_center_badge:
        t05_sal = 0.48
        t05_ef = 0.40
        t05_ex = 0.30
        t05_clicks = 2
        t05_modes = 1
        t05_dev = 1
        t05_targets = [
            {"dist_px": run_btn_dist, "width_px": 96.0, "height_px": topbar_h},
            {"dist_px": 320.0, "width_px": 240.0, "height_px": 36.0},
        ]
    else:
        t05_sal = 0.02
        t05_ef = 0.85
        t05_ex = 0.12
        t05_clicks = 2
        t05_modes = 2
        t05_dev = 2
        t05_targets = [
            {"dist_px": run_btn_dist, "width_px": 88.0, "height_px": topbar_h},
            {"dist_px": 380.0, "width_px": 240.0, "height_px": 36.0},
        ]
    tasks.append(TaskSpec(
        task_id="T05", name_zh="发现策略停了（在主看盘界面中察觉自动策略停止或风控熔断并定位原因）",
        category="supervisory_anomaly", freq_per_hour=0.6, severity_weight=10.0,
        mouse_clicks=t05_clicks, keystrokes=0, homing_ops=0, mental_ops=1 + t05_modes,
        menu_items=topbar_controls_n, menu_structured=True, wm_chunks=2 + t05_modes,
        mode_switches=t05_modes, device_specific_steps=t05_dev, confirm_dialogs=0,
        pointer_targets=t05_targets, is_supervisory=True,
        salience=t05_sal, expectancy=t05_ex, value=0.95, effort_between=t05_ef,
        clutter_aois=clutter_aois, visible_panels=visible_tuple, target_panel="runCenter"
    ))

    # T06: 切账户 (Switch active account context)
    if "accounts" in visible_panels or "orderTicket" in visible_panels:
        tasks.append(TaskSpec(
            task_id="T06", name_zh="切账户（将当前交易/持仓上下文从账户 A 切换到账户 B）",
            category="account_context", freq_per_hour=2.5, severity_weight=6.0,
            mouse_clicks=2, keystrokes=0, homing_ops=0, mental_ops=1,
            menu_items=5, menu_structured=True, wm_chunks=2, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": accounts_visible_dist, "width_px": 130.0, "height_px": tool_h},
                {"dist_px": 80.0, "width_px": 150.0, "height_px": 28.0},
            ]
        ))
    elif "accounts" in tabbed_hidden:
        tasks.append(TaskSpec(
            task_id="T06", name_zh="切账户（将当前交易/持仓上下文从账户 A 切换到账户 B）",
            category="account_context", freq_per_hour=2.5, severity_weight=6.0,
            mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=5, menu_structured=True, wm_chunks=3, mode_switches=1,
            device_specific_steps=1, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": p4_tab_dist, "width_px": 72.0, "height_px": tool_h},
                {"dist_px": 150.0, "width_px": 130.0, "height_px": tool_h},
                {"dist_px": 80.0, "width_px": 150.0, "height_px": 28.0},
            ]
        ))
    else:
        tasks.append(TaskSpec(
            task_id="T06", name_zh="切账户（将当前交易/持仓上下文从账户 A 切换到账户 B）",
            category="account_context", freq_per_hour=2.5, severity_weight=6.0,
            mouse_clicks=5, keystrokes=0, homing_ops=0, mental_ops=3,
            menu_items=add_menu_rows + 6, menu_structured=add_menu_structured, wm_chunks=4,
            mode_switches=2, device_specific_steps=3, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
                {"dist_px": 180.0, "width_px": 180.0, "height_px": 30.0},
                {"dist_px": 170.0, "width_px": 160.0, "height_px": 30.0},
                {"dist_px": 360.0, "width_px": 130.0, "height_px": tool_h},
                {"dist_px": 80.0, "width_px": 150.0, "height_px": 28.0},
            ]
        ))

    # T07: 切换图表周期 (Direct digits + Enter on chart)
    tasks.append(TaskSpec(
        task_id="T07", name_zh="切换图表周期（如 15m -> 1h）",
        category="navigation_analysis", freq_per_hour=14.0, severity_weight=1.0,
        mouse_clicks=0, keystrokes=3, homing_ops=0, mental_ops=1,
        menu_items=1, menu_structured=True, wm_chunks=1, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=0, pointer_targets=[]
    ))

    # T08: 图上快捷市价下单 (Shift+B / Shift+S + ConfirmOrder on live default)
    t08_targets = [confirm_target] if confirm_flag else []
    t08_wm = 2 if chart_account_badge_present else 3
    tasks.append(TaskSpec(
        task_id="T08", name_zh="图上快捷市价下单（使用图表买卖条或快捷键下市价单）",
        category="order_execution", freq_per_hour=5.0, severity_weight=8.0,
        mouse_clicks=confirm_flag, keystrokes=2, homing_ops=confirm_flag, mental_ops=1 + confirm_flag,
        menu_items=2, menu_structured=True, wm_chunks=t08_wm, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=confirm_flag,
        unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t08_targets
    ))

    # T09: 盘口 DOM 点击下限价单 (uses dynamic dom_visible_dist!)
    if "dom" in visible_panels:
        t09_targets = [{"dist_px": dom_visible_dist, "width_px": 72.0, "height_px": 22.0}]
        if confirm_flag:
            t09_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T09", name_zh="盘口 DOM 点击下限价单",
            category="order_execution", freq_per_hour=8.0, severity_weight=8.0,
            mouse_clicks=1 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=1 + confirm_flag,
            menu_items=1, menu_structured=True, wm_chunks=2, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t09_targets
        ))
    else:
        t09_targets = [
            {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
            {"dist_px": 140.0, "width_px": 180.0, "height_px": 30.0},
            {"dist_px": 420.0, "width_px": 72.0, "height_px": 22.0},
        ]
        if confirm_flag:
            t09_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T09", name_zh="盘口 DOM 点击下限价单",
            category="order_execution", freq_per_hour=8.0, severity_weight=8.0,
            mouse_clicks=3 + confirm_flag, keystrokes=0, homing_ops=0, mental_ops=2 + confirm_flag,
            menu_items=add_menu_rows, menu_structured=add_menu_structured, wm_chunks=3,
            mode_switches=1, device_specific_steps=2, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t09_targets
        ))

    # T10: 打开下单面板填完整限价+止盈止损单
    if "orderTicket" in visible_panels:
        t10_targets = [
            {"dist_px": ticket_visible_dist, "width_px": 110.0, "height_px": tool_h},
            {"dist_px": 90.0, "width_px": 120.0, "height_px": tool_h},
            {"dist_px": 90.0, "width_px": 120.0, "height_px": tool_h},
            {"dist_px": 120.0, "width_px": 180.0, "height_px": 34.0},
        ]
        if confirm_flag:
            t10_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T10", name_zh="打开下单面板填完整限价+止盈止损单",
            category="order_execution", freq_per_hour=3.0, severity_weight=8.0,
            mouse_clicks=4 + confirm_flag, keystrokes=14, homing_ops=2, mental_ops=3 + confirm_flag,
            menu_items=6, menu_structured=True, wm_chunks=4, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t10_targets
        ))
    else:
        t10_targets = [
            {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
            {"dist_px": 220.0, "width_px": 180.0, "height_px": 30.0},
            {"dist_px": 180.0, "width_px": 160.0, "height_px": 30.0},
            {"dist_px": 420.0, "width_px": 110.0, "height_px": tool_h},
            {"dist_px": 90.0, "width_px": 120.0, "height_px": tool_h},
            {"dist_px": 90.0, "width_px": 120.0, "height_px": tool_h},
            {"dist_px": 120.0, "width_px": 180.0, "height_px": 34.0},
        ]
        if confirm_flag:
            t10_targets.append(confirm_target)
        tasks.append(TaskSpec(
            task_id="T10", name_zh="打开下单面板填完整限价+止盈止损单",
            category="order_execution", freq_per_hour=3.0, severity_weight=8.0,
            mouse_clicks=7 + confirm_flag, keystrokes=14, homing_ops=2, mental_ops=4 + confirm_flag,
            menu_items=add_menu_rows + 10, menu_structured=add_menu_structured, wm_chunks=5,
            mode_switches=2, device_specific_steps=3, confirm_dialogs=confirm_flag,
            unconfirmed_destructive=(confirm_flag == 0), pointer_targets=t10_targets
        ))

    # T11: 撤掉当前品种全部挂单 (chart hotkey 'E')
    tasks.append(TaskSpec(
        task_id="T11", name_zh="撤掉当前品种全部挂单",
        category="position_risk_control", freq_per_hour=2.0, severity_weight=4.0,
        mouse_clicks=0, keystrokes=1, homing_ops=0, mental_ops=1,
        menu_items=1, menu_structured=True, wm_chunks=1, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=0, pointer_targets=[]
    ))

    # T12: 一键反手 (chart hotkey 'R' — collides with DOM 'R' = restore trades!)
    t12_targets = [confirm_target] if confirm_flag else []
    tasks.append(TaskSpec(
        task_id="T12", name_zh="一键反手（平当前仓并开同量反向仓）",
        category="position_risk_control", freq_per_hour=0.8, severity_weight=10.0,
        mouse_clicks=confirm_flag, keystrokes=1, homing_ops=confirm_flag, mental_ops=1 + confirm_flag,
        menu_items=1, menu_structured=True, wm_chunks=2, mode_switches=1 if r_hotkey_conflict else 0,
        device_specific_steps=0, confirm_dialogs=confirm_flag,
        hotkey_conflict=r_hotkey_conflict, unconfirmed_destructive=(confirm_flag == 0),
        pointer_targets=t12_targets
    ))

    # T13: 给持仓设保本止损 (chart hotkey 'H')
    tasks.append(TaskSpec(
        task_id="T13", name_zh="给持仓设保本止损（移止损至开仓均价）",
        category="position_risk_control", freq_per_hour=1.8, severity_weight=5.0,
        mouse_clicks=0, keystrokes=1, homing_ops=0, mental_ops=1,
        menu_items=1, menu_structured=True, wm_chunks=1, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=0, pointer_targets=[]
    ))

    # T14: 在当前价格添加价格提醒 (Alt+A -> AlertDialog -> save)
    tasks.append(TaskSpec(
        task_id="T14", name_zh="在当前价格添加价格提醒",
        category="alerts_monitoring", freq_per_hour=3.5, severity_weight=2.0,
        mouse_clicks=1, keystrokes=4, homing_ops=1, mental_ops=2,
        menu_items=4, menu_structured=True, wm_chunks=2, mode_switches=0,
        device_specific_steps=0, confirm_dialogs=1,
        pointer_targets=[{"dist_px": 280.0, "width_px": 92.0, "height_px": 32.0}]
    ))

    # T15: 从触发的提醒跳转到图表对应时间点 (uses dynamic alerts_visible_dist!)
    if "alerts" in visible_panels:
        tasks.append(TaskSpec(
            task_id="T15", name_zh="从触发的提醒跳转到图表对应时间点",
            category="alerts_monitoring", freq_per_hour=3.0, severity_weight=2.0,
            mouse_clicks=1, keystrokes=0, homing_ops=0, mental_ops=1,
            menu_items=4, menu_structured=True, wm_chunks=1, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=0,
            pointer_targets=[{"dist_px": alerts_visible_dist, "width_px": 180.0, "height_px": 28.0}]
        ))
    else:
        tasks.append(TaskSpec(
            task_id="T15", name_zh="从触发的提醒跳转到图表对应时间点",
            category="alerts_monitoring", freq_per_hour=3.0, severity_weight=2.0,
            mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=10, menu_structured=True, wm_chunks=2, mode_switches=1,
            device_specific_steps=2, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": main_menu_dist, "width_px": 36.0, "height_px": topbar_h},
                {"dist_px": 160.0, "width_px": 180.0, "height_px": 30.0},
                {"dist_px": 460.0, "width_px": 180.0, "height_px": 28.0},
            ]
        ))

    # T16: 开启全局交易锁 (Topbar TradeLockToggle 28x28 single click; protective lock is NOT destructive)
    if trade_lock_visible:
        tasks.append(TaskSpec(
            task_id="T16", name_zh="开启全局交易锁（禁止开仓/加仓，仅允许减仓平仓）",
            category="emergency_risk", freq_per_hour=0.5, severity_weight=6.0,
            mouse_clicks=1, keystrokes=0, homing_ops=0, mental_ops=1,
            menu_items=topbar_controls_n, menu_structured=True, wm_chunks=1, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=0, unconfirmed_destructive=False,
            pointer_targets=[{"dist_px": lock_btn_dist, "width_px": topbar_h, "height_px": topbar_h}]
        ))
    else:
        # Reviewer #2 M7 fix: protective trade lock is not a destructive order action;
        # removing topbar access adds extra navigation clicks, mode switch, and device step without spurious 1.35x flag.
        tasks.append(TaskSpec(
            task_id="T16", name_zh="开启全局交易锁（禁止开仓/加仓，仅允许减仓平仓）",
            category="emergency_risk", freq_per_hour=0.5, severity_weight=6.0,
            mouse_clicks=2, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=topbar_controls_n, menu_structured=True, wm_chunks=2, mode_switches=1,
            device_specific_steps=1, confirm_dialogs=0, unconfirmed_destructive=False,
            pointer_targets=[
                {"dist_px": run_btn_dist, "width_px": 88.0, "height_px": topbar_h},
                {"dist_px": 320.0, "width_px": 96.0, "height_px": 32.0},
            ]
        ))

    # T17: 触发全局急停 (GlobalEstop returns null when idle -> must click RunCenterButton -> MonitorView -> hold 2000ms)
    if estop_always_visible or "runCenter" in visible_panels:
        t17_dist = estop_btn_dist if estop_always_visible else run_center_visible_dist
        tasks.append(TaskSpec(
            task_id="T17", name_zh="触发全局急停（停引擎、锁交易、撤开仓挂单、保留保护单）",
            category="emergency_risk", freq_per_hour=0.2, severity_weight=10.0,
            mouse_clicks=1, keystrokes=0, homing_ops=0, mental_ops=1,
            menu_items=topbar_controls_n, menu_structured=True, wm_chunks=1, mode_switches=0,
            device_specific_steps=0, confirm_dialogs=0, hold_ms=estop_hold_ms,
            unconfirmed_destructive=(estop_hold_ms == 0),
            pointer_targets=[{"dist_px": t17_dist, "width_px": 84.0, "height_px": topbar_h}]
        ))
    else:
        tasks.append(TaskSpec(
            task_id="T17", name_zh="触发全局急停（停引擎、锁交易、撤开仓挂单、保留保护单）",
            category="emergency_risk", freq_per_hour=0.2, severity_weight=10.0,
            mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=topbar_controls_n + 4, menu_structured=True, wm_chunks=3, mode_switches=2,
            device_specific_steps=2, confirm_dialogs=0, hold_ms=estop_hold_ms,
            unconfirmed_destructive=(estop_hold_ms == 0),
            pointer_targets=[
                {"dist_px": run_btn_dist, "width_px": 88.0, "height_px": topbar_h},
                {"dist_px": 240.0, "width_px": 88.0, "height_px": 30.0},
                {"dist_px": 320.0, "width_px": 96.0, "height_px": 32.0},
            ]
        ))

    # T18: 向工作区添加一个未默认打开的核心面板（如仓位表 Positions）
    tasks.append(TaskSpec(
        task_id="T18", name_zh="向工作区添加一个未默认打开的核心面板（如仓位表 Positions）",
        category="workspace_management", freq_per_hour=1.2, severity_weight=1.0,
        mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
        menu_items=add_menu_rows + 6, menu_structured=add_menu_structured, wm_chunks=3,
        mode_switches=1, device_specific_steps=2, confirm_dialogs=0,
        pointer_targets=[
            {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
            {"dist_px": 180.0, "width_px": 180.0, "height_px": 30.0},
            {"dist_px": 170.0, "width_px": 160.0, "height_px": 30.0},
        ]
    ))

    # T19: 配置多面板联动组 (DockSync topbar popover -> assign group A/B)
    tasks.append(TaskSpec(
        task_id="T19", name_zh="配置多面板联动组（将两张面板绑定同一联动组以同步品种/十字线）",
        category="workspace_management", freq_per_hour=0.8, severity_weight=2.0,
        mouse_clicks=3, keystrokes=0, homing_ops=0, mental_ops=2,
        menu_items=topbar_controls_n, menu_structured=True, wm_chunks=2, mode_switches=0,
        device_specific_steps=1, confirm_dialogs=0,
        pointer_targets=[
            {"dist_px": dock_sync_dist, "width_px": 72.0, "height_px": topbar_h},
            {"dist_px": 140.0, "width_px": group_w, "height_px": tool_h},
            {"dist_px": 64.0, "width_px": group_w, "height_px": tool_h},
        ]
    ))

    # T20: 复盘当日盈亏与连亏/风控状态
    if "journal" in visible_panels or "positions" in visible_panels:
        t20_anchor_dist = journal_visible_dist if "journal" in visible_panels else pos_visible_dist
        tasks.append(TaskSpec(
            task_id="T20", name_zh="复盘当日盈亏与连亏/风控状态（核对策略与手动交易当日表现）",
            category="audit_review", freq_per_hour=1.0, severity_weight=2.0,
            mouse_clicks=2, keystrokes=0, homing_ops=0, mental_ops=2,
            menu_items=6, menu_structured=True, wm_chunks=3, mode_switches=1,
            device_specific_steps=0, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": t20_anchor_dist, "width_px": 120.0, "height_px": tool_h},
                {"dist_px": 180.0, "width_px": 120.0, "height_px": tool_h},
            ]
        ))
    else:
        tasks.append(TaskSpec(
            task_id="T20", name_zh="复盘当日盈亏与连亏/风控状态（核对策略与手动交易当日表现）",
            category="audit_review", freq_per_hour=1.0, severity_weight=2.0,
            mouse_clicks=4, keystrokes=0, homing_ops=0, mental_ops=3,
            menu_items=add_menu_rows + 6, menu_structured=add_menu_structured, wm_chunks=4,
            mode_switches=2, device_specific_steps=3, confirm_dialogs=0,
            pointer_targets=[
                {"dist_px": add_btn_dist, "width_px": topbar_h, "height_px": topbar_h},
                {"dist_px": 180.0, "width_px": 180.0, "height_px": 30.0},
                {"dist_px": 170.0, "width_px": 160.0, "height_px": 30.0},
                {"dist_px": 360.0, "width_px": 120.0, "height_px": tool_h},
            ]
        ))

    return tasks


def evaluate_competitor_record(
    task_meta: dict[str, Any],
    rec: dict[str, Any],
    p: CognitiveParams,
    kv_ref_spec: TaskSpec | None = None,
) -> dict[str, float]:
    """Symmetric competitor task evaluation aligned with KATANAview severity weights and error rules."""
    tid = task_meta["task_id"]
    sev = kv_ref_spec.severity_weight if kv_ref_spec is not None else (
        10.0 if task_meta["category"] in ("emergency_risk", "supervisory_anomaly") else 4.0
    )
    confirm_dialogs = int(rec["confirm_dialogs"])
    hold_ms = int(rec.get("hold_ms", 0))
    is_destructive = (tid in DESTRUCTIVE_TASK_IDS) and (confirm_dialogs == 0) and (hold_ms == 0)
    mouse_clicks = int(rec["mouse_clicks"])
    keystrokes = int(rec["keystrokes"])
    homing_ops = int(rec.get("homing_ops", 1 if (mouse_clicks > 0 and keystrokes > 0) else 0))
    mode_switches = int(rec["mode_switches"])
    dev_steps = int(rec.get("device_specific_steps", max(0, mode_switches)))

    spec = TaskSpec(
        task_id=tid,
        name_zh=task_meta["name_zh"],
        category=task_meta["category"],
        freq_per_hour=float(task_meta["freq_per_hour"]),
        severity_weight=sev,
        mouse_clicks=mouse_clicks,
        keystrokes=keystrokes,
        homing_ops=homing_ops,
        mental_ops=int(rec["mental_ops"]),
        menu_items=int(rec["menu_items"]),
        menu_structured=bool(rec["menu_structured"]),
        wm_chunks=int(rec["wm_chunks"]),
        mode_switches=mode_switches,
        device_specific_steps=dev_steps,
        confirm_dialogs=confirm_dialogs,
        hold_ms=hold_ms,
        drag_px=float(rec.get("drag_px", 0.0)),
        unconfirmed_destructive=is_destructive,
        pointer_targets=rec.get("pointer_targets", []),
        is_supervisory=(tid == "T05"),
        salience=float(rec.get("salience", 0.0)),
        expectancy=float(rec.get("expectancy", 0.25)),
        value=float(rec.get("value", 0.95 if tid == "T05" else 0.90)),
        effort_between=float(rec.get("effort_between", 0.50)),
        clutter_aois=4,
        visible_panels=("chart", "dom", "watchlist", "symbolDetails"),
        target_panel="runCenter",
    )
    return evaluate_task(spec, p)


def main() -> None:
    ui_data = json.loads((DATA_DIR / "katanaview-ui-extracted.json").read_text(encoding="utf-8"))
    comp_data = json.loads((DATA_DIR / "competitor-workflows.json").read_text(encoding="utf-8"))

    kv_tasks_1920 = build_katanaview_tasks(ui_data, "default_layout_1920x1080")
    kv_tasks_1600 = build_katanaview_tasks(ui_data, "default_layout_1600x900")
    kv_tasks_paper = build_katanaview_tasks(ui_data, "default_layout_1920x1080", {"live_confirm_default": False})
    kv_spec_by_id = {t.task_id: t for t in kv_tasks_1920}

    rng = np.random.default_rng(20270102)

    # 1. Per-task predictions (single cached Neurotypical MC run reused in adhd-sensitivity.csv per m4)
    task_rows = []
    nt_mc_cache: dict[str, dict[str, float]] = {}
    nt_ev_cache: dict[str, dict[str, float]] = {}
    for t1920, t1600, tpap in zip(kv_tasks_1920, kv_tasks_1600, kv_tasks_paper):
        ev = evaluate_task(t1920, NEUROTYPICAL)
        ev16 = evaluate_task(t1600, NEUROTYPICAL)
        evp = evaluate_task(tpap, NEUROTYPICAL)
        mc = simulate_task_mc(t1920, NEUROTYPICAL, 4000, rng)
        nt_ev_cache[t1920.task_id] = ev
        nt_mc_cache[t1920.task_id] = mc
        task_rows.append({
            "task_id": t1920.task_id,
            "name_zh": t1920.name_zh,
            "category": t1920.category,
            "freq_per_hour": t1920.freq_per_hour,
            "severity_weight": t1920.severity_weight,
            "kv_time_s": round(ev["total_time_s"], 3),
            "kv_time_1600_s": round(ev16["total_time_s"], 3),
            "kv_time_paper_s": round(evp["total_time_s"], 3),
            "t_klm_base": round(ev["t_klm_base"], 3),
            "t_fitts": round(ev["t_fitts"], 3),
            "t_drag": round(ev["t_drag"], 3),
            "t_menu": round(ev["t_menu"], 3),
            "wm_chunks": t1920.wm_chunks,
            "mode_switches": t1920.mode_switches,
            "p_motor_err": round(ev["p_motor_err"], 4),
            "p_wm_err": round(ev["p_wm_err"], 4),
            "p_mode_err": round(ev["p_mode_err"], 4),
            "p_exec_err": round(ev["p_exec_err"], 4),
            "p_exec_err_paper": round(evp["p_exec_err"], 4),
            "expected_error_cost": round(ev["expected_error_cost"], 4),
            "seev_delay_s": round(ev["seev_delay_s"], 2),
            "seev_miss_60s": round(ev["seev_miss_60s"], 4),
            "mc_median_s": round(mc["mc_median_s"], 3),
            "mc_p95_s": round(mc["mc_p95_s"], 3),
        })

    with (DATA_DIR / "task-predictions.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(task_rows[0].keys()))
        w.writeheader()
        w.writerows(task_rows)

    # 2. Competitor comparison (ONLY verified official-doc tasks, symmetric severity & rules)
    comp_rows = []
    kv_by_id = {r["task_id"]: r for r in task_rows}
    atas_shared_kv_num = 0.0
    atas_shared_at_num = 0.0
    atas_shared_w = 0.0
    atas_slower_25 = []
    t05_atas_delay = None

    for tm in comp_data["tasks"]:
        tid = tm["task_id"]
        kv_r = kv_by_id[tid]
        row: dict[str, Any] = {
            "task_id": tid,
            "name_zh": tm["name_zh"],
            "freq_per_hour": tm["freq_per_hour"],
            "kv_time_s": kv_r["kv_time_s"],
            "kv_exec_err": kv_r["p_exec_err"],
            "kv_seev_delay_s": kv_r["seev_delay_s"],
        }
        for plat in ("TradingView", "ATAS X", "OpenMarket"):
            rec = tm[plat]
            key_p = plat.lower().replace(" ", "_")
            if rec.get("verified"):
                cev = evaluate_competitor_record(tm, rec, NEUROTYPICAL, kv_ref_spec=kv_spec_by_id[tid])
                row[f"{key_p}_verified"] = True
                row[f"{key_p}_time_s"] = round(cev["total_time_s"], 3)
                row[f"{key_p}_exec_err"] = round(cev["p_exec_err"], 4)
                row[f"{key_p}_seev_delay_s"] = round(cev["seev_delay_s"], 2) if tid == "T05" else ""
                row[f"{key_p}_url"] = rec["url"]
                if plat == "ATAS X":
                    w_f = float(tm["freq_per_hour"])
                    atas_shared_kv_num += w_f * kv_r["kv_time_s"]
                    atas_shared_at_num += w_f * cev["total_time_s"]
                    atas_shared_w += w_f
                    if kv_r["kv_time_s"] >= 1.25 * cev["total_time_s"]:
                        atas_slower_25.append(tid)
                    if tid == "T05":
                        t05_atas_delay = cev["seev_delay_s"]
            else:
                row[f"{key_p}_verified"] = False
                row[f"{key_p}_time_s"] = "UNVERIFIED"
                row[f"{key_p}_exec_err"] = "UNVERIFIED"
                row[f"{key_p}_seev_delay_s"] = "UNVERIFIED" if tid == "T05" else ""
                row[f"{key_p}_url"] = ""
        comp_rows.append(row)

    with (DATA_DIR / "competitor-comparison.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(comp_rows[0].keys()))
        w.writeheader()
        w.writerows(comp_rows)

    # 3. Adult ADHD sensitivity analysis (reuses exact Neurotypical MC draw per m4)
    profiles = [
        ("neurotypical", NEUROTYPICAL),
        ("adhd_moderate", ADHD_MODERATE),
        ("adhd_high", ADHD_HIGH),
        ("adhd_high_low_wm", ADHD_HIGH_LOW_WM),
    ]
    adhd_rows = []
    complex_ids = {t.task_id for t in kv_tasks_1920 if (t.mode_switches >= 1 or t.menu_items >= 10 or t.is_supervisory)}

    p95_ratios_complex: list[float] = []
    p95_ratios_direct: list[float] = []
    abs_p95_deltas_complex: list[float] = []
    abs_p95_deltas_direct: list[float] = []
    err_deltas_pp_complex: list[float] = []
    err_deltas_pp_direct: list[float] = []

    for t in kv_tasks_1920:
        row_a: dict[str, Any] = {
            "task_id": t.task_id,
            "name_zh": t.name_zh,
            "complexity_group": "complex_nested" if t.task_id in complex_ids else "direct_focused",
        }
        nt_p95 = nt_mc_cache[t.task_id]["mc_p95_s"]
        nt_err = nt_ev_cache[t.task_id]["p_exec_err"]
        for pname, pp in profiles:
            if pname == "neurotypical":
                ev = nt_ev_cache[t.task_id]
                mc = nt_mc_cache[t.task_id]
            else:
                ev = evaluate_task(t, pp)
                mc = simulate_task_mc(t, pp, 4000, rng)
            row_a[f"{pname}_mean_s"] = round(mc["mc_mean_s"], 3)
            row_a[f"{pname}_p95_s"] = round(mc["mc_p95_s"], 3)
            row_a[f"{pname}_exec_err"] = round(ev["p_exec_err"], 4)
            if t.is_supervisory:
                row_a[f"{pname}_seev_delay_s"] = round(ev["seev_delay_s"], 2)
                row_a[f"{pname}_seev_miss60"] = round(ev["seev_miss_60s"], 4)
            if pname == "adhd_high":
                ratio = mc["mc_p95_s"] / nt_p95
                abs_delta = mc["mc_p95_s"] - nt_p95
                err_delta_pp = 100.0 * (ev["p_exec_err"] - nt_err)
                row_a["adhd_high_p95_ratio"] = round(ratio, 3)
                row_a["adhd_high_abs_p95_delta_s"] = round(abs_delta, 3)
                row_a["adhd_high_err_delta_pp"] = round(err_delta_pp, 2)
                if t.task_id in complex_ids:
                    p95_ratios_complex.append(ratio)
                    abs_p95_deltas_complex.append(abs_delta)
                    err_deltas_pp_complex.append(err_delta_pp)
                else:
                    p95_ratios_direct.append(ratio)
                    abs_p95_deltas_direct.append(abs_delta)
                    err_deltas_pp_direct.append(err_delta_pp)
        adhd_rows.append(row_a)

    with (DATA_DIR / "adhd-sensitivity.csv").open("w", newline="", encoding="utf-8") as f:
        keys: list[str] = []
        for r in adhd_rows:
            for k in r.keys():
                if k not in keys:
                    keys.append(k)
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(adhd_rows)

    # Task-level bootstrap 95% CI on Delta M_95 (H3)
    c_arr = np.array(p95_ratios_complex)
    d_arr = np.array(p95_ratios_direct)
    boot_diffs = []
    for _ in range(2000):
        bc = rng.choice(c_arr, size=len(c_arr), replace=True).mean()
        bd = rng.choice(d_arr, size=len(d_arr), replace=True).mean()
        boot_diffs.append(bc - bd)
    delta_m95 = float(c_arr.mean() - d_arr.mean())
    ci_low, ci_high = float(np.percentile(boot_diffs, 2.5)), float(np.percentile(boot_diffs, 97.5))

    # Evaluate pre-registered hypotheses H1, H2, H3
    r_t_atas = atas_shared_kv_num / atas_shared_at_num
    t05_kv_delay = kv_by_id["T05"]["seev_delay_s"]
    t05_kv_miss60 = kv_by_id["T05"]["seev_miss_60s"]
    h1_pass = (r_t_atas > 1.10) and (len(atas_slower_25) >= 3) and ("T03" in atas_slower_25) and ("T06" in atas_slower_25)
    h2_pass = (t05_atas_delay is not None) and (t05_kv_delay >= 3.0 * t05_atas_delay) and (t05_kv_miss60 >= 0.50)
    h3_pass = (delta_m95 >= 0.25) and (ci_low > 0.0)

    # Aggregate KATANAview default metrics
    tot_w = sum(r["freq_per_hour"] for r in task_rows)
    t01_t07_w = kv_by_id["T01"]["freq_per_hour"] + kv_by_id["T07"]["freq_per_hour"]
    w_time = sum(r["freq_per_hour"] * r["kv_time_s"] for r in task_rows) / tot_w
    w_err_cost = sum(r["freq_per_hour"] * r["expected_error_cost"] for r in task_rows) / tot_w

    h_summary = {
        "baseline_summary_1920x1080": {
            "total_freq_20tasks_per_hour": round(tot_w, 2),
            "atas_shared_freq_18tasks_per_hour": round(atas_shared_w, 2),
            "t01_t07_share_20tasks_pct": round(100.0 * t01_t07_w / tot_w, 2),
            "t01_t07_share_18atas_pct": round(100.0 * t01_t07_w / atas_shared_w, 2),
            "weighted_mean_time_s": round(w_time, 3),
            "weighted_error_cost": round(w_err_cost, 4),
            "t05_seev_delay_s": t05_kv_delay,
            "t05_seev_miss_60s": t05_kv_miss60,
        },
        "H1_first_screen_absence_penalty": {
            "weighted_time_ratio_kv_vs_atas_shared": round(r_t_atas, 3),
            "tasks_slower_ge_25pct_vs_atas": atas_slower_25,
            "verdict": "SUPPORTED" if h1_pass else "FALSIFIED",
        },
        "H2_supervisory_blind_spot": {
            "kv_t05_delay_s": t05_kv_delay,
            "atas_t05_delay_s": round(float(t05_atas_delay), 2) if t05_atas_delay else None,
            "delay_ratio_kv_vs_atas": round(t05_kv_delay / float(t05_atas_delay), 2) if t05_atas_delay else None,
            "kv_t05_miss_60s": t05_kv_miss60,
            "verdict": "SUPPORTED" if h2_pass else "FALSIFIED",
        },
        "H3_adhd_nonuniform_p95_amplification": {
            "complex_group_mean_p95_ratio": round(float(c_arr.mean()), 3),
            "direct_group_mean_p95_ratio": round(float(d_arr.mean()), 3),
            "delta_m95": round(delta_m95, 3),
            "bootstrap_95ci": [round(ci_low, 3), round(ci_high, 3)],
            "verdict": "SUPPORTED" if h3_pass else "FALSIFIED",
            "exploratory_post_hoc_absolute_decomposition": {
                "complex_mean_abs_p95_delta_s": round(float(np.mean(abs_p95_deltas_complex)), 2),
                "direct_mean_abs_p95_delta_s": round(float(np.mean(abs_p95_deltas_direct)), 2),
                "complex_mean_err_delta_pp": round(float(np.mean(err_deltas_pp_complex)), 2),
                "direct_mean_err_delta_pp": round(float(np.mean(err_deltas_pp_direct)), 2),
            },
        },
    }
    (DATA_DIR / "hypothesis-tests-part1.json").write_text(
        json.dumps(h_summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(json.dumps(h_summary, indent=2, ensure_ascii=False))
    print("\nTop 8 slowest KATANAview tasks (1920x1080):")
    for r in sorted(task_rows, key=lambda x: -x["kv_time_s"])[:8]:
        print(f"  {r['task_id']} {r['kv_time_s']:6.2f}s (err={r['p_exec_err']:.3f}, menu={r['t_menu']:.2f}s, fitts={r['t_fitts']:.2f}s) | {r['name_zh']}")
    print("\nCompetitor verified counts:")
    for plat in ("tradingview", "atas_x", "openmarket"):
        cnt = sum(1 for r in comp_rows if r[f"{plat}_verified"])
        print(f"  {plat}: {cnt}/20 verified")


if __name__ == "__main__":
    main()
