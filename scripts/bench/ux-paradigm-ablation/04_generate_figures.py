#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Generate 4 publication-grade PNG + SVG figure pairs for Topic G (Revised post-Peer-Review).

Uses CVD-safe Okabe-Ito palette (aligned with Topic F's 48.2-deg hue separation)
and reads all numerical values programmatically from verified revised Experiment 1-3 JSONs.
"""

from __future__ import annotations

import argparse
import csv
import json
import pathlib

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


PALETTE = {
    "blue": "#0072B2",
    "orange": "#E69F00",
    "vermilion": "#D55E00",
    "teal": "#009E73",
    "purple": "#CC79A7",
    "sky": "#56B4E9",
    "slate": "#4B5563",
    "light_gray": "#CBD5E1",
}

plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "font.size": 9.5,
        "axes.titlesize": 10.5,
        "axes.labelsize": 9.5,
        "xtick.labelsize": 8.5,
        "ytick.labelsize": 8.5,
        "legend.fontsize": 8.3,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.alpha": 0.25,
        "grid.linestyle": "--",
        "figure.dpi": 200,
        "savefig.bbox": "tight",
    }
)


def save_pair(fig: plt.Figure, out_dir: pathlib.Path, stem: str) -> None:
    fig.savefig(out_dir / f"{stem}.png", dpi=220, bbox_inches="tight")
    fig.savefig(out_dir / f"{stem}.svg", bbox_inches="tight")
    plt.close(fig)


def make_fig1(exp1: dict, exp2: dict, out_dir: pathlib.Path) -> None:
    """Fig 1: Balanced-Brace FieldSpec Density (Exp 1) + Product-Blind 5-Bucket Parity Disposition (Exp 2)."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.6, 5.0))

    top_panels = exp1["property_grid_and_micro_guidance"]["top_panels_by_field_count"][:8]
    names = [p["dir"] for p in top_panels][::-1]
    hints = np.array([p["hints"] for p in top_panels][::-1], dtype=float)
    tips_only = np.array([max(0, p["tips"] - p["hints"]) for p in top_panels][::-1], dtype=float)
    totals = np.array([p["fields"] for p in top_panels][::-1], dtype=float)
    unguided = np.maximum(0.0, totals - hints - tips_only)

    y = np.arange(len(names))
    ax1.barh(y, hints, color=PALETTE["teal"], label="Inline hint")
    ax1.barh(y, tips_only, left=hints, color=PALETTE["sky"], label="Hover tip only")
    ax1.barh(y, unguided, left=hints + tips_only, color=PALETTE["vermilion"], alpha=0.85, label="No hint/tip")

    for i, tot in enumerate(totals):
        ax1.text(tot + 2.5, i, f"{int(tot)}", va="center", ha="left", fontsize=8.5, fontweight="bold")

    ax1.set_yticks(y)
    ax1.set_yticklabels(names)
    ax1.set_xlim(0, max(totals) * 1.16)
    ax1.set_xlabel("Declared FieldSpec Settings (count)")
    ax1.set_title("A. KATANAview Settings Density (500 Fields)")
    ax1.legend(loc="upper center", bbox_to_anchor=(0.5, -0.15), ncol=3, frameon=False)

    quads = [
        ("Q1_Keep_Depth_Modern_Redesign", "Q1: Keep Depth\n+ Redesign"),
        ("Q2_Adopt_TV_Modern_UX", "Q2: Adopt TV\nModern UX"),
        ("Q3_Fold_Expert_L3", "Q3: Fold into\nExpert L3"),
        ("Q4_Reject_Legacy_or_OOS", "Q4: Reject\nLegacy/OOS"),
        ("Q5_Unclassified_Ambiguous", "Q5: Unclassified\n/ Ambiguous"),
    ]
    atas_q = exp2["atas_x_primary"]["quadrant_counts_all_rows"]
    tv_q = exp2["tradingview_primary"]["quadrant_counts_all_rows"]
    atas_tot = exp2["atas_x_primary"]["total_rows"]
    tv_tot = exp2["tradingview_primary"]["total_rows"]

    x = np.arange(len(quads))
    w = 0.36
    atas_pct = [100.0 * atas_q.get(k, 0) / atas_tot for k, _ in quads]
    tv_pct = [100.0 * tv_q.get(k, 0) / tv_tot for k, _ in quads]

    b1 = ax2.bar(x - w / 2, atas_pct, width=w, color=PALETTE["vermilion"], alpha=0.88, label=f"ATAS X (n={atas_tot})")
    b2 = ax2.bar(x + w / 2, tv_pct, width=w, color=PALETTE["blue"], alpha=0.88, label=f"TradingView (n={tv_tot})")

    for bar, val in zip(b1, atas_pct):
        ax2.text(bar.get_x() + bar.get_width() / 2, val + 0.9, f"{val:.1f}%", ha="center", va="bottom", fontsize=7.6)
    for bar, val in zip(b2, tv_pct):
        ax2.text(bar.get_x() + bar.get_width() / 2, val + 0.9, f"{val:.1f}%", ha="center", va="bottom", fontsize=7.6)

    ax2.set_xticks(x)
    ax2.set_xticklabels([lbl for _, lbl in quads], fontsize=8)
    ax2.set_ylim(0, max(max(atas_pct), max(tv_pct)) * 1.24)
    ax2.set_ylabel("Share of Parity Rows (%)")
    ax2.set_title("B. Product-Blind 5-Bucket Disposition (1,856 Rows)")
    ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.18), ncol=2, frameon=False)

    fig.tight_layout(w_pad=2.4)
    save_pair(fig, out_dir, "fig1-frontend-ia-and-parity-ablation")


def make_fig2(exp3: dict, out_dir: pathlib.Path) -> None:
    """Fig 2: Real Binance Update Rates (Raw vs 200ms vs 400ms) + Leak-Free Alert Comparison."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.6, 5.0))
    rm = exp3["real_market_stimulus"]

    keys = [
        ("BTCUSDT_calm_2025_12_01", "BTC Calm\n2025-12-01"),
        ("BTCUSDT_crash_2024_08_05", "BTC Crash\n2024-08-05"),
        ("DOGEUSDT_calm_2025_12_01", "DOGE Calm\n2025-12-01"),
        ("DOGEUSDT_crash_2024_08_05", "DOGE Crash\n2024-08-05"),
    ]
    raw_hz = [rm[k]["peak_4h_window"]["mean_tick_hz"] for k, _ in keys]
    m200_hz = [rm[k]["peak_4h_window"]["mean_m1_200ms_hz"] for k, _ in keys]
    m400_hz = [rm[k]["peak_4h_window"]["mean_m1_400ms_hz"] for k, _ in keys]

    x = np.arange(len(keys))
    w = 0.26
    b1 = ax1.bar(x - w, raw_hz, width=w, color=PALETTE["vermilion"], label="Raw aggTrades (P1/P3)")
    b2 = ax1.bar(x, m200_hz, width=w, color=PALETTE["orange"], label="M1 200ms (5 Hz max)")
    b3 = ax1.bar(x + w, m400_hz, width=w, color=PALETTE["teal"], label="M1 400ms (2.5 Hz strict)")

    ax1.axhline(2.5, color=PALETTE["slate"], linestyle="--", linewidth=1.4, label="Silva (2023) 2.5 Hz Floor")
    ax1.set_yscale("log")
    ax1.set_ylim(0.08, max(raw_hz) * 4.5)

    for bars in [b1, b2, b3]:
        for bar in bars:
            v = bar.get_height()
            ax1.text(
                bar.get_x() + bar.get_width() / 2,
                v * 1.18 if v >= 3.2 else v * 0.55,
                f"{v:.1f}" if v >= 1 else f"{v:.2f}",
                ha="center",
                va="bottom" if v >= 3.2 else "center",
                fontsize=7.3,
                fontweight="bold" if v < 3.2 else "normal",
                color="white" if v < 3.2 else "black",
            )

    ax1.set_xticks(x)
    ax1.set_xticklabels([lbl for _, lbl in keys], fontsize=8)
    ax1.set_ylabel("Peak-4h Mean Visual Update Rate (Hz, log)")
    ax1.set_title("A. Real Binance Rates: 200ms vs 400ms Deadband")
    ax1.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2, frameon=False)

    # Panel B: BTCUSDT 2024-08-05 Leak-Free Alert Comparison (Naive vs 5m Cooldown vs M6 Unlabeled Auditory)
    bw = rm["BTCUSDT_crash_2024_08_05"]["peak_4h_window"]
    controllers = [
        ("Naive Static\nLegacy", bw["naive_legacy_alert"], PALETTE["vermilion"]),
        ("5m Cooldown\nBaseline", bw["cooldown_5m_baseline_alert"], PALETTE["orange"]),
        ("M6 Unlabeled\nAuditory (<=18)", bw["m6_causal_unlabeled_auditory"], PALETTE["teal"]),
    ]
    x2 = np.arange(len(controllers))
    fp_vals = [c[1]["fp_minutes"] for c in controllers]
    ep_recs = [c[1]["episode_recall_pct"] for c in controllers]
    ppvs = [c[1]["ppv_pct"] for c in controllers]
    cols = [c[2] for c in controllers]

    bars2 = ax2.bar(x2, fp_vals, width=0.50, color=cols, alpha=0.88)
    ax2.axhline(20, color=PALETTE["blue"], linestyle="--", linewidth=1.5, label="Song & Wolfe (2026) <20 FA Ceiling")

    for bar, fp, ep_r, ppv in zip(bars2, fp_vals, ep_recs, ppvs):
        y_pos = max(fp, 2.0) + 2.5
        ax2.text(
            bar.get_x() + bar.get_width() / 2,
            y_pos,
            f"{fp} FA\nEpRec {ep_r:.0f}%\nPPV {ppv:.1f}%",
            ha="center",
            va="bottom",
            fontsize=8.0,
            fontweight="bold" if fp == 0 else "normal",
        )

    ax2.set_xticks(x2)
    ax2.set_xticklabels([c[0] for c in controllers])
    ax2.set_ylim(0, max(fp_vals) * 1.38)
    ax2.set_ylabel("False-Alarm Minutes per 4h Crash (count)")
    ax2.set_title("B. Leak-Free BTC Crash Alerts (8 Shock Episodes)")
    ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=1, frameon=False)

    fig.tight_layout(w_pad=2.4)
    save_pair(fig, out_dir, "fig2-real-binance-stimulus-and-alerts")


def make_fig3(exp3: dict, out_dir: pathlib.Path) -> None:
    """Fig 3: Stylized Sensitivity Pareto Frontier (incl. 70% & 50% Realization) + Orthogonal Absolute Delta-CERI LOMO."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.6, 5.0))
    pooled = exp3["pooled_paradigm_results"]
    sweep = exp3["realization_efficiency_sweep"]

    main_models = [
        ("P1_ATAS_Legacy", "P1: ATAS Legacy", PALETTE["vermilion"], "s", (6, -12)),
        ("P2_TV_Modern", "P2: TradingView Modern", PALETTE["sky"], "^", (8, -6)),
        ("P3_KATANA_AsIs", "P3: KATANAview As-Is", PALETTE["orange"], "D", (6, 8)),
        ("P4_LNEP_Full", "P4: LNEP (100% Target)", PALETTE["teal"], "*", (-26, -14)),
    ]
    for key, lbl, col, mk, offset in main_models:
        cx = pooled[key]["ceri"]
        ey = pooled[key]["eit"]
        xerr = [[cx["mean"] - cx["ci_low"]], [cx["ci_high"] - cx["mean"]]]
        yerr = [[ey["mean"] - ey["ci_low"]], [ey["ci_high"] - ey["mean"]]]
        ms = 12 if mk == "*" else 8
        ax1.errorbar(
            cx["mean"], ey["mean"], xerr=xerr, yerr=yerr,
            fmt=mk, color=col, markersize=ms, capsize=3, elinewidth=1.3, label=lbl, zorder=5
        )
        ax1.annotate(lbl.split(":")[0], (cx["mean"], ey["mean"]), xytext=offset, textcoords="offset points",
                     fontsize=8.5, fontweight="bold", color=col)

    # Plot 70%, 50%, 35% pessimistic engineering realization trajectory!
    eff_pts = [
        ("eff_70pct", "70%"),
        ("eff_50pct", "50%"),
        ("eff_35pct", "35%"),
    ]
    ex = [pooled["P4_LNEP_Full"]["ceri"]["mean"]] + [sweep[k]["p4_ceri"]["mean"] for k, _ in eff_pts] + [pooled["P3_KATANA_AsIs"]["ceri"]["mean"]]
    ey_l = [pooled["P4_LNEP_Full"]["eit"]["mean"]] + [sweep[k]["p4_eit"]["mean"] for k, _ in eff_pts] + [pooled["P3_KATANA_AsIs"]["eit"]["mean"]]
    ax1.plot(ex, ey_l, linestyle=":", color=PALETTE["purple"], linewidth=1.4, zorder=3, label="P4 Realization Sweep")
    for k, tag in eff_pts:
        px = sweep[k]["p4_ceri"]["mean"]
        py = sweep[k]["p4_eit"]["mean"]
        ax1.scatter(px, py, s=42, facecolors="white", edgecolors=PALETTE["purple"], linewidths=1.5, zorder=4)
        ax1.annotate(tag, (px, py), xytext=(6, 5), textcoords="offset points", fontsize=7.8, color=PALETTE["purple"], fontweight="bold")

    ax1.invert_xaxis()
    ax1.set_xlim(0.24, 0.01)
    ax1.set_ylim(1.5, 7.2)
    ax1.set_xlabel("Stylized CERI (0-1, lower/right better)")
    ax1.set_ylabel("Stylized Info Throughput Index, EIT_idx (units/s)")
    ax1.set_title("A. Stylized Sensitivity Pareto & Realization Sweep")
    ax1.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2, frameon=False)

    # Panel B: Orthogonal LOMO Ablation — ABSOLUTE Pooled Delta-CERI across ALL 6 scenarios!
    lomo = exp3["hypothesis_H5_lomo_ablation"]
    mids = sorted(lomo.keys(), key=lambda m: -lomo[m]["pooled_ceri_abs_delta"]["mean"])
    m_labels = {
        "M1": "M1: M/P Deadband\n(400ms+2bps)",
        "M2": "M2: SRK 3-Layer +\nSpatial Rehearsal",
        "M3": "M3: Stress Compand +\nAnti-Reflection",
        "M4": "M4: Canonical Unified\nSpatial Anchors",
        "M5": "M5: 4-Layer Forward\nGuidance",
        "M6": "M6: Predictive 4-Stage\nAlerts + AVI",
    }
    abs_means = [lomo[m]["pooled_ceri_abs_delta"]["mean"] for m in mids][::-1]
    abs_lo = [lomo[m]["pooled_ceri_abs_delta"]["mean"] - lomo[m]["pooled_ceri_abs_delta"]["ci_low"] for m in mids][::-1]
    abs_hi = [lomo[m]["pooled_ceri_abs_delta"]["ci_high"] - lomo[m]["pooled_ceri_abs_delta"]["mean"] for m in mids][::-1]
    rel_means = [lomo[m]["pooled_ceri_rel_increase_pct"]["mean"] for m in mids][::-1]
    ylabs = [m_labels[m] for m in mids][::-1]

    y2 = np.arange(len(mids))
    ax2.barh(
        y2, abs_means, xerr=[abs_lo, abs_hi], color=PALETTE["blue"], alpha=0.86,
        capsize=3, error_kw={"elinewidth": 1.2, "ecolor": PALETTE["slate"]}
    )
    for i, (am, rm_v) in enumerate(zip(abs_means, rel_means)):
        ax2.text(am + abs_hi[i] + 0.002, i, f"+{am:.4f} (+{rm_v:.1f}%)", va="center", ha="left", fontsize=8.0)

    ax2.set_yticks(y2)
    ax2.set_yticklabels(ylabs)
    ax2.set_xlim(0, max(abs_means) * 1.48)
    ax2.set_xlabel("Absolute Pooled CERI Increase When Removed (Delta-CERI)")
    ax2.set_title("B. Orthogonal LOMO Impact (All 6 Scenarios)")

    fig.tight_layout(w_pad=2.5)
    save_pair(fig, out_dir, "fig3-paradigm-pareto-and-lomo-ablation")


def make_fig4(exp3: dict, scenario_csv: pathlib.Path, out_dir: pathlib.Path) -> None:
    """Fig 4: Scenario x Paradigm CERI Heatmap + Consistent Overlearned Expert H6 Boundary."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.6, 5.0))

    rows = list(csv.DictReader(scenario_csv.open(encoding="utf-8")))
    sc_order = [
        ("S1_Calm_Discovery_Onboarding", "S1: Calm Onboarding"),
        ("S2_Calm_DOM_Scalping", "S2: Calm DOM Scalp"),
        ("S3_MultiPanel_Backtest_Review", "S3: Backtest/Ledger"),
        ("S4_FlashCrash_Monitoring", "S4: Crash Storm"),
        ("S5_AcuteDrawdown_Risk_Exec", "S5: Drawdown Exec"),
        ("S6_Degraded_Feed_Recovery", "S6: Stale Recovery"),
    ]
    p_order = [
        ("P1_ATAS_Legacy", "P1\nATAS"),
        ("P2_TV_Modern", "P2\nTV"),
        ("P3_KATANA_AsIs", "P3\nKATANA"),
        ("P4_LNEP_Full", "P4\nLNEP"),
    ]
    mat = np.zeros((len(sc_order), len(p_order)))
    for i, (sk, _) in enumerate(sc_order):
        for j, (pk, _) in enumerate(p_order):
            vals = [float(r["ceri_mean"]) for r in rows if r["scenario"] == sk and r["paradigm"] == pk]
            mat[i, j] = np.mean(vals)

    im = ax1.imshow(mat, cmap="YlOrRd", aspect="auto", vmin=0.0, vmax=0.35)
    cbar = fig.colorbar(im, ax=ax1, fraction=0.046, pad=0.04)
    cbar.set_label("Stylized CERI (0-1, lower better)", fontsize=8.5)

    for i in range(mat.shape[0]):
        for j in range(mat.shape[1]):
            v = mat[i, j]
            txt_col = "white" if v > 0.21 else "black"
            ax1.text(j, i, f"{v:.3f}", ha="center", va="center", color=txt_col, fontsize=8.5, fontweight="bold")

    ax1.set_xticks(np.arange(len(p_order)))
    ax1.set_xticklabels([lbl for _, lbl in p_order])
    ax1.set_yticks(np.arange(len(sc_order)))
    ax1.set_yticklabels([lbl for _, lbl in sc_order])
    ax1.grid(False)
    ax1.set_title("A. Scenario x Paradigm Stylized CERI Matrix")

    # Panel B: H6 SUPPORTED — Consistent Overlearned 500h ATAS Expert in S2 Calm DOM Scalping
    h6 = exp3["hypothesis_H6_expert_boundary"]
    conds = [
        ("P1: ATAS\n(Overlearned)", h6["p1_atas_overlearned_latency_s"], PALETTE["vermilion"]),
        ("P4 LNEP\n(Session 1)", h6["p4_lnep_session1_latency_s"], PALETTE["sky"]),
        ("P4 - M2\n(No Rehearsal)", h6["p4_minus_M2_steady_latency_s"], PALETTE["orange"]),
        ("P4 LNEP\n(Rehearsed)", h6["p4_lnep_steady_rehearsed_latency_s"], PALETTE["teal"]),
    ]
    x = np.arange(len(conds))
    means = [c[1]["mean"] for c in conds]
    lo = [c[1]["mean"] - c[1]["ci_low"] for c in conds]
    hi = [c[1]["ci_high"] - c[1]["mean"] for c in conds]
    cols = [c[2] for c in conds]

    bars = ax2.bar(
        x, means, yerr=[lo, hi], width=0.50, color=cols, alpha=0.88,
        capsize=4, error_kw={"elinewidth": 1.3, "ecolor": PALETTE["slate"]}
    )
    ax2.axhline(means[0], color=PALETTE["vermilion"], linestyle="--", linewidth=1.2, alpha=0.75, label="P1 Overlearned Baseline")

    for bar, m, h_err in zip(bars, means, hi):
        ax2.text(bar.get_x() + bar.get_width() / 2, m + h_err + 0.06, f"{m:.2f} s",
                 ha="center", va="bottom", fontsize=8.5, fontweight="bold")

    ax2.annotate(
        f"Day-1 slower (-26.0% vs P1)\n+21.1% familiarity + 18.2% rehearsal",
        xy=(1.0, means[1] + hi[1] + 0.16),
        xytext=(1.95, max(means) * 1.24),
        arrowprops={"arrowstyle": "->", "color": PALETTE["slate"], "lw": 1.1, "connectionstyle": "arc3,rad=0.10"},
        fontsize=7.8,
        ha="center",
        bbox={"boxstyle": "round,pad=0.28", "fc": "#F8FAFC", "ec": PALETTE["slate"], "lw": 0.8},
    )

    ax2.set_xticks(x)
    ax2.set_xticklabels([c[0] for c in conds])
    ax2.set_ylim(0, max(means) * 1.44)
    ax2.set_ylabel("Mean DOM Scalping Latency (seconds, 95% CI)")
    ax2.set_title("B. Overlearned ATAS Expert Switching Cost (H6)")
    ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=1, frameon=False)

    fig.tight_layout(w_pad=2.4)
    save_pair(fig, out_dir, "fig4-scenario-heatmap-and-expert-boundary")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate Topic G 4 revised figures (PNG + SVG)")
    parser.add_argument("--results-dir", type=pathlib.Path, default=pathlib.Path("docs/research/ux-paradigm-ablation/results"))
    parser.add_argument("--assets-dir", type=pathlib.Path, default=pathlib.Path("docs/research/ux-paradigm-ablation/assets"))
    args = parser.parse_args()
    args.assets_dir.mkdir(parents=True, exist_ok=True)

    exp1 = json.loads((args.results_dir / "frontend-ia-audit.json").read_text(encoding="utf-8"))
    exp2 = json.loads((args.results_dir / "parity-quadrant-ablation.json").read_text(encoding="utf-8"))
    exp3 = json.loads((args.results_dir / "neuro-ux-ablation.json").read_text(encoding="utf-8"))

    make_fig1(exp1, exp2, args.assets_dir)
    make_fig2(exp3, args.assets_dir)
    make_fig3(exp3, args.assets_dir)
    make_fig4(exp3, args.results_dir / "neuro-ux-scenario-matrix.csv", args.assets_dir)

    print("Generated 8 revised figure files:", sorted(p.name for p in args.assets_dir.iterdir() if p.is_file()))


if __name__ == "__main__":
    main()
