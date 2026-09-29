# KATANA TradingView Design Alignment

## Implementation Authority

- Project behavior authority: `docs/design/DESIGN.md`, `docs/design/MOTION.md`, KATANA Shell/Workspace/PanelInstance contracts.
- Visual/interaction constraint: `reference.md` and `reference-evidence.json`.
- Palette evidence: both target `palette-evidence.json` files; relationships and coverage outrank isolated hex values.
- Selected direction: `directions.md` — **Calibrated Instrument Field**.
- Stack: project-owned React/Next/CSS/Material Web behavior; no new dependency. SmoothUI and external component catalogs are rejected because they introduce a second component grammar.
- Fidelity: adaptive, 2D screen-space. KATANA content/topology differ by design; the mapped visual/state properties are normative.

## Granularity Contract

| Granularity | Authority | Required outcome |
|---|---|---|
| Foundation | tokens, typography families, state vocabulary, motion vocabulary | one explicit TradingView-aligned web appearance profile; no native `Terminal / TV` conflation |
| Macro | shell bands, workspace coverage, primary canvas, Lab first frame | continuous operating field; workspace owns at least 86% of 1440×1000 frame |
| Meso | docked container/header, menu/dialog, metric band, table/chart regions | contiguous regions with shared seams; one header per container; transient overlays only |
| Micro | spacing, radii, icons, borders, scrollbars, label/value alignment | 4px base rhythm; 0/3/4/8px shape grammar; 16/20px icons in 24px targets |
| State | default, hover, selected, active, pressed, focus, disabled, loading/error | orthogonal, evidence-backed layers; selection is not a universal gray fill |
| Data graphics | chart, DOM, Tape, footprint, heatmap, series/event/status colors | chart dominance, stable viewport, governed semantic palette, structured alternatives |

## Layout And Density

### Shell at 1440×1000

| Region | Height | Y range | Treatment |
|---|---:|---:|---|
| Global command/navigation | 40px | 0–39 | strongest shell context, no broad accent fill |
| Market/ticker context | 24px | 40–63 | static/user-controlled, subordinate |
| Unified truth ribbon | 24px | 64–87 | replay/case/source/evidence/PAPER fields; persistent text |
| Workspace tabs | 28px | 88–115 | integrated with workspace seam |
| Workspace | 862px | 116–977 | dominant operating field |
| Status footer | 22px | 978–999 | lowest chrome contrast |

ReplayControlBar and MarketCaseRibbon remain separate behavior owners but render as one 24px truth ribbon. No safety/provenance field is removed.

### Workspace Geometry

- Preserve persisted 12-column x/y/w/h, container membership, and active PanelInstance.
- Visual grid: no outer gutter, eleven 1px vertical seams. At 1440px each column is 119.08px; the 8/4 split meets near x=960.
- Vertical pitch remains 34px as 33px row body + 1px seam; stored y/h semantics do not silently drift.
- One 28px container header combines tabs, active title, instrument/group, most-specific status, provenance entry, settings, move/add/close.
- Canvas/table/heatmap reaches dock edges; dense headers/controls use 8px inset; prose/configuration uses 16px.
- Exactly three horizontal rails: 0px data edge, 8px compact control/header, 16px prose.
- Docked radius 0px; panel frame may retain 4px only where a true standalone container exists. No docked shadows.

### Lab

- Full-width Operate surface; remove centered card-page composition.
- 40px global bar; 52px strategy/context rail; 76px twelve-cell metric evidence band; 28px chart header + 480px chart canvas; supporting regions below with one seam.
- Metric cells share one band and hairlines; no individual border/radius/hover lift.
- Charts, heatmaps, and tables align to dock edges; titles/controls use the common rails.

## Spacing, Border, Radius, Icon

- Base 4px; within icon/label 4px; control cluster 6px; compact inset 8px; group 12px; prose 16px.
- Inter-group space is at least twice intra-group space; use space or divider, never both.
- Structural boundary: one shared 1px seam. Essential non-text boundaries must meet 3:1 or add geometry/text; `#4a4a4a` is separation-only.
- Compact control radius 3px; project panel radius 4px only when free-standing; menu/dialog 8px; pill only for short status/provenance.
- Keep Material Symbols only. Dense glyph 16px, regular glyph 20px, both inside at least 24×24px non-overlapping targets. Use `currentColor`; fill only for active state where semantic.
- Scrollbar remains 6px; idle/hover/drag use progressively stronger neutral roles and never obscure axes or values.

## Color And State System

### Coverage

- Base `#0f0f0f`: target 70–90% of viewport; selected default 78% in Playground.
- Pane/popup tones are bounded; hover/pressed fills are transient and together below 6% of viewport.
- Current rejected Lab reverses this relationship and must not be incrementally recolored.

### Role Matrix

| State/role | Background | Foreground/indicator | Persistence |
|---|---|---|---|
| Base | `#0f0f0f` | `#dbdbdb` / `#8c8c8c` | permanent field |
| Bounded pane/header | `#171717` or `#1d1d1d` | primary/secondary text | permanent only when structurally necessary |
| Popup/dialog | pane role; target `#171717` | primary text; 1px boundary | transient elevation |
| Hover | transparent host + `#242424`/white 8% layer | promote to `#dbdbdb` | pointer/focus-within only |
| Selected menu/row | preserve base/pane | check/glyph/text/1px outline/local edge | persistent choice; no universal fill |
| Active/expanded compact tool | `#2e2e2e` | `#dbdbdb` | persistent engaged mode only |
| Pressed/active-hover | `#3d3d3d` | `#dbdbdb` + inset/edge cue | momentary |
| Focus-visible | independent 2px `#dbdbdb` ring | accessible name/state unchanged | keyboard focus only |
| Disabled | base/pane | `#636363`, no hover/pressed; visible reason | while unavailable |
| Positive/negative | bounded data region | `#22ab94` / `#f23645` plus sign/label/position | data semantics only |

Forbidden: selected→gray fill as a universal rule; hover=selected; focus by fill; outline as disabled text; muted text on active fill; up/down for UI chrome; series colors for warning/focus/current-price; color-only event/status meaning.

### Contrast

- Body/control text ≥4.5:1; essential non-text boundaries ≥3:1; focus verified on every surface.
- `#dbdbdb` on base/pane/active passes strongly.
- `#8c8c8c` is valid on base/pane but fails normal-text use on `#2e2e2e`; active labels promote to primary.
- `#636363` is disabled-only and cannot carry the reason or essential copy.
- Down `#f23645` on pane passes narrowly; do not reduce opacity for small values.
- Run APCA acceptance in addition to WCAG 2; target Lc≥75 body, ≥60 non-body, ≥30 component boundaries.

## Typography

### Families

- UI/CJK: `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`.
- Data/code: `var(--font-roboto-mono), "Roboto Mono", "SFMono-Regular", Consolas, "Liberation Mono", "PingFang SC", "Microsoft YaHei UI", "Noto Sans CJK SC", monospace`.
- Material Symbols remains isolated to icons.
- All mixed CJK/Latin labels use UI stack; only explicit numeric/symbol/code spans use data stack.

### Scale

| Role | Family | Size/weight/line | Use |
|---|---|---|---|
| Selected quote | data | 28/600/36 | exactly one current instrument/result quote |
| Page title | UI | 24/600/32 | Lab/settings only |
| KPI value | data | 20/600/24 | metric band totals |
| Section title/delta | UI/data | 16/600/24 | major section or delta |
| Panel title | UI | 14/600/20 | inside 28px header |
| Body/control | UI | 14/400/20 | menus, toolbar, forms, watchlist |
| Compact control/stat | UI/data | 13/400 or 600/18 | one-line dense controls |
| Table/legend/meta | UI/data | 12/400 or 600/16 | headers, values, units |
| Tick/DOM numeric | data | 11/400–600/14 | numeric/Latin only |
| Micro badge | data/UI | 10/700/12 | short uppercase Latin states only |
| Reading copy | UI | 16/400/26 | explanations/dialog prose |

Tracking is 0 for CJK, mixed labels, controls, tables, and panel titles. `+0.04em` is allowed for short uppercase Latin badges; brand maximum `+0.06em`. Type role owns line-height; row height is independent. Use tabular/lining numerals, never spacing or fake zeroes for alignment. CJK axes and metadata are at least 12px; routine CJK controls are 14px.

## Components And States

- Theme menu: trigger label `主题：{当前名称}`; options `深色`, `浅色`, `TradingView 深色`; persistent non-color current marker; selected semantics distinct from focus.
- Tabs: one Tab stop per tablist, roving 0/−1, arrow wrap, Home/End, tab/tabpanel relations, stable focus after close/move.
- Popup controls: use disclosure/dialog with native Tab order, or complete menu-button semantics; never mix search input into a `menu` role without a composite pattern.
- Panel header: one row; inactive actions remain keyboard reachable but visually prominent only on hover/focus-within/active tab.
- Controls: default transparent; hover state layer; pressed inset/edge; selected composed per family; active fill only for engaged tools.
- Hit areas: 24×24px minimum without overlapping adjacent tab targets.
- Disabled/unavailable: visible reason outside a tooltip; use disabled versus aria-disabled/read-only deliberately.

## Writing And Truth

- Chinese-primary navigation, control, headings, errors, and recovery. Keep MKT/DESK/LAB, symbols, command aliases, and canonical state tokens uppercase.
- First visible expansion: `市场深度（DOM）`, `逐笔成交（Tape）`, `订单流图（OFC）`, `年化收益率（CAGR）`; repeated dense rows may use short form.
- Truth ribbon fields: `状态`, `来源`, `截至`, `案例`, `证据`; move protocol/sequence/speed/quality into one-action detail.
- Show `PAPER · LOCKED` separately from `FIXTURE` provenance.
- Never show unscoped `VERIFIED`; name what was verified, otherwise `校验 未报告`.
- Consequential actions: `平仓全部持仓`, `反向持仓`, `撤销全部挂单`; confirmation repeats exact consequence and no-side-effect state.
- `LAB` is the operational analysis area; separate developer/component-library destinations use explicit task names and no React/framework copy in Operate mode.

## Data Graphics

- One plot-frame contract: compact title/OHLC/status/legend rail, right-edge current-value badge, quiet bottom range/viewport controls, consistent grid/axis tones, explicit Empty/Partial/fit state.
- Preserve viewport/crosshair on updates. Pixels never own business state.
- Every chart/heatmap/orderflow surface has keyboard pan/zoom/reset/inspection and a structured data-table path with units, source, as-of, status, and missingness.
- DOM: typed headers/cells, roving inspection, stable focus under updates, named recenter and RiskGate intent review.
- Tape: bounded table/grid, no per-trade live-region announcement; announce only phase/state summaries.
- Series identity uses governed purple/orange/categorical roles with legend plus marker/line-style differentiation. Teal/red remain direction only. Event/status roles remain separate and labeled.

## Responsive And Zoom

- 1440×1000 authority; 1280×900 secondary. At 200% text and 320px equivalent width, Shell truth/safety/provenance and recovery remain reachable.
- Text chrome reflows; genuinely 2D data surfaces use explicit internal scroll/column selection, not page overlap or silent clipping.
- Lab stacks regions at narrow width; no 300/340px minimum children may force page-level horizontal overflow.
- Page-level scroll is one-dimensional; data surfaces may own bounded two-dimensional navigation.

## Motion

See `motion.md`. Default is direct state. Hover 80–100ms on background/color only; pressed immediate, release ≤80ms; menus optional ≤100ms opacity; dialogs ≤120ms opacity; panel move/split ≤200ms transform/opacity; verified data change 300–450ms one-shot. No `transition: all`, scale, ambient ticker movement, LIVE pulse, shimmer, chart draw-on, or auto-follow.

## Accessibility

- Theme selection exposes checked/selected state plus stable current marker; focus is separate.
- Complete APG tab and popup keyboard contracts.
- Pause/remove moving ticker; reduced motion is static and live-updating.
- Charts, DOM, Tape, heatmaps provide keyboard inspection and structured alternatives.
- Routine interactive hit area ≥24×24px.
- Streaming values do not continuously announce.
- Focus/selection/status never color-only.

## Design-System Decision

Project-owned components and token authority are retained. Astryx/SmoothUI routes are reference-only and rejected for runtime adoption: they require a different Tailwind/shadcn/motion component grammar and do not solve KATANA-specific market, provenance, and PanelInstance behavior.

No new images, fonts, icon libraries, or animation runtimes. The product signal comes from the continuous field, KATANA shell truth, aligned data, and coherent state behavior.

## Anti-template Decisions

Rejected: nested cards, hero KPI mosaics, glass, glow, gradient orbs/text, decorative grids, neon “trading” effects, every-icon accent, pill-heavy selection, broad gray slabs, all-monospace UI, and ambient liveness motion.

Retained common patterns only where functional: tabs, menus, dialogs, table headers, one-pixel dividers, scrollbars, explicit focus, and status badges.

## Playground Integration

playground-kind: design-system
playground-artifact-sha256: 6d892b756070f03c76c4392be5be07fc6bca15cb431b8c2afa54f1a23018bc4b
playground-state-sha256: fb70f701fc44ba42606786edd22f28037cc28d7415829d7aa89f9cc7e79bcdfa
playground-prompt-sha256: ec1aa9fe969abf9cad94e706e607069702a61d6eabf9895cb4b5dc9253befbaf

Accepted instruction: `playground/selection-prompt.md`.

## Interface Discipline

Mode: full. Domains: accessibility, layout, writing, typography, color, UI polish. Change-scoped consumer expansion includes Shell, ThemeSelector, WorkspaceTabs, PanelContainer/PanelShell, menu/popover controls, dashboard grid, `/lab`, Chart/DOM/Tape/Footprint/Heatmap, status/provenance, and all theme consumers.

Findings classified as Introduced/Regression are implementation blockers; Pre-existing findings become explicit redesign tasks because the user requested whole-surface alignment rather than a narrow theme patch. `qa.md` owns final severity and evidence.

## Spec Reconciliation

Graybox: `graybox.png`, captured 2026-08-24T00:00:00Z
Reconciled: 2026-08-24T00:00:00Z

| Value | Specified | Implemented | Cause |
|---|---|---|---|
| Base coverage | 78% target | rejected baseline 23.6–51.6% by surface | permanent pane/card fills consume the field |
| Shell geometry | 40/24/24/28px coordinated bands | rejected baseline uses several equally loud full-width bands | separate bars have independent padding/background/borders |
| Workspace geometry | seam grid, no visual outer gutter | rejected baseline uses 8px gutters and rounded boxes | existing RGL visual contract was not redesigned |
| Panel chrome | one 28px header | rejected baseline often stacks container tabbar and PanelShell header | duplicate identity/action rows |
| Typography | system-sans UI + scoped data mono | rejected baseline is globally monospace | prior work changed color tokens only |
| Selected state | transparent/context marker by default | rejected baseline generalized gray fills | selected was conflated with active/expanded |
| Lab | contiguous metric band and full-width chart | rejected baseline is nested rounded card mosaic | generic analytics template survived recolor |
| Motion | static ticker, no LIVE pulse, bounded one-shot updates | rejected baseline retains auto-scroll, pulse, long flashes | motion was outside token-only change |

No implementation value in this table is accepted. Builder work remains blocked until runtime recapture is available and tasks are executed from this document.
