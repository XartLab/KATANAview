# TradingView Design Alignment QA

## Scope And Coverage

Mode: **full**. Scope: KATANA TradingView appearance across Shell, Workspace, panels, ThemeSelector, menus/dialogs, tables, charts, DOM/Tape/orderflow, `/lab`, typography, motion, truth/provenance, responsive desktop and zoom.

Stack: Next.js/React, project-owned CSS tokens/CSS Modules/terminal components, Material Web behavior, Lightweight Charts/Recharts/canvas engines. Project authorities found: `docs/design/DESIGN.md`, `docs/design/MOTION.md`, OpenSpec, prior technical research.

Boundary: current KATANA runtime recapture is blocked by an unrelated syntax error in `app/api/data-management/route.ts`; current screenshots captured before that break are used for comparison. TradingView live reference and Playground were browser-inspected.

| Domain | Evidence inspected | Result |
|---|---|---|
| Accessibility | Theme menu, tabs, popup source, DOM/Tape/chart source, current captures | 8 actionable roots |
| Layout | Shell/Grid/Panel/Lab CSS and screenshots; normalized geometry | 9 actionable roots |
| Writing | Truth/source/action labels and Chinese/English terminology | 7 actionable roots |
| Typography | Live computed styles, font loaders, terminal/Lab/chart source | 9 actionable roots |
| Color | DOM/raster palette, token consumers, contrast pairs, state roles | 12 actionable roots |
| UI polish | Surfaces, icons, controls, charts, scrollbars, motion | 10 actionable roots |

## Findings

| # | Severity | Domain | Status | Location | Before | After | Why |
|---:|---|---|---|---|---|---|---|
| 1 | HIGH | Accessibility | Pre-existing | `components/terminal/workspace-tabs.tsx:195` and panel/Lab tabs | pointer-first or incomplete tab keyboard model | roving tab stop, arrows, Home/End, tabpanel relations, stable focus | pointer path is not keyboard-equivalent |
| 2 | HIGH | Accessibility | Pre-existing | `components/terminal/panel-toggle-menu.tsx:96` | `role=menu` mixes search and ordinary buttons; no complete open/Escape/focus return | valid disclosure/dialog or complete menu-button composite | popup cannot be operated predictably by keyboard |
| 3 | HIGH | Accessibility | Pre-existing | `components/terminal/panels/order-book.tsx:657` | DOM grid hides headings and uses pointer-only intents | typed grid cells/headers, roving inspection, named keyboard actions | core market task is pointer-only |
| 4 | HIGH | Accessibility | Pre-existing | `components/terminal/panels/tape.tsx:346` | per-trade `role=log` announcements and hidden headings | bounded table/grid; phase/state announcements only | high-frequency ticks can flood assistive output |
| 5 | HIGH | Accessibility | Pre-existing | `components/terminal/price-chart.tsx:401` and other canvases | image label/pointer gestures are the only inspection path | keyboard pan/zoom/reset/inspection plus structured data alternative | exact chart values and actions are unavailable without pointer/vision |
| 6 | HIGH | Writing | Pre-existing | `components/terminal/panels/order-book.tsx:974` | `PAPER · Fixture` plus lock icon | `PAPER · LOCKED` plus separate `FIXTURE` provenance | execution safety and data source are conflated beside consequential actions |
| 7 | HIGH | Writing | Pre-existing | `components/terminal/panels/evidence-compact.tsx:29` | `FIXTURE · VERIFIED` without scope | named verification scope or `校验 未报告` | fixture result receives an unsupported trust claim |
| 8 | MEDIUM | Layout | Introduced | `.tv` theme and current captures | palette changed while boxed card/gutter grammar remained | continuous data field, shared seams, overlays only for transient planes | the result is a themed dashboard, not one workstation surface |
| 9 | MEDIUM | Layout | Pre-existing | `components/terminal/terminal.tsx:782` | ~17.7% of frame consumed before workspace in equally loud bands | 40/24/24/28px coordinated chrome and 22px footer | chrome competes with the active task |
| 10 | MEDIUM | Layout | Pre-existing | dashboard RGL + PanelContainer/PanelShell | 8px gutters, rounded boxes, duplicate tab/header rows | seam grid, no visual outer gutter, one 28px header | permanent regions read as stacked cards |
| 11 | MEDIUM | Color | Introduced | `app/globals.css` + current Lab/dashboard | base 23.6–51.6%, pane/slab 25.7–54.5% | base 70–90%; bounded pane/popup; state fills <6% | transient/raised colors became permanent structure |
| 12 | MEDIUM | Color | Regression | selected/active selectors | universal gray selected/action fill | selected composed per control; persistent fill only for engaged tool mode | selection, active, pressed, and hover are conflated |
| 13 | MEDIUM | Typography | Introduced | global `.tv` font tokens | all-monospace UI and undersized CJK | system-sans UI + scoped data mono; explicit role scale | palette alignment cannot overcome the typography mismatch |
| 14 | MEDIUM | UI | Pre-existing | `/lab` captures and `app/backtest.css` | rounded KPI/card mosaic with hover lift | one metric evidence band and contiguous chart/support regions | generic analytics-card grammar conflicts with Operate mode |
| 15 | MEDIUM | Accessibility | Pre-existing | tab actions, Lab/narrow CSS, ticker | 18px targets, clipping at narrow/zoom, auto-moving ticker | ≥24px non-overlap targets, explicit internal scroll/reflow, static ticker | density currently reduces reachability and reading control |

## Considered But Rejected

| Location | Candidate | Rejected because |
|---|---|---|
| Whole surface | Literal TradingView clone with permanent rails | changes KATANA topology and workflows; reference supplies grammar, not product IA |
| `.tv` tokens | Another palette-only correction | geometry, typography, state, writing, motion, and data graphics remain wrong |
| Controls | Universal gray selected fill | repeats the rejected selected/active conflation |
| Interaction accent | Sparse TradingView blue | explicit user rejection and conflict with KATANA semantic colors |
| Typography | Preserve all-monospace and only resize | keeps the largest visual mismatch and unspecified CJK fallback |

## Pre-existing Systemic Items

These are intentionally included in design scope because the user requested whole-surface alignment, not a narrow diff review.

1. Keyboard/accessibility contracts for tabs, popups, charts, DOM, and Tape.
2. Shell/grid/panel/Lab boxed geometry.
3. Truth/provenance/safety terminology and automatic ticker/LIVE motion.

## Verification

### Passed

- Project `docs/design/DESIGN.md` foundation: ready.
- Project `docs/design/MOTION.md` foundation: ready.
- Toolchain plan/probe: ready; project-owned stack, no dependency adoption.
- Website clone palette foundations: ready for both local and reference targets.
- Reference contract and graybox: ready; 2D constraint route.
- Direction preview: waived with `single-user-direction`; preview and selection gates ready.
- Playground build, browser verification, selection, and `design.md` integration: ready.
- Playground exercised all 8 controls, all 3 presets, prompt synchronization, Copy output, and keyboard Tab movement.
- TradingView live DOM: 1440×1000 geometry, typography, normal/selected/hover/popup styles captured.

### Not verified

- Fresh KATANA actual-browser capture after design changes: no implementation exists and current runtime is blocked by unrelated syntax failure.
- Proprietary TV widget live render: vendor bundle absent.
- 320px/200% zoom, APCA, chart/DOM/Tape keyboard paths: future implementation evidence required.
- Final reference fidelity receipt: no implementation comparison exists.

## Reference And Spatial Routing

Route: `2d`, role `constraint`, fidelity `directional-inspiration`.

Verification claim: **unverified**. `reconstruction check --stage final` is not applicable yet because no aligned implementation/evidence receipt exists; current graybox and reference contracts are planning evidence only.

## Interface Review Verdict

**Block** — the current implementation has HIGH accessibility/truth failures and material cross-granularity design mismatches. The new `design.md` and `tasks.md` are ready as the correction authority; Builder work remains blocked until the unrelated runtime syntax error is resolved and the baseline is recaptured.

## Pipeline Health

- `check-deps.cjs` falsely resolved the runtime skill root and reported bundled design-pipeline resources missing even though the absolute-path CLI executed successfully. Fallback: absolute pinned skill path; recorded as a tooling discrepancy, no remote publication.
- Optional visual/motion/Next companion skills were unavailable; bundled interface discipline, Impeccable contract, project conventions, and official docs were used.
- Anti-slop evaluation and implementation evidence gates remain future tasks.
- Remote Issue/PR published: **no**.
