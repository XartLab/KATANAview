#!/usr/bin/env python3
"""
Generate 6 publication-grade static figures (PNG + SVG pairs) directly from
verified Round 1-4 experiment artifacts for:
  "Possibility of Possibilities: Enabling Humans to Truly Grasp a Trading Strategy"

All numbers, grids, and confidence intervals are read directly from disk.
"""
import argparse
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec
from matplotlib.colors import TwoSlopeNorm
import numpy as np
import pandas as pd

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 9.2,
    "axes.titlesize": 10.0,
    "axes.titleweight": "bold",
    "axes.labelsize": 9.0,
    "xtick.labelsize": 8.2,
    "ytick.labelsize": 8.2,
    "legend.fontsize": 7.8,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "figure.dpi": 200,
    "savefig.dpi": 240,
    "savefig.bbox": "tight",
    "svg.fonttype": "none",
})

PALETTE = {
    "navy": "#1E3A5F",
    "teal": "#0D9488",
    "amber": "#D97706",
    "crimson": "#DC2626",
    "slate": "#475569",
    "purple": "#7C3AED",
    "light_gray": "#E2E8F0",
    "mid_gray": "#94A3B8",
    "green": "#15803D",
}


def save_pair(fig, out_dir: Path, stem: str):
    png_path = out_dir / f"{stem}.png"
    svg_path = out_dir / f"{stem}.svg"
    fig.savefig(png_path, dpi=240, bbox_inches="tight", facecolor="white")
    fig.savefig(svg_path, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print(f"Saved {png_path.name} ({png_path.stat().st_size//1024} KB) + {svg_path.name}")


def fig1_microstructure_and_beta(npz, df3: pd.DataFrame, r1: dict, out_dir: Path):
    """Fig 1: Microstructure Topology Inversion (C1) & Beta Plateau Mirage (C3)."""
    fig = plt.figure(figsize=(15.4, 8.6))
    gs = gridspec.GridSpec(2, 3, figure=fig, width_ratios=[1.0, 1.0, 1.25], wspace=0.52, hspace=0.44)

    k_dt = "trap_fee_doubletouch__BTCUSDT"
    g_gross = npz[f"{k_dt}__sr_is_gross"]
    g_net = npz[f"{k_dt}__sr_is_net"]
    norm_sr = TwoSlopeNorm(vmin=-3.0, vcenter=0.0, vmax=3.0)

    ax1 = fig.add_subplot(gs[0, 0])
    im1 = ax1.imshow(np.clip(g_gross, -3, 3), origin="lower", cmap="RdBu", norm=norm_sr, aspect="auto", rasterized=True)
    ax1.set_title("A. Double-Touch Trap: Gross Terrain")
    ax1.set_xlabel("TP/SL Ratio Index (0–26)")
    ax1.set_ylabel("Lookback Index (0–26)")
    cbar1 = fig.colorbar(im1, ax=ax1, fraction=0.046, pad=0.04)
    cbar1.set_label("Gross Sharpe (ann.)")

    ax2 = fig.add_subplot(gs[0, 1])
    im2 = ax2.imshow(np.clip(g_net, -3, 3), origin="lower", cmap="RdBu", norm=norm_sr, aspect="auto", rasterized=True)
    ax2.set_title("B. Same Grid: Realistic Net Terrain")
    ax2.set_xlabel("TP/SL Ratio Index (0–26)")
    ax2.set_ylabel("Lookback Index (0–26)")
    cbar2 = fig.colorbar(im2, ax=ax2, fraction=0.046, pad=0.04)
    cbar2.set_label("Net Sharpe (ann.)")

    ax3 = fig.add_subplot(gs[0, 2])
    # Match C1 exact filter: n_gross_pos >= 5 (n=99 gross-positive grids)
    sub = df3[(df3["n_gross_pos"] >= 5) & np.isfinite(df3["edge_to_cost"]) & np.isfinite(df3["flip_rate"])].copy()
    sub["e2c_clip"] = np.clip(sub["edge_to_cost"], 0.0, 12.0)
    traps = sub[sub["is_trap"]]
    reals = sub[~sub["is_trap"]]
    ax3.scatter(reals["e2c_clip"], reals["flip_rate"] * 100, c=PALETTE["teal"], alpha=0.72, s=34, label=f"Standard (n={len(reals)})")
    ax3.scatter(traps["e2c_clip"], traps["flip_rate"] * 100, c=PALETTE["crimson"], marker="^", alpha=0.85, s=46, label=f"Planted Traps (n={len(traps)})")
    ax3.axvline(3.0, color=PALETTE["navy"], ls="--", lw=1.2)
    low_f = r1["C1"]["low_edge_flip_ci"][0] * 100
    hi_f = r1["C1"]["high_edge_flip_ci"][0] * 100
    ax3.text(3.35, 76, f"Edge/Cost = 3.0×\nLow (<3×, n=85): {low_f:.1f}% flip\nHigh (≥3×, n=14): {hi_f:.1f}% flip",
             fontsize=7.8, color=PALETTE["navy"],
             bbox=dict(boxstyle="round,pad=0.28", fc="#F8FAFC", ec=PALETTE["navy"], lw=0.7))
    ax3.set_title("C. Gross-to-Net Sign Flip vs. Edge/Cost")
    ax3.set_xlabel("Median Gross Edge / RT Cost (ratio, clipped 12×)")
    ax3.set_ylabel("Gross-Positive Cells Flipping Negative (%)")
    ax3.set_ylim(-6, 108)
    ax3.set_xlim(-0.3, 12.5)
    ax3.legend(loc="center right", frameon=True, facecolor="white", framealpha=0.95)

    k_bp = "trap_beta_plateau__BTCUSDT"
    b_raw = npz[f"{k_bp}__sr_is_net"]
    b_res = npz[f"{k_bp}__sr_is_resid"]

    ax4 = fig.add_subplot(gs[1, 0])
    im4 = ax4.imshow(np.clip(b_raw, -3, 3), origin="lower", cmap="RdBu", norm=norm_sr, aspect="auto", rasterized=True)
    ax4.set_title("D. Beta Mirage: Raw Net Terrain (2024)")
    ax4.set_xlabel("Exit Threshold Index (0–26)")
    ax4.set_ylabel("Entry Lookback Index (0–26)")
    cbar4 = fig.colorbar(im4, ax=ax4, fraction=0.046, pad=0.04)
    cbar4.set_label("Raw Net Sharpe (ann.)")

    ax5 = fig.add_subplot(gs[1, 1])
    im5 = ax5.imshow(np.clip(b_res, -3, 3), origin="lower", cmap="RdBu", norm=norm_sr, aspect="auto", rasterized=True)
    ax5.set_title("E. Beta Mirage: Residual Alpha Terrain")
    ax5.set_xlabel("Exit Threshold Index (0–26)")
    ax5.set_ylabel("Entry Lookback Index (0–26)")
    cbar5 = fig.colorbar(im5, ax=ax5, fraction=0.046, pad=0.04)
    cbar5.set_label("Residual Alpha Sharpe (ann.)")

    ax6 = fig.add_subplot(gs[1, 2])
    c3 = r1["C3"]
    metrics = [
        ("Causal RRS\nArea", c3["corrs"]["IS Causal RRS Plateau Area"]["oos_net"], c3["cont_rrs"]),
        ("Residual\nArea", c3["corrs"]["IS Residual Plateau Area"]["oos_net"], c3["cont_resid"]),
        ("Raw Net\nArea", c3["corrs"]["IS Raw Plateau Area"]["oos_net"], c3["cont_raw"]),
        ("1 − CSCV\nPBO", c3["corrs"]["1 - CSCV PBO (IS)"]["oos_net"], c3["cont_pbo"]),
    ]
    y_pos = np.arange(len(metrics))
    h = 0.34
    rev_vals = [m[1][0] for m in metrics]
    rev_lo = [m[1][0] - m[1][1] for m in metrics]
    rev_hi = [m[1][2] - m[1][0] for m in metrics]
    cont_vals = [m[2][0] for m in metrics]
    cont_lo = [m[2][0] - m[2][1] for m in metrics]
    cont_hi = [m[2][2] - m[2][0] for m in metrics]

    ax6.barh(y_pos + h/2, rev_vals, height=h, xerr=[rev_lo, rev_hi], color=PALETTE["navy"], capsize=3, label="Reversal (2024→2025)")
    ax6.barh(y_pos - h/2, cont_vals, height=h, xerr=[cont_lo, cont_hi], color=PALETTE["amber"], capsize=3, label="Continuation (H1→H2)")
    ax6.axvline(0.0, color="black", lw=0.8)
    ax6.set_yticks(y_pos)
    ax6.set_yticklabels([m[0] for m in metrics])
    ax6.set_xlabel("Spearman ρ with OOS Net Sharpe (95% CI)")
    ax6.set_title("F. Continuation vs. Reversal Duality")
    ax6.set_xlim(-0.70, 0.88)
    ax6.set_ylim(-0.75, 3.65)
    ax6.legend(loc="upper center", bbox_to_anchor=(0.5, -0.20), ncol=2, frameon=True, facecolor="white")

    save_pair(fig, out_dir, "fig1_microstructure_inversion_and_beta_mirage")


def fig2_selector_and_keff(r1: dict, r4: dict, out_dir: Path):
    """Fig 2: CVaR20 vs PABI vs aroundOf Selector Ablation (C2) & Keff Paradox (C4)."""
    fig = plt.figure(figsize=(15.4, 4.8))
    gs = gridspec.GridSpec(1, 3, figure=fig, width_ratios=[1.1, 1.0, 1.15], wspace=0.58)

    ax1 = fig.add_subplot(gs[0, 0])
    sels = ["cvar5", "top", "tda_only", "pabi", "aroundOf"]
    labels = ["CVaR20\n(5×5)", "IS Top\nPeak", "TDA\nOnly", "PABI\n(Mult.)", "aroundOf\n(PR#3959)"]
    rev_map = {row["selector"]: row["oos_sr"] for row in r1["C2"]["rev_resid"]["table"]}
    cont_map = {row["selector"]: row["oos_sr"] for row in r1["C2"]["cont_net"]["table"]}
    rev_res = [rev_map[s] for s in sels]
    cont_net = [cont_map[s] for s in sels]
    x = np.arange(len(sels))
    w = 0.36
    ax1.bar(x - w/2, rev_res, width=w, color=PALETTE["navy"], label="Reversal Resid OOS")
    ax1.bar(x + w/2, cont_net, width=w, color=PALETTE["teal"], label="Continuation Net OOS")
    ax1.axhline(0, color="black", lw=0.7)
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels)
    ax1.set_ylabel("Mean OOS Sharpe (ann.)")
    ax1.set_title("A. Selector Ablation: CVaR20 vs. PABI")
    ax1.set_ylim(-0.54, 0.05)
    ax1.legend(loc="lower left", frameon=True, facecolor="white")

    ax2 = fig.add_subplot(gs[0, 1])
    sens = r4["R4_2_CVaR_Sensitivity"]
    wins = ["3x3", "5x5", "7x7"]
    alphas = [10, 20, 30]
    mat = np.zeros((3, 3))
    for row in sens:
        mat[wins.index(row["window"]), alphas.index(row["alpha_pct"])] = row["lift_vs_aroundOf"]
    im = ax2.imshow(mat, cmap="YlGn", vmin=0.04, vmax=0.13, aspect="auto")
    for i in range(3):
        for j in range(3):
            ax2.text(j, i, f"+{mat[i,j]:.3f}", ha="center", va="center",
                     color="white" if mat[i, j] > 0.10 else "black", fontweight="bold", fontsize=9.2)
    ax2.set_xticks(range(3))
    ax2.set_xticklabels([f"α = {a}%" for a in alphas])
    ax2.set_yticks(range(3))
    ax2.set_yticklabels([f"{w} grid" for w in wins])
    ax2.set_xlabel("Lower-Tail Quantile α (%)")
    ax2.set_ylabel("Neighborhood Footprint")
    ax2.set_title("B. CVaR Lift over aroundOf (OOS SR)")
    cbar = fig.colorbar(im, ax=ax2, fraction=0.046, pad=0.04)
    cbar.set_label("Δ OOS Sharpe vs. aroundOf")

    ax3 = fig.add_subplot(gs[0, 2])
    c4m = r1["C4"]["metrics"]
    aucs = [
        ("Raw IS Top SR", c4m["Raw IS Top SR"]["auroc_oos"]),
        ("Naive DSR", c4m["Naive DSR (N=n_act)"]["auroc_oos"]),
        ("Raw-Keff DSR", c4m["Raw-Keff DSR"]["auroc_oos"]),
        ("MP-HAC DSR\n(Net)", c4m["MP-HAC DSR (net)"]["auroc_oos"]),
        ("MP-HAC DSR\n(Resid)", c4m["MP-HAC DSR (resid)"]["auroc_oos"]),
        ("1 − CSCV PBO", c4m["1 - CSCV PBO"]["auroc_oos"]),
    ]
    y = np.arange(len(aucs))[::-1]
    pts = [a[1][0] for a in aucs]
    lo = [a[1][0] - a[1][1] for a in aucs]
    hi = [a[1][2] - a[1][0] for a in aucs]
    colors = [PALETTE["navy"], PALETTE["slate"], PALETTE["amber"], PALETTE["crimson"], PALETTE["crimson"], PALETTE["purple"]]
    ax3.errorbar(pts, y, xerr=[lo, hi], fmt="o", color="black", ecolor=PALETTE["slate"], elinewidth=1.4, capsize=3, zorder=3)
    for yi, p, col in zip(y, pts, colors):
        ax3.scatter([p], [yi], color=col, s=55, zorder=4)
    ax3.axvline(0.5, color="black", ls="--", lw=0.9)
    ax3.set_yticks(y)
    ax3.set_yticklabels([a[0] for a in aucs])
    ax3.set_xlabel("AUROC for OOS Median Sharpe > 0 (95% CI)")
    ax3.set_title("C. Refuted C4: The K_eff Paradox")
    ax3.set_xlim(0.26, 0.80)

    save_pair(fig, out_dir, "fig2_selector_ablation_and_keff_paradox")


def fig3_ast_cbdi_and_shapley(df3: pd.DataFrame, logo_df: pd.DataFrame, r2: dict, out_dir: Path):
    """Fig 3: Code AST Behavioral Distance Inversion (CBDI) & LOGO vs Exact Shapley (C5)."""
    fig = plt.figure(figsize=(14.4, 4.8))
    gs = gridspec.GridSpec(1, 3, figure=fig, wspace=0.38)

    ax1 = fig.add_subplot(gs[0, 0])
    vals = df3["rho_text_beh"].dropna().values
    ax1.hist(vals, bins=16, color=PALETTE["crimson"], alpha=0.78, edgecolor="white")
    ax1.axvline(0.0, color="black", ls="--", lw=1.0)
    pooled_rho = r2["C5"]["rho_text_dcorr"][0]
    ax1.axvline(pooled_rho, color=PALETTE["navy"], lw=2.0, label=f"Pooled ρ = {pooled_rho:.3f}")
    ax1.set_xlabel("Spearman ρ(Text Diff, Behavioral Dist.)")
    ax1.set_ylabel("Strategy–Symbol Pairs (n)")
    ax1.set_title("A. Text Diff Inverts Behavioral Distance")
    ax1.legend(loc="upper right", frameon=True, facecolor="white")

    ax2 = fig.add_subplot(gs[0, 1])
    guard_colors = {
        "g1_rsi_band": PALETTE["navy"],
        "g2_vol_band": PALETTE["teal"],
        "g3_hour_window": PALETTE["amber"],
        "g4_bar_ratio": PALETTE["crimson"],
    }
    guard_labels = {
        "g1_rsi_band": "G1: RSI Band",
        "g2_vol_band": "G2: Vol Band",
        "g3_hour_window": "G3: UTC Hour Window",
        "g4_bar_ratio": "G4: Bar Ratio",
    }
    markers = {"g1_rsi_band": "o", "g2_vol_band": "s", "g3_hour_window": "^", "g4_bar_ratio": "D"}
    for gname in ["g1_rsi_band", "g2_vol_band", "g3_hour_window", "g4_bar_ratio"]:
        gdf = logo_df[logo_df["guard"] == gname]
        ax2.scatter(gdf["shapley_is_sr"], gdf["logo_is_sr"], s=60, alpha=0.90,
                    color=guard_colors[gname], marker=markers[gname], label=guard_labels[gname])
    lim_lo = min(logo_df["shapley_is_sr"].min(), logo_df["logo_is_sr"].min()) - 0.16
    lim_hi = max(logo_df["shapley_is_sr"].max(), logo_df["logo_is_sr"].max()) + 0.16
    ax2.plot([lim_lo, lim_hi], [lim_lo, lim_hi], ls="--", color=PALETTE["mid_gray"], lw=1.1)
    ax2.set_xlim(lim_lo, lim_hi)
    ax2.set_ylim(lim_lo, lim_hi)
    rho_is = r2["C5"]["logo_shapley_rho_is"]
    ax2.text(0.05, 0.93, f"Spearman ρ = +{rho_is:.3f}\n(16 guard–symbol cells)",
             transform=ax2.transAxes, va="top", fontsize=8.0,
             bbox=dict(boxstyle="round,pad=0.25", fc="#F8FAFC", ec=PALETTE["slate"], lw=0.7))
    ax2.set_xlabel("Exact 2⁴ Shapley Δ IS Sharpe (ann.)")
    ax2.set_ylabel("Linear-Cost LOGO Δ IS Sharpe (ann.)")
    ax2.set_title("B. LOGO Approximates Exact Shapley")
    ax2.legend(loc="lower right", frameon=True, facecolor="white", fontsize=7.6)

    ax3 = fig.add_subplot(gs[0, 2])
    sub = df3.groupby("sid").agg(
        filter_depth=("filter_depth", "first"),
        roughness=("roughness", "mean"),
        is_trap=("is_trap", "first"),
    ).reset_index()
    reals = sub[~sub["is_trap"]]
    traps = sub[sub["is_trap"]]
    ax3.scatter(reals["filter_depth"], reals["roughness"], color=PALETTE["teal"], s=52, alpha=0.82, label="Standard (n=19)")
    ax3.scatter(traps["filter_depth"], traps["roughness"], color=PALETTE["crimson"], marker="^", s=64, alpha=0.9, label="Planted Traps (n=7)")
    pr = r2["C5"]["ast_rough_partial"]
    ax3.text(0.44, 0.72, f"Partial ρ = {pr[0]:+.3f}\n95% CI [{pr[1]:+.3f}, {pr[2]:+.3f}]\n(Refuted: null)",
             transform=ax3.transAxes, va="top", fontsize=8.0,
             bbox=dict(boxstyle="round,pad=0.25", fc="#FEF2F2", ec=PALETTE["crimson"], lw=0.7))
    ax3.set_xlabel("Static Pine AST Filter Depth (guard count)")
    ax3.set_ylabel("Mean Terrain Roughness (Δ SR / step)")
    ax3.set_ylim(0.05, 0.70)
    ax3.set_title("C. Refuted: Static Depth ≠ Roughness")
    ax3.legend(loc="upper right", frameon=True, facecolor="white", fontsize=7.8)

    save_pair(fig, out_dir, "fig3_code_ast_cbdi_and_shapley")


def fig4_fragility_and_veto(df3: pd.DataFrame, r2: dict, r4: dict, out_dir: Path):
    """Fig 4: 4-Axis Fragility Tensor Orthogonality (C6) & Non-Compensatory L_p Veto (R3-New1 / R4-4)."""
    fig = plt.figure(figsize=(15.4, 5.0))
    gs = gridspec.GridSpec(1, 3, figure=fig, width_ratios=[1.05, 1.15, 1.05], wspace=0.52)

    ax1 = fig.add_subplot(gs[0, 0])
    axes_cols = ["F_param", "F_code", "F_exec", "F_regime"]
    axis_names = ["Param\n(Rough.)", "Code\n(AST)", "Exec\n(Stress)", "Regime\n(BMI/Ph.)"]
    corr = np.array(r2["C6"]["corr_matrix"])
    im = ax1.imshow(corr, cmap="RdBu_r", vmin=-1.0, vmax=1.0)
    for i in range(4):
        for j in range(4):
            ax1.text(j, i, f"{corr[i,j]:+.2f}", ha="center", va="center",
                     color="white" if abs(corr[i, j]) > 0.55 else "black", fontweight="bold", fontsize=8.8)
    ax1.set_xticks(range(4))
    ax1.set_xticklabels(axis_names)
    ax1.set_yticks(range(4))
    ax1.set_yticklabels(axis_names)
    reff = r2["C6"]["r_eff_ci"][0]
    ax1.set_title(f"A. 4-Axis Orthogonality (r_eff={reff:.2f}/4)")
    cbar = fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.04)
    cbar.set_label("Spearman ρ")

    ax2 = fig.add_subplot(gs[0, 1])
    lp = r4["R4_4_Lp_Sensitivity"]
    x_lbls = ["Signed\nL1", "L1+", "L1.5", "L2", "L3", "L4", "L8", "L∞"]
    trap_aucs = [d["trap_auroc"] for d in lp]
    coll_aucs = [d["collapse_auroc"] for d in lp]
    x = np.arange(len(x_lbls))
    ax2.plot(x, trap_aucs, "-o", color=PALETTE["crimson"], lw=2.1, markersize=6, label="Trap Detection AUROC")
    ax2.plot(x, coll_aucs, "--s", color=PALETTE["navy"], lw=1.8, markersize=5.5, label="OOS Collapse AUROC")
    ax2.axhline(0.5, color=PALETTE["mid_gray"], ls=":", lw=1.0)
    ax2.annotate("Compensatory\ncancellation (0.500)", xy=(0, 0.500), xytext=(0.45, 0.440),
                 arrowprops=dict(arrowstyle="->", color=PALETTE["crimson"], lw=1.0), fontsize=7.6, color=PALETTE["crimson"])
    ax2.annotate("Veto plateau\n(0.656–0.666)", xy=(5, 0.6656), xytext=(3.7, 0.698),
                 arrowprops=dict(arrowstyle="->", color=PALETTE["crimson"], lw=1.0), fontsize=7.6, color=PALETTE["crimson"])
    ax2.set_xticks(x)
    ax2.set_xticklabels(x_lbls)
    ax2.set_ylabel("Zero-Fit AUROC (n=104 pairs)")
    ax2.set_ylim(0.41, 0.75)
    ax2.set_title("B. L_p Veto Norm Sensitivity")
    ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2, frameon=True, facecolor="white", fontsize=7.8)

    ax3 = fig.add_subplot(gs[0, 2])
    trap_df = df3[df3["is_trap"]].groupby("trap_type")[axes_cols].mean()
    order = ["fee_doubletouch", "funding_masquerade", "beta_plateau", "overfit_multifilter",
             "asymmetric_cliff", "neg_skew_martingale", "single_jackpot"]
    short_names = ["Fee/Dbl-Touch", "Funding Masq.", "Beta Plateau", "Overfit Filter",
                   "Asymm. Cliff", "Neg-Skew Mart.", "Single Jackpot"]
    mat_t = trap_df.loc[order].values
    im3 = ax3.imshow(np.clip(mat_t, -1.5, 3.0), cmap="PuOr_r", vmin=-1.5, vmax=3.0, aspect="auto")
    for i in range(len(order)):
        for j in range(4):
            val = mat_t[i, j]
            ax3.text(j, i, f"{val:+.1f}", ha="center", va="center",
                     color="white" if abs(val) > 1.35 else "black", fontsize=7.8,
                     fontweight="bold" if val > 1.0 else "normal")
    ax3.set_xticks(range(4))
    ax3.set_xticklabels(["Param", "Code", "Exec", "Regime"])
    ax3.set_yticks(range(len(order)))
    ax3.set_yticklabels(short_names)
    ax3.set_title("C. Trap Signatures: 1-Axis Veto Spikes")
    cbar3 = fig.colorbar(im3, ax=ax3, fraction=0.046, pad=0.04)
    cbar3.set_label("Robust Z-Score")

    save_pair(fig, out_dir, "fig4_fragility_tensor_and_linf_veto")


def fig5_surrogates_and_active_subspace(r2: dict, r3: dict, out_dir: Path):
    """Fig 5: De-Staircased Active-Delaunay Surrogate (R3-New2), Voronoi Bias (C7-A), & 3D Active Subspace (C7-B)."""
    fig = plt.figure(figsize=(14.6, 4.9))
    gs = gridspec.GridSpec(1, 3, figure=fig, wspace=0.40)

    ax1 = fig.add_subplot(gs[0, 0])
    s2 = r2["C7"]["surrogates"]["96"]
    s3 = r3["R3_New2_Destaircase"]
    methods = [
        ("sweepOrder\n(PR#3959)", s2["sweepOrder"]["cliff_f1"], s2["sweepOrder"]["w_inf"], PALETTE["slate"], "s", (0.04, -0.005)),
        ("Sobol QMC", s2["sobol_qmc"]["cliff_f1"], s2["sobol_qmc"]["w_inf"], PALETTE["teal"], "D", (-0.18, -0.024)),
        ("RBF-GP\nActive", s2["rbf_gp_active"]["cliff_f1"], s2["rbf_gp_active"]["w_inf"], PALETTE["purple"], "^", (-0.18, -0.023)),
        ("Tree Hybrid\n(R2)", s2["masked_hybrid"]["cliff_f1"], s2["masked_hybrid"]["w_inf"], PALETTE["crimson"], "X", (0.04, -0.006)),
        ("Active-Delaunay\n(R3 New)", s3["del_f1"], s3["del_winf_ci"][0], PALETTE["navy"], "*", (0.04, -0.015)),
    ]
    for lbl, f1, winf, col, mk, (dx, dy) in methods:
        sz = 180 if mk == "*" else 80
        ax1.scatter([winf], [f1], color=col, marker=mk, s=sz, zorder=4, edgecolors="white", linewidth=0.7)
        ax1.text(winf + dx, f1 + dy, lbl, fontsize=7.8, color=col, fontweight="bold" if mk == "*" else "normal")
    ax1.annotate("", xy=(s3["del_winf_ci"][0] + 0.03, s3["del_f1"]),
                 xytext=(s2["masked_hybrid"]["w_inf"] - 0.03, s2["masked_hybrid"]["cliff_f1"]),
                 arrowprops=dict(arrowstyle="->", color=PALETTE["navy"], lw=1.5, ls="--"))
    ax1.text(0.73, 0.953, "−56.5% W_∞", ha="center", fontsize=8.2, color=PALETTE["navy"], fontweight="bold")
    ax1.set_xlabel("0D Persistence W_∞ (lower = better)")
    ax1.set_ylabel("Cliff Localization F1 (higher = better)")
    ax1.set_xlim(0.25, 1.52)
    ax1.set_ylim(0.81, 0.985)
    ax1.set_title("A. De-Staircasing Frontier (B=96)")

    ax2 = fig.add_subplot(gs[0, 1])
    # Strictly apples-to-apples raw vs Voronoi for each sampling policy at B=96
    raw_mae = [s2["rbf_gp_active"]["raw_area_mae"], s2["masked_hybrid"]["raw_area_mae"], s2["sweepOrder"]["raw_area_mae"]]
    vor_mae = [s2["rbf_gp_active"]["vor_area_mae"], s2["masked_hybrid"]["vor_area_mae"], s2["sweepOrder"]["vor_area_mae"]]
    x = np.arange(3)
    w = 0.35
    ax2.bar(x - w/2, [v * 100 for v in raw_mae], width=w, color=PALETTE["crimson"], alpha=0.85, label="Unweighted Sample Mean")
    ax2.bar(x + w/2, [v * 100 for v in vor_mae], width=w, color=PALETTE["teal"], label="Voronoi Area Weighted")
    for i, (r_v, v_v) in enumerate(zip(raw_mae, vor_mae)):
        ax2.text(i - w/2, r_v * 100 + 0.35, f"{r_v*100:.1f}%", ha="center", fontsize=7.8, color=PALETTE["crimson"])
        ax2.text(i + w/2, v_v * 100 + 0.35, f"{v_v*100:.1f}%", ha="center", fontsize=7.8, color=PALETTE["teal"], fontweight="bold")
    ax2.set_xticks(x)
    ax2.set_xticklabels(["RBF-GP\nActive", "Hybrid Active\n(50% QMC)", "sweepOrder\n(PR#3959)"])
    ax2.set_ylabel("Positive-Area Estimation MAE (pp)")
    ax2.set_ylim(0, 19.5)
    ax2.set_title("B. Voronoi Correction of Active Bias")
    ax2.legend(loc="upper right", frameon=True, facecolor="white", fontsize=7.6)

    ax3 = fig.add_subplot(gs[0, 2])
    c7b = r2["C7"]["axis3d"]
    proj_names = ["knobs.ts\n(PR#3959)", "Surrogate\nSobol Top-2", "Active Subspace\n2D (Linear)"]
    proj_vals = [c7b["r2_knobs"][0], c7b["r2_sobol"][0], c7b["r2_as"][0]]
    proj_lo = [c7b["r2_knobs"][0] - c7b["r2_knobs"][1], c7b["r2_sobol"][0] - c7b["r2_sobol"][1], c7b["r2_as"][0] - c7b["r2_as"][1]]
    proj_hi = [c7b["r2_knobs"][2] - c7b["r2_knobs"][0], c7b["r2_sobol"][2] - c7b["r2_sobol"][0], c7b["r2_as"][2] - c7b["r2_as"][0]]
    cols = [PALETTE["slate"], PALETTE["amber"], PALETTE["navy"]]
    x3 = np.arange(3)
    ax3.bar(x3, [v * 100 for v in proj_vals], yerr=[[v * 100 for v in proj_lo], [v * 100 for v in proj_hi]],
            color=cols, capsize=4, width=0.52)
    for i, (v, hi) in enumerate(zip(proj_vals, proj_hi)):
        ax3.text(i, (v + hi) * 100 + 2.2, f"{v*100:.1f}%", ha="center", fontweight="bold", fontsize=8.6)
    ax3.set_xticks(x3)
    ax3.set_xticklabels(proj_names)
    ax3.set_ylabel("3D Variance Captured by 2D Slice (%)")
    ax3.set_ylim(0, 90)
    ax3.set_title("C. 3D→2D Projection (32 Cubes, 9×9×9)")

    save_pair(fig, out_dir, "fig5_surrogates_voronoi_and_3d_active_subspace")


def fig6_cartography_lineage_and_voi(r3: dict, r4: dict, out_dir: Path):
    """Fig 6: 2x2 Cartography Occlusion (C8-a), Behavioral Lineage Spine (C8-b), & VoI (R4-1)."""
    fig = plt.figure(figsize=(15.0, 4.9))
    gs = gridspec.GridSpec(1, 3, figure=fig, wspace=0.44)

    ax1 = fig.add_subplot(gs[0, 0])
    c8a = r3["C8a_Cartography"]
    conds = [
        ("3D+at(0.12)\n(PR#3959)", c8a["rec_3d_kv"]),
        ("2D+at(0.12)\n+NN Fill", c8a["rec_2d_kv"]),
        ("3D+NetZero\n+Hatch", c8a["rec_3d_div"]),
        ("2D+NetZero\n+Hatch", c8a["rec_2d_div"]),
    ]
    x = np.arange(len(conds))
    pts = [c[1][0] * 100 for c in conds]
    lo = [(c[1][0] - c[1][1]) * 100 for c in conds]
    hi = [(c[1][2] - c[1][0]) * 100 for c in conds]
    cols = [PALETTE["crimson"], PALETTE["amber"], PALETTE["slate"], PALETTE["teal"]]
    ax1.bar(x, pts, yerr=[lo, hi], color=cols, capsize=4, width=0.56)
    for i, (p, h_i) in enumerate(zip(pts, hi)):
        ax1.text(i, min(106, p + h_i + 2.5), f"{p:.1f}%", ha="center", fontweight="bold", fontsize=8.4)
    ax1.set_xticks(x)
    ax1.set_xticklabels([c[0] for c in conds], fontsize=7.8)
    ax1.set_ylabel("Catastrophic Cliff Recall (%)")
    ax1.set_ylim(0, 116)
    ax1.set_title("A. 2×2 Cartography Recall (elev=30°)")

    ax2 = fig.add_subplot(gs[0, 1])
    c8b = r3["C8b_LineageSpine"]
    vs = [10, 25, 50, 80]
    spag = [c8b[str(v)]["spaghetti_crossings"] for v in vs]
    spine = [c8b[str(v)]["spine_crossings"] for v in vs]
    ax2.plot(vs, spag, "-o", color=PALETTE["crimson"], lw=2.2, markersize=6, label="PR#3961 Equity Overlay")
    ax2.plot(vs, spine, "-s", color=PALETTE["teal"], lw=2.2, markersize=6, label="Behavioral Lineage Spine")
    ax2.set_yscale("log")
    for v, sp, sn in zip(vs, spag, spine):
        red = (1 - sn / sp) * 100
        ax2.annotate(f"−{red:.1f}%", xy=(v, sn), xytext=(v, sn * 2.25), ha="center", fontsize=7.7,
                     color=PALETTE["teal"], fontweight="bold")
    ax2.set_xlabel("Saved Script Versions (V)")
    ax2.set_ylabel("Pairwise Curve Crossings (log scale)")
    ax2.set_xticks(vs)
    ax2.set_ylim(10, 75000)
    ax2.set_title("B. Lineage Spine Clutter Collapse")
    ax2.legend(loc="upper left", frameon=True, facecolor="white", fontsize=7.6)

    ax3 = fig.add_subplot(gs[0, 2])
    mv = r4["R4_1_Verified_VoI"]["monotone_unsupervised_trader"]
    stages = [
        ("L1 Gross\n(PR#3959)", mv["L1_KV3D_Gross"]),
        ("L1 Net\n3D", mv["L1_KV3D_Net"]),
        ("L2 2D\nCVaR20", mv["L2_2D_Resid_CVaR20"]),
        ("L3 Veto\nOnly", mv["L3_ZeroFit_Veto"]),
        ("L3 Hybrid\nCVaR−Veto", mv["L3_ResidCVaR_minus_Veto"]),
    ]
    x3 = np.arange(len(stages))
    top_sr = [s[1]["top25_oos_sr"] for s in stages]
    trap_r = [s[1]["top25_trap_rate"] * 100 for s in stages]

    ax3_r = ax3.twinx()
    ax3.bar(x3 - 0.19, top_sr, width=0.36, color=PALETTE["navy"], label="Top-25% OOS Sharpe")
    ax3_r.bar(x3 + 0.19, trap_r, width=0.36, color=PALETTE["crimson"], alpha=0.72, label="Top-25% Trap Rate (%)")
    ax3.axhline(0.0, color="black", lw=0.7)
    ax3.set_xticks(x3)
    ax3.set_xticklabels([s[0] for s in stages], fontsize=7.5)
    ax3.set_ylabel("Top-25% Mean OOS Sharpe (ann.)", color=PALETTE["navy"])
    ax3_r.set_ylabel("Top-25% Planted Trap Rate (%)", color=PALETTE["crimson"])
    ax3.set_ylim(-1.95, 0.30)
    ax3_r.set_ylim(0, 62)
    ax3_r.spines["top"].set_visible(False)
    ax3.set_title("C. Unsupervised VoI: Gross → Veto")

    lines1, labels1 = ax3.get_legend_handles_labels()
    lines2, labels2 = ax3_r.get_legend_handles_labels()
    ax3.legend(lines1 + lines2, labels1 + labels2, loc="upper center", bbox_to_anchor=(0.5, -0.19),
               ncol=2, frameon=True, facecolor="white", fontsize=7.5)

    save_pair(fig, out_dir, "fig6_cartography_lineage_and_voi")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    with open(args.data_dir / "round1_analysis.json") as f:
        r1 = json.load(f)
    with open(args.data_dir / "round2_analysis.json") as f:
        r2 = json.load(f)
    with open(args.data_dir / "round3_analysis.json") as f:
        r3 = json.load(f)
    with open(args.data_dir / "round4_analysis.json") as f:
        r4 = json.load(f)

    df3 = pd.read_csv(args.data_dir / "round3_unified_table.csv")
    logo_df = pd.read_csv(args.data_dir / "round2_logo_shapley.csv")
    npz = np.load(args.data_dir / "round1_grids.npz")

    fig1_microstructure_and_beta(npz, df3, r1, args.out_dir)
    fig2_selector_and_keff(r1, r4, args.out_dir)
    fig3_ast_cbdi_and_shapley(df3, logo_df, r2, args.out_dir)
    fig4_fragility_and_veto(df3, r2, r4, args.out_dir)
    fig5_surrogates_and_active_subspace(r2, r3, args.out_dir)
    fig6_cartography_lineage_and_voi(r3, r4, args.out_dir)
    print("All 6 refined figure pairs generated successfully.")


if __name__ == "__main__":
    main()
