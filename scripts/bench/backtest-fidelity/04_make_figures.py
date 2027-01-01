# SPDX-License-Identifier: AGPL-3.0-only
"""Generate 4 publication-grade PNG+SVG figures strictly from leak-free v2 JSON outputs."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 9.5,
    "axes.titlesize": 10.5,
    "axes.titleweight": "bold",
    "axes.labelsize": 9.5,
    "xtick.labelsize": 8.5,
    "ytick.labelsize": 8.5,
    "legend.fontsize": 8.0,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "figure.dpi": 160,
})

PAL = {
    "blue": "#2563EB",
    "indigo": "#4F46E5",
    "teal": "#0D9488",
    "amber": "#D97706",
    "red": "#DC2626",
    "slate": "#475569",
    "gray": "#94A3B8",
}


def save_pair(fig, out_dir: str, stem: str):
    fig.savefig(os.path.join(out_dir, f"{stem}.png"), dpi=220, bbox_inches="tight", facecolor="white")
    fig.savefig(os.path.join(out_dir, f"{stem}.svg"), bbox_inches="tight", facecolor="white")
    plt.close(fig)


def make_fig1(ms: dict, out_dir: str):
    """Fig 1: Real Microstructure Frictions (2x2):
      (A) A2b Symmetric Real Tick-Tape Stop vs Normal Slippage ($50k, 8 pairs + 2024-08-05 crash)
      (B) A2a Live OKX 400-Level L2 Depth Walk (Q vs Slippage, log-log)
      (C) A4 Native 15m Intrabar Dual-Touch Misordering (M0_det, M0_X1, M1_bb, M2 across 8 pairs)
      (D) A5 Causal ±1% BookDepth Thinning: Dec 2025 Tail vs Aug 5, 2024 Crash P05
    """
    fig, axes = plt.subplots(2, 2, figsize=(12.2, 8.8))
    fig.subplots_adjust(hspace=0.38, wspace=0.28)

    # (A) Stop vs Normal real tick-tape median slippage ($50k)
    ax = axes[0, 0]
    pairs = list(ms["A2b_to_A5_multiday_ticks"].keys())
    labels = [p.replace("binance:", "BN ").replace("okx:", "OKX ").replace("-USDT-SWAP", "").replace("USDT", "") for p in pairs]
    st_meds = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["stop_vs_normal_real_tape"]["50000"]["stop_median_bps"][0] for p in pairs]
    nm_meds = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["stop_vs_normal_real_tape"]["50000"]["normal_median_bps"][0] for p in pairs]
    x = np.arange(len(pairs))
    w = 0.36
    ax.bar(x - w/2, nm_meds, w, label="Normal Market ($50k)", color=PAL["blue"], alpha=0.88)
    ax.bar(x + w/2, st_meds, w, label="Stop Order ($50k)", color=PAL["red"], alpha=0.88)
    ax.set_xticks(x)
    ax.set_xticklabels(labels, rotation=28, ha="right")
    ax.set_ylabel("Realized Tape Slippage Median (bps)")
    ax.set_title("(A) Symmetric Real Tick-Tape Stop vs Normal ($50k)")
    ax.legend(frameon=False, loc="upper left")
    ax.grid(axis="y", alpha=0.25)

    # (B) A2a Live OKX 400-level L2 depth walk
    ax = axes[0, 1]
    colors_s = [PAL["blue"], PAL["teal"], PAL["amber"], PAL["red"]]
    for (sym, col) in zip(["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "DOGE-USDT-SWAP"], colors_s):
        rec = ms["A2a_okx_l2_depth_walk"][sym]
        qs = sorted([float(k) for k in rec["median_slippage_bps_by_usd"].keys()])
        ys = [rec["median_slippage_bps_by_usd"][str(int(q))] for q in qs]
        dl = rec["power_law_fit_on_D100bps"]["delta"]
        ax.plot([q / 1e3 for q in qs], ys, marker="o", ms=4, lw=1.8, color=col,
                label=f"{sym.replace('-USDT-SWAP','')} ($\\delta$={dl:.2f})")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel("Order Notional ($k USD, log scale)")
    ax.set_ylabel("Instantaneous L2 Depth-Walk Slippage (bps)")
    ax.set_title("(B) Standalone Live OKX 400-Level L2 Walk")
    ax.legend(frameon=False, loc="upper left")
    ax.grid(True, which="both", alpha=0.2)

    # (C) A4 Native 15m Intrabar Dual-Touch Misordering
    ax = axes[1, 0]
    m0_e = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["intrabar_dual_touch"]["15m"]["m0_det_err_pct"] for p in pairs]
    x1_e = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["intrabar_dual_touch"]["15m"]["m0_x1_err_pct"] for p in pairs]
    m1_e = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["intrabar_dual_touch"]["15m"]["m1_bb_err_pct"] for p in pairs]
    m2_e = [ms["A2b_to_A5_multiday_ticks"][p]["test"]["intrabar_dual_touch"]["15m"]["m2_1m_err_pct"] for p in pairs]
    w4 = 0.20
    ax.bar(x - 1.5*w4, x1_e, w4, label="M0_X1 (SL-First)", color=PAL["red"], alpha=0.88)
    ax.bar(x - 0.5*w4, m1_e, w4, label="M1_bb (Prob.)", color=PAL["amber"], alpha=0.88)
    ax.bar(x + 0.5*w4, m0_e, w4, label="M0_det (4-Seg)", color=PAL["slate"], alpha=0.88)
    ax.bar(x + 1.5*w4, m2_e, w4, label="M2 (1m Mag.)", color=PAL["teal"], alpha=0.95)
    ax.axhline(20.0, color=PAL["gray"], ls="--", lw=1.0, label="H1 20% Cutoff")
    ax.set_xticks(x)
    ax.set_xticklabels(labels, rotation=28, ha="right")
    ax.set_ylabel("Dual-Touch Misordering Error (%)")
    ax.set_title("(C) Native 15m Dual-Touch SL/TP Error (8 Pairs)")
    ax.set_ylim(0, 68)
    ax.legend(frameon=False, ncol=2, loc="upper right", fontsize=7.5)
    ax.grid(axis="y", alpha=0.25)

    # (D) Causal BookDepth Thinning: Dec 2025 Tail vs Aug 5, 2024 Flash Crash
    ax = axes[1, 1]
    syms = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT"]
    s_lbls = ["BTC", "ETH", "SOL", "DOGE"]
    dec_thin = [ms["A2b_to_A5_multiday_ticks"][f"binance:{s}"]["test"]["bookdepth_causal_thinning"]["tail_vs_calm_d100_pct_change"] for s in syms]
    crash_thin = [ms["A5_black_swan_stress_20240805"][s]["depth_p05_vs_day_median_pct_change"] for s in syms]
    xs = np.arange(len(syms))
    ax.bar(xs - 0.18, dec_thin, 0.36, label="Dec 2025 Causal Tail (>P95 vs <=P25)", color=PAL["amber"], alpha=0.9)
    ax.bar(xs + 0.18, crash_thin, 0.36, label="Aug 5, 2024 Crash (P05 vs Day Med)", color=PAL["red"], alpha=0.9)
    for i, (v1, v2) in enumerate(zip(dec_thin, crash_thin)):
        ax.text(i - 0.18, v1 - 1.5, f"{v1:.1f}%", ha="center", va="top", fontsize=7.5)
        ax.text(i + 0.18, v2 - 1.5, f"{v2:.1f}%", ha="center", va="top", fontsize=7.5)
    ax.axhline(0, color="black", lw=0.8)
    ax.set_xticks(xs)
    ax.set_xticklabels(s_lbls)
    ax.set_ylabel("±1% BookDepth Change (%)")
    ax.set_title("(D) Causal Liquidity Thinning: Normal Tail vs Crash")
    ax.set_ylim(-42, 4)
    ax.legend(frameon=False, loc="lower left")
    ax.grid(axis="y", alpha=0.25)

    save_pair(fig, out_dir, "fig1-microstructure-frictions")


def make_fig2(fm: dict, out_dir: str):
    """Fig 2: Leak-Free Fill-Model Calibration & Generalization (2x2):
      (A) Per-Symbol Single-Event OOS Cost MAE (M0..M4 on BTC/ETH/SOL/DOGE)
      (B) Cross-Regime OOS Cost MAE (Calm..Tail + Aug 5, 2024 Crash OOD)
      (C) Cross-Symbol & Native Cross-Exchange Zero-Shot Generalization
      (D) Balanced 3-Probe Strategy Replay PnL MAE (S1, S2, S3_abandon, S3_chase60s)
    """
    fig, axes = plt.subplots(2, 2, figsize=(12.2, 8.8))
    fig.subplots_adjust(hspace=0.38, wspace=0.28)

    # (A) Per-Symbol Cost MAE
    ax = axes[0, 0]
    syms = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT"]
    s_lbls = ["BTC", "ETH", "SOL", "DOGE"]
    models = ["M0", "M1", "M2", "M3", "M4"]
    mcols = [PAL["red"], PAL["amber"], PAL["blue"], PAL["teal"], PAL["indigo"]]
    xs = np.arange(len(syms))
    w = 0.16
    for mi, (mk, col) in enumerate(zip(models, mcols)):
        vals = [fm["per_symbol_oos_cost_eval"][s][mk]["mae_bps"][0] for s in syms]
        ax.bar(xs + (mi - 2) * w, vals, w, label=mk, color=col, alpha=0.9)
    ax.set_xticks(xs)
    ax.set_xticklabels(s_lbls)
    ax.set_ylabel("Single-Event OOS MAE (bps)")
    ax.set_title("(A) Per-Symbol Real Tape Cost MAE (Non-Circular)")
    ax.legend(frameon=False, ncol=5, loc="upper left", fontsize=7.5)
    ax.grid(axis="y", alpha=0.25)

    # (B) Cross-Regime + Black-Swan Crash OOD
    ax = axes[0, 1]
    regs = ["Calm", "Normal", "Elevated", "Tail"]
    r_lbls = ["Calm\n(<=P25)", "Normal\n(P25-75)", "Elevated\n(P75-95)", "Tail\n(>P95)", "Crash OOD\n(2024-08-05)"]
    xr = np.arange(len(r_lbls))
    for mk, col, sty in [("M0", PAL["red"], "-o"), ("M2", PAL["blue"], "-s"), ("M3", PAL["teal"], "-^"), ("M4", PAL["indigo"], "--d")]:
        ys = [fm["cross_regime_eval"][r]["models"][mk]["mae_bps"][0] for r in regs] + [
            fm["black_swan_20240805_ood_eval"]["pooled"][mk]["mae_bps"][0]
        ]
        ax.plot(xr, ys, sty, lw=1.8, ms=5, color=col, label=mk)
    ax.set_xticks(xr)
    ax.set_xticklabels(r_lbls, fontsize=8)
    ax.set_ylabel("Realized Cost MAE (bps)")
    ax.set_title("(B) Cross-Regime & Aug 5 Crash OOD Cost MAE")
    ax.legend(frameon=False, loc="upper left")
    ax.grid(axis="y", alpha=0.25)

    # (C) Cross-Symbol & Native Cross-Exchange Generalization
    ax = axes[1, 0]
    cats = ["BN Pooled\n(Per-Sym)", "Cross-Sym\n(BTC/ETH->ALT)", "Cross-Exch\n(BN->OKX\nPer-Sym)", "Cross-Exch\n(BN->OKX\nPooled)"]
    m0_v = [
        fm["pooled_oos_cost_eval"]["M0"]["mae_bps"][0],
        fm["cross_symbol_zero_shot"]["models"]["M0"]["mae_bps"][0],
        fm["cross_exchange_zero_shot"]["per_symbol_transfer_pooled_eval"]["M0"]["mae_bps"][0],
        fm["cross_exchange_zero_shot"]["per_symbol_transfer_pooled_eval"]["M0"]["mae_bps"][0],
    ]
    m3_v = [
        fm["pooled_oos_cost_eval"]["M3"]["mae_bps"][0],
        fm["cross_symbol_zero_shot"]["models"]["M3"]["mae_bps"][0],
        fm["cross_exchange_zero_shot"]["per_symbol_transfer_pooled_eval"]["M3_per_sym_transfer"]["mae_bps"][0],
        fm["cross_exchange_zero_shot"]["pooled_fit_transfer_eval"]["M3_pooled_transfer"]["mae_bps"][0],
    ]
    xc = np.arange(len(cats))
    ax.bar(xc - 0.18, m0_v, 0.36, label="M0 (1-Tick Baseline)", color=PAL["red"], alpha=0.88)
    ax.bar(xc + 0.18, m3_v, 0.36, label="M3 (Causal Linear)", color=PAL["teal"], alpha=0.90)
    for i, (v0, v3) in enumerate(zip(m0_v, m3_v)):
        ax.text(i - 0.18, v0 + 0.05, f"{v0:.2f}", ha="center", va="bottom", fontsize=7.5)
        ax.text(i + 0.18, v3 + 0.05, f"{v3:.2f}", ha="center", va="bottom", fontsize=7.5)
    ax.set_xticks(xc)
    ax.set_xticklabels(cats, fontsize=7.8)
    ax.set_ylabel("OOS Cost MAE (bps)")
    ax.set_ylim(0, max(m0_v) * 1.32)
    ax.set_title("(C) Generalization: Cross-Tier & Native Cross-Exchange")
    ax.legend(frameon=False, loc="upper right", fontsize=7.5)
    ax.grid(axis="y", alpha=0.25)

    # (D) Balanced 3-Probe Strategy Replay PnL MAE (+ Counterexample 3 chase60s)
    ax = axes[1, 1]
    probes = ["S1_breakout_stop", "S2_ema_market", "S3_limit_abandon", "S3_limit_chase60s"]
    p_lbls = ["S1 Stop\nBreakout\n(n=606)", "S2 Market\nEMA\n(n=496)", "S3 Limit\nAbandon\n(n=465)", "S3 Limit\nChase60s\n(n=465)"]
    xp = np.arange(len(probes))
    w4 = 0.18
    for mi, (mk, lbl, col) in enumerate([
        ("M0_X1", "M0_X1 (Prod)", PAL["red"]),
        ("M0_det", "M0_det", PAL["slate"]),
        ("M2", "M2 (1m Mag)", PAL["blue"]),
        ("M3", "M3 (+Depth/Q)", PAL["teal"]),
    ]):
        ys = [fm["strategy_replay_pnl_eval"]["by_probe"][p]["models"][mk]["pnl_mae_bps"][0] for p in probes]
        ax.bar(xp + (mi - 1.5) * w4, ys, w4, label=lbl, color=col, alpha=0.9)
    ax.set_xticks(xp)
    ax.set_xticklabels(p_lbls, fontsize=8)
    ax.set_ylabel("Per-Trade Net PnL MAE (bps/trade)")
    ax.set_ylim(0, 6.8)
    ax.set_title("(D) Timestamp-Aligned Strategy Replay PnL MAE")
    ax.legend(frameon=False, ncol=2, loc="upper right", fontsize=7.5)
    ax.grid(axis="y", alpha=0.25)

    save_pair(fig, out_dir, "fig2-calibration-and-regimes")


def make_fig3(fm: dict, out_dir: str):
    """Fig 3: Pareto Frontier & Drop-One Ablations (1x3):
      (A) Disk Storage Footprint (log MB/sym-mo) vs Pooled Strategy PnL MAE & |Bias|
      (B) M3 Single-Event Cost Drop-One Ablations (Delta MAE bps with 95% block-boot CI)
      (C) M3 Strategy PnL Drop-One Ablations (Delta PnL MAE bps with 95% block-boot CI)
    """
    fig, axes = plt.subplots(1, 3, figsize=(13.6, 4.4))
    fig.subplots_adjust(wspace=0.35)

    # (A) Pareto Frontier: Compressed Disk Footprint vs Strategy PnL MAE
    ax = axes[0]
    pp = fm["strategy_replay_pnl_eval"]["pooled_primary_S1_S2_S3abandon"]["models"]
    cb = fm["compute_benchmark"]
    pts = [
        ("M0_X1", "M0", PAL["red"], (8, 2)),
        ("M0_det", "M0", PAL["slate"], (8, 2)),
        ("M1_bb", "M1", PAL["amber"], (8, 2)),
        ("M2", "M2", PAL["blue"], (8, -14)),
        ("M3", "M3", PAL["teal"], (-24, 10)),
        ("M4", "M4", PAL["indigo"], (-52, -24)),
    ]
    for smk, cmk, col, off in pts:
        dx = cb[cmk]["compressed_disk_mb_per_sym_month"]
        dy = pp[smk]["pnl_mae_bps"][0]
        bs = abs(pp[smk]["pnl_bias_bps"][0])
        ax.scatter(dx, dy, s=65 + 45 * bs, color=col, edgecolor="black", lw=0.7, zorder=4)
        ax.annotate(f"{smk}\n(|Bias|={bs:.2f})", (dx, dy), textcoords="offset points", xytext=off, fontsize=7.5)
    # Connect Pareto frontier M0_det -> M2
    ax.plot([cb["M0"]["compressed_disk_mb_per_sym_month"], cb["M2"]["compressed_disk_mb_per_sym_month"]],
            [pp["M0_det"]["pnl_mae_bps"][0], pp["M2"]["pnl_mae_bps"][0]],
            ls="--", color=PAL["blue"], alpha=0.6, lw=1.2)
    ax.set_xscale("log")
    ax.set_xlabel("Compressed Disk Footprint (MB / sym-mo, log)")
    ax.set_ylabel("Pooled Strategy PnL MAE (bps/trade)")
    ax.set_title("(A) Accuracy-Storage Pareto Frontier")
    ax.set_ylim(1.5, 5.4)
    ax.grid(True, which="both", alpha=0.22)

    # (B) M3 Single-Event Cost Drop-One Ablations
    ax = axes[1]
    c_abl = fm["m3_cost_drop_one_ablations"]
    order_c = ["M3_no_stop", "M3_no_spread", "M3_no_size", "M3_no_depth", "M3_no_vol"]
    lbl_c = ["Drop Stop\nPremium", "Drop Causal\nSpread", "Drop Order\nSize", "Drop Depth\nImpact", "Drop Causal\n5m Vol"]
    pts_c = [c_abl[k]["delta_mae_bps"][0] for k in order_c]
    lo_c = [c_abl[k]["delta_mae_bps"][0] - c_abl[k]["delta_mae_bps"][1] for k in order_c]
    hi_c = [c_abl[k]["delta_mae_bps"][2] - c_abl[k]["delta_mae_bps"][0] for k in order_c]
    yc = np.arange(len(order_c))
    ax.barh(yc, pts_c, xerr=[lo_c, hi_c], color=PAL["teal"], alpha=0.88, capsize=3)
    ax.axvline(0, color="black", lw=0.8)
    ax.set_yticks(yc)
    ax.set_yticklabels(lbl_c, fontsize=8)
    ax.invert_yaxis()
    ax.set_xlabel("Δ Cost MAE When Removed (bps, + = helps)")
    ax.set_title("(B) M3 Cost Drop-One Ablations")
    ax.grid(axis="x", alpha=0.25)

    # (C) M3 Strategy PnL Drop-One Ablations
    ax = axes[2]
    p_abl = fm["strategy_replay_pnl_eval"]["m3_pnl_drop_one_ablations"]
    order_p = ["M3_no_1m_mag", "M3_no_stop_term", "M3_no_depth_term", "M3_no_limit_queue"]
    lbl_p = ["Drop 1m\nMagnifier", "Drop Stop\nPremium", "Drop Depth\nImpact", "Drop Det.\nLimit Scale"]
    pts_p = [p_abl[k]["delta_pnl_mae_bps"][0] for k in order_p]
    lo_p = [p_abl[k]["delta_pnl_mae_bps"][0] - p_abl[k]["delta_pnl_mae_bps"][1] for k in order_p]
    hi_p = [p_abl[k]["delta_pnl_mae_bps"][2] - p_abl[k]["delta_pnl_mae_bps"][0] for k in order_p]
    cols_p = [PAL["teal"] if v >= 0 else PAL["red"] for v in pts_p]
    yp = np.arange(len(order_p))
    ax.barh(yp, pts_p, xerr=[lo_p, hi_p], color=cols_p, alpha=0.88, capsize=3)
    ax.axvline(0, color="black", lw=0.8)
    ax.set_yticks(yp)
    ax.set_yticklabels(lbl_p, fontsize=8)
    ax.invert_yaxis()
    ax.set_xlabel("Δ PnL MAE When Removed (bps/tr, + = helps)")
    ax.set_title("(C) M3 Strategy PnL Drop-One Ablations")
    ax.grid(axis="x", alpha=0.25)

    save_pair(fig, out_dir, "fig3-pareto-and-ablations")


def make_fig4(cb: dict, pc: dict, out_dir: str):
    """Fig 4: Strategy Credibility Skill-vs-Luck & Dual-Year OOS Validation (2x2):
      (A) B1 Synthetic 6m Holdout AUROC (K_eff DSR vs rawK vs all checks & Min3)
      (B) Unified-DGP Horizon x SNR Power Curve (DSR_Keff AUROC heatmap/lines)
      (C) Real-Market Deduplicated OOS Spearman rho: 2024 Persistent vs 2025 Reversal Regime
      (D) Grade A/B/C/D Real OOS Sharpe Monotonicity (2024 OOT vs 2025)
    """
    fig, axes = plt.subplots(2, 2, figsize=(12.2, 8.8))
    fig.subplots_adjust(hspace=0.38, wspace=0.28)

    # (A) B1 Synthetic Holdout AUROC
    ax = axes[0, 0]
    sc = cb["B1_synthetic_benchmark"]["single_checks_test"]
    items = [
        ("C1_DSR_Keff", "DSR (K_eff)", PAL["teal"]),
        ("Full7", "Full 7-Check", PAL["indigo"]),
        ("B0_IS_SR_ge_1", "B0 (IS SR)", PAL["slate"]),
        ("C5a_HLZ", "HLZ (t>=3)", PAL["blue"]),
        ("Min3", "Min3 (PSS+SPA+HLZ)", PAL["teal"]),
        ("C1_DSR_rawK", "DSR (raw K)", PAL["amber"]),
        ("C5c_BH_FDR", "BH-FDR", PAL["blue"]),
        ("C5_SPA", "Hansen SPA", PAL["blue"]),
        ("C3_WFO", "Rolling WFO", PAL["gray"]),
        ("C4_PSS", "Param Smooth", PAL["gray"]),
        ("C2_1mPBO", "1 - PBO", PAL["red"]),
    ]
    lbls, vals, err_lo, err_hi, cols = [], [], [], [], []
    for k, lb, col in items:
        if k == "Min3":
            a = cb["B1_synthetic_benchmark"]["min3_holdout_test"]["auroc"]
        elif k == "Full7":
            a = cb["B1_synthetic_benchmark"]["full7_holdout_test"]["auroc"]
        else:
            a = sc[k]["auroc"]
        lbls.append(lb)
        vals.append(a[0])
        err_lo.append(a[0] - a[1])
        err_hi.append(a[2] - a[0])
        cols.append(col)
    y = np.arange(len(lbls))
    ax.barh(y, vals, xerr=[err_lo, err_hi], color=cols, alpha=0.88, capsize=2.5)
    ax.axvline(0.50, color="black", ls=":", lw=0.9)
    ax.axvline(0.85, color=PAL["red"], ls="--", lw=1.0, label="H6a 0.85 Cutoff")
    ax.set_yticks(y)
    ax.set_yticklabels(lbls, fontsize=8)
    ax.invert_yaxis()
    ax.set_xlim(0.45, 0.90)
    ax.set_xlabel("Holdout AUROC (6m, GARCH+4bps, N=600)")
    ax.set_title("(A) B1 Synthetic 6m Ranking Discrimination")
    ax.legend(frameon=False, loc="lower right", fontsize=7.5)
    ax.grid(axis="x", alpha=0.25)

    # (B) Unified-DGP Power Curve (Horizon x True Gross SR -> DSR_Keff AUROC)
    ax = axes[0, 1]
    grid = pc["grid"]
    months = sorted(list({r["months"] for r in grid}))
    for sr, col, mk in [(0.8, PAL["amber"], "-o"), (1.5, PAL["blue"], "-s"), (2.5, PAL["teal"], "-^")]:
        sub = sorted([r for r in grid if abs(r["true_sr_peak"] - sr) < 1e-6], key=lambda d: d["months"])
        ys = [r["DSR_Keff_auroc"][0] for r in sub]
        ylo = [r["DSR_Keff_auroc"][0] - r["DSR_Keff_auroc"][1] for r in sub]
        yhi = [r["DSR_Keff_auroc"][2] - r["DSR_Keff_auroc"][0] for r in sub]
        ax.errorbar(months, ys, yerr=[ylo, yhi], fmt=mk, lw=1.8, ms=5, capsize=3, color=col, label=f"True Gross SR={sr:.1f}")
    ax.axhline(0.85, color=PAL["red"], ls="--", lw=1.0, label="AUROC = 0.85")
    ax.set_xticks(months)
    ax.set_xlabel("Backtest Horizon (Months, Hourly Bars, K=50)")
    ax.set_ylabel("DSR (K_eff) AUROC (95% CI)")
    ax.set_ylim(0.48, 1.05)
    ax.set_title("(B) Unified-DGP Horizon x SNR Power Curve")
    ax.legend(frameon=False, loc="lower right", fontsize=7.8)
    ax.grid(True, alpha=0.25)

    # (C) Dual-Year Real-Market OOS Spearman rho (2024 Persistent vs 2025 Reversal)
    ax = axes[1, 0]
    preds = ["is_sr_best", "Min3_score", "C1_DSR_Keff", "C5c_BH_FDR", "Expl_DSR_BH", "C2_1mPBO", "C3_WFO"]
    plbls = ["B0\n(IS SR)", "Min3\n(Frozen)", "DSR\n(K_eff)", "BH-FDR", "50/50\nDSR+BH", "1-PBO", "WFO"]
    r24 = [cb["B2_real_oos_2024_oot"]["oos_predictors"][p]["spearman_rho"][0] for p in preds]
    r25 = [cb["B2_real_oos_2025"]["oos_predictors"][p]["spearman_rho"][0] for p in preds]
    xp = np.arange(len(preds))
    ax.bar(xp - 0.18, r24, 0.36, label="2024 OOT Persistent (N=79)", color=PAL["teal"], alpha=0.9)
    ax.bar(xp + 0.18, r25, 0.36, label="2025 Reversal (N=74)", color=PAL["amber"], alpha=0.9)
    ax.axhline(0, color="black", lw=0.8)
    ax.axhline(0.25, color=PAL["red"], ls="--", lw=1.0, label="H6b rho=0.25")
    ax.set_xticks(xp)
    ax.set_xticklabels(plbls, fontsize=8)
    ax.set_ylabel("Real OOS Spearman rho (Deduplicated)")
    ax.set_title("(C) Real-Market OOS Validation: 2024 vs 2025")
    ax.legend(frameon=False, loc="upper right", fontsize=7.5)
    ax.grid(axis="y", alpha=0.25)

    # (D) Grade A/B/C/D Monotonicity (Expl_DSR_BH: 2024 OOT vs 2025)
    ax = axes[1, 1]
    grades = ["A_80_100", "B_60_79", "C_40_59", "D_0_39"]
    glbls = ["Grade A\n(80-100)", "Grade B\n(60-79)", "Grade C\n(40-59)", "Grade D\n(0-39)"]
    g24 = [cb["B2_real_oos_2024_oot"]["grade_breakdown_expl_dsr_bh"][g]["mean_oos_sr"] for g in grades]
    n24 = [cb["B2_real_oos_2024_oot"]["grade_breakdown_expl_dsr_bh"][g]["n"] for g in grades]
    g25 = [cb["B2_real_oos_2025"]["grade_breakdown_expl_dsr_bh"][g]["mean_oos_sr"] for g in grades]
    n25 = [cb["B2_real_oos_2025"]["grade_breakdown_expl_dsr_bh"][g]["n"] for g in grades]
    xg = np.arange(len(grades))
    ax.bar(xg - 0.18, g24, 0.36, label="2024 OOT (Monotonic)", color=PAL["teal"], alpha=0.9)
    ax.bar(xg + 0.18, g25, 0.36, label="2025 Reversal (All < 0)", color=PAL["red"], alpha=0.8)
    for i in range(len(grades)):
        ax.text(i - 0.18, g24[i] + 0.05 if g24[i] >= 0 else g24[i] - 0.06,
                f"{g24[i]:+.2f}\n(n={n24[i]})", ha="center", va="bottom" if g24[i] >= 0 else "top", fontsize=7.2)
        ax.text(i + 0.18, g25[i] + 0.05 if g25[i] >= 0 else g25[i] - 0.06,
                f"{g25[i]:+.2f}\n(n={n25[i]})", ha="center", va="bottom" if g25[i] >= 0 else "top", fontsize=7.2)
    ax.axhline(0, color="black", lw=0.8)
    ax.set_xticks(xg)
    ax.set_xticklabels(glbls, fontsize=8.5)
    ax.set_ylabel("Mean Real OOS Annualized Sharpe")
    ax.set_ylim(-1.60, 1.55)
    ax.set_title("(D) 50/50 DSR+BH-FDR Grade vs Real OOS Sharpe")
    ax.legend(frameon=False, loc="upper right", fontsize=7.8)
    ax.grid(axis="y", alpha=0.25)

    save_pair(fig, out_dir, "fig4-credibility-skill-vs-luck")


def main():
    parser = argparse.ArgumentParser(description="Generate v2 leak-free figures")
    parser.add_argument("--results-dir", default="results")
    parser.add_argument("--assets-dir", default="assets")
    args = parser.parse_args()

    os.makedirs(args.assets_dir, exist_ok=True)
    with open(os.path.join(args.results_dir, "microstructure_emp.json")) as f:
        ms = json.load(f)
    with open(os.path.join(args.results_dir, "fill_models_eval.json")) as f:
        fm = json.load(f)
    with open(os.path.join(args.results_dir, "credibility_benchmark.json")) as f:
        cb = json.load(f)
    with open(os.path.join(args.results_dir, "power_curve.json")) as f:
        pc = json.load(f)

    make_fig1(ms, args.assets_dir)
    make_fig2(fm, args.assets_dir)
    make_fig3(fm, args.assets_dir)
    make_fig4(cb, pc, args.assets_dir)
    print(f"Generated 4 PNG+SVG figure pairs in {args.assets_dir}/")


if __name__ == "__main__":
    main()
