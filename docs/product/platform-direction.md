# 平台方向：自动化交易管理平台 + IDE（2026-12-02 讨论）

这一页整理 2026-12-02 一轮产品讨论的结论与登记下来的工单。**除了标「用户定」的几条，全部是待定**：不要当成已定去做，设计写死在各自的票里之后才派活。跟踪票是 [#2623](https://github.com/XartLab/KATANAview/issues/2623)。

## 一页总结（2026-12-03）

- **定位**：工作台是引擎，自己扩展自己。用户、agent 和我们用同一套接口往上长功能；内置功能也走插件接口。
- **地基**：市场本体（照 Palantir 原语）与插件接口；ATAS 终端、TSP 可视化是长在上面的第一批功能，也是检验接口够不够的样本。
- **先后**：**先搞定 A 股交易**（用户 2026-12-03 定），跟踪在内核 2233admin/k-atana#2722；ATAS 终端与 TSP 三块可视化照旧推进；平台方向与机构借鉴先登记、不抢优先级。
- **参照**：Palantir（对象模型）、开源的 FDC3 / Perspective / Legend（联动、流式表格、本体建模）、商业的 Aladdin、Talos、TT、彭博、Wind 等只学功能。
- **登记的票**：平台方向 #2609 到 #2622，机构借鉴 #2626 到 #2630，跟踪 [#2623](https://github.com/XartLab/KATANAview/issues/2623)。

## 用户定的先后

用户 2026-12-02：先把 **ATAS 式分析终端**做完整，参考成熟产品；然后是 TSP 的看板与市场环境、连板梯队与概念、个股分析三块可视化；算法交易（内核 k-atana）同时推进。平台方向（本体、管理面）先登记，不抢这一轮的优先级。

用户 2026-12-03：**先搞定 A 股的交易**。内核里设计早已定、链条断在引擎调仓策略（k-atana #356，被 #1901 与 #2253 卡住）；招商没有程序化接口，真钱走人工委托通路（k-atana #288，已可开工）。顺序与判据见 2233admin/k-atana#2722。

用户同日把产品说成「一套自动化交易、管理平台、IDE，实验这些东西得有」。

## 定位：工作台是引擎，自己扩展自己

用户 2026-12-03：「本身就是项目作为工作台引擎自己扩展」。KATANA 不是我们一块块把功能做齐的终端，而是一台引擎：用户、agent 和我们自己用同一套接口在它上面长功能。前面的「Blender 式」（2026-10-30）、「一切皆插件」（ADR 0056）、「问一句生成看板」、系统的 RSI 能力，都是这一句的不同侧面。

这条路上成熟的先例：Emacs 绝大部分功能是用它自己的扩展语言写的；Blender 的界面本身由 Python 插件搭成；VS Code 把很多内置功能也做成随包带的扩展。它们共同的一条是**内置功能和第三方走同一套接口**。由此得出三条检验：

1. **内置功能能不能改写成插件。** 我们自己的看板、面板、工具，只用对外公开的插件接口能不能做出来；做不出来，说明引擎缺接口，先补接口，再做功能。
2. **agent 能不能自己长功能。** 一个 agent 只经插件接口与本体（[#2609](https://github.com/XartLab/KATANAview/issues/2609)），能不能生成一块看板、一个工具、一个插件，并存成模板（[#2619](https://github.com/XartLab/KATANAview/issues/2619)）。几百个 agent 并行时（[#2616](https://github.com/XartLab/KATANAview/issues/2616)），长出来的东西走同一条审查与晋级路径。
3. **长出来的东西能不能被验证。** 引擎自己扩展，就得能自己检查：验证原语、血缘（[#2611](https://github.com/XartLab/KATANAview/issues/2611)）是扩展的安全带，不是附属品。

这也改了「先做什么」的读法：本体与插件接口（[#2609](https://github.com/XartLab/KATANAview/issues/2609)、[#2618](https://github.com/XartLab/KATANAview/issues/2618)）是引擎的地基；ATAS 终端、TSP 可视化这些功能，是在地基上长出来的第一批，也是检验接口够不够的样本。

## 判断功能的三层

每个功能先分清属于哪一层（写进设计规范的事见 [#2621](https://github.com/XartLab/KATANAview/issues/2621)）：

| 层 | 是什么 | 例子 |
| --- | --- | --- |
| 原样继承的手势 | 用户已经被别的产品教会的，改了反而跟肌肉记忆作对 | TradingView 的图表手感；OKX 的按成本下单；ATAS 的 DOM 价格轴联动 |
| 可以变异的表达 | 内容照搬，形式换掉 | 复盘吧的盘前、盘中、盘后 |
| 我们自己的想法 | 参考产品里没有、代码重写几遍也会留下来的 | 系统替人承担并行；每个数字带「然后呢」；看到的条件一步变成告警、筛选、回测；工作台是时光机；IDE 加一切皆插件；精密仪器加实验记录本的组织隐喻 |

参考产品清单（TradingView、ATAS、复盘吧、TSP）全是看盘与复盘工具，没有一个是管理平台，所以照它们对齐得越认真，管理面的缺口越不会被发现。

## 怎么想我们做的东西（媒介的角度）

讨论从麦克卢汉「媒介即讯息」开始：一个媒介真正改变的是人的感知和关系，不只是它传了什么内容。落到 KATANA：

- **我们的「讯息」**：用户和行情的关系，从盯盘的人变成监督系统的研究员；系统替人承担并行，吸收预期性焦虑（注意力路由见[架构决策记录](../architecture/adr/README.md) 0057）。
- **后视镜**：新媒介最初的内容总是旧媒介。照 TradingView、ATAS、复盘吧、TSP 做超集是必经阶段，但超集再全，也只会被说「比谁全」；让人记住的是上面「我们自己的想法」那一层。
- **四元律**（增强、淘汰、召回、反转）：增强一个人跨市场、24 小时的研究能力；淘汰盯盘与逐页手翻复盘；召回科学方法与交易员日志；推到极致会反转成两种风险——
  信息过载（抖音式无限下拉的新闻流与「降低预期性焦虑」直接冲突，要么接到注意力路由下面，要么承认是另一种产品），以及自动化自满（系统决定得越多，人越看不懂它在做什么，所以验证与证据原语是这个产品成立的前提）。
- **从现实物品再设计**：调性已经选了「精密仪器 + 实验测量记录单」（2026-11-14），但目前只借了表皮。往下借结构：示波器的**触发**就是「看到条件一步变成告警、回测」；**实验记录本**就是时光机加证据链（每块看板一页记录，每个数字有出处，翻页即回放）；仪器的**固定读数窗**就是换层也不动的通用格。

## 判断收敛的四个问题

一轮头脑风暴之后用这四条挑：

1. 它改变用户和市场的关系，还是只多一个功能？
2. 它降低预期性焦虑吗？
3. 它属于哪一层：继承、变异还是原创？
4. 它是骨架还是血肉？骨架先做。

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

## 除了彭博，还能参考谁（2026-12-03 整理）

按职能分。**开源**一列是能直接拿来用或照搬的；其余只读、量、记出处（AGENTS.md 工作循环第 2 步）。许可读于 2026-12-03，用之前再核一次。

| 职能 | 参照 | 开源 | 学什么 | 用到哪 |
| --- | --- | --- | --- | --- |
| 跨应用联动的标准 | FDC3（FINOS，Apache-2.0） | 是 | 应用之间共享「当前关注的对象」（context）和触发动作（intent）的通用约定，大机构桌面上的研究、交易、OMS 应用靠它联动 | 工作区模块联动（#2447）；本体的对象就是 context 的天然载体（[#2609](https://github.com/XartLab/KATANAview/issues/2609)） |
| 流式透视表与可视化 | Perspective（J.P. Morgan 开源，现属 FINOS / perspective-dev，Apache-2.0） | 是 | WebAssembly 的流式查询引擎 + 可配置透视表，在 J.P. Morgan 内部用于交易员桌面；新版能把视图配置翻成 DuckDB 等外部引擎的查询 | 表格「像电子表格、没设计」的问题；与 DuckLake 数据层对接 |
| 数据建模与治理 | Legend（Goldman Sachs 开源，FINOS） | 是 | 把数据模型当代码管：可视化建模、模型版本化、按模型查询 | 市场本体的建模与版本管理（[#2609](https://github.com/XartLab/KATANAview/issues/2609)） |
| 实时表引擎 | Deephaven（源自 HFT 公司 Walleye，Community License：源码可得，但不许当成服务卖） | 源码可得 | 「活的数据表」：历史与实时同一套查询，as-of join、滚动窗口；表格与图表直接订阅 | 数据层的流式部分、盘中序列 |
| 前中后台一体 | BlackRock Aladdin | 否 | 一套统一的数据语言贯穿投资、运营、风控，省掉系统之间的对账 | 本体与「组合 / sleeve」（[#2615](https://github.com/XartLab/KATANAview/issues/2615)） |
| 机构级加密 EMS | Talos | 否 | 一个界面覆盖现货、期货、永续、期权；执行算法有 TWAP、按成交量比例、Pegged、分时切片、多腿等；预交易到结算全流程 | 执行算法与篮子（2233admin/k-atana#2715）；我们做加密，这是最贴的机构参照 |
| 终端与数据 | LSEG Workspace、FactSet、S&P Capital IQ Pro；国内 Wind、同花顺 iFinD、东方财富 Choice | 否 | 信息组织、检索、函数式命令行；国内三家是 A 股专业用户的习惯 | 个股详情、看板、命令搜索 |
| 期货与订单流交易 | Trading Technologies、CQG、Sierra Chart、Bookmap、Quantower | 否 | 盘口交易手感、订单流 | ATAS 终端模块（[#2560](https://github.com/XartLab/KATANAview/issues/2560)、[#2561](https://github.com/XartLab/KATANAview/issues/2561)） |
| 组合风险与归因 | MSCI Barra、SimCorp Axioma | 否 | 因子风险模型、归因口径 | 归因与风控视图 |
| 家族办公室 | Addepar | 否 | 多账户、多资产的总视图 | 「家族办公室感」（2026-11-21） |

最值得先动手的是三件开源的：FDC3 管联动、Perspective 管流式表格与透视、Legend 管本体建模；它们都出自大机构内部、已经在交易桌面上用过。

## 从机构商业产品学功能（2026-12-03）

商业产品不抄代码，学的是功能。按对我们的价值排序（用户的策略里有套利与对冲、交易以加密为主、要研究宏观框架）：

| 功能 | 学谁 | 我们的形态 | 票 |
| --- | --- | --- | --- |
| 下单前 what-if 与事前合规 | Aladdin | 下单与调仓先出「前后对比」：敞口、集中度、保证金、额度、风控占用；不合规当场拦并说明哪条 | [#2626](https://github.com/XartLab/KATANAview/issues/2626) |
| 价差与多腿交易 | TT Autospreader、Talos 多腿 | 价差是对象，有自己的 K 线、盘口与告警；下价差单由内核管腿间补单 | [#2629](https://github.com/XartLab/KATANAview/issues/2629)、2233admin/k-atana#2715 |
| 交易成本分析（TCA） | Talos、彭博 | 每张委托记到达价，按策略、算法、场所看滑点与成本 | [#2627](https://github.com/XartLab/KATANAview/issues/2627) |
| 积木式拼交易算法 | TT ADL | 拼出来的就是插件，走同一条审查与晋级；不写代码的用户的扩展路 | [#2628](https://github.com/XartLab/KATANAview/issues/2628) |
| 宏观经济数据库与图 | Wind EDB、彭博经济数据 | 宏观序列是本体对象，可检索、叠图、算领先滞后，能挂到推演链白板上 | [#2630](https://github.com/XartLab/KATANAview/issues/2630) |
| 相关功能、深度资料页、函数代码 | 彭博、Wind F9 | 对象视图自动列「相关视图」；个股详情往 F9 的深度长；每个视图有可敲的短代码 | [#2610](https://github.com/XartLab/KATANAview/issues/2610) |
| 因子暴露与风险归因、跨账户总视图 | Barra / Axioma、Addepar | 放在 sleeve 与组合视图里 | [#2615](https://github.com/XartLab/KATANAview/issues/2615) |
| 跨场所聚合与智能路由 | Talos | 内核做，面板看 | 2233admin/k-atana#2715 |

对这些产品功能的描述来自公开资料与通行用法，写规格时逐条对产品页并记读取日期。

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

## 可搬的成熟实现（2026-12-02 核对过许可）

| 用途 | 实现 | 许可 | 用在哪张票 |
| --- | --- | --- | --- |
| 订单流指标（足迹、自适应成交量气泡、冰山检测、成交量分布、CVD） | Flowdepth（Niketion/flowdepth，Flowsurface 的分支，Rust） | GPL-3.0 | [#2560](https://github.com/XartLab/KATANAview/issues/2560) |
| 热力图与成交量分布的数据结构 | Flowsurface（flowsurface-rs/flowsurface，Rust） | GPL-3.0 | [#2560](https://github.com/XartLab/KATANAview/issues/2560)、[#2561](https://github.com/XartLab/KATANAview/issues/2561) |
| 热力图渲染（每列在 GPU 上只栅格化一次，缩小按求和做 mip） | FlowMap（nazmiefearmutcu/flowmap，React + WebGL2） | Apache-2.0 | [#2561](https://github.com/XartLab/KATANAview/issues/2561) |
| 个股关键价位组 | TSP `backend/app/indicators/levels.py`（提交 a8d1ae5） | MIT | [#2572](https://github.com/XartLab/KATANAview/issues/2572) |
| 执行算法（TWAP 以外） | vnpy_algotrading | MIT | 2233admin/k-atana#2715 |
| 插件契约（anywidget）、沙箱金丝雀、Agent 读部件、数据接入契约 | FINOS Workspace（finos-labs/finos-workspace，OpenBB Workspace 的开源版）；逐条见 [学 FINOS Workspace](finos-workspace-study.md) | Apache-2.0 | [#2618](https://github.com/XartLab/KATANAview/issues/2618)、[#2121](https://github.com/XartLab/KATANAview/issues/2121)、[#2196](https://github.com/XartLab/KATANAview/issues/2196) |

GPL-3.0、Apache-2.0、MIT 都与本仓库的 AGPL-3.0 兼容，照搬时文件头写出处与许可，并记进 `THIRD_PARTY_NOTICES.md`（AGENTS.md 工作循环第 2 步）。

## TSP 三块可视化（2026-12-02 按节统计）

| TSP 对齐表的节 | 有 / 总 | 去向 |
| --- | --- | --- |
| 看板与市场环境 | 5 / 29 | [#2167](https://github.com/XartLab/KATANAview/issues/2167)（PR #2376、#2374、#2430、#2506） |
| 连板梯队与概念 | 1 / 18 | [#2167](https://github.com/XartLab/KATANAview/issues/2167) |
| 个股分析 | 5 / 16 | [#2572](https://github.com/XartLab/KATANAview/issues/2572)（PR #2578） |

可视化追不上 TSP 不全是「画得不好」：TSP 的图画的是先算出来的指标（情绪周期、连板梯队、板块强度），我们「指标流水线」一节同日只有 1/8 是「有」。序列没算出来，前端就没东西可画；所以先照 TSP 搬指标算法，再谈画得比它好。

## 算法交易

设计在内核里早就定了（k-atana ADR `2026-10-24-scans-to-engine-via-target-portfolio`，照 LEAN 的分段）：盘后扫描写目标仓位、引擎里一个通用调仓策略执行。目标仓位、Nautilus 回测、TWAP、QMT 网关都已合；断在引擎调仓策略（k-atana #356），它被 A 股费率（#1901，PR #2664）和下单闸迁 Rust 核（#2253）卡住。接通后跟 QMT 比还差：TWAP 以外的执行算法、篮子交易、A 股盘中事件驱动（k-atana #2715）。

面板一侧的问题：QMT 对齐表把「算法交易」判成 0/10，但内核已有 TWAP，说明面板看不到内核的能力（[#2615](https://github.com/XartLab/KATANAview/issues/2615)）。

## 等用户确认

见 [#2621](https://github.com/XartLab/KATANAview/issues/2621)：主会话 2026-12-02 定的三条（每日复盘事件旗的画法、个股分析默认开的价位组、价位在前端算），以及「A 股复盘」与「每日复盘」两个模板重名。确认后记进 [decisions.md](../decisions.md)。
