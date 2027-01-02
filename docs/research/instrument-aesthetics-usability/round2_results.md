# Round 2 Results & Self-Refutation Record (`C6–C11`)

**Evidence Modalities**:
- `[真实市场数据]` **345,600 real 1-second BTCUSDT spot bars** (Binance Vision: `2026-08-05` `22.1%` vol, `2025-11-15` `31.9%`, `2025-12-05` `-2.98% / 41.8%`, `2026-03-10` `53.2%`).
- `[真实市场数据]` **Kraken Live 500-Level Orderbooks** (single live snapshot per pair: `XBTUSD` spread `0.02 bps`, `ETHUSD` spread `0.07 bps`).
- `[模型预测 / 心理物理计算 / 仿真]` Explicitly separated from real market inputs for Tanaka contour observers (`C6b`), crowding-limited channel/corridor observers (`C7`), CPT/MLA behavioral trading agents (`C8`), APCA/CVD/glare psychophysics (`C10`), and noisy AR(1) depth-vacuum stress (`C11`). Zero human-subject experiments were run in Round 2 (`[没跑: 真人交易/眼动实验]`).

**Reproducible Code & Outputs**: `scripts/round2_market_control_ergonomics.py`, `data/round2_results.json`.

---

## 1. Pre-Registered Verdict Matrix (`C6–C11`)

| Core ID | Pre-Registered Test | Verified Quantitative Results | Verdict |
| :---: | :--- | :--- | :---: |
| **`C6`** | Cartographic Relief, 16-Window Tanaka DiD & Panter–Dite (`[真实市场数据 + 合成观察者模型]`) | **(a) Hierarchical Contours**: cuts `D_edge` **`-43.5%`**, **FAILS** global RMSE bar (`+300.9%` linear Delaunay RMSE on flat plateaus). **(b) Independent `N=16` 6-Hour Window Tanaka DiD**: dark canvas (`#141920`) clips **`44.7%`** of shadow strokes below $|L^c|<15$ (single-day full-grid `32.2%–37.9%`); window-level Tanaka × Roughness DiD = **`-0.0700`** (`95% CI [-0.1014, -0.0401]`, $t=-4.26, p=6.90\times 10^{-4}$) on dark and **`-0.1697`** (`95% CI [-0.1814, -0.1585]`, $t=-26.96, p=4.02\times 10^{-14}$) on mid-grey. **(c) Panter–Dite** (`345,596` real 1s returns): cuts left-tail MSE **`-87.0%`** and global risk-weighted MSE **`-74.9%`** with $\min|T'|=0.0020>0$ (vs hard-clipping's `0.0` blind spot, `pos_MSE=0.874`). | **PARTIAL SUPPORT (`C6b, C6c` PASS; `C6a` REFUTED on plateau RMSE)** |
| **`C7`** | Exact Water-Filling KKT Salience ($\epsilon=0.02$) & 3-Arm Corridor (`[形式化凸优化 + 真实市场状态 + 合成观察者]`, `5,640` 1m states) | Exact bisection water-filling KKT verified: $\max_{j\in\mathcal{O}} S_j^* = 0.0$, true $\epsilon>0$ stationarity residual **`8.23e-16`**, risk-weighted loss cut **`-59.43%`** vs equal salience (`10.240` vs `25.242`) and **`-54.96%`** vs sci-fi chrome (`22.736`). 3-Arm Corridor: Configural (`k=5`) yields **`11.51 bits`** (`+489.8%` vs Overload `k=24` `1.95 bits`; vs Minimalist `k=2` `5.79 bits`), cuts missed breaches from **`50.8%`** (`CI [48.1%, 53.5%]`) and **`90.2%`** (`CI [88.6%, 91.8%]`) to **`0.1%`** (`CI [0.0%, 0.23%]`), latency **`1.03s`** (vs `5.97s/7.53s`), and dual-fault root ID **`100.0%`** (vs `40.0%/0.0%`). | **SUPPORTED** |
| **`C8`** | Non-Tautological Behavioral Trading Simulation (`[真实市场数据 + CPT/MLA 仿真]`, `AL-7`) | **Zero-Fee Martingale Null PASSED (`N=200`)**: `Inst - Std = +0.85 bps` ($t=+0.453, p=0.651$), `Inst - Gam = +1.83 bps` ($t=+0.622, p=0.535$). **Real BTCUSDT Fee Sweep (`N=288/fee`)**: `0 bps` neutral (`+0.7 bps`, CI `[-0.6, +2.0]`); at `1/2/5/10 bps` fees, Risk-Envelope cuts MLA panic churn **`-90.6%` vs Std / `-96.9%` vs Gam**, saving **`+2.1 / +3.4 / +7.5 / +14.3 bps/hr`** vs Std and **`+5.3 / +10.0 / +24.2 / +47.8 bps/hr`** vs Gam (all 95% CIs > 0). **Genuine Negative Regime Confirmed (Decoupled `hard_stop_enabled=False`, `nominal_stop_bps=45.0`, `N=200`)**: Risk-Envelope loses **`-22.62 bps`** vs Std (`CI [-28.59, -16.96]`) and **`-80.71 bps`** vs Gam (`CI [-88.24, -73.36]`) during unmodeled flash-crash stop failure; OU mean-reversion was `+7.04 bps` n.s. (`CI [-6.09, +19.98]`). | **MIXED / SUPPORTED WITH GENUINE FLASH-CRASH FAILURE MODE** |
| **`C9`** | Kraken 500-Level Real Book-Walk Liquidity-Vacuum Halo (`[真实单快照市场数据]`, `block25` CI, `gamma` sweep) | **XBTUSD (`q_ref=5.0`, `p95=61.39 bps`)**: `AUC_price = 0.8683 -> AUC_3tier = 0.9444`, $\Delta\text{AUC}=+0.0761$ (**`block25 CI [+0.0153, +0.1527]`**, fails `+0.25` bar); real 3-child book-walk cuts `p95` **`-27.8%`** (`gamma=0.50`; `-13.8%` to `-43.9%` across `gamma=0.25..0.75`) and **beats Detached DOM** across `150–900 ms` (`44.31` vs `45.12–46.29 bps`). **ETHUSD (`q_ref=50.0`, `p95=57.41 bps`)**: `AUC_price = 0.8065 -> AUC_3tier = 0.8220`, $\Delta\text{AUC}=+0.0155$ (**`block25 CI [-0.0858, +0.1125]`, crosses zero**); `p95` cut **`-14.6%`** (`gamma=0.50`), and **does NOT beat Detached DOM** at `gamma=0.50` or `0.75` (`49.00` vs `47.07–48.24 bps`). | **MIXED / REFUTED ON ETHUSD & UNIVERSAL DOM REPLACEMENT** |
| **`C10`** | Perceptual Dynamic-Range Conservation Law (`[心理物理计算]`, APCA-W3 + OkLCH + Viénot CVD + $12^\circ$ blur) | **Symmetric Headroom & CVD Palette PASS**: Conserved-Headroom (`#38bdf8` up, `#d99b52` bearish ochre-sand, `#ff2e4c` crit alert) preserves **`88.7%` structural & `85.5%` ambient OkLCH chroma headroom** + **`92.5%` APCA luminance headroom**, **`164.0°` up/down separation**, and **`48.2°` bearish-vs-alert separation (`ΔE = 0.202`, vs `0.0°` clash in KATANAview PR #3940 & Neon Sci-Fi)**. Primary text holds `|Lc| = 88.6` (`0%` glare) / `82.5` (`2%` glare); Dark breaches `|Lc|=60` at **`16.5%` glare** (Light `#0f172a/#f1f5f9` exceeds Dark from `0.0%` glare). **Refutation on `C10b`**: Area-matched CVD+$12^\circ$ blur SNR = **`5.24`** (`1.61×` vs Neon `3.25`, `1.41×` vs KATANAview `3.72`, fails `2.5×` bar due to peripheral low-pass attenuation of fine stripes). | **PARTIAL SUPPORT (`C10a` PASS; `C10b` REFUTED → Low-Freq Peripheral Beacon Law)** |
| **`C11`** | Decoupled Liveness–Volatility Deadband (`[真实市场数据]` `345,600s` + `[合成含噪 AR(1) 流动性真空]`, `AL-6`) | **Real Market Data (`345,600s`)**: Redraw flux cut **`-84.13%`** mean (`-77.88%` min on `53.2%` vol day); real top-1% event recall **`98.06%`** MC (`95.64%` min day $\ge 95\%$) vs **`94.58%`** Price-Only; causal-oracle gap **`<= 4.02 pp`**; hysteresis **`<= 0.018` sw/min**; Bayesian freeze lag **`5.0s`** vs `15.0s` fixed (**`-66.7%`**) with `11` real false alarms (**`0.0032%`**). **Synthetic Noisy AR(1) Depth Vacuum (`φ=0.85, σ=0.085`)**: MC recall **`93.33%`** vs **`17.5%`** Price-Only at **`0.261%`** false-positive rate. | **SUPPORTED** |

---

## 2. Detailed Round 2 Evidence Tables

### Table 2.1 — Real BTCUSDT Behavioral Fee Sweep & Decoupled Flash-Crash Failure (`C8`, `AL-7`)

| Fee (`bps`) & Regime | Risk-Envelope Mean PnL (`bps/hr`) | Std Raw-PnL Mean PnL (`bps/hr`) | Gamified Raw-PnL Mean PnL (`bps/hr`) | `Inst - Std` (`95% CI`) | `Inst - Gam` (`95% CI`) | MLA Churn Cut vs Std / Gam |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `0.0` (Martingale Null, `N=200`) | — | — | — | `+0.85` ($t=+0.45, p=0.65$) | `+1.83` ($t=+0.62, p=0.53$) | Zero-alpha verified |
| `0.0` (Real BTCUSDT, `N=288`) | `+1.5` | `+0.7` | `+0.9` | `+0.7` (`[-0.6, +2.0]`) | `+0.6` (`[-1.3, +2.3]`) | `-90.6%` / `-96.9%` |
| `1.0` (Real BTCUSDT, `N=288`) | `-1.8` | `-3.9` | `-7.1` | **`+2.1` (`[+0.7, +3.4]`)** | **`+5.3` (`[+3.4, +7.1]`)** | `-90.6%` / `-96.9%` |
| `2.0` (Real BTCUSDT, `N=288`) | `-5.0` | `-8.5` | `-15.0` | **`+3.4` (`[+2.0, +4.8]`)** | **`+10.0` (`[+8.1, +11.9]`)** | `-90.6%` / `-96.9%` |
| `5.0` (Real BTCUSDT, `N=288`) | `-14.7` | `-22.2` | `-38.9` | **`+7.5` (`[+5.7, +9.3]`)** | **`+24.2` (`[+21.7, +26.8]`)** | `-90.6%` / `-96.9%` |
| `10.0` (Real BTCUSDT, `N=288`) | `-30.9` | `-45.2` | `-78.8` | **`+14.3` (`[+11.7, +17.1]`)** | **`+47.8` (`[+43.6, +52.0]`)** | `-90.6%` / `-96.9%` |
| `0.5` (OU Mean-Rev, `N=200`) | `-81.8` | `-88.9` | `-90.6` | `+7.0` (`[-6.1, +20.0]`) | `+8.8` (`[-12.0, +30.2]`) | Not confirmed (`False`) |
| `2.0` (**Flash-Crash Stop-Failure**, `N=200`, `hard_stop=False`) | `-228.1` | `-205.5` | `-147.4` | **`-22.6` (`[-28.6, -17.0]`)** | **`-80.7` (`[-88.2, -73.4]`)** | **Confirmed failure mode!** |

### Table 2.2 — Causal Online Multi-Channel Deadband (`C11`, Real BTCUSDT `345,600s` + Tagged Synthetic AR(1) Vacuum)

| Real BTCUSDT Day | Ann. Vol | Flux Reduction | Real Top-1% Recall (MC vs Price-Only) | Synth AR(1) Vacuum Recall (MC vs PO, FP%) | Hysteresis (`sw/min`) | Median Freeze Lag $\tau_{\text{Bayes}}$ | Real False Alarms (`1/86100s`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-08-05` (Low-Vol) | `22.1%` | `-91.2%` | `99.6%` vs `94.7%` | `93.3%` vs `8.3%` (`FP 0.28%`) | `0.000` | `7.0 s` | `5` |
| `2025-11-15` (Calm) | `31.9%` | `-84.6%` | `99.9%` vs `96.5%` | `93.3%` vs `6.7%` (`FP 0.24%`) | `0.000` | `4.0 s` | `3` |
| `2025-12-05` (Selloff) | `41.8%` | `-82.8%` | `97.1%` vs `94.7%` | `98.3%` vs `18.3%` (`FP 0.25%`) | `0.007` | `5.0 s` | `2` |
| `2026-03-10` (High-Vol) | `53.2%` | `-77.9%` | `95.6%` vs `92.4%` | `88.3%` vs `36.7%` (`FP 0.27%`) | `0.018` | `4.0 s` | `1` |

---

## 3. Four Critical Self-Refutations & Design Revisions from Round 2

1. **Hierarchical Contours Need Tonal Hypsometric Underlay (`C6a`)**: Dropping minor contours in flat zones saves `43.5%` edge ink (`D_edge`), but inflates linear plateau reconstruction RMSE by `+300.9%`. **Revision**: Pair hierarchical contours with a low-contrast smooth hypsometric elevation tint (`C_fill`).
2. **Unguarded Calm Deadband Fails Severely Under Unmodeled Stop-Failure (`C8`)**: Removing the pre-review denominator distortion confirmed an even sharper genuine failure mode: when `hard_stop_enabled=False` on a `45 bps` nominal stop, the `60 s` Risk-Envelope deadband loses **`-22.62 bps`** vs Standard and **`-80.71 bps`** vs Gamified. **Revision**: Wire `C11`'s tail-velocity / stop-breach trigger as a **Tail/Stop-Failure Bypass** tested fairly in Round 4 (`R4-B`).
3. **Price-Axis Liquidity Halo Is Asset-Structure Dependent (`C9`)**: Using real child-slice book walks and `block_size=25` clustered bootstrap CIs revealed a crisp split: the 3-tier halo yields significant gain and beats Detached DOM on **XBTUSD** ($\Delta\text{AUC}=+0.0761$, `block25 CI [+0.0153, +0.1527]`, `-27.8%` p95 slippage), but is **not statistically distinguishable from price-distance alone on ETHUSD** ($\Delta\text{AUC}=+0.0155$, `block25 CI [-0.0858, +0.1125]`) and **fails to beat Detached DOM on ETHUSD** at $\gamma \ge 0.50$. Moreover, single-snapshot L2 depth cannot establish multi-day temporal generalization. **Design Law**: Deploy the 3-tier price-axis halo as a zero-saccade ambient indicator *alongside* — never replacing — a docked continuous DOM.
4. **Peripheral Vision Low-Pass Filters Fine Hatching & Requires Bearish-vs-Alert Hue Separation (`C10`)**: Enforcing area-matched (`1,600 px`) stimuli yielded `1.61×` CVD+$12^\circ$ blur SNR vs Neon (`1.41×` vs KATANAview), failing the `2.5×` bar because eccentric blur attenuates fine `4 px` stripes. Meanwhile, shifting bearish candles/asks to warm ochre-sand (`#d99b52`) opens a **`48.2°` OkLCH separation** from critical crimson alerts (`#ff2e4c`), eliminating the `0.0°` semantic clash present in KATANAview PR #3940.
