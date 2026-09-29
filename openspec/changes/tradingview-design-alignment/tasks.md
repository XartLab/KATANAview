# TradingView Design Alignment Tasks

No task below is implemented by this design-alignment pass.

## Preconditions

- [ ] Owner resolves the unrelated syntax error in `app/api/data-management/route.ts`; recapture current 1440×1000 and 1280×900 runtime before Builder work.
- [ ] Re-run `check-design-foundation`, `check-motion-foundation`, website-clone foundations, reference, and Playground integration gates.
- [ ] Amend `docs/design/DESIGN.md` to separate the TradingView-aligned web appearance from native `ThemeKind::Terminal` and version the seam-grid baseline.

## Foundation Tokens

- [ ] `app/globals.css`, `lib/terminal-theme.ts`, `components/terminal/viz/theme.tsx` -- introduce role tokens for base/pane/popup, hover/active/pressed, selected indicator, focus, disabled, direction, series, event, warning, error, replay, and fixture/offline; remove role-by-value aliases.
- [ ] Add token-consumer inventory tests proving every shared token has owners and no hover/active color becomes a broad structural fill.
- [ ] Add WCAG 2 and APCA checks for every rendered text/state/boundary pair.

## Typography

- [ ] `app/layout.tsx`, `app/globals.css` -- default UI/CJK to explicit system-sans stack; scope Roboto Mono to data/code spans; remove unsupported 650 and load only verified 400/500/600/700 data faces.
- [ ] `app/terminal.css`, `app/backtest.css`, settings and panel CSS modules -- replace surface-local sizes/tracking with the role scale in `design.md`.
- [ ] Canvas/Recharts/Lightweight Charts renderers -- receive resolved UI/data font roles; CJK axes never render below 12px.
- [ ] Verify Chinese, Latin, numeric, and mixed strings at 100%/200% and mono-load failure.

## Shell And Layout

- [ ] `components/terminal/terminal.tsx`, shell bars, `app/terminal.css` -- implement 40/24/24/28px coordinated chrome, one 22px footer, and unified truth-ribbon geometry without removing fields.
- [ ] `components/terminal/dashboard.tsx`, workspace/container CSS -- version 12-column visual baseline to zero outer gutter and 1px shared seams while preserving persisted x/y/w/h.
- [ ] `components/terminal/panel-container.tsx`, `panel-shell.tsx` -- collapse duplicate tab/header chrome into one 28px container header.
- [ ] `components/backtest/*`, `app/backtest.css` -- replace card mosaic with 76px metric band, full-width 480px chart canvas, and contiguous supporting regions.
- [ ] Add visual geometry assertions for authority and secondary viewports.

## Components And States

- [ ] `components/theme-selector.tsx`, menu tokens -- current marker + selected semantics; transparent selected row, transient hover layer, independent 2px focus; trigger names current theme.
- [ ] Workspace/panel/Lab tabs -- roving focus, arrows, Home/End, tabpanel relations, stable focus after close/move.
- [ ] Panel picker/settings/context popovers -- choose disclosure/dialog or complete menu-button semantics; restore focus on Escape/outside close.
- [ ] Shared controls -- 24px minimum hit targets, 16/20px Material Symbols, 0/3/4/8px shape grammar, no provider-default oversized row/pill treatment.
- [ ] Disabled/unavailable controls -- visible reason and correct disabled/aria-disabled/read-only semantics.

## Writing And Truth

- [ ] Source/truth ribbons -- fields `状态`, `来源`, `截至`, `案例`, `证据`; move protocol/sequence/quality to provenance detail.
- [ ] DOM -- persistent `PAPER · LOCKED` separated from `FIXTURE`; consequential Chinese action names repeated in confirmation.
- [ ] LAB evidence -- remove unscoped `VERIFIED`; show named verification scope or `校验 未报告`.
- [ ] Apply the Chinese-primary terminology and abbreviation contract across visible Operate surfaces.

## Data Graphics

- [ ] Shared plot-frame component/contract -- one title/OHLC/status/legend rail, right current-value marker, quiet range rail, Empty/Partial/fit states.
- [ ] Charts/heatmaps/orderflow -- keyboard pan/zoom/reset/inspection and structured data-table alternative.
- [ ] DOM -- typed headers/cells, roving inspection, stable focus under streaming updates, named recenter/RiskGate intent actions.
- [ ] Tape -- bounded table/grid, silent per-tick updates, phase/state announcements only.
- [ ] Govern series/event/status palette; teal/red direction only; legends and non-color series differentiation required.

## Motion

- [ ] Remove ticker auto-travel, perpetual LIVE pulse, card lift/scale, `transition: all`, long tick flashes, and ambient liveness motion.
- [ ] Implement the state timings in `motion.md` and live-updating reduced-motion substitution.
- [ ] Verify no independent animation clock exists on high-frequency market paths.

## Responsive And Accessibility QA

- [ ] 1440×1000 and 1280×900 screenshot/geometry suite; 320px equivalent and 200% text reflow.
- [ ] Full keyboard walkthrough of theme, tabs, menus, dialogs, chart, DOM, Tape, and Lab.
- [ ] Verify focus/selection/status are not color-only and every interactive target is non-overlapping ≥24px.
- [ ] Browser comparison: base coverage, seams, typography, state matrix, chart dominance, menu/dialog, Lab, empty/loading/error/stale/replay/fixture/live.

## Pipeline Review

- [ ] Run full interface-discipline review across accessibility, layout, writing, typography, color, UI polish; classify Introduced/Regression/Pre-existing.
- [ ] Run anti-slop evaluation, design-code-map, token, motion, component-state, reference, Playground, responsive, and evidence gates.
- [ ] Update `qa.md`, verification receipt, and the rejected BMad implementation spec only after measured browser evidence passes.
