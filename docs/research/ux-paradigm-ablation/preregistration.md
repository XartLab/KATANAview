# Pre-Registration Protocol — Topic G: Cross-Product Frontend Design Ablation & Layered Neuro-Ecological Paradigm (LNEP)

- **Study ID**: `KATANAview-Topic-G-2027-01`
- **Target Codebase Snapshot**: `XartLab/KATANAview` (`origin/main@37753e7544ccc0e3691d8c579684fa2e76d0c286`)
- **Pre-Registration Freeze Timestamp**: `2027-01-02T01:05:00-08:00`
- **Epistemic Labeling Rule**: All results MUST be strictly tagged as one of:
  - `[真实源码静态实测]` (deterministic static AST/text measurements over `src/` and `docs/parity/`)
  - `[真实市场微结构激励]` (empirical Binance `aggTrades` / `bookDepth` event arrival rates from `2025-12-01` calm vs `2024-08-05` crash)
  - `[公开文献实证参数]` (parameters bounded by verified peer-reviewed studies with DOIs)
  - `[计算神经认知仿真]` (Monte Carlo neuro-cognitive model outputs; **never** presented as human subject trials)

## 1. Research Questions

- **RQ1 (Frontend Architecture & Guidance Flaws)**: What measurable functional, logical, information-architecture, and layer-guidance flaws exist in KATANAview's current frontend (`src/panels/`, `src/shell/`, `src/workspace/`), specifically regarding duplicate mental models, missing empty/error next-action guidance, and inconsistent execution confirmation gates?
- **RQ2 (ATAS Legacy Desktop vs TradingView Modern Web Decomposition)**: Across the 1,856 cataloged parity items (`docs/parity/atas-x.md` 1,023 rows + `docs/parity/tradingview.md` 833 rows), how cleanly can **domain information depth** (ATAS strength) be separated from **1990s desktop UI debt** (MDI windows, flat property grids, hard borders, raw tick flicker) via a 4-quadrant disposition matrix?
- **RQ3 (Neuro-Cognitive Failure Modes Under Real High-Frequency Market Streams)**: When driven by real Binance calm (`2025-12-01`) vs flash-crash (`2024-08-05`) tick arrival rates, how severely do visual crowding, unthrottled flicker capture, alarm cry-wolf habituation (`<20` false alarms/session), and stress-induced reflection/narrowing degrade P1 (ATAS Legacy), P2 (TradingView Modern), and P3 (KATANAview As-Is)?
- **RQ4 (Mechanism Ablation of the Proposed New UX Paradigm — LNEP)**: Under a unified **Layered Neuro-Ecological Paradigm (LNEP / 层阶神经生态范式)** built from 6 interdisciplinary mechanisms (`M1–M6`), what is the individual marginal contribution (Leave-One-Mechanism-Out ablation with 95% Monte Carlo CIs) of each mechanism?
- **RQ5 (Novice vs Expert Trade-Offs & Negative Results)**: Under what task conditions (e.g., ultra-trained scalper muscle memory or flat-screen simultaneous scan) does progressive disclosure or switching to LNEP incur measurable **expert switching cost** or lose to ATAS's flat high-density layout?

## 2. Four Compared UX Paradigms (Baselines & Proposal)

1. **`P1_ATAS_Legacy`**: Traditional 1990s/2000s Windows desktop orderflow paradigm — independent MDI windows, flat 25–40 item property-grid modals, always-visible 21-column DOM + hard grid borders, raw unthrottled tick-by-tick cell flashing, per-event unthrottled WAV audio alerts, minimal empty-state/onboarding guidance.
2. **`P2_TV_Modern`**: Modern Web progressive canvas paradigm (TradingView Supercharts) — unified frameless canvas, frosted translucent contextual dialogs, low visual clutter, strong top-left Guess-Scan-Confirm anchors and empty/onboarding hints, but lacks deep L2/DOM/Heatmap/orderflow density and unified multi-leg execution telemetry.
3. **`P3_KATANA_AsIs`**: Parameterized directly from Experiment 1's `[真实源码静态实测]` of `KATANAview` (`origin/main@37753e75`): hybrid 50-panel catalog with measured duplicate mental-model fragmentation, measured guidance coverage gaps, mixed confirmation surfaces, and partial link-bus adoption.
4. **`P4_LNEP_Full` (Proposed New Paradigm — Layered Neuro-Ecological Paradigm)**: Combines 6 orthogonal mechanisms grounded in cognitive neuroscience, visual psychophysics, neuroeconomics, and ecological interface design:
   - **`M1` (M/P Visual Pathway Decoupling & Perceptual Deadband)**: Reserve peripheral/Magnocellular channel exclusively for high-salience regime/risk anomalies (eliminate decorative/sub-threshold tick flicker via `200 ms` temporal dwell + `2.0 bps` visual deadband); protect foveal/Parvocellular channel with Bouma-compliant whitespace and zero hard interior gridlines.
   - **`M2` (SRK 3-Layer Progressive Disclosure + Spatial Rehearsal)**: Layer 1 (Skill / Direct Perception: `<=4` live semantic chunks), Layer 2 (Rule / Contextual Action: translucent inline popover + pre-trade risk preview), Layer 3 (Knowledge / Expert Config & Audit: collapsible drawer + FastTap-style spatially stable landmarks so novices rehearse expert motor paths).
   - **`M3` (Stress-Adaptive Cognitive Companding & Anti-Reflection Guard)**: Detect volatility/PnL-drawdown stress regimes; automatically attenuate volatile unrealized-PnL color/flicker (mitigating Lo/Singh autonomic activation), suppress secondary chrome, promote single-action risk-reduction affordances, and calibrate confirmation friction (block acute-stress loss-chasing / stop-widening while keeping emergency flatten 1-click).
   - **`M4` (Canonical Spatial-Anchor Unified Mental Model)**: Eliminate Oberauer representational interference and Zickerick interruption swap errors by collapsing duplicate panels (`backtest/`+`run-center/`, `dom/`+`order-book/`+`depth-chart/`, 5 tape views, 6 account/order/journal views) into spatially invariant canonical anchors on one unified state bus.
   - **`M5` (4-Layer Forward-Guidance Scaffolding)**: Enforce `(Current State -> Why/Precondition -> Single Primary Next Action)` across Workspace, Panel, Control, and Empty/Degraded/Error layers, aligned with Rasmussen's Decision-Ladder minimum information principle and Putkonen Guess-Scan-Confirm top-left anchoring.
   - **`M6` (Precision-Weighted Predictive Alerting & AVI Anti-Habituation)**: Replace binary raw-event beeps with 4-stage precision-weighted likelihood alerts carrying inline Alarm Validity Information (AVI), hard session false-alarm budgeting (`<20` false alarms/session), and automatic habituation decay protection.

## 3. Pre-Registered Falsifiable Hypotheses & Quantitative Pass/Fail Criteria

- **H1 (KATANAview Architectural Fragmentation & Guidance Deficit — `[真实源码静态实测]`)**:
  - *Prediction*: Static analysis of `src/panels/` (50 panel directories) will find (a) `>= 4` distinct overlapping functional families containing `>= 12` duplicate/fragmented panel directories, AND (b) `>= 30%` of panel directories lack explicit actionable next-step guidance in their empty/error/degraded states, AND (c) `>= 3` inconsistent order-entry/confirmation entry paths.
  - *Falsification*: Fails if duplicate panel count `< 12` OR unguided empty/error rate `< 30%` OR `< 3` divergent order-entry paths.

- **H2 (Separability of ATAS Depth from Legacy UI Debt — `[真实对齐表实证]`)**:
  - *Prediction*: Across the 1,023 ATAS X rows and 833 TradingView rows, `>= 45%` of ATAS X's currently unimplemented/partial high-priority orderflow & workspace rows belong to `Q1 (Keep Domain Depth + Modern Redesign)` or `Q3 (Fold into Expert L3 Layer)`, proving that blind visual cloning of ATAS desktop chrome is structurally unnecessary to achieve functional parity.
  - *Falsification*: Fails if `< 45%` of ATAS X unfinished rows separate cleanly into `Q1 + Q3`.

- **H3 (Real Flash-Crash Sensory & Alarm Collapse — `[真实市场激励 + 神经认知仿真]`)**:
  - *Prediction*: Under real `2024-08-05` Binance flash-crash tick streams vs `2025-12-01` calm streams, `P1_ATAS_Legacy` and `P3_KATANA_AsIs` will exceed both the `2.5 Hz` (`200 ms`) temporal crowding floor on `>= 70%` of active crash minutes AND breach the Song & Wolfe (`<20` false alarms/session) auditory cry-wolf threshold within `< 15` minutes of crash onset; `P4_LNEP_Full` (`M1 + M6`) will reduce sub-threshold visual flicker events by `>= 80%` and keep false-alarm load strictly `< 20/session` while preserving `>= 90%` true tail-event detection recall.
  - *Falsification*: Fails if crash crowding exceeds `< 70%` of minutes OR `P4` flicker reduction `< 80%` OR true tail recall `< 90%`.

- **H4 (Strict Multi-Objective Dominance of LNEP over P1–P3 — `[计算神经认知仿真]`)**:
  - *Prediction*: Across 6 canonical trading scenarios (`N = 2,000` Monte Carlo parameter draws), `P4_LNEP_Full` will achieve `>= 30%` lower composite Cognitive-Error Risk Index (CERI) than `P1_ATAS_Legacy` and `P3_KATANA_AsIs`, AND `>= 25%` higher Effective Information Throughput (EIT, bits/s of decision-relevant orderflow + risk state) than `P2_TV_Modern`, with 95% bootstrap/MC CIs strictly non-overlapping zero.
  - *Falsification*: Fails if CERI reduction `< 30%` vs `P1`/`P3` OR EIT gain `< 25%` vs `P2`.

- **H5 (Non-Redundancy of All 6 LNEP Mechanisms — LOMO Ablation)**:
  - *Prediction*: Removing each mechanism individually (`P4 - M_i`, `i = 1..6`) will degrade its primary target metric by `>= 10%` (95% CI excluding 0). Any mechanism contributing `< 5%` across all 6 scenarios will be explicitly flagged as **low-ROI / prune candidate** (negative results preserved without post-hoc threshold adjustment).
  - *Falsification*: Recorded per-mechanism (`supported` if `>= 10%`, `weak` if `5–10%`, `refuted/prune` if `< 5%`).

- **H6 (Honest Expert Switching-Cost & High-Density Scalper Boundary Condition)**:
  - *Prediction*: Consistent with Windhager et al. (2024) and Gutwin et al. (2014), for highly trained ATAS experts (`>= 500` prior hours) executing pure repetitive Skill-based DOM scalping in calm markets, `P4_LNEP_Full` will incur a positive **short-term transition latency penalty (`> 0%`)** during the first sessions and will NOT beat `P1_ATAS_Legacy` by `>= 15%` in raw calm-market click speed unless `M2` spatial-rehearsal landmarks and expert density preset are active.
  - *Falsification*: Fails if LNEP shows zero switching cost or unrealistic universal dominance across all user-expertise strata.

## 4. Non-Negotiable Constraints

1. **Zero edits to `packages/` or `src/`** in the research deliverable PR.
2. **Zero post-hoc modification** of hypotheses or pass/fail thresholds after scripts execute.
3. **Full negative-result transparency** and mandatory independent adversarial peer-reviewer audit prior to final delivery.
