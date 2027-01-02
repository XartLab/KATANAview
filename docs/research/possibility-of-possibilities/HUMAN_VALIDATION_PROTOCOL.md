# Human Validation Protocol: 5-Person × 15-Minute Within-Subject Study

> **Provenance & Execution Status**: **`[真人数据: 未实跑]` (Protocol Only — Zero Human Data Collected or Simulated)**.
> In strict adherence to scientific integrity, this document specifies a pre-registered, ready-to-run 5-participant, 15-minute-per-participant behavioral validation study designed to empirically test the human calibration, trap-detection, and cognitive-load claims (`H31`, `H34`, `H36`) that computational Rational-Agent benchmarks (Wu et al., 2023) upper-bound but cannot replace.

---

## 1. Research Questions & Falsifiable Human Hypotheses

Our Round 1–4 empirical studies established that replacing PR #3959's gross 3D terrain (`L1_KV3D_Gross`) with **2D Net-Zero Residual `CVaR20` + Physically-Anchored `max(Exec, Regime)` Veto & 4-Axis Diagnostics + Bidirectional Pine Lens** (`L3`) cuts unsupervised Top-25% trap leakage from `50.0%` to `11.5%` and raises catastrophic cliff contrast-recall from `28.5%` to `100.0%`. However, prior uncertainty-visualization literature (Padilla et al., 2021; Zhao et al., 2023; Chakraborty et al., 2024) warns that richer uncertainty displays can either **improve decision calibration** or **increase subjective confidence without accuracy**.

This protocol tests three pre-registered human hypotheses:
- **HU-1 (Trap Rejection Accuracy)**: Using the Possibility Lens (`Treatment: 2D Net-Zero + Residual Alpha + Single-Strategy max(Exec, Regime) Veto & Diagnostics + LOGO Code Lens`), participants reject planted traps (Beta Mirage, Double-Touch Scalper, Overfit Multi-Filter, Asymmetric Razor-Cliff) at a higher rate than under the KATANAview baseline (`Control: PR #3959 3D Gross/Raw Terrain + Single Equity Curve + PR #3961 Raw Overlay`).
- **HU-2 (Confidence–Accuracy Calibration, Anti-Illusion Check)**: Treatment reduces the **Overconfidence Gap** ($\text{Mean Stated Confidence} - \text{Actual Accuracy}$) rather than inflating confidence on traps (directly addressing *whether uncertainty visualization makes judgment more accurate or merely more confident*).
- **HU-3 (Bidirectional Root-Cause Time-to-Fix)**: Using the bidirectional Code–Terrain–Trade Lens (`Code ↔ Terrain ↔ Trade`), participants locate the specific faulty Pine v6 code line or overfit guard faster and with higher precision than when reading separate code/backtest tabs.

---

## 2. Participant Recruitment & Within-Subject Counterbalancing ($N = 5$)

- **Sample Size & Profile ($N = 5$, formative usability + paired signal pilot)**:
  - **2 active retail/semi-pro crypto quantitative traders** (familiar with TradingView Pine Script and perpetual futures funding/fees).
  - **2 software/ML engineers with trading experience** (comfortable reading code and parameter grids, <2 years live derivatives experience).
  - **1 discretionary technical trader transitioning to systematic strategies** (high risk of falling for 3D green-plateau visual illusions).
- **Within-Subject Counterbalanced Crossover Design**:
  - Every participant evaluates **4 real BTCUSDT 2024–2025 strategies** (names anonymized as `Strategy A/B/C/D`, trap labels stripped, 2025 OOS layer locked/hidden during judgment!):
    - **Set X**: `trap_beta_plateau` (Beta Mirage) + `funding_carry_mr` (Real OOS survivor).
    - **Set Y**: `trap_fee_doubletouch` (Microstructure Inversion) + `trap_overfit_multifilter` (Overfit 4-guard) OR `tv_supertrend` (Real baseline).
  - **Counterbalancing across $N = 5$**:
    - Participants P1, P3, P5: `Control (PR #3959 baseline)` on Set X → `Treatment (Possibility Lens)` on Set Y.
    - Participants P2, P4: `Treatment (Possibility Lens)` on Set X → `Control (PR #3959 baseline)` on Set Y.
  - Because every participant sees both interfaces on non-overlapping anonymized strategy sets, learning effects and strategy difficulty are counterbalanced cleanly within the 15-minute window.

---

## 3. Exact 15-Minute Session Timeline (Per Participant)

| Minute | Phase | Exact Protocol & Instrument | Logged Metrics |
|---|---|---|---|
| **0:00 – 1:30** | **1. Briefing & Baseline Calibration** | Standardized 90-second verbal script explaining the role ("You are deciding whether to allocate $10,000 live capital to an automated BTCUSDT perpetual strategy based on 2024 backtest evidence"). Zero hints about trap taxonomy. | Prior Pine/perp experience (1–5 scale). |
| **1:30 – 6:30** | **2. Block A (5 min, Interface 1 — 2 Strategies)** | **2.5 min per strategy**. Participant interacts freely with the assigned interface (`Control` or `Treatment`, 2025 OOS hidden) and submits: (i) **Deploy / Reject** binary decision; (ii) **Confidence** (50%–100% probability that 2025 OOS Sharpe > 0); (iii) **1-sentence primary risk reason**; (iv) **Recommended parameter coordinate** `(p0, p1)`. | Decision accuracy, Brier calibration score, Overconfidence Gap, Time-to-Decision (s), chosen `(p0, p1)` realized 2025 OOS Sharpe. |
| **6:30 – 7:30** | **3. NASA-TLX Short (Block A)** | Rapid 3-item mental workload check (Mental Demand, Effort, Frustration; 1–7 Likert) immediately after Block A. | Raw workload score (Block A). |
| **7:30 – 12:30** | **4. Block B (5 min, Interface 2 — 2 Strategies)** | Identical 2.5 min/strategy workflow on the second interface and remaining strategy set. For the final 90 seconds of the `Treatment` block, participant performs a **Bidirectional Round-Trip Micro-Task** on `trap_overfit_multifilter`: *"Identify which single Pine guard line inflates 2024 IS Sharpe without surviving or adds the most fragility, toggle it off, and verify the updated equity curve."* | Decision accuracy, Brier score, Overconfidence Gap, Time-to-Decision (s), Guard-ID accuracy (0/1), Round-Trip completion time (s). |
| **12:30 – 13:30** | **5. NASA-TLX Short (Block B)** | Identical 3-item mental workload check for Block B. | Paired $\Delta$ Workload (Treatment − Control). |
| **13:30 – 15:00** | **6. Ground-Truth Reveal & Debrief** | Unlock the hidden **2025 OOS layer** for all 4 strategies; ask two structured debrief questions: (1) *"Which single visual cue most changed your mind?"* (2) *"Was any panel confusing or overloaded?"* | Qualitative confusion flags (mapped to UI polish backlog). |

---

## 4. Quantitative Endpoints, Scoring Formulas & Go/No-Go Acceptance Criteria

Because $N = 5$ is a formative pilot (not powered for $p < 0.05$ parametric hypothesis testing on binary outcomes), we pre-register **directional paired effect criteria + usability kill-switches** rather than p-hacking small-sample t-tests:

1. **Primary Decision Accuracy**:
   $$\text{Acc}_i = \frac{1}{2}\sum_{s \in \text{Block}} \mathbb{I}\!\left[\text{Decision}_{i,s} = \mathbb{I}(\neg\text{is\_trap}_s \land \text{OOS\_SR}_s > 0)\right]$$
   - **Ship Gate**: Treatment pooled accuracy $\ge$ Control accuracy + `20 pp` (at least `+2` net correct decisions out of 10 paired trials) AND **zero** participants accept `trap_fee_doubletouch` or `trap_beta_plateau` under Treatment.
2. **Calibration / Anti-Illusion Gate (Testing H31)**:
   $$\text{Brier} = \frac{1}{N_{\text{trials}}}\sum (c_{i,s} - y_{i,s})^2, \qquad \text{Overconfidence} = \bar{c} - \bar{y}$$
   - **Kill Switch**: If Treatment increases mean stated confidence $\bar{c}$ by `> +10 pp` on traps *without* lowering trap acceptance rate, the visual encoding fails the anti-illusion check and must be simplified before shipping.
3. **Realized Parameter Choice Quality**:
   - Evaluate each participant's chosen `(p0, p1)` coordinate on the hidden **2025 OOS net grid** (`round1_grids.npz`); report paired median difference $\Delta\text{OOS\_SR}_{\text{Treatment} - \text{Control}}$ and fraction of participants avoiding catastrophic cliff cells (`OOS SR < -0.5`).
4. **Bidirectional Round-Trip Usability Gate**:
   - $\ge 4 / 5$ participants complete the full `Terrain → Trade → Pine Code Guard Toggle → Updated Curve` round-trip unassisted in `< 90 seconds` with zero verbal rescue prompts.
5. **Cognitive Load Guardrail**:
   - Mean NASA-TLX 3-item workload under Treatment must remain within `+1.0` point (on 1–7 scale) of Control, confirming that exposing the 4-axis possibility space does not overwhelm working memory (Cowan, 2010).

---

## 5. Materials, Telemetry & Ethics

- **Stimuli**: Served completely offline using `prototype/possibility_lens_offline.html` (with a URL query parameter `?study=control|treatment&hide_oos=1` trivial to add on top of the existing prototype) so zero network latency or live market noise confounds timings.
- **Telemetry**: Local JSON export of click timestamps, pointer drag paths, parameter coordinates, guard toggle events, and form responses—zero personal identifiable information (PII), anonymous IDs `P01`–`P05`.
- **Execution Note**: **Not executed in this research cycle (`[真人数据: 未实跑]`)**. All quantitative results reported in `PAPER.md` come strictly from historical Binance perpetual data (`[真实数据]`), exact geometric raycasting on real terrains (`[真实地形+精确几何光线投射模拟]`), and formal property tests (`[形式化属性测试]`).
