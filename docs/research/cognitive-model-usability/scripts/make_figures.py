# SPDX-License-Identifier: AGPL-3.0-only
"""Generate publication-grade PNG + SVG figures for the KATANAview cognitive modeling study.

Reviewer #2 m5 revision: eliminates all hardcoded constants and layout IDs by reading
every baseline metric, competitor latency, ADHD summary, ablation classification, and
representative layout dynamically from data/*.csv and data/*.json.
"""

from __future__ import annotations

import json

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as patches
import numpy as np
import pandas as pd

from cognitive_model import DATA_DIR, STUDY_DIR
from optimize_layout import build_topology_rects

FIG_DIR = STUDY_DIR / "figures"
FIG_DIR.mkdir(parents=True, exist_ok=True)

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 9.5,
    "axes.titlesize": 11,
    "axes.titleweight": "bold",
    "axes.labelsize": 9.5,
    "xtick.labelsize": 8.5,
    "ytick.labelsize": 8.5,
    "legend.fontsize": 8.5,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "axes.grid": True,
    "grid.alpha": 0.25,
    "grid.linestyle": "--",
    "figure.facecolor": "white",
    "axes.facecolor": "white",
})

TASK_SHORT_EN = {
    "T01": "T01 Switch Symbol",
    "T02": "T02 Drag Chart SL",
    "T03": "T03 Flatten All",
    "T04": "T04 Audit Fill Origin",
    "T05": "T05 Inspect Stopped Algo",
    "T06": "T06 Switch Account",
    "T07": "T07 Switch Timeframe",
    "T08": "T08 Quick Market Order",
    "T09": "T09 DOM Limit Order",
    "T10": "T10 Ticket Limit+SL/TP",
    "T11": "T11 Cancel All Symbol",
    "T12": "T12 Reverse Position",
    "T13": "T13 Move SL Breakeven",
    "T14": "T14 Add Price Alert",
    "T15": "T15 Alert Jump to Chart",
    "T16": "T16 Toggle Trade Lock",
    "T17": "T17 Trigger Global E-Stop",
    "T18": "T18 Add Core Panel",
    "T19": "T19 Link Panel Group",
    "T20": "T20 Review Daily PnL/Risk",
}

ABL_SHORT_EN = {
    "A01": "A01 Replace symbolDetails w/ positions",
    "A02": "A02 Unstack [dom, accounts] tab",
    "A03": "A03 Separate 115 CN shortcuts from +",
    "A04": "A04 RunCenter badge + EngineStop toast",
    "A05": "A05 Always-visible GlobalEstop (2s hold)",
    "A06": "A06 Remove topbar TradeLockToggle",
    "A07": "A07 Remove 2s E-Stop hold gate",
    "A08": "A08 Remove live order confirm dialog",
    "A09": "A09 Remove topbar DockBook button",
    "A10": "A10 Remove topbar WorkspaceQuickMenu",
    "A11": "A11 Resolve R hotkey cross-scope clash",
    "A12": "A12 Remove chart static account label",
}

PALETTE = {
    "kv": "#4F46E5",       # indigo
    "atas": "#059669",     # emerald
    "tv": "#D97706",       # amber
    "om": "#0284C7",       # sky
    "red": "#DC2626",      # crimson
    "crimson": "#9F1239",  # dark rose for harmful_removal
    "slate": "#475569",    # slate
    "muted": "#94A3B8",    # gray
    "purple": "#7C3AED",
}


def parse_slot_assignment(s: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for pair in s.split(";"):
        if "=" in pair:
            k, v = pair.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def save_fig(fig: plt.Figure, stem: str) -> None:
    fig.savefig(FIG_DIR / f"{stem}.png", dpi=300, bbox_inches="tight")
    fig.savefig(FIG_DIR / f"{stem}.svg", bbox_inches="tight")
    plt.close(fig)


def make_fig1() -> None:
    df_t = pd.read_csv(DATA_DIR / "task-predictions.csv")
    df_c = pd.read_csv(DATA_DIR / "competitor-comparison.csv")
    df = df_t.merge(
        df_c[["task_id", "atas_x_verified", "atas_x_time_s", "tradingview_verified", "tradingview_time_s", "openmarket_verified", "openmarket_time_s"]],
        on="task_id",
    )
    df = df.sort_values("kv_time_s", ascending=True).reset_index(drop=True)
    y = np.arange(len(df))
    labels = [TASK_SHORT_EN[t] for t in df["task_id"]]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 7.6), sharey=True, gridspec_kw={"width_ratios": [1.15, 1.0]})

    b1 = df["t_klm_base"].values
    b2 = df["t_fitts"].values
    b3 = df["t_menu"].values
    b4 = df["t_drag"].values
    ax1.barh(y, b1, height=0.68, color="#4F46E5", label="KLM Base (K/H/M/Hold)")
    ax1.barh(y, b2, left=b1, height=0.68, color="#0EA5E9", label="Fitts 2D Pointing")
    ax1.barh(y, b3, left=b1 + b2, height=0.68, color="#F59E0B", label="Visual Search / Hick-Hyman")
    ax1.barh(y, b4, left=b1 + b2 + b3, height=0.68, color="#10B981", label="Chart Price Drag")
    for yi, tot in zip(y, df["kv_time_s"].values):
        ax1.text(tot + 0.25, yi, f"{tot:.1f}s", va="center", ha="left", fontsize=8, color="#1E293B")
    ax1.set_yticks(y)
    ax1.set_yticklabels(labels)
    ax1.set_xlabel("Predicted Execution Time (s)")
    ax1.set_title("A. KATANAview Default Latency Decomposition")
    ax1.set_xlim(0, df["kv_time_s"].max() * 1.16)
    ax1.legend(loc="lower right", frameon=True, framealpha=0.92)

    ax2.scatter(df["kv_time_s"], y, s=56, color=PALETTE["kv"], marker="o", zorder=4, label="KATANAview Default (20/20)")

    for col_v, col_t, color, marker, name_base in [
        ("atas_x_verified", "atas_x_time_s", PALETTE["atas"], "D", "ATAS X Verified"),
        ("tradingview_verified", "tradingview_time_s", PALETTE["tv"], "^", "TradingView Verified"),
        ("openmarket_verified", "openmarket_time_s", PALETTE["om"], "s", "OpenMarket Verified"),
    ]:
        mask = df[col_v] == True
        cnt = int(mask.sum())
        vals = pd.to_numeric(df.loc[mask, col_t], errors="coerce")
        ys = y[mask.values]
        ax2.scatter(vals, ys, s=46, color=color, marker=marker, zorder=3, alpha=0.9, label=f"{name_base} ({cnt}/20)")
        if col_t == "atas_x_time_s":
            for yi, kv_v, at_v in zip(ys, df.loc[mask, "kv_time_s"].values, vals.values):
                if kv_v >= 1.25 * at_v:
                    ax2.plot([at_v, kv_v], [yi, yi], color="#EF4444", lw=2.0, alpha=0.55, zorder=2)

    ax2.set_xlabel("Predicted Execution Time (s)")
    ax2.set_title("B. Official-Doc-Verified Competitor Comparison")
    ax2.set_xlim(0, df["kv_time_s"].max() * 1.16)
    ax2.legend(loc="lower right", frameon=True, framealpha=0.92)

    fig.tight_layout(w_pad=1.6)
    save_fig(fig, "fig1-task-latency-competitors")


def make_fig2() -> None:
    df_a = pd.read_csv(DATA_DIR / "adhd-sensitivity.csv")
    h1 = json.loads((DATA_DIR / "hypothesis-tests-part1.json").read_text(encoding="utf-8"))
    rob = json.loads((DATA_DIR / "layout-robustness.json").read_text(encoding="utf-8"))

    df_a["abs_p95_delta_s"] = df_a["adhd_high_p95_s"] - df_a["neurotypical_p95_s"]
    df_a["err_delta_pp"] = 100.0 * (df_a["adhd_high_exec_err"] - df_a["neurotypical_exec_err"])
    df_s = df_a.sort_values("abs_p95_delta_s", ascending=True).reset_index(drop=True)
    y = np.arange(len(df_s))

    comp_mask = df_a["complexity_group"] == "complex_nested"
    dir_mask = df_a["complexity_group"] == "direct_focused"
    comp_mean_dt = float(df_a.loc[comp_mask, "abs_p95_delta_s"].mean())
    comp_mean_de = float(df_a.loc[comp_mask, "err_delta_pp"].mean())
    dir_mean_dt = float(df_a.loc[dir_mask, "abs_p95_delta_s"].mean())
    dir_mean_de = float(df_a.loc[dir_mask, "err_delta_pp"].mean())

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.2, 6.4), gridspec_kw={"width_ratios": [1.3, 1.0]})

    colors = [PALETTE["red"] if g == "complex_nested" else PALETTE["om"] for g in df_s["complexity_group"]]
    ax1.barh(y, df_s["abs_p95_delta_s"], height=0.68, color=colors, alpha=0.88)
    for yi, dv, de in zip(y, df_s["abs_p95_delta_s"].values, df_s["err_delta_pp"].values):
        txt = f"+{dv:.1f}s" + (f" (+{de:.1f}pp err)" if de >= 0.5 else "")
        ax1.text(dv + 0.14, yi, txt, va="center", ha="left", fontsize=7.6, color="#1E293B")

    ax1.set_yticks(y)
    ax1.set_yticklabels([TASK_SHORT_EN[t] for t in df_s["task_id"]])
    ax1.set_xlabel("Adult ADHD-High Absolute P95 Latency Penalty (s)")
    ax1.set_title("A. Tail Latency & Error Escalation by Complexity")
    ax1.set_xlim(0, df_s["abs_p95_delta_s"].max() * 1.48)
    h_comp = patches.Patch(
        color=PALETTE["red"], alpha=0.88,
        label=f"Complex / Nested (mean +{comp_mean_dt:.2f} s, +{comp_mean_de:.2f} pp err)",
    )
    h_dir = patches.Patch(
        color=PALETTE["om"], alpha=0.88,
        label=f"Direct / Focused (mean +{dir_mean_dt:.2f} s, +{dir_mean_de:.2f} pp err)",
    )
    ax1.legend(handles=[h_comp, h_dir], loc="lower right", frameon=True, framealpha=0.92)

    t05_row = df_a[df_a["task_id"] == "T05"].iloc[0]
    bal = rob["selected_joint_candidates"]["atas_integrated_balanced"]
    bal_id = bal["layout_id"]
    atas_delay = float(h1["H2_supervisory_blind_spot"]["atas_t05_delay_s"])

    cats = [
        "Default\nNeurotypical",
        "Default\nADHD-Mod",
        "Default\nADHD-High",
        "ATAS X\nNeurotypical",
        f"{bal_id} Opt\nNeurotypical",
        f"{bal_id} Opt\nADHD-High",
    ]
    delays = [
        float(t05_row["neurotypical_seev_delay_s"]),
        float(t05_row["adhd_moderate_seev_delay_s"]),
        float(t05_row["adhd_high_seev_delay_s"]),
        atas_delay,
        float(bal["J3_seev_delay_s"]),
        float(bal["adhd_high_J3_seev_delay_s"]),
    ]
    misses = [
        float(t05_row["neurotypical_seev_miss60"]) * 100.0,
        float(t05_row["adhd_moderate_seev_miss60"]) * 100.0,
        float(t05_row["adhd_high_seev_miss60"]) * 100.0,
        np.nan,
        float(bal["t05_miss_60s"]) * 100.0,
        float(bal["adhd_high_t05_miss_60s"]) * 100.0,
    ]
    x = np.arange(len(cats))
    bar_cols = ["#64748B", "#F59E0B", "#DC2626", "#059669", "#4F46E5", "#7C3AED"]
    ax2.bar(x, delays, width=0.58, color=bar_cols, alpha=0.9)
    ax2.set_yscale("log")
    ax2.set_ylim(2.0, max(delays) * 2.4)
    ax2.axhline(60.0, color="#DC2626", ls=":", lw=1.2, label="60 s Supervisory Window")
    for xi, d, m in zip(x, delays, misses):
        lbl = f"{d:.1f}s" + (f"\n({m:.1f}% miss)" if not np.isnan(m) else "")
        ax2.text(xi, d * 1.12, lbl, ha="center", va="bottom", fontsize=7.8, fontweight="bold", color="#1E293B")
    ax2.set_xticks(x)
    ax2.set_xticklabels(cats, fontsize=8)
    ax2.set_ylabel("Expected SEEV Detection Delay (s, log scale)")
    ax2.set_title("B. Strategy-Stop Blind Spot (T05) & Mitigation")
    ax2.legend(loc="upper right", frameon=True, framealpha=0.92)

    fig.tight_layout(w_pad=1.8)
    save_fig(fig, "fig2-adhd-sensitivity")


def make_fig3() -> None:
    df = pd.read_csv(DATA_DIR / "ablation-results.csv")
    df_orig = df.copy()
    df = df.iloc[::-1].reset_index(drop=True)
    y = np.arange(len(df))
    labels = [ABL_SHORT_EN[a] for a in df["ablation_id"]]

    cls_colors = {
        "pure_burden": PALETTE["atas"],
        "risk_reduction_pure_burden": PALETTE["atas"],
        "necessary_safety_gate": PALETTE["red"],
        "harmful_removal": PALETTE["crimson"],
        "tradeoff_mixed": PALETTE["tv"],
        "null_or_negligible": PALETTE["muted"],
    }
    cols = [cls_colors.get(c, PALETTE["slate"]) for c in df["classification"]]

    fig, (ax1, ax2, ax3) = plt.subplots(1, 3, figsize=(14.4, 6.3), sharey=True, gridspec_kw={"width_ratios": [1.1, 1.25, 0.95]})

    # Panel A: Weighted Execution Time Change (%) with 95% Parametric MC Sensitivity Interval
    dt_pct = df["delta_time_pct"].values
    dt_lo = df["delta_time_pct_ci_lo"].values
    dt_hi = df["delta_time_pct_ci_hi"].values
    ax1.axvline(0, color="#334155", lw=1.0)
    for yi, v, lo, hi, c in zip(y, dt_pct, dt_lo, dt_hi, cols):
        ax1.errorbar(v, yi, xerr=[[max(0, v - lo)], [max(0, hi - v)]], fmt="o", color=c, ecolor=c, capsize=3, ms=6)
    ax1.set_yticks(y)
    ax1.set_yticklabels(labels)
    ax1.set_xlabel("Weighted Time Change (% vs Default)")
    ax1.set_title("A. Execution Time Impact (95% MC Interval)")
    ax1.set_xlim(min(-21.0, float(dt_lo.min()) - 2.0), max(5.0, float(dt_hi.max()) + 2.0))

    # Panel B: Weighted Error Cost Change (%) with 95% MC Sensitivity Interval
    de_pct = df["delta_err_cost_pct"].values
    de_lo = df["delta_err_cost_pct_ci_lo"].values
    de_hi = df["delta_err_cost_pct_ci_hi"].values
    ax2.axvline(0, color="#334155", lw=1.0)
    ax2.axvline(20.0, color="#DC2626", ls="--", lw=1.0, alpha=0.65)
    for yi, v, lo, hi, c, aid in zip(y, de_pct, de_lo, de_hi, cols, df["ablation_id"]):
        if v > 40:
            ax2.annotate(
                f"{aid}: +{v:.1f}% [+{lo:.0f}%, +{hi:.0f}%]",
                xy=(35.0, yi), xytext=(2.5, yi),
                va="center", ha="left", fontsize=7.9, fontweight="bold", color=PALETTE["red"],
                bbox=dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.92),
                arrowprops=dict(arrowstyle="->", color=PALETTE["red"], lw=1.8),
            )
        else:
            ax2.errorbar(v, yi, xerr=[[max(0, v - lo)], [max(0, hi - v)]], fmt="o", color=c, ecolor=c, capsize=3, ms=6)
    ax2.set_xlabel("Weighted Error Cost Change (% vs Default)")
    ax2.set_title("B. Error Risk Impact (95% MC; +20% Gate Line)")
    ax2.set_xlim(min(-18.0, float(de_lo.min()) - 2.0), 36.0)

    # Panel C: T05 SEEV Detection Delay Change (%)
    dl_pct = df["delta_seev_delay_pct"].values
    ax3.axvline(0, color="#334155", lw=1.0)
    ax3.barh(y, dl_pct, height=0.58, color=cols, alpha=0.88)
    for yi, v in zip(y, dl_pct):
        if abs(v) >= 1.0:
            ha = "right" if v < 0 else "left"
            off = -2.5 if v < 0 else 2.5
            ax3.text(v + off, yi, f"{v:+.1f}%", va="center", ha=ha, fontsize=8, fontweight="bold", color="#1E293B")
    ax3.set_xlabel("T05 SEEV Delay Change (% vs Default)")
    ax3.set_title("C. Strategy-Stop Detection Delay")
    ax3.set_xlim(min(-118.0, float(dl_pct.min()) - 20.0), max(26.0, float(dl_pct.max()) + 16.0))

    # Dynamically construct legend from observed classes
    cls_labels = [
        ("pure_burden", "Pure Burden", PALETTE["atas"]),
        ("necessary_safety_gate", "Necessary Safety Gate", PALETTE["red"]),
        ("harmful_removal", "Harmful Removal", PALETTE["crimson"]),
        ("tradeoff_mixed", "Mixed Trade-Off", PALETTE["tv"]),
        ("null_or_negligible", "Null / Negligible (<2%)", PALETTE["muted"]),
    ]
    handles = []
    for ck, lbl, col in cls_labels:
        ids = df_orig.loc[df_orig["classification"] == ck, "ablation_id"].tolist()
        if ids:
            handles.append(patches.Patch(color=col, label=f"{lbl} ({', '.join(ids)})"))
    fig.legend(handles=handles, loc="lower center", ncol=min(len(handles), 5), bbox_to_anchor=(0.5, -0.06), frameon=True, fontsize=8.0)
    fig.tight_layout(w_pad=1.2)
    save_fig(fig, "fig3-ui-ablation-forest")


def draw_layout_wireframe(ax: plt.Axes, topo_id: str, slot_map: dict[str, str], tabbed_hidden: str, title: str, subtitle: str) -> None:
    rects = build_topology_rects(topo_id, 1920.0, 1080.0)
    panel_colors = {
        "chart": "#DBEAFE",
        "positions": "#DCFCE7",
        "dom": "#FEF3C7",
        "orderTicket": "#FCE7F3",
        "runCenter": "#EDE9FE",
        "alerts": "#FFEDD5",
        "watchlist": "#F1F5F9",
        "symbolDetails": "#E2E8F0",
        "accounts": "#CCFBF1",
        "journal": "#E0E7FF",
        "orders": "#FEF9C3",
    }
    ax.set_xlim(0, 1920)
    ax.set_ylim(1080, 0)
    ax.add_patch(patches.Rectangle((0, 0), 1920, 36, facecolor="#1E293B", edgecolor="#0F172A", lw=0.8))
    ax.text(960, 18, "TopBar (36px)", color="white", ha="center", va="center", fontsize=6.5)
    for slot, panel in slot_map.items():
        r = rects[slot]
        fc = panel_colors.get(panel, "#F8FAFC")
        ax.add_patch(patches.Rectangle((r["x"], r["y"]), r["w"], r["h"], facecolor=fc, edgecolor="#334155", lw=1.1))
        disp = {
            "orderTicket": "order\nTicket",
            "runCenter": "run\nCenter",
            "symbolDetails": "symbol\nDetails",
            "watchlist": "watch\nlist",
        }.get(panel, panel)
        if tabbed_hidden and panel == "dom":
            disp = f"dom\n(tab:\n{tabbed_hidden})"
        ax.text(r["cx"], r["cy"], disp, ha="center", va="center", fontsize=6.7, fontweight="bold", color="#0F172A")
    ax.set_xticks([])
    ax.set_yticks([])
    for sp in ax.spines.values():
        sp.set_visible(False)
    ax.set_title(title, fontsize=8.8, fontweight="bold", pad=4)
    ax.set_xlabel(subtitle, fontsize=7.4, color="#334155", labelpad=3)


def make_fig4() -> None:
    df_cand = pd.read_csv(DATA_DIR / "layout-candidates.csv")
    df_par = pd.read_csv(DATA_DIR / "pareto-frontier.csv")
    rob = json.loads((DATA_DIR / "layout-robustness.json").read_text(encoding="utf-8"))

    base = rob["baseline_defaultLayout"]
    bal = rob["selected_joint_candidates"]["atas_integrated_balanced"]
    comp5 = rob["selected_joint_candidates"]["compact_balanced_5p"]
    min_j3 = rob["selected_joint_candidates"]["supervision_min_j3"]

    fig = plt.figure(figsize=(14.2, 8.8))
    gs = fig.add_gridspec(2, 4, height_ratios=[1.28, 0.92], hspace=0.40, wspace=0.28)

    # Top-left: Objective Space (J1 vs J2, colored by log10 SEEV delay)
    ax_p = fig.add_subplot(gs[0, :2])
    sc = ax_p.scatter(
        df_cand["J1_time_s"], df_cand["J2_err_cost"],
        c=np.log10(df_cand["J3_seev_delay_s"]), cmap="viridis_r",
        s=26, alpha=0.55, edgecolors="none", rasterized=True, label="Feasible Layouts",
    )
    cbar = fig.colorbar(sc, ax=ax_p, pad=0.02)
    cbar.set_label("log10 SEEV Delay (s)")

    fj = df_par[df_par["role"].str.startswith("joint:")].sort_values("J1_time_s")
    ax_p.plot(fj["J1_time_s"], fj["J2_err_cost"], color=PALETTE["red"], lw=2.0, marker="o", ms=5.5, zorder=5, label="Joint Pareto Frontier")

    ax_p.scatter([base["J1_time_s"]], [base["J2_err_cost"]], s=140, marker="X", color="#111827", zorder=7, label="Current defaultLayout()")

    x_min, x_max = float(df_cand["J1_time_s"].min()), float(df_cand["J1_time_s"].max())
    y_min, y_max = float(df_cand["J2_err_cost"].min()), float(df_cand["J2_err_cost"].max())
    x_span, y_span = x_max - x_min, y_max - y_min

    ax_p.annotate(
        f"Current Default\n({base['J1_time_s']:.2f}s, {base['J2_err_cost']:.3f}, L={base['J3_seev_delay_s']:.1f}s)",
        xy=(base["J1_time_s"], base["J2_err_cost"]),
        xytext=(base["J1_time_s"] - 0.36 * x_span, base["J2_err_cost"] + 0.08 * y_span),
        fontsize=7.6, fontweight="bold", color="#111827",
        bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="#CBD5E1", alpha=0.95),
        arrowprops=dict(arrowstyle="->", color="#111827", lw=1.2),
    )

    ax_p.annotate(
        f"{bal['layout_id']} Balanced\n({bal['J1_time_s']:.2f}s, {bal['J2_err_cost']:.3f}, L={bal['J3_seev_delay_s']:.1f}s)",
        xy=(bal["J1_time_s"], bal["J2_err_cost"]),
        xytext=(bal["J1_time_s"] + 0.14 * x_span, bal["J2_err_cost"] - 0.04 * y_span),
        fontsize=7.6, fontweight="bold", color=PALETTE["red"],
        bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="#FECACA", alpha=0.95),
        arrowprops=dict(arrowstyle="->", color=PALETTE["red"], lw=1.2),
    )

    if min_j3["layout_id"] != bal["layout_id"]:
        ax_p.annotate(
            f"{min_j3['layout_id']} Min-J3 ({min_j3['n_panes']}p)\n({min_j3['J1_time_s']:.2f}s, L={min_j3['J3_seev_delay_s']:.1f}s)",
            xy=(min_j3["J1_time_s"], min_j3["J2_err_cost"]),
            xytext=(min_j3["J1_time_s"] + 0.05 * x_span, y_min + 0.06 * y_span),
            ha="center",
            fontsize=7.4, fontweight="bold", color=PALETTE["purple"],
            bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="#DDD6FE", alpha=0.95),
            arrowprops=dict(arrowstyle="->", color=PALETTE["purple"], lw=1.1),
        )

    ax_p.set_xlabel("J1: Frequency-Weighted Mean Task Time (s)")
    ax_p.set_ylabel("J2: Frequency-Weighted Error Cost")
    ax_p.set_xlim(x_min - 0.06 * x_span, x_max + 0.08 * x_span)
    ax_p.set_ylim(y_min - 0.10 * y_span, y_max + 0.14 * y_span)
    ax_p.set_title("A. Multi-Objective Pareto Frontier (1920x1080)")
    ax_p.legend(loc="upper left", frameon=True, framealpha=0.92, fontsize=8)

    # Top-right: Robustness Summary Bars (Linear vs Euclidean scalarization across 1,000 perturbations)
    ax_r = fig.add_subplot(gs[0, 2:])
    r_all = rob["robustness_full_unique_feasible"]
    r_euc = r_all["euclidean_utopia_scalarization"]
    r_fr = rob["robustness_joint_pareto_only"]
    r_pu = rob["robustness_pure_layout_unique_feasible"]

    metrics = [
        "Feasible\nLinear (1000)",
        "Feasible\nEuclid (1000)",
        "Feasible\nDirich (500)",
        "Pareto-Only\nLinear (1000)",
        "Pure Layout\nLinear (1000)",
    ]
    rhos = [
        r_all["overall_mean_spearman_rho"],
        r_euc["overall_mean_spearman_rho"],
        r_all["dirichlet_mean_spearman_rho"],
        r_fr["overall_mean_spearman_rho"],
        r_pu["overall_mean_spearman_rho"],
    ]
    surv = [
        r_all["overall_top3_survival"],
        r_euc["overall_top3_survival"],
        r_all["dirichlet_top3_survival"],
        r_fr["overall_top3_survival"],
        r_pu["overall_top3_survival"],
    ]
    xr = np.arange(len(metrics))
    w = 0.36
    ax_r.bar(xr - w / 2, rhos, width=w, color=PALETTE["kv"], alpha=0.9, label="Mean Spearman rho")
    ax_r.bar(xr + w / 2, surv, width=w, color=PALETTE["atas"], alpha=0.9, label="Balanced Top-3 Survival")
    ax_r.axhline(0.85, color=PALETTE["kv"], ls="--", lw=1.0, alpha=0.7, label="H6 rho >= 0.85")
    ax_r.axhline(0.80, color=PALETTE["atas"], ls=":", lw=1.2, alpha=0.8, label="H6 Top-3 >= 80%")
    for xi, rv, sv in zip(xr, rhos, surv):
        ax_r.text(xi - w / 2, rv + 0.015, f"{rv:.3f}", ha="center", va="bottom", fontsize=7.4, fontweight="bold")
        ax_r.text(xi + w / 2, sv + 0.015, f"{sv*100:.0f}%", ha="center", va="bottom", fontsize=7.4, fontweight="bold")
    ax_r.set_xticks(xr)
    ax_r.set_xticklabels(metrics, fontsize=7.8)
    ax_r.set_ylim(0.50, 1.28)
    ax_r.set_ylabel("Rank Correlation / Survival Rate")
    ax_r.set_title("B. Weight & Frequency Perturbation Robustness (H6)")
    ax_r.legend(loc="upper center", ncol=2, frameon=True, framealpha=0.95, fontsize=7.5)

    # Bottom row: Dynamic Wireframes of Baseline vs 3 Representative Candidates
    wf_specs = [
        (base, "Current defaultLayout()"),
        (bal, f"Cand A: {bal['layout_id']} ({bal['n_panes']}p Balanced)"),
        (comp5, f"Cand B: {comp5['layout_id']} ({comp5['n_panes']}p Compact)"),
        (min_j3, f"Cand C: {min_j3['layout_id']} ({min_j3['n_panes']}p Min-J3)"),
    ]
    for idx, (cand_obj, ttl) in enumerate(wf_specs):
        ax_w = fig.add_subplot(gs[1, idx])
        smap = parse_slot_assignment(cand_obj["slot_assignment"])
        if idx == 0:
            sub = f"{cand_obj['J1_time_s']:.2f}s | err {cand_obj['J2_err_cost']:.3f} | L={cand_obj['J3_seev_delay_s']:.1f}s"
        else:
            sub = f"{cand_obj['J1_time_s']:.2f}s ({cand_obj['delta_J1_pct_vs_base']:+.0f}%) | err {cand_obj['delta_J2_pct_vs_base']:+.0f}% | L={cand_obj['J3_seev_delay_s']:.1f}s"
        draw_layout_wireframe(ax_w, cand_obj["topo_id"], smap, str(cand_obj.get("tabbed_hidden", "")), ttl, sub)

    save_fig(fig, "fig4-pareto-layout-optimization")


def main() -> None:
    make_fig1()
    make_fig2()
    make_fig3()
    make_fig4()
    print("Generated 4 PNG+SVG figure pairs in", FIG_DIR)


if __name__ == "__main__":
    main()
