# UX Decision Ledger（用户裁定台账）

用户是 domain oracle,不是全职 QA。**裁过的事不再问**——本文件是唯一权威记录。新会话/新
agent 动手前先查这里,已锁决策不得重新询问用户"要不要改成 X",除非用户主动提起。

## 使用规则

- 每条决策格式:**Decision** / **Reason** / **Locked by**(日期)/ **Impacted files** / **Do not
  change unless**(解锁条件)。
- 决策只能"新增"或"追加变更记录",不做静默覆盖——若某条决策被后续会话推翻,原条目保留、
  标注 `[SUPERSEDED by <新条目锚点>]`,新条目单独成条。
- 回路(见 issue #10 §9,写入行为规则顶层):
  1. 专业默认值(参照 `docs/ux/atas-capture/*.md` + `lib/interactionTokens.ts`)先落地
  2. 截图/录屏证据(soak-qa 或 tests/visual 断言）
  3. 用户四选一反馈:**能用 / 太吵 / 不像 ATAS / 密度不够** + 一句"最烦的是__"
  4. 更新对应 token/schema + 在本文件新增一条锁定记录

---

## 决策条目

### D-001：Fixture 播放不得伪装为 Live

- **Decision**：任何面板在 `FIXTURE PLAYBACK` 模式下，StatusBar/徽章必须明示当前数据源为
  fixture 回放，不存在任何交互路径可以隐藏或关闭该徽章。
- **Reason**：Evidence-first 产品红线——用户是真实资金决策者，任何"看起来像实盘"的界面都构成
  误导风险。P0/P1 阶段无真实数据源，必须显式区分。
- **Locked by**：2026-07-03（e316f09 起 docs/atas-reference 骨架 + kd-feed 首版）
- **Impacted files**：`lib/kd-feed.ts`（`FeedStatus.mode`）、`components/terminal/source-status-bar.tsx`、
  全部订单流面板的 header badge
- **Do not change unless**：产品明确进入 S1（真实数据源接入）阶段，且用户书面确认徽章切换规则

### D-002：交易默认锁定（P0/P1 无真实交易）

- **Decision**：`tradingLockedByDefault: true`——所有交易类控件（Flatten/Reverse/Cancel
  All/下单点击）默认锁定，点击一律触发"演示模式：交易已锁定"提示，不执行任何真实/模拟动作
  的副作用（P0 阶段连 PAPER 模拟成交都不接，只做 UI 结构预留）。
- **Reason**：P0/P1 禁止真钱交易是产品红线（见 issue #10 Hard Context）；AI 不可执行真实交易
  是 Evidence/PAPER 边界的核心约束（见仓根 CONTEXT.md）。
- **Locked by**：2026-07-03（docs/atas-reference/dom-ladder.md 状态模型章节首次书面化）
- **Impacted files**：`lib/interactionTokens.ts`（`safety.tradingLockedByDefault`）、
  `lib/dom-columns.ts`（`requiresTrading` 列的渲染约束）、`components/terminal/panels/positions-orders.tsx`
- **Do not change unless**：产品明确进入允许模拟/真实成交阶段，且有独立的风控/合规评审记录

### D-003：气泡 TTL + 数量上限（防糊屏）

- **Decision**：大单气泡渲染遵守硬上限——`maxBubblesPerBar: 3`（每 bar 最多画 3 个）、
  `maxTickBubbles: 120`（全局保留上限，`engine.ts` 内部按 `PRINTS_CAP` 更保守地取 90）、
  `tickBubbleTtlMs: 900`、`largeTradeMinNotional: 300`（低于此手数不算"大单"，不渲染气泡）。
- **Reason**：真实回归（commit `3809eda`）——气泡按旧上限（240 保留 / 无每 bar 上限）累积，
  30 分钟 soak 后糊满全图，78 秒时截图正常掩盖了问题。上限值来自该 commit 的实测调参
  （150→300 阈值、240→90 保留量），不是凭空定的"专业默认值"。
- **Locked by**：2026-07-03（commit `3809eda`，本 issue 落地为 token 时原样迁移，未二次调参）
- **Impacted files**：`lib/interactionTokens.ts`（`visibility.*`）、
  `packages/ofc/src/options.ts`（`bubbleMinSize`/`bubblesPerBar`/`maxTickBubbles` 的包内出厂默认，
  数值与 token 逐字段相同）、`components/terminal/panels/orderflow-chart.tsx`
  （`ofcOptionsFromTokens()` 把 token 现值铺进引擎 options——本仓的"手感"真源仍是 token）
- **Do not change unless**：新一轮 soak-qa/tests/visual 证据显示当前上限仍然糊屏或过于稀疏，
  用户给出"气泡糊屏"或"气泡太少看不清大单"反馈后调整并在此追加记录

### D-004：涨跌色恒由主题定义，严禁硬编码

- **Decision**：涨=`--term-up`，跌=`--term-down`。红绿语义由主题 CSS 变量决定，任何 canvas
  引擎/组件都不得写死红绿 hex/rgb 字面量作为最终呈现色（默认/兜底占位值除外，且兜底值必须
  在消费方被主题变量覆盖，不能是唯一色源）。
- **Reason**：用户多次强调的产品铁律（见 `orderflow-chart.tsx` 的 `applyTheme()` 实现、
  `footprint.tsx` 的 `readTheme()` 实现）；涨跌色映射可能因市场/地区惯例不同（如美股 vs A股
  红绿颠倒），写死会导致主题切换失效。
- **Locked by**：2026-07-03（`orderflow-chart.tsx`/`footprint.tsx` 首次实现 `readTheme()`/
  `applyTheme()` 模式时确立，本 issue 书面化为台账条目）
- **Impacted files**：`packages/ofc/src/engine.ts`（`EngineTheme` 默认值仅为
  挂载前占位，见文件内注释）、`components/terminal/panels/footprint.tsx`、
  `components/terminal/panels/tape.tsx`、`components/terminal/panels/liquidity-heatmap.tsx`
- **Do not change unless**：产品引入多套色彩语义方案（如可切换"美式/陆式"配色）且用户明确要求

### D-005：kd-feed 是价格基准的唯一真源——面板/引擎不得另起随机游走

- **Decision**：任一 symbol 的"当前价格"必须只有一个权威来源：`lib/kd-feed.ts` 内部
  `SymbolState.mid`。所有消费方（DOM 阶梯价格锚点、流动性热力图价格轴、逐笔成交价、
  持仓浮盈亏现价）必须从 kd-feed 的 lane frame 读取该值（`DomFrame.mid` /
  `LiquidityFrame.mid` / `QuoteFrame.price`），不得使用面板 props 里独立传入、由另一条
  随机游走驱动的 `Quote.price`（该值由 `components/terminal/terminal.tsx` 的
  `tickQuote`/`setInterval` 驱动，服务于 watchlist/K 线展示，与 kd-feed 内部状态是两套独立
  时钟）。
- **Reason**：真机 QA 实锤（2026-07-06）——AAPL 在 DOM/K线显示 ~228-229，但 tape/footprint/
  POC 锚死在 ~226.1x（昨收附近），价差恒定不收敛；进一步排查发现 BTC-USDT 持仓现价冻结在
  入场 mark 不动。根因有三层，均已修复：
  1. `seedBasePrice()` 用 `prevClose` 播种而非 `price`（两套系统种子不同起点）
  2. `order-book.tsx`/`liquidity-heatmap.tsx` 的 UI 渲染锚定 `quote.price`（独立随机游走）
     而非 kd-feed lane frame 的 `mid`（真实共享状态）
  3. `quote` lane 本身不自驱动——`st.mid` 此前只在 `tickTape` 内部被动更新，若某 symbol
     只有 `quote` lane 订阅者（如 positions-orders.tsx 的持仓浮盈亏订阅，从不订阅 `tape`/
     `dom`），该 symbol 的价格永久冻结在种子值（`ensureMidAdvanced` 修复，去重用
     `status.seq`，保证无论谁先触发都只推进一次）
- **Locked by**：2026-07-06（本 issue 会话内修复并验证：`tests/visual/dom-ladder-density.test.ts`
  含 5 条断言，验证过修复前会失败/修复后通过）
- **Impacted files**：`lib/kd-feed.ts`（`seedBasePrice`/`ensureMidAdvanced`/`tickQuote`/
  `tickTape`/`tickLiquidity`）、`components/terminal/panels/order-book.tsx`、
  `components/terminal/panels/liquidity-heatmap.tsx`
- **Do not change unless**：S1 真实数据源接入阶段——彼时 kd-feed 的 lane 生成器整体替换为
  WS 帧解码，本条决策的"唯一真源"语义应延续到真实数据的单一订阅入口，不应重新引入并行的
  客户端本地随机游走
- **遗留**（未在本条修复范围内，已 spawn_task 追踪）：`lib/paper-broker.ts` 的
  `quoteBasePrice()` 仍用 `prevClose` 播种 PAPER 持仓入场价，与 kd-feed 修复后的 `price`
  基准不一致，会在首次 live tick 时产生一次性价格跳变（非本 issue 范围，paper-broker.ts
  归另一 agent）

### D-006：'liquidity' lane 需要自己的推进计数器，不可借用 'dom' lane 的 step

- **Decision**：`tickLiquidity` 使用独立的 `SymbolState.liquidityStep` 字段推进随机种子，
  不复用 `SymbolState.step`（后者只由 `tickDom` 递增）。
- **Reason**：真机等价场景复现（tests/visual）——若某 symbol 只订阅 `'liquidity'` lane 而不
  同时订阅 `'dom'` lane（完全合理的使用场景：只开流动性热力图面板），`st.step` 永远为
  0，`walkOrderBook` 每 tick 拿到完全相同的 seed，导致挂单量以完全相同的乘法因子逐 tick
  复合增长，长时间快进后数值溢出到 `Infinity`（tests/visual/heatmap-ringbuffer.test.ts
  30 分钟等效快进断言曾捕获此问题）。
- **Locked by**：2026-07-06（本 issue 会话内发现并修复）
- **Impacted files**：`lib/kd-feed.ts`（`SymbolState.liquidityStep`/`tickLiquidity`）
- **Do not change unless**：架构层面改为所有 lane 共享统一的 tick 计数器（需重新审视是否会
  引入新的确定性/去重问题）

### D-007：交易、模拟与回放沿用 ATAS / TradingView 成熟产品语义

- **Decision**：行情连接、交易账户、模拟交易账户、实盘交易账户、回放会话与回放账户
  按 ATAS / TradingView 的成熟边界建模，不自造一套冲突概念。交易锁与运行证据是
  KATANAview 的独立扩展，不得与 PAPER / LIVE / Replay 合并为单一模式。
- **Reason**：用户确认基础产品逻辑优先复用现成方案。TradingView 将 Paper Trading 视为模拟账户连接，
  并明确区分 Replay Trading；ATAS SIM 不提供行情，ATAS Replay 使用独立时钟与 Replay Account。
- **Locked by**：2026-07-13（用户确认）
- **Impacted files**：`CONTEXT.md`、`lib/risk-gate.ts`、`lib/paper-broker.ts`、`lib/kd-feed.ts`、
  交易账户/回放 UI 与状态标识
- **Do not change unless**：ATAS / TradingView 的模型不能满足 KATANAview 的真实交易场景，且新模型已通过具体场景验证

### D-008：Footprint 视窗优先采用 Lightweight Orderflow Charts 的 Web 渲染路线

- **Decision**：Footprint 面板复用 `lightweight-orderflow-charts` 的
  `lightweight-charts` custom series 路线；当前视窗优先对齐其深色参考预设的布局、阶梯、
  热力强度与 POC 表现，不引入 Flowsurface 的 GPLv3 代码。
- **Reason**：用户裁定当前 Footprint 视窗效果太差，需要先改善现有 WebUI 视窗。该上游项目
  是 MIT 许可、直接面向 React/Web 和 Lightweight Charts；Flowsurface 继续只作为完整订单流
  产品形态和交互参考。
- **Locked by**：2026-09-01（用户确认）
- **Impacted files**：`components/terminal/panels/footprint.tsx`、
  `package.json`（`lightweight-orderflow-charts`）、当前 Footprint WebUI 视觉验收
- **Do not change unless**：用户重新裁定 Footprint 的 Web 实现路线，或真实浏览器验收证明该路线
  无法满足可读性、交互或性能要求

### D-009：内部开发的 TV 终端继续走 TV Pro

- **Decision**：当前内部开发继续采用现有 TradingView Charting Library / Trading Terminal
  集成（本项目称 TV Pro），不因其非开源或本地 vendor 缺失改走 TV Lite
  （Lightweight Charts）。此裁定取代本次会话此前的 TV Lite 方向；
  D-008 的 Footprint 渲染路线不变。
- **Reason**：用户确认当前是内部开发，要求将 TV Pro 开发路线写入 PRD。
- **Locked by**：2026-09-10（用户确认）
- **Impacted files**：
  `_bmad-output/planning-artifacts/prds/prd-KATANAview-2026-08-24/prd.md` §0.3、
  `components/terminal/panels/tv-terminal.tsx`、`scripts/sync-tv-vendor.mjs`。
- **Boundaries**：内部开发不证明已获授权，不提交受许可限制的 vendor bundle；
  对外发布仍需权限核实。默认交易锁、唯一 Execution Gateway 和 AI 只读边界不变。
- **Do not change unless**：用户重新裁定 TV 终端路线；依赖缺失应明确报告，
  不得静默降级或当作图表验收通过。

### D-010：前端以 TradingView 图表页为功能与手感对齐目标；OpenAlice 按同一 Alice 架构内置

- **Decision**（用户原话裁定，三条，不多不少）：
  1. KATANAview 前端的**功能与手感**对齐用户自己的 TradingView 图表页
     （`https://cn.tradingview.com/chart/UkpUJ5dZ/`）。
  2. OpenAlice **内置**进 KATANAview，采用**同样的 Alice 架构**，并且 KATANAview 里做出来
     觉得不错的东西要能**回流复用到 OpenAlice**。
  3. lightweight-charts `chart` 面板与 TV Pro **两套并存**，本轮不退役任一图表引擎。
- **Reason**：用户裁定当前前端 UX 不像成熟量化/交易工作台，OpenAlice 与 TV 集成都只做了一半
  （证据见 Multica CERE-454 审计）。
- **Locked by**：2026-09-11（用户确认）
- **Impacted files**：`openspec/changes/tv-chart-page-parity/`、`openspec/changes/openalice-embedded/`、
  `components/terminal/panels/tv-terminal.tsx`、`packages/tv-chart/`、`lib/alice-uta-client.ts`、
  `docs/architecture/TRADING_PLATFORM_WHEELS.md`（§1 / §10 关于 OpenAlice "无依赖" 的行由本条取代）。
- **Boundaries**：本条**不裁定**接入方式（HTTP seam / 包引入 / iframe）、Alice 只读或可写、
  UTA 与 Execution Gateway 的归属、以及 TV 目标页的具体控件清单——这些是 OPSX change 里的
  设计提案，须另行确认。D-001 / D-002 / D-007 / D-009 的红线不变。
- **Do not change unless**：用户重新裁定对齐目标或 OpenAlice 内置方式。

### D-011：目标 TV 页「密度不够」；C 类能力走开源等价实现；动效标准分层取现成参照

- **Decision**（用户 2026-09-17 裁定，三条）：
  1. **0.4 四选一 = 「密度不够」**。`UkpUJ5dZ` 采集结果（单图 3 pane、左栏折叠、右栏 370px 带自选与详情、
     纯黑画布、绿涨红跌）作为对齐目标**在信息密度上不达标**：KATANAview 是量化工作台，首屏要比它更密。
     对齐目标页的是**形态、控件语义与手感**，不是它的密度档位。
  2. **C 类（4 个 Pine 社区脚本、警报、K 线回放）= 找开源等价实现**。先调研现成开源实现（SMC 的
     BOS/CHoCH/订单块、MACD 变体、告警与回放机制），能接就接，不自研、不买授权。
  3. **动效/交互标准 = 两者分层**。图表手势（缩放步长、锚点、平移惯性、十字线）取**开源图表库源码常量
     + 竞品实测值**；UI 壳层动效（hover/menu/dialog/panel）取**通用设计系统 spec**。两层写进同一份基线 MD，
     每条标明出处，不从零设计。
- **Reason**：用户原话——「我们这套动效标准我觉得要做的，是找一些现成的项目作为参考，而不是说咱们
  自己从零开始设计、从零开始造轮子」。与既有偏好一致（有轮子用轮子）。
- **Locked by**：2026-09-17（用户四选一 + 两问裁定）
- **Impacted files**：`openspec/changes/tv-chart-page-parity/`（§3 的密度目标与 §0.4 关门）、
  `lib/interactionTokens.ts`（分层后的常量出处）、动效基线 MD（待建）、
  `openspec/changes/tradingview-design-alignment/motion.md`（现为 agent 自拟，须按本条改为引用式）
- **Boundaries**：本条**不裁定**具体密度数值（行高/列宽/首屏面板数另行给证据再定）、不裁定采用哪个
  开源 SMC 实现（需先看许可证与活跃度）、不裁定是否保留 TV Pro 面板。D-001/D-002/D-009/D-010 红线不变。
- **Do not change unless**：用户重新裁定密度档位或 C 类路线。

### D-012：Web 是唯一产品运行时；`crates/` Rust/GPUI 内核冻结存档

- **Decision**（用户 2026-09-17 裁定，选项 A，并要求从严执行）：
  1. **Web（Next/React）是 KATANAview 唯一的产品运行时。**
  2. `crates/`（19,551 行 Rust/GPUI）+ `Cargo.toml` / `Cargo.lock` 转为**冻结档案**：保留在仓内，
     但**勿读、勿改、不得作为任何现状判断的依据**。
  3. `openspec/changes/migrate-next-to-gpui-rust-kernel`（0/71 任务）归档，不再是待办来源。
  4. 需要原生桌面端时，从冻结档案**重新立项**，不恢复半活状态。
- **Reason**：三处声明互相矛盾（迁移提案称主客户端不再依赖 Next/React；D-010 把 TV 对齐钉在 Web；
  项目记忆 2026-09-05 裁定 Web-first），而台账里关于 gpui/rust 零条记录。后果不是多写代码，
  而是 **agent 无法判断哪套是产品**——可能正确读懂并正确修改一段近三个月不会被运行的代码。
  实测：近 90 天 Web 306 提交 vs Rust 7 提交（且全部停在 2026-09-08）；Rust 侧 67 个测试无任何执行入口。
- **Locked by**：2026-09-17 · 详细论证与复算命令见 `docs/adr/0001-freeze-rust-gpui-kernel.md`
- **执行闸**：`docs/frozen-archive.test.ts` 按 sha256 校验 34 个冻结文件，增删改即变红（已实测能红）
- **Impacted files**：`crates/**`、`Cargo.toml`、`Cargo.lock`、`AGENTS.md`、`docs/AI_NAVIGATION.md`、
  `openspec/changes/archive/migrate-next-to-gpui-rust-kernel/`（结构闸口径未变：工具不支持把目录移出 god file 统计，见 ADR Follow-through）
- **Boundaries**：本条**不删除**任何 Rust 代码，**不裁定**将来是否做原生端；解冻走 ADR-0001 的六条
  从严条件，任何一条不满足都不许解冻，且不得靠改测试或改清单消红。
- **Do not change unless**：新 ADR 按解冻条件正式解冻。

### D-013：agent-first 终端——agent 是一等客户端，GUI 是投影；颗粒度契约四层

- **Decision**（用户 2026-09-17 裁定）：终端一直做不好的根因是「它不是设计给 Agent 用的，而是 Agent 通过它跟人交互」。
  改为 agent-first：终端 = 状态（L0）+ 动词（L1）+ 流程（L2）+ 证据（L3），agent 走 API/MCP 是一等客户端，
  GUI 是给人看的投影。颗粒度契约落在 `docs/agent-first/L1-verbs.md`（30 条原子动词，每条带前置/后置断言与
  对应 GUI 手势）与 `docs/agent-first/L0-state.schema.json`（字段名 = `CONTEXT.md` 领域词）。
- **四条对齐规则**：一个 GUI 手势 ↔ 恰好一个动词，GUI 必须经同一动词实现；动词带机器可判断言；agent 不下探
  L0 以下、人不必上探 L2；交易红线不变——`order.submit` 走 Execution Gateway，`confirmToken` 人独占。
- **Reason**：用户原话 + 实测——工作区状态只在 `localStorage`，19 条 HTTP 路由零控制面，8 条业务动词只在页面内可调。
  agent 用终端只能"假装成人"驱动浏览器，每个功能都要再造一遍通路。
- **有轮子用轮子的边界**：协议（MCP）、证据（provenance）、流程（issue 文件）借 OpenAlice 形状；动词与状态是
  本仓领域，自建。用户判断整机无开源参考（半年未见可用的 agent 量化工作台），逐层选型走 W0（CERE-495）。
- **优先级改序**：`tv-chart-page-parity` §3 降为投影层工作；主线 = 「agent 不开浏览器完成一次盯盘」。
- **Locked by**：2026-09-17 · 详见 `docs/adr/0002-agent-first-terminal.md`
- **执行闸**：`docs/agent-first/l1-verbs.test.ts`——PanelContainer 每个 `on*` 回调必须在动词表被点名；动词 id 唯一；
  schema `$defs` 必须是领域词。
- **Boundaries**：本条不裁定控制面的具体传输实现（HTTP / MCP 二者形状由 W0 选型）、不放松交易锁、不删任何现有面板。
- **Do not change unless**：用户重新裁定客户端顺序。

### D-014：OpenAlice 代码可直接复用——共同开发、KATANAview 可开源、AGPL 兼容

- **Decision**（用户 2026-09-17 裁定，原话：「OpenAlice 复用是没问题的，因为也是我们一起开发的，而且我们的项目又不是
  不能开源，你太局限自己了」）：推翻 W0 选型表里「OpenAlice 只借形状、零代码复用」的保守结论。
  OpenAlice（`AGPL-3.0-only`）的代码**可以直接依赖或搬入本仓**。
- **可复用单元**（本机 `D:/projects/openalice/` 实测，按耦合度由低到高）：
  1. `@traderalice/uta-protocol`——UTA 账户/订单 Zod schema + 客户端 SDK；本仓 `lib/alice-uta-client.ts` 已在消费 UTA，
     直接依赖即可，不再手写契约
  2. `src/core/provenance-store.ts`——文件式 append-only 记录 + Zod schema，仅依赖 `node:fs` / `zod` / `InboxOrigin` 类型；
     搬入作 L3 证据底座
  3. `src/core/mcp-export.ts`（`extractMcpShape` / `wrapToolExecute`）+ `src/server/mcp.ts` 的 tool catalog → MCP 投影——
     搬入投影逻辑，**不搬整台 Hono 服务**（它耦合 ToolCenter / EntityStore / WorkspaceService）
  4. `src/workspaces/issues/declaration.ts`——L2 流程文件契约（状态/优先级/`at|every|cron`）
  5. `packages/cli` 的 manifest → `<group> <verb>` CLI 投影器
- **不复用**：OpenAlice 的状态存储是文件 JSON，无事务/CAS；W2-b 的 `better-sqlite3` + `WorkspaceStatePort` 选型不变。
- **许可证后果（必须记着）**：搬入或依赖 AGPL-3.0 代码后，KATANAview **对外分发（含网络服务）时须以 AGPL-3.0 兼容方式
  提供源码**。本仓当前 `package.json` `"private": true` 且无 `license` 字段、无 LICENSE 文件——开源时需补 `AGPL-3.0-only`。
  用户已表示项目可开源，本条视为接受该后果。
- **Reason**：清洁室重写一套已经和我们共同设计的东西是浪费；"有轮子用轮子"在自己参与造的轮子上更该用。
- **Locked by**：2026-09-17
- **Impacted files**：`docs/research/agent-first-wheels.md`（OpenAlice 各行改判）、`docs/adr/0002-agent-first-terminal.md`
  §4、W2-b / W3 交底
- **Do not change unless**：KATANAview 决定闭源商业分发（届时回到只借形状）。

### D-015（草稿）：按市场分区——品种带交易所身份、工作区绑定单一市场、行情连接不绑券商账号

- **触发**：W3-b/W3-c 把"品种可解析 = 沪深 + Binance"落成动词前置后，独立面板钉 `AAPL` 被拒，而仓内默认组品种
  就是 `AAPL`（CERE-508）。用户 2026-09-18：「得根据市场做分割 整理参考 TV 而且 A 股票跟其他的不能掺和…ATAS 是
  绑定账号券商才有相对应的数据…作为 agent 量化工具这样设计是不可的」。
- **裁定（草稿，全文 ADR-0003）**：
  1. 品种身份 = `VENUE:CODE`（TV 写法），唯一规范化器 `lib/instrument-id.ts`，删两份各猜各的 `instrumentFromCode`。
  2. 市场注册表 `lib/markets.ts`：`cn-a` / `crypto` / `us` / …，每市场登记 venues、时段、tick、**行情连接能力**；
     `FIXTURE` 对每个市场永远可用，`LIVE` 只在有具名源时。**行情能力只看市场，不看交易账户**（与 ATAS 相反）。
  3. 工作区绑定单一市场（`universe` → `market`），联动组 / 钉品种 / 回放品种必须同市场；L1 的"品种可解析"
     前置改为"规范串 + 同市场"。
  4. L0 `feedConnection` → `feedConnections[market]`；`tradingLock` / `tradingAccount` 不动、与市场正交。
  5. 默认品种按市场（`SSE:600519` / `BINANCE:BTCUSDT` / `NASDAQ:AAPL`），不再有全局 `AAPL`。
- **Reason**：TV 已证明按交易所分身份是可用的心智模型；A 股与加密/美股的时段、规则、行情源都不同，同工作区
  混放没有盯盘意义；agent 看数据、跑回放、产证据不该以开户为前提。
- **Status**：**已接受**（2026-09-18，用户「Hk 跟 A 我建议独立 US 重新做 不要 FIXTURE 了 重新做 这块 MCP 不是必须的」）：
  `hk` 与 `cn-a` 独立；`us` 重新做——不做 fixture，接真源前登记为 `UNAVAILABLE`，美股 fixture 默认值退役；
  裸代码自动补 venue 对 GUI 与 MCP 一视同仁。L1-verbs.md / L0 schema 按 ADR-0003 §Consequences 改。
- **Impacted files**：`docs/adr/0003-market-partition.md`、`docs/agent-first/L1-verbs.md`、`L0-state.schema.json`、
  `lib/agent-first/verbs/state.ts`、`lib/market-data.ts`（`MarketUniverse`）、`lib/workspace-model.ts`
- **Do not change unless**：产品决定做"一个工作区多市场"（届时市场标签要进联动组）。

---

## 决策快查表（token 层面速查）

| 用户反馈关键词 | 对应 token 路径 | 相关决策 |
|---|---|---|
| "DOM 太跳" | `motion.domLevelMoveMs` | — |
| "气泡糊屏" | `visibility.maxTickBubbles` / `visibility.tickBubbleTtlMs` / `visibility.largeTradeMinNotional` | D-003 |
| "太网页了" | `density.*` / `motion.*` | — |
| "价格对不上"/"两个面板价格不一样" | 不是 token 问题，检查是否绕开了 kd-feed 共享状态 | D-005 |
| "持仓价格不动了" | 检查该 symbol 是否只订阅了不自驱动 mid 的 lane | D-005/D-006 |
