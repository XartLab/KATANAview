---
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/prd.md
  - _bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-23/addendum.md
  - _bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/DESIGN.md
  - _bmad-output/planning-artifacts/ux-designs/ux-KATANAview-2026-08-23/EXPERIENCE.md
  - _bmad-output/planning-artifacts/architecture/architecture-KATANAview-2026-08-23/ARCHITECTURE-SPINE.md
  - openspec/changes/migrate-next-to-gpui-rust-kernel/proposal.md
  - openspec/changes/migrate-next-to-gpui-rust-kernel/design.md
  - openspec/changes/migrate-next-to-gpui-rust-kernel/specs/
---

# KATANAview - Epic Breakdown

## Overview

本文件是 BMAD 从 PRD、UX 双契约、Architecture Spine 和 OpenSpec 提取出的需求清单。当前只完成前置提取，Epic/Story 设计必须在用户确认需求完整后开始。产品目标是只替换主运行时内核，保持 KATANAview 原有可观察效果。

## Requirements Inventory

### Functional Requirements

- FR-1: Native Client 可直接启动并进入完整 KATANAview Shell，不依赖 Next/React 作为主运行时。
- FR-2: 保留 Shell 顺序、Workspace Tab、Container/Tab Stack、12 列五行默认布局、Panel Header、Status Footer 和 14 个默认 PanelInstance。
- FR-3: Workspace、layout、containers、Tab Stack、groupQuotes、theme 和 panel config 可持久化并迁移 v0/v1/v2 存档。
- FR-4: PanelSpec 与 PanelInstance 分离，42 个已知类型遵守 singleton/multi-instance 和唯一 Native View 映射。
- FR-5: A/B/C/D/独立 Link Group 路由保持，GO bare symbol/Watchlist 只驱动 A 组。
- FR-6: 八类表格/资讯面板保留真实内容、列、排序、筛选、选中、键盘和来源状态。
- FR-7: Price Chart 保留 quote strip、OHLCV、timeframe、candles、volume、指标/VP、轴、网格、crosshair 和增量 viewport。
- FR-8: DOM/Tape 保留 14×2 深度、深度条、spread、imbalance、44 行、方向、速度、大单、freeze、pending、设置和 RiskGate。
- FR-9: Footprint/OFC/Liquidity/Market Heatmap/Flow Summary 保留 POC、Delta、VWAP、cells、历史密度、墙、气泡、图例、crosshair、模式和增量 viewport。
- FR-10: 所有数据流区分 LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR 和真实 provenance。
- FR-11: Replay 支持 enter/play/pause/step/seek/exit，共享 kd-feed seq/clock，回放交易无副作用。
- FR-12: Lab/VBT 支持回测、Sweep、统计、权益/回撤、月度、MAE/MFE、Evidence/Analytics 和明确 fallback。
- FR-13: 所有交易入口默认 PAPER/RiskGate 锁定，拒绝路径零副作用。
- FR-14: dark/light/tv 三主题保留颜色、字体、密度、边框、状态和 motion 语义。
- FR-15: 固定 raw/crop/fixture/theme 的视觉区域对照，关键区域超差阻断。
- FR-16: 42 行 panel-parity matrix 的内容、交互、状态、fixture、测试和视觉 evidence 全部通过。
- FR-17: TV Terminal/Web Embed 保留可观察内容和交互，使用隔离 WebView 兼容边界，不承载主 Shell/Workspace/data。
- FR-18: 行为、视觉、数据、构建、资源、性能、恢复、runtime scan 和完整矩阵通过后才执行 Native cutover。

### NonFunctional Requirements

- NFR-1: 使用 visual-baseline-manifest 的 1280x900 raw window + 1232x742 product crop，几何关键点误差≤2px，关键区域变化≤2%，整体≤5%。
- NFR-2: 增量数据不得重置 viewport、zoom、crosshair、freeze、PanelInstance config 或 Tab Stack。
- NFR-3: 5,000 行表格可见窗口渲染；标准 fixture 增量更新 P95 单帧目标≤16.7ms，并保存 benchmark artifact。
- NFR-4: DOM、Ticket、Positions、Stress、Hotkey 等交易入口统一 RiskGate，拒绝零副作用。
- NFR-5: LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR 状态和来源真实、可见、可测试。
- NFR-6: 坏存档/坏数据/服务超时不阻止进入可用 Workspace，恢复默认 Shell 目标≤3秒且错误可诊断。
- NFR-7: Windows release、clean-resource smoke、资源加载、Rust tests、契约 tests、矩阵和视觉证据可重复。

### Additional Requirements

- AD-1: Kernel swap, effect parity；不重新设计产品。
- AD-2: `katana-domain` 是 Workspace/PanelInstance/LinkGroup/GO/Replay/Hotkey/RiskGate 唯一状态 owner，且不依赖 GPUI。
- AD-3: `katana-data` 是 normalized records/kd-feed/DataStatus/provenance 唯一 owner；kd-feed 是 hot data 唯一真源。
- AD-4: `katana-theme` 统一管理 dark/light/tv token，GPUI 默认 theme 不得定义产品外观。
- AD-5: Chart/DOM/Tape/Footprint/Orderflow/Liquidity 是 stateful native views，增量更新保持用户视图。
- AD-6: panel-parity、behavior-parity、default-layout、visual-baseline manifests fail closed。
- AD-7: 全部 14 个 DEFAULT_LAYOUT container、min size、Tab Stack membership/activeId 必须保持。
- AD-8: TV/Web 只允许 parity matrix 明确的隔离 WebView，不能承担主 Shell、Workspace 或 data。
- AD-9: Golden Slice 未通过前不得扩大全量并行迁移。
- 依赖边界：`katana-app → katana-panels → katana-domain`；`katana-app → katana-data → katana-domain`；`katana-theme` 供 app/panels/render；`katana-render` 不知道 PanelRegistry。
- 外部服务：保留现有行情 API、kd-feed 协议和 `vbt-service` 计算边界。

### UX Design Requirements

- UX-DR1: Shell 必须保留 MKT/DESK/LAB、GO、Ticker、Replay/CASE/SOURCE/EVIDENCE、Workspace Tabs、Status Footer 顺序。
- UX-DR2: 12 列五行 14 容器布局、Panel Header、Tab Stack、drag/resize/close/settings 语义保持。
- UX-DR3: dark/light/tv 语义 token 必须按 active theme 解析；方向色不能硬编码。
- UX-DR4: 状态 registry 必须分别表达 LIVE、STALE、REPLAY、FIXTURE、PARTIAL、ERROR、LOCKED、DISCONNECTED、FROZEN、WEBVIEW_LOADING、VBT_UNAVAILABLE、EMPTY。
- UX-DR5: kd-feed 是 Quote/DOM/Tape/Footprint/Liquidity/Flow/OFC 的单一 hot data 与 seq/clock authority。
- UX-DR6: 表格、Chart、DOM、Tape、Footprint、LHM/OFC 使用真实 Native View，禁止 generic shell card。
- UX-DR7: DOM/Tape/Footprint/Chart 的 settings、freeze、crosshair、viewport、RiskGate、provenance 交互必须保留。
- UX-DR8: TV Terminal/Web Embed 的 locale/timezone/theme/URL/loading/error/refresh/security 行为必须独立验收。
- UX-DR9: 键盘焦点、24px hit target、reduced motion、CJK/Roboto Mono、非颜色状态表达必须保留。
- UX-DR10: 每个 42-panel matrix row 必须有 source、command、lane、owner、settings、fixture、test 和 visual evidence。

### FR Coverage Map

- FR-1: Epic 1 — Golden Slice Market Cockpit
- FR-2: Epic 1 — Golden Slice Market Cockpit
- FR-3: Epic 2 — Native Terminal Continuity
- FR-4: Epic 2 — Native Terminal Continuity
- FR-5: Epic 2 — Native Terminal Continuity
- FR-6: Epic 3 — Live Market Monitoring
- FR-7: Epic 3 — Live Market Monitoring
- FR-8: Epic 3 — Live Market Monitoring
- FR-9: Epic 4 — Orderflow Investigation and Replay
- FR-10: Epic 4 — Orderflow Investigation and Replay
- FR-11: Epic 4 — Orderflow Investigation and Replay
- FR-12: Epic 5 — Quant Research and Evidence
- FR-13: Epic 5 — Quant Research and Evidence
- FR-14: Epic 6 — Effect Parity and Compatibility
- FR-15: Epic 6 — Effect Parity and Compatibility
- FR-16: Epic 6 — Effect Parity and Compatibility
- FR-17: Epic 6 — Effect Parity and Compatibility
- FR-18: Epic 7 — Safe Native Release

## Epic List

### Epic 1: Golden Slice Market Cockpit

操作员可以打开一个真实可用的原生 MKT/DESK 市场驾驶舱：Shell、GO、Ticker、Replay ribbon、Workspace Tab、Watchlist、Chart、DOM、Tape、Footprint 同屏工作，证明内核替换后效果没有塌缩为壳子。
**FRs covered:** FR-1, FR-2
**Gate:** 固定 raw/crop/fixture/theme 和 Golden Slice behavior/visual evidence 通过后，才允许扩展并行面板。

### Epic 2: Native Terminal Continuity

用户可以恢复完整 Workspace、14 容器、Tab Stack、PanelSpec、PanelInstance 和 A/B/C/D/独立 Link Group，并继续使用原来的 GO/布局/持久化语义。
**FRs covered:** FR-3, FR-4, FR-5
**Dependency:** Builds on Epic 1's proven Native Shell; independently delivers full workspace continuity.

### Epic 3: Live Market Monitoring

用户可以在一屏内完成完整行情监控：Watchlist、Screener、News、Financials、Fundamentals、Options、Positions、Price Chart、DOM 和 Tape 保留原内容、密度、列、设置和来源状态。
**FRs covered:** FR-6, FR-7, FR-8
**Dependency:** Uses Epic 2 Workspace/Link Group; fixture mode keeps market monitoring independently usable.

### Epic 4: Orderflow Investigation and Replay

订单流研究者可以使用 Footprint、Orderflow Chart、Liquidity、Market Heatmap、Flow Summary 和 Replay 验证市场行为，并保留 viewport、crosshair、freeze 和 provenance。
**FRs covered:** FR-9, FR-10, FR-11
**Dependency:** Uses Epic 2 symbol/workspace state and Epic 3 market context; deterministic fixture keeps the research flow independently executable.

### Epic 5: Quant Research and Evidence

量化研究者可以在 Lab 中完成 Backtest、VBT Stats/Sweep/Monthly/MAE-MFE、Evidence、Analytics、Journal、Intel、Sentiment、Prediction 和安全风险演示。
**FRs covered:** FR-12, FR-13
**Dependency:** `vbt-service` remains external; fixture fallback makes the user workflow complete when service is unavailable.

### Epic 6: Effect Parity and Compatibility

团队可以证明 dark/light/tv、全部 42 PanelSpec、完整默认布局、所有状态/交互和 TV Terminal/Web Embed 可观察效果与原 Web 一致，并通过可审计 evidence。
**FRs covered:** FR-14, FR-15, FR-16, FR-17
**Dependency:** Verifies Epics 1–5; does not replace their concrete panel work with generic parity claims.

### Epic 7: Safe Native Release

团队可以在完整行为、视觉、数据、性能、恢复、资源和 runtime gate 通过后，将 Rust Native Client 设为唯一主入口，并保留上一版本可回滚。
**FRs covered:** FR-18
**Dependency:** Requires Epics 1–6 evidence and never lowers their acceptance criteria.

## Epic 1: Golden Slice Market Cockpit

### Story 1.1: Restore the Native Terminal Shell

As a market operator,
I want the native application to show the original MKT/DESK/LAB Shell layers,
So that the kernel replacement does not change how I enter and understand the terminal.

**Acceptance Criteria:**

**Given** the Native Client starts with the dark fixture workspace  
**When** the main window renders  
**Then** MKT/DESK/LAB, GO, ticker, replay/case/source/evidence ribbon, workspace tab and status footer appear in the original order  
**And** the active theme uses the KATANA dark token matrix, not the GPUI default theme.

**Given** the product crop baseline is available  
**When** the Shell screenshot is captured at the canonical raw/crop geometry  
**Then** the Shell region is recorded with its reference path, comparison command and result.

### Story 1.2: Render the Golden Market Row

As a market operator,
I want Watchlist, Price Chart, DOM and Tape visible in the original 12-column first row,
So that I can monitor a symbol without switching screens.

**Acceptance Criteria:**

**Given** the deterministic AAPL fixture is loaded  
**When** the first row renders  
**Then** Watchlist, Chart, DOM and Tape occupy the manifest x/y/w/h geometry  
**And** each panel is a real Native View with content, header and source status.

**Given** the Watchlist contains the eight baseline symbols  
**When** the operator selects AAPL  
**Then** A-group quote-bound panels receive AAPL and no placeholder or generic status card is mounted.

### Story 1.3: Render Golden DOM and Tape Content

As a market operator,
I want to see real depth and trade rows in the first native slice,
So that the result can be compared with the original terminal effect.

**Acceptance Criteria:**

**Given** the fixture source is active  
**When** DOM renders  
**Then** it shows 14 non-zero ask levels, 14 non-zero bid levels, depth bars, best price, spread and imbalance without column overlap.

**Given** the fixture source is active  
**When** Tape renders  
**Then** it shows 44 rows with timestamp, direction, price, quantity, size tier and fixture provenance.

### Story 1.4: Render Golden Footprint and Safe Actions

As an orderflow researcher,
I want Footprint content and PAPER-safe DOM actions in the first slice,
So that the native kernel proves both analysis depth and safety behavior.

**Acceptance Criteria:**

**Given** the footprint fixture is loaded  
**When** Footprint renders  
**Then** it shows 48 bars, multiple price levels, bid/ask cells, POC and Delta.

**Given** a DOM limit intent is emitted in the default locked state  
**When** RiskGate evaluates it  
**Then** the verdict is REJECTED, a visible reason is shown, and no order/position/data side effect occurs.

### Story 1.5: Pass the Golden Slice Gate

As the migration owner,
I want a fail-closed Golden Slice evidence package,
So that full panel parallelization cannot start on a fake shell.

**Acceptance Criteria:**

**Given** the canonical raw/crop/fixture/theme inputs  
**When** behavior probes and region comparison run  
**Then** A routing, GO bare symbol, replay, freeze, viewport retention, RiskGate and layout restore probes pass.

**Given** any required region, test result or crop is missing  
**When** the gate runs  
**Then** the gate fails and the next panel wave cannot be accepted.

## Epic 2: Native Terminal Continuity

### Story 2.1: Migrate Workspace Persistence

As a returning operator,
I want my workspaces and panel settings restored,
So that changing the runtime does not erase my operating setup.

**Acceptance Criteria:**

**Given** v0, v1, v2 or malformed workspace data exists  
**When** Native Client loads it  
**Then** valid panels/layout/containers/groupQuotes/theme/config are migrated and invalid fields degrade without blocking startup.

**Given** a WorkspaceCollection is saved and reloaded  
**When** the round trip completes  
**Then** activeId, 14 container geometry, memberIds, activeId and panel config remain equal to the saved state.

### Story 2.2: Preserve Dock, Layout and Tab Stack

As an operator,
I want to move, resize, stack and close panels as before,
So that the native Dock does not change my workspace organization.

**Acceptance Criteria:**

**Given** the default 14-container layout  
**When** the operator moves, resizes, stacks or closes a panel  
**Then** the resulting container/tab state is domain-owned and persistable.

**Given** the layout is restored at the canonical viewport  
**When** geometry is compared  
**Then** all five rows match `default-layout-manifest.json`, including min sizes and Tab Stack membership.

### Story 2.3: Enforce the 42-Panel Registry

As a product owner,
I want every registered PanelSpec to have an accountable Native View,
So that no panel silently disappears during cutover.

**Acceptance Criteria:**

**Given** the 42-row parity matrix and domain registry  
**When** the mapping validator runs  
**Then** type sets, aliases, singleton/multi-instance settings and owners match exactly.

**Given** a known type has null native_view_id, test_path, visual_artifact or pending evidence  
**When** cutover validation runs  
**Then** it fails closed.

### Story 2.4: Preserve GO, Link Groups and Hotkeys

As an operator,
I want the same command and symbol routing behavior,
So that my existing keyboard workflow remains valid.

**Acceptance Criteria:**

**Given** GO receives a bare symbol or supported verb command  
**When** the command is parsed  
**Then** it produces the same CommandPlan and routes bare symbols to A only.

**Given** the operator changes B/C/D or an independent panel  
**When** the symbol intent is applied  
**Then** only the intended group or panel changes.

## Epic 3: Live Market Monitoring

### Story 3.1: Implement Complete Table Lane

As a market operator,
I want all data tables and information feeds to preserve their real columns and interactions,
So that the native runtime does not reduce market analysis to a generic table.

**Acceptance Criteria:**

**Given** Watchlist, Screener, Positions, Options, News, Financials, Fundamentals, Shareholding, Dividends, Events and FX are opened  
**When** each panel renders  
**Then** its matrix row source content, columns, settings, provenance and empty/error states appear.

**Given** 5,000 fixture rows are loaded  
**When** the operator scrolls  
**Then** only the visible window is instantiated and selection/sort/filter behavior remains responsive.

### Story 3.2: Implement Complete Price Chart

As a market operator,
I want the Price Chart to keep its quote strip, candle style, indicators and viewport controls,
So that changing the render kernel does not change chart reading.

**Acceptance Criteria:**

**Given** a symbol/timeframe load  
**When** Chart renders  
**Then** quote strip, OHLCV, timeframe controls, candles, volume/VP, axes, grid and crosshair are present.

**Given** a quote tick updates the active candle  
**When** the update arrives  
**Then** the candle/indicator values change without resetting viewport, crosshair or instance config.

### Story 3.3: Implement Complete DOM Interaction

As a market operator,
I want the DOM controls and ladder to behave as before,
So that depth monitoring and safe action feedback remain trustworthy.

**Acceptance Criteria:**

**Given** the DOM is open  
**When** the operator changes volume, centers/double-clicks price, toggles lock or changes columns  
**Then** the corresponding PanelInstance settings and visual state update.

**Given** the operator right-clicks/clicks a trade action in PAPER  
**When** the intent reaches RiskGate  
**Then** it is rejected with the existing visible reason and zero side effects.

### Story 3.4: Implement Complete Smart Tape

As a market operator,
I want Smart Tape aggregation, filtering, speed, large tiers and freeze behavior,
So that high-frequency trades remain readable in the native runtime.

**Acceptance Criteria:**

**Given** 44 or more fixture trades arrive  
**When** Tape renders  
**Then** it displays the same time/price/quantity/direction/large-tier structure and source badge.

**Given** Freeze is active  
**When** new trades arrive and then Freeze is released  
**Then** pending count and backlog/drop behavior match the source contract and viewport remains stable.

## Epic 4: Orderflow Investigation and Replay

### Story 4.1: Implement Footprint Modes and State

As an orderflow researcher,
I want Footprint modes, POC, Delta, imbalance and partial states,
So that the native panel carries the same evidence semantics.

**Acceptance Criteria:**

**Given** a 48-bar fixture  
**When** the operator changes bid/ask, delta or volume mode  
**Then** cells, POC, Delta, legend and settings update per PanelInstance.

**Given** fewer than the minimum bars or a partial frame  
**When** Footprint renders  
**Then** it shows PARTIAL DATA and never fabricates missing cells.

### Story 4.2: Implement OFC and Liquidity History

As an orderflow researcher,
I want OFC and Liquidity Heatmap to preserve history, zoom, walls and crosshair,
So that I can inspect the same orderflow evidence as before.

**Acceptance Criteria:**

**Given** kd-feed footprint/liquidity/tape/quote lanes update  
**When** OFC/Liquidity renders  
**Then** layer order, bubbles, VWAP, last price, density alpha, decay, walls and crosshair are visible.

**Given** incremental frames arrive  
**When** the frame is applied  
**Then** viewport/crosshair/config remain unchanged unless the user explicitly resets them.

### Story 4.3: Implement Market Heatmap and Flow Summary

As an orderflow researcher,
I want Market Heatmap and Flow Summary to show real aggregate content,
So that all five orderflow surfaces remain useful and auditable.

**Acceptance Criteria:**

**Given** breadth/summary fixture records  
**When** Market Heatmap and Flow Summary render  
**Then** tiles, spread, imbalance, Delta, CVD, POC, VWAP and provenance are visible.

**Given** data is stale, partial or empty  
**When** the panel state changes  
**Then** the panel displays the correct state-specific overlay and never labels it LIVE.

### Story 4.4: Implement Shared Replay Clock

As a researcher,
I want every hot panel to advance on the same replay clock,
So that cross-panel evidence stays aligned.

**Acceptance Criteria:**

**Given** Replay is entered  
**When** the operator plays, pauses, steps, seeks and exits  
**Then** all kd-feed lanes share monotonic seq/clock behavior and exit restores the prior source mode.

**Given** Replay is paused  
**When** a trading hotkey is pressed  
**Then** no trade side effect occurs.

## Epic 5: Quant Research and Evidence

### Story 5.1: Implement Backtest Result Views

As a quantitative researcher,
I want real backtest result cards, curves and trades,
So that Lab remains useful without browser components.

**Acceptance Criteria:**

**Given** a successful VBT response  
**When** Backtest/VBT Stats renders  
**Then** stats, equity, drawdown, trades, monthly and source data are visible.

**Given** VBT is unavailable  
**When** the panel loads  
**Then** a populated fixture fallback or explicit empty state is shown with provenance and reason.

### Story 5.2: Implement Sweep and Analytics Views

As a quantitative researcher,
I want sweep cells, MAE/MFE, monthly returns and analytics,
So that strategy comparison remains complete.

**Acceptance Criteria:**

**Given** sweep/MAE/MFE/monthly fixture records  
**When** Lab renders  
**Then** matrices, scatter/trade views, heatmaps and metrics are visible and selectable.

**Given** a service timeout or invalid combination  
**When** the request resolves  
**Then** the correct error/fallback state is shown without blocking the rest of Lab.

### Story 5.3: Implement Evidence and Research Panels

As a researcher,
I want Evidence, Analytics, Journal, Intel, Sentiment, Prediction and Viz content,
So that all registered analysis surfaces retain their user value.

**Acceptance Criteria:**

**Given** each panel's fixture  
**When** it is opened by its command  
**Then** its matrix-specific content, settings, empty/error states and provenance render in a real Native View.

**Given** a PanelInstance is duplicated  
**When** its settings change  
**Then** the sibling instance remains unaffected.

### Story 5.4: Implement Safe Risk Research

As a demo user,
I want trade and stress panels to show full content while preserving PAPER safety,
So that research can model decisions without creating side effects.

**Acceptance Criteria:**

**Given** Trade Ticket, Positions, Stress Test or a trading hotkey is used  
**When** an intent is submitted in default lock or Replay  
**Then** RiskGate rejects it visibly and no order/position/data side effect occurs.

## Epic 6: Effect Parity and Compatibility

### Story 6.1: Complete Theme and State Matrix

As a user,
I want light, dark and TV themes to preserve their original meanings,
So that changing theme does not change market interpretation.

**Acceptance Criteria:**

**Given** any of the three themes  
**When** Shell and panels render  
**Then** active-theme colors, typography, density, borders, link-group dots and state tokens match the theme matrix.

**Given** theme changes or restarts  
**When** the Native Client paints the first main content  
**Then** the saved theme is applied without a flash of the wrong theme.

### Story 6.2: Complete the 42-Panel Evidence Matrix

As a migration owner,
I want every registered panel to have auditable source/content/behavior/evidence,
So that no panel is silently replaced by a generic card.

**Acceptance Criteria:**

**Given** the 42-row matrix  
**When** the validator runs  
**Then** every row has owner/task/native view/fixture/settings/test/visual evidence and `evidence_status=passed`.

**Given** any row lacks evidence or maps to Pending  
**When** cutover validation runs  
**Then** it fails closed.

### Story 6.3: Preserve Browser-Bound Panel Effects

As a user,
I want TV Terminal and Web Embed to retain their visible behavior,
So that the runtime swap does not silently remove existing tools.

**Acceptance Criteria:**

**Given** TV Terminal is opened  
**When** the isolated WebView/Native equivalent loads  
**Then** Chinese locale, Asia/Shanghai timezone, theme, symbol/timeframe controls, provenance and error/retry behavior are preserved.

**Given** Web Embed is opened  
**When** URL navigation, back/refresh, loading/error and external-resource flows occur  
**Then** the explicit security/resource policy is enforced and Native Shell/Workspace/data remain isolated.

### Story 6.4: Run Full Behavior and Visual Regression

As a product owner,
I want every FR and UX-DR linked to evidence,
So that parity is proven rather than asserted.

**Acceptance Criteria:**

**Given** raw/crop references for dark/light/tv and the 14-container layout manifest  
**When** region comparison and behavior matrix run  
**Then** all required region and child-probe results pass the frozen thresholds.

**Given** any screenshot is mis-targeted, missing or dimension-mismatched  
**When** the gate runs  
**Then** it fails and the release cannot proceed.

## Epic 7: Safe Native Release

### Story 7.1: Prove Performance and Recovery Budgets

As a release owner,
I want measurable performance and recovery evidence,
So that native does not merely compile but remains usable under terminal load.

**Acceptance Criteria:**

**Given** a 5,000-row table workload and standard hot-panel fixture  
**When** scroll and incremental updates are sampled  
**Then** visible-window behavior and P95 ≤16.7ms evidence are recorded.

**Given** malformed persistence or a service timeout  
**When** the application starts  
**Then** a usable Workspace appears within 3 seconds with a diagnostic recovery record.

### Story 7.2: Build Clean Windows Release

As a maintainer,
I want a clean-resource Windows release artifact,
So that fonts, icons, theme and startup behavior are reproducible.

**Acceptance Criteria:**

**Given** a clean resource directory  
**When** the release artifact starts  
**Then** all required fonts/icons/themes load and the application opens without Node/pnpm/Next.

### Story 7.3: Execute Final Runtime Cutover

As a product owner,
I want Rust Native Client to be the only main entry,
So that the kernel replacement is complete and unambiguous.

**Acceptance Criteria:**

**Given** Epics 1–6 and all NFR evidence are passed  
**When** the default product command is executed  
**Then** it launches Rust Native Client, not `next dev` or a Web terminal.

**Given** a rollback is required  
**When** the previous release is selected  
**Then** rollback uses the prior artifact/Git version without maintaining two main runtimes.
