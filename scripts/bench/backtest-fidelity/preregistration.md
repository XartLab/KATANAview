# Pre-Registration Protocol: Topic D — Backtest Fidelity & Strategy Credibility Calibration

**Freeze Timestamp (UTC):** 2027-01-01T17:15:00Z  
**Status:** FROZEN BEFORE DATA DOWNLOAD AND MODEL EXECUTION (No post-hoc edits to hypotheses, thresholds, splits, or evaluation metrics permitted.)

---

## 1. Epistemic Labeling Convention

Every quantitative result, table, figure, and claim in this study MUST carry one of three explicit provenance tags:
1. **`[真实数据]` (Real Market Data):** Direct empirical measurements computed from public perpetual futures market records (Binance USD-M, OKX Perpetual Swaps; Bybit status explicitly logged).
2. **`[模型预测]` (Model Prediction):** Outputs of execution/fill models (`M0`–`M4`) evaluated out-of-sample against empirical ground truth (`M5` / tick+L2 reference).
3. **`[合成模拟]` (Synthetic Simulation):** Controlled Monte Carlo experiments on synthetic return processes with known true signal/noise ground truth (Part B Type I / Type II error calibration).

Anything not executed due to environment constraints (e.g., egress-blocked exchange endpoints) is marked **`未实跑`** with exact reason and reproduction code provided.

---

## 2. Research Questions (RQs)

- **RQ1 (Microstructure Frictions on Real Perpetuals):** On public crypto perpetual futures (Binance, OKX; Bybit noted where blocked), what are the empirical distributions of:
  1. Passive limit-order queue waiting time, conditional fill probability, and post-fill adverse selection (markout at 1 s, 5 s, 10 s, 30 s);
  2. Realized slippage (bps) of market orders vs. stop-market orders across notional sizes ($1k, $10k, $50k, $250k, $1M USD);
  3. Execution latency penalty across `50 ms`, `100 ms`, `200 ms`, `350 ms`, and `500 ms` on signal-triggered taker entries;
  4. Intrabar stop-loss (SL) vs. take-profit (TP) first-touch ordering error across `1m`, `5m`, `15m`, and `1h` bars;
  5. Execution-model error inflation under extreme volatility / tail regimes (top 5% realized volatility) vs. calm regimes (bottom 25%).
- **RQ2 (Fill Model Hierarchy & Generalization):** Comparing six fill models (`M0`–`M5`) under strict chronological train/test splits, cross-symbol transfer, and cross-regime stratification, how well calibrated is each model (calibration curve slope/intercept, MAE, RMSE, bias, 95% bootstrap CI)?
- **RQ3 (Accuracy-vs-Compute Pareto Frontier for Personal PCs):** Which fill models lie on the Pareto frontier of out-of-sample execution fidelity vs. wall-clock runtime, RAM footprint, and local storage requirement on a personal computer, and which single model should serve as KATANAview's default?
- **RQ4 (Skill vs. Luck Detection Under Multiple Testing):** On a known-truth synthetic strategy benchmark (GARCH fat-tailed null p-hacked strategies vs. genuine alpha strategies across $K \in \{10, 50, 200\}$ trials), what are the Type I (FPR), Type II (FNR), AUROC, and drop-one ablation contributions of Deflated Sharpe Ratio (DSR), Probability of Backtest Overfitting (PBO/CSCV), Rolling Walk-Forward OOS (WFO), Parameter Surface Smoothness (PSS), and Multiple Testing corrections (Harvey-Liu-Zhu $t>3$, Hansen SPA, Benjamini-Hochberg FDR)?
- **RQ5 (Minimal Plain-Language Credibility Score & Real OOS Validation):** Can a minimal subset ($\le 3$ checks) combined into a 0–100 human-interpretable Credibility Score predict true out-of-sample net-of-cost performance on held-out real perpetual market data (without recommending any specific trade)?

---

## 3. Baseline Definition (`M0`)

- **Baseline Fill Model (`M0`):** Exact faithful replication of KATANAview `origin/main` (`packages/execution/src/strategy-sim.ts`, commit `3e87324353d27bb6f7885389c8e10c4c8564c1d7`):
  - Single-timeframe OHLC bar stepping with deterministic 4-leg intrabar path (`O → H → L → C` when `C < O`; `O → L → H → C` when `C ≥ O`);
  - Constant proportional fee (`4 bps` taker / `2 bps` maker, matching standard VIP0 perpetual schedule) + constant fixed slippage (`1 tick` default);
  - Infinite top-of-book liquidity (zero size impact), zero latency (`0 ms`), instant touch/cross limit fill (`limitTouchFills = true` / zero queue position).
- **Baseline Credibility Filter (`B0`):** Raw in-sample annualized Sharpe Ratio threshold (`IS Sharpe > 1.0`, unadjusted for multiple testing, non-normality, or OOS decay).

---

## 4. Candidate Fill Models (`M0`–`M5`)

| Model | Data Required | Key Mechanism |
|---|---|---|
| `M0` | Target-TF OHLC | KATANAview current `strategy-sim.ts` (4-leg path, fixed 1-tick slip, infinite depth, touch-fill, 0 ms latency). |
| `M1` | Target-TF OHLC + Volume | Bar-only parametric model: Ardia-Guidotti-Kroencke (2024) / OHLC spread proxy + square-root participation impact $\Delta p = c_0 s + Y \sigma (Q/V)^\delta$ + vol-scaled stop gap + probabilistic Brownian-bridge intrabar SL/TP tie-breaker. |
| `M2` | Target-TF OHLC + `1m` Sub-Bars | Sub-bar (`1m`) magnifier for intrabar SL/TP ordering + volatility-regime-conditioned empirical spread, impact, stop-multiplier, and latency-drift table calibrated strictly on Train split. |
| `M3` | `1m` OHLCV + Calibrated L1/Depth Summary | Parametric microstructure model: `1m` magnifier + Cont-Kukanov (2017) FIFO queue depletion hazard $P(\text{fill}\mid Q_{\text{ahead}}, V_{\text{opp}})$ + post-fill adverse selection shift + continuous latency drift $\Delta p(\tau, \sigma)$ + power-law depth walk calibrated on Train split. |
| `M4` | Millisecond `aggTrades` + `bookDepth` | Event-driven tick replay: exact `t + \tau` latency timestamp lookup, exact tick-level SL/TP ordering, cumulative volume-ahead FIFO queue depletion for limit orders, empirical `bookDepth` curve interpolation for market/stop sweeps. |
| `M5` | Synchronized L2 Orderbook / `bookTicker` + Millisecond Ticks | Empirical Ground-Truth Reference: exact L1/L2 top-of-book spread, exact 400-level L2 book-walk slippage, exact tick-by-tick BBO queue depletion & markout, exact `t + \tau` execution price. |

---

## 5. Frozen Datasets, Splits & Egress Scope

1. **Binance USD-M Perpetuals (`https://data.binance.vision/`, Public Historical Market Data):**
   - Symbols: `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `DOGEUSDT` (4 liquidity tiers).
   - Multi-day tick + depth + kline corpus: `2025-12-01` to `2025-12-10` UTC (`aggTrades`, `bookDepth`, `1m`/`5m`/`15m`/`1h` klines, `fundingRate`).
     - **Strict Chronological Split:** Train = `2025-12-01`..`2025-12-06` UTC (6 days); Test = `2025-12-07`..`2025-12-10` UTC (4 days).
   - Synchronized tick-by-tick BBO (`bookTicker` + `aggTrades`) corpus: `2024-01-14`..`2024-01-16` UTC (Train = `2024-01-14`..`2024-01-15`; Test = `2024-01-16`) on `SOLUSDT` and `DOGEUSDT` (Binance Vision discontinued daily `bookTicker` in late 2024; `2025-12-01` returns HTTP 404).
   - 12-month `1h` klines + `fundingRate` (`2025-01`..`2025-12` UTC) across all 4 symbols for Part B real-market OOS validation (IS = `2025-01`..`2025-08`; OOS Holdout = `2025-09`..`2025-12`).
2. **OKX Perpetual Swaps (`https://www.okx.com/`, Public Market Data & API v5):**
   - Symbols: `BTC-USDT-SWAP`, `ETH-USDT-SWAP`, `SOL-USDT-SWAP`, `DOGE-USDT-SWAP`.
   - Historical daily tick trades (`cdn/okex/traderecords/trades/daily/...`): `2025-12-01`..`2025-12-10` UTC (Train = `12-01`..`12-06`; Test = `12-07`..`12-10`) for cross-exchange validation.
   - Live synchronized 400-level L2 orderbook (`books?sz=400`) + tick trades (`trades`) capture burst across all 4 symbols for exact depth-walk slippage, real L2 bid-ask spread, and millisecond-to-500ms latency drift verification.
3. **Bybit Perpetuals (`https://public.bybit.com/`, `https://api.bybit.com/`):**
   - Pre-registered egress constraint: Blocked in sandbox (`HTTP 403` egress policy `SCIENCE_SKILLS_ALLOWED`). Marked `未实跑` in empirical tables; reproducible ingestion adapter provided in scripts.
4. **Cross-Symbol & Cross-Regime Evaluation Matrix:**
   - **Temporal OOS:** Train (`12-01..12-06`) → Test (`12-07..12-10`) per symbol.
   - **Cross-Symbol Transfer:** Fit pooled parameters on Tier-1 (`BTCUSDT`, `ETHUSDT`, Train dates) → evaluate zero-shot on unseen Tier-2/3 (`SOLUSDT`, `DOGEUSDT`, Test dates), and cross-exchange transfer (fit on Binance Train → test on OKX Test).
   - **Cross-Regime:** Partition Test 5-min windows by realized volatility into Calm (`≤ P25`), Normal (`P25–P75`), Elevated (`P75–P95`), and Tail/Extreme (`> P95`).

---

## 6. Falsifiable Hypotheses & Pre-Registered Pass/Fail Criteria

| ID | Falsifiable Hypothesis | Quantitative Pass Criterion | Falsification Condition |
|---|---|---|---|
| **H1** | `M0`'s 4-leg OHLC heuristic severely misorders intrabar SL vs. TP touches on `15m`/`1h` bars, and `1m` sub-bar magnification (`M2`) resolves most errors. | On Test dual-touch bars (`15m` & `1h`), `M0` disagreement with tick truth $\ge 20.0\%$; `M2` reduces disagreement by $\ge 70.0\%$ relative to `M0` (95% bootstrap CI lower bound $> 60\%$). | `M0` disagreement $< 20.0\%$ across symbols OR `M2` relative error reduction $< 70.0\%$. |
| **H2** | Naive touch-fill (`M0`) materially overstates passive limit fill rates and ignores negative post-fill adverse selection. | On Test passive touch events, `M0` fill rate exceeds `M5` FIFO queue fill rate by $\ge 15.0$ percentage points; realized post-fill 5 s markout of filled passive limit orders is negative with 95% bootstrap CI upper bound $< 0\text{ bps}$. | Fill-rate gap $< 15.0$ pp OR 95% CI of 5 s post-fill markout includes or exceeds $0\text{ bps}$. |
| **H3** | Stop-market orders incur higher slippage than normal market orders of equal size, and `M0` cost errors explode in tail volatility regimes. | For $50k–$250k USD notional on Test data, median stop-market slippage $\ge 1.5\times$ median normal market slippage; `M0` execution-cost MAE in Tail (`> P95`) regime $\ge 3.0\times$ Calm (`≤ P25`) regime. | Stop/market ratio $< 1.5\times$ OR Tail/Calm MAE ratio $< 3.0\times$. |
| **H4** | Execution latency (`50–500 ms`) induces monotonically rising adverse slippage on signal-triggered taker entries. | Across $\tau \in \{50, 100, 200, 350, 500\}\text{ ms}$ on volatility/momentum trigger bars, Spearman $\rho(\tau, \text{median adverse drift}) \ge 0.90$ and median adverse drift at `500 ms` $\ge 2.0\text{ bps}$ (active/elevated vol) or $\ge 0.5\text{ bps}$ (all bars). | Non-monotonic ($\rho < 0.90$) OR `500 ms` active-bar adverse drift $< 1.0\text{ bps}$. |
| **H5** | A lightweight personal-PC model (`M2` or `M3`) achieves a strict Pareto-optimal trade-off: large OOS fidelity gain at modest compute cost. | Recommended default model reduces Test execution-cost MAE by $\ge 65.0\%$ and strategy net-PnL bias by $\ge 60.0\%$ vs. `M0`, while running in $\le 10\times$ `M0` wall-clock time (`< 100 ms` per 10k bars) and $< 500\text{ MB}$ peak RAM on 1 CPU core. | No model achieves $\ge 65\%$ cost MAE reduction within the $\le 10\times$ time and $< 500\text{ MB}$ RAM budget. |
| **H6** | A minimal subset ($\le 3$ checks) of statistical credibility tests outperforms single checks on synthetic skill-vs-luck classification and predicts real OOS perpetual strategy performance. | **(a) Synthetic (`[合成模拟]`):** Minimal $\le 3$-check Credibility Score achieves AUROC $\ge 0.85$ and strictly higher balanced accuracy than every single component (drop-one 95% CI excludes 0). **(b) Real Market OOS (`[真实数据]`):** Frozen score on `N ≥ 120` real strategies achieves Spearman $\rho(\text{Score}_{\text{IS}}, \text{Sharpe}_{\text{OOS}}) \ge 0.25$ ($p < 0.05$) and Top-tertile minus Bottom-tertile OOS Sharpe 95% CI $> 0$. | Synthetic AUROC $< 0.85$ OR fails to beat best single check; Real OOS $\rho < 0.25$ or $p \ge 0.05$ (if real OOS fails, explicitly report negative result without altering score weights). |

---

## 7. Uncertainty, Ablation & Anti-Leakage Rules

1. **Bootstrap Confidence Intervals:** Every reported headline metric, calibration slope, error reduction, FPR/FNR, AUROC, and OOS spread uses block/stratified bootstrap ($B = 1,000$ resamples, fixed random seed `20270101`) to report 95% percentile CIs.
2. **Mandatory Drop-One Ablations:**
   - **Part A:** Starting from the recommended Pareto-optimal model, drop one component at a time (spread proxy, depth/size impact, stop-gap multiplier, latency drift, sub-bar magnifier, FIFO queue/adverse selection) and report $\Delta\text{MAE}$, $\Delta\text{PnL Bias}$, and 95% CI.
   - **Part B:** Starting from the full 5-check battery and from the minimal $\le 3$-check Credibility Score, drop each check one at a time and report $\Delta\text{AUROC}$, $\Delta\text{FPR}$, $\Delta\text{FNR}$, and $\Delta\rho_{\text{OOS}}$ with 95% CI.
3. **Zero-Leakage Discipline:** All calibration parameters (`M1`–`M4`) and synthetic credibility weights (Part B) are fitted strictly on Train / Synthetic splits and frozen before evaluating on Test / Real OOS holdout splits. No Test data may be inspected to tune model parameters or credibility weights.
