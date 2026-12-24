# KatanaConsole 文档

KatanaConsole 是 KATANAview 的前端（KATANAview 是 OpenAlice 的交易面板）：市场连接、图表、面板设置、存取工作区放在一个应用里。
功能以 ATAS 为底账，交互与布局照 TradingView / OpenMarket，外观照 KATANA 组件卡。

## 一个心智模型

> **面板只声明自己的 schema 和主体；对面板的任何修改都经同一个控制器（`controller.panelAction`），不管来自界面还是 Agent。**

应用内依赖只往下走（箭头指向被依赖的一层）：

```mermaid
flowchart TB
  entry["router / main<br/>入口"] --> shell["shell<br/>顶栏、菜单、对话框、品种搜索"]
  shell --> agent["agent<br/>window.katana"]
  agent --> workspace["workspace<br/>工作区模型、布局、store、承载面板的画布"]
  workspace --> panels["panels<br/>目录、注册表、kit（面板契约）、各面板"]
  panels --> analysis["analysis<br/>分析组件：A2UI 目录、平台函数、渲染"]
  panels --> ui["ui<br/>组件卡的实现"]
  panels --> ledger["ledger<br/>交易台账在浏览器里的部分：IndexedDB、CSV<br/>纯核心在 @katanaview/ledger"]
  panels --> connections["connections<br/>数据源与品种目录"]
  ledger --> connections
  analysis --> ui
  analysis --> connections
  ui --> styles["styles<br/>token、动效曲线、样式表"]
  panels --> pkg["@katanaview/market → @katanaview/chart"]
  panels --> core["@katanaview/execution → @katanaview/ledger<br/>网关与台账的纯核心"]
```

面板跟宿主只经 `panels/kit/host.ts` 的 `PanelHost`（读个人偏好、改自选与告警、读与改交易台账、看见并改别的面板）和 `ctx.dispatch` 打交道。规则写成检查，
违反即门禁红，见 [边界与不变量](architecture/boundaries.md)。

## 文档怎么组织

- **产品**：[产品设计](product/README.md)，已对齐的规格：要做什么、为什么、先做哪一段；没定的在它最后的「待定」。
- **平台方向**：[平台方向](product/platform-direction.md)，2026-12-02 讨论登记的方向与工单（全部待定），跟踪票 #2623。
- **机构职能矩阵**：[机构职能矩阵](product/institutional-map.md)，机构级工作台的职能 × 设计卡 × 票；逐行对彭博终端与迅投的功能见[机构级对齐表](parity/institutional.md)。
- **补全计划**：[补全计划与发布闸](product/completion-plan.md)，把「补全」变成有限、可度量的清单：12 条流程、UX 逻辑文档、里程碑和发布闸（已批准）。
- **使用**：[上手](user/getting-started.md) · [交易表](user/trade-tables.md) · [追踪一笔单](user/trace-an-order.md) · [再平衡台](user/rebalance-desk.md) · [交易日志](user/trading-journal.md) · [币安公开行情](user/binance-public-data.md) · [A 股公开数据](user/ashare-public-data.md) · [A 股面板口径](user/ashare-metrics.md) · [A 股交易：QMT 桥](user/qmt-bridge.md) · [经济日历](user/economic-calendar.md) · [扩展](user/extensions.md) · [按配置接的数据源](user/custom-data-sources.md) · [回放交易](user/replay-trading.md) · [模拟盘](user/paper-trading.md) · [风险限额](user/risk-limits.md) · [外部引擎](user/engine.md) · [多窗口](user/multi-window.md) · [Agent 接口](user/agent-interface.md) · [Agent 权限](user/agent-permissions.md) · [分析组件](user/analysis-components.md) · [Agent 写稿](user/agent-briefs.md) · [筛选器](user/screener.md) · [脚本扫描与策略报告](user/script-scan.md) · [跑马灯](user/ticker-tape.md) · [多股分时](user/multi-minute.md) · [A 股异动提醒](user/ashare-watch.md) · [外部小组件](user/external-widgets.md) · [翻译页](user/translations.md) · [导入与备份](user/backup-import.md)
- **架构**：[总览](architecture/overview.md) · [功能分层与模块](architecture/modules.md) · [本机服务与桌面外壳](architecture/local-service.md) · [隐式状态机清单与治理策略](architecture/state-machines.md) · [交易账户与网关](architecture/trading/README.md) · [边界与不变量](architecture/boundaries.md) · [架构决策记录](architecture/adr/README.md)
- **设计**：[提示音](design/sound.md)（一套四级的声音、规则与参数） · [主题、玻璃与排版](design/themes.md)（Console / Graphite 两个主题、色板、玻璃、圆角与 Apple 排版的参数） · [字号、字体与间距](design/typography.md)（字号表、字体角色表、间距刻度与左右对齐线、排版检查） · [设计稿存档](../design/katana-console/README.md)（KATANA Console 设计系统：105 张组件卡、游戏感、控制室签名元素，2026-10-03 快照）
- **贡献**：[环境](contributing/setup.md) · [工作流程](contributing/workflow.md) · [测试](contributing/testing.md) · [数据体检](contributing/data-check.md) · [扩展包命令](contributing/packs.md) · [本地 CI（门禁以本机为准）](contributing/local-ci.md) · [项目总览](projects.md) · [在自托管 runner 上跑 CI](contributing/ci-runner.md) · [用 k3s 和 ARC 跑 runner（验证）](contributing/ci-runner-arc.md) ·
  [代码规范](contributing/code-style.md) · [包规范](contributing/packages.md) · [加一个面板](contributing/adding-a-panel.md) · [单独开发一个组件](contributing/component-workbench.md) · [桌面外壳与本机服务](contributing/desktop.md) · [界面文案与国际化](contributing/i18n.md)
- **给 Agent**：[问题跟踪](agents/issue-tracker.md) · [分流标签](agents/triage-labels.md) · [领域文档](agents/domain.md)，mattpocock/skills 的技能照这几页办事（见 `AGENTS.md` 的 Agent skills 一节）。
- **决定记录**：[decisions.md](decisions.md)，按时间记用户确认过的决定（产品、设计、工程都在里面）；架构上的决定另外写成决策记录。
- **路线**：[roadmap.md](roadmap.md)，接下来按什么顺序做什么。
- **A 股参照资料**：[A 股看盘与复盘](product/ard/08-ashare.md)，复盘吧（站点已用不了）的全部页面、287 个组件与口径，TSP 的功能与公式地图。
- **功能对齐**：[对齐表](parity/README.md)，ATAS X、TradingView 图表、OpenMarket 的功能逐项对我们，缺口按工作包跟踪。
- **图表引擎**：[packages/chart/docs](../packages/chart/docs/index.md)。

## 阅读路线

- 「我要跑起来看看」→ [上手](user/getting-started.md)
- 「我要看真实的币安行情」→ [币安公开行情](user/binance-public-data.md)
- 「我要看 A 股」→ [A 股公开数据](user/ashare-public-data.md)
- 「我要用我电脑上通达信下好的数据」→ [本地通达信](user/tdx-local.md)
- 「我要看今天有什么数据公布」→ [经济日历](user/economic-calendar.md)
- 「我要让 Agent 读状态、改面板」→ [Agent 接口](user/agent-interface.md)
- 「我要写或看懂一个分析组件」→ [分析组件](user/analysis-components.md)
- 「我要让 Agent 写早报、复盘和明日验证」→ [Agent 写稿](user/agent-briefs.md)
- 「我要加一个面板」→ [加一个面板](contributing/adding-a-panel.md)
- 「我只改一个组件，不想每次重载整个应用」→ [单独开发一个组件](contributing/component-workbench.md)
- 「我要跑桌面版、或让界面连本机服务」→ [桌面外壳与本机服务（开发）](contributing/desktop.md)，原理看 [本机服务与桌面外壳](architecture/local-service.md)
- 「我要弄懂一笔单从哪进、谁管风控、账户和券商 / 交易所怎么接、和 ATAS 比借了什么」→ [交易账户与网关](architecture/trading/README.md)，先看[总览](architecture/trading/overview.md)的那张图
- 「我要弄懂各层能做什么」→ [总览](architecture/overview.md)，再看 [边界与不变量](architecture/boundaries.md)
- 「我要改图表」→ [图表文档](../packages/chart/docs/index.md)
- 「我要知道接下来做什么」→ [产品设计的路线](product/README.md#路线)，功能缺口看 [对齐表](parity/README.md)；旧的工程清单是 [路线](roadmap.md)
- 「我要提交代码」→ [环境](contributing/setup.md)，再看 [工作流程](contributing/workflow.md)
