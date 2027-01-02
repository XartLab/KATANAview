# Round 3 Empirical Results: Black-Box Dynamic Instrumentality (`C5`), Four-Arm 16 ms Real-Browser Benchmarks (`C12`) & Interactivity Audit

**Evidence Provenance Tag**: `[真实浏览器实测 + 真实历史行情数据]` (Real Chromium `141.0.7390.37` headless browser via RFC-6455 CDP WebSocket at `1600×950`, `300` raster-flushed `getImageData(0,0,1,1)` frames per arm per `AL-5`; real Binance Vision `BTCUSDT` 1s bars across 4 volatility regimes + real Kraken 500-level `XBTUSD`/`ETHUSD` orderbooks embedded offline inside each HTML specimen; zero DOM/layer metadata exposed to the `C5` evaluator per `AL-1`).  
**Pre-Registration Reference**: `round3_preregistration.md`  
**Reproducible Artifacts**: `specimens/instrument_compiler.js`, `specimens/01_parameter_map.html` – `06_unified_workbench.html`, `scripts/build_specimens.py`, `scripts/round3_chromium_eval.py`, `data/round3_results.json`, `data/round3_benchmarks.csv`.

---

## 1. Executive Verdict Table

| Pillar | Pre-Registered / Post-Review Test | Observed Metric | Bar / Benchmark | Verdict |
|---|---|---|---|---|
| **C5 (Pre-Reg Scalar)** | Zero-leakage black-box `I_inst_dyn` separation against live-updating sci-fi (`N=6` pairs) | `AUC = 0.9722`, MWU one-sided `p = 0.00216`, `Cohen's d = 2.057`; Static `FC_proxy` baseline `AUC = 0.3889` | `AUC >= 0.90`, `p < 0.01`, Static `FC AUC < 0.65` | **SUPPORTED (with Scale-Mixing & Static-Chrome Boundaries)** |
| **C5 (Decoupled `R_causal`)** | Pure temporal causal ratio `R_causal = S_pert / (S_pert + O_anim + 1e-5)` | `INST`: `0.9972–0.9997` (mean `0.9990`) vs `SCIFI-UNC`: `0.3211–0.8277` (mean `0.6298`) & `SCIFI-CAC`: `0.3267–0.8318` (mean `0.6342`); **`AUC = 1.0000`** vs both | Separation across heterogeneous topologies | **SUPPORTED (Audits Animated Ornament Only — see `M1`)** |
| **C5 (`M1` Counterexamples)** | Explicit adversarial boundary audit on `06_unified_workbench.html` | **(a) Static zero-motion chrome**: `R_causal = 0.9995, O_anim = 0.0` (undetected by `R_causal`!). **(b) Benign pulsing canvas dot**: `R_causal = 0.9985, O_anim = 1.83e-5` (eliminated by topbar DOM decoupling). | Scope boundary disclosure | **BOUNDARY CONFIRMED** |
| **C12 (Fair 4-Arm 16 ms Budget)** | `INST` vs `NAIVE` vs **`SCIFI-CAC` (fair offscreen-cached static chrome)** vs `SCIFI-UNC` (`300` raster-flushed frames at `1600×950`) | **6/6 `INST` pass** (`p99 = 3.4–13.4 ms`, max `13.4 ms`, `C-Hit = 87.2%–99.7%`); **0/6 `SCIFI-CAC` pass** (`p99 = 20.4–33.9 ms`); **0/6 `SCIFI-UNC` pass** (`p99 = 83.3–109.6 ms`). Mean `p95` cut: `-17.23%` vs `NAIVE`, **`-77.96%` vs `SCIFI-CAC`**, `-94.26%` vs `SCIFI-UNC`. | `max INST p99 <= 16.0 ms`, fair cached comparator | **SUPPORTED** |
| **C12 (Coordinate-Isomorphic Beam)** | Hover-linked cross-panel projection beam overhead on `06_unified_workbench.html` | `idle p95 = 5.6 ms` vs `hover p95 = 6.9 ms` (`Δ = +1.3 ms`), `mean: 3.876 -> 4.710 ms`, `hit = 87.2%` | `Δp95 <= 2.0 ms` | **SUPPORTED** |
| **Specimen Interactivity Audit (`H8`)** | Automated Chromium DOM & canvas pointer tests across all 6 specimens | **6/6** mode button toggles (`syncModeButtons`) PASS; **Spec 01** wheel-zoom (`1.18×`), drag-pan (`+0.084`), & regime blend (`55%`) PASS; **Spec 04** 5D vertex radial drag (`0.294 -> 0.920`) + real-time KKT update (`S0: 0.184 -> 0.444`) PASS | 100% interactive fidelity | **PASS** |

---

## 2. Detailed `C5` Zero-Leakage Black-Box Dynamic Instrumentality & `M1` Counterexamples

All six offline specimens were evaluated strictly on cropped Chromium 141 PNG screenshots (`400×224` canvas crop, `AL-1`). Following peer review (`H4`), the invisible 18-pass `shadowBlur` strawman was completely removed from the sci-fi baselines; both `SCIFI-UNC` (uncached static + animated sci-fi chrome) and `SCIFI-CAC` (fair offscreen-cached static scanlines & corner brackets + live animated radar sweep and border glow) execute live market state updates (`effStep = step`).

| Specimen | INST `S_pert` | INST `O_anim` | INST `R_causal` | INST `I_dyn` | `SCIFI-UNC` `R_causal` | `SCIFI-CAC` `R_causal` | `SCIFI-UNC` `I_dyn` | Static `ΔEdge / ΔFC / ΔLum (%)` |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `01_parameter_map` | 0.02211 | 0.00000 | 0.9995 | **0.4986** | 0.7856 | 0.7867 | 0.3885 | `+0.21 / -3.54 / +19.17` |
| `02_history_versions` | 0.00786 | 0.00000 | 0.9987 | **0.4114** | 0.5256 | 0.5306 | 0.2159 | `-2.62 / -5.64 / +26.96` |
| `03_position_stoploss_scale` | 0.03478 | 0.00000 | 0.9997 | **0.5985** | 0.8277 | 0.8318 | 0.4922 | `+1.21 / -7.24 / +27.62` |
| `04_risk_thresholds` | 0.01081 | 0.00000 | 0.9991 | **0.6149** | 0.5956 | 0.6021 | 0.3650 | `-0.97 / -5.89 / +32.02` |
| `05_data_feed_disconnect` | 0.00361 | 0.00000 | 0.9972 | **0.6755** | 0.3211 | 0.3267 | 0.2094 | `+6.07 / -3.32 / +36.62` |
| `06_unified_workbench` | 0.01911 | 0.00000 | 0.9995 | **0.5038** | 0.7234 | 0.7276 | 0.3644 | `-0.49 / -6.22 / +28.20` |

**Explicit `M1` Boundary & Counterexample Audit (`06_unified_workbench.html`)**:
1. **Static Zero-Motion Chrome Counterexample (`static_chrome`)**: Adding decorative static scanlines and corner brackets with zero animation yields `S_pert = 0.01870`, `O_anim = 0.00000`, **`R_causal = 0.9995`** (`ΔD_edge = -0.53%`). **Conclusion**: `R_causal` is strictly an audit of *animated temporal ornament* (`O_anim > 0`); detecting static zero-motion decorative chrome requires pairing `R_causal` with static pixel complexity / KKT salience accounting.
2. **Benign In-Canvas Heartbeat Dot Counterexample (`canvas_heartbeat`)**: A tiny (`<0.02%` canvas area) pulsing connection indicator drawn inside the plot canvas yields `O_anim = 1.83e-5` and `R_causal = 0.9985` (still high during active price changes, but non-zero during flat periods). Decoupling liveness to the peripheral DOM topbar eliminates even this residual `O_anim`.

---

## 3. Detailed `C12` Fair Four-Arm Chromium 141 Raster-Flushed Benchmarks (`AL-5`, `H4`)

Every frame executes a synchronous `ctx.getImageData(0, 0, 1, 1)` readback (`AL-5`) forcing full Skia rasterization before `performance.now()` stops, over `300` consecutive live market ticks at `1600×950`.

| Specimen | INST `p50 / p95 / p99 (ms)` | INST `C-Hit` | NAIVE `p95 / p99 (ms)` | **`SCIFI-CAC` `p95 / p99 (ms)`** *(Fair Cached)* | `SCIFI-UNC` `p95 / p99 (ms)` | `p95` Cut vs NAIVE | **`p95` Cut vs `SCIFI-CAC`** |
|---|---:|---:|---:|---:|---:|---:|---:|
| `01_parameter_map` | `7.5 / 10.2 / 13.4` | 95.2% | `10.4 / 12.2` | `23.7 / 33.9` | `85.5 / 90.1` | `-1.92%` | **`-56.96%`** |
| `02_history_versions` | `5.0 / 5.4 / 7.6` | 99.7% | `7.7 / 10.6` | `21.0 / 30.6` | `84.3 / 109.6` | `-29.87%` | **`-74.29%`** |
| `03_position_stoploss_scale` | `1.7 / 3.0 / 3.6` | 87.5% | `3.3 / 4.9` | `19.5 / 29.7` | `78.2 / 83.3` | `-9.09%` | **`-84.62%`** |
| `04_risk_thresholds` | `1.3 / 1.8 / 3.4` | 99.7% | `3.2 / 3.6` | `17.5 / 28.0` | `79.6 / 97.3` | `-43.75%` | **`-89.71%`** |
| `05_data_feed_disconnect` | `1.7 / 3.0 / 3.6` | 88.8% | `3.3 / 4.1` | `19.1 / 20.4` | `81.0 / 84.5` | `-9.09%` | **`-84.29%`** |
| `06_unified_workbench` | `3.5 / 5.6 / 7.1` | 87.2% | `6.2 / 10.1` | `25.3 / 30.4` | `88.9 / 98.9` | `-9.68%` | **`-77.87%`** |
| **Summary (6 Specimens)** | **Max `p99 = 13.4 ms`** | **Min `87.2%`** | **Mean `-17.23%`** | **0/6 `<= 16 ms` (Max `33.9 ms`)** | **0/6 `<= 16 ms` (Min `83.3 ms`)** | **Mean `-17.23%`** | **Mean `-77.96%`** |

---

## 4. Honest Self-Refutations & Engineering Boundary Laws Discovered in Round 3

1. **Refutation R3-1 — Scalar `I_inst_dyn` Confounds Causality with Chart Topology (`03` Sci-Fi `0.4922` > `02` Inst `0.4114`)**: Multiplying `R_causal` by static `order_norm` mixes whether motion is data-driven with whether a chart is naturally rectilinear. **Revision**: Report the decoupled 2D vector `(R_causal, order_norm)` alongside static complexity audits.
2. **Refutation R3-2 — Fair Offscreen-Caching Cuts Sci-Fi Cost by ~3× Yet Animated Full-Canvas Passes Still Breach 16 ms at `1600×950`**: Removing the uncached `shadowBlur` strawman dropped sci-fi `p99` from `83.3–109.6 ms` down to `20.4–33.9 ms` (`SCIFI-CAC`). Even with optimal offscreen caching of static chrome, per-frame animated full-canvas passes (radar sweeps + gradient overlays) still exceed `16.0 ms` at `1600×950`, whereas `INST` stays at `3.4–13.4 ms`. Note that on `01_parameter_map`, `NAIVE` (`p99 = 12.2 ms`) slightly beat `INST` (`p99 = 13.4 ms`) on 1st-percentile rescale frames despite `INST` winning `p50` (`7.5` vs `9.2 ms`) and `p95` (`10.2` vs `10.4 ms`), because synchronous full-canvas Layer-C rebuilds on zoom/pan/rescale create isolated single-frame spikes (`max_ms = 61.0 ms`).
3. **Refutation R3-3 — Sparse Dark Canvases Amplify Relative Luminance Shift**: Removing the faint glow and using realistic visible scanlines/radar sweeps shifted `mean_lum` by `+19.2%` to `+36.6%` on dark canvases (`mean_lum ~ 0.10–0.16`), while keeping `|ΔD_edge| <= 6.07%` and `|ΔFC_proxy| <= 7.24%`.
