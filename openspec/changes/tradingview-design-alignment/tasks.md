# TradingView Design Alignment Tasks

No task below is implemented by this design-alignment pass.

## Preconditions

- [x] Owner resolves the unrelated syntax error in `app/api/data-management/route.ts`; recapture current 1440×1000 and 1280×900 runtime before Builder work. — `pnpm exec tsc --noEmit` 干净（该文件已无语法错误）；`tests/e2e/shell-geometry.spec.ts` 5/5 通过，两个视口 runtime 实测已入 `targets/127-0-0-1/research/recapture-verification.json`。
- [ ] Re-run `check-design-foundation`, `check-motion-foundation`, website-clone foundations, reference, and Playground integration gates. — **本机不可运行**：`C:/Users/Administrator/.agents/skills/design-pipeline/` 已不存在（`design/changes/openterminalui-product-migration/foundation-audit.md:17-19` 记录的三条命令全部 MODULE_NOT_FOUND），此门需恢复该 skill 后再跑。
- [x] Amend `DESIGN.md` to separate the TradingView-aligned web appearance from native `ThemeKind::Terminal` and version the seam-grid baseline. — `DESIGN.md:76`（两套 profile 声明）、`:80-97`（TV web / native 双列 + 方向映射相反）、`:101-107`（联动组双列）、`:186-193`（`workspace-baseline/v1` 与 `v2` 版本表）。

## Foundation Tokens

- [ ] `app/globals.css`, `lib/terminal-theme.ts`, `components/terminal/viz/theme.tsx` -- introduce role tokens for base/pane/popup, hover/active/pressed, selected indicator, focus, disabled, direction, series, event, warning, error, replay, and fixture/offline; remove role-by-value aliases.
- [ ] Add token-consumer inventory tests proving every shared token has owners and no hover/active color becomes a broad structural fill.
- [ ] Add WCAG 2 and APCA checks for every rendered text/state/boundary pair.

## Typography

- [x] `app/layout.tsx`, `app/globals.css` -- default UI/CJK to explicit system-sans stack; scope Roboto Mono to data/code spans; remove unsupported 650 and load only verified 400/500/600/700 data faces.
- [ ] `app/terminal.css`, `app/backtest.css`, settings and panel CSS modules -- replace surface-local sizes/tracking with the role scale in `design.md`.
- [ ] Canvas/Recharts/Lightweight Charts renderers -- receive resolved UI/data font roles; CJK axes never render below 12px.
- [ ] Verify Chinese, Latin, numeric, and mixed strings at 100%/200% and mono-load failure.

## Shell And Layout

- [x] `components/terminal/terminal.tsx`, shell bars, `app/terminal.css` -- implement 40/24/24/28px coordinated chrome, one 22px footer, and unified truth-ribbon geometry without removing fields.
- [x] `components/terminal/dashboard.tsx`, workspace/container CSS -- version 12-column visual baseline to zero outer gutter and 1px shared seams while preserving persisted x/y/w/h. — `dashboard.tsx:327-332` 桌面态 `rowHeight=33`/`margin=[1,1]`/`containerPadding=[0,0]`（节距仍 34px，持久化 x/y/w/h 语义不变）；`app/terminal.css:566-580` 缝由工作区底色透出、停靠面板半径 0 且不自带边框；断言并入 `tests/e2e/shell-geometry.spec.ts`（同属桌面几何、共享 openTerminal），6/6 通过。
- [x] `components/terminal/panel-container.tsx`, `panel-shell.tsx` -- collapse duplicate tab/header chrome into one 28px container header. — 新增 `components/terminal/panel-chrome.tsx` 停靠 chrome context：容器渲染唯一一行 `.pc-header`（28px，`app/terminal.css:896-954`），`role="tablist"` 只直接拥有 tab，新增/联动组/品种/数据通路徽章与面板投递区都是它的兄弟节点；`panel-shell.tsx` 停靠态不再画第二行 header，而把 metadata/status/hint/headerSlot/headerExtra portal 进该行（53 个 PanelShell 调用方零改动），标题保留为 `.panel-title-a11y` 无障碍名供 `aria-labelledby` 解析。`kd-lane-badge` 由压在正文上的绝对定位浮层改为容器头内联。溢出走显式滚动而非 hidden，徽章回 compact 轨（盒高 34px -> ~16px，字号未动），可点控件保 24px 命中区。`tests/e2e/shell-geometry.spec.ts` 7/7、`vitest components/terminal` 164/164、`tsc --noEmit` 干净。
- [ ] `components/backtest/*`, `app/backtest.css` -- replace card mosaic with 76px metric band, full-width 480px chart canvas, and contiguous supporting regions.
- [x] Add visual geometry assertions for authority and secondary viewports.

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

- [x] Shared plot-frame component/contract -- one title/OHLC/status/legend rail, right current-value marker, quiet range rail, Empty/Partial/fit states.
- [ ] Charts/heatmaps/orderflow -- keyboard pan/zoom/reset/inspection and structured data-table alternative.
- [ ] DOM -- typed headers/cells, roving inspection, stable focus under streaming updates, named recenter/RiskGate intent actions.
- [ ] Tape -- bounded table/grid, silent per-tick updates, phase/state announcements only.
- [ ] Govern series/event/status palette; teal/red direction only; legends and non-color series differentiation required.

## Motion

- [x] Remove ticker auto-travel, perpetual LIVE pulse, card lift/scale, `transition: all`, long tick flashes, and ambient liveness motion.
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
