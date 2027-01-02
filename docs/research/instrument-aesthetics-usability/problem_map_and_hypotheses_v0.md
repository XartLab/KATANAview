# Problem Map & Initial Hypothesis Pool (v0, N = 36 Falsifiable Hypotheses)

**Project F**: *Can Aesthetics and Usability Be the Same Thing? From Sci-Fi Instrument Language to a Formal Design Theory of Algorithmic Trading Instruments*
**Target System**: KATANAview (benchmarked against ATAS X unified multi-panel trading workstation)
**Baselines Referenced**:
1. 15-technique sci-fi instrument UI distillation (`endfield-instrument-ui-distill-2027-01.md`)
2. Topic E: Visual impression attribution & 22-metric ablation (KATANAview PR #3940)
3. Topic A: Cognitive usability model — KLM-GOMS / 2D Fitts / panel-identity SEEV / Ex-Gaussian ADHD (KATANAview PR #3927)

---

## 1. Cross-Disciplinary Problem Map

The central paradox is why real physical and mission-critical instruments (USGS topographic maps, Tanaka illuminated relief, aviation glass cockpits, NASA Open MCT consoles, Braun/Rams industrial hardware) evoke strong aesthetic admiration ("instrumentality" / 仪器感) while remaining brutally functional, whereas naively porting stylized sci-fi game HUD motifs into a trading workstation degrades execution accuracy, monitoring latency, and decision quality.

We decompose this problem across **9 scientific disciplines** and **5 structural axes**:

1. **Axis I — Ontological Ink Partition (Information Theory × Cartography × Computational Aesthetics)**
   - When does visual complexity signal *richness and craft* vs *clutter and cognitive overload*?
   - Can visual ink be formally partitioned beyond Tufte's binary (Data-Ink vs Chartjunk) into **State-Encoding Ink**, **Calibration-Scaffolding Ink**, and **Ornamental/Congestion Ink**?
2. **Axis II — Perception, Mediation & Trust Calibration (Cognitive Science × Statistics/Psychometrics)**
   - Is perceived "beauty" an independent causal force on usability and trust, or an epiphenomenon of structural clarity and low decoding entropy?
   - Under what conditions does instrument-like polish induce *calibrated trust* vs *dangerous over-trust / automation bias*?
3. **Axis III — Salience, Risk & Behavioral Decision Quality (Cybernetics × Financial Microstructure)**
   - How should scarce pre-attentive visual salience (especially high-chroma yellow/amber accents, luminous beams, and motion) be allocated across live market microstructure, open positions, stop-loss boundaries, and system faults?
   - When does high-salience feedback help detect tail risk vs trigger myopic loss aversion, disposition effect, and overtrading?
4. **Axis IV — Temporal Semantics & Prolonged Vigilance (Human Factors × Cognitive Science × Cartography)**
   - When does motion act as *causal explanation* (state-derivative, orderflow provenance, regime shift) vs *decorative latency* (staggering, smear, mosaic dissolve)?
   - How do dark-mode luminance polarity, rim lighting, and visual flicker affect prolonged multi-hour screen vigilance and high-volatility stress fatigue?
5. **Axis V — Data-Driven Generative Compilation under Hard Frame Budgets (Computer Graphics × Cybernetics × Microstructure)**
   - Can a single deterministic generative visual grammar compile the entire unified trading workbench directly from live state tensors (OHLCV, L2 depth, trade tape, position/stop-loss, risk envelope, feed-health heartbeat) without decorative asset pasting, while holding **p99 frame time ≤ 16.0 ms** under 5,000+ trades/sec market bursts?

```mermaid
flowchart TD
  D["Live Domain State Tensor: Market L2/Tape + Position/SL + Risk + Feed Health"] --> G["Generative Instrument Compiler (<=16ms/frame)"]
  G --> S["State-Encoding Ink (I > 0)"]
  G --> C["Calibration-Scaffolding Ink (I = 0, dH_decode < 0)"]
  G --> O["Ornamental/Congestion Ink (I = 0, dH_decode >= 0)"]
  S --> P["Perceptual Clarity & Pre-Attentive Encoding"]
  C --> P
  O --> CL["Crowding, Salience Hijack & Attention Capture"]
  P --> I["Quantified Instrumentality (I_inst)"]
  I --> T["Calibrated Trust & Low-Fatigue Vigilance"]
  CL --> B["Overtrading, Alert Blindness & Fatigue"]
  T --> U["Unified Aesthetics = Usability"]
```

---

## 2. Initial Pool of 36 Falsifiable Hypotheses (`H01–H36`)

Every hypothesis states a refutable empirical or formal prediction, its falsification criterion, its planned evidence modality, and its baseline linkage.

### Domain 1: Cognitive Science (`H01–H04`)

- **H01 (Clarity-Mediated Convergence)**: The positive correlation between perceived aesthetic order and usability/readability in data graphics is primarily mediated by low perceptual decoding effort (structural clarity), not raw visual minimalism; displays with higher data density remain rated as clear/readable when calibration scaffolding is present.
  - *Falsification*: On Ellemose & Elmqvist (2025) `N=639` human ratings & qualitative tags (`stimuliRatingsAndTags.json`), if calibration scaffolding (`Legend/description`, `Annotations`, `Single color background`) fails to reduce perceived complexity (partial $\beta \ge 0$ or $p \ge 0.05$) or fails to increase positive readability/clarity tag frequency after controlling for data series count.
  - *Modality*: `[真人数据]` (OSF VisComplexity `N=639`).
- **H02 (Chunking Over Flat Density)**: Grouping visual primitives into aligned multi-panel or small-multiple structures (`Small multiples`, `MCV`) increases perceived complexity strictly sub-linearly compared to superimposing multiple chart types or dual scales in the same coordinate frame (`Multiple chart types in one`, `Multiple scales for one axis`).
  - *Falsification*: On `N=639` human ratings, if `Small multiples` has a larger standardized complexity penalty than `Multiple chart types in one` or `Multiple scales for one axis` (with overlapping 95% bootstrap CIs favoring superimposition).
  - *Modality*: `[真人数据]` (OSF VisComplexity `N=639`).
- **H03 (Top-Left Anchor & Working-Memory Spillover)**: Occluding or cluttering the top-left Guess-Scan-Confirm anchor zone disproportionately degrades target-confirmation latency relative to equal-area clutter in peripheral zones, compounding the visual-competition penalty discovered in Topic A (`A01`/`A02`).
  - *Falsification*: Under formal SEEV + Guess-Scan-Confirm simulation calibrated to Putkonen et al. (2025) and Topic A parameters, if top-left occlusion produces $\le 1.1\times$ the latency penalty of equal-area bottom-right clutter across 1,000 Monte Carlo draws.
  - *Modality*: `[模型预测/仿真]` grounded in Topic A & Topic E real DOM data.
- **H04 (Over-Confidence Halo of Pseudo-Instrument Polish)**: High-craft sci-fi visual styling that lacks uncertainty/staleness encoding induces systematically miscalibrated trust (delayed fault detection and higher erroneous execution rate during silent feed staleness) compared to austere or uncertainty-explicit instrument displays.
  - *Falsification*: In a signal-detection / drift-diffusion model of stale-feed fault recognition calibrated to real Kraken/Binance tick gaps and literature automation-bias parameters, if explicit staleness degradation (`desaturation + dashed hatch + staleness counter`) fails to reduce stale-order error rate by $\ge 40\%$ relative to polished-static-looking stale displays.
  - *Modality*: `[模型预测/仿真]` + `[真实行情数据]` (real inter-tick gap distributions).

### Domain 2: Information Theory (`H05–H08`)

- **H05 (Tripartite Ink Decomposition Theorem — Refuting Binary Data-Ink)**: Partitioning display features into State-Encoding ($S$), Calibration-Scaffolding ($C$), and Ornamental/Conflict ($O$) predicts human perceived complexity significantly better (higher cross-validated $R^2$ and lower RMSE) than either low-level Shannon/Subband Entropy, Rosenholtz Feature Congestion, or a naive binary Tufte Data-Ink proxy (treating $C$ and $O$ identically as "non-data-ink").
  - *Falsification*: Across 10-fold CV on OSF VisComplexity (`N=639`), if the 3-class $(S, C, O)$ model fails to beat (a) Rosenholtz FC + Subband Entropy by $\Delta R^2 \ge 0.15$ AND (b) the collapsed binary $(S, C+O)$ model by $\Delta R^2 \ge 0.03$ ($p < 0.01$ paired bootstrap).
  - *Modality*: `[真人数据]` (OSF VisComplexity `N=639`) + `[形式化推导]`.
- **H06 (Conditional Decoding Entropy Reduction by Scaffolding)**: Formally, a non-data visual mark $m$ belongs to Calibration-Scaffolding iff $I(m; X_t) = 0$ and $H(X_t \mid M_{\text{state}}, m) < H(X_t \mid M_{\text{state}})$ under bounded-resolution human observer noise; removing $m$ increases decoding MSE even though pixel entropy drops.
  - *Falsification*: If formal channel-capacity / Gaussian-quantization analysis shows that adding zero-MI tick/grid marks never reduces finite-precision observer estimation MSE once crowding noise is included.
  - *Modality*: `[形式化推导]` + `[仿真]`.
- **H07 (Rate-Distortion Ceiling on Information Density)**: For a fixed viewport area and perceptual bandwidth $R_{\max}$, increasing state variables per unit area initially improves Instrumentality (rising $I(M; X_t)$) until crowding noise causes mutual information to saturate and invert (non-monotonic inverted-U in usable information rate).
  - *Falsification*: On SAVOIAS Visualizations (`N=200`) and OSF VisComplexity (`N=639`), if perceived complexity / clutter shows no non-linear or saturation regime with respect to feature density and color count, or if unconstrained pixel entropy monotonically predicts human readability.
  - *Modality*: `[真人数据]` (SAVOIAS `N=200` + OSF `N=639`) + `[形式化推导]`.
- **H08 (Pixel Entropy Inversion on Dense Instruments)**: Pure image-level Shannon entropy, Haar subband entropy, and Feature Congestion systematically confound *structured multi-channel state density* with *unstructured visual noise*, causing negative or near-zero predictive validity on high-density trading interfaces (generalizing Topic E's $d = -0.9622$ result to external visualization benchmarks).
  - *Falsification*: If raw pixel entropy / subband entropy / Feature Congestion achieves $r \ge 0.50$ on OSF VisComplexity (`N=639`) OR maintains positive separation ($d > 0$) between clean dense instruments and noisy/defective layouts on our generated benchmark suite.
  - *Modality*: `[真人数据]` (OSF `N=639` + SAVOIAS `N=200`) + `[真实浏览器渲染实测]`.

### Domain 3: Cartography (`H09–H12`)

- **H09 (Index-Contour Hierarchy Over Uniform Gridlines)**: Applying USGS-style 5:1 index-to-intermediate contour weighting on 2D parameter optimization surfaces and orderbook liquidity terrain reduces visual edge clutter by $\ge 25\%$ while preserving identical elevation/Sharpe quantization resolution compared to uniform-weight contour lines.
  - *Falsification*: Measured on real 2D strategy parameter landscapes computed from 4 days of BTCUSDT 1s data, if 5:1 index-weighted contours fail to lower pixel edge density (`D_edge`) or Feature Congestion (`FC`) by $\ge 15\%$ at equal quantization RMSE.
  - *Modality*: `[真实行情数据]` + `[真实浏览器渲染实测]`.
- **H10 (Tanaka Illuminated Relief vs Classic Contours — Edge-Case Refutation)**: Tanaka directional rim-lighting (NW bright edge, SE dark edge) improves rapid peak-vs-trough polarity perception on smooth unimodal/bimodal parameter maps, **but degrades** legibility on high-frequency rough orderbook/microstructure surfaces where rapid slope reversals create bright/dark optical scintillation ("noisy" criticism by Imhof 1982).
  - *Falsification*: Computing spatial-frequency spectrum and local luminance contrast variance (`G_lum`, `FC`) across smooth parameter maps vs rough 1-second orderbook depth surfaces, if Tanaka illumination shows no significant roughness-by-method interaction (clutter increase on rough surfaces $< 1.5\times$ smooth surfaces).
  - *Modality*: `[真实行情数据]` + `[仿真/渲染实测]`.
- **H11 (Dissolve-Into-Black Asymmetric Information Loss — Refuting Endfield Technique #3)**: Endfield's "dissolve-into-black" terrain cutoff clips sub-threshold or negative-region gradients (e.g., underwater drawdown, negative Sharpe regions, thin bid liquidity vacuum), destroying critical tail-risk visibility in trading parameter maps and P&L contours.
  - *Falsification*: On real BTCUSDT parameter-surface sweeps containing negative-Sharpe / severe-drawdown cliff zones, if dissolve-into-black preserves $\ge 90\%$ of local gradient magnitude in negative-return danger zones (it should drop to near 0%, confirming critical information destruction).
  - *Modality*: `[真实行情数据]` + `[渲染实测]`.
- **H12 (Orthogonal Cartographic Visual Variables Beat Same-Channel Crowding)**: Encoding market microstructure dimensions (price = Y-position, time = X-position, liquidity = luminance/value, aggressive trade imbalance = hue, stop-loss = dashed structural line + tabular callout) across orthogonal Bertin channels sustains high information transfer without violating visual clarity, whereas overloading hue alone (e.g., Topic E's green-vs-blue bullish clash + multi-hue indicators) collapses discriminability.
  - *Falsification*: On OSF VisComplexity (`N=639`) encoding-primitive regressions (`vizCompl_encoding_primitives.csv`), if adding color count (`number of colours`) does not carry a steeper complexity penalty per encoded variable than orthogonal spatial/position encodings, OR if redundant shape+position encoding fails to improve separability.
  - *Modality*: `[真人数据]` (OSF `N=639`).

### Domain 4: Cybernetics & Control Theory (`H13–H16`)

- **H13 (Salience-Risk Alignment Principle — Core Normative Law)**: An instrument's visual hierarchy is cybernetically optimal iff the spatial/chromatic salience rank of every panel and glyph is monotonically aligned with its **marginal expected loss-per-second of delayed detection** ($R_i = \lambda_i \cdot L_i$, event hazard rate $\times$ severity). Any high-salience decorative element ($R_i = 0, S_i \gg 0$) acts as a control-loop disturbance.
  - *Falsification*: In a closed-loop trading supervisory control simulation on real BTCUSDT 1s streams (including drawdown breaches, stop-loss proximity, and simulated feed disconnects), if salience-risk aligned allocation fails to reduce expected tail-loss / time-to-intervention by $\ge 25\%$ vs static uniform salience or P&L-maximizing decorative salience.
  - *Modality*: `[真实行情数据]` + `[模型预测/仿真]`.
- **H14 (Ecological Configural Geometry Shifts Knowledge-Based to Skill-Based Control)**: Representing position, entry price, unrealized P&L, stop-loss distance, and liquidation/daily-risk limit as a single coupled **configural instrument geometry** (aligned linear/horizon scale where boundary breach creates an emergent geometric symmetry break) eliminates multi-number arithmetic compared to separate text boxes, reducing cognitive operators and error rate.
  - *Falsification*: Under KLM-GOMS / Working-Memory slot accounting (extending Topic A's validated framework), if a unified configural position-stop-risk gauge does not reduce working-memory peak chunks by $\ge 2$ slots (from $>4$ Cowan limit to $\le 3$) and assessment time by $\ge 30\%$.
  - *Modality*: `[模型预测/仿真]` (Topic A cognitive model extension).
- **H15 (Ashby Requisite Variety Bound on Minimalism)**: Removing display degrees of freedom below the requisite variety of the active market/execution state (e.g., hiding orderbook liquidity vacuum, strategy run state, or feed latency to pursue ultra-minimalist aesthetics) increases unobservable-state control failure rate monotonically.
  - *Falsification*: On real BTCUSDT volatile days (`2025-12-05`, `2026-03-10`) with injected execution/feed anomalies, if an ultra-minimalist chart-only display achieves equal or lower undetected-regime-failure loss than a requisite-variety instrument strip.
  - *Modality*: `[真实行情数据]` + `[仿真]`.
- **H16 (Single-Hue Actionable Reservation Law — Testing Endfield Technique #11)**: Reserving high-luminance high-chroma accent (e.g., signal yellow `#F5D800` or amber) **exclusively** for the single highest-priority active state / actionable threshold (pop-out target uniqueness in Guided Search) maximizes anomaly pop-out speed; reusing the same accent for decorative headers, static borders, or promotional banners destroys pre-attentive pop-out (turning $O(1)$ feature search into $O(N)$ conjunction search).
  - *Falsification*: Computing spectral-residual / CIELAB local contrast pop-out ratio (`S_target / S_distractor`) on real rendered workbench screens, if adding 3–6 decorative accent strips/badges reduces target salience ratio by $< 30\%$.
  - *Modality*: `[真实浏览器渲染实测]` + `[仿真]`.

### Domain 5: Human Factors & Ergonomics (`H17–H20`)

- **H17 (Dark-Mode Halation & Contrast Envelope Under Prolonged Vigilance)**: Pure black (`#000000`) backgrounds paired with pure white (`#FFFFFF`) or neon-glow thin lines (common in sci-fi HUDs) create excessive local luminance contrast ratio (`> 18:1`) and pupil-accommodation strain during multi-hour trading, whereas calibrated low-glare charcoal grounds (`#0E1116`–`#141820`) with tiered contrast bands (`7:1–11:1` primary telemetry, `4.5:1` secondary labels, `1.5:1–2.5:1` structural grid) preserve legibility while cutting cumulative luminance-variance fatigue load.
  - *Falsification*: Evaluating WCAG/APCA contrast compliance + local luminance contrast energy across rendered dark-mode schemes (`#000` neon sci-fi vs calibrated charcoal instrument vs light paper theme), if calibrated charcoal fails to satisfy WCAG AA/AAA for all telemetry while reducing high-contrast glare energy by $\ge 25\%$.
  - *Modality*: `[真实浏览器渲染实测]` + `[模型预测]` (anchored in Ren 2022 / Morillo 2025 / WCAG-APCA).
- **H18 (Motion-Induced Vigilance Decay vs Causal State Transitions)**: Continuous high-frequency ambient motion (pulsing glows, ticking decorative radars, unsynchronized flickering orderbook rows at 60 Hz) accelerates perceptual habituation and Time-on-Task vigilance decrement, whereas **deadband-quantized / event-driven causal updates** (moving only when state crosses a meaningful $\Delta$ threshold) cut total screen pixel-flux by $> 70\%$ while preserving $100\%$ of decision-relevant events.
  - *Falsification*: Measured on real 1-second BTCUSDT streams (`2025-12-05` volatile vs `2026-08-05` calm), if deadband/causal update throttling fails to cut inter-frame visual flux by $\ge 50\%$ at $< 1$ bps price distortion.
  - *Modality*: `[真实行情数据]` + `[真实浏览器渲染实测]`.
- **H19 (Staggered & Block-Mosaic Transitions Hurt Live Tracking — Refuting Endfield Techniques #9 & #10)**: Applying staggered row cascades or block-mosaic dissolve transitions to frequent live data updates (orderbook ladder, positions, version diffs) breaks Gestalt Common Fate (Chevalier et al. 2014) and introduces artificial display lag exceeding human change-detection thresholds during real market bursts.
  - *Falsification*: Simulating real BTCUSDT burst intervals (`max 5,390 trades/s` on `2025-12-05`), if a 150–300 ms staggered/mosaic transition completes before the next significant price/state update in $\ge 90\%$ of volatile intervals without temporal aliasing.
  - *Modality*: `[真实行情数据]` + `[仿真]`.
- **H20 (Multi-Channel Redundant Fault Signaling Under High Stress)**: Under high stress and visual fatigue (narrowed attentional tunnel / reduced peripheral sensitivity), encoding critical faults (data feed disconnect, risk breach) solely via a subtle color swap fails peripheral detection, whereas **redundant channel degradation** (global desaturation of stale canvas + diagonal hazard lattice overlay + explicit top-anchor staleness timer + monotone border lock) survives color-deficiency and peripheral tunneling.
  - *Falsification*: Testing simulated deuteranopia/protanopia + peripheral Gaussian blur + spectral-residual saliency on rendered disconnect states, if redundant degradation fails to achieve $\ge 2\times$ higher state-change discriminability ($\Delta E_{2000}$ and structural contrast shift) than color-only badge indicators.
  - *Modality*: `[真实浏览器渲染实测]` (color-vision & peripheral-blur simulation on real rendered frames).

### Domain 6: Statistics & Psychometrics (`H21–H24`)

- **H21 (Predictive Validity of a Quantified Instrumentality Index $I_{\text{inst}}$)**: A composite, parameter-parsimonious **Instrumentality Index ($I_{\text{inst}}$)** combining (1) Calibration-Normalized Signal Density, (2) Structural Organization / Non-Overlapping Hierarchy, (3) Chromatic Discipline (hue economy + zero semantic clash), and (4) Primary-Focal Salience Concentration predicts both human perceived simplicity/clarity ratings (OSF `N=639`, SAVOIAS `N=200`) AND cleanly separates clean trading instruments from defective/sci-fi-skinned layouts (Topic E + Project F rendered suite) without inverting on dense orderflow layouts.
  - *Falsification*: If $I_{\text{inst}}$ fails to achieve (a) out-of-sample CV $r \ge 0.55$ on OSF `N=639` structural features (or beats Rosenholtz FC by $\Delta r \ge 0.20$ on SAVOIAS `N=200` pixels), OR (b) ROC AUC $< 0.95$ / fails zero-false-positive separation on dense orderflow instruments vs fake-instrument/defective screens.
  - *Modality*: `[真人数据]` (OSF `N=639` + SAVOIAS `N=200`) + `[真实浏览器渲染实测]`.
- **H22 (Inter-Rater Uncertainty & Noise Ceiling of Perceived Complexity/Aesthetics)**: Individual human judgments of visualization complexity exhibit substantial inter-rater variance (`score_SD` in OSF `N=639`), imposing a quantifiable psychometric noise ceiling ($r_{\max} < 1.0$) beyond which any deterministic visual metric cannot improve; furthermore, ambiguous/ornamental charts have *higher* inter-rater disagreement (`score_SD`) than structurally well-calibrated charts.
  - *Falsification*: Computing split-half reliability / Spearman-Brown noise ceiling on OSF raw rater data (`stimuliRatings.json`) and regressing `score_SD` on ornamental vs calibration features, if `score_SD` shows no systematic structure ($p \ge 0.05$).
  - *Modality*: `[真人数据]` (OSF `N=639` raw rater distributions).
- **H23 (Scale-Invariance & Metric Robustness Across Resolutions and Regimes)**: Valid instrumentality metrics must exhibit low test-retest variance ($\text{CV} < 5\%$) across market volatility regimes (calm vs crash ticks) and standard desktop viewports (`1440x900`, `1600x950`, `1920x1080`) when layout grammar is unchanged, so that noisy market movement does not falsely trigger aesthetic regression alerts.
  - *Falsification*: Rendering our generative workbench across 4 real BTCUSDT market regimes $\times$ 3 viewports in headless Chromium, if any core $I_{\text{inst}}$ sub-metric has cross-regime CV $> 10\%$ on an invariant healthy layout.
  - *Modality*: `[真实行情数据]` + `[真实浏览器渲染实测]`.
- **H24 (Weight-Sensitivity & Leave-One-Out Stability of $I_{\text{inst}}$)**: Rankings produced by $I_{\text{inst}}$ across candidate instrument designs (Minimalist, Classic Trading, Sci-Fi Skinned/Fake Instrument, Generative Data-Driven Instrument, Defective Default) remain stable (mean Spearman $\bar{\rho} \ge 0.85$) under Dirichlet weight perturbations and leave-one-component-out ablations.
  - *Falsification*: Across 2,000 Dirichlet weight draws and leave-one-component-out ablations, if $\bar{\rho} < 0.85$ or if Fake-Instrument outranks Generative Data-Driven Instrument in $> 5\%$ of draws.
  - *Modality*: `[真实浏览器渲染实测]` + `[统计消融/敏感性分析]`.

### Domain 7: Computer Graphics & Real-Time Systems (`H25–H28`)

- **H25 (Sub-16ms Deterministic Generative Rendering Under Burst Load)**: A unified data-driven Canvas 2D / offscreen-layer generative instrument compiler (static calibration layer cached on resize + dynamic state layer redrawn incrementally via ring buffers and dirty-rect culling) renders all 6 trading workbench modules simultaneously at **p99 frame time $\le 16.0\text{ ms}$** (60 FPS) even when replaying real peak-burst BTCUSDT 1s/tick streams (`5,390 trades/s`) and 500-level Kraken depth books.
  - *Falsification*: Measured in real headless Chromium (`chromium-headless-shell-1194`) over $\ge 600$ continuous frames across all 6 specimens and the full unified workbench, if p99 JS+Canvas frame time exceeds `16.0 ms` on single-thread CPU rendering.
  - *Modality*: `[真实代码+浏览器实测]` + `[真实行情数据]`.
- **H26 (Static-Calibration vs Dynamic-State Layer Caching Speedup)**: Separating Calibration-Scaffolding Ink (grids, tick rulers, index contours, structural hairlines) onto a cached offscreen canvas/bitmap from State-Encoding Ink (live candles, depth bars, position beam, stop-loss cursor) yields $\ge 2.0\times$ frame-time speedup over naive full-scene redraw—showing that our **Tripartite Ink Decomposition is simultaneously a perceptual theory AND a graphics-rendering optimization**.
  - *Falsification*: A/B benchmarking cached-layer vs naive full-redraw across 600 frames in headless Chromium, if median or p95 speedup is $< 1.5\times$.
  - *Modality*: `[真实代码+浏览器实测]`.
- **H27 (Procedural Contour/Terrain Extraction Cost Bound)**: Marching-squares iso-contour extraction + index-contour weighting on a $64 \times 64$ strategy parameter surface completes in $\le 4.0\text{ ms}$ in pure JavaScript (well inside the 16 ms interactive drag budget), enabling real-time parameter-map exploration without pre-baked raster textures.
  - *Falsification*: Benchmarking marching-squares extraction + Canvas rendering across grids from $32^2$ to $128^2$ in headless Chromium/Node/Python, if $64 \times 64$ exceeds `4.0 ms` p95.
  - *Modality*: `[真实代码+浏览器实测]`.
- **H28 (Vector-Procedural Aesthetics Eliminates Asset Bloat & Resolution Drift)**: Generating instrument aesthetics (ticks, index contours, hazard lattices, tabular telemetry, rim highlights) purely from mathematical state-to-geometry rules produces identical visual sharpness across DPR `1x`/`2x` and arbitrary panel aspect ratios with zero image/font/sprite dependencies, whereas bitmap/ornamental HUD skins distort under panel docking and resize.
  - *Falsification*: Measuring pixel clipping, alignment error, and contrast preservation across 3 viewport sizes (`1280x720`, `1600x950`, `1920x1080`) on our generative specimens, if any specimen exhibits $> 0$ hard text/control clips or contrast drops below WCAG AA.
  - *Modality*: `[真实代码+浏览器实测]`.

### Domain 8: Computational Aesthetics (`H29–H32`)

- **H29 (Birkhoff Order-to-Complexity Ratio Generalized to Information-to-Congestion)**: Classical Birkhoff aesthetic measure $M = O / C$ fails on data interfaces when $C$ is raw pixel complexity; redefining $O$ as **Calibration-Aligned Structural Order** (grid alignment, typographic hierarchy, hue discipline, non-overlap) and $C$ as **Residual Ornamental Congestion** (visual clutter unexplained by encoded state) yields a strong predictor of human positive clarity/aesthetic tags.
  - *Falsification*: On OSF `N=639` human qualitative tags (`stimuliRatingsAndTags.json`), if positive aesthetic/clarity tags (`easy to read`, `clear`, `good colour`, `clean`, `nice`, `well organized`) are not significantly predicted (AUC $< 0.65$ or $p \ge 0.01$) by high Structural Order + low Ornamental Congestion after controlling for data series count.
  - *Modality*: `[真人数据]` (OSF `N=639` ratings & tags).
- **H30 (Diagnostic Separation of "True Instrument" vs "Fake Sci-Fi Skin" vs "Default Clutter")**: Low-level aesthetic/symmetry metrics (`B_Ngo`, `Sym_Ngo`, `FC`, `D_edge`) fail to distinguish True Data-Driven Instruments from Fake Sci-Fi Skins (same dark palette, high edge density, thin lines), whereas our **Information-Coupled Ink Ratio** (fraction of visual energy carrying nonzero state MI or conditional calibration gain) cleanly separates them with large effect size ($d > 2.0$).
  - *Falsification*: Generating paired controlled variants of the exact same trading state (True Instrument vs Fake Sci-Fi Skin with decorative crosshairs/rings/glow/mosaic vs Unstructured Clutter) and scoring them with both classic pixel metrics and our Information-Coupled metric; falsified if classic metrics already separate them equally well or if our metric fails to achieve $d > 2.0$.
  - *Modality*: `[真实浏览器渲染实测]` + `[受控对照实验]`.
- **H31 (Chromatic Economy & Semantic Orthogonality Bound)**: Increasing distinct color hues beyond 4–5 semantic roles increases perceived visual complexity monotonically and degrades readability tags, even when data series count is held constant (generalizing Topic E's green-vs-blue clash finding).
  - *Falsification*: On OSF `N=639`, if `number of colours` has $\beta \le 0$ or $p \ge 0.05$ on human `score_avg` after controlling for `Number of data series`, `Chart type`, and `MCV`.
  - *Modality*: `[真人数据]` (OSF `N=639`).
- **H32 (MAYAs / Typicality-Novelty Tension in Trading Instruments)**: Extreme visual novelty (unfamiliar radial gauges, tilted axes, non-standard spatial metaphors like Endfield circular rings without numeric readouts) reduces decoding accuracy relative to familiar orthogonal Cartesian/ladder conventions, even if rated more "sci-fi"; instrument aesthetics should innovate via *precision rendering of familiar spatial invariants* (MAYA: Most Advanced, Yet Acceptable).
  - *Falsification*: On OSF `N=639`, if non-Cartesian / radial / 3D / exotic chart forms do not show higher perceived complexity or higher rater disagreement (`score_SD`) than standard Cartesian / bar / line forms at matched data series count.
  - *Modality*: `[真人数据]` (OSF `N=639`).

### Domain 9: Financial Market Microstructure & Behavioral Finance (`H33–H36`)

- **H33 (Salient P&L Framing vs Risk-Envelope Framing — Behavioral Trading Simulation)**: Highlighting noisy short-term unrealized P&L fluctuations with high-chroma pulsing cues amplifies disposition-effect premature profit-taking and panic stop-outs on real 1-second BTCUSDT volatility, whereas framing the primary visual salience around **structural risk distance (stop-loss margin, volatility-normalized drawdown, liquidity-adjusted slippage)** improves risk-adjusted trading outcomes (higher Sharpe, lower turnover/fee drag).
  - *Falsification*: Running a behavioral trading agent (Prospect Theory / Frydman-Wang salience-weighted decision rule) across all 4 real BTCUSDT 1s days (`345,600` seconds), if Risk-Envelope salience framing fails to reduce excess turnover by $\ge 20\%$ or fails to improve net-of-fee risk-adjusted return over P&L-salience framing across sensitivity sweeps of prospect-theory parameters.
  - *Modality*: `[真实行情数据]` + `[行为仿真/模型预测]`.
- **H34 (Microstructure Liquidity-Vacuum Visibility Prevents Slippage Surprises)**: Encoding L2 orderbook cumulative depth and local book thinness (liquidity vacuum hazard lattice) directly onto the price-scale axis alongside stop-loss ticks enables immediate visual detection of expected market-order slippage (`> 5 bps` vs `< 1 bps`), whereas standard candlestick-only charts hide orderbook fragility completely.
  - *Falsification*: Analyzing real Kraken 500-level depth books (`XBTUSD`, `ETHUSD`) and real BTCUSDT 1s volume bursts, if market-impact slippage for realistic algorithmic order sizes is invariant across local depth profiles (making liquidity-vacuum encoding uninformative, i.e., variance of expected slippage $< 10\%$).
  - *Modality*: `[真实行情数据]` (Kraken 500-level depth + Binance 1s bursts).
- **H35 (Regime-Adaptive Visual Grammar — Volatility-Driven Information Compression)**: Because real crypto microstructure exhibits heavy-tailed trade-rate bursts (`27.8` mean trades/s vs `5,390` peak trades/s — a `~194x` dynamic range!), a static visual encoding either looks barren in calm regimes or turns into unreadable flicker in crash regimes; a **regime-adaptive generative grammar** (automatically compressing micro-ticks into aggregated footprint/horizon bands and escalating risk-envelope luminance as realized volatility spikes) stabilizes perceptual load across regimes.
  - *Falsification*: Evaluating frame-to-frame visual entropy and readable-signal fraction across all 4 real BTCUSDT days (`ann_vol` 22.1% to 53.2%), if regime-adaptive compression fails to reduce cross-regime visual-load variance by $\ge 40\%$ compared to fixed-parameter rendering.
  - *Modality*: `[真实行情数据]` + `[真实代码/仿真]`.
- **H36 (Unified Multi-Panel State Coupling Eliminates Cross-Panel Split-Attention Latency)**: Coupling all 6 trading views (Parameter Map, Version History, Position/Stop-Loss Scale, Risk Thresholds, Feed-Health Monitor, Unified Workbench) to a single reactive state graph with synchronized cross-panel cursor/highlight rays (Endfield's single current-position light beam, generalized across panels) eliminates manual mental cross-referencing between chart, DOM, position, and risk limits without increasing static visual clutter.
  - *Falsification*: Measuring both structural clutter ($I_{\text{inst}}$) and cognitive cross-reference time (Topic A KLM+SEEV extension) with vs without synchronized single-beam state coupling, if clutter increases by $> 5\%$ or cross-panel lookup latency drops by $< 20\%$.
  - *Modality*: `[真实代码+浏览器实测]` + `[模型预测]`.
