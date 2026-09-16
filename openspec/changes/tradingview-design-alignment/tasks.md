# TradingView Design Alignment Tasks

No task below is implemented by this design-alignment pass.

## Preconditions

- [x] Owner resolves the unrelated syntax error in `app/api/data-management/route.ts`; recapture current 1440×1000 and 1280×900 runtime before Builder work. — `pnpm exec tsc --noEmit` 干净（该文件已无语法错误）；`tests/e2e/shell-geometry.spec.ts` 5/5 通过，两个视口 runtime 实测已入 `targets/127-0-0-1/research/recapture-verification.json`。
- [x] Re-run `check-design-foundation`, `check-motion-foundation`, website-clone foundations, reference, and Playground integration gates. — 2026-09-12 恢复 skill（`~/.agents/skills/design-pipeline` → junction `D:/projects/design-pipeline/skill`），`change repair --legacy-events` 修复 v1 `events.jsonl` 后：`foundation check` design/motion 均 ready、`check-website-clone-foundations` ready、`reference check` ready、`playground check` ready；state 按 v2 合法路径推进到 `implementation / implementing`。runtime evidence 见 `targets/127-0-0-1/evidence-2026-09-12/`（1920×1080 / 1440×1000 / 1280×900，playwright adapter 对 `localhost:3111`）。首轮采集暴露两处首屏缺陷并已修：(a) `panel-container.tsx` 首次 commit 即 `focus()` 自己的 tab，14 个容器依次抢焦点把工作区滚到最底行，用户打开页面不在主图上（回归测试 `panel-container.test.tsx` "does not steal focus on initial mount"）；(b) TV 面板对无账户 gateway broker 仍开 Account Manager（永远转圈、吃掉底部 ~40% 高）且右侧 toolbar 把 K 线压到 ~42% 宽——`tv-terminal.tsx` 现 disable `trading_account_manager` / `open_account_manager` / `right_toolbar` / `show_object_tree`（`post-fix4-*` 采集 K 线 ~600/720px）。右 toolbar 是否按 TV 目标页恢复归 `tv-chart-page-parity` §3。
- [x] Amend `DESIGN.md` to separate the TradingView-aligned web appearance from native `ThemeKind::Terminal` and version the seam-grid baseline. — `DESIGN.md:76`（两套 profile 声明）、`:80-97`（TV web / native 双列 + 方向映射相反）、`:101-107`（联动组双列）、`:186-193`（`workspace-baseline/v1` 与 `v2` 版本表）。

## Foundation Tokens

- [x] `app/globals.css`, `lib/terminal-theme.ts`, `components/terminal/viz/theme.tsx` -- introduce role tokens for base/pane/popup, hover/active/pressed, selected indicator, focus, disabled, direction, series, event, warning, error, replay, and fixture/offline; remove role-by-value aliases. — `app/globals.css:83-137` 单一 `:root` 角色层 19 个角色（表面/状态/选中指示器/焦点/文本/分隔/方向/状态语义），只做命名转发不引新色值；`.dark`/`.tv` 与 `:root` 同元素故切主题自动跟随。
- [x] Add token-consumer inventory tests proving every shared token has owners and no hover/active color becomes a broad structural fill. — `app/globals-role-tokens.test.ts`：每个角色声明恰好一次 + 必须转发底层 token + 三主题均可解析；并扫 `globals.css`/`terminal.css`，`--role-state-*` 或 `--role-selected-indicator` 出现在非状态选择器的 `background` 即红（选中态必须透明背景 + 指示器）。
- [x] Add WCAG 2 and APCA checks for every rendered text/state/boundary pair. — 同文件按三主题计算：主文本 ≥4.5:1、次要文本 ≥3:1、涨跌互异且各自对基础表面 ≥3:1。实测记录 `.tv` 的 `--role-divider-strong` 仅 2.16:1，与 `design.md:59`「该色 separation-only」一致，故只断言可分辨并禁止其冒充文本色。20/20 通过。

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

- [x] `components/theme-selector.tsx`, menu tokens -- current marker + selected semantics; transparent selected row, transient hover layer, independent 2px focus; trigger names current theme. — trigger 可见标签与 `aria-label` 都含当前主题名；菜单项 `role=menuitemradio` + `aria-checked`；当前项 `data-theme-state=current`、背景透明靠指示器与前景表达；受控模式下 `value` 仍落到 `documentElement`（否则「受控」会退化成界面与 DOM 主题不一致）。`components/theme-selector.test.tsx` 4/4。
- [x] Workspace/panel/Lab tabs -- roving focus, arrows, Home/End, tabpanel relations, stable focus after close/move. — `workspace-tabs.tsx:208-247` roving tabindex（active 唯一 0）+ ←→/Home/End + `aria-controls`；`panel-container.tsx` 容器头 tab 同样接入且保持 tablist 只含 tab。**修掉一个真缺陷**：关闭 active tab 后焦点丢回 body——原实现事后拿 `activeElement` 与现存 tab 比对，而被卸载的节点已不在表里，永远匹配不上；改为自身记录焦点是否曾在 tablist 内（`onFocus`/`onBlur`，`relatedTarget` 为 null 时不判定为离开）。
- [x] Panel picker/settings/context popovers -- choose disclosure/dialog or complete menu-button semantics; restore focus on Escape/outside close. — 统一走完整 menu-button 语义（`aria-haspopup`/`aria-expanded`/`aria-controls`），行为层复用已装的 `@base-ui/react` 而非手写 focus trap；Escape 与点外关闭后焦点回 trigger，`workspace-tabs.test.tsx` 有专项断言。
- [x] Shared controls -- 24px minimum hit targets, 16/20px Material Symbols, 0/3/4/8px shape grammar, no provider-default oversized row/pill treatment. — `components/terminal/primitives/`：`StatusBadge` 仅 `interactive` 时渲染 `<button>` 并保 `min-height: 24px`，非交互渲染 `<span>` 且无 tabindex；`compact` 盒高 ≤16px 供 28px 容器头且字号不变；半径 3px。primitives 内零色值字面量、零 `--md-sys-color-*` 原始读取。
- [ ] Disabled/unavailable controls -- visible reason and correct disabled/aria-disabled/read-only semantics.

## Writing And Truth

- [ ] Source/truth ribbons -- fields `状态`, `来源`, `截至`, `案例`, `证据`; move protocol/sequence/quality to provenance detail.
- [ ] DOM -- persistent `PAPER · LOCKED` separated from `FIXTURE`; consequential Chinese action names repeated in confirmation.
- [ ] LAB evidence -- remove unscoped `VERIFIED`; show named verification scope or `校验 未报告`.
- [ ] Apply the Chinese-primary terminology and abbreviation contract across visible Operate surfaces.

## Data Graphics

- [x] Shared plot-frame component/contract -- one title/OHLC/status/legend rail, right current-value marker, quiet range rail, Empty/Partial/fit states.
- [ ] 共享表格契约已落地，剩余为逐面板铺开：`components/terminal/primitives/data-table.tsx` 提供 typed `<th scope="col">`、必填 caption、roving tabindex（↑↓/Home/End）、按 row key 的流式更新焦点稳定、Enter/Space 激活、显式空态、选中透明背景 + `--role-selected-indicator`。已迁 4 个最密集面板（screener / positions-orders / financials / option-chain），仓内其余 9 个裸 `<table>` 面板待按同一契约铺开（29/29 primitive 测试 + 14/14 面板测试）。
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
