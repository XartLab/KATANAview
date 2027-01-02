# Independent Adversarial Peer Review & Point-by-Point Revision Record

**Review Model**: Uninvolved independent adversarial reviewer subagent (zero participation in Rounds 1–4 design, coding, or drafting) auditing all scripts (`scripts/*.py`), raw data outputs (`data/*.json`, `data/*.csv`), offline specimens (`specimens/*.html`, `specimens/instrument_compiler.js`), figures (`assets/fig*.png`), and manuscript documents (`README.md`, `round{1..4}_results.md`).  
**Initial Decision**: **`MAJOR REVISION`** (`9` High-severity blocking issues `H1–H9`, `6` Medium-severity issues `M1–M6`, `5` Low-severity polish items `L1–L5`).  
**Post-Revision Status**: **All 20 items (`H1–H9`, `M1–M6`, `L1–L5`) genuinely fixed in code, re-executed end-to-end on real data and Chromium 141, visually re-audited, and reflected verbatim across all reports, figures, and offline specimens.**

---

## 1. High-Severity Blocking Issues (`H1–H9`) & Verified Resolutions

### `H1` — Behavioral Flash-Crash Stop-Failure Denominator Distortion & Unfair `R4-B` Comparison
- **Reviewer Critique**: In Round 2 (`C8`), setting `trend_stop_bps = 9999.0` to simulate exchange stop failure simultaneously inflated the denominator of the CPT/MLA relative loss pain term (`rel_loss = pnl / trend_stop_bps`), artificially suppressing MLA exits in all arms; in Round 4 (`R4-B`), comparing a `60 bps` tail-bypass arm against that distorted baseline produced an inflated `+108.49 bps` advantage.
- **Root-Cause Fix (`scripts/round2_market_control_ergonomics.py`, `scripts/round4_convergence_stress.py`)**:
  - Decoupled mechanical exchange stop execution (`hard_stop_enabled: bool`) from the trader's psychological reference stop (`nominal_stop_bps = 45.0`) so disabling the exchange stop never distorts `rel_loss`.
  - Re-ran Round 4 `R4-B` under strictly matched Round 2 parameters (`nominal_stop_bps = 45.0`, `target_bps = 90.0`, `eval_step = 60 s`, `hard_stop_enabled = False`, `N = 400` null & flash-crash paths, `N = 288` real BTCUSDT episodes/fee).
- **Verified Post-Revision Outcome**:
  - Round 2 `C8` genuine failure mode sharpened: Old Calm Risk-Envelope (`-228.14 bps`) loses **`-22.62 bps` (`CI [-28.59, -16.96]`)** vs Standard (`-205.52`) and **`-80.71 bps` (`CI [-88.24, -73.36]`)** vs Gamified (`-147.43`).
  - Round 4 `R4-B` passes `AL-7` null (`t_std = +0.054, p = 0.957`; `t_gam = -0.148, p = 0.882`), retains **`101.2% / 100.4%`** of calm-regime fee savings at `5 bps`, and under flash-crash stop failure (`-167.18 bps`) recovers **`+53.16 bps` (`CI [+48.77, +57.66]`)** over Old Calm (`-220.34`) and beats Standard (`-193.41`) by **`+26.23 bps` (`CI [+20.24, +32.29]`)**, while honestly trailing hyper-reactive Gamified (`-142.49`) by **`-24.69 bps` (`CI [-30.88, -18.73]`)** — exposing the genuine panic-vs-patience Pareto trade-off rather than claiming universal dominance.

### `H2` — Tautological Deadband Recall Inequality in Round 4 `R4-D` (`C11` Pareto Sweep)
- **Reviewer Critique**: Evaluating `100.0%` recall when the ground-truth critical event set was defined using the same price jump threshold as the deadband created a mathematical tautology (`|Δp| >= δ_p` always triggers on `|Δp| >= δ_p`).
- **Root-Cause Fix (`scripts/round4_convergence_stress.py`, `scripts/make_figures.py`)**:
  - Decoupled ground truth completely: defined critical events strictly ex-post per day as the union of **full-day top-1% `|1s return|` OR top-1% `1s trade count`** across `345,600 s` real BTCUSDT bars, while keeping the detector strictly causal (`|Δp| >= δ_p` OR `1s trades >= max(25, 4.0 * trailing_180s_EWMA)`), sweeping `δ_p ∈ {2, 4, 8, 12, 15, 20, 25} bps`.
- **Verified Post-Revision Outcome**:
  - Exposed a non-tautological Pareto frontier with a sharp optimal knee at **`δ_p = 2.0 bps`**: **`90.14%`** mean redraw reduction (`88.11%` worst day) at **`97.06%`** Multi-Channel Top-1% recall (`95.89%` worst day) vs **`73.36%`** Price-Only recall. Above `2 bps`, redraw savings saturate (`92.2%–93.1%`) while Price-Only recall collapses (`38.7% → 2.5%`) and Multi-Channel recall erodes (`86.4% → 76.9%`). Updated Figure 5B and KATANAview P0 spec to lock `δ_p = 2.0 bps`.

### `H3` — Noiseless Synthetic Depth-Vacuum Step Misrepresented Alongside Real Market Metrics (`C11`)
- **Reviewer Critique**: In Round 2 `C11`, the `0 bps` liquidity-vacuum channel injected clean deterministic drops onto a flat unit baseline, yielding an unrealistic `100.0%` recall with zero false-positive tension, and was cited alongside real market metrics without clear separation.
- **Root-Cause Fix (`scripts/round2_market_control_ergonomics.py`)**:
  - Replaced the flat baseline with a noisy **AR(1) stochastic depth process (`φ = 0.85, σ = 0.085`)** with injected liquidity-vacuum episodes and explicitly reported the **empirical false-positive rate (`FP%`)** alongside recall, tagging the channel unambiguously as `[合成含噪 AR(1) 流动性真空]` separate from real BTCUSDT metrics.
- **Verified Post-Revision Outcome**:
  - Real `345,600 s` BTCUSDT: flux cut `-84.13%`, real Top-1% MC recall `98.06%` (`min 95.64%`) vs `94.58%` Price-Only, freeze lag `5.0 s` vs `15.0 s` (`11` real false alarms, `0.0032%`).
  - Tagged synthetic noisy AR(1) depth vacuum: **`93.33%`** Multi-Channel recall vs **`17.5%`** Price-Only at **`0.261%`** false-positive rate.

### `H4` — Unfair Uncached `shadowBlur` Sci-Fi Strawman in Chromium Benchmarks (`C12`, `R4-A`)
- **Reviewer Critique**: The pre-revision sci-fi control arm redrew 18 passes of `ctx.shadowBlur` on CPU Skia every frame, inflating frame time artificially (`30–47 ms`) instead of testing whether a fairly engineered sci-fi skin with offscreen-cached static chrome still breaches 16 ms.
- **Root-Cause Fix (`scripts/build_specimens.py`, `scripts/round3_chromium_eval.py`, `scripts/round4_convergence_stress.py`)**:
  - Completely removed the invisible 18-pass `shadowBlur` strawman and replaced the 3-arm benchmark with a **fair 4-arm suite**: `INST` vs `NAIVE` vs **`SCIFI-CAC` (offscreen-cached static scanlines + corner brackets + live animated radar sweep/glow)** vs **`SCIFI-UNC` (uncached static + animated sci-fi chrome)**.
- **Verified Post-Revision Outcome**:
  - Round 3 (`1600×950`, `300` raster-flushed frames): `INST` passes **6/6** (`p99 = 3.4–13.4 ms`, `-17.23%` mean `p95` vs `NAIVE`, **`-77.96%` vs `SCIFI-CAC`**); `SCIFI-CAC` fails **0/6** (`p99 = 20.4–33.9 ms`); `SCIFI-UNC` fails **0/6** (`83.3–109.6 ms`).
  - Round 4 (`R4-A`, 3 viewports): `INST` passes **6/6** (`8.9–15.1 ms`), while `SCIFI-CAC` passes **only** `1280×720` S06 (`15.2 ms`) and fails **5/6** (`19.6–48.3 ms`), demonstrating transparently that static caching helps at 720p but animated full-canvas passes still breach 60 Hz at `1600×950` and `1080p`.

### `H5` — Cross-Document Numeric & Equation Discrepancies (`#1–#7`)
- **Reviewer Critique**: Flagged discrepancies across scripts, figures, and reports: (1) stale Round 3–4 tables not refreshed after code changes; (2) exploratory spatial-segregation `R²_CV` & `p_perm` computed in an ad-hoc shell command rather than `round1_human_and_formal.py`; (3) Round 4 SAVOIAS CV using a slightly different feature subset than Round 1 `C4`; (4) Figure 2A and Figure 3C approximating `C2` and `C10` curves instead of plotting exact script equations/JSON arrays.
- **Root-Cause Fix (`scripts/round1_human_and_formal.py`, `scripts/round4_convergence_stress.py`, `scripts/make_figures.py`, `round{1..4}_results.md`, `README.md`)**:
  - Coded `exploratory_spatial_segregation_reclass` directly inside `round1_human_and_formal.py` (`R²_CV = 0.2535`, `p_perm = 0.0040`, `beta_Z_C_periph = -1.051`, `beta_Z_O_plus_int = +1.922`).
  - Locked the exact identical 11-feature SAVOIAS list (`D_edge_ortho`, `D_edge_nonortho`, `rho_ortho`, `E_subband`, `FC_proxy`, `R_bg`, `K_hue`, `chroma_frac`, `G_lum`, `AC_spatial`, `H_lum`) across Round 1 (`r = 0.7565`), Round 4 (`50×10`-fold `r = 0.7582 ± 0.0044`), and Figure 1C.
  - Updated `scripts/make_figures.py` to plot the exact Round 1 `C2` Weber–Bouma equation and exact Round 2 `C10` `glare_curve_tokens` JSON array, then regenerated all 5 PNG/SVG figures and refreshed `round{1..4}_results.md` + `README.md` verbatim from JSON.

### `H6` — Hardcoded Local Sandbox Paths & Missing Dependency Manifest
- **Reviewer Critique**: Scripts contained hardcoded local sandbox workspace and scratch paths, breaking portability on external machines, and no `requirements.txt` existed.
- **Root-Cause Fix**:
  - Refactored all 6 scripts (`round1_human_and_formal.py`, `round2_market_control_ergonomics.py`, `build_specimens.py`, `round3_chromium_eval.py`, `round4_convergence_stress.py`, `make_figures.py`) to resolve repository root via `Path(__file__).resolve().parent.parent` and accept `--data-dir`, `--market-dir`, `--chromium-bin`, and `--preview-dir` CLI arguments (plus env-var / PATH auto-discovery).
  - Added `scripts/requirements.txt` and purged all local sandbox, scratch, and local browser-cache path strings across the entire folder (verified `0` hits via automated audit).

### `H7` — Raw Internal Cite Tokens & Duplicate Reference Lists in `README.md`
- **Reviewer Critique**: `README.md` contained 44 raw internal citation tokens that render as broken text on GitHub, plus two separate overlapping reference sections (`## 10. 参考文献` and `## References`).
- **Root-Cause Fix (`README.md`)**:
  - Stripped all 44 raw internal citation tokens, converted every inline citation to standard GitHub Markdown numbered brackets `[1]..[40]`, and consolidated all citations into a single deduplicated `## 10. 参考文献` section with verified DOIs and official URLs.

### `H8` — Broken Mode-Toggle Button Sync & Non-Interactive Elements in Specimens 01 & 04
- **Reviewer Critique**: Clicking render mode buttons did not consistently update active button styling across all specimens; Specimen 01 lacked mouse pan/zoom and smooth/rough blend control; Specimen 04's 5D risk vertices could not be dragged on the canvas.
- **Root-Cause Fix (`scripts/build_specimens.py`, `scripts/round3_chromium_eval.py`)**:
  - Fixed `syncModeButtons()` across all 6 specimens; implemented drag-pan, wheel-zoom, and regime roughness blend slider in `01_parameter_map.html`; implemented direct canvas radial vertex dragging with real-time KKT salience recomputation in `04_risk_thresholds.html`.
  - Added an automated Chromium 141 DOM + pointer interactivity suite inside `round3_chromium_eval.py`, verifying **6/6** mode toggles, Spec 01 (`zoom=1.18×`, `panX=+0.084`, `blend=55%`), and Spec 04 (`v0: 0.294 -> 0.920`, `S0: 0.1844 -> 0.4437`) **100% PASS**.

### `H9` — Omission of Negative `C3a` Binary `clarity_neg` Null Result
- **Reviewer Critique**: Round 1 computed `auc_clarity_neg` (predicting presence of any negative clarity tag) which failed (`0.5295` vs `FC = 0.5375`, `p = 0.866`), yet the manuscript and Figure 1 highlighted only positive clarity (`0.7462`) and hedonic praise (`0.5332`).
- **Root-Cause Fix (`scripts/make_figures.py`, `round1_results.md`, `README.md`)**:
  - Reported `auc_clarity_neg = 0.5295` (`Δ = -0.0080, CI [-0.0812, +0.0612], p = 0.866, q = 0.888`) prominently in the Abstract, Round 1 Verdict Table, Self-Refutation #2, and plotted the `Clarity-` bar explicitly in Figure 1D, explaining the `75.7%` base-rate saturation mechanism.

---

## 2. Medium-Severity Issues (`M1–M6`) & Verified Resolutions

### `M1` — Overclaiming `R_causal` Scope Without Static-Chrome & Benign-Heartbeat Counterexamples
- **Fix (`scripts/round3_chromium_eval.py`, `round3_results.md`, `README.md`)**: Explicitly tested and reported two adversarial counterexamples on `06_unified_workbench.html`: (1) `static_chrome` (`R_causal = 0.9995, O_anim = 0.00000`), proving `R_causal` audits **animated temporal ornament only** and must be paired with static complexity/KKT audits; (2) `canvas_heartbeat` (`O_anim = 1.83×10⁻⁵, R_causal = 0.9985`), showing why liveness dots belong in the peripheral DOM topbar.

### `M2` — Pixel-Level Pseudoreplication in Round 2 Tanaka DiD (`C6b`)
- **Fix (`scripts/round2_market_control_ergonomics.py`, `round2_results.md`, `README.md`)**: Replaced pixel-level t-tests with **`N = 16` independent 6-hour market windows** as the statistical unit of analysis. Window-level Tanaka × Roughness DiD remains strongly significant: `-0.0700` (`CI [-0.1014, -0.0401], t = -4.26, p = 6.90×10⁻⁴`) on dark canvas (`44.7%` dark shadow clipping) and `-0.1697` (`CI [-0.1814, -0.1585], t = -26.96, p = 4.02×10⁻¹⁴`) on mid-grey.

### `M3` — Approximate $\epsilon = 0$ KKT Formula vs True $\epsilon = 0.02$ Water-Filling Solution (`C7`)
- **Fix (`scripts/round2_market_control_ergonomics.py`, `scripts/round4_convergence_stress.py`, `specimens/instrument_compiler.js`)**: Implemented exact bisection water-filling KKT solver (`solve_kkt_waterfilling`) for $\epsilon = 0.02$ across Round 2 (`5,640` real 1m states: `max S_orn = 0.0`, `max_res = 8.23×10⁻¹⁶`, loss cut `-59.43%` vs equal / `-54.96%` vs sci-fi), Round 4 (50-draw sweep: `max_res = 5.90×10⁻¹⁶`, mean loss cut `50.1%`, min `46.5%`), and live inside `instrument_compiler.js`.

### `M4` — Full-Sample Z-Scoring Leakage in OSF Composites & Substring Candlestick LOCO Check (`C1`)
- **Fix (`scripts/round1_human_and_formal.py`, `scripts/round4_convergence_stress.py`, `scripts/make_figures.py`)**:
  - Moved all composite predictor z-scoring strictly inside each CV training fold (`Comp2 = 0.1038`, `M2b = 0.1261`, `Comp3 = 0.1942`, `Comp3_segregated = 0.2535`).
  - Added full substring candlestick exclusion (`n = 47` dropped, `n = 592` kept) to Round 4 LOCO and Figure 5A: peripheral `legend` remains invariant (`β = -0.6538, p = 5.68×10⁻¹⁶`) while interior `annotations` attenuates to `+0.0985 (p = 0.2539)`, demonstrating that interior annotation clutter is concentrated heavily in financial candlestick charts.

### `M5` — Hardcoded Split-Execution Multipliers & IID CIs in Kraken Orderbook Study (`C9`)
- **Fix (`scripts/round2_market_control_ergonomics.py`, `round2_results.md`, `README.md`)**: Replaced hardcoded `0.45`/`0.40` slippage multipliers with **actual 3-child slice book-walks** over the real 500-level Kraken books (`γ ∈ {0.25, 0.50, 0.75}` replenishment sensitivity) and `block_size = 25` clustered block-bootstrap CIs, plus explicit single-snapshot caveat. Result: `XBTUSD` remains positive and beats Detached DOM (`ΔAUC = +0.0761, block25 CI [+0.0153, +0.1527]`, `-27.8%` p95 slippage), while `ETHUSD` crosses zero (`ΔAUC = +0.0155, block25 CI [-0.0858, +0.1125]`) and fails to beat Detached DOM at `γ ≥ 0.50`.

### `M6` — Asymmetric Palette Headroom Comparison & Bearish-vs-Alert Red Clash (`C10`)
- **Fix (`scripts/round2_market_control_ergonomics.py`, `scripts/build_specimens.py`, `README.md`)**: Reported both structural scaffold chroma headroom (`88.7%`) and ambient accent chroma headroom (`85.5%`) symmetrically across all three palettes, and shifted bearish/ask color from red to warm ochre-sand (`#d99b52`), opening a **`48.2°` OkLCH separation (`ΔE = 0.202`)** from critical crimson alerts (`#ff2e4c`) vs `0.0°` clash in KATANAview PR #3940 and Neon Sci-Fi. Applied `#38bdf8 / #d99b52 / #ff2e4c` consistently across Round 2, all 6 specimens, figures, and Chapter 9.

---

## 3. Low-Severity Polish Items (`L1–L5`) & Verified Resolutions

- **`L1` (SAVOIAS Citation Consistency)**: Standardized to `Saraee, E., Jalal, M., & Betke, M. (2020), arXiv:1810.01771, https://github.com/esaraee/Savoias-Dataset` across `README.md` and `round1_results.md` (removing inconsistent journal label).
- **`L2` (`C2` Scope Boundary Disclosure)**: Explicitly stated in Section 2.1, Section 4.2, and `round1_results.md` that the Weber–Bouma finite scaffolding optimum ($n^* \in [6.41, 11.22]$) governs static/ambient global readouts and relaxes under active hover crosshairs or sequential DOM ladders.
- **`L3` (Explicit Evidence-Modality Tags in Chapter 9)**: Tagged every ROI table entry and detailed recommendation in `README.md` Chapter 9 with `[真人数据]`, `[真实市场数据]`, `[真实浏览器实测]`, `[形式化凸优化]`, `[心理物理计算]`, or `[仿真/合成观察者模型]`.
- **`L4` (Dual-Fault & High-Res Preview Consistency)**: Regenerated and visually audited all 5 publication figures (`assets/fig1..5.{png,svg}`) plus refreshed `assets/specimen_01_parameter_map.png`, `assets/specimen_03_position_stoploss.png`, `assets/specimen_05_dual_fault_active.png`, and `assets/specimen_06_unified_workbench.png` with the conserved CVD palette.
- **`L5` (Repository & Offline Integrity Hygiene)**: Confirmed zero external network calls/CDNs in `specimens/*.html`, zero credentials or account strings, zero local/sandbox paths, and zero KATANAview product-code edits.
