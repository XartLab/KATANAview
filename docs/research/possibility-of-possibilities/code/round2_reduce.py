"""
Round 2 Reduce & Rigorous Statistical Analysis (C5, C6, C7)
- Merges all 104 pairs + 32 3D cubes from worker shards under POP_SHARD_DIR
- Evaluates C5 (CBDI, LOGO vs exact Shapley, AST filter depth controlling for log(trades))
- Evaluates C6 (4-Axis Fragility Tensor: effective rank r_eff, max VIF, Leave-One-Strategy-Out CV AUROC)
- Evaluates C7 (Masked Hybrid vs sweepOrder vs Sobol-QMC vs RBF-GP at B=64/96/128, Voronoi bias, 3D Active Subspace)
"""
import json
import math
import os
import shutil
import numpy as np
import pandas as pd
from scipy import stats
from sklearn.metrics import roc_auc_score
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

SCRATCH = os.environ.get("POP_WORK_DIR", "./work_data")
SHARD_DIR = os.environ.get("POP_SHARD_DIR", os.path.join(SCRATCH, "shards_round2"))


def cluster_boot_ci(df, func, cluster_col="sid", n_boot=2000, seed=2026):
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


def partial_spearman(x, y, z):
    """Rank-based partial correlation of x and y controlling for z."""
    m = np.isfinite(x) & np.isfinite(y) & np.isfinite(z)
    if np.sum(m) < 8:
        return np.nan
    rx = stats.rankdata(x[m])
    ry = stats.rankdata(y[m])
    rz = stats.rankdata(z[m])
    # Regress rx and ry on rz
    A = np.column_stack([np.ones(len(rz)), rz])
    ex = rx - A @ np.linalg.lstsq(A, rx, rcond=None)[0]
    ey = ry - A @ np.linalg.lstsq(A, ry, rcond=None)[0]
    if np.std(ex) < 1e-12 or np.std(ey) < 1e-12:
        return np.nan
    return float(np.corrcoef(ex, ey)[0, 1])


def safe_auroc(yt, ys):
    m = np.isfinite(ys)
    yt = np.asarray(yt)[m]
    ys = np.asarray(ys)[m]
    if len(np.unique(yt)) < 2:
        return np.nan
    return float(roc_auc_score(yt, ys))


def main():
    res_by_key = {}
    cubes = {}
    for sub in sorted(os.listdir(SHARD_DIR)):
        p = os.path.join(SHARD_DIR, sub, "round2_shard.json")
        if os.path.exists(p):
            d = json.load(open(p))
            for r in d["results"]:
                res_by_key[r["key"]] = r
            for c3 in d["cubes_3d"]:
                cubes[f"{c3['sid']}__{c3['sym']}"] = c3

    r2_list = [res_by_key[k] for k in sorted(res_by_key.keys())]
    cube_list = [cubes[k] for k in sorted(cubes.keys())]
    print(f"=== ROUND 2 MERGE AUDIT: {len(r2_list)}/104 pairs, {len(cube_list)}/32 3D cubes ===")
    assert len(r2_list) == 104, f"Expected 104, got {len(r2_list)}"

    with open(os.path.join(SCRATCH, "round2_raw.json"), "w") as f:
        json.dump({"results": r2_list, "cubes_3d": cube_list}, f)
    shutil.rmtree(SHARD_DIR, ignore_errors=True)

    df1 = pd.read_csv(os.path.join(SCRATCH, "round1_table.csv"))
    r2_map = {r["key"]: r for r in r2_list}

    # Build unified dataframe
    rows = []
    perturb_all = []
    logo_all = []
    for _, row1 in df1.iterrows():
        key = row1["key"]
        r2 = r2_map[key]
        c5 = r2["c5"]
        c6 = r2["c6_path"]
        rec = dict(row1)
        rec["roughness"] = r2["roughness"]
        rec["filter_depth"] = c5["ast"]["filter_depth"]
        rec["ast_complexity"] = c5["ast"]["ast_complexity"]
        rec["n_lines"] = c5["ast"]["n_lines"]
        rec["rho_text_beh"] = c5["rho_text_beh"]
        rec["cbdi"] = c5["cbdi"]
        rec["code_sr_sens"] = c5["code_sr_sensitivity"]
        rec["code_beh_sens"] = c5["code_beh_sensitivity"]
        rec["stress_drop"] = c6["stress_drop"]
        rec["phase_iqr"] = c6["phase_iqr"]
        rec["phase_range"] = c6["phase_range"]
        rec["boot_p05_sr"] = c6["boot_p05_sr"]
        rec["boot_prob_neg"] = c6["boot_prob_neg"]
        rec["boot_iqr"] = c6["boot_iqr"]
        rows.append(rec)

        for pr in c5["perturbations"]:
            perturb_all.append({
                "key": key, "sid": row1["sid"], "sym": row1["sym"],
                "kind": pr["kind"], "text_diff": pr["text_diff"],
                "d_corr": pr["d_corr"], "d_pos": pr["d_pos"], "d_sr": pr["d_sr"]
            })
        if c5["logo_shapley"] is not None:
            ls = c5["logo_shapley"]
            for cl in ls["clauses"]:
                logo_all.append({
                    "sym": row1["sym"], "full_is_sr": ls["full_is_sr"], "full_oos_sr": ls["full_oos_sr"],
                    "base_is_sr": ls["base_no_guards_is_sr"], "base_oos_sr": ls["base_no_guards_oos_sr"],
                    **cl
                })

    df = pd.DataFrame(rows)
    df_p = pd.DataFrame(perturb_all)
    df_logo = pd.DataFrame(logo_all)
    out_json = {}

    # =========================================================================
    # C5: PINE AST PERTURBATION ALGEBRA, CBDI, LOGO+SHAPLEY, AST DEPTH
    # =========================================================================
    print("\n" + "=" * 78)
    print("C5: PINE AST PERTURBATION ALGEBRA, CBDI, LOGO+SHAPLEY & AST DEPTH")
    print("=" * 78)
    # Global Spearman between text_diff and d_corr / d_pos across all 624 perturbations
    rho_all_corr = cluster_boot_ci(df_p, lambda d: stats.spearmanr(d["text_diff"], d["d_corr"]).statistic)
    rho_all_pos = cluster_boot_ci(df_p, lambda d: stats.spearmanr(d["text_diff"], d["d_pos"]).statistic)
    mean_cbdi = cluster_boot_ci(df, lambda d: np.mean(d["cbdi"]))
    print(f"Pooled (624 AST perturbations) Spearman(text_diff, d_corr): {rho_all_corr[0]:+.3f} [95% CI: {rho_all_corr[1]:+.3f}, {rho_all_corr[2]:+.3f}]  (Pre-reg |rho|<0.35)")
    print(f"Pooled (624 AST perturbations) Spearman(text_diff, d_pos) : {rho_all_pos[0]:+.3f} [95% CI: {rho_all_pos[1]:+.3f}, {rho_all_pos[2]:+.3f}]")
    print(f"Mean per-strategy CBDI (0=aligned, 1=distorted)           : {mean_cbdi[0]:.3f} [95% CI: {mean_cbdi[1]:.3f}, {mean_cbdi[2]:.3f}]")

    print("\nPerturbation Spectrum by Typed AST Mutation Class (mean across 104 pairs):")
    p_grp = df_p.groupby("kind").agg(
        text_diff=("text_diff", "mean"),
        d_corr=("d_corr", "mean"),
        d_pos=("d_pos", "mean"),
        d_sr=("d_sr", "mean"),
    ).sort_values("d_corr")
    print(p_grp.round(4).to_string())

    print("\nLOGO vs Exact 2^4 Shapley Guard Attribution on trap_overfit_multifilter (mean across 4 symbols):")
    logo_grp = df_logo.groupby("guard").agg(
        logo_is=("logo_is_sr", "mean"),
        logo_oos=("logo_oos_sr", "mean"),
        shap_is=("shapley_is_sr", "mean"),
        shap_oos=("shapley_oos_sr", "mean"),
        tr_jump_pct=("turnover_jump_pct", "mean"),
    )
    print(logo_grp.round(3).to_string())
    print("Per-symbol full vs no-guards on trap_overfit_multifilter:")
    sym_ov = df_logo.groupby("sym")[["full_is_sr", "base_is_sr", "full_oos_sr", "base_oos_sr"]].first()
    print(sym_ov.round(3).to_string())
    # Correlation between LOGO and exact Shapley across all 16 (sym x guard) attributions
    r_logo_shap_is = float(stats.spearmanr(df_logo["logo_is_sr"], df_logo["shapley_is_sr"]).statistic)
    r_logo_shap_oos = float(stats.spearmanr(df_logo["logo_oos_sr"], df_logo["shapley_oos_sr"]).statistic)
    print(f"LOGO vs Exact Shapley rank agreement: IS rho = {r_logo_shap_is:+.3f}, OOS rho = {r_logo_shap_oos:+.3f}")

    # AST filter depth vs terrain roughness & IS->OOS decay controlling for log(trades)
    df["log_trades"] = np.log1p(df["med_trades_is"].clip(lower=0))
    df["sr_decay"] = df["rev_net_top_is_sr"] - df["rev_net_top_oos_sr"]
    r_ast_rough_raw = cluster_boot_ci(df, lambda d: stats.spearmanr(d["filter_depth"], d["roughness"]).statistic)
    r_ast_rough_part = cluster_boot_ci(df, lambda d: partial_spearman(d["filter_depth"].to_numpy(), d["roughness"].to_numpy(), d["log_trades"].to_numpy()))
    r_ast_decay_raw = cluster_boot_ci(df, lambda d: stats.spearmanr(d["filter_depth"], d["sr_decay"]).statistic)
    r_ast_decay_part = cluster_boot_ci(df, lambda d: partial_spearman(d["filter_depth"].to_numpy(), d["sr_decay"].to_numpy(), d["log_trades"].to_numpy()))
    print(f"\nAST Filter Depth vs Terrain Roughness: raw rho = {r_ast_rough_raw[0]:+.3f} [{r_ast_rough_raw[1]:+.3f}, {r_ast_rough_raw[2]:+.3f}] | partial (ctrl log_trades) = {r_ast_rough_part[0]:+.3f} [{r_ast_rough_part[1]:+.3f}, {r_ast_rough_part[2]:+.3f}]")
    print(f"AST Filter Depth vs IS->OOS SR Decay : raw rho = {r_ast_decay_raw[0]:+.3f} [{r_ast_decay_raw[1]:+.3f}, {r_ast_decay_raw[2]:+.3f}] | partial (ctrl log_trades) = {r_ast_decay_part[0]:+.3f} [{r_ast_decay_part[1]:+.3f}, {r_ast_decay_part[2]:+.3f}]")

    out_json["C5"] = {
        "rho_text_dcorr": rho_all_corr, "rho_text_dpos": rho_all_pos, "mean_cbdi": mean_cbdi,
        "logo_shapley_rho_is": r_logo_shap_is, "logo_shapley_rho_oos": r_logo_shap_oos,
        "ast_rough_raw": r_ast_rough_raw, "ast_rough_partial": r_ast_rough_part,
        "ast_decay_raw": r_ast_decay_raw, "ast_decay_partial": r_ast_decay_part,
    }

    # =========================================================================
    # C6: 4-AXIS FRAGILITY TENSOR (NON-REDUNDANCY + STRICT LOSO-CV OOS LIFT)
    # =========================================================================
    print("\n" + "=" * 78)
    print("C6: 4-AXIS FRAGILITY TENSOR (r_eff, VIF, & LEAVE-ONE-STRATEGY-OUT CV AUROC)")
    print("=" * 78)
    def znorm(s):
        v = pd.to_numeric(s, errors="coerce").fillna(np.nanmedian(s)).to_numpy(dtype=np.float64)
        sd = np.std(v)
        return (v - np.mean(v)) / (sd if sd > 1e-12 else 1.0)

    # Strictly IS-only features for each of the 4 fragility axes (higher = MORE fragile!)
    # Axis 1: Parameter/Topology Fragility
    df["F_param"] = (
        znorm(df["rev_net_top_is_sr"] - df["rev_net_cvar5_is_nb_worst10_sr"]) +
        znorm(df["roughness"]) +
        znorm(1.0 - df["area_raw_pos"])
    ) / 3.0
    # Axis 2: Code Fragility
    df["F_code"] = (
        znorm(df["code_sr_sens"]) +
        znorm(df["code_beh_sens"]) +
        znorm(df["filter_depth"])
    ) / 3.0
    # Axis 3: Execution & Path Fragility (friction flip + DT gap + stress drop + start-date phase IQR + block-boot prob_neg)
    df["F_exec"] = (
        znorm(df["flip_rate"].fillna(0.0)) +
        znorm(df["dt_sr_gap"]) +
        znorm(df["stress_drop"]) +
        znorm(df["phase_iqr"]) +
        znorm(df["boot_prob_neg"])
    ) / 5.0
    # Axis 4: Regime & Beta-Mirage Fragility (BMI + residual RRS gap + 1 - area_rrs_pos + negative skew guard)
    df["F_regime"] = (
        znorm(df["bmi"]) +
        znorm(df["dsr_resid_pabi_sr_is_resid"] - df["dsr_resid_pabi_rrs_is"]) +
        znorm(1.0 - df["area_rrs_pos"])
    ) / 3.0

    axes_cols = ["F_param", "F_code", "F_exec", "F_regime"]
    F_mat = df[axes_cols].to_numpy(dtype=np.float64)
    F_corr = np.corrcoef(F_mat, rowvar=False)
    evals = np.maximum(np.linalg.eigvalsh(F_corr), 1e-12)
    p_e = evals / np.sum(evals)
    r_eff = float(math.exp(-np.sum(p_e * np.log(p_e))))
    # VIF = diagonal of inverse correlation matrix
    vifs = np.diag(np.linalg.inv(F_corr))
    max_vif = float(np.max(vifs))

    # Bootstrap CI for r_eff and max_vif
    def calc_reff(d):
        C = np.corrcoef(d[axes_cols].to_numpy(dtype=np.float64), rowvar=False)
        ev = np.maximum(np.linalg.eigvalsh(C), 1e-12)
        pe = ev / np.sum(ev)
        return float(math.exp(-np.sum(pe * np.log(pe))))
    def calc_maxvif(d):
        C = np.corrcoef(d[axes_cols].to_numpy(dtype=np.float64), rowvar=False)
        return float(np.max(np.diag(np.linalg.pinv(C))))

    reff_ci = cluster_boot_ci(df, calc_reff)
    vif_ci = cluster_boot_ci(df, calc_maxvif)
    print("4-Axis Correlation Matrix:")
    print(pd.DataFrame(F_corr, index=axes_cols, columns=axes_cols).round(3).to_string())
    print(f"Effective Rank r_eff : {reff_ci[0]:.3f} / 4.000 [95% CI: {reff_ci[1]:.3f}, {reff_ci[2]:.3f}]  (Pre-reg >= 2.60)")
    print(f"Axis VIFs            : {dict(zip(axes_cols, [round(float(v), 3) for v in vifs]))} | max VIF = {vif_ci[0]:.3f} [{vif_ci[1]:.3f}, {vif_ci[2]:.3f}]  (Pre-reg < 3.50)")

    # Targets:
    #   Target A: OOS Collapse (2025 median SR <= 0.0 -> 75/104 collapsed!)
    #   Target B: Planted Trap Detection (is_trap == True -> 28/104 traps)
    df["y_collapse"] = (df["oos_med_sr"] <= 0.0).astype(int)
    df["y_trap"] = df["is_trap"].astype(int)

    # STRICT Leave-One-Strategy-Out (26-fold LOSO) Cross-Validation so zero strategy-level leakage!
    def loso_cv_preds(feat_cols, y_col):
        preds = np.zeros(len(df), dtype=np.float64)
        sids = df["sid"].unique()
        for hold_sid in sids:
            tr_m = (df["sid"] != hold_sid).to_numpy()
            te_m = ~tr_m
            sc = StandardScaler()
            Xtr = sc.fit_transform(df.loc[tr_m, feat_cols].to_numpy(dtype=np.float64))
            Xte = sc.transform(df.loc[te_m, feat_cols].to_numpy(dtype=np.float64))
            ytr = df.loc[tr_m, y_col].to_numpy()
            clf = LogisticRegression(C=0.5, max_iter=500)
            clf.fit(Xtr, ytr)
            preds[te_m] = clf.predict_proba(Xte)[:, 1]
        return preds

    # Unsupervised equal-weight 4-axis sum (ZERO fitting! Pure theory-driven fragility index!)
    df["F_4axis_eq"] = df["F_param"] + df["F_code"] + df["F_exec"] + df["F_regime"]
    df["loso_collapse_4ax"] = loso_cv_preds(axes_cols, "y_collapse")
    df["loso_trap_4ax"] = loso_cv_preds(axes_cols, "y_trap")
    # Also test 4-axis + negative-IS-SR baseline
    df["neg_is_sr"] = -df["rev_net_top_is_sr"]

    print("\nFragility Scoring Performance (AUROC for predicting 2025 OOS Collapse & Detecting 7-Class Traps):")
    c6_eval = {}
    for label, col in [
        ("Raw -IS Top SR (baseline)", "neg_is_sr"),
        ("CSCV PBO (baseline)", "cscv_pbo"),
        ("Axis 1 only: F_param", "F_param"),
        ("Axis 2 only: F_code", "F_code"),
        ("Axis 3 only: F_exec (path+fric)", "F_exec"),
        ("Axis 4 only: F_regime (BMI+RRS)", "F_regime"),
        ("4-Axis Equal-Weight (Zero-Fit)", "F_4axis_eq"),
        ("4-Axis LOSO-CV Logistic", "loso_collapse_4ax"),
    ]:
        a_col = cluster_boot_ci(df, lambda d, c=col: safe_auroc(d["y_collapse"], d[c]))
        t_col = "loso_trap_4ax" if col == "loso_collapse_4ax" else col
        a_trp = cluster_boot_ci(df, lambda d, c=t_col: safe_auroc(d["y_trap"], d[c]))
        print(f"  {label:34s} | Collapse AUROC: {a_col[0]:.3f} [{a_col[1]:.3f}, {a_col[2]:.3f}] | Trap AUROC: {a_trp[0]:.3f} [{a_trp[1]:.3f}, {a_trp[2]:.3f}]")
        c6_eval[label] = {"collapse": a_col, "trap": a_trp}

    # Incremental leave-one-axis-out ablation on Equal-Weight & LOSO
    print("\nLeave-One-Axis-Out Ablation (Equal-Weight 3-Axis vs Full 4-Axis):")
    for drop_ax in axes_cols:
        keep_ax = [a for a in axes_cols if a != drop_ax]
        df[f"no_{drop_ax}"] = df[keep_ax].sum(axis=1)
        a_c = safe_auroc(df["y_collapse"], df[f"no_{drop_ax}"])
        a_t = safe_auroc(df["y_trap"], df[f"no_{drop_ax}"])
        print(f"  Drop {drop_ax:10s} -> Collapse AUROC: {a_c:.3f} (delta {a_c - c6_eval['4-Axis Equal-Weight (Zero-Fit)']['collapse'][0]:+.3f}) | Trap AUROC: {a_t:.3f} (delta {a_t - c6_eval['4-Axis Equal-Weight (Zero-Fit)']['trap'][0]:+.3f})")

    # Per-trap-class detection fingerprint across the 4 axes!
    print("\nMean Standardized 4-Axis Fragility Fingerprint by Strategy Group / Trap Type:")
    fp = df.groupby("trap_type")[axes_cols + ["F_4axis_eq", "oos_med_sr"]].mean().sort_values("F_4axis_eq", ascending=False)
    print(fp.round(3).to_string())

    out_json["C6"] = {
        "r_eff_ci": reff_ci, "max_vif_ci": vif_ci,
        "vifs": dict(zip(axes_cols, [float(v) for v in vifs])),
        "corr_matrix": F_corr.tolist(),
        "eval": c6_eval,
    }

    # =========================================================================
    # C7-A: SURROGATE RECONSTRUCTION BENCHMARK & VORONOI-QMC SELECTION BIAS
    # =========================================================================
    print("\n" + "=" * 78)
    print("C7-A: SURROGATE RECONSTRUCTION (B=64, 96, 128 on 104 27x27 Grids) & BIAS AUDIT")
    print("=" * 78)
    sur_rows = []
    for r2 in r2_list:
        sdict = r2["c7_surrogate"]
        if sdict is None:
            continue
        for B_str, mdict in sdict.items():
            for mname, vals in mdict.items():
                if vals is None:
                    continue
                sur_rows.append({"sid": r2["sid"], "sym": r2["sym"], "B": int(B_str), "method": mname, **vals})
    df_s = pd.DataFrame(sur_rows)

    c7a_summary = {}
    for B_val in (64, 96, 128):
        sub_b = df_s[df_s["B"] == B_val]
        print(f"\n--- Budget B = {B_val} ({B_val/729*100:.1f}% of 27x27 grid, N={len(sub_b)//4} grids) ---")
        tbl = sub_b.groupby("method").agg(
            rmse=("rmse", "mean"),
            cliff_f1=("cliff_f1", "mean"),
            w_inf=("w_inf", "mean"),
            cvar_regret=("cvar_regret", "mean"),
            raw_area_bias=("raw_area_err", "mean"),
            raw_area_mae=("raw_area_err", lambda x: float(np.mean(np.abs(x)))),
            vor_area_mae=("vor_area_err", lambda x: float(np.mean(np.abs(x)))),
            sur_area_mae=("sur_area_err", lambda x: float(np.mean(np.abs(x)))),
        ).loc[["sweepOrder", "sobol_qmc", "rbf_gp_active", "masked_hybrid"]]
        print(tbl.round(4).to_string())
        if B_val == 96:
            # Paired strategy-clustered CIs at pre-registered primary budget B=96!
            piv = sub_b.pivot(index=["sid", "sym"], columns="method")
            piv_df = piv.reset_index()
            for metric_name, lower_better in [("rmse", True), ("cliff_f1", False), ("w_inf", True), ("cvar_regret", True)]:
                d_vs_sw = cluster_boot_ci(piv_df, lambda d, m=metric_name: np.nanmean(d[(m, "masked_hybrid")] - d[(m, "sweepOrder")]))
                d_vs_gp = cluster_boot_ci(piv_df, lambda d, m=metric_name: np.nanmean(d[(m, "masked_hybrid")] - d[(m, "rbf_gp_active")]))
                d_vs_qmc = cluster_boot_ci(piv_df, lambda d, m=metric_name: np.nanmean(d[(m, "masked_hybrid")] - d[(m, "sobol_qmc")]))
                print(f"  B=96 {metric_name:11s} | Hybrid - sweepOrder: {d_vs_sw[0]:+.4f} [{d_vs_sw[1]:+.4f}, {d_vs_sw[2]:+.4f}] | Hybrid - RBF-GP: {d_vs_gp[0]:+.4f} [{d_vs_gp[1]:+.4f}, {d_vs_gp[2]:+.4f}] | Hybrid - Sobol: {d_vs_qmc[0]:+.4f} [{d_vs_qmc[1]:+.4f}, {d_vs_qmc[2]:+.4f}]")
            # Selection bias check on RBF-GP active vs Masked Hybrid raw vs Voronoi vs QMC-50% split
            gp_bias = cluster_boot_ci(sub_b[sub_b["method"] == "rbf_gp_active"], lambda d: np.nanmean(d["raw_area_err"]))
            gp_vor_mae = cluster_boot_ci(sub_b[sub_b["method"] == "rbf_gp_active"], lambda d: np.nanmean(np.abs(d["vor_area_err"])))
            gp_raw_mae = cluster_boot_ci(sub_b[sub_b["method"] == "rbf_gp_active"], lambda d: np.nanmean(np.abs(d["raw_area_err"])))
            hyb_bias = cluster_boot_ci(sub_b[sub_b["method"] == "masked_hybrid"], lambda d: np.nanmean(d["raw_area_err"]))
            hyb_vor_mae = cluster_boot_ci(sub_b[sub_b["method"] == "masked_hybrid"], lambda d: np.nanmean(np.abs(d["vor_area_err"])))
            hyb_sur_mae = cluster_boot_ci(sub_b[sub_b["method"] == "masked_hybrid"], lambda d: np.nanmean(np.abs(d["sur_area_err"])))
            hyb_qmc50_mae = cluster_boot_ci(sub_b[sub_b["method"] == "masked_hybrid"], lambda d: np.nanmean(np.abs(d["qmc50_area_err"])))
            print(f"\n  Selection Bias Audit at B=96:")
            print(f"    RBF-GP Active raw signed bias : {gp_bias[0]:+.4f} [{gp_bias[1]:+.4f}, {gp_bias[2]:+.4f}] | raw MAE={gp_raw_mae[0]:.4f} -> Voronoi MAE={gp_vor_mae[0]:.4f}")
            print(f"    Hybrid Active raw signed bias : {hyb_bias[0]:+.4f} [{hyb_bias[1]:+.4f}, {hyb_bias[2]:+.4f}] | Voronoi MAE={hyb_vor_mae[0]:.4f} | Surrogate MAE={hyb_sur_mae[0]:.4f} | QMC-50% MAE={hyb_qmc50_mae[0]:.4f}")
            c7a_summary["B96_bias"] = {
                "gp_raw_bias": gp_bias, "gp_raw_mae": gp_raw_mae, "gp_vor_mae": gp_vor_mae,
                "hyb_raw_bias": hyb_bias, "hyb_vor_mae": hyb_vor_mae, "hyb_sur_mae": hyb_sur_mae,
            }
        c7a_summary[str(B_val)] = tbl.to_dict(orient="index")

    # =========================================================================
    # C7-B: 3D AXIS SELECTION (knobs.ts vs SOBOL vs ACTIVE SUBSPACE)
    # =========================================================================
    print("\n" + "=" * 78)
    print("C7-B: 3D AXIS SELECTION (8 three-param strategies x 4 symbols = 32 cubes)")
    print("=" * 78)
    df_3d = pd.DataFrame(cube_list)
    r2_k = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_knobs"]))
    r2_s = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_sobol"]))
    r2_a = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_active_subspace"]))
    d_s_k = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_sobol"] - d["r2_knobs"]))
    d_a_k = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_active_subspace"] - d["r2_knobs"]))
    d_a_s = cluster_boot_ci(df_3d, lambda d: np.mean(d["r2_active_subspace"] - d["r2_sobol"]))
    match_rate = float(df_3d["knobs_matches_sobol"].mean())
    print(f"knobs.ts first-2 axes match Sobol Top-2 in only {match_rate*100:.1f}% ({int(df_3d['knobs_matches_sobol'].sum())}/{len(df_3d)}) of 3D cubes!")
    print(f"  knobs.ts (source order) R^2_2D : {r2_k[0]:.4f} [95% CI: {r2_k[1]:.4f}, {r2_k[2]:.4f}]")
    print(f"  Surrogate-Sobol Top-2   R^2_2D : {r2_s[0]:.4f} [95% CI: {r2_s[1]:.4f}, {r2_s[2]:.4f}]  (vs knobs: {d_s_k[0]:+.4f} [{d_s_k[1]:+.4f}, {d_s_k[2]:+.4f}])")
    print(f"  Active Subspace 2D      R^2_2D : {r2_a[0]:.4f} [95% CI: {r2_a[1]:.4f}, {r2_a[2]:.4f}]  (vs knobs: {d_a_k[0]:+.4f} [{d_a_k[1]:+.4f}, {d_a_k[2]:+.4f}], vs Sobol: {d_a_s[0]:+.4f} [{d_a_s[1]:+.4f}, {d_a_s[2]:+.4f}])")
    print("\nPer-Strategy 3D Axis Selection Comparison (mean across 4 symbols):")
    print(df_3d.groupby("sid")[["r2_knobs", "r2_sobol", "r2_active_subspace", "r2_best_coord", "knobs_matches_sobol"]].mean().round(4).to_string())

    out_json["C7"] = {
        "surrogates": c7a_summary,
        "axis3d": {
            "n_cubes": len(df_3d), "knobs_match_rate": match_rate,
            "r2_knobs": r2_k, "r2_sobol": r2_s, "r2_as": r2_a,
            "d_sobol_vs_knobs": d_s_k, "d_as_vs_knobs": d_a_k, "d_as_vs_sobol": d_a_s,
        }
    }

    df.to_csv(os.path.join(SCRATCH, "round2_unified_table.csv"), index=False)
    df_3d.to_csv(os.path.join(SCRATCH, "round2_3d_cubes.csv"), index=False)
    df_s.to_csv(os.path.join(SCRATCH, "round2_surrogates.csv"), index=False)
    df_logo.to_csv(os.path.join(SCRATCH, "round2_logo_shapley.csv"), index=False)
    with open(os.path.join(SCRATCH, "round2_analysis.json"), "w") as f:
        json.dump(out_json, f, indent=2)
    print("\nSaved round2_analysis.json and all Round 2 CSV tables cleanly.")


if __name__ == "__main__":
    main()
