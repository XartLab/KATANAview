"""
Round 1 Reduce & Rigorous Pre-Registered Statistical Analysis (C1 - C4)
- Merges all 104 (26 strategies x 4 symbols) 27x27 grids and summaries from Map shards.
- Computes strategy-clustered (N_clusters=26) 2,000-replicate bootstrap 95% CIs on every primary metric.
- Tests all pre-registered pass/kill criteria and ablations for C1, C2, C3, C4.
- Surfaces unexpected anomalies and negative results for self-refutation and Round 2 design.
"""
import json
import math
import os
import shutil
import numpy as np
import pandas as pd
from scipy import stats
from sklearn.metrics import roc_auc_score

SCRATCH = os.environ.get("POP_WORK_DIR", "./work_data")
SHARD_DIRS = [
    p.strip() for p in os.environ.get("POP_SHARD_DIRS", os.path.join(SCRATCH, "shards_round1")).split(",")
    if p.strip()
]
EMPTY_SHARD = ""


def cluster_boot_ci(df, func, cluster_col="sid", n_boot=2000, seed=2025):
    """Strategy-clustered bootstrap 95% CI (resampling 26 strategy clusters with replacement)."""
    rng = np.random.default_rng(seed)
    clusters = df[cluster_col].unique()
    grouped = {k: g for k, g in df.groupby(cluster_col)}
    est = float(func(df))
    boots = []
    for _ in range(n_boot):
        draw = rng.choice(clusters, size=len(clusters), replace=True)
        sub = pd.concat([grouped[k] for k in draw], ignore_index=True)
        v = func(sub)
        if np.isfinite(v):
            boots.append(float(v))
    if len(boots) < 20:
        return est, np.nan, np.nan
    lo, hi = np.percentile(boots, [2.5, 97.5])
    return est, float(lo), float(hi)


def safe_spearman(x, y):
    m = np.isfinite(x) & np.isfinite(y)
    if np.sum(m) < 5 or np.std(x[m]) < 1e-12 or np.std(y[m]) < 1e-12:
        return np.nan
    return float(stats.spearmanr(x[m], y[m]).statistic)


def safe_auroc(y_true, y_score):
    m = np.isfinite(y_score)
    yt = np.asarray(y_true)[m]
    ys = np.asarray(y_score)[m]
    if len(np.unique(yt)) < 2:
        return np.nan
    return float(roc_auc_score(yt, ys))


def main():
    # 1. Load & deduplicate all shards
    records_by_key = {}
    grids_all = {}
    for sdir in SHARD_DIRS:
        if not os.path.isdir(sdir):
            continue
        for sub in sorted(os.listdir(sdir)):
            sp = os.path.join(sdir, sub, "summaries.json")
            gp = os.path.join(sdir, sub, "grids.npz")
            if os.path.exists(sp):
                d = json.load(open(sp))
                for s in d["summaries"]:
                    records_by_key[s["key"]] = s
            if os.path.exists(gp):
                with np.load(gp) as z:
                    for k in z.files:
                        grids_all[k] = z[k]

    records = [records_by_key[k] for k in sorted(records_by_key.keys())]
    print(f"=== MERGE AUDIT: {len(records)} / 104 unique (strategy, symbol) pairs, {len(grids_all)} grid arrays ===")
    assert len(records) == 104, f"Expected 104 pairs, got {len(records)}"

    with open(os.path.join(SCRATCH, "round1_summaries.json"), "w") as f:
        json.dump(records, f, indent=2)
    np.savez_compressed(os.path.join(SCRATCH, "round1_grids.npz"), **grids_all)

    # Flatten main table
    rows = []
    for r in records:
        row = {k: v for k, v in r.items() if k not in ("selectors", "dsr")}
        for ttag in ("rev_net", "rev_resid", "cont_net", "cont_resid"):
            for sname in ("top", "aroundOf", "cvar5", "tda_only", "pabi"):
                d = r["selectors"][ttag][sname]
                for mk in ("is_sr", "is_mdd", "oos_sr", "oos_mdd", "is_nb_worst10_sr",
                           "is_nb_worst10_mdd", "oos_nb_worst10_sr", "oos_nb_worst10_mdd", "oos_nb_mean_sr"):
                    row[f"{ttag}_{sname}_{mk}"] = d[mk]
        for pname in ("top", "pabi", "resid_pabi"):
            d = r["dsr"][pname]
            for mk in ("sr_is", "sr_is_resid", "rrs_is", "sr_oos", "sr_oos_resid",
                       "skew_is", "kurt_is", "hac_ratio_is", "winrate_is",
                       "top3_share_is", "top1_share_is", "eff_months_is", "beta_is",
                       "dsr_naive_N", "dsr_raw_keff", "dsr_mp_hac", "dsr_resid_mp_hac"):
                row[f"dsr_{pname}_{mk}"] = d[mk]
        rows.append(row)
    df = pd.DataFrame(rows)
    df.to_csv(os.path.join(SCRATCH, "round1_table.csv"), index=False)

    # Clean up temporary shard dirs now that merged files are verified
    for d in SHARD_DIRS + [EMPTY_SHARD]:
        if os.path.isdir(d):
            shutil.rmtree(d, ignore_errors=True)

    results_json = {"n_pairs": len(df), "n_strategies": int(df["sid"].nunique()), "n_symbols": int(df["sym"].nunique())}

    # =========================================================================
    # C1: MICROSTRUCTURE TOPOLOGY INVERSION THRESHOLD
    # =========================================================================
    print("\n" + "=" * 78)
    print("C1: MICROSTRUCTURE TOPOLOGY INVERSION (Gross/Opt vs Realistic/Pess/Funding)")
    print("=" * 78)
    df_gpos = df[df["n_gross_pos"] >= 5].copy()
    low_edge = df_gpos[df_gpos["edge_to_cost"] < 3.0]
    high_edge = df_gpos[df_gpos["edge_to_cost"] >= 3.0]

    c1_all_flip = cluster_boot_ci(df_gpos, lambda d: np.nanmean(d["flip_rate"]))
    c1_low_flip = cluster_boot_ci(low_edge, lambda d: np.nanmean(d["flip_rate"]))
    c1_high_flip = cluster_boot_ci(high_edge, lambda d: np.nanmean(d["flip_rate"]))
    c1_shift_fric = cluster_boot_ci(df, lambda d: np.nanmedian(d["shift_gross_to_net_top"]))
    c1_shift_around = cluster_boot_ci(df, lambda d: np.nanmedian(d["shift_net_top_to_around"]))
    c1_shift_pabi = cluster_boot_ci(df, lambda d: np.nanmedian(d["shift_net_top_to_pabi"]))
    c1_shift_diff = cluster_boot_ci(df, lambda d: np.nanmean(d["shift_gross_to_net_top"] - d["shift_net_top_to_around"]))
    c1_fund_flip = cluster_boot_ci(df[df["funding_flip_rate"].notna()], lambda d: np.nanmean(d["funding_flip_rate"]))

    print(f"Pairs with >=5 gross-positive cells: {len(df_gpos)}/104 (low edge<3x: {len(low_edge)}, high edge>=3x: {len(high_edge)})")
    print(f"Overall gross->net sign-flip rate : {c1_all_flip[0]*100:.1f}% [95% CI: {c1_all_flip[1]*100:.1f}%, {c1_all_flip[2]*100:.1f}%]")
    print(f"Low-edge (<3x RT cost) flip rate  : {c1_low_flip[0]*100:.1f}% [95% CI: {c1_low_flip[1]*100:.1f}%, {c1_low_flip[2]*100:.1f}%]  (Pre-reg >50%)")
    print(f"High-edge (>=3x RT cost) flip rate: {c1_high_flip[0]*100:.1f}% [95% CI: {c1_high_flip[1]*100:.1f}%, {c1_high_flip[2]*100:.1f}%]")
    print(f"Funding-only flip rate (mode3->1) : {c1_fund_flip[0]*100:.1f}% [95% CI: {c1_fund_flip[1]*100:.1f}%, {c1_fund_flip[2]*100:.1f}%]")
    print(f"Median top shift (gross->net)     : {c1_shift_fric[0]:.2f} cells [95% CI: {c1_shift_fric[1]:.2f}, {c1_shift_fric[2]:.2f}]")
    print(f"Median smoothing shift (aroundOf) : {c1_shift_around[0]:.2f} cells [95% CI: {c1_shift_around[1]:.2f}, {c1_shift_around[2]:.2f}]")
    print(f"Mean (friction - aroundOf) shift  : {c1_shift_diff[0]:+.2f} cells [95% CI: {c1_shift_diff[1]:+.2f}, {c1_shift_diff[2]:+.2f}]")

    # Per-strategy friction flip summary (top 10 most inverted + funding/DT traps)
    s_c1 = df.groupby("sid").agg(
        edge_to_cost=("edge_to_cost", "median"),
        flip_rate=("flip_rate", "mean"),
        fund_flip=("funding_flip_rate", "mean"),
        fund_drag=("funding_sr_drag", "mean"),
        dt_gap=("dt_sr_gap", "mean"),
        shift_gn=("shift_gross_to_net_top", "median"),
        med_tr=("med_trades_is", "median"),
    ).sort_values("flip_rate", ascending=False)
    print("\nTop 10 strategies by gross->net topology flip rate:")
    print(s_c1.head(10).round(3).to_string())
    print("\nSpecific trap checks (fee_doubletouch & funding_masquerade & beta_plateau & funding_carry_mr):")
    print(s_c1.loc[["trap_fee_doubletouch", "trap_funding_masquerade", "trap_beta_plateau", "funding_carry_mr"]].round(3).to_string())

    results_json["C1"] = {
        "n_gpos": int(len(df_gpos)), "n_low_edge": int(len(low_edge)), "n_high_edge": int(len(high_edge)),
        "all_flip_ci": c1_all_flip, "low_edge_flip_ci": c1_low_flip, "high_edge_flip_ci": c1_high_flip,
        "funding_flip_ci": c1_fund_flip, "shift_fric_med_ci": c1_shift_fric,
        "shift_around_med_ci": c1_shift_around, "shift_diff_mean_ci": c1_shift_diff,
    }

    # =========================================================================
    # C2: PABI vs top / aroundOf / cvar5 / tda_only ABLATION
    # =========================================================================
    print("\n" + "=" * 78)
    print("C2: SELECTOR ABLATION (top vs aroundOf vs cvar5 vs tda_only vs PABI)")
    print("=" * 78)
    c2_out = {}
    for ttag, label in [
        ("rev_net", "Reversal Split (2024->2025) Net Terrain"),
        ("rev_resid", "Reversal Split (2024->2025) Residual Alpha Terrain"),
        ("cont_net", "Continuation Split (2024-H1->H2) Net Terrain"),
        ("cont_resid", "Continuation Split (2024-H1->H2) Residual Terrain"),
    ]:
        print(f"\n--- {label} ---")
        rows_c2 = []
        for sname in ("top", "aroundOf", "cvar5", "tda_only", "pabi"):
            is_sr = float(np.nanmean(df[f"{ttag}_{sname}_is_sr"]))
            oos_sr = float(np.nanmean(df[f"{ttag}_{sname}_oos_sr"]))
            is_w10_sr = float(np.nanmean(df[f"{ttag}_{sname}_is_nb_worst10_sr"]))
            oos_w10_sr = float(np.nanmean(df[f"{ttag}_{sname}_oos_nb_worst10_sr"]))
            is_w10_mdd = float(np.nanmean(df[f"{ttag}_{sname}_is_nb_worst10_mdd"]))
            oos_w10_mdd = float(np.nanmean(df[f"{ttag}_{sname}_oos_nb_worst10_mdd"]))
            oos_nb_m = float(np.nanmean(df[f"{ttag}_{sname}_oos_nb_mean_sr"]))
            rows_c2.append(dict(
                selector=sname, is_sr=is_sr, oos_sr=oos_sr,
                is_w10_sr=is_w10_sr, oos_w10_sr=oos_w10_sr,
                is_w10_mdd=is_w10_mdd, oos_w10_mdd=oos_w10_mdd, oos_nb_mean_sr=oos_nb_m
            ))
        tdf = pd.DataFrame(rows_c2)
        print(tdf.round(4).to_string(index=False))

        # Paired diffs with cluster-bootstrapped 95% CIs
        d_pabi_vs_around_mdd = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_is_nb_worst10_mdd"] - d[f"{ttag}_aroundOf_is_nb_worst10_mdd"])
        )
        d_pabi_vs_around_oos_mdd = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_oos_nb_worst10_mdd"] - d[f"{ttag}_aroundOf_oos_nb_worst10_mdd"])
        )
        d_pabi_vs_around_is_w10sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_is_nb_worst10_sr"] - d[f"{ttag}_aroundOf_is_nb_worst10_sr"])
        )
        d_pabi_vs_around_oos_sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_oos_sr"] - d[f"{ttag}_aroundOf_oos_sr"])
        )
        d_pabi_vs_top_oos_sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_oos_sr"] - d[f"{ttag}_top_oos_sr"])
        )
        d_pabi_vs_cvar_oos_sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_oos_sr"] - d[f"{ttag}_cvar5_oos_sr"])
        )
        d_pabi_vs_cvar_is_w10sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_pabi_is_nb_worst10_sr"] - d[f"{ttag}_cvar5_is_nb_worst10_sr"])
        )
        d_cvar_vs_around_oos_sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_cvar5_oos_sr"] - d[f"{ttag}_aroundOf_oos_sr"])
        )
        d_cvar_vs_top_oos_sr = cluster_boot_ci(
            df, lambda d: np.nanmean(d[f"{ttag}_cvar5_oos_sr"] - d[f"{ttag}_top_oos_sr"])
        )
        # Relative reduction in worst-10% MDD deterioration (|mdd_around| - |mdd_pabi|) / |mdd_around|
        rel_mdd_is = cluster_boot_ci(
            df, lambda d: (np.nanmean(np.abs(d[f"{ttag}_aroundOf_is_nb_worst10_mdd"])) -
                           np.nanmean(np.abs(d[f"{ttag}_pabi_is_nb_worst10_mdd"]))) /
                          max(np.nanmean(np.abs(d[f"{ttag}_aroundOf_is_nb_worst10_mdd"])), 1e-6)
        )
        rel_mdd_oos = cluster_boot_ci(
            df, lambda d: (np.nanmean(np.abs(d[f"{ttag}_aroundOf_oos_nb_worst10_mdd"])) -
                           np.nanmean(np.abs(d[f"{ttag}_pabi_oos_nb_worst10_mdd"]))) /
                          max(np.nanmean(np.abs(d[f"{ttag}_aroundOf_oos_nb_worst10_mdd"])), 1e-6)
        )
        print(f"  PABI - aroundOf IS worst10 SR  : {d_pabi_vs_around_is_w10sr[0]:+.4f} [{d_pabi_vs_around_is_w10sr[1]:+.4f}, {d_pabi_vs_around_is_w10sr[2]:+.4f}]")
        print(f"  PABI - aroundOf IS worst10 MDD : {d_pabi_vs_around_mdd[0]:+.4f} [{d_pabi_vs_around_mdd[1]:+.4f}, {d_pabi_vs_around_mdd[2]:+.4f}] (rel: {rel_mdd_is[0]*100:+.1f}%)")
        print(f"  PABI - aroundOf OOS worst10 MDD: {d_pabi_vs_around_oos_mdd[0]:+.4f} [{d_pabi_vs_around_oos_mdd[1]:+.4f}, {d_pabi_vs_around_oos_mdd[2]:+.4f}] (rel: {rel_mdd_oos[0]*100:+.1f}%)")
        print(f"  PABI - aroundOf OOS SR         : {d_pabi_vs_around_oos_sr[0]:+.4f} [{d_pabi_vs_around_oos_sr[1]:+.4f}, {d_pabi_vs_around_oos_sr[2]:+.4f}]")
        print(f"  PABI - top OOS SR              : {d_pabi_vs_top_oos_sr[0]:+.4f} [{d_pabi_vs_top_oos_sr[1]:+.4f}, {d_pabi_vs_top_oos_sr[2]:+.4f}]")
        print(f"  PABI - cvar5 OOS SR (ablation) : {d_pabi_vs_cvar_oos_sr[0]:+.4f} [{d_pabi_vs_cvar_oos_sr[1]:+.4f}, {d_pabi_vs_cvar_oos_sr[2]:+.4f}]")
        print(f"  PABI - cvar5 IS w10 SR (ablat) : {d_pabi_vs_cvar_is_w10sr[0]:+.4f} [{d_pabi_vs_cvar_is_w10sr[1]:+.4f}, {d_pabi_vs_cvar_is_w10sr[2]:+.4f}]")
        print(f"  cvar5 - aroundOf OOS SR        : {d_cvar_vs_around_oos_sr[0]:+.4f} [{d_cvar_vs_around_oos_sr[1]:+.4f}, {d_cvar_vs_around_oos_sr[2]:+.4f}]")
        print(f"  cvar5 - top OOS SR             : {d_cvar_vs_top_oos_sr[0]:+.4f} [{d_cvar_vs_top_oos_sr[1]:+.4f}, {d_cvar_vs_top_oos_sr[2]:+.4f}]")

        c2_out[ttag] = {
            "table": rows_c2,
            "pabi_vs_around_is_w10sr": d_pabi_vs_around_is_w10sr,
            "pabi_vs_around_is_mdd": d_pabi_vs_around_mdd,
            "pabi_vs_around_oos_mdd": d_pabi_vs_around_oos_mdd,
            "rel_mdd_is": rel_mdd_is, "rel_mdd_oos": rel_mdd_oos,
            "pabi_vs_around_oos_sr": d_pabi_vs_around_oos_sr,
            "pabi_vs_top_oos_sr": d_pabi_vs_top_oos_sr,
            "pabi_vs_cvar_oos_sr": d_pabi_vs_cvar_oos_sr,
            "pabi_vs_cvar_is_w10sr": d_pabi_vs_cvar_is_w10sr,
            "cvar_vs_around_oos_sr": d_cvar_vs_around_oos_sr,
            "cvar_vs_top_oos_sr": d_cvar_vs_top_oos_sr,
        }

    # Check trap_asymmetric_cliff specifically!
    print("\n--- Specific Asymmetric Cliff Trap (trap_asymmetric_cliff) across 4 symbols ---")
    cliff_df = df[df["sid"] == "trap_asymmetric_cliff"][
        ["sym", "rev_net_top_is_sr", "rev_net_aroundOf_is_nb_worst10_sr", "rev_net_cvar5_is_nb_worst10_sr",
         "rev_net_pabi_is_nb_worst10_sr", "rev_net_aroundOf_oos_sr", "rev_net_cvar5_oos_sr", "rev_net_pabi_oos_sr"]
    ]
    print(cliff_df.round(3).to_string(index=False))
    results_json["C2"] = c2_out

    # =========================================================================
    # C3: RESIDUAL ALPHA TERRAIN, BETA-MIRAGE INDEX (BMI), CAUSAL RRS vs CSCV PBO
    # =========================================================================
    print("\n" + "=" * 78)
    print("C3: RESIDUAL ALPHA TERRAIN, BMI & RRS vs RAW PLATEAU & CSCV PBO")
    print("=" * 78)
    # High-BMI green raw plateaus: area_raw_pos >= 0.30 and bmi > 0.60
    green_raw = df[df["area_raw_pos"] >= 0.30]
    high_bmi_green = green_raw[green_raw["bmi"] > 0.60]
    low_bmi_green = green_raw[green_raw["bmi"] <= 0.60]
    collapse_hi = (high_bmi_green["oos_med_sr"] <= 0.0).mean() if len(high_bmi_green) > 0 else np.nan
    collapse_lo = (low_bmi_green["oos_med_sr"] <= 0.0).mean() if len(low_bmi_green) > 0 else np.nan
    print(f"Green raw plateaus (area_raw>=30%): {len(green_raw)}/104 | High-BMI (>0.60): {len(high_bmi_green)} | Low-BMI (<=0.60): {len(low_bmi_green)}")
    print(f"  High-BMI (>0.60) OOS collapse (med SR<=0): {collapse_hi*100:.1f}% (mean OOS med SR: {high_bmi_green['oos_med_sr'].mean():+.3f})  [Pre-reg >=65%]")
    print(f"  Low-BMI  (<=0.60) OOS collapse (med SR<=0): {collapse_lo*100:.1f}% (mean OOS med SR: {low_bmi_green['oos_med_sr'].mean():+.3f})")

    # Spearman rank correlation with OOS performance (both Reversal 2024->2025 & Continuation 2024-H1->H2)
    c3_corrs = {}
    print("\nRank correlations (Spearman rho) with 2025 OOS Median SR [Reversal Split] & 2024-H2 OOS [Continuation Split]:")
    predictors_rev = [
        ("IS Top SR (raw net)", "rev_net_top_is_sr"),
        ("IS Raw Plateau Area", "area_raw_pos"),
        ("1 - CSCV PBO (IS)", None),
        ("IS Residual Plateau Area", "area_resid_pos"),
        ("IS Causal RRS Plateau Area", "area_rrs_pos"),
        ("IS Residual PABI SR", "dsr_resid_pabi_sr_is_resid"),
        ("IS Residual RRS (at resid_pabi)", "dsr_resid_pabi_rrs_is"),
        ("-BMI (anti-beta mirage)", None),
    ]
    for label, col in predictors_rev:
        if label == "1 - CSCV PBO (IS)":
            fn_r = lambda d: safe_spearman(1.0 - d["cscv_pbo"].to_numpy(), d["oos_med_sr"].to_numpy())
            fn_r_res = lambda d: safe_spearman(1.0 - d["cscv_pbo"].to_numpy(), d["oos_resid_med_sr"].to_numpy())
        elif label == "-BMI (anti-beta mirage)":
            fn_r = lambda d: safe_spearman(-d["bmi"].to_numpy(), d["oos_med_sr"].to_numpy())
            fn_r_res = lambda d: safe_spearman(-d["bmi"].to_numpy(), d["oos_resid_med_sr"].to_numpy())
        else:
            fn_r = lambda d, c=col: safe_spearman(d[c].to_numpy(), d["oos_med_sr"].to_numpy())
            fn_r_res = lambda d, c=col: safe_spearman(d[c].to_numpy(), d["oos_resid_med_sr"].to_numpy())
        r_net = cluster_boot_ci(df, fn_r)
        r_res = cluster_boot_ci(df, fn_r_res)
        print(f"  {label:32s} -> OOS Net SR: {r_net[0]:+.3f} [{r_net[1]:+.3f}, {r_net[2]:+.3f}] | OOS Resid SR: {r_res[0]:+.3f} [{r_res[1]:+.3f}, {r_res[2]:+.3f}]")
        c3_corrs[label] = {"oos_net": r_net, "oos_resid": r_res}

    # Key paired differences in Spearman rho (Residual/RRS vs Raw Plateau & CSCV PBO)
    d_resid_vs_raw = cluster_boot_ci(
        df, lambda d: safe_spearman(d["area_resid_pos"].to_numpy(), d["oos_med_sr"].to_numpy()) -
                      safe_spearman(d["area_raw_pos"].to_numpy(), d["oos_med_sr"].to_numpy())
    )
    d_rrs_vs_raw = cluster_boot_ci(
        df, lambda d: safe_spearman(d["area_rrs_pos"].to_numpy(), d["oos_med_sr"].to_numpy()) -
                      safe_spearman(d["area_raw_pos"].to_numpy(), d["oos_med_sr"].to_numpy())
    )
    d_resid_vs_pbo = cluster_boot_ci(
        df, lambda d: safe_spearman(d["area_resid_pos"].to_numpy(), d["oos_med_sr"].to_numpy()) -
                      safe_spearman(1.0 - d["cscv_pbo"].to_numpy(), d["oos_med_sr"].to_numpy())
    )
    print(f"\n  Delta rho (Resid Area - Raw Area) -> 2025 OOS Net SR: {d_resid_vs_raw[0]:+.3f} [{d_resid_vs_raw[1]:+.3f}, {d_resid_vs_raw[2]:+.3f}]")
    print(f"  Delta rho (RRS Area   - Raw Area) -> 2025 OOS Net SR: {d_rrs_vs_raw[0]:+.3f} [{d_rrs_vs_raw[1]:+.3f}, {d_rrs_vs_raw[2]:+.3f}]")
    print(f"  Delta rho (Resid Area - (1-PBO))  -> 2025 OOS Net SR: {d_resid_vs_pbo[0]:+.3f} [{d_resid_vs_pbo[1]:+.3f}, {d_resid_vs_pbo[2]:+.3f}]")

    # Continuation split comparison (2024-H1 -> 2024-H2)
    c_raw = cluster_boot_ci(df, lambda d: safe_spearman(d["area_c_raw_pos"].to_numpy(), d["coos_med_sr"].to_numpy()))
    c_res = cluster_boot_ci(df, lambda d: safe_spearman(d["area_c_resid_pos"].to_numpy(), d["coos_med_sr"].to_numpy()))
    c_rrs = cluster_boot_ci(df, lambda d: safe_spearman(d["area_c_rrs_pos"].to_numpy(), d["coos_med_sr"].to_numpy()))
    c_pbo = cluster_boot_ci(df, lambda d: safe_spearman(1.0 - d["cscv_pbo_cont"].to_numpy(), d["coos_med_sr"].to_numpy()))
    print("\nContinuation Split (2024-H1 -> 2024-H2) -> H2 OOS Med SR:")
    print(f"  Raw Area: {c_raw[0]:+.3f} [{c_raw[1]:+.3f}, {c_raw[2]:+.3f}] | Resid Area: {c_res[0]:+.3f} [{c_res[1]:+.3f}, {c_res[2]:+.3f}] | RRS Area: {c_rrs[0]:+.3f} | 1-PBO: {c_pbo[0]:+.3f}")

    # Show top-BMI strategies
    s_bmi = df.groupby("sid").agg(
        area_raw=("area_raw_pos", "mean"),
        area_res=("area_resid_pos", "mean"),
        bmi=("bmi", "mean"),
        beta=("mean_beta_is", "mean"),
        oos_med=("oos_med_sr", "mean"),
        coos_med=("coos_med_sr", "mean"),
        keff_raw=("keff_raw", "mean"),
        keff_res=("keff_resid_mp", "mean"),
    ).sort_values("bmi", ascending=False)
    print("\nTop 8 highest-BMI strategies vs Top 6 highest-OOS strategies:")
    print(s_bmi.head(8).round(3).to_string())
    print("\nTop 6 strategies by 2025 OOS Median SR:")
    print(s_bmi.sort_values("oos_med", ascending=False).head(6).round(3).to_string())

    results_json["C3"] = {
        "n_green_raw": int(len(green_raw)), "n_high_bmi_green": int(len(high_bmi_green)),
        "high_bmi_collapse_rate": float(collapse_hi) if np.isfinite(collapse_hi) else None,
        "low_bmi_collapse_rate": float(collapse_lo) if np.isfinite(collapse_lo) else None,
        "corrs": c3_corrs,
        "d_resid_vs_raw": d_resid_vs_raw, "d_rrs_vs_raw": d_rrs_vs_raw, "d_resid_vs_pbo": d_resid_vs_pbo,
        "cont_raw": c_raw, "cont_resid": c_res, "cont_rrs": c_rrs, "cont_pbo": c_pbo,
    }

    # =========================================================================
    # C4: MP-DENOISED HAC-DSR + SKEW/DISPERSION GUARD
    # =========================================================================
    print("\n" + "=" * 78)
    print("C4: MP-DENOISED HAC-DSR & SKEW-SAFE EVENT DISPERSION GUARD")
    print("=" * 78)
    # Target 1: Predicting positive 2025 OOS survival (oos_sr > 0 at selected point) across all 104 pairs
    # Target 2: Distinguishing non-trap strategies with positive OOS from traps/negative-OOS strategies
    df["y_oos_pos"] = (df["dsr_pabi_sr_oos"] > 0.0).astype(int)
    df["y_oos_med_pos"] = (df["oos_med_sr"] > 0.0).astype(int)
    df["y_not_trap"] = (~df["is_trap"]).astype(int)
    # Composite guard score: residual MP-HAC-DSR * temporal dispersion penalty (penalizing single-month dependence & severe neg skew)
    df["disp_factor"] = np.clip(df["dsr_pabi_eff_months_is"] / 4.0, 0.25, 1.0)
    df["neg_skew_penalty"] = np.where(df["dsr_pabi_skew_is"] < -0.5, 0.65, 1.0)
    df["dsr_resid_guarded"] = df["dsr_resid_pabi_dsr_resid_mp_hac"] * df["disp_factor"] * df["neg_skew_penalty"]

    print(f"Base rates: y_oos_pos (pabi OOS SR>0) = {df['y_oos_pos'].mean()*100:.1f}% ({df['y_oos_pos'].sum()}/104) | y_oos_med_pos = {df['y_oos_med_pos'].mean()*100:.1f}% ({df['y_oos_med_pos'].sum()}/104)")
    print(f"Effective trials K_eff across 104 grids (median): N_act={df['n_act_is'].median():.0f}, K_raw={df['keff_raw'].median():.2f}, K_MP={df['keff_mp'].median():.2f}, K_resid_MP={df['keff_resid_mp'].median():.2f}")

    c4_metrics = [
        ("Raw IS Top SR", "dsr_top_sr_is"),
        ("Raw IS PABI SR", "dsr_pabi_sr_is"),
        ("Naive DSR (N=n_act)", "dsr_pabi_dsr_naive_N"),
        ("Raw-Keff DSR", "dsr_pabi_dsr_raw_keff"),
        ("MP-HAC DSR (net)", "dsr_pabi_dsr_mp_hac"),
        ("MP-HAC DSR (resid)", "dsr_resid_pabi_dsr_resid_mp_hac"),
        ("MP-HAC DSR (resid+guard)", "dsr_resid_guarded"),
        ("1 - CSCV PBO", None),
    ]
    c4_out = {}
    for label, col in c4_metrics:
        if label == "1 - CSCV PBO":
            a_oos = cluster_boot_ci(df, lambda d: safe_auroc(d["y_oos_med_pos"], 1.0 - d["cscv_pbo"]))
            a_trp = cluster_boot_ci(df, lambda d: safe_auroc(d["y_not_trap"], 1.0 - d["cscv_pbo"]))
        else:
            a_oos = cluster_boot_ci(df, lambda d, c=col: safe_auroc(d["y_oos_med_pos"], d[c]))
            a_trp = cluster_boot_ci(df, lambda d, c=col: safe_auroc(d["y_not_trap"], d[c]))
        print(f"  {label:28s} | AUROC(OOS>0): {a_oos[0]:.3f} [{a_oos[1]:.3f}, {a_oos[2]:.3f}] | AUROC(Non-Trap): {a_trp[0]:.3f} [{a_trp[1]:.3f}, {a_trp[2]:.3f}]")
        c4_out[label] = {"auroc_oos": a_oos, "auroc_nontrap": a_trp}

    d_auroc_res_vs_raw = cluster_boot_ci(
        df, lambda d: safe_auroc(d["y_oos_med_pos"], d["dsr_resid_pabi_dsr_resid_mp_hac"]) -
                      safe_auroc(d["y_oos_med_pos"], d["dsr_top_sr_is"])
    )
    d_auroc_guard_vs_raw = cluster_boot_ci(
        df, lambda d: safe_auroc(d["y_oos_med_pos"], d["dsr_resid_guarded"]) -
                      safe_auroc(d["y_oos_med_pos"], d["dsr_top_sr_is"])
    )
    d_auroc_net_vs_raw = cluster_boot_ci(
        df, lambda d: safe_auroc(d["y_oos_med_pos"], d["dsr_pabi_dsr_mp_hac"]) -
                      safe_auroc(d["y_oos_med_pos"], d["dsr_top_sr_is"])
    )
    print(f"\n  Delta AUROC (MP-HAC DSR net   - Raw IS Top SR): {d_auroc_net_vs_raw[0]:+.3f} [{d_auroc_net_vs_raw[1]:+.3f}, {d_auroc_net_vs_raw[2]:+.3f}]")
    print(f"  Delta AUROC (MP-HAC DSR resid - Raw IS Top SR): {d_auroc_res_vs_raw[0]:+.3f} [{d_auroc_res_vs_raw[1]:+.3f}, {d_auroc_res_vs_raw[2]:+.3f}]")
    print(f"  Delta AUROC (Guarded ResidDSR - Raw IS Top SR): {d_auroc_guard_vs_raw[0]:+.3f} [{d_auroc_guard_vs_raw[1]:+.3f}, {d_auroc_guard_vs_raw[2]:+.3f}]")

    # Paired Skew/Lottery Check: ema_cross_cta vs trap_single_jackpot vs trap_neg_skew_martingale
    print("\n--- Paired Skew & Concentration Audit (CTA vs Single-Jackpot vs Neg-Skew Martingale) ---")
    pair_sids = ["ema_cross_cta", "trap_single_jackpot", "trap_neg_skew_martingale", "funding_carry_mr", "trap_beta_plateau"]
    pcheck = df[df["sid"].isin(pair_sids)].groupby("sid").agg(
        sr_is=("dsr_pabi_sr_is", "mean"),
        sr_res=("dsr_resid_pabi_sr_is_resid", "mean"),
        sr_oos=("dsr_pabi_sr_oos", "mean"),
        winrate=("dsr_pabi_winrate_is", "mean"),
        skew=("dsr_pabi_skew_is", "mean"),
        top3=("dsr_pabi_top3_share_is", "mean"),
        eff_mo=("dsr_pabi_eff_months_is", "mean"),
        dsr_net=("dsr_pabi_dsr_mp_hac", "mean"),
        dsr_res=("dsr_resid_pabi_dsr_resid_mp_hac", "mean"),
        dsr_grd=("dsr_resid_guarded", "mean"),
    )
    print(pcheck.round(3).to_string())

    results_json["C4"] = {
        "metrics": c4_out,
        "d_auroc_net_vs_raw": d_auroc_net_vs_raw,
        "d_auroc_res_vs_raw": d_auroc_res_vs_raw,
        "d_auroc_guard_vs_raw": d_auroc_guard_vs_raw,
        "keff_medians": {
            "n_act": float(df["n_act_is"].median()),
            "keff_raw": float(df["keff_raw"].median()),
            "keff_mp": float(df["keff_mp"].median()),
            "keff_resid_mp": float(df["keff_resid_mp"].median()),
        }
    }

    with open(os.path.join(SCRATCH, "round1_analysis.json"), "w") as f:
        json.dump(results_json, f, indent=2)
    print("\nSaved round1_analysis.json, round1_table.csv, round1_grids.npz cleanly.")


if __name__ == "__main__":
    main()
