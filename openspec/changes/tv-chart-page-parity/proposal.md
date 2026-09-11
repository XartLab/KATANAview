## Why

用户裁定（D-010）：KATANAview 前端的功能与手感要对齐他自己的 TradingView 图表页
`https://cn.tradingview.com/chart/UkpUJ5dZ/`。审计（Multica CERE-454）证实当前差距是形态级的：默认工作区
首屏没有主图、14 面板全开、主导航静默丢弃面板；TV Pro 面板只在 1/15 模板出现且永久绑定
`createMockDatafeed`，`packages/tv-chart` 里已实现的 broker gateway 与 save/load adapter 零调用。

## 目标页可见性（硬前提）

`UkpUJ5dZ` 当前自动化访问不可用：观测到 HTTP 403（可能是反自动化，也可能是登录态要求，**授权状态 unknown**）；
本机无 Chrome 窗口；omp relay 扩展与 Browser Bridge 扩展均未连接。已有 `tradingview-design-alignment` 的 target 是旧布局
`3ME7UG2A`，且其 research 文件为空模板，**不能代表本次目标**。未采集前，本 change 只承诺 TV 原生 widget 能力接线；凡依赖
该布局才能确定的项（多图布局、指标集、侧栏/底栏开合、配色、快捷键、手感时序）一律标 `unknown`，
不得用"标准 TradingView 拓扑"或记忆补位。采集是 tasks §0，是 §3 的门。

`docs/ux/tv-capture/` 是 TV 平台 UX 的**公开文档基线**（Help Center / Charting Library 文档，含自述 gaps、`[secondary]` 热键、
`[INFERENCE]` 原则），**不是实机采集**：滚轮/拖拽/hover/动效等交互旅程未在真实浏览器验证。它只用于列举 TV 有哪些表面与
文档化行为；平台交互手感与 `UkpUJ5dZ` 个人布局（开合、指标集、同步项）都仍受 §0 实机采集门约束，未采集项一律 `unknown`。

## 与 `tradingview-design-alignment` 的分工

同一 targets 目录约定；该 change 继续拥有视觉 token、typography、a11y、motion、以及已落地的 chrome
几何（40/24/24/28px + 22px footer）。本 change 只拥有：行情读模型 port、TV 能力接线、chart-first
默认模板、TV 目标布局差异。若 §0 采集结果要求改动已锁定的 chrome 几何，在该 change 追加，不在这里另起。
Replay 表面统一归 `unify-historical-replay-session`，本 change 只声明依赖。

## What Changes

- 采集 `UkpUJ5dZ`：静态（拓扑、控件、指标集、配色）与动态（滚轮/拖拽/快捷键/开合时序）证据分开，
  落到 `targets/cn-tradingview-com-chart-ukpuj5dz/research/`。
- 建立 TV 能力三分矩阵：Charting Library 原生可配置 / KATANAview 必须桥接 / TradingView.com 云端专属或
  授权未知（saved layout 导入、社区指标、云告警）。第三类不承诺。
- 行情读模型 port：只做交易品种解析、bars、quote、depth 的查询/订阅；联动组仍由 `link-groups.ts`、
  工作区持久化仍由 `terminal.tsx` 拥有。TV datafeed 与 `price-chart.tsx` 的 candle 组装共同消费它。
- TV 能力接线：app 侧 `lib/tv-datafeed-adapter.ts` 实现 `@katana/terminal` 导出的 vendor-neutral
  `TvTradingDatafeed` port（不把 app 模型塞进 `packages/tv-chart`）；`createGatewayBrokerFactory`
  （account-less，仅把 TV 侧 mutation 送入同一 Execution Gateway 后拒绝）；`localStorageSaveLoad`；
  vendor 缺失可见报错（D-009）。
- `chart-first` 默认工作区：TV Pro 主图，KATANAview 面板收进侧栏/底栏 tab；开合状态按采集结果。
- lightweight-charts `chart` 面板保留（D-010 第 3 条）；`lightweight-charts-adapter.ts` 保持纯渲染器不动。

**Non-goals**：不开启任何正向成交（D-002）；不提交 TV vendor bundle（D-009）；不承诺导入 TV.com 个人布局或
云状态；不做 Pine / 策略回测器；不退役 lightweight-charts；不合并 replay 条（归 `unify-historical-replay-session`）；
不动 OpenAlice（见 `openalice-embedded`）。

## Capabilities

### New Capabilities

- `market-data-read-port`：交易品种解析 + bars / quote / depth 查询与订阅的单一读端，位于面板上游；每品种一条 canonical 流；replay 会话下跟随 `unify-historical-replay-session` 游标。
- `tv-chart-page-shell`：chart-first 工作区形态、TV 原生能力接线、TV mutation 进入既有 gateway、布局持久化可观测。

### Modified Capabilities

无。`execution-authority` 由仍活跃的 `unify-execution-gateway` 拥有且尚未归档为 canonical spec，本 change 只**依赖**它，不写 MODIFIED delta。

## Impact

- `components/terminal/panels/tv-terminal.tsx`：移除模块级 mock 单例；datafeed / brokerFactory / save-load 注入。
- `packages/tv-chart/src/datafeed/`：只保留 port 类型与 `mock.ts`（测试 / `brokerMode="mock"`）。
- `lib/`：新增读模型 port 与 `tv-datafeed-adapter.ts`；`components/terminal/price-chart.tsx` candle 组装改为消费 port。
- `lib/workspace-template-catalog.ts` / `dashboard.tsx` / `command-bar.tsx`：chart-first 默认模板、分组导航列面板、容器 maximize。
- `docs/ux/ATAS_COMPATIBILITY_MATRIX.md`：TV 行状态更新，仅在浏览器证据通过后。
- 依赖：`unify-execution-gateway`（execution-authority 归档）、`unify-historical-replay-session`（统一 replay 表面与游标）、CERE-455（Code Intel 门）。
