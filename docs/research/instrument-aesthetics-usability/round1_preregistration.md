# Round 1 Pre-Registration: Formal Tripartite Theory & Real Human Perception Validation (`C1–C4`)

**Frozen Before Round 1 Code Execution**
**Evidence Modalities**:
- `[真人数据]` Ellemose & Elmqvist (2025, IEEE TVCG, DOI `10.1109/tvcg.2025.3634789`, OSF `w85a4`): `N = 639` visualizations with mean/SD human complexity ratings, 41 structural/encoding features, Rosenholtz Feature Congestion & Subband Entropy, Shannon entropy, and `stimuliRatingsAndTags.json` (`N = 641` raw rater scores & 3,754 unique tags).
- `[真人数据]` SAVOIAS Visualizations (Saraee et al., 2020, *Journal of Vision*, GitHub `esaraee/Savoias-Dataset`): `N = 200` real visualization images with Bradley–Terry pairwise human visual complexity ground truth.
- `[形式化推导 + 数值验证]` Closed-form Optimal Finite Scaffolding Theorem and Crowding-Limited Feasible Instrument Corridor.

---

## 1. A Priori Feature Partition for `OSF VisComplexity (N = 639)` (Locked Before Inspection)

To prevent post-hoc circularity (Debater B), all structural features in `vizCompl_encoding_primitives.csv` and `vizComplAndRosenholtz.csv` are assigned a priori to the three ink classes strictly from the coding rubric (`coding_rubric.md`), prior to fitting any model:

1. **State-Encoding Variables ($S^+$)** — represent domain state quantity/dimensionality:
   - `log1p(Number of data series)`, `n_data_types` (count of distinct data types coded), `n_encoding_channels` (sum of 13 `encoding_*` binary primitives), `n_visual_primitives` (sum of 6 `visual_primitive_*`), `MCV?` (multi-view state container), `Small multiples?` (faceted state container).
2. **Calibration-Scaffolding Variables ($C$)** — zero direct state MI given gauge, hypothesized to reduce decoding entropy:
   - `Legend/description?`, `Annotations?`, `Single color background?` (uniform neutral ground minimizing background masking), `spacefilling` (structured tiled coordinate framing).
3. **Ornamental / Interference / Conflict Variables ($O = O_{\text{orn}} \cup O_{\text{int}}$)** — decorative distortion, cross-channel interference, or visual conflict:
   - `3D?` (perspective occlusion/distortion), `Multiple chart types in one?` (superimposed conflicting idioms), `Multiple scales for one axis` (dual-scale cognitive conflict), `overlapping` / `stacked or overlapping` (spatial occlusion/crowding), `excess_colours = max(0, number_of_colours - 5)` (chroma beyond cognitive chunk limit) and `log1p(number_of_colours)`.
4. **Low-Level Pixel / Information-Theoretic Baselines (State-Blind)**:
   - `feature_congestion` (Rosenholtz), `subband_entropy` (Rosenholtz), `entropy` (Shannon), `image_complexity`.

---

## 2. Locked Lexicon Split for OSF Human Qualitative Tags (`C3`)

To avoid tautologically pooling readability and beauty (Debater A), the 3,754 free-text rater tags in `stimuliRatingsAndTags.json` are scored via two **disjoint, pre-registered keyword families** (matched case-insensitively on tokenized phrases, ignoring negated forms via explicit negation check `not / hard to / difficult / cant / unclear / bad`):

- **Functional Clarity (+ vs −)**:
  - Positive: `easy to read`, `easy to understand`, `clear`, `readable`, `legible`, `intuitive`, `well organized`, `organized`, `structured`, `clear labels`, `clear legend`, `clean`, `straightforward`, `understandable`.
  - Negative: `confusing`, `cluttered`, `crowded`, `hard to read`, `difficult to understand`, `messy`, `busy`, `chaotic`, `overwhelming`, `unclear`, `illegible`, `overlapping`, `too much`, `hard to understand`, `noisy`.
- **Hedonic / Expressive Aesthetics (+)**:
  - Positive: `nice`, `pretty`, `beautiful`, `aesthetic`, `visually appealing`, `appealing`, `attractive`, `cool`, `interesting`, `good color`, `good colour`, `nice color`, `nice colour`, `pleasing`, `engaging`, `elegant`, `modern`, `stylish`, `pretty colors`.

---

## 3. Pre-Registered Quantitative Pass / Fail Criteria (Round 1)

All OSF confirmatory $p$-values undergo **Benjamini–Hochberg FDR correction ($q < 0.05$)** (AL-4). All effect estimates report **95% bootstrap confidence intervals ($B = 2,000$, seed `20270101`)**.

| Core ID | Test Specification | Pre-Registered Support Criterion | Explicit Falsification / Refutation Criterion |
| :---: | :--- | :--- | :--- |
| **`C1`** | 10-fold CV Ridge/OLS on `OSF N=639` `score_avg` comparing: (M1) Pixel baselines (`FC + SE + Shannon`), (M2) Collapsed Binary Tufte (`S` + pooled non-data `C+O` unweighted/summed), (M3) Full Tripartite (`S, C, O` separate). Plus 1,000-draw random-partition permutation null on non-state features. | (a) M3 beats M1 by $\Delta R^2_{\text{CV}} \ge 0.15$; (b) M3 beats M2 by $\Delta R^2_{\text{CV}} \ge 0.03$ ($p < 0.01$ paired bootstrap); (c) **Sign Oppositeness**: composite Calibration index $\beta_C < 0$ ($q < 0.05$) while Ornamental/Interference index $\beta_O > 0$ ($q < 0.05$); (d) M3 beats random 2-way split of $(C \cup O)$ at $p < 0.05$. | Any of (a)–(d) fails. (If `Annotations?` turns out positively signed due to confounding-by-indication, document openly as a partial refutation and investigate via matched propensity / stratified regression!) |
| **`C2`** | Formal derivation + numerical channel-capacity verification of Weber–Bouma Optimal Finite Scaffolding ($n^*$) and Crowding-Limited Feasible Instrument Corridor ($V_{\text{ctrl}} \le I \le C_{\text{eff}}(k^*)$). | Strictly convex decoding MSE with unique interior optimum $0 < n^* < \infty$ across all realistic psychophysical exponents $\alpha \in [1.5, 3.0]$; explicit demonstration that $n \to 0$ (zero-scaffolding Tufte limit) and $n \gg n^*$ (grid clutter) both strictly worsen decoding MSE. | Optimal $n^* = 0$ (meaning scaffolding never helps) or no interior optimum exists. |
| **`C3a`** | **Clarity vs Hedonic Divergence** (`OSF N=639` qualitative tags): 10-fold CV logistic/AUC predicting high Functional Clarity vs high Hedonic Aesthetics from Tripartite `(S, C, O)` vs Rosenholtz `FC`. | Functional Clarity CV $\text{AUC} \ge 0.78$ AND $\Delta\text{AUC} \ge 0.10$ over Rosenholtz `FC`; evaluate whether Hedonic Aesthetics decouples from Functional Clarity (report exact divergence). | Functional Clarity CV $\text{AUC} < 0.78$ or $\Delta\text{AUC} < 0.10$ over `FC`. |
| **`C3b`** | **Psychometric Noise Ceiling & Mean-Adjusted Dispersion** (`stimuliRatings.json` + `score_SD`): split-half Spearman–Brown $r_{\max}$; regress `score_SD` on `(S, C, O)` controlling for $\mu, \mu^2, k_i$ (AL-3). | Quantify exact $r_{\max}$ (report $R^2_{\text{CV}} / r_{\max}^2$ noise-ceiling-normalized variance explained). Ornamental/ambiguous features (`3D?`, exotic non-Cartesian, dual-scale) increase mean-adjusted dispersion ($\Delta R^2_{\text{disp}} \ge 0.02, q < 0.05$). | If $\Delta R^2_{\text{disp}} < 0.02$ or $q \ge 0.05$, report **negative result** cleanly! |
| **`C3c`** | **MAYA Double Dissociation, Layout Scaling & Hue Breakpoint** (`OSF N=639`): (i) Exotic/non-Cartesian/3D vs standard Cartesian (bar/line/scatter) controlling for series count; (ii) `Small multiples` vs `MCV` vs `Superimposed` $\times \log(\text{series})$ interaction; (iii) Segmented piecewise regression on `number of colours` ($\le c^*$ vs $> c^*$). | (i) Exotic charts show higher `score_avg` / negative-clarity OR $\ge 2.0$ ($q < 0.05$) even within hedonic-praised subset; (ii) `Small multiples` slope $<$ `Superimposed` slope; (iii) Positive color penalty with inflection or monotonic rise beyond 4–5 hues ($q < 0.05$). | Any sub-claim fails $q < 0.05$ or shows reversed sign -> record openly as refutation/boundary condition! |
| **`C4`** | **Frozen Pixel-Only Instrumentality / Structured-Complexity Predictor $I_{\text{inst}}^{\text{img}}$ on `SAVOIAS Visualizations (N=200)`**: Compute frozen interpretable pixel features (Edge Density, Subband Entropy, Feature Congestion, Dominant Background Ratio, Orthogonal Axis/Grid Energy Ratio $\rho_{\text{ortho}}$ via Sobel orientation histogram, High-Chroma Hue Count $K_{\text{hue}}$, Local Luminance Gini $G_{\text{lum}}$, Spatial-Order Autocorrelation) on all 200 real SAVOIAS Visualization PNGs. 10-fold nested CV predicting human Bradley–Terry complexity, plus Dirichlet ($\alpha=10$) stability & LOO non-redundancy. | Nested CV $r$ beats Rosenholtz `FC` and `D_edge` individually ($\Delta r \ge 0.05$, paired bootstrap $p < 0.05$); orthogonal structural energy ($\rho_{\text{ortho}}$) shows **negative** or attenuating partial weight relative to chaotic non-orthogonal edge clutter; Dirichlet weight stability $\bar{\rho} \ge 0.85$. | If structural/orthogonal pixel features add $\Delta r < 0.05$ over raw `FC`/`D_edge` on SAVOIAS, report honestly and diagnose why static pixels alone cannot separate $S/C/O$ (motivating Round 3's Black-Box State-Perturbation metric!). |
