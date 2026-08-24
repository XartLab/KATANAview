# OpenTerminalUI → KATANAview reference inventory

**Change:** `openterminalui-product-migration`  
**Inventory scope:** existing files only in `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research`, `migration/baseline/`, and `docs/ux/`.  
**Workstream limits:** no browser automation, no implementation, no new screenshots, no source/PRD/baseline edits, no package installs.

## Normative boundary

This is an adaptive product migration, not an exact 1:1 clone. The KATANAview visual baseline is the only recorded primary target. OpenTerminalUI files are supporting references or inspiration; none is promoted to the KATANAview target. The roles below are deliberately conservative:

- **primary-target** — KATANAview's recorded canonical dark baseline and its target contract. It permits adaptive reconstruction only; it does not prove a passing implementation.
- **supporting-reference** — upstream product captures/readme imagery that may inform feature naming, broad composition, or comparative direction. It is not a pixel baseline.
- **inspiration-only** — marks/icons/landing decoration where no migration authority or reuse permission is recorded. It may not set target geometry or fidelity.
- **behavior evidence** — manifests, matrices, UX specifications, and logs that constrain states, interactions, data provenance, or migration semantics. They are not visual captures.

`available/readable` below means the file exists and was read or raster-decoded. It is not a visual-verification claim. For raster files, SHA-256 and dimensions were measured from local bytes; for text/JSON/Markdown, dimensions are not applicable but SHA-256 is safe. No browser viewport, responsive intent, or interaction behavior is inferred from pixel dimensions alone.

## Local KATANAview baseline and UX evidence

### Canonical target rasters — `primary-target`

These are the only files allowed to act as the KATANAview visual target. The manifest says the crop is the comparison artifact and that only matching theme/fixture dimensions are canonical.

| Exact path | Type | Availability/readability | Fidelity allowed | Surfaces represented | Missing states/responsive modes | Hash/dimensions safe |
| --- | --- | --- | --- | --- | --- | --- |
| `migration/baseline/default-web-product-crop.png` | PNG image | available/readable; PNG decodes | adaptive-reconstruction only | canonical dark `default-workspace-AAPL` product crop; shell, ticker, case/source ribbon, workspace tabs, watchlist, chart, DOM, tape, footprint, status footer | light and TV theme captures absent; no mobile/responsive capture; screenshot does not prove loading/empty/error/replay/interaction states | yes — SHA-256 `5b0325555ea235d49029c957f694632ea4b0484cd91a4ed81859cf1b343beb83`; `1232×742` |
| `migration/baseline/default-web-1280x900.png` | PNG image | available/readable; PNG decodes | adaptive-reconstruction only; raw-window source, not the product-crop comparator | original Web terminal raw window containing the canonical crop geometry | browser chrome/taskbar are included; no light/TV, mobile, or state-transition coverage | yes — SHA-256 `41df410691ee1f9aeb34667f0c598b7eebac2f5a77aebe36285743cff085fc4f`; `1280×900` |

> The measured crop digest is `5b0325555ea235d49029c957f694632ea4b0484cd91a4ed81859cf1b343beb83`. It is repeated in `reference-evidence.json` as the machine-bound source value.

The measured crop digest must be treated as the machine source of truth. The visual-baseline manifest (`migration/baseline/visual-baseline-manifest.json`) records the same path, `1232×742` crop, `1280×900` raw geometry, fixture, regions, thresholds, and theme policy.

### Noncanonical native rasters — `supporting-reference`

| Exact path | Type | Availability/readability | Fidelity allowed | Surfaces represented | Missing states/responsive modes | Hash/dimensions safe |
| --- | --- | --- | --- | --- | --- | --- |
| `migration/baseline/native-golden-latest.png` | PNG image | available/readable; PNG decodes | comparative/layout reference only; never canonical fidelity | native shell/workspace golden capture | `1552×903` does not match the canonical `1280×900`/`1232×742` rule; theme, fixture, state, and responsive provenance are not declared here | yes — SHA-256 `02fa3ae4a9dafd77a6ae176798669eacd164140e38409b1d67c9f80f7520afce`; `1552×903` |
| `migration/baseline/native-golden-1552x903.png` | PNG image | available/readable; PNG decodes | comparative/layout reference only; never canonical fidelity | native shell/workspace golden capture | same noncanonical-dimension limitation; no mobile/responsive or state provenance | yes — SHA-256 `e650a96aac85d52c9c70e5b2f26133aa78911aefc39d620c1698bd5631a3fd71`; `1552×903` |

### Local manifests, fixtures, contracts, and process records — `behavior evidence`

All paths in this section are available/readable. Hashes are safely determinable from bytes; dimensions are not applicable to text/JSON. Their fidelity is **behavioral/structural only; no pixel or responsive claim**.

- `migration/baseline/visual-baseline-manifest.json` — primary-target contract for dark/light/TV themes, default fixture, ten named comparison regions, geometry/color/change-ratio thresholds, required raw/crop dimensions, and pending capture command. It explicitly says light/TV files are pending and noncanonical dimensions cannot enter comparison. **Surfaces:** shell-command, ticker, case-source, workspace-tabs, watchlist, chart, DOM, tape, footprint, status-footer.
- `migration/baseline/default-layout-manifest.json` — target layout structure: 12 columns, row/margin/padding rules, 14 containers, persisted tab-stack/active-id semantics. **Surfaces:** workspace shell, panel containers, tabs, layout restore.
- `migration/baseline/inventory.json` — captured-reference index (`katana-web-terminal-wave0`), two dark window baselines, required views (`shell`, `default-workspace`, `watchlist`, `chart`, `dom`, `tape`, `footprint`, `status-bar`), 25 representative workflows, and 30 source paths. **Surfaces:** terminal launch, panel movement/stacking, restore/recovery, quote/orderflow/backtest/replay/theme/risk workflows.
- `migration/baseline/panel-parity-matrix.json` — 42 known panel rows and required evidence/cutover fields; named panel types are `watchlist`, `chart`, `orderbook`, `tape`, `footprint`, `liquidity`, `news`, `screener`, `options`, `ai`, `prediction`, `positions`, `order`, `alerts`, `heatmap`, `tvterminal`, `backtest`, `viz`, `financials`, `fundmetrics`, `shareholding`, `dividends`, `sentiment`, `events`, `rotation`, `optanalytics`, `portanalytics`, `correlation`, `stresstest`, `intel`, `fx`, `journal`, `web`, `vbtstats`, `vbtsweep`, `vbtmonthly`, `vbtmaemfe`, `evidence`, `flowsummary`, `orderflowchart`, `hotkeys`, and `orderflowdebug`. **Surfaces:** all registered panel lanes and their provenance/error/interaction contracts. Rows currently require evidence and many fields remain pending/null; this is not a pass.
- `migration/baseline/behavior-parity-matrix.json` — 18 FR rows, each requiring deterministic probe, test path, visual artifact where applicable, and `evidence_status=passed`; current rows include pending probes/artifacts. **Surfaces:** startup, 14-container layout, migration round-trip, registry/routing, panel content, theme/replay/risk behavior as named by FR rows.
- `migration/baseline/migration-matrix.json` — v0/v1/v2 workspace migration mappings and invalid-record degradation rules. **Surfaces:** persisted workspaces, containers, groups, selected-symbol fallback, recovery from malformed/unknown records.
- `migration/baseline/contracts/shared-contracts.json` — frozen `PanelSpec`, `PanelInstance`, `Workspace`, `QuoteState`, `CommandPlan`, `RiskVerdict`, and `ThemeTokens` shapes. **Surfaces:** domain/data/theme boundaries; not a visual capture.
- `migration/baseline/fixtures/workspace-v0.json`, `migration/baseline/fixtures/workspace-v1.json`, `migration/baseline/fixtures/workspace-v2.json` — migration fixtures for three workspace storage shapes. **Surfaces:** restore/migration/recovery; no pixels.
- `migration/baseline/fixtures/workspace-invalid.json` — invalid workspace fixture. **Surfaces:** recovery/error behavior; no pixels.
- `migration/baseline/migration-notes.md` — states that the legacy Web tree is read-only evidence, no new screenshot is generated in Wave 0, and visual collection belongs to the visual-baseline lane. **Surfaces:** migration source-of-truth boundary.
- `migration/baseline/agent-ownership.md` — read-only baseline and lane ownership rules; forbids treating fixture/replay as LIVE and forbids second sources of truth. **Surfaces:** migration governance, not UI pixels.
- `migration/baseline/validate-visual-evidence.py` — pure dimension/evidence validator tooling, not evidence itself. **Surfaces:** canonical raw/crop validation; no visual target beyond paths it validates.

### Declared but missing local evidence

These exact paths are named by `visual-baseline-manifest.json` but do not exist, so availability is **declared-missing/unreadable**; hash and dimensions cannot safely be determined:

- `migration/baseline/light-product-crop.png` — intended light-theme product crop; no state or responsive modes available.
- `migration/baseline/tv-product-crop.png` — intended TV/terminal-theme product crop; no state or responsive modes available.
- `migration/baseline/visual-comparison-report.json` — declared comparison report; no measured comparison is available.
- `migration/baseline/evidence/watchlist/` and `migration/baseline/evidence/chart/` (and other per-panel evidence directories implied by the matrix) — no contained evidence bundle was found.

### Excluded machine artifact

`migration/baseline/__pycache__/validate-visual-evidence.cpython-311.pyc` is present but excluded as an unreadable/non-authoritative machine artifact; it is not visual/reference evidence. A hash is determinable, dimensions are not applicable, and it must not be used as a validator source.

### UX/ATAS specification files — `behavior evidence`

All files below are available/readable Markdown. SHA-256 is safe; dimensions are not applicable. Fidelity is **behavior/state guidance only**, never a screenshot or pixel baseline. They describe expected states and interactions but do not supply local image/recording evidence or responsive measurements.

- `docs/ux/README.md` — evidence workflow/index and operator-in-the-loop sampling rule.
- `docs/ux/ATAS_CAPTURE_PROTOCOL.md` — per-widget sampling template; explicitly requires empty/loading/error/permission states and interaction priority when samples arrive.
- `docs/ux/UX_DECISION_LEDGER.md` — locked product decisions: fixture/replay provenance must be visible, trading is locked by default, bubble caps/TTL, theme-owned up/down colors, and a single price-feed source.
- `docs/ux/TRADING_ROUTINE_LOG.md` — real-use friction log; includes a recorded quote-lane/chart/DOM versus tape/footprint price-anchor divergence.
- `docs/ux/ORDERFLOW_ACCEPTANCE_GATES.md` — five gates for data provenance, 0/5/30-minute visual capture, interaction documentation, performance telemetry, and user lock decisions. It states the current Vitest setup cannot assert real pixels/computed style.
- `docs/ux/ATAS_COMPATIBILITY_MATRIX.md` — implemented/schema-reserved/not-implemented matrix for Smart DOM, Footprint, Heatmap, Smart Tape, and Templates/Workspaces/Layouts.
- `docs/ux/RENDERING_DOCTRINE.md` — render-layer and performance rules for charts, DOM, tape bubbles, footprint, heatmap, tooltips, resize, and cleanup; not appearance evidence.
- `docs/ux/atas-capture/README.md` — ATAS source-material index; says missing panel material must be requested rather than guessed.
- `docs/ux/atas-capture/dom-ladder.md` — Smart DOM/DOM Trader columns, controls, interactions, state model (loading, fixture playback, live reserved, paper reserved, disconnected, locked trading, positions/orders, replay), and missing hand-feel/color samples.
- `docs/ux/atas-capture/footprint.md` — Footprint content/display/color/imbalance/filter modes, interactions, states, and missing color/variant samples.
- `docs/ux/atas-capture/heatmap-depthmap.md` — Heatmap data layers, variants, interactions/states, and missing color/mapping/performance samples.
- `docs/ux/atas-capture/smart-tape.md` — Smart Tape controls/filters/speed, interactions/states, and missing speed-window/insertion-direction samples.
- `docs/ux/atas-capture/hotkeys-riskgate.md` — trading hotkeys, risk-gate state model, locked-trading safety behavior, and missing key-conflict/locked-prompt samples.
- `docs/ux/atas-capture/templates-presets.md` — Template/Workspace/Layout operations, confirmation/error states, and missing official preset names/modal wording.
- `docs/ux/atas-capture/workspace-layout.md` — user-provided ATAS shell/layout observations, tab/docking/workspace priorities and explicit KATANAview decisions; missing tab-drag and active-cell highlight samples.

No screenshots or videos are present under `docs/ux/`; these documents cannot prove ATAS appearance, exact colors, or responsive behavior.

## Upstream OpenTerminalUI checkout

The upstream checkout is readable from the supplied path. Its root README states that the screenshots were captured from a rebuilt Docker image at `http://localhost:8000`, with seeded account data for populated portfolio/watchlist/paper-trading/journal views. That provenance makes the images useful supporting references, but it does not make them KATANAview targets. The README is a product description/gallery, not a BrowserPort observation bundle.

### Upstream README and textual artifact

| Exact path | Type | Availability/readability | Role | Fidelity allowed | Surfaces represented | Missing states/responsive modes | Hash/dimensions safe |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `README.md` | Markdown | available/readable | supporting-reference | directional/adaptive reference only; never 1:1 | terminal shell, mission control, markets/research, portfolio/risk, backtesting/model lab, F&O, cross-asset, AI/intelligence, ops/settings; links and captions name the gallery below | README describes seeded populated screens, not loading/empty/error/focus/keyboard/transition behavior; no viewport matrix or responsive contract | yes — SHA-256 `56b2dd6c79c52fd0e2d2f8fa75730af7bbcbf5f98440e49bc8ff0b30979d5838`; dimensions N/A |
| `docs/backtesting/README.md` | Markdown | available/readable | behavior evidence | behavioral/feature reference only; no pixel fidelity | backtesting/model-lab milestones, analytics, walk-forward/Monte Carlo/optimization compatibility | milestone status is incomplete; no screenshots, viewport, interaction traces, loading/error states, or visual metrics | yes — SHA-256 `5719add74b63d53f54c5e1fd4698514a721c3ca6311cc7b998815451bcd1f709`; dimensions N/A |

### Upstream product screenshots — `supporting-reference`

Every path in the following list is an existing, decodable PNG unless noted. Each carries directional/adaptive reference fidelity only: it may inform information hierarchy, density, panel composition, or named surface coverage, but it is not a KATANAview pixel baseline. Screenshot state is a seeded/populated capture where the README says so; loading, empty, error, keyboard, focus, hover, animation, and replay states are not recorded. No responsive mode is claimed from image dimensions; a portrait-ish raster may simply be a component/gallery crop.

**Mission Control & navigation** — `3360×2100` for each listed file; hash/dimensions safe for each:

- `assets/screenshots/home.png`
- `assets/screenshots/launchpad.png`
- `assets/screenshots/market-dashboard.png`
- `assets/screenshots/account.png`

**Equity research & markets** — `3360×2100` for each except `chart-workstation.png` (`3232×2700`); hash/dimensions safe for each:

- `assets/screenshots/market-view.png`
- `assets/screenshots/stock-detail.png`
- `assets/screenshots/security-hub-india.png`
- `assets/screenshots/financial-analysis.png`
- `assets/screenshots/chart-workstation.png`
- `assets/screenshots/multi-timeframe.png`
- `assets/screenshots/dom.png`
- `assets/screenshots/time-and-sales.png`
- `assets/screenshots/split-compare.png`
- `assets/screenshots/market-heatmap.png`
- `assets/screenshots/hotlists.png`
- `assets/screenshots/watchlist.png`
- `assets/screenshots/screener.png`
- `assets/screenshots/factor-dashboard.png`
- `assets/screenshots/relative-strength.png`
- `assets/screenshots/sector-rotation.png`
- `assets/screenshots/dividends.png`
- `assets/screenshots/insider-activity.png`

**Portfolio, risk & trading** — `3360×2100` for each listed file; hash/dimensions safe for each:

- `assets/screenshots/portfolio.png`
- `assets/screenshots/portfolio-lab.png`
- `assets/screenshots/portfolio-optimizer.png`
- `assets/screenshots/risk-dashboard.png`
- `assets/screenshots/correlation-dashboard.png`
- `assets/screenshots/cockpit.png`
- `assets/screenshots/paper-trading.png`
- `assets/screenshots/position-sizer.png`
- `assets/screenshots/trade-journal.png`
- `assets/screenshots/alerts.png`

**Quant research & backtesting** — `3360×2100` for each listed file; hash/dimensions safe for each:

- `assets/screenshots/backtesting.png`
- `assets/screenshots/model-lab.png`
- `assets/screenshots/model-governance.png`
- `assets/screenshots/algorithm-framework.png`
- `assets/screenshots/stat-lab.png`
- `assets/screenshots/pair-trading.png`

**Futures & options** — `3360×2100` for each listed file; hash/dimensions safe for each:

- `assets/screenshots/fno-option-chain.png`
- `assets/screenshots/fno-greeks.png`
- `assets/screenshots/fno-futures.png`
- `assets/screenshots/fno-oi.png`
- `assets/screenshots/fno-strategy.png`
- `assets/screenshots/fno-pcr.png`
- `assets/screenshots/fno-flow.png`
- `assets/screenshots/fno-heatmap.png`
- `assets/screenshots/fno-expiry.png`
- `assets/screenshots/option-greeks-calculator.png`

**Cross-asset & macro** — `3360×2100` for each listed file; hash/dimensions safe for each:

- `assets/screenshots/commodities.png`
- `assets/screenshots/forex.png`
- `assets/screenshots/crypto.png`
- `assets/screenshots/etf-analytics.png`
- `assets/screenshots/mutual-funds.png`
- `assets/screenshots/bonds.png`
- `assets/screenshots/yield-curve.png`
- `assets/screenshots/bond-analytics.png`
- `assets/screenshots/economic-terminal.png`
- `assets/screenshots/data-quality.png`

**Intelligence, AI & platform** — `3360×2100` except `ai-agent.png`, `agent-debate.png`, and `strategy-lab.png` (`1120×2100`); hash/dimensions safe for each:

- `assets/screenshots/news-sentiment.png`
- `assets/screenshots/intelligence-timeline.png`
- `assets/screenshots/ai-agent.png`
- `assets/screenshots/agent-debate.png`
- `assets/screenshots/strategy-lab.png`
- `assets/screenshots/research.png`
- `assets/screenshots/oms-compliance.png`
- `assets/screenshots/ops-dashboard.png`
- `assets/screenshots/plugins.png`
- `assets/screenshots/settings.png`
- `assets/screenshots/saved-views.png`

The screenshot hashes are safe to determine for each file, but this inventory intentionally records the path/type/dimensions and role rather than duplicating 68 long digests. A future EvidencePort receipt must bind the exact bytes it compares, not rely on these screenshots as an implicit target.

### Upstream legacy/marketing raster assets — `supporting-reference`

These are available/readable PNGs and may show broader product/landing compositions. Their role is supporting-reference only; the checkout does not declare them as KATANAview authority. They are not used as a target or copied here. Hash/dimensions are safe for every file:

| Exact path | Dimensions | Surfaces represented |
| --- | --- | --- |
| `assets/Advanced_Portfolio_Monitoring.png` | `1918×947` | portfolio monitoring |
| `assets/Advanced_Workstation_6_Charts.png` | `1919×943` | six-chart workstation |
| `assets/Back_testing.png` | `1919×948` | backtesting |
| `assets/Backtesting_Models_Simulations.png` | `1919×943` | model simulations |
| `assets/Enhanced_Fundamental_Analysis.png` | `1918×942` | fundamental analysis |
| `assets/Enhanced_Home_Screen.png` | `1919×947` | home/mission control |
| `assets/Login_Page.png` | `1919×944` | login |
| `assets/Stock_Screen.png` | `1919×943` | stock/security screen |

All have one captured state only; no responsive/state-transition/interaction provenance is available. The upstream logo is not a KATANAview branding authority.

### Upstream landing/public assets — role is intentionally split

- **`inspiration-only` brand/landing assets:**
  - `frontend/public/favicon.png` — PNG, `273×259`, available/readable, hash/dimensions safe; favicon mark only; no target geometry or responsive behavior.
  - `frontend/public/icon-192.png` — PNG, `192×192`, available/readable, hash/dimensions safe; app icon only.
  - `frontend/public/icon-512.png` — PNG, `512×512`, available/readable, hash/dimensions safe; app icon only.
  - `assets/logo.png` — PNG, `972×278`, available/readable, hash/dimensions safe; upstream brand mark only.
  - `frontend/public/landing/assets/logo.png` — PNG, `972×278`, available/readable, hash/dimensions safe; brand mark only.
  - `frontend/src/assets/logo.png` — PNG, `972×278`, available/readable, hash/dimensions safe; source logo only.
  - `frontend/public/landing/screenshots/home-3d.png` — **file extension is `.png` but content decodes as JPEG**, `909×540`; available/readable, SHA-256 `753c0978e7c7aa45f22feb7094b02f49d3181cadcb4faddca96066b922448720` safe. It is a landing decoration/reference only; the mislabeled container and absent camera/runtime provenance make it unsuitable as a spatial target.

- **`supporting-reference` landing gallery:** each path is available/readable PNG, hash/dimensions safe, directional/adaptive fidelity only, one seeded/static view, and no declared responsive/state/interaction coverage. The 3360×2100 files are not evidence of a particular viewport; portrait dimensions are not evidence of mobile behavior.
  - `frontend/public/landing/assets/screenshots/agent-debate.png` — `1120×1973`
  - `frontend/public/landing/assets/screenshots/ai-agent.png` — `1120×2100`
  - `frontend/public/landing/assets/screenshots/backtesting.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/chart-workstation.png` — `3232×2046`
  - `frontend/public/landing/assets/screenshots/cockpit.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/commodities.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/factor-dashboard.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/financial-analysis.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/fno-option-chain.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/home.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/intelligence-timeline.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/market-view.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/model-lab.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/news-sentiment.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/portfolio-lab.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/portfolio.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/risk-dashboard.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/screener.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/security-hub-india.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/stock-detail.png` — `3360×2100`
  - `frontend/public/landing/assets/screenshots/strategy-lab.png` — `1120×1780`
  - `frontend/public/landing/assets/screenshots/watchlist.png` — `3360×2100`

## Reference roles, fidelity, and route decision

### Local target record

The canonical KATANAview crop is the `primary-target` source for this change. The migration is adaptive: preserve the recorded shell/workspace/orderflow information architecture and target dimensions where feasible, while allowing documented KATANA native-runtime adaptations. `requestedFidelity` and `effectiveFidelity` are both `adaptive-reconstruction`; no downgrade is being claimed. This record is schema-aware but remains **approval-pending and fidelity-unverified** until a contained reconstruction/graybox and independent comparison exist.

- **Object dimensionality:** `2d` — the source is a flat screen-space crop; no depth/occlusion/camera evidence is asserted.
- **Camera model:** `none`.
- **Interaction model:** `none` in the raster itself; behavior is supplied separately by manifests/UX docs.
- **Output surface:** `screen-space-ui`.
- **Route:** `2d`, confidence `0.98`.
- **Uniform composition:** the ten manifest-defined comparison regions are each treated as one named rectangular comparison unit (`1×1`) for planning binding; this is a manifest structure, not an inferred internal widget grid. The JSON records `uniform: true` and all regions have `breaksFrom: []`.

### Upstream role guard

OpenTerminalUI's README/gallery, legacy assets, and landing gallery remain `supporting-reference` or `inspiration-only`. They may supply broad surface vocabulary (terminal shell, charts, DOM/time-and-sales, portfolio/research/F&O/AI workspaces), but they cannot override the local baseline's geometry, theme policy, fixture, or required region list. No upstream screenshot is treated as an exact target. The upstream brand/logo files are inspiration-only because no KATANAview branding decision or asset-reuse approval is recorded.

## Later BrowserPort / EvidencePort work required

This workstream did not run either port. The following captures are required before any fidelity/verification claim:

1. **Baseline BrowserPort (or equivalent original-surface capture):** capture the original Web terminal under the manifest's fixed `1280×900` raw window and `1232×742` product crop, with `default-workspace-AAPL`, dark theme, deterministic font/device scale, final URL/status/readiness, and browser chrome/taskbar excluded from the product crop. Record DOM/accessibility structure, computed styles, assets, viewport/device scale, locale/color scheme, dynamic regions, and provenance. The existing PNGs provide raster source bytes but not this full observation bundle.
2. **KATANA native-surface capture:** use the matching native-surface adapter for the Rust/GPUI target (BrowserPort itself may not be the right runtime). Capture the same canonical dimensions/fixture and required views: shell, default-workspace, watchlist, chart, DOM, tape, footprint, and status-bar. Capture dark first, then create/capture the missing light and TV references specified by the baseline manifest; do not label missing references as passes.
3. **State/interaction captures:** exercise the manifest/UX-described launch, move/resize, tab-stack, restore, invalid-record recovery, panel alias, unavailable data, large-table scroll, quote selection, orderflow updates/empty stream, thresholds, multi-instance, locked trade ticket, fixture provenance, theme switch/restart, replay pause/resume, source unavailable/recovery, successful/failed backtest, and blocked trade intent. Capture before/after state, focus, keyboard/mouse trigger, timing/easing/interruption, and data-source badge. The ATAS docs specify expected states but do not replace these captures.
4. **EvidencePort comparison:** independently compare baseline and KATANA renders at every declared viewport/theme/fixture. Bind exact source/implementation/diff paths and hashes. Use the baseline's geometry keypoint (`≤2px`), semantic-color exactness, required-region changed-pixel ratio (`≤0.02`), whole-product changed-pixel ratio (`≤0.05`), missing-reference failure, and capture-error failure rules. Keep dynamic masks narrow and named; do not mask a whole panel.
5. **Responsive/accessibility coverage:** no mobile or responsive modes are currently represented. Add explicit desktop/mobile (or justified native-window) viewport observations, text-fit/overflow checks, keyboard/focus/announcement evidence, reduced-motion behavior, and loading/empty/error/permission states before claiming complete surface coverage.
6. **Independent replay receipt:** EvidencePort must replay the interaction/state scenarios independently of the builder and emit a hash-bound report. A passing build or a static screenshot alone cannot satisfy the fidelity contract.

## Claims that remain unverified

- No visual verification, BrowserPort capture, EvidencePort comparison, or fidelity receipt was produced here.
- The canonical dark baseline is available/readable, but no comparison report exists and the native golden images are noncanonical dimensions; therefore `verified`, `exact`, `pixel-perfect`, `1:1`, and `complete` are not supportable.
- Light and TV canonical baselines are declared but missing; theme coverage is incomplete.
- No responsive/mobile viewport contract is recorded locally; upstream raster dimensions do not establish responsive behavior.
- No screenshot/recording evidence proves loading, empty, error, stale/disconnected, replay, focus, keyboard, hover, or transition states for the upstream gallery. Local UX docs name several states but remain behavior evidence, not visual proof.
- ATAS appearance/color claims remain unverified because local docs cite external documentation and explicitly list missing hand-feel/color samples.
- The upstream `home-3d.png` is readable as JPEG despite its `.png` suffix; it is not a 3D target and provides no camera/runtime evidence.
- Panel and FR parity matrices contain pending/null evidence by their own cutover rules; they cannot be reported as passed.
- Upstream README/product screenshots are not implementation authority for KATANAview. No claim is made that KATANAview should reproduce all upstream pages or branding.

## Pure reference validation status

`reference-evidence.json` is a valid planning-stage v2 adaptive record for the single local primary target. `designer-pipeline reference check` is expected to return **blocked** (not ready) because approval is pending and no graybox/reconstruction evidence has been produced in this evidence-only workstream. This is a contract-valid planning state, not a fidelity failure; it must not be upgraded to ready without the later artifacts above.
