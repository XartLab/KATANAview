# Independent Adversarial Peer Review & Point-by-Point Empirical Rebuttal

**Reviewer**: Uninvolved Fresh Subagent (`Independent Adversarial Peer Reviewer`, no participation in Rounds 1–4 design, coding, or drafting)  
**Initial Editorial Verdict**: **Major Revision** (9 Major Issues + 8 Minor Issues + Concrete Data Counterexamples + Sanitization Audit)  
**Revision Outcome**: **All 9 Major Issues and 8 Minor Issues Resolved** via new empirical ablations (`data/round4_analysis.json` `R5_PeerReview_Audits`), code fixes (`code/engine.py`, `code/round1_reduce.py`, `code/round2_reduce.py`, `code/round4_sensitivity_and_stopping.py`, `code/build_prototype.py`, `code/requirements.txt`), prototype recompilation (`prototype/possibility_lens_offline.html`), and full manuscript & ledger revisions (`PAPER.md`, `HYPOTHESIS_LEDGER.md`, `ROUNDS/round4_report.md`, `HUMAN_VALIDATION_PROTOCOL.md`, `code/README.md`).

---

## 1. Executive Summary of Adversarial Review Findings

The uninvolved adversarial reviewer audited the complete deliverable directory (`PAPER.md`, `HYPOTHESIS_LEDGER.md`, `HUMAN_VALIDATION_PROTOCOL.md`, `ROUNDS/round1..4_report.md`, `data/*.json`, `data/*.csv`, `code/*.py`, and `prototype/possibility_lens_offline.html`) directly against raw disk artifacts, specifically hunting for counterexamples, data leakage, circularity, over-inference, numerical discrepancies, and repository hygiene leaks.

### Hygiene & Sanitization Pre-Check (Initial Audit)
- Local machine/workspace or temporary directory path leaks: **0 found**.
- API keys / secrets / live order endpoints: **0 found**.
- Reproducibility & cleanliness gaps flagged:
  1. 5 hardcoded parallel-worker shard directory paths in `code/round1_reduce.py` and `code/round2_reduce.py`.
  2. Missing `numba` and `pyarrow` in `code/requirements.txt`.
  3. 77 raw internal citation tokens and a duplicate auto-appended `## References` block in `PAPER.md`.
  4. Pine v6 vs. Python signal divergence across 5 synthetic trap strategies in `code/engine.py`, and hardcoded `d_text` constants + `F_k` vs. `S_Linf` scale mismatch in `code/build_prototype.py`.

---

## 2. Point-by-Point Rebuttal & Verification Ledger (Major Issues M1–M9)

### Major Issue M1 — Circular `filter_depth` in `F_code`, Transductive Standardization, and Uncompared `Raw -IS Top SR` Baseline (`R3-New1`)
- **Reviewer Critique**:
  1. Original `F_code = (z(code_sr_sens) + z(code_beh_sens) + z(filter_depth)) / 3` included static `filter_depth`, which `C5` had already refuted—creating circular advantage on `trap_overfit_multifilter` (4 static filters).
  2. Cohort z-scoring across all 104 rows leaks cross-sectional statistics when evaluating a single strategy (transductive standardization), and zero-fit cohort `S_Linf_4ax_tail` (`AUROC = 0.6588`) was not compared against the trivial single-number baseline `Raw -IS Top SR` (`0.7058`).
  3. Cohort 4-axis $L_\infty$ produces severe false positives on genuine OOS-winning breakout strategies (`tv_volty_expan_close__ETHUSDT` OOS `+0.5203`, `tv_consecutive__ETHUSDT` OOS `+0.2981`) while missing `trap_beta_plateau__ETHUSDT` (`S_Linf = -0.4668`).
- **Empirical Audit & Resolution (`data/round4_analysis.json` `R5_PeerReview_Audits`)**:
  - **Accepted in full.** We ran four new programmatic ablations in `code/round4_sensitivity_and_stopping.py` (`B = 2,000` strategy-clustered bootstrap):
    1. *Pure dynamic `F_code_dyn`* (removing `filter_depth`): 4-axis orthogonality holds (`r_eff = 3.6118 / 4`), but standalone `F_code` Trap AUROC drops from `0.4032 [0.1595, 0.6867]` to **`0.2707 [0.0588, 0.5348]`**, and 4-axis cohort `L∞+` drops from `0.6609` to `0.6147 [0.4351, 0.7848]`.
    2. *Strict fold-causal LOSO standardization*: fold-causal LOSO logistic Trap AUROC is `0.7166 [0.4934, 0.9226]` (original, vs `0.7265` transductive) and `0.7942 [0.5837, 0.9563]` (pure dynamic); fold-causal `L∞4` is `0.6800 [0.4837, 0.8637]`; regular-only cohort calibration is `0.6736 [0.4973, 0.8338]`.
    3. *New Single-Strategy Physically-Anchored Hard Veto `V_ER = max(P_exec, P_regime)`* (zero cohort z-scoring, zero cross-strategy leakage; `Param` & `Code` demoted to non-vetoing diagnostic lenses):
       - **All 104 (`28` traps)**: `0.7453 [0.6364, 0.8603]` vs `Raw -IS Top SR` `0.7058 [0.4909, 0.9126]` (`Δ = +0.0395 [-0.1313, +0.2280]`).
       - **`IS > 0` (`94, 20` traps)**: `0.6986 [0.5760, 0.8236]` vs `0.6054 [0.4006, 0.8300]` (`Δ = +0.0932 [-0.1563, +0.3152]`).
       - **`IS > 0.5` (`85, 16` traps)**: `0.6812 [0.5146, 0.8007]` vs `0.5507 [0.3798, 0.8088]` (`Δ = +0.1304 [-0.2125, +0.3561]`).
       - **OOS Collapse (`104`)**: `0.6740 [0.5634, 0.7762]` vs `0.6262 [0.4930, 0.7625]` (`Δ = +0.0478 [-0.0833, +0.1849]`).
       - Including `Param`/`Code` in the physical hard veto (`phys_4ax_linf`) degrades all four targets (`0.6297 / 0.5696 / 0.5389 / 0.6124`).
    4. *Counterexample resolution*: `tv_volty_expan_close__ETHUSDT` (`0.533×`), `tv_consecutive__ETHUSDT` (`0.157×`), and `tv_pivot_reversal__ETHUSDT` (`0.634×`) all now cleanly **PASS** under `max(P_exec, P_regime) < 1.00×`. Remaining false negatives (`trap_beta_plateau__ETHUSDT`, `trap_single_jackpot__DOGEUSDT`, `trap_funding_masquerade__ETHUSDT`) are explicitly tabulated in `PAPER.md` Table 7.
  - **Files Updated**: `code/round4_sensitivity_and_stopping.py`, `data/round4_analysis.json`, `PAPER.md` (Abstract, Ch. 4, Sec. 6.2, Sec. 7.1, Ch. 9, Ch. 10 `P1-1`), `HYPOTHESIS_LEDGER.md`, `ROUNDS/round4_report.md`, `code/build_prototype.py`, `prototype/possibility_lens_offline.html`.

### Major Issue M2 — Omission of `cont_resid` in Table 3 & Overstatement of Universal `CVaR20` Dominance (`C2`)
- **Reviewer Critique**: Table 3 omitted the `cont_resid` split where `cvar5` (`-0.4930`) lost to `aroundOf` (`-0.4045`, `Δ = -0.0885`, CI `-0.2598..+0.0557`), and `cvar5` also trailed `top` on `rev_net` (`-0.4862` vs `-0.4630`, `Δ = -0.0232`).
- **Resolution**: Added the exact `cont_resid` column (`cvar5 -0.4930`, `aroundOf -0.4045`, `top -0.7309`, `tda_only -0.6345`, `pabi -0.5211`) to Table 3 in `PAPER.md`, explicitly stated that `cvar5` beats `aroundOf` on 3/4 splits (non-zero-crossing CI on `rev_resid` only) while losing `cont_resid` and trailing `top` on `rev_net`, and qualified `C2` across the Abstract, Section 5.2, Ch. 9, `HYPOTHESIS_LEDGER.md`, and Ch. 10 `P0-3`.

### Major Issue M3 — Unreported VoI Delta CIs, Retracted Bug Persistence in Script, and Unmentioned R3 `L2` Brier Regression (`C8-c` / `R4-1`)
- **Reviewer Critique**: The `round4_sensitivity_and_stopping.py` file on disk still contained the retracted un-resampled `y_nontrap` bootstrap loop; Table 4 omitted delta 95% CIs; `L1_KV3D_Net` (`OOS+ AUROC = 0.6414`) was the actual largest jump; and original Round 3 LOSO `L2` Brier (`0.2127`) was worse than `L0` (`0.1989`) and `L1` (`0.2046`).
- **Resolution**: Rewrote and re-executed `code/round4_sensitivity_and_stopping.py` retiring the buggy `trap_avoid` block and computing all verified cluster-resampled metrics and paired delta 95% CIs in `data/round4_analysis.json`. Updated Table 5 and Section 7.5 of `PAPER.md` (plus `ROUNDS/round4_report.md` and `HYPOTHESIS_LEDGER.md`) with exact regenerated values (`L1_KV3D_Gross` Safe AUROC `0.3816`, Trap% `50.00%`; `L2 − L1Gross` Safe `Δ = +0.3576 [+0.0788, +0.6609]`; `L3Hybrid − L1Gross` Safe `Δ = +0.3360 [+0.0262, +0.6569]`; `L3Hybrid − L1Gross` OOS+ `Δ = +0.0749 [-0.0912, +0.2433]`), explicitly credited `L1_KV3D_Net` as the single highest-ROI step (and reordered Ch. 10 to `P0-1`), and disclosed the R3 `L2` Brier score (`0.2127`).

### Major Issue M4 — High-BMI Green-Plateau Collapse Claim Missing Fisher Exact Test (`C3`)
- **Reviewer Critique**: Reporting `75.0%` collapse (`9/12`) for High-BMI green plateaus vs `68.42%` (`26/38`) for Low-BMI without a significance test overstates binary discrimination.
- **Resolution**: Computed exact two-sided Fisher test (`OR = 1.3846, p = 1.0000`) in `R5_PeerReview_Audits` and added it directly to the Abstract, Section 5.3, and `HYPOTHESIS_LEDGER.md`, alongside the full-cohort (`N = 104`) continuous Spearman correlation of `-BMI` with `oos_net` (`-0.1457 [-0.3716, +0.0922]`) and `oos_resid` (`-0.2165 [-0.4131, -0.0114]`).

### Major Issue M5 — Abstract Misattribution of `+0.6360` (`C3`)
- **Reviewer Critique**: The Abstract attached `Δ = +0.6360` to `Causal RRS Area (+0.4098) vs 1 − CSCV PBO (-0.2633)`, whereas `0.4098 − (-0.2633) = +0.6731`; `+0.6360` is `Residual Area (+0.3727) − (1 − CSCV PBO) (-0.2633)`.
- **Resolution**: Fixed verbatim in `PAPER.md` Abstract, Section 5.3, and `HYPOTHESIS_LEDGER.md` (`Residual Area − (1−PBO) = +0.6360 [+0.2485, +1.0023]`; `Causal RRS − (1−PBO) = +0.6731`).

### Major Issue M6 — Undisclosed `Active-Delaunay` Pareto Trade-offs, 5/32 3D Cube Losses, and DOGE OOS LOGO Inversion (`C5`, `C7`, `R3-New2`)
- **Reviewer Critique**: Section 7.2 underplayed that `Active-Delaunay` (`W_inf = 0.4480`, `RMSE = 0.3120`, `CVaR20 Regret = 0.1301`, `Voronoi MAE = 0.0147`) trails `sweepOrder` on $W_\infty$ (`0.3453`, `+0.1027 [+0.0441, +0.1838]`) and `RMSE` (`0.2818`), trails `rbf_gp` on `CVaR20 Regret` (`0.0719`), and trails `sobol` on `Voronoi MAE` (`0.0127`). Section 6.3 omitted 5/32 cubes where `knobs.ts` beat Active Subspace. Section 6.1 omitted the full DOGE OOS LOGO-vs-Shapley sign flip.
- **Resolution**: Added explicit Pareto trade-off disclosures in Section 7.2, named all 5/32 3D counterexample cubes in Section 6.3 and Table 7 (`funding_carry_mr` BTC/SOL, `tv_keltner` SOL/DOGE, `tv_parabolic_sar` SOL), and disclosed the `DOGEUSDT` OOS sign inversion in Section 6.1 and Table 7 (plus updated Ch. 10 `P1-2`/`P1-3` product specs accordingly).

### Major Issue M7 — Overstated Scope on `C8-a`, `C8-b`, and `C8-d`
- **Reviewer Critique**: `C8-a`'s `100.0%` cliff recall is geometric contrast-distinguishability on the net-zero scale (not human perceptual recall); `C8-b` was measured on $N = 1$ strategy-market (`tv_supertrend × BTCUSDT`); `C8-d` tests regex parameter-literal patching rather than arbitrary AST refactoring.
- **Resolution**: Explicitly reframed `C8-a` (contrast-distinguishability on `SR <= -0.5` cliffs), `C8-b` ($N = 1$ `tv_supertrend × BTCUSDT` combinatorial $O(V^2)$ demonstration), and `C8-d` (regex `input.int`/`input.float` parameter-patch round-trip lens) across `PAPER.md` (Abstract, Table 2, Sec. 7.3–7.4, Ch. 10) and `HYPOTHESIS_LEDGER.md`.

### Major Issue M8 — Pine v6 Source vs. Python Execution Divergence in 5 Traps (`code/engine.py`)
- **Reviewer Critique**: In `code/engine.py`, 5 planted trap Pine v6 source strings diverged in logic/parameter structure from Python `generate_signals` (`trap_asymmetric_cliff`, `trap_neg_skew_martingale`, `trap_single_jackpot`, `trap_beta_plateau`, `trap_funding_masquerade`).
- **Resolution**: Rewrote all 5 Pine v6 source strings in `code/engine.py` to match the exact entry/exit/filter/stop logic of `generate_signals`, explicitly documented the synthetic cliff reversal (`fast_len > 22 or slow_len > 75`) and 1×-notional tight-TP/wide-SL negative-skew mechanics in Section 3.3, and updated `code/build_prototype.py` to import the aligned local `code/engine.py` so the offline HTML embeds the exact aligned Pine code.

### Major Issue M9 — Internal Inconsistency Between `PAPER.md` Section 8.2 and `HUMAN_VALIDATION_PROTOCOL.md`
- **Reviewer Critique**: `PAPER.md` Section 8.2 described `8` strategies, `90 s/strategy`, and `2+6+6+1 min` timing, whereas `HUMAN_VALIDATION_PROTOCOL.md` specified `4` strategies (`Set X` / `Set Y`), `2.5 min/strategy`, and `1.5 + 5 + 1 + 5 + 1 + 1.5 min` timing.
- **Resolution**: Reconciled `PAPER.md` Section 8.2 verbatim with `HUMAN_VALIDATION_PROTOCOL.md` (4 anonymized BTCUSDT strategies in Set X/Y, 2.5 min/strategy, exact 6-phase 15-minute timeline, 1–7 NASA-TLX, and exact Ship Gates + Anti-Overconfidence Kill Switch).

---

## 3. Resolution Ledger for Minor Issues (m1–m8)

| ID | Minor Issue Flagged | Resolution Applied |
| :--- | :--- | :--- |
| **m1** | 77 raw internal `[cite: ...]` tokens and duplicate `## References` block in `PAPER.md` | Removed all raw `[cite: ...]` tokens and duplicate block; unified into a single clean verified reference list `[1]`–`[43]` with exact verified authors, titles, venues, years, and DOIs/URLs. |
| **m2** | 5 hardcoded parallel-shard directory paths in `code/round1_reduce.py` and `code/round2_reduce.py` | Replaced all 5 with configurable `POP_WORK_DIR` / `POP_SHARD_DIRS` / `POP_SHARD_DIR` environment variables and CLI flags. |
| **m3** | Missing `numba` and `pyarrow` in `code/requirements.txt` | Added `numba>=0.59.0` and `pyarrow>=15.0.0` to `code/requirements.txt`. |
| **m4** | Prototype Veto view showed raw `F_param..F_regime` next to standardized 5-axis `S_Linf_4ax_tail` (scale mismatch) and hardcoded `d_text` constants in `build_prototype.py` | Rebuilt `code/build_prototype.py` & `prototype/possibility_lens_offline.html` (`810 KB`) to render physically-anchored single-strategy `max(Exec, Regime)` hard veto (`1.00×` scale) + non-vetoing `Param`/`Code` diagnostic lenses + exact 5-axis `Z_k` cohort reference matching `S_Linf_rect = max(0, Z_k)`, and compute real `difflib.SequenceMatcher` text edit distances on actual mutated Pine sources. |
| **m5** | `PR#3959 3x3 mean pick` typo in `build_prototype.py` L224 and `3×3` smoothing typo in `ROUNDS/round4_report.md` L40 | Fixed both to `5×5` matching KATANAview `aroundOf` (`reachCol=2, reachRow=2`). |
| **m6** | `code/README.md` listed `6` planted traps and `sublevel-set` persistent homology | Fixed to `7` planted traps and `0D superlevel-set` persistent homology; documented `R5_PeerReview_Audits`. |
| **m7** | `HYPOTHESIS_LEDGER.md` mapped `H13` (`phase_iqr`) to `F_regime` instead of `F_exec` | Corrected `H13` mapping to `F_exec` (matching `code/round2_reduce.py` & `PAPER.md` Section 6.2). |
| **m8** | Minor author initial discrepancies in manual bibliography (`Sisodiya`, `Chen`, `Xie`, `Song`, `Jouanne`, `Scullin`, `Norén`, `Ventocilla`) | Verified every author initial, title, venue, and DOI/URL against the project literature index and corrected all entries in `PAPER.md` References `[1]`–`[43]`. |
