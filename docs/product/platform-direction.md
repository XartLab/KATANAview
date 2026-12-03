# 平台方向：自动化交易管理平台 + IDE（2026-12-02 讨论）

这一页整理 2026-12-02 一轮产品讨论的结论与登记下来的工单。**除了标「用户定」的几条，全部是待定**：不要当成已定去做，设计写死在各自的票里之后才派活。跟踪票是 [#2623](https://github.com/XartLab/KATANAview/issues/2623)。

## 用户定的先后

用户 2026-12-02：先把 **ATAS 式分析终端**做完整，参考成熟产品；然后是 TSP 的看板与市场环境、连板梯队与概念、个股分析三块可视化；算法交易（内核 k-atana）同时推进。平台方向（本体、管理面）先登记，不抢这一轮的优先级。

用户同日把产品说成「一套自动化交易、管理平台、IDE，实验这些东西得有」。

## 判断功能的三层

每个功能先分清属于哪一层（写进设计规范的事见 [#2621](https://github.com/XartLab/KATANAview/issues/2621)）：

| 层 | 是什么 | 例子 |
| --- | --- | --- |
| 原样继承的手势 | 用户已经被别的产品教会的，改了反而跟肌肉记忆作对 | TradingView 的图表手感；OKX 的按成本下单；ATAS 的 DOM 价格轴联动 |
| 可以变异的表达 | 内容照搬，形式换掉 | 复盘吧的盘前、盘中、盘后 |
| 我们自己的想法 | 参考产品里没有、代码重写几遍也会留下来的 | 系统替人承担并行；每个数字带「然后呢」；看到的条件一步变成告警、筛选、回测；工作台是时光机；IDE 加一切皆插件；精密仪器加实验记录本的组织隐喻 |

参考产品清单（TradingView、ATAS、复盘吧、TSP）全是看盘与复盘工具，没有一个是管理平台，所以照它们对齐得越认真，管理面的缺口越不会被发现。

## 从 Palantir 学什么

依据：yogupro/palantir-gallery（从 Palantir 官方视频抽出的 2737 个界面状态、205 个应用，MIT；截图本身是 Palantir 的版权素材，只研究模式，不进产品与文档站），读于 2026-12-02。

Palantir 的界面很普通（Blueprint 组件库），值钱的是显式的对象模型：几百个应用长在同一套本体上。我们正好相反：看板越做越好看，对象模型散在每块看板自己的代码里。

| 层 | Palantir 的应用 | 我们对应 | 票 |
| --- | --- | --- | --- |
| 数据接入与管线 | Data Connection、Pipeline Builder、Streams、Data Health | 数据层（Parquet、DuckLake）、用户自接数据源、数据健康 | — |
| 本体 | Ontology Manager、Object Explorer、Object Views、Global Branching、Vertex | 市场本体；对象视图；推演分支；交易所仿真 | [#2609](https://github.com/XartLab/KATANAview/issues/2609)、[#2610](https://github.com/XartLab/KATANAview/issues/2610)、[#2617](https://github.com/XartLab/KATANAview/issues/2617) |
| 分析 | Quiver、Contour、Code Workspaces、Notepad | 研究台、实验记录本 | [#2614](https://github.com/XartLab/KATANAview/issues/2614) |
| 模型与 AI | Model Catalog、AIP Logic、AIP Evals、Hivemind、AIP Observability | 策略目录、实验评测、提出与批判 agent、agent 可观测 | [#2614](https://github.com/XartLab/KATANAview/issues/2614)、[#2616](https://github.com/XartLab/KATANAview/issues/2616) |
| 自动化与运行 | Automate、Workflow Lineage | 机器人运行页、血缘 | [#2615](https://github.com/XartLab/KATANAview/issues/2615)、[#2611](https://github.com/XartLab/KATANAview/issues/2611) |
| 应用搭建 | Workshop、OSDK、Marketplace | 工作台搭建、插件 SDK 与市场 | [#2618](https://github.com/XartLab/KATANAview/issues/2618) |
| 运营界面 | 10 个不同客户应用里反复出现的 Alert Inbox | 收件箱、交接班 | [#2613](https://github.com/XartLab/KATANAview/issues/2613) |
| 发布与治理 | Apollo、Control Panel | 策略晋级与回滚、agent 权限 | [#2615](https://github.com/XartLab/KATANAview/issues/2615)、[#2616](https://github.com/XartLab/KATANAview/issues/2616) |

本体照它公开的原语定，不自己发明：Object Type、Link Type、Interface（组件只认接口不认市场）、Object Set（自选、涨停池）、Action Type（带提交前校验）、Writeback（决策写回）。细节在 [#2609](https://github.com/XartLab/KATANAview/issues/2609)。

研究 Palantir 的固定做法：挑它的典型工作流，找到交易场景里的对应，在我们这里像用户一样走一遍，断在哪一步记一个缺口（[#2620](https://github.com/XartLab/KATANAview/issues/2620)）。

## 前端缺口（2026-12-02 按 main 盘点）

按面板代码行数粗估，行数只是代理指标，不等于好不好用：

| 界面 | 现状 |
| --- | --- |
| 看盘：图表、DOM、热图、成交、自选 | 深：图表约 2.9 万行，DOM、热图、自选各约 3 千行 |
| 交班、收件箱、机器人运行（run-center）、交易日志 | 已有 |
| 回测 | 薄：约 336 行，只看单个策略报告 |
| 订单、成交、账户、插件管理 | 薄：各 130 到 230 行 |
| Agent 管理 | 薄：设置里一个 agent 一行，只适合个位数 |
| 实验与假说、策略目录与晋级、通用对象视图、血缘、分布式节点、推演分支 | 没有 |

ATAS X 对齐表按节的完成率（同日统计）：成交带 85%、绘图 68%、图表 50%、Smart DOM 49%、热力图 38%、告警 38%、工作区 34%、交易 30%、模块 23%、指标 13%。足迹图本体扎实，缺的是订单流指标层（[#2560](https://github.com/XartLab/KATANAview/issues/2560)）与 DOM、热力图的深度（[#2561](https://github.com/XartLab/KATANAview/issues/2561)）。

## 算法交易

设计在内核里早就定了（k-atana ADR `2026-10-24-scans-to-engine-via-target-portfolio`，照 LEAN 的分段）：盘后扫描写目标仓位、引擎里一个通用调仓策略执行。目标仓位、Nautilus 回测、TWAP、QMT 网关都已合；断在引擎调仓策略（k-atana #356），它被 A 股费率（#1901，PR #2664）和下单闸迁 Rust 核（#2253）卡住。接通后跟 QMT 比还差：TWAP 以外的执行算法、篮子交易、A 股盘中事件驱动（k-atana #2715）。

面板一侧的问题：QMT 对齐表把「算法交易」判成 0/10，但内核已有 TWAP，说明面板看不到内核的能力（[#2615](https://github.com/XartLab/KATANAview/issues/2615)）。

## 等用户确认

见 [#2621](https://github.com/XartLab/KATANAview/issues/2621)：主会话 2026-12-02 定的三条（每日复盘事件旗的画法、个股分析默认开的价位组、价位在前端算），以及「A 股复盘」与「每日复盘」两个模板重名。确认后记进 [decisions.md](../decisions.md)。
