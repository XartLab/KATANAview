---
title: KATANAview Effect-Parity Experience Contract
status: draft
created: 2026-08-23
updated: 2026-08-23
---

# KATANAview Effect-Parity Experience Contract

## Foundation

- **Form factor:** Native desktop workstation first; Windows first release, cross-platform architecture retained.
- **UI system:** Rust + GPUI + `gpui-component` for window, focus, Dock, Table, virtualized list and interaction infrastructure.
- **Visual authority:** `DESIGN.md`, current Web components/CSS and the fixed baseline. Experience references design tokens with `{path.to.token}`.
- **State authority:** `katana-domain` owns Workspace, PanelSpec, PanelInstance, LinkGroup, GO commands, Replay, Hotkeys and RiskGate. `katana-data` owns data status/provenance. Panels cannot own global state.
- **Safety:** PAPER/RiskGate is locked by default. Every transaction intent is observable and rejected without side effects unless a future explicit product decision changes the boundary.

### Hot Data Authority

`kd-feed` is the single authority for hot-panel symbol mid, lane frames, sequence and replay clock. Quote, DOM, Tape, Footprint, Liquidity, Flow Summary and OFC consume the same symbol state and monotonic seq/clock. Panels may not own random-walk prices, independent timers or alternate mids. UJ-2/UJ-4 fail if cross-panel prices diverge or replay clocks drift.

## Information Architecture

```text
Native Client
├── Shell
│   ├── MKT / DESK / LAB
│   ├── GO Bar
│   ├── Ticker
│   ├── Replay / CASE / SOURCE / EVIDENCE ribbon
│   ├── Workspace Tabs
│   └── Status Footer
├── Workspace
│   ├── Container / Tab Stack
│   └── Panel Views
│       ├── Market: Watchlist / Chart / DOM / Tape / Footprint / Liquidity / Heatmap
│       ├── Analysis: Screener / News / Financials / Fundamentals / Options / Viz / VBT
│       ├── Trading: Order / Positions / Stress / Prediction / Portfolio
│       └── System: Alerts / Intel / Journal / Hotkeys / Debug / Web/TV compatibility
└── Lab Surface
    ├── Backtest
    ├── Sweep
    ├── Equity / Drawdown
    ├── Monthly Returns
    ├── MAE / MFE
    └── Evidence / Analytics
```

The existing DEFAULT_LAYOUT and PanelSpec manifest are authoritative. The information architecture is not being redesigned.

### 42-Type IA Closure

The frozen matrix is the exhaustive IA map. Each type is placed in exactly one lane and inherits its row's command, quote/link-group, settings and state contract:

| Lane | Registered types |
|---|---|
| Table | watchlist, screener, positions, options, news, financials, fundmetrics, shareholding, dividends, events, fx |
| Market | chart, orderbook, tape |
| Orderflow | footprint, liquidity, heatmap, flowsummary, orderflowchart |
| Quant | ai, prediction, order, backtest, viz, sentiment, rotation, optanalytics, portanalytics, correlation, stresstest, intel, journal, vbtstats, vbtsweep, vbtmonthly, vbtmaemfe, evidence |
| System | alerts, hotkeys, orderflowdebug |
| Browser Compat | tvterminal, web |

Every row in `migration/baseline/panel-parity-matrix.json` names the source component, owner/task, default membership, instance mode, settings, data source, and evidence path. The table is a closure map, not a permission to substitute a generic view.

## Voice and Tone

- Operational, terse, and evidence-first.
- Use stable labels from the current UI: `LIVE`, `STALE`, `REPLAY`, `FIXTURE`, `PARTIAL DATA`, `ERROR`, `PAPER`, `LOCKED`, `SOURCE`, `CASE`, `SEQ`, `CLOCK`, `QUALITY`.
- Error copy explains what happened and what remains possible; never imply LIVE when the source is fixture/replay.
- Risk copy is explicit: `演示模式：交易已锁定` or equivalent.

## Component Patterns

### Shell Command Pattern

1. GO Bar receives keyboard focus.
2. User enters bare symbol, alias or verb command.
3. Command parser returns a CommandPlan.
4. Domain applies the intent.
5. Status/ribbon updates.
6. A bare symbol updates A only; B/C/D/independent remain unchanged.

### Panel Header Pattern

Every PanelInstance has one dense header containing drag affordance, icon, title, hint/status, headerExtra and close/settings actions. Group dot and symbol picker appear only where quote-bound. Header actions produce domain intents; they do not mutate global state directly.

### Table Pattern

- Visible-window rendering.
- Dense rows with stable columns.
- Click/Enter/Space selection where defined.
- Sorting/filtering/column resize/move stored at PanelInstance scope.
- Empty/error/stale/provenance states remain inside the panel body.

### Chart Pattern

- Full symbol/timeframe load may fit/reset explicitly.
- Incremental quote/candle/orderflow updates retain viewport, zoom, crosshair and config.
- Tooltip/crosshair identifies time, price and relevant OHLC/Delta/POC state.

### DOM Pattern

- 14 ask and 14 bid levels.
- Best price/spread/imbalance visible.
- Center/double-click, volume, lock, column settings, cancel/danger actions preserved.
- Trade intents flow to RiskGate and render verdicts without side effects.

### Tape Pattern

- 44 visible rows.
- Time, direction/tick marker, price, quantity, large tier and speed.
- Freeze pauses rendering while accumulating pending count; unfreeze follows the existing backlog rule.
- Aggregation/filter settings stay per PanelInstance.

### Footprint and Orderflow Pattern

- POC/Delta/volume/bid-ask cells visible.
- Mode, POC, borders, imbalance and legend controls preserved.
- Replay/partial/stale/disconnected states are distinct.
- Incremental data never resets viewport/crosshair.

## State Patterns

| State | Entry / exit | Data behavior | Visual token / copy |
|---|---|---|---|
| LIVE | source recovered / stale threshold exceeded | consume primary source; monotonic timestamps | active theme live + `LIVE` |
| STALE | freshness exceeded / source recovers | retain last valid snapshot; no new LIVE claim | active theme stale + `STALE` |
| REPLAY | enter / exit restores prior mode | shared kd-feed clock; default paused; trading silent/rejected | replay token + `REPLAY` |
| FIXTURE | fixture mode / source changes | deterministic records; badge always visible | fixture token + `FIXTURE` |
| PARTIAL | incomplete frame / next complete frame | render available fields; show no fabricated values | partial overlay + `PARTIAL DATA` |
| ERROR | parse/network/service error / recovery | preserve recoverable state or explicit empty/error body | error token + diagnostic copy |
| LOCKED | default PAPER / relock | disable transaction side effects | locked token + `演示模式：交易已锁定` |
| DISCONNECTED | feed lost / feed recovered | freeze last frame; no stale-to-live jump without fresh frame | stale/error overlay + `DISCONNECTED` |
| FROZEN | Tape freeze / unfreeze | accumulate bounded pending; unfreeze applies existing drop/backlog rule | neutral fixture token + `FROZEN · +N pending` |
| WEBVIEW_LOADING | WebView start / load success/error | no Shell/workspace/data ownership | primary spinner + `LOADING` |
| VBT_UNAVAILABLE | VBT timeout/error / service recovery | populated fixture fallback or explicit empty state, source labeled | error/fixture tokens + service reason |
| EMPTY | no valid records / first valid record | no invented rows or prices | muted empty body and next action |

The state token is resolved through the active `{ThemeTokens}` theme matrix. Sharing a color does not merge state semantics; labels, transitions and data behavior remain distinct.

## Interaction Primitives

- Focus target: minimum 24px; focus-visible uses `{colors.dark_primary}` outline semantics.
- Hover: surface-container-highest; no layout shift.
- Selected: primary-container/on-primary-container; selection persists through data updates.
- Keyboard: GO, Watchlist selection, Replay controls, panel shortcuts and Hotkey Center preserve existing key maps.
- Drag/resize: use the container key and preserve Tab Stack membership.
- Wheel/drag/double-click: Footprint/OFC/Chart retain source-specific viewport behavior.
- Reduced motion: remove trade flash, DOM move and panel transition where the system requests reduced motion.

## Accessibility Floor

- Keyboard focus is visible for GO, tabs, table rows, settings and Replay controls.
- Status/provenance is not conveyed by color alone; use label/badge/text.
- Risk lock and error states remain readable without hover.
- Numeric columns and timestamps have stable accessible text.
- Native PanelView titles and close/settings controls expose semantic labels.
- CJK fallback and Roboto Mono are packaged/verified before release.

## Key Flows

### UJ-1 Operator restores and selects a symbol

1. Native Client opens the last Workspace.
2. Shell/ribbon/status render before the user interacts.
3. Operator selects AAPL in Watchlist or types a bare symbol in GO.
4. A group updates Chart/DOM/Tape/Footprint.
5. Workspace and panel state remain intact.

### UJ-2 Researcher inspects orderflow

1. Researcher sees Chart, DOM, Tape and Footprint in the same dense row/stack.
2. DOM shows 14×2 depth and source status.
3. Tape shows 44 rows and speed/freeze.
4. Footprint shows cells/POC/Delta.
5. Incremental data changes values but not viewport/crosshair/config.

### UJ-3 User triggers a locked trade

1. User clicks a DOM action or presses a trading hotkey.
2. Intent enters RiskGate.
3. Verdict is rejected and visible.
4. No order, position, data stream or workspace side effect occurs.

### UJ-4 User replays a sequence

1. User enters Replay from the Shell.
2. Status changes to REPLAY and playback starts paused.
3. User steps/seeks/plays and observes shared seq/clock.
4. Tape freeze and panel viewport rules remain consistent.
5. Exit restores prior source mode.

### UJ-5 Researcher evaluates a backtest

1. User invokes `bt <strategy> <symbol>`.
2. Lab opens with configuration and Evidence context.
3. Result cards, equity/drawdown, trades, monthly and MAE/MFE content render.
4. VBT/unavailable/fixture provenance is explicit.

## Inspiration & Anti-patterns

**Inspiration:** ATAS-style dense linked panels, Bloomberg-style terminal shell, Longbridge/GPUI-class native interactions, high-density operator workstations.

**Anti-patterns:** generic three-column dashboard, oversized cards, empty shell with status text, default GPUI theme replacing KATANA palette, browser layout that loses Tab Stack state, hidden fixture badges, and any “compiled therefore equivalent” claim.

## Responsive & Platform

- First target: Windows desktop.
- The native window must preserve dense layout at the canonical baseline and have explicit minimum dimensions.
- Smaller windows may use the existing responsive/overflow rules, but cannot silently delete panels or alter their semantics.
- TV Terminal/Web Embed are isolated browser-bound surfaces only; they do not define the native application shell.

## Browser-Bound Panel Contracts

### TV Terminal

- Isolated WebView only; cannot own Shell, Workspace state or kd-feed primary data.
- Preserve Chinese locale, Asia/Shanghai timezone, theme mapping, symbol/timeframe controls, chart interactions, source/provenance and loading/error/retry.
- Resource URL and runtime dependency are allowlisted in the parity matrix and packaged separately from the Native Shell.

### Web Embed

- Isolated WebView only; cannot mutate Native Workspace or primary data state.
- Preserve URL navigation, back/forward, refresh, loading, error and retry behavior.
- URL policy, external navigation, resource access and failure copy are explicit acceptance fields.
