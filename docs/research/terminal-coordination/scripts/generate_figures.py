#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Generate publication-grade figures for the KATANAview terminal coordination study.

Produces matching PNG + SVG pairs under `docs/research/terminal-coordination/assets/`:
  1. `causal-topology.{png,svg}` (Graphviz DAG of As-Is 6 mechanisms vs 5 linkage lines)
  2. `ablation-violation-rates.{png,svg}` (Preregistered L=40 + exploratory L=10 Monte Carlo ablations, N=10,000, 95% Wilson CIs)
  3. `fragmentation-consolidation.{png,svg}` (Static glue SLOC by mechanism + joint sensitivity across kernel size & denominator)
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

BASE = Path(__file__).resolve().parents[1]
DATA = BASE / "data"
ASSETS = BASE / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)


def make_causal_topology() -> None:
    dot = r"""
digraph CausalTopology {
  rankdir=LR;
  graph [fontname="DejaVu Sans", fontsize=11, bgcolor="white", pad="0.25", nodesep="0.38", ranksep="0.72", splines=true];
  node [fontname="DejaVu Sans", fontsize=9.5, shape=box, style="rounded,filled", color="#334155", penwidth=1.2, margin="0.12,0.07"];
  edge [fontname="DejaVu Sans", fontsize=8.2, color="#475569", arrowsize=0.75];

  subgraph cluster_sources {
    label="Authoritative & External State Sources";
    style="rounded,dashed"; color="#94a3b8"; fontcolor="#1e293b";
    ws_store [label="Workspace Store\n(prefs.tradeAccount / viewAccount\n& group symbols)", fillcolor="#eff6ff"];
    exec_gw [label="Execution Gateway & Client\n(host.execution RPC/WS\nnon-atomic replace())", fillcolor="#eff6ff"];
    ledger [label="Ledger Store\n(orders, trades, positions\nengine reconcile:<at> & ordinal dedupe)", fillcolor="#eff6ff"];
    engine [label="External Strategy Engine\n(sharedEngine 0.5s WS\nno Intent/rationale)", fillcolor="#fef3c7"];
  }

  subgraph cluster_channels {
    label="6 Ad-Hoc Coordination Channels (As-Is@5767b37d2)";
    style="rounded,dashed"; color="#f59e0b"; fontcolor="#7c2d12";
    m1 [label="M1: link-bus & BroadcastChannel\n(unversioned; drops orderEdit/Draft\ncross-window)", fillcolor="#ffedd5"];
    m2 [label="M2: localStorage 'storage' & prefs\n(split viewAccount vs tradeAccount)", fillcolor="#ffedd5"];
    m3 [label="M3: Module-Global Maps/WeakMaps\n(instance-focus, trade-focus,\nlook-request, focused-trip)", fillcolor="#ffedd5"];
    m4 [label="M4: Per-Panel Account Resolvers\n(pickTradeAccount silent failover\nvs pickClickAccount clickHold)", fillcolor="#fee2e2"];
    m5 [label="M5: Split Order/Drag Projections\n(pill-state snap-back on pending ack)", fillcolor="#fee2e2"];
  }

  subgraph cluster_panels {
    label="User-Facing Panels (L1-L5)";
    style="rounded,dashed"; color="#64748b"; fontcolor="#1e293b";
    p_chart [label="Chart + TradeOverlay\n(L1, L2, L3, L4, L5)", fillcolor="#f1f5f9"];
    p_dom [label="DOM + Tape\n(L1, L2, L5)", fillcolor="#f1f5f9"];
    p_ticket [label="Order Ticket\n(L1, L2, L5)", fillcolor="#f1f5f9"];
    p_tables [label="Positions / Orders / Trades\n(AccountStrip + Mixed-Scope Bodies)", fillcolor="#f1f5f9"];
    p_journal [label="Journal / Run Center\n(Trips, Executions, Strategy)", fillcolor="#f1f5f9"];
  }

  ws_store -> m1 [label="L1/L4 dispatch\n(no epoch)"];
  ws_store -> m2 [label="L5 prefs split"];
  exec_gw -> ledger [label="WS delta / venue-reports\n(I3/I4 fault boundary)", color="#b91c1c"];
  engine -> ledger [label="engine-ledger.ts\n(no Intent; engine realign)", color="#b91c1c", style=dashed];
  engine -> m3 [label="L3 live snapshot\n(InstanceFocus)"];

  m1 -> p_chart [label="symbol / showRange"];
  m1 -> p_dom [label="async Broadcast\n(I2/I3 lag)", color="#b91c1c"];
  m1 -> p_ticket [label="orderDraft/Edit\n(dropped x-win)", color="#b91c1c"];

  m2 -> m4 [label="tradeAccount"];
  m2 -> p_tables [label="viewAccount split\n(I1)", color="#b91c1c"];

  m4 -> p_ticket [label="silent choices[0]\non disconnect (I1/I2)", color="#b91c1c"];
  m4 -> p_dom [label="clickHold"];
  m4 -> p_tables [label="AccountStrip vs\nunfiltered tables (I1)", color="#b91c1c"];

  ledger -> m5 [label="orders/fills"];
  exec_gw -> m5 [label="pending ack\n(I5 snap-back)", color="#b91c1c"];
  m5 -> p_chart [label="OrderLayer"];
  m5 -> p_dom [label="marks"];
  ledger -> p_tables [label="readAll() / scoped"];

  m3 -> p_chart [label="InstanceFocus /\nlook-request"];
  m3 -> p_journal [label="TripFocus\n(I7 no rationale)", color="#b91c1c"];
  p_journal -> m1 [label="symbol + showRange\n(2-step non-atomic)", style=dotted];
}
"""
    dot_path = ASSETS / "causal-topology.dot"
    dot_path.write_text(dot, encoding="utf-8")
    subprocess.check_call(["dot", "-Tsvg", str(dot_path), "-o", str(ASSETS / "causal-topology.svg")])
    subprocess.check_call(["dot", "-Tpng", "-Gdpi=180", str(dot_path), "-o", str(ASSETS / "causal-topology.png")])
    dot_path.unlink()


def make_ablation_chart() -> None:
    ab = json.loads((DATA / "ablation-results.json").read_text(encoding="utf-8"))
    mc = json.loads((DATA / "model-check-results.json").read_text(encoding="utf-8"))
    p40 = ab["preregistered_primary"]["configs"]
    p10 = ab["exploratory_non_saturated_sensitivity"]["configs"]

    order = [
        ("B0_AsIs", "As-Is (B0)\nNo kernel rules"),
        ("Ablation_No_R3", "MUCK \\ R3\nNo modify lease/alert"),
        ("Ablation_No_R6", "MUCK \\ R6\nNo acct/reconnect barrier"),
        ("Ablation_No_R5", "MUCK \\ R5\nNo causal index/replay"),
        ("Ablation_No_R2", "MUCK \\ R2\nNo cmd precondition"),
        ("Ablation_No_R4", "MUCK \\ R4\nNo monotonic/watermarked log"),
        ("Ablation_No_R1", "MUCK \\ R1\nNo monotonic sym epoch"),
        ("B2_MUCK_Full", "Full MUCK (B2)\nAll R1-R6 active"),
    ]
    labels = [lbl for _, lbl in order]
    r40 = [p40[k]["any_rate_pct"] for k, _ in order]
    e40_lo = [p40[k]["any_rate_pct"] - p40[k]["any_ci95_low_pct"] for k, _ in order]
    e40_hi = [p40[k]["any_ci95_high_pct"] - p40[k]["any_rate_pct"] for k, _ in order]

    r10 = [p10[k]["any_rate_pct"] for k, _ in order]
    e10_lo = [p10[k]["any_rate_pct"] - p10[k]["any_ci95_low_pct"] for k, _ in order]
    e10_hi = [p10[k]["any_ci95_high_pct"] - p10[k]["any_rate_pct"] for k, _ in order]

    bfs_tags = [
        ("BFS: 7/7 (I1-I7)" if len(mc["results"][k]["violated_invariants"]) == 7 else ("BFS: " + ",".join(mc["results"][k]["violated_invariants"]) if mc["results"][k]["violated_invariants"] else "BFS: PASS (0/7)"))
        for k, _ in order
    ]

    fig, ax = plt.subplots(figsize=(10.8, 5.9), dpi=180)
    y = np.arange(len(order))
    h = 0.36

    bars40 = ax.barh(y - h / 2, r40, height=h, color="#dc2626", edgecolor="#1e293b", linewidth=0.6, alpha=0.88, label="Preregistered L=40 (high-stress)")
    bars10 = ax.barh(y + h / 2, r10, height=h, color="#2563eb", edgecolor="#1e293b", linewidth=0.6, alpha=0.88, label="Exploratory L=10 (non-saturated)")
    # Highlight Full MUCK in green
    bars40[-1].set_color("#16a34a")
    bars10[-1].set_color("#15803d")

    ax.errorbar(r40, y - h / 2, xerr=[e40_lo, e40_hi], fmt="none", ecolor="#0f172a", elinewidth=1.2, capsize=2.8)
    ax.errorbar(r10, y + h / 2, xerr=[e10_lo, e10_hi], fmt="none", ecolor="#0f172a", elinewidth=1.2, capsize=2.8)

    ax.set_yticks(y)
    ax.set_yticklabels(labels, fontsize=9.0)
    ax.invert_yaxis()
    ax.set_xlabel("Simulated Trace Invariant Violation Rate (%, N = 10,000, 95% Wilson CI)", fontsize=9.8)
    ax.set_title("Leave-One-Out Rule Ablation (Decoupled Model)", fontsize=12, fontweight="bold", pad=10)
    ax.set_xlim(0, 160)
    ax.axvline(0.05, color="#64748b", linestyle="--", linewidth=0.9, label="H4 lower-bound threshold (0.05%)")
    ax.grid(axis="x", linestyle=":", alpha=0.55)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)

    for idx in range(len(order)):
        x_text = max(r40[idx] + e40_hi[idx], r10[idx] + e10_hi[idx]) + 2.0
        x_text = max(x_text, 2.5)
        ax.text(
            x_text,
            y[idx],
            f"L40: {r40[idx]:.2f}% | L10: {r10[idx]:.2f}% | {bfs_tags[idx]}",
            va="center",
            ha="left",
            fontsize=8.1,
            color="#0f172a",
        )

    ax.legend(loc="lower right", frameon=True, fontsize=8.3, bbox_to_anchor=(0.99, 0.02))
    fig.tight_layout()
    fig.savefig(ASSETS / "ablation-violation-rates.png", dpi=180)
    fig.savefig(ASSETS / "ablation-violation-rates.svg")
    plt.close(fig)


def make_fragmentation_chart() -> None:
    census = json.loads((DATA / "census-results.json").read_text(encoding="utf-8"))
    mech_map = [
        ("M1_link_bus_broadcast", "M1: Link Bus &\nBroadcastChannel\n(5 files)"),
        ("M3_module_global_focus", "M3: Module-Global\nFocus Maps\n(5 files)"),
        ("M4_per_panel_account_adapter", "M4: Per-Panel Acct\nResolvers\n(6 files)"),
        ("M5_split_order_projection", "M5: Split Order/Drag\nProjections\n(4 files)"),
    ]
    labels = [lbl for _, lbl in mech_map]
    current_sloc = [census["by_mechanism"][k]["sloc"] for k, _ in mech_map]
    removable = [census["by_mechanism"][k]["modeled_removable_sloc"] for k, _ in mech_map]
    retained = [c - r for c, r in zip(current_sloc, removable)]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11.4, 4.9), dpi=180, gridspec_kw={"width_ratios": [1.22, 1.08]})

    x = np.arange(len(mech_map))
    w = 0.56
    ax1.bar(x, retained, width=w, label="Retained UI / domain SLOC", color="#64748b", edgecolor="#1e293b", linewidth=0.6)
    ax1.bar(x, removable, width=w, bottom=retained, label="Modeled removable glue SLOC", color="#f97316", edgecolor="#1e293b", linewidth=0.6)
    for i, (tot, rem) in enumerate(zip(current_sloc, removable)):
        ax1.text(i, tot + 25, f"{tot} SLOC\n(-{rem:.0f})", ha="center", va="bottom", fontsize=8.3)
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels, fontsize=8.2)
    ax1.set_ylabel("Source Lines of Code (SLOC)", fontsize=9.5)
    ax1.set_title("Frontend Glue SLOC by Mechanism", fontsize=11, fontweight="bold")
    ax1.set_ylim(0, max(current_sloc) * 1.26)
    ax1.grid(axis="y", linestyle=":", alpha=0.55)
    ax1.spines["top"].set_visible(False)
    ax1.spines["right"].set_visible(False)
    ax1.legend(loc="upper left", fontsize=8.2, frameon=True)

    # Right panel: Joint net reduction % across kernel sizes (420, 600, 800 SLOC) for BOTH denominators
    js_g = census["joint_sensitivity_matrix"]["frontend_glue_20_files"]
    js_a = census["joint_sensitivity_matrix"]["all_audited_30_files"]
    ks = [420, 600, 800]

    def get_vals(rows, k_sloc):
        lo = next(r["net_reduction_pct"] for r in rows if r["new_kernel_sloc"] == k_sloc and r["glue_fraction_shift_pp"] == -15)
        mid = next(r["net_reduction_pct"] for r in rows if r["new_kernel_sloc"] == k_sloc and r["glue_fraction_shift_pp"] == 0)
        hi = next(r["net_reduction_pct"] for r in rows if r["new_kernel_sloc"] == k_sloc and r["glue_fraction_shift_pp"] == 15)
        return lo, mid, hi

    xk = np.arange(len(ks))
    bw = 0.34
    g_lo, g_mid, g_hi = zip(*(get_vals(js_g, k) for k in ks))
    a_lo, a_mid, a_hi = zip(*(get_vals(js_a, k) for k in ks))

    ax2.bar(xk - bw / 2, g_mid, width=bw, color="#16a34a", edgecolor="#1e293b", linewidth=0.6, label="20 Frontend Glue (2,279 SLOC)")
    ax2.errorbar(xk - bw / 2, g_mid, yerr=[[m - l for m, l in zip(g_mid, g_lo)], [h - m for m, h in zip(g_mid, g_hi)]], fmt="none", ecolor="#0f172a", elinewidth=1.3, capsize=4)

    ax2.bar(xk + bw / 2, a_mid, width=bw, color="#0284c7", edgecolor="#1e293b", linewidth=0.6, label="All 30 Audited (10,475 SLOC)")
    ax2.errorbar(xk + bw / 2, a_mid, yerr=[[m - l for m, l in zip(a_mid, a_lo)], [h - m for m, h in zip(a_mid, a_hi)]], fmt="none", ecolor="#0f172a", elinewidth=1.3, capsize=4)

    for i in range(len(ks)):
        ax2.text(xk[i] - bw / 2, g_hi[i] + 1.6, f"{g_mid[i]:.2f}%", ha="center", va="bottom", fontsize=8.1, color="#14532d", fontweight="bold")
        ay = a_hi[i] + 3.4 if 26.5 <= a_hi[i] <= 30.8 else a_hi[i] + 1.6
        ax2.text(xk[i] + bw / 2, ay, f"{a_mid[i]:.2f}%", ha="center", va="bottom", fontsize=8.1, color="#0c4a6e", fontweight="bold")

    ax2.axhline(30.0, color="#dc2626", linestyle="--", linewidth=1.1, label="H5 threshold (30% net)")
    ax2.set_xticks(xk)
    ax2.set_xticklabels([f"New Kernel\n{k} SLOC" for k in ks], fontsize=8.5)
    ax2.set_ylabel("Modeled Net SLOC Reduction (%, ±15 pp)", fontsize=9.3)
    ax2.set_title("Joint Sensitivity: Denominator & Kernel Size", fontsize=11, fontweight="bold")
    ax2.set_ylim(0, 62)
    ax2.grid(axis="y", linestyle=":", alpha=0.55)
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_visible(False)
    ax2.legend(loc="upper right", fontsize=7.8, frameon=True)

    fig.tight_layout()
    fig.savefig(ASSETS / "fragmentation-consolidation.png", dpi=180)
    fig.savefig(ASSETS / "fragmentation-consolidation.svg")
    plt.close(fig)


if __name__ == "__main__":
    make_causal_topology()
    make_ablation_chart()
    make_fragmentation_chart()
    print("Generated all 3 figure pairs cleanly:", sorted(p.name for p in ASSETS.iterdir()))
