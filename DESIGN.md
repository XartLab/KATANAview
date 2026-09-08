---
name: KATANAview Dense Evidence Cockpit
status: active
visitorMode: Operate
platform: Web-first React/Next (native Rust/GPUI deferred)
runtimeTokenAuthority: app/globals.css
deferredNativeTokenAuthority: crates/katana-theme/src/lib.rs
activeSynthesisChange: design/changes/openterminalui-product-migration/design-foundation
prd: _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md
openSpec: openspec/changes/migrate-next-to-gpui-rust-kernel/design.md
---

# KATANAview Dense Evidence Cockpit

This is KATANAview's reusable product design foundation. It governs future native product surfaces; it is not a change-level implementation spec, a visual verification receipt, or a replacement for the panel/behavior/visual release authority.

## Product Context

KATANAview is a Windows-first native market, research, quantitative, portfolio-risk, derivatives, AI-research, and operations workstation. The complete product breadth confirmed in the [active PRD](_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md) is the target. Breadth is composed through one Shell, one Workspace model, and one evidence language—not a collection of migrated web pages.

The surface mode is **Operate**. Users scan dense changing information, compare evidence, run bounded analysis, recover interrupted work, and make decisions under time and safety pressure. The design succeeds when users can complete those jobs without losing context or mistaking stale, fixture, replay, partial, model-derived, or inferred output for current truth.

### Product invariants

- `PanelSpec` describes a capability contract; `PanelInstance` is a separately persisted occurrence with stable id, container, link group, configuration, and state.
- Workspace is the single composition model for panels, containers, tab stacks, layout, universe, filters, theme, Saved Views, and research context.
- Quote-bound instances use A/B/C/D or Independent. Bare GO symbols and Watchlist selection update **A only**. B/C/D change only through panel-local context; Independent remains pinned.
- React/Next is the primary, long-lived client. Native Rust/GPUI is deferred indefinitely, not cancelled; the [native migration OpenSpec change](openspec/changes/migrate-next-to-gpui-rust-kernel/design.md) remains on file as that future direction but is not the current design authority. A future native host must not become a hidden second shell alongside React/Next/FastAPI.
- `app/globals.css` owns runtime/product tokens for the React/Next web client today. `crates/katana-theme/src/lib.rs` records the equivalent contract for the deferred native GPUI host. Neither GPUI Component defaults nor any web UI library's defaults replace KATANAview values.
- `PAPER · LOCKED` is reject-only. An intent may be built, previewed, checked, and reviewed, but no real or simulated order, fill, position, transport, or data-flow side effect occurs.
- AI is read-only or explicitly bounded compute. It may inspect authorized context and propose research; saving a Research Artifact is a separate user action. Trade and governance mutation are unavailable.
- No false LIVE. Result status inherits the weakest/oldest required input. Any fixture, replay, stale, partial, or unverified input prevents a LIVE/verified presentation.
- One evidence authority governs release: the existing panel parity matrix, behavior parity matrix, and visual baseline manifest. Capability inventory and this foundation cross-reference that authority; neither grants a pass.
- Delivery is evidence-closed. A mounted view, route, source file, screenshot, test count, generic shell, placeholder, or `pending/lane-ready` label is not a completed capability.

### Audience and operating conditions

Market operators need continuous multi-panel scanability; researchers need explainable data and lineage; quant/risk/F&O users need reproducible inputs and missing-data honesty; AI users need visible context and tool boundaries; operations/compliance users need attributable, reversible controls. The common need is not a generic dashboard. It is a trustworthy decision workspace whose state remains legible while data, jobs, providers, and permissions change.

## Overview

### Design thesis

**A dense evidence cockpit: task and market context first, truth and safety always visible, analysis detail second, provenance one action away.**

The product world is warm, dark, compact, rectangular, and data-led. Adjacent surfaces, one-pixel separators, disciplined alignment, and restrained semantic color create hierarchy. Information earns space by helping the operator decide, recover, or verify. Decorative space, oversized cards, and novel page chrome do not.

### Information hierarchy

1. **Persistent truth and safety** — release identity mode, `PAPER · LOCKED`, global source posture when truly global, and shell-wide incident/permission state. This layer survives constrained windows and 200% text scaling; it is never color-, icon-, tooltip-, or motion-only.
2. **Operator context** — active Workspace/container/tab, MKT/DESK/LAB area, instrument/type/market, A/B/C/D/Independent group, and relevant account/portfolio/expiry/universe/run/artifact identity.
3. **Active task** — one dominant job in the active panel/container: observe, compare, research, construct, run, inspect, or govern.
4. **Status, provenance, and limitations** — source/fallback, as-of and retrieval time, unit/currency/time zone, quality/freshness/sequence/version, model/query/code parameters, missing inputs, uncertainty, and run/artifact/correlation id.
5. **Secondary tools** — filters, display options, compare/export, settings, and history. These collapse before safety, context, essential values, units, or recovery.
6. **Diagnostics and audit** — detailed health, trace, policy, migration, delivery, and rollback evidence reached from the affected result/action and role-gated Ops surfaces.

### Product-area routing

- **MKT** observes markets and events: Watchlist/hotlists, chart/orderflow, Security Hub, cross-asset/macro, news/timeline, and alerts.
- **DESK** works an evidence-bearing decision: research/screener/factors, portfolio/risk, F&O, journal, and saved artifacts.
- **LAB** runs reproducible bounded analysis: backtest, statistical/pair research, Model/Portfolio Lab, and AI Strategy Lab bounded compute.
- **GO/Command** is the universal fast route for symbols, aliases, verbs, capabilities, and commands with deterministic precedence and ambiguity handling.
- **Ops/Settings** governs provider/data quality, audit/restrictions, models/plugins, identity, and scoped preferences without becoming another shell.
- Mission Control, Launchpad, and role presets are entry views or Saved Workspace templates inside this hierarchy, never parallel permanent navigation roots.

### Visual posture

Choose the quietest treatment that preserves fast scanning and risk clarity. Product signal comes from the compact shell sequence, panel/tab composition, data density, monospaced alignment, A/B/C/D markers, status/provenance language, and native chart/orderflow rendering—not from ornamental “trading” aesthetics.

There is no entrance ceremony. The Shell and last usable Workspace appear before optional detail. Motion never makes content usable; it only confirms a state or hierarchy change, with reduced-motion substitution defined by the project `MOTION.md`.

## Colors

`app/globals.css` is the executable authority for the React/Next web client that ships today. Values below describe the current product contract for designers and agents; runtime code reads the active `--md-sys-color-*`/`--term-*` custom properties rather than duplicating literals. `crates/katana-theme/src/lib.rs` records the equivalent contract for the deferred native Rust/GPUI host.

**Two separate appearance profiles, never one column.** The TradingView-aligned web appearance is theme id `tv` (`html.tv`, `components/theme-selector.tsx:5,17`, `app/globals.css:145`). The native host's `ThemeKind::Terminal` (`crates/katana-theme/src/lib.rs:26,95`) is a different contract with different values and the opposite direction mapping. Neither is derived from the other; a change to one is not evidence for the other, and no surface may treat "Terminal" and "TV" as one theme.

### Core theme roles

| Role | Dark / default | Light | TV web (`html.tv`) | Native `ThemeKind::Terminal` | Use |
|---|---|---|---|---|---|
| Background | `#0a0804` | `#fff8f2` | `#0f0f0f` | `#131722` | Window and deepest shell plane |
| Surface low | `#12100a` | `#fdf2e5` | `#171717` | `#181c27` | Panel content and dense tables |
| Surface | `#171410` | `#f7ecdf` | `#1d1d1d` | `#1e222d` | Shell bars and panel headers |
| Surface high | `#211d16` | `#f2e6da` | `#242424` | `#252935` | Menus, selected layers, dialogs |
| Surface highest | `#2c2820` | `#ece1d4` | `#2e2e2e` | `#2a2e39` | Hover and strongest non-accent separation |
| Primary text | `#efe5d8` | `#201b13` | `#dbdbdb` | `#d1d4dc` | Essential labels and values |
| Muted text | `#cbbfae` | `#4f4539` | `#8c8c8c` | `#9598a1` | Secondary metadata; still readable |
| Primary accent | `#ffb443` | `#8a5100` | `#dbdbdb` (neutral) | `#2962ff` | Focus, active control, current-price emphasis |
| Secondary accent | `#4fd8eb` | `#006874` | `#8c8c8c` (neutral) | `#5b9cff` | Replay/status differentiation and secondary emphasis |
| Outline | `#94886f` | `#817567` | `#4a4a4a` | `#4f5866` | Strong boundaries |
| Outline variant | `#3a342a` | `#d3c4b4` | `#2e2e2e` | `#2a2e39` | One-pixel panel/table dividers |
| Error | `#ff5449` | `#ba1a1a` | `#f23645` | `#ffb4ab` on `#3a1f22` | Error semantics stay separate from market-down by label/context |
| Down | `#ff5449` | `#ba1a1a` | `#f23645` | `#26a69a` | Theme/market-defined direction |
| Up | `#4ee38a` | `#006d3d` | `#22ab94` | `#ef5350` | Theme/market-defined direction |

Direction color is always read from the active theme's `up`/`down` roles; no panel hard-codes a competing red/green pair. The two profiles differ deliberately: TV web keeps the standard rising-teal/falling-red mapping (`app/globals.css:189-191`), while native `ThemeKind::Terminal` keeps the inverted CJK mapping (up `#ef5350`, down `#26a69a`). Direction assertions must name which profile they measured.

### Link groups

| Group | Dark | Light | TV web (`html.tv`) | Native `ThemeKind::Terminal` | Required secondary signal |
|---|---|---|---|---|---|
| A | `#ff5449` | `#c62828` | `#ff6e6e` | `#ff6e6e` | Text `A` and group name |
| B | `#5b9cff` | `#1565c0` | `#b388ff` | `#5b9cff` | Text `B` and group name |
| C | `#4ee38a` | `#2e7d32` | `#4ee38a` | `#4ee38a` | Text `C` and group name |
| D | `#ffd54f` | `#f9a825` | `#ffd54f` | `#ffd54f` | Text `D` and group name |
| Independent | neutral outline | neutral outline | neutral outline | `#4f5866` | Full word `Independent` when space allows |

Group color is reinforcement only. Every quote-bound panel exposes its group in text and the accessible name.

### State and provenance language

| State | Visual role | Required visible language/behavior |
|---|---|---|
| `LIVE` | active live role | `LIVE`, provider/source, fresh as-of; only after a fresh verified frame |
| `STALE` | primary/warning role | `STALE`, age and last valid as-of; values freeze and do not flash as new |
| `REPLAY` | secondary/cyan role | `REPLAY`, replay clock/sequence; trading paths unavailable |
| `FIXTURE` | muted neutral role | `FIXTURE`, fixture id/version; badge cannot be hidden |
| `PARTIAL` | warning role | `PARTIAL`, missing inputs/regions and affected conclusion/action |
| `EMPTY` | neutral role | exact empty cause: no records, no selection, or not configured |
| `ERROR` | error role | failed scope, correlation/run id, and a real retry/recovery action |
| `DISCONNECTED` / `OFFLINE` | disabled/neutral role | retained local/cached/fixture/replay scope and unavailable remote actions |
| `UNAVAILABLE` | neutral blocked role | reason, prerequisite/owner where known; no placeholder success surface |
| `LOCKED` / `REJECTED` | error/locked role | `PAPER · LOCKED`; exact no-side-effect consequence |
| Permission denied | locked outline + text | denied action/object/current mode or role; no protected data disclosure |
| Recovery | focused/status role | recovered scope plus anything still degraded; never auto-upgrade to LIVE |

Status is encoded with text plus a stable shape, icon/border/pattern, and accessible state. Color alone is prohibited. Mixed-input results display the weakest state in the compact summary and expose every contributing input in detail.

### Contrast and data graphics

- Body and placeholder text meet at least `4.5:1`; large text and essential non-text boundaries meet at least `3:1`.
- Focus uses the active primary role and the existing `2px` focus-width token, plus geometry—not color alone.
- Heatmaps use bounded alpha, a visible legend, explicit missing-data marks, and a table/structured alternative. Saturation means measured density, not a directional prediction.
- Chart/orderflow colors are semantic data encodings. Decorative gradients, bloom, glow, glass blur, and color noise are excluded.
- Disabled state remains legible and is not used to conceal an error, entitlement denial, or unavailable capability.

## Typography

Typography serves alignment and repeated scanning. It is compact but never cryptic.

### Families and resources

- Primary product family: `Roboto Mono` for Shell, GO/command input, panel headers, numbers, timestamps, axes, status, dense tables, code/formulas, and short operational copy.
- Current native CJK fallback contract: `system-ui`. On Windows, use the resolved system UI fallback for CJK glyphs while preserving baseline alignment; do not substitute tofu, bitmap glyphs, or an unverified decorative CJK face.
- Long explanations, research prose, and dialog descriptions may use the resolved Windows system UI family when monospace harms reading, while numeric spans remain tabular/monospaced.
- Runtime font/icon assets must be bundled or deterministically resolved and verified before release. The current native theme metadata explicitly records Roboto Mono and Material Symbols binaries as not yet bundled; this foundation does not claim otherwise.
- Use one coherent icon family. Icons never replace a label for safety, status, provenance, or ambiguous actions; emoji and arbitrary Unicode glyphs are not the product icon system.

### Scale

| Role | Size / weight | Treatment |
|---|---|---|
| Panel/title | `14px / 600` | Short, stable, often uppercase where incumbent labels are uppercase; `0.08em` tracking |
| Body/control | `13px / 400` | Compact operational copy; plain consequence first |
| Numeric | `12px / 400` | Tabular, right-aligned by unit/decimal; never padded with fake zeros |
| Label/meta | `11px / 400` | `0.04em` tracking; reserved for secondary metadata that remains readable |
| Medium emphasis | weight `500` | Active labels and important values |
| Strong emphasis | weight `700` | Rare warnings, totals, or hierarchy—not a general visual effect |

Line height follows the physical row/container contract rather than free-floating text styles: panel header `28px`, compact data row `18px`, regular row `24px`, DOM row `19px`, Tape row `22px`. Multiline explanatory text uses sufficient line height and readable measure; it does not inherit the dense row height.

### Numeric and copy rules

- Align numeric columns by decimal/unit and use tabular numerals. Units, currency, time zone, sign, and missingness are explicit.
- `0` is shown only when it is a sourced value. Missing values use the product's unknown/missing treatment, never zero filling.
- Titles name the smallest accurate scope. First sentences lead with the consequence or available action, then preserve limits, unchanged state, uncertainty, and recovery.
- Do not use all caps for paragraphs. Abbreviations have a discoverable full name. Long CJK and mixed-script labels are tested at 200% text scaling and do not overlap essential values.
- Streaming updates never repeatedly announce every numeric tick to assistive technology.

## Layout

### Shell and Workspace anatomy

The window is one full-height vertical operating surface:

1. command/GO bar;
2. ticker/market context;
3. replay/case/source/evidence/PAPER truth ribbon;
4. Workspace tabs;
5. 12-column Workspace of persisted containers and tab stacks;
6. status footer.

The canonical evidence frame is a `1280×900` raw window with a `1232×742` product crop at `x=48, y=96`.

**Workspace visual baseline is versioned.** Persisted `PanelInstance` geometry (12-column `x`/`y`/`w`/`h`, container membership, active tab) is invariant across versions; only the visual mapping of a grid cell changes.

| Baseline | Visual contract | Status |
|---|---|---|
| `workspace-baseline/v1` | 12 columns, `rowHeight=26`, `8px` grid margin, `8px` container padding, 14 persisted containers across five rows | shipping today (`components/terminal/dashboard.tsx:326-329`) |
| `workspace-baseline/v2` (seam grid) | 12 columns, no outer gutter, eleven shared `1px` vertical seams, vertical pitch `34px` as `33px` row body + `1px` seam, one `28px` container header | approved by `openspec/changes/tradingview-design-alignment/design.md:40-43`; unimplemented until tasks 27-28 land |

A further change to either row may adapt these measurements only through an approved, versioned authority update; a partial implementation must not be described as the active baseline.

### Spacing and geometry

- Base unit: `4px`.
- Shell padding: `8px` vertical / `16px` horizontal.
- Panel padding: `8px`; panel gap: `4px` inside the native token contract; Workspace grid margin/container padding follow the active `workspace-baseline` version above (`8px` under v1, `0` outer gutter with shared `1px` seams under v2).
- Panel header padding: `6px 8px 6px 12px`; one line, `28px` high.
- Control gap: `6px`; table cell padding: `6px 12px` in regular treatment, reduced only by a component-specific dense contract.
- Panel boundary: `1px`; panel radius `4px`; compact control radius `3px`; menu/dialog radius `8px`; pill radius only for short status/provenance badges.
- Adjacent panels and dividers create depth. Avoid floating-card shadows; use a shadow only when a transient surface must separate from data below it.
- A container owns a one-row tab stack. Any approved `PanelInstance`, including research or browser-bound exceptions, can be a tab. Container membership and active tab persist.
- Panel headers never grow into page toolbars. Secondary actions move into named menus before essential context wraps or disappears.

### Density and stable rendering

- High-frequency and dense surfaces render the visible window plus bounded buffer; they do not paint unbounded history or every table row.
- Incremental updates preserve viewport, zoom, crosshair, selection, sort, filters, active tab, form draft, compare set, and focus unless the user explicitly replaces context.
- DOM uses at most the declared visible rows and maintains a centered price ladder; Tape uses the declared bounded visible/history behavior; charts/orderflow retain axis and visible-range state.
- Loading, labels, hover, icons, errors, and changing values have stable dimensions so the layout does not shift.
- The active task surface receives the strongest contrast. Tabs, outlines, and chrome remain subordinate.

### Windows responsive behavior

KATANAview is responsive as a Windows operational desktop, not as a mobile site.

- The canonical `1280×900` frame is the primary composition and comparison target. Other supported sizes are evidence obligations; this document does not invent a pass for an unmeasured minimum window.
- As width contracts, collapse in this order: secondary labels, optional tool text into labeled menus, nonessential columns, secondary tools/configuration, then optional adjacent panels into their existing container tab stack.
- Never collapse or hide `PAPER · LOCKED`, the most specific DataStatus, active Workspace/task context, current instrument and group, essential values/units, error/recovery action, or a running job's identity/cancel path.
- A constrained panel uses explicit horizontal scrolling, column selection, or `UNAVAILABLE at this size` only when its documented minimum is exceeded; it never overlap-clips values or silently drops columns.
- At 200% text scaling, allow Shell truth rows and dialog copy to reflow while keeping controls reachable. Data tables may scroll; safety/provenance may not be tooltip-only. Long CJK/mixed-script text wraps in prose and truncates only where the full value is available by focus/action, not hover alone.
- DPI or monitor movement preserves logical geometry, focus, active tab, viewport, and input state. Do not infer a successful responsive pass from raster dimensions.
- Full-screen and multi-monitor behavior may extend the same contracts; it does not create a different product hierarchy.

## Components

Components are project-owned GPUI behavior contracts. Provider/source examples are evidence, not runtime choices. Every component exposes native keyboard/focus/accessibility semantics and all states applicable to its job.

### Shell truth and status strips

- Named regions for command, ticker/context, truth ribbon, Workspace tabs, active surface, and footer.
- Global status appears only for global impact; panels/results own the smallest specific state.
- Reconcile all competing labels through one state model. A shell must never say “Live Market” beside fixture data.
- Shell remains operable while a panel, provider, job, or archive loads/fails.

### Workspace tabs, containers, and panel frames

- Create, switch, rename, save, restore, move, split, close, and recover with singleton/multi-instance rules.
- `PanelSpec` supplies title, icon, minimum size, commands, quote binding, multiplicity, and settings; `PanelInstance` supplies identity, container, group, config, and state.
- A panel header exposes title, instrument/group where applicable, most specific status, compact provenance entry, settings, and close/move actions.
- Unknown/old panel records are quarantined or represented with reason; they never silently disappear or block the usable Workspace.
- Inactive tab content is removed from keyboard traversal. Moving a tab preserves focus on the moved tab.

### GO and command palette

- Labeled combobox/list behavior with deterministic command-vs-symbol parsing, aliases, verbs, active suggestion, count, ambiguity, and field-related errors.
- `Enter` accepts, arrows navigate, `Esc` closes suggestions without discarding input, and parse errors retain input/focus.
- Bare symbol updates A only. Ambiguous or destructive text does nothing until resolved through the applicable explicit flow.
- A completed route announces affected group/panels without reading live ticks.

### Dense table and grid

- Stable row identity, visible-window virtualization, sort/filter/selection persistence, fixed headers, units, missing-value treatment, and configurable columns.
- Keyboard navigation, row/column headers, current sort, selected state, and virtualized focus survive refresh.
- Market updates do not steal focus or reorder a user-controlled selection without an explicit rule. Ranked-row changes use static changed markers rather than animated reshuffling.
- A result always remains readable as a table even when a visualization is unavailable.

### Chart, heatmap, DOM, Tape, Footprint, and orderflow

- Native Rust/GPUI rendering through `katana-render`; upstream chart libraries and web canvases are behavior/visual evidence only.
- Chart retains quote/OHLCV strip, timeframe, series/indicator/drawing contracts, axes/grid/crosshair, visible range, replay, comparison/export, and a structured data-table alternative.
- DOM retains the typed price ladder, 14 levels each side in the golden slice, depth/spread/imbalance, current source, and read-only RiskGate intent boundary.
- Tape retains 44-row golden-slice coverage, time/price/quantity/direction, tiers, speed/filter/aggregation/freeze/pending, bounded history, and source.
- Footprint/orderflow/heatmap retain bid/ask/delta, POC/VWAP, missing-input behavior, legends, bounded bubbles/history, viewport controls, and structured alternatives.
- Tooltips supplement, never carry, essential value/status/provenance alone. Canvas/WebGPU drawing does not own business state.

### Provenance and limitation disclosure

- Compact summary: **status + source + as-of/fallback** adjacent to the result.
- One keyboard action opens detail: event/retrieval time, unit/currency/time zone, quality/freshness/sequence/version, parameters/model/code hash, missing inputs, uncertainty/limitations, run/artifact/correlation id, and contributing-input states.
- Copy/export redacts secrets and preserves the status/lineage needed to interpret the result.
- Aggregates expose the weakest input and do not average away missing or stale evidence.

### Long task and immutable result

- Exact lifecycle: `QUEUED`, `RUNNING`, `SUCCEEDED`, `PARTIAL`, `FAILED`, `CANCELLED`, and domain-specific `INVALID` when correctness checks fail.
- Expose run id, phase, elapsed time, bounded or unknown progress, resource/queue state, cancel policy, navigation-away behavior, resume/retry relation, immutable inputs, and terminal result link.
- Retry/resume creates or links an attempt; it never overwrites evidence. Historical immutable runs are not labeled stale merely because they are old.

### Forms, query/rule builders, and multi-leg editors

- Labels, units, scope, constraints, validation, error summary, draft preservation, and consequence review precede submission.
- AND/OR groups, strategy legs, provider chains, and context scopes use readable structure and keyboard reorder/move controls.
- Derived values are omitted/blocked when required inputs are missing. The exact missing input is shown; zero/default substitution is prohibited.

### Verdict, confirmation, and guarded action

- Copy starts with the consequence. Show exact object, account/environment, current version, changed values, permission, audit posture, and recovery/rollback.
- Initial focus is the least destructive action; focus is trapped/restored where native dialog behavior applies; `Esc` cancels when safe.
- In current `PAPER · LOCKED`, an order-intent result says: **“Rejected; no order, fill, or position changed.”** It is not styled or announced as a successful trade.
- Stale, invalid, expired, crashed, schema-mismatched, or audit-failed verdicts are rejected; the user must review and resubmit a fresh intent.
- Ordinary product navigation exposes no ARMED toggle and no path to real or simulated execution.

### AI context and research surface

- Before submit, show editable symbol/market/filter/artifact/tool scope, provider/model, local-or-remote boundary, data sent, retention/cost posture, tool budget, and read-only capability class.
- Tool trace exposes tool, authorized argument scope, status, duration, sources, and failure without revealing hidden tools or protected data.
- Streaming announcements are throttled to phase changes. Partial roles/tools/sources remain visible; disagreement is not rewritten as consensus.
- Final analysis shows model/provider, source/as-of, uncertainty, limitations, counterevidence, and analysis-not-fact language. Save is a separate named action.
- External MCP, trade, and governance mutation remain unavailable until separately approved; no disabled “request write access” theater.

### Timeline, alerts, Ops, and settings

- Timeline/alerts preserve source, published/fetched time, dedup/grouping, severity, state, method/fallback, cooldown/expiry, channel, and delivery result. `TEST`, `TRIGGERED`, `DELIVERED`, `PARTIAL`, `FAILED`, and `SUPPRESSED/DEDUPED` are distinct.
- First-safe-release plugin/script surface states **Unavailable in this release** with reason. It is not an empty marketplace or install affordance.
- Ops distinguishes healthy, degraded, stale, unknown, not integrated, no history, and dashboard failure. Alternate diagnostics remain available when the dashboard fails.
- High-risk controls never share a one-click row affordance with navigation. They require current authority, confirmation, audit, and a visible rollback route.
- Settings identify user/Workspace/PanelInstance scope and precedence, preserve unknown fields, protect secrets, and distinguish endpoint-test success from LIVE market readiness.

### Shared state and recovery model

All applicable components distinguish:

- **Loading:** name the loading scope; keep Shell usable; before first content use stable placeholders, during refresh keep last valid content marked Updating.
- **Empty:** distinguish no records, no selection, and not configured; offer only real next actions.
- **Partial:** render valid subsets, identify omissions, inherit weakest state, and block dependent conclusions/actions.
- **Stale:** retain last valid data, show age/source, stop new-data animation, require a fresh frame before LIVE.
- **Offline/Disconnected:** keep local Workspace/artifacts/cache/fixture/replay usable and mark unavailable remote actions at point of use.
- **Error:** name the smallest failed scope, preserve unaffected context, provide correlation/run id and real retry/recovery.
- **Permission denied:** name denied action/object/current mode or role without exposing protected fields; never masquerade as empty.
- **Success:** reserve for a requested durable transition/action and name object/version/destination. Data arrival, AI response, query results, and RiskGate rejection retain their exact domain status.
- **Recovery:** announce recovered scope and unresolved degradation; preserve context and evidence; deduplicate events and link attempts instead of overwriting.

## Accessibility

Accessibility is a release contract for the actual Windows native surface, not inherited from upstream DOM/ARIA examples.

### Keyboard and focus

- Every visible control is keyboard reachable, labeled, and exposes state through the native Windows accessibility mapping. Mouse-only and hover-only essential functions are prohibited.
- Publish and test deterministic shortcut precedence for GO, Command Palette, AI, function keys, Workspace/container tabs, panel-local shortcuts, dialogs, and chart/orderflow modes.
- Default traversal is Shell → Workspace/tab controls → active container → active panel content → status. Inactive tab panels are excluded.
- Focus is always visible with a non-color geometry cue; data refresh never steals it. Dialog/menu/tab close, cancel, submit, move, and error paths restore focus predictably.
- Dense grids use a stable focus model under virtualization and update. Chart crosshair/data inspection has a keyboard path.

### Native semantics and announcements

- Target Windows UI Automation semantics and a declared Windows assistive-technology smoke path; Narrator is the baseline built-in reader for core journey smoke, while any additional supported reader must be named in release evidence.
- Name landmarks, tabs, grids, rows/columns, forms, dialogs, status, progress, errors, and expanded/collapsed disclosures using the closest native semantics GPUI exposes.
- Polite announcements cover completed routing, durable saves, phase changes, and recovery. Assertive announcements are limited to blocking user-initiated errors and critical safety changes.
- Do not announce streaming ticks, every progress increment, animation frames, or each arriving timeline item. Provide pause/follow and summarized updates.

### Visual and content access

- State never relies on color alone. Text plus icon/shape/border/pattern remains at 200% text scaling and across dark/light/terminal themes.
- Charts, heatmaps, timelines, payoff/risk plots, and orderflow surfaces provide a structured summary or data-table path with units, source, time, and missingness.
- Essential copy is not clipped. Long localized/CJK content and permission-limited states are included in evidence fixtures.
- Interactive target minimum follows the current native token `24px`; high-risk and primary controls must remain clearly focusable at terminal density.
- Browser-owned concepts do not automatically apply to GPUI, but equivalent selection, caret, focus, link, and scrolling affordances are intentionally styled and verified.

### Reduced motion and sensory safety

- The project `MOTION.md` owns reusable motion primitives. This foundation requires every motion to communicate state/hierarchy, remain interruptible, and have a reduced-motion substitution.
- Reduced motion uses direct state replacement, static changed markers, retained focus, and text announcements. It removes travel/reflow, shimmer, pulse, count-up, chart draw-on, ranked-row reshuffle, typing animation, auto-scroll, and celebratory trade cues.
- Content never waits for entrance motion. Urgency is communicated through persistent language and structure, not shaking, blinking, or continuous pulsing.

## Do's and Don'ts

### Do's

- Do preserve complete product breadth while routing it through jobs, context, MKT/DESK/LAB, GO/Command, Workspace, and PanelSpec/PanelInstance.
- Do keep `PAPER · LOCKED`, specific DataStatus, active instrument/group, and compact provenance adjacent to the task.
- Do use the `app/globals.css` token set for every runtime token and theme direction role in the React/Next web client; verify assets before release. (`katana-theme` records the equivalent contract for the deferred native host.)
- Do keep last valid content during refresh/failure when safe, and distinguish Updating, Empty, Partial, Stale, Offline, Error, Denied, and Unavailable.
- Do make GO/Watchlist update A only and keep B/C/D/Independent changes local and explicit.
- Do make dense tables and native visualizations stable, virtualized/bounded, keyboard navigable, and provenance-bearing.
- Do lead safety/error copy with the exact consequence or real action and state what did not change.
- Do expose structured alternatives for visual data and test Windows UI Automation, focus, 200% text scaling, DPI movement, and reduced motion on the native surface.
- Do bind release claims to the existing panel/behavior/visual authority and immutable evidence; keep pending work visibly pending.
- Do treat OpenTerminalUI, Astryx/web catalogs, and ATAS material as attributed evidence that must be translated through KATANA semantics. The current React/Next implementation is not legacy evidence — it is the primary client this foundation ships against today.

### Don'ts

- Don't reduce the confirmed full-breadth product target to the five mounted fixture views or one market lane.
- Don't turn upstream routes/pages, the capability inventory, or a generic launch grid into product navigation.
- Don't create a second primary shell alongside the React/Next/FastAPI web client (including an un-deferred native GPUI shell running in parallel rather than as its replacement), a second token system, a second state vocabulary, or a second evidence checklist.
- Don't use GPUI Component, web library, or template defaults as the product skin.
- Don't hide FIXTURE/REPLAY/STALE/PARTIAL/LOCKED provenance, auto-promote reconnect to LIVE, fill missing values with zero/defaults, or let a panel invent data.
- Don't imply fills or execution with ARMED controls, celebratory motion, success color, or trading language. AI, plugins, scripts, Replay, and DOM controls never bypass RiskGate.
- Don't use nested cards, hero metrics, identical icon-heading-copy grids, decorative gradients/orbs, glass/blur, neon glow, hard offset shadows, ornamental grain/grids, or monospace as empty “technical” styling.
- Don't use color, icons, hover, motion, or position as the only carrier of meaning.
- Don't reset viewport, crosshair, selection, filters, draft, focus, run id, or immutable evidence on incremental update/retry.
- Don't claim responsive, accessible, visual, LIVE, parity, exact, or complete from a source file, screenshot, fixture, path count, static capture, or generic test.

## Source Decisions

The active synthesis evidence is [`design/changes/openterminalui-product-migration/design-foundation/foundation-synthesis.md`](design/changes/openterminalui-product-migration/design-foundation/foundation-synthesis.md). It records the selected direction, `program` scope score `57/60`, and no Wayfinder requirement or URL.

### Adopted source properties

| Source | Adopted property | Product-specific reason |
|---|---|---|
| [Active PRD](_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md) | Full product breadth, Windows-first native host, one evidence authority, evidence-closed slices, state/provenance/PAPER/AI invariants | Human decision `D1=A` confirms all eight premises as written; scope is not reduced |
| [`CONTEXT.md`](CONTEXT.md) | PanelSpec/PanelInstance, Workspace, A/B/C/D/Independent, GO→A, kd-feed, Evidence/PAPER vocabulary | These are stable product nouns and composition rules, not implementation accidents |
| [`crates/katana-theme/src/lib.rs`](crates/katana-theme/src/lib.rs) | Exact theme, type, spacing, density, state, chart/orderflow, interaction, safety, and resource metadata for the deferred native host | Native Rust contract records the future token authority for the deferred GPUI host; [`app/globals.css`](app/globals.css) is the executable runtime/product token authority for today's React/Next web client |
| [Native migration OpenSpec](openspec/changes/migrate-next-to-gpui-rust-kernel/design.md) | Rust/GPUI as a deferred future primary, crate boundaries, GPUI-as-infrastructure, native chart/orderflow, versioned persistence, no dual master | Kept on file as the recorded future direction; deferred indefinitely and not the current design authority while React/Next is primary |
| [Planning DESIGN candidate](_bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md) | Dense operator thesis and values corroborated by `katana-theme` | Useful prior synthesis evidence, repaired and broadened rather than copied as a template |
| [UX/state evidence](design/changes/openterminalui-product-migration/ux-state-evidence/design-review-input.md) and [journey matrix](design/changes/openterminalui-product-migration/ux-state-evidence/journey-state-matrix.md) | Operate hierarchy, precise state/recovery language, keyboard/focus, provenance disclosure, Windows adaptation | Turns broad PRD obligations into reusable product behavior without claiming implementation |
| [Component routing](design/changes/openterminalui-product-migration/component-routing/component-routing-report.md) | Project-owned GPUI component origin and behavior-first capability contracts | Prevents web provider selection from becoming the component model |
| [Reference inventory](design/changes/openterminalui-product-migration/reference-evidence/reference-inventory.md) | Local KATANA dark crop as adaptive primary target; OTUI/ATAS assets in conservative reference roles | Preserves local product authority and avoids unsupported fidelity claims |
| [`docs/ux/`](docs/ux/) | Dense Workspace/tab-stack, orderflow information priority, bounded rendering, theme-owned direction color, fixture truth, kd-feed single price authority | Retains recorded operator evidence and regression lessons where consistent with current PRD |
| Impeccable contract | Operate mode, brief authority, refinement/redesign distinction, complete states, anti-default scrutiny, bounded verification | Supplies a craft floor and review vocabulary, not a visual theme |

### Rejected source properties

| Source | Rejected property | Reason |
|---|---|---|
| OpenTerminalUI React/pages/screenshots | Runtime, page routing, brand, tokens, exact screenshot geometry, seeded content as completion evidence | Upstream is attributed product/behavior evidence only; it cannot create a second shell or overwrite KATANA identity |
| Astryx, shadcn/Tailwind, generic `project-dom` route | Provider authority for a future native GPUI host | No admitted GPUI provider exists among these; they remain reference knowledge for the deferred native surface. React/Next/FastAPI itself is removed from this rejected list — it is the primary web client today, not inert evidence; see Authority boundary |
| GPUI Component defaults | Product colors, typography, density, spacing, or state styling | GPUI supplies behavior/layout infrastructure; `katana-theme` owns product values |
| ATAS docs and captures | Pixel/color authority, every feature, legacy unlocked/PAPER behavior, inferred parameters as current truth | ATAS informs operator intent and interaction priorities; missing samples and product conflicts remain explicit |
| Existing planning DESIGN as-is | Use as the root foundation or unqualified token authority | It lacked required foundation metadata/sections, covered the prior narrower migration, and did not record adopted/rejected sources |
| Generic dashboard/AI visual grammar | Spacious cards, hero metrics, nested surfaces, decorative effects, page novelty | Conflicts with Operate-mode density, repeated scanning, and evidence-first identity |
| Unverified artifacts | False LIVE, visual/accessibility/responsive/parity claims, invented Wayfinder URL, invented minimum window | Missing measured evidence remains blocked; no document may manufacture a pass |

### Authority boundary

This document owns reusable product rationale and design contracts. `app/globals.css` owns runtime/product tokens for the React/Next web client that is primary today; `crates/katana-theme/src/lib.rs` owns the equivalent contract for the deferred native Rust/GPUI host. The native migration OpenSpec change records that deferred implementation architecture; it is not the active implementation authority while React/Next remains primary. Change-level lowercase `design.md` specializes a particular change. The existing panel/behavior/visual framework owns release verdicts. React/Next is the primary client and its web artifacts are load-bearing implementation, not attributed evidence only; upstream Astryx/OpenTerminalUI/ATAS web catalogs remain attributed evidence only.
