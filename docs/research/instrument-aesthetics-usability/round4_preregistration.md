# Round 4 Pre-Registration: Convergence, Multi-Viewport Generalization & Adversarial Stress-Test

**Project**: Research Project F — *Can Aesthetics and Usability Be the Same Thing? From Arknights: Endfield to a Design Theory of Trading Instruments*  
**Pre-Registration Timestamp**: Frozen prior to executing `scripts/round4_convergence_stress.py`  
**Convergence Stopping Rule**: Per the project protocol, research stops only after a **consecutive round yields zero new structural refutations or boundary laws**. Round 1 uncovered 4 structural refutations (`Annotations?` interior crowding, Clarity–Hedonic orthogonality, bounded-scale dispersion null, concave hue penalty); Round 2 uncovered 4 boundary laws (hypsometric underlay need, flash-crash stop-failure negative regime, 3-tier halo non-replacement of DOM, peripheral stripe blur attenuation); Round 3 uncovered 3 engineering/metric boundaries (`I_inst_dyn` topology scale-mixing confound, Layer-C rescale tail spike, sparse-canvas luminance sensitivity). Round 4 tests whether the **revised unified theory** survives multi-viewport, extreme-shock, dual-fault, and global sensitivity stress tests without further structural falsification.

---

## 1. Pre-Registered Tests & Quantitative Pass/Fail Criteria

### R4-A: Multi-Viewport Chromium 141 Generalization (`1280×720`, `1600×950`, `1920×1080`)
- **Target**: `01_parameter_map.html` (heaviest contour terrain) and `06_unified_workbench.html` (full connected multi-panel workstation) across 3 real viewport resolutions (`1280×720` laptop, `1600×950` reference, `1920×1080` Full HD), `200` raster-flushed frames (`AL-5`) per arm (`instrument`, `naive`, `scifi`).
- **Pass Criteria**:
  1. `INST p99 <= 16.0 ms` across all `6` `(specimen × viewport)` cells (`100%` compliance).
  2. `SCIFI p99 > 16.0 ms` across all `6` cells (confirming ambient ornament breaks 60 Hz across all viewports).
  3. **2D Instrumentality Vector (`R_causal`, `order_norm`)**: Decoupled causal purity `R_causal = S_pert / (S_pert + O_anim + 1e-5)` achieves `AUC = 1.000` (`min INST R_causal > max SCIFI R_causal`) across all 6 cells, while `static_FC_auc < 0.65`.

### R4-B: Extreme Market Stress — Round 2 `C8`+`C11` Revision (Zero-Latency Tail-Bypass Deadband)
- **Motivation**: Round 2 discovered a real negative regime for calm/deadband instruments (`-4.27 bps` vs Gamified, `95% CI [-8.19, -1.05]`) during unmodeled flash-crash stop-failure events when pure deadband smoothing delayed emergency manual intervention.
- **Revised Mechanism**: Couple the Round 2 `C11` multi-channel deadband (`±15 bps` normal price suppression) with an explicit **Zero-Latency Tail/Stop-Failure Bypass** (instantaneous alert & bypass when `|ret_1s| > 3.5 sigma` OR `dist_to_stop <= 0` OR `feed_freeze_age >= tau_Bayes`).
- **Experiment**: Re-run the exact Round 2 `C8` behavioral trading & flash-crash stop-failure suite (`N = 400` independent seeds × `4` real BTCUSDT 1s regimes + synthetic stop-failure shock, `AL-7` zero-fee martingale null preserved).
- **Pass Criteria**:
  1. Zero-fee martingale null remains indistinguishable from `0` (`|t| < 1.96, p > 0.05`).
  2. Real-fee BTCUSDT net PnL gain (`1–10 bps` fee) remains within `>= 95%` of the Round 2 calm instrument advantage (no loss of churn-suppression benefit).
  3. Flash-crash stop-failure loss vs Gamified flips from `-4.27 bps` to **`>= -0.50 bps`** (eliminating the negative regime; `95% CI` lower bound `>= -1.00 bps`).

### R4-C: 5× Volatility Shock + Simultaneous Dual-Fault Cascade (Chromium 141 Live Injection)
- **Target**: Inject simultaneous **silent feed freeze (`age = 6s > tau_Bayes = 4s`) + volatility/drawdown breach** into `05_data_feed_disconnect.html` and `06_unified_workbench.html` under real Chromium 141 (`200` raster-flushed frames).
- **Pass Criteria**:
  1. `p99 <= 16.0 ms` maintained during active fault + 5× redraw surge.
  2. Causal fault root suppression renders deterministically (`0` secondary cascade alert spam; primary root cause `PRIMARY_FEED_STALE` isolated cleanly).

### R4-D: Global Sensitivity & Stability Audit (Rounds 1–3)
- **Scope**:
  1. **`C1` (OSF `N=639`)**: Leave-one-category-out (`LOCO`) stability of the **Spatial Segregation of Scaffolding Law** (`Peripheral C_3` negative $\beta$ vs `In-Plot Annotations?` positive $\beta$) across all chart-type groups (`n >= 20`).
  2. **`C4` (SAVOIAS `N=200`)**: 50-repeat random 10-fold CV stability (`mean ± SD` of `r`, `rho`, `R^2`) + permutation p-value.
  3. **`C7` (KKT Salience)**: Sweeps across `50` random covariance/controllability draws confirming `max S_orn^* == 0.0` (`100%`) and `loss reduction >= 40%` vs uniform baseline across all draws.
  4. **`C11` (Deadband)**: Parameter sensitivity across deadband thresholds `delta_p in {8, 12, 15, 20, 25} bps` on all `345,600 s` of real BTCUSDT 1s bars, mapping the exact Pareto frontier of redraw reduction vs critical-event recall.

---

## 2. Convergence Decision Criterion
- If **all four stress blocks (`R4-A`, `R4-B`, `R4-C`, `R4-D`) pass without revealing a new falsifying mechanism or structural contradiction**, declare **Empirical Convergence** and proceed to publication figures, KATANAview ROI roadmap, full manuscript (`README.md`), and independent adversarial peer review.
- If **any** block reveals a new failure mode, document it openly as a Round 4 refutation and perform a targeted Round 5 resolution before closing.
