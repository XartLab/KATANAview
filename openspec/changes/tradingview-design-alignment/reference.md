# TradingView Reference Evidence

## Source Inventory

| Source | Role | Provenance | Local path | Availability |
|---|---|---|---|---|
| TradingView public dark chart, 1440×1000 browser state | constraint | `https://cn.tradingview.com/chart/?theme=dark`, captured 2026-08-24 | `targets/cn-tradingview-com-chart-3me7ug2a/research/reference-1440x1000.webp` | resolved |
| TradingView DOM/computed-state measurement | constraint | actual browser inspection, 2026-08-24 | `targets/cn-tradingview-com-chart-3me7ug2a/research/dom-state-measurement.json` | resolved |
| KATANA rejected dashboard/menu/lab | comparison baseline | local frontend before design alignment | `targets/127-0-0-1/research/current-*.webp` | resolved |

No TradingView assets or proprietary source are copied. The live page constrains composition, density, state behavior, typography posture, color relationships, and chrome treatment; KATANA content and panel topology remain project-owned.

## Observable Evidence

### Composition

| Region | Rows | Columns | Contents left to right | Breaks from |
|---|---:|---:|---|---|
| top-toolbar | 1 | 3 | symbol/interval context; analysis and alert tools; layout/trading/publish actions | none |
| chart-workspace | 1 | 3 | 52px drawing rail; dominant chart canvas; right market inspector | none |
| right-inspector | 3 | 1 | watchlist table; selected-symbol details; statistics/news stack | top-toolbar, chart-workspace, bottom-rangebar |
| bottom-rangebar | 1 | 3 | range presets; calendar/adjustment tools; time/status readout | none |

Uniform structure across regions? **No.** `right-inspector` is a three-row stack; `top-toolbar`, `chart-workspace`, and `bottom-rangebar` are three-column horizontal regions.

### Measured Geometry And Type

- Top toolbar: 38px.
- Left tool rail: 52px; right tool rail: 44px.
- Chart begins at x=52, y=38 and owns the dominant field.
- Chrome font: system sans stack, not all-monospace.
- Dominant sizes: 14/18 regular, 13/18 regular or semibold, 12/16 regular, 11/16 metadata with 0.4px tracking, 16/24 semibold for larger values.
- Numeric alignment may use tabular figures; prose and controls remain system sans/CJK UI text.

### Color And State

- Base `#0f0f0f` dominates visible area.
- Popup/dialog plane: `#1f1f1f`.
- Normal and selected controls: transparent background with `#dbdbdb` foreground; selected is expressed through text/icon/pressed state or a local indicator.
- Hover: transparent host plus `#2e2e2e` state layer; stronger expanded/hover may reach `#3d3d3d`.
- Secondary foreground `#8c8c8c`; disabled/tertiary `#636363`; divider `#2e2e2e` to `#4a4a4a`.
- Positive `#22ab94`; negative `#f23645`; saturated colors remain data/event semantics, not broad chrome.

### Material, Lighting, Motion

- Flat 2D screen-space UI; no thickness, world occlusion, perspective convergence, volumetric lighting, or depth of field.
- Depth comes from adjacency, one-pixel dividers, bounded popup planes, and transient state layers—not card shadows or gradient fills.
- Motion is minimal: immediate selection, hover state layer, short popup transitions, no entrance choreography.

## Spatial Classification

- Object dimensionality: 2D.
- Camera: none.
- Interaction: inspectable screen-space controls.
- Output: screen-space UI.
- Route: `2d` with confidence `0.99`.

## Fidelity Invariants

1. One dominant continuous near-black operating field.
2. Chart/canvas dominance over chrome and pane fill.
3. Selected, hover, focus, pressed, and disabled remain distinct.
4. Selected controls do not receive a persistent broad gray or blue fill unless the exact control family shows it in evidence.
5. System-sans chrome with compact numeric hierarchy; monospace is limited to code/protocol or deliberate numeric readouts.
6. One-pixel separators and low-radius geometry; no floating-card system, glow, glass, or decorative gradients.
7. Up/down and provenance/safety states remain semantic and text-reinforced.

## Uncertain Evidence

- The authenticated private layout may expose additional Trading/Order states not present in the public page.
- Complete proprietary token names are unavailable.
- KATANA runtime recapture is blocked by an unrelated syntax error in `app/api/data-management/route.ts`; preserved screenshots remain the comparison baseline.

These gaps require state-specific browser capture before implementation acceptance; they do not authorize guessed styling.

## Resulting Artifacts

Required: `graybox.png`, `reference-evidence.json`, target palette evidence, `directions.md`, `design.md`, interactive Playground, `tasks.md`, `qa.md`, and actual-browser screenshots.
