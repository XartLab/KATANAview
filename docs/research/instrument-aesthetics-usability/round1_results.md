# Round 1 Results & Self-Refutation Record (`C1–C4`)

**Evidence Modalities**:
- `[真人数据]` OSF VisComplexity (`N = 639` stimuli, Ellemose & Elmqvist 2025, *IEEE TVCG*, DOI `10.1109/tvcg.2025.3634789`, `https://osf.io/w85a4/`).
- `[真人数据]` SAVOIAS Visualizations (`N = 200` real visualization PNGs + Bradley–Terry pairwise human complexity ratings, Saraee, Jalal, & Betke 2020, `https://arxiv.org/abs/1810.01771`, `https://github.com/esaraee/Savoias-Dataset`).
- `[形式化推导 + 数值验证]` Weber–Bouma Optimal Finite Scaffolding Theorem & Crowding-Limited Feasible Instrument Corridor (`C2`).

**Reproducible Code & Raw Outputs**: `scripts/round1_human_and_formal.py`, `data/round1_results.json`, `data/round1_osf_bh_fdr.csv`, `data/round1_c1_feature_coefs.csv`, `data/round1_savoias_features.csv`.

---

## 1. Data Alignment & Hygiene Verification

1. **OSF Cross-Table Alignment**: Merging `vizCompl_encoding_primitives.csv` and `vizComplAndRosenholtz.csv` strictly on canonical key `Stimulus` (row orders differed between files) yielded `N = 639` exact matches with `max |Δscore_avg| = 0.0` and `max |Δscore_SD| = 0.0`. Joining `stimuliRatingsAndTags.json` and `stimuliRatings.json` via `stimulus<id>` matched `639/639` stimuli (`max |mean(raw) - score_avg| = 0.005`, rounding tolerance).
2. **Leak-Free In-Fold Composite Scaling (`AL-4`)**: All composite predictors (`Comp2_binary`, `M2b_binary_tufte`, `Comp3_tripartite`, and the exploratory spatial-segregation reclassification) standardize constituent features strictly inside each training fold of 10-fold CV rather than using global full-sample z-scores.
3. **SAVOIAS Alignment Catch**: Auditing `global_ranking_vis.xlsx` against `namemap_Vis.xlsx` (lexicographical order) vs integer filename order (`0.png..199.png`) revealed `r(D_edge, gt) = +0.0279` / `r(FC, gt) = -0.0158` under `namemap_Vis` vs **`r(D_edge, gt) = +0.6620` / `r(FC, gt) = +0.6002` / `r(E_subband, gt) = +0.6291`** under integer index order (`0.png..199.png`). Row `i` of `global_ranking_vis.xlsx` corresponds unambiguously to `i.png`.
4. **Real Financial Subgroup Discovery**: OSF `N = 639` contains **`n = 47` real candlestick / trading charts** (case-insensitive substring match on `Chart type(s)`). Their mean human complexity is **`7.423 ± 1.567`** vs **`4.517`** for all other visualizations (`+2.906` points on a 1–10 scale), with **`42.2%`** negative clarity tag rate, only **`3.9%`** positive clarity rate, **`1.1%`** hedonic praise rate, and **`48.9%`** containing superimposed multi-chart overlays (`Multiple chart types in one?`).

---

## 2. Pre-Registered Verdict Matrix (`C1–C4`)

All OSF confirmatory $p$-values were corrected jointly across 40 tests via Benjamini–Hochberg FDR (`23/40` survive at `q < 0.05`).

| Core ID | Pre-Registered Outcome | Key Quantitative Evidence (`95% CI` / `q_BH`) | Verdict |
| :---: | :--- | :--- | :---: |
| **`C1`** | Tripartite vs Binary Tufte vs Pixel (`OSF N=639`, leak-free CV) | `M3` $R^2_{\text{CV}} = 0.3188$ ($r=0.5646$) vs `M1_pixel` $0.0605$ ($\Delta = +0.2582$, CI `[+0.1912, +0.3242]`, $q=0.00133$) vs `M2b_binary` $0.1261$ ($\Delta = +0.1926$, CI `[+0.1406, +0.2420]`, $q=0.00133$); `Comp3` $0.1942$ vs `Comp2` $0.1038$ ($\Delta=+0.0904$, CI `[+0.0492, +0.1321]`, $q=0.00133$). Composite HC3 signs: $\beta_{Z_S}=+0.843$ ($q=2.07\times 10^{-6}$), **$\beta_{Z_C}=-0.833$** ($q=2.91\times 10^{-6}$), **$\beta_{Z_O}=+1.694$** ($q=1.69\times 10^{-16}$). **Fail on sub-criterion (d)**: a priori 1,000-draw permutation null $p_{\text{perm}} = 0.0789$ ($q=0.1263$) because `Annotations?` had reversed sign (`+0.289, p=0.000945`). | **PARTIAL SUPPORT (3/4 criteria; triggered Spatial Segregation revision)** |
| **`C2`** | Optimal Finite Scaffolding $n^*$ & Feasible Corridor | Strictly convex unique interior $n^* \in [6.41, 11.22]$ verified analytically & numerically across all 12 $(\alpha, \beta_W)$ pairs (`d²MSE/dn² > 0`). At $\alpha=1.5, \beta_W=0.05$, Tufte zero-scaffolding ($n=1$) inflates MSE **`31.55×`** while $4\times$ over-gridding inflates MSE **`4.60×`**. $C_{\text{eff}}(k)$ strictly inverted-U across all $\alpha \in [1.5, 3.0]$ (`k*=7` at $\alpha=3.0$, $C_{\max}=12.14\text{ bits}$, $-51.2\%$ collapse at $k=20$). *Boundary*: applies to static global readouts; active hover crosshairs and sequential DOM ladders relax interior anchor needs. | **SUPPORTED (with Static-Readout Scope Boundary)** |
| **`C3a`** | Clarity vs Hedonic Divergence (`OSF N=639`) | **Positive Clarity (`n=265`)**: Tripartite CV $\text{AUC} = 0.7462$ vs Rosenholtz `FC` $0.6050$ ($\Delta\text{AUC} = +0.1411$, CI `[+0.0775, +0.2011]`, $q=0.00133$; passes $\Delta \ge 0.10$, misses absolute `0.78`). **Negative Test — Binary Negative Clarity (`n=484`, 75.7% base rate)**: Tripartite $\text{AUC} = 0.5295$ vs `FC` $0.5375$ ($\Delta = -0.0080$, CI `[-0.0812, +0.0612]`, $p=0.866, q=0.888$, **FAIL**). **Hedonic Praise (`n=122`)**: $\text{AUC} = 0.5332$ vs `FC` $0.5570$ ($p=0.577, q=0.679$; all $Z_S, Z_C, Z_O$ n.s.). **Continuous Net Clarity**: $r(\text{NetClarity}, \text{Complexity}) = -0.7783$ ($p=7.21\times 10^{-131}$), $r(\text{NetClarity}, \text{Hedonic}) = +0.1297$ ($p=0.00101$); $\beta_{Z_C}=+0.185$ ($q=8.96\times 10^{-6}$), $\beta_{Z_O}=-0.264$ ($q=2.68\times 10^{-10}$). | **PARTIAL SUPPORT (Confirmed Positive/Net Clarity–Hedonic Orthogonality; Binary `clarity_neg` Null)** |
| **`C3b`** | Noise Ceiling & Mean-Adjusted Dispersion (`AL-3`) | Psychometric split-half noise ceiling $r_{\max} = 0.9436$ (CI `[0.9346, 0.9515]`, $r_{\max}^2 = 0.8903$); `M3` captures **`35.8%`** of explainable variance vs **`6.8%`** for pixel baselines. **Negative Result on Dispersion**: $(\mu, \mu^2, 1/\sqrt{k_i})$ alone explains $R^2 = 0.7318$ ($R^2_{\text{CV}} = 0.7263$) of `score_SD`; adding ambiguous features gives $\Delta R^2 = +0.0016$ ($F=0.77, p=0.572, q=0.679$; CV $R^2$ drops to `0.7241`). | **FALSIFIED ON DISPERSION (Clean Negative Result)** |
| **`C3c`** | MAYA Double Dissociation, Layout Scaling & Hue | **(i) MAYA Confirmed in Hedonic-Praised Subset (`n=122, n_exotic=60`)**: Exotic/3D charts suffer $+0.977$ complexity ($q=0.0213$) and **$\text{OR} = 2.917$** (CI `[1.129, 7.537]`, $q=0.0471$) higher negative-clarity odds; full-sample neg-clarity OR $=1.340$ ($q=0.192$, n.s.). **(ii) Layout Scaling Underpowered**: `Small multiples × log_series` $\beta = -0.989 \pm 1.087$ ($p=0.363, q=0.484$, `n=12`). **(iii) Hue Concave Penalty**: strong linear penalty ($\beta=+0.1483, q=1.60\times 10^{-12}$; $>5$ vs $\le 5$ hues $=+1.129, q=2.12\times 10^{-7}$), **negative hinge** at $c^*=6$ ($\beta_{\text{hinge}}=-0.181, p=0.0117$) proving steep early 1→5 hue cost rather than a late cliff. | **MIXED (MAYA & hue penalty supported; layout underpowered; hue curve concave)** |
| **`C4`** | 11 Frozen Pixel Features on `SAVOIAS (N=200)` | Nested 10-fold CV **`r = 0.7565` ($\rho = 0.7444, R^2_{\text{CV}} = 0.5723$)** vs `FC_proxy` $0.5920$ ($\Delta r = +0.1645$, CI `[+0.1015, +0.2280]`, $p=0.0005$), vs `D_edge` $0.6571$ ($\Delta r = +0.0994$, CI `[+0.0394, +0.1674]`, $p=0.0005$), vs `E_subband` $0.6229$ ($\Delta r = +0.1336$, $p=0.0005$). Orthogonal ratio `rho_ortho` partial $\beta = -5.608$ ($p=0.00248$; 2-edge OLS $\beta = -7.010, p=0.00033$). Strongest bivariate protective correlates: `AC_spatial` ($r=-0.659$) and `G_lum` ($r=-0.620$). Dirichlet($\alpha=10$) stability: weighted $\bar{\rho}=0.9899$, symmetric $\bar{\rho}=0.9476$ ($\ge 0.85$). | **SUPPORTED** |

---

## 3. Detailed Empirical Tables

### Table 1.1 — OSF VisComplexity (`N = 639`) Leak-Free 10-Fold CV Model Comparison (`C1`)

| Model | Features Included | $R^2_{\text{CV}}$ | Pearson $r_{\text{CV}}$ | Spearman $\rho_{\text{CV}}$ | % of Noise Ceiling ($r_{\max}^2 = 0.8903$) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `M1_FC_only` | Rosenholtz `feature_congestion` | 0.0386 | 0.1965 | 0.2033 | 4.3% |
| `M1_pixel_all` | `FC + SE + Shannon + image_complexity` | 0.0605 | 0.2466 | 0.2428 | 6.8% |
| `M2a_S_only` | 6 State-Encoding ($S^+$) features | 0.1088 | 0.3299 | 0.3685 | 12.2% |
| `Comp2_binary` | 2 in-fold composites: $(Z_S, Z_{C+O})$ | 0.1038 | 0.3228 | 0.3387 | 11.7% |
| `M2b_binary_tufte` | 6 $S^+$ features + in-fold pooled $Z_{C+O}$ | 0.1261 | 0.3551 | 0.3756 | 14.2% |
| `Comp3_tripartite` | 3 in-fold composites: $(Z_S, Z_C, Z_O)$ | 0.1942 | 0.4411 | 0.4816 | 21.8% |
| `Comp3_segregated` *(exploratory)* | 3 in-fold composites (`Annotations?` $\to O_{\text{int}}$) | 0.2535 | 0.5038 | — | 28.5% |
| **`M3_tripartite_full`** | **17 separate $(S^+, C, O)$ features (RidgeCV)** | **0.3188** | **0.5646** | **0.5776** | **35.8%** |
| `M4_tripartite+pixel` | 17 $(S^+, C, O)$ + 4 pixel metrics | 0.3658 | 0.6048 | 0.6167 | 41.1% |

### Table 1.2 — Individual Feature Standardized OLS Weights (HC3 Robust SEs, `OSF N = 639`)

| Class | Feature | $\beta_{\text{std}}$ | SE (HC3) | $p$-value | Theoretical Alignment |
| :---: | :--- | :---: | :---: | :---: | :--- |
| $S^+$ | `n_visual_primitives` | +0.405 | 0.116 | 4.89e-04 | Expected (+) |
| $S^+$ | `small_multiples` | +0.259 | 0.099 | 0.00913 | Expected (+) main effect |
| $S^+$ | `n_encoding_channels` | +0.196 | 0.103 | 0.0559 | Borderline (+) |
| $S^+$ | `mcv` / `log_series` / `n_data_types` | +0.040 / -0.008 / -0.022 | 0.089–0.095 | >0.67 | Collinear with primitives/channels |
| **$C$** | **`legend` (`Legend/description?`)** | **-0.686** | **0.078** | **1.59e-18** | **Strongest protective calibration key** |
| **$C$** | **`spacefilling_c`** | **-0.380** | **0.164** | **0.0205** | **Structured coordinate framing reduces complexity** |
| $C$ | `single_bg` | -0.020 | 0.073 | 0.785 | Weakly protective (88% of corpus is single-bg) |
| **$C \to O_{\text{int}}$** | **`annotations` (`Annotations?`)** | **+0.289** | **0.087** | **9.45e-04** | **SIGN REVERSAL → Spatial Segregation Law** |
| $O$ | `log_colours` | +0.384 | 0.116 | 9.06e-04 | Concave chromatic crowding |
| $O$ | `is_3d` | +0.304 | 0.088 | 5.78e-04 | Perspective occlusion ornament |
| $O$ | `multi_chart_types` | +0.232 | 0.095 | 0.0152 | Superimposed conflicting idioms |
| $O$ | `is_overlapping` / `excess_colours` / `multi_scales` / `is_stacked_overlap` | +0.173 / +0.144 / +0.061 / +0.049 | 0.084–0.189 | 0.159–0.560 | All consistently positive |

### Table 1.3 — SAVOIAS Visualizations (`N = 200`) 11 Frozen Pixel Predictors (`C4`)

| Feature | Bivariate $r$ with Human `gt` | Standardized Partial $\beta$ (HC3) | $p$-value | LOO $\Delta r_{\text{CV}}$ if Dropped |
| :--- | :---: | :---: | :---: | :---: |
| `AC_spatial` (axis/grid projection alignment) | **-0.659** | -3.807 | 0.182 | -0.0009 |
| `G_lum` (8×8 luminance contrast Gini) | **-0.620** | **-3.099** | **0.0403** | +0.0001 |
| `rho_ortho` (orthogonal edge energy share) | -0.052 | **-5.608** | **0.00248** | **-0.0035** |
| `K_hue` (high-chroma hue sectors) | +0.388 | **+6.149** | **1.24e-06** | **-0.0490** |
| `D_edge_ortho` (orthogonal edge density) | +0.539 | **+9.143** | **1.06e-07** | **-0.0228** |
| `D_edge_nonortho` (non-orthogonal edge density) | +0.575 | -1.485 | 0.634 | +0.0043 |
| `E_subband` / `FC_proxy` / `R_bg` / `chroma_frac` / `H_lum` | +0.629 / +0.600 / -0.319 / +0.118 / +0.427 | +2.649 / +1.581 / +1.525 / -0.034 / +0.415 | >0.45 | -0.0002 to +0.0038 |

---

## 4. Round 1 Self-Refutations, Negative Results & Theoretical Upgrades

1. **Self-Refutation #1 → Spatial Segregation of Scaffolding Law**: We hypothesized `Annotations?` belongs to Calibration-Scaffolding ($C$). Real human data refuted this ($\beta = +0.289, p = 9.45\times 10^{-4}$), and stratifying by single-series (`+1.046`) vs multi-series (`+1.040`) showed this is not simple data-volume confounding. Instead, free-text annotations sit *inside* the data interior and trigger Bouma crowding ($O_{\text{int}}$), whereas `Legend/description?` ($\beta = -0.686$) sits in a segregated periphery. *[Exploratory Post-Hoc Diagnostic, computed directly in `round1_human_and_formal.py`]* Reclassifying `Annotations?` into $O_{\text{int}}$ lifts leak-free 3-composite $R^2_{\text{CV}}$ from `0.1942` (`p_perm = 0.0789`) to **`0.2535` (`p_perm = 0.0040` against 1,000 random 3-vs-8 partitions; $\beta_{Z_{C,\text{periph}}}=-1.051, p=1.87\times 10^{-14}$; $\beta_{Z_{O+\text{int}}}=+1.922, p=5.14\times 10^{-21}$)**.
2. **Self-Refutation #2 → Clarity vs Hedonic Orthogonality & Binary `clarity_neg` Null**: On OSF `N=639`, structural tripartite features strongly separate **positive clarity praise** (`n=265`, $\text{AUC}=0.7462$) and **continuous net clarity** ($r=-0.7783$ with complexity; $Z_C = +0.185, Z_O = -0.264$), but predict **Hedonic Praise** (`n=122`) at chance ($\text{AUC}=0.5332$, $p>0.14$) AND fail to separate **binary presence of any negative clarity tag** (`n=484`, 75.7% base rate, $\text{AUC}=0.5295$ vs `FC = 0.5375`, $p=0.866$). Because almost three-quarters of charts receive at least one negative clarity remark from some rater, binary presence is saturated; clarity structure acts continuously on the *net balance* of clarity vs confusion tags and on *high positive clarity*.
3. **Negative Result #3 → Bounded-Scale Dispersion Artifact (`C3b`)**: Enforcing `AL-3` completely eliminated the hypothesized dispersion signal ($\Delta R^2 = +0.0016, p = 0.572$). We retire `H22` cleanly.
4. **Negative Result #4 → Underpowered Layout Scaling (`C3c`) & Concave Hue Cost**: Small multiples (`n=12`) and MCV (`n=11`) are too sparse in OSF to confirm scaling interactions ($q=0.484$). Color complexity is **concave** (mean rises from `3.73` at 1 color to `4.97` at 5 colors, then flattens around `5.3–5.7`), refuting a flat "free budget up to 5 colors."

---

## 5. New Questions Driving Round 2 (`C6–C11`)

1. **Dynamic Control & Market Non-Stationarity**: How do cartographic encoding (`C6`), exact water-filling KKT salience allocation (`C7`), non-tautological behavioral trading framing (`C8`), liquidity-vacuum price-axis encoding (`C9`), veiling-glare dynamic-range conservation (`C10`), and decoupled liveness–volatility deadbands (`C11`) perform on real `345,600 s` BTCUSDT bars and Kraken 500-level orderbooks?
2. **Static Pixel Blindness**: Even though 11 frozen pixel features reach $r_{\text{CV}} = 0.7565$ on SAVOIAS, static pixels cannot tell whether a crisp orthogonal line (`rho_ortho`) carries live market state ($S^+$) or fake sci-fi decoration ($O_{\text{orn}}$) — motivating Round 3's dynamic Black-Box State-Perturbation evaluator (`C5`).
