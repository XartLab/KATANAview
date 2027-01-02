#!/usr/bin/env python3
"""
Round 4 Convergence, Multi-Viewport Generalization & Adversarial Stress-Test
Research Project F: Instrument Aesthetics & Usability Theory
Strictly follows round4_preregistration.md, AL-1..AL-7, and post-peer-review fixes (H1, H2, H4, H5, H6, M3, M4).
"""

import argparse
import json
import math
import os
import shutil
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats
from sklearn.linear_model import RidgeCV
from sklearn.metrics import r2_score, roc_auc_score
from sklearn.model_selection import KFold
from sklearn.preprocessing import StandardScaler
import statsmodels.api as sm

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from round1_human_and_formal import load_osf_data


def resolve_data_dir(arg_dir=None):
    cand = arg_dir or os.environ.get("INSTRUMENT_DATA_DIR") or str(ROOT / "raw_data")
    return Path(cand).expanduser().resolve()


def resolve_market_dir(arg_dir=None):
    cand = arg_dir or os.environ.get("INSTRUMENT_MARKET_DIR") or str(ROOT / "raw_data" / "market")
    return Path(cand).expanduser().resolve()


from round2_market_control_ergonomics import (
    load_btc_days,
    boot_mean_ci,
    simulate_behavioral_episode,
    solve_kkt_waterfilling,
)
from round3_chromium_eval import (
    SimpleCDP,
    launch_chromium,
    eval_js,
    snap_png,
    extract_blackbox_static,
    SPEC_DIR,
)

SEED = 20270401
OUT_DIR = ROOT / "data"
ASSETS_DIR = ROOT / "assets"
ASSETS_DIR.mkdir(parents=True, exist_ok=True)


# =============================================================================
# R4-A & R4-C: MULTI-VIEWPORT CHROMIUM 141 + DUAL-FAULT 5x SHOCK STRESS
# =============================================================================
def run_r4_chromium_stress(chromium_bin=None, preview_dir=Path("/tmp/instrument_previews")):
    print("\n[R4-A & R4-C] Launching Chromium for Multi-Viewport (4-arm) & Dual-Fault Stress...")
    viewports = [(1280, 720), (1600, 950), (1920, 1080)]
    target_specs = ["01_parameter_map.html", "06_unified_workbench.html"]
    preview_dir.mkdir(parents=True, exist_ok=True)

    proc, ws_url = launch_chromium(port=9227, width=1920, height=1080, chromium_bin=chromium_bin)
    cdp = SimpleCDP(ws_url)
    cdp.call("Page.enable")

    mv_rows = []
    dual_fault_rows = []

    try:
        # R4-A: Multi-Viewport Generalization across instrument, naive, scifi_uncached, scifi_cached
        for w, h in viewports:
            cdp.call("Emulation.setDeviceMetricsOverride", {
                "width": w, "height": h, "deviceScaleFactor": 1, "mobile": False
            })
            for fname in target_specs:
                url = f"file://{(SPEC_DIR / fname).resolve()}"
                cdp.call("Page.navigate", {"url": url})
                time.sleep(0.40)

                arms_c5 = {}
                for arm in ["instrument", "scifi", "scifi_cached"]:
                    eval_js(cdp, f"window.__renderState('{arm}', 0, 0)")
                    time.sleep(0.05)
                    arr0, st0 = extract_blackbox_static(snap_png(cdp))
                    eval_js(cdp, f"window.__renderState('{arm}', 35, 0)")
                    time.sleep(0.05)
                    arr_p, _ = extract_blackbox_static(snap_png(cdp))
                    eval_js(cdp, f"window.__renderState('{arm}', 0, 25)")
                    time.sleep(0.05)
                    arr_f, _ = extract_blackbox_static(snap_png(cdp))

                    s_pert = float(np.mean(np.abs(arr_p - arr0)))
                    o_anim = float(np.mean(np.abs(arr_f - arr0)))
                    r_causal = float(s_pert / (s_pert + o_anim + 1e-5))
                    order_n = float(np.clip(0.5 * st0["rho_ortho"] + 0.5 * min(1.0, st0["AC_spatial"] / 2.0), 0.0, 1.0))
                    arms_c5[arm] = {
                        "S_pert": s_pert, "O_anim": o_anim,
                        "R_causal": r_causal, "order_norm": order_n,
                        "FC_proxy": st0["FC_proxy"], "D_edge": st0["D_edge"],
                    }

                # 200 raster-flushed frames per arm (AL-5)
                b_inst = eval_js(cdp, "window.__runBench('instrument', 200)")
                b_naive = eval_js(cdp, "window.__runBench('naive', 200)")
                b_scifi = eval_js(cdp, "window.__runBench('scifi', 200)")
                b_scifi_c = eval_js(cdp, "window.__runBench('scifi_cached', 200)")

                mv_rows.append({
                    "viewport": f"{w}x{h}",
                    "specimen": fname,
                    "inst_R_causal": arms_c5["instrument"]["R_causal"],
                    "scifi_uncached_R_causal": arms_c5["scifi"]["R_causal"],
                    "scifi_cached_R_causal": arms_c5["scifi_cached"]["R_causal"],
                    "inst_order": arms_c5["instrument"]["order_norm"],
                    "scifi_order": arms_c5["scifi"]["order_norm"],
                    "inst_FC": arms_c5["instrument"]["FC_proxy"],
                    "scifi_FC": arms_c5["scifi"]["FC_proxy"],
                    "inst_p95_ms": b_inst["p95_ms"],
                    "inst_p99_ms": b_inst["p99_ms"],
                    "inst_cache_hit": b_inst["cache_hit_rate"],
                    "naive_p99_ms": b_naive["p99_ms"],
                    "scifi_uncached_p99_ms": b_scifi["p99_ms"],
                    "scifi_cached_p99_ms": b_scifi_c["p99_ms"],
                })
                print(
                    f"  {w}x{h:4d} | {fname:26s} | R_causal: INST={arms_c5['instrument']['R_causal']:.4f} vs SCIFI={arms_c5['scifi']['R_causal']:.4f} | "
                    f"p99: INST={b_inst['p99_ms']:.2f}ms (hit={b_inst['cache_hit_rate']*100:.0f}%), "
                    f"NAIVE={b_naive['p99_ms']:.2f}ms, SCIFI_UNC={b_scifi['p99_ms']:.2f}ms, SCIFI_CAC={b_scifi_c['p99_ms']:.2f}ms"
                )

        # R4-C: 5x Volatility Shock + Simultaneous Dual-Fault Cascade at 1600x950
        cdp.call("Emulation.setDeviceMetricsOverride", {
            "width": 1600, "height": 950, "deviceScaleFactor": 1, "mobile": False
        })
        for fname in ["05_data_feed_disconnect.html", "06_unified_workbench.html"]:
            url = f"file://{(SPEC_DIR / fname).resolve()}"
            cdp.call("Page.navigate", {"url": url})
            time.sleep(0.40)

            if fname == "05_data_feed_disconnect.html":
                eval_js(cdp, """
                    (() => {
                        const btnDual = document.getElementById('btnDual');
                        if (btnDual) btnDual.click();
                        const sl = document.getElementById('rngAge');
                        if (sl) { sl.value = '6'; sl.dispatchEvent(new Event('input')); }
                        return document.getElementById('statusLeft') ? document.getElementById('statusLeft').textContent : '';
                    })()
                """)
                time.sleep(0.08)
                (preview_dir / "05_dual_fault_active.png").write_bytes(snap_png(cdp))
                status_txt = eval_js(cdp, "document.getElementById('statusLeft').textContent")
            else:
                status_txt = "UNIFIED_5X_SHOCK_STRESS"

            bench_shock = eval_js(cdp, """
                (() => {
                    const times = [];
                    const cv = document.getElementById('cv');
                    const ctx = cv.getContext('2d');
                    for (let i = 0; i < 200; i++) {
                        const t0 = performance.now();
                        window.__renderState('instrument', i * 5, i);
                        ctx.getImageData(0, 0, 1, 1);
                        times.push(performance.now() - t0);
                    }
                    times.sort((a, b) => a - b);
                    const q = p => times[Math.min(times.length - 1, Math.floor(p * times.length))];
                    return {
                        n_frames: times.length,
                        mean_ms: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(3),
                        p50_ms: +q(0.50).toFixed(2),
                        p95_ms: +q(0.95).toFixed(2),
                        p99_ms: +q(0.99).toFixed(2),
                        max_ms: +times[times.length - 1].toFixed(2),
                    };
                })()
            """)
            dual_fault_rows.append({
                "specimen": fname,
                "status_text": status_txt,
                **bench_shock,
                "pass_p99_le_16ms": bool(bench_shock["p99_ms"] <= 16.0),
            })
            print(
                f"  [5x Shock + Dual-Fault] {fname:28s} | p50={bench_shock['p50_ms']:.2f}ms, "
                f"p95={bench_shock['p95_ms']:.2f}ms, p99={bench_shock['p99_ms']:.2f}ms | status='{status_txt}'"
            )
    finally:
        cdp.close()
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    y_mv = np.array([1] * len(mv_rows) + [0] * len(mv_rows))
    rc_unc_all = np.array([r["inst_R_causal"] for r in mv_rows] + [r["scifi_uncached_R_causal"] for r in mv_rows])
    rc_cac_all = np.array([r["inst_R_causal"] for r in mv_rows] + [r["scifi_cached_R_causal"] for r in mv_rows])
    fc_all = np.array([r["inst_FC"] for r in mv_rows] + [r["scifi_FC"] for r in mv_rows])

    return {
        "R4_A_multiviewport": {
            "rows": mv_rows,
            "all_inst_p99_le_16ms": all(r["inst_p99_ms"] <= 16.0 for r in mv_rows),
            "all_scifi_uncached_p99_gt_16ms": all(r["scifi_uncached_p99_ms"] > 16.0 for r in mv_rows),
            "all_scifi_cached_p99_le_16ms": all(r["scifi_cached_p99_ms"] <= 16.0 for r in mv_rows),
            "max_inst_p99_ms": float(max(r["inst_p99_ms"] for r in mv_rows)),
            "max_scifi_cached_p99_ms": float(max(r["scifi_cached_p99_ms"] for r in mv_rows)),
            "min_scifi_uncached_p99_ms": float(min(r["scifi_uncached_p99_ms"] for r in mv_rows)),
            "min_inst_R_causal": float(min(r["inst_R_causal"] for r in mv_rows)),
            "max_scifi_uncached_R_causal": float(max(r["scifi_uncached_R_causal"] for r in mv_rows)),
            "max_scifi_cached_R_causal": float(max(r["scifi_cached_R_causal"] for r in mv_rows)),
            "auc_R_causal_vs_uncached": float(roc_auc_score(y_mv, rc_unc_all)),
            "auc_R_causal_vs_cached": float(roc_auc_score(y_mv, rc_cac_all)),
            "static_FC_auc": float(roc_auc_score(y_mv, -fc_all)),
        },
        "R4_C_dual_fault_shock": {
            "rows": dual_fault_rows,
            "all_p99_le_16ms": all(r["pass_p99_le_16ms"] for r in dual_fault_rows),
        },
    }


# =============================================================================
# R4-B: FAIR ZERO-LATENCY TAIL / STOP-FAILURE BYPASS REVISION (H1 REMEDIATED)
# Exact matched Round 2 parameters: trend_stop_bps=45.0, target_bps=90.0,
# eval_step=60, sal_mult=1.00, mla_sens=0.005, decoupled hard_stop_enabled!
# =============================================================================
def simulate_tail_bypass_episode(
    px_segment, fee_bps, rng, trend_stop_bps=45.0, target_bps=90.0, hard_stop_enabled=True
):
    """
    Exact Round 2 risk_envelope_instrument (sal_mult=1.00, mla_sens=0.005, eval_step=60,
    trend_stop_bps=45.0) + Fair Human-Reaction Tail/Stop-Failure Bypass:
    - Normal regime: identical 60s deadband-gated cadence, sal_mult=1.00, mla_sens=0.005.
    - Bypass trigger: when unrealized loss breaches nominal stop (-trend_stop_bps) without
      mechanical fill (hard_stop_enabled=False) OR 10s drop exceeds 3.5x rolling 10s sigma
      while u_bps < -35 bps, the deadband drops gating cadence from 60s to 5s (matching
      Gamified cadence) and restores the standard human loss-pain reaction model (mla_sens=0.028,
      matching Gamified urgency — NO 0-ms robot exit and NO denominator lobotomy!).
    """
    n = len(px_segment)
    eval_step = 60
    sal_mult = 1.00
    mla_sens = 0.005
    alpha_cpt = 0.88
    lambda_la = 2.25

    pos = 1.0
    entry = px_segment[0]
    cum_pnl_bps = -fee_bps
    n_trades = 1
    n_pt_early_profit = 0
    n_mla_panic_exit = 0
    n_bypass_exits = 0
    reentry_cooldown = 0

    rets = np.zeros(n)
    rets[1:] = np.diff(np.log(px_segment))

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
            reentry_cooldown = 30
            continue
        if u_bps >= target_bps:
            cum_pnl_bps += u_bps - fee_bps
            pos = 0.0
            n_trades += 1
            reentry_cooldown = 30
            continue

        # Fair Tail / Stop-Failure Bypass: drops deadband from 60s -> 5s and escalates
        # human bailout urgency to Gamified-level sensitivity (mla_sens=0.028 on true 45bp scale)
        stop_failed = (u_bps <= -trend_stop_bps)
        tail_shock = False
        if t >= 30 and u_bps < -35.0:
            win_sig = float(np.std(rets[max(0, t - 60):t - 10])) + 1e-6
            r10 = float(np.log(p / px_segment[t - 10]))
            if r10 < -3.5 * win_sig * math.sqrt(10.0):
                tail_shock = True

        if (stop_failed or tail_shock) and (t % 5 == 0):
            loss_pain = lambda_la * ((abs(u_bps) / trend_stop_bps) ** alpha_cpt)
            p_bail = float(np.clip(0.028 * (loss_pain / lambda_la), 0.0, 0.30))
            if rng.random() < p_bail:
                cum_pnl_bps += u_bps - fee_bps
                pos = 0.0
                n_trades += 1
                n_bypass_exits += 1
                reentry_cooldown = 45
                continue

        # Normal deadband-gated cadence (exact match to Round 2 risk_envelope_instrument)
        if t % eval_step == 0:
            if u_bps > 12.0:
                u_norm = u_bps / target_bps
                p_disp = float(np.clip(0.012 * (sal_mult ** 2) * (u_norm ** (1.0 - alpha_cpt + 0.5)), 0.0, 0.25))
                if rng.random() < p_disp:
                    cum_pnl_bps += u_bps - fee_bps
                    pos = 0.0
                    n_trades += 1
                    n_pt_early_profit += 1
                    reentry_cooldown = 45
                    continue
            elif u_bps < -8.0:
                loss_pain = lambda_la * ((abs(u_bps) / trend_stop_bps) ** alpha_cpt)
                p_mla = float(np.clip(mla_sens * (loss_pain / lambda_la), 0.0, 0.30))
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
        "n_mla_panic_exit": int(n_mla_panic_exit),
        "n_bypass_exits": int(n_bypass_exits),
    }


def run_r4_tail_bypass(btc_days):
    print("\n[R4-B] Testing Fair Tail/Stop-Failure Bypass (Matched R2 Params + Decoupled hard_stop_enabled)...")
    rng = np.random.default_rng(SEED + 100)

    # 1. AL-7 Zero-Fee Martingale Null (400 paths)
    null_diffs_std, null_diffs_gam = [], []
    for _ in range(400):
        sigma = 0.00018
        z = rng.normal(0.0, sigma, size=3600)
        px = 100.0 * np.exp(np.cumsum(z - 0.5 * sigma * sigma))
        r_byp = simulate_tail_bypass_episode(px, 0.0, np.random.default_rng(rng.integers(1e9)))
        r_std = simulate_behavioral_episode(px, 0.0, "standard_raw_pnl", np.random.default_rng(rng.integers(1e9)))
        r_gam = simulate_behavioral_episode(px, 0.0, "gamified_raw_pnl", np.random.default_rng(rng.integers(1e9)))
        null_diffs_std.append(r_byp["net_pnl_bps"] - r_std["net_pnl_bps"])
        null_diffs_gam.append(r_byp["net_pnl_bps"] - r_gam["net_pnl_bps"])
    t_std, p_std = stats.ttest_1samp(null_diffs_std, 0.0)
    t_gam, p_gam = stats.ttest_1samp(null_diffs_gam, 0.0)

    # 2. Real BTCUSDT 4-Day Sweep (fee = 2 bps and 5 bps, 96 hourly episodes x 3 seeds = 288 runs)
    real_segments = []
    for label, d in btc_days.items():
        c = d["close"]
        for h in range(24):
            real_segments.append((label, c[h * 3600:(h + 1) * 3600]))

    real_fee_check = {}
    for fee in [2.0, 5.0]:
        p_byp, p_calm, p_std_l, p_gam_l = [], [], [], []
        for ep_idx, (_, seg) in enumerate(real_segments):
            for rep in range(3):
                s_base = SEED + 5000 + ep_idx * 31 + rep * 7
                p_byp.append(simulate_tail_bypass_episode(seg, fee, np.random.default_rng(s_base))["net_pnl_bps"])
                p_calm.append(simulate_behavioral_episode(seg, fee, "risk_envelope_instrument", np.random.default_rng(s_base))["net_pnl_bps"])
                p_std_l.append(simulate_behavioral_episode(seg, fee, "standard_raw_pnl", np.random.default_rng(s_base + 1))["net_pnl_bps"])
                p_gam_l.append(simulate_behavioral_episode(seg, fee, "gamified_raw_pnl", np.random.default_rng(s_base + 2))["net_pnl_bps"])
        d_byp_std, ci_byp_std = boot_mean_ci(np.array(p_byp) - np.array(p_std_l))
        d_calm_std, _ = boot_mean_ci(np.array(p_calm) - np.array(p_std_l))
        d_byp_gam, ci_byp_gam = boot_mean_ci(np.array(p_byp) - np.array(p_gam_l))
        d_calm_gam, _ = boot_mean_ci(np.array(p_calm) - np.array(p_gam_l))
        retention_vs_std = float(d_byp_std / (d_calm_std + 1e-9))
        retention_vs_gam = float(d_byp_gam / (d_calm_gam + 1e-9))
        real_fee_check[f"fee_{int(fee)}bps"] = {
            "byp_minus_std_bps": d_byp_std, "ci95_vs_std": ci_byp_std,
            "calm_minus_std_bps": d_calm_std, "retention_vs_std": retention_vs_std,
            "byp_minus_gam_bps": d_byp_gam, "ci95_vs_gam": ci_byp_gam,
            "calm_minus_gam_bps": d_calm_gam, "retention_vs_gam": retention_vs_gam,
        }

    # 3. Flash-Crash Stop-Failure Stress (400 episodes, hard_stop_enabled=False, nominal trend_stop_bps=45.0 intact!)
    cr_byp, cr_calm, cr_std, cr_gam = [], [], [], []
    for ep in range(400):
        z1 = rng.normal(0.0, 0.00018, size=180)
        z2 = rng.normal(-0.00022, 0.00025, size=90)
        z3 = rng.normal(-0.00003, 0.00020, size=90)
        px_cr = 100.0 * np.exp(np.cumsum(np.concatenate([z1, z2, z3])))
        cr_byp.append(simulate_tail_bypass_episode(px_cr, 2.0, np.random.default_rng(SEED + 20000 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])
        cr_calm.append(simulate_behavioral_episode(px_cr, 2.0, "risk_envelope_instrument", np.random.default_rng(SEED + 20000 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])
        cr_std.append(simulate_behavioral_episode(px_cr, 2.0, "standard_raw_pnl", np.random.default_rng(SEED + 21000 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])
        cr_gam.append(simulate_behavioral_episode(px_cr, 2.0, "gamified_raw_pnl", np.random.default_rng(SEED + 22000 + ep), trend_stop_bps=45.0, hard_stop_enabled=False)["net_pnl_bps"])

    byp_vs_gam, ci_byp_gam = boot_mean_ci(np.array(cr_byp) - np.array(cr_gam))
    byp_vs_std, ci_byp_std = boot_mean_ci(np.array(cr_byp) - np.array(cr_std))
    byp_vs_calm, ci_byp_calm = boot_mean_ci(np.array(cr_byp) - np.array(cr_calm))
    calm_vs_gam, ci_calm_gam = boot_mean_ci(np.array(cr_calm) - np.array(cr_gam))

    print(f"  AL-7 Null (N=400): t_std={t_std:+.3f} (p={p_std:.3f}), t_gam={t_gam:+.3f} (p={p_gam:.3f})")
    print(f"  Real BTCUSDT 5bps retention: vs Std={real_fee_check['fee_5bps']['retention_vs_std']*100:.1f}%, vs Gam={real_fee_check['fee_5bps']['retention_vs_gam']*100:.1f}%")
    print(
        f"  Flash-Crash Stop-Failure (N=400, hard_stop_enabled=False, nominal=45bp): "
        f"Old Calm={np.mean(cr_calm):.1f}, Std={np.mean(cr_std):.1f}, Gam={np.mean(cr_gam):.1f}, Tail-Bypass={np.mean(cr_byp):.1f} bps | "
        f"Bypass vs OldCalm={byp_vs_calm:+.2f} {ci_byp_calm}, vs Std={byp_vs_std:+.2f} {ci_byp_std}, vs Gam={byp_vs_gam:+.2f} {ci_byp_gam}"
    )

    return {
        "evidence_level": "synthetic_cpt_mla_behavioral_model_on_real_btcusdt_and_synthetic_flash_crash",
        "matched_params": {"trend_stop_bps": 45.0, "target_bps": 90.0, "eval_step_normal": 60, "sal_mult": 1.00, "mla_sens_normal": 0.005, "bypass_cadence_s": 5, "bypass_mla_sens": 0.028},
        "al7_martingale_null": {
            "n_paths": 400,
            "t_vs_std": float(t_std), "p_vs_std": float(p_std),
            "t_vs_gam": float(t_gam), "p_vs_gam": float(p_gam),
            "passed": bool(abs(t_std) < 1.96 and abs(t_gam) < 1.96),
        },
        "real_btcusdt_retention": real_fee_check,
        "flash_crash_stop_failure": {
            "n_episodes": 400,
            "hard_stop_enabled": False,
            "nominal_stop_bps": 45.0,
            "tail_bypass_mean_bps": float(np.mean(cr_byp)),
            "old_calm_mean_bps": float(np.mean(cr_calm)),
            "std_mean_bps": float(np.mean(cr_std)),
            "gam_mean_bps": float(np.mean(cr_gam)),
            "old_calm_minus_gam_bps": calm_vs_gam, "old_ci95": ci_calm_gam,
            "tail_bypass_minus_old_calm_bps": byp_vs_calm, "ci95_vs_old_calm": ci_byp_calm,
            "tail_bypass_minus_std_bps": byp_vs_std, "ci95_vs_std": ci_byp_std,
            "tail_bypass_minus_gam_bps": byp_vs_gam, "ci95_vs_gam": ci_byp_gam,
            "beats_std_and_old_calm": bool(byp_vs_std > 0 and byp_vs_calm > 0),
        },
    }


# =============================================================================
# R4-D: GLOBAL SENSITIVITY & STABILITY AUDIT (C1 LOCO, C4 11-FEAT 50x CV, C7 EXACT KKT, C11 NON-TAUTOLOGICAL PARETO)
# =============================================================================
def run_r4_global_sensitivity(btc_days, data_dir):
    print("\n[R4-D] Running Global Sensitivity Audits (C1 LOCO + Substring Candlestick, C4 11-Feat 50x CV, C7 Exact KKT, C11 Non-Tautological Pareto)...")

    # 1. C1 Leave-One-Category-Out (LOCO) on OSF N=639
    df_osf, _, _ = load_osf_data(data_dir)
    cat_col = "Chart type(s)"
    c1_feats = pd.read_csv(OUT_DIR / "round1_c1_feature_coefs.csv")
    feat_names = [f for f in c1_feats["feature"].tolist() if f in df_osf.columns]
    y_osf = df_osf["score_avg"].values.astype(float)
    X_full = df_osf[feat_names].apply(pd.to_numeric, errors="coerce").fillna(0.0)

    loco_rows = []
    vc = df_osf[cat_col].value_counts()
    major_cats = vc[vc >= 20].index.tolist()
    for dropped in major_cats:
        mask = (df_osf[cat_col] != dropped).values
        Xs = StandardScaler().fit_transform(X_full.values[mask])
        ys = y_osf[mask]
        fit = sm.OLS(ys, sm.add_constant(Xs)).fit(cov_type="HC3")
        coef_map = {feat_names[i]: float(fit.params[i + 1]) for i in range(len(feat_names))}
        p_map = {feat_names[i]: float(fit.pvalues[i + 1]) for i in range(len(feat_names))}
        loco_rows.append({
            "dropped_category": str(dropped),
            "match_mode": "exact_string",
            "n_dropped": int(np.sum(~mask)),
            "n_kept": int(np.sum(mask)),
            "beta_legend": coef_map.get("legend", np.nan),
            "p_legend": p_map.get("legend", np.nan),
            "beta_annotations": coef_map.get("annotations", np.nan),
            "p_annotations": p_map.get("annotations", np.nan),
        })

    # M4 sensitivity check: drop ALL rows containing "candlestick" substring (including multi-chart combos)
    mask_candle_sub = ~df_osf[cat_col].astype(str).str.lower().str.contains("candlestick", na=False).values
    Xs_c = StandardScaler().fit_transform(X_full.values[mask_candle_sub])
    fit_c = sm.OLS(y_osf[mask_candle_sub], sm.add_constant(Xs_c)).fit(cov_type="HC3")
    cm_c = {feat_names[i]: float(fit_c.params[i + 1]) for i in range(len(feat_names))}
    pm_c = {feat_names[i]: float(fit_c.pvalues[i + 1]) for i in range(len(feat_names))}
    candlestick_substring_row = {
        "dropped_category": "ANY_SUBSTRING_CANDLESTICK",
        "match_mode": "substring_case_insensitive",
        "n_dropped": int(np.sum(~mask_candle_sub)),
        "n_kept": int(np.sum(mask_candle_sub)),
        "beta_legend": cm_c.get("legend", np.nan),
        "p_legend": pm_c.get("legend", np.nan),
        "beta_annotations": cm_c.get("annotations", np.nan),
        "p_annotations": pm_c.get("annotations", np.nan),
    }

    c1_loco_stable = bool(
        len(loco_rows) > 0
        and all(r["beta_legend"] < 0 and r["beta_annotations"] > 0 for r in loco_rows)
        and candlestick_substring_row["beta_legend"] < 0
        and candlestick_substring_row["beta_annotations"] > 0
    )
    print(
        f"  C1 LOCO ({len(loco_rows)} exact major groups + substring candlestick n={candlestick_substring_row['n_dropped']}): "
        f"100% sign-stable={c1_loco_stable}"
    )

    # 2. C4 SAVOIAS N=200 50-Repeat Nested 10-Fold CV on EXACT 11 frozen features matching Round 1 (H5#6)
    df_sav = pd.read_csv(OUT_DIR / "round1_savoias_features.csv")
    sav_feats = [
        "D_edge_ortho", "D_edge_nonortho", "rho_ortho",
        "E_subband", "FC_proxy", "R_bg", "K_hue", "chroma_frac",
        "G_lum", "AC_spatial", "H_lum",
    ]
    X_sav = df_sav[sav_feats].values.astype(float)
    y_sav = df_sav["gt"].values.astype(float)
    alphas = np.logspace(-2, 4, 25)

    r_reps, rho_reps, r2_reps = [], [], []
    for rep in range(50):
        kf = KFold(n_splits=10, shuffle=True, random_state=SEED + rep)
        oof = np.zeros_like(y_sav)
        for tr, te in kf.split(X_sav):
            sc = StandardScaler().fit(X_sav[tr])
            m = RidgeCV(alphas=alphas).fit(sc.transform(X_sav[tr]), y_sav[tr])
            oof[te] = m.predict(sc.transform(X_sav[te]))
        r_reps.append(float(stats.pearsonr(y_sav, oof)[0]))
        rho_reps.append(float(stats.spearmanr(y_sav, oof)[0]))
        r2_reps.append(float(r2_score(y_sav, oof)))

    rng_p = np.random.default_rng(SEED + 444)
    perm_r = []
    kf0 = KFold(n_splits=10, shuffle=True, random_state=SEED)
    for _ in range(200):
        yp = rng_p.permutation(y_sav)
        oof = np.zeros_like(yp)
        for tr, te in kf0.split(X_sav):
            sc = StandardScaler().fit(X_sav[tr])
            m = RidgeCV(alphas=alphas).fit(sc.transform(X_sav[tr]), yp[tr])
            oof[te] = m.predict(sc.transform(X_sav[te]))
        perm_r.append(float(stats.pearsonr(yp, oof)[0]))
    p_perm_c4 = float((1 + np.sum(np.array(perm_r) >= np.mean(r_reps))) / (len(perm_r) + 1))
    print(f"  C4 SAVOIAS 11-Feat 50x10-fold CV: r={np.mean(r_reps):.4f}±{np.std(r_reps):.4f}, rho={np.mean(rho_reps):.4f}±{np.std(rho_reps):.4f}, R2={np.mean(r2_reps):.4f}, p_perm={p_perm_c4:.4f}")

    # 3. C7 Exact Water-Filling KKT Sweep (eps=0.02, M3 fixed) across 50 Random Draws
    rng_k = np.random.default_rng(SEED + 777)
    kkt_orn_max = []
    kkt_loss_cuts = []
    kkt_res_max = []
    eps_kkt = 0.02
    for _ in range(50):
        w_sig = rng_k.uniform(0.3, 3.0, size=5)
        kappa_all = rng_k.uniform(0.5, 2.5, size=10)
        w = np.concatenate([w_sig, np.zeros(5)])
        S_opt, mu, kkt_res = solve_kkt_waterfilling(w, kappa_all, S_tot=1.0, eps=eps_kkt)
        S_unif = np.full(10, 1.0 / 10.0)
        L_opt = float(np.sum(w / (eps_kkt + kappa_all * S_opt)))
        L_unif = float(np.sum(w / (eps_kkt + kappa_all * S_unif)))
        kkt_orn_max.append(float(np.max(S_opt[5:])))
        kkt_loss_cuts.append(100.0 * (1.0 - L_opt / L_unif))
        kkt_res_max.append(float(kkt_res))

    print(f"  C7 Exact Water-Filling KKT (eps=0.02, 50 draws): max(S_orn)={max(kkt_orn_max):.1e}, max_kkt_res={max(kkt_res_max):.2e}, mean loss cut={np.mean(kkt_loss_cuts):.1f}% (min={np.min(kkt_loss_cuts):.1f}%)")

    # 4. C11 NON-TAUTOLOGICAL Deadband Pareto Sweep across all 345,600s real BTCUSDT 1s bars (H2 fixed)
    # Independent ground-truth critical events = full-day top-1% |1s return| OR top-1% 1s trade-count bursts
    # Causal detector = ONLY price deadband (delta_p bps from anchor) + causal 180s EWMA trade-intensity burst (> 4.0x EWMA)!
    # Notice the detector NEVER sees full-day quantiles and NEVER embeds crit_mask inequalities.
    pareto_rows = []
    for delta_p in [2.0, 4.0, 8.0, 12.0, 15.0, 20.0, 25.0]:
        day_cuts, day_recalls_mc, day_recalls_po = [], [], []
        for label, d in btc_days.items():
            px = d["close"]
            ntr = d["n_trades"]
            ret_abs_bps = np.abs(d["ret"]) * 1e4
            n = len(px)

            # Independent ground-truth top-1% critical events (ex-post full-day 99th percentile)
            q99_ret = float(np.percentile(ret_abs_bps, 99.0))
            q99_ntr = float(np.percentile(ntr, 99.0))
            crit_gt = (ret_abs_bps >= q99_ret) | (ntr >= q99_ntr)
            crit_gt[:180] = False

            # Strictly causal trailing EWMA of trade count (half-life ~180s, alpha = 1/180)
            ewma_ntr = np.empty(n, dtype=float)
            ewma_ntr[0] = float(np.mean(ntr[:60]) + 1e-6)
            alpha_e = 1.0 / 180.0
            for t in range(1, n):
                ewma_ntr[t] = (1.0 - alpha_e) * ewma_ntr[t - 1] + alpha_e * ntr[t - 1]

            # Sequential causal deadband simulation (price-only vs multi-channel price + trade-surge)
            last_px_mc = px[179]
            last_px_po = px[179]
            redraws_mc = 0
            crit_tot = 0
            caught_mc = 0
            caught_po = 0
            for t in range(180, n):
                dp_mc = abs(px[t] - last_px_mc) / last_px_mc * 1e4
                dp_po = abs(px[t] - last_px_po) / last_px_po * 1e4
                # Causal trade-intensity surge detector (> 4.0x strictly trailing EWMA)
                tr_surge = ntr[t] >= max(25.0, 4.0 * ewma_ntr[t])
                fired_po = dp_po >= delta_p
                fired_mc = (dp_mc >= delta_p) or tr_surge
                if fired_po:
                    last_px_po = px[t]
                if fired_mc:
                    redraws_mc += 1
                    last_px_mc = px[t]
                if crit_gt[t]:
                    crit_tot += 1
                    if fired_mc:
                        caught_mc += 1
                    if fired_po:
                        caught_po += 1
            n_eval = n - 180
            day_cuts.append(100.0 * (1.0 - redraws_mc / n_eval))
            day_recalls_mc.append(100.0 * caught_mc / max(1, crit_tot))
            day_recalls_po.append(100.0 * caught_po / max(1, crit_tot))
        pareto_rows.append({
            "delta_p_bps": delta_p,
            "mean_redraw_cut_pct": float(np.mean(day_cuts)),
            "min_redraw_cut_pct": float(np.min(day_cuts)),
            "mean_crit_recall_mc_pct": float(np.mean(day_recalls_mc)),
            "min_crit_recall_mc_pct": float(np.min(day_recalls_mc)),
            "mean_crit_recall_price_only_pct": float(np.mean(day_recalls_po)),
        })
        print(
            f"  C11 Non-Tautological Pareto delta={delta_p:4.1f}bps: redraw cut={np.mean(day_cuts):.1f}% (min {np.min(day_cuts):.1f}%), "
            f"top1%-event recall MC={np.mean(day_recalls_mc):.1f}% (min {np.min(day_recalls_mc):.1f}%) vs PriceOnly={np.mean(day_recalls_po):.1f}%"
        )

    return {
        "C1_loco_segregation": {
            "category_column": cat_col,
            "n_major_categories": len(loco_rows),
            "all_sign_stable": c1_loco_stable,
            "rows": loco_rows,
            "candlestick_substring_sensitivity": candlestick_substring_row,
        },
        "C4_savoias_11feat_50x_cv": {
            "n_features": len(sav_feats),
            "features": sav_feats,
            "n_repeats": 50,
            "r_mean": float(np.mean(r_reps)), "r_sd": float(np.std(r_reps)),
            "rho_mean": float(np.mean(rho_reps)), "rho_sd": float(np.std(rho_reps)),
            "r2_mean": float(np.mean(r2_reps)), "r2_sd": float(np.std(r2_reps)),
            "perm_r_mean": float(np.mean(perm_r)), "p_perm": p_perm_c4,
        },
        "C7_kkt_50_draws": {
            "eps": eps_kkt,
            "n_draws": 50,
            "max_S_orn": float(max(kkt_orn_max)),
            "max_kkt_stationarity_residual": float(max(kkt_res_max)),
            "mean_loss_cut_pct": float(np.mean(kkt_loss_cuts)),
            "min_loss_cut_pct": float(np.min(kkt_loss_cuts)),
            "all_ge_40pct": bool(min(kkt_loss_cuts) >= 40.0),
        },
        "C11_deadband_pareto_345600s": {
            "ground_truth_definition": "Ex-post full-day top-1% |1s return| OR top-1% 1s trade count (strictly independent of causal detector)",
            "causal_detector": "Price deadband >= delta_p bps OR 1s trade count >= max(25, 4.0 * trailing_180s_EWMA)",
            "rows": pareto_rows,
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Round 4 Convergence & Adversarial Stress-Test.")
    parser.add_argument("--data-dir", type=str, default=None, help="Directory with OSF & SAVOIAS data")
    parser.add_argument("--market-dir", type=str, default=None, help="Directory with Binance Vision BTCUSDT 1s CSVs")
    parser.add_argument("--chromium-bin", type=str, default=None, help="Path to headless Chromium binary")
    parser.add_argument("--preview-dir", type=str, default="/tmp/instrument_previews", help="Directory for specimen PNG previews")
    args = parser.parse_args()

    data_dir = resolve_data_dir(args.data_dir)
    market_dir = resolve_market_dir(args.market_dir)
    preview_dir = Path(args.preview_dir).expanduser().resolve()

    print("=== ROUND 4 CONVERGENCE & ADVERSARIAL STRESS-TEST START ===")
    btc_days = load_btc_days(market_dir)

    r_chrom = run_r4_chromium_stress(chromium_bin=args.chromium_bin, preview_dir=preview_dir)
    r_byp = run_r4_tail_bypass(btc_days)
    r_sens = run_r4_global_sensitivity(btc_days, data_dir)

    # Copy key high-res specimen previews into assets/ for manuscript embedding
    for src_name, dst_name in [
        ("01_parameter_map.png", "specimen_01_parameter_map.png"),
        ("03_position_stoploss_scale.png", "specimen_03_position_stoploss.png"),
        ("05_dual_fault_active.png", "specimen_05_dual_fault_active.png"),
        ("06_unified_workbench.png", "specimen_06_unified_workbench.png"),
    ]:
        src = preview_dir / src_name
        if src.exists():
            shutil.copy2(src, ASSETS_DIR / dst_name)

    converged = bool(
        r_chrom["R4_A_multiviewport"]["all_inst_p99_le_16ms"]
        and r_chrom["R4_A_multiviewport"]["auc_R_causal_vs_uncached"] == 1.0
        and r_chrom["R4_A_multiviewport"]["auc_R_causal_vs_cached"] == 1.0
        and r_chrom["R4_C_dual_fault_shock"]["all_p99_le_16ms"]
        and r_byp["al7_martingale_null"]["passed"]
        and r_byp["flash_crash_stop_failure"]["beats_std_and_old_calm"]
        and r_sens["C1_loco_segregation"]["all_sign_stable"]
        and r_sens["C7_kkt_50_draws"]["max_S_orn"] == 0.0
        and r_sens["C7_kkt_50_draws"]["all_ge_40pct"]
    )

    out = {
        "round": 4,
        "convergence_achieved": converged,
        **r_chrom,
        "R4_B_tail_bypass_revision": r_byp,
        "R4_D_global_sensitivity": r_sens,
    }
    with open(OUT_DIR / "round4_results.json", "w") as f:
        json.dump(out, f, indent=2)

    print(f"\n=== ROUND 4 COMPLETE | CONVERGENCE_ACHIEVED = {converged} ===")


if __name__ == "__main__":
    main()
