# QMT 对齐表

QMT（迅投 QMT：券商版「QMT」、投研端、不带界面的 miniQMT，以及 Python 包 xtquant）的功能逐行对 KatanaConsole：行情与看盘、数据下载、A 股基础数据、选股、策略编辑器、回测、模型交易、下单与委托类型、算法交易、组合（篮子）交易、条件与触价、风控与账户、交易查询与回报、两融、新股与 ETF / 转债 / 期权 / 期货、xtquant 与 miniQMT、券商与账号、迁移与生态。

- 来源：只用迅投官方知识库 dict.thinktrader.net（下称「知识库」）。读取日期 2026-11-07，用 HTTP 直接读到页面原文：`nativeApi/`（xtquant 的行情模块 xtdata、交易模块 xttrader、常见问题）、`innerApi/`（内置 Python：快速开始、界面操作、变量约定、系统函数、行情函数、交易函数、回报回调、枚举常量）、`VBA/`、`dictionary/`（数据字典：股票、基金、债券、迅投因子）、`freshman/`（QMT 与投研端新手教程）。没有把 QMT 客户端装起来跑过，「QMT 怎么做」只写文档里读到的。
- 出处写法：`inner/` 指 `dict.thinktrader.net/innerApi/`，`native/` 指 `nativeApi/`，`dict/` 指 `dictionary/`，`fresh/` 指 `freshman/`，后面是页名与章节（页面里的函数名或标题）；行里没有写日期的都是 2026-11-07。
- **读不到官方原文的标「待核对」，不编。** 券商版 QMT 的界面功能（条件单、风控模块、一键买卖界面、独立交易、各券商定制的算法）知识库里没有逐项文档，这类行的「QMT 怎么做」只写知识库里出现过的字样，状态按我们这边判定，出处写「待核对」。开通门槛、资产要求、监管报备在知识库里也没有，不列行，见[接入通道](../architecture/trading/channels.md)的 A 股一节（同样待核对）。
- 「QMT 的 Python 策略」是在 QMT 进程里跑的（内置 Python，`init` / `handlebar`），xtquant 是在 QMT 之外的 Python 里连 miniQMT 收行情、下单。两条路并列，行里分开写。
- 范围：2026-11-07 用户在 [#1642](https://github.com/XartLab/KATANAview/issues/1642) 定的方向是让 KATANA 能做 A 股量化交易；这会改动 decisions.md 2026-10-15「只做前端；策略、回测、因子这些引擎不做」，待用户确认范围。**本表只列功能和现状，不替用户改那条决定**：引擎类的行（策略编辑器、回测、模型交易的运行时、算法交易）「我们这边」按 2026-10-15 的现状写「没有」，并写明这是 #1642 要定的。
- 「我们这边」读的是仓库里现有的代码与文档：分析工具（决策记录 0030）、A 股公开数据连接（[用户文档](../user/ashare-public-data.md)）、品种主表与代码映射（0047）、本地数据仓库（0045）、执行网关与交易锁与风控（[网关](../architecture/trading/gateway.md)）、外部引擎桥（[外部引擎](../architecture/trading/engines.md)，Nautilus 没有 A 股适配器）、A 股交易规则（`packages/market/src/rules-cn.ts`）。
- 状态口径见 [对齐表说明](README.md#状态怎么定)。「等后端」在这张表里主要指：要 A 股券商账户与下单通道（QMT / miniQMT 之类，见 [#1642](https://github.com/XartLab/KATANAview/issues/1642) 的第 1 路调研），或要我们还没接的 A 股数据。状态读文档和代码判定，没有逐项在浏览器里跑过。
- 「issue」列：[#1642](https://github.com/XartLab/KATANAview/issues/1642) 是这批对齐的跟踪票，缺口行暂归它，拆工作包前不进 README 的工作包表（那张表没有 QMT 这一列）；已有对应工作包的写那张票。「—」只用于状态是「有」的行。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. 行情与看盘 | 0 | 0 | 0 | 0 | 0 | 0 |
| **合计** | **0** | **0** | **0** | **0** | **0** | **0** |

## 1. 行情与看盘（行情界面、键盘精灵、分时与多股、自选板块、Level2）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| K01 | 行情界面 | 登录后的主界面：板块列表、K 线与分时、个股；「行情」按钮查看行情连接状态与切换行情站点 | 部分 | 图表、自选、市场深度面板在工作区里摆成一屏；A 股行情来自「A 股公开数据」网页源，不是券商行情；没有「板块列表」整页 | [#1642] | `fresh/rookie` § 行情设置、基础操作 |
| K02 | 键盘精灵 | 敲代码或首字母缩写，选品种、策略或指标，直接在当前图上运行 | 部分 | 命令行与品种搜索有；按拼音首字母缩写找品种、找指标没有读到实现，待核对 | [#1642] | `fresh/rookie` § 策略指标；`inner/interface_operation` § 策略运行 |
| K03 | 分时图 | 分时走势与 K 线用 F5 互切；F3 / F4 直接切上证指数、深证成指分时 | 部分 | 图表有 1 分钟以上的 K 线周期；日内走势线（价格线加均价线加量）这个图型没有对应，待核对 | [#1642] | `inner/interface_operation` § 操作界面快捷键 |
| K04 | 多股同列与多周期同列 | Ctrl+M 跳多股同列，Ctrl+X 跳多周期同列，Ctrl+←/→ 在多图里同步移十字线 | 部分 | 工作区能摆多个图表面板并按联动组换品种；没有「一键铺多股或多周期」的整页，十字线跨图同步没有读到 | [#1642] | `inner/interface_operation` § 操作界面快捷键 |
| K05 | 叠加品种 | Ctrl+O 在当前图上叠加另一个品种 | 有 | 图表覆盖层「叠加品种」，价格轴与样式可选（对齐表 TradingView 第 365 行） | — | `inner/interface_operation` § 操作界面快捷键 |
| K06 | 复权方式切换 | 不复权、前复权、后复权、等比前复权、等比后复权五种；Ctrl+V / Ctrl+B 在等比前、后复权与不复权间切换 | 部分 | 本机服务按比例口径算前、后复权再下发（`packages/market/src/adjust.ts`，#460）；没有「等差」口径的复权，不做也行（早年价会被减成负数）；快捷键切换没有 | [#1642] | `inner/interface_operation` § 基本信息-字段描述；§ 操作界面快捷键 |
| K07 | 十字线锁定与附图变量查看器 | Shift+L 锁定十字线；Shift+Q 看附图里各变量在十字线处的值 | 部分 | 图表十字线有，数值显示在图例里；锁定十字线没有读到 | [#1642] | `inner/interface_operation` § 操作界面快捷键 |
| K08 | 星空图 | Shift+S 打开星空图（知识库只有快捷键说明，内容没有展开） | 没有 | 没有；是什么图待核对 | [#1642] | 待核对：`inner/interface_operation` § 操作界面快捷键只有这一行 |
| K09 | 我的自选与自选板块 | 板块可建目录与板块、增删成分股（`create_sector` 等）；F6 切到「我的自选」；Ctrl+Z 把当前品种加自选 | 部分 | 自选面板有多张列表、点选换品种；A 股品种搜索与自选的 .txt 导入见 TSP 表的 W01、W02 | [#167] | `inner/interface_operation` § 快捷键；`inner/system_function` § 板块函数 |
| K10 | 样板股分析 | Ctrl+A 在分时 / K 线上浏览列表，进「样板股分析」（知识库只有快捷键说明） | 没有 | 没有；内容待核对 | [#1642] | 待核对：`inner/interface_operation` § 操作界面快捷键 |
| K11 | 预警雷达 | Ctrl+E 进「预警雷达」：把指标放到全市场上做实时信号监控（知识库只提到「指标无缝转移、实时全市场信号监控」） | 没有 | 告警只有价格告警（#162）；指标信号告警、全市场监控没有 | [#162] | `fresh/ty_rookie` § 策略指标选股；`inner/interface_operation` § 快捷键 |
| K12 | 财务数据界面 | F10 在个股上切到财务数据界面，在指数上切到成分股界面 | 没有 | 财务、基本面面板是占位（TSP 表第 12 节）；A 股指数成分有数据集（#447） | [#447] | `inner/interface_operation` § 操作界面快捷键 |
| K13 | 多屏 | Ctrl+Win 快速唤起多屏 | 有 | 多窗口：格子可以弹到另一块屏，一个工作区跨屏（[多窗口](../user/multi-window.md)） | — | `inner/interface_operation` § 操作界面快捷键 |
| K14 | 行情站点切换 | 登录时、行情里可以选行情站点与交易中心；非 VIP 限速限量，同时订阅最多 300 个 | 没有 | 我们的行情源是本机服务里的连接器，不选站点；没有订阅上限这件事 | [#1642] | `fresh/rookie` § 通信设置、行情设置、行情订阅超限 |
| K15 | Level2 行情 | 十档、逐笔委托、逐笔成交等 L2 数据：实时用 `subscribe_XXX` 订阅、`get_l2_XXX` 取，需要 L2 权限 | 等后端 | 要 L2 数据源（QMT 的行情或别的）；盘口梯、成交带面板已有，数据缺 | [#1642] | `native/xtdata` § Level2（页面没有逐个列出函数名，函数清单待核对） |
| K16 | 快照指标与涨跌停、集合竞价表现 | 股票快照指标（`period='snapshotindex'`）、涨跌停与集合竞价表现（`period='limitupperformance'`），迅投研专属，先订阅再取 | 等后端 | 分析工具的 A 股全市场快照与涨停池已有公开数据版（`cn.limitUpReasons` 等）；这两个字段集没有，待核对是否一一对应 | [#447] | `dict/stock` § 股票快照指标、涨跌停/集合竞价表现 |
| K17 | 沪深港通与北向资金 | 北向、南向资金流（`get_north_finance_change`，品种 `FFFFFF.SGT`，周期 `northfinancechange1m` 等）、沪深港通持股明细与统计（`get_hkt_details`、`get_hkt_statistics`） | 没有 | 没有北向数据集；对应 TSP 表的外部资金一类 | [#447] | `dict/stock` § 北向南向资金；`inner/data_function` § get_north_finance_change、get_hkt_details |
| K18 | 资金流向与订单流 | 逐笔成交统计（`transactioncount1d` / `1m`）、订单流（`orderflow1m`，别的周期由 1m 合成）；VIP 数据，先 `download_history_data` 再取，订单流只提供 1m 下载 | 等后端 | 订单流、成交 delta 在图表层有（ATAS 对齐表），数据源是加密的逐笔；A 股逐笔没有接 | [#1642] | `dict/stock` § 获取股票资金流向数据、订单流数据；`fresh/rookie` § VIP 函数列表 |
| K19 | 龙虎榜与问董秘 | `get_longhubang` 取龙虎榜；「问董秘」数据（`dict/stock` 有示例） | 部分 | 龙虎榜日榜与席位有公开数据版（`cn.dragonTiger`、`cn.dragonTigerSeats`）；问董秘没有 | [#447] | `inner/data_function` § get_longhubang；`dict/stock` § 获取问董秘数据 |

## 2. 数据下载与本地数据（数据管理、定时下载、xtdata 的取数方式）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| D01 | 数据管理（手工补数据） | 客户端「数据管理」里选市场、品种、周期、时间范围，手工下载历史数据；回测前必须先补齐 | 部分 | 本地数据仓库（0045）把已取过的 K 线落盘、断网能看；没有「选范围手工补」的界面，缺的段由图表翻页时按需取 | [#1642] | `inner/interface_operation` § 补充数据、策略回测；`fresh/rookie` § 数据下载 |
| D02 | 定时下载 | 行情设置的「定时任务」页签配自动下载，建议收盘后 | 没有 | 本机服务只在每个交易日 15:05 后存涨停池等当日表（`ashare/archive/`）；K 线没有按计划预下载 | [#447] | `fresh/rookie` § 行情设置、数据下载 |
| D03 | download_history_data / download_history_data2 | 补单个合约的历史行情（同步）；批量补，带进度回调 | 部分 | 同 D01：仓库有，没有对外的「批量下载并回报进度」命令；数据体检命令（0046）只查缺口 | [#1642] | `native/xtdata` § 历史数据下载 |
| D04 | 下载过期（退市）合约信息 | `download_history_contracts`；`get_his_contract_list` 取已退市合约 | 部分 | 品种主表有「退市记一版」的结构（0047），没有真实退市数据灌进去 | [#1642] | `native/xtdata` § 历史数据下载；`inner/data_function` § get_his_contract_list |
| D05 | 取行情的几种方式 | 缓存（`get_market_data`）、本地文件（`get_local_data`，只有 L1）、全推（`get_full_tick`、`get_full_kline`）；内置 Python 另有 `get_market_data_ex`（多股、多字段、可含历史 tick） | 部分 | 数据接口标准 v1（0044）的 `bars`、`ticks` 记录由本机服务给前端；没有「多股多字段一次取」的对外接口，Agent 经分析工具取 | [#442] | `native/xtdata` § 主动获取；`inner/data_function` § get_market_data_ex |
| D06 | 订阅行情 | `subscribe_quote` 订单股、`subscribe_whole_quote` 订全推（全市场或指定合约）、`unsubscribe_quote`；回调里拿推送 | 部分 | 服务与前端之间有订阅线协议，按品种订阅有；A 股全市场全推订阅没有（公开数据源是轮询的网页数据） | [#447] | `native/xtdata` § 订阅与回调；`inner/data_function` § subscribe_quote、subscribe_whole_quote |
| D07 | 行情周期 | `get_period_list` 列可用周期；tick、1m、5m、15m、30m、60m、日线等 | 有 | 图表有 tick 以上各周期与自定义周期，服务端可从 1 分钟合成别的周期（`resample.ts`） | — | `native/xtdata` § 周期 |
| D08 | 数据来源与 VIP 权限 | 数据分普通与 VIP，VIP 才有订单流、资金流向、北向等；VIP 站点带宽大 | 没有 | 我们不卖数据、不分权限；数据来自用户自己接的源（产品底线：不自己提供数据） | [#171] | `fresh/rookie` § VIP 函数列表、行情设置 |
| D09 | 本机数据服务（xtdatacenter） | 原生 Python 里 `xtdatacenter` 起一个本地行情服务（`set_token`、`init`、`listen(port)`），默认监听 58609，别的进程连它取数 | 部分 | 本机服务（0020）对界面与 Agent 开线路 op；没有对外开放的行情端口（#451 先写决策记录） | [#451] | `native/question_function` § xtdatacenter.init 监听 58609 失败 |

## 3. A 股基础数据（合约、板块、指数权重、财务、除权、交易日历、ST、转债、ETF、新股）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| X01 | 合约基础信息 | `get_instrument_detail`：名称、上市日期、涨跌停价、最小变动价位、流通股本等；`get_instrument_type` 判指数、股票、基金、ETF | 部分 | 品种目录与主表（0047）有代码、名称、场所、板块；涨跌停与最小价位走交易规则（`rules-cn.ts`）；没有上市日期、股本这些字段 | [#447] | `native/xtdata` § 合约信息；`inner/data_function` § get_instrument_detail |
| X02 | 涨跌停价与历史涨跌停价 | 当日涨跌停价；迅投研专属：历史涨跌停价（下载后取） | 部分 | 交易规则里有按板块、标记（ST、新股）算的涨跌幅比例（北交所 30%、科创与创业板 20% 一类，数值以 `rules-cn.ts` 为准）；没有历史涨跌停价数据 | [#447] | `dict/stock` § 获取股票历史涨跌停价格 |
| X03 | ST 状态与历史 ST | `get_st_status`、`get_his_st_data`；`download_his_st_data` 先下载 | 部分 | 交易规则按「标记」分层，ST 标记的来源与历史没有数据 | [#447] | `inner/data_function` § get_st_status、get_his_st_data；`dict/stock` § 获取某只股票ST的历史 |
| X04 | 板块与成分股 | 取板块列表、板块成分（沪深 A 股、沪深 300 等）；建、改、删自定义板块 | 部分 | 分析工具的「板块与成分」数据集已规划（#447）；自选分组可当自定义板块用；没有行业与概念板块目录 | [#447] | `native/xtdata` § 板块；`inner/system_function` § 板块函数 |
| X05 | 指数成分权重 | `download_index_weight`、`get_index_weight`；内置 `get_weight_in_index` | 没有 | 没有；指数成分与权重在 A 股数据集里 | [#447] | `native/xtdata` § 指数权重；`inner/data_function` § get_weight_in_index |
| X06 | 除权除息与复权因子 | `get_divid_factors` 取除权日与因子 | 有 | 服务按交易所参考价口径算比例因子并复权（`adjust.ts`，#460）；数据源给因子（新浪） | — | `native/xtdata` § 主动获取；`inner/data_function` § get_divid_factors |
| X07 | 交易日历与节假日 | `get_trading_calendar`、`get_holidays`、`get_trading_dates`；`get_trading_time` 取交易时段 | 有 | 交易规则含 A 股交易时段（集合竞价、午休、盘后固定价格）与休市日历（`rules-cn.ts`）；国内日历出处写在文件里，部分条款待核对 | — | `native/xtdata` § 交易日历与节假日；`dict/stock` § 获取交易日历 |
| X08 | 财务数据 | `get_financial_data`：资产负债表、利润表、现金流量表、股本表、主要指标、十大股东、股东数；`download_financial_data2` 按披露日期区间下载；内置 `get_raw_financial_data` | 没有 | 基本面面板是占位；没有财务数据集 | [#447] | `native/xtdata` § 财务数据接口；`inner/data_function` § 财务数据字段表 |
| X09 | 股本与股数 | `get_last_volume` 最新流通股本、`get_total_share` 总股本、换手率 `get_turnover_rate`、内外盘 `get_svol`、`get_bvol` | 没有 | 没有股本字段；换手率、内外盘要股本或逐笔 | [#447] | `inner/data_function` § get_last_volume、get_total_share、get_turnover_rate |
| X10 | 可转债信息 | `download_cb_data`、`get_cb_info` | 没有 | 没有可转债数据集；对应 TSP 表之外 | [#447] | `native/xtdata` § 可转债 |
| X11 | ETF 申赎清单与 IOPV | `download_etf_info`、`get_etf_info`；内置 `get_etf_iopv` 取基金份额参考净值 | 没有 | 没有 ETF 清单与参考净值 | [#447] | `native/xtdata` § ETF申赎清单；`inner/data_function` § get_etf_iopv |
| X12 | 新股申购信息 | `get_ipo_info`、内置 `get_ipo_data`：指定时间范围的新股、新债申购 | 没有 | 没有；经济日历面板是宏观事件 | [#447] | `native/xtdata` § 新股申购；`inner/trading_function` § get_ipo_data |
| X13 | 迅投因子 | 因子库：成长、基础、每股、质量、动量、风险、技术、情绪等；`get_factor_value`、`get_factor_rank`，因子公式里可引用，`generate_index_data` 本地生成因子文件 | 没有 | 没有因子库（TSP 表第 6 节同类，2026-10-15 记录不做因子引擎） | [#171] | `dict/xuntou_factor`；`inner/quote_function` § get_factor_value；`native/xtdata` § 模型 |
| X14 | 扩展数据 | `ext_data`、`ext_data_rank`、`ext_data_range`：引用 VBA 扩展数据在指定区间或全市场的排名 | 没有 | 没有；自定义数据源（[自定义数据源](../user/custom-data-sources.md)）可接用户自己的数据，没有「全市场排名」引用 | [#1642] | `inner/quote_function` § ext_data 系列 |
| X15 | 引用 VBA 模型结果 | `subscribe_formula`、`call_formula`、`call_formula_batch`：从 Python 调用投研端 VBA 模型并取回结果 | 没有 | 没有 VBA 运行时，不做（见 E05） | [#171] | `native/xtdata` § 模型；`inner/quote_function` |

[#155]: https://github.com/XartLab/KATANAview/issues/155
[#162]: https://github.com/XartLab/KATANAview/issues/162
[#167]: https://github.com/XartLab/KATANAview/issues/167
[#169]: https://github.com/XartLab/KATANAview/issues/169
[#171]: https://github.com/XartLab/KATANAview/issues/171
[#172]: https://github.com/XartLab/KATANAview/issues/172
[#447]: https://github.com/XartLab/KATANAview/issues/447
[#1642]: https://github.com/XartLab/KATANAview/issues/1642
