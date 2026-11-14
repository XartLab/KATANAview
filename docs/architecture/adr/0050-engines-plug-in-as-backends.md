# 0050 — 引擎是接进来的后端：照 OpenBB 的自定义后端，后端声明数据集、应用与运行，工作台不认具体引擎

**状态：** 提议中 · **来源：** 用户 2026-11-14：先定「KATANA 是 TSP 与 DSA 的超集」（[decisions.md](../../decisions.md) 同日），又补「但是我们仓库得解耦，对齐商业项目，还是我们说的那几个（OpenBB、TV、ATAS），方向还是没变，UX 设计得更合理」。
下面的拆法是主会话照参照提的，用户没逐条确认。扩展 [0030](./0030-data-panels-are-analysis-tools.md)（数据集契约）、[0037](./0037-workbench-is-a-host.md)（工作台是宿主）、[0038](./0038-agents-are-deployed-separately-and-connect-by-protocol.md)（Agent 经协议接入），不另起格式。

## 背景

超集决定把扫描选股、回测、因子、信号后验、每日报告、全市场告警这些引擎放进内核 k-atana。照这个直接做，最省事的写法是面板直接调 k-atana 的 verb：
面板里写死「运行回测 = 调 `backtest.run`」，报告页写死读 k-atana 的产物目录。这样做两个仓库就绑死了：

- KATANAview 是开源的，没装 k-atana 的人什么也用不了；换一个引擎（用户自己的、Nautilus、VBT、别家）要改面板代码。
- k-atana 改一个 verb 的形状，面板跟着坏；两边的发版绑在一起。
- 已有的决定都朝相反方向：内核跟开源面板不强绑（用户 2026-10-31），0037「外部引擎、Agent、数据源是接进来，不是跳过去」，0038「Agent 自己部署，经协议接」。

OpenBB Workspace 解决的是同一个问题（2026-11-14 读）：前端不带任何数据与分析，后端（OpenBB 自己的或用户的）在固定路径上发三份声明，前端照声明画。

| 声明 | OpenBB 的做法 | 出处 |
| --- | --- | --- |
| 部件 | `widgets.json`：每个部件的 endpoint、参数、类型（表、图、读数、Markdown 等） | [widgets.json](https://docs.openbb.co/workspace/developers/json-specs/widgets-json-reference)，0030 已借 |
| 应用 | `apps.json`：页签与布局（只按 id 引用部件）、共享参数的组、给 Agent 的提示词库、默认 Agent、要连的 MCP 服务 | [apps.json](https://docs.openbb.co/workspace/developers/json-specs/apps-json-reference) |
| Agent | `agents.json`：查询入口、是否流式、要不要拿到「选中的部件」与「整个看板的部件」当上下文 | [agents.json](https://docs.openbb.co/workspace/developers/json-specs/agents-json-reference) |

OpenBB 的应用是「已经连好参数、带提示词与默认 Agent 的起点」，点开就变成一个能再改的看板（[Apps](https://docs.openbb.co/workspace/analysts/apps)）。

我们已经有其中的大半：0030 的数据集契约（编号、参数 Schema、输出字段、`asOf` / `availableAt`、来源）、0011 的工具定义、0001 的工作区模板、0038 的 Agent 协议、本机服务的连接列表。
缺的是：后端怎么告诉工作台「我能跑什么」（回测、扫描、报告这种有进度、有产物的运行），和「我建议怎么摆」（应用）。

## 决定

1. **引擎后端是一种连接。** 连接列表里多一类「引擎」，跟交易所、数据源、Agent 并列，归本机服务管（2026-11-07「连接列表归本机服务」）：填地址与 token，key 只在服务里。
   工作台不认识 k-atana，只认识这一类连接；k-atana 是第一个实现，别的引擎照同一份规格接。
2. **后端发四份声明。** 前三份照 OpenBB，第四份是我们加的：
   - **数据集**：就是 0030 / 0044 的数据集契约，不另起。信号、后验统计、扫描结果、回测结果、报告都是数据集（报告是一张带 Markdown 字段的表）。
   - **工具**：0011 的工具定义，后端可以随数据集发一批建议的工具，进「+ 新小部件」的列表，标明来自哪个后端。
   - **应用**：照 `apps.json`：页签、布局（只引用工具 id）、共享参数组（落到我们的联动通道：品种、周期、交易日、板块）、提示词库、默认 Agent。打开应用 = 照它建一个工作区（0001），之后就是用户自己的工作区。
   - **运行**：OpenBB 没有，我们要。每种运行登记编号、参数 Schema、产出哪些数据集；发起后回一个 run id，进度按 SSE 推，刷新页面按 run id 接着看，能取消。回测、扫描、挖掘、报告生成都是运行。
3. **规格归 KATANAview，带一致性套件。** 照 OpenBB 自己定规格、后端来实现：四份声明的 JSON Schema 放在 KATANAview 的一个包里、带版本，加一套一致性测试（同 0044 的做法）。
   k-atana 在自己仓库里写一个适配器（在 `surface/` 的 bridge 旁边）把 verb 映射成这四份声明，钉住规格版本，过一致性套件。**两个仓库互不引入代码**，只共享规格版本号。
4. **没接引擎时照常能用。** 0037 第 4 条：行情、图表、自选、价格告警、下单、台账都不依赖引擎后端；要引擎的格子写「未连接引擎」或「这个引擎不提供 X」，不画假数据（0005）。
5. **Agent 拿格子当上下文。** 照 OpenBB 的 `widget-dashboard-select` / `widget-dashboard-search`：对话时选中的格子是主上下文，同一工作区的其余格子是次上下文，Agent 经数据集拿数，回答里的数都能点回那条记录（0043）。
6. **界面照商业参照，不照 TSP、DSA 的页面。** TSP、DSA 只当功能清单（[TSP 对齐表](../../parity/tsp.md)、[DSA 对齐表](../../parity/dsa.md)）。每个功能落进参照产品里对应的位置：功能底账仍是 ATAS，看盘、筛选、告警、策略测试照 TradingView，看板、应用、Agent 上下文照 OpenBB，面板照 OpenMarket（产品底线，decisions.md 2026-10-26）。
   TSP 那种「一个功能一页、19 页」、DSA 那种「首页三视图」都不照搬；它们的功能拆进格子、应用与对话框。对照表写在 #1642 的超集规格里。

## 后果与取舍

- 比直接调 verb 多一层：k-atana 要维护一个适配器，规格升级时两边各走一个 PR。换来的是：开源用户不装 k-atana 也能接自己的引擎，k-atana 改内部形状不碰面板。
- 「运行」这份声明是我们自己的，没有现成规格可抄。先照 OpenBB 部件端点的形状（HTTP + JSON Schema 参数）加 SSE 进度，跟 0038 的流式一致；以后有通用标准再换。
- 应用是起点不是锁：打开后就是普通工作区，后端更新应用不改用户已经建好的工作区。
- OpenBB 的列定义基本是 AG Grid 的方言，0030 已决定不照搬；部件仍用我们自己的视图目录。

## 不变量

- KATANAview 的代码里不出现 k-atana 的 verb 名、路径或产物格式；k-atana 的代码里不出现 KATANAview 的模块。只有规格版本号是共享的。
- 任何引擎后端都经本机服务接入，浏览器不直连后端，key 不出服务。
- 引擎后端不经网关就下不了单：后端的运行只产出数据集与建议；要下单的走 0006 的唯一网关与 0018 的 guard。
- 没有引擎后端时，不依赖引擎的功能一个不少。
