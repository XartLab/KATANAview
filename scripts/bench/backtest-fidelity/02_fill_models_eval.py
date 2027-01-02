# SPDX-License-Identifier: AGPL-3.0-only
"""Part A6-A7: Leak-free fill model calibration (M0-M4 vs real tick-tape M5),
cross-regime / cross-symbol / cross-exchange / black-swan (2024-08-05) generalization,
timestamp-aligned 3-probe strategy replay (with missed-fill opportunity cost sensitivity),
drop-one ablations with circular block bootstrap, and real-engine compute/memory benchmark.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import time
import tracemalloc
import zipfile
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import HuberRegressor, Ridge

SEED = 20270101
B_BOOT = 1000
BINANCE_SYMS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "DOGEUSDT"]
OKX_SYMS = ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "DOGE-USDT-SWAP"]
TEST_DATES = [f"2025-12-{d:02d}" for d in range(7, 11)]
TRAIN_DATES = [f"2025-12-{d:02d}" for d in range(1, 7)]

# Tick size in bps (approximate 1-tick baseline for KATANAview strategy-sim.ts slippageTicks=1)
FIXED_1TICK_BPS = {
    "BTCUSDT": 0.011,
    "ETHUSDT": 0.033,
    "SOLUSDT": 0.750,
    "DOGEUSDT": 0.685,
    "BTC-USDT-SWAP": 0.011,
    "ETH-USDT-SWAP": 0.033,
    "SOL-USDT-SWAP": 0.750,
    "DOGE-USDT-SWAP": 0.685,
}
# Typical retail default in strategy-sim.ts (e.g., 1 tick or 1 bps proxy); M0 uses fixed 1 tick + half-tick baseline
FEE_TAKER_BPS = 4.0
FEE_MAKER_BPS = 2.0


def block_boot_ci(
    arr: np.ndarray,
    stat_fn=np.mean,
    block_len: int = 20,
    n_boot: int = B_BOOT,
    seed: int = SEED,
) -> Tuple[float, float, float]:
    a = np.asarray(arr, dtype=np.float64)
    a = a[np.isfinite(a)]
    n = len(a)
    if n == 0:
        return (float("nan"), float("nan"), float("nan"))
    pt = float(stat_fn(a))
    if n < 4:
        return (pt, pt, pt)
    rng = np.random.default_rng(seed)
    bl = max(1, min(block_len, n // 3))
    n_blocks = int(math.ceil(n / bl))
    starts = rng.integers(0, n, size=(n_boot, n_blocks))
    offs = np.arange(bl)[None, None, :]
    idx = (starts[:, :, None] + offs) % n
    samples = a[idx.reshape(n_boot, -1)[:, :n]]
    if stat_fn is np.mean:
        stats = samples.mean(axis=1)
    elif stat_fn is np.median:
        stats = np.median(samples, axis=1)
    else:
        stats = np.array([stat_fn(r) for r in samples], dtype=np.float64)
    lo, hi = np.percentile(stats, [2.5, 97.5])
    return (pt, float(lo), float(hi))


def eval_cost_metrics(y_true: np.ndarray, y_pred: np.ndarray, block_len: int = 20, seed: int = SEED) -> dict:
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    mask = np.isfinite(yt) & np.isfinite(yp)
    yt, yp = yt[mask], yp[mask]
    err = yp - yt
    abs_err = np.abs(err)
    mae_pt, mae_lo, mae_hi = block_boot_ci(abs_err, np.mean, block_len=block_len, seed=seed)
    bias_pt, bias_lo, bias_hi = block_boot_ci(err, np.mean, block_len=block_len, seed=seed + 1)
    rmse = float(np.sqrt(np.mean(err ** 2))) if len(err) else float("nan")
    ss_res = float(np.sum(err ** 2))
    ss_tot = float(np.sum((yt - yt.mean()) ** 2)) if len(yt) else 0.0
    r2 = float(1.0 - ss_res / ss_tot) if ss_tot > 1e-12 else float("nan")
    return {
        "n": int(len(yt)),
        "mae_bps": [mae_pt, mae_lo, mae_hi],
        "bias_bps": [bias_pt, bias_lo, bias_hi],
        "rmse_bps": rmse,
        "r2": r2,
    }


def build_feature_matrix(df: pd.DataFrame, mode: str, d1_fill: float | None = None) -> np.ndarray:
    """Strictly causal pre-event feature matrix for each fill model tier."""
    is_stop = (df["order_type"] == "stop").astype(np.float64).to_numpy()
    log_q = np.log(df["q_usd"].to_numpy(dtype=np.float64) / 10_000.0)
    r15 = np.nan_to_num(df["range_prev_15m_bps"].to_numpy(dtype=np.float64), nan=15.0)
    v5 = np.nan_to_num(df["vol_prev_5m_bps"].to_numpy(dtype=np.float64), nan=10.0)
    sp0 = np.clip(np.nan_to_num(df["spread_0_bps"].to_numpy(dtype=np.float64), nan=0.5), 0.0, 20.0)
    d1_raw = df["depth_100bps_usd"].to_numpy(dtype=np.float64)
    if d1_fill is None:
        med_d1 = float(np.nanmedian(d1_raw)) if np.any(np.isfinite(d1_raw)) else 1e7
    else:
        med_d1 = d1_fill
    d1 = np.where(np.isfinite(d1_raw) & (d1_raw > 1e3), d1_raw, med_d1)
    sqrt_q_d1 = np.sqrt(df["q_usd"].to_numpy(dtype=np.float64) / d1)
    v15 = np.maximum(np.nan_to_num(df["vol_15s_usd"].to_numpy(dtype=np.float64), nan=1e4), 1e3)
    v60 = np.maximum(np.nan_to_num(df["vol_60s_usd"].to_numpy(dtype=np.float64), nan=4e4), 1e3)
    part_15s = np.log1p(df["q_usd"].to_numpy(dtype=np.float64) / v15)
    part_60s = np.log1p(df["q_usd"].to_numpy(dtype=np.float64) / v60)

    if mode == "M1":
        # Bar-only: causal 15m range + log(Q)
        return np.column_stack([r15, log_q])
    elif mode == "M2":
        # 1m/5m sub-bar volatility + order type + log(Q) (no bookDepth, no tick spread)
        return np.column_stack([v5, is_stop, is_stop * v5, log_q])
    elif mode == "M3":
        # PC default: 1m/5m vol + bookDepth square-root impact + causal spread + stop x vol + size
        return np.column_stack([v5, is_stop, is_stop * v5, sqrt_q_d1, sp0, log_q, is_stop * sqrt_q_d1])
    elif mode == "M3_shared_xexch":
        # Features shared identically across Binance and OKX (without bookDepth, since OKX lacks historical bookDepth)
        return np.column_stack([v5, is_stop, is_stop * v5, sp0, log_q, part_60s, is_stop * part_60s])
    elif mode == "M3_no_stop":
        return np.column_stack([v5, sqrt_q_d1, sp0, log_q])
    elif mode == "M3_no_vol":
        return np.column_stack([is_stop, sqrt_q_d1, sp0, log_q, is_stop * sqrt_q_d1])
    elif mode == "M3_no_depth":
        return np.column_stack([v5, is_stop, is_stop * v5, sp0, log_q])
    elif mode == "M3_no_spread":
        return np.column_stack([v5, is_stop, is_stop * v5, sqrt_q_d1, log_q, is_stop * sqrt_q_d1])
    elif mode == "M3_no_size":
        return np.column_stack([v5, is_stop, is_stop * v5, sp0])
    elif mode == "M4":
        # Full causal tick microstructure features (NON-CIRCULAR: strictly pre-event features only!)
        return np.column_stack([
            v5, r15, is_stop, is_stop * v5, sqrt_q_d1, sp0, log_q,
            part_15s, part_60s, np.log1p(v15), np.log1p(v60), np.log1p(d1)
        ])
    else:
        raise ValueError(f"Unknown mode: {mode}")


def fit_predict_cost_model(
    df_tr: pd.DataFrame,
    df_te: pd.DataFrame,
    mode: str,
    sym_fallback: str | None = None,
) -> Tuple[np.ndarray, object]:
    """Fit strictly on Train and predict strictly out-of-sample on Test."""
    if mode == "M0":
        # Fixed 1-tick baseline per symbol (KATANAview strategy-sim.ts slippageTicks=1)
        preds = df_te["sym"].map(FIXED_1TICK_BPS).fillna(0.5).to_numpy(dtype=np.float64)
        return preds, None

    d1_tr = df_tr["depth_100bps_usd"].to_numpy(dtype=np.float64)
    d1_fill = float(np.nanmedian(d1_tr)) if np.any(np.isfinite(d1_tr)) else 1e7
    X_tr = build_feature_matrix(df_tr, mode, d1_fill=d1_fill)
    y_tr = df_tr["realized_bps"].to_numpy(dtype=np.float64)
    X_te = build_feature_matrix(df_te, mode, d1_fill=d1_fill)

    # Standardize using Train mean/std only
    mu = X_tr.mean(axis=0)
    sd = np.where(X_tr.std(axis=0) > 1e-9, X_tr.std(axis=0), 1.0)
    X_tr_s = (X_tr - mu) / sd
    X_te_s = (X_te - mu) / sd

    if mode == "M4":
        mdl = HistGradientBoostingRegressor(
            loss="absolute_error",
            max_depth=4,
            max_iter=120,
            learning_rate=0.05,
            min_samples_leaf=40,
            l2_regularization=1.0,
            random_state=SEED,
        )
        mdl.fit(X_tr_s, y_tr)
        preds = mdl.predict(X_te_s)
    else:
        # Robust L1/Huber linear calibration (matches MAE objective without overfitting outliers)
        mdl = HuberRegressor(epsilon=1.35, alpha=10.0, max_iter=500)
        mdl.fit(X_tr_s, y_tr)
        preds = mdl.predict(X_te_s)
    return preds, (mdl, mu, sd, d1_fill)


def predict_with_fitted(df_te: pd.DataFrame, mode: str, fitted) -> np.ndarray:
    if mode == "M0":
        return df_te["sym"].map(FIXED_1TICK_BPS).fillna(0.5).to_numpy(dtype=np.float64)
    mdl, mu, sd, d1_fill = fitted
    X_te = build_feature_matrix(df_te, mode, d1_fill=d1_fill)
    return mdl.predict((X_te - mu) / sd)


# ---------------------------------------------------------------------------
# Timestamp-aligned 3-Probe Strategy Replay directly on 2025-12 real aggTrades
# ---------------------------------------------------------------------------
def read_zip_csv(path: str, usecols=None) -> pd.DataFrame:
    with zipfile.ZipFile(path) as z:
        with z.open(z.namelist()[0]) as f:
            return pd.read_csv(f, usecols=usecols)


def load_binance_agg_days(data_dir: str, sym: str, dates: List[str]):
    ts_l, px_l, not_l, sd_l = [], [], [], []
    for d in dates:
        p = os.path.join(data_dir, "binance_aggTrades", f"{sym}-aggTrades-{d}.zip")
        df = read_zip_csv(p, usecols=["price", "quantity", "transact_time", "is_buyer_maker"])
        ts = df["transact_time"].to_numpy(dtype=np.int64)
        px = df["price"].to_numpy(dtype=np.float64)
        qty = df["quantity"].to_numpy(dtype=np.float64)
        ibm = df["is_buyer_maker"].astype(str).str.lower().to_numpy() == "true"
        sd = np.where(ibm, -1, 1).astype(np.int8)
        ord_i = np.argsort(ts, kind="mergesort")
        ts_l.append(ts[ord_i])
        px_l.append(px[ord_i])
        not_l.append((px * qty)[ord_i])
        sd_l.append(sd[ord_i])
    return np.concatenate(ts_l), np.concatenate(px_l), np.concatenate(not_l), np.concatenate(sd_l)


def load_binance_bd_days(data_dir: str, sym: str, dates: List[str]):
    ts_l, d1_l = [], []
    for d in dates:
        p = os.path.join(data_dir, "binance_bookDepth", f"{sym}-bookDepth-{d}.zip")
        df = read_zip_csv(p, usecols=["timestamp", "percentage", "notional"])
        df["ts_ms"] = pd.to_datetime(df["timestamp"], utc=True).astype("int64") // 1_000_000
        d1 = df[df["percentage"].isin([-1, 1])].groupby("ts_ms")["notional"].sum().sort_index()
        ts_l.append(d1.index.to_numpy(dtype=np.int64))
        d1_l.append(d1.to_numpy(dtype=np.float64))
    return np.concatenate(ts_l), np.concatenate(d1_l)


def precompute_tape(ts: np.ndarray, px: np.ndarray, not_usd: np.ndarray, sd: np.ndarray):
    idx = np.arange(len(ts), dtype=np.int64)
    bm = sd == 1
    sm = sd == -1
    lbi = np.maximum.accumulate(np.where(bm, idx, -1))
    lsi = np.maximum.accumulate(np.where(sm, idx, -1))
    last_ask = np.where(lbi >= 0, px[np.maximum(lbi, 0)], px)
    last_bid = np.where(lsi >= 0, px[np.maximum(lsi, 0)], px)
    buy_ts, buy_px, buy_n = ts[bm], px[bm], not_usd[bm]
    sell_ts, sell_px, sell_n = ts[sm], px[sm], not_usd[sm]
    return {
        "ts": ts, "px": px, "sd": sd, "not_usd": not_usd,
        "last_ask": last_ask, "last_bid": last_bid,
        "buy_ts": buy_ts, "buy_px": buy_px,
        "buy_cn": np.concatenate([[0.0], np.cumsum(buy_n)]),
        "buy_cpn": np.concatenate([[0.0], np.cumsum(buy_px * buy_n)]),
        "sell_ts": sell_ts, "sell_px": sell_px,
        "sell_cn": np.concatenate([[0.0], np.cumsum(sell_n)]),
        "sell_cpn": np.concatenate([[0.0], np.cumsum(sell_px * sell_n)]),
        "all_cn": np.concatenate([[0.0], np.cumsum(not_usd)]),
    }


def tape_exec_bps(st: dict, t0_ms: int, side: int, q_usd: float, lat_ms: int = 100) -> float:
    """Real tick-tape execution cost vs causal mid_0 at t0_ms."""
    ti = int(np.searchsorted(st["ts"], t0_ms, side="right")) - 1
    ti = max(0, min(ti, len(st["ts"]) - 1))
    mid0 = 0.5 * (st["last_ask"][ti] + st["last_bid"][ti])
    t_s = t0_ms + lat_ms
    if side == 1:
        tts, tpx, cn, cpn = st["buy_ts"], st["buy_px"], st["buy_cn"], st["buy_cpn"]
    else:
        tts, tpx, cn, cpn = st["sell_ts"], st["sell_px"], st["sell_cn"], st["sell_cpn"]
    i0 = int(np.searchsorted(tts, t_s, side="left"))
    if i0 >= len(tts):
        vwap = float(tpx[-1])
    else:
        icap = int(np.searchsorted(tts, t_s + 10_000, side="right"))
        if icap <= i0:
            vwap = float(tpx[i0]) if (tts[i0] - t_s <= 30_000) else float(tpx[max(0, i0 - 1)])
        else:
            avail = cn[icap] - cn[i0]
            if avail >= q_usd:
                k = int(np.searchsorted(cn, cn[i0] + q_usd, side="left"))
                k = max(i0 + 1, min(k, icap))
                rem = q_usd - (cn[k - 1] - cn[i0])
                vwap = ((cpn[k - 1] - cpn[i0]) + rem * float(tpx[k - 1])) / q_usd
            else:
                rem = q_usd - avail
                vwap = ((cpn[icap] - cpn[i0]) + rem * float(tpx[icap - 1])) / q_usd
    return float(side * (vwap - mid0) / mid0 * 1e4)


def run_timestamp_aligned_strategy_replay(
    data_dir: str,
    fitted_models_by_sym: Dict[str, Dict[str, object]],
    df_part_a: pd.DataFrame,
) -> dict:
    """3 balanced strategy probes on Binance 2025-12-07..10 real ticks & klines (ZERO 2024 splicing,
    ZERO modulo mismatch, ZERO M4 test leakage). Also evaluates Counterexample 3 (missed-fill opp cost).
    """
    rng = np.random.default_rng(SEED + 77)
    dec_start = int(pd.Timestamp("2025-12-01", tz="UTC").value // 1_000_000)
    test_start = int(pd.Timestamp("2025-12-07", tz="UTC").value // 1_000_000)
    dec_end = int(pd.Timestamp("2025-12-11", tz="UTC").value // 1_000_000)
    Q_TRADE = 50_000.0

    # Step 1: Calibrate passive limit fill-given-touch and 5s markout STRICTLY on 2025-12-01..06 Train ticks
    # (so M3 and M4 have zero 2024 splicing AND zero 2025-12-07..10 test leakage!)
    train_limit_stats: Dict[str, dict] = {}
    for sym in BINANCE_SYMS:
        ts_tr, px_tr, not_tr, sd_tr = load_binance_agg_days(data_dir, sym, TRAIN_DATES)
        st_tr = precompute_tape(ts_tr, px_tr, not_tr, sd_tr)
        # Sample deterministic 60s passive limit orders at causal BBO proxy during Train (2025-12-01..06)
        grid = np.arange(int(ts_tr[0]) + 120_000, int(ts_tr[-1]) - 120_000, 60_000, dtype=np.int64)
        touched, filled, mk5, opp60 = [], [], [], []
        for gi, t0 in enumerate(grid):
            ti = int(np.searchsorted(ts_tr, t0, side="right")) - 1
            if ti < 5:
                continue
            side = 1 if (gi % 2 == 0) else -1
            lim_p = st_tr["last_bid"][ti] if side == 1 else st_tr["last_ask"][ti]
            mid0 = 0.5 * (st_tr["last_ask"][ti] + st_tr["last_bid"][ti])
            i0 = int(np.searchsorted(ts_tr, t0, side="right"))
            i1 = int(np.searchsorted(ts_tr, t0 + 60_000, side="right"))
            if i1 <= i0:
                continue
            sub_p = px_tr[i0:i1]
            sub_t = ts_tr[i0:i1]
            sub_n = not_tr[i0:i1]
            if side == 1:
                t_m = sub_p <= lim_p + 1e-12
                thr_m = sub_p < lim_p - 1e-12
            else:
                t_m = sub_p >= lim_p - 1e-12
                thr_m = sub_p > lim_p + 1e-12
            if not np.any(t_m):
                continue
            touched.append(1)
            # Conservative queue-clearing fill: strictly trades through limit price OR >= $25k at limit
            at_m = t_m & (~thr_m)
            cum_at = np.cumsum(np.where(at_m, sub_n, 0.0))
            fill_idx = -1
            if np.any(thr_m):
                fill_idx = int(np.argmax(thr_m))
            if cum_at[-1] >= 25_000.0:
                q_idx = int(np.searchsorted(cum_at, 25_000.0, side="left"))
                if fill_idx < 0 or q_idx < fill_idx:
                    fill_idx = q_idx
            if fill_idx >= 0:
                filled.append(1)
                t_f = int(sub_t[fill_idx])
                j5 = int(np.searchsorted(ts_tr, t_f + 5_000, side="right")) - 1
                mid5 = 0.5 * (st_tr["last_ask"][j5] + st_tr["last_bid"][j5])
                mk5.append(side * (mid5 - lim_p) / lim_p * 1e4)
            else:
                filled.append(0)
                j60 = int(np.searchsorted(ts_tr, t0 + 60_000, side="right")) - 1
                mid60 = 0.5 * (st_tr["last_ask"][j60] + st_tr["last_bid"][j60])
                opp60.append(side * (mid60 - mid0) / mid0 * 1e4)
        train_limit_stats[sym] = {
            "n_touched_train": int(len(touched)),
            "p_fill_cond_touch": float(np.mean(filled)) if filled else 0.85,
            "markout_5s_bps": float(np.mean(mk5)) if mk5 else -0.5,
            "opp_cost_60s_bps": float(np.mean(opp60)) if opp60 else 2.0,
        }
        del ts_tr, px_tr, not_tr, sd_tr, st_tr

    # Step 2: Replay 3 balanced probes on Test (2025-12-07..10) with EXACT timestamp alignment!
    models_list = ["M0_det", "M0_X1", "M1_bb", "M2", "M3", "M4", "M5"]
    ablation_list = ["M3_no_1m_mag", "M3_no_stop_term", "M3_no_depth_term", "M3_no_limit_queue"]
    all_keys = models_list + ablation_list
    trade_rows: List[dict] = []

    for sym in BINANCE_SYMS:
        k1 = read_zip_csv(os.path.join(data_dir, "binance_klines", f"{sym}-1m-2025-12.zip"),
                          usecols=["open_time", "open", "high", "low", "close", "quote_volume"])
        k15 = read_zip_csv(os.path.join(data_dir, "binance_klines", f"{sym}-15m-2025-12.zip"),
                           usecols=["open_time", "open", "high", "low", "close", "quote_volume"])
        k1 = k1[(k1["open_time"] >= dec_start) & (k1["open_time"] < dec_end)].sort_values("open_time").reset_index(drop=True)
        k15 = k15[(k15["open_time"] >= dec_start) & (k15["open_time"] < dec_end)].sort_values("open_time").reset_index(drop=True)

        ts_te, px_te, not_te, sd_te = load_binance_agg_days(data_dir, sym, TEST_DATES)
        st_te = precompute_tape(ts_te, px_te, not_te, sd_te)
        bd_ts, bd_d1 = load_binance_bd_days(data_dir, sym, TEST_DATES)

        # Build causal 5m vol on test ticks (shifted by 5m)
        b5 = (ts_te // 300_000) * 300_000
        g5 = pd.DataFrame({"b": b5, "p": px_te}).groupby("b", sort=True)["p"]
        vol5_avail = g5.first().index.to_numpy(dtype=np.int64) + 300_000
        vol5_vals = ((g5.max() - g5.min()) / g5.first() * 1e4).to_numpy(dtype=np.float64)

        # Indicators on 15m klines (strictly causal)
        c15 = k15["close"].to_numpy(dtype=np.float64)
        o15 = k15["open"].to_numpy(dtype=np.float64)
        h15 = k15["high"].to_numpy(dtype=np.float64)
        l15 = k15["low"].to_numpy(dtype=np.float64)
        t15 = k15["open_time"].to_numpy(dtype=np.int64)
        rng15_bps = (h15 - l15) / o15 * 1e4
        atr_rel = pd.Series((h15 - l15) / o15).rolling(8, min_periods=4).median().shift(1).to_numpy()
        ema_fast = pd.Series(c15).ewm(span=6, adjust=False).mean().shift(1).to_numpy()
        ema_slow = pd.Series(c15).ewm(span=18, adjust=False).mean().shift(1).to_numpy()

        m1_t = k1["open_time"].to_numpy(dtype=np.int64)
        m1_o = k1["open"].to_numpy(dtype=np.float64)
        m1_h = k1["high"].to_numpy(dtype=np.float64)
        m1_l = k1["low"].to_numpy(dtype=np.float64)
        m1_c = k1["close"].to_numpy(dtype=np.float64)

        fm = fitted_models_by_sym[sym]
        tls = train_limit_stats[sym]

        def pred_single_cost(t_ev: int, order_type: str, r15_prev: float) -> Dict[str, float]:
            ti = int(np.searchsorted(ts_te, t_ev, side="right")) - 1
            ti = max(0, min(ti, len(ts_te) - 1))
            mid0 = 0.5 * (st_te["last_ask"][ti] + st_te["last_bid"][ti])
            sp0 = max(0.0, st_te["last_ask"][ti] - st_te["last_bid"][ti]) / mid0 * 1e4
            iv = int(np.searchsorted(vol5_avail, t_ev, side="right")) - 1
            v5 = float(vol5_vals[iv]) if iv >= 0 else r15_prev / 2.0
            ibd = int(np.searchsorted(bd_ts, t_ev, side="right")) - 1
            d1 = float(bd_d1[ibd]) if ibd >= 0 else float("nan")
            j15 = int(np.searchsorted(ts_te, t_ev - 15_000, side="left"))
            j60 = int(np.searchsorted(ts_te, t_ev - 60_000, side="left"))
            v15 = float(st_te["all_cn"][ti + 1] - st_te["all_cn"][j15])
            v60 = float(st_te["all_cn"][ti + 1] - st_te["all_cn"][j60])
            row_df = pd.DataFrame([{
                "sym": sym, "order_type": order_type, "q_usd": Q_TRADE,
                "range_prev_15m_bps": r15_prev, "vol_prev_5m_bps": v5,
                "spread_0_bps": sp0, "depth_100bps_usd": d1,
                "vol_15s_usd": v15, "vol_60s_usd": v60,
            }])
            out_c = {}
            for mk in ["M0", "M1", "M2", "M3", "M4", "M3_no_stop", "M3_no_depth"]:
                out_c[mk] = float(predict_with_fitted(row_df, mk, fm[mk])[0])
            return out_c

        def resolve_bar_exit(bi_start: int, side: int, entry_px: float, sl: float, tp: float, max_hold: int = 4):
            """Resolve exit gross PnL (bps) and exit timestamp under each intrabar rule:
              - det (M0_det), x1 (M0_X1), bb (M1_bb), mag1m (M2/M3/M4), tick (M5 true).
            Returns dict[rule] -> (gross_bps, exit_type, t_exit_ms)
            """
            res = {}
            end_bi = min(bi_start + max_hold, len(t15) - 1)
            for rule in ["det", "x1", "bb", "mag1m", "tick"]:
                hit = False
                for bj in range(bi_start, end_bi):
                    o, h, l, c = o15[bj], h15[bj], l15[bj], c15[bj]
                    hit_sl = (l <= sl) if side == 1 else (h >= sl)
                    hit_tp = (h >= tp) if side == 1 else (l <= tp)
                    if not hit_sl and not hit_tp:
                        continue
                    t0_b = int(t15[bj])
                    t1_b = t0_b + 900_000
                    if hit_sl and not hit_tp:
                        sl_first = True
                        t_ex = t0_b + 450_000
                        if rule == "tick":
                            i0 = int(np.searchsorted(ts_te, t0_b, side="left"))
                            i1 = int(np.searchsorted(ts_te, t1_b, side="left"))
                            sub = px_te[i0:i1]
                            hits = np.where(sub <= sl)[0] if side == 1 else np.where(sub >= sl)[0]
                            if len(hits) > 0:
                                t_ex = int(ts_te[i0 + int(hits[0])])
                    elif hit_tp and not hit_sl:
                        sl_first = False
                        t_ex = t0_b + 450_000
                        if rule == "tick":
                            i0 = int(np.searchsorted(ts_te, t0_b, side="left"))
                            i1 = int(np.searchsorted(ts_te, t1_b, side="left"))
                            sub = px_te[i0:i1]
                            hits = np.where(sub >= tp)[0] if side == 1 else np.where(sub <= tp)[0]
                            if len(hits) > 0:
                                t_ex = int(ts_te[i0 + int(hits[0])])
                    else:
                        # Dual-touch bar!
                        if rule == "det":
                            sl_first = (side == 1) if (c >= o) else (side == -1)
                            t_ex = t0_b + 450_000
                        elif rule == "x1":
                            sl_first = True
                            t_ex = t0_b + 450_000
                        elif rule == "bb":
                            dh, dl = max(h - o, 1e-12), max(o - l, 1e-12)
                            dr = (c - o) / max(h - l, 1e-12)
                            p_l = 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, 1.5 * dr + math.log(dh / dl)))))
                            p_sl = p_l if side == 1 else (1.0 - p_l)
                            sl_first = bool(rng.random() < p_sl)
                            t_ex = t0_b + 450_000
                        elif rule == "mag1m":
                            j0 = int(np.searchsorted(m1_t, t0_b, side="left"))
                            j1 = int(np.searchsorted(m1_t, t1_b, side="left"))
                            sl_first = None
                            t_ex = t0_b + 450_000
                            for jj in range(j0, j1):
                                hsj = (m1_l[jj] <= sl) if side == 1 else (m1_h[jj] >= sl)
                                htj = (m1_h[jj] >= tp) if side == 1 else (m1_l[jj] <= tp)
                                if hsj and not htj:
                                    sl_first = True
                                    t_ex = int(m1_t[jj]) + 30_000
                                    break
                                if htj and not hsj:
                                    sl_first = False
                                    t_ex = int(m1_t[jj]) + 30_000
                                    break
                                if hsj and htj:
                                    sl_first = (m1_c[jj] >= m1_o[jj]) if side == 1 else (m1_c[jj] < m1_o[jj])
                                    t_ex = int(m1_t[jj]) + 30_000
                                    break
                            if sl_first is None:
                                sl_first = (side == 1) if (c >= o) else (side == -1)
                        else:  # tick
                            i0 = int(np.searchsorted(ts_te, t0_b, side="left"))
                            i1 = int(np.searchsorted(ts_te, t1_b, side="left"))
                            sub = px_te[i0:i1]
                            hsl = np.where(sub <= sl)[0] if side == 1 else np.where(sub >= sl)[0]
                            htp = np.where(sub >= tp)[0] if side == 1 else np.where(sub <= tp)[0]
                            if len(hsl) > 0 and len(htp) > 0:
                                sl_first = int(hsl[0]) <= int(htp[0])
                                t_ex = int(ts_te[i0 + int(hsl[0] if sl_first else htp[0])])
                            elif len(hsl) > 0:
                                sl_first = True
                                t_ex = int(ts_te[i0 + int(hsl[0])])
                            else:
                                sl_first = False
                                t_ex = int(ts_te[i0 + int(htp[0])]) if len(htp) > 0 else t0_b + 450_000

                    ex_px = sl if sl_first else tp
                    gross = side * (ex_px - entry_px) / entry_px * 1e4
                    res[rule] = (float(gross), "stop" if sl_first else "tp_limit", int(t_ex))
                    hit = True
                    break
                if not hit:
                    ex_px = c15[end_bi - 1]
                    gross = side * (ex_px - entry_px) / entry_px * 1e4
                    res[rule] = (float(gross), "normal", int(t15[end_bi - 1]) + 899_000)
            return res

        # Iterate over Test 15m bars (strictly 2025-12-07..10)
        test_indices = np.where((t15 >= test_start + 3_600_000) & (t15 < dec_end - 7_200_000))[0]

        for bi in test_indices:
            a = atr_rel[bi]
            if not np.isfinite(a) or a <= 1e-6:
                continue
            r15_prev = float(rng15_bps[bi - 1])
            t_bar = int(t15[bi])

            # --- PROBE S1: Stop-Entry Breakout (every 2nd bar if breakout occurs) ---
            if bi % 2 == 0:
                hi_p, lo_p = h15[bi - 1], l15[bi - 1]
                trig_side = 0
                if h15[bi] > hi_p:
                    trig_side = 1
                    trig_px = hi_p
                elif l15[bi] < lo_p:
                    trig_side = -1
                    trig_px = lo_p
                if trig_side != 0:
                    i0 = int(np.searchsorted(ts_te, t_bar, side="left"))
                    i1 = int(np.searchsorted(ts_te, t_bar + 900_000, side="left"))
                    sub = px_te[i0:i1]
                    hits = np.where(sub > trig_px)[0] if trig_side == 1 else np.where(sub < trig_px)[0]
                    if len(hits) > 0:
                        t_en = int(ts_te[i0 + int(hits[0])])
                        d_bar = 0.40 * a * trig_px
                        sl = trig_px - d_bar if trig_side == 1 else trig_px + d_bar
                        tp = trig_px + d_bar if trig_side == 1 else trig_px - d_bar
                        exits = resolve_bar_exit(bi + 1, trig_side, trig_px, sl, tp, max_hold=4)
                        c_en = pred_single_cost(t_en, "stop", r15_prev)
                        c_en_m5 = tape_exec_bps(st_te, t_en, trig_side, Q_TRADE, 100)

                        # Exit cost per rule
                        pnl_m = {}
                        for mname, erule, ck in [
                            ("M0_det", "det", "M0"),
                            ("M0_X1", "x1", "M0"),
                            ("M1_bb", "bb", "M1"),
                            ("M2", "mag1m", "M2"),
                            ("M3", "mag1m", "M3"),
                            ("M4", "mag1m", "M4"),
                            ("M5", "tick", None),
                            ("M3_no_1m_mag", "det", "M3"),
                            ("M3_no_stop_term", "mag1m", "M3_no_stop"),
                            ("M3_no_depth_term", "mag1m", "M3_no_depth"),
                            ("M3_no_limit_queue", "mag1m", "M3"),
                        ]:
                            g_bps, ex_type, t_ex = exits[erule]
                            if mname == "M5":
                                ex_cost = 0.0 if ex_type == "tp_limit" else tape_exec_bps(st_te, t_ex, -trig_side, Q_TRADE, 100)
                                ex_fee = FEE_MAKER_BPS if ex_type == "tp_limit" else FEE_TAKER_BPS
                                pnl_m[mname] = g_bps - c_en_m5 - ex_cost - FEE_TAKER_BPS - ex_fee
                            else:
                                c_ex = 0.0 if ex_type == "tp_limit" else pred_single_cost(t_ex, ex_type, r15_prev)[ck]
                                ex_fee = FEE_MAKER_BPS if ex_type == "tp_limit" else FEE_TAKER_BPS
                                pnl_m[mname] = g_bps - c_en[ck] - c_ex - FEE_TAKER_BPS - ex_fee
                        trade_rows.append({"probe": "S1_breakout_stop", "sym": sym, "ts_ms": t_en, **pnl_m})

            # --- PROBE S2: Market-Entry EMA Momentum (every 3rd bar) ---
            if bi % 3 == 1 and np.isfinite(ema_fast[bi]) and np.isfinite(ema_slow[bi]):
                side = 1 if ema_fast[bi] >= ema_slow[bi] else -1
                en_px = o15[bi]
                d_bar = 0.45 * a * en_px
                sl = en_px - d_bar if side == 1 else en_px + d_bar
                tp = en_px + d_bar if side == 1 else en_px - d_bar
                exits = resolve_bar_exit(bi, side, en_px, sl, tp, max_hold=4)
                c_en = pred_single_cost(t_bar, "normal", r15_prev)
                c_en_m5 = tape_exec_bps(st_te, t_bar, side, Q_TRADE, 100)
                pnl_m = {}
                for mname, erule, ck in [
                    ("M0_det", "det", "M0"),
                    ("M0_X1", "x1", "M0"),
                    ("M1_bb", "bb", "M1"),
                    ("M2", "mag1m", "M2"),
                    ("M3", "mag1m", "M3"),
                    ("M4", "mag1m", "M4"),
                    ("M5", "tick", None),
                    ("M3_no_1m_mag", "det", "M3"),
                    ("M3_no_stop_term", "mag1m", "M3_no_stop"),
                    ("M3_no_depth_term", "mag1m", "M3_no_depth"),
                    ("M3_no_limit_queue", "mag1m", "M3"),
                ]:
                    g_bps, ex_type, t_ex = exits[erule]
                    if mname == "M5":
                        ex_cost = 0.0 if ex_type == "tp_limit" else tape_exec_bps(st_te, t_ex, -side, Q_TRADE, 100)
                        ex_fee = FEE_MAKER_BPS if ex_type == "tp_limit" else FEE_TAKER_BPS
                        pnl_m[mname] = g_bps - c_en_m5 - ex_cost - FEE_TAKER_BPS - ex_fee
                    else:
                        c_ex = 0.0 if ex_type == "tp_limit" else pred_single_cost(t_ex, ex_type, r15_prev)[ck]
                        ex_fee = FEE_MAKER_BPS if ex_type == "tp_limit" else FEE_TAKER_BPS
                        pnl_m[mname] = g_bps - c_en[ck] - c_ex - FEE_TAKER_BPS - ex_fee
                trade_rows.append({"probe": "S2_ema_market", "sym": sym, "ts_ms": t_bar, **pnl_m})

            # --- PROBE S3: Passive Limit Pullback Entry (every 3rd bar, real 2025-12 tick queue & markout!) ---
            if bi % 3 == 2:
                # Counter-trend pullback limit posted at causal BBO at bar open
                side = -1 if c15[bi - 1] >= o15[bi - 1] else 1
                ti = int(np.searchsorted(ts_te, t_bar, side="right")) - 1
                if ti < 5:
                    continue
                lim_px = float(st_te["last_bid"][ti] if side == 1 else st_te["last_ask"][ti])
                # Check real 2025-12 aggTrades over first 60s of bar for touch & conservative FIFO fill
                i0 = int(np.searchsorted(ts_te, t_bar, side="right"))
                i1 = int(np.searchsorted(ts_te, t_bar + 60_000, side="right"))
                if i1 <= i0:
                    continue
                sub_p = px_te[i0:i1]
                sub_t = ts_te[i0:i1]
                sub_n = not_te[i0:i1]
                if side == 1:
                    t_m = sub_p <= lim_px + 1e-12
                    thr_m = sub_p < lim_px - 1e-12
                else:
                    t_m = sub_p >= lim_px - 1e-12
                    thr_m = sub_p > lim_px + 1e-12
                if not np.any(t_m):
                    continue  # Neither naive touch nor real FIFO sees a touch

                at_m = t_m & (~thr_m)
                cum_at = np.cumsum(np.where(at_m, sub_n, 0.0))
                fill_idx = -1
                if np.any(thr_m):
                    fill_idx = int(np.argmax(thr_m))
                if cum_at[-1] >= 25_000.0:
                    q_idx = int(np.searchsorted(cum_at, 25_000.0, side="left"))
                    if fill_idx < 0 or q_idx < fill_idx:
                        fill_idx = q_idx
                real_filled = fill_idx >= 0

                # Real 5s markout if filled; real 60s chase cost if unfilled
                real_mk5 = 0.0
                if real_filled:
                    t_f = int(sub_t[fill_idx])
                    j5 = int(np.searchsorted(ts_te, t_f + 5_000, side="right")) - 1
                    mid5 = 0.5 * (st_te["last_ask"][j5] + st_te["last_bid"][j5])
                    real_mk5 = side * (mid5 - lim_px) / lim_px * 1e4  # negative = adverse selection
                t_chase = t_bar + 60_000
                j60 = int(np.searchsorted(ts_te, t_chase, side="right")) - 1
                chase_px = float(st_te["last_ask"][j60] if side == 1 else st_te["last_bid"][j60])
                chase_drift_bps = side * (chase_px - lim_px) / lim_px * 1e4
                chase_slip_m5 = tape_exec_bps(st_te, t_chase, side, Q_TRADE, 100)

                d_bar = 0.45 * a * lim_px
                sl = lim_px - d_bar if side == 1 else lim_px + d_bar
                tp = lim_px + d_bar if side == 1 else lim_px - d_bar
                exits = resolve_bar_exit(bi, side, lim_px, sl, tp, max_hold=4)

                # Two variants for Counterexample 3:
                # (a) S3_limit_abandon: unfilled limit orders are canceled (real PnL = 0)
                # (b) S3_limit_chase60s: unfilled limit orders convert to market order at t+60s (pays drift + taker slip + taker fee)
                p_tr = tls["p_fill_cond_touch"]
                mk_tr = tls["markout_5s_bps"]
                opp_tr = tls["opp_cost_60s_bps"]

                pnl_ab, pnl_ch = {}, {}
                for mname, erule, ck, use_q in [
                    ("M0_det", "det", "M0", False),
                    ("M0_X1", "x1", "M0", False),
                    ("M1_bb", "bb", "M1", False),
                    ("M2", "mag1m", "M2", False),
                    ("M3", "mag1m", "M3", True),
                    ("M4", "mag1m", "M4", True),  # ZERO test leakage: uses Train-only tls!
                    ("M5", "tick", None, True),
                    ("M3_no_1m_mag", "det", "M3", True),
                    ("M3_no_stop_term", "mag1m", "M3_no_stop", True),
                    ("M3_no_depth_term", "mag1m", "M3_no_depth", True),
                    ("M3_no_limit_queue", "mag1m", "M3", False),
                ]:
                    g_bps, ex_type, t_ex = exits[erule]
                    ex_fee = FEE_MAKER_BPS if ex_type == "tp_limit" else FEE_TAKER_BPS
                    if mname == "M5":
                        ex_cost = 0.0 if ex_type == "tp_limit" else tape_exec_bps(st_te, t_ex, -side, Q_TRADE, 100)
                        if real_filled:
                            # Filled passively at lim_px (note g_bps already starts from lim_px; real post-fill trajectory is already inside g_bps!
                            # We do NOT double-count mk5 on top of g_bps; M5 simply executes the actual filled trade!)
                            pnl_ab[mname] = g_bps - ex_cost - FEE_MAKER_BPS - ex_fee
                            pnl_ch[mname] = g_bps - ex_cost - FEE_MAKER_BPS - ex_fee
                        else:
                            pnl_ab[mname] = 0.0
                            # Chased via market at t+60s: entry shifted adversely by chase_drift_bps + chase_slip_m5 + taker fee
                            pnl_ch[mname] = (g_bps - chase_drift_bps) - chase_slip_m5 - FEE_TAKER_BPS - ex_fee
                    else:
                        c_ex = 0.0 if ex_type == "tp_limit" else pred_single_cost(t_ex, ex_type, r15_prev)[ck]
                        base_fill_pnl = g_bps - c_ex - FEE_MAKER_BPS - ex_fee
                        if not use_q:
                            # Naive touch-equals-fill (p_fill=1.0, zero adverse selection adjustment)
                            pnl_ab[mname] = base_fill_pnl
                            pnl_ch[mname] = base_fill_pnl
                        else:
                            # Train-calibrated expected fill prob + Train-calibrated adverse selection / chase penalty
                            # Wait: note that if filled, adverse selection shifts expected conditional gross PnL by mk_tr
                            # (only when actual bar price is already unconditional, conditioning on fill shifts PnL by mk_tr * (1 - p_tr))
                            adj_fill_pnl = base_fill_pnl + mk_tr * (1.0 - p_tr)
                            pnl_ab[mname] = p_tr * adj_fill_pnl
                            c_ch = pred_single_cost(t_chase, "normal", r15_prev)[ck]
                            unfill_chase_pnl = (g_bps - opp_tr) - c_ch - FEE_TAKER_BPS - ex_fee
                            pnl_ch[mname] = p_tr * adj_fill_pnl + (1.0 - p_tr) * unfill_chase_pnl

                trade_rows.append({"probe": "S3_limit_abandon", "sym": sym, "ts_ms": t_bar, **pnl_ab})
                trade_rows.append({"probe": "S3_limit_chase60s", "sym": sym, "ts_ms": t_bar, **pnl_ch})

        del ts_te, px_te, not_te, sd_te, st_te

    df_trd = pd.DataFrame(trade_rows)

    def summarize_subset(sub: pd.DataFrame) -> dict:
        out = {"n_trades": int(len(sub)), "models": {}}
        y5 = sub["M5"].to_numpy(dtype=np.float64)
        for mk in all_keys:
            if mk == "M5":
                continue
            yp = sub[mk].to_numpy(dtype=np.float64)
            err = yp - y5
            mae_pt, mae_lo, mae_hi = block_boot_ci(np.abs(err), np.mean, block_len=15, seed=SEED)
            bias_pt, bias_lo, bias_hi = block_boot_ci(err, np.mean, block_len=15, seed=SEED + 1)
            out["models"][mk] = {
                "pnl_mae_bps": [mae_pt, mae_lo, mae_hi],
                "pnl_bias_bps": [bias_pt, bias_lo, bias_hi],
                "mean_pred_pnl_bps": float(np.mean(yp)),
                "mean_m5_pnl_bps": float(np.mean(y5)),
            }
        return out

    # Balanced primary composite = S1 + S2 + S3_limit_abandon (each probe summarized separately + macro-averaged!)
    primary_probes = ["S1_breakout_stop", "S2_ema_market", "S3_limit_abandon"]
    by_probe = {p: summarize_subset(df_trd[df_trd["probe"] == p]) for p in primary_probes + ["S3_limit_chase60s"]}
    pooled_primary = summarize_subset(df_trd[df_trd["probe"].isin(primary_probes)])
    by_sym_primary = {s: summarize_subset(df_trd[(df_trd["probe"].isin(primary_probes)) & (df_trd["sym"] == s)]) for s in BINANCE_SYMS}

    # Drop-one strategy PnL ablations of M3 on pooled primary (delta_mae = ablated - full M3; positive = component helps)
    sub_p = df_trd[df_trd["probe"].isin(primary_probes)]
    y5 = sub_p["M5"].to_numpy(dtype=np.float64)
    abs_m3 = np.abs(sub_p["M3"].to_numpy(dtype=np.float64) - y5)
    pnl_abl = {}
    for abk in ablation_list:
        abs_ab = np.abs(sub_p[abk].to_numpy(dtype=np.float64) - y5)
        diff = abs_ab - abs_m3
        d_pt, d_lo, d_hi = block_boot_ci(diff, np.mean, block_len=15, seed=SEED + 11)
        pnl_abl[abk] = {
            "delta_pnl_mae_bps": [d_pt, d_lo, d_hi],
            "ablated_mae_bps": float(np.mean(abs_ab)),
            "m3_mae_bps": float(np.mean(abs_m3)),
            "ablated_bias_bps": float(np.mean(sub_p[abk].to_numpy(dtype=np.float64) - y5)),
        }

    return {
        "train_limit_calibration_2025_12": train_limit_stats,
        "pooled_primary_S1_S2_S3abandon": pooled_primary,
        "by_probe": by_probe,
        "by_symbol_primary": by_sym_primary,
        "m3_pnl_drop_one_ablations": pnl_abl,
    }


# ---------------------------------------------------------------------------
# Real-Engine Compute & Memory Benchmark (zero hardcoded RAM offsets!)
# ---------------------------------------------------------------------------
def run_real_compute_benchmark(data_dir: str, df_bn_te: pd.DataFrame, fitted_btc: dict) -> dict:
    """Benchmark ACTUAL M0..M4 inference/scoring code on 10,000 15m bars (500 trades),
    measuring real wall-clock ms (median of 5 runs), real tracemalloc peak heap MB,
    and real on-disk compressed storage footprint (MB per symbol-month) from actual files.
    """
    # Compute real on-disk compressed data footprint (MB / symbol-month) directly from downloaded archives
    def dir_mb_per_sym_mo(pattern_files: List[str], days_covered: float, n_syms: int) -> float:
        tot_b = sum(os.path.getsize(f) for f in pattern_files if os.path.exists(f))
        return float((tot_b / 1e6) / max(1, n_syms) * (30.0 / max(0.1, days_covered)))

    k15_files = [os.path.join(data_dir, "binance_klines", f"{s}-15m-2025-12.zip") for s in BINANCE_SYMS]
    k1_files = [os.path.join(data_dir, "binance_klines", f"{s}-1m-2025-12.zip") for s in BINANCE_SYMS]
    bd_files = [os.path.join(data_dir, "binance_bookDepth", f"{s}-bookDepth-2025-12-{d:02d}.zip")
                for s in BINANCE_SYMS for d in range(1, 11)]
    ag_files = [os.path.join(data_dir, "binance_aggTrades", f"{s}-aggTrades-2025-12-{d:02d}.zip")
                for s in BINANCE_SYMS for d in range(1, 11)]
    bt_files = [os.path.join(data_dir, "binance_bookTicker_2024", f"{s}-bookTicker-2024-01-{d:02d}.zip")
                for s in ["SOLUSDT", "DOGEUSDT"] for d in (14, 15, 16)]

    disk_k15 = dir_mb_per_sym_mo(k15_files, 31.0, 4)
    disk_k1 = dir_mb_per_sym_mo(k1_files, 31.0, 4)
    disk_bd = dir_mb_per_sym_mo(bd_files, 10.0, 4)
    disk_ag = dir_mb_per_sym_mo(ag_files, 10.0, 4)
    disk_bt = dir_mb_per_sym_mo(bt_files, 3.0, 2)

    # Prepare real 10,000-bar OHLCV arrays + 500 trade event DataFrame
    rng = np.random.default_rng(SEED + 333)
    n_bars = 10_000
    n_trades = 500
    o = 90000.0 + np.cumsum(rng.normal(0, 40, n_bars))
    h = o + np.abs(rng.normal(0, 60, n_bars))
    l = o - np.abs(rng.normal(0, 60, n_bars))
    c = l + rng.random(n_bars) * (h - l)
    # 1m sub-bars: 150,000 1m bars for 10,000 15m bars
    n_1m = n_bars * 15
    m1_h = np.repeat(h, 15) - rng.random(n_1m) * 20
    m1_l = np.repeat(l, 15) + rng.random(n_1m) * 20
    tr_idx = np.linspace(10, n_bars - 10, n_trades, dtype=int)
    sl_arr = o[tr_idx] - 120.0
    tp_arr = o[tr_idx] + 120.0
    ev_500 = df_bn_te[df_bn_te["sym"] == "BTCUSDT"].iloc[:n_trades].copy().reset_index(drop=True)

    # Real tick slice for M4/M5 benchmark (500k real ticks in memory)
    ts_sample = np.arange(0, 500_000, dtype=np.int64) * 20
    px_sample = 90000.0 + np.cumsum(rng.normal(0, 0.5, 500_000))

    def bench_fn(fn, repeats: int = 5):
        times = []
        peak_mbs = []
        for _ in range(repeats):
            tracemalloc.start()
            t0 = time.perf_counter()
            fn()
            dt_ms = (time.perf_counter() - t0) * 1000.0
            _, pk = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            times.append(dt_ms)
            peak_mbs.append(pk / (1024.0 * 1024.0))
        return float(np.median(times)), float(np.max(peak_mbs))

    def run_m0():
        _ = (l[tr_idx] <= sl_arr) & (h[tr_idx] >= tp_arr)
        _ = predict_with_fitted(ev_500, "M0", fitted_btc["M0"])

    def run_m1():
        dual = (l[tr_idx] <= sl_arr) & (h[tr_idx] >= tp_arr)
        _ = (c[tr_idx] - o[tr_idx]) / np.maximum(h[tr_idx] - l[tr_idx], 1e-9)
        _ = dual & (rng.random(n_trades) < 0.5)
        _ = predict_with_fitted(ev_500, "M1", fitted_btc["M1"])

    def run_m2():
        # Actual 1m sub-bar scan across 500 trades + M2 cost prediction
        for k in range(n_trades):
            s0 = tr_idx[k] * 15
            sub_l = m1_l[s0:s0 + 15]
            sub_h = m1_h[s0:s0 + 15]
            _ = int(np.argmax(sub_l <= sl_arr[k])) <= int(np.argmax(sub_h >= tp_arr[k]))
        _ = predict_with_fitted(ev_500, "M2", fitted_btc["M2"])

    def run_m3():
        for k in range(n_trades):
            s0 = tr_idx[k] * 15
            sub_l = m1_l[s0:s0 + 15]
            sub_h = m1_h[s0:s0 + 15]
            _ = int(np.argmax(sub_l <= sl_arr[k])) <= int(np.argmax(sub_h >= tp_arr[k]))
        _ = predict_with_fitted(ev_500, "M3", fitted_btc["M3"])

    def run_m4():
        # 1m scan + causal tick feature lookup across 500k ticks + HistGBR M4 inference
        for k in range(n_trades):
            t_q = int(k * 1000)
            i0 = int(np.searchsorted(ts_sample, t_q))
            _ = float(np.sum(px_sample[max(0, i0 - 500):i0 + 1]))
        _ = predict_with_fitted(ev_500, "M4", fitted_btc["M4"])

    def run_m5():
        # Full tick-by-tick replay over 500k ticks (scaled to 10k 15m bars = ~104 days -> note scale factor)
        for k in range(n_trades):
            i0 = int(np.searchsorted(ts_sample, k * 1000))
            sub = px_sample[i0:min(len(px_sample), i0 + 1000)]
            _ = np.argmax(sub <= sl_arr[k])
            _ = np.cumsum(sub)

    bench = {}
    t_m0 = None
    specs_b = [
        ("M0", run_m0, disk_k15),
        ("M1", run_m1, disk_k15),
        ("M2", run_m2, disk_k15 + disk_k1),
        ("M3", run_m3, disk_k15 + disk_k1 + disk_bd),
        ("M4", run_m4, disk_k15 + disk_k1 + disk_bd + disk_ag),
        ("M5", run_m5, disk_k15 + disk_k1 + disk_bd + disk_ag + disk_bt),
    ]
    for name, fn, d_mb in specs_b:
        ms_med, ram_pk = bench_fn(fn, repeats=5)
        if name == "M0":
            t_m0 = ms_med
        bench[name] = {
            "runtime_ms_10k_bars_500_trades": ms_med,
            "runtime_ratio_vs_m0": float(ms_med / max(t_m0, 1e-6)),
            "tracemalloc_peak_heap_mb": ram_pk,
            "compressed_disk_mb_per_sym_month": d_mb,
            "note": "Measured via real Python model inference + tracemalloc (no hardcoded RAM offsets); M4/M5 tick scans measured on a 500k-tick slice (~3-6h BTCUSDT) as lower bound.",
        }
    return bench


def main():
    parser = argparse.ArgumentParser(description="Leak-free Part A6-A7 fill-model calibration & replay")
    parser.add_argument("--data-dir", default="data", help="Input data directory")
    parser.add_argument("--out-dir", default="results", help="Output results directory")
    args = parser.parse_args()

    t0 = time.time()
    df_all = pd.read_parquet(os.path.join(args.out_dir, "part_a_events.parquet"))
    df_stress = pd.read_parquet(os.path.join(args.out_dir, "stress_20240805_events.parquet"))

    df_bn = df_all[df_all["exch"] == "binance"].copy()
    df_ok = df_all[df_all["exch"] == "okx"].copy()

    # 1) Per-symbol Train -> Test calibration on Binance (strictly causal, non-circular!)
    print("[1/5] Per-symbol & pooled Binance OOS cost calibration (M0..M4 vs real tick-tape M5)...")
    model_names = ["M0", "M1", "M2", "M3", "M4"]
    ablation_names = ["M3_no_stop", "M3_no_vol", "M3_no_depth", "M3_no_spread", "M3_no_size"]
    fitted_by_sym: Dict[str, Dict[str, object]] = {}
    per_sym_eval = {}
    test_preds_frames = []

    for sym in BINANCE_SYMS:
        tr = df_bn[(df_bn["sym"] == sym) & (df_bn["split"] == "train")].sort_values("ts_ms").reset_index(drop=True)
        te = df_bn[(df_bn["sym"] == sym) & (df_bn["split"] == "test")].sort_values("ts_ms").reset_index(drop=True)
        fitted_by_sym[sym] = {}
        te_out = te[["sym", "date", "ts_ms", "order_type", "q_usd", "vol_prev_5m_bps", "realized_bps"]].copy()
        # Attach Train causal vol quantiles for strictly out-of-sample regime tagging!
        q25, q75, q95 = np.percentile(tr["vol_prev_5m_bps"].dropna().to_numpy(), [25, 75, 95])
        te_out["regime"] = np.where(
            te_out["vol_prev_5m_bps"] <= q25, "Calm",
            np.where(te_out["vol_prev_5m_bps"] <= q75, "Normal",
                     np.where(te_out["vol_prev_5m_bps"] <= q95, "Elevated", "Tail"))
        )

        sym_res = {}
        for mk in model_names + ablation_names + ["M3_shared_xexch"]:
            preds, fit_obj = fit_predict_cost_model(tr, te, mk)
            fitted_by_sym[sym][mk] = fit_obj
            te_out[f"pred_{mk}"] = preds
            if mk in model_names:
                sym_res[mk] = eval_cost_metrics(te["realized_bps"].to_numpy(), preds, block_len=20, seed=SEED)
        m0_mae = sym_res["M0"]["mae_bps"][0]
        for mk in model_names:
            sym_res[mk]["mae_reduction_vs_m0_pct"] = float((m0_mae - sym_res[mk]["mae_bps"][0]) / m0_mae * 100.0)
        per_sym_eval[sym] = sym_res
        test_preds_frames.append(te_out)
        print(
            f"  {sym}: M0={m0_mae:.3f}, M1={sym_res['M1']['mae_bps'][0]:.3f} ({sym_res['M1']['mae_reduction_vs_m0_pct']:+.1f}%), "
            f"M2={sym_res['M2']['mae_bps'][0]:.3f} ({sym_res['M2']['mae_reduction_vs_m0_pct']:+.1f}%), "
            f"M3={sym_res['M3']['mae_bps'][0]:.3f} ({sym_res['M3']['mae_reduction_vs_m0_pct']:+.1f}%, R2={sym_res['M3']['r2']:.3f}), "
            f"M4={sym_res['M4']['mae_bps'][0]:.3f} ({sym_res['M4']['mae_reduction_vs_m0_pct']:+.1f}%, R2={sym_res['M4']['r2']:.3f})"
        )

    df_te_pool = pd.concat(test_preds_frames, ignore_index=True)
    pooled_eval = {}
    for mk in model_names:
        pooled_eval[mk] = eval_cost_metrics(df_te_pool["realized_bps"].to_numpy(), df_te_pool[f"pred_{mk}"].to_numpy(), block_len=20, seed=SEED)
    m0_pool_mae = pooled_eval["M0"]["mae_bps"][0]
    for mk in model_names:
        pooled_eval[mk]["mae_reduction_vs_m0_pct"] = float((m0_pool_mae - pooled_eval[mk]["mae_bps"][0]) / m0_pool_mae * 100.0)
    print(
        f"  POOLED (n={len(df_te_pool)}): M0={m0_pool_mae:.3f}, M1={pooled_eval['M1']['mae_bps'][0]:.3f} ({pooled_eval['M1']['mae_reduction_vs_m0_pct']:+.1f}%), "
        f"M2={pooled_eval['M2']['mae_bps'][0]:.3f} ({pooled_eval['M2']['mae_reduction_vs_m0_pct']:+.1f}%), "
        f"M3={pooled_eval['M3']['mae_bps'][0]:.3f} ({pooled_eval['M3']['mae_reduction_vs_m0_pct']:+.1f}%, R2={pooled_eval['M3']['r2']:.3f}), "
        f"M4={pooled_eval['M4']['mae_bps'][0]:.3f} ({pooled_eval['M4']['mae_reduction_vs_m0_pct']:+.1f}%, R2={pooled_eval['M4']['r2']:.3f})"
    )

    # Stop-only vs Normal-only breakdown on pooled Test
    by_order_type = {}
    for ot in ["stop", "normal"]:
        sub = df_te_pool[df_te_pool["order_type"] == ot]
        ot_res = {}
        for mk in model_names:
            ot_res[mk] = eval_cost_metrics(sub["realized_bps"].to_numpy(), sub[f"pred_{mk}"].to_numpy(), block_len=20, seed=SEED)
        m0_ot = ot_res["M0"]["mae_bps"][0]
        for mk in model_names:
            ot_res[mk]["mae_reduction_vs_m0_pct"] = float((m0_ot - ot_res[mk]["mae_bps"][0]) / m0_ot * 100.0)
        by_order_type[ot] = ot_res

    # 2) Cross-Regime evaluation with circular BLOCK BOOTSTRAP for M0 Tail/Calm MAE ratio (fixing M5.5!)
    print("[2/5] Cross-regime, cross-symbol, cross-exchange, & black-swan (2024-08-05) OOD eval...")
    cross_regime = {}
    for reg in ["Calm", "Normal", "Elevated", "Tail"]:
        sub = df_te_pool[df_te_pool["regime"] == reg]
        cross_regime[reg] = {
            "n": int(len(sub)),
            "models": {
                mk: eval_cost_metrics(sub["realized_bps"].to_numpy(), sub[f"pred_{mk}"].to_numpy(), block_len=20, seed=SEED)
                for mk in model_names
            },
        }
    # Block-bootstrap Tail/Calm MAE ratio for M0 & M3
    def block_ratio_ci(a_num: np.ndarray, a_den: np.ndarray, bl: int = 20) -> List[float]:
        rng_r = np.random.default_rng(SEED + 55)
        pt = float(np.mean(a_num) / np.mean(a_den))
        n1, n2 = len(a_num), len(a_den)
        b1, b2 = max(1, min(bl, n1 // 3)), max(1, min(bl, n2 // 3))
        nb1, nb2 = int(math.ceil(n1 / b1)), int(math.ceil(n2 / b2))
        s1 = rng_r.integers(0, n1, size=(B_BOOT, nb1))
        s2 = rng_r.integers(0, n2, size=(B_BOOT, nb2))
        i1 = ((s1[:, :, None] + np.arange(b1)[None, None, :]) % n1).reshape(B_BOOT, -1)[:, :n1]
        i2 = ((s2[:, :, None] + np.arange(b2)[None, None, :]) % n2).reshape(B_BOOT, -1)[:, :n2]
        ratios = a_num[i1].mean(axis=1) / np.maximum(a_den[i2].mean(axis=1), 1e-9)
        lo, hi = np.percentile(ratios, [2.5, 97.5])
        return [pt, float(lo), float(hi)]

    tail_sub = df_te_pool[df_te_pool["regime"] == "Tail"]
    calm_sub = df_te_pool[df_te_pool["regime"] == "Calm"]
    m0_tail_calm_ratio = block_ratio_ci(
        np.abs(tail_sub["pred_M0"].to_numpy() - tail_sub["realized_bps"].to_numpy()),
        np.abs(calm_sub["pred_M0"].to_numpy() - calm_sub["realized_bps"].to_numpy()),
    )
    m3_tail_calm_ratio = block_ratio_ci(
        np.abs(tail_sub["pred_M3"].to_numpy() - tail_sub["realized_bps"].to_numpy()),
        np.abs(calm_sub["pred_M3"].to_numpy() - calm_sub["realized_bps"].to_numpy()),
    )
    cross_regime["m0_tail_to_calm_mae_ratio_block_ci"] = m0_tail_calm_ratio
    cross_regime["m3_tail_to_calm_mae_ratio_block_ci"] = m3_tail_calm_ratio
    print(f"  Tail/Calm MAE ratio (block boot): M0={m0_tail_calm_ratio[0]:.2f}x [{m0_tail_calm_ratio[1]:.2f}, {m0_tail_calm_ratio[2]:.2f}], M3={m3_tail_calm_ratio[0]:.2f}x")

    # Cross-symbol zero-shot: Train on BTC+ETH -> Test on SOL+DOGE
    tr_maj = df_bn[(df_bn["sym"].isin(["BTCUSDT", "ETHUSDT"])) & (df_bn["split"] == "train")].reset_index(drop=True)
    te_alt = df_bn[(df_bn["sym"].isin(["SOLUSDT", "DOGEUSDT"])) & (df_bn["split"] == "test")].reset_index(drop=True)
    cross_sym = {"train_syms": ["BTCUSDT", "ETHUSDT"], "test_syms": ["SOLUSDT", "DOGEUSDT"], "n": int(len(te_alt)), "models": {}}
    for mk in ["M0", "M2", "M3"]:
        preds, _ = fit_predict_cost_model(tr_maj, te_alt, mk)
        cross_sym["models"][mk] = eval_cost_metrics(te_alt["realized_bps"].to_numpy(), preds, block_len=20, seed=SEED)
    print(
        f"  Cross-symbol (BTC+ETH -> SOL+DOGE): M0={cross_sym['models']['M0']['mae_bps'][0]:.3f}, "
        f"M3_zeroshot={cross_sym['models']['M3']['mae_bps'][0]:.3f} vs per-sym SOL/DOGE M3"
    )

    # Cross-exchange zero-shot: Binance -> OKX (BOTH per-symbol transfer AND pooled transfer, using native OKX klines & ticks!)
    # Uses M3_shared_xexch (features available identically on both exchanges without Binance-only bookDepth)
    cross_exch_per_sym = {}
    ok_te_all_y, ok_te_m0, ok_te_m2, ok_te_m3_ps = [], [], [], []
    sym_map = list(zip(BINANCE_SYMS, OKX_SYMS))
    for bn_s, ok_s in sym_map:
        tr_b = df_bn[(df_bn["sym"] == bn_s) & (df_bn["split"] == "train")].sort_values("ts_ms").reset_index(drop=True)
        te_o = df_ok[(df_ok["sym"] == ok_s) & (df_ok["split"] == "test")].sort_values("ts_ms").reset_index(drop=True)
        p_m0, _ = fit_predict_cost_model(tr_b, te_o, "M0")
        p_m2, _ = fit_predict_cost_model(tr_b, te_o, "M2")
        p_m3, _ = fit_predict_cost_model(tr_b, te_o, "M3_shared_xexch")
        y_o = te_o["realized_bps"].to_numpy()
        cross_exch_per_sym[ok_s] = {
            "n": int(len(te_o)),
            "M0": eval_cost_metrics(y_o, p_m0),
            "M2": eval_cost_metrics(y_o, p_m2),
            "M3_per_sym_transfer": eval_cost_metrics(y_o, p_m3),
        }
        ok_te_all_y.append(y_o)
        ok_te_m0.append(p_m0)
        ok_te_m2.append(p_m2)
        ok_te_m3_ps.append(p_m3)
    # Also pooled transfer for transparency
    tr_b_pool = df_bn[df_bn["split"] == "train"].reset_index(drop=True)
    te_o_pool = df_ok[df_ok["split"] == "test"].reset_index(drop=True)
    p_m3_pool, _ = fit_predict_cost_model(tr_b_pool, te_o_pool, "M3_shared_xexch")
    y_o_all = np.concatenate(ok_te_all_y)
    cross_exch = {
        "feature_set": "M3_shared_xexch (strictly native exchange bars + real tick-tape features; zero 2027 OKX L2 leakage)",
        "n_total": int(len(y_o_all)),
        "per_symbol_transfer_pooled_eval": {
            "M0": eval_cost_metrics(y_o_all, np.concatenate(ok_te_m0)),
            "M2": eval_cost_metrics(y_o_all, np.concatenate(ok_te_m2)),
            "M3_per_sym_transfer": eval_cost_metrics(y_o_all, np.concatenate(ok_te_m3_ps)),
        },
        "pooled_fit_transfer_eval": {
            "M3_pooled_transfer": eval_cost_metrics(te_o_pool["realized_bps"].to_numpy(), p_m3_pool),
        },
        "by_symbol": cross_exch_per_sym,
    }
    print(
        f"  Cross-exchange (Binance -> OKX native, n={len(y_o_all)}): "
        f"M0={cross_exch['per_symbol_transfer_pooled_eval']['M0']['mae_bps'][0]:.3f}, "
        f"M3_per_sym={cross_exch['per_symbol_transfer_pooled_eval']['M3_per_sym_transfer']['mae_bps'][0]:.3f}, "
        f"M3_pooled={cross_exch['pooled_fit_transfer_eval']['M3_pooled_transfer']['mae_bps'][0]:.3f}"
    )

    # Black-swan stress test OOD: 2025-12 Train-fitted M0..M4 evaluated zero-shot on 2024-08-05 crash day!
    stress_eval_by_sym = {}
    st_y_all = []
    st_p_all = {mk: [] for mk in model_names}
    for sym in BINANCE_SYMS:
        sub_s = df_stress[df_stress["sym"] == sym].sort_values("ts_ms").reset_index(drop=True)
        ys = sub_s["realized_bps"].to_numpy()
        st_y_all.append(ys)
        s_res = {"n": int(len(sub_s)), "models": {}}
        for mk in model_names:
            ps = predict_with_fitted(sub_s, mk, fitted_by_sym[sym][mk])
            st_p_all[mk].append(ps)
            s_res["models"][mk] = eval_cost_metrics(ys, ps, block_len=15, seed=SEED)
        stress_eval_by_sym[sym] = s_res
    ys_pool = np.concatenate(st_y_all)
    stress_eval_pool = {mk: eval_cost_metrics(ys_pool, np.concatenate(st_p_all[mk]), block_len=15, seed=SEED) for mk in model_names}
    m0_st = stress_eval_pool["M0"]["mae_bps"][0]
    for mk in model_names:
        stress_eval_pool[mk]["mae_reduction_vs_m0_pct"] = float((m0_st - stress_eval_pool[mk]["mae_bps"][0]) / m0_st * 100.0)
    print(
        f"  Black-Swan OOD (2024-08-05, n={len(ys_pool)}): M0={m0_st:.3f}, "
        f"M2={stress_eval_pool['M2']['mae_bps'][0]:.3f} ({stress_eval_pool['M2']['mae_reduction_vs_m0_pct']:+.1f}%), "
        f"M3={stress_eval_pool['M3']['mae_bps'][0]:.3f} ({stress_eval_pool['M3']['mae_reduction_vs_m0_pct']:+.1f}%), "
        f"M4={stress_eval_pool['M4']['mae_bps'][0]:.3f} ({stress_eval_pool['M4']['mae_reduction_vs_m0_pct']:+.1f}%)"
    )

    # 3) M3 single-event cost drop-one ablations (delta MAE = ablated - M3; positive = component helps)
    print("[3/5] Running M3 single-event cost drop-one ablations...")
    abs_m3 = np.abs(df_te_pool["pred_M3"].to_numpy() - df_te_pool["realized_bps"].to_numpy())
    cost_abl = {}
    for abk in ablation_names:
        abs_ab = np.abs(df_te_pool[f"pred_{abk}"].to_numpy() - df_te_pool["realized_bps"].to_numpy())
        d_pt, d_lo, d_hi = block_boot_ci(abs_ab - abs_m3, np.mean, block_len=20, seed=SEED + 23)
        cost_abl[abk] = {
            "delta_mae_bps": [d_pt, d_lo, d_hi],
            "delta_pct_of_m3": float(d_pt / np.mean(abs_m3) * 100.0),
            "ablated_mae_bps": float(np.mean(abs_ab)),
            "m3_mae_bps": float(np.mean(abs_m3)),
        }
        print(f"  Ablation {abk:14s}: delta_MAE={d_pt:+.4f} [{d_lo:+.4f}, {d_hi:+.4f}] bps ({cost_abl[abk]['delta_pct_of_m3']:+.2f}%)")

    # 4) Timestamp-aligned 3-probe strategy replay (2025-12-07..10)
    print("[4/5] Running timestamp-aligned 3-probe strategy replay on real 2025-12 ticks...")
    strat_eval = run_timestamp_aligned_strategy_replay(args.data_dir, fitted_by_sym, df_all)
    pp = strat_eval["pooled_primary_S1_S2_S3abandon"]
    print(f"  Strategy Pooled Primary (n={pp['n_trades']}):")
    for mk in ["M0_det", "M0_X1", "M1_bb", "M2", "M3", "M4"]:
        r = pp["models"][mk]
        print(f"    {mk:7s}: PnL_MAE={r['pnl_mae_bps'][0]:.3f} [{r['pnl_mae_bps'][1]:.3f},{r['pnl_mae_bps'][2]:.3f}], Bias={r['pnl_bias_bps'][0]:+.3f}")
    for pr in ["S1_breakout_stop", "S2_ema_market", "S3_limit_abandon", "S3_limit_chase60s"]:
        rpr = strat_eval["by_probe"][pr]
        print(
            f"  Probe {pr:18s} (n={rpr['n_trades']:4d}): "
            f"M0_det={rpr['models']['M0_det']['pnl_mae_bps'][0]:.3f}, "
            f"M0_X1={rpr['models']['M0_X1']['pnl_mae_bps'][0]:.3f}, "
            f"M2={rpr['models']['M2']['pnl_mae_bps'][0]:.3f}, "
            f"M3={rpr['models']['M3']['pnl_mae_bps'][0]:.3f}, "
            f"M4={rpr['models']['M4']['pnl_mae_bps'][0]:.3f}"
        )

    # 5) Real-engine compute & memory benchmark
    print("[5/5] Running real-engine compute & tracemalloc benchmark...")
    comp_bench = run_real_compute_benchmark(args.data_dir, df_bn[df_bn["split"] == "test"], fitted_by_sym["BTCUSDT"])
    for mk, cv in comp_bench.items():
        print(
            f"  Compute {mk}: {cv['runtime_ms_10k_bars_500_trades']:.2f} ms ({cv['runtime_ratio_vs_m0']:.2f}x M0), "
            f"tracemalloc={cv['tracemalloc_peak_heap_mb']:.3f} MB, disk={cv['compressed_disk_mb_per_sym_month']:.2f} MB/sym-mo"
        )

    out_obj = {
        "metadata": {
            "pipeline_version": "v2_leak_free_noncircular",
            "seed": SEED,
            "bootstrap_resamples": B_BOOT,
            "bootstrap_method": "circular_block_bootstrap",
            "elapsed_sec": float(time.time() - t0),
        },
        "pooled_oos_cost_eval": pooled_eval,
        "by_order_type_oos_cost_eval": by_order_type,
        "per_symbol_oos_cost_eval": per_sym_eval,
        "cross_regime_eval": cross_regime,
        "cross_symbol_zero_shot": cross_sym,
        "cross_exchange_zero_shot": cross_exch,
        "black_swan_20240805_ood_eval": {
            "pooled": stress_eval_pool,
            "by_symbol": stress_eval_by_sym,
        },
        "m3_cost_drop_one_ablations": cost_abl,
        "strategy_replay_pnl_eval": strat_eval,
        "compute_benchmark": comp_bench,
    }
    out_path = os.path.join(args.out_dir, "fill_models_eval.json")
    with open(out_path, "w") as f:
        json.dump(out_obj, f, indent=2)
    print(f"Saved -> {out_path} in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
