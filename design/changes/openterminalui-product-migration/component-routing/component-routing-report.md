# OpenTerminalUI → KATANAview Component Routing Report

## Scope and authority

This report records requirements-first, framework-neutral component decomposition for the complete product-capability migration. It assigns capability ownership and future evidence obligations only; it is not an implementation plan.

Primary local authority:

- PRD consumed snapshot: `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md` (`sha256:919ae8a71f600238f0f75504ecd46f794881a3130b02078975fcceb89d6fe550`, `capturedAt: 2026-08-23T19:28:58.406Z`). This records the mutable review document bytes consumed at correction capture; it is not a promise that the document cannot change afterward. The snapshot covers FR-1–FR-44, NFR-5–NFR-8, NFR-13–NFR-20, and the fail-closed release rules.
- Product capability crosswalk: `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/capability-parity-matrix.json` (`sha256:1864249b7eb8fd75107f9efbab8846dbe37470990a29da9f03de62f8b78aeb5e`).
- Source-layer evidence: `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/upstream-capability-inventory.md` (`sha256:5b647c35b05a6298ebc6342db22707778dd72564f052f50a94e4c28532ea21d5`).
- Migration gates: `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md` (`sha256:90888265f541ba7690e89750a73f38dec359b3a805a961b3e32b48d38d1c648e`).
- Component contract: `C:/Users/Administrator/.agents/skills/design-pipeline/references/component-capabilities.md` and `.json`, with hashes recorded in `component-routing-run.json`.

The exact public CLI path, CLI hash, inputs, queries, commands, exit codes, and artifact hashes are durable in `component-routing-run.json`.

## Ownership decision

KATANAview's Rust GPUI components are **project-owned**. `project-owned` is the component origin, not a runtime stack. This workstream does not select a runtime stack and does not recommend importing React, React DOM, Vue, Nuxt, Svelte, Solid, Astryx, SmoothUI, React Bits, Vuetify0, React Aria, or Ark UI packages into GPUI.

The component provider probe was intentionally run as `framework: agnostic`. Its built-in fallback is named `project-dom`; that identifier is the CLI's generic project-owned interface, not a decision to implement KATANAview with DOM. The resulting binding decision records all 17 governed behaviors as `custom`, with no generated files and no package adoption.

## Requirements-first decomposition

### Governed behavior capabilities

`component decompose` resolved all 17 capabilities currently present in the design-pipeline registry:

- control semantics, focus management, and keyboard navigation;
- loading, empty, error, and disabled states;
- single and multiple selection;
- filtering, sorting, pagination, and data-grid behavior;
- disclosure, dialog, form validation, and form submission.

Resolution closed the registry-defined dependency graph before provider choice and produced 27 required behavioral checks. See `component-capability-ir.json` and `component-resolution.json`.

### Migration-specific extensions

The complete migration requires 27 additional framework-neutral capability IDs that the current component registry cannot express. They remain project-owned and are explicit—not silently folded into generic cards or tables—in `component-ownership-map.json`:

- shell, workspace/panel composition, panel frames, command entry/palette, rail/launchpad navigation, workspace/domain tabs, split-pane resize, and terminal status bars;
- dense form controls, menu/combobox, toast/tooltip/badge feedback;
- chart surfaces/tooling, DOM/tape orderflow, calendars/timelines, multiform visualizations, query builders, AI conversation/artifact surfaces, script editors, and audit event logs;
- `partial`, `stale`, `permission-denied`, and `offline` states; retry/recovery; provenance plus LIVE/fixture/replay truth; long-running task state; and PAPER/RiskGate locked verdicts.

Every interactive extension carries keyboard, focus, semantic-label, and state dependencies appropriate to its behavior. Data-bearing surfaces additionally depend on provenance/freshness truth. Mutating or high-risk surfaces additionally depend on permission denial and locked-verdict behavior.

## Layer separation

### Upstream reusable primitive knowledge

The strongest upstream primitive seams are behavior and contract references, not GPUI code imports:

- Shell/panel chrome: `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/layout/TerminalShell.tsx`, `.../terminal/TerminalPanel.tsx`, and `.../layout/PanelChrome.tsx`.
- Dense controls/feedback: `.../terminal/TerminalButton.tsx`, `TerminalInput.tsx`, `TerminalSelect.tsx`, `TerminalCombobox.tsx`, `TerminalDropdown.tsx`, `TerminalModal.tsx`, `TerminalToast.tsx`, and `TerminalTooltip.tsx`.
- Tables/tabs/status: `.../terminal/TerminalTable.tsx`, `DenseTable.tsx`, `TerminalTabs.tsx`, and `StatusBar.tsx`.
- Command/navigation/layout: `.../layout/CommandBar.tsx`, `CommandPalette.tsx`, `IconRail.tsx`, `SplitPane.tsx`, and `TickerTape.tsx`.
- Chart/orderflow domain primitives: `.../chart/TradingChart.tsx`, `ChartAccessibilityLayer.tsx`, `.../market/OrderBookPanel.tsx`, `DOMLadder.tsx`, and `TimeSalesTape.tsx`.

These source paths support behavior discovery. They do not establish GPUI source reuse, provider compatibility, or behavioral conformance.

### Page composites

The following 18 page/composite families are target-owned compositions, not reusable primitives: Shell/Workspace, Auth/Account/Settings, Markets/Watchlists, Chart Workstation, Security Hub, Orderflow/Replay, Screener/Factors, News/Sentiment/Alerts, Portfolio/Journal, Risk/PAPER Preview, Backtest/Model Lab, Portfolio Lab, F&O, Cross-Asset/Macro, AI Research, Plugins/Scripting, Ops/OMS/Compliance, and isolated browser-bound compatibility. Their OTUI-CAP and FR mappings are recorded in `component-ownership-map.json`.

Representative upstream evidence that proves the distinction includes:

- `.../frontend/src/pages/SecurityHub.tsx` (tabbed research composite),
- `.../frontend/src/pages/ChartWorkstationPage.tsx` (multi-panel chart composite),
- `.../frontend/src/pages/Portfolio.tsx` (portfolio workflow composite),
- `.../frontend/src/pages/Backtesting.tsx` (long-running research workspace), and
- `.../frontend/src/pages/News.tsx` (data-fetching news workspace).

### Domain workflows and infrastructure

OTUI-CAP-017 (realtime data plane), OTUI-CAP-018 (API contracts), OTUI-CAP-019 (KATANA semantic kernel), OTUI-CAP-021 (persistence/provenance), and OTUI-CAP-022 (parity evidence/release) are component dependencies, not components. They own data truth, request/event/error contracts, Workspace/PanelSpec semantics, durable state, and release evidence. Treating these as visual components would erase the PRD's failure, provenance, safety, and cutover boundaries.

## Provider and reference routing

- `component providers` found the generic project-owned route plus Vuetify0, React Aria, and Ark UI as uninstalled candidates. No candidate package is installed or selected.
- `component resolve` produced 17 ready project-owned routes, zero missing capabilities, zero resolution blockers, and zero adoption-required routes.
- `component inventory` now reports 90 existing entries after regeneration against the current repository; no explicit `component-capabilities.json` declaration and zero entries with declared capabilities remain. Therefore none qualify for `reuse`; inferred filenames remain `provenance: unverified`.
- `component bind` generated no files. `component decide` selected `custom` for all 17 governed capabilities.
- `design-system decompose` found 14 catalog-search capability families. The web-only reference route found six candidate knowledge routes and eight unavailable families. These are reference results only.
- A target route using `--platform native-desktop` is unsupported by the public CLI (`CONTRACT_INVALID: component route: platform native-desktop is not supported`). This is a provider-registry limitation, not permission to model GPUI as React or DOM.

## Counts

Counts use two explicit axes because ownership resolution and behavioral evidence are not the same state.

| Count | Value | Meaning |
|---|---:|---|
| Total framework-neutral requirement capability IDs | 44 | 17 governed IDs plus 27 migration extensions |
| Resolved | 44 | Ownership is resolved to KATANAview project-owned components |
| Adoption-required | 0 | No package/provider adoption is required or recommended |
| Project-owned fallback | 44 | Every capability is target-owned; this is an origin, not a stack |
| Unsupported | 27 | Required extension IDs absent from the current component registry |
| Current project component inventory entries | 90 | Regenerated from the current repository; all listed files exist |
| Ownership blocked | 0 | No capability lacks an owner |
| CLI-verifiable capabilities blocked on evidence | 17 | All governed capabilities lack implementation/interaction evidence |
| Missing behavioral checks | 27 | Exact checks listed in `component-verification.json` |
| Web reference routes selected / unavailable | 6 / 8 | Inert catalog knowledge only; not runtime choices |

The resolved, project-owned, unsupported, and verification-blocked counts intentionally overlap: a capability can have resolved ownership while its implementation evidence remains blocked.

## Future evidence obligations

No browser evidence exists and none was fabricated. `component verify` was run against an explicit missing-evidence receipt and correctly returned exit code `2`, `status: blocked`, with all 27 checks missing and none failed or passed.

Before any governed capability can move from evidence-blocked, its evidence must be bound to the exact resolution hash and must identify the target GPUI source path, symbol, behavior contract, token usage, keyboard path, focus order/restoration, applicable ARIA/native accessibility semantics, loading/empty/error behavior, and applicable partial/stale/permission-denied/offline/recovery behavior. Project-owned components also owe component Playground evidence and real page-use evidence where the later component-first contract requires them. Screenshots or framework source alone cannot satisfy interaction checks.

The 27 unsupported extension IDs require future admission into an equivalent governed vocabulary or an explicitly reviewed project capability contract before they can receive the same pure verification treatment. This is an evidence obligation, not a library-selection request.

## Artifact index and verification

- `design-system-capability-inventory.json` — requirements-driven catalog decomposition.
- `design-system-reference-routes.json` — web reference routes only.
- `component-capability-ir.json` — 17 governed capabilities and 27 required checks.
- `component-provider-probe.json` — read-only provider/package probe.
- `component-resolution-request.json` / `component-resolution.json` — hash-bound project-owned resolution.
- `component-project-inventory.json` — read-only project inventory; reuse remains unverified.
- `component-binding-plan.json` / `component-binding-decision.json` — no generation, 17 `custom` decisions.
- `component-verification-receipt.json` / `component-verification.json` — honest missing-evidence receipt and blocked pure check.
- `component-ownership-map.json` — complete migration layering, ownership, state dependencies, and counts.
- `component-routing-run.json` — exact CLI, inputs, hashes, commands, exit codes, and artifact hashes.

Applicable pure checks completed: component decomposition, provider probe, resolution, inventory, binding, decision, and component verification. `component-first components` was not applicable because no implementation aggregate or component-first artifact exists; running it could not create valid interaction evidence. All files written by this workstream are confined to this component-routing subdirectory.
