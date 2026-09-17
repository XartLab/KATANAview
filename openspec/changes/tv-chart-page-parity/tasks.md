## 0. 目标页采集（门：未完成前 §3 不得开工；req: `tv-chart-page-shell` / Target layout evidence）

- [x] 0.1 静态证据：2026-09-17 经 Browser Bridge 读用户已登录 tab 采到，写入 `targets/cn-tradingview-com-chart-ukpuj5dz/research/{page-topology,component-inventory,design-tokens}.md` + 全页截图 `assets/page-1920x855-dark.webp`（1920×855, dpr 1）。实测：单图 3 pane（491/136/117）、左栏折叠（宽 0）、右栏开 370px（自选 12 行 + 详情 + 新闻）、底部面板关、`OKX:ETHUSDT.P` @ resolution `480`、chartType 1、时区 Asia/Shanghai、涨 `#089981` 跌 `#f23645`、画布底 `#000000`、4 个 Pine 社区脚本、手绘对象仅 2 条 `horizontal_line` + 1 个 `text`（`TradingViewApi.activeChart().getAllShapes()` 枚举）。
- [x] 0.2 动态证据：两轮量测，第二轮改用 CDP 可信事件（Browser Bridge `executionMode: "cdp"`）。测到：滚轮缩放**每格 ×1.1 / ×0.9 等比**且以光标为锚；**拖拽无惯性**（两次可信拖拽，区间变更事件分别集中在 48ms / 49ms 内，松手后 1.5s 零事件）；**hover 延迟 ≈510ms + 150ms 淡入**（右栏图标按钮首次 hover，rAF 逐帧采 opacity）；右键菜单**无入场动画**；pane 悬浮控件 **0.4s ease** 淡入淡出；Esc 关菜单有效。仍 `unknown`：顶栏按钮 tooltip 延迟（可操作性检查判 `hidden`，CDP hover 送不进）、右栏/底栏面板开合动效与快捷键清单（会改用户已保存布局，拒绝在真实布局上试）、十字线磁吸。量测后可见区间、barSpacing、视口、绘图/指标数逐项核对与采集前一致。
- [x] 0.3 三分矩阵：`research/three-way-matrix.md`（逐项判 A/B/C 并点名 vendor 开关）+ `research/vendor-capability-matrix.md`（脚本从 Trading Terminal v31.2.0 的 `charting_library.d.ts` 抽出 187 featureset / 67 option 及其默认值，另存 `vendor-featuresets.json`、`vendor-widget-options.json`）。关键结论：顶栏/左栏/右栏/配色/时区/pane 结构全 A；品种身份、480 分钟 bar、自选与详情数据、autosave 是 B；4 个 Pine 社区脚本、警报、回放是 C（vendor featureset 全表检索 `alert` / `replay` 命中 0）。实际启用验证仍在 §4 浏览器 smoke。
- [x] 0.4 用户 2026-09-17 裁定：四选一 = **密度不够**（对齐目标页的形态/控件语义/手感，不对齐它的密度档位——KATANAview 首屏要更密）；C 类 = **找开源等价实现**（不自研、不买授权）；动效标准 = **分层取现成参照**（图表手势取开源图表库源码常量 + 竞品实测，UI 壳层动效取通用设计系统 spec）。记录：`docs/ux/UX_DECISION_LEDGER.md` D-011。

## 1. 行情读模型 port（req: `market-data-read-port`）

- [x] 1.1 test-first：`lib/market-data-read-port.test.ts` —— 输入为交易品种身份；quote 只经 kd-feed quote lane 读取且**逐品种**带 origin（A 股 live-source 当下有该 symbol 快照才标 tdx/sina，其余 fixture；混合宇宙回归）；bars 只来自 history 权威或 replay 游标（live-source 不是 bars 源）；replay 会话下无实时残留；depth 按 venue 返回 `l2-stream` / `snapshot-l5` / `unavailable`+原因。证据：`pnpm vitest run lib/market-data-read-port.test.ts`（13 tests passed：含混合宇宙 origin、回放 quote 撤/恢复 lane、权威播种续接、进回放清缓存、乱序种子丢弃、resolution 契约 5/30/1D、A 股 live 成交量）。
- [x] 1.2 test-first：`packages/tv-chart/src/datafeed/port.test.ts` 断言包内只导出 `TvTradingDatafeed` 类型与 `mock.ts`、无 app 模型 import；然后收缩包导出。证据：`pnpm vitest run packages/tv-chart/src/datafeed/port.test.ts`（1 test passed）。
- [x] 1.3 test-first：`lib/tv-datafeed-adapter.test.ts` 覆盖 resolveSymbol / getBars / subscribeBars / subscribeDepth 三种 capability；然后实现 adapter。证据：`pnpm vitest run lib/tv-datafeed-adapter.test.ts`（6 tests passed：含实例隔离与 unsubscribe-before-resolve 竞态）。
- [x] 1.4 `price-chart.tsx` candle 组装改为消费 port（adapter 不动）。证据：`components/terminal/price-chart.tsx` 经 `portBarsRequestFor` 把 horizon 翻成 resolution+range 后消费 port；`pnpm vitest run components/terminal/price-chart-port.test.ts`（4 tests：1D/5D/1M/1Y 与迁移前 generateCandles 序列逐根一致）+ `news-feed.test.ts`（8 passed）。
- [x] 1.5 盘点其余直接读 live-source / Binance 的面板，写入 `design.md` 附录并另立迁移任务。证据：附录列出 grep 命中的 12 个 `.tsx` 文件，未迁移。

## 2. TV 能力接线（req: `tv-chart-page-shell`；依赖 `execution-authority`）

- [x] 2.1 test-first：`tv-terminal.test.tsx` 断言 vendor 缺失 / datafeed 未就绪 / depth `unavailable` 与 `snapshot-l5`（快照）互斥可见、文案随 gateway 状态变化、生产路径不引用 `createMockDatafeed`；`tv-terminal.tsx` 改注入式，来源标签走 `formatFeedSourceLabel(feedStatus)`。证据：`pnpm vitest run components/terminal/panels/tv-terminal.test.tsx`（8 tests passed：含工作区命名空间 + 布局保存失败可见）。
- [x] 2.2 test-first：`gateway.test.ts` 追加 place/modify/cancel/close/reverse 全部经 `submit('tv_terminal')` 后抛错、账户读全空、`isTradable=false`；面板注入 `createGatewayBrokerFactory`。证据：`pnpm vitest run packages/tv-chart/src/broker/gateway.test.ts`（5 tests passed）；`pnpm --filter @katana/terminal typecheck` 0 errors。
- [x] 2.3 test-first：`localStorageSaveLoad.test.ts` 覆盖 round-trip、写失败抛出并 `onError`、损坏 JSON 回默认并报告不删、`removeWorkspaceLayouts` 只清本工作区、`schemaVersion:1` 信封 + v0 迁移；adapter 硬化并注入（面板传 workspaceId + onError；`terminal.tsx` closeWorkspace 调 `removeWorkspaceLayouts`）。证据：`pnpm vitest run packages/tv-chart/src/adapters/localStorageSaveLoad.test.ts`（5 passed）+ `pnpm exec playwright test tests/e2e/tv-layout-cleanup.spec.ts`（1 passed：关闭工作区只清该工作区键）。
- [x] 2.4 浏览器冒烟：`.scratch/tv-alice-program/tv-smoke.mjs`（Playwright，GO bar `TT` 开 TV 面板）——TradingView iframe 已挂载、AAPL 5 分 bar 来自 port、左侧绘图栏/指标/保存按钮可见、安全条显示"Execution Gateway: 已锁定 · Broker: Gateway 只读（无账户）"、深度显示"深度未接入"（美股无深度）；console 无 error。截图：`.scratch/tv-alice-program/tv-smoke.png`。vendor 缺失可见报错由 2.1 单测覆盖（本机 vendor 经 junction 挂载，未做无 vendor 实机）。

- [x] 2.5 关闭 TV 侧交易控件与右栏：`TRADING_TERMINAL_FEATURES` + `right_toolbar` + `show_object_tree` 进 `disabled_features`；account-less gateway 对每个 mutation 必拒，改为不呈现控件而非「呈现后拒绝 + 常驻横幅解释」。证据：`pnpm vitest run components/terminal/panels/tv-terminal.test.tsx`；右栏占宽 ~42% 的量化截图在 `targets/127-0-0-1/evidence-2026-09-12/`（1440x1000 / 1280x900）。

## 3. Chart-first 工作区形态（依赖 §0；req: `tv-chart-page-shell` / Chart-first default workspace）

- [ ] 3.1 test-first：`lib/workspace-template-catalog.test.ts` 断言 `chart-first` 默认模板首屏含主图 + 一个工作区级来源徽章；然后落模板。`pnpm vitest run lib/workspace-template-catalog.test.ts`
- [ ] 3.2 test-first：来源徽章可见性——工作区级常驻，面板级仅在 lane 不同或降级时显示（D-001）；然后改 `panel-chrome.tsx` / `source-status-bar.tsx`。`pnpm vitest run components/terminal/panel-container.test.tsx components/terminal/terminal-status.test.tsx`
- [ ] 3.3 若采集要求改 chrome 几何：在 `tradingview-design-alignment/tasks.md` 追加任务，本 change 只记录依赖。验证：该文件 diff。
- [ ] 3.4 test-first：`command-bar.test.tsx` 断言分组按钮打开该组全部面板的 menu-button；然后实现。`pnpm vitest run components/terminal/command-bar.test.tsx`
- [ ] 3.5 test-first：`tests/e2e/shell-geometry.spec.ts` 追加容器 maximize 断言；然后实现。`pnpm exec playwright test tests/e2e/shell-geometry.spec.ts`
      —— 部分先行：该文件已加「默认工作区首屏停在主图」断言（`scrollTop === 0`、图表顶边 === 工作区顶边、无 tab 持焦点），配套修复见 `panel-container.tsx` 焦点归属；maximize 断言仍未写。
- [ ] 3.6 手感：按 `behaviors.md` 落 `lib/interactionTokens.ts`；`unknown` 项不落。验证：`pnpm vitest run lib/interactionTokens` + 对比 `behaviors.md`。

## 4. 验收

- [ ] 4.1 1920×1080 / 1440×900 浏览器截图与用户 TV 页并排对比，用户四选一。验证：截图 + ledger 记录。
- [ ] 4.2 `ORDERFLOW_ACCEPTANCE_GATES.md` 五门；`pnpm test`、`pnpm build`、`code-intel sentrux check .`、`code-intel . --mode normal`（CERE-455 转绿后）。
- [ ] 4.3 更新 `ATAS_COMPATIBILITY_MATRIX.md` TV 行；`.scratch/tv-alice-program/map.md` Decisions 追加；Multica 投影回执。
