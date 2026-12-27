# 机构级对齐表

彭博终端与迅投（迅投研、QMT 研究终端、GT、PB、云策略的因子管理）的产品功能逐行对 KatanaConsole。对象是「专业投资者」「专业机构（私募、家族办公室、产业客户）」两类客户。
行按[机构职能矩阵](../product/institutional-map.md)（#2047）的七节分组：数据平台、研究、组合与资金、执行、账务与对账、运行与监督、平台；末尾单列「不做」。

- 范围（用户 2026-11-25 在 [#2314](https://github.com/XartLab/KATANAview/issues/2314) 定）：只对「专业投资者」「专业机构」两类客户。迅投解决方案页的另两类（持牌资管：券商、基金、保险、银行理财子；技术服务伙伴：算法分发）不在范围。
- 引擎不做（同日定）：策略、回测、因子这些引擎不做，拖拽建策略不做，优先数据可视化（[decisions.md](../decisions.md) 2026-11-25）。引擎类的行状态写「不做」；图上的 Pine 策略回测与策略报告是 2026-11-15 定的落实方式（用回放撮合，不建新引擎），按现状写「部分」。
- 参照与来源（读取日期都是 2026-11-25）。**读不到官方原文的标「待核对」，不编。** 迅投的宣传数字（延迟 <1ms、回测 10 亿条每分钟、5000+ 因子、1000+ 并发等）是厂商自述，没有测试方法，全部待核对。
  - 彭博：bloomberg.com 多数页对抓取返回 403，以 professional.bloomberg.com 的产品页为主。「一手」是读到产品页原文，「搜索摘要」是只读到搜索结果里的摘要、没有抓全文，「二手」是第三方文章，「待核对」是没读到来源。没有登录过终端，功能码（如 `BTCA <GO>`）只照产品页写的抄。
  - 迅投：官网是单页应用，用浏览器渲染后读正文；知识库 dict.thinktrader.net 用 HTTP 直读。知识库里没有 GT、PB 的功能文档，这两个产品的行只来自官网产品页。xtquant 的接口层已在 [QMT 对齐表](qmt.md) 逐行列过，这里只引用它的行号（如 K18、D03），不重列。
- 出处写法：下面的代码是网址缩写，后面的「一手」「搜索摘要」「二手」「待核对」是读到的程度；整条网址写在行里的就是一次性的出处。
  - 彭博产品页前缀 `https://professional.bloomberg.com/products/`：`BT` = `bloomberg-terminal/`，`BC` = `bloomberg-terminal/charts/`，`BQ` = `bloomberg-terminal/research/bquant/`，`BP` = `bloomberg-terminal/portfolio-analytics/`，`BA` = `bloomberg-terminal/ai/`，`ASKB` = `bloomberg-terminal/ai/askb/`，`BN` = `bloomberg-terminal/news/`，`APP` = `bloomberg-terminal/access/bloomberg-professional-app/`，`MARS` = `risk/mars/`，`EMSX` = `trading/execution-management-system`，`PRE` = `trading/trade-analytics/pre-trade/`，`BTCA` = `trading/trade-analytics/btca/`，`AIM` = `trading/order-management-system/aim/`，`BVAL` = `data/enterprise-catalog/pricing/evaluated-pricing/`。
  - 彭博文章：`ESS` = `https://www.bloomberg.com/professional/insights/technology/bloomberg-terminal-essentials-best-equities-functions/`（搜索摘要）；`EVT` = `https://www.bloomberg.com/professional/insights/press-announcement/bloomberg-elevates-front-office-efficiency-with-real-time-events-data/`（搜索摘要）。
  - 迅投：`S1` = `https://www.thinktrader.net/#/solutions`（「专业投资者」「专业机构与产业客户」两个 tab），`S2` = `.../#/products/qmt`，`S3` = `.../#/products/gt`，`S4` = `.../#/products/pb`，`S5` = `.../#/products/strategy-cloud`（云策略管理平台），`S6` = `.../#/skills`（AI 智能体，迅投 skills hub），`S7` = `https://xuntou.net/#/factorKanban`（因子看板，未登录，数值列「无数据」），`S8` = `https://dict.thinktrader.net/freshman/ty_rookie.html`（投研新手教程），`S9` = `https://dict.thinktrader.net/dictionary/xuntou_factor.html`（迅投因子）。迅投研的产品页打开后跳到论坛首页，正文没读到，迅投研的行只来自 S1 与 S8。
- 「我们这边」读的是仓库现有的代码与文档（2026-11-25 的 main）：执行网关与限额（[网关](../architecture/trading/gateway.md)、[风险限额](../user/risk-limits.md)）、订单追踪（[追踪一笔单](../user/trace-an-order.md)）、运行中心与监控、分析工具与数据集、脚本与 Pine 引擎、扩展包、MCP 端点（决策记录 0060）、再平衡台、交易日志。判定方式照 [对齐表说明](README.md#状态怎么定)：设置项在不算，要有代码真读它、真影响画面；没有逐项在浏览器里跑过，「有」是按代码判断的。
- 状态口径见 [对齐表说明](README.md#状态怎么定)。「等后端」在这张表里指要我们还没有的数据源（财务、研报、一致预期、公司事件、期权、A 股逐笔）或要还没接的通道。我们只接已清洗的数据，不卖数据、不自造全市场数据。
- 「issue」列：缺口行指向已有的票；没有专属票的指向 [#2047](https://github.com/XartLab/KATANAview/issues/2047)（机构职能矩阵）。2026-11-25 新开的缺口票：[#2315](https://github.com/XartLab/KATANAview/issues/2315) 组合权重优化器、[#2316](https://github.com/XartLab/KATANAview/issues/2316) 多腿与价差下单、[#2317](https://github.com/XartLab/KATANAview/issues/2317) 台账统一导出；文件单并进 [#2025](https://github.com/XartLab/KATANAview/issues/2025)。#2315、#2316 排在数据可视化之后。「—」只用于状态是「有」或「不做」的行。
- AI 的位置：两家都把 AI 限定为出草案，下单由人确认。我们一致（决策记录 0011、0018：Agent 输出只作带来源的建议，人接受后才生效）。迅投云策略「研究确认即可部署」对应我们的「下单策略」那条线（账户风控与策略额度内自动执行），不是 Agent。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. 数据平台 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2. 研究 | 0 | 0 | 0 | 0 | 0 | 0 |
| 3. 组合与资金 | 0 | 0 | 0 | 0 | 0 | 0 |
| 4. 执行 | 0 | 0 | 0 | 0 | 0 | 0 |
| 5. 账务与对账 | 0 | 0 | 0 | 0 | 0 | 0 |
| 6. 运行与监督 | 0 | 0 | 0 | 0 | 0 | 0 |
| 7. 平台 | 0 | 0 | 0 | 0 | 0 | 0 |
| 8. 不做 | 0 | 0 | 0 | 0 | 0 | 0 |
| **合计** | **0** | **0** | **0** | **0** | **0** | **0** |

统计由 main 上的工作流 `parity-stats.yml` 重算，PR 不写数字（上表的 0 是占位）。

## 1. 数据平台（目录与覆盖、质量与新鲜度、时点、品种与代码、新闻与基本面、血缘）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| A01 | PORT 数据校验服务 | 彭博：校验并对齐彭博与第三方的指数、定价数据 | 部分 | 数据体检命令（决策记录 0046，`pnpm data:check`）把几个数据源的同一份数据互相比对、出报告，只在命令行；界面里没有新鲜度与差异的看板（DataQuality 卡没做） | [#2023] | BP · 一手 |
| A02 | FA 财务分析 | 彭博：按报告分部与地区拆收入，可导出 Excel | 等后端 | 目录里有「基本面」面板，没有实装（`UnbuiltBody`）；没有财务数据集（同 qmt.md X08） | [#1825] | `https://www.bloomberg.com/professional/insights/markets/bloomberg-pro-tips-determine-whats-driving-business-performance-with-fa/` · 搜索摘要，待核对 |
| A03 | TOP（Top News） | 彭博：当日全球主要头条，附整理的图表与摘要 | 部分 | A 股有「大盘直播」分析工具（7×24 财经快讯，数据集 `cn.news`，东方财富快讯），新的在上，可切消息流与时间线；没有全球头条与整理的图表；目录里的「新闻」面板没有实装 | [#2187] | BN · 一手 |
| A04 | N `<GO>`（新闻主页） | 彭博：新闻入口，读到的一手页没有列这个功能码 | 没有 | 有入口：目录里的「新闻」面板没有实装（#2273：新闻在工作台里看不到）；A 股快讯另见 A03 | [#2273] | 待核对：未读到一手来源 |
| A05 | NI | 彭博：未读到一手来源，不写功能 | 没有 | 功能没核对到，按 A04 一并算 | [#2273] | 待核对：未读到一手来源 |
| A06 | AI 新闻要点 | 彭博：每条新闻顶部 3 条 AI 要点，经专家审核；公司新闻摘要覆盖 30000 多个来源 | 没有 | 没有给每条新闻出要点。Agent 写稿的框架已有（A 股早报、复盘总结：句子里的数由看板按引用填、每句带来源角标、人点「放进看板」才生效，[Agent 写稿](../user/agent-briefs.md)），可以接 | [#2187] | BN、BA · 一手 |
| A07 | 财报分析与电话会摘要（AI） | 彭博：对比预期与实际，生成多空要点，摘要电话会记录与研报 | 等后端 | 要财报、电话会记录这类数据源，没有 | [#1825] | BA · 一手 |
| A08 | 研报与券商一致预期 | 彭博：经济预测与一致预期（24 个以上指标）；研报库本身未核 | 等后端 | 没有研报与一致预期数据。2026-11-25 的结论：记「等后端」，摘要部分走 Agent（带来源的建议），等新闻信源（#2187）落地后再看 | [#2047] | `https://professional.bloomberg.com/products/bloomberg-terminal/research/economics/` · 搜索摘要，待核对 |
| A09 | 公告 | 彭博：公司公告检索与要素提取；未读到彭博的公告功能页。迅投：公告要素提取 | 部分 | A 股有公告数据集（`cn.announcements`，分析工具 `cn-announcements`）；没有检索与要素提取，美股没有 | [#1825] | 待核对：彭博未读到一手来源；S1 |
| A10 | ECO 经济日历 | 彭博：经济数据发布日程，最多约 3000 个指标、100 多个国家与地区 | 部分 | 经济日历分析工具（数据集 `macro.calendar`，nasdaq.com 公开网页接口）：按日分组，起点、天数、国家、重要度可选，前值、预期、公布值，公布值按高于或低于预期上色；接口没有文档、可能变或限流，覆盖的指标数与国家数没核（[经济日历](../user/economic-calendar.md)） | [#2053] | EVT · 搜索摘要，待核对 |
| A11 | EVTS 公司事件日历 | 彭博：约 30 万条事件通知，覆盖 4.8 万多家公司（财报日、股东会等） | 等后端 | 没有公司事件数据集；A 股公告（A09）不是事件日历 | [#2053] | EVT · 搜索摘要，待核对 |
| A12 | MODL 盈利分析 | 彭博：公司财务模型与盈利预测，数据点可拖进表格 | 等后端 | 没有财务模型与盈利预测数据 | [#1825] | EVT · 搜索摘要，待核对 |
| A13 | BVAL 透明度 | 彭博：每步估值与输入来源可披露；Score 表示价格有多少市场数据支撑。只借鉴「披露输入」 | 部分 | 分析组件里的数只来自平台函数、取不到写原因（[分析组件](../user/analysis-components.md)）；Agent 报的每个数都挂回取自哪条记录（决策记录 0043）；没有对每个数披露方法与输入，没有支撑度评分 | [#2023] | BVAL · 一手 |
| A14 | 数据下载（迅投研） | 迅投：历史数据，手动与自动下载，本地缓存历史行情（qmt.md D01–D03） | 部分 | 本机仓库（决策记录 0045）存 K 线，服务能回填（`packages/service/src/warehouse/backfill.ts`）；没有对外的批量下载命令与进度回报，数据体检命令只查缺口 | [#2023] | S8 · 一手 |
| A15 | 全球行情数据加 AI 投研分析 | 迅投：主观到量化的桥梁，行情数据与 AI 投研入口 | 部分 | 行情覆盖加密（币安、OKX）、A 股公开快照、美股 Alpaca L1；AI 一侧走外接 Agent，只给带来源的建议；没有全球多资产的统一入口 | [#2023] | S1 · 一手（宣传；迅投研产品页正文没读到） |
| A16 | 研报摘要、公告要素提取、跨市场资讯聚合 | 迅投：把阅读变成研究输入 | 部分 | 公告（A09）与 A 股快讯（A03）有；研报摘要没有（等后端，A08）；公告要素提取、跨市场聚合没有 | [#1825] | S1 · 一手（宣传） |
| A17 | 迅投因子数据 | 迅投：因子数据下载与取数，xtdata 元表、Python 读取、因子公式 EXTDATA2 / EXTDATARANK2（qmt.md X13） | 不做 | 因子库与因子公式属于因子引擎，不做；优先数据可视化（decisions.md 2026-11-25，同 2026-10-15） | — | S9 · 一手 |
| A18 | download_history_data（AI 智能体） | 迅投 Skills：下载历史 K 线、tick 到本地 | 部分 | 同 A14（qmt.md D03） | [#2023] | S6 · 一手 |
| A19 | get_market_data_ex | 迅投 Skills：从本地读多周期 K 线 | 部分 | 数据接口标准 v1（决策记录 0044）的 `bars`、`ticks` 记录，本地仓库读；没有「多股多字段一次取」的对外入口（qmt.md D05） | [#2023] | S6 · 一手 |
| A20 | 内外盘主动买卖量（get-buysellvol） | 迅投 Skills：盘口微结构（qmt.md K18） | 等后端 | 加密逐笔成交带主动方向，足迹、Delta、CVD 在数据源没给方向时补推（#2308）；A 股逐笔没有接 | [#1642] | S6 · 一手 |
| A21 | 历史涨跌停价（get-stop-price） | 迅投 Skills：涨跌停查询 | 部分 | 交易规则（`packages/market/src/rules-cn.ts`）按板块、ST 与退市标记算当日涨跌幅比例；没有历史涨跌停价（qmt.md X02） | [#2023] | S6 · 一手 |
| A22 | 板块成分股（get-stock-list） | 迅投 Skills：沪深 A 股板块成分股列表 | 部分 | A 股有行业与概念板块与成分的数据集（`cn.boards`、`cn.boardMembers`）；沪深 300 等指数成分没核到（qmt.md X04） | [#447] | S6 · 一手 |
| A23 | 合约详情（get-instrument-detail） | 迅投 Skills：名称、涨跌停、股本、上市日 | 部分 | 品种目录与主表（决策记录 0047）有代码、名称、场所、板块；涨跌停与最小价位走交易规则；股本、上市日没有（qmt.md X01、X09） | [#2023] | S6 · 一手 |
| A24 | 财务数据下载与读取（download_finance、get-finance） | 迅投 Skills：利润表、资产负债表、现金流、股东 | 等后端 | 没有财务数据集（qmt.md X08） | [#447] | S6 · 一手 |
| A25 | 本地缓存离线读取 | 迅投 Skills：断网可研究 | 部分 | 本机仓库（0045）与回放历史磁盘缓存（0033）让 K 线断网也读得到，A 股只给当天的盘面数据集按交易日存档；财务等其他数据没有本地缓存 | [#2023] | S6 · 一手 |

## 2. 研究（图表与指标、选股、脚本与回测、因子与策略生成、云端研究）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| B01 | G `<GO>` 自定义图表、GP `<GO>` 价格图 | 彭博：G 是自定义多标的图表，GP 是价格图入口 | 有 | 图表面板：多周期与图型、指标与绘图、叠加品种比较、多图联动（见 [TradingView 对齐表](tradingview.md)） | — | `https://rhul.libanswers.com/faq/248562`（G）、`https://www.iimb.ac.in/ccmrm/file/Getting-Started-Bloomberg-Basics.pdf`（GP） · 二手 |
| B02 | GIP（盘中图） | 彭博：未读到功能说明 | 部分 | 分钟周期与自定义秒周期（1–299 秒）的图有；A 股分时线（价格线加均价线）这个图型没有（qmt.md K03） | [#1642] | 待核对：未读到 |
| B03 | 图表回测、自定义研究、多标的对比 | 彭博：图表里测试大量情景与基准；自建研究（studies）支撑交易想法 | 部分 | Pine 脚本指标与策略跑在图上（`@katanaview/pine-wasm`），策略出报告（回测面板：概览、绩效、交易列表，回放撮合成交）；叠加品种比较有；没有基准比较与多情景批量测试 | [#1105] | BC · 一手 |
| B04 | BT / BTST 回测 | 彭博：BTST 据称按历史收益与风险给常见策略排序；输入与语义未核 | 不做 | 给策略排序属于策略与回测引擎，不做（decisions.md 2026-11-25） | — | `https://www.bloomberg.com/professional/?p=133339` · 搜索摘要，待核对 |
| B05 | BQL（彭博查询语言） | 彭博：从 Terminal 取数的查询语言，可在 Excel 与 BQuant 里写；ASKB 能生成其代码 | 部分 | 分析工具与 Agent 用同一套数据集 `query` 与声明式变换步骤（Vega 子集，决策记录 0039）；没有给人写的查询语言，也没有 Excel 公式 | [#2024] | `https://www.bloomberg.com/professional/insights/markets/bloomberg-pro-tips-get-terminal-data-in-excel-in-seconds-with-bql/` · 搜索摘要，待核对 |
| B06 | BQuant（Desktop / Enterprise） | 彭博：Python 沙箱里分析已授权数据，不导出原始数据；Enterprise 另有专用集群 | 没有 | 没有 Python 研究通道；脚本只有 Pine 与服务里的脚本线程（单次运行上限 2 秒，`packages/service/src/research/script-runner.ts`） | [#2024] | BQ · 一手 |
| B07 | BQuant Assistant | 彭博：编码 Agent，帮写策略代码（AI 草案，须人确认） | 部分 | Agent 在对话里交的指标脚本画成卡片，先校验声明，人点「加到图上」才生效（`src/panels/alice-session/ScriptCard.tsx`，决策记录 0036）；没有 Python，没有策略代码的生成流程 | [#2027] | BA · 一手 |
| B08 | EQS（股票筛选） | 彭博：按条件、因子、ESG 筛股，可设提醒 | 部分 | 筛选器面板只有加密（币安 USDT 现货与永续：条件、列排序、导出 CSV、送进自选，[筛选器](../user/screener.md)）；A 股筛选没有（#626）；脚本扫描面板用脚本输出筛一张自选列表；没有因子与 ESG 条件，没有筛选提醒 | [#626] | ESS · 搜索摘要，待核对 |
| B09 | RV 相对估值 | 彭博：与同类比较估值，属于选股工具组 | 等后端 | 要同业分组与估值数据，没有 | [#2047] | ESS · 搜索摘要，待核对 |
| B10 | WATC 监视列表分析 | 彭博：监视列表上的指标与变动 | 有 | 自选面板：多个列表、价格与涨跌、24h 成交额、持仓量与资金费率列、排序、筛选、联动开图；A 股列（换手、量比、市值、涨跌停价）与分组统计、五档封单（#2168） | — | ESS · 搜索摘要，待核对 |
| B11 | 同业绩效对比 | 彭博：投资表现与同业比较（Pro Tips 标题，只读到标题） | 没有 | 没有同业分组与对比 | [#2047] | `https://www.bloomberg.com/professional/insights/markets/bloomberg-pro-tips-assess-investment-performance-against-peers/` · 搜索摘要，只读到标题，待核对 |
| B12 | 回测速度 10 亿条每分钟 | 迅投 QMT：历史数据快速回测 | 部分 | 单品种 Pine 策略的回测在 WASM 运行时里跑（10 万根 EMA 实测 19 ms，见 `packages/service/src/research/script-runner.ts` 的注释）；没有批量历史回测，也不承诺吞吐（回测引擎不做） | [#1105] | S2 · 待核对（营销数字，没有测试方法） |
| B13 | 研究即实盘同源代码，Python / C++ SDK | 迅投 QMT：研究与实盘用同一份代码 | 没有 | 脚本策略只交进出场意图，在回放撮合上成交出报告，不碰台账与网关（`packages/execution/src/strategy-sim.ts`）；实盘下单只经执行网关；没有 Python 与 C++ SDK | [#2024] | S1、S2 · 一手 |
| B14 | 指标选股、策略指标选股、全市场实时监控 | 迅投研：用指标在全市场筛股（qmt.md P01–P06） | 部分 | 脚本扫描面板：自选列表 × 脚本 × 周期，服务端跑同一份运行时，输出各占一列、可加条件；没有全 A 股范围的扫描与实时全市场监控 | [#2170] | S8 · 一手 |
| B15 | 策略回测：单股、多股、无码、Python 与原生 Python | 迅投研：四种形式的回测（qmt.md B01–B11） | 部分 | 单品种 Pine 策略在图上回测加策略报告；没有多股回测、无码回测、Python 回测。回测引擎的扩展不做（decisions.md 2026-11-25） | [#1105] | S8 · 一手 |
| B16 | 一句话建策略，AI 生成草案并辅助回测 | 迅投研：草案 AI 出，下单人工确认。拖拽建策略见 B17 | 没有 | 没有「一句话立项」。方向在概念稿（#2034，待用户定）：Agent 出草案、人确认，与我们的底线一致 | [#2034] | S1 · 一手（宣传） |
| B17 | 拖拽式模块 | 迅投研：条件、信号、风控节点串成策略（可视化建模） | 不做 | 拖拽建策略不做（用户 2026-11-25 定，decisions.md） | — | S1 · 一手（宣传） |
| B18 | 任务运行、暂停、完成，绩效复盘 | 迅投研：任务集中管理与复盘（权益曲线） | 部分 | 运行中心：外部引擎（Nautilus）实例的状态、额度、停止，无人值守任务与运行记录；回测面板有权益曲线与回撤；没有「运行、暂停、完成」的运行记录状态与回测导入（vectorbt 之后加）；RunQueue 卡部分 | [#1994] | S1 · 一手 |
| B19 | 回测验证与参数检查 | 迅投研：草案的回测与参数校验 | 没有 | 没有试验计数与过拟合门，没有参数扫描视图（ParamScatter 卡没做） | [#2024] | S1 · 一手 |
| B20 | 因子库、构建、回测与评估 | 迅投云策略·因子管理：因子作为机构研究资产 | 不做 | 因子引擎不做（decisions.md 2026-11-25） | — | S1 · 一手（宣传；页面无独立因子管理页） |
| B21 | 迅投因子看板 | 迅投：按类别浏览因子，纯多头组合，股票池，分位数超额年化与换手，IC 均、IR | 不做 | 因子评价要因子库与因子引擎，不做；FactorIC、FactorDecay、QuantileLayers 三张卡不接 | — | S7 · 一手（列结构可读；数值未登录显示「无数据」，待核对） |
| B22 | 5000+ 内置因子，AI 自动挖掘、组合、生成策略 | 迅投云策略：因子库加 AI 工厂（自动因子与策略搜索） | 不做 | 自动因子与策略搜索不做（decisions.md 2026-11-25）。若以后做，要挂在试验计数与过拟合门下，每次搜索计入试验次数 | — | S5 · 一手（宣传；数字待核对） |
| B23 | 一句话对话生成策略，5 分钟内得到可回测草稿 | 迅投云策略：对话生成策略 | 没有 | 同 B16，概念稿阶段 | [#2034] | S5 · 一手（宣传） |
| B24 | 云端研究、云端回测，1000+ 并发参数扫描 | 迅投云策略：云端并行扫参 | 不做 | 云端扫参属于回测引擎，不做；本机的参数检查见 B19 | — | S5 · 待核对（宣传数字） |
| B25 | 端云协同：研究确认即可部署到 QMT 执行 | 迅投云策略：研究到执行同一链路 | 不做 | 策略生成与云端部署不做。研究 → 模拟 → 实盘的运行记录与「过门才能挂实盘」只做看与门，是晋级看板（#1994），不是引擎 | — | S5 · 一手（宣传） |

## 3. 组合与资金（归因与暴露、压力测试、优化与再平衡、跨账户与跨币种、批量与组合下单）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| C01 | PORT 归因 | 彭博：收益拆成外汇、股票、曲线、利差等部分，归因可自定义 | 部分 | 交易日志有按品种、按小时、按星期拆盈亏与成交额的图（`src/panels/journal/CategoryChart.tsx`）；分析目录有 Attribution 件；没有按资产类别、外汇、曲线拆组合收益，没有接到组合的自定义归因 | [#2025] | BP · 一手 |
| C02 | PORT 风险暴露 | 彭博：股票、固收、商品、另类的跨资产暴露视图，可对冲与配置 | 部分 | 风险看板：总名义敞口与最大单品种集中度（Top-1）的利用率；没有跨资产、因子暴露与对冲视图（ExposureTimeline、FactorExposure 卡没做） | [#2025] | BP · 一手 |
| C03 | PORT 情景与压力测试 | 彭博：四类情景（因子、全估值、宏观、气候），可建自定义冲击，宏观情景 2026-04 起上线 | 没有 | 没有情景与压力测试（StressTest 卡没做）；保证金与限额会不会破的推演也没有 | [#2042] | BP · 一手 |
| C04 | PORT 组合优化 | 彭博：风险受控的组合构建优化框架。迅投：AI 持仓分析与组合优化 | 没有 | 没有求解器。2026-11-25 新开票：在风险约束下解权重，出带来源的调仓草案，人确认后走再平衡的下单路径；求解器用许可兼容的开源库；排在数据可视化之后 | [#2315] | BP · 一手 |
| C05 | PORT 报表与编排 | 彭博：客户与内部报告模板，批量与定时出报，按依赖顺序执行 | 部分 | 无人值守任务按 cron 定时跑，报告进收件箱，可复制 Markdown 或下载 .md（[Agent 写稿](../user/agent-briefs.md)）；没有客户与内部报告模板，没有按依赖顺序编排；绩效报告的净值快照与 TWR 只有纯函数（#1191） | [#1190] | BP · 一手 |
| C06 | PORT AI 组合评注 | 彭博：基于归因数据与媒体报道生成组合摘要（草案，须人确认） | 没有 | 没有组合评注。Agent 写稿的框架可复用（每句带来源、人接受才生效），但还没有接到组合归因 | [#1190] | BP · 一手 |
| C07 | MARS 风险指标 | 彭博：期限结构 Greeks、关键期限风险、FX Vega 等 | 等后端 | 没有期权与衍生品的定价与波动率数据，GreeksBoard 卡没做 | [#2043] | MARS · 一手 |
| C08 | MARS 情景与压力测试 | 彭博：组合级情景与压力测试，前后交易分析；子类型（历史、自定义、预测）未核 | 没有 | 同 C03 | [#2042] | MARS · 一手 |
| C09 | AIM 下单与再平衡 | 彭博：多资产订单管理，含再平衡、基准与情景工具；下单建模与分配细节未列 | 部分 | 再平衡台：目标权重或数量对当前仓位，出交易清单（实际、在途、预计、目标四个数并排），不下单，「生成篮子」置灰（[再平衡台](../user/rebalance-desk.md)）；没有基准与情景工具 | [#2025] | AIM · 一手 |
| C10 | 跨券商多账户资产归集（GT） | 迅投：余额、持仓、市值一屏 | 部分 | 账户表列出全部账户权益；已新增 `RfqAccountRailCard` 跨场所账户轨与现金台账只读卡（汇总各场所保证金利用率、余量、强平距离、Top-1 集中度，并将未交收应收与可交易现金严格隔离，挂载于 `AccountsBody`/`RiskBoardBody`）；待多券商实盘快照与 FX 归集接入 | [#2039] | S3 · 一手（宣传） |
| C11 | 跨币种净值与敞口换算（GT） | 迅投：人民币口径，境内外 | 没有 | 没有汇率数据集（fx.rates 还没做，#1183），各账户按自己的币种显示、不折算；#2039 是否含换算待核对 | [#2039] | S3 · 一手（宣传） |
| C12 | 表格下单（PB） | 迅投：行列编辑多笔指令 | 没有 | 没有批量录单表（OrderBasket 卡没做）；再平衡台只出清单 | [#2025] | S4 · 一手 |
| C13 | 文件单交易（PB） | 迅投：批量导入指令，对接外部系统 | 没有 | 没有。并进 #2025 的 OrderBasket：文件或表格导入一批订单，只经执行网关，逐条过限额 | [#2025] | S4 · 一手 |
| C14 | 篮子调仓（PB） | 迅投：批量买卖、权重再平衡（qmt.md T01–T04） | 部分 | 再平衡台能按目标权重折成数量出清单；没有篮子对象与一键买卖 | [#2025] | S4 · 一手 |
| C15 | 调仓自由交易（PB） | 迅投：调仓中补单、撤单、改单 | 部分 | 订单表里单笔可补单、改单、撤单；没有「一次调仓」这个批次对象 | [#2025] | S4 · 一手 |
| C16 | 多腿套利（PB） | 迅投：多腿组合下单，统一管理价差与对冲腿（qmt.md T06） | 没有 | 没有。2026-11-25 新开票：先只做加密现货与永续的价差，A 股等 QMT 通道；排在数据可视化之后 | [#2316] | S4 · 一手 |
| C17 | 期权策略（PB） | 迅投：组合下单与希腊字母监控 | 等后端 | 没有期权链与希腊字母数据，期权仓位认不出（OptionsChain、GreeksBoard 卡没做） | [#2043] | S4 · 一手 |
| C18 | 产品对比分析（PB） | 迅投：绩效、风险、持仓并排，多产品横向对比 | 没有 | 没有；回测面板与交易日志各看各的，StrategyCompare 卡没做 | [#1994] | S4 · 一手 |
| C19 | 自动化工具：网格（PB） | 迅投：逆回购、打新、网格等固定动作自动执行；逆回购与打新见 N13 | 没有 | 运行中心只管外部引擎（Nautilus）的实例，没有网格这类固定动作的自动化；归属要定（与「下单策略」有关） | [#409] | S4 · 一手 |

## 4. 执行（订单管理、通道、算法与成本分析、下单前风控）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| D01 | EMSX（多资产执行管理） | 彭博：多资产、多风格（电子、语音）执行，可接自家与第三方系统 | 部分 | 一个唯一的执行网关（决策记录 0006）管几条通道：OKX、QMT 桥、回放、模拟盘；订单类型市价、限价、止损、止损限价，有效期 GTC、IOC、FOK、只挂单，括号单与二选一单；订单追踪见 D05；没有语音与多经纪商 | [#1995] | EMSX · 一手 |
| D02 | EMSX 经纪商路由与算法套件 | 彭博：约 2000 家经纪商、50 多个算法套件（媒体口径；彭博中文页写 1300+，口径不一） | 没有 | 算法单只能看（父单与子单的树、进度、与到达价的滑点，#1992 前两块），不能创建；没有经纪商路由 | [#1992] | `https://www.thetradenews.com/guide/bloomberg-3` · 二手；EMSX 一手页没有列算法 |
| D03 | TSOX 与 FXEM | 彭博：EMSX 之外的股票与外汇执行入口 | 等后端 | 美股只有 Alpaca L1 行情连接器，没有交易通道；外汇没有 | [#1995] | EMSX · 一手 |
| D04 | 盘前 TCA（`TCA <GO>`） | 彭博：下单前预估执行结果，EMSX、TSOX、FXEM 内可看，或用 `PTBB <GO>` | 没有 | 下单面板只估名义价值、手续费，永续的开多 / 开空按钮下各写保证金、可开、预估强平价（`SideButton`），没有冲击与成本的预估 | [#1992] | PRE · 一手 |
| D05 | BTCA 盘后 TCA（`BTCA <GO>`） | 彭博：成本拆为冲击、时机、价差、费用；250 多个基准；标准报告与阈值告警 | 部分 | 订单追踪（[追踪一笔单](../user/trace-an-order.md)）：意图、网关、场所回报、成交、台账连成一条线，到达价取法有出处，滑点按到达价中间价算基点与金额，有利的一边保留为负；没有按冲击、时机、价差、费用拆，没有基准库与阈值告警。到达价的新鲜度阈值是占位值，等测量（#2011） | [#1992] | BTCA · 一手 |
| D06 | AIM 下单前、成交后、日终合规检查 | 彭博：下单前合规，成交后与日终检查；规则引擎细节未核 | 部分 | 网关下单前按六种账户限额拒单：日亏、日盈、连亏、笔数、总名义敞口、Top-1 集中度，越限可通知、只许减仓或锁交易；用户文档写限额管回放账户（OKX 与 QMT 账户是否同样受限没逐个核）；没有成交后与日终检查，没有规则引擎 | [#2041] | AIM · 一手 |
| D07 | 统一交易管理（GT） | 迅投：下单、改单、撤单按规则路由各券商通道，回报归集 | 部分 | 下单、改单、撤单与回报归一经同一个网关；通道只有 OKX 与 QMT 桥，没有按规则在多个券商通道间路由 | [#1992] | S3 · 一手 |
| D08 | 统一算法服务（GT） | 迅投：主动与被动算法（TWAP、VWAP、POV、IS）同一调度层，按通道、品种、时段拆单 | 没有 | 没有创建算法单的调度层；图表里的 TWAP 是指标，不是算法单 | [#1992] | S3 · 一手 |
| D09 | 分通道执行表现复盘（GT） | 迅投：算法执行的事后评价 | 部分 | 单笔订单追踪有滑点与成交；没有按通道、算法汇总的执行质量 | [#2011] | S3 · 一手 |
| D10 | 统一风控三段（GT） | 迅投：事前单账户单券限额拦截；事中组合敞口预警；事后事件留痕与导出 | 部分 | 事前：账户级限额拦截有（见 D06）。事中：风险看板按利用率标正常、接近、越限，只有总名义敞口与 Top-1 两个暴露口径。事后：台账与订单追踪留痕，网关拒单有记录（订单表有「已拒绝」行），运行中心有干预记录表；没有统一的事件导出 | [#2041] | S3 · 一手 |
| D11 | 境内外统一调度（GT） | 迅投：A 股、港股通、QFII、海外期货 | 部分 | 加密（OKX）与 A 股（QMT 桥，没有在真实 QMT 与券商账户上验证，[QMT 桥](../user/qmt-bridge.md)）两条通道；没有港股通、QFII、海外期货 | [#1995] | S3 · 一手 |
| D12 | 多柜台支持（PB） | 迅投：集中柜台、快速柜台 | 部分 | A 股只规划了 QMT / miniQMT，XTP、CTP 等柜台没有（[接入通道](../architecture/trading/channels.md)） | [#1642] | S4 · 一手 |
| D13 | 内置算法：VWAP、TWAP、VP、ICEBERG（PB） | 迅投：自动拆单，降低冲击成本（冰山见 qmt.md A06） | 没有 | 同 D08 | [#1992] | S4 · 一手 |
| D14 | 全品种覆盖（PB） | 迅投：股票、期货、期权、ETF 统一交易 | 部分 | 加密现货与永续有；A 股股票经 QMT 桥；期货、期权没有，ETF 申赎没有（D18） | [#1995] | S4 · 一手 |
| D15 | 全方位风控（PB） | 迅投：事前、事中、事后，多层规则可配置 | 部分 | 同 D10 | [#2041] | S4 · 一手 |
| D16 | 五层风控设置（PB） | 迅投：按账户、产品、策略配置规则（分层限额） | 部分 | 有账户一层的限额；引擎实例有自己的额度（最大仓位、单笔名义上限、回撤线，决策记录 0042）；没有产品、品种、场所层，没有分层汇总 | [#2041] | S4 · 一手 |
| D17 | 限仓管理（PB） | 迅投：按品种、账户、产品设持仓上限 | 部分 | 总名义敞口与 Top-1 集中度（按账户）、引擎实例的最大仓位；没有按品种设持仓上限 | [#2041] | S4 · 一手 |
| D18 | ETF 交易专享（PB） | 迅投：申赎、套利、一二级联动（qmt.md X11、S02） | 等后端 | 没有 ETF 申赎清单与参考净值，没有申赎下单 | [#1642] | S4 · 一手 |
| D19 | 全品种统一接入（QMT） | 迅投：股票、期货、期权、港股、美股，一台终端跑多市场 | 部分 | 同 D14；美股只有行情 | [#1995] | S2 · 一手 |
| D20 | 策略实盘：账号设置，Python 策略实盘（迅投研） | 迅投：从投研端直接下实盘（qmt.md M01–M09） | 部分 | A 股账户经 QMT 桥看账户、持仓、订单，并下单、撤单（没有在真实 QMT 上验证）；实盘只经执行网关，不照搬「Python 策略直接实盘」 | [#1642] | S8 · 一手 |

## 5. 账务与对账（成交后匹配、台账、导出）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| E01 | AIM 成交后匹配、结算与对账 | 彭博：成交后匹配、结算与对账 | 部分 | 断线重连后网关对账补成交（OKX 按 clOrdId，QMT 全量，成交号去重；`planReconcile`）；OKX 重连后逐笔核对成交与手续费，账户面板一行结论，点开看差异（[重连核对](../user/trade-tables.md)）；没有能处理差异的对账工作台（BreakWorkbench 卡没做，#1952） | [#1952] | AIM · 一手 |
| E02 | 数据管理（PB） | 迅投：多资产交易流水、持仓明细、资金账户查询 | 部分 | 账户、仓位、订单、成交四张表加交易日志，读同一份台账（[交易表](../user/trade-tables.md)）；资金流水（资金费、手续费调整）没进台账；持仓历史与批次没有 | [#2030] | S4 · 一手 |
| E03 | 动态数据导出（PB） | 迅投：交易、持仓、绩效，自定义字段，下游报表对接。彭博：Excel 导出 | 部分 | 各表与交易日志各自导出 CSV（交易日志有导出对话框）；没有统一的字段选择。2026-11-25 新开票，导出要是全部数据，不跟着显示变少 | [#2317] | S4 · 一手 |

## 6. 运行与监督（告警与通知、健康与延迟、策略运行监控）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| F01 | ALRT 告警 | 彭博：告警功能；监视列表可在收盘涨跌超 2% 时提醒；价格阈值的菜单路径未核 | 部分 | 价格告警：十三种条件（穿越、上穿、下穿、高于、低于、进入、离开、通道内外、按幅度或百分比的涨跌），频率一次、每次、每分钟，可设过期；脚本标记可挂告警；判定在本机服务（决策记录 0041），通知渠道有 Webhook（飞书、Discord、Telegram、通用 JSON）与静默规则；没有新闻、基本面、经济数据类告警 | [#728] | `https://www.bloomberg.com/help/question/how-do-i-get-alerts-about-my-watchlist/` · 搜索摘要，待核对 |
| F02 | Server API（SAPI）与 Enterprise Console | 彭博：SAPI 服务端数据分发；Console 集中看连接系统的事件与告警 | 部分 | 运行中心「监控」页：连接、引擎、实例的灯、延迟分位、错误率、事件流（三级：要人处理、要人知道、只记录），告警路由与最近的投递；没有多台机器的汇总，没有服务端数据分发 | [#1991] | `https://professional.bloomberg.com/products/data/data-connectivity/server-api/`、`https://professional.bloomberg.com/products/data/data-connectivity/enterprise-console/` · 搜索摘要，待核对 |
| F03 | 1000+ 策略同时运行，策略运行监控一屏（QMT） | 迅投：逐条看运行状态、实盘延迟、当日盈亏，异常告警 | 部分 | 运行中心实例视图：外部引擎（Nautilus）实例的状态、额度（最大仓位、单笔名义上限、回撤线）、持仓、挂单、成交、停止；急停（按住确认，结果列出撤了哪些单）；没有按 1000 个量级验证过，逐策略当日盈亏没有 | [#1991] | S2 · 一手（宣传，数字待核对） |
| F04 | 实盘交易延迟 <1ms，毫秒级行情（QMT） | 迅投：信号到下单的延迟数字 | 部分 | 监控有延迟分位（p50、p95、p99）与错误率，窗口与样本数是起步值（#1996）；没有低延迟承诺，页面加本机服务的链路不是毫秒级设计 | [#1991] | S2 · 待核对（营销数字，没有测试方法） |
| F05 | 毫秒级极速交易响应，低延时撮合链路（PB） | 迅投：高频与日内执行 | 部分 | 同 F04 | [#1991] | S4 · 待核对（营销数字） |

## 7. 平台（工作区、命令、对外接口、AI、部署）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| G01 | Launchpad（工作区） | 彭博：自定义工作区，把多资产监视、告警、图表、新闻放在一屏 | 部分 | 工作区：格子里摆自选、图表、提醒、行情面板，联动组换品种，模板，布局撤销重做；「新闻」面板没有实装，监督屏模板（#2036）没做 | [#2036] | BT（搜索摘要，待核对） |
| G02 | BQuant 应用发布到 Launchpad | 彭博：策略作者把交互应用发给有权限的同事，并管版本 | 部分 | 扩展包有版本，本机安装，列表标内置或已安装，代码部件跑在跨源沙箱里（[扩展](../user/extensions.md)）；没有向同事分发与按人授权 | [#2047] | BQ · 一手 |
| G03 | 四面板与多显示器 | 彭博：一屏多窗格，多显示器布局 | 有 | 格子拆分、合并、换位，多窗口各看一个工作区，桌面版记每块屏幕上窗口的位置（[多窗口](../user/multi-window.md)）；设置与模板的分层与多显示器的重新设计另在 #398 | — | 待核对：未读到一手来源 |
| G04 | 功能码命令行与 `<GO>` | 彭博：输入功能码后按 GO 打开，如 `TCA <GO>`、`BTCA <GO>`、`MAPS <GO>` | 部分 | 命令搜索（Ctrl 或 ⌘ + K）一个框里查画图工具、指标、命令、周期、设置项、面板和布局动作，回车就做；A 股有拼音检索与键盘精灵；没有功能码体系 | [#2047] | BTCA、`https://professional.bloomberg.com/products/bloomberg-terminal/charts/` · 一手 |
| G05 | 助记符搜索 | 彭博：按关键字找功能码 | 有 | 命令搜索按名字找面板、命令、设置项；品种搜索按代码、简称、拼音 | — | 待核对：未读到一手来源 |
| G06 | 图表模板与快捷 | 彭博：预设图表应用与模板，减少重复设置 | 有 | 指标模板（`IndicatorTemplatesDialog`）、面板设置模板（存、套用、导出）、回放模板，工作区「从模板新建」与「存为模板」 | — | BC · 一手 |
| G07 | 联动（面板间联动） | 彭博：只读到图表可共享、多人实时共同编辑，未见面板间联动的描述 | 有 | 联动组 A、B、C……：换品种、周期，同步十字线与时间范围，跨窗口也生效 | — | BC · 待核对 |
| G08 | BLPAPI 与 Python 包 | 彭博：企业数据 API，提供 C++、Java、C#、Python 库，当前 v3.26.10.1 | 部分 | 外部程序走 MCP 端点（决策记录 0060，令牌按 Agent 发）与 `window.katana`，工具与界面同一道 guard；没有语言库与数据订阅 API | [#797] | `https://professional.bloomberg.com/support/api-library/` · 一手 |
| G09 | Excel 插件（Office 工具）与 BQL 公式 | 彭博：在 Excel 里取数；MODL 拖拽数据点可生成 BQL 公式 | 没有 | 没有表格取数插件；各表可导出 CSV | [#2047] | `https://www.bloomberg.com/professional/support/documentation/release-notes/` · 搜索摘要，待核对 |
| G10 | MARS API | 彭博：经 SAPI 与 B-PIPE 程序化调用风险分析 | 没有 | 没有对外的风险分析接口；风险看板只在界面里 | [#2047] | MARS · 一手 |
| G11 | ASKB（对话式 AI 助手） | 彭博：自然语言问数据，生成并保存工作流，回答附来源；页面未说能否下单；GA 时间待核对 | 部分 | 对话面板连外接的 Agent（OpenAlice 会话），Agent 用数据集描述与查询工具，报的数挂回取自哪条记录（0043）；无人值守任务能把问法存成定时任务；没有自带的模型，也不复刻成彭博数据入口；Agent 只给带来源的建议 | [#2047] | ASKB · 一手 |
| G12 | Bloomberg Enterprise MCP | 彭博：把企业 AI 应用接入彭博数据，附 AI 可读元数据与 Skills | 有 | 本机服务的 MCP 端点（#451 已合入）：令牌按 Agent 发、只存摘要，工具调用转给开着的页面经同一道 guard 执行；数据集可描述，工具表带说明；入口是我们自己的数据，不是彭博的 | — | BA · 一手 |
| G13 | Bloomberg Professional 手机 App | 彭博：手机看新闻、行情、告警与 IB；ASKB 固定在标签栏 | 没有 | 没有手机端；触屏与窄屏布局冻结（#914）；告警能经 Webhook 推到飞书、Telegram | [#914] | APP · 一手 |
| G14 | 本地部署，数据不出内网（私有化交付，QMT） | 迅投：终端、策略、成交数据留在本机或机构内网 | 部分 | 桌面版加本机服务，密钥放服务的保险箱，数据存本机仓库，网页版由本机服务提供（决策记录 0035）；多台设备同看一套行情与账户的局域网模式只是规格（#1092、#1093 没做），没有机构内网的统一部署与升级 | [#1092] | S2 · 一手（宣传） |
| G15 | xtquant 原生 Python API，加活跃社区与策略知识库 | 迅投 QMT 研究终端：原生 API 是主接口，社区是配套（qmt.md N01–N07） | 部分 | QMT 桥在一个独立的 Python 进程里用 xtquant 连 miniQMT，做账户、持仓、订单、下单撤单；行情与历史下载的 xtquant 接口没有接；社区见 N09 | [#1642] | S1 · 一手 |
| G16 | 投资助手 | 迅投 PB：常用操作的便捷化助手 | 部分 | 命令搜索、热键表、模板、Agent 工具（MCP 已合入）覆盖一部分高频动作；没有把常用操作录成可重放的工作流 | [#2047] | S4 · 一手 |
| G17 | 系统架构：外围服务对接柜台、行情，核心服务承载交易与风控（PB） | 迅投：外围与核心分层 | 部分 | 本机服务（行情、通道、台账、风控）加页面，外部引擎经桥接入（Nautilus）；引擎后端的公开契约（信号、健康、策略状态）还没有，工作台只认一条专用桥（#2038） | [#2038] | S4 · 一手 |
| G18 | AI 只取数：不自动下单、不预测涨跌、不给投资建议（Skills） | 迅投：边界声明，下单始终由人工确认 | 有 | 一致：Agent 输出只作带来源的建议，人接受后才生效，下单只经执行网关与人确认（决策记录 0011、0018） | — | S6 · 一手 |
| G19 | 安装到 Open Claw、Claude Code、Cursor、Codex（Skills） | 迅投：多客户端安装指令 | 部分 | MCP 端点可以接这些客户端；一键把 MCP 登记进它们的用户配置没有（#797） | [#797] | S6 · 一手（页面声明「已验证支持」，本仓没核） |

## 8. 不做（范围外与定了不做；每条一个理由）

理由分四类：彭博专有数据与模型（我们不卖数据、不自造全市场数据）、合规监察与卖方系统、社区与人工服务、券商侧业务。范围外的两条来自用户 2026-11-25 的范围决定。

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| N01 | MAC3 多资产风险模型 | 彭博：专有风险模型，PORT 内可调用；页面未给因子数与功能 | 不做 | 彭博专有模型，不复刻；风险看板的口径自己定 | — | BP · 一手 |
| N02 | PORT 气候转型情景 | 彭博：评估转型与物理风险对组合市值的影响 | 不做 | 依赖彭博气候数据集 | — | BP · 一手 |
| N03 | BTCA 同业网络（800 多家） | 彭博：与彭博同业网络比较经纪商、场所与算法 | 不做 | 依赖彭博的同业数据 | — | BTCA · 一手 |
| N04 | TOMS（卖方订单管理） | 彭博：面向卖方的订单管理，带 MiFID II 合规与监管报告连接 | 不做 | 卖方 OMS，与买方与自营的定位不符 | — | `https://www.bloomberg.com/professional/products/trading/order-management-system/toms/` · 搜索摘要，待核对 |
| N05 | Vault 通信合规与交易监控 | 彭博：归档、禁止通信、异常检测、调查、监管报告 | 不做 | 合规监察，[机构职能矩阵](../product/institutional-map.md)第 3 节已定不做；审计记录由决策日志与台账承担 | — | `https://professional.bloomberg.com/products/compliance/vault/` · 一手 |
| N06 | BVAL 估值定价 | 彭博：评估定价服务，覆盖固收与衍生品 | 不做 | 彭博专有定价，我们不做定价源；披露输入的做法见 A13 | — | BVAL · 一手 |
| N07 | IB（Instant Bloomberg） | 彭博：聊天网络，合规留存，可接机器人 | 不做 | 依赖彭博的用户网络 | — | `https://professional.bloomberg.com/products/bloomberg-terminal/collaboration-tools/instant-bloomberg/` · 一手 |
| N08 | 策略集市 | 迅投云策略：社区共享、订阅、表现公开 | 不做 | 社区类与分发生态（#171 已定） | — | S5 · 一手 |
| N09 | 社区、论坛、模拟排行、大赛 | 迅投：QMT 社区、论坛、模拟排行、中信大赛（大赛页没读） | 不做 | 社区类，不做（#171 已定） | — | S1 · 一手 |
| N10 | 策略代写 | 迅投：人工服务 | 不做 | 人工服务 | — | S1 · 待核对 |
| N11 | 公平交易分析回溯（GT） | 迅投：全市场全账户成交与风控触发明细，合规审计导出 | 不做 | 合规监察，同 N05；事件导出部分归 D10 | — | S3 · 一手 |
| N12 | 异常行为实时监控（PB） | 迅投：对敲、超限预警 | 不做 | 合规监察，同 N05；超限预警部分归 D06 | — | S4 · 一手 |
| N13 | 逆回购、打新（PB 自动化工具） | 迅投：固定动作自动执行 | 不做 | 券商与 A 股新股申购专属的自动化，不在两类客户的范围内 | — | S4 · 一手 |
| N14 | 银行间对接与自建柜台（PB） | 迅投：外围服务对接银行间与柜台 | 不做 | 券商侧托管；我们只经唯一执行网关接入通道 | — | S4 · 一手 |
| N15 | 迅投资管、持牌机构资管与券商侧的 PB、QMT | 迅投：持牌资管 tab，券商、基金、保险、银行理财子 | 不做 | 不在范围（用户 2026-11-25 定：只对专业投资者与专业机构） | — | S1 · 一手 |
| N16 | 算法总线与分发生态 | 迅投：技术服务伙伴（算法分发） | 不做 | 不在范围（同上） | — | S1 · 一手 |


[#409]: https://github.com/XartLab/KATANAview/issues/409
[#447]: https://github.com/XartLab/KATANAview/issues/447
[#626]: https://github.com/XartLab/KATANAview/issues/626
[#728]: https://github.com/XartLab/KATANAview/issues/728
[#797]: https://github.com/XartLab/KATANAview/issues/797
[#914]: https://github.com/XartLab/KATANAview/issues/914
[#1092]: https://github.com/XartLab/KATANAview/issues/1092
[#1105]: https://github.com/XartLab/KATANAview/issues/1105
[#1190]: https://github.com/XartLab/KATANAview/issues/1190
[#1642]: https://github.com/XartLab/KATANAview/issues/1642
[#1825]: https://github.com/XartLab/KATANAview/issues/1825
[#1952]: https://github.com/XartLab/KATANAview/issues/1952
[#1991]: https://github.com/XartLab/KATANAview/issues/1991
[#1992]: https://github.com/XartLab/KATANAview/issues/1992
[#1994]: https://github.com/XartLab/KATANAview/issues/1994
[#1995]: https://github.com/XartLab/KATANAview/issues/1995
[#2011]: https://github.com/XartLab/KATANAview/issues/2011
[#2023]: https://github.com/XartLab/KATANAview/issues/2023
[#2024]: https://github.com/XartLab/KATANAview/issues/2024
[#2025]: https://github.com/XartLab/KATANAview/issues/2025
[#2027]: https://github.com/XartLab/KATANAview/issues/2027
[#2030]: https://github.com/XartLab/KATANAview/issues/2030
[#2034]: https://github.com/XartLab/KATANAview/issues/2034
[#2036]: https://github.com/XartLab/KATANAview/issues/2036
[#2038]: https://github.com/XartLab/KATANAview/issues/2038
[#2039]: https://github.com/XartLab/KATANAview/issues/2039
[#2041]: https://github.com/XartLab/KATANAview/issues/2041
[#2042]: https://github.com/XartLab/KATANAview/issues/2042
[#2043]: https://github.com/XartLab/KATANAview/issues/2043
[#2047]: https://github.com/XartLab/KATANAview/issues/2047
[#2053]: https://github.com/XartLab/KATANAview/issues/2053
[#2170]: https://github.com/XartLab/KATANAview/issues/2170
[#2187]: https://github.com/XartLab/KATANAview/issues/2187
[#2273]: https://github.com/XartLab/KATANAview/issues/2273
[#2315]: https://github.com/XartLab/KATANAview/issues/2315
[#2316]: https://github.com/XartLab/KATANAview/issues/2316
[#2317]: https://github.com/XartLab/KATANAview/issues/2317

---

## 补充对照：Talos RFQ Platform 与机构衍生品/风控对齐（读取日期：2026-12-27）

> **出处与披露限制**：读自官方页面 `https://www.talos.com/our-solutions/rfq-platform`、`https://www.talos.com/our-solutions/trading`、`https://www.talos.com/our-solutions/portfolio-and-risk-management`、`https://www.talos.com/our-solutions/treasury-and-settlement`、`https://www.talos.com/provider-network` 及官方公告（FalconX 电子 OTC 期权、Sniper/Basket RFQ/OTC Loan Booking，2026-12-27 一手读取）。Talos RFQ Platform 页面当前显著标有 **COMING SOON**，多资产/多腿功能注明 ***Not available to all clients***，且 Loans/Repos/Forwards 标为 *(coming soon)*；Treasury & Settlement 注明 Talos 不直接经手客户资金流。下表仅作为机构级接口契约与工程验收参照，**不把厂商路线图视为已普遍交付能力，更不假设 OKX/QMT/UTA 已支持多 LP 场外询价**。

**核心工程边界**：离散多 LP 询价（[#2629]）≠ 交易所连续 L2 盘口 / 合成价差多腿（[#2316]）；LP 报价 ≠ 已成交持仓与希腊值（[#2043]、[#2445]）；Spread-to-Fix 定盘公布前保持 `unknown`，公布后仅追加估值修订不改原报价（[#2629]、[#2627]）；无外部 LP 能力时清晰标示 `unavailable`，不另开独立 RFQ 平台页，不影响普通交易所委托与篮子功能（[#2031]、[#2038]）；Pre-Trade Mandate 服务端网关强拦截、前端不可绕过（[#2041]、[#2626]），未交收在途资金绝不计入可交易现金（[#2039]）。

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| T01 | 多 LP 发起询价与能力发现 | Talos RFQ：向多家 LP 发起离散询价、收集报价并声明产品与授权能力 | 部分 | `RfqProviderCapabilities` + `RfqRequest` + `RfqQuote` + `@katanaview/market/wire/rfq` + `dev/sim-rfq-provider.ts`；待真实外部 LP 凭证接入 | [#2629]、[#2038] | Talos RFQ / Provider Network · 一手 |
| T02 | 有效报价可比过滤与 TTL 过期管理 | Talos RFQ：同口径可比报价排序、足量校验与 TTL 过期淘汰并保留淘汰原因 | 有 | `compareRfqQuotes`（同品种/方向/单位/币种/基准与时窗/足量/未过期，显式输出淘汰理由） | [#2629] | Talos RFQ · 一手 |
| T03 | Standardized Spread-to-Fix 相对定盘报价 | Talos RFQ：以基准定盘价叠加固定基点定价，定盘前不填预测值、公布后追加修订 | 有 | `evaluateSpreadToFix` + `evaluateBasketFixing`（`fix*(1+bps/10000)`、定盘前 `unknown`、追加修订、缺腿标 `incomplete`） | [#2629]、[#2627] | Talos RFQ · 一手 |
| T04 | 多资产篮子与逐腿执行回执衔接（非原子） | Talos RFQ：支持现货与衍生品篮子逐腿成交回执、部分成交与幂等对账 | 有 | `reconcileRfqReceipts` 幂等去重/乱序收敛/超时保持 `pending_verification`，与 [#2316] 交易所多腿严格隔离 | [#2445]、[#2316]、[#1992] | Talos RFQ · 一手（*限客户） |
| T05 | 期权与大宗 OTC 成交导入与敞口隔离 | Talos RFQ / FalconX：OTC 期权与大宗成交只将已确认腿计入组合持仓与希腊值 | 有 | `computeConfirmedOtcPositionSummary` 仅汇总已确认腿持仓/希腊值，未确认腿单列残差 | [#2043] | Talos RFQ / FalconX Options · 一手 |
| T06 | 4 桶 RFQ 成交后 TCA | Talos RFQ / Analytics：拆分 LP 选择差、执行滑点、费用资金成本与未成交/修正残差 | 有 | `analyzeRfqTca`（含 LP A/B 淘汰解释、正负改善符号、定盘前后重算、差异单列 `residuals`） | [#2627]、[#1992] | Talos RFQ / Analytics · 一手 |
| T07 | 成交后组合分配与未归属残差隔离 | Talos PMS：将成交与费用按目标策略/子账户守恒分配，严禁抹平残差 | 有 | `allocateRfqReceipt`（精确守恒，未分配部分显式归入 `unattributed`）+ `RfqSettlementCreditPanel` 只读分配守恒视图（挂载于 `RfqWorkbenchSection`/`ExecutionsPage`/`RiskBoardBody`/`AccountsBody`） | [#2025] | Talos PMS · 一手 |
| T08 | 非托管对手方结算批次与信用敞口 | Talos Treasury & Settlement：对手方结算状态跟踪、净敞口聚合与台账现金流映射（不自动划转资金） | 部分 | `applySettlementUpdate` + `summarizeCounterpartyCredit` + `toLedgerCashflowEntries` + `RfqSettlementCreditPanel` 非托管敞口与已交收现金流视图（挂载于 `AccountsBody`/`ExecutionsPage`/`RiskBoardBody`）；待实盘对账单接入 | [#2030]、[#1992] | Talos Treasury & Settlement · 一手 |
| T09 | 外部 Provider 契约与现有宿主面板只读挂载 | Talos RFQ / Provider Network：在现有订单/持仓/成交/风险看板中按能力门控嵌入只读视图 | 部分 | `RfqProviderAdapter` + `src/panels/kit/rfq/` 全套只读组件（含 `RfqAccountRailCard`）已按可选属性挂载到 `OrdersBody`/`OrderTicketBody`/`PositionsBody`/`JournalBody`→`ExecutionsPage`/`RiskBoardBody`/`AccountsBody`（不另开独立页）；待真实外部 LP 通道接入 | [#2038]、[#2031] | Talos RFQ / Provider Network · 一手 |
| T10 | 借贷、回购与远期（Loans, Repos, Forwards） | Talos RFQ *(coming soon)* / OTC Loan Booking：固定与开放期限借贷、回购抵押率与远期/NDF 估值 | 部分 | `otc-credit-forward.ts`（`ACT/365` 精确 `bigint` 应计、LTV、`coming_soon_unsupported` 能力阻断、零自动划转）+ `RfqExtendedOtcBookCard` 只读视图（挂载于 `PositionsBody`）；待真实场外信贷通道接入 | [#2043]、[#2039]、[#2031] | Talos RFQ / OTC Loan Booking · 一手 |
| T11 | 期权定价、二阶希腊值与 SVI 无套利波动率曲面 | Talos Risk / Cloudwall：线性与币本位反向 Black-76、Vanna/Volga/Charm、SVI 蝶式/日历无套利与 25Δ RR/BF | 有 | `@katanaview/options` 纯计算包（`black76.ts`、`vol-surface.ts`，零外部依赖、零 Node/DOM） | [#2448]、[#2442]、[#2449] | Talos Risk / Cloudwall · 一手 |
| T12 | 多腿全重估情景矩阵、永续对冲与模拟期权链 | Talos Risk：Spot×Vol 2D 全重估压力网格（非局部泰勒）、永续 Delta 对冲测算、Greek P&L 归因与确定性 BTC 期权链 | 有 | `portfolio-scenario.ts` + `packages/service/src/dev/sim-option-chain.ts`（对齐 #2566 黄金基线 `5713.77` / `0.528569`）+ `RfqOptionChainTable` T 型报价矩阵与 `RfqPnlAttributionCard` 7 项希腊值归因卡（挂载于 `PositionsBody`/`RiskBoardBody`） | [#2450]、[#2566]、[#2042] | Talos Risk / Cloudwall · 一手 |
| T13 | 预测市场二元与多结果事件合约 RFQ | Talos RFQ：二元 YES/NO 与互斥多结果事件合约报价、隐含概率与和-to-1 校验 | 部分 | `prediction-market.ts` 纯校验/隐含概率/到期交割估算 + `RfqExtendedOtcBookCard` 预测市场只读页签（挂载于 `PositionsBody`），未接外部事件市场实盘路由 | [#2043]、[#2031] | Talos RFQ · 一手 |
| T14 | 四层 Pre-Trade Mandate 合规与 Aladdin 式 What-If | Talos Portfolio & Risk：标的/策略/场所/账户四层限额、冷静期、跨策略自对冲告警、快照版本失效与服务端强制拦截 | 有 | `mandate-compliance.ts` + `gateway/rfq-intake.ts`（`allowFrontendBypass: false`、缺数阻断 `unknown_data_blocked`、排除未交收在途资金）+ `RfqMandateWhatIfCard` | [#2041]、[#2626]、[#2039]、[#2042] | Talos Portfolio & Risk · 一手 |
| T15 | Rust/WASM 零拷贝定量计算与 4 视图机构可视化 | Talos Risk / Analytics：Rust `i128` 权威预言机 + SVI 曲面热图、2D 全重估与泰勒偏差、8 项希腊值剖面及 4 桶 TCA / Mandate 图表 | 有 | `@katanaview/options-wasm`（零依赖 Rust/WASM + 12 项原生 `cargo test` 预言机）+ `RfqVolSurfaceCanvas` / `RfqScenarioHeatmapCanvas` / `RfqTcaMandateChart` / `RfqOptionChainTable` / `RfqPnlAttributionCard` / `RfqSettlementCreditPanel` / `RfqExtendedOtcBookCard` 全套 KatanaUI 原生视图 | [#2442]、[#2450]、[#2627]、[#2041] | Talos Risk / Analytics · 一手 |

[#2031]: https://github.com/XartLab/KATANAview/issues/2031
[#2442]: https://github.com/XartLab/KATANAview/issues/2442
[#2445]: https://github.com/XartLab/KATANAview/issues/2445
[#2448]: https://github.com/XartLab/KATANAview/issues/2448
[#2449]: https://github.com/XartLab/KATANAview/issues/2449
[#2450]: https://github.com/XartLab/KATANAview/issues/2450
[#2566]: https://github.com/XartLab/KATANAview/issues/2566
[#2626]: https://github.com/XartLab/KATANAview/issues/2626
[#2627]: https://github.com/XartLab/KATANAview/issues/2627
[#2629]: https://github.com/XartLab/KATANAview/issues/2629
