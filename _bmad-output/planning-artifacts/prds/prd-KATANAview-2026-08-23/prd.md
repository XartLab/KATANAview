---
title: KATANAview Rust GPUI Kernel Replacement
status: final
created: 2026-08-23
updated: 2026-08-23
implementation_gate: pending
---

# PRD: KATANAview Rust GPUI Kernel Replacement

## 0. Document Purpose

本 PRD 为 KATANAview 的产品、UX、架构、开发和验收工作提供统一约束。目标不是重新设计一个金融终端，而是在保留现有 KATANAview 可观察效果的前提下替换主客户端运行内核：从 Next.js/React/DOM/TypeScript 迁移到 Rust + GPUI。本文以当前 Web 终端、`CONTEXT.md`、原始视觉基线和 OpenSpec 变更为事实输入；技术实现细节见同目录 `addendum.md` 与 `openspec/changes/migrate-next-to-gpui-rust-kernel/`。

## 1. Vision

KATANAview 是面向高密度市场监控、订单流分析、回放研究和安全演示交易的金融终端。用户在一屏内组织行情图表、Footprint、市场深度、Tape、筛选、资讯、风险和量化结果，并通过工作区、Tab 容器、品种联动组和 GO Bar 快速切换上下文。

本变更只改变底层运行方式，不改变产品体验。原有 MKT/DESK/LAB Shell、12 列密铺布局、面板标题、行情密度、颜色语义、数据来源徽章、Replay、PAPER、RiskGate 和默认交互必须在原生客户端中继续成立。GPUI 提供窗口、布局、虚拟化和自定义绘制基础设施；KATANAview 继续拥有自己的视觉和业务表现层。

产品的第一原则：**内核可以换，用户看到和操作到的效果不能换。**

## 2. Target User

### 2.1 Jobs To Be Done

- 市场操作员需要在一个高密度工作区同时观察报价、K 线、DOM、Tape 和订单流，而不被页面切换打断。
- 订单流研究者需要通过 Footprint、Liquidity Heatmap、Flow Summary 和回放识别买卖主动性、POC、Delta、VWAP 和大单。
- 量化研究者需要在 Lab 中查看回测、参数扫描、权益曲线、回撤、MAE/MFE、月度收益和证据状态。
- 产品使用者需要通过 Workspace、Tab Stack、A/B/C/D Link Group 和 GO Bar 快速重排工作区和品种上下文。
- 演示或研究环境中的交易用户需要看到真实的交易面板反馈，但默认不能产生真实或模拟交易副作用。

### 2.2 Non-Users (v1)

- 不面向需要真实下单执行的生产交易柜台；PAPER/RiskGate 是硬边界。
- 不面向普通低密度 CRM、后台管理或营销页面场景。
- 不面向要求保留浏览器 DOM、React 组件或 Next.js 作为主运行时的部署形态。

### 2.3 Key User Journeys

- **UJ-1. 操作员打开 Live Market 并快速定位标的。**
  - **Persona + context:** 市场操作员进入桌面终端，需要立即恢复上次工作区。
  - **Entry state:** 原生应用启动，默认恢复 Workspace、Theme、PanelInstance、Tab Stack 和 Link Group。
  - **Path:** 查看 MKT/DESK/LAB Shell → 在 GO Bar 输入 bare symbol 或在 Watchlist 选择 → A 组品种广播到 Chart/DOM/Tape/Footprint → 拖动或调整面板布局。
  - **Climax:** 所有关键面板同时显示同一品种的新行情，用户无需离开当前屏幕。
  - **Resolution:** Workspace 持续保存；下次启动恢复相同布局和品种上下文。

- **UJ-2. 研究者通过订单流确认市场行为。**
  - **Persona + context:** 订单流研究者正在观察 AAPL 的快速波动。
  - **Entry state:** Chart、DOM、Tape、Footprint、Liquidity 已在默认密铺布局中。
  - **Path:** 调整 Chart timeframe → 查看 14 档 DOM 和 Tape → 切换 Footprint mode → 滚轮或拖拽查看订单流 → 保持 viewport/crosshair 不因增量数据重置。
  - **Climax:** Footprint 的 Delta/POC、DOM 深度和 Tape 主动方向形成可交叉验证的证据。
  - **Resolution:** 数据状态明确显示 LIVE、STALE、REPLAY 或 FIXTURE。

- **UJ-3. 用户在 PAPER 锁下尝试交易并得到安全反馈。**
  - **Persona + context:** 演示用户点击 DOM 限价操作或触发交易快捷键。
  - **Entry state:** PAPER/RiskGate 默认锁定，Fixture badge 可见。
  - **Path:** 点击买卖/撤单 → 意图经过统一 RiskGate → 系统拒绝并显示原因 → 面板、持仓、订单和数据流保持不变。
  - **Climax:** 用户明确知道系统响应了操作，但没有任何交易副作用。
  - **Resolution:** 用户仍可继续观察、回放和研究。

- **UJ-4. 研究者回放历史订单流。**
  - **Persona + context:** 研究者需要逐帧查看历史事件。
  - **Entry state:** 终端处于 FIXTURE PLAYBACK 或用户主动进入 REPLAY。
  - **Path:** 点击 Replay → 默认暂停 → Step 或 Play/Pause → 查看 seq/clock/quality → Tape freeze 或逐帧更新 → 退出 Replay。
  - **Climax:** 所有订阅面板按同一 kd-feed 时钟推进，且视图状态保持。
  - **Resolution:** 退出后恢复原来的 Fixture/Live 状态，不残留 REPLAY 标记。

- **UJ-5. 量化研究者查看一次回测结果。**
  - **Persona + context:** 量化研究者在 Lab 中查看策略结果。
  - **Entry state:** `bt <strategy> <symbol>` 命令或 Lab 工作区。
  - **Path:** 选择策略 → 查看统计与交易记录 → 查看权益/回撤/月度收益/MAE-MFE → 服务不可用时显示标记为 FIXTURE 的结果或明确空态。
  - **Climax:** 研究者可以区分真实 VBT 服务结果、市场数据来源和 fixture fallback。
  - **Resolution:** 结果、策略和工作区配置可恢复。

## 3. Glossary

- **KATANAview** — 本产品；高密度市场终端和量化研究工作站。
- **Native Client** — Rust + GPUI 主客户端；最终主运行时。
- **Shell** — MKT/DESK/LAB、GO Bar、Ticker、Replay/CASE/SOURCE/EVIDENCE ribbon、Workspace Tab 和 Status Footer 的组合。
- **Desk** — 高密度订单流执行面；承载行情、DOM、Tape、Footprint、Liquidity 等面板。
- **Lab** — 节点化研究面；承载回测、扫描、证据和分析面板。
- **PanelSpec** — 面板类型的自描述契约，包含 type、meta、commands、quoteBound、multiInstance 和 settings。
- **PanelInstance** — Workspace 中一个具体面板实例；拥有 id、type、container、group 和 config。
- **Workspace** — panels、containers、layout、universe、case 和 groupQuotes 的持久化单元。
- **Container** — 一个可移动工作区容器；可包含一个或多个 Tab Stack。
- **Link Group** — A/B/C/D 或独立品种联动组；同组 quote-bound 面板共享品种。
- **GO Bar** — 顶部命令入口；bare symbol 只驱动 A 组，动词命令生成 CommandPlan。
- **kd-feed** — 统一的 dom/tape/footprint/liquidity/quote 数据流和主时钟。
- **DataStatus** — LIVE、STALE、REPLAY、FIXTURE、PARTIAL、ERROR 等数据来源/新鲜度状态。
- **PAPER** — 演示交易边界；默认锁定，不产生真实或模拟交易副作用。
- **RiskGate** — 统一交易意图判断边界；所有买卖、撤单和风险动作必须经过它。
- **Golden Slice** — 固定窗口、主题、fixture 和代表性面板的第一条完整垂直迁移链路。
- **Effect Parity** — 用户可观察的视觉、布局、内容、状态、交互和数据来源效果保持一致。

## 4. Features

### 4.1 Native Kernel Replacement

**Description:** Native Client 替换 Web runtime，但不改变 Shell、Workspace、PanelSpec、数据来源和面板效果。实现必须以现有 Web 终端和 Golden Slice 为基线。实现 UJ-1、UJ-2、UJ-3、UJ-4、UJ-5。

**Functional Requirements:**

#### FR-1: Native primary runtime

用户可以直接启动 Native Client 进入 KATANAview 主终端，不需要启动 Next.js、浏览器或 JavaScript runtime。

**Consequences (testable):**
- Native Client 启动后显示 Shell 和默认 Workspace。
- Cargo 构建链可以在没有 Node/pnpm/Next 的环境中构建主客户端。
- 旧 Web 文件只能作为迁移基线或归档，不能成为主启动路径。

#### FR-2: Preserve existing product composition

Native Client 必须保留 Shell 顺序、Workspace Tab、Container/Tab Stack、12 列布局、Panel Header、Status Footer 和完整默认面板组合。

**Consequences (testable):**
- 默认 Workspace 的 14 个 PanelInstance 与 `migration/baseline/panel-parity-matrix.json` 的 `default_member=true` 集合对应。
- 14 个 DEFAULT_LAYOUT container 的完整 x/y/w/h、rowHeight、margin、containerPadding、最小尺寸和 Tab Stack membership 与 `migration/baseline/default-layout-manifest.json` 和 `components/terminal/dashboard.tsx` 基线一致；不能只验证第一行。
- 布局证据必须覆盖 row1 至 row5 的全部容器，保存/恢复后几何和 Tab 关系不变。
- 增量数据不会将面板、Tab、布局或用户 viewport 重置。

### 4.2 Workspace and Panel Interaction

**Description:** Workspace 继续是用户组织终端的核心单元。实现 UJ-1、UJ-2。

#### FR-3: Workspace persistence and migration

用户可以创建、切换、重命名、关闭和恢复 Workspace；旧版 v0/v1/v2 存档可以迁移或明确降级。

**Consequences (testable):**
- panels、containers、layout、activeId、groupQuotes、theme 和 panel config 可恢复。
- 非法 group、缺失字段和未知归档面板不会阻止进入可用默认 Workspace。
- Tab Stack 关系不会在保存/恢复后丢失。

#### FR-4: PanelSpec and PanelInstance behavior

系统必须按 PanelSpec 管理面板类型，并按 PanelInstance 管理实例身份；singleton 与 multi-instance 语义必须保持。

**Consequences (testable):**
- 允许多实例的类型可保存独立品种、布局和设置。
- singleton 类型再次打开时聚焦已有实例。
- 每个已知 PanelSpec 在最终切换前有唯一真实 Native View 映射。
- `pending`、`lane ready`、`primitive count`、统一 Shell 卡片不算实现。

#### FR-5: Link Group routing

系统必须保持 A/B/C/D/独立五种品种联动语义；GO bare symbol 和 Watchlist 选择只驱动 A 组。

**Consequences (testable):**
- B 组品种变化只广播到 B 组。
- 独立面板只改变自身 symbol。
- A 组变化更新所有 A 组 quote-bound 面板。

### 4.3 Market and Orderflow Surfaces

**Description:** Native Client 复刻现有高密度市场面板，而不是将其简化为通用表格或状态卡。实现 UJ-1、UJ-2。

#### FR-6: Watchlist and market tables

系统提供 Watchlist、Screener、Positions、Option Chain、News、Financials、Fundamentals 和 Shareholding 的真实 Native View。

**Consequences (testable):**
- Watchlist 至少显示原始默认 fixture 中的 AAPL、NVDA、MSFT、TSLA、AMZN、META、GOOGL、JPM，并显示 symbol/name/price/change 等原始列。
- 表格支持排序、筛选、列宽、列移动、选中、键盘导航和来源状态。
- 大数据量表格使用可见区域渲染，不一次性阻塞全部行。

#### FR-7: Price Chart

系统提供带 quote strip、OHLCV、timeframe、candle、volume、指标、VP、轴、网格、crosshair 和主题变化的真实 Price Chart。

**Consequences (testable):**
- symbol/timeframe 完整加载可以有意调整 viewport；单次 quote 更新不能重置 viewport/crosshair/indicator 配置。
- 主题切换更新图表颜色而不丢失数据和视图。
- Chart 的 visual baseline 关键区域与原 Web 对照通过后才算完成。

#### FR-8: DOM and Tape

系统提供 14 档双侧 DOM 和 44 行 Smart Tape，保留深度条、最佳价、spread、imbalance、方向、速度、大单、freeze、pending、source badge 和危险操作状态。

**Consequences (testable):**
- DOM 每侧显示 14 个非零确定性 fixture level，且列不重叠。
- Tape 显示 44 行，冻结时保留累计 pending，解除冻结按既有规则处理。
- DOM 操作只提交 RiskGate 意图，不产生交易副作用。

#### FR-9: Footprint, Orderflow and Liquidity

系统提供 Footprint、Orderflow Chart、Liquidity Heatmap、Market Heatmap 和 Flow Summary 的真实 Native View，保留 POC、Delta、VWAP、买卖单元格、气泡、历史密度、墙、图例和 crosshair。

**Consequences (testable):**
- Footprint fixture 显示 48 bars、价格层级、买卖值、POC 和 Delta。
- OFC 增量更新不重置 viewport、zoom、crosshair 和 panel config。
- Liquidity 使用确定性历史列和 decay/p99 语义，不能只显示当前快照或单行描述。

### 4.4 Data, Replay and Provenance

**Description:** 所有面板使用统一 kd-feed 和 DataStatus，保持用户对数据可信度的判断。实现 UJ-2、UJ-4、UJ-5。

#### FR-10: Unified data status

系统必须区分 LIVE、STALE、REPLAY、FIXTURE、PARTIAL 和 ERROR，并在面板或统一状态区可见。

**Consequences (testable):**
- Fixture、合成数据和 replay 数据不得标记为 LIVE。
- 上游错误保留上一有效快照或显示空态/错误态，不伪造更新。
- TDX/Sina/Binance/VBT 来源信息不被 Native Client 丢失。

#### FR-11: Replay controls

用户可以进入、暂停、播放、逐步推进、seek 和退出 Replay。

**Consequences (testable):**
- 进入 Replay 默认暂停。
- Step 推进统一 kd-feed seq/clock。
- 交易快捷键在 Replay 中没有交易副作用。
- 退出 Replay 恢复进入前的 fixture/live 状态。

#### FR-12: Backtest and Lab

用户可以通过 GO 命令或 Lab 面板查看回测统计、交易、权益、回撤、月度收益、MAE/MFE、扫描和 Evidence。

**Consequences (testable):**
- VBT 服务不可用时显示明确的 unavailable/fallback 状态。
- Fixture fallback 必须带来源标识。
- Backtest、Sweep、Evidence、Analytics 和风险面板必须有真实内容布局，不得只显示服务错误文本。

### 4.5 Safety Boundary

**Description:** PAPER/RiskGate 是不可绕过的产品边界。实现 UJ-3。

#### FR-13: Default locked trading

默认交易锁定；所有 DOM 点击、交易按钮、交易快捷键、撤单和风险意图都经过统一 RiskGate。

**Consequences (testable):**
- 默认锁定时交易意图返回 REJECTED/等价原因。
- 持仓、订单、数据流和外部服务没有副作用。
- 锁定状态在控件、Panel Header 或 Status Footer 中持续可见。

### 4.6 Visual and Interaction Parity

**Description:** KATANAview 自有主题、密度、字体、状态和交互反馈构成产品识别度。实现所有用户旅程。

#### FR-14: Preserve themes and tokens

系统支持 dark、light 和 tv 三种主题，保持颜色语义、Roboto Mono、Material Symbols、间距、密度、边框、状态和 motion 语义。

**Consequences (testable):**
- dark 默认使用原 KATANA palette：background `#0a0804`、primary `#ffb443`、up `#4ee38a`、down `#ff5449`。
- theme 预加载避免首次显示错误主题。
- 禁止面板自行硬编码另一套红绿含义。

#### FR-15: Visual baseline gate

Native Client 必须在固定原始窗口和产品 crop、固定 fixture、固定主题下与原始 Web baseline 对照。原始窗口固定为 1280x900；产品 crop 固定为 `migration/baseline/default-web-product-crop.png`（1232x742，x=48/y=96），浏览器 chrome、Dock、任务栏和前台其他窗口排除规则写入 `migration/baseline/visual-baseline-manifest.json`。基线目录、截图命令、区域 manifest 和 tolerance 必须版本化。缺少基线、截图失败或比较失败都算 gate failure。

**Consequences (testable):**
- Shell、panel boundary/header、Watchlist rows、Chart、DOM、Tape、Footprint、Status Footer 都有对应 reference crop 和 native crop。
- 几何关键点允许误差不超过 2px；主题 token 颜色必须精确匹配；关键区域变化像素比例不得超过 2%，整体页面变化像素比例不得超过 5%。
- 视觉证据必须记录窗口尺寸、主题、fixture、截图路径、比较命令和结果。
- Golden Slice 通过前不得启动全量面板并行迁移。

#### FR-16: Complete panel parity matrix

系统必须以 `migration/baseline/panel-parity-matrix.json` 作为冻结的 42 类型面板清单。每一行必须有真实 Native View、原始 source、可见内容、核心交互、数据来源/错误态、局部行为证据和视觉证据；registry 变更必须更新矩阵并触发审查。

**Consequences (testable):**
- `registered_specs()`、矩阵和 Native mapping 的 42 个 type 集合完全一致。
- 每个已知 type 必须映射到具体 PanelView；不得以 Pending、通用表格、通用卡片、primitive count 或统一 ShellPanel 通过。
- TV Terminal 和 Web Embed 必须按 FR-17 采用原生等价实现或隔离 WebView 兼容边界，不能静默删除。

#### FR-17: Browser-bound compatibility boundary

对现有 `TV_TERMINAL_SPEC` 和 `WEB_EMBED_SPEC`，Native Client 必须保留用户可观察的内容、URL/图表控制、加载/错误/刷新行为。允许使用隔离的受控 WebView 作为兼容边界，但 Next/React/DOM 不能成为主 Shell、主面板状态或主数据运行时；WebView 面板必须在矩阵中独立标记、测试和打包。

**Consequences (testable):**
- TV Terminal 的主题、中文 locale、Asia/Shanghai 时区、图表交互和数据来源状态有独立验收。
- Web Embed 的 URL、加载、错误、刷新和安全边界有独立验收。
- 主客户端运行时扫描不包含 Next/React/DOM；受控 WebView 例外只能出现在对应 browser-bound panel。

#### FR-18: Safe product cutover

只有行为、视觉、数据、构建、资源、完整 42 面板矩阵和运行时依赖门禁全部通过后，Rust Native Client 才成为唯一主入口。

**Consequences (testable):**
- Cargo release artifact 可启动并包含字体、图标、主题和必要资源。
- 旧 Web 代码可作为归档/基线保留，但不能出现在默认产品启动路径。
- 回滚通过上一版本发行物或 Git 版本，不维护双主运行时。

## 5. Non-Goals (Explicit)

- 不重新设计 KATANAview 的信息架构、面板语义、命令语法或视觉方向。
- 不把产品简化成几个 GPUI Dock、Table 或状态卡。
- 不使用 placeholder、pending、lane-ready、primitive count 或统一壳卡片假装完成面板。
- 不在本变更中重写 vectorbt.pro 计算引擎。
- 不引入真实交易执行能力。
- 不保留长期 Next/React 与 Rust 双主运行时。
- 不允许 panel 自己创建随机行情源或绕过 kd-feed。

## 6. MVP Scope

### 6.1 In Scope

- Rust + GPUI Native Client 主运行时。
- KATANAview 原始 Shell、Workspace、Dock、Tab、PanelSpec 和 Link Group 语义。
- Golden Slice：Shell + Watchlist + Chart + DOM + Tape + Footprint。
- 所有默认市场、订单流、量化和风险面板的真实 Native View。
- 行情、kd-feed、Replay、VBT API 和 provenance/status 契约。
- PAPER/RiskGate 默认锁定和无副作用验证。
- dark/light/tv 主题、固定视觉基线和原始交互状态。
- Windows 原生构建、资源打包和运行时依赖扫描。

### 6.2 Out of Scope for MVP

- 真实生产交易执行；保持 PAPER 边界。
- vectorbt.pro 计算内核重写。
- 新增原产品没有的面板或信息架构。
- 为 GPUI Component 做独立通用组件库。
- 删除作为迁移基线的旧 Web 源码，直到所有 cutover 证据完成。

### 6.3 Release Boundaries

- **Golden Slice Gate:** 仅用于证明“内核替换后首屏效果仍然成立”，范围是 Shell、Watchlist、Chart、DOM、Tape、Footprint；通过后才允许并行实现剩余面板。
- **Full Parity Release:** 42 个 registry type、14 个默认容器、所有 FR/child probes、三主题、browser-bound 面板和 NFR evidence 全部通过后，才允许宣布 Native Client 替代 Web 主入口。
- Golden Slice 通过不等于 Full Parity Release 完成；两者必须分别有 artifact、测试和视觉证据。

## 7. Cross-Cutting NFRs

- **NFR-1 Visual:** 默认 Workspace 与原始 Web baseline 的关键区域必须通过 `migration/baseline/visual-baseline-manifest.json` 定义的 1280x900 raw window + 1232x742 product crop、固定 fixture/theme 对照；关键层级、颜色、密度和边界漂移阻断发布。
- **NFR-2 Interaction:** 高频数据更新不得重置 viewport、zoom、crosshair、freeze、PanelInstance config 或 Tab Stack；每个行为必须有确定性 fixture probe。
- **NFR-3 Performance:** Table/List 只渲染可见区域；订单流绘制只处理可见 bars/levels；在 5,000 行 fixture 表格和标准黄金切片 fixture 下，滚动/增量更新 P95 单帧时间目标 ≤16.7ms，并输出可复核的 render/debug artifact。
- **NFR-4 Safety:** 交易默认锁定；任何被拒绝的交易意图不得改变外部系统、持仓、订单或数据流；DOM、Ticket、Positions、Stress、快捷键入口都必须覆盖。
- **NFR-5 Provenance:** LIVE/STALE/REPLAY/FIXTURE/PARTIAL/ERROR 状态必须可见且真实，且状态转换有 fixture probe。
- **NFR-6 Reliability:** 单个坏存档、坏数据记录或服务超时不得阻止进入可用 Workspace；恢复路径必须在 3 秒内显示默认/迁移后的可用 Shell，失败原因必须可诊断。
- **NFR-7 Build:** Windows release 构建、资源加载、领域测试、数据契约测试、渲染测试、42 行 parity matrix 和关键视觉门禁全部可重复执行；缺任一 evidence 文件即失败。

## 8. Constraints and Guardrails

- `gpui-component` 只作为行为、布局和基础控件来源；KATANAview 自己拥有视觉 token、面板组合和绘制表现。
- 所有面板必须从现有 Web 组件和原始 baseline 提取效果，不能根据抽象名词重新发明 UI。
- 面板 agent 必须交付完整垂直切片：数据、状态、真实 Native View、交互、测试和视觉证据。
- Golden Slice 未通过前，不启动或验收全量面板并行迁移。
- 旧 Web 源码是行为/视觉 oracle，不得在未完成对照前删除。

## 9. Success Metrics

**Primary**
- **SM-1:** 42 个已知 PanelSpec 在 `migration/baseline/panel-parity-matrix.json` 中有唯一行，并且 Native mapping 100% 有真实可渲染/可交互实现；验证 FR-4、FR-16。
- **SM-2:** Golden Slice 的 Shell、Watchlist、Chart、DOM、Tape、Footprint 关键区域全部通过 manifest 定义的 raw window/crop 对照：关键区域变化像素 ≤2%，整体变化像素 ≤5%，几何关键点误差 ≤2px；验证 FR-15。
- **SM-3:** `migration/baseline/behavior-parity-matrix.json` 的 FR-1..FR-18 行全部 `evidence_status=passed`；不再用“UJ-1 至 UJ-5 通过”替代具体 FR 证据。
- **SM-4:** 默认锁定交易意图 100% 经过 RiskGate，DOM、Ticket、Positions、Stress、Hotkey 等入口拒绝路径零交易副作用；验证 FR-13。
- **SM-5:** Native Client 默认启动路径不加载 Next/React/DOM/旧 JavaScript chart/orderflow runtime；TV Terminal/Web Embed 仅允许矩阵标记的受控 browser-bound WebView；验证 FR-1、FR-17、FR-18。
- **SM-6:** 所有 42 行 panel parity matrix 都有 owner、task、native_view_id、fixture、test_path、visual_artifact 和 `evidence_status=passed`；任何缺行或 null 阻止 cutover；验证 FR-16。
- **SM-7:** dark、light、tv 三主题均通过 token/视觉回归，且 NFR-1..NFR-7 的证据齐全；验证 FR-14、NFR-1..NFR-7。

**Secondary**

- **SM-8:** 旧 Workspace 迁移 fixture 覆盖 v0/v1/v2、非法 group、未知 panel type 和坏 JSON；验证 FR-3。
- **SM-9:** Fixture/Replay/Live/STALE/PARTIAL/ERROR 状态探针与面板显示一致；验证 FR-10、FR-11。
- **SM-10:** 增量 Chart/Orderflow 更新保持 viewport、crosshair 和 config；验证 FR-7、FR-9。
- **SM-11:** 在固定 fixture 下，滚动 5,000 行表格只创建可见窗口行；高频 render/update 的 P95 单帧时间不超过 16.7ms；验证 NFR-2、NFR-3。

**Counter-metrics (do not optimize)**

- **SM-C1:** 不以减少面板数量、降低信息密度或删除原交互来提升“完成率”。
- **SM-C2:** 不以通过编译/测试但视觉效果变化作为成功。
- **SM-C3:** 不以引入第二套产品主题、随机 fixture 或隐藏 provenance badge 换取开发速度。

## 10. Decision Register and Open Questions

### 10.1 Decided

1. **Canonical visual crop:** raw window 1280x900 plus product crop `migration/baseline/default-web-product-crop.png` at 1232x742 (x=48/y=96), with coordinates and thresholds frozen in `migration/baseline/visual-baseline-manifest.json`. Owner: integration owner. Missing crop/reference is a hard failure.
2. **First distribution target:** Windows. Cross-platform structure remains required, but macOS/Linux packaging is not a cutover blocker for the first release.
3. **Browser-bound panels:** `TV_TERMINAL_SPEC` and `WEB_EMBED_SPEC` retain observable behavior through isolated, explicitly marked WebView compatibility panels; they cannot load Next/React as the main runtime.
4. **Panel inventory:** `migration/baseline/panel-parity-matrix.json` is the frozen 42-type manifest. Registry drift requires updating the manifest and review before implementation.

### 10.2 Open Questions

1. Which exact WebView implementation and sandbox policy will be used for TV Terminal/Web Embed? This is an architecture task, not permission to drop either panel.
2. Which native packaging/auto-update mechanism will be selected after the Windows release smoke test?

## 11. Assumptions Index

- `[ASSUMPTION]` Native Client 首期以 Windows 为优先发行平台。
- `[ASSUMPTION]` 原始 Web baseline 的产品 crop 已按 manifest 固定；后续截图必须复用同一 raw/crop 坐标或提供等价 DOM viewport 证据。
- `[ASSUMPTION]` TradingView vendor-specific 内部 API 不属于用户可观察契约；验收以 KATANAview 当前可见 Chart/VP/indicator 效果为准。
