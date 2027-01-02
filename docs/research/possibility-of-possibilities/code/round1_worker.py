"""
Round 1 Parallel Worker (C1 - C4):
Evaluates assigned (strategy_id, symbol) pairs on full 27x27 parameter grids
across 4 friction modes (mode=0 gross/opt, mode=1 realistic/pess, mode=2 realistic/opt, mode=3 no-funding)
and 2 purged out-of-sample splits:
  - Continuation split: 2024-H1 [0:4200] -> 7d embargo -> 2024-H2 [4368:8784]
  - Reversal split (PRIMARY): 2024 [0:8616] -> 7d embargo -> 2025 [8784:17544]

Outputs compact per-pair metrics + full 27x27 grid tensors into $VMPARALLEL_INSTANCE_DIR.
"""
import argparse
import json
import math
import os
import sys
import time
from typing import Tuple
import numpy as np
import pandas as pd

SCRATCH_DIR = "./work_data"
sys.path.insert(0, SCRATCH_DIR)

import engine as eng


def fast_slice_metrics(bar_ret, trade_pnls, trade_gross, trade_eb, trade_xb,
                       mkt_ret, reg_labels, s0, s1, active_min_trades=15):
    """Compute comprehensive IS or OOS metrics on bar slice [s0, s1)."""
    r = bar_ret[s0:s1]
    mr = mkt_ret[s0:s1]
    rl = reg_labels[s0:s1]
    # Trades fully inside or exiting inside [s0, s1) and entered >= s0
    if len(trade_eb) > 0:
        tmask = (trade_eb >= s0) & (trade_xb < s1)
        tp = trade_pnls[tmask]
        tg = trade_gross[tmask]
        txb = trade_xb[tmask]
    else:
        tp = np.empty(0, dtype=np.float64)
        tg = np.empty(0, dtype=np.float64)
        txb = np.empty(0, dtype=np.int32)

    m = eng.compute_perf_metrics(r, tp, mkt_ret=mr, reg_labels=rl, active_min_trades=active_min_trades)
    n_tr = len(tp)
    if n_tr > 0:
        gross_bps = float(np.mean(tg) * 1e4)
        net_bps = float(np.mean(tp) * 1e4)
        # Temporal dispersion: effective number of distinct 30-day (720h) windows contributing positive PnL
        win_idx = (txb - s0) // 720
        n_wins = max(1, (s1 - s0 + 719) // 720)
        win_pnl = np.zeros(n_wins, dtype=np.float64)
        for k_i in range(n_tr):
            wi = int(win_idx[k_i])
            if 0 <= wi < n_wins:
                win_pnl[wi] += tp[k_i]
        pos_w = np.maximum(win_pnl, 0.0)
        pos_sum = float(np.sum(pos_w))
        if pos_sum > 1e-12:
            pw = pos_w / pos_sum
            eff_months = float(1.0 / np.sum(pw * pw))
            max_month_share = float(np.max(pw))
            pos_month_frac = float(np.sum(win_pnl > 0.0) / n_wins)
        else:
            eff_months = 0.0
            max_month_share = 1.0
            pos_month_frac = 0.0
        # Top-1 trade share of positive trade PnL
        tot_p = float(np.sum(tp))
        max_tr = float(np.max(tp))
        top1_share = float(max_tr / tot_p) if tot_p > 1e-6 else (1.0 if max_tr > 0 else 0.0)
    else:
        gross_bps = 0.0
        net_bps = 0.0
        eff_months = 0.0
        max_month_share = 1.0
        pos_month_frac = 0.0
        top1_share = 0.0

    m["gross_bps_per_trade"] = gross_bps
    m["net_bps_per_trade"] = net_bps
    m["eff_months"] = eff_months
    m["max_month_share"] = max_month_share
    m["pos_month_frac"] = pos_month_frac
    m["top1_share"] = top1_share
    return m


def compute_cscv_pbo(ret_matrix_hourly: np.ndarray, S: int = 16, n_splits: int = 200, seed: int = 42) -> float:
    """
    Bailey et al. (2016) Combinatorially Symmetric Cross-Validation (CSCV) PBO
    over S contiguous blocks of daily returns (subsampled up to 200 columns if M>200).
    """
    T, M = ret_matrix_hourly.shape
    if M < 2 or T < S * 24:
        return 0.5
    sds = np.std(ret_matrix_hourly, axis=0)
    keep = sds > 1e-12
    X = ret_matrix_hourly[:, keep]
    M_k = X.shape[1]
    if M_k < 2:
        return 0.5
    if M_k > 200:
        idx = np.linspace(0, M_k - 1, 200).astype(int)
        X = X[:, idx]
        M_k = 200
    n_days = T // 24
    Xd = X[:n_days * 24].reshape(n_days, 24, M_k).sum(axis=1)
    blk_len = n_days // S
    if blk_len < 3:
        return 0.5
    # Precompute block sums and sum of squares for fast Sharpe per split
    B_sum = np.zeros((S, M_k), dtype=np.float64)
    B_sq = np.zeros((S, M_k), dtype=np.float64)
    for b in range(S):
        sl = Xd[b * blk_len:(b + 1) * blk_len]
        B_sum[b] = sl.sum(axis=0)
        B_sq[b] = (sl * sl).sum(axis=0)
    half = S // 2
    n_half = half * blk_len
    rng = np.random.default_rng(seed)
    all_idx = np.arange(S)
    overfit_cnt = 0
    for _ in range(n_splits):
        is_b = rng.choice(all_idx, size=half, replace=False)
        oos_mask = np.ones(S, dtype=bool)
        oos_mask[is_b] = False
        oos_b = all_idx[oos_mask]

        s_is = B_sum[is_b].sum(axis=0)
        q_is = B_sq[is_b].sum(axis=0)
        mu_is = s_is / n_half
        var_is = np.maximum(q_is / n_half - mu_is * mu_is, 1e-14)
        sr_is = mu_is / np.sqrt(var_is)
        best = int(np.argmax(sr_is))

        s_oos = B_sum[oos_b].sum(axis=0)
        q_oos = B_sq[oos_b].sum(axis=0)
        mu_oos = s_oos / n_half
        var_oos = np.maximum(q_oos / n_half - mu_oos * mu_oos, 1e-14)
        sr_oos = mu_oos / np.sqrt(var_oos)

        # Rank of best IS cell in OOS
        rank = float(np.sum(sr_oos <= sr_oos[best])) / (M_k + 1.0)
        if rank < 0.5:
            overfit_cnt += 1
    return float(overfit_cnt / n_splits)


def neighborhood_tail_metrics(grid_sr: np.ndarray, grid_mdd: np.ndarray, active_mask: np.ndarray,
                              rc: Tuple[int, int], radius: int = 2):
    """Evaluate +/- radius grid perturbation worst-10% SR, worst-10% MDD, and mean SR."""
    H, W = grid_sr.shape
    r, c = rc
    r0, r1 = max(0, r - radius), min(H, r + radius + 1)
    c0, c1 = max(0, c - radius), min(W, c + radius + 1)
    p_sr = grid_sr[r0:r1, c0:c1]
    p_mdd = grid_mdd[r0:r1, c0:c1]
    p_act = active_mask[r0:r1, c0:c1]
    # Penalize inactive cells in perturbation neighborhood as 0 return (or -1.5 SR cliff if inactive)
    sr_vals = np.where(p_act, p_sr, -1.5).ravel()
    mdd_vals = np.where(p_act, p_mdd, -0.5).ravel()
    k10 = max(1, int(math.ceil(0.10 * len(sr_vals))))
    sr_sorted = np.sort(sr_vals)
    mdd_sorted = np.sort(mdd_vals)  # most negative first
    act_only_sr = p_sr[p_act]
    return {
        "nb_worst10_sr": float(np.mean(sr_sorted[:k10])),
        "nb_min_sr": float(sr_sorted[0]),
        "nb_mean_sr": float(np.mean(act_only_sr)) if len(act_only_sr) > 0 else -1.5,
        "nb_worst10_mdd": float(np.mean(mdd_sorted[:k10])),
        "nb_min_mdd": float(mdd_sorted[0]),
        "nb_active_frac": float(np.mean(p_act)),
    }


def evaluate_pair(sid: str, sym: str, data_cache: dict, n_steps: int = 27):
    t0 = time.time()
    df = data_cache[sym]
    o = df["open"].to_numpy(np.float64)
    h = df["high"].to_numpy(np.float64)
    l = df["low"].to_numpy(np.float64)
    c = df["close"].to_numpy(np.float64)
    funding = df["funding_rate"].to_numpy(np.float64)
    reg = df["regime"].to_numpy(np.int8)
    ts = pd.to_datetime(df["open_time"], unit="ms", utc=True) if np.issubdtype(df["open_time"].dtype, np.integer) else pd.to_datetime(df["open_time"], utc=True)
    hours = ts.dt.hour.to_numpy(np.int32)
    m = len(c)

    # Strictly causal trailing top-5% volatility bar flag (168h window, lagged by 1)
    tr = eng.nb_tr(h, l, c) / np.maximum(c, 1e-9)
    tr_s = pd.Series(tr)
    q95 = tr_s.rolling(168, min_periods=48).quantile(0.95).shift(1).bfill().to_numpy(np.float64)
    high_vol_flag = (tr > q95)

    mkt_ret = np.zeros(m, dtype=np.float64)
    mkt_ret[1:] = c[1:] / c[:-1] - 1.0

    spec = eng.STRATEGY_MAP[sid]
    axes = eng.make_param_axes(spec, n_steps=n_steps)
    p0_name, p0_vals, p0_def = axes[0]
    p1_name, p1_vals, p1_def = axes[1]
    p2_def = spec.params[2][1] if len(spec.params) >= 3 else 0.0
    H, W = len(p0_vals), len(p1_vals)

    # Split definitions (with 168h = 7d purged embargo)
    # Primary Reversal Split: 2024 IS [0, 8616) -> 2025 OOS [8784, 17544)
    IS_R0, IS_R1 = 0, 8616
    OOS_R0, OOS_R1 = 8784, 17544
    # Continuation Split: 2024-H1 IS [0, 4200) -> 2024-H2 OOS [4368, 8784)
    IS_C0, IS_C1 = 0, 4200
    OOS_C0, OOS_C1 = 4368, 8784

    # Allocate 2D grids (all stored as float32/int32)
    shape = (H, W)
    # Reversal split IS (2024) grids across modes 0,1,2,3
    sr_is_gross = np.full(shape, np.nan)
    sr_is_net = np.full(shape, np.nan)
    sr_is_opt = np.full(shape, np.nan)
    sr_is_nofund = np.full(shape, np.nan)
    sr_is_resid = np.full(shape, np.nan)
    rrs_is = np.full(shape, np.nan)
    hac_sr_is = np.full(shape, np.nan)
    mdd_is_net = np.full(shape, np.nan)
    pnl_is_net = np.full(shape, np.nan)
    skew_is = np.full(shape, np.nan)
    kurt_is = np.full(shape, np.nan)
    hac_ratio_is = np.full(shape, np.nan)
    top3_is = np.full(shape, np.nan)
    top1_is = np.full(shape, np.nan)
    eff_months_is = np.full(shape, np.nan)
    winrate_is = np.full(shape, np.nan)
    beta_is = np.full(shape, np.nan)
    gross_bps_is = np.full(shape, np.nan)
    net_bps_is = np.full(shape, np.nan)
    n_trades_is = np.zeros(shape, dtype=np.int32)
    n_dt_is = np.zeros(shape, dtype=np.int32)
    fund_cost_is = np.zeros(shape, dtype=np.float64)
    fee_cost_is = np.zeros(shape, dtype=np.float64)
    active_is = np.zeros(shape, dtype=bool)
    active_is_gross = np.zeros(shape, dtype=bool)

    # Reversal split OOS (2025) grids (always evaluated in realistic mode=1!)
    sr_oos_net = np.full(shape, np.nan)
    sr_oos_resid = np.full(shape, np.nan)
    mdd_oos_net = np.full(shape, np.nan)
    pnl_oos_net = np.full(shape, np.nan)
    n_trades_oos = np.zeros(shape, dtype=np.int32)
    active_oos = np.zeros(shape, dtype=bool)

    # Continuation split (2024-H1 -> 2024-H2) grids (mode=1)
    sr_c_is = np.full(shape, np.nan)
    sr_c_is_resid = np.full(shape, np.nan)
    rrs_c_is = np.full(shape, np.nan)
    mdd_c_is = np.full(shape, np.nan)
    active_c_is = np.zeros(shape, dtype=bool)
    sr_c_oos = np.full(shape, np.nan)
    sr_c_oos_resid = np.full(shape, np.nan)
    mdd_c_oos = np.full(shape, np.nan)
    active_c_oos = np.zeros(shape, dtype=bool)

    # Store hourly return columns of active IS cells (mode=1 & resid) for MP-K_eff & CSCV PBO
    active_is_rets = []
    active_is_resid_rets = []
    active_c_rets = []

    fast_slow_sids = {"tv_macd", "ema_cross_cta", "trap_overfit_multifilter"}

    for r_i, v0 in enumerate(p0_vals):
        for c_i, v1 in enumerate(p1_vals):
            if sid in fast_slow_sids and v0 >= v1 - 1.0:
                continue

            sigs = eng.generate_signals(sid, o, h, l, c, funding, hours, float(v0), float(v1), float(p2_def))
            # mode=1 (realistic/pessimistic - PRIMARY)
            br1, _, tp1, tg1, eb1, xb1, ntr1, ndt1, tfund1, tcost1 = eng.simulate_execution(
                o, h, l, c, funding, high_vol_flag, *sigs, 1
            )
            m_is1 = fast_slice_metrics(br1, tp1, tg1, eb1, xb1, mkt_ret, reg, IS_R0, IS_R1, active_min_trades=15)
            m_oos1 = fast_slice_metrics(br1, tp1, tg1, eb1, xb1, mkt_ret, reg, OOS_R0, OOS_R1, active_min_trades=10)
            m_cis1 = fast_slice_metrics(br1, tp1, tg1, eb1, xb1, mkt_ret, reg, IS_C0, IS_C1, active_min_trades=8)
            m_coos1 = fast_slice_metrics(br1, tp1, tg1, eb1, xb1, mkt_ret, reg, OOS_C0, OOS_C1, active_min_trades=8)

            sr_is_net[r_i, c_i] = m_is1["sr"]
            sr_is_resid[r_i, c_i] = m_is1["resid_sr"]
            rrs_is[r_i, c_i] = m_is1["rrs"]
            hac_sr_is[r_i, c_i] = m_is1["hac_sr"]
            mdd_is_net[r_i, c_i] = m_is1["mdd"]
            pnl_is_net[r_i, c_i] = m_is1["net_pnl"]
            skew_is[r_i, c_i] = m_is1["skew"]
            kurt_is[r_i, c_i] = m_is1["kurt"]
            hac_ratio_is[r_i, c_i] = m_is1["var_hac_ratio"]
            top3_is[r_i, c_i] = m_is1["top3_share"]
            top1_is[r_i, c_i] = m_is1["top1_share"]
            eff_months_is[r_i, c_i] = m_is1["eff_months"]
            winrate_is[r_i, c_i] = m_is1["win_rate"]
            beta_is[r_i, c_i] = m_is1["beta"]
            gross_bps_is[r_i, c_i] = m_is1["gross_bps_per_trade"]
            net_bps_is[r_i, c_i] = m_is1["net_bps_per_trade"]
            n_trades_is[r_i, c_i] = m_is1["n_trades"]
            n_dt_is[r_i, c_i] = int(ndt1)
            fund_cost_is[r_i, c_i] = float(tfund1)
            fee_cost_is[r_i, c_i] = float(tcost1)
            active_is[r_i, c_i] = bool(m_is1["active"])

            sr_oos_net[r_i, c_i] = m_oos1["sr"]
            sr_oos_resid[r_i, c_i] = m_oos1["resid_sr"]
            mdd_oos_net[r_i, c_i] = m_oos1["mdd"]
            pnl_oos_net[r_i, c_i] = m_oos1["net_pnl"]
            n_trades_oos[r_i, c_i] = m_oos1["n_trades"]
            active_oos[r_i, c_i] = bool(m_oos1["active"])

            sr_c_is[r_i, c_i] = m_cis1["sr"]
            sr_c_is_resid[r_i, c_i] = m_cis1["resid_sr"]
            rrs_c_is[r_i, c_i] = m_cis1["rrs"]
            mdd_c_is[r_i, c_i] = m_cis1["mdd"]
            active_c_is[r_i, c_i] = bool(m_cis1["active"])

            sr_c_oos[r_i, c_i] = m_coos1["sr"]
            sr_c_oos_resid[r_i, c_i] = m_coos1["resid_sr"]
            mdd_c_oos[r_i, c_i] = m_coos1["mdd"]
            active_c_oos[r_i, c_i] = bool(m_coos1["active"])

            if m_is1["active"]:
                r_is = br1[IS_R0:IS_R1]
                active_is_rets.append(r_is)
                # Fast OLS beta-residualized return for residual K_eff
                mr_is = mkt_ret[IS_R0:IS_R1]
                b_ols = float(np.dot(r_is, mr_is) / max(np.dot(mr_is, mr_is), 1e-12))
                active_is_resid_rets.append(r_is - b_ols * mr_is)
            if m_cis1["active"]:
                active_c_rets.append(br1[IS_C0:IS_C1])

            # mode=0 (gross/optimistic)
            br0, _, tp0, tg0, eb0, xb0, _, _, _, _ = eng.simulate_execution(
                o, h, l, c, funding, high_vol_flag, *sigs, 0
            )
            r0 = br0[IS_R0:IS_R1]
            sd0 = float(np.std(r0, ddof=1))
            sr_is_gross[r_i, c_i] = float(np.mean(r0) / sd0 * math.sqrt(8760.0)) if sd0 > 1e-12 else 0.0
            ntr0_is = int(np.sum((eb0 >= IS_R0) & (xb0 < IS_R1))) if len(eb0) > 0 else 0
            active_is_gross[r_i, c_i] = (ntr0_is >= 15)

            # mode=2 (realistic/optimistic double-touch)
            br2, _, _, _, _, _, _, _, _, _ = eng.simulate_execution(
                o, h, l, c, funding, high_vol_flag, *sigs, 2
            )
            r2 = br2[IS_R0:IS_R1]
            sd2 = float(np.std(r2, ddof=1))
            sr_is_opt[r_i, c_i] = float(np.mean(r2) / sd2 * math.sqrt(8760.0)) if sd2 > 1e-12 else 0.0

            # mode=3 (no-funding, realistic fees/slip/pess)
            br3, _, _, _, _, _, _, _, _, _ = eng.simulate_execution(
                o, h, l, c, funding, high_vol_flag, *sigs, 3
            )
            r3 = br3[IS_R0:IS_R1]
            sd3 = float(np.std(r3, ddof=1))
            sr_is_nofund[r_i, c_i] = float(np.mean(r3) / sd3 * math.sqrt(8760.0)) if sd3 > 1e-12 else 0.0

    # --- C1: Microstructure Topology Inversion Metrics ---
    both_act = active_is & active_is_gross
    gross_pos = both_act & (sr_is_gross > 0.0)
    n_gross_pos = int(np.sum(gross_pos))
    n_flip_neg = int(np.sum(gross_pos & (sr_is_net <= 0.0)))
    flip_rate = float(n_flip_neg / n_gross_pos) if n_gross_pos > 0 else np.nan

    # Funding flip rate: positive no-funding -> negative with funding
    nofund_pos = active_is & (sr_is_nofund > 0.0)
    n_nofund_pos = int(np.sum(nofund_pos))
    funding_flip_rate = float(np.sum(nofund_pos & (sr_is_net <= 0.0)) / n_nofund_pos) if n_nofund_pos > 0 else np.nan
    funding_sr_drag = float(np.nanmean(sr_is_nofund[active_is] - sr_is_net[active_is])) if np.any(active_is) else 0.0

    # Double-touch gap: mode=2 (opt) vs mode=1 (pess)
    dt_sr_gap = float(np.nanmean(sr_is_opt[active_is] - sr_is_net[active_is])) if np.any(active_is) else 0.0
    dt_max_gap = float(np.nanmax(sr_is_opt[active_is] - sr_is_net[active_is])) if np.any(active_is) else 0.0

    # Optimal coordinate shift (gross vs net) vs geometric smoothing shift (top vs aroundOf on net)
    sel_gross = eng.compute_pabi_and_selectors(np.nan_to_num(sr_is_gross, nan=-99.0), active_is_gross)
    sel_net = eng.compute_pabi_and_selectors(np.nan_to_num(sr_is_net, nan=-99.0), active_is)
    sel_resid = eng.compute_pabi_and_selectors(np.nan_to_num(sr_is_resid, nan=-99.0), active_is)
    sel_c_net = eng.compute_pabi_and_selectors(np.nan_to_num(sr_c_is, nan=-99.0), active_c_is)
    sel_c_resid = eng.compute_pabi_and_selectors(np.nan_to_num(sr_c_is_resid, nan=-99.0), active_c_is)

    def l2_dist(a, b):
        return float(math.hypot(a[0] - b[0], a[1] - b[1]))

    shift_gross_to_net_top = l2_dist(sel_gross["top"], sel_net["top"])
    shift_net_top_to_around = l2_dist(sel_net["top"], sel_net["aroundOf"])
    shift_net_top_to_pabi = l2_dist(sel_net["top"], sel_net["pabi"])

    med_gross_bps = float(np.nanmedian(gross_bps_is[active_is])) if np.any(active_is) else 0.0
    med_trades_is = float(np.nanmedian(n_trades_is[active_is])) if np.any(active_is) else 0.0
    med_dt_is = float(np.nanmedian(n_dt_is[active_is])) if np.any(active_is) else 0.0
    # Empirical round-trip cost in bps per trade (fee + slip)
    rt_cost_bps_arr = np.where(n_trades_is > 0, (fee_cost_is / np.maximum(n_trades_is, 1)) * 1e4, np.nan)
    med_rt_cost_bps = float(np.nanmedian(rt_cost_bps_arr[active_is])) if np.any(active_is) else 10.6
    edge_to_cost = float(med_gross_bps / max(med_rt_cost_bps, 1e-6))

    # --- C2: Selector Comparison (top, aroundOf, cvar5, tda_only, pabi) on Net & Residual ---
    selectors_out = {}
    for terrain_tag, sel_dict, is_sr_g, is_mdd_g, is_act_g, oos_sr_g, oos_mdd_g, oos_act_g in [
        ("rev_net", sel_net, sr_is_net, mdd_is_net, active_is, sr_oos_net, mdd_oos_net, active_oos),
        ("rev_resid", sel_resid, sr_is_resid, mdd_is_net, active_is, sr_oos_resid, mdd_oos_net, active_oos),
        ("cont_net", sel_c_net, sr_c_is, mdd_c_is, active_c_is, sr_c_oos, mdd_c_oos, active_c_oos),
        ("cont_resid", sel_c_resid, sr_c_is_resid, mdd_c_is, active_c_is, sr_c_oos_resid, mdd_c_oos, active_c_oos),
    ]:
        t_res = {}
        for sname in ("top", "aroundOf", "cvar5", "tda_only", "pabi"):
            rc = sel_dict[sname]
            nb_is = neighborhood_tail_metrics(is_sr_g, is_mdd_g, is_act_g, rc, radius=2)
            nb_oos = neighborhood_tail_metrics(oos_sr_g, oos_mdd_g, oos_act_g, rc, radius=2)
            t_res[sname] = {
                "rc": [int(rc[0]), int(rc[1])],
                "is_sr": float(is_sr_g[rc]) if np.isfinite(is_sr_g[rc]) else np.nan,
                "is_mdd": float(is_mdd_g[rc]) if np.isfinite(is_mdd_g[rc]) else np.nan,
                "oos_sr": float(oos_sr_g[rc]) if np.isfinite(oos_sr_g[rc]) else np.nan,
                "oos_mdd": float(oos_mdd_g[rc]) if np.isfinite(oos_mdd_g[rc]) else np.nan,
                "is_nb_worst10_sr": nb_is["nb_worst10_sr"],
                "is_nb_worst10_mdd": nb_is["nb_worst10_mdd"],
                "oos_nb_worst10_sr": nb_oos["nb_worst10_sr"],
                "oos_nb_worst10_mdd": nb_oos["nb_worst10_mdd"],
                "oos_nb_mean_sr": nb_oos["nb_mean_sr"],
            }
        selectors_out[terrain_tag] = t_res

    # --- C3: Residual Alpha Terrain, BMI, RRS, CSCV PBO ---
    n_act_is = int(np.sum(active_is))
    area_raw_pos = float(np.sum(active_is & (sr_is_net > 0.0)) / n_act_is) if n_act_is > 0 else 0.0
    area_resid_pos = float(np.sum(active_is & (sr_is_resid > 0.0)) / n_act_is) if n_act_is > 0 else 0.0
    area_rrs_pos = float(np.sum(active_is & (rrs_is > 0.0)) / n_act_is) if n_act_is > 0 else 0.0
    # Beta-Mirage Index (BMI): fraction of raw positive plateau that evaporates once causal Beta is removed
    bmi = float(max(0.0, (area_raw_pos - area_resid_pos) / max(area_raw_pos, 1e-6))) if area_raw_pos > 0.01 else 0.0
    # Also signed beta-mirage SR gap at raw positive cells
    raw_pos_mask = active_is & (sr_is_net > 0.0)
    bmi_sr_gap = float(np.nanmean(sr_is_net[raw_pos_mask] - sr_is_resid[raw_pos_mask])) if np.any(raw_pos_mask) else 0.0
    mean_beta_is = float(np.nanmean(beta_is[active_is])) if n_act_is > 0 else 0.0

    # Continuation split areas
    n_act_cis = int(np.sum(active_c_is))
    area_c_raw_pos = float(np.sum(active_c_is & (sr_c_is > 0.0)) / n_act_cis) if n_act_cis > 0 else 0.0
    area_c_resid_pos = float(np.sum(active_c_is & (sr_c_is_resid > 0.0)) / n_act_cis) if n_act_cis > 0 else 0.0
    area_c_rrs_pos = float(np.sum(active_c_is & (rrs_c_is > 0.0)) / n_act_cis) if n_act_cis > 0 else 0.0

    # Grid-level OOS summary (median & mean OOS SR across active IS cells, and PABI/aroundOf OOS)
    oos_med_sr = float(np.nanmedian(sr_oos_net[active_is])) if n_act_is > 0 else np.nan
    oos_mean_sr = float(np.nanmean(sr_oos_net[active_is])) if n_act_is > 0 else np.nan
    oos_pos_area = float(np.sum(active_is & (sr_oos_net > 0.0)) / n_act_is) if n_act_is > 0 else 0.0
    oos_resid_med_sr = float(np.nanmedian(sr_oos_resid[active_is])) if n_act_is > 0 else np.nan

    coos_med_sr = float(np.nanmedian(sr_c_oos[active_c_is])) if n_act_cis > 0 else np.nan
    coos_pos_area = float(np.sum(active_c_is & (sr_c_oos > 0.0)) / n_act_cis) if n_act_cis > 0 else 0.0

    # --- C4: MP-Denoised K_eff, CSCV PBO, HAC-DSR & Skew/Dispersion Guard ---
    if len(active_is_rets) >= 2:
        R_mat = np.column_stack(active_is_rets)
        R_res_mat = np.column_stack(active_is_resid_rets)
        keff_raw, keff_mp = eng.mp_denoised_keff(R_mat)
        keff_resid_raw, keff_resid_mp = eng.mp_denoised_keff(R_res_mat)
        cscv_pbo = compute_cscv_pbo(R_mat, S=16, n_splits=200, seed=42)
    else:
        keff_raw, keff_mp = 1.0, 1.0
        keff_resid_raw, keff_resid_mp = 1.0, 1.0
        cscv_pbo = 0.5

    if len(active_c_rets) >= 2:
        Rc_mat = np.column_stack(active_c_rets)
        cscv_pbo_cont = compute_cscv_pbo(Rc_mat, S=16, n_splits=200, seed=43)
    else:
        cscv_pbo_cont = 0.5

    # Evaluate DSR variants at both `top` and `pabi` selected cells on IS (mode=1)
    n_obs_is = IS_R1 - IS_R0
    dsr_block = {}
    for pick_name, rc in [("top", sel_net["top"]), ("pabi", sel_net["pabi"]), ("resid_pabi", sel_resid["pabi"])]:
        sr_v = float(sr_is_net[rc]) if np.isfinite(sr_is_net[rc]) else 0.0
        sr_res_v = float(sr_is_resid[rc]) if np.isfinite(sr_is_resid[rc]) else 0.0
        sk_v = float(skew_is[rc]) if np.isfinite(skew_is[rc]) else 0.0
        ku_v = float(kurt_is[rc]) if np.isfinite(kurt_is[rc]) else 3.0
        hr_v = float(hac_ratio_is[rc]) if np.isfinite(hac_ratio_is[rc]) else 1.0
        # Naive DSR (N = n_act_is, no HAC, raw skew via standard formula)
        dsr_naive_N = eng.deflated_sharpe_ratio(sr_v, n_obs_is, max(1.0, float(n_act_is)), sk_v, ku_v, hac_ratio=1.0)
        dsr_raw_k = eng.deflated_sharpe_ratio(sr_v, n_obs_is, keff_raw, sk_v, ku_v, hac_ratio=1.0)
        dsr_mp_hac = eng.deflated_sharpe_ratio(sr_v, n_obs_is, keff_mp, sk_v, ku_v, hac_ratio=hr_v)
        dsr_resid_mp_hac = eng.deflated_sharpe_ratio(sr_res_v, n_obs_is, keff_resid_mp, sk_v, ku_v, hac_ratio=hr_v)

        dsr_block[pick_name] = {
            "rc": [int(rc[0]), int(rc[1])],
            "sr_is": sr_v,
            "sr_is_resid": sr_res_v,
            "rrs_is": float(rrs_is[rc]) if np.isfinite(rrs_is[rc]) else np.nan,
            "sr_oos": float(sr_oos_net[rc]) if np.isfinite(sr_oos_net[rc]) else np.nan,
            "sr_oos_resid": float(sr_oos_resid[rc]) if np.isfinite(sr_oos_resid[rc]) else np.nan,
            "skew_is": sk_v,
            "kurt_is": ku_v,
            "hac_ratio_is": hr_v,
            "winrate_is": float(winrate_is[rc]) if np.isfinite(winrate_is[rc]) else np.nan,
            "top3_share_is": float(top3_is[rc]) if np.isfinite(top3_is[rc]) else np.nan,
            "top1_share_is": float(top1_is[rc]) if np.isfinite(top1_is[rc]) else np.nan,
            "eff_months_is": float(eff_months_is[rc]) if np.isfinite(eff_months_is[rc]) else np.nan,
            "beta_is": float(beta_is[rc]) if np.isfinite(beta_is[rc]) else np.nan,
            "dsr_naive_N": dsr_naive_N,
            "dsr_raw_keff": dsr_raw_k,
            "dsr_mp_hac": dsr_mp_hac,
            "dsr_resid_mp_hac": dsr_resid_mp_hac,
        }

    summary = {
        "key": f"{sid}__{sym}",
        "sid": sid,
        "name": spec.name,
        "group": spec.group,
        "is_trap": spec.is_trap,
        "trap_type": spec.trap_type,
        "sym": sym,
        "H": H, "W": W,
        "n_cells": H * W,
        "n_act_is": n_act_is,
        "n_act_is_gross": int(np.sum(active_is_gross)),
        # C1
        "n_gross_pos": n_gross_pos,
        "n_flip_neg": n_flip_neg,
        "flip_rate": flip_rate,
        "funding_flip_rate": funding_flip_rate,
        "funding_sr_drag": funding_sr_drag,
        "dt_sr_gap": dt_sr_gap,
        "dt_max_gap": dt_max_gap,
        "shift_gross_to_net_top": shift_gross_to_net_top,
        "shift_net_top_to_around": shift_net_top_to_around,
        "shift_net_top_to_pabi": shift_net_top_to_pabi,
        "med_gross_bps": med_gross_bps,
        "med_rt_cost_bps": med_rt_cost_bps,
        "edge_to_cost": edge_to_cost,
        "med_trades_is": med_trades_is,
        "med_dt_is": med_dt_is,
        # C2 topology summary
        "betti0_pos_net": int(sel_net["betti0_pos"]),
        "smad_net": float(sel_net["smad"]),
        "max_pers_vol_net": float(sel_net["max_pers_vol"]),
        "betti0_pos_resid": int(sel_resid["betti0_pos"]),
        "max_pers_vol_resid": float(sel_resid["max_pers_vol"]),
        "selectors": selectors_out,
        # C3
        "area_raw_pos": area_raw_pos,
        "area_resid_pos": area_resid_pos,
        "area_rrs_pos": area_rrs_pos,
        "bmi": bmi,
        "bmi_sr_gap": bmi_sr_gap,
        "mean_beta_is": mean_beta_is,
        "oos_med_sr": oos_med_sr,
        "oos_mean_sr": oos_mean_sr,
        "oos_pos_area": oos_pos_area,
        "oos_resid_med_sr": oos_resid_med_sr,
        "area_c_raw_pos": area_c_raw_pos,
        "area_c_resid_pos": area_c_resid_pos,
        "area_c_rrs_pos": area_c_rrs_pos,
        "coos_med_sr": coos_med_sr,
        "coos_pos_area": coos_pos_area,
        "cscv_pbo": cscv_pbo,
        "cscv_pbo_cont": cscv_pbo_cont,
        # C4
        "keff_raw": keff_raw,
        "keff_mp": keff_mp,
        "keff_resid_raw": keff_resid_raw,
        "keff_resid_mp": keff_resid_mp,
        "dsr": dsr_block,
        "elapsed_sec": round(time.time() - t0, 2),
    }

    grids = {
        "p0_vals": p0_vals.astype(np.float32),
        "p1_vals": p1_vals.astype(np.float32),
        "sr_is_gross": sr_is_gross.astype(np.float32),
        "sr_is_net": sr_is_net.astype(np.float32),
        "sr_is_opt": sr_is_opt.astype(np.float32),
        "sr_is_nofund": sr_is_nofund.astype(np.float32),
        "sr_is_resid": sr_is_resid.astype(np.float32),
        "rrs_is": rrs_is.astype(np.float32),
        "mdd_is_net": mdd_is_net.astype(np.float32),
        "pnl_is_net": pnl_is_net.astype(np.float32),
        "sr_oos_net": sr_oos_net.astype(np.float32),
        "sr_oos_resid": sr_oos_resid.astype(np.float32),
        "mdd_oos_net": mdd_oos_net.astype(np.float32),
        "pnl_oos_net": pnl_oos_net.astype(np.float32),
        "n_trades_is": n_trades_is,
        "n_trades_oos": n_trades_oos,
        "active_is": active_is,
        "active_oos": active_oos,
        "pabi_net": sel_net["pabi_grid"].astype(np.float32),
        "pabi_resid": sel_resid["pabi_grid"].astype(np.float32),
        "cvar_net": sel_net["cvar_grid"].astype(np.float32),
    }
    return summary, grids


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    args = ap.parse_args()

    idx = int(os.environ.get("VMPARALLEL_INSTANCE_INDEX", "0"))
    total = int(os.environ.get("VMPARALLEL_TOTAL_INSTANCES", "1"))
    out_dir = os.environ.get("VMPARALLEL_INSTANCE_DIR", os.path.join(SCRATCH_DIR, "local_shard"))
    os.makedirs(out_dir, exist_ok=True)

    with open(args.manifest, "r") as f:
        man = json.load(f)
    pieces = man["pieces"]
    n_steps = int(man.get("n_steps", 27))
    mine = pieces[idx * len(pieces) // total : (idx + 1) * len(pieces) // total]

    t_start = time.time()
    # Load only needed symbols
    needed_syms = sorted({p["sym"] for p in mine})
    data_cache = {}
    for sym in needed_syms:
        data_cache[sym] = pd.read_parquet(os.path.join(SCRATCH_DIR, "market_data", f"{sym}_1h.parquet"))

    summaries = []
    grid_bundle = {}
    for p in mine:
        s, g = evaluate_pair(p["sid"], p["sym"], data_cache, n_steps=n_steps)
        summaries.append(s)
        key = s["key"]
        for gk, gv in g.items():
            grid_bundle[f"{key}__{gk}"] = gv

    with open(os.path.join(out_dir, "summaries.json"), "w") as f:
        json.dump({"worker": idx, "n_pieces": len(mine), "seconds": round(time.time() - t_start, 2),
                   "summaries": summaries}, f)

    with open(os.path.join(out_dir, "grids.npz"), "wb") as f:
        np.savez_compressed(f, **grid_bundle)

    print(f"Worker {idx}: {len(mine)} pairs finished in {time.time() - t_start:.1f}s")


if __name__ == "__main__":
    main()
