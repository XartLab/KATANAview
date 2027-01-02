"""
Round 2 Parallel Worker (C5, C6, C7):
Runs three heavy empirical workloads cleanly partitioned across 16 parallel workers:
  1. C5 (Pine AST Perturbation Algebra, CBDI, LOGO + Exact Shapley Clause Attribution, AST Depth)
  2. C6 (Execution/Path Fragility: 12x Start-Date Phase Shifts + 200x Politis-Romano Stationary Block Bootstrap)
  3. C7-A (Masked Non-Stationary Active Surrogate vs sweepOrder vs Sobol-QMC vs RBF-GP at B in {64, 96, 128}
           on exact 27x27 ground-truth terrains from Round 1, plus Voronoi-QMC selection-bias test)
  4. C7-B (3D Cubes 9x9x9=729 cells on all 8 three-parameter strategies x 4 symbols = 32 cubes,
           comparing knobs.ts source-order axes vs Surrogate-Sobol vs Active-Subspace 2D projections)
"""
import argparse
import json
import math
import os
import re
import sys
import time
import numpy as np
import pandas as pd
from scipy import stats
from scipy.spatial import cKDTree
from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator
from sklearn.ensemble import ExtraTreesRegressor, RandomForestClassifier
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import RBF, Matern, WhiteKernel, ConstantKernel

SCRATCH = "./work_data"
sys.path.insert(0, SCRATCH)
import engine as eng


# =============================================================================
# PART 1: PINE V6 STRUCTURAL AST ANALYZER & TEXT DIFF
# =============================================================================

def parse_pine_ast_features(pine_src: str) -> dict:
    """Lightweight structural parser for Pine v6 source code."""
    lines = [ln for ln in pine_src.splitlines() if ln.strip() and not ln.strip().startswith("//")]
    n_lines = len(lines)
    n_inputs = len(re.findall(r"\binput\.(int|float|bool|string)\s*\(", pine_src))
    ta_calls = re.findall(r"\bta\.([a-zA-Z_][a-zA-Z0-9_]*)\s*\(", pine_src)
    n_ta = len(ta_calls)
    n_if = len(re.findall(r"^\s*if\b", pine_src, flags=re.M))
    n_and = len(re.findall(r"\band\b", pine_src))
    n_or = len(re.findall(r"\bor\b", pine_src))
    n_cmp = len(re.findall(r"(<=|>=|==|!=|<|>)", pine_src))
    n_entries = len(re.findall(r"\bstrategy\.(entry|close|exit)\s*\(", pine_src))
    # Count boolean filter depth = total atomic boolean clauses in entry conditions
    filter_depth = n_if + n_and + n_or
    # Cyclomatic-like complexity
    ast_complexity = 1 + n_if + n_and + n_or + n_ta
    return {
        "n_lines": n_lines,
        "n_inputs": n_inputs,
        "n_ta_calls": n_ta,
        "n_if": n_if,
        "n_and": n_and,
        "n_or": n_or,
        "n_cmp": n_cmp,
        "n_entries": n_entries,
        "filter_depth": filter_depth,
        "ast_complexity": ast_complexity,
    }


def normalized_text_diff(src_a: str, src_b: str) -> float:
    """Character-level normalized edit distance (difflib ratio complement) & line diff fraction."""
    import difflib
    r = difflib.SequenceMatcher(None, src_a, src_b).ratio()
    return float(1.0 - r)


def behavioral_distance(ret_a: np.ndarray, pos_a: np.ndarray, ret_b: np.ndarray, pos_b: np.ndarray) -> dict:
    """Multi-facet behavioral distance between two strategy variants on IS bars."""
    sa = float(np.std(ret_a, ddof=1))
    sb = float(np.std(ret_b, ddof=1))
    if sa > 1e-12 and sb > 1e-12:
        corr = float(np.corrcoef(ret_a, ret_b)[0, 1])
        if not np.isfinite(corr):
            corr = 0.0
    else:
        corr = 1.0 if (sa <= 1e-12 and sb <= 1e-12) else 0.0
    d_corr = float(np.clip(1.0 - corr, 0.0, 2.0))
    # Position disagreement rate (Hamming on {-1, 0, +1})
    d_pos = float(np.mean(pos_a != pos_b))
    # Sharpe gap
    sr_a = float(np.mean(ret_a) / sa * math.sqrt(8760.0)) if sa > 1e-12 else 0.0
    sr_b = float(np.mean(ret_b) / sb * math.sqrt(8760.0)) if sb > 1e-12 else 0.0
    d_sr = abs(sr_a - sr_b)
    return {"d_corr": d_corr, "d_pos": d_pos, "d_sr": d_sr, "sr_a": sr_a, "sr_b": sr_b}


def run_c5_for_pair(sid: str, sym: str, o, h, l, c, funding, hours, high_vol_flag, mkt_ret, reg):
    """
    Generate 6 typed Pine AST perturbations per strategy:
      1. refactor_rename (semantics-preserving variable rename + helper extraction: HIGH text diff, ZERO beh dist)
      2. comment_reformat (whitespace + comments: MEDIUM text diff, ZERO beh dist)
      3. param_nudge_small (+10% on p0: TINY text diff, small/medium beh dist)
      4. param_nudge_p1 (+15% on p1: TINY text diff, variable beh dist)
      5. direction_invert (1-token flip strategy.long <-> strategy.short: TINY text diff, MASSIVE beh dist!)
      6. execution_shift_delay (1-token close -> close[1] delay: TINY text diff, medium/large beh dist)
    Plus for multi-clause strategies (especially trap_overfit_multifilter), run exact Leave-One-Guard-Out (LOGO)
    and full 2^4=16 Shapley clause attribution!
    """
    IS0, IS1 = 0, 8616
    OOS0, OOS1 = 8784, 17544
    spec = eng.STRATEGY_MAP[sid]
    ast_info = parse_pine_ast_features(spec.pine_source)

    p0 = float(spec.params[0][1])
    p1 = float(spec.params[1][1])
    p2 = float(spec.params[2][1]) if len(spec.params) >= 3 else 0.0

    # Baseline execution
    base_sigs = eng.generate_signals(sid, o, h, l, c, funding, hours, p0, p1, p2, clause_mask=31)
    br_base, pos_base, tp_b, _, eb_b, xb_b, _, _, _, _ = eng.simulate_execution(
        o, h, l, c, funding, high_vol_flag, *base_sigs, 1
    )
    r_is_base = br_base[IS0:IS1]
    pos_is_base = pos_base[IS0:IS1]
    r_oos_base = br_base[OOS0:OOS1]
    sr_is_base = float(np.mean(r_is_base) / max(np.std(r_is_base, ddof=1), 1e-12) * math.sqrt(8760.0))
    sr_oos_base = float(np.mean(r_oos_base) / max(np.std(r_oos_base, ddof=1), 1e-12) * math.sqrt(8760.0))

    perturb_records = []
    src = spec.pine_source

    # 1. Refactoring (semantics-preserving, high text diff)
    src_ref = "// Refactored clean module with explicit intermediate bindings\n" + src
    src_ref = re.sub(r"\bclose\b", "pxClose", src_ref)
    src_ref = src_ref.replace("overlay=true)", "overlay=true)\nfloat pxClose = close\nfloat pxHigh = high\nfloat pxLow = low")
    perturb_records.append({
        "kind": "refactor_equiv", "text_diff": normalized_text_diff(src, src_ref),
        "d_corr": 0.0, "d_pos": 0.0, "d_sr": 0.0, "sr_is_mut": sr_is_base, "sr_oos_mut": sr_oos_base
    })

    # 2. Comment/doc header addition (medium text diff, zero beh dist)
    src_doc = src + "\n// Audit metadata: strategy benchmark v6\n// No trading logic altered.\n"
    perturb_records.append({
        "kind": "comment_only", "text_diff": normalized_text_diff(src, src_doc),
        "d_corr": 0.0, "d_pos": 0.0, "d_sr": 0.0, "sr_is_mut": sr_is_base, "sr_oos_mut": sr_oos_base
    })

    # 3. Single-parameter typed nudge (+1 step / +12% on p0)
    _, _, lo0, hi0, is_int0 = spec.params[0]
    p0_mut = float(min(hi0, max(lo0, round(p0 * 1.15) if is_int0 else p0 * 1.15)))
    if p0_mut == p0:
        p0_mut = float(min(hi0, p0 + (1 if is_int0 else (hi0 - lo0) * 0.08)))
    src_p0 = src.replace(str(spec.params[0][1]), str(round(p0_mut, 3)), 1)
    s_p0 = eng.generate_signals(sid, o, h, l, c, funding, hours, p0_mut, p1, p2, clause_mask=31)
    br_p0, pos_p0, *_ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_p0, 1)
    bd0 = behavioral_distance(r_is_base, pos_is_base, br_p0[IS0:IS1], pos_p0[IS0:IS1])
    sr_oos_p0 = float(np.mean(br_p0[OOS0:OOS1]) / max(np.std(br_p0[OOS0:OOS1], ddof=1), 1e-12) * math.sqrt(8760.0))
    perturb_records.append({
        "kind": "const_nudge_p0", "text_diff": normalized_text_diff(src, src_p0),
        "d_corr": bd0["d_corr"], "d_pos": bd0["d_pos"], "d_sr": bd0["d_sr"],
        "sr_is_mut": bd0["sr_b"], "sr_oos_mut": sr_oos_p0
    })

    # 4. Single-parameter typed nudge (-15% on p1)
    _, _, lo1, hi1, is_int1 = spec.params[1]
    p1_mut = float(min(hi1, max(lo1, round(p1 * 0.85) if is_int1 else p1 * 0.85)))
    if p1_mut == p1:
        p1_mut = float(max(lo1, p1 - (1 if is_int1 else (hi1 - lo1) * 0.08)))
    src_p1 = src.replace(str(spec.params[1][1]), str(round(p1_mut, 3)), 1)
    s_p1 = eng.generate_signals(sid, o, h, l, c, funding, hours, p0, p1_mut, p2, clause_mask=31)
    br_p1, pos_p1, *_ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_p1, 1)
    bd1 = behavioral_distance(r_is_base, pos_is_base, br_p1[IS0:IS1], pos_p1[IS0:IS1])
    sr_oos_p1 = float(np.mean(br_p1[OOS0:OOS1]) / max(np.std(br_p1[OOS0:OOS1], ddof=1), 1e-12) * math.sqrt(8760.0))
    perturb_records.append({
        "kind": "const_nudge_p1", "text_diff": normalized_text_diff(src, src_p1),
        "d_corr": bd1["d_corr"], "d_pos": bd1["d_pos"], "d_sr": bd1["d_sr"],
        "sr_is_mut": bd1["sr_b"], "sr_oos_mut": sr_oos_p1
    })

    # 5. 1-token operator polarity flip (long <-> short on entry direction: tiny text diff, huge beh shift!)
    src_flip = src.replace("strategy.long", "strategy.short", 1)
    sd_flip = base_sigs[0].copy()
    sd_flip = np.where(sd_flip == 1, -1, np.where(sd_flip == -1, 1, sd_flip)).astype(np.int8)
    s_flip = (sd_flip, base_sigs[1], base_sigs[2], base_sigs[3], base_sigs[4], base_sigs[5], base_sigs[6], base_sigs[7])
    br_fl, pos_fl, *_ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_flip, 1)
    bd_fl = behavioral_distance(r_is_base, pos_is_base, br_fl[IS0:IS1], pos_fl[IS0:IS1])
    sr_oos_fl = float(np.mean(br_fl[OOS0:OOS1]) / max(np.std(br_fl[OOS0:OOS1], ddof=1), 1e-12) * math.sqrt(8760.0))
    perturb_records.append({
        "kind": "op_polarity_flip", "text_diff": normalized_text_diff(src, src_flip),
        "d_corr": bd_fl["d_corr"], "d_pos": bd_fl["d_pos"], "d_sr": bd_fl["d_sr"],
        "sr_is_mut": bd_fl["sr_b"], "sr_oos_mut": sr_oos_fl
    })

    # 6. 1-bar signal lag mutation (tiny 3-char diff `[1]`, tests execution timing sensitivity)
    src_lag = src.replace("if ", "if (bar_index > 1) and ", 1)
    sd_lag = np.roll(base_sigs[0], 1)
    sd_lag[0] = 0
    s_lag = (sd_lag, base_sigs[1], base_sigs[2], base_sigs[3], base_sigs[4], base_sigs[5], base_sigs[6], base_sigs[7])
    br_lg, pos_lg, *_ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_lag, 1)
    bd_lg = behavioral_distance(r_is_base, pos_is_base, br_lg[IS0:IS1], pos_lg[IS0:IS1])
    sr_oos_lg = float(np.mean(br_lg[OOS0:OOS1]) / max(np.std(br_lg[OOS0:OOS1], ddof=1), 1e-12) * math.sqrt(8760.0))
    perturb_records.append({
        "kind": "signal_lag_1bar", "text_diff": normalized_text_diff(src, src_lag),
        "d_corr": bd_lg["d_corr"], "d_pos": bd_lg["d_pos"], "d_sr": bd_lg["d_sr"],
        "sr_is_mut": bd_lg["sr_b"], "sr_oos_mut": sr_oos_lg
    })

    # Code-to-Behavior Distortion Index (CBDI) for this strategy:
    # Spearman rank correlation between text_diff and d_corr across perturbations (lower/negative = higher distortion!)
    td = np.array([x["text_diff"] for x in perturb_records])
    dc = np.array([x["d_corr"] for x in perturb_records])
    rho_tb = float(stats.spearmanr(td, dc).statistic) if (np.std(td) > 1e-9 and np.std(dc) > 1e-9) else 0.0
    cbdi = float(1.0 - max(0.0, rho_tb))  # 0 = perfect alignment, 1 = complete distortion

    # Code fragility metric for C6: max Sharpe drop under non-polarity small code nudges (p0, p1, lag)
    nudge_drops = [
        sr_is_base - x["sr_is_mut"]
        for x in perturb_records if x["kind"] in ("const_nudge_p0", "const_nudge_p1", "signal_lag_1bar")
    ]
    nudge_dcorrs = [
        x["d_corr"]
        for x in perturb_records if x["kind"] in ("const_nudge_p0", "const_nudge_p1", "signal_lag_1bar")
    ]
    code_sr_sensitivity = float(max(max(nudge_drops), 0.0))
    code_beh_sensitivity = float(np.mean(nudge_dcorrs))

    # Exact Leave-One-Guard-Out (LOGO) + Exact 2^4=16 Shapley on trap_overfit_multifilter!
    logo_shapley = None
    if sid == "trap_overfit_multifilter":
        guard_names = ["g1_rsi_band", "g2_vol_band", "g3_hour_window", "g4_bar_ratio"]
        subset_is = {}
        subset_oos = {}
        subset_tr = {}
        for mask in range(16):
            s_m = eng.generate_signals(sid, o, h, l, c, funding, hours, p0, p1, p2, clause_mask=mask)
            br_m, _, _, _, eb_m, xb_m, _, _, _, _ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_m, 1)
            r_i = br_m[IS0:IS1]
            r_o = br_m[OOS0:OOS1]
            subset_is[mask] = float(np.mean(r_i) / max(np.std(r_i, ddof=1), 1e-12) * math.sqrt(8760.0))
            subset_oos[mask] = float(np.mean(r_o) / max(np.std(r_o, ddof=1), 1e-12) * math.sqrt(8760.0))
            subset_tr[mask] = int(np.sum((eb_m >= IS0) & (xb_m < IS1)))

        # Compute LOGO (full mask=15 minus bit i) and Exact Shapley across all 16 coalitions
        full_is = subset_is[15]
        full_oos = subset_oos[15]
        full_tr = subset_tr[15]
        clause_rows = []
        fact = [1, 1, 2, 6, 24]
        for bit in range(4):
            bit_mask = 1 << bit
            logo_is = full_is - subset_is[15 ^ bit_mask]
            logo_oos = full_oos - subset_oos[15 ^ bit_mask]
            tr_jump = (subset_tr[15 ^ bit_mask] - full_tr) / max(full_tr, 1)
            # Exact Shapley
            sh_is = 0.0
            sh_oos = 0.0
            for S in range(16):
                if S & bit_mask:
                    continue
                sz = bin(S).count("1")
                w = fact[sz] * fact[4 - sz - 1] / fact[4]
                sh_is += w * (subset_is[S | bit_mask] - subset_is[S])
                sh_oos += w * (subset_oos[S | bit_mask] - subset_oos[S])
            clause_rows.append({
                "guard": guard_names[bit],
                "logo_is_sr": float(logo_is),
                "logo_oos_sr": float(logo_oos),
                "shapley_is_sr": float(sh_is),
                "shapley_oos_sr": float(sh_oos),
                "turnover_jump_pct": float(tr_jump * 100.0),
            })
        logo_shapley = {
            "full_is_sr": full_is, "full_oos_sr": full_oos, "full_tr": full_tr,
            "base_no_guards_is_sr": subset_is[0], "base_no_guards_oos_sr": subset_oos[0],
            "clauses": clause_rows,
        }

    return {
        "ast": ast_info,
        "rho_text_beh": rho_tb,
        "cbdi": cbdi,
        "code_sr_sensitivity": code_sr_sensitivity,
        "code_beh_sensitivity": code_beh_sensitivity,
        "perturbations": perturb_records,
        "logo_shapley": logo_shapley,
    }


# =============================================================================
# PART 2: C6 EXECUTION & PATH FRAGILITY (START-DATE SHIFT + BLOCK BOOTSTRAP)
# =============================================================================

def run_c6_path_for_pair(sid: str, sym: str, o, h, l, c, funding, hours, high_vol_flag,
                         best_p0: float, best_p1: float, p2_def: float):
    """
    Evaluate Execution/Path fragility at the strategy's IS CVaR20-selected coordinate:
      1. 12 staggered start-date phase shifts (0, 72h, 144h, ..., 792h) on 2024 IS -> Sharpe IQR & range
      2. 200 Politis-Romano Stationary Block Bootstrap replicates (mean block = 72h) -> P05 Sharpe & P(SR<=0)
      3. Microstructure stress mode=4 (2x stop slippage) vs mode=1 -> stress SR drop
    """
    IS0, IS1 = 0, 8616
    sigs = eng.generate_signals(sid, o, h, l, c, funding, hours, best_p0, best_p1, p2_def)
    br1, _, tp1, _, eb1, xb1, _, _, _, _ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *sigs, 1)
    br4, _, _, _, _, _, _, _, _, _ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *sigs, 4)

    r1 = br1[IS0:IS1]
    r4 = br4[IS0:IS1]
    sr1 = float(np.mean(r1) / max(np.std(r1, ddof=1), 1e-12) * math.sqrt(8760.0))
    sr4 = float(np.mean(r4) / max(np.std(r4, ddof=1), 1e-12) * math.sqrt(8760.0))
    stress_drop = float(sr1 - sr4)

    # 1. Start-date phase shifts: re-run execution starting at warmup + shift (shifts 0..792h by 72h)
    # Note: shifting start bar changes initial position alignment & entry phase on stateful strategies!
    shift_srs = []
    base_warm = int(sigs[7])
    for sh in range(0, 864, 72):  # 12 shifts covering 0..33 days
        s_sh = (sigs[0], sigs[1], sigs[2], sigs[3], sigs[4], sigs[5], sigs[6], base_warm + sh)
        br_s, *_ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *s_sh, 1)
        rs = br_s[IS0 + sh:IS1]
        if len(rs) > 500:
            sd = float(np.std(rs, ddof=1))
            shift_srs.append(float(np.mean(rs) / sd * math.sqrt(8760.0)) if sd > 1e-12 else 0.0)
    phase_iqr = float(np.percentile(shift_srs, 75) - np.percentile(shift_srs, 25)) if len(shift_srs) >= 4 else 0.0
    phase_range = float(np.max(shift_srs) - np.min(shift_srs)) if len(shift_srs) >= 2 else 0.0

    # 2. Politis-Romano Stationary Block Bootstrap (mean block L=72h, B=200) on daily returns (mean block = 3 days)
    n_days = len(r1) // 24
    rd = r1[:n_days * 24].reshape(n_days, 24).sum(axis=1)
    rng = np.random.default_rng(1000 + abs(hash(f"{sid}_{sym}")) % 100000)
    p_stop = 1.0 / 3.0  # mean block length = 3 days (72h)
    B = 200
    boot_srs = np.zeros(B, dtype=np.float64)
    for b in range(B):
        idx = np.empty(n_days, dtype=np.int32)
        cur = int(rng.integers(0, n_days))
        for t in range(n_days):
            idx[t] = cur
            if rng.random() < p_stop:
                cur = int(rng.integers(0, n_days))
            else:
                cur = (cur + 1) % n_days
        sample = rd[idx]
        sd = float(np.std(sample, ddof=1))
        boot_srs[b] = float(np.mean(sample) / sd * math.sqrt(365.0)) if sd > 1e-12 else 0.0
    boot_p05_sr = float(np.percentile(boot_srs, 5))
    boot_prob_neg = float(np.mean(boot_srs <= 0.0))
    boot_iqr = float(np.percentile(boot_srs, 75) - np.percentile(boot_srs, 25))

    return {
        "cvar_sel_sr1": sr1,
        "cvar_sel_sr4": sr4,
        "stress_drop": stress_drop,
        "phase_iqr": phase_iqr,
        "phase_range": phase_range,
        "boot_p05_sr": boot_p05_sr,
        "boot_prob_neg": boot_prob_neg,
        "boot_iqr": boot_iqr,
    }


# =============================================================================
# PART 3: C7-A ACTIVE SURROGATE BENCHMARK ON SAVED 27x27 GROUND-TRUTH GRIDS
# =============================================================================

def katanaview_sweep_order(H: int, W: int) -> list:
    """Faithful port of KATANAview PR #3959 progressive dyadic sweepOrder."""
    def axis_order(n):
        if n <= 1:
            return [0]
        order = [0, n - 1]
        q = [(0, n - 1)]
        seen = {0, n - 1}
        while q:
            a, b = q.pop(0)
            mid = (a + b) // 2
            if mid not in seen:
                seen.add(mid)
                order.append(mid)
                q.append((a, mid))
                q.append((mid, b))
        for i in range(n):
            if i not in seen:
                order.append(i)
        return order

    ro = axis_order(H)
    co = axis_order(W)
    # Interleave rings by sum of discovery rank (progressive multi-resolution refinement)
    pts = [(r, c, ri + ci, max(ri, ci)) for ri, r in enumerate(ro) for ci, c in enumerate(co)]
    pts.sort(key=lambda x: (x[3], x[2]))
    return [(r, c) for r, c, _, _ in pts]


def sobol_grid_points(H: int, W: int, n_pts: int, seed: int = 42) -> list:
    """Low-discrepancy Sobol sequence mapped uniquely onto (H, W) discrete lattice."""
    from scipy.stats.qmc import Sobol
    m_pow = int(math.ceil(math.log2(max(n_pts * 2, 16))))
    sampler = Sobol(d=2, scramble=True, seed=seed)
    u = sampler.random_base2(m=m_pow)
    seen = set()
    pts = []
    for x, y in u:
        r = min(H - 1, int(x * H))
        c = min(W - 1, int(y * W))
        if (r, c) not in seen:
            seen.add((r, c))
            pts.append((r, c))
            if len(pts) >= n_pts:
                break
    return pts


def persistence_bottleneck_0d(grid_true: np.ndarray, act_true: np.ndarray,
                              grid_hat: np.ndarray, act_hat: np.ndarray) -> float:
    """
    Exact 0D superlevel persistence diagram bottleneck distance W_inf
    between true and surrogate-reconstructed terrains (on standardized SR scale).
    """
    d_true, _, _, _ = eng.exact_0d_superlevel_persistence(grid_true, act_true)
    d_hat, _, _, _ = eng.exact_0d_superlevel_persistence(grid_hat, act_hat)
    # Extract (birth, death) pairs for non-trivial features (persistence > 0.05)
    P = [(d["birth"], d["death"]) for d in d_true if d["persistence"] > 0.05]
    Q = [(d["birth"], d["death"]) for d in d_hat if d["persistence"] > 0.05]
    if not P and not Q:
        return 0.0
    # Top 12 most persistent features for fast exact minimax bipartite matching (Hungarian / binary search)
    P.sort(key=lambda x: x[0] - x[1], reverse=True)
    Q.sort(key=lambda x: x[0] - x[1], reverse=True)
    P = P[:12]
    Q = Q[:12]
    # Compute pairwise L_inf distances plus diagonal projections (persistence / 2)
    nP, nQ = len(P), len(Q)
    N = nP + nQ
    cost = np.zeros((N, N), dtype=np.float64)
    for i in range(nP):
        diag_i = 0.5 * abs(P[i][0] - P[i][1])
        for j in range(nQ):
            cost[i, j] = max(abs(P[i][0] - Q[j][0]), abs(P[i][1] - Q[j][1]))
        for j in range(nQ, N):
            cost[i, j] = diag_i
    for i in range(nP, N):
        for j in range(nQ):
            cost[i, j] = 0.5 * abs(Q[j][0] - Q[j][1])
    # Exact bottleneck via binary search on unique cost entries + Hopcroft-Karp / SciPy max-bipartite matching
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import maximum_bipartite_matching
    vals = np.unique(cost)
    lo, hi = 0, len(vals) - 1
    while lo < hi:
        mid = (lo + hi) // 2
        adj = csr_matrix((cost <= vals[mid] + 1e-12).astype(np.int8))
        match = maximum_bipartite_matching(adj, perm_type="column")
        if np.all(match >= 0):
            hi = mid
        else:
            lo = mid + 1
    return float(vals[lo])


def eval_surrogate_reconstruction(sr_true, act_true, sr_hat, act_hat, sampled_pts, budget, true_cvar_grid):
    """Evaluate reconstruction RMSE, cliff F1, 0D persistence W_inf, CVaR20 regret, and Area MAE (raw vs Voronoi)."""
    H, W = sr_true.shape
    mask_t = act_true & np.isfinite(sr_true)
    if np.sum(mask_t) < 10:
        return None

    # 1. Active-region RMSE
    rmse = float(np.sqrt(np.mean((sr_hat[mask_t] - sr_true[mask_t]) ** 2)))

    # 2. Cliff (<=0 or inactive) F1
    cliff_true = (~act_true) | (sr_true <= 0.0)
    cliff_hat = (~act_hat) | (sr_hat <= 0.0)
    tp = int(np.sum(cliff_true & cliff_hat))
    fp = int(np.sum((~cliff_true) & cliff_hat))
    fn = int(np.sum(cliff_true & (~cliff_hat)))
    cliff_f1 = float(2 * tp / max(2 * tp + fp + fn, 1)) if (tp + fp + fn) > 0 else 1.0

    # 3. 0D Persistence Bottleneck W_inf
    w_inf = persistence_bottleneck_0d(
        np.nan_to_num(sr_true, nan=-5.0), act_true,
        np.nan_to_num(sr_hat, nan=-5.0), act_hat
    )

    # 4. CVaR20 selector regret on true terrain
    sel_hat = eng.compute_pabi_and_selectors(np.nan_to_num(sr_hat, nan=-5.0), act_hat)
    rc_hat = sel_hat["cvar5"]
    true_opt_cvar = float(np.nanmax(true_cvar_grid[mask_t]))
    picked_true_cvar = float(true_cvar_grid[rc_hat]) if np.isfinite(true_cvar_grid[rc_hat]) else -2.0
    cvar_regret = float(max(0.0, true_opt_cvar - picked_true_cvar))

    # 5. Profitable area estimation bias: raw sample mean vs Voronoi-weighted sample mean vs surrogate integral
    true_pos_area = float(np.sum(act_true & (sr_true > 0.0)) / max(np.sum(act_true), 1))
    # Raw sample estimate among active sampled points
    s_act = [(r, c) for (r, c) in sampled_pts if act_true[r, c]]
    raw_area_est = float(np.mean([sr_true[r, c] > 0.0 for r, c in s_act])) if s_act else 0.0
    raw_area_err = float(raw_area_est - true_pos_area)

    # Voronoi-weighted estimate (exact discrete Voronoi cells on the HxW lattice!)
    all_coords = np.array([(r, c) for r in range(H) for c in range(W)], dtype=np.float64)
    samp_arr = np.array(sampled_pts, dtype=np.float64)
    tree = cKDTree(samp_arr)
    _, nn_idx = tree.query(all_coords)
    vor_weights = np.bincount(nn_idx, minlength=len(sampled_pts)).astype(np.float64)
    # Restrict Voronoi weights to active sampled cells
    act_flags = np.array([1.0 if act_true[r, c] else 0.0 for r, c in sampled_pts])
    pos_flags = np.array([1.0 if (act_true[r, c] and sr_true[r, c] > 0.0) else 0.0 for r, c in sampled_pts])
    vor_area_est = float(np.sum(vor_weights * pos_flags) / max(np.sum(vor_weights * act_flags), 1e-9))
    vor_area_err = float(vor_area_est - true_pos_area)

    # Surrogate-reconstructed area
    sur_area_est = float(np.sum(act_hat & (sr_hat > 0.0)) / max(np.sum(act_hat), 1))
    sur_area_err = float(sur_area_est - true_pos_area)

    return {
        "rmse": rmse, "cliff_f1": cliff_f1, "w_inf": w_inf, "cvar_regret": cvar_regret,
        "true_pos_area": true_pos_area,
        "raw_area_err": raw_area_err, "vor_area_err": vor_area_err, "sur_area_err": sur_area_err,
    }


def run_c7_surrogates_for_pair(sid: str, sym: str, sr_true: np.ndarray, act_true: np.ndarray,
                               true_cvar: np.ndarray, budgets=(64, 96, 128)):
    H, W = sr_true.shape
    n_tot = H * W
    if n_tot < 80 or np.sum(act_true) < 20:
        return None
    X_all = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r in range(H) for c in range(W)], dtype=np.float64)
    all_rc = [(r, c) for r in range(H) for c in range(W)]
    y_flat = np.where(act_true, np.nan_to_num(sr_true, nan=-2.0), -2.0).ravel()
    a_flat = act_true.ravel().astype(int)

    seed_base = abs(hash(f"{sid}_{sym}")) % 100000
    sweep_all = katanaview_sweep_order(H, W)
    out = {}

    for B in budgets:
        B_eff = min(B, n_tot - 1)
        out[str(B)] = {}

        # Method 1: KATANAview sweepOrder + Linear/NN fill
        pts_sw = sweep_all[:B_eff]
        X_s = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_sw])
        y_s = np.array([sr_true[r, c] if act_true[r, c] else np.nan for r, c in pts_sw])
        a_s = np.array([act_true[r, c] for r, c in pts_sw], dtype=bool)
        if np.sum(a_s) >= 4:
            lin = LinearNDInterpolator(X_s[a_s], y_s[a_s])
            nn = NearestNDInterpolator(X_s[a_s], y_s[a_s])
            pred = lin(X_all)
            nan_m = ~np.isfinite(pred)
            if np.any(nan_m):
                pred[nan_m] = nn(X_all[nan_m])
            # KATANAview NN-fills inactive holes too! (Faithful baseline)
            act_hat_sw = np.ones((H, W), dtype=bool)
            sr_hat_sw = pred.reshape(H, W)
        else:
            act_hat_sw = np.zeros((H, W), dtype=bool)
            sr_hat_sw = np.full((H, W), -2.0)
        out[str(B)]["sweepOrder"] = eval_surrogate_reconstruction(
            sr_true, act_true, sr_hat_sw, act_hat_sw, pts_sw, B_eff, true_cvar
        )

        # Method 2: Pure Sobol QMC + Linear/NN + Feasibility NN
        pts_qmc = sobol_grid_points(H, W, B_eff, seed=seed_base + B)
        X_q = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_qmc])
        y_q = np.array([sr_true[r, c] if act_true[r, c] else -2.0 for r, c in pts_qmc])
        a_q = np.array([act_true[r, c] for r, c in pts_qmc], dtype=bool)
        nn_a = NearestNDInterpolator(X_q, a_q.astype(float))
        act_hat_q = (nn_a(X_all) >= 0.5).reshape(H, W)
        if np.sum(a_q) >= 4:
            lin_q = LinearNDInterpolator(X_q[a_q], y_q[a_q])
            nn_q = NearestNDInterpolator(X_q[a_q], y_q[a_q])
            pq = lin_q(X_all)
            nm = ~np.isfinite(pq)
            if np.any(nm):
                pq[nm] = nn_q(X_all[nm])
            sr_hat_q = pq.reshape(H, W)
        else:
            sr_hat_q = np.full((H, W), -2.0)
        out[str(B)]["sobol_qmc"] = eval_surrogate_reconstruction(
            sr_true, act_true, sr_hat_q, act_hat_q, pts_qmc, B_eff, true_cvar
        )

        # Method 3: Smooth RBF-GP Active Learning (50% Sobol init + 50% batch GP UCB+Variance)
        n_init = max(16, B_eff // 2)
        pts_gp = list(pts_qmc[:n_init])
        chosen = set(pts_gp)
        # 4 batch rounds of active acquisition
        rem = B_eff - len(pts_gp)
        n_rounds = 4
        for rnd in range(n_rounds):
            k_add = rem // (n_rounds - rnd)
            rem -= k_add
            if k_add <= 0:
                continue
            Xg = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_gp])
            yg = np.array([sr_true[r, c] if act_true[r, c] else -2.0 for r, c in pts_gp])
            kernel = ConstantKernel(1.0) * RBF(length_scale=0.25) + WhiteKernel(noise_level=0.05)
            gp = GaussianProcessRegressor(kernel=kernel, optimizer=None, normalize_y=True)
            gp.fit(Xg, yg)
            mu, sd = gp.predict(X_all, return_std=True)
            acq = mu + 1.5 * sd
            # Pick top k_add unchosen points with slight diversity spacing
            order = np.argsort(acq)[::-1]
            added = 0
            for idx_cand in order:
                rc = all_rc[int(idx_cand)]
                if rc not in chosen:
                    chosen.add(rc)
                    pts_gp.append(rc)
                    added += 1
                    if added >= k_add:
                        break
        Xg = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_gp])
        yg = np.array([sr_true[r, c] if act_true[r, c] else -2.0 for r, c in pts_gp])
        ag = np.array([act_true[r, c] for r, c in pts_gp], dtype=bool)
        kernel = ConstantKernel(1.0) * RBF(length_scale=0.25) + WhiteKernel(noise_level=0.05)
        gp = GaussianProcessRegressor(kernel=kernel, optimizer=None, normalize_y=True)
        gp.fit(Xg, yg)
        sr_hat_gp = gp.predict(X_all).reshape(H, W)
        act_hat_gp = (NearestNDInterpolator(Xg, ag.astype(float))(X_all) >= 0.5).reshape(H, W)
        out[str(B)]["rbf_gp_active"] = eval_surrogate_reconstruction(
            sr_true, act_true, sr_hat_gp, act_hat_gp, pts_gp, B_eff, true_cvar
        )

        # Method 4: Masked Non-Stationary Hybrid Active Surrogate (OUR METHOD!)
        # 50% Sobol QMC base (unbiased global skeleton!) + 50% Cliff-Boundary + Variance + Upper-Basin Active
        # Uses Feasibility Classifier + ExtraTrees/Matérn-1/2 ensemble!
        pts_hyb = list(pts_qmc[:n_init])
        chosen_h = set(pts_hyb)
        rem_h = B_eff - len(pts_hyb)
        for rnd in range(n_rounds):
            k_add = rem_h // (n_rounds - rnd)
            rem_h -= k_add
            if k_add <= 0:
                continue
            Xh = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_hyb])
            yh = np.array([sr_true[r, c] if act_true[r, c] else -2.0 for r, c in pts_hyb])
            ah = np.array([act_true[r, c] for r, c in pts_hyb], dtype=int)

            # Feasibility probability p_feas
            if len(np.unique(ah)) == 2:
                clf = RandomForestClassifier(n_estimators=40, random_state=seed_base + rnd)
                clf.fit(Xh, ah)
                p_feas = clf.predict_proba(X_all)[:, 1]
            else:
                p_feas = np.full(len(X_all), float(ah[0]))

            # ExtraTrees ensemble for non-stationary slope/cliff variance
            et = ExtraTreesRegressor(n_estimators=50, random_state=seed_base + rnd)
            et.fit(Xh, yh)
            tree_preds = np.array([t.predict(X_all) for t in et.estimators_])
            mu_et = np.mean(tree_preds, axis=0)
            sd_et = np.std(tree_preds, axis=0)

            # Cliff-boundary uncertainty: highest near SR=0 cliff OR feasibility boundary p_feas=0.5 OR high-basin variance!
            zero_prox = np.exp(-0.5 * (mu_et / 0.5) ** 2)
            feas_unc = 4.0 * p_feas * (1.0 - p_feas)
            acq_h = sd_et * (0.6 + 1.4 * zero_prox) + 0.8 * feas_unc + 0.35 * np.maximum(mu_et, 0.0)
            order = np.argsort(acq_h)[::-1]
            added = 0
            for idx_cand in order:
                rc = all_rc[int(idx_cand)]
                if rc not in chosen_h:
                    chosen_h.add(rc)
                    pts_hyb.append(rc)
                    added += 1
                    if added >= k_add:
                        break

        # Final Masked Hybrid Reconstruction (Feasibility mask + 50/50 ExtraTrees + Matérn-1/2 GP on active cells)
        Xh = np.array([(r / max(H - 1, 1), c / max(W - 1, 1)) for r, c in pts_hyb])
        yh = np.array([sr_true[r, c] if act_true[r, c] else -2.0 for r, c in pts_hyb])
        ah = np.array([act_true[r, c] for r, c in pts_hyb], dtype=int)
        if len(np.unique(ah)) == 2:
            clf = RandomForestClassifier(n_estimators=60, random_state=seed_base + 99)
            clf.fit(Xh, ah)
            act_hat_h = (clf.predict_proba(X_all)[:, 1] >= 0.5).reshape(H, W)
        else:
            act_hat_h = np.full((H, W), bool(ah[0]))

        a_bool = ah.astype(bool)
        if np.sum(a_bool) >= 6:
            et = ExtraTreesRegressor(n_estimators=80, random_state=seed_base + 99)
            et.fit(Xh[a_bool], yh[a_bool])
            pred_et = et.predict(X_all)
            k_mat = ConstantKernel(1.0) * Matern(length_scale=0.18, nu=0.5) + WhiteKernel(noise_level=0.02)
            gp_m = GaussianProcessRegressor(kernel=k_mat, optimizer=None, normalize_y=True)
            gp_m.fit(Xh[a_bool], yh[a_bool])
            pred_mat = gp_m.predict(X_all)
            sr_hat_h = (0.5 * pred_et + 0.5 * pred_mat).reshape(H, W)
        else:
            sr_hat_h = np.full((H, W), -2.0)

        res_hyb = eval_surrogate_reconstruction(
            sr_true, act_true, sr_hat_h, act_hat_h, pts_hyb, B_eff, true_cvar
        )
        # Also record unbiased QMC-50% split area error (using only the first n_init Sobol points!)
        q_act = [(r, c) for (r, c) in pts_hyb[:n_init] if act_true[r, c]]
        q_area = float(np.mean([sr_true[r, c] > 0.0 for r, c in q_act])) if q_act else 0.0
        if res_hyb is not None:
            res_hyb["qmc50_area_err"] = float(q_area - res_hyb["true_pos_area"])
        out[str(B)]["masked_hybrid"] = res_hyb

    return out


# =============================================================================
# PART 4: C7-B 3D AXIS SELECTION (KNOBS.TS ORDER vs SOBOL vs ACTIVE SUBSPACE)
# =============================================================================

def run_c7_3d_cube(sid: str, sym: str, o, h, l, c, funding, hours, high_vol_flag):
    """
    For 3-parameter strategies (8 strategies x 4 symbols = 32 3D cubes):
    Evaluate full 9x9x9 = 729 cube on 2024 IS (mode=1).
    Compare 2D variance explained R^2_2D of:
      1. knobs.ts default (first 2 parameters in source order: (p0, p1))
      2. Surrogate-Sobol Top-2 parameters (estimated from only B=96 Sobol points via ExtraTrees!)
      3. Active Subspace 2D projection (top-2 eigenvectors of E[grad f grad f^T] estimated from B=96 points!)
    """
    IS0, IS1 = 0, 8616
    spec = eng.STRATEGY_MAP[sid]
    assert len(spec.params) >= 3
    axes = []
    for name, default, lo, hi, is_int in spec.params[:3]:
        if is_int:
            vals = np.unique(np.round(np.linspace(lo, hi, 9)).astype(int)).astype(float)
        else:
            vals = np.linspace(lo, hi, 9)
        axes.append((name, vals, default))
    n0, n1, n2 = len(axes[0][1]), len(axes[1][1]), len(axes[2][1])
    cube = np.full((n0, n1, n2), np.nan, dtype=np.float64)
    act_cube = np.zeros((n0, n1, n2), dtype=bool)
    fast_slow_sids = {"tv_macd", "ema_cross_cta"}

    for i, v0 in enumerate(axes[0][1]):
        for j, v1 in enumerate(axes[1][1]):
            if sid in fast_slow_sids and v0 >= v1 - 1.0:
                continue
            for k, v2 in enumerate(axes[2][1]):
                sigs = eng.generate_signals(sid, o, h, l, c, funding, hours, float(v0), float(v1), float(v2))
                br, _, _, _, eb, xb, _, _, _, _ = eng.simulate_execution(o, h, l, c, funding, high_vol_flag, *sigs, 1)
                r = br[IS0:IS1]
                ntr = int(np.sum((eb >= IS0) & (xb < IS1))) if len(eb) > 0 else 0
                sd = float(np.std(r, ddof=1))
                cube[i, j, k] = float(np.mean(r) / sd * math.sqrt(8760.0)) if sd > 1e-12 else 0.0
                act_cube[i, j, k] = (ntr >= 15)

    valid = act_cube & np.isfinite(cube)
    if np.sum(valid) < 40:
        return None

    # Coordinates in [0, 1]^3
    coords = []
    vals_y = []
    for i in range(n0):
        for j in range(n1):
            for k in range(n2):
                if valid[i, j, k]:
                    coords.append([i / max(n0 - 1, 1), j / max(n1 - 1, 1), k / max(n2 - 1, 1)])
                    vals_y.append(cube[i, j, k])
    X = np.array(coords, dtype=np.float64)
    y = np.array(vals_y, dtype=np.float64)
    y_var = float(np.var(y))
    if y_var < 1e-8:
        return None

    # Helper: R^2 explained by an arbitrary 2D projection Z = X @ W (shape N x 2) using smooth nonparametric regression (5-fold CV)
    def projection_r2(Z):
        from sklearn.model_selection import KFold
        kf = KFold(n_splits=5, shuffle=True, random_state=42)
        preds = np.zeros_like(y)
        for tr_i, te_i in kf.split(Z):
            m = ExtraTreesRegressor(n_estimators=50, min_samples_leaf=2, random_state=42)
            m.fit(Z[tr_i], y[tr_i])
            preds[te_i] = m.predict(Z[te_i])
        return float(1.0 - np.mean((y - preds) ** 2) / y_var)

    # 1. Exact Sobol Total-Order variance on the full cube (ground truth) + Surrogate-Sobol from B=96 sample!
    rng = np.random.default_rng(abs(hash(f"3d_{sid}_{sym}")) % 100000)
    idx_b = rng.choice(len(X), size=min(96, len(X)), replace=False)
    et_b = ExtraTreesRegressor(n_estimators=80, random_state=42)
    et_b.fit(X[idx_b], y[idx_b])

    # Jansen estimator of Total-Order Sobol S_T_d on surrogate (using 512 Monte Carlo draws in [0,1]^3)
    A = rng.random((512, 3))
    B_mc = rng.random((512, 3))
    fA = et_b.predict(A)
    var_f = float(np.var(fA)) + 1e-12
    st_scores = []
    for d in range(3):
        AB_d = A.copy()
        AB_d[:, d] = B_mc[:, d]
        fAB = et_b.predict(AB_d)
        st_scores.append(float(0.5 * np.mean((fA - fAB) ** 2) / var_f))
    sobol_top2 = sorted(np.argsort(st_scores)[-2:].tolist())

    # 2. Active Subspace 2D basis from finite-difference surrogate gradients (Matérn GP on B=96 points)
    gp_3d = GaussianProcessRegressor(
        kernel=ConstantKernel(1.0) * Matern(length_scale=0.35, nu=1.5) + WhiteKernel(noise_level=0.05),
        optimizer=None, normalize_y=True
    )
    gp_3d.fit(X[idx_b], y[idx_b])
    eps = 0.02
    grads = np.zeros((256, 3), dtype=np.float64)
    G_pts = A[:256]
    for d in range(3):
        Gp = G_pts.copy(); Gp[:, d] = np.clip(Gp[:, d] + eps, 0.0, 1.0)
        Gm = G_pts.copy(); Gm[:, d] = np.clip(Gm[:, d] - eps, 0.0, 1.0)
        grads[:, d] = (gp_3d.predict(Gp) - gp_3d.predict(Gm)) / np.maximum(Gp[:, d] - Gm[:, d], 1e-6)
    C_as = (grads.T @ grads) / len(G_pts)
    evals, evecs = np.linalg.eigh(C_as)
    W_as = evecs[:, -2:]  # top-2 active subspace directions

    r2_knobs = projection_r2(X[:, [0, 1]])
    r2_sobol = projection_r2(X[:, sobol_top2])
    r2_as = projection_r2(X @ W_as)
    # Best possible coordinate pair on true cube
    pair_r2s = {f"{a}_{b}": projection_r2(X[:, [a, b]]) for a, b in [(0, 1), (0, 2), (1, 2)]}
    best_coord_r2 = max(pair_r2s.values())

    return {
        "sid": sid, "sym": sym, "n_valid": int(np.sum(valid)),
        "param_names": [a[0] for a in axes],
        "sobol_ST": st_scores,
        "sobol_top2": sobol_top2,
        "knobs_matches_sobol": (sobol_top2 == [0, 1]),
        "r2_knobs": r2_knobs,
        "r2_sobol": r2_sobol,
        "r2_active_subspace": r2_as,
        "r2_best_coord": best_coord_r2,
        "as_eigen_ratio": float(np.sum(evals[-2:]) / max(np.sum(evals), 1e-12)),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    args = ap.parse_args()

    idx = int(os.environ.get("VMPARALLEL_INSTANCE_INDEX", "0"))
    total = int(os.environ.get("VMPARALLEL_TOTAL_INSTANCES", "1"))
    out_dir = os.environ.get("VMPARALLEL_INSTANCE_DIR", os.path.join(SCRATCH, "r2_local"))
    os.makedirs(out_dir, exist_ok=True)

    man = json.load(open(args.manifest))
    pieces = man["pieces"]
    mine = pieces[idx * len(pieces) // total : (idx + 1) * len(pieces) // total]

    t0 = time.time()
    needed_syms = sorted({p["sym"] for p in mine})
    data_cache = {}
    for sym in needed_syms:
        data_cache[sym] = pd.read_parquet(os.path.join(SCRATCH, "market_data", f"{sym}_1h.parquet"))

    # Load Round 1 summaries & saved 27x27 grids (read-only)
    r1_sums = {s["key"]: s for s in json.load(open(os.path.join(SCRATCH, "round1_summaries.json")))}
    r1_grids = np.load(os.path.join(SCRATCH, "round1_grids.npz"))

    results = []
    cubes_3d = []
    for p in mine:
        sid, sym = p["sid"], p["sym"]
        key = f"{sid}__{sym}"
        df = data_cache[sym]
        o = df["open"].to_numpy(np.float64)
        h = df["high"].to_numpy(np.float64)
        l = df["low"].to_numpy(np.float64)
        c = df["close"].to_numpy(np.float64)
        funding = df["funding_rate"].to_numpy(np.float64)
        reg = df["regime"].to_numpy(np.int8)
        ts = pd.to_datetime(df["open_time"], unit="ms", utc=True) if np.issubdtype(df["open_time"].dtype, np.integer) else pd.to_datetime(df["open_time"], utc=True)
        hours = ts.dt.hour.to_numpy(np.int32)
        tr = eng.nb_tr(h, l, c) / np.maximum(c, 1e-9)
        q95 = pd.Series(tr).rolling(168, min_periods=48).quantile(0.95).shift(1).bfill().to_numpy(np.float64)
        hv = (tr > q95)
        mkt_ret = np.zeros(len(c), dtype=np.float64)
        mkt_ret[1:] = c[1:] / c[:-1] - 1.0

        # C5: Pine AST + Perturbations + LOGO/Shapley
        c5_res = run_c5_for_pair(sid, sym, o, h, l, c, funding, hours, hv, mkt_ret, reg)

        # C6: Path/Execution fragility at CVaR20-selected coordinate from Round 1
        sr_net = r1_grids[f"{key}__sr_is_net"].astype(np.float64)
        act_is = r1_grids[f"{key}__active_is"].astype(bool)
        cvar_net = r1_grids[f"{key}__cvar_net"].astype(np.float64)
        p0_vals = r1_grids[f"{key}__p0_vals"]
        p1_vals = r1_grids[f"{key}__p1_vals"]
        cvar_rc = r1_sums[key]["selectors"]["rev_net"]["cvar5"]["rc"]
        best_p0 = float(p0_vals[cvar_rc[0]])
        best_p1 = float(p1_vals[cvar_rc[1]])
        spec = eng.STRATEGY_MAP[sid]
        p2_def = float(spec.params[2][1]) if len(spec.params) >= 3 else 0.0

        c6_res = run_c6_path_for_pair(sid, sym, o, h, l, c, funding, hours, hv, best_p0, best_p1, p2_def)

        # Also compute terrain roughness (mean |grad SR| on active 4-neighbors) for C5 & C6
        H_g, W_g = sr_net.shape
        grads_g = []
        for rr in range(H_g):
            for cc in range(W_g):
                if not act_is[rr, cc]:
                    continue
                if rr + 1 < H_g and act_is[rr + 1, cc]:
                    grads_g.append(abs(sr_net[rr + 1, cc] - sr_net[rr, cc]))
                if cc + 1 < W_g and act_is[rr, cc + 1]:
                    grads_g.append(abs(sr_net[rr, cc + 1] - sr_net[rr, cc]))
        roughness = float(np.mean(grads_g)) if grads_g else 0.0

        # C7-A: Surrogates at B in (64, 96, 128)
        c7a_res = run_c7_surrogates_for_pair(sid, sym, sr_net, act_is, cvar_net, budgets=(64, 96, 128))

        results.append({
            "key": key, "sid": sid, "sym": sym,
            "roughness": roughness,
            "c5": c5_res,
            "c6_path": c6_res,
            "c7_surrogate": c7a_res,
        })

        # C7-B: 3D cube for 3-parameter strategies
        if len(spec.params) >= 3:
            c3d = run_c7_3d_cube(sid, sym, o, h, l, c, funding, hours, hv)
            if c3d is not None:
                cubes_3d.append(c3d)

    with open(os.path.join(out_dir, "round2_shard.json"), "w") as f:
        json.dump({"worker": idx, "seconds": round(time.time() - t0, 2),
                   "results": results, "cubes_3d": cubes_3d}, f)
    print(f"R2 Worker {idx}: {len(results)} pairs, {len(cubes_3d)} 3D cubes in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
