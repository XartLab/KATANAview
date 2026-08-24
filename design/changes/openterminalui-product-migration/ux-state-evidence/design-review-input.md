# Design Review Input

## Review frame

**Change:** OpenTerminalUI full-product capability migration into KATANAview  
**Surface mode:** **Operate**  
**Change class:** product expansion and native-shell refinement; **not** a visual redesign and not a React-shell transplant  
**Primary audience:** Windows market operators, equity/quant researchers, portfolio/risk users, derivatives researchers, AI research users, and operations/compliance administrators working under time and evidence pressure  
**Non-goals:** no UI implementation, no package/runtime adoption, no second product shell, no LIVE execution, no simulated fills, no AI/MCP write tools, no first-release plugin/script loading, and no visual-verification claim

The product direction is evidence-first terminal operation: preserve KATANAview’s native Workspace/Panel/link/provenance/PAPER identity while absorbing upstream user outcomes. The migration input is explicit that source, tests, screenshots, and five mounted fixture views are discovery evidence only; all 42 panel rows and 18 behavior rows remain pending. [D1]

## Design authority and visitor-mode consequences

1. **The brief wins.** GPUI is primary; upstream React components/pages are behavior and information-architecture evidence. [D2]
2. **Operate mode optimizes task completion and repeated scanability.** The quietest direction that preserves safety, status, data density, focus, and recovery is preferred over page-by-page novelty. [D3]
3. **This is expansion, not hidden redesign.** Existing PanelSpec/PanelInstance, Workspace, A/B/C/D/independent, GO→A, kd-feed, Evidence, and PAPER/RiskGate semantics remain visible product grammar. [D4]
4. **Real states are part of the product.** Every admitted capability owes normal/loading/empty/partial/stale/offline/error/permission/success/recovery behavior, keyboard/focus/platform semantics, provenance, and reduced-motion behavior before navigation/cutover. [D5]
5. **No theme-by-upstream.** OpenTerminalUI’s tokens and component examples can provide concepts; KATANA themes, density, and native evidence authority remain decisive. [D6]

## Proposed product information hierarchy

This hierarchy clarifies product priority without prescribing a GPUI implementation.

### Level 0 — persistent truth and safety

Always reachable and never replaced by page chrome:

- release/identity mode: `local-single-user` or `team-multi-user`;
- environment and execution posture: `PAPER · LOCKED` and RiskGate result when relevant;
- current global DataStatus/source posture: LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR/DISCONNECTED/UNAVAILABLE;
- shell-wide incident or permission state only when impact is truly shell-wide.

**Rule:** Level 0 cannot collapse to color, an icon, a tooltip, or motion. It survives narrow windows and 200% text scaling. The existing native shell already carries replay/source/evidence/PAPER rows, but its current `DESK · Live Market` string beside fixture status shows why the final hierarchy needs one reconciled truth model rather than competing labels. [D7]

### Level 1 — operator context

- active Workspace and container/tab;
- active product area (`MKT`, `DESK`, `LAB`) and role-appropriate capability entry;
- current instrument identity/type/market and link group A/B/C/D/independent;
- portfolio/account/environment, expiry, universe, run, or artifact identity when relevant.

**Rule:** Changing product area or capability does not reset this context. Upstream `trader/quant/pm/risk/ops` presets map most naturally to Saved Workspace/templates, not to a new competing primary navigation system. [D8]

### Level 2 — active task surface

One dominant user job per active panel/container:

- observe/compare market state;
- inspect security/research evidence;
- build/run a screen, risk scenario, strategy, or backtest;
- inspect portfolio/F&O/news/AI/Ops result;
- configure or govern an allowed object.

**Rule:** A route/page composite is decomposed into one or more approved PanelSpec outcomes only when the job, minimum size, state model, and persistence behavior are distinct. A page count is not an information architecture. Upstream Security Hub, Portfolio, Backtesting, and News are composites rather than generic primitives. [D6]

### Level 3 — status, provenance, and limitations

Adjacent to the result, not relegated to Ops:

- source/provider/fallback and event/retrieval/as-of times;
- unit/currency/time zone/market session;
- quality/freshness/sequence/version;
- query/model/calculation/data/code version and parameters;
- missing inputs, confidence/limitations, run/artifact/correlation id;
- weakest-state inheritance for mixed inputs.

**Rule:** The compact summary is visible; detail is one keyboard action away. Provenance is not a card decoration and not optional metadata. [D9]

### Level 4 — secondary tools and configuration

Filters, display options, compare/export, panel settings, provider detail, and workflow history may collapse into named controls at constrained widths. Their state persists at the correct user/Workspace/PanelInstance level.

**Rule:** Secondary tools collapse before safety, context, essential values, units, or recovery. Essential information is never available only by hover.

### Level 5 — diagnostics and audit

Detailed health, trace, audit, migration warning, delivery receipt, and policy evidence are available from the affected result/action and through Ops where appropriate.

**Rule:** A normal user sees actionable scope; an authorized operator can reach correlation/owner/rollback evidence. Secret or cross-tenant data is never disclosed by diagnostics.

## Navigation and capability grouping clarification

Keep the incumbent shell vocabulary and use Workspace/Panel semantics as the one composition model:

| Entry family | Product meaning | Included outcomes | Constraint |
|---|---|---|---|
| `MKT` | Observe markets and events | Watchlist/hotlists, chart/orderflow, Security Hub, cross-asset/macro, news/timeline, alerts | GO/Watchlist routes bare symbol to A only. |
| `DESK` | Work an evidence-bearing decision | Research/screener/factors, portfolio/risk, F&O, journal, saved artifacts | PAPER/LOCKED and provenance remain visible. |
| `LAB` | Run reproducible bounded analysis | Backtest, statistical/pair research, Model/Portfolio Lab, AI Strategy Lab bounded compute | Jobs expose immutable run lifecycle and no execution promotion. |
| Command/GO | Fast universal access | symbol, aliases, verbs, capability routing, command palette | Deterministic precedence; ambiguous/destructive text does nothing until explicitly resolved. |
| Role-gated Ops/Settings | Govern product state | provider/data quality, audit/restrictions/kill switch, model/plugin governance, identity/settings | Does not become a second shell; high-risk operations are permissioned, confirmed, audited, reversible. |

**Product clarification:** `Mission Control`, `Launchpad`, and upstream role presets should be treated as entry views or Saved Workspace templates within this hierarchy, not independent permanent navigation roots. This removes the PRD ambiguity between “enter all capabilities from MKT/DESK/LAB, Mission Control, Launchpad…” and preserving one shell. [D10]

## Component-capability review inputs

These are behavior capabilities to resolve against project-owned GPUI components before any library or code choice. Upstream providers/components do not become the model. [D11]

| Capability | Required contract |
|---|---|
| Shell landmark and status strip | Named regions; Level 0 truth; keyboard entry; scope-aware status; narrow-window preservation. |
| Workspace/container tab system | Create/switch/rename/save/restore/move/close; singleton/multi-instance rules; active/inactive focus model; migration warnings; unsaved guardrail. |
| GO/command combobox | Parsing/ambiguity/error, keyboard suggestions, exact A-only routing, aliases/verbs, preserved input, polite result announcement. |
| Panel frame/header | Instrument/group/status/provenance summary, panel-local settings, minimum size, loading/empty/partial/stale/offline/error/permission states, no invented data. |
| Dense virtualized table/grid | Stable row identity/focus/sort/filter/selection under update; headers/units/missing values; keyboard movement; 5,000-row semantics. |
| Chart/heatmap/visual evidence surface | Stable viewport; keyboard exploration; summary/data-table alternative; source/as-of; direct reduced-motion updates. |
| Long-task/run status | QUEUED/RUNNING/SUCCEEDED/PARTIAL/FAILED/CANCELLED; run id; phase/progress/elapsed; cancel/resume/retry; immutable result link. |
| Provenance/limitation disclosure | Compact weakest-state summary plus keyboard-reachable detail and copy/export with redaction. |
| Form/query/rule builder | Label/unit/scope/constraints; AND/OR or leg structure; field errors and summary; review before consequential action; draft preservation. |
| Confirmation/verdict | Consequence-first copy; safe initial focus; exact object/environment; cancel/confirm; audit/rollback; LOCKED no-side-effect verdict. |
| Notification/timeline | Dedup/grouping, source/time/severity/status, pause-follow behavior, notification center mirror, restrained announcements. |
| Context-scope picker | AI/data/tool context visibility, allowlist, local/remote boundary, explicit expansion/save action, no hidden write class. |
| Settings/provider chain | User/Workspace/Panel scope, precedence, secret-safe fields, provider order/fallback visibility, conflict/migration/recovery. |

## Product-level design clarifications required

The PRD is strong on scope and safety but several statements remain generic or under-specified as product behavior. The following clarifications should be accepted or revised before implementation design; none selects a framework or rendering technique.

| ID | Generic/under-specified statement | Product-level clarification proposed | Why it matters / source |
|---|---|---|---|
| C1 | “Users can enter all passed capabilities from MKT/DESK/LAB, Mission Control, Launchpad, GO, Command Palette…” | Make MKT/DESK/LAB the persistent product-area model; Mission Control/Launchpad are entry/Saved Workspace views; GO/Palette are fast routes. No capability gets a parallel page-only home. | Prevents three competing IAs and preserves one shell. [D10] |
| C2 | “All Native/compatible pages share density, theme, status labels, focus, and keyboard semantics.” | Approve the Level 0–5 hierarchy above and require one shared state vocabulary, shortcut-precedence map, panel focus model, table/grid model, dialog model, and result-provenance disclosure. | “Shared” is not a behavior contract. [D12] |
| C3 | “Reduced motion and narrow windows have explicit behavior.” | Adopt the minimal operational posture and information-preservation priority in `accessibility-motion-gates.md`; define an approved minimum window and Windows scaling matrix before implementation gate. | Current PRD names the obligation but no supported minimum or substitutions. [D12] |
| C4 | “Declared assistive-tech smoke” is a release gate. | Name the supported Windows accessibility stack(s), core journey subset, expected platform semantics, and evidence owner. DOM ARIA is reference only. | Without a named assistive-tech target, pass/fail is not reproducible. [D2][D13] |
| C5 | DataStatus must be visible, but placement/scope is not resolved. | Require Level 0 global status only for global impact; each panel/result owns its most specific status; mixed results display weakest state plus an input-status disclosure. | Avoids banner fatigue and contradictory “Live”/fixture labels. [D7][D9] |
| C6 | Loading/empty/error structures are required, but refresh behavior is not consistently stated. | Keep last valid content during refresh with an “Updating” state; use blank skeleton only before first usable content; preserve focus/viewport/draft; distinguish no records, no selection, not configured, unavailable, denied, and failed. | Prevents full-surface resets and generic empty cards. [D5] |
| C7 | Long tasks show lifecycle/progress/cancel rules. | Require run id, phase, bounded/unknown progress, elapsed time, safe navigation-away behavior, cancellation result, retry/resume relationship, immutable inputs, and terminal state language for every long task. | Aligns backtest/risk/AI/report recovery across domains. [D14] |
| C8 | “Permission denied can be explained and audited.” | Define local-single-user behavior (no fake login/RBAC) separately from team mode; denial identifies action/object/current mode or role and a real escalation route, while revealing no protected fields. | Stops fake account UX and empty-as-denied behavior. [D15] |
| C9 | Saved View/Research Artifact persistence is broad. | Approve object-specific save/overwrite/conflict/migration/undo or rollback semantics and clearly list what each artifact captures (context, versions, state, missing inputs) and does not capture (secrets, execution authority). | Users must know whether “Save” preserves evidence or only layout. [D16] |
| C10 | PAPER can build/preview/check/review intents. | Standardize the verdict copy and state: LOCKED result is `REJECTED` plus exact no-side-effect consequence; no success-styled trade feedback; stale/invalid/expired/failed verdict requires fresh user resubmission. | Prevents execution theater and stale-intent replay. [D17] |
| C11 | F&O, risk, and research missing inputs use PARTIAL/UNAVAILABLE. | Approve a derived-value dependency rule: omit/block a derived number when any required input is missing; show the missing input and per-result weakest status; never substitute zero/default. | Prevents plausible but false completeness. [D18] |
| C12 | AI context is user-visible and reducible. | Make context a pre-submit editable scope with symbol/market/filter/artifact/tool classes; show local/remote provider and data boundary; saving is separate; external MCP remains unavailable until explicitly approved. | Makes read-only/data-boundary promises operable. [D19] |
| C13 | Alerts support test, trigger, retry, dedup, and delivery. | Permanently distinguish `TEST`, `TRIGGERED`, `DELIVERED`, `PARTIAL`, `FAILED`, and `SUPPRESSED/DEDUPED`; reconnection summary names missed/delayed window and duplicate suppression. | Prevents a test or partial delivery from appearing as a real complete alert. [D20] |
| C14 | Plugin marketplace/lifecycle is in the full target but first release disables loading. | First release uses a deliberate `UNAVAILABLE in this release` governance state, not an empty marketplace or install affordance. Later lifecycle UI appears only with approved job, permission, quarantine, cleanup, restart, and rollback evidence. | Avoids presenting a source placeholder as product capability. [D21] |
| C15 | Ops/Cockpit/Data Quality must show real health. | Define “unknown/not integrated/no history” separately from healthy/empty. Last-known health is stale; high-risk actions require fresh authority. Provide a non-dashboard diagnostic route if the dashboard fails. | Upstream includes sample Cockpit values and in-memory history caveats. [D6] |
| C16 | “Responsive” is named without a mobile product decision. | Treat responsive as Windows operational adaptation: canonical 1280×900 evidence, approved minimum desktop window, 200% text/zoom, DPI/monitor movement, long CJK/fallback. Do not infer a mobile primary client from upstream mobile nav. | Aligns evidence with the Windows-first product and prevents hidden scope. [D22] |
| C17 | Success states are not consistently scoped. | Reserve success for a requested durable transition/action and name its object/version/destination. Data arriving, AI answering, query returning, or RiskGate rejecting are domain results with their exact status, not generic success. | Prevents false assurance and noisy toasts. [D23] |
| C18 | Provenance fields are comprehensive, but the compact display contract is not. | Approve a compact result summary: status + source + as-of/fallback; one action opens detail for unit/time zone, quality/sequence/version, parameters, missing inputs, run/artifact/correlation id. | Makes 100% provenance coverage usable at terminal density. [D9] |
| C19 | Theme/status rules forbid color-only semantics but not all visual alternatives are named. | Require text plus stable shape/icon/border/pattern for state; charts/heatmaps require legend, missing-data mark, and structured alternative. Up/down color remains theme/market-defined. | Supports low vision/color vision and regional market conventions. [D24] |
| C20 | Current native risk control exposes a toggle to an “ARMED” state. | Under this PRD, the primary product must not expose a user path that suggests execution or simulated fills are armed. If an internal diagnostic state remains, it is not ordinary product navigation and cannot weaken reject-only evidence. | Aligns the visible product with the closed PAPER decision. [D7][D17] |

## Recovery model for review

Design reviewers should confirm the following consistent recovery pattern across all domains:

1. **Preserve:** keep last valid content, user draft, selection/focus, viewport, filters, run id, and immutable evidence.
2. **Scope:** name the smallest failed provider/panel/field/leg/role/channel/run/action.
3. **Classify:** empty, partial, stale, offline, error, permission denial, invalid, or unavailable are not interchangeable.
4. **Offer:** show only real actions—retry failed stage, change approved provider, inspect missing inputs, re-auth, resume, restore, rollback, or continue locally.
5. **Revalidate:** fresh authority/data is required before LIVE, a high-risk mutation, or reuse of a verdict.
6. **Reconcile:** announce recovered scope and unresolved degradation; dedup alerts/events and create linked attempts/runs rather than overwriting.
7. **Audit:** preserve correlation/run/artifact/version and high-risk actor/reason/result.

This model follows the PRD’s fail-closed provider/reconnect/task/persistence rules and plain-language requirement to lead with the consequence/action without enlarging the claim. [D9][D14][D23]

## Design completeness score

### Score: **6.4 / 10**

This is a design-readiness score for the current product contract plus this evidence pack. It is **not** a visual-quality, implementation-completeness, accessibility-conformance, or release-parity score.

| Dimension | Weight | Earned | Evidence-based assessment |
|---|---:|---:|---|
| Product identity and visitor mode | 1.0 | 0.9 | Native primary, Operate users, no second shell, PAPER/AI/plugin boundaries, and migration intent are unusually clear. The precise reusable visual foundation is not present in this workstream. [D2][D3] |
| Journey and domain coverage | 1.0 | 0.9 | UJ-1..UJ-9 and FR-1..FR-44 cover the complete target breadth with user outcomes and edge cases. Some cross-domain entry/exit rules still need acceptance. [D10][D25] |
| Information architecture | 1.0 | 0.55 | Shell/Workspace/Panel authority is strong, but MKT/DESK/LAB vs Mission Control/Launchpad/presets/page composites was under-specified; this pack proposes, but does not approve, one hierarchy. [D4][D10] |
| State and recovery completeness | 1.0 | 0.85 | PRD covers success/empty/partial/stale/error/timeout/recovery/permission/persistence; the journey matrix normalizes all ten states. Refresh, last-valid, and success semantics still need product acceptance. [D5][D14] |
| Safety and provenance | 1.0 | 1.0 | PAPER reject-only, RiskGate fail-closed, AI read-only, plugin disabled, provider truth, immutable evidence, and weakest-input provenance are explicit and product-level. [D9][D17][D19] |
| Accessibility behavior | 1.0 | 0.6 | Release obligation, keyboard/focus/non-color semantics, chart alternative reference, and detailed gates exist. Supported Windows assistive technology, native mapping, target sizes, actual contrast, and evidence are not yet established. [D12][D13] |
| Motion posture | 1.0 | 0.45 | Native tokens and reduced-motion intent exist and this pack defines minimal posture/substitutions. No validated project `MOTION.md`, change binding, or runtime evidence was available. [D24][D26] |
| Responsive/operational constraints | 1.0 | 0.45 | Windows-first and canonical evidence dimensions are clear; this pack defines preservation priorities. Approved minimum width, 200%/DPI matrix, panel minimums, and measured overflow remain open. [D22] |
| Component behavior readiness | 1.0 | 0.45 | Existing PanelSpec/panel lanes and upstream behavior examples are grounded; this pack identifies capability contracts. No hash-bound component resolution/verification or complete native state inventory exists. [D6][D11] |
| Verification readiness | 1.0 | 0.25 | Evidence authorities and thresholds are defined, but current 42/42 panel and 18/18 behavior rows are pending; native visual and assistive/motion/responsive proof is absent. [D1][D27] |
| **Total** | **10.0** | **6.4** | Strong product/safety contract; incomplete approved IA, foundations, detailed interaction decisions, and rendered/native evidence. |

### What would raise the score without implementation

- Accept or revise C1–C20 and record owners for any unresolved product decision.
- Produce/validate reusable project `DESIGN.md` and `MOTION.md` rather than treating this change evidence as a substitute.
- Freeze the supported Windows minimum window, text scaling/zoom/DPI and assistive-technology matrix.
- Approve the shared component behavior contracts, shortcut precedence, focus model, provenance disclosure, confirmation/verdict copy, and long-task model.
- Bind every admitted capability to applicable state, accessibility, motion, responsive, safety, and provenance evidence scenarios in the existing panel/behavior/visual authorities.

### What would not raise the score

- Adding screenshots, generic cards, routes, TSX/Rust files, component counts, or README claims without behavior and state evidence.
- Copying upstream DOM ARIA, mobile navigation, theme, or animation into the GPUI product without native proof.
- Marking a direction, source file, fixture, screenshot, or generic shell as passed release evidence.

## Design review agenda

Reviewers should decide, in order:

1. **Hierarchy:** accept/revise Levels 0–5 and MKT/DESK/LAB grouping; resolve Mission Control/Launchpad/preset role.
2. **State model:** accept distinctions and last-valid/refresh/recovery/success rules in `journey-state-matrix.md`.
3. **Safety language:** accept LOCKED/RiskGate, remote-AI, provider fallback, plugin-unavailable, and destructive confirmation outcomes.
4. **Accessibility:** name supported Windows assistive technology and minimum native semantic behavior; accept keyboard/focus/table/chart alternatives.
5. **Motion:** accept minimal operational posture and reduced-motion substitutions; route creation of the required project foundation.
6. **Responsive operations:** freeze minimum window/scaling/DPI evidence matrix and information-preservation priority.
7. **Evidence:** map each accepted clarification to the existing panel/behavior/visual authority; do not create a parallel pass list.

## Evidence gaps and explicit non-claims

- No UI was implemented or changed.
- No browser or native application was launched for this workstream.
- No screenshot, visual comparison, accessibility tree, assistive-technology run, contrast measurement, motion trace, responsive inspection, or performance measurement was produced.
- No project `DESIGN.md` or `MOTION.md` was found in the scoped repository read; this pack does not replace either design-pipeline foundation.
- The upstream checkout was read as source evidence only; it was not run or certified.
- Existing dark visual reference, current five fixture-mounted native views, and source/test presence do not prove migration parity. [D1]
- Verification claim for this planning pack: **unverified for rendered/visual/native behavior**; the written evidence files are internally reviewable planning artifacts only.

## Source index

- **[D1]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md:3-13` — conservative evidence posture, 42/42 and 18/18 pending, five fixture views, visual gaps, and upstream-not-run boundary.
- **[D2]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md:15-26` — native primary and non-negotiable product semantics.
- **[D3]** `skill://design-pipeline/references/impeccable-contract.md#Authority-and-intent`, `#Command-vocabulary`, and `#Verification-loop` — Operate mode, refinement/redesign boundary, harden/audit/critique, and bounded evidence.
- **[D4]** `CONTEXT.md:5-16,21-26` — project semantic authority for panels, link groups, Workspace, GO, kd-feed, Evidence/PAPER.
- **[D5]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:731-765,879-905` — required behavior/failure/security/migration evidence and cutover/recovery.
- **[D6]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:48-82,197-214` — upstream primitives/composites, chart/research evidence, test/screenshot posture, fallback and component caveats.
- **[D7]** `crates/katana-app/src/lib.rs:621-762` — current native shell information rows and risk control evidence; planning source, not accepted visual proof.
- **[D8]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/layout/TerminalShell.tsx:32-73,120-213,216-315` — upstream role presets and shell composition evidence.
- **[D9]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:617-646` — provider waterfall, offline/task lifecycle, quality, provenance DAG, weakest-input fail-closed behavior.
- **[D10]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:83-147,257-291` — key journeys and unified Shell/Workspace entry language.
- **[D11]** `skill://design-pipeline/references/component-capabilities.md#Public-lifecycle`, `#Provider-boundary`, and `#Phase-boundary` — framework-neutral behavior, provider boundary, and evidence requirement.
- **[D12]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:283-291,834-839` — generic shared design/accessibility statement and cross-cutting NFRs.
- **[D13]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/chart/ChartAccessibilityLayer.tsx:15-47` and `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md:61` — useful upstream pattern and explicit non-certificate/adapt-to-GPUI posture.
- **[D14]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:431-471,627-635,812-824` — long-task/run, recovery, cancellation, reliability, and immutable evidence requirements.
- **[D15]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:648-680` — local/team identity distinction, authorization, migration, scoped settings.
- **[D16]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:273-281,317-325,662-680` — Saved View/Research Artifact content, migration, retention, and settings persistence.
- **[D17]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:416-425,841-849` — PAPER reject-only and RiskGate/AI/plugin safety.
- **[D18]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:406-414,473-505` — risk and F&O missing-input/derived-value truth.
- **[D19]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:531-576,935-943` — AI context/tool/data boundary, bounded compute, provider behavior, external MCP residual decision.
- **[D20]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:362-380` — timeline/dedup/fallback and alert lifecycle/delivery behavior.
- **[D21]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:578-601` and `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md:146-154` — first-release plugin/script posture and upstream marketplace placeholder.
- **[D22]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:801-839,945-960` — Windows-first, performance/accessibility NFRs, baseline dimensions and assumptions.
- **[D23]** `skill://design-pipeline/references/plain-language.md#Put-the-Useful-Part-First`, `#Directness-Cannot-Enlarge-the-Claim`, `#Interface-Copy`, and `#Two-Pass-Review` — exact consequence/action and scope preservation.
- **[D24]** `docs/ux/UX_DECISION_LEDGER.md:22-31,61-74`, `crates/katana-theme/src/lib.rs:393-402,719-728`, and `skill://design-pipeline/references/motion-foundation.md#Two-Level-Contract` — fixture truth, theme-defined up/down, current motion intent, and missing foundation distinction.
- **[D25]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:83-147,178-220` — UJ-1..UJ-9 and complete target product domains/entry families.
- **[D26]** `skill://design-pipeline/references/motion-foundation.md#Required-Foundation-Shape`, `#Runtime-Capability-Policy`, and `#Validation` — required project motion posture and implementation gate.
- **[D27]** `skill://design-pipeline/references/qa-checklist.md#Browser-Visual-Checks`, `#Accessibility-Checks`, `#Motion-And-Component-Evidence`, `#Scorecard`, and `#Final-Verdict` — evidence categories and non-claim posture.
