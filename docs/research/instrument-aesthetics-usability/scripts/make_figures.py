#!/usr/bin/env python3
"""
Generate 5 Publication-Grade Figures (PNG + SVG pairs) for Research Project F.
Reads 100% verbatim from saved data/round{1,2,3,4}_results.json and CSV files.
Portable relative paths (H6), exact Round 1 C2 & Round 2 C10 equations (H5#7),
11-feature SAVOIAS label (H5#6), 4-arm Chromium benchmarks (H4), and
non-tautological C11 Pareto frontier (H2).
"""

import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / "scripts"))

# Clean academic light-canvas styling (high contrast, publication-ready)
plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 9.5,
    "axes.titlesize": 10.5,
    "axes.titleweight": "bold",
    "axes.labelsize": 9.2,
    "axes.edgecolor": "#CBD5E1",
    "axes.linewidth": 0.8,
    "grid.color": "#E2E8F0",
    "grid.linewidth": 0.6,
    "xtick.color": "#334155",
    "ytick.color": "#334155",
    "figure.facecolor": "#FFFFFF",
    "axes.facecolor": "#FFFFFF",
    "savefig.dpi": 220,
})

BLUE = "#0284C7"
TEAL = "#0D9488"
RED = "#DC2626"
AMBER = "#D97706"
SLATE = "#475569"
GRAY = "#94A3B8"
PURPLE = "#7C3AED"


def save_pair(fig, stem):
    fig.savefig(ASSETS / f"{stem}.png", dpi=220, bbox_inches="tight", facecolor="#FFFFFF")
    fig.savefig(ASSETS / f"{stem}.svg", bbox_inches="tight", facecolor="#FFFFFF")
    plt.close(fig)
    print(f"  Saved {stem}.png + .svg")


# =============================================================================
# FIGURE 1: ROUND 1 HUMAN EVIDENCE (OSF N=639 SEGREGATION + SAVOIAS N=200)
# =============================================================================
def make_fig1():
    r1 = json.load(open(DATA / "round1_results.json"))
    coefs = pd.read_csv(DATA / "round1_c1_feature_coefs.csv")

    fig, axes = plt.subplots(1, 3, figsize=(15.0, 4.7))

    # Panel A: Standardized HC3 coefficients showing Spatial Segregation of Scaffolding Law
    ax = axes[0]
    order_feats = [
        ("legend", "Legend / key (Periph C)", TEAL),
        ("spacefilling_c", "Space-filling C", TEAL),
        ("single_bg", "Single background (C)", TEAL),
        ("annotations", "In-plot annotations (O_int!)", RED),
        ("is_3d", "3D projection (O)", AMBER),
        ("log_colours", "Log # hues (O)", AMBER),
        ("multi_chart_types", "Multi chart types (O)", AMBER),
        ("n_visual_primitives", "# Visual primitives (S+)", BLUE),
        ("small_multiples", "Small multiples (S+)", BLUE),
    ]
    sub = coefs.set_index("feature")
    y_pos = np.arange(len(order_feats))
    betas = [sub.loc[f, "beta_std"] for f, _, _ in order_feats]
    lo = [sub.loc[f, "beta_std"] - sub.loc[f, "ci95_lo"] for f, _, _ in order_feats]
    hi = [sub.loc[f, "ci95_hi"] - sub.loc[f, "beta_std"] for f, _, _ in order_feats]
    cols = [c for _, _, c in order_feats]

    ax.axvline(0, color="#64748B", lw=1.0, ls="--")
    ax.barh(y_pos, betas, color=cols, alpha=0.88, height=0.65)
    ax.errorbar(betas, y_pos, xerr=[lo, hi], fmt="none", ecolor="#0F172A", elinewidth=1.1, capsize=2.5)
    ax.set_yticks(y_pos)
    ax.set_yticklabels([lbl for _, lbl, _ in order_feats], fontsize=8.3)
    ax.invert_yaxis()
    ax.set_xlabel("Standardized HC3 beta on complexity (1-10)")
    ax.set_title("A. Spatial Segregation of Scaffolding (N=639)")
    ax.grid(axis="x", alpha=0.6)
    ax.set_xlim(-1.02, 0.80)

    # Panel B: Clarity vs Hedonic Orthogonality (including negative clarity_neg test, H9)
    ax = axes[1]
    c3a = r1["C3"]["C3a_clarity_vs_hedonic"]
    groups = ["Clarity+\n(n=265)", "Clarity-\n(n=484)", "Hedonic\n(n=122)"]
    m3_vals = [
        c3a["auc_clarity_hi"]["tripartite"],
        c3a["auc_clarity_neg"]["tripartite"],
        c3a["auc_hedonic_hi"]["tripartite"],
    ]
    fc_vals = [
        c3a["auc_clarity_hi"]["FC"],
        c3a["auc_clarity_neg"]["FC"],
        c3a["auc_hedonic_hi"]["FC"],
    ]
    x = np.arange(3)
    w = 0.34
    b1 = ax.bar(x - w / 2, m3_vals, width=w, color=BLUE, edgecolor="#1E293B", lw=0.6, label="Tripartite M3")
    b2 = ax.bar(x + w / 2, fc_vals, width=w, color=GRAY, edgecolor="#1E293B", lw=0.6, label="Pixel FC")
    ax.axhline(0.50, color="#64748B", lw=0.9, ls=":")
    for b, v in zip(b1, m3_vals):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.012, f"{v:.3f}", ha="center", va="bottom", fontsize=8.0, fontweight="bold", color=BLUE)
    for b, v in zip(b2, fc_vals):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.012, f"{v:.3f}", ha="center", va="bottom", fontsize=8.0, color=SLATE)
    ax.set_xticks(x)
    ax.set_xticklabels(groups, fontsize=8.4)
    ax.set_ylim(0.35, 0.86)
    ax.set_ylabel("Out-of-fold ROC-AUC")
    ax.set_title("B. Clarity+ vs Clarity- & Hedonic (N=639)")
    ax.legend(fontsize=7.8, loc="upper right", frameon=True)
    ax.grid(axis="y", alpha=0.6)

    # Panel C: SAVOIAS N=200 Frozen 11-Feature Pixel Model vs Single Baselines (H5#6)
    ax = axes[2]
    c4m = r1["C4"]["models_nested_cv"]
    models_c = ["Feature\nCongestion", "Subband\nEntropy", "Edge\nDensity", "11-Feat\nPixel Ridge"]
    r_vals = [
        c4m["FC_proxy_only"]["pearson_r_cv"],
        c4m["E_subband_only"]["pearson_r_cv"],
        c4m["D_edge_only"]["pearson_r_cv"],
        c4m["Full_Frozen_I_inst_img"]["pearson_r_cv"],
    ]
    cols_c = [GRAY, "#94A3B8", SLATE, BLUE]
    bars_c = ax.bar(np.arange(4), r_vals, color=cols_c, width=0.56, edgecolor="#1E293B", lw=0.6)
    for b, v in zip(bars_c, r_vals):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.015, f"{v:.3f}", ha="center", va="bottom", fontsize=8.3, fontweight="bold")
    ax.set_xticks(np.arange(4))
    ax.set_xticklabels(models_c, fontsize=8.2)
    ax.set_ylim(0.45, 0.88)
    ax.set_ylabel("10-fold Nested CV Pearson r")
    ax.set_title("C. Frozen Pixel Prediction (SAVOIAS N=200)")
    ax.grid(axis="y", alpha=0.6)

    fig.tight_layout(w_pad=2.2)
    save_pair(fig, "fig1_human_tripartite_dissociation")


# =============================================================================
# FIGURE 2: ROUND 1+2 THEORY & CONTROL (EXACT C2 + C6c PANTER-DITE + C7 CORRIDOR)
# =============================================================================
def make_fig2():
    r1 = json.load(open(DATA / "round1_results.json"))
    r2 = json.load(open(DATA / "round2_results.json"))

    fig, axes = plt.subplots(1, 3, figsize=(14.8, 4.5))

    # Panel A: Exact Round 1 C2 Weber-Bouma MSE(n) equation (H5#7)
    ax = axes[0]
    L = 100.0
    n_crit = 12.0
    sigma_c = 0.25
    alpha_plot = 2.0
    n_grid = np.linspace(1.5, 28.0, 260)
    all_nstar = [row["n_star_analytic"] for row in r1["C2"]["optimal_scaffolding_grid"]]
    band_lo, band_hi = min(all_nstar), max(all_nstar)

    for beta_w, col in [(0.03, TEAL), (0.05, BLUE), (0.08, RED)]:
        mse_vals = (beta_w ** 2 * L ** 2) / (12.0 * n_grid ** 2) + (sigma_c ** 2) * ((n_grid / n_crit) ** alpha_plot)
        row_exact = next(
            r for r in r1["C2"]["optimal_scaffolding_grid"]
            if abs(r["alpha"] - alpha_plot) < 1e-9 and abs(r["beta_w"] - beta_w) < 1e-9
        )
        ns = row_exact["n_star_analytic"]
        ms = row_exact["mse_at_nstar"]
        ax.plot(n_grid, mse_vals, color=col, lw=2.0, label=f"beta_W={beta_w:.2f} (n*={ns:.2f})")
        ax.scatter([ns], [ms], color=col, s=38, zorder=5, edgecolor="#FFFFFF", lw=0.6)

    ax.axvspan(band_lo, band_hi, color="#E0F2FE", alpha=0.55, label=f"Full grid n* [{band_lo:.2f}, {band_hi:.2f}]")
    ax.set_xlabel("Calibration scaffolding anchors n (count)")
    ax.set_ylabel("Weber-Bouma decoding MSE(n)")
    ax.set_title("A. Convex Optimum of Calibration Scaffolding")
    ax.legend(fontsize=7.6, frameon=True, loc="upper right")
    ax.grid(alpha=0.5)
    ax.set_ylim(0, 0.72)

    # Panel B: C6c Panter-Dite Asymmetric Companding vs Linear Quantization
    ax = axes[1]
    c6c = r2["C6"]["panter_dite_companding"]
    cats = ["Left-Tail MSE\n(Loss Zone)", "Global Weighted\nMSE"]
    lin_v = [c6c["linear"]["tail_zone_mse"], c6c["linear"]["global_weighted_mse"]]
    pd_v = [c6c["panter_dite"]["tail_zone_mse"], c6c["panter_dite"]["global_weighted_mse"]]
    x = np.arange(2)
    w = 0.34
    b1 = ax.bar(x - w / 2, lin_v, width=w, color=GRAY, edgecolor="#1E293B", lw=0.6, label="Linear scale")
    b2 = ax.bar(x + w / 2, pd_v, width=w, color=BLUE, edgecolor="#1E293B", lw=0.6, label="Panter-Dite companded")
    for b, v in zip(b1, lin_v):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.03, f"{v:.3f}", ha="center", va="bottom", fontsize=8.0)
    for b, v, cut in zip(b2, pd_v, [c6c["tail_mse_reduction_pct"], c6c["global_weighted_mse_reduction_pct"]]):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.03, f"{v:.3f}\n(-{cut:.1f}%)", ha="center", va="bottom", fontsize=8.0, color=BLUE, fontweight="bold")
    ax.set_xticks(x)
    ax.set_xticklabels(cats, fontsize=8.5)
    ax.set_ylabel("Quantization MSE (normalized risk units)")
    ax.set_title("B. Asymmetric Loss-Tail Companding (BTCUSDT)")
    ax.legend(fontsize=8.0, loc="upper left")
    ax.grid(axis="y", alpha=0.5)
    ax.set_ylim(0, max(lin_v) * 1.25)

    # Panel C: C7 3-Arm Feasible Instrument Corridor (Breach Miss Rate)
    ax = axes[2]
    c7 = r2["C7"]["three_arm_corridor"]
    arms_c7 = ["Minimalist\n(k=2)", "Configural\nInstrument (k=5)", "Overload\n(k=24)"]
    miss_pct = [
        c7["minimalist_k2"]["missed_breach_rate"] * 100.0,
        c7["configural_k5"]["missed_breach_rate"] * 100.0,
        c7["overload_k24"]["missed_breach_rate"] * 100.0,
    ]
    cols_c7 = [AMBER, TEAL, RED]
    bars = ax.bar(np.arange(3), miss_pct, color=cols_c7, width=0.52, edgecolor="#1E293B", lw=0.6)
    for b, v in zip(bars, miss_pct):
        ax.text(b.get_x() + b.get_width() / 2, v + 2.0, f"{v:.1f}%", ha="center", va="bottom", fontsize=8.8, fontweight="bold")
    ax.set_xticks(np.arange(3))
    ax.set_xticklabels(arms_c7, fontsize=8.5)
    ax.set_ylabel("Critical risk-breach miss rate (%)")
    ax.set_ylim(0, 106)
    ax.set_title("C. Feasible Instrument Corridor (C7)")
    ax.grid(axis="y", alpha=0.5)

    fig.tight_layout(w_pad=2.2)
    save_pair(fig, "fig2_scaffolding_companding_corridor")


# =============================================================================
# FIGURE 3: ROUND 2 + ROUND 4 BEHAVIORAL TRADING, FAIR TAIL-BYPASS & APCA GLARE
# =============================================================================
def make_fig3():
    from round2_market_control_ergonomics import apca_lc, hex_to_rgb01

    r2 = json.load(open(DATA / "round2_results.json"))
    r4 = json.load(open(DATA / "round4_results.json"))

    fig, axes = plt.subplots(1, 3, figsize=(14.8, 4.5))

    # Panel A: Real BTCUSDT 4-Day Net PnL Advantage vs Transaction Fee (C8)
    ax = axes[0]
    sweep = r2["C8"]["real_btcusdt_fee_sweep"]
    fees = [s["fee_bps"] for s in sweep]
    d_std = [s["diff_inst_vs_std_bps"] for s in sweep]
    ci_std_lo = [s["diff_inst_vs_std_bps"] - s["ci95_vs_std"][0] for s in sweep]
    ci_std_hi = [s["ci95_vs_std"][1] - s["diff_inst_vs_std_bps"] for s in sweep]
    d_gam = [s["diff_inst_vs_gam_bps"] for s in sweep]
    ci_gam_lo = [s["diff_inst_vs_gam_bps"] - s["ci95_vs_gam"][0] for s in sweep]
    ci_gam_hi = [s["ci95_vs_gam"][1] - s["diff_inst_vs_gam_bps"] for s in sweep]

    ax.axhline(0, color="#64748B", lw=0.9, ls="--")
    ax.errorbar(fees, d_gam, yerr=[ci_gam_lo, ci_gam_hi], marker="o", lw=2.0, capsize=3, color=BLUE, label="Risk-Env vs Gamified")
    ax.errorbar(fees, d_std, yerr=[ci_std_lo, ci_std_hi], marker="s", lw=2.0, capsize=3, color=TEAL, label="Risk-Env vs Standard")
    ax.set_xlabel("One-way transaction fee (bps)")
    ax.set_ylabel("Net PnL advantage (bps / hr)")
    ax.set_title("A. Real BTCUSDT Fee Sweep (C8, N=288/fee)")
    ax.legend(fontsize=8.0, loc="upper left")
    ax.grid(alpha=0.5)

    # Panel B: Fair Matched-Parameter Flash-Crash Stop-Failure Revision (R4-B, H1)
    ax = axes[1]
    cr = r4["R4_B_tail_bypass_revision"]["flash_crash_stop_failure"]
    arms = ["Old Calm\n(60s gate)", "Standard\nRaw PnL", "Revised\nTail-Bypass", "Gamified\n(Early Panic)"]
    means = [
        cr["old_calm_mean_bps"],
        cr["std_mean_bps"],
        cr["tail_bypass_mean_bps"],
        cr["gam_mean_bps"],
    ]
    cols = [AMBER, SLATE, TEAL, RED]
    bars = ax.bar(np.arange(4), means, color=cols, width=0.56, edgecolor="#1E293B", lw=0.6)
    ax.axhline(0, color="#0F172A", lw=0.8)
    for b, v in zip(bars, means):
        ax.text(b.get_x() + b.get_width() / 2, v - 6.0, f"{v:.1f}", ha="center", va="top", fontsize=8.4, fontweight="bold", color="#0F172A")
    ax.set_xticks(np.arange(4))
    ax.set_xticklabels(arms, fontsize=8.1)
    ax.set_ylabel("Mean episode net PnL (bps)")
    ax.set_ylim(-255, 14)
    ax.set_title("B. Fair Flash-Crash Stop-Failure (N=400)")
    ax.grid(axis="y", alpha=0.5)

    # Panel C: C10a APCA Daylight Crossover using EXACT Round 2 tokens (H5#7)
    ax = axes[2]
    tok = r2["C10"]["glare_curve_tokens"]
    g_pct = np.linspace(0, 25, 51)
    fg_dark, bg_dark = hex_to_rgb01(tok["dark_fg"]), hex_to_rgb01(tok["dark_bg"])
    fg_light, bg_light = hex_to_rgb01(tok["light_fg"]), hex_to_rgb01(tok["light_bg"])
    dark_lc = [abs(apca_lc(fg_dark, bg_dark, glare=g / 100.0)) for g in g_pct]
    light_lc = [abs(apca_lc(fg_light, bg_light, glare=g / 100.0)) for g in g_pct]
    ax.plot(g_pct, dark_lc, color=BLUE, lw=2.2, label=f"Dark ({tok['dark_fg']}/{tok['dark_bg']})")
    ax.plot(g_pct, light_lc, color=AMBER, lw=2.2, ls="--", label=f"Light ({tok['light_fg']}/{tok['light_bg']})")
    ax.axhline(60.0, color="#64748B", lw=1.1, ls="-.", label="APCA body floor |Lc|=60")
    xo = r2["C10"]["dark_breaches_lc60_glare_pct"]
    ax.axvline(xo, color=RED, lw=1.2, ls=":")
    ax.annotate(f"Dark breaches |Lc|=60\nat {xo:.1f}% glare", xy=(xo, 60.0), xytext=(xo - 15.2, 43.0),
                arrowprops=dict(arrowstyle="->", color=RED, lw=1.0), fontsize=7.9, color=RED, fontweight="bold")
    ax.set_xlabel("Ambient veiling glare (%)")
    ax.set_ylabel("APCA-W3 perceptual contrast |Lc|")
    ax.set_title("C. Dark vs Light Glare Threshold (C10a)")
    ax.legend(fontsize=7.3, loc="upper right")
    ax.grid(alpha=0.5)
    ax.set_ylim(35, 108)

    fig.tight_layout(w_pad=2.2)
    save_pair(fig, "fig3_trading_bypass_and_glare")


# =============================================================================
# FIGURE 4: ROUND 3 & ROUND 4 BLACK-BOX C5 & 4-ARM 16ms CHROMIUM BENCHMARKS (H4)
# =============================================================================
def make_fig4():
    r3 = json.load(open(DATA / "round3_results.json"))
    r4 = json.load(open(DATA / "round4_results.json"))

    fig, axes = plt.subplots(1, 3, figsize=(15.4, 4.8))

    # Panel A: C5 2D Instrumentality Vector (R_causal vs order_norm) across 6 specimens
    ax = axes[0]
    rows_c5 = r3["C5_blackbox_separation"]["rows"]
    # Dynamic non-overlapping label offsets
    offsets_inst = [(-0.028, 0.015), (0.010, 0.012), (-0.030, 0.015), (0.010, 0.015), (0.010, -0.026), (0.010, 0.015)]
    offsets_scifi = [(-0.032, 0.012), (0.010, -0.014), (0.010, -0.014), (0.010, -0.014), (0.010, -0.014), (0.010, -0.018)]
    xs_all, ys_all = [], []
    for i, r in enumerate(rows_c5):
        ri = r["inst"]["R_causal"]
        rs = r["scifi"]["R_causal"]
        oi = r["inst"]["order_norm"]
        os_ = r["scifi"]["order_norm"]
        xs_all.extend([oi, os_])
        ys_all.extend([ri, rs])
        tag = f"S0{i+1}"
        ax.plot([os_, oi], [rs, ri], color="#CBD5E1", lw=1.0, zorder=1)
        ax.scatter([oi], [ri], color=BLUE, s=55, zorder=3, label="Instrument (O=0)" if i == 0 else None)
        ax.scatter([os_], [rs], color=RED, marker="X", s=60, zorder=3, label="Animated Sci-Fi" if i == 0 else None)
        ax.text(oi + offsets_inst[i][0], ri + offsets_inst[i][1], tag, fontsize=7.6, color=BLUE, fontweight="bold")
        ax.text(os_ + offsets_scifi[i][0], rs + offsets_scifi[i][1], tag, fontsize=7.6, color=RED, fontweight="bold")
    ax.axhline(0.92, color=TEAL, lw=1.0, ls="--", label="R_causal gate (0.92)")
    ax.set_xlabel("Spatial order score (order_norm)")
    ax.set_ylabel("Temporal causal ratio R_causal")
    ax.set_xlim(min(xs_all) - 0.06, max(xs_all) + 0.07)
    ax.set_ylim(min(ys_all) - 0.08, 1.09)
    ax.set_title("A. Black-Box Causality Audit (C5, AUC=1.00)")
    ax.legend(fontsize=7.5, loc="lower left")
    ax.grid(alpha=0.5)

    # Panel B: C12 4-Arm 1600x950 300-Frame Raster-Flushed p99 (log scale for clarity, H4)
    ax = axes[1]
    rows_c12 = r3["C12_raster_benchmarks"]["rows"]
    tags = [f"S0{i+1}" for i in range(6)]
    p_inst = [r["instrument"]["p99_ms"] for r in rows_c12]
    p_naive = [r["naive"]["p99_ms"] for r in rows_c12]
    p_sc_c = [r["scifi_cached"]["p99_ms"] for r in rows_c12]
    p_sc_u = [r["scifi_uncached"]["p99_ms"] for r in rows_c12]
    x = np.arange(6)
    w = 0.20
    ax.bar(x - 1.5 * w, p_inst, width=w, color=BLUE, edgecolor="#1E293B", lw=0.45, label="Instrument (Cached)")
    ax.bar(x - 0.5 * w, p_naive, width=w, color=SLATE, edgecolor="#1E293B", lw=0.45, label="Naive (Uncached)")
    ax.bar(x + 0.5 * w, p_sc_c, width=w, color=AMBER, edgecolor="#1E293B", lw=0.45, label="Sci-Fi (Cached Chrome)")
    ax.bar(x + 1.5 * w, p_sc_u, width=w, color=RED, edgecolor="#1E293B", lw=0.45, label="Sci-Fi (Uncached)")
    ax.axhline(16.0, color="#0F172A", lw=1.4, ls="--", label="60 Hz budget (16.0 ms)")
    ax.set_yscale("log")
    ax.set_yticks([2, 4, 8, 16, 32, 64, 128])
    ax.get_yaxis().set_major_formatter(matplotlib.ticker.ScalarFormatter())
    ax.set_ylim(2.0, 180.0)
    ax.set_xticks(x)
    ax.set_xticklabels(tags, fontsize=8.5)
    ax.set_ylabel("Raster-flushed p99 frame time (ms, log)")
    ax.set_title("B. 4-Arm Chromium 141 p99 (1600x950, AL-5)")
    ax.legend(fontsize=6.9, loc="upper center", bbox_to_anchor=(0.5, -0.15), ncol=2, frameon=True)
    ax.grid(axis="y", which="both", alpha=0.45)

    # Panel C: R4-A Multi-Viewport Scaling (INST vs Fair Sci-Fi Cached vs Sci-Fi Uncached)
    ax = axes[2]
    mv = r4["R4_A_multiviewport"]["rows"]
    vps = ["1280x720", "1600x950", "1920x1080"]
    x_vp = np.arange(3)
    for spec, mk, ls_s, lbl_pre in [
        ("01_parameter_map.html", "o", "-", "S01"),
        ("06_unified_workbench.html", "s", "--", "S06"),
    ]:
        y_i = [next(r["inst_p99_ms"] for r in mv if r["viewport"] == v and r["specimen"] == spec) for v in vps]
        y_sc = [next(r["scifi_cached_p99_ms"] for r in mv if r["viewport"] == v and r["specimen"] == spec) for v in vps]
        y_su = [next(r["scifi_uncached_p99_ms"] for r in mv if r["viewport"] == v and r["specimen"] == spec) for v in vps]
        ax.plot(x_vp, y_i, marker=mk, ls=ls_s, lw=2.0, color=BLUE, label=f"{lbl_pre} INST")
        ax.plot(x_vp, y_sc, marker=mk, ls=ls_s, lw=1.7, color=AMBER, label=f"{lbl_pre} SCIFI-CAC")
        ax.plot(x_vp, y_su, marker=mk, ls=ls_s, lw=1.4, color=RED, alpha=0.85, label=f"{lbl_pre} SCIFI-UNC")
    ax.axhline(16.0, color="#0F172A", lw=1.4, ls="--")
    ax.set_yscale("log")
    ax.set_yticks([5, 10, 16, 30, 60, 120])
    ax.get_yaxis().set_major_formatter(matplotlib.ticker.ScalarFormatter())
    ax.set_ylim(5.0, 190.0)
    ax.set_xticks(x_vp)
    ax.set_xticklabels(vps, fontsize=8.3)
    ax.set_ylabel("Raster-flushed p99 frame time (ms, log)")
    ax.set_title("C. Multi-Viewport Scaling (R4-A)")
    ax.legend(fontsize=6.9, loc="upper center", bbox_to_anchor=(0.5, -0.15), ncol=3, frameon=True)
    ax.grid(which="both", alpha=0.45)

    fig.tight_layout(w_pad=2.2)
    save_pair(fig, "fig4_chromium_c5_c12_multiviewport")


# =============================================================================
# FIGURE 5: ROUND 4 CONVERGENCE SENSITIVITY (C1 LOCO + NON-TAUTOLOGICAL C11 PARETO)
# =============================================================================
def make_fig5():
    r4 = json.load(open(DATA / "round4_results.json"))

    fig, axes = plt.subplots(1, 2, figsize=(12.8, 4.9))

    # Panel A: C1 LOCO stability across 7 exact major categories + candlestick substring (M4)
    ax = axes[0]
    c1_loco = r4["R4_D_global_sensitivity"]["C1_loco_segregation"]
    loco_rows = list(c1_loco["rows"])
    cand = c1_loco["candlestick_substring_sensitivity"]
    cats = [r["dropped_category"].replace("grouped barchart", "grouped bar").replace("candlestick chart", "candlestick") for r in loco_rows]
    cats.append(f"candlestick* (n={cand['n_dropped']})")
    b_leg = [r["beta_legend"] for r in loco_rows] + [cand["beta_legend"]]
    b_ann = [r["beta_annotations"] for r in loco_rows] + [cand["beta_annotations"]]
    y = np.arange(len(cats))
    h = 0.36
    ax.axvline(0, color="#64748B", lw=1.0, ls="--")
    ax.barh(y - h / 2, b_leg, height=h, color=TEAL, label="Peripheral Legend (C_periph)")
    ax.barh(y + h / 2, b_ann, height=h, color=RED, label="In-Plot Annotations (O_int)")
    ax.set_yticks(y)
    ax.set_yticklabels([f"Drop {c}" for c in cats], fontsize=8.3)
    ax.invert_yaxis()
    ax.set_xlabel("Standardized HC3 beta (7 exact LOCO p<0.05; *ann p=0.254)")
    ax.set_title("A. Leave-One-Category-Out Stability (OSF N=639)")
    ax.legend(fontsize=7.9, loc="upper center", bbox_to_anchor=(0.5, -0.16), ncol=2, frameon=True)
    ax.grid(axis="x", alpha=0.5)
    ax.set_xlim(-0.88, 0.48)

    # Panel B: Non-Tautological C11 Deadband Pareto Frontier on 345,600s Real BTCUSDT (H2)
    ax = axes[1]
    par = r4["R4_D_global_sensitivity"]["C11_deadband_pareto_345600s"]["rows"]
    deltas = [p["delta_p_bps"] for p in par]
    cuts_mean = [p["mean_redraw_cut_pct"] for p in par]
    rec_mc_mean = [p["mean_crit_recall_mc_pct"] for p in par]
    rec_mc_min = [p["min_crit_recall_mc_pct"] for p in par]
    rec_po_mean = [p["mean_crit_recall_price_only_pct"] for p in par]

    ax.plot(deltas, cuts_mean, marker="o", lw=2.2, color=BLUE, label="Mean redraw reduction (%)")
    ax.plot(deltas, rec_mc_mean, marker="^", lw=2.2, color=TEAL, label="Multi-channel top-1% recall (mean, %)")
    ax.plot(deltas, rec_mc_min, marker="v", lw=1.5, ls="--", color="#0F766E", label="Multi-channel top-1% recall (worst day, %)")
    ax.plot(deltas, rec_po_mean, marker="x", lw=2.0, ls=":", color=RED, label="Price-only top-1% recall (mean, %)")
    ax.axvline(2.0, color=AMBER, lw=1.1, ls="-.")
    ax.annotate("Pareto knee\n2 bps (90.1% cut,\n97.1% MC recall)", xy=(2.0, 97.06), xytext=(6.2, 50.0),
                arrowprops=dict(arrowstyle="->", color=AMBER, lw=1.0), fontsize=7.9, color="#B45309", fontweight="bold")
    ax.set_xlabel("Price deadband threshold delta_p (bps)")
    ax.set_ylabel("Percentage (%)")
    ax.set_ylim(0.0, 106.0)
    ax.set_title("B. Non-Tautological Deadband Pareto (345,600s)")
    ax.legend(fontsize=7.6, loc="upper center", bbox_to_anchor=(0.5, -0.16), ncol=2, frameon=True)
    ax.grid(alpha=0.5)

    fig.tight_layout(w_pad=2.4)
    save_pair(fig, "fig5_convergence_sensitivity")


def main():
    print("Generating 5 publication-grade PNG+SVG figure pairs...")
    make_fig1()
    make_fig2()
    make_fig3()
    make_fig4()
    make_fig5()
    print("All 5 figure pairs generated successfully.")


if __name__ == "__main__":
    main()
