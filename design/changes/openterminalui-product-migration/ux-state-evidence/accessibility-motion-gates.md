# Accessibility, Motion, and Operational-Terminal Gates

## Evidence posture

These are **design acceptance gates**, not implementation or visual-verification results. No browser, GPUI accessibility tree, assistive technology, contrast measurement, animation trace, or responsive render was exercised in this workstream. The gates define what later implementation evidence must prove.

KATANAview is an **Operate** surface: users repeatedly scan dense, changing data and make consequential research/risk decisions. The craft floor therefore requires semantic controls, visible keyboard focus, complete real states, readable contrast, reduced motion, and no content gated by entrance animation. [A1] The PRD makes Windows keyboard access, visible focus, non-color status, contrast, reduced motion, and a declared assistive-technology smoke test release gates. [A2]

## Accessibility contract

### A. Semantic structure and names

| Gate | Pass condition | Required evidence later |
|---|---|---|
| A1. Shell landmarks | One primary native shell exposes stable, named regions for global navigation, GO/command, Workspace/container tabs, active panel region, contextual status/provenance, notifications, and dialogs. Region order follows the visual/task hierarchy. | GPUI/platform accessibility-tree capture plus keyboard walkthrough for each canonical shell state. |
| A2. Control semantics | Every visible action, toggle, menu, tab, selector, disclosure, input, table control, chart control, drag/reorder alternative, and dangerous action exposes role, accessible name, current value/state, enabled/disabled state, and description/error relation where applicable. Glyphs such as `▦`, `⌛`, or color chips cannot be the only names. | Accessibility-tree assertions bound to the actual native control and interaction receipt. |
| A3. Status semantics | `LIVE`, `STALE`, `REPLAY`, `FIXTURE`, `PARTIAL`, `ERROR`, `EMPTY`, `DISCONNECTED`, `UNAVAILABLE`, `LOCKED`, and `REJECTED` are expressed in text and platform state, not color/position/motion alone. The state includes affected scope. | State-by-state accessibility-tree and non-color inspection across required fixtures. |
| A4. Relationship semantics | Labels are associated with fields; table headers with cells; tabs with panels; errors with fields/summary; chart/heatmap summaries with their data alternative; alert/risk/AI results with provenance details. | Named relationship assertions and screen-reader navigation notes. |
| A5. Native authority | Upstream DOM/ARIA patterns may inform behavior, but only the GPUI/native accessibility mapping counts for release. WebView exceptions have their own contained semantic gate and cannot stand in for the primary client. | Native platform evidence; separate browser evidence only for approved `tvterminal`/`web` exceptions. |

**Why this is required.** The upstream chart provides a useful reference pattern—a polite summary and keyboard-reachable OHLC table—but the migration input explicitly says DOM/ARIA examples are not an upstream conformance certificate and must be adapted to GPUI. [A3][A4]

### B. Keyboard and focus

| Gate | Pass condition | Required evidence later |
|---|---|---|
| K1. Keyboard-complete journeys | Every required journey in `journey-state-matrix.md` is completable without a pointer, except an explicitly documented freehand drawing task that has an equivalent non-drawing data path. | Deterministic keyboard scripts for normal, failure, permission, and recovery paths. |
| K2. Shortcut precedence | GO, command palette, AI console, function keys, Workspace/container/panel navigation, chart tools, replay, and trading hotkeys have one conflict/precedence map, visible in Settings. Editing controls receive text-editing keys before global commands except reserved safety actions. | Shortcut matrix and conflict scenarios, including focus inside inputs, menus, dialogs, chart, and table. |
| K3. Focus visibility | Focus is continuously visible with at least a 2 px intentional indicator or an equivalent high-contrast native focus treatment. Focus is not inferred from hover, selection, active tab, or group color. | Focus-state captures/measurements in dark, light, and terminal/tv themes. Current theme tokens already reserve `focus_width: 2.0`; this is evidence of intent, not a pass. [A5] |
| K4. Logical order | Default traversal follows shell → active Workspace/container/tab → active panel controls/content → contextual status. Inactive/hidden tab panels and virtualized offscreen rows do not remain in traversal. | Tab-order trace at canonical and narrow windows, plus virtualized table cases. |
| K5. Focus preservation | Refresh, streaming updates, status changes, sort/filter, provider fallback, and recovery do not move focus. Closing/moving a panel or tab, cancelling a task, saving an artifact, or dismissing a dialog returns focus to the initiating or nearest valid control. | Focus before/after assertions under update and removal scenarios. |
| K6. Composite navigation | Tabs use arrow/home/end behavior; menus/listboxes use arrows and typeahead; grids/tables support predictable row/cell movement; trees/disclosures expose expansion; dialogs trap focus and restore it; charts expose keyboard query and structured data. | Component behavior receipts, not static screenshots or source presence. |
| K7. Safety shortcut isolation | Replay suppresses trading shortcuts; LOCKED captures approved trading intents only to return the no-side-effect rejection. A hotkey conflict cannot remap safety behavior silently. | All declared trading shortcuts under normal input, LOCKED, replay, modal, and text-entry focus. Existing UX authority distinguishes replay silence from fixture LOCKED rejection. [A6] |

### C. Announcements and reading behavior

| Gate | Pass condition | Required evidence later |
|---|---|---|
| R1. Announcement priority | Assertive announcements are limited to user-initiated errors, permission/RiskGate denials, destructive confirmation failures, and urgent safety/connection changes. Routine saves, load completion, and recovery are polite. Tick, quote, progress, and token-stream updates are not announced continuously. | Screen-reader transcript/announcement log under streaming and fault fixtures. |
| R2. Exact scope | Messages lead with the exact consequence or available action and preserve actor, affected object/count, uncertainty, time/limit, exclusions, unchanged state, and recovery. “Some F&O legs missing quotes” cannot become “F&O unavailable.” | Copy fact-ledger review using the plain-language two-pass contract. [A7] |
| R3. Stable reading position | Streaming AI text, news insertion, ranked lists, and live tables do not force scroll or reading cursor movement. “Follow latest” is user-controlled and reports its state. | Screen-reader and keyboard scroll-position evidence during updates. |
| R4. Progress throttling | Long tasks announce phase/status transitions and meaningful bounded milestones, not every percent/tick. Cancellation and terminal states are always announced. | Backtest/risk/AI/provider-recovery traces. |
| R5. Provenance reachable | A user can reach source, as-of, freshness/quality, fallback, version, model/calculation parameters, missing inputs, and run/artifact/correlation id from the result without traversing to a separate Ops dashboard. | Keyboard and accessibility-tree path from each representative result to provenance. |

### D. Dense data, charts, and tables

| Gate | Pass condition | Required evidence later |
|---|---|---|
| D1. Structured alternatives | Chart, heatmap, scatter/radar/RRG, payoff, risk map, correlation, order book, footprint, and timeline have an equivalent structured summary or data table sufficient to inspect values, units, time, series/side, and state. Decorative rasterization is never the sole carrier of evidence. | Alternative-path task checks for chart/research, risk, F&O, and backtest journeys. |
| D2. Stable numeric reading | Tabular numerals, decimal alignment, sign, currency/unit, time zone, missing-value token, and precision are stable across update. Missing is not rendered as zero. | Fixture assertions including negative, zero, null, extreme, NaN/Inf-rejected, long currency/unit, and localized formats. |
| D3. Virtualization integrity | A 5,000-row list retains logical row count, selected row identity, accessible position, sort/filter state, and keyboard focus as rows enter/leave the visible window or update. | Native accessibility and keyboard test at the NFR workload. [A8] |
| D4. Update restraint | Changed cells are identifiable without flash dependence; stale/offline freezes values; recovery does not reorder unexpectedly. A user can pause live table/timeline updates when necessary to inspect. | Normal, high-frequency, stale, offline, and recovery traces with reduced motion on/off. |
| D5. Color independence | Up/down, bid/ask, call/put, severity, confidence, risk threshold, heat scale, selection, current price, and DataStatus use text, shape/icon, border/pattern, or labels in addition to color. Regional up/down mapping stays theme-defined. | Color-vision simulation plus grayscale/non-color state inspection and semantic-tree evidence. Existing UX authority forbids hard-coded up/down colors. [A9] |

### E. Forms, errors, destructive and permission states

| Gate | Pass condition | Required evidence later |
|---|---|---|
| F1. Form completeness | Every input exposes label, unit/format, scope, current/default value, constraint, and validation. Submit failure provides a summary and field-level relation without clearing valid input. | Settings, screener formula, F&O legs, risk parameters, alert builder, backtest run spec, AI context, and provider setup scenarios. |
| F2. Permission truth | `Permission denied` is never shown as empty or generic error. It identifies action/object/current mode or role, a safe reason, and a real request/recovery route if one exists. Protected data is not revealed by the denial. | Local-single-user and later team-mode denial fixtures. |
| F3. Consequence-first confirmation | Workspace/Saved View overwrite/delete, portfolio archive, alert deletion/channel enable, provider disable, kill switch, risk threshold, role/permission, model/plugin governance, remote-AI data boundary, secret/data deletion/export, and any future execution authorization name affected object/environment, exact consequence, unchanged state, audit, and rollback/recovery before confirmation. | Dialog accessibility tree, keyboard path, copy ledger, cancellation/confirm results. |
| F4. Safe initial focus | Confirmation initial focus is the least destructive action. Dangerous action is not the default on `Enter`; destructive controls are spatially and semantically separated from ordinary navigation. `Esc` cancels when cancellation is safe. | Dialog interaction receipt across all high-risk classes. |
| F5. PAPER no-side-effect language | LOCKED rejection says the intent was rejected and that no order, fill, position, transport, or data-flow state changed. It does not use success coloring, confetti, fill animation, or “order placed” language. | RiskGate intent traces and UI/accessibility evidence with side-effect audit. |

### F. Contrast, type, zoom, and target size

| Gate | Pass condition | Required evidence later |
|---|---|---|
| V1. Text contrast | Body/placeholder text is at least 4.5:1; large text at least 3:1. Disabled text remains readable enough to understand state, while disabled state also has semantic exposure. Focus/non-text state boundaries meet the applicable non-text contrast threshold. | Token and rendered-pixel measurement for dark/light/terminal/tv themes and every semantic status. [A1] |
| V2. Density without loss | Terminal density does not force text below the approved native legibility floor, truncate critical status/unit/account/environment, or rely on tooltips for essential meaning. Long CJK/mixed-script and localized strings are included. | Canonical, narrow, 200% text/zoom, and font-fallback captures plus overflow detector. |
| V3. Target operability | Pointer targets remain operable at Windows desktop density; tightly packed controls have sufficient hit separation. Small visual icons may use a larger hit region without changing grid geometry. Keyboard is never the excuse for unusable pointer targets. | Hit-region inspection and misactivation scenarios for tab close, group selector, table actions, chart tools, and risk controls. |
| V4. Theme semantics | Dark/light/tv/terminal themes preserve state meaning and contrast; red/green semantics may vary by theme/market but labels/icons remain invariant. | Required theme matrix with semantic state fixtures. |
| V5. Font/resource fallback | CJK, numeric, icon, and mono resources are present or fail to a declared legible fallback before the shell claims readiness. Missing resources are reported before use. | Packaged Windows font/resource audit and fallback surface evidence. [A2] |

## Motion posture

### Product decision for this change

**Posture: minimal, operational, interruptible.** Motion exists only to explain a user-initiated spatial/state transition, preserve object continuity, or mark a bounded data change. It never supplies market urgency, makes a stale value look live, celebrates a PAPER intent, or delays access to content. The repository currently contains reusable motion intent in native tokens—trade flash 450 ms, DOM move 80 ms, panel transition 200 ms, `ease-out`, high-frequency properties limited to opacity/transform, and `respect_reduced_motion: true`—but a project-level `MOTION.md` was not present during this planning read, so implementation remains gated on the design-pipeline motion-foundation invariant. [A5][A10]

This is a product-level posture, not approval of those current timings for every new surface. The design-pipeline foundation requires an authored posture even for static behavior and separates reusable `MOTION.md` decisions from change-level scenes. [A10]

### Motion purpose classes

| Class | Allowed purpose | Normal-motion behavior | Reduced-motion substitute |
|---|---|---|---|
| Focus/selection | Confirm keyboard focus, active tab/panel, selected row, or link group. | Immediate focus ring; optional short opacity/border change. No spatial travel required. | Immediate persistent ring/border/text state. |
| Panel/workspace continuity | Explain a user-initiated tab move, split, open, close, or Workspace switch. | Short, interruptible transform/opacity transition with destination stable from start; focus follows object. | Immediate layout swap plus static destination outline and announcement. |
| Data change | Identify a bounded quote/cell/DOM/tape change without obscuring value. | Single non-looping opacity emphasis; no scale bounce, pulse, or row-reflow animation. | Static “changed” marker or text/icon state cleared on next intentional navigation, not a timer-only cue. |
| Loading/progress | Communicate that an operation continues and remains cancellable. | Determinate progress movement when real; otherwise restrained non-content-blocking indicator. | Static progress value/status text; no shimmer/spin dependency. |
| Recovery/status | Signal disconnect, recovery, fallback, or permission/RiskGate result. | Immediate status transition; optional one-shot border emphasis. Never auto-promote LIVE. | Persistent status text/icon with polite/assertive announcement as appropriate. |
| Chart exploration | Preserve relationship during explicit zoom/pan/fit/series toggle. | Direct manipulation tracks input; programmatic fit is short and interruptible. Incremental data does not move viewport. | Instant fit/swap; no crosshair glide or chart draw-on. |
| Long-task results | Move from queued/running to terminal result and compare immutable runs. | Direct status/result replacement; optional restrained opacity transition. | Immediate replacement and phase announcement. |
| Notification/alert | Make a new item discoverable without coercive urgency. | One-shot non-looping emphasis for genuine urgent events; user can pause moving feeds. | Persistent severity icon/text and notification-center count; no shake, pulse, ticker auto-scroll. |
| AI streaming | Show bounded generation phases, not simulate personality. | Text appends without typing animation; follow-latest only when user has not moved reading position. | Same direct append; no caret pulse or auto-scroll. |
| Safety/destructive | None beyond state confirmation. | No celebratory or execution-like motion for LOCKED/PAPER/denied actions. | Persistent exact verdict/consequence. |

### Motion gates

| Gate | Pass condition | Failure examples |
|---|---|---|
| M1. Purpose | Every motion has one named product purpose from the table and an observable static state. | Decorative glow/orb, indefinite status pulse, animated gradient, motion added only to make the terminal feel “live.” |
| M2. Interruptibility | Repeated input, `Esc`, focus change, route/Workspace switch, data-state change, or window resize interrupts/reverses safely and lands in the correct final state. | Queued animations apply old symbols, reopen closed panels, steal focus, or leave half-transitioned layout. |
| M3. Data truth | Motion never upgrades or implies `LIVE`; stale/offline values remain frozen. Recovery waits for a fresh verified frame. | Scrolling tape or pulsing price continues after disconnect; fallback flashes as if primary. |
| M4. Reduced motion | OS/user reduced-motion preference replaces non-essential spatial, parallax, shimmer, pulse, count-up, chart morph, row reflow, ticker, and typing motion. All content/control/state remains available. | Setting duration to 1 ms while retaining auto-scroll or removing a panel before focus can settle. |
| M5. Focus/announcement independence | Focus and screen-reader announcements reflect the final logical state immediately and never wait for animation completion. Content is not hidden pending entrance. | Focus on an offscreen moving clone; alert becomes readable only after reveal. |
| M6. High-frequency budget | High-frequency changes use only the approved cheap channels and are batched; no per-tick layout, scale bounce, or full-panel repaint. Long-running bubble/tape/heatmap behavior remains bounded. | Animated row insertion on every tick, growing DOM, accumulating bubbles, or high-frequency blur/shadow. |
| M7. No safety theater | PAPER/RiskGate, permissions, kill switch, provider disable, model/plugin governance, and remote-data consent use plain state changes and consequence copy. | Confetti for saved strategy, green fill animation after rejected order, alarming shake for ordinary validation. |
| M8. User control | Auto-moving ticker/timeline/AI follow mode can be paused and does not restart unexpectedly after recovery. | Forced scroll to newest news/AI token while user reads earlier evidence. |
| M9. Foundation binding | Before implementation, project `MOTION.md` is present and validates; change-level motion spec binds its hash, selected vocabulary, reduced-motion substitutions, interruption, provenance, and evidence. | Treating current token fields or this document as the missing project foundation. |
| M10. Proof | Motion and reduced-motion paths have deterministic state/interaction evidence. A screenshot alone cannot prove timing, interruption, focus preservation, or reduced motion. | Claiming pass from source code or one final frame. |

## Responsive and operational-terminal constraints

KATANAview is Windows-first, not mobile-first. “Responsive” means preserving safe operation under supported desktop window widths, Windows text scaling, 200% zoom/text enlargement, font fallback, and dense multi-panel layouts. The PRD’s canonical visual baseline remains 1280×900 with a 1232×742 product crop until authority changes it; that fixed comparison surface does not waive narrow-window accessibility. [A11]

### Information-preservation priority

When space contracts, preserve in this order:

1. **Safety and truth:** PAPER/LOCKED, DataStatus, source/as-of/fallback, identity/environment/account when applicable, permission/alert severity.
2. **Task context:** Workspace, active panel/tab, instrument/type/market, A/B/C/D or independent group, run/artifact id, selected portfolio/expiry/model.
3. **Primary task controls and result:** GO, current query/run/action, essential table/chart values and units, cancel/retry/recovery.
4. **Secondary tools:** filters, comparison, export, display tuning—collapse into named menus/drawers while preserving keyboard access and state.
5. **Decorative/redundant chrome:** remove before essential labels; never replace safety text with color or an unlabeled glyph.

### Layout gates

| Gate | Pass condition |
|---|---|
| O1. Canonical desktop | At 1280×900, every required canonical region is present and no critical label/status/control overlaps or clips. Comparison evidence uses the authority crop; this planning pack does not claim it passed. |
| O2. Narrow desktop | At the approved minimum window, the active task remains usable. Secondary rails/tools collapse; tables may scroll; panels may tab/stack. Safety, provenance, current context, active control, and recovery remain visible/reachable. |
| O3. 200% text/zoom | Core journeys remain operable with no clipped destructive copy, hidden error, unreachable action, overlapping text, or reliance on hover. Reflow may reduce simultaneous panel count but not drop persisted panels or state. |
| O4. Stable fixed elements | Tab bars, status rows, controls, loading/empty/error replacements, badges, and numeric columns reserve stable dimensions so text/state changes do not cause destructive layout shift. |
| O5. Panel minimums | Every PanelSpec defines task-derived minimum dimensions. Below minimum, the shell tabs/stacks/collapses the panel or exposes a named constrained state; it does not illegibly scale the panel or silently hide data. |
| O6. Dense tables | Horizontal scroll is explicit and preserves frozen identifiers/status where necessary. Column hiding is user-visible, reversible, and never hides the only unit, timestamp, state, or provenance cue. |
| O7. Dialogs/menus | Dialogs and menus remain within the work area at text scaling/narrow width, scroll internally when needed, retain title/consequence/actions, and never cover an undismissable safety state. |
| O8. Multi-monitor/DPI | Moving between Windows DPI/monitor contexts preserves readable scale, focus, panel geometry, and pointer hit regions; it does not reset Workspace or chart viewport. |
| O9. Offline/degraded density | A banner or overlay does not consume so much vertical space that the task disappears. Scope-specific degradation stays at panel/result level; shell-wide notices are reserved for shell-wide impact. |
| O10. Performance | Responsive fallback does not disable virtualization or cause full-grid rerender on every tick. The NFR workload and p95 budgets remain explicit downstream gates, not assumed current behavior. [A8] |

## Required state evidence set per capability

Every capability admitted to navigation or a release claim must supply a fixture and evidence receipt for all applicable rows below. “Not applicable” needs a product reason; a generic component screenshot is not evidence.

| Evidence family | Minimum required scenarios |
|---|---|
| State | normal, loading/queued, empty, partial, stale, offline/disconnected, error/timeout, permission denied, success, recovery/reconnect/rollback |
| Keyboard | entry shortcut/navigation, full primary task, back/cancel, dialog, menu/listbox/tab/grid, focus preservation during refresh, focus restoration after close/removal |
| Accessibility | native tree names/roles/states/relationships, announcement priority, structured visual alternative, non-color status, text scaling/fallback |
| Safety | LOCKED/RiskGate reject-only, destructive cancel/confirm, stale authority, invalid/expired verdict, permission denial, zero side effects, audit/reference |
| Provenance | primary/fallback/cache/fixture/replay, mixed-source fail-closed, as-of/freshness, missing input, model/calculation version, run/artifact/correlation id |
| Motion | normal motion, reduced motion, interruption/repeated input, data disconnect/recovery, focus/reading position, long-run resource/boundedness |
| Responsive | canonical 1280×900 authority surface, approved minimum window, 200% text/zoom, long CJK/mixed-script, error/permission copy, font/resource failure |

## Source index

- **[A1]** `skill://design-pipeline/references/impeccable-contract.md#Craft-floor` — contrast, semantic controls, complete states, reduced motion, browser/native surface care, and no entrance-motion dependency.
- **[A2]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:46-60,834-839` — Windows-first accessibility release decision and NFR-18/19/20/21.
- **[A3]** `C:/Users/Administrator/AppData/Local/Temp/OpenTerminalUI-research/frontend/src/components/chart/ChartAccessibilityLayer.tsx:15-47` — upstream live summary and structured OHLC alternative.
- **[A4]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/inputs/migration-gap-and-gates.md:59-65` — accessibility adaptation to GPUI, evidence posture, and native visual authority.
- **[A5]** `crates/katana-theme/src/lib.rs:393-402,705-728` — current native focus width and motion/reduced-motion tokens.
- **[A6]** `docs/ux/atas-capture/hotkeys-riskgate.md:102-133,137-150` — shortcut conflicts, hold semantics, LOCKED vs replay, and keyboard acceptance distinctions.
- **[A7]** `skill://design-pipeline/references/plain-language.md#Put-the-Useful-Part-First`, `#Directness-Cannot-Enlarge-the-Claim`, `#Interface-Copy`, and `#Two-Pass-Review` — consequence-first and fact-scope-preserving copy.
- **[A8]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:801-825` — startup, interaction, 5,000-row/frame/update, recovery, reliability, and resource budgets.
- **[A9]** `docs/ux/UX_DECISION_LEDGER.md:22-31,61-74` — fixture never masquerades as LIVE and up/down color remains theme-defined.
- **[A10]** `skill://design-pipeline/references/motion-foundation.md#Two-Level-Contract`, `#Required-Foundation-Shape`, `#Runtime-Capability-Policy`, and `#Validation` — authored posture, project/change separation, adapter policy, reduced-motion requirement, and foundation gate.
- **[A11]** `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md:731-765,950-960` — canonical visual dimensions/thresholds, failure/security evidence, cutover, Windows target, and baseline authority.
- **[A12]** `skill://design-pipeline/references/component-capabilities.md#Public-lifecycle` and `#Provider-boundary` — component behavior is framework-neutral and requires keyboard/focus/ARIA/state/recovery evidence.
- **[A13]** `skill://design-pipeline/references/qa-checklist.md#Accessibility-Checks`, `#Motion-And-Component-Evidence`, `#Browser-Visual-Checks`, and `#Scorecard` — downstream proof categories and missing-evidence posture.
