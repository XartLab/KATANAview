# SPDX-License-Identifier: AGPL-3.0-only
"""Part B Supplementary Horizon x SNR Power-Curve Diagnostic.

Uses the EXACT SAME unified GARCH(1,1) + 4 bps turnover-cost DGP and K_eff DSR
implementation from 03_credibility_benchmark.py (fixing M7.6 DGP alignment),
and reports bootstrap 95% CIs on AUROC for every cell (fixing Minor m3).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import os
import time
from pathlib import Path

import numpy as np
from sklearn.metrics import roc_auc_score

SEED = 20270102
B_BOOT = 500
T_GRID = [4320, 8760, 17520, 35040]  # 6m, 12m, 24m, 48m hourly
SR_GRID = [0.8, 1.5, 2.5]
K_FIXED = 50
N_PER_CLASS = 100


def load_core_module():
    here = Path(__file__).resolve().parent
    spec = importlib.util.spec_from_file_location("cred_core", str(here / "03_credibility_benchmark.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def boot_auroc(y: np.ndarray, sc: np.ndarray, rng: np.random.Generator) -> list[float]:
    pt = float(roc_auc_score(y, sc))
    vals = []
    n = len(y)
    for _ in range(B_BOOT):
        idx = rng.integers(0, n, size=n)
        yb = y[idx]
        if len(np.unique(yb)) < 2:
            continue
        vals.append(roc_auc_score(yb, sc[idx]))
    return [pt, float(np.percentile(vals, 2.5)), float(np.percentile(vals, 97.5))]


def main():
    parser = argparse.ArgumentParser(description="Unified-DGP Horizon x SNR power curve")
    parser.add_argument("--out-dir", default="results", help="Output directory")
    args = parser.parse_args()

    t0 = time.time()
    core = load_core_module()
    rng = np.random.default_rng(SEED)
    os.makedirs(args.out_dir, exist_ok=True)

    rows = []
    for T_h in T_GRID:
        for sr_pk in SR_GRID:
            y = np.array([0] * N_PER_CLASS + [1] * N_PER_CLASS, dtype=int)
            sc_dsr_k = []
            sc_dsr_raw = []
            sc_bh = []
            sc_hlz = []
            sc_b0 = []
            keff_list = []

            for i in range(2 * N_PER_CLASS):
                is_sk = bool(y[i] == 1)
                R = core.simulate_garch_strategy_grid(
                    T_h, K_FIXED, is_sk, rng, true_sr_peak=sr_pk if is_sk else None, cost_1w_bps=core.FEE_1W_BPS
                )
                sr_g = np.array([core.annualized_sr(R[:, k]) for k in range(K_FIXED)], dtype=np.float64)
                bk = int(np.argmax(sr_g))
                keff_c, _ = core.compute_k_eff(R)
                keff_list.append(keff_c)
                sc_dsr_k.append(core.compute_dsr_from_sr(float(sr_g[bk]), R[:, bk], sr_g, keff_c))
                sc_dsr_raw.append(core.compute_dsr_from_sr(float(sr_g[bk]), R[:, bk], sr_g, float(K_FIXED)))
                hlz_s, bh_s, _ = core.compute_hlz_and_bh_fdr(R, bk)
                sc_hlz.append(hlz_s)
                sc_bh.append(bh_s)
                sc_b0.append(float(sr_g[bk]))

            a_dsr_k = np.asarray(sc_dsr_k)
            a_dsr_r = np.asarray(sc_dsr_raw)
            a_bh = np.asarray(sc_bh)
            a_hlz = np.asarray(sc_hlz)
            a_b0 = np.asarray(sc_b0)

            row = {
                "T_hours": int(T_h),
                "months": round(T_h / 720.0, 1),
                "true_sr_peak": float(sr_pk),
                "theoretical_single_t": round(sr_pk * math.sqrt(T_h / 8760.0), 2),
                "K": K_FIXED,
                "mean_K_eff": round(float(np.mean(keff_list)), 2),
                "n_per_class": N_PER_CLASS,
                "DSR_Keff_auroc": boot_auroc(y, a_dsr_k, rng),
                "DSR_Keff_fpr_pct": float(np.mean(a_dsr_k[y == 0] >= 0.95) * 100.0),
                "DSR_Keff_fnr_pct": float(np.mean(a_dsr_k[y == 1] < 0.95) * 100.0),
                "DSR_rawK_auroc": boot_auroc(y, a_dsr_r, rng),
                "DSR_rawK_fnr_pct": float(np.mean(a_dsr_r[y == 1] < 0.95) * 100.0),
                "BH_FDR_auroc": boot_auroc(y, a_bh, rng),
                "BH_FDR_fpr_pct": float(np.mean(a_bh[y == 0] >= 0.95) * 100.0),
                "BH_FDR_fnr_pct": float(np.mean(a_bh[y == 1] < 0.95) * 100.0),
                "HLZ_auroc": boot_auroc(y, a_hlz, rng),
                "HLZ_fpr_pct": float(np.mean(a_hlz[y == 0] >= 0.50) * 100.0),
                "HLZ_fnr_pct": float(np.mean(a_hlz[y == 1] < 0.50) * 100.0),
                "B0_IS_SR_ge_1_fpr_pct": float(np.mean(a_b0[y == 0] >= 1.0) * 100.0),
            }
            rows.append(row)
            print(
                f"  T={T_h:5d}h ({row['months']:4.1f}m) SR={sr_pk:.1f} (t={row['theoretical_single_t']:.2f}): "
                f"DSR_Keff AUC={row['DSR_Keff_auroc'][0]:.3f} (FPR={row['DSR_Keff_fpr_pct']:.0f}%, FNR={row['DSR_Keff_fnr_pct']:.0f}%) | "
                f"DSR_rawK FNR={row['DSR_rawK_fnr_pct']:.0f}% | "
                f"BH-FDR AUC={row['BH_FDR_auroc'][0]:.3f} (FPR={row['BH_FDR_fpr_pct']:.0f}%, FNR={row['BH_FDR_fnr_pct']:.0f}%)"
            )

    out = {
        "metadata": {
            "pipeline_version": "v2_unified_dgp_keff",
            "seed": SEED,
            "K": K_FIXED,
            "n_per_class": N_PER_CLASS,
            "dgp": "Identical to 03_credibility_benchmark.py (GARCH(1,1) omega=1e-6, alpha=0.08, beta=0.90, Student-t nu=5, 4 bps one-way cost)",
            "elapsed_sec": float(time.time() - t0),
        },
        "grid": rows,
    }
    out_path = os.path.join(args.out_dir, "power_curve.json")
    with open(out_path, "w") as f:
        json.dump(out, f, indent=2)
    print(f"Saved -> {out_path} in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
