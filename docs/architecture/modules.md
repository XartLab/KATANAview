# 功能分层与模块

[总览](overview.md) 讲代码怎么分层、依赖往哪走；这一篇讲**功能**怎么分：首页上看得见的东西属于哪一层、哪个模块，改它该跑哪些测试。
目的是按模块开发：一个模块一份规格、一个分支、一个 PR，门禁只跑这个模块的测试，不再每次把整个工具的浏览器测试跑一遍。

分法照 OpenMarket 官方文档（终端、图表、工作区与小组件、告警、交易、数据）：先按用户能感知的功能分区，再往下分模块。
2026-11-10 与用户对齐。模块的归属以 `src/panels/catalog.ts` 与 `e2e/impact.json` 为准，两边对不上先改这一篇。

## 首页上有什么

首页是一个工作区：

```text
┌ 顶栏：主菜单 · 工作区标签 · 工作区管理 · 连接状态 · 声音 · 交易锁 ┐
├ 画布（分格，最多 16 格，格里叠面板页签）──────────────────────────┤
│  左：图表                    右上：自选                          │
│                              右中：详情（品种摘要）                │
│                              右下：页签（仓位 · 订单 · 账户 · 会话） │
└──────────────────────────────────────────────────────────────────┘
```

## 五层

| 层 | 管什么 | 代码 | 谁能依赖它 |
| --- | --- | --- | --- |
| 0 外壳 | 顶栏、主菜单、设置窗口、连接窗口、品种搜索、对话框 | `src/shell` | 入口 |
| 1 工作区 | 分格画布、页签、联动组、存取与多窗口 | `src/workspace` | 外壳 |
| 2 面板底座 | 面板契约、`PanelHost`、表格皮、组件卡实现 | `src/panels/kit`、`src/panels/ledger-tables`、`src/ui` | 各面板 |
| 3 功能模块 | 下表的七个模块，每个模块是一组面板 | `src/panels/<面板>` | 工作区（经注册表） |
| 4 数据 | 数据源、品种目录、台账、网关、图表引擎 | `src/connections`、`src/ledger`、`packages/*` | 面板 |

依赖只往下走，由 `.dependency-cruiser.cjs` 检查；面板之间不互相引入。这五层与 [总览](overview.md) 里的目录分层是同一件事，只是换成功能的说法。

## 第 3 层：七个功能模块

| # | 模块 | 面板（`src/panels/`） | 对应的 OpenMarket 区 |
| --- | --- | --- | --- |
| 1 | 看盘 | `chart`、`watchlist`、`multi-minute`、`symbol-details`、`all-prices`、`ticker-tape`、`object-tree`、`external-widget` | Charting、Watchlist |
| 2 | 订单流与盘口 | `dom`、`book-delta`、`tape`、`bid-ask-tape`、`heatmap`、`liquidity-stats`、`market-stats`、`volume-stats`、`trades-liquidations` | Orderbook、DOM、Tape、统计 |
| 3 | 交易 | `order-ticket`、`orders`、`positions`、`accounts`、`trades`、`loss-limits`、`risk-board`、`replay-trading` | Trading |
| 4 | 告警 | `alerts` | Alerts |
| 5 | 分析与研究 | `analysis`、`screener`、`rebalance`、`journal` | Narratives、Markets、wrun |
| 6 | Agent 与量化 | `alice-session`、`inbox`、`run-center` | AI、策略 |
| 7 | 设置与外壳 | `help`、`logs`，加第 0、1 层 | Workspaces、Settings |

- 图表里的订单流图（足迹、TPO、成交量分布）归「看盘」模块的图表面板，不归模块 2：它们画在图上，由 `packages/chart` 实现。
- 交易模块里，下单必须经唯一的执行网关与全局交易锁，面板不直连券商（见 [交易账户与网关](trading/README.md)）。
- 一个面板只属于一个模块。新加面板时先在这张表里登记，再写代码。

## 页签与功能分配

首页右侧两格是看盘和交易的主入口，页签里放什么按功能分，不按面板文件分。位置是模块下的默认摆放，模块归属仍以上面的表为准。
参照 TradingView 的右侧栏与底部面板（2026-11-10 读自 cn.tradingview.com）。「会话」页签属 Agent 模块，只是默认摆在交易那一排。

| 默认位置 | 页签 | 功能 | 面板 | 状态 |
| --- | --- | --- | --- | --- |
| 右上 | 自选 | 列表、分组、排序、列、旗标、热门榜 | `watchlist` | 表格粒度与 TradingView 对不上，规格挂 #1098 |
| 右上（自选下方） | 详情 | 品种头、现价、市场状态、成交量条、绩效、新闻 | `symbol-details` | 规格 #1730 |
| 右下 | 持仓 | 持仓列表、平仓、右键菜单 | `positions` | 待读 TradingView 持仓页签 |
| 右下 | 订单、账户 | 挂单与历史；账户摘要与风控 | `orders`、`accounts`、`risk-board` | 待核对 |
| 右下 | 下单 | 下单面板 | `order-ticket` | PR #1729 |
| 右下 | 会话 | Agent 会话 | `alice-session` | 默认摆放，不属交易 |
| 右侧栏 | 提醒、对象树 | 告警；图上对象与数据窗口 | `alerts`、`object-tree` | 有 |

## 模块与测试

每个模块有一组「改它就要跑」的浏览器测试。表里是 `e2e/` 下 spec 文件名的前缀或名字，是各模块的**主要**测试，不是完整集合：
**实际要跑哪些，以 `e2e/impact.json` 里改到的那条路径为准**（它按路径映射，会跨模块，例如 `src/panels/dom/**` 还要跑 `order-ticket`、`chart-trading`）。

| 模块 | 改动范围 | 要跑的 spec |
| --- | --- | --- |
| 看盘 | `src/panels/{chart,watchlist,symbol-details,all-prices,ticker-tape,object-tree,external-widget}`、`packages/chart`、`packages/market` | `chart-*`、`indicator-*`、`drawing-markers`、`watchlist*`、`symbol-details`、`symbol-favorites`、`ticker-tape`、`object-tree`、`bar-replay`、`price-axis-plus`；改 `packages/market` 另跑 `service-feed`、`ashare*`、`binance` |
| 订单流与盘口 | `src/panels/{dom,book-delta,tape,bid-ask-tape,heatmap,*-stats,trades-liquidations}` | `dom-*`、`book-delta`、`tape`、`bid-ask-tape`、`liquidity-stats`、`market-stats`、`volume-stats`、`trades-liquidations`；改 `dom` 另跑 `order-ticket`、`chart-trading` |
| 交易 | `src/panels/{order-ticket,orders,positions,accounts,trades,loss-limits,risk-board,replay-trading,ledger-tables}`、`packages/{execution,ledger}` | `order-ticket`、`execution`、`gate`、`loss-limits`、`position-*`、`trade-tables`、`ledger`、`okx-trading-ui`、`qmt-trading-ui`、`trading-service`、`replay-trading`、`risk-board`、`pending-queue`、`exchange-accounts` |
| 告警 | `src/panels/alerts`、`packages/alerts` | `alerts`、`chart-alerts` |
| 分析与研究 | `src/panels/{analysis,screener,rebalance,journal}`、`src/analysis` | `analysis-*`、`screener`、`rebalance-desk`、`journal`、`economic-calendar` |
| Agent 与量化 | `src/panels/{alice-session,inbox,run-center}`、`src/agent` | `agent-*`、`alice-*`、`ask-agent`、`run-center` |
| 设置与外壳 | `src/shell`、`src/workspace`、`src/connections`、`src/panels/{help,logs}` | `first-screen`、`main-menu`、`settings-*`、`keyboard-*`、`layout-*`、`multi-window`、`theme`、`language*`、`connections`、`connection-list`、`local-service`、`close-confirm`、`quick-search`、`tooltips` |

改了第 2 层（`src/panels/kit`、`src/ui`、`src/styles`）影响所有模块，跑冒烟集（`e2e/impact.json` 的 `"*smoke*"`）再加改到的那几个 spec。

## 怎么按模块开发

1. 一个模块一份规格（父 issue）、一个分支、一个 PR，门禁与浏览器测试只跑这个模块的（AGENTS.md「按模块开发」）。
2. 本地：`E2E_DEV=1` 连开发服务器跑上表里这个模块的 spec，不用先打包。
3. 整批合并前：`pnpm merge:batch` 在合出来的结果上跑全套，这一次才跑所有模块。

## 现状与缺口

- `e2e/impact.json` 目前只被 `scripts/merge/e2e-impact.mjs`（合并脚本）读；PR 上的 `browser-shard` 只要改了界面就跑全部 spec。让 PR 的 CI 也按模块跑，是 CI 工作流的改动，归基础设施的唯一主人，另开 `area:infra` 票。
- 本地还没有「按模块跑」的一条命令。
- 上表的 spec 前缀是 2026-11-10 对着 `e2e/` 目录整理的，新加的 spec 要同步进 `e2e/impact.json`。
