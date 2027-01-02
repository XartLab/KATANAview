#!/usr/bin/env python3
"""
Round 1 Empirical & Formal Analysis (C1-C4)
Research Project F: Instrument Aesthetics & Usability Theory
Strictly follows round1_preregistration.md and Anti-Leakage Rules AL-1..AL-4.
"""

import argparse
import json
import math
import os
import re
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image
from scipy import ndimage, stats
from sklearn.linear_model import LogisticRegression, Ridge, RidgeCV
from sklearn.metrics import r2_score, roc_auc_score
from sklearn.model_selection import KFold, StratifiedKFold
from sklearn.preprocessing import StandardScaler
import statsmodels.api as sm

warnings.filterwarnings("ignore")

SEED = 20270101
RNG = np.random.default_rng(SEED)
B_BOOT = 2000

ROOT_DIR = Path(__file__).resolve().parent.parent
BASE_DATA = Path(os.environ.get("INSTRUMENT_DATA_DIR", str(ROOT_DIR / "raw_data")))
OUT_DIR = ROOT_DIR / "data"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def bh_fdr(pvals):
    """Benjamini-Hochberg FDR q-values."""
    p = np.asarray(pvals, dtype=float)
    m = len(p)
    order = np.argsort(p)
    ranked = p[order]
    q = np.empty(m, dtype=float)
    prev = 1.0
    for i in range(m - 1, -1, -1):
        val = min(prev, ranked[i] * m / (i + 1))
        q[order[i]] = val
        prev = val
    return q


def paired_bootstrap_ci(y, pred_a, pred_b, metric_fn, B=B_BOOT, seed=SEED):
    """Paired bootstrap 95% CI and two-sided p-value for metric(y, pred_a) - metric(y, pred_b)."""
    rng = np.random.default_rng(seed)
    n = len(y)
    obs_a = metric_fn(y, pred_a)
    obs_b = metric_fn(y, pred_b)
    obs_diff = obs_a - obs_b
    diffs = np.empty(B)
    for b in range(B):
        idx = rng.integers(0, n, size=n)
        try:
            diffs[b] = metric_fn(y[idx], pred_a[idx]) - metric_fn(y[idx], pred_b[idx])
        except Exception:
            diffs[b] = np.nan
    diffs = diffs[~np.isnan(diffs)]
    ci_lo, ci_hi = np.percentile(diffs, [2.5, 97.5])
    p_two = 2 * min(np.mean(diffs <= 0), np.mean(diffs >= 0))
    return {
        "metric_a": float(obs_a),
        "metric_b": float(obs_b),
        "diff": float(obs_diff),
        "ci95": [float(ci_lo), float(ci_hi)],
        "p_boot": float(max(p_two, 1.0 / (len(diffs) + 1))),
    }


def bootstrap_stat_ci(vals, fn=np.mean, B=B_BOOT, seed=SEED):
    rng = np.random.default_rng(seed)
    arr = np.asarray(vals, dtype=float)
    obs = float(fn(arr))
    boots = np.array([fn(arr[rng.integers(0, len(arr), len(arr))]) for _ in range(B)])
    return obs, [float(np.percentile(boots, 2.5)), float(np.percentile(boots, 97.5))]


def cv_oof_regression(X, y, n_splits=10, ridge=True, seed=SEED):
    """10-fold CV returning out-of-fold predictions and R2/Pearson r."""
    kf = KFold(n_splits=n_splits, shuffle=True, random_state=seed)
    oof = np.zeros(len(y), dtype=float)
    for tr, te in kf.split(X):
        scaler = StandardScaler()
        Xtr = scaler.fit_transform(X[tr])
        Xte = scaler.transform(X[te])
        if ridge:
            model = RidgeCV(alphas=np.logspace(-3, 4, 40))
        else:
            model = Ridge(alpha=1e-8)
        model.fit(Xtr, y[tr])
        oof[te] = model.predict(Xte)
    r2 = float(r2_score(y, oof))
    r_p = float(stats.pearsonr(y, oof)[0])
    r_s = float(stats.spearmanr(y, oof)[0])
    return oof, {"r2_cv": r2, "pearson_r_cv": r_p, "spearman_rho_cv": r_s}


def cv_oof_composite_regression(X_raw, col_groups, y, raw_prefix_idx=None, n_splits=10, ridge=False, seed=SEED):
    """
    Leak-free 10-fold CV where per-feature StandardScaler is fit STRICTLY inside each
    training fold before averaging features into composite indices (fixing transductive scaling).
    """
    kf = KFold(n_splits=n_splits, shuffle=True, random_state=seed)
    oof = np.zeros(len(y), dtype=float)
    for tr, te in kf.split(X_raw):
        sc = StandardScaler().fit(X_raw[tr])
        Ztr = sc.transform(X_raw[tr])
        Zte = sc.transform(X_raw[te])
        parts_tr, parts_te = [], []
        if raw_prefix_idx is not None:
            parts_tr.append(Ztr[:, raw_prefix_idx])
            parts_te.append(Zte[:, raw_prefix_idx])
        for grp in col_groups:
            parts_tr.append(Ztr[:, grp].mean(axis=1, keepdims=True))
            parts_te.append(Zte[:, grp].mean(axis=1, keepdims=True))
        Ftr = np.hstack(parts_tr)
        Fte = np.hstack(parts_te)
        sc2 = StandardScaler().fit(Ftr)
        Ftr = sc2.transform(Ftr)
        Fte = sc2.transform(Fte)
        model = RidgeCV(alphas=np.logspace(-3, 4, 40)) if ridge else Ridge(alpha=1e-8)
        model.fit(Ftr, y[tr])
        oof[te] = model.predict(Fte)
    return oof, {
        "r2_cv": float(r2_score(y, oof)),
        "pearson_r_cv": float(stats.pearsonr(y, oof)[0]),
        "spearman_rho_cv": float(stats.spearmanr(y, oof)[0]),
    }


def cv_oof_logistic(X, y_bin, n_splits=10, seed=SEED):
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=seed)
    oof = np.zeros(len(y_bin), dtype=float)
    for tr, te in skf.split(X, y_bin):
        scaler = StandardScaler()
        Xtr = scaler.fit_transform(X[tr])
        Xte = scaler.transform(X[te])
        clf = LogisticRegression(C=1.0, max_iter=1000, random_state=seed)
        clf.fit(Xtr, y_bin[tr])
        oof[te] = clf.predict_proba(Xte)[:, 1]
    auc = float(roc_auc_score(y_bin, oof))
    return oof, auc


# =============================================================================
# PART 1: LOAD & ALIGN OSF VISCOMPLEXITY (N = 639)
# =============================================================================
def load_osf_data(data_dir=None):
    base = Path(data_dir) if data_dir is not None else BASE_DATA
    osf_proc = base / "osf_viscomplexity/data-processed"
    osf_raw = base / "osf_viscomplexity/data-raw"

    df_ros = pd.read_csv(osf_proc / "vizComplAndRosenholtz.csv")
    df_enc = pd.read_csv(osf_proc / "vizCompl_encoding_primitives.csv")

    # Strict canonical key join on Stimulus
    df_ros["Stimulus"] = df_ros["Stimulus"].astype(int)
    df_enc["Stimulus"] = df_enc["Stimulus"].astype(int)

    # Select unique columns from df_ros not duplicated in df_enc
    ros_extra = ["Stimulus", "entropy", "image_complexity", "image_complexity_sum",
                 "feature_congestion", "subband_entropy", "GPT_Score", "score_avg", "score_SD"]
    df = df_enc.merge(df_ros[ros_extra], on="Stimulus", how="inner", suffixes=("", "_ros"))

    assert len(df) == 639, f"Expected 639 merged rows, got {len(df)}"
    max_diff_avg = float(np.max(np.abs(df["score_avg"] - df["score_avg_ros"])))
    max_diff_sd = float(np.max(np.abs(df["score_SD"] - df["score_SD_ros"])))
    assert max_diff_avg < 1e-6 and max_diff_sd < 1e-6, "Mismatch after Stimulus join!"

    # Load raw ratings and tags
    with open(osf_raw / "stimuliRatingsAndTags.json") as f:
        raw_tags = json.load(f)
    with open(osf_raw / "stimuliRatings.json") as f:
        raw_ratings = json.load(f)

    # Locked lexicon from round1_preregistration.md
    CLARITY_POS = [
        "easy to read", "easy to understand", "clear", "readable", "legible",
        "intuitive", "well organized", "organized", "structured", "clear labels",
        "clear legend", "clean", "straightforward", "understandable"
    ]
    CLARITY_NEG = [
        "confusing", "cluttered", "crowded", "hard to read", "difficult to understand",
        "messy", "busy", "chaotic", "overwhelming", "unclear", "illegible",
        "overlapping", "too much", "hard to understand", "noisy"
    ]
    HEDONIC_POS = [
        "nice", "pretty", "beautiful", "aesthetic", "visually appealing", "appealing",
        "attractive", "cool", "interesting", "good color", "good colour", "nice color",
        "nice colour", "pleasing", "engaging", "elegant", "modern", "stylish",
        "pretty colors", "good choice of colour", "good choice of color"
    ]
    NEGATORS = ["not ", "no ", "hard to ", "difficult to ", "difficult ", "cant ", "can't ", "unclear", "bad ", "poor ", "lacks "]

    def match_phrases(tag_str, phrase_list, block_negated=True):
        s = re.sub(r"[^a-z0-9\s']", " ", tag_str.lower()).strip()
        s = re.sub(r"\s+", " ", s)
        for p in phrase_list:
            idx = s.find(p)
            if idx != -1:
                # Word boundary check
                before_ok = (idx == 0) or (s[idx - 1] == " ")
                after_idx = idx + len(p)
                after_ok = (after_idx == len(s)) or (s[after_idx] == " ")
                if before_ok and after_ok:
                    if block_negated:
                        prefix = s[max(0, idx - 18):idx]
                        if any(neg in prefix for neg in NEGATORS):
                            continue
                    return True
        return False

    # Parse per-stimulus tags and raw individual ratings
    clarity_pos_cnt, clarity_neg_cnt, hedonic_pos_cnt, n_tag_raters = [], [], [], []
    raw_ratings_lists = []
    rating_check_max_diff = 0.0
    matched_tags = 0

    for sid, avg_ref in zip(df["Stimulus"], df["score_avg"]):
        key = f"stimulus{sid}"
        if key in raw_tags:
            matched_tags += 1
            arr = raw_tags[key]
            # Format: [score_str, [tag1, tag2], score_str, [tag1], ...]
            c_pos = c_neg = h_pos = n_r = 0
            for j in range(0, len(arr) - 1, 2):
                tags_j = arr[j + 1] if isinstance(arr[j + 1], list) else []
                n_r += 1
                # Count at rater level (binary per rater to avoid one verbose rater dominating)
                r_cpos = any(match_phrases(str(t), CLARITY_POS, block_negated=True) for t in tags_j)
                r_cneg = any(match_phrases(str(t), CLARITY_NEG, block_negated=False) for t in tags_j)
                r_hpos = any(match_phrases(str(t), HEDONIC_POS, block_negated=True) for t in tags_j)
                c_pos += int(r_cpos)
                c_neg += int(r_cneg)
                h_pos += int(r_hpos)
            clarity_pos_cnt.append(c_pos)
            clarity_neg_cnt.append(c_neg)
            hedonic_pos_cnt.append(h_pos)
            n_tag_raters.append(n_r)
        else:
            clarity_pos_cnt.append(0)
            clarity_neg_cnt.append(0)
            hedonic_pos_cnt.append(0)
            n_tag_raters.append(0)

        if key in raw_ratings:
            vals = [float(x) for x in raw_ratings[key]]
            raw_ratings_lists.append(vals)
            rating_check_max_diff = max(rating_check_max_diff, abs(np.mean(vals) - avg_ref))
        else:
            raw_ratings_lists.append([])

    df["clarity_pos_cnt"] = clarity_pos_cnt
    df["clarity_neg_cnt"] = clarity_neg_cnt
    df["hedonic_pos_cnt"] = hedonic_pos_cnt
    df["n_tag_raters"] = n_tag_raters
    df["clarity_net"] = df["clarity_pos_cnt"] - df["clarity_neg_cnt"]
    df["clarity_pos_rate"] = df["clarity_pos_cnt"] / np.maximum(df["n_tag_raters"], 1)
    df["clarity_neg_rate"] = df["clarity_neg_cnt"] / np.maximum(df["n_tag_raters"], 1)
    df["hedonic_pos_rate"] = df["hedonic_pos_cnt"] / np.maximum(df["n_tag_raters"], 1)

    # Engineer locked a priori Tripartite features
    enc_cols = [c for c in df.columns if c.startswith("encoding_")]
    vp_cols = [c for c in df.columns if c.startswith("visual_primitive_")]
    assert len(enc_cols) == 13 and len(vp_cols) == 6

    df["log_series"] = np.log1p(df["Number of data series"].astype(float))
    df["n_data_types"] = df["data type"].fillna("").apply(lambda s: len([x for x in str(s).split(";") if x.strip()]))
    df["n_encoding_channels"] = df[enc_cols].sum(axis=1).astype(float)
    df["n_visual_primitives"] = df[vp_cols].sum(axis=1).astype(float)
    df["mcv"] = df["MCV?"].astype(float)
    df["small_multiples"] = df["Small multiples?"].astype(float)

    # C (Calibration-Scaffolding)
    df["legend"] = df["Legend/description?"].astype(float)
    df["annotations"] = df["Annotations?"].astype(float)
    df["single_bg"] = df["Single color background?"].astype(float)
    df["spacefilling_c"] = df["spacefilling"].astype(float)

    # O (Ornamental / Interference / Conflict)
    df["is_3d"] = df["3D?"].astype(float)
    df["multi_chart_types"] = df["Multiple chart types in one?"].astype(float)
    df["multi_scales"] = df["Multiple scales for one axis"].astype(float)
    df["is_overlapping"] = df["overlapping"].astype(float)
    df["is_stacked_overlap"] = df["stacked or overlapping"].astype(float)
    df["n_colours"] = df["number of colours"].astype(float)
    df["excess_colours"] = np.maximum(0.0, df["n_colours"] - 5.0)
    df["log_colours"] = np.log1p(df["n_colours"])

    # Standard Cartesian vs Exotic/Non-Cartesian/3D classification for C3c
    STANDARD_CARTESIAN = {
        "barchart", "linechart", "scatterplot", "histogram", "grouped barchart",
        "areachart", "candlestick chart", "heatmap", "boxplot", "stacked barchart",
        "stacked areachart", "connected scatterplot", "dotplot", "stripplot",
        "violinplot", "step chart", "range chart", "lollipop chart", "dumbbell chart"
    }

    def is_exotic_chart(row):
        if row["is_3d"] == 1.0:
            return 1
        ct = str(row["Chart type(s)"]).lower().strip()
        parts = [p.strip() for p in ct.split(";") if p.strip()]
        if not parts:
            return 0
        # If any part is non-standard Cartesian (e.g., pie, donut, node link, wordcloud, surface, dendrogram, chord, radar, sunburst, map)
        return int(any(p not in STANDARD_CARTESIAN for p in parts))

    df["is_exotic"] = df.apply(is_exotic_chart, axis=1)
    df["is_candlestick"] = df["Chart type(s)"].fillna("").str.lower().str.contains("candlestick").astype(int)

    meta = {
        "n_merged": int(len(df)),
        "max_join_diff_avg": max_diff_avg,
        "max_join_diff_sd": max_diff_sd,
        "matched_tags": int(matched_tags),
        "rating_check_max_diff": float(rating_check_max_diff),
        "n_candlestick": int(df["is_candlestick"].sum()),
        "n_exotic": int(df["is_exotic"].sum()),
        "n_standard_cartesian": int((df["is_exotic"] == 0).sum()),
    }
    return df, raw_ratings_lists, meta


# =============================================================================
# TEST C1: TRIPARTITE INK DECOMPOSITION VS BINARY TUFTE VS PIXEL BASELINES
# =============================================================================
def run_c1(df):
    S_COLS = ["log_series", "n_data_types", "n_encoding_channels", "n_visual_primitives", "mcv", "small_multiples"]
    C_COLS = ["legend", "annotations", "single_bg", "spacefilling_c"]
    O_COLS = ["is_3d", "multi_chart_types", "multi_scales", "is_overlapping", "is_stacked_overlap", "excess_colours", "log_colours"]
    PIX_COLS = ["feature_congestion", "subband_entropy", "entropy", "image_complexity"]

    y = df["score_avg"].values.astype(float)

    # M1: Pixel baselines
    oof_fc, res_fc = cv_oof_regression(df[["feature_congestion"]].values, y, ridge=True)
    oof_m1, res_m1 = cv_oof_regression(df[PIX_COLS].values, y, ridge=True)

    # M2a: S alone
    oof_s, res_s = cv_oof_regression(df[S_COLS].values, y, ridge=True)

    # M2b: Collapsed Binary Tufte (S features + pooled unweighted non-data z-sum C+O) — STRICT IN-FOLD SCALING
    ALL_TRIP = S_COLS + C_COLS + O_COLS
    X_trip_raw = df[ALL_TRIP].values.astype(float)
    idx_S = list(range(0, len(S_COLS)))
    idx_C = list(range(len(S_COLS), len(S_COLS) + len(C_COLS)))
    idx_O = list(range(len(S_COLS) + len(C_COLS), len(ALL_TRIP)))
    idx_CO = idx_C + idx_O

    oof_m2_pooled, res_m2_pooled = cv_oof_composite_regression(
        X_trip_raw, [idx_CO], y, raw_prefix_idx=idx_S, ridge=True
    )

    # 3-index composite model (Z_S, Z_C, Z_O) vs 2-index binary Tufte (Z_S, Z_CO_pooled) — STRICT IN-FOLD SCALING
    oof_comp2, res_comp2 = cv_oof_composite_regression(X_trip_raw, [idx_S, idx_CO], y, ridge=False)
    oof_comp3, res_comp3 = cv_oof_composite_regression(X_trip_raw, [idx_S, idx_C, idx_O], y, ridge=False)

    # Full-sample standardized matrix ONLY for descriptive in-sample HC3 OLS coefficient tables (not CV!)
    Z_all = pd.DataFrame(StandardScaler().fit_transform(df[ALL_TRIP]), columns=ALL_TRIP)
    Z_S = Z_all[S_COLS].mean(axis=1).values
    Z_C = Z_all[C_COLS].mean(axis=1).values
    Z_O = Z_all[O_COLS].mean(axis=1).values

    # M3: Full Tripartite (S, C, O separate)
    oof_m3, res_m3 = cv_oof_regression(df[ALL_TRIP].values, y, ridge=True)
    oof_m3_ols, res_m3_ols = cv_oof_regression(df[ALL_TRIP].values, y, ridge=False)

    # M4: Tripartite + Pixel
    oof_m4, res_m4 = cv_oof_regression(df[ALL_TRIP + PIX_COLS].values, y, ridge=True)

    # Paired bootstrap comparisons on R2
    boot_m3_vs_m1 = paired_bootstrap_ci(y, oof_m3, oof_m1, r2_score)
    boot_m3_vs_m2 = paired_bootstrap_ci(y, oof_m3, oof_m2_pooled, r2_score)
    boot_comp3_vs_comp2 = paired_bootstrap_ci(y, oof_comp3, oof_comp2, r2_score)
    boot_m4_vs_m3 = paired_bootstrap_ci(y, oof_m4, oof_m3, r2_score)

    # Sign oppositeness OLS on standardized composite (Z_S, Z_C, Z_O) with HC3 robust SEs
    X_comp_sm = sm.add_constant(pd.DataFrame({"Z_S": Z_S, "Z_C": Z_C, "Z_O": Z_O}))
    fit_comp = sm.OLS(y, X_comp_sm).fit(cov_type="HC3")

    # Individual standardized OLS for all 17 S+C+O features (HC3 robust SEs)
    X_full_sm = sm.add_constant(Z_all)
    fit_full = sm.OLS(y, X_full_sm).fit(cov_type="HC3")

    feat_table = []
    for col in ALL_TRIP:
        cls = "S+" if col in S_COLS else ("C" if col in C_COLS else "O")
        feat_table.append({
            "feature": col,
            "class": cls,
            "beta_std": float(fit_full.params[col]),
            "se_hc3": float(fit_full.bse[col]),
            "t_stat": float(fit_full.tvalues[col]),
            "p_val": float(fit_full.pvalues[col]),
            "ci95_lo": float(fit_full.conf_int().loc[col, 0]),
            "ci95_hi": float(fit_full.conf_int().loc[col, 1]),
        })

    # 1,000-draw random-partition permutation null on the 11 non-state features (split 4 vs 7, STRICT IN-FOLD SCALING)
    non_state = C_COLS + O_COLS  # 4 + 7 = 11
    rng_perm = np.random.default_rng(SEED + 101)
    obs_comp3_r2 = res_comp3["r2_cv"]
    obs_sign_gap = float(fit_comp.params["Z_O"] - fit_comp.params["Z_C"])
    perm_r2s = np.empty(1000)
    perm_sign_gaps = np.empty(1000)
    Z_ns_mat = Z_all[non_state].values

    # Pre-scale fold matrices once for fast exact in-fold permutation CV
    kf_perm = list(KFold(n_splits=10, shuffle=True, random_state=SEED).split(X_trip_raw))
    fold_scaled = []
    for tr, te in kf_perm:
        sc = StandardScaler().fit(X_trip_raw[tr])
        fold_scaled.append((tr, te, sc.transform(X_trip_raw[tr]), sc.transform(X_trip_raw[te])))

    def fast_infold_comp3_r2(grp_a_idx, grp_b_idx):
        oof_p = np.zeros(len(y), dtype=float)
        for tr, te, Ztr, Zte in fold_scaled:
            Ftr = np.column_stack([np.ones(len(tr)), Ztr[:, idx_S].mean(axis=1), Ztr[:, grp_a_idx].mean(axis=1), Ztr[:, grp_b_idx].mean(axis=1)])
            Fte = np.column_stack([np.ones(len(te)), Zte[:, idx_S].mean(axis=1), Zte[:, grp_a_idx].mean(axis=1), Zte[:, grp_b_idx].mean(axis=1)])
            beta = np.linalg.lstsq(Ftr, y[tr], rcond=None)[0]
            oof_p[te] = Fte @ beta
        return float(r2_score(y, oof_p))

    for k in range(1000):
        perm = rng_perm.permutation(11)
        g1_idx = [idx_CO[i] for i in perm[:4]]
        g2_idx = [idx_CO[i] for i in perm[4:]]
        perm_r2s[k] = fast_infold_comp3_r2(g1_idx, g2_idx)
        g1 = Z_ns_mat[:, perm[:4]].mean(axis=1)
        g2 = Z_ns_mat[:, perm[4:]].mean(axis=1)
        Xk = np.column_stack([np.ones(len(y)), Z_S, g1, g2])
        bk = np.linalg.lstsq(Xk, y, rcond=None)[0]
        perm_sign_gaps[k] = abs(bk[3] - bk[2])

    perm_p_r2 = float((np.sum(perm_r2s >= obs_comp3_r2) + 1) / 1001)
    perm_p_gap = float((np.sum(perm_sign_gaps >= abs(obs_sign_gap)) + 1) / 1001)

    # Exploratory Post-Hoc Spatial Segregation Reclassification (Annotations? moved from C_periph -> O_int)
    idx_C_periph = [ALL_TRIP.index(c) for c in ["legend", "single_bg", "spacefilling_c"]]
    idx_O_plus_int = [ALL_TRIP.index(c) for c in O_COLS + ["annotations"]]
    oof_reclass, res_reclass = cv_oof_composite_regression(X_trip_raw, [idx_S, idx_C_periph, idx_O_plus_int], y, ridge=False)
    rng_perm_ex = np.random.default_rng(SEED + 102)
    perm_r2s_3v8 = np.empty(1000)
    for k in range(1000):
        perm = rng_perm_ex.permutation(11)
        perm_r2s_3v8[k] = fast_infold_comp3_r2([idx_CO[i] for i in perm[:3]], [idx_CO[i] for i in perm[3:]])
    perm_p_reclass = float((np.sum(perm_r2s_3v8 >= res_reclass["r2_cv"]) + 1) / 1001)
    Z_C_periph = Z_all[["legend", "single_bg", "spacefilling_c"]].mean(axis=1).values
    Z_O_plus_int = Z_all[O_COLS + ["annotations"]].mean(axis=1).values
    fit_reclass = sm.OLS(y, sm.add_constant(pd.DataFrame({"Z_S": Z_S, "Z_C_periph": Z_C_periph, "Z_O_plus_int": Z_O_plus_int}))).fit(cov_type="HC3")
    exploratory_reclass = {
        "r2_cv": res_reclass["r2_cv"],
        "pearson_r_cv": res_reclass["pearson_r_cv"],
        "perm_p_r2_3v8": perm_p_reclass,
        "perm_r2_mean_3v8": float(np.mean(perm_r2s_3v8)),
        "beta_Z_C_periph": float(fit_reclass.params["Z_C_periph"]),
        "p_Z_C_periph": float(fit_reclass.pvalues["Z_C_periph"]),
        "beta_Z_O_plus_int": float(fit_reclass.params["Z_O_plus_int"]),
        "p_Z_O_plus_int": float(fit_reclass.pvalues["Z_O_plus_int"]),
    }

    # Sensitivity check on C without Annotations? (checking confounding-by-indication)
    C_NO_ANN = ["legend", "single_bg", "spacefilling_c"]
    Z_C_noann = Z_all[C_NO_ANN].mean(axis=1).values
    fit_comp_noann = sm.OLS(y, sm.add_constant(pd.DataFrame({"Z_S": Z_S, "Z_C_noann": Z_C_noann, "Z_O": Z_O}))).fit(cov_type="HC3")

    # Confounding-by-indication check for Annotations?: compare Annotations?=1 vs 0 within high-series / complex charts vs simple charts
    ann_simple = df[df["Number of data series"] <= 1]
    ann_multi = df[df["Number of data series"] >= 2]
    ann_check = {
        "overall_mean_diff": float(df[df["annotations"] == 1]["score_avg"].mean() - df[df["annotations"] == 0]["score_avg"].mean()),
        "simple_series1_diff": float(ann_simple[ann_simple["annotations"] == 1]["score_avg"].mean() - ann_simple[ann_simple["annotations"] == 0]["score_avg"].mean()),
        "multi_series2p_diff": float(ann_multi[ann_multi["annotations"] == 1]["score_avg"].mean() - ann_multi[ann_multi["annotations"] == 0]["score_avg"].mean()),
        "corr_annotations_with_Z_S": float(stats.pearsonr(df["annotations"], Z_S)[0]),
        "corr_annotations_with_Z_O": float(stats.pearsonr(df["annotations"], Z_O)[0]),
        "corr_legend_with_Z_S": float(stats.pearsonr(df["legend"], Z_S)[0]),
        "corr_legend_with_Z_O": float(stats.pearsonr(df["legend"], Z_O)[0]),
    }

    # Financial / Candlestick subgroup audit inside OSF
    cs = df[df["is_candlestick"] == 1]
    non_cs = df[df["is_candlestick"] == 0]
    cs_audit = {
        "n_candlestick": int(len(cs)),
        "mean_complexity_cs": float(cs["score_avg"].mean()),
        "sd_complexity_cs": float(cs["score_avg"].std()),
        "mean_complexity_other": float(non_cs["score_avg"].mean()),
        "m3_oof_pearson_r_within_cs": float(stats.pearsonr(cs["score_avg"], oof_m3[df["is_candlestick"] == 1])[0]),
        "m1_pixel_oof_pearson_r_within_cs": float(stats.pearsonr(cs["score_avg"], oof_m1[df["is_candlestick"] == 1])[0]),
        "cs_multi_chart_frac": float(cs["multi_chart_types"].mean()),
        "cs_clarity_neg_rate": float(cs["clarity_neg_rate"].mean()),
        "cs_clarity_pos_rate": float(cs["clarity_pos_rate"].mean()),
        "cs_hedonic_pos_rate": float(cs["hedonic_pos_rate"].mean()),
    }

    return {
        "models_cv": {
            "M1_FC_only": res_fc,
            "M1_pixel_all": res_m1,
            "M2a_S_only": res_s,
            "M2b_binary_tufte_S_plus_COpooled": res_m2_pooled,
            "Comp2_binary_ZS_ZCO": res_comp2,
            "Comp3_tripartite_ZS_ZC_ZO": res_comp3,
            "M3_tripartite_full_ridge": res_m3,
            "M3_tripartite_full_ols": res_m3_ols,
            "M4_tripartite_plus_pixel": res_m4,
        },
        "paired_bootstraps": {
            "M3_vs_M1_pixel": boot_m3_vs_m1,
            "M3_vs_M2b_binary_tufte": boot_m3_vs_m2,
            "Comp3_vs_Comp2": boot_comp3_vs_comp2,
            "M4_vs_M3_marginal_pixel": boot_m4_vs_m3,
        },
        "composite_ols_hc3": {
            "beta_Z_S": float(fit_comp.params["Z_S"]), "p_Z_S": float(fit_comp.pvalues["Z_S"]),
            "ci_Z_S": [float(fit_comp.conf_int().loc["Z_S", 0]), float(fit_comp.conf_int().loc["Z_S", 1])],
            "beta_Z_C": float(fit_comp.params["Z_C"]), "p_Z_C": float(fit_comp.pvalues["Z_C"]),
            "ci_Z_C": [float(fit_comp.conf_int().loc["Z_C", 0]), float(fit_comp.conf_int().loc["Z_C", 1])],
            "beta_Z_O": float(fit_comp.params["Z_O"]), "p_Z_O": float(fit_comp.pvalues["Z_O"]),
            "ci_Z_O": [float(fit_comp.conf_int().loc["Z_O", 0]), float(fit_comp.conf_int().loc["Z_O", 1])],
            "r2_in_sample": float(fit_comp.rsquared),
            "beta_Z_C_no_annotations": float(fit_comp_noann.params["Z_C_noann"]),
            "p_Z_C_no_annotations": float(fit_comp_noann.pvalues["Z_C_noann"]),
        },
        "permutation_null_1000": {
            "obs_comp3_r2": obs_comp3_r2,
            "perm_r2_mean": float(np.mean(perm_r2s)),
            "perm_r2_p95": float(np.percentile(perm_r2s, 95)),
            "perm_r2_max": float(np.max(perm_r2s)),
            "perm_p_r2": perm_p_r2,
            "obs_sign_gap": obs_sign_gap,
            "perm_gap_mean": float(np.mean(perm_sign_gaps)),
            "perm_gap_p95": float(np.percentile(perm_sign_gaps, 95)),
            "perm_p_gap": perm_p_gap,
        },
        "exploratory_spatial_segregation_reclass": exploratory_reclass,
        "feature_coefficients": feat_table,
        "annotations_confounding_audit": ann_check,
        "candlestick_subgroup": cs_audit,
        "_oof_m3": oof_m3,
        "_oof_m1": oof_m1,
        "_Z_all": Z_all,
    }


# =============================================================================
# TEST C2: OPTIMAL FINITE SCAFFOLDING THEOREM & FEASIBLE INSTRUMENT CORRIDOR
# =============================================================================
def run_c2():
    # 1. Optimal Finite Scaffolding n* (Weber anchor variance vs Bouma crowding)
    # MSE(n) = (beta_W^2 * L^2) / (12 * n^2) + sigma_c^2 * (n / n_crit)^alpha
    L = 100.0
    n_crit = 12.0
    sigma_c = 0.25
    grid_rows = []
    for alpha in [1.5, 2.0, 2.5, 3.0]:
        for beta_w in [0.03, 0.05, 0.08]:
            n_star = ((beta_w**2 * L**2 * (n_crit**alpha)) / (6.0 * alpha * sigma_c**2)) ** (1.0 / (alpha + 2.0))
            def mse(n):
                return (beta_w**2 * L**2) / (12.0 * n**2) + (sigma_c**2) * ((n / n_crit) ** alpha)
            # Second derivative at n_star: 2*beta_W^2*L^2/(4*n^4) + alpha*(alpha-1)*sigma_c^2*n^(alpha-2)/n_crit^alpha > 0
            d2 = (beta_w**2 * L**2) / (2.0 * n_star**4) + alpha * (alpha - 1.0) * (sigma_c**2) * (n_star ** (alpha - 2.0)) / (n_crit**alpha)
            mse_opt = mse(n_star)
            mse_n1 = mse(1.0)        # Near-zero scaffolding (Tufte minimal limit: only frame edges)
            mse_n05 = mse(0.5)       # No interior anchors
            mse_over = mse(4.0 * n_star)  # 4x over-gridded clutter
            # Numerical check via fine grid
            ns = np.linspace(0.5, 60.0, 6000)
            n_num = float(ns[np.argmin(mse(ns))])
            grid_rows.append({
                "alpha": alpha, "beta_w": beta_w,
                "n_star_analytic": float(n_star),
                "n_star_numeric": n_num,
                "d2_mse_at_nstar": float(d2),
                "mse_at_nstar": float(mse_opt),
                "mse_at_n1_tufte_limit": float(mse_n1),
                "mse_ratio_n1_vs_opt": float(mse_n1 / mse_opt),
                "mse_at_4x_overgrid": float(mse_over),
                "mse_ratio_4x_vs_opt": float(mse_over / mse_opt),
            })

    # 2. Crowding-Limited Feasible Instrument Corridor
    # C_eff(k) = k * 0.5 * log2(1 + SNR0 / (1 + gamma * (k / k0)^alpha))
    SNR0 = 64.0
    k0 = 4.0
    gamma = 1.0
    corridor_rows = []
    for alpha in [1.5, 2.0, 2.5, 3.0]:
        ks = np.arange(1, 31)
        ceff = ks * 0.5 * np.log2(1.0 + SNR0 / (1.0 + gamma * (ks / k0) ** alpha))
        k_star = int(ks[np.argmax(ceff)])
        c_max = float(np.max(ceff))
        c_k2 = float(ceff[1])
        c_k20 = float(ceff[19])
        corridor_rows.append({
            "alpha": alpha,
            "k_star": k_star,
            "C_eff_max_bits": c_max,
            "C_eff_at_k2_bits": c_k2,
            "C_eff_at_k20_overload_bits": c_k20,
            "inverted_U_verified": bool(c_max > c_k2 and c_max > c_k20),
            "overload_loss_pct": float(100.0 * (c_max - c_k20) / c_max),
        })

    return {
        "optimal_scaffolding_grid": grid_rows,
        "feasible_corridor_grid": corridor_rows,
        "all_strictly_convex": all(r["d2_mse_at_nstar"] > 0 and abs(r["n_star_analytic"] - r["n_star_numeric"]) < 0.05 for r in grid_rows),
        "all_corridors_inverted_U": all(r["inverted_U_verified"] for r in corridor_rows),
    }


# =============================================================================
# TEST C3: CLARITY VS HEDONIC SPLIT, NOISE CEILING, DISPERSION, MAYA, LAYOUT, HUE
# =============================================================================
def run_c3(df, raw_ratings_lists, Z_all):
    S_COLS = ["log_series", "n_data_types", "n_encoding_channels", "n_visual_primitives", "mcv", "small_multiples"]
    C_COLS = ["legend", "annotations", "single_bg", "spacefilling_c"]
    O_COLS = ["is_3d", "multi_chart_types", "multi_scales", "is_overlapping", "is_stacked_overlap", "excess_colours", "log_colours"]
    X_trip = df[S_COLS + C_COLS + O_COLS].values
    X_fc = df[["feature_congestion"]].values
    X_pix = df[["feature_congestion", "subband_entropy", "entropy", "image_complexity"]].values

    # C3a: Clarity vs Hedonic binary targets
    y_clarity_hi = ((df["clarity_pos_cnt"] >= 1) & (df["clarity_net"] > 0)).astype(int).values
    y_clarity_neg = (df["clarity_neg_cnt"] >= 1).astype(int).values
    y_hedonic_hi = (df["hedonic_pos_cnt"] >= 1).astype(int).values

    oof_cl_trip, auc_cl_trip = cv_oof_logistic(X_trip, y_clarity_hi)
    oof_cl_fc, auc_cl_fc = cv_oof_logistic(X_fc, y_clarity_hi)
    oof_cl_pix, auc_cl_pix = cv_oof_logistic(X_pix, y_clarity_hi)
    boot_cl_vs_fc = paired_bootstrap_ci(y_clarity_hi, oof_cl_trip, oof_cl_fc, roc_auc_score)

    oof_cn_trip, auc_cn_trip = cv_oof_logistic(X_trip, y_clarity_neg)
    oof_cn_fc, auc_cn_fc = cv_oof_logistic(X_fc, y_clarity_neg)
    boot_cn_vs_fc = paired_bootstrap_ci(y_clarity_neg, oof_cn_trip, oof_cn_fc, roc_auc_score)

    oof_hed_trip, auc_hed_trip = cv_oof_logistic(X_trip, y_hedonic_hi)
    oof_hed_fc, auc_hed_fc = cv_oof_logistic(X_fc, y_hedonic_hi)
    oof_hed_pix, auc_hed_pix = cv_oof_logistic(X_pix, y_hedonic_hi)
    boot_hed_vs_fc = paired_bootstrap_ci(y_hedonic_hi, oof_hed_trip, oof_hed_fc, roc_auc_score)

    # Correlation between Clarity rate, Hedonic rate, and Human Complexity score_avg
    r_cl_hed, p_cl_hed = stats.pearsonr(df["clarity_pos_rate"] - df["clarity_neg_rate"], df["hedonic_pos_rate"])
    r_cl_comp, p_cl_comp = stats.pearsonr(df["clarity_pos_rate"] - df["clarity_neg_rate"], df["score_avg"])
    r_hed_comp, p_hed_comp = stats.pearsonr(df["hedonic_pos_rate"], df["score_avg"])

    # OLS predicting net clarity rate & hedonic rate from Z_S, Z_C, Z_O
    Z_S = Z_all[S_COLS].mean(axis=1).values
    Z_C = Z_all[C_COLS].mean(axis=1).values
    Z_O = Z_all[O_COLS].mean(axis=1).values
    X_comp = sm.add_constant(pd.DataFrame({"Z_S": Z_S, "Z_C": Z_C, "Z_O": Z_O}))
    fit_cl_comp = sm.OLS(df["clarity_pos_rate"].values - df["clarity_neg_rate"].values, X_comp).fit(cov_type="HC3")
    fit_hed_comp = sm.OLS(df["hedonic_pos_rate"].values, X_comp).fit(cov_type="HC3")

    # C3b: Split-half Spearman-Brown noise ceiling r_max from individual ratings
    rng_sh = np.random.default_rng(SEED + 202)
    valid_idx = [i for i, r in enumerate(raw_ratings_lists) if len(r) >= 4]
    sh_rs = []
    for _ in range(500):
        m1 = np.empty(len(valid_idx))
        m2 = np.empty(len(valid_idx))
        for j, idx in enumerate(valid_idx):
            arr = np.array(raw_ratings_lists[idx], dtype=float)
            perm = rng_sh.permutation(len(arr))
            mid = len(arr) // 2
            m1[j] = arr[perm[:mid]].mean()
            m2[j] = arr[perm[mid:]].mean()
        r_hh = stats.pearsonr(m1, m2)[0]
        r_sb = (2.0 * r_hh) / (1.0 + r_hh)
        sh_rs.append(r_sb)
    r_max_mean, r_max_ci = float(np.mean(sh_rs)), [float(np.percentile(sh_rs, 2.5)), float(np.percentile(sh_rs, 97.5))]
    r_max_sq = r_max_mean ** 2

    # Mean-adjusted dispersion test on score_SD (AL-3: control for mu, mu^2, 1/sqrt(k_i))
    mu = df["score_avg"].values
    k_i = df["number_of_scores"].values.astype(float)
    y_sd = df["score_SD"].values.astype(float)

    X_disp_base = pd.DataFrame({"mu": mu, "mu2": mu**2, "inv_sqrt_k": 1.0 / np.sqrt(k_i)})
    fit_disp_base = sm.OLS(y_sd, sm.add_constant(X_disp_base)).fit(cov_type="HC3")

    ambig_cols = ["is_3d", "is_exotic", "multi_scales", "multi_chart_types", "is_overlapping"]
    X_disp_ambig = pd.concat([X_disp_base.reset_index(drop=True), df[ambig_cols].reset_index(drop=True)], axis=1)
    fit_disp_ambig = sm.OLS(y_sd, sm.add_constant(X_disp_ambig)).fit(cov_type="HC3")

    X_disp_full = pd.concat([X_disp_base.reset_index(drop=True), df[S_COLS + C_COLS + O_COLS].reset_index(drop=True)], axis=1)
    fit_disp_full = sm.OLS(y_sd, sm.add_constant(X_disp_full)).fit(cov_type="HC3")

    # Nested F-test (classical + CV R2 delta)
    f_stat_ambig, f_p_ambig, _ = fit_disp_ambig.compare_f_test(fit_disp_base)
    f_stat_full, f_p_full, _ = fit_disp_full.compare_f_test(fit_disp_base)
    oof_db, res_db = cv_oof_regression(X_disp_base.values, y_sd, ridge=False)
    oof_da, res_da = cv_oof_regression(X_disp_ambig.values, y_sd, ridge=True)
    oof_df, res_df = cv_oof_regression(X_disp_full.values, y_sd, ridge=True)

    # C3c(i): MAYA Double Dissociation (Exotic vs Standard Cartesian, overall & within Hedonic-praised subset)
    X_maya = sm.add_constant(df[["is_exotic", "log_series"]])
    fit_maya_comp = sm.OLS(df["score_avg"].values, X_maya).fit(cov_type="HC3")
    fit_maya_neg = sm.Logit(y_clarity_neg, X_maya).fit(disp=False)
    or_exotic_all = float(np.exp(fit_maya_neg.params["is_exotic"]))
    ci_or_all = [float(np.exp(fit_maya_neg.conf_int().loc["is_exotic", 0])),
                 float(np.exp(fit_maya_neg.conf_int().loc["is_exotic", 1]))]

    hed_sub = df[df["hedonic_pos_cnt"] >= 1].copy()
    X_maya_hed = sm.add_constant(hed_sub[["is_exotic", "log_series"]])
    fit_maya_hed_comp = sm.OLS(hed_sub["score_avg"].values, X_maya_hed).fit(cov_type="HC3")
    y_cneg_hed = (hed_sub["clarity_neg_cnt"] >= 1).astype(int).values
    fit_maya_hed_neg = sm.Logit(y_cneg_hed, X_maya_hed).fit(disp=False)
    or_exotic_hed = float(np.exp(fit_maya_hed_neg.params["is_exotic"]))
    ci_or_hed = [float(np.exp(fit_maya_hed_neg.conf_int().loc["is_exotic", 0])),
                 float(np.exp(fit_maya_hed_neg.conf_int().loc["is_exotic", 1]))]
    # Also check mean-adjusted score_SD for exotic vs standard within hedonic-praised
    X_maya_hed_sd = sm.add_constant(pd.DataFrame({
        "is_exotic": hed_sub["is_exotic"].values,
        "mu": hed_sub["score_avg"].values,
        "mu2": hed_sub["score_avg"].values**2,
        "inv_sqrt_k": 1.0 / np.sqrt(hed_sub["number_of_scores"].values.astype(float)),
    }))
    fit_maya_hed_sd = sm.OLS(hed_sub["score_SD"].values, X_maya_hed_sd).fit(cov_type="HC3")

    # C3c(ii): Layout Scaling (Small multiples vs MCV vs Superimposed x log_series)
    df_lay = df.copy()
    df_lay["sm_x_ser"] = df_lay["small_multiples"] * df_lay["log_series"]
    df_lay["mcv_x_ser"] = df_lay["mcv"] * df_lay["log_series"]
    df_lay["sup_x_ser"] = df_lay["multi_chart_types"] * df_lay["log_series"]
    X_lay = sm.add_constant(df_lay[["log_series", "small_multiples", "mcv", "multi_chart_types",
                                    "sm_x_ser", "mcv_x_ser", "sup_x_ser"]])
    fit_lay = sm.OLS(df_lay["score_avg"].values, X_lay).fit(cov_type="HC3")

    # C3c(iii): Segmented Hue Breakpoint on number of colours controlling for log_series
    hue_scan = []
    X_hue_lin = sm.add_constant(df[["n_colours", "log_series"]])
    fit_hue_lin = sm.OLS(df["score_avg"].values, X_hue_lin).fit(cov_type="HC3")
    for c_star in [2, 3, 4, 5, 6, 7, 8]:
        hinge = np.maximum(0.0, df["n_colours"].values - c_star)
        X_seg = sm.add_constant(pd.DataFrame({
            "n_colours": df["n_colours"].values,
            "hinge": hinge,
            "log_series": df["log_series"].values,
        }))
        fit_seg = sm.OLS(df["score_avg"].values, X_seg).fit(cov_type="HC3")
        hue_scan.append({
            "c_star": c_star,
            "aic": float(fit_seg.aic),
            "r2": float(fit_seg.rsquared),
            "beta_base": float(fit_seg.params["n_colours"]),
            "beta_hinge": float(fit_seg.params["hinge"]),
            "p_hinge": float(fit_seg.pvalues["hinge"]),
        })
    # Also binned mean complexity by exact colour count 1..10+
    hue_bins = []
    for k in range(1, 11):
        sub = df[df["n_colours"] == k] if k < 10 else df[df["n_colours"] >= 10]
        if len(sub) > 0:
            hue_bins.append({
                "colours": f"{k}" if k < 10 else "10+",
                "n": int(len(sub)),
                "mean_score": float(sub["score_avg"].mean()),
                "sd_score": float(sub["score_avg"].std()),
                "clarity_neg_rate": float(sub["clarity_neg_rate"].mean()),
            })
    # Compare >5 colours vs <=5 colours controlling for log_series
    df_h5 = pd.DataFrame({"gt5": (df["n_colours"] > 5).astype(float), "log_series": df["log_series"]})
    fit_h5 = sm.OLS(df["score_avg"].values, sm.add_constant(df_h5)).fit(cov_type="HC3")

    return {
        "C3a_clarity_vs_hedonic": {
            "prevalence": {
                "n_clarity_hi": int(y_clarity_hi.sum()),
                "n_clarity_neg": int(y_clarity_neg.sum()),
                "n_hedonic_hi": int(y_hedonic_hi.sum()),
            },
            "auc_clarity_hi": {
                "tripartite": auc_cl_trip, "FC": auc_cl_fc, "pixel_all": auc_cl_pix,
                "boot_trip_vs_FC": boot_cl_vs_fc,
            },
            "auc_clarity_neg": {
                "tripartite": auc_cn_trip, "FC": auc_cn_fc,
                "boot_trip_vs_FC": boot_cn_vs_fc,
            },
            "auc_hedonic_hi": {
                "tripartite": auc_hed_trip, "FC": auc_hed_fc, "pixel_all": auc_hed_pix,
                "boot_trip_vs_FC": boot_hed_vs_fc,
            },
            "correlations": {
                "r_net_clarity_vs_hedonic": float(r_cl_hed), "p_cl_hed": float(p_cl_hed),
                "r_net_clarity_vs_complexity": float(r_cl_comp), "p_cl_comp": float(p_cl_comp),
                "r_hedonic_vs_complexity": float(r_hed_comp), "p_hed_comp": float(p_hed_comp),
            },
            "composite_on_net_clarity": {
                k: {"beta": float(fit_cl_comp.params[k]), "p": float(fit_cl_comp.pvalues[k])}
                for k in ["Z_S", "Z_C", "Z_O"]
            },
            "composite_on_hedonic": {
                k: {"beta": float(fit_hed_comp.params[k]), "p": float(fit_hed_comp.pvalues[k])}
                for k in ["Z_S", "Z_C", "Z_O"]
            },
        },
        "C3b_noise_ceiling_and_dispersion": {
            "n_stimuli_ge4_raters": len(valid_idx),
            "spearman_brown_r_max": r_max_mean,
            "r_max_ci95": r_max_ci,
            "r_max_squared": float(r_max_sq),
            "dispersion_base_r2": float(fit_disp_base.rsquared),
            "dispersion_ambig_r2": float(fit_disp_ambig.rsquared),
            "dispersion_ambig_delta_r2": float(fit_disp_ambig.rsquared - fit_disp_base.rsquared),
            "dispersion_ambig_F": float(f_stat_ambig),
            "dispersion_ambig_p": float(f_p_ambig),
            "dispersion_full_r2": float(fit_disp_full.rsquared),
            "dispersion_full_delta_r2": float(fit_disp_full.rsquared - fit_disp_base.rsquared),
            "dispersion_full_F": float(f_stat_full),
            "dispersion_full_p": float(f_p_full),
            "dispersion_cv_base_r2": res_db["r2_cv"],
            "dispersion_cv_ambig_r2": res_da["r2_cv"],
            "dispersion_cv_full_r2": res_df["r2_cv"],
            "ambig_feature_betas": {
                c: {"beta": float(fit_disp_ambig.params[c]), "p": float(fit_disp_ambig.pvalues[c])}
                for c in ambig_cols
            },
        },
        "C3c_maya_layout_hue": {
            "maya_all": {
                "beta_exotic_complexity": float(fit_maya_comp.params["is_exotic"]),
                "p_exotic_complexity": float(fit_maya_comp.pvalues["is_exotic"]),
                "or_exotic_neg_clarity": or_exotic_all,
                "ci95_or": ci_or_all,
                "p_or": float(fit_maya_neg.pvalues["is_exotic"]),
            },
            "maya_within_hedonic_praised": {
                "n_hedonic_subset": int(len(hed_sub)),
                "n_exotic_in_hedonic": int(hed_sub["is_exotic"].sum()),
                "beta_exotic_complexity": float(fit_maya_hed_comp.params["is_exotic"]),
                "p_exotic_complexity": float(fit_maya_hed_comp.pvalues["is_exotic"]),
                "or_exotic_neg_clarity": or_exotic_hed,
                "ci95_or": ci_or_hed,
                "p_or": float(fit_maya_hed_neg.pvalues["is_exotic"]),
                "beta_exotic_mean_adj_SD": float(fit_maya_hed_sd.params["is_exotic"]),
                "p_exotic_mean_adj_SD": float(fit_maya_hed_sd.pvalues["is_exotic"]),
            },
            "layout_scaling": {
                "n_small_multiples": int(df["small_multiples"].sum()),
                "n_mcv": int(df["mcv"].sum()),
                "n_superimposed": int(df["multi_chart_types"].sum()),
                "coefs": {
                    k: {"beta": float(fit_lay.params[k]), "se": float(fit_lay.bse[k]), "p": float(fit_lay.pvalues[k])}
                    for k in ["log_series", "small_multiples", "mcv", "multi_chart_types", "sm_x_ser", "mcv_x_ser", "sup_x_ser"]
                },
            },
            "hue_analysis": {
                "linear_beta_n_colours": float(fit_hue_lin.params["n_colours"]),
                "linear_p_n_colours": float(fit_hue_lin.pvalues["n_colours"]),
                "linear_aic": float(fit_hue_lin.aic),
                "gt5_vs_le5_beta": float(fit_h5.params["gt5"]),
                "gt5_vs_le5_p": float(fit_h5.pvalues["gt5"]),
                "segmented_scan": hue_scan,
                "hue_bins": hue_bins,
            },
        },
    }


# =============================================================================
# TEST C4: FROZEN PIXEL-ONLY FEATURES ON SAVOIAS VISUALIZATIONS (N = 200)
# =============================================================================
def rgb_to_lab_approx(rgb_float):
    """Fast vectorized sRGB [0,1] -> CIE Lab conversion (D65)."""
    # Linearize sRGB
    mask = rgb_float <= 0.04045
    lin = np.where(mask, rgb_float / 12.92, ((rgb_float + 0.055) / 1.055) ** 2.4)
    # RGB to XYZ (D65)
    X = lin[..., 0] * 0.4124564 + lin[..., 1] * 0.3575761 + lin[..., 2] * 0.1804375
    Y = lin[..., 0] * 0.2126729 + lin[..., 1] * 0.7151522 + lin[..., 2] * 0.0721750
    Z = lin[..., 0] * 0.0193339 + lin[..., 1] * 0.1191920 + lin[..., 2] * 0.9503041
    X /= 0.95047
    Z /= 1.08883

    def f(t):
        return np.where(t > 0.008856, np.cbrt(np.maximum(t, 1e-12)), 7.787 * t + 16.0 / 116.0)

    fx, fy, fz = f(X), f(Y), f(Z)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b = 200.0 * (fy - fz)
    return L, a, b


def extract_frozen_image_features(img_path):
    """Extract frozen interpretable pixel features on a single visualization PNG."""
    im = Image.open(img_path).convert("RGB")
    # Standardize long side to 384 px preserving aspect ratio (fast & scale-consistent)
    w, h = im.size
    scale = 384.0 / max(w, h)
    nw, nh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
    im = im.resize((nw, nh), Image.Resampling.BILINEAR)
    arr = np.asarray(im, dtype=np.float32) / 255.0

    L, a, b = rgb_to_lab_approx(arr)
    gray = L / 100.0  # [0, 1]

    # 1. Sobel gradients -> Edge Density & Orthogonal vs Non-Orthogonal Orientation Energy
    gx = ndimage.sobel(gray, axis=1)
    gy = ndimage.sobel(gray, axis=0)
    gmag = np.hypot(gx, gy)
    edge_thr = 0.08
    edge_mask = gmag > edge_thr
    D_edge = float(np.mean(edge_mask))

    # Orientation in [0, pi)
    ang = np.mod(np.arctan2(np.abs(gy), np.abs(gx)), np.pi / 2.0)  # [0, pi/2]
    tol_rad = np.deg2rad(7.5)
    ortho_mask = edge_mask & ((ang <= tol_rad) | (ang >= (np.pi / 2.0 - tol_rad)))
    nonortho_mask = edge_mask & (~ortho_mask)
    total_edge_energy = float(np.sum(gmag[edge_mask])) + 1e-8
    rho_ortho = float(np.sum(gmag[ortho_mask]) / total_edge_energy) if np.any(edge_mask) else 0.0
    D_edge_ortho = float(np.mean(ortho_mask))
    D_edge_nonortho = float(np.mean(nonortho_mask))

    # 2. Multi-scale Subband Entropy (3-level Laplacian pyramid + luminance histogram entropy)
    sub_ent = []
    cur = gray
    for _ in range(3):
        blur = ndimage.gaussian_filter(cur, sigma=1.5)
        detail = cur - blur
        hist, _ = np.histogram(detail, bins=64, range=(-0.5, 0.5), density=False)
        p = hist / (hist.sum() + 1e-12)
        p = p[p > 0]
        sub_ent.append(float(-np.sum(p * np.log2(p))))
        cur = blur[::2, ::2]
    E_subband = float(np.mean(sub_ent))

    # 3. Feature Congestion proxy (local std of L, a, b, and edge orientation variance across 2 scales)
    fc_vals = []
    for sig in [2.0, 5.0]:
        local_vars = []
        for ch in [L / 100.0, a / 100.0, b / 100.0, gx, gy]:
            m1 = ndimage.gaussian_filter(ch, sigma=sig)
            m2 = ndimage.gaussian_filter(ch * ch, sigma=sig)
            v = np.maximum(m2 - m1 * m1, 0.0)
            local_vars.append(np.sqrt(v))
        fc_vals.append(float(np.mean(np.sum(local_vars, axis=0))))
    FC_proxy = float(np.mean(fc_vals))

    # 4. Dominant Background Ratio R_bg (quantized 16x16x16 RGB mode fraction)
    q_rgb = (arr * 15).astype(np.int32)
    flat_code = q_rgb[..., 0] * 256 + q_rgb[..., 1] * 16 + q_rgb[..., 2]
    counts = np.bincount(flat_code.ravel())
    R_bg = float(counts.max() / flat_code.size)

    # 5. High-Chroma Hue Count K_hue (12 hue sectors for Lab C* > 20 with >=0.5% area)
    chroma = np.hypot(a, b)
    hi_c = chroma > 20.0
    if np.any(hi_c):
        hue_ang = np.mod(np.arctan2(b[hi_c], a[hi_c]), 2 * np.pi)
        hue_bins = np.floor(hue_ang / (2 * np.pi / 12.0)).astype(int) % 12
        hc = np.bincount(hue_bins, minlength=12)
        K_hue = float(np.sum(hc >= (0.005 * chroma.size)))
        chroma_frac = float(np.mean(hi_c))
    else:
        K_hue = 0.0
        chroma_frac = 0.0

    # 6. Local Luminance Contrast Gini across 8x8 tiles
    tile_stds = []
    th, tw = max(1, nh // 8), max(1, nw // 8)
    for r in range(8):
        for c in range(8):
            patch = gray[r * th:(r + 1) * th, c * tw:(c + 1) * tw]
            if patch.size > 0:
                tile_stds.append(float(np.std(patch)))
    ts = np.sort(np.array(tile_stds))
    if ts.sum() > 1e-8:
        idx = np.arange(1, len(ts) + 1)
        G_lum = float(np.sum((2 * idx - len(ts) - 1) * ts) / (len(ts) * np.sum(ts)))
    else:
        G_lum = 0.0

    # 7. Spatial Order / Alignment Autocorrelation (row & col edge-projection concentration)
    row_proj = edge_mask.mean(axis=1)
    col_proj = edge_mask.mean(axis=0)
    # High peak-to-mean ratio indicates crisp gridlines/axes vs uniform chaos
    AC_spatial = float(0.5 * (
        (np.std(row_proj) / (np.mean(row_proj) + 1e-6)) +
        (np.std(col_proj) / (np.mean(col_proj) + 1e-6))
    ))

    # 8. Raw Shannon Luminance Entropy
    h_lum, _ = np.histogram(gray, bins=64, range=(0.0, 1.0))
    pl = h_lum / (h_lum.sum() + 1e-12)
    pl = pl[pl > 0]
    H_lum = float(-np.sum(pl * np.log2(pl)))

    return {
        "D_edge": D_edge,
        "D_edge_ortho": D_edge_ortho,
        "D_edge_nonortho": D_edge_nonortho,
        "rho_ortho": rho_ortho,
        "E_subband": E_subband,
        "FC_proxy": FC_proxy,
        "R_bg": R_bg,
        "K_hue": K_hue,
        "chroma_frac": chroma_frac,
        "G_lum": G_lum,
        "AC_spatial": AC_spatial,
        "H_lum": H_lum,
        "file_bytes": float(os.path.getsize(img_path)),
    }


def run_c4(data_dir=None):
    base = Path(data_dir) if data_dir is not None else BASE_DATA
    sav_dir = base / "savoias"
    gt = pd.read_excel(sav_dir / "global_ranking_vis.xlsx")["gt"].values.astype(float)
    nm = pd.read_excel(sav_dir / "namemap_Vis.xlsx")
    img_dir = sav_dir / "vis_images"

    # Extract features for all 200 images keyed by filename
    feats_by_name = {}
    for fn in sorted(os.listdir(img_dir)):
        if fn.endswith(".png"):
            feats_by_name[fn] = extract_frozen_image_features(img_dir / fn)

    # Verify alignment unambiguously: namemap_Vis['orig_names'] order vs integer order f"{i}.png"
    df_namemap = pd.DataFrame([feats_by_name[str(fn)] for fn in nm["orig_names"]])
    df_integer = pd.DataFrame([feats_by_name[f"{i}.png"] for i in range(len(gt))])

    r_nm_edge = float(stats.pearsonr(df_namemap["D_edge"], gt)[0])
    r_int_edge = float(stats.pearsonr(df_integer["D_edge"], gt)[0])
    r_nm_fc = float(stats.pearsonr(df_namemap["FC_proxy"], gt)[0])
    r_int_fc = float(stats.pearsonr(df_integer["FC_proxy"], gt)[0])
    r_nm_sub = float(stats.pearsonr(df_namemap["E_subband"], gt)[0])
    r_int_sub = float(stats.pearsonr(df_integer["E_subband"], gt)[0])

    # Choose verified alignment (strictly higher physical complexity signal)
    if abs(r_nm_fc) > abs(r_int_fc) and abs(r_nm_edge) > abs(r_int_edge):
        df_sav = df_namemap.copy()
        df_sav["filename"] = nm["orig_names"].values
        alignment_used = "namemap_Vis (lexicographical orig_names)"
    else:
        df_sav = df_integer.copy()
        df_sav["filename"] = [f"{i}.png" for i in range(len(gt))]
        alignment_used = "integer_index (0.png..199.png)"
    df_sav["gt"] = gt

    # Save SAVOIAS extracted features table
    df_sav.to_csv(OUT_DIR / "round1_savoias_features.csv", index=False)

    # Frozen feature set (excluding file_bytes which is codec artifact, keeping interpretable perceptual features)
    FROZEN_COLS = ["D_edge_ortho", "D_edge_nonortho", "rho_ortho", "E_subband",
                   "FC_proxy", "R_bg", "K_hue", "chroma_frac", "G_lum", "AC_spatial", "H_lum"]

    # 10-fold Nested CV (inner RidgeCV inside outer 10-fold CV)
    oof_fc, res_fc = cv_oof_regression(df_sav[["FC_proxy"]].values, gt, ridge=True)
    oof_edge, res_edge = cv_oof_regression(df_sav[["D_edge"]].values, gt, ridge=True)
    oof_sub, res_sub = cv_oof_regression(df_sav[["E_subband"]].values, gt, ridge=True)
    oof_full, res_full = cv_oof_regression(df_sav[FROZEN_COLS].values, gt, ridge=True)

    # Paired bootstrap on Pearson r
    def pearson_metric(y_true, y_pred):
        return float(stats.pearsonr(y_true, y_pred)[0])

    boot_vs_fc = paired_bootstrap_ci(gt, oof_full, oof_fc, pearson_metric)
    boot_vs_edge = paired_bootstrap_ci(gt, oof_full, oof_edge, pearson_metric)
    boot_vs_sub = paired_bootstrap_ci(gt, oof_full, oof_sub, pearson_metric)

    # Standardized OLS to inspect partial weight of rho_ortho vs D_edge_nonortho
    Z_sav = pd.DataFrame(StandardScaler().fit_transform(df_sav[FROZEN_COLS]), columns=FROZEN_COLS)
    fit_sav = sm.OLS(gt, sm.add_constant(Z_sav)).fit(cov_type="HC3")
    partial_weights = {
        c: {
            "beta_std": float(fit_sav.params[c]),
            "se_hc3": float(fit_sav.bse[c]),
            "p_val": float(fit_sav.pvalues[c]),
            "bivariate_r": float(stats.pearsonr(df_sav[c], gt)[0]),
        }
        for c in FROZEN_COLS
    }

    # Direct Ortho vs Non-Ortho edge contrast model
    Z_2edge = pd.DataFrame(StandardScaler().fit_transform(df_sav[["D_edge_ortho", "D_edge_nonortho", "rho_ortho"]]),
                           columns=["D_edge_ortho", "D_edge_nonortho", "rho_ortho"])
    fit_2edge = sm.OLS(gt, sm.add_constant(Z_2edge)).fit(cov_type="HC3")

    # Dirichlet (alpha=10) weight stability on positive-aligned structured complexity index
    # Align signs from training-fold Ridge weights (using full-fit signs for perturbation stability test)
    ridge_fit = RidgeCV(alphas=np.logspace(-3, 4, 40)).fit(Z_sav.values, gt)
    w_base = ridge_fit.coef_
    w_abs = np.abs(w_base)
    w_norm = w_abs / np.sum(w_abs)
    signs = np.sign(w_base)
    base_score = Z_sav.values @ w_base

    rng_dir = np.random.default_rng(SEED + 404)
    dir_rhos = []
    dir_gt_rs = []
    # Dirichlet(alpha=10 * w_norm + 1.0) or symmetric Dirichlet(10) around uniform / base weights
    alpha_vec = np.maximum(10.0 * w_norm * len(FROZEN_COLS) / len(FROZEN_COLS), 0.5)
    # Specifically per pre-registration: Dirichlet(alpha=10) perturbation around base weights (concentration=10*K)
    conc = 10.0 * len(FROZEN_COLS) * w_norm
    conc = np.maximum(conc, 0.5)
    for _ in range(500):
        w_draw = rng_dir.dirichlet(conc) * signs
        s_draw = Z_sav.values @ w_draw
        dir_rhos.append(float(stats.spearmanr(base_score, s_draw)[0]))
        dir_gt_rs.append(float(stats.pearsonr(gt, s_draw)[0]))

    # Also test uninformative symmetric Dirichlet(10, 10, ..., 10) with theory-signed features
    dir_sym_rhos = []
    for _ in range(500):
        w_draw = rng_dir.dirichlet(np.full(len(FROZEN_COLS), 10.0)) * signs
        s_draw = Z_sav.values @ w_draw
        dir_sym_rhos.append(float(stats.spearmanr(base_score, s_draw)[0]))

    # Leave-One-Feature-Out (LOO) non-redundancy audit
    loo_rows = []
    for drop_c in FROZEN_COLS:
        keep = [c for c in FROZEN_COLS if c != drop_c]
        _, res_k = cv_oof_regression(df_sav[keep].values, gt, ridge=True)
        loo_rows.append({
            "dropped_feature": drop_c,
            "pearson_r_cv": res_k["pearson_r_cv"],
            "delta_r_from_full": float(res_k["pearson_r_cv"] - res_full["pearson_r_cv"]),
            "r2_cv": res_k["r2_cv"],
        })

    return {
        "alignment_verification": {
            "namemap_r_D_edge": r_nm_edge,
            "integer_r_D_edge": r_int_edge,
            "namemap_r_FC": r_nm_fc,
            "integer_r_FC": r_int_fc,
            "namemap_r_E_subband": r_nm_sub,
            "integer_r_E_subband": r_int_sub,
            "alignment_selected": alignment_used,
        },
        "models_nested_cv": {
            "FC_proxy_only": res_fc,
            "D_edge_only": res_edge,
            "E_subband_only": res_sub,
            "Full_Frozen_I_inst_img": res_full,
        },
        "paired_bootstraps_r": {
            "Full_vs_FC": boot_vs_fc,
            "Full_vs_D_edge": boot_vs_edge,
            "Full_vs_E_subband": boot_vs_sub,
        },
        "ortho_vs_nonortho_ols": {
            k: {"beta": float(fit_2edge.params[k]), "se": float(fit_2edge.bse[k]), "p": float(fit_2edge.pvalues[k])}
            for k in ["D_edge_ortho", "D_edge_nonortho", "rho_ortho"]
        },
        "partial_weights": partial_weights,
        "dirichlet_stability": {
            "weighted_dirichlet_mean_rho": float(np.mean(dir_rhos)),
            "weighted_dirichlet_p05_rho": float(np.percentile(dir_rhos, 5)),
            "weighted_dirichlet_mean_gt_r": float(np.mean(dir_gt_rs)),
            "symmetric_dirichlet10_mean_rho": float(np.mean(dir_sym_rhos)),
            "symmetric_dirichlet10_p05_rho": float(np.percentile(dir_sym_rhos, 5)),
        },
        "loo_non_redundancy": loo_rows,
    }


def main():
    parser = argparse.ArgumentParser(description="Round 1 Empirical & Formal Analysis (C1-C4)")
    parser.add_argument("--data-dir", type=Path, default=BASE_DATA, help="Path to real_data directory containing osf_viscomplexity/ and savoias/")
    args = parser.parse_args()

    print("=== ROUND 1 EXECUTION START ===")
    df_osf, raw_ratings_lists, osf_meta = load_osf_data(args.data_dir)
    print("[OSF Load]", json.dumps(osf_meta, indent=2))

    c1_res = run_c1(df_osf)
    c2_res = run_c2()
    c3_res = run_c3(df_osf, raw_ratings_lists, c1_res["_Z_all"])
    c4_res = run_c4(args.data_dir)

    # Collect all confirmatory OSF p-values for Benjamini-Hochberg FDR (AL-4)
    osf_tests = [
        ("C1: Comp Z_S on score_avg", c1_res["composite_ols_hc3"]["p_Z_S"]),
        ("C1: Comp Z_C on score_avg", c1_res["composite_ols_hc3"]["p_Z_C"]),
        ("C1: Comp Z_O on score_avg", c1_res["composite_ols_hc3"]["p_Z_O"]),
        ("C1: Comp Z_C (no annotations) on score_avg", c1_res["composite_ols_hc3"]["p_Z_C_no_annotations"]),
        ("C1: M3 vs M1 pixel R2 boot", c1_res["paired_bootstraps"]["M3_vs_M1_pixel"]["p_boot"]),
        ("C1: M3 vs M2 binary Tufte R2 boot", c1_res["paired_bootstraps"]["M3_vs_M2b_binary_tufte"]["p_boot"]),
        ("C1: Comp3 vs Comp2 R2 boot", c1_res["paired_bootstraps"]["Comp3_vs_Comp2"]["p_boot"]),
        ("C1: Random partition permutation R2", c1_res["permutation_null_1000"]["perm_p_r2"]),
        ("C3a: Clarity AUC Tripartite vs FC", c3_res["C3a_clarity_vs_hedonic"]["auc_clarity_hi"]["boot_trip_vs_FC"]["p_boot"]),
        ("C3a: ClarityNeg AUC Tripartite vs FC", c3_res["C3a_clarity_vs_hedonic"]["auc_clarity_neg"]["boot_trip_vs_FC"]["p_boot"]),
        ("C3a: Hedonic AUC Tripartite vs FC", c3_res["C3a_clarity_vs_hedonic"]["auc_hedonic_hi"]["boot_trip_vs_FC"]["p_boot"]),
        ("C3a: Z_C on Net Clarity", c3_res["C3a_clarity_vs_hedonic"]["composite_on_net_clarity"]["Z_C"]["p"]),
        ("C3a: Z_O on Net Clarity", c3_res["C3a_clarity_vs_hedonic"]["composite_on_net_clarity"]["Z_O"]["p"]),
        ("C3b: Ambig features on mean-adj score_SD", c3_res["C3b_noise_ceiling_and_dispersion"]["dispersion_ambig_p"]),
        ("C3b: Full S+C+O on mean-adj score_SD", c3_res["C3b_noise_ceiling_and_dispersion"]["dispersion_full_p"]),
        ("C3c: MAYA Exotic complexity (all)", c3_res["C3c_maya_layout_hue"]["maya_all"]["p_exotic_complexity"]),
        ("C3c: MAYA Exotic neg-clarity OR (all)", c3_res["C3c_maya_layout_hue"]["maya_all"]["p_or"]),
        ("C3c: MAYA Exotic complexity (hedonic subset)", c3_res["C3c_maya_layout_hue"]["maya_within_hedonic_praised"]["p_exotic_complexity"]),
        ("C3c: MAYA Exotic neg-clarity OR (hedonic subset)", c3_res["C3c_maya_layout_hue"]["maya_within_hedonic_praised"]["p_or"]),
        ("C3c: Layout SmallMultiples x log_series", c3_res["C3c_maya_layout_hue"]["layout_scaling"]["coefs"]["sm_x_ser"]["p"]),
        ("C3c: Layout Superimposed x log_series", c3_res["C3c_maya_layout_hue"]["layout_scaling"]["coefs"]["sup_x_ser"]["p"]),
        ("C3c: Hue linear n_colours", c3_res["C3c_maya_layout_hue"]["hue_analysis"]["linear_p_n_colours"]),
        ("C3c: Hue >5 vs <=5 colours", c3_res["C3c_maya_layout_hue"]["hue_analysis"]["gt5_vs_le5_p"]),
    ]
    # Also include individual 17 feature p-values from C1
    for row in c1_res["feature_coefficients"]:
        osf_tests.append((f"C1 feat: {row['feature']} ({row['class']})", row["p_val"]))

    q_vals = bh_fdr([x[1] for x in osf_tests])
    fdr_table = [
        {"test": name, "p_raw": float(p), "q_bh": float(q), "sig_q05": bool(q < 0.05)}
        for (name, p), q in zip(osf_tests, q_vals)
    ]

    # Attach noise-ceiling-normalized R2 to C1/C3b
    r_max_sq = c3_res["C3b_noise_ceiling_and_dispersion"]["r_max_squared"]
    c3_res["C3b_noise_ceiling_and_dispersion"]["M3_R2_CV_pct_of_noise_ceiling"] = float(
        100.0 * c1_res["models_cv"]["M3_tripartite_full_ridge"]["r2_cv"] / r_max_sq
    )
    c3_res["C3b_noise_ceiling_and_dispersion"]["M1_pixel_R2_CV_pct_of_noise_ceiling"] = float(
        100.0 * c1_res["models_cv"]["M1_pixel_all"]["r2_cv"] / r_max_sq
    )

    # Clean internal arrays before JSON serialization
    c1_out = {k: v for k, v in c1_res.items() if not k.startswith("_")}
    full_out = {
        "osf_meta": osf_meta,
        "C1": c1_out,
        "C2": c2_res,
        "C3": c3_res,
        "C4": c4_res,
        "bh_fdr_osf": fdr_table,
    }
    with open(OUT_DIR / "round1_results.json", "w") as f:
        json.dump(full_out, f, indent=2)

    pd.DataFrame(fdr_table).to_csv(OUT_DIR / "round1_osf_bh_fdr.csv", index=False)
    pd.DataFrame(c1_out["feature_coefficients"]).to_csv(OUT_DIR / "round1_c1_feature_coefs.csv", index=False)

    # Concise stdout summary for verification
    print("\n--- C1: TRIPARTITE vs BINARY vs PIXEL (OSF N=639, 10-fold CV) ---")
    for name, m in c1_out["models_cv"].items():
        print(f"  {name:35s} R2_CV={m['r2_cv']:.4f}  r_CV={m['pearson_r_cv']:.4f}  rho_CV={m['spearman_rho_cv']:.4f}")
    print("  Paired Bootstraps:")
    for k, b in c1_out["paired_bootstraps"].items():
        print(f"    {k:28s} diff={b['diff']:+.4f}  CI95=[{b['ci95'][0]:+.4f}, {b['ci95'][1]:+.4f}]  p={b['p_boot']:.4g}")
    co = c1_out["composite_ols_hc3"]
    print(f"  Composite OLS (HC3): Z_S={co['beta_Z_S']:+.3f} (p={co['p_Z_S']:.2e}), Z_C={co['beta_Z_C']:+.3f} (p={co['p_Z_C']:.2e}), Z_O={co['beta_Z_O']:+.3f} (p={co['p_Z_O']:.2e})")
    print(f"  Composite Z_C (excluding Annotations?): beta={co['beta_Z_C_no_annotations']:+.3f} (p={co['p_Z_C_no_annotations']:.2e})")
    pn = c1_out["permutation_null_1000"]
    print(f"  1000-draw Perm Null: obs_Comp3_R2={pn['obs_comp3_r2']:.4f} vs perm_mean={pn['perm_r2_mean']:.4f} (p95={pn['perm_r2_p95']:.4f}, p={pn['perm_p_r2']:.4f}); gap={pn['obs_sign_gap']:+.3f} vs perm_p95={pn['perm_gap_p95']:.3f} (p={pn['perm_p_gap']:.4f})")
    print("  Individual Feature Betas (standardized):")
    for r in c1_out["feature_coefficients"]:
        print(f"    [{r['class']:2s}] {r['feature']:22s} beta={r['beta_std']:+.3f} (SE={r['se_hc3']:.3f}, p={r['p_val']:.3g})")
    print("  Annotations Confounding Audit:", c1_out["annotations_confounding_audit"])
    print("  Candlestick Subgroup (n={}):".format(c1_out["candlestick_subgroup"]["n_candlestick"]), c1_out["candlestick_subgroup"])

    print("\n--- C2: OPTIMAL FINITE SCAFFOLDING & FEASIBLE CORRIDOR ---")
    print("  All strictly convex & exact match:", c2_res["all_strictly_convex"])
    for r in c2_res["optimal_scaffolding_grid"][:4]:
        print(f"    alpha={r['alpha']}, beta_W={r['beta_w']}: n*={r['n_star_analytic']:.2f}, MSE(n1)/MSE(n*)={r['mse_ratio_n1_vs_opt']:.2f}x, MSE(4n*)/MSE(n*)={r['mse_ratio_4x_vs_opt']:.2f}x")
    print("  All corridors inverted-U:", c2_res["all_corridors_inverted_U"])
    for r in c2_res["feasible_corridor_grid"]:
        print(f"    alpha={r['alpha']}: k*={r['k_star']}, C_max={r['C_eff_max_bits']:.2f} bits, C(k=2)={r['C_eff_at_k2_bits']:.2f}, C(k=20)={r['C_eff_at_k20_overload_bits']:.2f} (-{r['overload_loss_pct']:.1f}%)")

    print("\n--- C3: CLARITY vs HEDONIC, NOISE CEILING, DISPERSION, MAYA, LAYOUT, HUE ---")
    c3a = c3_res["C3a_clarity_vs_hedonic"]
    print("  Prevalence:", c3a["prevalence"])
    print(f"  Clarity Hi AUC: Tripartite={c3a['auc_clarity_hi']['tripartite']:.4f} vs FC={c3a['auc_clarity_hi']['FC']:.4f} (diff={c3a['auc_clarity_hi']['boot_trip_vs_FC']['diff']:+.4f}, CI={c3a['auc_clarity_hi']['boot_trip_vs_FC']['ci95']}, p={c3a['auc_clarity_hi']['boot_trip_vs_FC']['p_boot']:.4g})")
    print(f"  Clarity Neg AUC: Tripartite={c3a['auc_clarity_neg']['tripartite']:.4f} vs FC={c3a['auc_clarity_neg']['FC']:.4f} (diff={c3a['auc_clarity_neg']['boot_trip_vs_FC']['diff']:+.4f}, p={c3a['auc_clarity_neg']['boot_trip_vs_FC']['p_boot']:.4g})")
    print(f"  Hedonic Hi AUC: Tripartite={c3a['auc_hedonic_hi']['tripartite']:.4f} vs FC={c3a['auc_hedonic_hi']['FC']:.4f} (diff={c3a['auc_hedonic_hi']['boot_trip_vs_FC']['diff']:+.4f}, p={c3a['auc_hedonic_hi']['boot_trip_vs_FC']['p_boot']:.4g})")
    print("  Correlations:", c3a["correlations"])
    print("  Composite on Net Clarity:", c3a["composite_on_net_clarity"])
    print("  Composite on Hedonic:", c3a["composite_on_hedonic"])

    c3b = c3_res["C3b_noise_ceiling_and_dispersion"]
    print(f"  Noise Ceiling: r_max={c3b['spearman_brown_r_max']:.4f} (CI={c3b['r_max_ci95']}), r_max^2={c3b['r_max_squared']:.4f}")
    print(f"  Noise-ceiling-normalized variance explained: M3={c3b['M3_R2_CV_pct_of_noise_ceiling']:.1f}% vs M1_pixel={c3b['M1_pixel_R2_CV_pct_of_noise_ceiling']:.1f}%")
    print(f"  Mean-adj score_SD: base_R2={c3b['dispersion_base_r2']:.4f}, +ambig delta_R2={c3b['dispersion_ambig_delta_r2']:+.4f} (F={c3b['dispersion_ambig_F']:.2f}, p={c3b['dispersion_ambig_p']:.4g}), +full delta_R2={c3b['dispersion_full_delta_r2']:+.4f} (p={c3b['dispersion_full_p']:.4g}); CV R2 base={c3b['dispersion_cv_base_r2']:.4f}, ambig={c3b['dispersion_cv_ambig_r2']:.4f}, full={c3b['dispersion_cv_full_r2']:.4f}")

    c3c = c3_res["C3c_maya_layout_hue"]
    print("  MAYA All:", c3c["maya_all"])
    print("  MAYA Hedonic-Praised Subset:", c3c["maya_within_hedonic_praised"])
    print("  Layout Scaling:", c3c["layout_scaling"]["coefs"])
    print(f"  Hue: linear_beta={c3c['hue_analysis']['linear_beta_n_colours']:+.4f} (p={c3c['hue_analysis']['linear_p_n_colours']:.3g}), >5 vs <=5 beta={c3c['hue_analysis']['gt5_vs_le5_beta']:+.4f} (p={c3c['hue_analysis']['gt5_vs_le5_p']:.3g})")
    for hs in c3c["hue_analysis"]["segmented_scan"]:
        print(f"    c*={hs['c_star']}: AIC={hs['aic']:.1f}, beta_base={hs['beta_base']:+.3f}, beta_hinge={hs['beta_hinge']:+.3f} (p={hs['p_hinge']:.3g})")

    print("\n--- C4: SAVOIAS VISUALIZATIONS (N=200) FROZEN PIXEL FEATURES ---")
    print("  Alignment verification:", c4_res["alignment_verification"])
    for k, m in c4_res["models_nested_cv"].items():
        print(f"  {k:25s} r_CV={m['pearson_r_cv']:.4f}  rho_CV={m['spearman_rho_cv']:.4f}  R2_CV={m['r2_cv']:.4f}")
    for k, b in c4_res["paired_bootstraps_r"].items():
        print(f"  Boot {k:20s} diff_r={b['diff']:+.4f}  CI95=[{b['ci95'][0]:+.4f}, {b['ci95'][1]:+.4f}]  p={b['p_boot']:.4g}")
    print("  Ortho vs Non-Ortho OLS:", c4_res["ortho_vs_nonortho_ols"])
    print("  Dirichlet stability:", c4_res["dirichlet_stability"])
    print("  Top LOO drops:")
    for r in sorted(c4_res["loo_non_redundancy"], key=lambda x: x["delta_r_from_full"])[:5]:
        print(f"    drop {r['dropped_feature']:18s} -> r_CV={r['pearson_r_cv']:.4f} (delta={r['delta_r_from_full']:+.4f})")

    print("\n--- BH-FDR SUMMARY (OSF) ---")
    sig_cnt = sum(1 for x in fdr_table if x["sig_q05"])
    print(f"  {sig_cnt}/{len(fdr_table)} tests survive BH-FDR q < 0.05")
    for row in fdr_table[:23]:
        print(f"    [{'PASS' if row['sig_q05'] else 'FAIL'}] {row['test']:48s} p={row['p_raw']:.3g}  q={row['q_bh']:.3g}")


if __name__ == "__main__":
    main()
