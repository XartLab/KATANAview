# Hypothesis Ledger & Pairwise Debate Synthesis (H01–H36 → C1–C12)

This ledger records the full evolutionary lineage of all **36 initial cross-disciplinary falsifiable hypotheses (`H01–H36`)** across 9 disciplines after three independent adversarial subagent debate panels (`Debater A: Cognitive/Aesthetics/Human-Factors`, `Debater B: InfoTheory/Cartography/Cybernetics`, `Debater C: Statistics/Graphics/Microstructure`).

## 1. Summary of Debate Pruning, Merging & Mutation

| Outcome | Count | IDs |
| :--- | :---: | :--- |
| **Initial Pool** | 36 | `H01–H36` (4 per discipline across 9 disciplines) |
| **Eliminated** | 5 | `H03` (inverted spatial prior & simulation tautology), `H11` (zero-clipping gradient tautology), `H19` (trivial Nyquist arithmetic restating Chevalier 2014), `H27` (trivial 1987 marching-squares check), `H28` (vector-vs-bitmap tautology) |
| **Merged** | 7 | `H29 → H01*`, `H08 → H05*`, `H16 → H13*`, `H31 → H12*`, `H23 & H24 → H21*`, `H25 → H26*` |
| **Mutated / Kept Core** | 24 → 12 Core Pillars (`C1–C12`) | Includes 2 cross-clash emergent laws (`H-NEW-1` Perceptual Dynamic-Range Conservation, `H-NEW-2` Decoupled Liveness–Volatility Deadband) |

## 2. Seven Binding Anti-Leakage & Methodological Rules (`AL-1`–`AL-7`)

1. **AL-1 (Zero Oracle Tagging)**: Black-box evaluators (`C5`) are barred from reading internal DOM classes, renderer layer flags, or semantic tags. State vs. Calibration vs. Ornamental separation must operate purely via external **State-Perturbation**, **Frozen-State Temporal Replay**, and **Static Region-Ablation**.
2. **AL-2 (Frozen Feature Space & Cross-Dataset Hygiene)**: Freeze image-level predictors before testing; evaluate via nested CV on **both** `OSF VisComplexity (N=639)` and `SAVOIAS Visualizations (N=200)` (`AND`, no `OR` escape hatch), plus zero-shot transfer and Topic E comparison.
3. **AL-3 (Bounded-Scale Dispersion Control)**: Any test on Likert inter-rater standard deviation (`score_SD` on `[1,10]`) must control for mean-variance mechanical curvature ($\mu$, $\mu^2$) and per-stimulus rater count ($k_i$).
4. **AL-4 (Family-Wise FDR Control)**: Apply Benjamini–Hochberg FDR ($q < 0.05$) across all confirmatory regressions sharing `OSF VisComplexity (N=639)`.
5. **AL-5 (Raster-Flushed & Autoscale-Invalidated Graphics Benchmarks)**: Measure actual raster-committed frame times (not un-flushed JS draw enqueueing) in real headless Chromium under live rolling X-scroll and Y-autoscale invalidation, across 3 arms: **Tripartite Cached** vs. **Naive Full-Redraw** vs. **Sci-Fi Ornamental ($O$-tax)**.
6. **AL-6 (Strict Online Causality)**: Regime-adaptive compression must compute volatility/activity strictly from causal trailing EWMA windows (no full-day lookahead), bounded by a $\ge 95\%$ critical-event recall floor.
7. **AL-7 (Non-Tautological Behavioral Simulation)**: Lock behavioral utility parameters to published literature (Tversky & Kahneman 1992; Frydman & Wang 2020), decouple Prospect-Theory Disposition from Myopic Loss Aversion Panic, verify a **zero-fee martingale null** ($|t|<1.96$), sweep fees $0\text{–}10\text{ bps}$, and explicitly test pre-registered **negative regimes** where Risk-Envelope framing underperforms.

---

## 3. Complete Traceability Table (`H01–H36`)

| v0 ID | Discipline | Debate Verdict | Target Core ID | Key Flaw Caught / Transformation |
| :---: | :--- | :---: | :---: | :--- |
| `H01` | Cognitive Sci | `MUTATE` | `C3` | No objective usability DV in OSF; split tags into **Functional Clarity** vs **Hedonic Aesthetics**; absorb `H29`. |
| `H02` | Cognitive Sci | `MUTATE` | `C3` | Separate homogeneous `Small multiples` from heterogeneous `MCV`; test `layout × log(series)` interaction slope. |
| `H03` | Cognitive Sci | `ELIMINATE` | — | Simulation tautology + inverted spatial prior on right-edge live trading charts; folded into SEEV $E \cdot V$ in `C7`. |
| `H04` | Cognitive Sci | `MUTATE` | `C11` | Parameterized DDM alarm-vs-no-alarm tautology; converted to real-data Bayes silent-freeze lag $\tau_{99}(\text{regime})$. |
| `H05` | Info Theory | `MUTATE` | `C1` | Fixed $O_{\text{orn}}$ vs $O_{\text{int}}$ contradiction; pre-registered a priori feature partition + random-split permutation null; absorbs `H08`. |
| `H06` | Info Theory | `MUTATE` | `C2` | Fixed DPI static-mark impossibility & auto-scale leakage via noisy observer channel + gauge-conditioned independence $\mathcal{G}_t$ + unique convex $n^*$. |
| `H07` | Info Theory | `MUTATE` | `C2` | Derived crowding-limited interference-channel capacity $C_{\text{eff}}(k^*)$ with analytical inverted-U; paired with `H15` as Feasible Corridor. |
| `H08` | Info Theory | `MERGE` | `C1` | Absorbed into `C1` as State-Blind Pixel-Metric Impossibility / Sign-Inversion Corollary. |
| `H09` | Cartography | `MUTATE` | `C6` | Fixed trivial fade-reduces-`D_edge` tautology; reframed as hierarchical multi-scale scaffolding ($C_{\text{coarse}} \oplus C_{\text{fine}}$) on smooth $C^1$ surfaces. |
| `H10` | Cartography | `MUTATE` | `C6` | Added quantitative roughness $\eta_{\text{HF}}$, dark-mode luminance-floor clipping check, and strict Difference-in-Differences (Method $\times$ Roughness). |
| `H11` | Cartography | `ELIMINATE` | — | Hard zero-clipping yields $\nabla \equiv 0$ tautology; non-trivial Panter–Dite asymmetric left-tail companding subsumed in `C6`/`C7`. |
| `H12` | Cartography | `MUTATE` | `C3, C6` | Exposed Helmholtz–Kohlrausch luminance/hue crosstalk; reframed as Garner-separable OkLCH MIMO channel allocation; absorbs `H31`. |
| `H13` | Cybernetics | `MUTATE` | `C7` | Fixed dimensional error via controllable risk weight $W_i = \lambda_i \eta_i \dot{L}_i$; derived exact closed-form KKT optimum; absorbs `H16`. |
| `H14` | Cybernetics | `KEEP-CORE` | `C7` | Retained as Sufficient-Statistic Geometric Homomorphism resolving the `H07`–`H15` corridor; added risk-normalized gauge & scale-collapse check. |
| `H15` | Cybernetics | `MUTATE` | `C2, C7` | Replaced raw market entropy with Control-Relevant Disturbance Variety $V_{\text{ctrl}}$; upgraded to 3-arm test (Minimalist vs Compressed vs Raw Overload). |
| `H16` | Cybernetics | `MERGE` | `C7` | Broke under dual simultaneous faults; absorbed into `C7` as $\le 2$-tier OkLCH alert band + causal root-fault suppression. |
| `H17` | Human Factors | `MUTATE` | `C10` | Upgraded from static contrast arithmetic to veiling-glare-conditioned APCA $L^c$ bounds (`0%, 2%, 5%` glare) + positive-polarity daylight boundary; fused into `H-NEW-1`. |
| `H18` | Human Factors | `MUTATE` | `C11` | Fixed 0-bps liquidity-vacuum blindness & silent-freeze ambiguity; fused with `H04*` and `H35*` into `H-NEW-2` Decoupled Liveness–Volatility Deadband. |
| `H19` | Human Factors | `ELIMINATE` | — | Trivial Nyquist inequality restating Chevalier (2014); surviving $T_{\text{anim}}=0$ for $\tau<1\text{ s}$ folded into `C11`. |
| `H20` | Human Factors | `MUTATE` | `C10` | Fixed rigged global-vs-dot baseline & interior lattice occlusion; requires area-matched $\ge 2.5\times$ CVD + $12^\circ$-blur SNR + interior $|L^c|\ge 60$. |
| `H21` | Statistics | `MUTATE` | `C4` | Unified frozen feature space across OSF & SAVOIAS (`AND`), psychometric noise-ceiling normalization, absorbs `H23` & `H24`. |
| `H22` | Statistics | `MUTATE` | `C3` | Added split-half/ICC $r_{\max}$ noise ceiling and mean-adjusted dispersion control ($\mu, \mu^2, k_i$ — AL-3). |
| `H23` | Statistics | `MERGE` | `C4, C11` | Viewport discriminative SNR ($\ge 5$) merged into `C4`/`C5`; cross-regime stability resolved in `C11`. |
| `H24` | Statistics | `MERGE` | `C4` | Replaced strawman 5-item ranking with Dirichlet ($\alpha=10$) weight stability & LOO non-redundancy on external human corpora (`OSF`, `SAVOIAS`). |
| `H25` | Graphics | `MERGE` | `C12` | Absorbed `p99 <= 16.0 ms` SLA into `C12` as the operational performance ceiling. |
| `H26` | Graphics | `MUTATE` | `C12` | Upgraded to **Tripartite Ink-to-Architecture Isomorphism**: raster-flushed timing, rolling autoscale invalidation ($\ge 80\%$ cache hit), 3-way ablation adding Sci-Fi $O$ tax. |
| `H27` | Graphics | `ELIMINATE` | — | Trivial $O(N)$ micro-benchmark on 3,969 cells; demoted to CI sanity check. |
| `H28` | Graphics | `ELIMINATE` | — | Vector-vs-bitmap tautology; demoted to release QA gate. |
| `H29` | Comp. Aesth. | `MERGE` | `C3` | Empty-canvas singularity ($C\to 0 \Rightarrow O/C \to \infty$); absorbed into `C3` with state-information floor. |
| `H30` | Comp. Aesth. | `MUTATE` | `C5` | Eliminated oracle-tag leakage (AL-1); iso-clutter matching ($\pm 5\%$ `D_edge`/`FC`/lum); strictly black-box perturbation + frozen-state replay separation. |
| `H31` | Comp. Aesth. | `MERGE` | `C3` | Duplicate of `H12` on `OSF N=639`; merged with segmented 4–5 hue breakpoint test under FDR control. |
| `H32` | Comp. Aesth. | `MUTATE` | `C3` | Upgraded to **MAYA Double Dissociation** (clarity penalty & higher rater dispersion even within aesthetically praised exotic charts, carving out cyclic spatial isomorphism). |
| `H33` | Microstructure | `MUTATE` | `C8` | Removed fee-drag tautology & internal contradiction; separated PT-Disposition vs MLA-Panic, locked published params, added zero-fee martingale null & explicit negative regimes. |
| `H34` | Microstructure | `MUTATE` | `C9` | Moved depth-slippage variance to data precondition; tests quantized 3-tier price-axis discriminability ($\text{AUC}\ge 0.85, \Delta\text{AUC}\ge 0.25$) & p95 slippage cut net of delay. |
| `H35` | Microstructure | `MUTATE` | `C11` | Enforced strict online EWMA causality (no full-day lookahead), Schmitt hysteresis ($\le 2$ switches/min), and $\ge 95\%$ critical-event recall floor. |
| `H36` | Systems/Cog | `MUTATE` | `C12` | Restricted single-beam coupling strictly to coordinate-isomorphic panel groups (Price-Y vs Time-X), hover-gated ($\Delta I_{\text{inst}} \le 2\%$, burst flux overhead $\le 1\%$). |

---

## 4. Final 12 Pre-Registered Core Hypotheses (`C1–C12`) Mapped to Iterative Rounds

- **Round 1 (Real Human Perception Data + Formal Information-Theoretic Foundations)**: `C1` (Tripartite Ink vs Binary/Pixel), `C2` (Optimal Finite Scaffolding Theorem & Feasible Corridor), `C3` (Clarity vs Hedonic Split, MAYA Double Dissociation, Mean-Adjusted Dispersion & Noise Ceiling, Layout Scaling & Hue Breakpoint), `C4` (Cross-Dataset Image-Level Complexity & Instrumentality Generalization on `SAVOIAS N=200` + `OSF N=639`).
- **Round 2 (Real Market Microstructure, Cybernetic Control, Behavioral Trading, Cartography & Vigilance)**: `C6` (Hierarchical Contours, Tanaka DiD & Dark-Mode Clipping, Panter–Dite Companding), `C7` (Closed-Loop KKT Salience Allocation, 3-Arm Feasible Corridor & Configural Geometry), `C8` (Non-Tautological PT-Disposition vs MLA-Panic Trading Simulation on 345,600s BTCUSDT), `C9` (Kraken 500-Level Quantized Liquidity-Vacuum Price-Axis Encoding), `C10` (Perceptual Dynamic-Range Conservation Law — Veiling-Glare APCA & Area-Matched CVD/Blur Fault SNR), `C11` (Decoupled Liveness–Volatility Deadband & Causal Online Regime Compression).
- **Round 3 (Unified Data-Driven Generative Compiler, 6 Offline Specimens & Real Chromium 141 Benchmarking)**: `C5` (Zero-Leakage Black-Box Perturbation Separation of True Instrument vs Iso-Clutter Fake Sci-Fi Skin), `C12` (Tripartite Ink-to-Architecture Isomorphism, Coordinate-Isomorphic Beam Coupling & Raster-Flushed `<16ms` p99 Verification across all 6 specimens).
- **Round 4 (Convergence & Adversarial Stress-Test Round)**: Extreme multi-viewport (`1280x720`, `1600x950`, `1920x1080`), 5× shock / dual-fault cascade stress tests, global Dirichlet/LOO sensitivity sweeps, and formal convergence audit (stop iff zero new structural contradictions emerge).
