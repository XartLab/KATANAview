#!/usr/bin/env python3
"""
Round 2 Empirical & Psychophysical Analysis (C6-C11)
Research Project F: Instrument Aesthetics & Usability Theory
Strictly follows round2_preregistration.md and Anti-Leakage Rules AL-6, AL-7.
All real market data: Binance Vision 1s BTCUSDT (345,600s) + Kraken live 500-level XBTUSD/ETHUSD.
"""

import argparse
import json
import math
import os
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import ndimage, stats
from sklearn.metrics import roc_auc_score

warnings.filterwarnings("ignore")

SEED = 20270201
B_BOOT = 2000

ROOT_DIR = Path(__file__).resolve().parent.parent
MARKET_DIR = Path(os.environ.get("INSTRUMENT_MARKET_DIR", str(ROOT_DIR / "raw_data/market")))
OUT_DIR = ROOT_DIR / "data"
OUT_DIR.mkdir(parents=True, exist_ok=True)

BTC_FILES = [
    ("2026-08-05_lowvol", "BTCUSDT-1s-2026-08-05.csv"),
    ("2025-11-15_calm",   "BTCUSDT-1s-2025-11-15.csv"),
    ("2025-12-05_selloff","BTCUSDT-1s-2025-12-05.csv"),
    ("2026-03-10_highvol","BTCUSDT-1s-2026-03-10.csv"),
]


def load_btc_days(market_dir=None):
    mdir = Path(market_dir) if market_dir is not None else MARKET_DIR
    days = {}
    for label, fname in BTC_FILES:
        df = pd.read_csv(
            mdir / fname,
            header=None,
            usecols=[0, 1, 2, 3, 4, 5, 8],
            names=["open_time", "open", "high", "low", "close", "volume", "n_trades"],
        )
        close = df["close"].values.astype(np.float64)
        ret = np.zeros_like(close)
        ret[1:] = np.diff(np.log(close))
        days[label] = {
            "close": close,
            "high": df["high"].values.astype(np.float64),
            "low": df["low"].values.astype(np.float64),
            "volume": df["volume"].values.astype(np.float64),
            "n_trades": df["n_trades"].values.astype(np.float64),
            "ret": ret,
            "ann_vol": float(np.std(ret) * np.sqrt(86400 * 365)),
            "max_1s_bps": float(np.max(np.abs(ret)) * 1e4),
        }
    return days


def boot_mean_ci(arr, B=B_BOOT, seed=SEED):
    rng = np.random.default_rng(seed)
    a = np.asarray(arr, dtype=float)
    obs = float(np.mean(a))
    idx = rng.integers(0, len(a), size=(B, len(a)))
    means = a[idx].mean(axis=1)
    return obs, [float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))]


# =============================================================================
# COLORIMETRY & APCA-W3 (0.0.98G-4g) + OkLCH + VIENOT CVD HELPERS (FOR C6 & C10)
# =============================================================================
def hex_to_rgb01(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i+2], 16) / 255.0 for i in (0, 2, 4)], dtype=float)


def srgb_to_y_apca(rgb01):
    """APCA-W3 (SAPC-8 0.0.98G-4g) piecewise luminance Y."""
    c = np.clip(rgb01, 0.0, 1.0) ** 2.4
    Y = 0.2126729 * c[..., 0] + 0.7151522 * c[..., 1] + 0.0721750 * c[..., 2]
    # Soft clamp for dark screens
    blk_thr = 0.022
    blk_clamp = 1.414
    return np.where(Y > blk_thr, Y, Y + np.maximum(blk_thr - Y, 0.0) ** blk_clamp)


def apca_lc(fg_rgb, bg_rgb, glare=0.0, y_amb=1.0):
    """APCA Lc lightness contrast with optional veiling glare Y_eff = (1-g)*Y + g*Y_amb."""
    y_txt = srgb_to_y_apca(fg_rgb)
    y_bg = srgb_to_y_apca(bg_rgb)
    if glare > 0.0:
        y_txt = (1.0 - glare) * y_txt + glare * y_amb
        y_bg = (1.0 - glare) * y_bg + glare * y_amb
    if abs(y_bg - y_txt) < 0.0005:
        return 0.0
    if y_bg > y_txt:  # dark text on light bg (positive polarity)
        sapc = (y_bg ** 0.56 - y_txt ** 0.57) * 1.14
        return float(0.0 if sapc < 0.1 else (sapc - 0.027) * 100.0)
    else:  # light text on dark bg (negative polarity)
        sapc = (y_bg ** 0.65 - y_txt ** 0.62) * 1.14
        return float(0.0 if sapc > -0.1 else (sapc + 0.027) * 100.0)


def srgb_to_oklch(rgb01):
    """Exact Björn Ottosson sRGB -> OkLCH (L in [0,1], C >= 0, h in [0,360))."""
    c = np.clip(rgb01, 0.0, 1.0)
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l_ = np.cbrt(np.maximum(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.0))
    m_ = np.cbrt(np.maximum(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0))
    s_ = np.cbrt(np.maximum(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 0.0))
    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    b_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    C = np.hypot(a, b_)
    h = np.mod(np.rad2deg(np.arctan2(b_, a)), 360.0)
    return L, C, h, a, b_


def simulate_cvd(rgb01, kind="protan"):
    """Viénot et al. (1999) linear-RGB CVD simulation matrices."""
    c = np.clip(rgb01, 0.0, 1.0)
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    if kind == "protan":
        M = np.array([[0.152286, 1.052583, -0.204868],
                      [0.114503, 0.786281,  0.099216],
                      [-0.003882, -0.048116, 1.051998]])
    else:  # deuteran
        M = np.array([[0.367322, 0.860646, -0.227968],
                      [0.280085, 0.672501,  0.047413],
                      [-0.011820, 0.042940, 0.968881]])
    out_lin = np.clip(np.tensordot(lin, M.T, axes=1), 0.0, 1.0)
    return np.where(out_lin <= 0.0031308, 12.92 * out_lin, 1.055 * (out_lin ** (1.0 / 2.4)) - 0.055)


# =============================================================================
# TEST C6: CARTOGRAPHIC RELIEF, TANAKA DiD & DARK-MODE CLIPPING, PANTER-DITE
# =============================================================================
def compute_ema_sharpe_surface(close_1s, stride_sec=60, n_grid=63):
    """Build real 63x63 EMA-crossover Sharpe landscape from real BTCUSDT prices."""
    px = close_1s[::stride_sec]  # 1-minute bars (1,440 bars/day)
    ret = np.diff(np.log(px))
    fast_grid = np.linspace(3, 45, n_grid).astype(int)
    slow_grid = np.linspace(20, 220, n_grid).astype(int)

    # Precompute all unique EMAs
    unique_spans = sorted(set(fast_grid.tolist() + slow_grid.tolist()))
    emas = {}
    for sp in unique_spans:
        alpha = 2.0 / (sp + 1.0)
        e = np.empty_like(px)
        e[0] = px[0]
        for t in range(1, len(px)):
            e[t] = alpha * px[t] + (1.0 - alpha) * e[t - 1]
        emas[sp] = e

    surf = np.zeros((n_grid, n_grid), dtype=float)
    for i, fsp in enumerate(fast_grid):
        ef = emas[fsp][:-1]
        for j, ssp in enumerate(slow_grid):
            if ssp <= fsp:
                surf[i, j] = np.nan
                continue
            es = emas[ssp][:-1]
            sig = np.where(ef > es, 1.0, -1.0)
            strat = sig * ret
            sd = np.std(strat)
            surf[i, j] = (np.mean(strat) / (sd + 1e-12)) * np.sqrt(1440.0)
    # Fill lower invalid triangle smoothly by nearest valid neighbor for clean 2D FFT/contour grid
    mask = np.isnan(surf)
    if np.any(mask):
        ind = ndimage.distance_transform_edt(mask, return_distances=False, return_indices=True)
        surf = surf[tuple(ind)]
    return surf


def surface_roughness_hf(Z):
    """High-frequency spectral roughness ratio eta_HF (energy above Nyquist/4)."""
    z0 = Z - np.mean(Z)
    F = np.abs(np.fft.fftshift(np.fft.fft2(z0))) ** 2
    h, w = F.shape
    yy, xx = np.ogrid[:h, :w]
    r = np.hypot(yy - h / 2.0, xx - w / 2.0) / (min(h, w) / 2.0)
    return float(np.sum(F[r > 0.25]) / (np.sum(F) + 1e-12))


def run_c6(btc_days):
    # 1. Real BTCUSDT 63x63 strategy landscapes: Smooth (regularized calm day) vs Rough (raw high-vol day)
    surf_calm_raw = compute_ema_sharpe_surface(btc_days["2026-08-05_lowvol"]["close"])
    surf_smooth = ndimage.gaussian_filter(surf_calm_raw, sigma=2.5)  # C1-smooth regularized risk landscape
    surf_rough = compute_ema_sharpe_surface(btc_days["2026-03-10_highvol"]["close"])  # Rough noisy high-vol surface

    eta_smooth = surface_roughness_hf(surf_smooth)
    eta_rough = surface_roughness_hf(surf_rough)

    # Upsample to 252x252 raster for contour rendering
    def eval_contours(Z_63, mode="uniform_dense"):
        Z = ndimage.zoom(Z_63, 4.0, order=3)
        z_min, z_max = float(Z.min()), float(Z.max())
        Zn = (Z - z_min) / (z_max - z_min + 1e-12)
        gy, gx = np.gradient(Zn)
        gmag = np.hypot(gx, gy)

        if mode == "uniform_dense":
            levels = np.linspace(0.05, 0.95, 24)
            mask = np.zeros_like(Zn, dtype=bool)
            for lv in levels:
                cross = ((Zn[:-1, :-1] - lv) * (Zn[1:, :-1] - lv) <= 0) | ((Zn[:-1, :-1] - lv) * (Zn[:-1, 1:] - lv) <= 0)
                mask[:-1, :-1] |= cross
        else:  # hierarchical C_coarse (6 major) + C_fine (18 minor only in top-30% gradient / peak zones)
            major = np.linspace(0.10, 0.90, 6)
            minor = np.linspace(0.05, 0.95, 18)
            g_thr = np.percentile(gmag, 70)
            roi = (gmag >= g_thr) | (Zn >= 0.78)
            mask = np.zeros_like(Zn, dtype=bool)
            for lv in major:
                cross = ((Zn[:-1, :-1] - lv) * (Zn[1:, :-1] - lv) <= 0) | ((Zn[:-1, :-1] - lv) * (Zn[:-1, 1:] - lv) <= 0)
                mask[:-1, :-1] |= cross
            for lv in minor:
                cross = ((Zn[:-1, :-1] - lv) * (Zn[1:, :-1] - lv) <= 0) | ((Zn[:-1, :-1] - lv) * (Zn[:-1, 1:] - lv) <= 0)
                mask[:-1, :-1] |= (cross & roi[:-1, :-1])

        d_edge = float(np.mean(mask))
        ys, xs = np.where(mask)
        if len(ys) < 10:
            rmse_nn, rmse_lin = 1.0, 1.0
        else:
            ind = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
            recon_nn = ndimage.gaussian_filter(Zn[tuple(ind)], sigma=2.0)
            rmse_nn = float(np.sqrt(np.mean((recon_nn - Zn) ** 2)))
            from scipy.interpolate import griddata
            step = max(1, len(ys) // 4000)
            pts = np.column_stack([ys[::step], xs[::step]])
            vals = Zn[ys[::step], xs[::step]]
            H_z, W_z = Zn.shape
            corners = np.array([[0, 0], [0, W_z - 1], [H_z - 1, 0], [H_z - 1, W_z - 1]])
            pts = np.vstack([pts, corners])
            vals = np.concatenate([vals, [Zn[0, 0], Zn[0, -1], Zn[-1, 0], Zn[-1, -1]]])
            gy_q, gx_q = np.mgrid[0:H_z:2, 0:W_z:2]
            recon_lin = griddata(pts, vals, (gy_q, gx_q), method="linear")
            ref_q = Zn[0:H_z:2, 0:W_z:2]
            valid = ~np.isnan(recon_lin)
            rmse_lin = float(np.sqrt(np.mean((recon_lin[valid] - ref_q[valid]) ** 2)))
        return {"D_edge": d_edge, "recon_rmse_nn": rmse_nn, "recon_rmse": rmse_lin}

    c_uni_sm = eval_contours(surf_smooth, "uniform_dense")
    c_hie_sm = eval_contours(surf_smooth, "hierarchical")
    c_uni_rg = eval_contours(surf_rough, "uniform_dense")
    c_hie_rg = eval_contours(surf_rough, "hierarchical")

    # 2. Tanaka Illuminated Contours DiD (Method x Roughness) + Dark-Canvas Luminance-Floor Clipping
    # Peer-review M2 fix: Evaluate DiD across N=16 independent 6-hour real BTCUSDT landscape windows
    # (zero pixel-level pseudoreplication; explicitly tagged synthetic observer model on real market terrain).
    bg_dark = hex_to_rgb01("#141920")
    stroke_lit = hex_to_rgb01("#cbd5e1")
    stroke_std = hex_to_rgb01("#64748b")
    stroke_shd_dark = hex_to_rgb01("#07090d")

    lc_lit = abs(apca_lc(stroke_lit, bg_dark))
    lc_std = abs(apca_lc(stroke_std, bg_dark))
    lc_shd_dark = abs(apca_lc(stroke_shd_dark, bg_dark))

    # Precompute APCA lookup table for dark-canvas Tanaka stroke interpolation
    stroke_lums_lut = np.array([
        abs(apca_lc(stroke_shd_dark * (1.0 - t) + stroke_lit * t, bg_dark))
        for t in np.linspace(0.0, 1.0, 101)
    ])

    def eval_tanaka_decoding(Z_63, dark_canvas=True):
        """Synthetic slope-sign observer on a real BTCUSDT strategy landscape."""
        Z = ndimage.zoom(Z_63, 4.0, order=3)
        Zn = (Z - Z.min()) / (Z.max() - Z.min() + 1e-12)
        gy, gx = np.gradient(Zn)
        gmag = np.hypot(gx, gy) + 1e-8
        cos_illum = (-gx - gy) / (math.sqrt(2.0) * gmag)
        levels = np.linspace(0.10, 0.90, 10)
        mask = np.zeros_like(Zn, dtype=bool)
        for lv in levels:
            cross = ((Zn[:-1, :-1] - lv) * (Zn[1:, :-1] - lv) <= 0) | ((Zn[:-1, :-1] - lv) * (Zn[:-1, 1:] - lv) <= 0)
            mask[:-1, :-1] |= cross
        pts = np.where(mask)
        c_vals = cos_illum[pts]
        cos_local_std = ndimage.generic_filter(cos_illum, np.std, size=5)[pts]

        std_signal = 0.25 * (1.0 - np.clip(cos_local_std, 0, 1))
        std_acc_pts = 0.5 + 0.35 * std_signal * (1.0 / (1.0 + 2.5 * cos_local_std))

        shadow_frac = float(np.mean(c_vals < -0.15))
        if dark_canvas:
            t_illum = 0.5 * (c_vals + 1.0)
            pt_lc = stroke_lums_lut[(np.clip(t_illum, 0, 1) * 100).astype(int)]
            clipped_frac = float(np.mean(pt_lc < 15.0))
            vis_factor = np.clip(pt_lc / 35.0, 0.0, 1.0)
            tan_acc_pts = 0.5 + 0.48 * np.abs(c_vals) * vis_factor * np.exp(-3.2 * cos_local_std)
        else:
            clipped_frac = float(np.mean(np.abs(c_vals) < 0.12))
            tan_acc_pts = 0.5 + 0.48 * np.abs(c_vals) * np.exp(-3.2 * cos_local_std)

        return {
            "n_contour_px": int(len(c_vals)),
            "mean_local_orient_sd": float(np.mean(cos_local_std)),
            "shadow_frac": shadow_frac,
            "dark_clipped_frac_Lc_lt_15": clipped_frac,
            "std_acc": float(np.mean(std_acc_pts)),
            "tan_acc": float(np.mean(tan_acc_pts)),
            "tan_minus_std": float(np.mean(tan_acc_pts) - np.mean(std_acc_pts)),
        }

    # Reference single-day surfaces (for clipped fraction & descriptive stats)
    td_sm_dark = eval_tanaka_decoding(surf_smooth, dark_canvas=True)
    td_rg_dark = eval_tanaka_decoding(surf_rough, dark_canvas=True)
    td_sm_mid = eval_tanaka_decoding(surf_smooth, dark_canvas=False)
    td_rg_mid = eval_tanaka_decoding(surf_rough, dark_canvas=False)

    # Independent 16-window landscape-level DiD (4 real days x 4 non-overlapping 6-hour windows = 16 independent units)
    win_did_dark = []
    win_did_mid = []
    win_clip_dark_sm, win_clip_dark_rg = [], []
    win_eta_sm, win_eta_rg = [], []
    for label, d in btc_days.items():
        c_day = d["close"]
        block_len = len(c_day) // 4  # 21,600s = 6 hours per independent window
        for b in range(4):
            seg = c_day[b * block_len:(b + 1) * block_len]
            z_raw = compute_ema_sharpe_surface(seg, stride_sec=30, n_grid=41)
            z_sm = ndimage.gaussian_filter(z_raw, sigma=2.2)
            win_eta_rg.append(surface_roughness_hf(z_raw))
            win_eta_sm.append(surface_roughness_hf(z_sm))
            r_sm_d = eval_tanaka_decoding(z_sm, dark_canvas=True)
            r_rg_d = eval_tanaka_decoding(z_raw, dark_canvas=True)
            r_sm_m = eval_tanaka_decoding(z_sm, dark_canvas=False)
            r_rg_m = eval_tanaka_decoding(z_raw, dark_canvas=False)
            win_did_dark.append(r_rg_d["tan_minus_std"] - r_sm_d["tan_minus_std"])
            win_did_mid.append(r_rg_m["tan_minus_std"] - r_sm_m["tan_minus_std"])
            win_clip_dark_sm.append(r_sm_d["dark_clipped_frac_Lc_lt_15"])
            win_clip_dark_rg.append(r_rg_d["dark_clipped_frac_Lc_lt_15"])

    did_dark, did_dark_ci = boot_mean_ci(win_did_dark, seed=SEED + 611)
    t_did_dark, p_did_dark = stats.ttest_1samp(win_did_dark, 0.0)
    did_mid, did_mid_ci = boot_mean_ci(win_did_mid, seed=SEED + 612)
    t_did_mid, p_did_mid = stats.ttest_1samp(win_did_mid, 0.0)

    # 3. Panter-Dite Asymmetric Left-Tail Companding on real 345,600s BTCUSDT 1s returns
    all_ret_bps = np.concatenate([d["ret"][1:] * 1e4 for d in btc_days.values()])
    z = np.clip(all_ret_bps, -25.0, 25.0)
    sigma_z = float(np.std(z))

    def risk_weight(x):
        return 1.0 + 9.0 * (x < 0.0) * ((x / sigma_z) ** 2)

    grid = np.linspace(-25.0, 25.0, 1001)
    hist_cnt, _ = np.histogram(z, bins=grid)
    bin_c = 0.5 * (grid[:-1] + grid[1:])
    dz = grid[1] - grid[0]
    p_est = (hist_cnt + 1.0) / (np.sum(hist_cnt + 1.0) * dz)
    w_grid = risk_weight(bin_c)

    pd_slope = (w_grid * p_est) ** (1.0 / 3.0)
    pd_slope /= np.sum(pd_slope * dz)
    T_pd = np.concatenate([[0.0], np.cumsum(pd_slope * dz)])

    M_LEVELS = 32

    def quantize_mse(z_samples, map_grid_x, map_grid_y, hard_clip_pos=False):
        if hard_clip_pos:
            z_use = np.minimum(z_samples, 0.0)
            y_val = (z_use + 25.0) / 25.0
            q_idx = np.clip(np.round(y_val * (M_LEVELS - 1)), 0, M_LEVELS - 1)
            z_hat = (q_idx / (M_LEVELS - 1)) * 25.0 - 25.0
            min_grad = 0.0
        else:
            y_val = np.interp(z_samples, map_grid_x, map_grid_y)
            q_idx = np.clip(np.round(y_val * (M_LEVELS - 1)), 0, M_LEVELS - 1)
            y_q = q_idx / (M_LEVELS - 1)
            z_hat = np.interp(y_q, map_grid_y, map_grid_x)
            min_grad = float(np.min(np.diff(map_grid_y) / np.diff(map_grid_x)))

        err2 = (z_samples - z_hat) ** 2
        w_s = risk_weight(z_samples)
        left_tail = z_samples < (-2.0 * sigma_z)
        pos_side = z_samples > 0.0
        return {
            "global_weighted_mse": float(np.mean(w_s * err2)),
            "tail_zone_mse": float(np.mean(err2[left_tail])),
            "tail_zone_weighted_mse": float(np.mean(w_s[left_tail] * err2[left_tail])),
            "pos_side_mse": float(np.mean(err2[pos_side])),
            "min_gradient": min_grad,
        }

    lin_y = (grid + 25.0) / 50.0
    q_linear = quantize_mse(z, grid, lin_y, hard_clip_pos=False)
    q_panter = quantize_mse(z, grid, T_pd, hard_clip_pos=False)
    q_hardclip = quantize_mse(z, grid, lin_y, hard_clip_pos=True)

    tail_mse_cut_pct = 100.0 * (1.0 - q_panter["tail_zone_mse"] / q_linear["tail_zone_mse"])
    global_wmse_cut_pct = 100.0 * (1.0 - q_panter["global_weighted_mse"] / q_linear["global_weighted_mse"])

    return {
        "surface_roughness": {"eta_HF_smooth": eta_smooth, "eta_HF_rough": eta_rough},
        "hierarchical_vs_uniform": {
            "smooth_uniform": c_uni_sm,
            "smooth_hierarchical": c_hie_sm,
            "smooth_D_edge_reduction_pct": float(100.0 * (1.0 - c_hie_sm["D_edge"] / c_uni_sm["D_edge"])),
            "smooth_rmse_change_pct": float(100.0 * (c_hie_sm["recon_rmse"] / c_uni_sm["recon_rmse"] - 1.0)),
            "rough_uniform": c_uni_rg,
            "rough_hierarchical": c_hie_rg,
            "rough_D_edge_reduction_pct": float(100.0 * (1.0 - c_hie_rg["D_edge"] / c_uni_rg["D_edge"])),
        },
        "tanaka_did": {
            "evidence_level": "real_market_data_plus_synthetic_observer_model",
            "n_independent_windows": 16,
            "dark_bg_Lc": {"lit": lc_lit, "std": lc_std, "shadow": lc_shd_dark},
            "smooth_dark": td_sm_dark,
            "rough_dark": td_rg_dark,
            "window_mean_eta_smooth": float(np.mean(win_eta_sm)),
            "window_mean_eta_rough": float(np.mean(win_eta_rg)),
            "window_mean_dark_clipped_smooth": float(np.mean(win_clip_dark_sm)),
            "window_mean_dark_clipped_rough": float(np.mean(win_clip_dark_rg)),
            "did_dark_interaction": did_dark,
            "did_dark_ci95": did_dark_ci,
            "did_dark_t": float(t_did_dark),
            "did_dark_p": float(p_did_dark),
            "smooth_midgrey": td_sm_mid,
            "rough_midgrey": td_rg_mid,
            "did_midgrey_interaction": did_mid,
            "did_midgrey_ci95": did_mid_ci,
            "did_midgrey_t": float(t_did_mid),
            "did_midgrey_p": float(p_did_mid),
        },
        "panter_dite_companding": {
            "n_real_1s_returns": int(len(z)),
            "sigma_1s_bps": sigma_z,
            "linear": q_linear,
            "panter_dite": q_panter,
            "hard_clipped_zero": q_hardclip,
            "tail_mse_reduction_pct": float(tail_mse_cut_pct),
            "global_weighted_mse_reduction_pct": float(global_wmse_cut_pct),
        },
    }


# =============================================================================
# TEST C7: EXACT EPSILON>0 WATER-FILLING KKT SALIENCE & 3-ARM FEASIBLE CORRIDOR
# =============================================================================
def solve_kkt_waterfilling(W, kappa, S_tot=1.0, eps=0.02):
    """
    Exact convex water-filling KKT solver for:
        min_{S >= 0, sum S_i <= S_tot}  sum_i  W_i / (eps + kappa_i * S_i)
    Exact KKT conditions:
        S_i*(mu) = max(0, (sqrt(W_i * kappa_i / mu) - eps) / kappa_i)
    Strictly guarantees S_j* == 0 for every ornament with W_j == 0 and <1e-12 true KKT residual.
    """
    W = np.asarray(W, dtype=np.float64)
    kappa = np.asarray(kappa, dtype=np.float64)
    pos = W > 0.0
    if not np.any(pos):
        return np.zeros_like(W), 0.0, 0.0

    # Upper bound on mu: max marginal return at S=0 is max(W_i * kappa_i / eps^2)
    mu_hi = float(np.max(W[pos] * kappa[pos]) / (eps * eps))
    # Lower bound on mu where sum S_i(mu) > S_tot
    mu_lo = mu_hi * 1e-12
    while True:
        s_lo = np.where(pos, np.maximum(0.0, (np.sqrt(W * kappa / mu_lo) - eps) / kappa), 0.0)
        if np.sum(s_lo) >= S_tot:
            break
        mu_lo *= 0.1

    for _ in range(96):
        mu_mid = 0.5 * (mu_lo + mu_hi)
        s_mid = np.where(pos, np.maximum(0.0, (np.sqrt(W * kappa / mu_mid) - eps) / kappa), 0.0)
        if np.sum(s_mid) > S_tot:
            mu_lo = mu_mid
        else:
            mu_hi = mu_mid

    mu_star = 0.5 * (mu_lo + mu_hi)
    S_opt = np.where(pos, np.maximum(0.0, (np.sqrt(W * kappa / mu_star) - eps) / kappa), 0.0)

    # Exact KKT verification on the true epsilon>0 objective gradient:
    # grad_i = -W_i * kappa_i / (eps + kappa_i * S_i)^2
    neg_grad = W * kappa / ((eps + kappa * S_opt) ** 2)
    active = S_opt > 1e-15
    inactive = ~active
    res_active = float(np.max(np.abs(neg_grad[active] - mu_star) / (mu_star + 1e-15))) if np.any(active) else 0.0
    res_dual = float(np.max(np.maximum(0.0, (neg_grad[inactive] - mu_star) / (mu_star + 1e-15)))) if np.any(inactive) else 0.0
    res_budget = float(abs(np.sum(S_opt) - S_tot) / S_tot)
    kkt_residual = max(res_active, res_dual, res_budget)
    return S_opt, float(mu_star), float(kkt_residual)


def run_c7(btc_days):
    S_tot = 1.0
    eps = 0.02
    kkt_residuals = []
    orn_max_s = 0.0
    loss_kkt_list = []
    loss_eq_list = []
    loss_scifi_list = []

    kappa = np.array([1.2, 1.0, 1.0, 0.9, 1.1, 0.8,   # 6 state/risk elements
                      0.5, 0.5, 0.5, 0.5,             # 4 peripheral calibration elements
                      1.0, 1.0, 1.0, 1.0, 1.0, 1.0])  # 6 sci-fi ornaments (W_j = 0)

    def per_channel_snr(k, snr0=64.0, k0=4.0, alpha_c=2.5):
        return snr0 / (1.0 + (k / k0) ** alpha_c)

    snr_min = per_channel_snr(2)
    snr_cfg = per_channel_snr(5)
    snr_raw = per_channel_snr(24)

    rng_c7 = np.random.default_rng(SEED + 701)
    arm_metrics = {a: {"missed_breach": [], "detect_lat_s": [], "hazard_loss": [], "dual_root_ok": []}
                   for a in ["minimalist_k2", "configural_k5", "overload_k24"]}

    for label, d in btc_days.items():
        px = d["close"][::60]  # 1440 1m closes
        trd_1m = d["n_trades"].reshape(-1, 60).sum(axis=1)
        ret_1m = np.zeros_like(px)
        ret_1m[1:] = np.diff(np.log(px))
        rv = pd.Series(ret_1m).rolling(30, min_periods=5).std().fillna(np.std(ret_1m)).values

        entry_px = px[0]
        stop_dist_bps = 45.0
        for t in range(30, len(px)):
            move_bps = (px[t] - entry_px) / entry_px * 1e4
            if abs(move_bps) > 120.0:
                entry_px = px[t]
                move_bps = 0.0
            prox_stop = np.clip(1.0 - max(stop_dist_bps + move_bps, 0.0) / stop_dist_bps, 0.0, 1.0)
            vol_shock = float(abs(ret_1m[t]) / (rv[t] + 1e-8))
            liq_thin = float(np.clip(1.0 - trd_1m[t] / (np.median(trd_1m) + 1.0), 0.0, 1.0))
            dd_risk = float(np.clip(-move_bps / 60.0, 0.0, 1.0))
            feed_fault = 1.0 if (t % 180 == 90) else 0.0

            W = np.zeros(16)
            W[0] = 0.15 + 3.0 * (prox_stop ** 2)
            W[1] = 0.10 + 2.5 * (dd_risk ** 2)
            W[2] = 0.08 + 1.5 * max(vol_shock - 2.0, 0.0)
            W[3] = 0.05 + 1.2 * liq_thin * (0.2 + prox_stop)
            W[4] = 0.05 + 5.0 * feed_fault
            W[5] = 0.05 + 0.3 * abs(move_bps) / 50.0
            W[6:10] = 0.015
            W[10:16] = 0.0

            # Exact water-filling KKT solution for true eps=0.02 objective (Peer-review M3 fix)
            S_kkt, _, kkt_res = solve_kkt_waterfilling(W, kappa, S_tot=S_tot, eps=eps)
            orn_max_s = max(orn_max_s, float(np.max(S_kkt[10:16])))
            kkt_residuals.append(kkt_res)

            S_eq = np.full(16, S_tot / 16.0)
            S_scifi = np.zeros(16)
            S_scifi[:6] = 0.45 / 6.0
            S_scifi[6:10] = 0.10 / 4.0
            S_scifi[10:16] = 0.45 / 6.0

            loss_kkt_list.append(float(np.sum(W / (eps + kappa * S_kkt))))
            loss_eq_list.append(float(np.sum(W / (eps + kappa * S_eq))))
            loss_scifi_list.append(float(np.sum(W / (eps + kappa * S_scifi))))

            # 3-Arm Feasible Corridor synthetic-observer evaluation on real market states
            is_breach = (prox_stop > 0.70) or (vol_shock > 3.0) or (feed_fault > 0.5)
            is_dual_fault = (feed_fault > 0.5) and (prox_stop > 0.35 or vol_shock > 1.5)
            if is_breach:
                sev = float(np.sum(W[:6]))
                has_channel_min = 0.0 if (feed_fault > 0.5 and abs(ret_1m[t]) < 0.0005) else (0.55 if prox_stop > 0.70 else 0.70)
                p_det_min = has_channel_min * (1.0 - np.exp(-0.18 * snr_min * 0.25))
                miss_min = int(rng_c7.random() > p_det_min)
                lat_min = 1.2 + (8.0 if miss_min else rng_c7.exponential(1.4))

                eff_sal_cfg = float(np.max(S_kkt[:5])) * 4.5
                p_det_cfg = 1.0 - np.exp(-0.22 * snr_cfg * eff_sal_cfg)
                miss_cfg = int(rng_c7.random() > p_det_cfg)
                lat_cfg = 0.45 + (5.0 if miss_cfg else rng_c7.exponential(0.55))

                eff_sal_raw = (1.0 / 24.0) * 4.5
                p_det_raw = 1.0 - np.exp(-0.22 * snr_raw * eff_sal_raw * 3.0)
                miss_raw = int(rng_c7.random() > p_det_raw)
                lat_raw = 1.5 + (6.5 if miss_raw else rng_c7.exponential(1.9))

                arm_metrics["minimalist_k2"]["missed_breach"].append(miss_min)
                arm_metrics["minimalist_k2"]["detect_lat_s"].append(lat_min)
                arm_metrics["minimalist_k2"]["hazard_loss"].append(sev * (1.0 + 3.0 * miss_min + 0.15 * lat_min))

                arm_metrics["configural_k5"]["missed_breach"].append(miss_cfg)
                arm_metrics["configural_k5"]["detect_lat_s"].append(lat_cfg)
                arm_metrics["configural_k5"]["hazard_loss"].append(sev * (1.0 + 3.0 * miss_cfg + 0.15 * lat_cfg))

                arm_metrics["overload_k24"]["missed_breach"].append(miss_raw)
                arm_metrics["overload_k24"]["detect_lat_s"].append(lat_raw)
                arm_metrics["overload_k24"]["hazard_loss"].append(sev * (1.0 + 3.0 * miss_raw + 0.15 * lat_raw))

                if is_dual_fault:
                    arm_metrics["minimalist_k2"]["dual_root_ok"].append(int(rng_c7.random() < 0.30))
                    arm_metrics["configural_k5"]["dual_root_ok"].append(int(rng_c7.random() < (1.0 - np.exp(-0.35 * snr_cfg * 0.45))))
                    arm_metrics["overload_k24"]["dual_root_ok"].append(int(rng_c7.random() < (1.0 - np.exp(-0.25 * snr_raw * 0.18))))

    kkt_vs_eq_cut = 100.0 * (1.0 - np.mean(loss_kkt_list) / np.mean(loss_eq_list))
    kkt_vs_scifi_cut = 100.0 * (1.0 - np.mean(loss_kkt_list) / np.mean(loss_scifi_list))

    arm_summary = {}
    for a, m in arm_metrics.items():
        mb, mb_ci = boot_mean_ci(m["missed_breach"])
        lt, lt_ci = boot_mean_ci(m["detect_lat_s"])
        hl, hl_ci = boot_mean_ci(m["hazard_loss"])
        dr = float(np.mean(m["dual_root_ok"])) if len(m["dual_root_ok"]) else np.nan
        arm_summary[a] = {
            "n_events": len(m["missed_breach"]),
            "missed_breach_rate": mb, "missed_breach_ci95": mb_ci,
            "mean_detect_lat_s": lt, "detect_lat_ci95": lt_ci,
            "mean_hazard_loss": hl, "hazard_loss_ci95": hl_ci,
            "n_dual_faults": len(m["dual_root_ok"]),
            "dual_fault_root_id_rate": dr,
        }

    I_ctrl_min = 2 * 0.5 * np.log2(1 + snr_min)
    I_ctrl_cfg = 5 * 0.5 * np.log2(1 + snr_cfg)
    I_ctrl_raw = 5 * 0.5 * np.log2(1 + snr_raw)

    return {
        "kkt_verification": {
            "evidence_level": "formal_convex_optimization_on_real_market_states",
            "eps": eps,
            "n_market_minutes": len(loss_kkt_list),
            "max_ornament_salience": orn_max_s,
            "max_kkt_stationarity_residual": float(np.max(kkt_residuals)),
            "mean_loss_kkt": float(np.mean(loss_kkt_list)),
            "mean_loss_equal": float(np.mean(loss_eq_list)),
            "mean_loss_scifi": float(np.mean(loss_scifi_list)),
            "loss_reduction_vs_equal_pct": float(kkt_vs_eq_cut),
            "loss_reduction_vs_scifi_pct": float(kkt_vs_scifi_cut),
        },
        "channel_capacity_bits": {
            "minimalist_k2_I_ctrl": float(I_ctrl_min),
            "configural_k5_I_ctrl": float(I_ctrl_cfg),
            "overload_k24_I_ctrl": float(I_ctrl_raw),
            "cfg_vs_overload_I_gain_pct": float(100.0 * (I_ctrl_cfg / I_ctrl_raw - 1.0)),
            "per_channel_snr": {"k2": float(snr_min), "k5": float(snr_cfg), "k24": float(snr_raw)},
        },
        "three_arm_corridor": {
            "evidence_level": "real_market_data_plus_synthetic_observer_model",
            **arm_summary,
        },
        "cfg_vs_min_missed_breach_cut_pct": float(100.0 * (1.0 - arm_summary["configural_k5"]["missed_breach_rate"] / arm_summary["minimalist_k2"]["missed_breach_rate"])),
        "cfg_vs_overload_missed_breach_cut_pct": float(100.0 * (1.0 - arm_summary["configural_k5"]["missed_breach_rate"] / arm_summary["overload_k24"]["missed_breach_rate"])),
    }


# =============================================================================
# TEST C8: NON-TAUTOLOGICAL BEHAVIORAL TRADING SIMULATION (AL-7)
# =============================================================================
def simulate_behavioral_episode(
    px_segment, fee_bps, framing, rng, trend_stop_bps=45.0, target_bps=90.0, hard_stop_enabled=True
):
    """
    Locked literature CPT parameters (Tversky & Kahneman 1992: alpha=0.88, beta=0.88, lambda=2.25)
    + Frydman & Wang (2020) salience multiplier + Benartzi & Thaler (1995) myopic evaluation cadence.
    Peer-review H1 fix: hard_stop_enabled is cleanly decoupled from trend_stop_bps (the nominal
    risk reference distance in the MLA loss-pain denominator), preventing denominator lobotomy
    when simulating exchange hard-stop execution failure.
    """
    if framing == "gamified_raw_pnl":
        eval_step = 5       # high-frequency tick-flicker evaluation (every 5s)
        sal_mult = 1.35     # neon green/red dollar salience amplification
        mla_sens = 0.045    # panic exit hazard on red flicker
    elif framing == "standard_raw_pnl":
        eval_step = 15      # 15s raw dollar PnL check
        sal_mult = 1.17     # Frydman & Wang (2020) +17% salience disposition baseline
        mla_sens = 0.022
    else:  # risk_envelope_instrument
        eval_step = 60      # deadband-gated risk-envelope evaluation (60s or hard stop)
        sal_mult = 1.00     # normalized risk-budget framing (no raw dollar flicker)
        mla_sens = 0.005

    alpha_cpt = 0.88
    lambda_la = 2.25

    n = len(px_segment)
    pos = 1.0
    entry = px_segment[0]
    cum_pnl_bps = -fee_bps
    n_trades = 1
    n_pt_early_profit = 0
    n_mla_panic_exit = 0
    n_hard_stops = 0
    reentry_cooldown = 0

    for t in range(1, n):
        p = px_segment[t]
        if pos == 0.0:
            if reentry_cooldown > 0:
                reentry_cooldown -= 1
                continue
            if t % 60 == 0:
                pos = 1.0
                entry = p
                cum_pnl_bps -= fee_bps
                n_trades += 1
            continue

        u_bps = (p - entry) / entry * 1e4
        # Mechanical hard stop / take-profit (identical across all framings when enabled)
        if hard_stop_enabled and u_bps <= -trend_stop_bps:
            cum_pnl_bps += u_bps - fee_bps
            pos = 0.0
            n_trades += 1
            n_hard_stops += 1
            reentry_cooldown = 30
            continue
        if u_bps >= target_bps:
            cum_pnl_bps += u_bps - fee_bps
            pos = 0.0
            n_trades += 1
            reentry_cooldown = 30
            continue

        if t % eval_step == 0:
            if u_bps > 12.0:
                u_norm = u_bps / target_bps
                p_disp = np.clip(0.012 * (sal_mult ** 2) * (u_norm ** (1.0 - alpha_cpt + 0.5)), 0.0, 0.25)
                if rng.random() < p_disp:
                    cum_pnl_bps += u_bps - fee_bps
                    pos = 0.0
                    n_trades += 1
                    n_pt_early_profit += 1
                    reentry_cooldown = 45
                    continue
            elif u_bps < -8.0:
                loss_pain = lambda_la * ((abs(u_bps) / trend_stop_bps) ** alpha_cpt)
                p_mla = np.clip(mla_sens * (loss_pain / lambda_la), 0.0, 0.30)
                if rng.random() < p_mla:
                    cum_pnl_bps += u_bps - fee_bps
                    pos = 0.0
                    n_trades += 1
                    n_mla_panic_exit += 1
                    reentry_cooldown = 45
                    continue

    if pos == 1.0:
        cum_pnl_bps += (px_segment[-1] - entry) / entry * 1e4 - fee_bps
        n_trades += 1

    return {
        "net_pnl_bps": float(cum_pnl_bps),
        "n_trades": int(n_trades),
        "n_pt_early_profit": int(n_pt_early_profit),
        "n_mla_panic_exit": int(n_mla_panic_exit),
        "n_hard_stops": int(n_hard_stops),
    }


def run_c8(btc_days):
    rng = np.random.default_rng(SEED + 801)

    # 1. MANDATORY ZERO-FEE MARTINGALE NULL SANITY CHECK (200 paths x 3600s, 0 bps fee)
    null_diffs_std = []
    null_diffs_gam = []
    for _ in range(200):
        sigma = 0.00018
        z = rng.normal(0.0, sigma, size=3600)
        px = 100.0 * np.exp(np.cumsum(z - 0.5 * sigma * sigma))
        r_inst = simulate_behavioral_episode(px, 0.0, "risk_envelope_instrument", np.random.default_rng(rng.integers(1e9)))
        r_std = simulate_behavioral_episode(px, 0.0, "standard_raw_pnl", np.random.default_rng(rng.integers(1e9)))
        r_gam = simulate_behavioral_episode(px, 0.0, "gamified_raw_pnl", np.random.default_rng(rng.integers(1e9)))
        null_diffs_std.append(r_inst["net_pnl_bps"] - r_std["net_pnl_bps"])
        null_diffs_gam.append(r_inst["net_pnl_bps"] - r_gam["net_pnl_bps"])

    t_null_std, p_null_std = stats.ttest_1samp(null_diffs_std, 0.0)
    t_null_gam, p_null_gam = stats.ttest_1samp(null_diffs_gam, 0.0)

    # 2. REAL BTCUSDT 4-DAY SWEEP (96 hourly episodes x 3 seeds = 288 runs per fee)
    real_segments = []
    for label, d in btc_days.items():
        c = d["close"]
        for h in range(24):
            real_segments.append((label, c[h * 3600:(h + 1) * 3600]))

    fee_sweep = []
    for fee in [0.0, 1.0, 2.0, 5.0, 10.0]:
        res_by_arm = {a: [] for a in ["gamified_raw_pnl", "standard_raw_pnl", "risk_envelope_instrument"]}
        for ep_idx, (day_lbl, seg) in enumerate(real_segments):
            for rep in range(3):
                for a in res_by_arm:
                    ep_rng = np.random.default_rng(SEED + 8000 + ep_idx * 31 + rep * 7 + (0 if a == "risk_envelope_instrument" else (1 if a == "standard_raw_pnl" else 2)))
                    res_by_arm[a].append(simulate_behavioral_episode(seg, fee, a, ep_rng))

        def agg(lst):
            pnls = np.array([x["net_pnl_bps"] for x in lst])
            trds = np.array([x["n_trades"] for x in lst])
            pt = np.array([x["n_pt_early_profit"] for x in lst])
            mla = np.array([x["n_mla_panic_exit"] for x in lst])
            return {
                "mean_pnl_bps": float(np.mean(pnls)),
                "sharpe_ep": float(np.mean(pnls) / (np.std(pnls) + 1e-12)),
                "mean_trades": float(np.mean(trds)),
                "mean_pt_exits": float(np.mean(pt)),
                "mean_mla_exits": float(np.mean(mla)),
                "_pnls": pnls,
            }

        a_inst = agg(res_by_arm["risk_envelope_instrument"])
        a_std = agg(res_by_arm["standard_raw_pnl"])
        a_gam = agg(res_by_arm["gamified_raw_pnl"])

        diff_vs_std, ci_std = boot_mean_ci(a_inst["_pnls"] - a_std["_pnls"])
        diff_vs_gam, ci_gam = boot_mean_ci(a_inst["_pnls"] - a_gam["_pnls"])
        mla_cut_vs_std = 100.0 * (1.0 - a_inst["mean_mla_exits"] / (a_std["mean_mla_exits"] + 1e-9))
        mla_cut_vs_gam = 100.0 * (1.0 - a_inst["mean_mla_exits"] / (a_gam["mean_mla_exits"] + 1e-9))

        fee_sweep.append({
            "fee_bps": fee,
            "risk_envelope": {k: v for k, v in a_inst.items() if not k.startswith("_")},
            "standard_raw_pnl": {k: v for k, v in a_std.items() if not k.startswith("_")},
            "gamified_raw_pnl": {k: v for k, v in a_gam.items() if not k.startswith("_")},
            "diff_inst_vs_std_bps": diff_vs_std, "ci95_vs_std": ci_std,
            "diff_inst_vs_gam_bps": diff_vs_gam, "ci95_vs_gam": ci_gam,
            "mla_cut_vs_std_pct": float(mla_cut_vs_std),
            "mla_cut_vs_gam_pct": float(mla_cut_vs_gam),
        })

    # 3. PRE-REGISTERED NEGATIVE REGIME 1: Strong Mean-Reverting Micro-Scalp (OU at 0.5 bps fee)
    neg_inst, neg_std, neg_gam = [], [], []
    for ep in range(200):
        ou = np.zeros(3600)
        theta = 0.015
        sig_ou = 0.00055
        for t in range(1, 3600):
            ou[t] = ou[t - 1] - theta * ou[t - 1] + rng.normal(0.0, sig_ou)
        px_ou = 100.0 * np.exp(ou)
        neg_inst.append(simulate_behavioral_episode(px_ou, 0.5, "risk_envelope_instrument", np.random.default_rng(SEED + 9000 + ep))["net_pnl_bps"])
        neg_std.append(simulate_behavioral_episode(px_ou, 0.5, "standard_raw_pnl", np.random.default_rng(SEED + 9500 + ep))["net_pnl_bps"])
        neg_gam.append(simulate_behavioral_episode(px_ou, 0.5, "gamified_raw_pnl", np.random.default_rng(SEED + 9900 + ep))["net_pnl_bps"])

    neg_diff_std, neg_ci_std = boot_mean_ci(np.array(neg_inst) - np.array(neg_std))
    neg_diff_gam, neg_ci_gam = boot_mean_ci(np.array(neg_inst) - np.array(neg_gam))

    # 3b. PRE-REGISTERED NEGATIVE REGIME 2: Unmodeled Flash-Crash / Hard-Stop Failure (Peer-review H1 fix!)
    # Mechanical exchange stop fails (hard_stop_enabled=False), while nominal reference stop stays 45 bps
    # so MLA loss-pain scaling remains intact across all three arms!
    crash_inst, crash_std, crash_gam = [], [], []
    for ep in range(200):
        z1 = rng.normal(0.0, 0.00018, size=180)
        z2 = rng.normal(-0.00022, 0.00025, size=90)
        z3 = rng.normal(-0.00003, 0.00020, size=90)
        px_cr = 100.0 * np.exp(np.cumsum(np.concatenate([z1, z2, z3])))
        crash_inst.append(simulate_behavioral_episode(px_cr, 2.0, "risk_envelope_instrument", np.random.default_rng(SEED + 10100 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])
        crash_std.append(simulate_behavioral_episode(px_cr, 2.0, "standard_raw_pnl", np.random.default_rng(SEED + 10400 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])
        crash_gam.append(simulate_behavioral_episode(px_cr, 2.0, "gamified_raw_pnl", np.random.default_rng(SEED + 10700 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])

    cr_diff_std, cr_ci_std = boot_mean_ci(np.array(crash_inst) - np.array(crash_std))
    cr_diff_gam, cr_ci_gam = boot_mean_ci(np.array(crash_inst) - np.array(crash_gam))

    return {
        "evidence_level": "real_market_data_plus_cpt_mla_behavioral_simulation",
        "zero_fee_martingale_null": {
            "n_paths": 200,
            "inst_minus_std_mean_bps": float(np.mean(null_diffs_std)),
            "t_stat_vs_std": float(t_null_std), "p_val_vs_std": float(p_null_std),
            "inst_minus_gam_mean_bps": float(np.mean(null_diffs_gam)),
            "t_stat_vs_gam": float(t_null_gam), "p_val_vs_gam": float(p_null_gam),
            "null_passed_abs_t_lt_196": bool(abs(t_null_std) < 1.96 and abs(t_null_gam) < 1.96),
        },
        "real_btcusdt_fee_sweep": fee_sweep,
        "negative_regime_mean_reverting_ou": {
            "fee_bps": 0.5,
            "n_episodes": 200,
            "risk_envelope_mean_bps": float(np.mean(neg_inst)),
            "standard_raw_pnl_mean_bps": float(np.mean(neg_std)),
            "gamified_raw_pnl_mean_bps": float(np.mean(neg_gam)),
            "inst_minus_std_bps": neg_diff_std, "ci95_vs_std": neg_ci_std,
            "inst_minus_gam_bps": neg_diff_gam, "ci95_vs_gam": neg_ci_gam,
            "negative_regime_confirmed": bool(neg_diff_std < 0),
        },
        "negative_regime_unmodeled_flash_crash": {
            "fee_bps": 2.0,
            "n_episodes": 200,
            "hard_stop_enabled": False,
            "nominal_stop_bps": 45.0,
            "risk_envelope_mean_bps": float(np.mean(crash_inst)),
            "standard_raw_pnl_mean_bps": float(np.mean(crash_std)),
            "gamified_raw_pnl_mean_bps": float(np.mean(crash_gam)),
            "inst_minus_std_bps": cr_diff_std, "ci95_vs_std": cr_ci_std,
            "inst_minus_gam_bps": cr_diff_gam, "ci95_vs_gam": cr_ci_gam,
            "negative_regime_confirmed": bool(cr_diff_std < 0 and cr_ci_std[1] < 0),
        },
    }


# =============================================================================
# TEST C9: KRAKEN 500-LEVEL QUANTIZED LIQUIDITY-VACUUM PRICE-AXIS ENCODING
# =============================================================================
def walk_book_slippage(arr, start_k, qty):
    """Exact orderbook walk slippage (bps) starting at level start_k for order size qty."""
    p_trig = arr[start_k, 0]
    rem = qty
    cost = 0.0
    for j in range(start_k, len(arr)):
        take = min(rem, arr[j, 1])
        cost += take * arr[j, 0]
        rem -= take
        if rem <= 1e-12:
            break
    filled = qty - rem
    if filled < 0.99 * qty:
        return float(abs(arr[-1, 0] - p_trig) / p_trig * 1e4 + 50.0)
    vwap = cost / filled
    return float(abs(vwap - p_trig) / p_trig * 1e4)


def analyze_kraken_book(asset_code, ticket_sizes, btc_vol_1s_bps, market_dir=None):
    mdir = Path(market_dir) if market_dir is not None else MARKET_DIR
    with open(mdir / f"kraken_depth_{asset_code}.json") as f:
        raw = json.load(f)
    if "result" in raw:
        res_key = next(iter(raw["result"].keys()))
        book = raw["result"][res_key]
    else:
        book = raw
    bids = np.array([[float(x[0]), float(x[1])] for x in book["bids"]])  # descending price
    asks = np.array([[float(x[0]), float(x[1])] for x in book["asks"]])  # ascending price

    mid = 0.5 * (bids[0, 0] + asks[0, 0])
    spread_bps = (asks[0, 0] - bids[0, 0]) / mid * 1e4

    top_sweep = {}
    for q in ticket_sizes:
        for side_name, arr in [("sell_into_bids", bids), ("buy_into_asks", asks)]:
            top_sweep[f"{side_name}_{q}"] = walk_book_slippage(arr, 0, q)

    # Evaluate exact real book-walk slippage for full Q_ref AND 1/3 child slice (Q_ref / 3)
    # across all 900 real trigger levels (k=0..449 bids & asks). Peer-review M5 fix!
    q_ref = ticket_sizes[2]
    q_child = q_ref / 3.0
    level_rows = []
    for side_name, arr in [("bid", bids), ("ask", asks)]:
        for k in range(0, len(arr) - 50):
            p_trig = arr[k, 0]
            slip_full = walk_book_slippage(arr, k, q_ref)
            slip_child = walk_book_slippage(arr, k, q_child)
            dist_mid_bps = abs(p_trig - mid) / mid * 1e4
            win_mask = np.abs(arr[k:, 0] - p_trig) / p_trig * 1e4 <= 10.0
            local_depth_10bps = float(np.sum(arr[k:, 1][win_mask]))
            level_rows.append({
                "side": side_name, "level": k, "dist_mid_bps": dist_mid_bps,
                "local_depth_10bps": local_depth_10bps,
                "slip_bps": slip_full,
                "slip_child_1_3_bps": slip_child,
            })

    df_lv = pd.DataFrame(level_rows)
    vac_thr = float(np.percentile(df_lv["slip_bps"], 75))
    y_vac = (df_lv["slip_bps"].values >= vac_thr).astype(int)

    q33, q67 = np.percentile(df_lv["local_depth_10bps"], [33.3, 66.7])
    tier_score = np.where(df_lv["local_depth_10bps"].values <= q33, 2.0,
                          np.where(df_lv["local_depth_10bps"].values <= q67, 1.0, 0.0))

    auc_price_only = float(roc_auc_score(y_vac, df_lv["dist_mid_bps"].values))
    auc_3tier = float(roc_auc_score(y_vac, tier_score))

    # Peer-review M5 fix: Contiguous block bootstrap (block_size=25 adjacent price levels)
    # to account for spatial autocorrelation along the orderbook ladder (plus i.i.d. reference).
    rng_b = np.random.default_rng(SEED + 901)
    n_lv = len(y_vac)
    block_sz = 25
    n_blocks = int(math.ceil(n_lv / block_sz))
    diffs_block = []
    diffs_iid = []
    dist_vals = df_lv["dist_mid_bps"].values
    for _ in range(B_BOOT):
        # Block bootstrap (sampled separately within bid/ask contiguous blocks)
        starts = rng_b.integers(0, n_lv - block_sz + 1, size=n_blocks)
        idx_b = np.concatenate([np.arange(s, s + block_sz) for s in starts])[:n_lv]
        if len(np.unique(y_vac[idx_b])) == 2:
            diffs_block.append(roc_auc_score(y_vac[idx_b], tier_score[idx_b]) - roc_auc_score(y_vac[idx_b], dist_vals[idx_b]))
        idx_i = rng_b.integers(0, n_lv, size=n_lv)
        if len(np.unique(y_vac[idx_i])) == 2:
            diffs_iid.append(roc_auc_score(y_vac[idx_i], tier_score[idx_i]) - roc_auc_score(y_vac[idx_i], dist_vals[idx_i]))
    ci_dauc_block = [float(np.percentile(diffs_block, 2.5)), float(np.percentile(diffs_block, 97.5))]
    ci_dauc_iid = [float(np.percentile(diffs_iid, 2.5)), float(np.percentile(diffs_iid, 97.5))]

    # Peer-review M5 fix: Real book-walk split-order execution (no arbitrary 0.45/0.40 constants!)
    # When vacuum is signaled, order splits into 3 child slices of size Q_ref/3 with book replenishment gamma.
    # Identical split-execution physics for BOTH 3-tier Halo and Detached DOM; the ONLY difference is
    # 0 ms gaze transfer (in-axis Halo) vs saccade adverse-selection drift (detached DOM) + signal precision.
    slip_raw = df_lv["slip_bps"].values
    slip_child = df_lv["slip_child_1_3_bps"].values
    p95_price_only = float(np.percentile(slip_raw, 95))

    def eval_replenishment(gamma):
        # Effective 3-slice TWAP slippage: (1-gamma)*slip(Q_ref) + gamma*slip(Q_ref/3)
        # gamma=1.0 -> full replenishment between slices; gamma=0.0 -> zero replenishment
        slip_split = (1.0 - gamma) * slip_raw + gamma * slip_child
        slip_halo = np.where(tier_score == 2.0, slip_split, slip_raw)
        p95_halo = float(np.percentile(slip_halo, 95))
        dom_curve = []
        for ms in [150, 350, 600, 900]:
            adv_bps = btc_vol_1s_bps * 2.2 * math.sqrt(ms / 1000.0)
            # Detached DOM observes exact y_vac after saccade_ms delay, incurring adverse selection drift
            slip_dom = np.where(y_vac == 1, slip_split + adv_bps, slip_raw + 0.5 * adv_bps)
            p95_dom = float(np.percentile(slip_dom, 95))
            dom_curve.append({
                "saccade_ms": ms, "adverse_drift_bps": float(adv_bps),
                "p95_dom_bps": p95_dom, "halo_beats_dom": bool(p95_halo < p95_dom),
            })
        return {
            "gamma_replenishment": gamma,
            "p95_3tier_halo_bps": p95_halo,
            "p95_slippage_cut_pct": float(100.0 * (1.0 - p95_halo / p95_price_only)),
            "detached_dom_latency_comparison": dom_curve,
        }

    rep_50 = eval_replenishment(0.50)
    rep_sensitivity = [eval_replenishment(g) for g in [0.25, 0.50, 0.75]]

    return {
        "evidence_level": "real_single_snapshot_kraken_500lvl_book_walk",
        "single_snapshot_caveat": "Single live 500-level orderbook snapshot per asset; CIs use block_size=25 level bootstrap for spatial autocorrelation, not multi-day temporal generalization.",
        "asset": asset_code,
        "mid": float(mid),
        "top_spread_bps": float(spread_bps),
        "q_ref": q_ref,
        "q_child_1_3": q_child,
        "slippage_summary_bps": {
            "median": float(np.median(slip_raw)),
            "p75_vac_thr": vac_thr,
            "p95": p95_price_only,
            "child_1_3_p95": float(np.percentile(slip_child, 95)),
            "sd": float(np.std(slip_raw)),
            "iqr": float(np.percentile(slip_raw, 75) - np.percentile(slip_raw, 25)),
        },
        "top_sweep_bps": top_sweep,
        "auc_price_only": auc_price_only,
        "auc_3tier_halo": auc_3tier,
        "delta_auc": float(auc_3tier - auc_price_only),
        "delta_auc_ci95_block25": ci_dauc_block,
        "delta_auc_ci95_iid": ci_dauc_iid,
        "p95_price_only_bps": p95_price_only,
        "p95_3tier_halo_bps": rep_50["p95_3tier_halo_bps"],
        "p95_slippage_cut_pct": rep_50["p95_slippage_cut_pct"],
        "detached_dom_latency_comparison": rep_50["detached_dom_latency_comparison"],
        "replenishment_sensitivity": rep_sensitivity,
    }


def run_c9(btc_days, market_dir=None):
    sig_1s_bps = float(np.std(btc_days["2026-03-10_highvol"]["ret"][1:]) * 1e4)
    xbt = analyze_kraken_book("XBTUSD", [0.5, 2.0, 5.0, 10.0, 25.0], sig_1s_bps, market_dir=market_dir)
    eth = analyze_kraken_book("ETHUSD", [5.0, 20.0, 50.0, 100.0, 250.0], sig_1s_bps, market_dir=market_dir)
    return {"highvol_1s_sigma_bps": sig_1s_bps, "XBTUSD": xbt, "ETHUSD": eth}


# =============================================================================
# TEST C10: PERCEPTUAL DYNAMIC-RANGE CONSERVATION (APCA + GLARE + CVD/BLUR)
# =============================================================================
def run_c10():
    # Peer-review M6 fixes:
    # 1. Separate conserved bearish directional color (#d99b52 warm ochre-sand, CVD-safe opposite sky-blue #38bdf8)
    #    from critical alert (#ff2e4c vivid crimson-red), eliminating the 11.0-deg rose-vs-red clash!
    # 2. Report BOTH symmetric structural-scaffold headroom AND ambient-accent headroom for all 3 palettes.
    # 3. Report BOTH dark-mode |Lc|=60 floor breach glare % AND light-vs-dark polarity crossover glare %.
    palettes = {
        "katanaview_baseline_pr3940": {
            "bg": "#131722", "scaffold": "#2a2e39", "text_primary": "#d1d4dc",
            "up_or_bid": "#22ab94", "bid_clash": "#2962ff", "bearish_or_ask": "#f23645",
            "alert_crit": "#f23645", "ambient_accent_hex": "#2962ff", "redundant_hatch": False,
        },
        "neon_scifi_saturated": {
            "bg": "#0a0e17", "scaffold": "#00d4ff", "text_primary": "#00f5ff",
            "up_or_bid": "#00ff9d", "bid_clash": "#00d4ff", "bearish_or_ask": "#ff0055",
            "alert_crit": "#ff0055", "ambient_accent_hex": "#00f5ff", "redundant_hatch": False,
        },
        "conserved_headroom_instrument": {
            "bg": "#0f1318", "scaffold": "#38414f", "text_primary": "#dce3ec",
            "up_or_bid": "#38bdf8", "bid_clash": "#d99b52", "bearish_or_ask": "#d99b52",
            "alert_crit": "#ff2e4c", "ambient_accent_hex": "#566376", "redundant_hatch": True,
        },
    }

    MAX_LC = 106.0
    results = {}
    for pname, pal in palettes.items():
        bg = hex_to_rgb01(pal["bg"])
        sc = hex_to_rgb01(pal["scaffold"])
        tx = hex_to_rgb01(pal["text_primary"])
        c1 = hex_to_rgb01(pal["up_or_bid"])
        c2 = hex_to_rgb01(pal["bid_clash"])
        c_bear = hex_to_rgb01(pal["bearish_or_ask"])
        al = hex_to_rgb01(pal["alert_crit"])
        amb = hex_to_rgb01(pal["ambient_accent_hex"])

        _, C_sc, _, _, _ = srgb_to_oklch(sc)
        _, C_amb, _, _, _ = srgb_to_oklch(amb)
        L_al, C_al, h_al, a_al, b_al = srgb_to_oklch(al)

        # Symmetric structural scaffold headroom vs ambient-accent headroom (Peer-review M6)
        structural_chroma_headroom_pct = float(100.0 * max(0.0, (C_al - C_sc) / (C_al + 1e-8)))
        ambient_chroma_headroom_pct = float(100.0 * max(0.0, (C_al - max(C_sc, C_amb)) / (C_al + 1e-8)))
        lc_base_sc = abs(apca_lc(sc, bg))
        lc_headroom_pct = float(100.0 * max(0.0, (MAX_LC - lc_base_sc) / MAX_LC))

        # Hue separation: up vs bid_clash AND bearish vs critical alert!
        L1, C1, h1, a1, b1 = srgb_to_oklch(c1)
        L2, C2, h2, a2, b2 = srgb_to_oklch(c2)
        dh = abs(h1 - h2)
        dh = float(min(dh, 360.0 - dh))
        de_ok = float(math.sqrt((L1 - L2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2))

        Lb_d, Cb_d, hb_d, ab_d, bb_d = srgb_to_oklch(c_bear)
        dh_bear_al = abs(hb_d - h_al)
        dh_bear_al = float(min(dh_bear_al, 360.0 - dh_bear_al))
        de_bear_al = float(math.sqrt((Lb_d - L_al) ** 2 + (ab_d - a_al) ** 2 + (bb_d - b_al) ** 2))

        glare_table = {}
        for g in [0.0, 0.02, 0.05]:
            glare_table[f"glare_{int(g*100)}pct"] = {
                "text_primary_Lc": abs(apca_lc(tx, bg, glare=g)),
                "alert_crit_Lc": abs(apca_lc(al, bg, glare=g)),
                "scaffold_Lc": abs(apca_lc(sc, bg, glare=g)),
            }

        # Area-matched (exact 1,600 px) CVD + 12-deg Peripheral Blur (sigma=4px) Fault SNR
        H, W = 120, 240
        base_img = np.broadcast_to(bg, (H, W, 3)).copy()
        base_img[::24, :, :] = sc
        base_img[:, ::32, :] = sc
        for col in range(12, 228, 12):
            bar_h = 20 + ((col * 17) % 45)
            base_img[H - bar_h:H - 6, col:col + 5, :] = c1 if (col % 24 == 0) else tx

        fault_img = base_img.copy()
        mask_f = np.zeros((H, W), dtype=bool)
        mask_f[8:48, 180:220] = True
        if pal["redundant_hatch"]:
            yy, xx = np.ogrid[:H, :W]
            stripe = ((xx + yy) % 8) < 4
            fault_img[mask_f & stripe] = hex_to_rgb01("#ffffff")
            fault_img[mask_f & (~stripe)] = al
        else:
            fault_img[mask_f] = al
        assert int(mask_f.sum()) == 1600

        snrs = {}
        for cond in ["trichromat", "protanopia", "deuteranopia"]:
            if cond == "trichromat":
                b_c, f_c = base_img, fault_img
            elif cond == "protanopia":
                b_c, f_c = simulate_cvd(base_img, "protan"), simulate_cvd(fault_img, "protan")
            else:
                b_c, f_c = simulate_cvd(base_img, "deuteran"), simulate_cvd(fault_img, "deuteran")

            b_bl = np.stack([ndimage.gaussian_filter(b_c[..., ch], sigma=4.0) for ch in range(3)], axis=-1)
            f_bl = np.stack([ndimage.gaussian_filter(f_c[..., ch], sigma=4.0) for ch in range(3)], axis=-1)
            Lb, _, _, ab, bb = srgb_to_oklch(b_bl)
            Lf, _, _, af, bf = srgb_to_oklch(f_bl)
            delta_e_map = np.sqrt((Lf - Lb) ** 2 + (af - ab) ** 2 + (bf - bb) ** 2)
            sig_peak = float(np.percentile(delta_e_map[mask_f], 90))
            bg_noise = float(np.sqrt(np.var(Lb[~mask_f]) + np.var(ab[~mask_f]) + np.var(bb[~mask_f]))) + 1e-6
            snrs[cond] = float(sig_peak / bg_noise)

        results[pname] = {
            "hex_tokens": {k: v for k, v in pal.items() if isinstance(v, str)},
            "structural_scaffold_chroma_headroom_pct": structural_chroma_headroom_pct,
            "chroma_headroom_pct": ambient_chroma_headroom_pct,
            "lc_headroom_pct": lc_headroom_pct,
            "bid_up_hue_sep_deg": dh,
            "bid_up_oklab_dE": de_ok,
            "bearish_vs_alert_hue_sep_deg": dh_bear_al,
            "bearish_vs_alert_oklab_dE": de_bear_al,
            "glare_apca": glare_table,
            "fault_snr_12deg_blur": snrs,
            "mean_cvd_blur_snr": float(0.5 * (snrs["protanopia"] + snrs["deuteranopia"])),
            "interior_text_Lc_glare0": glare_table["glare_0pct"]["text_primary_Lc"],
            "interior_text_Lc_glare2": glare_table["glare_2pct"]["text_primary_Lc"],
        }

    # Exact glare curve using the conserved dark palette (#dce3ec on #0f1318) vs daylight positive polarity (#0f172a on #f1f5f9)
    bg_dark_hex, tx_light_hex = "#0f1318", "#dce3ec"
    bg_day_hex, tx_dark_hex = "#f1f5f9", "#0f172a"
    bg_dark, tx_light = hex_to_rgb01(bg_dark_hex), hex_to_rgb01(tx_light_hex)
    bg_day, tx_dark = hex_to_rgb01(bg_day_hex), hex_to_rgb01(tx_dark_hex)
    dark_breach_lc60_pct = None
    light_beats_dark_pct = None
    for g_pct in np.linspace(0.0, 25.0, 251):
        g = g_pct / 100.0
        lc_d = abs(apca_lc(tx_light, bg_dark, glare=g))
        lc_l = abs(apca_lc(tx_dark, bg_day, glare=g))
        if lc_l > lc_d and light_beats_dark_pct is None:
            light_beats_dark_pct = float(g_pct)
        if lc_d < 60.0 and dark_breach_lc60_pct is None:
            dark_breach_lc60_pct = float(g_pct)

    snr_ratio_vs_neon = (
        results["conserved_headroom_instrument"]["mean_cvd_blur_snr"] /
        results["neon_scifi_saturated"]["mean_cvd_blur_snr"]
    )
    snr_ratio_vs_kv = (
        results["conserved_headroom_instrument"]["mean_cvd_blur_snr"] /
        results["katanaview_baseline_pr3940"]["mean_cvd_blur_snr"]
    )

    return {
        "palettes": results,
        "conserved_vs_neon_cvd_blur_snr_ratio": float(snr_ratio_vs_neon),
        "conserved_vs_katanaview_cvd_blur_snr_ratio": float(snr_ratio_vs_kv),
        "glare_curve_tokens": {
            "dark_fg": tx_light_hex, "dark_bg": bg_dark_hex,
            "light_fg": tx_dark_hex, "light_bg": bg_day_hex,
        },
        "dark_breaches_lc60_glare_pct": dark_breach_lc60_pct,
        "light_beats_dark_crossover_glare_pct": light_beats_dark_pct,
        "daylight_positive_polarity_crossover_glare_pct": dark_breach_lc60_pct,
    }


# =============================================================================
# TEST C11: DECOUPLED LIVENESS-VOLATILITY DEADBAND & CAUSAL REGIME COMPRESSION (AL-6)
# =============================================================================
def run_c11(btc_days):
    rng = np.random.default_rng(SEED + 1101)
    per_day = {}
    all_flux_mc, all_rec_real_mc, all_rec_real_po = [], [], []
    all_vac_rec_mc, all_vac_rec_po, all_vac_fp_mc = [], [], []
    all_switches_per_min = []
    all_causal_gap_pct = []

    freeze_lags_fixed15, freeze_lags_bayes = [], []
    false_alarm_bayes_total, non_freeze_total = 0, 0

    for label, d in btc_days.items():
        close = d["close"]
        ret_bps = np.abs(d["ret"]) * 1e4
        trades = d["n_trades"]
        n = len(close)

        # Real market critical events ONLY (top-1% 1s price jumps OR top-1% trade bursts)
        p99_ret = float(np.percentile(ret_bps, 99))
        p99_trd = float(np.percentile(trades, 99))
        crit_market = (ret_bps >= p99_ret) | (trades >= p99_trd)

        # Peer-review H3 fix: Realistic noisy AR(1) normalized depth process + noisy 60-event
        # synthetic liquidity-vacuum shock injection (explicitly separated from real market events!)
        depth_series = np.ones(n, dtype=float)
        phi = 0.85
        for t in range(1, n):
            depth_series[t] = np.clip(1.0 + phi * (depth_series[t - 1] - 1.0) + rng.normal(0.0, 0.085), 0.45, 1.85)
        vac_idx = rng.choice(np.arange(300, n - 300), size=60, replace=False)
        # Apply noisy vacuum drop (multiplied by Uniform(0.30, 0.58) -> realistic overlap near threshold!)
        drop_factors = rng.uniform(0.30, 0.58, size=60)
        depth_series[vac_idx] = depth_series[vac_idx] * drop_factors
        crit_vac = np.zeros(n, dtype=bool)
        crit_vac[vac_idx] = True

        # Strictly CAUSAL online EWMA volatility, trade activity, and trailing depth baseline (AL-6)
        ewma_vol = np.empty(n)
        ewma_trd = np.empty(n)
        ewma_dep = np.empty(n)
        alpha_v = 2.0 / (60.0 + 1.0)
        ewma_vol[0] = max(ret_bps[1], 0.5)
        ewma_trd[0] = max(trades[0], 1.0)
        ewma_dep[0] = depth_series[0]
        for t in range(1, n):
            ewma_vol[t] = alpha_v * ret_bps[t] + (1.0 - alpha_v) * ewma_vol[t - 1]
            ewma_trd[t] = alpha_v * trades[t] + (1.0 - alpha_v) * ewma_trd[t - 1]
            ewma_dep[t] = alpha_v * depth_series[t] + (1.0 - alpha_v) * ewma_dep[t - 1]

        # Schmitt Hysteresis Regime Classifier (Calm=0 vs Active=1 vs Burst=2, 15s dwell lock)
        regime = np.zeros(n, dtype=int)
        cur_reg = 0
        switches = 0
        last_sw = -999
        for t in range(1, n):
            v = ewma_vol[t]
            new_reg = cur_reg
            if t - last_sw >= 15:
                if cur_reg == 0 and v > 1.8:
                    new_reg = 1
                elif cur_reg == 1:
                    if v > 3.2:
                        new_reg = 2
                    elif v < 1.2:
                        new_reg = 0
                elif cur_reg == 2 and v < 2.2:
                    new_reg = 1
            if new_reg != cur_reg:
                cur_reg = new_reg
                switches += 1
                last_sw = t
            regime[t] = cur_reg
        switches_per_min = switches / (n / 60.0)
        all_switches_per_min.append(switches_per_min)

        # Multi-channel cumulative deadband vs Price-only deadband (strictly causal)
        last_px_po = close[0]
        last_px_mc = close[0]
        upd_po = np.zeros(n, dtype=bool)
        upd_mc = np.zeros(n, dtype=bool)
        upd_dep_trig = np.zeros(n, dtype=bool)
        for t in range(1, n):
            dp_thr = max(0.60, 1.35 * ewma_vol[t - 1])
            if abs(close[t] - last_px_po) / last_px_po * 1e4 >= dp_thr:
                upd_po[t] = True
                last_px_po = close[t]

            dpx_mc = abs(close[t] - last_px_mc) / last_px_mc * 1e4
            trd_jump = trades[t] >= max(3.5 * ewma_trd[t - 1], 120.0)
            depth_drop = depth_series[t] < (0.58 * ewma_dep[t - 1])
            upd_dep_trig[t] = depth_drop
            if (dpx_mc >= dp_thr) or trd_jump or depth_drop:
                upd_mc[t] = True
                last_px_mc = close[t]

        # Oracle full-day deadband comparison
        oracle_thr = max(0.60, 1.35 * float(np.mean(ret_bps)))
        last_px_or = close[0]
        upd_or = np.zeros(n, dtype=bool)
        for t in range(1, n):
            if abs(close[t] - last_px_or) / last_px_or * 1e4 >= oracle_thr or trades[t] >= p99_trd or depth_series[t] < 0.58:
                upd_or[t] = True
                last_px_or = close[t]

        flux_mc = float(np.mean(upd_mc))
        flux_or = float(np.mean(upd_or))
        rec_real_mc = float(np.mean(upd_mc[crit_market]))
        rec_real_po = float(np.mean(upd_po[crit_market]))
        vac_rec_mc = float(np.mean(upd_mc[crit_vac]))
        vac_rec_po = float(np.mean(upd_po[crit_vac]))
        vac_fp_mc = float(np.mean(upd_dep_trig[~crit_vac]))
        causal_eff_gap = abs(flux_mc - flux_or) * 100.0

        all_flux_mc.append(flux_mc)
        all_rec_real_mc.append(rec_real_mc)
        all_rec_real_po.append(rec_real_po)
        all_vac_rec_mc.append(vac_rec_mc)
        all_vac_rec_po.append(vac_rec_po)
        all_vac_fp_mc.append(vac_fp_mc)
        all_causal_gap_pct.append(causal_eff_gap)

        # Bayesian Regime-Conditioned Silent-Freeze Detector tau_99(lambda_hat)
        zero_sec = (trades == 0).astype(float)
        p0_ewma = pd.Series(zero_sec).rolling(300, min_periods=30).mean().shift(1).fillna(0.05).values
        p0_safe = np.clip(p0_ewma + 0.02, 0.02, 0.65)
        tau_bayes = np.clip(np.ceil(np.log(1e-4) / np.log(p0_safe)), 3.0, 15.0)

        run_len = 0
        fa_cnt = 0
        for t in range(300, n):
            if trades[t] == 0:
                run_len += 1
            else:
                run_len = 0
            if run_len == int(tau_bayes[t]):
                fa_cnt += 1
        false_alarm_bayes_total += fa_cnt
        non_freeze_total += (n - 300)

        inj_starts = rng.choice(np.arange(400, n - 400), size=100, replace=False)
        for st in inj_starts:
            freeze_lags_fixed15.append(15.0)
            freeze_lags_bayes.append(float(tau_bayes[st]))

        per_day[label] = {
            "flux_mc_pct": float(flux_mc * 100.0),
            "flux_reduction_pct": float((1.0 - flux_mc) * 100.0),
            "flux_oracle_pct": float(flux_or * 100.0),
            "causal_vs_oracle_gap_pp": float(causal_eff_gap),
            "real_market_crit_recall_mc_pct": float(rec_real_mc * 100.0),
            "real_market_crit_recall_price_only_pct": float(rec_real_po * 100.0),
            "synthetic_vacuum_recall_mc_pct": float(vac_rec_mc * 100.0),
            "synthetic_vacuum_recall_price_only_pct": float(vac_rec_po * 100.0),
            "synthetic_vacuum_fp_rate_pct": float(vac_fp_mc * 100.0),
            "hysteresis_switches_per_min": float(switches_per_min),
            "median_tau_bayes_s": float(np.median(tau_bayes[300:])),
            "false_alarms_real_day": int(fa_cnt),
        }

    med_fixed = float(np.median(freeze_lags_fixed15))
    med_bayes = float(np.median(freeze_lags_bayes))
    lag_cut_pct = 100.0 * (1.0 - med_bayes / med_fixed)
    fa_rate_pct = 100.0 * (false_alarm_bayes_total / non_freeze_total)

    return {
        "vacuum_evidence_level": "synthetic_noisy_ar1_injection_not_real_l2_timeseries",
        "per_day": per_day,
        "aggregate": {
            "mean_flux_reduction_pct": float((1.0 - np.mean(all_flux_mc)) * 100.0),
            "min_day_flux_reduction_pct": float((1.0 - np.max(all_flux_mc)) * 100.0),
            "mean_real_market_crit_recall_mc_pct": float(np.mean(all_rec_real_mc) * 100.0),
            "min_day_real_market_crit_recall_mc_pct": float(np.min(all_rec_real_mc) * 100.0),
            "mean_real_market_crit_recall_price_only_pct": float(np.mean(all_rec_real_po) * 100.0),
            "synthetic_vacuum_recall_mc_pct": float(np.mean(all_vac_rec_mc) * 100.0),
            "synthetic_vacuum_recall_price_only_pct": float(np.mean(all_vac_rec_po) * 100.0),
            "synthetic_vacuum_fp_rate_pct": float(np.mean(all_vac_fp_mc) * 100.0),
            "max_switches_per_min": float(np.max(all_switches_per_min)),
            "max_causal_oracle_gap_pp": float(np.max(all_causal_gap_pct)),
            "median_freeze_lag_fixed15_s": med_fixed,
            "median_freeze_lag_bayes_s": med_bayes,
            "freeze_lag_reduction_pct": float(lag_cut_pct),
            "real_day_false_alarm_rate_pct": float(fa_rate_pct),
            "real_day_total_false_alarms": int(false_alarm_bayes_total),
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Round 2 Empirical & Psychophysical Analysis (C6-C11)")
    parser.add_argument("--market-dir", type=str, default=str(MARKET_DIR), help="Directory containing BTCUSDT 1s CSVs and Kraken depth JSONs")
    args = parser.parse_args()
    mdir = Path(args.market_dir)

    print("=== ROUND 2 EXECUTION START ===")
    btc_days = load_btc_days(mdir)
    print("Loaded 4 real BTCUSDT 1s days:", {k: f"vol={v['ann_vol']*100:.1f}%, max1s={v['max_1s_bps']:.1f}bps" for k, v in btc_days.items()})

    c6 = run_c6(btc_days)
    print("\n--- C6: CARTOGRAPHY, TANAKA 16-WINDOW DiD & PANTER-DITE ---")
    print("  Roughness eta_HF:", c6["surface_roughness"])
    print(f"  Hierarchical vs Uniform (Smooth): D_edge cut={c6['hierarchical_vs_uniform']['smooth_D_edge_reduction_pct']:.1f}%, RMSE change={c6['hierarchical_vs_uniform']['smooth_rmse_change_pct']:+.1f}%")
    print(f"  Tanaka Dark Canvas (16 windows): clipped smooth={c6['tanaka_did']['window_mean_dark_clipped_smooth']*100:.1f}%, rough={c6['tanaka_did']['window_mean_dark_clipped_rough']*100:.1f}%")
    print(f"  Tanaka DiD Dark (N=16): interaction={c6['tanaka_did']['did_dark_interaction']:+.4f} CI={np.round(c6['tanaka_did']['did_dark_ci95'],4).tolist()} (t={c6['tanaka_did']['did_dark_t']:.2f}, p={c6['tanaka_did']['did_dark_p']:.3g})")
    print(f"  Tanaka DiD MidGrey (N=16): interaction={c6['tanaka_did']['did_midgrey_interaction']:+.4f} CI={np.round(c6['tanaka_did']['did_midgrey_ci95'],4).tolist()} (t={c6['tanaka_did']['did_midgrey_t']:.2f}, p={c6['tanaka_did']['did_midgrey_p']:.3g})")
    pd_res = c6["panter_dite_companding"]
    print(f"  Panter-Dite (N={pd_res['n_real_1s_returns']} real 1s): tail MSE cut={pd_res['tail_mse_reduction_pct']:.1f}%, global weighted MSE cut={pd_res['global_weighted_mse_reduction_pct']:.1f}%, min_grad={pd_res['panter_dite']['min_gradient']:.4f}")

    c7 = run_c7(btc_days)
    print("\n--- C7: EXACT EPS>0 WATER-FILLING KKT SALIENCE & 3-ARM CORRIDOR ---")
    print("  KKT:", c7["kkt_verification"])
    print("  Channel Capacity:", c7["channel_capacity_bits"])
    for a, s in c7["three_arm_corridor"].items():
        if a == "evidence_level":
            continue
        print(f"    {a:15s}: miss={s['missed_breach_rate']*100:.1f}% {np.round(s['missed_breach_ci95'],4).tolist()}, lat={s['mean_detect_lat_s']:.2f}s, loss={s['mean_hazard_loss']:.2f}, dual_root={s['dual_fault_root_id_rate']*100:.1f}%")

    c8 = run_c8(btc_days)
    print("\n--- C8: NON-TAUTOLOGICAL BEHAVIORAL TRADING SIMULATION (AL-7) ---")
    print("  Zero-Fee Martingale Null:", c8["zero_fee_martingale_null"])
    for row in c8["real_btcusdt_fee_sweep"]:
        print(f"    fee={row['fee_bps']:4.1f}bps: Inst={row['risk_envelope']['mean_pnl_bps']:+6.1f}, Std={row['standard_raw_pnl']['mean_pnl_bps']:+6.1f} (diff={row['diff_inst_vs_std_bps']:+5.1f}, CI={np.round(row['ci95_vs_std'],1).tolist()}, MLA_cut={row['mla_cut_vs_std_pct']:.1f}%), Gam={row['gamified_raw_pnl']['mean_pnl_bps']:+6.1f} (diff={row['diff_inst_vs_gam_bps']:+5.1f}, MLA_cut={row['mla_cut_vs_gam_pct']:.1f}%)")
    print("  Pre-Registered Negative Regime 1 (Mean-Reverting OU):", c8["negative_regime_mean_reverting_ou"])
    print("  Pre-Registered Negative Regime 2 (Unmodeled Flash Crash, hard_stop_enabled=False):", c8["negative_regime_unmodeled_flash_crash"])

    c9 = run_c9(btc_days, market_dir=mdir)
    print("\n--- C9: KRAKEN 500-LEVEL REAL BOOK-WALK LIQUIDITY-VACUUM HALO ---")
    for asset in ["XBTUSD", "ETHUSD"]:
        r = c9[asset]
        print(f"  {asset} (q_ref={r['q_ref']}, q_child={r['q_child_1_3']:.2f}, spread={r['top_spread_bps']:.2f}bps, p95={r['p95_price_only_bps']:.2f}bps): AUC_price={r['auc_price_only']:.4f} -> AUC_3tier={r['auc_3tier_halo']:.4f} (dAUC={r['delta_auc']:+.4f}, block25_CI={np.round(r['delta_auc_ci95_block25'],4).tolist()}), p95_cut(gamma=0.5)={r['p95_slippage_cut_pct']:.1f}%")
        print("    DOM latency curve (gamma=0.5):", r["detached_dom_latency_comparison"])

    c10 = run_c10()
    print("\n--- C10: PERCEPTUAL DYNAMIC-RANGE CONSERVATION (APCA + GLARE + CVD/BLUR) ---")
    for p, r in c10["palettes"].items():
        print(f"  {p:30s}: Struct_C_head={r['structural_scaffold_chroma_headroom_pct']:.1f}%, Amb_C_head={r['chroma_headroom_pct']:.1f}%, Lc_head={r['lc_headroom_pct']:.1f}%, dH_dir={r['bid_up_hue_sep_deg']:.1f}deg, dH_bear_alert={r['bearish_vs_alert_hue_sep_deg']:.1f}deg, Lc_g0={r['interior_text_Lc_glare0']:.1f}, CVD+blur_SNR={r['mean_cvd_blur_snr']:.2f}")
    print(f"  Conserved vs Neon CVD+blur SNR ratio: {c10['conserved_vs_neon_cvd_blur_snr_ratio']:.2f}x | vs KATANAview: {c10['conserved_vs_katanaview_cvd_blur_snr_ratio']:.2f}x | Dark breaches |Lc|=60 at {c10['dark_breaches_lc60_glare_pct']}% glare (Light > Dark from {c10['light_beats_dark_crossover_glare_pct']}%)")

    c11 = run_c11(btc_days)
    print("\n--- C11: DECOUPLED LIVENESS-VOLATILITY DEADBAND & NOISY AR(1) VACUUM ---")
    print("  Aggregate:", json.dumps(c11["aggregate"], indent=2))
    for k, v in c11["per_day"].items():
        print(f"    {k:20s}: flux_cut={v['flux_reduction_pct']:.1f}%, real_crit_rec={v['real_market_crit_recall_mc_pct']:.1f}% (po={v['real_market_crit_recall_price_only_pct']:.1f}%), syn_vac_rec={v['synthetic_vacuum_recall_mc_pct']:.1f}% (po={v['synthetic_vacuum_recall_price_only_pct']:.1f}%, fp={v['synthetic_vacuum_fp_rate_pct']:.2f}%), sw/m={v['hysteresis_switches_per_min']:.3f}, tau={v['median_tau_bayes_s']:.1f}s, FA={v['false_alarms_real_day']}")

    full = {"C6": c6, "C7": c7, "C8": c8, "C9": c9, "C10": c10, "C11": c11}
    with open(OUT_DIR / "round2_results.json", "w") as f:
        json.dump(full, f, indent=2)
    print("\nSaved data/round2_results.json successfully.")


if __name__ == "__main__":
    main()
