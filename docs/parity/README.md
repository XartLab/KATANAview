# 功能对齐表

[算法交易缺口按一次能补几行排序](algo-trading.md)（#3528）附工作台逐行实测、模拟与真实通道边界。

拿参照产品的功能逐项对 KatanaConsole，看我们有什么、差什么，缺口按工作包拆成 issue 跟踪。
范围是用户 2026-10-09 定的：**ATAS X 全量**（订单流与盯盘的上限，它有的我们都要有）、**TradingView 的图表**、**OpenMarket 的面板**（2026-10-23 加上 wrun 示例库的图上输出）；
2026-10-21 加上 **TSP 的 A 股功能**（用户：TSP 的功能比 vibe-astock 全得多；2026-10-15 已定只参考它的功能、不搬代码）。
2026-11-07 加上 **QMT**（迅投 QMT、miniQMT 与 xtquant；[#1642](https://github.com/XartLab/KATANAview/issues/1642) 要让 KATANA 能做 A 股量化交易）。QMT 表的缺口行暂归跟踪票 #1642，下面的工作包表还没有 QMT 这一列；用户定下范围、拆了工作包以后再补。
2026-11-14 加上 **DSA**（ZhuLinsen/daily_stock_analysis，多市场 AI 分析与推送）。同日用户定：**TSP 与 DSA 有的功能我们都要支持，做得更好、性能更高，KATANA 是两者的超集**（[decisions.md](../decisions.md)）。DSA 表同时判面板与引擎后端（开箱是开源默认后端，0050；内部用的 k-atana 不算产品状态），缺口行暂归 #1642，按模块开父 issue 后再换；工作包表同样还没有 DSA 这一列。

| 文件 | 参照 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|---|
| [ATAS X 对齐表](atas-x.md) | ATAS X 8.0.15（模块、图表、指标逐个、绘图、Smart DOM、成交带、交易、回放与统计、热力图、告警、工作区、连接器） | 1023 | 348 | 224 | 381 | 67 | 3 |
| [TradingView 对齐表](tradingview.md) | TradingView 网页版图表（图型、内置指标与形态与策略、画图工具、图表设置、坐标轴、工具栏与交互）与图表之外的平台（筛选器、自选、告警、布局、交易、策略测试、小组件） | 833 | 436 | 148 | 132 | 116 | 1 |
| [OpenMarket 对齐表](openmarket.md) | OpenMarket（面板、图表、工作区、告警、交易、数据、方案、wrun 脚本、期权） | 559 | 137 | 135 | 139 | 105 | 43 |
| [TSP 对齐表](tsp.md) | TSP（tick-stock-panel，A 股本地工作台：看板、自选、选股、回测、因子、监控推送、异动、梯队与板块、财务、复盘、模拟盘、数据源、开放接口） | 265 | 122 | 71 | 23 | 1 | 48 |
| [QMT 对齐表](qmt.md) | QMT（迅投 QMT 与 miniQMT、xtquant：行情看盘、数据下载、A 股基础数据、选股、策略编辑器、回测、模型交易、下单与委托类型、算法交易、组合交易、条件与风控、交易查询、两融、新股与 ETF 期权期货、接口与运行环境） | 161 | 6 | 66 | 71 | 18 | 0 |
| [DSA 对齐表](dsa.md) | DSA（daily_stock_analysis：AI 报告与大盘复盘、决策信号、Agent 问股、选股、建议回测、告警、持仓、数据源、资讯、模型、通知渠道、Bot、调度与部署、网页工作台、开放接口） | 134 | 2 | 33 | 97 | 1 | 1 |
| [机构级对齐表](institutional.md) | 彭博终端与迅投（迅投研、QMT 研究终端、GT、PB、云策略）：数据平台、研究、组合与资金、执行、账务与对账、运行与监督、平台，末尾列不做；只对专业投资者与专业机构两类客户，引擎类不做（统计由工作流重算，此行为占位） | 132 | 8 | 65 | 23 | 12 | 24 |
| [复盘吧对照表](fupanba.md) | 复盘吧（84x.cn：看盘工作台盘中 14 格与模板、盘前、盘后复盘、题材与选股页、工作台功能与组件库）；2026-11-20 起，**暂不计入下面的合计与工作包表**；复盘吧一侧转自仓库里的记录，没有重新读站点 | 63 | 26 | 15 | 8 | 14 | 0 |
| [go-stock 对照表](go-stock.md) | go-stock（ArvinLovegood/go-stock：自选与个股、K 线、信号监控与扫描、市场行情、基金、复盘策略与计划、AI 智能体、合约行情与自动交易）；只看功能、不拿代码（用户 2026-11-30 定）；**暂不计入下面的合计与工作包表** | 87 | 28 | 29 | 30 | 0 | 0 |
| [Borearis 对照表](borearis.md) | Borearis（borearis.com：关键点位、短线与波段信号、形态信号、实盘追踪、研究与工具）；只看功能；**暂不计入下面的合计与工作包表** | 35 | 7 | 6 | 22 | 0 | 0 |
| [Talos 对照表](talos.md) | 执行分析、组合、风控、资金与询价（#3528）。按工作流核对，暂不计入下面的合计与工作包表 | 50 | 0 | 33 | 5 | 3 | 9 |
| **合计** | | **3107** | **1059** | **742** | **866** | **320** | **120** |

跟踪单：[#154](https://github.com/XartLab/KATANAview/issues/154)。

## 状态怎么定

每一行是参照产品里一个用户看得到的功能，「原名」保留参照的英文名，「出处」是读到它的那一页。状态有四种：

- **有**：在我们产品里真能用到（模拟行情下看得到、点得动），行为对得上参照。
- **部分**：有，但缺参照的一些模式、参数或子功能，「我们这边」写缺什么。
- **没有**：没有。只有入口（菜单、目录、设置项、按钮在，背后没实装）也算没有，写「有入口」。
- **不做**：用户定了不做，「我们这边」写理由，决定记进 [decisions.md](../decisions.md)。

「等后端」这个状态 2026-11-28 用户定取消（「等后端」不该存在）：要账户、下单、券商连接、MBO、期权、新闻、持仓量历史这类后端或数据的功能，做了多少就记「有」或「部分」，没做就记「没有」，差什么写在「我们这边」，别用状态把它搁置。ATAS X 表第 1、2、4–11 节已按此重判（[#2439](https://github.com/XartLab/KATANAview/issues/2439)）；其余表和 ATAS X 表第 3、12、13、14 节里残留的「等后端」行没有重判，按「没有」或「部分」读，下次重判时改掉。

说明里写「建议不做」的，是 Claude 的建议（参照的收费分级、只属于参照自己生态的东西、浏览器里没有的桌面能力等），归到 [#171](https://github.com/XartLab/KATANAview/issues/171) 等用户逐条定；定了不做的，状态改成「不做」并写理由。

判定方式：2026-10-09 逐行对代码找证据（面板、设置项、工具、引擎实现）；设置项在不算功能在，要有代码真读它、真影响画面。没有逐项在浏览器里跑过，
所以「有」是按代码判断的；做到某一项时发现不对，直接改表。

## 工作包

缺口（部分 / 没有 / 等后端）每一行都归到一个工作包，表里「issue」一列就是它。工作包动手前照[工作流程](../contributing/workflow.md)再开子 issue、拆小。

2026-10-24 起，TradingView、ATAS X、OpenMarket 三张表的缺口行大多已经拆成具体的票：约半天一张，是对应工作包的子 issue，票里写死判定命令，
表里「issue」一列直接指那张票（下面工作包表的计数因此只剩还没拆的行）。还指着工作包的，是没拆的三类：等用户定的建议不做（#171）、
先核实的（#170）、要付费数据的（#173 已按不付费订阅的决定关闭：期权、链上、ETF、基本面、MBO、COT、期货、美股等）。

| issue | 工作包 | 缺口行 | ATAS | TV | OM | TSP | 建议 |
|---|---|---|---|---|---|---|---|
| [#155](https://github.com/XartLab/KATANAview/issues/155) | 只有入口的设置与按钮：补上或删掉 | 2 | 0 | 0 | 0 | 2 | 第 1 |
| [#156](https://github.com/XartLab/KATANAview/issues/156) | 绘图工具 | 2 | 1 | 0 | 1 | 0 | 往后 |
| [#157](https://github.com/XartLab/KATANAview/issues/157) | 指标通用能力（样式、移格、模板、告警、管理器） | 5 | 2 | 1 | 2 | 0 | 第 3 |
| [#158](https://github.com/XartLab/KATANAview/issues/158) | 经典技术指标 | 6 | 0 | 0 | 0 | 6 | 往后，分批 |
| [#159](https://github.com/XartLab/KATANAview/issues/159) | 订单流、盘口与热力类指标 | 0 | 0 | 0 | 0 | 0 | 第 4 |
| [#160](https://github.com/XartLab/KATANAview/issues/160) | 联动、工作区与外壳 | 4 | 1 | 0 | 0 | 3 | 第 5 |
| [#161](https://github.com/XartLab/KATANAview/issues/161) | 图表补齐（图型、价格轴、时间轴、设置、交互） | 7 | 6 | 1 | 0 | 0 | 第 5 |
| [#162](https://github.com/XartLab/KATANAview/issues/162) | 告警补齐 | 9 | 0 | 7 | 2 | 0 | 第 6 |
| [#163](https://github.com/XartLab/KATANAview/issues/163) | 市场回放补齐 | 6 | 5 | 1 | 0 | 0 | 第 6 |
| [#164](https://github.com/XartLab/KATANAview/issues/164) | 市场深度补齐 | 17 | 17 | 0 | 0 | 0 | 第 6 |
| [#165](https://github.com/XartLab/KATANAview/issues/165) | 磁带、Bid/Ask Tape、所有价格补齐 | 0 | 0 | 0 | 0 | 0 | 第 6 |
| [#166](https://github.com/XartLab/KATANAview/issues/166) | 热力图补齐 | 0 | 0 | 0 | 0 | 0 | 第 6 |
| [#167](https://github.com/XartLab/KATANAview/issues/167) | 自选与 OpenMarket 面板补齐 | 0 | 0 | 0 | 0 | 0 | 第 6 |
| [#168](https://github.com/XartLab/KATANAview/issues/168) | K 线形态与图表形态识别 | 0 | 0 | 0 | 0 | 0 | 往后 |
| [#169](https://github.com/XartLab/KATANAview/issues/169) | 脚本、策略与回测 | 0 | 0 | 0 | 0 | 0 | 并进 #176 |
| [#170](https://github.com/XartLab/KATANAview/issues/170) | 参照未核实的项：先核实再定 | 46 | 14 | 16 | 16 | 0 | 做到时核实 |
| [#171](https://github.com/XartLab/KATANAview/issues/171) | 建议不做（待定） | 119 | 42 | 12 | 51 | 14 | 等用户定 |
| [#172](https://github.com/XartLab/KATANAview/issues/172) | 等后端：交易、账户与交易统计 | 4 | 2 | 0 | 2 | 0 | 等后端 |
| [#173](https://github.com/XartLab/KATANAview/issues/173) | 等后端：数据产品（期权、MBO、新闻、链上、外部数据） | 198 | 41 | 76 | 81 | 0 | 等后端 |
| [#441](https://github.com/XartLab/KATANAview/issues/441) | 本机服务：数据集契约与 query.get | 1 | 0 | 0 | 0 | 1 | 数据面板线 |
| [#442](https://github.com/XartLab/KATANAview/issues/442) | 分析组件：query 函数、取不到写原因 | 0 | 0 | 0 | 0 | 0 | 数据面板线 |
| [#443](https://github.com/XartLab/KATANAview/issues/443) | 分析组件：视图目录补组件 | 0 | 0 | 0 | 0 | 0 | 数据面板线 |
| [#444](https://github.com/XartLab/KATANAview/issues/444) | 联动：板块、交易日两个通道 | 0 | 0 | 0 | 0 | 0 | 数据面板线 |
| [#445](https://github.com/XartLab/KATANAview/issues/445) | 目录列内置工具；我的工具 | 0 | 0 | 0 | 0 | 0 | 数据面板线 |
| [#446](https://github.com/XartLab/KATANAview/issues/446) | Agent：列目录、描述数据集、提工具 | 3 | 0 | 0 | 0 | 3 | 数据面板线 |
| [#447](https://github.com/XartLab/KATANAview/issues/447) | A 股公开数据连接与每日存档 | 0 | 0 | 0 | 0 | 0 | 数据面板线 |
| [#448](https://github.com/XartLab/KATANAview/issues/448) | A 股看板六个内置工具 | 8 | 0 | 0 | 0 | 8 | 数据面板线 |
| [#450](https://github.com/XartLab/KATANAview/issues/450) | 用一份配置接一个源、按数据集选源 | 2 | 0 | 0 | 0 | 2 | 数据面板线 |
| [#451](https://github.com/XartLab/KATANAview/issues/451) | 本机服务对外开放（先写决策记录） | 5 | 1 | 0 | 4 | 0 | 先写决策记录 |
| [#586](https://github.com/XartLab/KATANAview/issues/586) | 图表引擎：区间框与线段 | 0 | 0 | 0 | 0 | 0 | 图上原语，先做 |
| [#587](https://github.com/XartLab/KATANAview/issues/587) | 图表引擎：形状标记与文字标签 | 0 | 0 | 0 | 0 | 0 | 图上原语，先做 |
| [#588](https://github.com/XartLab/KATANAview/issues/588) | 图表引擎：按根涂背景 | 0 | 0 | 0 | 0 | 0 | 图上原语，先做 |
| [#589](https://github.com/XartLab/KATANAview/issues/589) | 图表：指标的 HUD 读数卡 | 0 | 0 | 0 | 0 | 0 | 图上原语，先做 |
| [#590](https://github.com/XartLab/KATANAview/issues/590) | 指标：日线价位 | 2 | 2 | 0 | 0 | 0 | 现有数据可做 |
| [#591](https://github.com/XartLab/KATANAview/issues/591) | 指标：成交量异动 | 0 | 0 | 0 | 0 | 0 | 现有数据可做 |
| [#592](https://github.com/XartLab/KATANAview/issues/592) | 指标：VWAP 重置周期与标准差带 | 0 | 0 | 0 | 0 | 0 | 现有数据可做 |
| [#593](https://github.com/XartLab/KATANAview/issues/593) | 指标：交易时段框 | 3 | 1 | 1 | 1 | 0 | 等 #586、#587 |
| [#594](https://github.com/XartLab/KATANAview/issues/594) | 指标：市场 HUD 与时段 HUD | 2 | 0 | 0 | 2 | 0 | 等 #589 |

「建议」一列是 Claude 提的顺序，用户可以改。理由：先清掉点了没反应的假入口（量小、最伤信任）；绘图三个参照都有、我们一个都画不了，是最大的缺口；
加大批指标之前先有样式、移格、告警这些通用能力；联动与图表细项、各面板小项随后；形态识别与脚本排后；等后端的不做前端空壳。

2026-10-09 用户改了优先级（见 [decisions.md](../decisions.md)）：前期重点是量化分析与交互，先做工具组件与扩展（#176）、交易心理与风控手册（#177）；
绘图（#156）、经典指标（#158）、形态识别（#168）往后放，脚本、策略与回测（#169）并进 #176。上表「建议」一列已按此改过。

## 怎么维护

- **PR 只改行，不提交统计。** 统计（本文件的总表与工作包行、各份表开头的计数与合计）由 main 上的工作流 [parity-stats.yml](../../.github/workflows/parity-stats.yml)
  在每次改了 `docs/parity/**` 的推送后重算并提交（`docs: 对齐表统计重算`，#1264）。不要把 `pnpm parity:fix` 算出的统计提交进 PR：并行的 PR 会在统计行上冲突。
- 做完一项：在同一个 PR 里把对应行改成「有」（或「部分」并写还缺什么），「issue」列改成「—」。一个工作包的行都不再是部分 / 没有，就关掉它。
- 定了不做：状态写「不做」，「我们这边」写理由，记进 [decisions.md](../decisions.md)。
- 参照出了新功能：按原表格式加行，标状态、归工作包。重新调研整份表时，在各文件开头改调研日期与版本。
- 表格很长，查某个工作包就在文件里搜它的 issue 号（如 `#156`）。
- 本地想看统计：`pnpm parity:fix` 重写各文件的统计表、本文件的文件行与工作包行（要 Python 3）；看完把统计的改动丢掉，只提交行的改动（`git add -p`）。
  `pnpm parity:check` 在 PR 里只核对行（列数、状态取值、issue 列、出处），统计过期不会失败；`pnpm parity:check:counts` 才核对统计与行是否一致。
  合并分支后可以用 `python3 scripts/parity/lost.py <分支>` 查分支改过的行有没有在合并里丢掉。
