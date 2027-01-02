#!/usr/bin/env python3
"""
Round 4 Convergence, Full Sensitivity Sweep & Peer-Review Audit Suite:
  1. R4-1: Verified Value-of-Information (Unsupervised Monotone Trader + 26-fold LOSO
           Bayes-Optimal Agent, Top-K forced deployment, loss-aversion lambda sweep).
           Note: Replaces the preliminary un-resampled bootstrap check with strictly
           cluster-resampled indices.
  2. R4-2: CVaR selector sensitivity across alpha in {10%, 20%, 30%} x radius r in {1, 2, 3}
           on all 104 residual terrains.
  3. R4-3: 3D Cartographic raycast occlusion sensitivity across elevation angles
           theta in {20, 30, 45, 60} deg on all 104 real net terrains.
  4. R4-4: Non-compensatory L_p veto curve across p in {1 signed, 1+, 1.5, 2, 3, 4, 8, inf}
           (reporting both raw max(Z) and strictly positive-rectified max(0, Z)).
  5. R5_PeerReview_Audits:
           - Pure dynamic F_code ablation (excluding refuted static filter_depth)
           - Strict fold-causal 26-fold LOSO standardization & regular-only cohort calibration
           - Physically-anchored single-strategy dimensionless veto (zero cohort z-scoring)
             benchmarked against Raw -IS Top SR across All, IS>0, IS>0.5, and OOS Collapse
           - BMI green-plateau Fisher exact test and concrete counterexample ledger
"""
import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import fisher_exact
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.preprocessing import StandardScaler


def cluster_boot_ci(df, func, cluster_col="sid", n_boot=2000, seed=2028):
    rng = np.random.default_rng(seed)
    clusters = df[cluster_col].unique()
    grouped = {k: g for k, g in df.groupby(cluster_col)}
    est = float(func(df))
    boots = []
    for _ in range(n_boot):
        draw = rng.choice(clusters, size=len(clusters), replace=True)
        sub = pd.concat([grouped[k] for k in draw], ignore_index=True)
        try:
            v = func(sub)
        except ValueError:
            continue
        if np.isfinite(v):
            boots.append(float(v))
    if len(boots) < 20:
        return [est, float("nan"), float("nan")]
    lo, hi = np.percentile(boots, [2.5, 97.5])
    return [est, float(lo), float(hi)]


def znorm_series(s, mean=None, std=None):
    arr = pd.to_numeric(s, errors="coerce").to_numpy(dtype=np.float64)
    med = float(np.nanmedian(arr)) if np.any(np.isfinite(arr)) else 0.0
    arr = np.where(np.isfinite(arr), arr, med)
    mu = float(np.mean(arr)) if mean is None else float(mean)
    sd = float(np.std(arr)) if std is None else float(std)
    return (arr - mu) / (sd if sd > 1e-12 else 1.0)


def compute_axes_from_reference(df_eval, df_ref, include_filter_depth=True):
    """Compute 4-axis fragility scores on df_eval using mean/std strictly from df_ref."""
    def z(col_vals_eval, col_vals_ref):
        r = np.asarray(col_vals_ref, dtype=np.float64)
        e = np.asarray(col_vals_eval, dtype=np.float64)
        med = float(np.nanmedian(r)) if np.any(np.isfinite(r)) else 0.0
        r = np.where(np.isfinite(r), r, med)
        e = np.where(np.isfinite(e), e, med)
        mu = float(np.mean(r))
        sd = float(np.std(r))
        return (e - mu) / (sd if sd > 1e-12 else 1.0)

    f_param = (
        z(df_eval["rev_net_top_is_sr"] - df_eval["rev_net_cvar5_is_nb_worst10_sr"],
          df_ref["rev_net_top_is_sr"] - df_ref["rev_net_cvar5_is_nb_worst10_sr"]) +
        z(df_eval["roughness"], df_ref["roughness"]) +
        z(1.0 - df_eval["area_raw_pos"], 1.0 - df_ref["area_raw_pos"])
    ) / 3.0

    if include_filter_depth:
        f_code = (
            z(df_eval["code_sr_sens"], df_ref["code_sr_sens"]) +
            z(df_eval["code_beh_sens"], df_ref["code_beh_sens"]) +
            z(df_eval["filter_depth"], df_ref["filter_depth"])
        ) / 3.0
    else:
        f_code = (
            z(df_eval["code_sr_sens"], df_ref["code_sr_sens"]) +
            z(df_eval["code_beh_sens"], df_ref["code_beh_sens"])
        ) / 2.0

    f_exec = (
        z(df_eval["flip_rate"].fillna(0.0), df_ref["flip_rate"].fillna(0.0)) +
        z(df_eval["dt_sr_gap"], df_ref["dt_sr_gap"]) +
        z(df_eval["stress_drop"], df_ref["stress_drop"]) +
        z(df_eval["phase_iqr"], df_ref["phase_iqr"]) +
        z(df_eval["boot_prob_neg"], df_ref["boot_prob_neg"])
    ) / 5.0

    f_regime = (
        z(df_eval["bmi"], df_ref["bmi"]) +
        z(df_eval["dsr_resid_pabi_sr_is_resid"] - df_eval["dsr_resid_pabi_rrs_is"],
          df_ref["dsr_resid_pabi_sr_is_resid"] - df_ref["dsr_resid_pabi_rrs_is"]) +
        z(1.0 - df_eval["area_rrs_pos"], 1.0 - df_ref["area_rrs_pos"])
    ) / 3.0

    return np.column_stack([f_param, f_code, f_exec, f_regime])


def safe_auc_fn(col, y_col):
    def _fn(d):
        y = d[y_col].to_numpy()
        if len(np.unique(y)) < 2:
            return float("nan")
        return float(roc_auc_score(y, d[col].to_numpy()))
    return _fn


def main():
    parser = argparse.ArgumentParser(description="Round 4 Sensitivity & Peer-Review Audit Suite")
    parser.add_argument("--work-dir", type=Path, default=Path(os.environ.get("POP_WORK_DIR", "./work_data")))
    parser.add_argument("--out-dir", type=Path, default=Path(os.environ.get("POP_OUT_DIR", "../data")))
    parser.add_argument("--n-boot", type=int, default=2000)
    args = parser.parse_args()

    t0 = time.time()
    work_dir = args.work_dir
    out_dir = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    # Locate unified table (prefer out_dir curated table, fallback to work_dir)
    unified_csv = out_dir / "round3_unified_table.csv"
    if not unified_csv.exists():
        unified_csv = work_dir / "round3_unified_table.csv"
    df = pd.read_csv(unified_csv)

    r1_sums_path = work_dir / "round1_summaries.json"
    r1_grids_path = work_dir / "round1_grids.npz"
    has_grids = r1_sums_path.exists() and r1_grids_path.exists()
    r1_sums = {s["key"]: s for s in json.load(open(r1_sums_path))} if has_grids else None
    r1_grids = np.load(r1_grids_path) if has_grids else None

    out = {}

    # Compute gross top/around IS Sharpe directly from round1_grids if available
    if has_grids:
        gross_top_is = []
        gross_around_is = []
        for _, row in df.iterrows():
            k = row["key"]
            sr_g = np.nan_to_num(r1_grids[f"{k}__sr_is_gross"].astype(np.float64), nan=-9.0)
            act_g = r1_grids[f"{k}__n_trades_is"].astype(np.int64) >= 15
            if np.sum(act_g) == 0:
                gross_top_is.append(float(np.nanmax(sr_g)))
                gross_around_is.append(float(np.nanmean(sr_g)))
            else:
                gross_top_is.append(float(np.max(sr_g[act_g])))
                H, W = sr_g.shape
                best_ar = -1e9
                for r in range(2, H - 2):
                    for c in range(2, W - 2):
                        patch = sr_g[r - 2:r + 3, c - 2:c + 3]
                        pm = act_g[r - 2:r + 3, c - 2:c + 3]
                        if np.all(pm):
                            m = float(np.mean(patch))
                            if m > best_ar:
                                best_ar = m
                if best_ar < -1e8:
                    best_ar = float(np.mean(sr_g[act_g]))
                gross_around_is.append(best_ar)
        df["gross_top_is_sr"] = gross_top_is
        df["gross_around_is_sr"] = gross_around_is
    else:
        df["gross_top_is_sr"] = df["rev_net_top_is_sr"]
        df["gross_around_is_sr"] = df["rev_net_aroundOf_is_sr"]

    # =========================================================================
    # R4-1: VERIFIED VALUE-OF-INFORMATION (UNSUPERVISED MONOTONE + LOSO)
    # =========================================================================
    print("=" * 78)
    print("R4-1: VERIFIED VALUE-OF-INFORMATION (UNSUPERVISED MONOTONE + LOSO)")
    print("=" * 78)
    y_oos = df["oos_med_sr"].to_numpy(dtype=np.float64)
    y_bin = (y_oos > 0.0).astype(int)
    y_nontrap = (~df["is_trap"]).astype(int).to_numpy()
    df["y_oos_pos"] = y_bin
    df["y_nontrap"] = y_nontrap
    sids = df["sid"].unique()

    encodings = {
        "L0_SingleCurve": ["rev_net_top_is_sr"],
        "L1_KATANAview3D": ["rev_net_top_is_sr", "rev_net_aroundOf_is_sr", "area_raw_pos"],
        "L2_2D_Resid_CVaR20": ["rev_net_cvar5_is_nb_worst10_sr", "area_resid_pos", "area_rrs_pos", "bmi"],
        "L3_Full_4Axis_Veto": [
            "rev_net_cvar5_is_nb_worst10_sr", "area_resid_pos", "area_rrs_pos", "bmi",
            "F_exec", "F_regime", "S_Linf_4ax_tail",
        ],
    }

    probs_oos = {}
    for ename, cols in encodings.items():
        p_o = np.zeros(len(df))
        for hold_sid in sids:
            tr_m = (df["sid"] != hold_sid).to_numpy()
            te_m = ~tr_m
            sc = StandardScaler()
            Xtr = sc.fit_transform(df.loc[tr_m, cols].fillna(0.0).to_numpy(dtype=np.float64))
            Xte = sc.transform(df.loc[te_m, cols].fillna(0.0).to_numpy(dtype=np.float64))
            clf1 = LogisticRegression(C=0.35, max_iter=500).fit(Xtr, y_bin[tr_m])
            p_o[te_m] = clf1.predict_proba(Xte)[:, 1]
        probs_oos[ename] = p_o

    # A) Top-K forced deployment utility
    topk_rows = []
    for k_frac in (0.10, 0.20, 0.25, 0.33):
        k_n = max(4, int(round(k_frac * len(df))))
        row = {"top_k_pct": int(round(k_frac * 100))}
        for ename in encodings:
            idx_top = np.argsort(probs_oos[ename])[-k_n:]
            u1 = float(np.mean(y_oos[idx_top]))
            u2 = float(np.mean(np.where(y_oos[idx_top] > 0, y_oos[idx_top], 2.0 * y_oos[idx_top])))
            trap_hit = float(np.mean(df["is_trap"].to_numpy()[idx_top]))
            row[f"{ename}_sr"] = round(u1, 4)
            row[f"{ename}_u2"] = round(u2, 4)
            row[f"{ename}_trap_rate"] = round(trap_hit, 3)
        topk_rows.append(row)

    # B) Bayesian loss-aversion lambda sweep
    lam_rows = []
    for lam in (0.5, 1.0, 1.5, 2.0):
        u_dep = np.where(y_oos > 0.0, y_oos, lam * y_oos)
        row = {"lambda": lam}
        for ename in encodings:
            act = np.zeros(len(df))
            for hold_sid in sids:
                tr_m = (df["sid"] != hold_sid).to_numpy()
                te_m = ~tr_m
                mu_p = float(np.mean(u_dep[tr_m & (y_bin == 1)]))
                mu_n = float(np.mean(u_dep[tr_m & (y_bin == 0)]))
                eu = probs_oos[ename][te_m] * mu_p + (1.0 - probs_oos[ename][te_m]) * mu_n
                act[te_m] = (eu > 0.0).astype(float)
            row[f"{ename}_voi"] = round(float(np.mean(act * u_dep)), 4)
            row[f"{ename}_ndep"] = int(act.sum())
        lam_rows.append(row)

    out["R4_1_VoI"] = {
        "topk": topk_rows,
        "lambda": lam_rows,
        "note": "Legacy un-resampled trap_avoid block retired; see R4_1_Verified_VoI with strict cluster-resampled labels.",
    }

    # C) Verified Unsupervised Monotone Trader Ranking (zero label/prior leakage)
    # Higher score = trader prefers strategy
    df_voi = df[["sid", "y_nontrap", "y_oos_pos", "oos_med_sr", "is_trap"]].copy()
    z_resid_cvar = znorm_series(df["rev_resid_cvar5_is_sr"])
    z_veto = znorm_series(df["S_Linf_4ax_tail"])
    mono_scores = {
        "L0_SingleCurve_Gross": df["gross_top_is_sr"].fillna(-9.0).to_numpy(dtype=np.float64),
        "L1_KV3D_Gross": df["gross_around_is_sr"].fillna(-9.0).to_numpy(dtype=np.float64),
        "L1_KV3D_Net": df["rev_net_aroundOf_is_sr"].fillna(-9.0).to_numpy(dtype=np.float64),
        "L2_2D_Resid_CVaR20": df["rev_resid_cvar5_is_sr"].fillna(-9.0).to_numpy(dtype=np.float64),
        "L3_ZeroFit_Veto": -df["S_Linf_4ax_tail"].fillna(0.0).to_numpy(dtype=np.float64),
        "L3_ResidCVaR_minus_Veto": z_resid_cvar - z_veto,
    }
    mono_out = {}
    k25 = int(round(0.25 * len(df)))
    for mname, sc_vec in mono_scores.items():
        df_voi[mname] = sc_vec
        safe_ci = cluster_boot_ci(df_voi, safe_auc_fn(mname, "y_nontrap"), n_boot=args.n_boot)
        oos_ci = cluster_boot_ci(df_voi, safe_auc_fn(mname, "y_oos_pos"), n_boot=args.n_boot)
        idx25 = np.argsort(sc_vec)[-k25:]
        mono_out[mname] = {
            "safe_auroc": safe_ci,
            "oos_auroc": oos_ci,
            "top25_oos_sr": float(np.mean(y_oos[idx25])),
            "top25_trap_rate": float(np.mean(df["is_trap"].to_numpy()[idx25])),
        }
        print(
            f"  [Monotone] {mname:24s} | Safe AUC: {safe_ci[0]:.4f} [{safe_ci[1]:.4f}, {safe_ci[2]:.4f}] | "
            f"OOS+ AUC: {oos_ci[0]:.4f} [{oos_ci[1]:.4f}, {oos_ci[2]:.4f}] | "
            f"Top25 SR: {mono_out[mname]['top25_oos_sr']:+.4f} | Trap%: {mono_out[mname]['top25_trap_rate']*100:5.2f}%"
        )

    def delta_auc_fn(c1, c2, y_col):
        def _fn(d):
            y = d[y_col].to_numpy()
            if len(np.unique(y)) < 2:
                return float("nan")
            return float(roc_auc_score(y, d[c1].to_numpy()) - roc_auc_score(y, d[c2].to_numpy()))
        return _fn

    mono_out["delta_L3Veto_vs_L1Gross_safe"] = cluster_boot_ci(
        df_voi, delta_auc_fn("L3_ZeroFit_Veto", "L1_KV3D_Gross", "y_nontrap"), n_boot=args.n_boot
    )
    mono_out["delta_L3Hybrid_vs_L1Gross_oos"] = cluster_boot_ci(
        df_voi, delta_auc_fn("L3_ResidCVaR_minus_Veto", "L1_KV3D_Gross", "y_oos_pos"), n_boot=args.n_boot
    )
    mono_out["delta_L3Hybrid_vs_L1Gross_safe"] = cluster_boot_ci(
        df_voi, delta_auc_fn("L3_ResidCVaR_minus_Veto", "L1_KV3D_Gross", "y_nontrap"), n_boot=args.n_boot
    )
    mono_out["delta_L2_vs_L1Gross_safe"] = cluster_boot_ci(
        df_voi, delta_auc_fn("L2_2D_Resid_CVaR20", "L1_KV3D_Gross", "y_nontrap"), n_boot=args.n_boot
    )
    mono_out["delta_L1Net_vs_L1Gross_oos"] = cluster_boot_ci(
        df_voi, delta_auc_fn("L1_KV3D_Net", "L1_KV3D_Gross", "y_oos_pos"), n_boot=args.n_boot
    )

    # D) 26-Fold LOSO Bayes-Optimal Agent (preserving full transparency on prior-shift artifact)
    loso_specs = {
        "L0_SingleCurve_Gross": ["gross_top_is_sr"],
        "L1_KV3D_Gross": ["gross_top_is_sr", "gross_around_is_sr"],
        "L1_KV3D_Net": ["rev_net_top_is_sr", "rev_net_aroundOf_is_sr", "area_raw_pos"],
        "L2_2D_Resid_CVaR20": ["rev_resid_cvar5_is_sr", "area_resid_pos", "area_rrs_pos", "bmi"],
        "L3_Full_4Axis_Veto": [
            "rev_resid_cvar5_is_sr", "area_resid_pos", "area_rrs_pos", "bmi",
            "F_exec", "F_regime", "S_Linf_4ax_tail",
        ],
    }
    loso_out = {}
    df_loso = df[["sid", "y_nontrap", "y_oos_pos"]].copy()
    for lname, cols in loso_specs.items():
        ps = np.zeros(len(df))
        po = np.zeros(len(df))
        for hold_sid in sids:
            tr_m = (df["sid"] != hold_sid).to_numpy()
            te_m = ~tr_m
            sc = StandardScaler()
            Xtr = sc.fit_transform(df.loc[tr_m, cols].fillna(0.0).to_numpy(dtype=np.float64))
            Xte = sc.transform(df.loc[te_m, cols].fillna(0.0).to_numpy(dtype=np.float64))
            clf_s = LogisticRegression(C=0.35, max_iter=500).fit(Xtr, y_nontrap[tr_m])
            clf_o = LogisticRegression(C=0.35, max_iter=500).fit(Xtr, y_bin[tr_m])
            ps[te_m] = clf_s.predict_proba(Xte)[:, 1]
            po[te_m] = clf_o.predict_proba(Xte)[:, 1]
        df_loso[f"{lname}_ps"] = ps
        df_loso[f"{lname}_po"] = po
        idx25 = np.argsort(po)[-k25:]
        loso_out[lname] = {
            "safe_auroc": cluster_boot_ci(df_loso, safe_auc_fn(f"{lname}_ps", "y_nontrap"), n_boot=args.n_boot),
            "oos_auroc": cluster_boot_ci(df_loso, safe_auc_fn(f"{lname}_po", "y_oos_pos"), n_boot=args.n_boot),
            "top25_oos_sr": float(np.mean(y_oos[idx25])),
            "top25_trap_rate": float(np.mean(df["is_trap"].to_numpy()[idx25])),
        }

    out["R4_1_Verified_VoI"] = {
        "monotone_unsupervised_trader": mono_out,
        "loso_bayes_rational_agent": loso_out,
    }

    # =========================================================================
    # R4-2: CVaR SELECTOR SENSITIVITY (alpha in {10%, 20%, 30%} x r in {1, 2, 3})
    # =========================================================================
    if has_grids:
        print("\n" + "=" * 78)
        print("R4-2: CVaR SELECTOR SENSITIVITY (alpha x radius on all 104 Residual Terrains)")
        print("=" * 78)
        sens_cvar = []
        for rad in (1, 2, 3):
            for alpha in (0.10, 0.20, 0.30):
                oos_srs, oos_w10s, is_w10s, around_oos = [], [], [], []
                for key in sorted(r1_sums.keys()):
                    sr_is = r1_grids[f"{key}__sr_is_resid"].astype(np.float64)
                    act_is = r1_grids[f"{key}__active_is"].astype(bool)
                    sr_oos = r1_grids[f"{key}__sr_oos_resid"].astype(np.float64)
                    act_oos = r1_grids[f"{key}__active_oos"].astype(bool)
                    H, W = sr_is.shape
                    if np.sum(act_is) < 10:
                        continue
                    cg = np.full((H, W), -np.inf)
                    for r in range(H):
                        for c in range(W):
                            if not act_is[r, c]:
                                continue
                            p = sr_is[max(0, r - rad):min(H, r + rad + 1), max(0, c - rad):min(W, c + rad + 1)]
                            pm = act_is[max(0, r - rad):min(H, r + rad + 1), max(0, c - rad):min(W, c + rad + 1)]
                            flat = np.sort(np.where(pm, p, -2.0).ravel())
                            k = max(1, int(math.ceil(alpha * len(flat))))
                            cg[r, c] = float(np.mean(flat[:k]))
                    ci = int(np.argmax(cg))
                    rc = (ci // W, ci % W)
                    oos_srs.append(float(sr_oos[rc]) if np.isfinite(sr_oos[rc]) else -2.0)
                    r0, r1 = max(0, rc[0] - 2), min(H, rc[0] + 3)
                    c0, c1 = max(0, rc[1] - 2), min(W, rc[1] + 3)
                    f_is = np.sort(np.where(act_is[r0:r1, c0:c1], sr_is[r0:r1, c0:c1], -1.5).ravel())
                    f_oos = np.sort(np.where(act_oos[r0:r1, c0:c1], sr_oos[r0:r1, c0:c1], -1.5).ravel())
                    k10 = max(1, int(math.ceil(0.10 * len(f_is))))
                    is_w10s.append(float(np.mean(f_is[:k10])))
                    oos_w10s.append(float(np.mean(f_oos[:k10])))
                    around_oos.append(r1_sums[key]["selectors"]["rev_resid"]["aroundOf"]["oos_sr"])
                sens_cvar.append({
                    "radius": rad, "window": f"{2*rad+1}x{2*rad+1}", "alpha_pct": int(alpha * 100),
                    "oos_sr": round(float(np.nanmean(oos_srs)), 4),
                    "lift_vs_aroundOf": round(float(np.nanmean(np.array(oos_srs) - np.array(around_oos))), 4),
                    "is_w10_sr": round(float(np.nanmean(is_w10s)), 4),
                    "oos_w10_sr": round(float(np.nanmean(oos_w10s)), 4),
                })
        print(pd.DataFrame(sens_cvar).to_string(index=False))
        out["R4_2_CVaR_Sensitivity"] = sens_cvar

        # =====================================================================
        # R4-3: 3D RAYCAST OCCLUSION SENSITIVITY ACROSS ELEVATION ANGLES
        # =====================================================================
        print("\n" + "=" * 78)
        print("R4-3: 3D PERSPECTIVE OCCLUSION SENSITIVITY (theta in {20, 30, 45, 60} deg)")
        print("=" * 78)
        angle_rows = []
        for elev in (20.0, 30.0, 45.0, 60.0):
            occ_all_list, occ_cat_list = [], []
            el = math.radians(elev)
            az = math.radians(45.0)
            cam_dist = 3.2
            z_scale = 0.65
            cx = cam_dist * math.cos(el) * math.cos(az)
            cy = cam_dist * math.cos(el) * math.sin(az)
            cz = cam_dist * math.sin(el) + 0.35 * z_scale
            d_near = math.sqrt((cx - 1.0)**2 + (cy - 1.0)**2 + cz**2)
            d_far = math.sqrt((cx + 1.0)**2 + (cy + 1.0)**2 + cz**2)
            dist_ratio = (d_far / d_near) ** 2
            t_vals = np.linspace(0.05, 0.95, 36)
            for key in sorted(r1_sums.keys()):
                sr = r1_grids[f"{key}__sr_is_net"].astype(np.float64)
                act = r1_grids[f"{key}__active_is"].astype(bool)
                H, W = sr.shape
                if np.sum(act) < 15:
                    continue
                v_abs = max(float(np.percentile(np.abs(sr[act]), 98)), 0.5)
                Z_grid = np.clip((np.where(act, sr, -v_abs) + v_abs) / (2.0 * v_abs), 0.0, 1.0) * z_scale
                xs = np.linspace(-1.0, 1.0, W)
                ys = np.linspace(-1.0, 1.0, H)
                occ = np.zeros((H, W), dtype=bool)
                for r in range(H):
                    py = ys[r]
                    for c in range(W):
                        px = xs[c]
                        pz = Z_grid[r, c]
                        vx, vy, vz = cx - px, cy - py, cz - pz
                        for t in t_vals:
                            rx = px + t * vx
                            ry = py + t * vy
                            if rx < -1.0 or rx > 1.0 or ry < -1.0 or ry > 1.0:
                                break
                            rz = pz + t * vz
                            fc = (rx + 1.0) * 0.5 * (W - 1)
                            fr = (ry + 1.0) * 0.5 * (H - 1)
                            if abs(fr - r) < 0.85 and abs(fc - c) < 0.85:
                                continue
                            c0 = int(math.floor(fc))
                            r0 = int(math.floor(fr))
                            c1 = min(W - 1, c0 + 1)
                            r1 = min(H - 1, r0 + 1)
                            dc = fc - c0
                            dr = fr - r0
                            hs = (
                                (1 - dr) * (1 - dc) * Z_grid[r0, c0]
                                + (1 - dr) * dc * Z_grid[r0, c1]
                                + dr * (1 - dc) * Z_grid[r1, c0]
                                + dr * dc * Z_grid[r1, c1]
                            )
                            if hs > rz + 0.008:
                                occ[r, c] = True
                                break
                cat = (~act) | (sr < -0.5)
                occ_all_list.append(float(np.mean(occ)))
                if np.sum(cat) >= 5:
                    occ_cat_list.append(float(np.sum(occ & cat) / np.sum(cat)))
            angle_rows.append({
                "elev_deg": elev,
                "area_distortion_x": round(dist_ratio, 2),
                "occ_all_pct": round(float(np.mean(occ_all_list)) * 100, 1),
                "occ_cat_cliff_pct": round(float(np.mean(occ_cat_list)) * 100, 1),
            })
        print(pd.DataFrame(angle_rows).to_string(index=False))
        out["R4_3_Camera_Sensitivity"] = angle_rows

    # =========================================================================
    # R4-4: NON-COMPENSATORY L_p CURVE (p in {1 signed, 1+, 1.5, 2, 3, 4, 8, inf})
    # =========================================================================
    print("\n" + "=" * 78)
    print("R4-4: NON-COMPENSATORY L_p NORM SENSITIVITY CURVE (4-Axis Zero-Fit)")
    print("=" * 78)
    axes_cols = ["F_param", "F_code", "F_exec", "F_regime"]
    Z = np.column_stack([(df[c].to_numpy() - df[c].mean()) / df[c].std() for c in axes_cols])
    lp_rows = []
    for p_lbl, p_val in [
        ("1.0 (signed L1)", 1.0),
        ("1.0 (pos L1+)", 1.01),
        ("1.5", 1.5),
        ("2.0", 2.0),
        ("3.0", 3.0),
        ("4.0", 4.0),
        ("8.0", 8.0),
        ("inf (raw max)", np.inf),
        ("inf (rectified max+)", -np.inf),
    ]:
        if p_lbl == "1.0 (signed L1)":
            sc = np.mean(Z, axis=1)
        elif p_lbl == "inf (raw max)":
            sc = np.max(Z, axis=1)
        elif p_lbl == "inf (rectified max+)":
            sc = np.max(np.maximum(Z, 0.0), axis=1)
        else:
            pw = 1.0 if p_val == 1.01 else p_val
            sc = (np.mean(np.maximum(Z, 0.0) ** pw, axis=1)) ** (1.0 / pw)
        au_t = float(roc_auc_score(df["y_trap"], sc))
        au_c = float(roc_auc_score(df["y_collapse"], sc))
        lp_rows.append({"p": p_lbl, "trap_auroc": round(au_t, 4), "collapse_auroc": round(au_c, 4)})
    print(pd.DataFrame(lp_rows).to_string(index=False))
    out["R4_4_Lp_Sensitivity"] = lp_rows

    # =========================================================================
    # R5: PEER-REVIEW EMPIRICAL AUDITS (ZERO-LEAKAGE & PHYSICALLY-ANCHORED VETO)
    # =========================================================================
    print("\n" + "=" * 78)
    print("R5: PEER-REVIEW AUDITS (DYNAMIC F_CODE, FOLD-CAUSAL LOSO, PHYSICAL VETO)")
    print("=" * 78)
    r5 = {}

    # 5.1 Pure Dynamic F_code (removing refuted static filter_depth)
    F_dyn = compute_axes_from_reference(df, df, include_filter_depth=False)
    Z_dyn = (F_dyn - F_dyn.mean(axis=0)) / F_dyn.std(axis=0)
    C_dyn = np.corrcoef(F_dyn, rowvar=False)
    ev_dyn = np.maximum(np.linalg.eigvalsh(C_dyn), 1e-12)
    pe_dyn = ev_dyn / np.sum(ev_dyn)
    reff_dyn = float(math.exp(-np.sum(pe_dyn * np.log(pe_dyn))))
    df_r5 = df[["sid", "y_trap", "y_collapse", "rev_net_top_is_sr"]].copy()
    df_r5["F_code_orig"] = df["F_code"].to_numpy()
    df_r5["F_code_dyn"] = F_dyn[:, 1]
    df_r5["Linf4_rect_orig"] = np.max(np.maximum(Z, 0.0), axis=1)
    df_r5["Linf4_rect_dyn"] = np.max(np.maximum(Z_dyn, 0.0), axis=1)
    df_r5["L4pos_dyn"] = (np.mean(np.maximum(Z_dyn, 0.0) ** 4.0, axis=1)) ** 0.25

    r5["pure_dynamic_F_code"] = {
        "r_eff_dynamic_4axis": round(reff_dyn, 4),
        "F_code_orig_trap_auroc": cluster_boot_ci(df_r5, safe_auc_fn("F_code_orig", "y_trap"), n_boot=args.n_boot),
        "F_code_dyn_trap_auroc": cluster_boot_ci(df_r5, safe_auc_fn("F_code_dyn", "y_trap"), n_boot=args.n_boot),
        "F_code_dyn_collapse_auroc": cluster_boot_ci(df_r5, safe_auc_fn("F_code_dyn", "y_collapse"), n_boot=args.n_boot),
        "Linf4_rect_orig_trap_auroc": cluster_boot_ci(df_r5, safe_auc_fn("Linf4_rect_orig", "y_trap"), n_boot=args.n_boot),
        "Linf4_rect_dyn_trap_auroc": cluster_boot_ci(df_r5, safe_auc_fn("Linf4_rect_dyn", "y_trap"), n_boot=args.n_boot),
        "L4pos_dyn_trap_auroc": cluster_boot_ci(df_r5, safe_auc_fn("L4pos_dyn", "y_trap"), n_boot=args.n_boot),
    }
    print(
        f"  Pure dynamic F_code: Trap AUC {r5['pure_dynamic_F_code']['F_code_orig_trap_auroc'][0]:.4f} -> "
        f"{r5['pure_dynamic_F_code']['F_code_dyn_trap_auroc'][0]:.4f} | "
        f"Linf4_rect: {r5['pure_dynamic_F_code']['Linf4_rect_orig_trap_auroc'][0]:.4f} -> "
        f"{r5['pure_dynamic_F_code']['Linf4_rect_dyn_trap_auroc'][0]:.4f} | r_eff={reff_dyn:.4f}"
    )

    # 5.2 Strict Fold-Causal LOSO Standardization & Regular-Only Reference Calibration
    p_causal_orig = np.zeros(len(df))
    p_causal_dyn = np.zeros(len(df))
    linf_fold_causal = np.zeros(len(df))
    for hold_sid in sids:
        tr_m = (df["sid"] != hold_sid).to_numpy()
        te_m = ~tr_m
        F_tr = compute_axes_from_reference(df.loc[tr_m], df.loc[tr_m], include_filter_depth=True)
        F_te = compute_axes_from_reference(df.loc[te_m], df.loc[tr_m], include_filter_depth=True)
        sc = StandardScaler().fit(F_tr)
        Z_tr = sc.transform(F_tr)
        Z_te = sc.transform(F_te)
        clf = LogisticRegression(C=0.5, max_iter=500).fit(Z_tr, df.loc[tr_m, "y_trap"].to_numpy())
        p_causal_orig[te_m] = clf.predict_proba(Z_te)[:, 1]
        linf_fold_causal[te_m] = np.max(np.maximum(Z_te, 0.0), axis=1)

        F_tr_d = compute_axes_from_reference(df.loc[tr_m], df.loc[tr_m], include_filter_depth=False)
        F_te_d = compute_axes_from_reference(df.loc[te_m], df.loc[tr_m], include_filter_depth=False)
        sc_d = StandardScaler().fit(F_tr_d)
        clf_d = LogisticRegression(C=0.5, max_iter=500).fit(sc_d.transform(F_tr_d), df.loc[tr_m, "y_trap"].to_numpy())
        p_causal_dyn[te_m] = clf_d.predict_proba(sc_d.transform(F_te_d))[:, 1]

    # Regular-only reference cohort calibration (mean/std from N=76 non-trap strategies only)
    df_reg_ref = df[~df["is_trap"]]
    F_reg_ref = compute_axes_from_reference(df, df_reg_ref, include_filter_depth=False)
    F_reg_base = compute_axes_from_reference(df_reg_ref, df_reg_ref, include_filter_depth=False)
    Z_reg_ref = (F_reg_ref - F_reg_base.mean(axis=0)) / F_reg_base.std(axis=0)

    df_r5["loso_causal_orig"] = p_causal_orig
    df_r5["loso_causal_dyn"] = p_causal_dyn
    df_r5["linf_fold_causal"] = linf_fold_causal
    df_r5["linf_reg_only_dyn"] = np.max(np.maximum(Z_reg_ref, 0.0), axis=1)
    r5["strict_fold_causal_standardization"] = {
        "loso_logistic_transductive_ref": round(float(roc_auc_score(df["y_trap"], df["loso_trap_4ax"])), 4),
        "loso_logistic_fold_causal_orig": cluster_boot_ci(df_r5, safe_auc_fn("loso_causal_orig", "y_trap"), n_boot=args.n_boot),
        "loso_logistic_fold_causal_dyn": cluster_boot_ci(df_r5, safe_auc_fn("loso_causal_dyn", "y_trap"), n_boot=args.n_boot),
        "linf4_fold_causal_orig": cluster_boot_ci(df_r5, safe_auc_fn("linf_fold_causal", "y_trap"), n_boot=args.n_boot),
        "linf4_regular_cohort_ref_dyn": cluster_boot_ci(df_r5, safe_auc_fn("linf_reg_only_dyn", "y_trap"), n_boot=args.n_boot),
    }
    print(
        f"  Fold-causal LOSO Logistic: transductive={r5['strict_fold_causal_standardization']['loso_logistic_transductive_ref']:.4f} | "
        f"fold-causal orig={r5['strict_fold_causal_standardization']['loso_logistic_fold_causal_orig'][0]:.4f} | "
        f"fold-causal dyn={r5['strict_fold_causal_standardization']['loso_logistic_fold_causal_dyn'][0]:.4f}"
    )

    # 5.3 Physically-Anchored Single-Strategy Dimensionless Veto (Zero Cohort Standardization!)
    # Every denominator is a fixed, physically meaningful single-strategy failure threshold:
    #   P_exec   = mean(flip_rate / 0.30, boot_prob_neg / 0.50, clip(stress_drop / 0.50, 0, 3))
    #   P_regime = mean(bmi / 0.60, max(0, 0.15 - area_rrs_pos) / 0.15)
    #   P_param  = roughness / 0.50
    #   P_code   = mean(code_sr_sens / 1.0, code_beh_sens / 0.50)
    flip = df["flip_rate"].fillna(0.0).to_numpy(dtype=np.float64)
    sdrop = np.clip(df["stress_drop"].fillna(0.0).to_numpy(dtype=np.float64), 0.0, 1.5)
    bneg = df["boot_prob_neg"].fillna(0.5).to_numpy(dtype=np.float64)
    bmi = df["bmi"].fillna(0.0).to_numpy(dtype=np.float64)
    rrs = df["area_rrs_pos"].fillna(0.0).to_numpy(dtype=np.float64)
    rough = df["roughness"].fillna(0.0).to_numpy(dtype=np.float64)
    c_sr = df["code_sr_sens"].fillna(0.0).to_numpy(dtype=np.float64)
    c_beh = df["code_beh_sens"].fillna(0.0).to_numpy(dtype=np.float64)

    P_exec = (flip / 0.30 + bneg / 0.50 + sdrop / 0.50) / 3.0
    P_regime = (bmi / 0.60 + np.maximum(0.0, 0.15 - rrs) / 0.15) / 2.0
    P_param = rough / 0.50
    P_code = (c_sr / 1.0 + c_beh / 0.50) / 2.0

    df_r5["raw_neg_is_sr"] = -df["rev_net_top_is_sr"].fillna(0.0).to_numpy(dtype=np.float64)
    df_r5["phys_exec"] = P_exec
    df_r5["phys_regime"] = P_regime
    df_r5["phys_max_exec_regime"] = np.maximum(P_exec, P_regime)
    df_r5["phys_4ax_linf"] = np.maximum.reduce([P_param, P_code, P_exec, P_regime])

    subsets = {
        "all_104": df_r5,
        "is_gt_0": df_r5[df_r5["rev_net_top_is_sr"] > 0.0].copy(),
        "is_gt_0_5": df_r5[df_r5["rev_net_top_is_sr"] > 0.5].copy(),
    }
    phys_scores = ["raw_neg_is_sr", "phys_max_exec_regime", "phys_regime", "phys_exec", "phys_4ax_linf"]
    phys_out = {
        "formula": {
            "P_exec": "(flip_rate/0.30 + boot_prob_neg/0.50 + clip(stress_drop,0,1.5)/0.50) / 3",
            "P_regime": "(bmi/0.60 + max(0, 0.15 - area_rrs_pos)/0.15) / 2",
            "P_param": "roughness / 0.50",
            "P_code": "(code_sr_sens/1.0 + code_beh_sens/0.50) / 2",
            "Veto_ExecRegime": "max(P_exec, P_regime)",
        },
        "subset_counts": {k: {"n": int(len(v)), "n_traps": int(v["y_trap"].sum())} for k, v in subsets.items()},
        "scores": {},
        "deltas_ER_vs_RawNegIS": {},
    }
    for sname in phys_scores:
        phys_out["scores"][sname] = {
            "trap_all_104": cluster_boot_ci(subsets["all_104"], safe_auc_fn(sname, "y_trap"), n_boot=args.n_boot),
            "trap_is_gt_0": cluster_boot_ci(subsets["is_gt_0"], safe_auc_fn(sname, "y_trap"), n_boot=args.n_boot),
            "trap_is_gt_0_5": cluster_boot_ci(subsets["is_gt_0_5"], safe_auc_fn(sname, "y_trap"), n_boot=args.n_boot),
            "collapse_all_104": cluster_boot_ci(subsets["all_104"], safe_auc_fn(sname, "y_collapse"), n_boot=args.n_boot),
        }
        sc_res = phys_out["scores"][sname]
        print(
            f"  [PhysVeto] {sname:22s} | All:{sc_res['trap_all_104'][0]:.4f} | "
            f"IS>0:{sc_res['trap_is_gt_0'][0]:.4f} | IS>0.5:{sc_res['trap_is_gt_0_5'][0]:.4f} | "
            f"Coll:{sc_res['collapse_all_104'][0]:.4f}"
        )

    for sub_k, sub_df in subsets.items():
        phys_out["deltas_ER_vs_RawNegIS"][f"trap_{sub_k}"] = cluster_boot_ci(
            sub_df, delta_auc_fn("phys_max_exec_regime", "raw_neg_is_sr", "y_trap"), n_boot=args.n_boot
        )
    phys_out["deltas_ER_vs_RawNegIS"]["collapse_all_104"] = cluster_boot_ci(
        subsets["all_104"], delta_auc_fn("phys_max_exec_regime", "raw_neg_is_sr", "y_collapse"), n_boot=args.n_boot
    )
    r5["physically_anchored_single_strategy_veto"] = phys_out

    # 5.4 BMI Fisher Exact Test on Green Raw Plateaus (area_raw_pos >= 0.30)
    green = df[df["area_raw_pos"] >= 0.30]
    hi = green[green["bmi"] > 0.60]
    lo = green[green["bmi"] <= 0.60]
    hi_col = int((hi["oos_med_sr"] < 0).sum())
    lo_col = int((lo["oos_med_sr"] < 0).sum())
    or_val, p_val = fisher_exact([[hi_col, len(hi) - hi_col], [lo_col, len(lo) - lo_col]])
    r5["bmi_fisher_exact"] = {
        "n_green": int(len(green)),
        "high_bmi_collapsed": hi_col,
        "high_bmi_total": int(len(hi)),
        "high_bmi_rate": round(hi_col / len(hi), 4),
        "low_bmi_collapsed": lo_col,
        "low_bmi_total": int(len(lo)),
        "low_bmi_rate": round(lo_col / len(lo), 4),
        "odds_ratio": round(float(or_val), 4),
        "fisher_p_two_sided": round(float(p_val), 4),
    }
    print(f"  BMI Fisher exact: Hi={hi_col}/{len(hi)} vs Lo={lo_col}/{len(lo)}, OR={or_val:.4f}, p={p_val:.4f}")

    # 5.5 Concrete Counterexamples Ledger
    reg_fp = df[(~df["is_trap"]) & (df["oos_med_sr"] > 0)].sort_values("S_Linf_4ax_tail", ascending=False).head(5)
    trap_fn = df[df["is_trap"]].sort_values("S_Linf_4ax_tail", ascending=True).head(5)
    r5["counterexamples"] = {
        "false_positive_regular_oos_winners": [
            {
                "key": str(r["key"]),
                "oos_med_sr": round(float(r["oos_med_sr"]), 4),
                "is_top_sr": round(float(r["rev_net_top_is_sr"]), 4),
                "S_Linf_4ax_tail": round(float(r["S_Linf_4ax_tail"]), 4),
                "veto_axis": str(r["veto_axis"]),
                "phys_exec_regime": round(float(df_r5.loc[idx, "phys_max_exec_regime"]), 4),
            }
            for idx, r in reg_fp.iterrows()
        ],
        "false_negative_missed_traps": [
            {
                "key": str(r["key"]),
                "oos_med_sr": round(float(r["oos_med_sr"]), 4),
                "is_top_sr": round(float(r["rev_net_top_is_sr"]), 4),
                "S_Linf_4ax_tail": round(float(r["S_Linf_4ax_tail"]), 4),
                "veto_axis": str(r["veto_axis"]),
                "phys_exec_regime": round(float(df_r5.loc[idx, "phys_max_exec_regime"]), 4),
            }
            for idx, r in trap_fn.iterrows()
        ],
    }

    out["R5_PeerReview_Audits"] = r5
    out["elapsed_sec"] = round(time.time() - t0, 2)

    out_path = out_dir / "round4_analysis.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
    print(f"\nRound 4 + Peer-Review Audits completed cleanly in {time.time() - t0:.1f}s -> {out_path}")


if __name__ == "__main__":
    main()
