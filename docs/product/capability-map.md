# 量化工作台能力地图

2026-11-15 主会话审定，用户方向见 [decisions.md](../decisions.md) 同日条目。起草于同日，不改产品代码。

## 0. 怎么读、读了什么

- 用户 2026-11-15：核心是先能跑通研究、盯盘，以及让交易机器人和我们的算法下单我们看得到（解决数据可视化）；要支持 L2 级别的多维度交易；市场是 A 股、美股、加密，三个都有 API；whalesclaw 补 A 股、情绪类数据和 X 上的一些东西；之前调研过的都要用上。
- 本地材料：KATANAview origin/main（`docs/parity/` 五张表、`docs/product/README.md`、`src/panels/` 目录、`packages/service`、`packages/market`）；issues #1988、#1823–#1827、#1816–#1822、#1642、#1952、#1961、#1720；KatanaUI origin/main 的 `packages/react/src`、`docs/coverage.md`，issues #11、#22、#35–#45；`/home/claude/out/` 下 board-parity.md、tv-convenience.md、kaipanla-gap.md。
- 外部补查（读取日期都是 2026-11-15）：Bookmap 功能页与 Stops & Icebergs 文章；Hummingbot `status`、`history` 文档；NinjaTrader 8 Strategies 页签与 Trade Performance 帮助页；Grafana Alerting 基础页；TradingView 告警帮助页；OpenBB Workspace 文档；Databento schemas；Alpaca 股票与加密实时数据页；QuantConnect 实盘结果页；NautilusTrader 概念总览；FreqUI 文档；MLflow 模型注册页。出处 URL 列在文末。
- TradingView 的形态、策略、深度回测、Pine Screener 做法来自主会话 2026-11-15 的转述（帮助中心），我没有重读；本地 `docs/parity/tradingview.md` 第 8.1、8.6 节有对应行。
- 「现状」按代码与文档读出来，**没有跑浏览器**。ATAS、TV 对齐表的状态是 2026-10-09 判定的，之后 OKX 下单通道、对账等有变化，凡引用旧表且可能过时的标「旧表」。
- 优先级：P0 = 研究、盯盘、机器人与算法单可见（用户 2026-11-15 的核心）；P1 = 紧接着；P2 = 以后。
- 用户 2026-11-15 06:27 补充：TradingView 只做到指标与告警驱动的交易，没有机器人自动交易、盯盘监控、高频，也没有「实验 → 模拟 → 实盘」的研究流程。所以第 3 层的研究流程（指标、标记、扫描除外）、第 4、5 层以下面这些为参照：QuantConnect（实盘看板）、NautilusTrader（回测与实盘同一套引擎）、Hummingbot、Freqtrade 的 FreqUI、NinjaTrader（Strategies 页签）、ATAS 与 Bookmap（L2 盯盘）、Grafana 类运维、MLflow 的「运行记录 → 版本 → 晋级」；本地设计稿的 DeploymentBoard（`design/katana-console/project/components/DeploymentBoard`，README 第 160 行：research → paper → live → retired 看板，拖卡推进走核心确认框）。TradingView 只用于图上交互、告警动作、报告版式。
- 用户 2026-11-15 06:26 补充：蜡烛形态、波浪、缠论、海龟、打板、均线回踩那类固定策略清单不做成功能菜单，学 TradingView：形态是指标，策略是脚本，加到图上出报告，脚本能扫一批品种，条件能挂告警；那些策略只当示例脚本与预设。第 3 层按此写。

## 1. 结论

### 1.1 一句话

行情与 L2 这一层，加密已经比较完整（盘口梯、热力图、成交带、强平、统计面板都在），美股没有行情适配器，A 股只有公开的五档快照；最大的缺口不在「看盘」，而在「机器人和算法单跑得对不对、每一笔去了哪、跟交易所对不对得上、出事了谁来叫我」：KatanaUI 里 `SystemMonitor`、`DecisionQueue`、`StrategyReport` 三个件已经做了，应用里还没接真实数据；对账面板（#1952）、永续对账（#1961）、服务端告警与通知渠道（#731–733、#1720 模块 A）都还开着。

### 1.2 P0 清单（一行一项）

1. 机器人与连接健康面板接真数据：连接六维状态、实例状态与额度条、延迟分布、错误率、事件流（`SystemMonitor` 接 run-center 与服务）。
2. 订单全链路追踪：意图 → 网关判定 → 场所回报 → 成交 → 台账 → 图上标记，一键从盈亏数字或图上标记点进去。
3. 对账面板（#1952）与永续成交对账（#1961：服务带基础币数量）。
4. 一键全停与停机结果清单（撤了哪些单、留着哪些仓）加风控额度总览。
5. 告警服务端判定（#731–733）加通知渠道（Telegram、Webhook、飞书；邮件待定）加「只在要人处理时打扰」的分级与静默规则。
6. 研究工作流打通：脚本（指标 / 策略）→ 图上标记（图表包 series markers，#1820）→ 策略报告（`StrategyReport`）→ 脚本扫一批品种 → 脚本条件挂告警。
7. 算法单可见：父单与子单的树、进度、与到达价的滑点（执行质量），先显示，再谈创建。
8. 加密 L2 衍生品维度补齐：资金费率、持仓量、强平的历史序列叠到图与盘口上（现在只有当前值与实时强平流）。
9. 美股行情与交易适配器（Alpaca 之类，用户已有 API）：L1 成交与报价、K 线；L2 深度单列 P1。
10. A 股看板接线（#1988 第 3.1 节十二项：只差接线）加五档快照进盘口梯；盘前、盘中、盘后三张模板。
11. 决策队列接真实建议源（Agent 提的单与参数调整，接受按住确认）。
12. 研究 → 模拟 → 实盘的运行记录与晋级看板（`DeploymentBoard`，只做看与门，不做引擎）：每个候选的运行记录、对比、过门进下一列、实盘与回测偏离。
13. 工作区基本盘：联动组、三张市场模板、面板「来源行与数据时点」，让三个市场一屏看得清数据是否新鲜。

### 1.3 主会话已定（2026-11-15）

1. **脚本策略不建新引擎。** wasm 运行时（0036）出意图序列（进、出、数量），用 `packages/execution` 现有回放撮合（`matching.ts`、`replay-venue.ts`）成交，报告走 KatanaUI `StrategyReport`；外部引擎（Nautilus 等）的结果包（k-atana #231）并列显示。这是对产品稿「不建回测引擎」的落实方式，不是推翻：撮合是现成的，没有新引擎。
2. **策略接口（进出场、持仓、意图）在 M3 规格里另写决定。** 0036 只讲指标脚本，`src/analysis` 下脚本实现我没有逐文件读（待核对）。
3. **Pine Screener 改为要做。** `docs/parity/tradingview.md` 8.1 第 4 行改「没有」并指向 M3。
4. **晋级看板只做「过门才能挂实盘」与各列可见**，不做排行与市场。
5. **KOL / X 信号只做公开展示**（#1820 已定），不做跟单；X 的取数合法性与成本见 3.6 节。

**待用户定的只剩一条：** A 股 L2（QMT 十档逐笔，Level2 权限，见 `qmt.md` K15）是否付费开通。

## 2. 三个市场的数据前提（总表）

「读到」指在代码或文档里确认过；「待核对」指没有一手出处。

| 数据 | 加密（币安、OKX） | 美股 | A 股 |
| --- | --- | --- | --- |
| L1 行情（报价、成交） | 有：币安现货与 U 本位永续，OKX 现货与永续，公开接口，不用 key（`packages/service/src/exchanges/binance`、`okx`） | 没有适配器：`exchanges/` 下只有 `nasdaq`（经济日历，不是行情）；Alpaca 有 trades、quotes、bars 流，IEX 与 SIP 两种数据源（Alpaca 实时股票数据页，2026-11-15 读） | 有：新浪、腾讯、东财公开数据（`exchanges/ashare`），快照轮询，不是交易所推送 |
| L2 深度快照与增量 | 有：币安 `@depth@100ms` 差量流加 REST 快照对齐（`binance/depth.ts`、`book-sync.ts`）；OKX `books` 通道 400 档，带序号与校验和（`okx/depth.ts`） | Alpaca 股票那页没提深度，不能当作有；Alpaca 加密流有 `orderbooks`（快照 `r: true` 加增量，数量 0 即删档）；股票 L2 需另找：Databento 的 MBP-10 是 L2，MBO 是 L3（Databento schemas 页，2026-11-15 读），价格与权限待核对 | 公开源只有五档（腾讯快照，`ashare/index.ts` 注释写明「这一版还没接订单簿」）；十档需 QMT 的 L2 权限（`qmt.md` K15：十档、逐笔委托、逐笔成交，要 L2 权限；价格待核对） |
| 逐笔成交 | 有：币安 aggTrades，OKX 成交 | Alpaca trades 流；Databento trades | 公开源没有（`ashare/index.ts`：逐笔没接）；QMT L2 权限里有逐笔成交 |
| 逐单（MBO，L3） | 没有（两家交易所只给按价位聚合）；Bookmap 的 Stops & Icebergs 要 MBO 数据，用 CME、Rithmic 这类源，加密不满足（Bookmap 文章，2026-11-15 读） | Databento MBO 有，付费，待核对 | 没有 |
| 资金费率 | 有当前值（币安 `tickers.ts` 的 `fundingRate`，OKX 接口）；历史序列没接，待核对各家历史接口 | 不适用 | 不适用 |
| 持仓量（OI） | 有当前值（币安 `openInterest` 路径、OKX `openInterest()`）；ATAS 的 OI 指标要历史，旧表标「等后端」（#903） | 期货才有；Databento statistics 有 OI | 期指持仓（中金所 CSV，本机实测能取，没接，见 board-parity F46） |
| 强平 | 有实时流，无历史：币安 `forceOrder` 同品种每秒最多一笔（`binance/liquidations.ts` 注释），OKX `liquidation-orders` 只能按产品类型订（`okx/liquidations.ts`）；已有面板「成交与强平」 | 不适用 | 不适用（爆仓类数据无） |
| 账户与下单 | OKX：模拟盘经网关（ADR 0048），有账户流与下单；币安：只读行情，账户未接（待核对） | 没有 | QMT 桥有 venue 与管理器（`exchanges/qmt`），尚未跑通实盘（#1642 开着） |
| 情绪与题材 | 加密情绪卡：指标待定（#1826） | CNN 恐惧贪婪、VIX、AAII、NAAIM：源未定（#1818/#1825） | 涨停池、龙虎榜、板块、情绪（东财公开，`cn.*` 数据集已有 20 多个） |
| 新闻、公告 | 经接口进，不内置爬虫（2026-11-09 已定） | 同左 | `cn.news` 三家快讯（金十、财联社、东方财富）归并，`cn.keyNews` 再并进巨潮公告 |

## 3. 六层能力表

列：项 ｜ 成熟参照怎么做 ｜ 我们现状 ｜ 数据前提 ｜ 优先级。「我们现状」里：有 / 部分 / 没有；括号是落点。

### 3.1 第 1 层：行情与 L2

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 盘口梯（DOM） | ATAS Smart DOM：旧表第 5 节 73 行，买卖量、价位合并、点价下单、挂单增减、我的挂单、盈亏列；Bookmap 的 Current Order Book（Bookmap 功能页） | 部分（KATANAview `src/panels/dom`）：买卖量、价位合并、增减、我的挂单有；排队位置、Notes、Rolling Footprint、Sessions 没有（旧表） | 加密 L2 有；A 股五档快照；美股要 L2 源 | P0 保持，A 股五档接入 P0 |
| 深度热力图 | Bookmap Liquidity Heatmap：限价挂单随时间的热力（Bookmap 功能页）；ATAS Heatmap 模块（旧表第 9 节 34 行） | 独立面板（`src/panels/heatmap`，2D 与 3D，GPU 层）与主图「订单簿热力」（`src/panels/chart/hud/book-heat.ts`，历史与实时盘口）；DOM 内嵌仍缺 | 加密 L2 有，需持续存盘口历史（现为内存）待核对 | P1 |
| 深度曲线、订单簿 Delta、流动性与成交量统计 | ATAS DOM Pressure、Delta Divergence 小组件（旧表 34、35 行，没有） | 有（`depth-chart`、`book-delta`、`liquidity-stats`、`volume-stats`、`market-stats`） | 加密有 | 已有 |
| 成交带 | ATAS Smart Tape、Bid/Ask Tape、All Prices（旧表第 6 节 47 行，40 有） | 有（`tape`、`bid-ask-tape`、`all-prices`） | 加密有；A 股要逐笔（QMT L2） | 已有；A 股 P1 |
| 足迹图与订单流指标 | ATAS Footprint 全套；Delta、CVD、Cluster Statistic 等（旧表 3.1） | 部分：足迹设置全有，缺 Filters、快选条、Cluster Search（#861）、告警（#831）、放大镜 | 加密逐笔有 | P1 |
| 盘口告警与盘口强度 | ATAS Order Book Alerts、DOM Power、DOM Strength（旧表 3.2 第 3、4、7 行，没有，#895） | 没有，指标库有入口无算法 | 加密 L2 有 | P1 |
| 逐单盘口与冰山、止损链、扫单追踪 | Bookmap Stops & Icebergs Tracker、Market Pulse（需 MBO）；ATAS Icebergs/Stops/Sweeps Tracker（需 MBO，旧表 14 节） | 没有 | 需 MBO，三个市场当前都没有这种数据源 | P2（数据不到不做，写「等数据」，不当作缺功能挂着） |
| 资金费率、持仓量、强平叠加 | ATAS OI 系列指标（旧表 3.1 第 26–28 行）；Bookmap 无此项（页面没写，待核对） | 部分：自选/品种详情有当前资金费率与 OI；强平有面板；历史序列与图上叠加没有 | 币安、OKX 当前值有；历史接口待核对 | P0 |
| 连接与行情新鲜度 | 本地 `product/README.md`「连接能力」：行情、深度、交易、合约、保护单、恢复六维，分开显示 | 部分（`src/shell/connections/ConnectionList.tsx`，延迟与今日拉取量没有；KatanaUI `UptimeBars` 已有） | 服务有连接状态 | P0（并入第 5 层健康面板） |
| 美股 L1 行情适配器 | Alpaca trades/quotes/bars，IEX 或 SIP（Alpaca 页） | 没有适配器 | 用户已有 Alpaca 类 API（用户 2026-11-15 述） | P0 |
| 美股 L2 | Databento MBP-10 是 L2（schemas 页）；Alpaca 股票页未见 | 没有 | 待核对价格与权限 | P1 |
| A 股五档与封单 | 开盘啦、TSP 用五档修正封板真假（`tsp.md` L06–L08） | 没有（旧表「等后端」）；腾讯快照有五档 | 公开快照 | P0 接盘口梯，封单预警 P1 |
| A 股十档、逐笔 | QMT xtquant Level2：十档、逐笔委托、逐笔成交，需权限（`qmt.md` K15）；委托队列排名 `get_order_rank` 需投研版（K20） | 没有 | QMT L2 权限，价格待核对 | P1，等用户开权限 |
| 竞价（09:15–09:25） | 开盘啦竞价板块与委买，复盘吧竞价快照（#1822） | 没有（`cn.auction` 没有，#632） | 本机在竞价时段自存快照 | P1 |

### 3.2 第 2 层：多维度分析

「多维度」在这里指同一个标的或一组标的，把盘口、成交、衍生品、跨市场、情绪放到同一时间轴上看。

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 图上多层叠加（足迹、热力、OI、资金费率、强平、成交标记） | ATAS 图表叠加；TradingView 指标叠加 | 部分：足迹、成交标记有；OI、资金费率、强平没叠上图 | 同 3.1 | P0（与第 1 层衍生品项合做） |
| 跨品种比值、价差、相关、观察组 | #1720 模块 C：观察组、相关系数、比值、价差、整体 / 同国 / 同行业读法；TradingView 的比值写法 SPY/GLD；ATAS 无 | 没有（#854 开着；品种搜索认写法但不出结果） | 各品种 L1 | P1 |
| 跨所价差与基差 | 常见套利监控；Hummingbot 有跨所策略（本次没读到文档，待核对） | 没有 | 币安、OKX 同品种 L1 与资金费率 | P2 |
| 市场宽度与热力图 | TradingView 热力图（用户 2026-11-15 称赞）；开盘啦、TSP 的涨跌分布 | 部分：KatanaUI `MarketHeatmap` 有；应用里 A 股工具用自带树图，未换（#1988 缺口 2）；加密、美股没接（#1821 等后端） | A 股 `cn.snapshot` 有；其他市场要全市场 L1 | P0（A 股接线），其余 P1 |
| 情绪与全球情绪 | whalesclaw 全球情绪卡（CNN 恐惧贪婪、VIX、金油比、AAII、NAAIM、加密）；开盘啦市场情绪 | 部分：`cn.sentiment` 有，日序列没有；全球情绪没有（#1818/#1825 源未定）；KatanaUI `MetricCard` 有 | A 股东财有；全球情绪源待定 | P1 |
| A 股涨停生态与题材 | 开盘啦涨停天梯、题材库、板块强度；淘股吧题材淘金；TSP 梯队（board-parity F10–F20） | 部分：数据集齐，画法差：`LimitLadder` 在 KatanaUI 已有，应用未接（#1988 缺口 1–4）；板块强度、题材热度矩阵没有 | 已有 `cn.*` | P0 接线，板块强度 P1 |
| 技术评级 | TradingView 技术评级仪表；whalesclaw 四组因子（#1816） | 部分：KatanaUI `TechnicalRating` 有；合成公式待定 | 图表包指标 | P1 |
| 新闻、公告、经济日历 | TradingView News Flow、Economic Calendar；whalesclaw 实时新闻 | 部分：`NewsFeed`、`EventCalendar` 件有；经济日历有 Nasdaq 适配（`exchanges/nasdaq`，重要度是我们自分的）；新闻单源；公告没有 | Nasdaq 日历可取；新闻授权待定（#1819） | P1 |
| X 与 KOL 公开信号 | whalesclaw KOL 信号页（62 个港美股信号源，#1820）；TradingView 的观点标记 | 没有（缺图表包 series markers） | 见 3.6 | P1 |
| 宏观研究面板（地缘与国内利益结构 → 货币与信用流向 → 利润再分配 → 资产定价） | 彭博、OpenBB 的研究工作区；本地设计：KatanaUI #43 `HypothesisLedger`（已做）、#44 `TransmissionChain`、#45 `FlowSankey` 与 `VintageSeries`（开着） | 部分：件一半有，面板与数据接线没有 | 宏观序列要按发布时间存（point-in-time，#45）；源未定 | P1（用户 2026-11-15 提的，但不在核心 P0 之内） |

### 3.3 第 3 层：研究与回测（按 TradingView 工作流）

流程：**脚本（指标 / 策略）→ 图上标记 → 策略报告 → 脚本扫一批品种 → 脚本条件挂告警。** 形态识别（蜡烛形态、波浪、头肩等）是指标，不是菜单；用户 2026-11-15 说的那 25 种「策略」只作示例脚本与预设，不进界面结构。

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 脚本运行时与编辑器 | TradingView Pine 脚本，加到图上就出结果；OpenMarket wrun（本地 ADR 0036：AssemblyScript 编译成 WASM，Worker 里按根调用） | 部分：指标脚本运行时有（0036，声明里的输出词按 #1139 分批扩）；`editor` 面板有目录项；Agent 写脚本经声明校验。策略接口（进出场、持仓、手续费假设）没有，待核对 | 图表包 K 线与逐笔 | P0（策略接口先定决定记录，见 1.3 第 1 条） |
| 形态即指标 | TradingView 自动 K 线形态与自动图表形态（含艾略特波浪、头肩）：在图上打标签、悬停出说明、可作告警条件（主会话转述，帮助中心 2026-11-15） | 部分：指标库里已有一部分形态类（`bars-pattern`、`absorption` 等，旧表），没有统一的「标签加悬停说明加可作告警条件」约定 | K 线 | P1 |
| 图上标记 | TradingView 事件与观点标记；脚本输出标记形状与文字（0036 已有标记输出词） | 部分：指标形状标注有；图表包缺通用 series markers 接口（#1820 的依赖，TV 对齐表 894 行） | 无 | P0（图表包票，像素断言位置） |
| 策略报告 | TradingView Strategy Tester：概览、绩效、交易分析、风险比率、交易列表、属性；本地 KatanaUI `StrategyReport`（#35、#42，六页签，多空切换）加 `ParamScatter` | 部分：件有且演示数据；应用的「回放交易」面板有概览等页（旧表 8.6 第 1 行）；`backtest` 面板只有目录入口，未实装（#637）；结果包来源（脚本策略或 Nautilus V2，k-atana #231）未接 | 回放撮合或外部结果包 | P0 |
| 深度回测与逐 bar 细化 | TradingView Deep Backtesting：全历史、选区间、结果只在报告里；Bar Magnifier 逐 bar 细化（主会话转述） | 没有（旧表 8.6 第 2 行） | 长历史 K 线与逐笔，回放已有逐笔窗口配置（`replayHistory`，`tradesWindowMs`）；A 股、美股长历史源待核对 | P1 |
| 脚本扫一批品种（Pine Screener） | TradingView Pine Screener：拿任意指标扫自选表或指数成分，按指标输出过滤（主会话转述）；本地 `screener` 面板（加密 24 小时行情字段） | 没有（旧表 8.1 第 4 行「建议不做」，要改） | 批量 K 线读取，要限频与缓存（`history-cache`、`limiter` 已有）；A 股要全市场日线（#1988 缺口 25） | P0 |
| 脚本条件挂告警 | TradingView 告警可挂在任意指标条件；告警动作：App 通知、弹窗、邮件、Webhook、声音（TradingView 告警帮助页） | 部分：价格告警的存与判都在本机服务（`packages/service/src/monitor/`，#732），页面关着也触发；图上的脚本指标与策略信号能挂提醒（#1991）；对一批品种挂还没有 | 判定要放服务端才能页面关着也触发 | P0（与 3.5 告警一起做） |
| 参数优化 | TradingView 没有内置时按通用做法；KatanaUI `ParamScatter` 已有 | 有：脚本策略的完整网格，见[决策记录 0065](../architecture/adr/0065-param-optimize-on-workbench-backtest.md) | 引擎网格没有可调用的接口；步进不做 | P1 |
| 示例脚本与预设库 | 海龟、均线回踩、缠论、波浪、打板等 | 没有；做法：写成示例脚本放预设库，不进菜单 | 无 | P2 |
| 因子与研究工件 | 设计稿 FactorIC、FactorDecay、FactorLibrary、DataQuality（KatanaUI coverage 标没做）；产品稿：因子不内置，由 Agent 与接口搭（#350、#1720 模块 B） | 没有 | 因子经接口写入 | P2 |
| 运行记录与对比 | MLflow：已注册版本链回产生它的 run，同名每次注册得到下一个版本号（MLflow 模型注册页，该页没写 run 对比，待核对）；QuantConnect 结果页的 Strategy Equity 图含 Out of Sample Backtest 与 Meta 系列（QuantConnect 实盘结果页）；KatanaUI `StrategyReport`、`EquityCurve` 可叠基准线 | 没有：回测结果包接入（k-atana #231，面板 #637）未做；KatanaUI coverage 的 ModelCard、AlphaLedger、EventStudy 标没做 | 每次运行存参数、数据区间、代码版本、结果指标 | P0 |
| 晋级：研究 → 模拟 → 实盘 | MLflow：Staging、Production 阶段与可重指的别名（如 `champion`）、`validation_status` 之类标签（MLflow 模型注册页）；NautilusTrader：`backtest`、`sandbox`（实时数据加模拟执行）、`live` 三种环境共用同一套核心，策略代码不改（NautilusTrader 概念总览）；本地设计稿 DeploymentBoard 与 RobustnessGate（`product.md` 第 110 行：PBO、DSR、OOS 衰减、尝试数做成门，门未过的候选带标） | 没有：设计稿卡有，KatanaUI coverage 标没做；应用里有 run-center 的实例与预算（ADR 0042）和 OKX 模拟盘，门与晋级流程没有；产品稿 2026-10-20 写了「不做逐级放量（模拟 → 小额 → 正式）、策略考核与排行」，与用户现在要的晋级看板冲突，要用户确认范围（建议只做「过门才能挂到实盘账户」和「各列看得见」，不做排行与市场） | 门的指标要有口径与依据（PBO、DSR 的算法与阈值要出处，AGENTS 数字要有依据）；晋级动作经网关与人工确认，实盘默认关（产品稿待定第 7 条） | P0 看板与门，指标口径先定 |
| 回测与实盘偏离 | QuantConnect 结果页的 Out of Sample Backtest 系列；Nautilus 文档承认实盘有场所、传输、时序、对账效应是模拟复现不了的；设计稿 LiveDivergence | 没有 | 同一策略的回测序列与实盘成交序列对齐 | P1 |
| 回放与训练 | ATAS 回放、`replay-trading` 面板 | 有 | 逐笔历史窗口按场所定 | 已有 |
| 决策队列与建议 | 产品稿 OpenAlice UTA：暂存 → 提交 → 人批准；KatanaUI `DecisionQueue`（#37、#38 已做） | 部分：件有；应用里 `decision-queue` 面板目录有，接真实建议源另开票 | Agent 经 MCP 提单 | P0 |
| 研究笔记与假说 | KatanaUI `HypothesisLedger`（#43 已做） | 部分：件有，面板没有 | 无 | P1 |

### 3.4 第 4 层：执行（含算法单、执行质量、订单全链路追踪）

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 下单面板与图上交易 | ATAS Chart Trader、Smart DOM 交易；TradingView 下单面板 | 部分：`order-ticket`、图表交易条有；拖动改价、止盈止损线没有（KatanaUI coverage ChartTrader 标部分）；OKX 模拟盘经网关 | OKX 账户；美股、A 股无通道 | 已有；其余市场见下 |
| 唯一网关、全局交易锁、风控 | ATAS Risk Manager；产品稿「交易规则」 | 有（`packages/execution`：`gateway`、`risk-guard`、`risk/`；ADR 0021、0029）；面板 `loss-limits`、`risk-board` | 无 | 已有 |
| 算法单（TWAP、VWAP、冰山、网格） | QMT 智能算法：VWAP、TWAP、量比、拆单参数（`qmt.md` A04–A06，没有）；ATAS 无内置算法单（旧表里只有指标 VWAP/TWAP） | 没有；OKX 场所里有「算法单」字样指交易所条件单（`okx/trade/venue.ts`，待核对其范围） | 网关支持父子单；A 股走 QMT 智能算法接口（xtquant_250807 起，A10） | 显示 P0，创建 P1 |
| 算法单父子关系与进度 | NinjaTrader Strategies 页签：Position、Realized、Unrealized、Sync（策略仓位与账户仓位是否一致）（NT8 帮助，2026-11-15 读）；Hummingbot status 的 Orders 表：Level、Type、Price、Spread、Amount (Orig/Adj)、Age（Hummingbot status 文档） | 没有（订单面板是平表；台账有 `clientOrderId` 归属，`packages/execution/src/client-order-id.ts`） | 订单编号能归属到下单策略（#405） | P0 |
| 执行质量 | 产品稿：「按下单价、滑点、手续费、资金费、到手」成本桥；TradingView 盈亏结构图；NinjaTrader 的 Trade Performance 页面分 Summary、Analysis、Executions、Trades、Orders、Journal 六个视图，但该页没提滑点与佣金，不能当参照（待核对其他页） | 部分：台账有 `fees`、`arrival`、资金费流水；无面板（#1952） | 下单时刻价格只对经网关的单有，外部单标「无下单价」 | P0 |
| 订单全链路追踪 | 产品稿「逐笔追踪」：从盈亏数字点到成交、订单、策略版本；ATAS 日志；Hummingbot `history`：Trades、Assets、Performance（Hold portfolio value、Trade P&L、Fees、Return %）（Hummingbot history 文档） | 部分：台账与 `trips`（ADR 0027）数据层有；日志里「在图上看」有；意图、网关判定、场所回报的时间线视图没有 | 网关与场所回报要带统一编号与时间戳 | P0 |
| 图上自动单标记 | 产品稿「画在图上」；TradingView 策略成交箭头 | 部分：成交箭头有（买蓝卖红）；点一下跳订单与费用没有；脚本策略没有标记 | 无 | P0（与第 3 层标记一起） |
| 待核实订单与恢复 | 产品稿「订单、保护与仓位」：没收到回报显示「待核实」，不重发 | 部分（网关与 OKX 账户流有恢复流程，面板表现待核对） | 无 | P0 |
| 实盘算法看板 | QuantConnect 实盘结果页：Runtime Statistics 横幅（Equity、Fees、Holdings、Net Profit、PSR、Return、Unrealized、Volume）、Strategy Equity 图、Drawdown、Exposure、Portfolio Turnover，以及 Holdings、Orders、Trades、Insights、Logs 页签（QuantConnect 实盘结果页，该页没写 Console）；FreqUI：Dashboard（多个 bot）、Wallet Balance（含浮盈与出入金）、Trade view 可启停与强制进出（FreqUI 文档，该页没写 logs 与每日盈亏） | 部分：账户、仓位、订单、交易、日志各是分散面板；没有「一个实例一页」的实时看板（权益、回撤、敞口、换手、订单与日志同屏） | 实例级权益序列要落盘（台账有账户快照，#429） | P0（用 `SystemMonitor` 加 `EquityCurve` 加 `SeriesExplorer` 拼，不新造件） |
| 高频与做市观测（单列） | Hummingbot：状态里 Orders 表带 Age、Spread、Amount（Orig/Adj）（Hummingbot status 文档），做市类关心挂单寿命与价差；ATAS：排队位置要 MBO（旧表 Queue 行「等后端」）；ATAS 数据延迟告警 Warning/Critical Latency（旧表 `atas-x.md` 1027 行，没有，#746） | 没有。前端只做观测：延迟分布（下单到回报、行情到达）、成交率、撤单率、订单与成交比、挂单寿命、排队位置（有 MBO 或 L2 估算时才显示）。**不在浏览器里跑策略**，这类策略在 Nautilus 等引擎里跑，经桥回报指标 | 引擎桥回报每笔订单的时间戳（提交、确认、成交、撤销）；L2 估算排队需要自己的挂单加盘口增量；MBO 三个市场当前都没有 | 观测 P1（延迟分布本身 P0，在第 5 层）；排队位置 P2 |
| A 股下单 | QMT 全套：委托类型、算法交易、条件单（`qmt.md` O、A、C 节） | 部分：`exchanges/qmt` 桥与 venue 有；实盘与本地跑通待核对（#1642） | QMT 终端（Windows），桥地址与 token | P1（用户要 A 股量化，但核心 P0 是「可见」） |
| 美股下单 | Alpaca 等 | 没有 | 用户的 API | P1，随美股适配器 |
| 组合下单、再平衡 | QMT 组合交易；产品稿再平衡台 | 部分：`rebalance` 面板有 | 多账户 | P2 |

### 3.5 第 5 层：机器人与风控监控

核心要看的是「系统是不是正常」，不是盈亏。参照（TradingView 在这一层没有可参照的东西）：QuantConnect 实盘看板、FreqUI 的 Dashboard 与启停、NinjaTrader Strategies 页签（实例状态靠名称颜色：绿运行、橙等待与账户仓位同步、黑停用；列有 Position、Acct. position、Sync、Realized、Unrealized、Number of trades，右键有 Synchronize All Strategies；该页没有写错误处理列，待核对）；Hummingbot status（Markets、Assets、Orders 表，错误信息，交易所连接状态）；Grafana 类运维（告警规则、联系点、通知策略按标签路由并分组、静默、定时静音；Grafana Alerting 基础页）。

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 健康总览（连接、行情源、引擎、实例） | NinjaTrader Strategies 页签的状态与 Connection 列；Hummingbot status 的连接状态；KatanaUI `SystemMonitor`（#36、#41 已做：状态条、实例表、延迟与错误率小图、事件流、急停） | 部分：件有；应用里 `run-center`（实例、预算、参数、拒单、日志）与连接列表有，没接进这个件；延迟 LCD 没有（coverage DataSources 标部分） | 服务要给每个连接的心跳时间、延迟、错误计数 | P0 |
| 实例状态与同步 | NinjaTrader「Sync」「Acct. position」：策略仓位与账户仓位是否一致 | 部分：run-center 有实例操作（暂停、只停开仓、恢复、停止、改参数，ADR 0042）；策略仓位与账户仓位对比没有 | 引擎桥回报仓位（`engines/nautilus-bridge.ts`） | P0 |
| 延迟分布 | Grafana 式直方图与分位线；KatanaUI `SparkTile`、`Ridgeline` 有 | 没有（只有连接延迟的单值设想） | 服务按请求记延迟：下单到回报、行情到达延迟 | P0 |
| 错误率与拒单 | Hummingbot 的 Error messages；run-center 的 `RejectedOrders` | 部分：拒单有列表；错误率时间序列没有 | 服务记错误计数 | P0 |
| 额度与风控占用 | ATAS Risk Manager；产品稿「下单策略」：账户风控加策略额度 | 有（`loss-limits`、`risk-board`、`InstanceBudgetForm`、ADR 0042）；总览条没有 | 无 | P0（并入总览） |
| 对账 | 产品稿「对账与盈亏结构」；Xero 式左右两栏；账户面板顶一句「跟 OKX 对上了」 | 没有面板（#1952 开着；核心逻辑设计已定，`ReconcileRun` 类型在台账）；永续对不上（#1961：缺基础币数量） | 服务要在 `AccountFill` 上带基础币数量或 ctVal | P0 |
| 告警路由与渠道 | Grafana：联系点加通知策略（按标签路由、分组）；TradingView 告警动作：App、弹窗、邮件、Webhook、声音 | 部分：Webhook 推送有（`service/src/alerts/webhook.ts`：飞书、Discord、Telegram、通用 JSON，5 秒超时重试 2 次）；目的地存取、触发接线、界面在后续票；邮件与微信没有（#1720 模块 A） | 服务端判定（#731–733） | P0 |
| 通知只在要人处理时打扰 | Grafana 静默与定时静音（Silences、Mute timings）、分组；产品稿 `topics/product-design`：系统吸收多线程，须考虑注意力 | 没有；约定：分三级（要人处理、要人知道、只记录），只有第一级推送，同类合并，延迟未解除再升级 | 事件要带严重度与「是否需要人动作」 | P0 |
| 急停 | 产品稿：事先设好的风控限额为主，一键全停保留，停完列出撤了哪些单、还留着哪些仓；`SystemMonitor` 面板头急停（`HoldToConfirm`） | 部分：件有；应用里全停与停机结果清单没有（待核对） | 网关支持减仓永远放行 | P0 |
| 事后复盘 | 产品稿：逐笔追踪、复盘页；Hummingbot `history` 的 Hold portfolio value 对比、TradingView 买入持有基准线 | 部分：台账、日志、`journal` 有；事故时间线（某次异常前后的事件、订单、行情延迟）没有 | 事件流要落盘 | P1 |
| 日志与事件流 | `EventTimeline`（KatanaUI 有）；`logs` 面板 | 有（面板与件），未与实例关联 | 无 | 已有，关联 P0 |
| 数据质量与来源 | KATANAview `data-check`（`packages/service/src/data-check` 跨源核对）；KatanaUI coverage DataQuality 没做 | 部分：服务端有核对工具，面板没有 | 多源 | P1 |

### 3.6 第 6 层：工作区与注意力

| 项 | 成熟参照 | 现状 | 数据前提 | 优先级 |
| --- | --- | --- | --- | --- |
| 平铺看板 | OpenBB Workspace：仪表盘由 widget 组成，widget 带数据源、元数据、参数；通过链接参数分组（改 ticker 或日期，相关 widget 一起变）；Apps 是带预设 AI agent 的预建仪表盘（OpenBB Workspace 文档，2026-11-15 读；未见「告警」一节，待核对）；彭博 Launchpad | 部分：平铺工作区有（`src/workspace`）；A 股看板三张模板按 #1945 合并未完 | 无 | P0 |
| 联动 | 产品稿：联动组按品种、周期、十字线、时间分别开关；账户、数量、订单草稿不跟联动；OpenBB 参数链接 | 有（联动组 A–D）；「板块」「交易日」联动 0030 已定，应用接线待核对 | 无 | 已有 |
| 模板 | ATAS 模板库；产品稿首屏模板；`design-pipeline` 的盘前、盘中、盘后三张板 | 部分：面板模板有（`kit/templates.ts`）；工作区级「研究 / 盯盘 / 机器人」模板没有 | 无 | P0 做三张：盯盘、机器人、研究 |
| 行的快捷操作与保存视图 | TradingView 自选、筛选器（tv-convenience G1–G13） | 部分：KatanaUI `RowActions`、`ColumnPicker`、`useSavedViews` 已有或部分；应用接线逐个标 | 无 | P1 |
| 通知中心与未读 | KatanaUI `NotificationBell`、`Toast` 件有；ATAS Alerts | 部分：`inbox`、`alerts` 面板有；与分级规则未连 | 同 3.5 | P0（随告警） |
| 多屏 | 产品稿：弹出面板、复制面板、拔屏召回 | 部分（#400 验证走弹出路径） | 无 | P1 |
| 空态、来源与时点 | 产品底线：不画假数据；`PanelFrame` 来源行加 `EstimateBadge` | 部分（件有，应用逐格接，#1988 缺口 11） | 每个数据集写来源与时点 | P0 |
| 命令与快捷键 | TradingView 快速搜索；KatanaUI `Command` | 有 | 无 | 已有 |
| 公开 X 信号的展示 | whalesclaw KOL 信号页（62 个信号源，#1820）；用户自己的 `tradinghot` 仓库跟踪指定 X 账号（用户 2026-11-13 述） | 没有 | X 的 API 的价格与条款未读到一手页，搜索只见到标题级信息，称 X 把入门档改成按用量计费（待核对）；产品已定：数据经接口进，不内置爬虫，只做公开展示，不做跟单 | P1 |

## 4. 与 TV 式表达相关的 KatanaUI 缺口

只列与上面 P0 直接相关的，完整清单见 #22、#11、#1988 第 3.2 节。

| 件 | 状态 | 用在 |
| --- | --- | --- |
| `SystemMonitor`、`DecisionQueue`、`StrategyReport`、`ParamScatter`、`HypothesisLedger` | 已做（#36、#37、#35、#43 closed） | 第 5、3 层 |
| `LimitLadder`、`MarketHeatmap`、`MetricCard`、`NewsFeed`、`EventCalendar`、`TechnicalRating`、`EventTimeline`、`UptimeBars` | 已有 | 第 1、2、5 层 |
| 订单树（父单 → 子单，进度条，滑点列） | 没有，应是 DataGrid 树形行加内置列 | 第 4 层，P0 |
| 延迟分布（直方图或分位带） | 没有，可由 `Ridgeline` 或 `SparkTile` 扩 | 第 5 层，P0 |
| 通知条目与分级徽标（要人处理、要人知道、只记录） | 没有，`NotificationBell` 与 `Toast` 可扩 | 第 5、6 层，P0 |
| DataGrid 内置列：居中条、胶囊、进度 | 没有（#1988 缺口 13） | 第 2 层，P1 |
| 分档分布柱 | 没有 | A 股，P1 |
| `TransmissionChain`、`FlowSankey`、`VintageSeries` | #44、#45 开着 | 宏观研究，P1 |

## 5. 模块拆分（P0 拆成 5 个，一个模块 = 一份规格 + 一个 PR）

排序按「先能看见，再能追，再能研究，再能晋级」；告警并入 M1，所以共 5 个模块。

### M1 监控与告警：机器人健康、实例看板、急停、告警路由与通知分级

- **目标：** 打开就知道机器人和连接是否正常、哪个实例在跑、额度用了多少；出事能一键停并看到停了什么；页面关着也能判定，只有要人处理的事推到手机，同类合并。
- **包含项：** 3.5 的健康总览、实例状态与同步、延迟分布、错误率与拒单、额度总览、急停与停机结果清单、告警路由与渠道、通知分级与静默；3.4 的实盘算法看板（一个实例一页）与高频观测里的延迟、成交率、撤单率；3.1 的连接六维状态；3.6 的通知中心；#731–733 与 #1720 模块 A。分三个 PR 提交（监控、看板、告警），同一份规格。
- **落点：** KATANAview（`src/panels/run-center` 接 `SystemMonitor`，服务补心跳、延迟、错误计数；`packages/alerts` 判定迁到服务，`service/src/alerts` 渠道与存取）；KatanaUI 补延迟分布件、通知条目与分级徽标。
- **依赖数据：** 每个连接的心跳、延迟样本、错误计数；引擎桥回报的策略仓位与每笔订单时间戳；网关的拒单与全停结果；事件要带严重度与「是否需要人动作」；渠道密钥只存本机；邮件与微信是否做待用户定。
- **验收（两条浏览器测试，一条走监控，一条走告警）：**
  - 监控：经测试车道起一个模拟引擎实例和一个 OKX 假场所；断言连接状态条各块有灯、延迟与最后心跳；让假场所断线，断言该灯变色、事件流出现「断线」且异常排在最前；让实例报错三次，断言错误率读数变化；让策略仓位与账户仓位不一致，断言「未同步」出现；按住急停确认，断言所有实例变停止，并列出撤了哪些单、留着哪些仓位；无数据时每块写「未连接」、不出现数字。临时关掉急停实现，测试应变红。
  - 告警：起一个假 Webhook 接收端，设一条价格提醒与一条「实例错误率超限」提醒，断开前端，让行情越线；断言接收端收到且含品种与原因；同类事件十秒内触发五次只收到一条合并通知；静默窗口内触发，没推送但通知中心有记录；一个渠道返回失败，界面写出原因而别的渠道照发。临时关掉服务端判定，测试应变红。

### M2 订单全链路追踪、对账与执行质量

- **目标：** 每一笔自动单和算法单都能看到去了哪、花了多少成本、跟交易所对不对得上。
- **包含项：** 3.4 的订单全链路追踪、算法单父子关系与进度、执行质量（盈亏结构）、图上自动单标记；3.5 的对账；#1952 与 #1961 全部。
- **落点：** KATANAview（`packages/ledger` 对账纯函数、`src/panels/reconcile`、服务补基础币数量）；订单树件在 KatanaUI。
- **依赖数据：** 台账的 `arrival`、`fees`、资金费流水；`AccountFill` 带基础币数；订单编号归属到下单策略（#405）；OKX 模拟盘成交。
- **验收：** 测试车道给一组成交，其中一笔手续费不一致、一笔交易所多出来，另有一笔永续成交与一个 TWAP 父单拆出的三个子单；断言：顶部状态行写「差 … · 2 笔没对上」；盈亏结构里「没对上」那根是斜纹且可见；点开对账列表，两条差异各写清哪边少了什么、字段两边各是多少；永续成交能对上；父单行展开看到三个子单与进度、各子单对到达价的滑点；点图上成交标记跳到订单与费用。再给一组全对上的，断言显示勾、没有「没对上」。临时让对账函数永远返回 ok，测试应变红。

### M3 研究工作流：脚本 → 标记 → 报告 → 扫描 → 告警

- **目标：** 写一个脚本，加到图上看到标记，同一份脚本出策略报告，再扫一批品种，再把条件挂成告警。
- **包含项：** 3.3 的脚本运行时（补策略接口，另需决定记录）、图上标记（图表包 series markers，#1820 的依赖）、策略报告接线、脚本扫一批品种、脚本条件挂告警；形态指标的统一约定（标签、悬停说明、可作告警条件）；示例脚本与预设（海龟、均线回踩等当示例放进预设库）。
- **落点：** 图表包（series markers，单独一个前置 PR，不算本模块 PR 的一部分，写在规格依赖里）；KATANAview（脚本运行时、`backtest` 面板接 `StrategyReport`、`screener` 面板加脚本列、告警接线）；KatanaUI 无新件，必要时扩 `StrategyReport` 的数据入口。
- **依赖数据：** 加密 K 线与逐笔（币安、OKX 已有）；美股 K 线（M5）；A 股日线；回放撮合按逐笔或 K 线成交（`packages/execution`）；批量读取要走限频与缓存。
- **验收：** 浏览器里在编辑器粘一个均线上穿策略脚本，用固定行情夹具；断言图上出现标记，位置与信号根像素一致；断言报告页的交易笔数、净利润与手算一致；用同一脚本在三个品种的自选表上扫描，断言结果表只含满足条件的品种，列是脚本输出；把「上穿」条件设为提醒，推进夹具时间到信号根，断言收到一条触发记录。无数据显示空态。关掉脚本策略接口，测试应变红。

### M4 研究 → 模拟 → 实盘：运行记录与晋级看板

- **目标：** 每个候选策略有运行记录，能对比，过门才进下一列（研究 → 模拟 → 实盘），实盘与回测的偏离看得见。回测与实盘共用同一套引擎，所以晋级不是换代码，只是换环境与账户。
- **包含项：** 3.3 的运行记录与对比、晋级、回测与实盘偏离（偏离可延后到 P1）；3.5 的实例状态里「环境」一列；产品稿 #637 结果包接入。
- **落点：** KatanaUI（`DeploymentBoard`、`RobustnessGate` 两个新件，另一个 PR，先出样子，数据由调用方传）；KATANAview（`src/panels` 新面板接结果包、run-center 的实例；`packages/ledger` 存运行记录；晋级动作经网关与人工确认，加决策记录）。
- **依赖数据：** Nautilus V2 结果包（k-atana #231）或 M3 的脚本策略报告；门的指标口径与阈值（PBO、DSR、OOS 衰减、尝试数）要有出处，写「待定」加测量票也可；产品稿「逐级放量」冲突要用户确认（见 3.3）。
- **验收：** 经测试车道给两个候选的结果包，其中一个门全过、一个有一项不过；断言看板上研究列有两张卡，不过的那张带门未过标记；把过门的拖进模拟列，出现确认框、确认后它的实例在模拟账户上出现（run-center 可见）；尝试把没过门的拖进实盘列，断言被拒并写出哪一项没过；两张卡点开能并排对比净值曲线与关键指标；无结果包时空态。临时让门永远通过，测试应变红。

### M5 三市场行情与 L2 底座

- **目标：** 加密的 L2 加衍生品维度补齐，美股有行情，A 股五档进盘口梯，A 股看板接线，三个市场的数据新鲜度一眼可见。
- **包含项：** 3.1 的资金费率、持仓量、强平叠加图与盘口、美股 L1 适配器、A 股五档接盘口梯；3.2 的图上多层叠加、A 股看板接线（#1988 第 3.1 节十二项）与三张模板；3.6 的来源行、空态。
- **落点：** KATANAview（`packages/service/src/exchanges`、`packages/market`、`src/panels`、`src/analysis`）；KatanaUI 无新件（接线为主，居中条与分档柱是 P1）。
- **依赖数据：** 币安、OKX 的资金费率与 OI 历史接口（待核对）；Alpaca（或用户选定的美股源）账号；腾讯快照五档；`cn.*` 数据集。
- **验收：** 经测试车道：加密车道断言盘口梯与热力图有数据，图上叠加的资金费率、OI、强平点与夹具值一致（像素断言）；美股车道断言报价、K 线出现，来源行写源与时点，断开后显示「未连接」且不出现数字；A 股车道断言盘口梯显示五档，盘中看板十四格各格有来源行，缺数据的格写明缺什么；三个市场的行情新鲜度灯在断开其一后只有那一个变色。

### 暂不进 P0 的（记一笔）

深度回测与逐 bar 细化、算法单创建、美股 L2、A 股十档与逐笔、足迹与盘口告警补全、宏观研究面板、跨品种观察组、X 与 KOL 信号、MBO 类追踪（数据没有）。

## 6. 读不到、待核对

1. TradingView 形态、深度回测、Pine Screener 的帮助页：用的是主会话转述与本地对齐表，没有自己重读。
2. NinjaTrader Trade Performance 页没提滑点与佣金，所以「执行报告里的执行质量」我没有可引的一手出处；Strategies 页签没有写错误处理列。
3. Hummingbot：`status`、`history` 页读到了；其策略状态字段、跨所套利监控没读到。
4. Bookmap：功能页没有写 CVD、体积轮廓、告警；「Volume Bubbles」是页面用词，不是我之前以为的 volume dots。
5. Alpaca 股票页没提 L2 深度，只能说「那页没写」，不能断言没有。美股 L2 的价格与权限（Databento 等）没读。
6. 币安、OKX 的资金费率与持仓量历史接口，我没有读文档；本地代码只接了当前值。
7. QMT Level2 权限的价格与开通条件；A 股 L2 的合规限制。
8. X API 当前价格与条款：只有搜索结果标题，没有读到一手页；展示与再分发条款也没读。
9. OpenBB Workspace 的告警与通知：文档页没写。
10. 脚本运行时有没有策略接口、`src/analysis` 下脚本实现细节：没逐文件读，只读了 ADR 0036。
11. 币安账户与下单通道是否已接：代码里只看到公开行情；OKX 与 QMT 有。
12. 本地 parity 表的状态是 2026-10-09 判定，之后变动的项我只标了「旧表」，没有逐项重核。
13. W&B 没有读；MLflow 页没写 run 对比；FreqUI 页没写日志、每日盈亏；QuantConnect 页没写 Console。
14. 晋级门里 PBO、DSR 等指标的口径与阈值依据没读。
15. 我没有跑浏览器，所有「现状」都是读代码与文档的判断。

## 7. 出处（外部，读取日期 2026-11-15）

- QuantConnect 实盘结果：https://www.quantconnect.com/docs/v2/cloud-platform/live-trading/results
- NautilusTrader 概念总览：https://nautilustrader.io/docs/latest/concepts/overview
- FreqUI：https://www.freqtrade.io/en/stable/freq-ui/
- MLflow 模型注册：https://mlflow.org/docs/latest/ml/model-registry/
- Bookmap：https://bookmap.com/en/features ；https://bookmap.com/blog/stops-and-icebergs-how-to-detect-hidden-orders-using-mbo-data
- Hummingbot：https://www.hummingbot.org/client/status/ ；https://hummingbot.org/client/history/ ；https://hummingbot.org/academy-content/managing-your-bots-performance/
- NinjaTrader 8：https://static.ninjatrader.com/support/helpGuides/nt8/strategies_tab.htm ；https://static.ninjatrader.com/support/helpGuides/nt8/using_trade_performance.htm
- Grafana Alerting：https://grafana.com/docs/grafana/latest/alerting/fundamentals.md
- TradingView 告警：https://www.tradingview.com/support/solutions/43000595315-how-to-use-the-economic-calendar/ （页面实际内容是告警创建与动作；URL 名与内容不符，待核对）
- OpenBB Workspace：https://docs.openbb.co/workspace
- Databento schemas：https://databento.com/docs/schemas-and-data-formats
- Alpaca：https://docs.alpaca.markets/docs/real-time-stock-pricing-data ；https://docs.alpaca.markets/docs/real-time-crypto-pricing-data
- 本地：KATANAview `docs/parity/*.md`、`docs/product/README.md`、ADR 0036、0042、0044、0048；KatanaUI `packages/react/docs/coverage.md`；out 下三份既有调研。
