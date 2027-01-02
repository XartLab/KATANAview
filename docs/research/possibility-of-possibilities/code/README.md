# Reproducible Experimental Pipeline — Possibility of Possibilities (Research Project H)

This directory contains the self-contained, deterministic Python pipeline used to execute Rounds 1–4 of Research Project H on public 24-month Binance USD-M perpetual futures data (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`, `DOGEUSDT`; `2024-01-01 00:00 UTC` to `2025-12-31 23:00 UTC`; `17,544` hourly bars/symbol; `2,193` 8h funding events/symbol), generate all 6 publication figure pairs (`PNG` + `SVG`), and compile the standalone zero-dependency offline prototype (`../prototype/possibility_lens_offline.html`).

> **Hygiene & Safety Notice**: Zero API keys, zero exchange credentials, zero real-order endpoints, and zero hardcoded local paths are present in these scripts. Public historical klines and funding-rate archives come exclusively from `data.binance.vision` (with OHLC/gap/funding integrity audit logged to `../data/market_audit.json`).

---

## 1. Environment Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Tested on Python 3.11+ with NumPy, Pandas, SciPy, scikit-learn, and Matplotlib (headless `Agg` backend).

---

## 2. Script Inventory & Pipeline Topology

| Script | Role | Primary Outputs |
|---|---|---|
| `engine.py` | Core Pine v6 strategy library (26 strategies including 7 planted traps), exact realistic perpetual futures execution simulator (`taker=4.5 bps`, `maker=1.8 bps`, `slip=0.8 bps`, `stop_slip=+1.2 bps` × `3.0×` vol-spike regime, exact 8h funding, pessimistic intrabar double-touch, strict-through limit fills), causal 336h rolling-Beta residual alpha engine, 0D superlevel-set persistent homology ($\beta_0$, SMAD), Marchenko–Pastur + HAC DSR, CSCV PBO, and Pine AST parser/perturbation lens. | Imported library (`26` strategies, `27×27` grid evaluator) |
| `round1_worker.py` | Sharded parallel evaluator for Round 1 (`N = 104` strategy × symbol pairs × `27×27 = 729` grid cells across gross/funding-only/net/residual surfaces, Reversal `2024→2025` & Continuation `2024-H1→H2` splits with `168h` purged embargo, 5 point selectors `top`, `aroundOf`, `cvar5`, `tda_only`, `pabi`, MP-HAC DSR, CSCV PBO). | Per-shard `.npz` / `.json` caches in `$POP_WORK_DIR/round1/` |
| `round1_reduce.py` | Aggregates Round 1 shards, computes strategy-clustered (`B=2000`, 26 clusters) 95% CIs for Hypotheses `C1`–`C4`. | `../data/round1_table.csv`, `../data/round1_analysis.json` |
| `round2_worker.py` | Sharded parallel evaluator for Round 2: 624 typed Pine AST perturbations (`CBDI`), exact $2^4=16$-coalition `LOGO` vs Shapley attribution on `trap_overfit_multifilter`, 1,248 start-date phase shifts, 20,800 Politis–Romano stationary block-bootstrap trajectories (`L_block=72h`, `B=200`), 4-axis fragility tensor (`F_param`, `F_code`, `F_exec`, `F_regime`), 4-method active surrogates (`B ∈ {64, 96, 128}`), and 32 full `9×9×9` 3D cubes (`knobs.ts` vs Sobol Top-2 vs 2D Active Subspace). | Per-shard caches in `$POP_WORK_DIR/round2/` |
| `round2_reduce.py` | Aggregates Round 2 shards, computes effective rank $r_{\text{eff}}$, VIFs, strategy-clustered 95% CIs for `C5`, `C6`, `C7`. | `../data/round2_3d_cubes.csv`, `../data/round2_logo_shapley.csv`, `../data/round2_analysis.json` |
| `round3_experiments.py` | Executes Round 3 emergent & synthesis experiments: `R3-New1` Non-Compensatory $L_\infty / L_p$ Veto, `R3-New2` De-Staircased Active-Delaunay Surrogate, `C8-a` exact geometric 2×2 raycast cartography on all 104 real terrains, `C8-b` Behavioral Lineage Spine vs PR #3961 spaghetti (`V ∈ {10, 25, 50, 80}`), `C8-c` Rational-Agent Value of Information, and `C8-d` 260 formal Bidirectional Lens Law property tests (`GetPut`/`PutGet`/`PutPut`/`Eval`). | `../data/round3_unified_table.csv`, `../data/round3_analysis.json` |
| `round4_sensitivity_and_stopping.py` | Executes Round 4 sensitivity & convergence sweeps (`CVaR` 9-cell ablation, camera pitch sweep, $L_p$ norm sweep, verified Unsupervised Monotone Trader & LOSO VoI) plus Peer-Review Audits (`R5`: pure dynamic `F_code`, fold-causal LOSO standardization, physically-anchored single-strategy `max(Exec, Regime)` hard veto vs `Raw -IS Top SR`, BMI Fisher exact test, and concrete counterexamples). | `../data/round4_analysis.json` |
| `generate_figures.py` | Reads `../data/round{1..4}_*.{csv,json}` and renders all 6 publication-grade figures in dual `PNG` (300 DPI) + `SVG` format. | `../assets/fig1_*.{png,svg}` … `../assets/fig6_*.{png,svg}` |
| `build_prototype.py` | Packages 6 real BTCUSDT 2024–2025 strategies (full `27×27` Gross/Net/Residual/OOS terrains, aligned Pine v6 source AST metadata, physically-anchored single-strategy `max(Exec, Regime)` veto + exact 5-axis cohort $Z_k$, exact 16-coalition `trap_overfit_multifilter` table, 12-version Behavioral Lineage Spine with real `difflib` text diffs, and trade ledgers) into a single zero-dependency offline HTML application. | `../prototype/possibility_lens_offline.html` |

---

## 3. Running the Pipeline End-to-End

All scripts accept configurable directory paths via environment variables (or default to the repository-relative `../data` and `./work` paths):

```bash
export POP_DATA_DIR="./work/market_data"
export POP_WORK_DIR="./work/cache"
export POP_OUT_DIR="../data"
export POP_ASSET_DIR="../assets"
export POP_PROTO_DIR="../prototype"
```

### Step 1: Market Data Acquisition (Public Binance Vision Archives)
Download 1h klines (`2024-01` through `2025-12`) and 8h funding rates for `BTCUSDT`, `ETHUSDT`, `SOLUSDT`, and `DOGEUSDT` from `https://data.binance.vision/data/futures/um/monthly/` and verify zero timestamp gaps (`17,544` hourly bars and `2,193` funding settlements per symbol) matching `../data/market_audit.json`.

### Step 2: Rounds 1–4 Execution
For single-machine execution (`NUM_WORKERS=1`, `WORKER_ID=0`) or sharded parallel execution (`WORKER_ID=0..N-1`):

```bash
# Round 1 (parameter terrain, microstructure inversion, selectors, residual alpha, MP-HAC DSR)
python3 -u round1_worker.py --worker 0 --total 1
python3 -u round1_reduce.py

# Round 2 (Pine AST perturbations, LOGO/Shapley, 4-axis fragility tensor, surrogates, 3D cubes)
python3 -u round2_worker.py --worker 0 --total 1
python3 -u round2_reduce.py

# Round 3 (L_inf veto, Active-Delaunay, 2x2 cartography raycast, Lineage Spine, VoI, 260 Lens laws)
python3 -u round3_experiments.py

# Round 4 (sensitivity sweeps, verified unsupervised VoI, convergence audit)
python3 -u round4_sensitivity_and_stopping.py
```

### Step 3: Figures & Standalone Offline Prototype

```bash
python3 -u generate_figures.py
python3 -u build_prototype.py
```

All curated output tables and JSON summaries are already committed under `../data/`, so `generate_figures.py` can regenerate Figures 1–6 directly from `../data/` in `< 10` seconds without re-running the full multi-million-bar grid sweeps.
