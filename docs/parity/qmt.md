# QMT 对齐表

QMT（迅投 QMT：券商版「QMT」、投研端、不带界面的 miniQMT，以及 Python 包 xtquant）的功能逐行对 KatanaConsole：行情与看盘、数据下载、A 股基础数据、选股、策略编辑器、回测、模型交易、下单与委托类型、算法交易、组合（篮子）交易、条件与触价、风控与账户、交易查询与回报、两融、新股与 ETF / 转债 / 期权 / 期货、xtquant 与 miniQMT、券商与账号、迁移与生态。

- 来源：只用迅投官方知识库 dict.thinktrader.net（下称「知识库」）。读取日期 2026-11-07，用 HTTP 直接读到页面原文：`nativeApi/`（xtquant 的行情模块 xtdata、交易模块 xttrader、常见问题）、`innerApi/`（内置 Python：快速开始、界面操作、变量约定、系统函数、行情函数、交易函数、回报回调、枚举常量）、`VBA/`、`dictionary/`（数据字典：股票、基金、债券、迅投因子）、`freshman/`（QMT 与投研端新手教程）。没有把 QMT 客户端装起来跑过，「QMT 怎么做」只写文档里读到的。
- 出处写法：`inner/` 指 `dict.thinktrader.net/innerApi/`，`native/` 指 `nativeApi/`，`dict/` 指 `dictionary/`，`fresh/` 指 `freshman/`，后面是页名与章节（页面里的函数名或标题）；行里没有写日期的都是 2026-11-07。
- **读不到官方原文的标「待核对」，不编。** 券商版 QMT 的界面功能（条件单、风控模块、一键买卖界面、独立交易、各券商定制的算法）知识库里没有逐项文档，这类行的「QMT 怎么做」只写知识库里出现过的字样，状态按我们这边判定，出处写「待核对」。开通门槛、资产要求、监管报备在知识库里也没有，不列行，见[接入通道](../architecture/trading/channels.md)的 A 股一节（同样待核对）。
- 「QMT 的 Python 策略」是在 QMT 进程里跑的（内置 Python，`init` / `handlebar`），xtquant 是在 QMT 之外的 Python 里连 miniQMT 收行情、下单。两条路并列，行里分开写。
- 范围：2026-11-07 用户在 [#1642](https://github.com/XartLab/KATANAview/issues/1642) 定的方向是让 KATANA 能做 A 股量化交易；这会改动 decisions.md 2026-10-15「只做前端；策略、回测、因子这些引擎不做」，待用户确认范围。**本表只列功能和现状，不替用户改那条决定**：引擎类的行（策略编辑器、回测、模型交易的运行时、算法交易）「我们这边」按 2026-10-15 的现状写「没有」，并写明这是 #1642 要定的。
- 「我们这边」读的是仓库里现有的代码与文档：分析工具（决策记录 0030）、A 股公开数据连接（[用户文档](../user/ashare-public-data.md)）、品种主表与代码映射（0047）、本地数据仓库（0045）、执行网关与交易锁与风控（[网关](../architecture/trading/gateway.md)）、外部引擎桥（[外部引擎](../architecture/trading/engines.md)，Nautilus 没有 A 股适配器）、A 股交易规则（`packages/market/src/rules-cn.ts`）。
- 状态口径见 [对齐表说明](README.md#状态怎么定)。2026-11-21 起取消「等后端」状态（见 README），原来记「等后端」的行重判为有 / 部分 / 没有；原来它在这张表里主要指：要 A 股券商账户与下单通道（QMT / miniQMT 之类，见 [#1642](https://github.com/XartLab/KATANAview/issues/1642) 的第 1 路调研），或要我们还没接的 A 股数据。状态读文档和代码判定，没有逐项在浏览器里跑过。
- 「issue」列：[#1642](https://github.com/XartLab/KATANAview/issues/1642) 是这批对齐的跟踪票，缺口行暂归它，拆工作包前不进 README 的工作包表（那张表没有 QMT 这一列）；已有对应工作包的写那张票。「—」只用于状态是「有」的行。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. 行情与看盘 | 20 | 2 | 8 | 7 | 3 | 0 |
| 2. 数据下载与本地数据 | 9 | 1 | 6 | 2 | 0 | 0 |
| 3. A 股基础数据 | 15 | 2 | 4 | 9 | 0 | 0 |
| 4. 选股与全市场监控 | 6 | 0 | 2 | 4 | 0 | 0 |
| 5. 策略编辑器与运行机制 | 13 | 0 | 1 | 12 | 0 | 0 |
| 6. 回测 | 11 | 0 | 4 | 7 | 0 | 0 |
| 7. 模型交易 | 9 | 1 | 3 | 3 | 2 | 0 |
| 8. 下单与委托类型 | 13 | 0 | 8 | 2 | 3 | 0 |
| 9. 算法交易与拆单 | 10 | 0 | 0 | 10 | 0 | 0 |
| 10. 组合（篮子）交易 | 6 | 0 | 1 | 5 | 0 | 0 |
| 11. 条件单、触价与定时 | 4 | 0 | 2 | 2 | 0 | 0 |
| 12. 风控与账户 | 9 | 0 | 5 | 3 | 1 | 0 |
| 13. 交易查询与回报 | 9 | 0 | 5 | 0 | 4 | 0 |
| 14. 融资融券 | 6 | 0 | 0 | 0 | 6 | 0 |
| 15. 新股、ETF、转债、期权、期货、港股通 | 7 | 0 | 0 | 4 | 3 | 0 |
| 16. xtquant 与 miniQMT | 8 | 0 | 2 | 1 | 5 | 0 |
| 17. 券商版与投研端、登录与通信 | 4 | 0 | 1 | 3 | 0 | 0 |
| 18. 迁移与生态 | 2 | 0 | 0 | 2 | 0 | 0 |
| **合计** | **161** | **6** | **52** | **76** | **27** | **0** |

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
| K15 | Level2 行情 | 十档、逐笔委托、逐笔成交等 L2 数据：实时用 `subscribe_XXX` 订阅、`get_l2_XXX` 取，需要 L2 权限 | 部分 | 视图与标准接口有：逐笔与盘口的面板，标准 schema `trades`、`mbp-10`（0044；逐笔委托 `mbo` 只定义不实现）；A 股能力路由有 `depth5` 一项，用户的源能接五档（`packages/service/src/exchanges/ashare/routing.ts`）。没做：QMT 桥的行情订阅（桥只读涨跌停价与前收，`bridges/qmt/katanaqmt/xt_adapter.py:196`）；A 股路由里没有十档与逐笔的项，内置公开数据版的 `trades`、`depth` 都是 unsupported（`packages/service/src/exchanges/ashare/index.ts`）。L2 权限由用户向券商开通 | [#1642] | `native/xtdata` § Level2（页面没有逐个列出函数名，函数清单待核对） |
| K16 | 快照指标与涨跌停、集合竞价表现 | 股票快照指标（`period='snapshotindex'`）、涨跌停与集合竞价表现（`period='limitupperformance'`），迅投研专属，先订阅再取 | 部分 | 公开数据版有近似：昨日涨停今日表现（`cn.prevLimitUp`）与集合竞价明细（`cn.auction`，本机服务竞价时段存的快照，`packages/market/src/wire/cn/premarket.ts`）。接口缺：迅投研专属的 `snapshotindex` 字段集没有标准数据集契约；QMT 桥也没有行情订阅。与 `limitupperformance` 是否一一对应待核对 | [#447] | `dict/stock` § 股票快照指标、涨跌停/集合竞价表现 |
| K17 | 沪深港通与北向资金 | 北向、南向资金流（`get_north_finance_change`，品种 `FFFFFF.SGT`，周期 `northfinancechange1m` 等）、沪深港通持股明细与统计（`get_hkt_details`、`get_hkt_statistics`） | 没有 | 没有北向数据集；对应 TSP 表的外部资金一类 | [#447] | `dict/stock` § 北向南向资金；`inner/data_function` § get_north_finance_change、get_hkt_details |
| K18 | 资金流向与订单流 | 逐笔成交统计（`transactioncount1d` / `1m`）、订单流（`orderflow1m`，别的周期由 1m 合成）；VIP 数据，先 `download_history_data` 再取，订单流只提供 1m 下载 | 部分 | 视图与标准接口有：成交量足迹等订单流视图（见 OpenMarket 表 C05）与标准 schema `trades`；公开版的资金流向有（`cn.fundFlow`、`cn.stockFlow`），不是这两个字段集。接口缺：`transactioncount`、`orderflow1m` 没有标准数据集契约。没做：QMT 桥的行情订阅；A 股路由没有逐笔的项，内置公开数据版 `capabilities.trades` 是 unsupported（`packages/service/src/exchanges/ashare/index.ts`） | [#1642] | `dict/stock` § 获取股票资金流向数据、订单流数据；`fresh/rookie` § VIP 函数列表 |
| K19 | 龙虎榜与问董秘 | `get_longhubang` 取龙虎榜；「问董秘」数据（`dict/stock` 有示例） | 部分 | 龙虎榜日榜与席位有公开数据版（`cn.dragonTiger`、`cn.dragonTigerSeats`）；问董秘没有 | [#447] | `inner/data_function` § get_longhubang；`dict/stock` § 获取问董秘数据 |
| K20 | 委托在千档队列中的排名 | `xtdata.get_order_rank()`：取一笔委托在千档队列里的位置（xtquant_250807 起，需要投研版本） | 没有 | 没有；排队位置要 L2 与千档数据（ATAS 对齐表里 DOM 的排队估计另算） | [#1642] | `native/download_xtquant` § xtquant_250807 |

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
| X02 | 涨跌停价与历史涨跌停价 | 当日涨跌停价；迅投研专属：历史涨跌停价（下载后取） | 部分 | 交易规则（`rules-cn.ts`）按板块、ST 与退市风险标记、品种类别分层算涨跌幅比例、整手、最小价位与结算（T+1 / T+0），条文出处写在文件里；没有历史涨跌停价的数据 | [#447] | `dict/stock` § 获取股票历史涨跌停价格 |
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

## 4. 选股与全市场监控（指标选股、预警雷达、板块写入）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| P01 | 策略指标选股 | 板块列表右键「添加自定义指标」，选策略文件、指标、周期、复权方式，整个板块按指标输出排序或筛选；复权方式要与看盘一致 | 没有 | 筛选器面板只做了加密现货与永续，A 股的没有（#626）；没有「把自己的指标套到一个板块上」 | [#626] | `fresh/rookie` § 策略指标选股；`fresh/ty_rookie` § 策略指标选股 |
| P02 | 盘中实时选股 | 添加指标后右键「刷新设置」勾「自动刷新」，指标名变绿即生效 | 没有 | 筛选器的条件结果随行情刷新（加密）；A 股没有；指标当列没有 | [#626] | `fresh/rookie` § 策略指标选股 |
| P03 | 全市场实时监控与下单（VBA 指标） | 投研端把 VBA 指标应用于实盘，全市场实时监控计算并下单，tick 级运算 | 没有 | 没有；产品底线：下单只经网关，策略下单是外部引擎的事（见 M01） | [#169] | `fresh/ty_rookie` § 策略实盘交易 |
| P04 | 预警雷达 | 指标无缝转移到全市场实时信号监控（知识库只有一句话和快捷键 Ctrl+E，细节没有展开） | 没有 | 见 K11；告警是价格告警（#162）、在服务里判（0041） | [#162] | 待核对：`fresh/ty_rookie` § 策略指标选股只有一行文字 |
| P05 | 结果写入自选板块 | `create_sector`、`add_stock_to_sector`、`reset_sector_stock_list`：策略把选出的股票写进板块 | 部分 | 筛选器结果能送进自选（加密）；Agent 经工具写自选要人接受；没有「策略自动写」 | [#167] | `inner/system_function` § 板块函数 |
| P06 | 全市场快照扫描 | `get_full_tick` 取全市场最新 tick；`get_full_kline` 取最新交易日 K 线全推 | 部分 | A 股「全市场快照」是公开数据源的轮询表（`cn.snapshot`），不是交易所逐笔全推；是否够选股用，要 #447 的数据集定 | [#447] | `native/xtdata` § 主动获取 |

## 5. 策略编辑器与运行机制（模型研究、编辑器、Python 与 VBA、运行机制）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| E01 | 模型研究与策略编辑器 | 「模型研究」里用示例模型或新建；编辑器有模型列表、函数列表、函数帮助、基本信息、参数设置、回测参数、代码高亮、自动补全 | 没有 | 没有代码编辑器；2026-10-15 记录不做策略引擎，指标运行时与白板推演（#319）另议 | [#169] | `inner/interface_operation` § 新建策略、策略编写 |
| E02 | Python 策略框架 | 编码声明 `#coding:gbk`；`init(ContextInfo)` 开跑调一次，`handlebar` 逐 K 线调，`after_init`、`stop`；`ContextInfo` 带 `start`、`end`、`capital`、`period`、`barpos`、`stockcode` 等 | 没有 | 没有；外部引擎（Nautilus）的策略在 k-atana 仓库里写，面板只显示 | [#169] | `inner/system_function` § init、after_init、handlebar、stop；`inner/variable_convention` § ContextInfo |
| E03 | 三种运行机制 | `handlebar` 逐 K 线驱动、`subscribe` 事件驱动（行情推送回调里下单）、`run_time` / `schedule_run` 定时任务 | 没有 | 没有策略运行时；引擎里怎么触发是引擎的事 | [#169] | `inner/start_now` § 三、运行机制对比；`inner/system_function` § schedule_run、run_time |
| E04 | 逐 K 线与 tick 的发单时机 | 盘中 `handlebar` 随 tick 调；一根 K 线的最后一个 tick 才保存状态，指令在下一根的第一个 tick 发出（`quickTrade=2` 则立刻发） | 没有 | 没有；引擎的下单意图进网关，不设「等下一根」（0042） | [#169] | `inner/interface_operation` § 策略编写；`inner/trading_function` § passorder |
| E05 | VBA 公式 | 兼容主流交易终端指标语言，C++ 运行，投研端推荐；跨周期引用 `指标.指标线#周期`；可输出图形 | 没有 | 建议不做：不自己做第二套公式语言；指标走图表指标库与 OpenMarket 式脚本（#169） | [#171] | `fresh/ty_rookie` § 策略回测；`VBA/start_now` |
| E06 | 基本信息 | 名称、快捷码（拼音首字母）、说明、分类、位置（副图 / 主图叠加 / 主图）、默认周期与品种、复权方式、快速计算（限制计算根数）、刷新间隔、加密公式、凭密码导出 | 没有 | 没有「模型」这一级对象；指标有自己的设置，无加密 | [#169] | `inner/interface_operation` § 基本信息-字段描述 |
| E07 | 参数设置与遍历参数 | 参数名即变量名，最小 / 最大 / 步长项按组合遍历；「公式测评」选单位净值、最大回撤等做评价标准 | 没有 | 没有参数遍历；对应 TSP 表回测优化一节 | [#169] | `inner/interface_operation` § 回测参数-字段描述（参数设置、公式测评） |
| E08 | 导入导出策略（加密） | 模型研究界面导入导出，加密模式迁移本地策略 | 没有 | 没有；工作区存档与外部引擎的策略库各管各 | [#1642] | `inner/interface_operation` § 导入导出策略 |
| E09 | 图上绘图函数 | `paint`、`draw_text`、`draw_number`、`draw_vertline`、`draw_icon`、`set_output_index_property`：策略在图上画线、文字、数字、竖线、图标 | 没有 | 图表有「可画层」承接指标输出（#586–#589 的图上原语）；没有策略可调的绘图 API | [#169] | `inner/drawing_function`；`inner/system_function` § set_output_index_property |
| E10 | 第三方库白名单 | 策略可 import 第三方库，库要在券商管理端白名单内才可运行 | 没有 | 不适用：我们不在进程内跑用户代码；外部引擎在它自己的 Python 环境里 | [#171] | `inner/interface_operation` § 策略编写 |
| E11 | 独立 Python 进程 | 勾选后程序把代码作为 main 脚本执行，不触发 `init`、`handlebar` | 没有 | 不适用，同 E10；桥是本机 WebSocket，引擎独立进程已是现状 | [#171] | `inner/interface_operation` § 独立python进程 |
| E12 | 调试与日志输出 | 日志输出面板显示 `print` 与报错；编辑器快捷键；变量查看器 | 部分 | 有日志面板（应用与服务的日志，可搜索）；不是策略的 `print` 输出 | [#1642] | `inner/interface_operation` § 策略调试、策略编辑器快捷键 |
| E13 | 在 QMT 外调试与回测 | QMT 策略也能用原生 Python 回测，支持多进程，在 PyCharm、VSCode 里调试 | 没有 | 外部引擎本来就在 IDE 里写，没有对应的「回测运行入口」（Nautilus 回测报告导入没做） | [#169] | `fresh/ty_rookie` § 策略回测 |

## 6. 回测（回测参数、结果分析、四种运行模式）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| B01 | 四种运行模式 | 调试运行（实时行情、不记信号）、回测、模拟信号（只记信号、不下单）、实盘（真实下单并记信号） | 没有 | 没有。我们有回放交易（用回放逐笔撮合、记进「回放」账户），不是对策略做回测 | [#169] | `inner/variable_convention` § mode 模式选择 |
| B02 | 回测参数：区间、基准、资金 | 开始与结束时间、基准（收益参考）、初始资金 | 没有 | 回放账户有初始资金；没有基准与区间批量回测 | [#169] | `inner/interface_operation` § 回测参数-字段描述 |
| B03 | 回测参数：费用与滑点 | 滑点；手续费按成交额比例或固定值；买入、卖出印花税；最低佣金；买入佣金；平昨、平今佣金；期货保证金比例 | 部分 | 回放账户有滑点（市价与止损单走几个价位）与开账户时设的佣金；没有印花税、最低佣金、分买卖的佣金（A 股要） | [#1642] | `inner/interface_operation` § 回测参数-字段描述；[回放交易](../user/replay-trading.md) |
| B04 | 最大成交比例 | 回测里成交量不超过同期成交量乘这个比例，控制冲击 | 没有 | 回放用真实逐笔撮合，不设占比上限 | [#1642] | `inner/interface_operation` § 回测参数-字段描述 |
| B05 | 绩效分析 | 随十字线动态显示截至当日的年化收益、基准年化、单位净值、下方差、信息比率、夏普、波动率、索提诺、阿尔法、贝塔、跟踪误差、最大回撤等 | 部分 | 交易日志有已平盈亏、胜率一类统计；没有按日净值曲线与这一组风险调整指标 | [#169] | `inner/interface_operation` § 策略回测 |
| B06 | 回测结果：持仓分析 | 光标当日持仓的行业分布：市值、盈利、权重、股数；可换对比基准 | 没有 | 没有行业分布；台账有持仓 | [#169] | `inner/interface_operation` § 策略回测（持仓分析） |
| B07 | 回测结果：历史品种与板块汇总 | 自回测日起累计盈亏、累计交易量与额、持仓天数，可按板块汇总、排序、导出 | 没有 | 交易日志能按品种看；没有按板块汇总 | [#169] | `inner/interface_operation` § 策略回测（历史板块汇总） |
| B08 | 回测结果：操作明细与副图指标 | 每一笔交易明细；策略自定义输出的指标画在副图，可复制每天数据 | 部分 | 成交表有每一笔；没有策略自定义副图输出 | [#169] | `inner/interface_operation` § 策略回测 |
| B09 | 从回测结果手工下单 | 回测结果里的「买入」「卖出」按钮弹出下单界面，确认后做普通或算法交易 | 没有 | 没有回测结果页；手工下单有下单面板 | [#1642] | `inner/interface_operation` § 策略回测 |
| B10 | 回测与运行的区别 | 回测以历史行情推进；运行用实时行情、从主图起点到当前，不真实委托，要真委托须加入「模型交易」 | 没有 | 没有；见 M01 | [#169] | `inner/interface_operation` § 回测、运行两种模式的区别 |
| B11 | 回测要预先补数据 | 回测前须按区间、主图、周期在数据管理里补齐数据 | 部分 | 同 D01 | [#1642] | `inner/interface_operation` § 策略回测 |

## 7. 模型交易（实盘运行策略、模拟与实盘、策略信号）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| M01 | 模型交易界面 | 「模型交易」里选策略文件、资金账号、周期，右侧圆形按钮选「模拟」或「实盘」，点三角运行；按 tick 运行，与周期无关 | 部分 | 运行中心面板显示外部引擎（Nautilus）的实例、能暂停、只停开仓、恢复、停止、改参数（ADR 0042、#1478）；策略在引擎里跑、不在面板里选；引擎没有 A 股适配器 | [#169] | `fresh/rookie` § 策略实盘；`inner/variable_convention` § mode |
| M02 | 模拟信号模式 | 下单函数不产生实际交易，只把信号记在「策略信号」栏 | 没有 | 没有「只记信号」的运行态；回放账户是真撮合的模拟，不是信号 | [#169] | `inner/variable_convention` § 模拟信号模式 |
| M03 | 实盘交易模式 | 下单函数对账户真实下单，信号同时记入策略信号栏 | 部分 | 引擎的下单意图经网关到有场所的账户，QMT 账户有场所（`packages/service/src/trading/ops.ts` 的 `engineOrders`；QMT 场所见 `packages/service/src/exchanges/qmt/venue.ts`）；只用假桥验过，真 QMT 未验证。没有「策略信号」栏与只记信号的运行态（M02），引擎没有 A 股适配器（见 M01） | [#172] | `inner/variable_convention` § 实盘交易模式 |
| M04 | 策略名区分委托与成交 | 下单时填 `strategyName`，查委托与成交时传同名即只返回该策略的子集 | 部分 | 引擎下单带 `instance_id`，成交可按订单编号归属到人、Agent 或某个策略实例（产品稿「对账与盈亏结构」）；A 股没有通道 | [#172] | `inner/trading_function` § get_trade_detail_data（strategyName） |
| M05 | 快速下单标记 | `quickTrade`：0 等 K 线走完下一根发、1 本根即发、2 立即发（可在 `after_init` 与定时回调里用） | 没有 | 没有；引擎一侧的事 | [#169] | `inner/trading_function` § passorder；`inner/system_function` § after_init |
| M06 | 多账号与账号组 | 一个策略挂多个资金账号；账号组的操作等于对每个账号做同样操作 | 没有 | 没有；一个账户只属于一个网关，多账户一键下单待定（交易文档待定清单 11） | [#1642] | `inner/enum_constants` § orderType（账号组）；`inner/trading_function` § passorder |
| M07 | 停止与全停 | 编辑器停止按钮、关副图指标、键盘精灵输入 KLINE 结束运行；运行中的策略在交易界面里停 | 有 | 运行中心的停止（带原因）与顶栏全局交易锁（只许减仓）；比 QMT 多了一道锁 | — | `inner/interface_operation` § 策略运行 |
| M08 | 交易记录自动导出 | 知识库有「自动导出交易记录」小节标题，正文是图 | 部分 | 交易日志有 CSV 导出与整库导出；QMT 的自动导出规则读不到文字，待核对 | [#1642] | 待核对：`inner/interface_operation` § 自动导出交易记录（正文没有文字） |
| M09 | 策略交易与券商限制 | 实盘需要券商开通下单权限；miniQMT 目录下没有 `up_queue_xtquant` 说明没有下单权限，要联系券商 | 没有 | 没做：下单权限的检测。桥只报 QMT 客户端连没连上与桥是否锁住（`packages/service/src/exchanges/qmt/venue.ts` 的 `usable`），不查 `up_queue_xtquant`，分不出「没开通下单权限」；用户文档只写开通条件看券商（`docs/user/qmt-bridge.md`）。券商是否开通是用户的事，开通门槛待核对（[接入通道](../architecture/trading/channels.md)） | [#172] | `native/question_function` § 连接 xtquant 失败 |

## 8. 下单与委托类型（passorder、报价类型、A 股交易规则、撤单）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| O01 | 综合下单 passorder | 一个函数覆盖股票、期货、期权、新股新债申购、两融：操作号、下单方式、账号、代码、选价类型、价格、数量、策略名、快速下单、投资备注 | 部分 | QMT 场所（#1697）经桥下单：只有股票、ETF 的限价买卖（`bridges/qmt/katanaqmt/xt_adapter.py:186-190`：`order_stock`、`FIX_PRICE`），网关一票一单，另有括号单、平仓、反手；没有期货、期权、新股申购、两融（见各行）；只用假桥验过，真 QMT 未验证 | [#172] | `inner/trading_function` § passorder |
| O02 | 股票、ETF、转债买卖 | opType 23 买入、24 卖出（沪深港通同号） | 部分 | QMT 场所（#1697）支持股票、ETF 的限价买入、卖出（桥只发 `STOCK_BUY`、`STOCK_SELL`，`xt_adapter.py:31, 187`）；市价单、可转债专属类型没有，网关拒市价（decisions.md 2026-11-07 条）；只用假桥验过，真 QMT 未验证 | [#172] | `inner/enum_constants` § opType |
| O03 | 下单量的单位与方式 | 按股 / 手、按金额（元）、按总资产比例、按可用资金比例（1101、1102、1113、1123） | 部分 | 下单面板按数量；再平衡台能把目标权重折成数量（不下单）；没有「按金额」「按可用比例」的直接下单 | [#1642] | `inner/enum_constants` § orderType、volume |
| O04 | 选价类型（普通） | 卖五到买五价、最新价、指定价、涨跌停价、挂单价（本方一档）、对手价（对方一档） | 部分 | 有市价、限价、止损、止损限价；没有按盘口档位取价、对手价、挂单价这几种 | [#1642] | `inner/enum_constants` § prType |
| O05 | 市价类型（A 股） | 上交所与北交所：最优五档即时成交剩余撤销、最优五档即成剩转限价；深交所：即时成交剩余撤销、最优五档即成剩撤、全额成交或撤销；双方：对手方最优价、本方最优价；模拟交易里不支持 | 没有 | 没有这些交易所原生的市价类型；网关的「市价」是通用一种 | [#172] | `inner/enum_constants` § prType（42 到 48）、市价说明 |
| O06 | 市价保护限价 | 选市价类型时 price 当保护限价（0 到 9999），0 表示涨跌停价；融券卖出、集合竞价阶段不允许市价 | 没有 | 没有保护限价；集合竞价阶段的规则在 `rules-cn.ts`（可否撤单），下单侧没有读它拦市价 | [#172] | `inner/enum_constants` § prType（关于使用市价指令的说明） |
| O07 | 盘后定价 | prType 49：科创板盘后固定价格 | 部分 | 交易规则有盘后固定价格时段（15:05 到 15:30，2026-07-06 起沪深全 A 股）；下单入口没有这个价格类型 | [#172] | `inner/enum_constants` § prType（49） |
| O08 | 撤单 | `cancel(orderId, accountId, accountType)`：按委托号撤，返回是否发出撤单信号 | 部分 | QMT 场所（#1697）按委托号撤单（`packages/service/src/exchanges/qmt/venue.ts` 的 `cancel`，桥调 `cancel_order_stock`，`xt_adapter.py:192`），集合竞价不可撤的时段先拦；没有委托号时（刚发出没回话）撤不了并写原因；只用假桥验过，真 QMT 未验证 | [#172] | `inner/trading_function` § cancel |
| O09 | 撤单窗口与竞价阶段 | 开盘集合竞价 9:20 后不可撤、收盘集合竞价不可撤（知识库没有逐条列，规则在交易所） | 部分 | `rules-cn.ts` 按时段给「可否撤单」；网关与回放场所是否按它拦撤单，没有读到 A 股的接线，待核对 | [#172] | 待核对：知识库没有时段说明；我们的依据是深交所《交易规则（2026 年修订）》（`rules-cn.ts` 的注释） |
| O10 | T+1 可用与整手 | 持仓有「可用数量」；买入一手 100 股起（科创板 200 股起） | 部分 | 交易规则有整手、最小量与 T+1 / T+0 结算；网关（回放场所的 `MatchRules`）是否按它校验整手、卖出是否按 T+1 可用量拦，没有读到 A 股的接线，待核对 | [#172] | `native/xttrader` § XtPosition（可用数量）；规则见 `rules-cn.ts` |
| O11 | 涨跌停控制 | `limitControl`：涨停不卖、跌停不买；价格超出涨跌停被柜台废单 | 部分 | 价格限制在交易规则里；下单入口不替用户拦；没有「涨停不卖」开关 | [#1642] | `inner/trading_function` § smart_algo_passorder（limitControl） |
| O12 | 投资备注与委托标记 | `userOrderId` / `order_remark`；极简客户端限 24 个英文字符（一个汉字占 3 个），超出丢弃，大 QMT 不限 | 部分 | 网关的 `clOrdId` 由网关生成、可重新认领；没有用户填的备注字段进委托 | [#1642] | `native/question_function` § 下单后查询委托的投资备注只有前半部分 |
| O13 | 同步与异步报撤单 | xttrader：`order_stock` 同步返回委托号、`order_stock_async` 异步（回调里拿委托号）、`cancel_order_stock` / `cancel_order_stock_async` | 部分 | 网关是异步的：发出、回执、部分成交、终态；发出后没回报标「待核实」、不自动重发 | [#172] | `native/xttrader` § 操作接口、回调类 |

## 9. 算法交易与拆单（algo_passorder、智能算法、任务控制）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| A01 | algo_passorder 拆单 | 按固定时间间隔和规则把目标数量拆成多次下单；用「交易面板 › 程序交易 › 函数交易」里设的参数；默认参数时等同 passorder | 没有 | 没有拆单；网关一张意图一张单。要做须在网关之上加执行层，#1642 要定 | [#1642] | `inner/trading_function` § algo_passorder |
| A02 | 拆单参数 | 最大下单次数、波动区间（单向、按比例或数值）、单笔超价、单笔基准量（卖五档量、买一量、目标量、目标剩余量、持仓量等）与比率、单笔最小最大量、有效时间（持续或区间）、未成委托处理、下撤单间隔、触价 | 没有 | 没有 | [#1642] | `inner/trading_function` § algo_passorder（userOrderParam） |
| A03 | 普通 / 算法 / 随机量三种下单类型 | `OrderType`：0 普通、1 算法、2 随机量（随机化单笔量，防被识别） | 没有 | 没有 | [#1642] | `inner/trading_function` § algo_passorder |
| A04 | 智能算法：VWAP、TWAP | `smart_algo_passorder`：主动或被动算法，`smartAlgoType` 选 VWAP、TWAP 等；起止时间默认 9:30 到 15:30；需要「智能算法」使用权限 | 没有 | 没有；也没有成交量分布预测 | [#1642] | `inner/trading_function` § smart_algo_passorder；`inner/enum_constants` § OTP_VWAP、OTP_TWAP |
| A05 | 智能算法参数 | 量比（0 到 100%）、最小与最大委托金额、涨跌停控制、多账号总量比、目标价档位（冰山算法用）、投资备注；`get_smart_algo_param` 列出各算法的参数配置 | 没有 | 没有 | [#1642] | `inner/trading_function` § smart_algo_passorder、获取algoParam具体字段 |
| A06 | 冰山与网格 | 知识库参数表提到「冰山算法」的目标价格、「网格算法」没有量比；两者的算法说明没有展开 | 没有 | 没有 | [#1642] | 待核对：`inner/trading_function` § smart_algo_passorder 只在参数说明里提到 |
| A07 | 券商专属算法 | 下单类型枚举里有中信建投、中信证券、金纳、爵士、华创、华润、广发、回转算法、隔时交易、主动算法、智能算法等，由券商开通 | 没有 | 建议不做：各券商自家算法接口各异、要券商开通；先做自己的拆单（A01 到 A05） | [#171] | `inner/enum_constants` § 下单类型（OTP_ZXJT 到 OTP_GUANGFA） |
| A08 | 任务控制 | 算法与组合单是「任务」：`cancel_task`、`pause_task`、`resume_task`；`get_trade_detail_data(..., 'TASK')` 列任务；`task_callback` 推任务状态变化 | 没有 | 没有「任务」这一级；运行中心的暂停与恢复是对策略实例的，不是对一张拆单的 | [#1642] | `inner/trading_function` § cancel_task、pause_task、resume_task；`inner/callback_function` § task_callback |
| A09 | 触价单笔委托 | 下单类型 6、7：普通或算法交易的触价单笔委托；拆单参数里 `UseTrigger`、`TriggerType`、`TriggerPrice`（最新价大于或小于触发价才下） | 没有 | 没有；网关有止损、止损限价单（交易所式的触发），不是「到价后才开始拆」 | [#1642] | `inner/enum_constants` § 下单类型；`inner/trading_function` § algo_passorder |
| A10 | xtquant 的智能算法接口 | xtquant_250807（2025-12-19）起 xttrader 支持智能算法：`get_smart_algo_param` 取参数配置、`smart_algo_order_async` 下单、`query_smart_algo_task` 查任务、`cancel_smart_algo_task_async` 撤任务；此前 xttrader 数据字典页没有算法单 | 没有 | 没有；同 A04 | [#1642] | `native/download_xtquant` § xtquant_250807；`native/xttrader`（数据字典页没有算法单） |

## 10. 组合（篮子）交易（股票篮子、一键买卖、账号组、套利）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| T01 | 股票篮子 | `set_basket` / `get_basket`：篮子是 `{name, stocks:[{stock, weight, quantity, optType}]}`，给 passorder 做组合下单 | 没有 | 没有篮子对象；再平衡台出交易清单，「生成篮子」置灰，等篮子单 | [#1642] | `inner/trading_function` § set_basket、get_basket |
| T02 | 组合下单方式 | 2101 按篮子数量（份）、2102 按篮子权重（元）、2103 按账号可用资金分配（按权重，没填权重则相等） | 部分 | 再平衡台能按目标权重与基数折成数量；不下单 | [#1642] | `inner/enum_constants` § orderType（组合交易） |
| T03 | 一键买卖 | opType 35 普通账号、36 信用账号：篮子里每只股票按自己的 optType 买或卖 | 没有 | 没有；同 T01 | [#1642] | `inner/enum_constants` § opType（组合交易）；`inner/trading_function` § set_basket 示例 |
| T04 | 组合买入 / 卖出 | opType 25、26（沪深港通同号） | 没有 | 没有 | [#1642] | `inner/enum_constants` § opType（组合交易） |
| T05 | 账号组 | 1201、1202 等：对一个账号组的操作等于对组里每个账号做一样的操作；2201 到 2203 是组合加账号组 | 没有 | 没有，一个账户一个网关；多账户一键下单待定 | [#1642] | `inner/enum_constants` § orderType（账号组） |
| T06 | 组合套利 | 篮子加一个期货合约做对冲，账号写「股票账号, 期货账号」，price 当套利比例；opType 40 到 49 是期货组合开平 | 没有 | 建议不做：先股票现货；期货与股指对冲见 S 节 | [#171] | `inner/trading_function` § passorder（accountID、orderCode 说明） |

## 11. 条件单、触价与定时（知识库没有逐项文档的部分）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| C01 | 条件单 | 券商版 QMT 的界面功能（价格到位自动下单一类），知识库没有对应的页面 | 部分 | 价格告警在服务里判（0041）；网关有止损、止损限价单；没有「条件满足后自动下一张单」的条件单。QMT 的条件种类读不到，待核对 | [#162] | 待核对：知识库搜不到条件单的说明页 |
| C02 | 触价下单（函数式） | 拆单参数里 `UseTrigger`、`TriggerType`（最新价大于或小于）、`TriggerPrice`；下单类型 6、7 为触价单笔委托 | 没有 | 同 A09 | [#1642] | `inner/trading_function` § algo_passorder；`inner/enum_constants` § 下单类型 |
| C03 | 定时任务 | `ContextInfo.run_time(funcName, period, startTime)`、`schedule_run`：按周期（如 `180nSecond`）调回调；`cancel_schedule_run` 取消 | 没有 | 没有策略运行时；服务里 A 股公开数据每个交易日 15:05 后存档是服务自己的任务，不是用户任务 | [#169] | `inner/system_function` § schedule_run、run_time、cancel_schedule_run |
| C04 | 止盈止损（保护单） | 知识库没有独立章节；VIP 函数列表里有「止盈价」一类数据，具体字段没读到 | 部分 | 网关有括号单与持仓保护单（`setProtection`）；A 股场所没有 | [#172] | 待核对：`fresh/rookie` § VIP 函数列表只提到名称 |

## 12. 风控与账户（风控、账号状态、资金划拨、模拟账号）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| R01 | 风控 | 券商版 QMT 的风控由券商柜台与管理端设置；知识库没有终端侧风控的页面 | 部分 | 我们的风险限额（日亏、日盈、连亏、笔数、总敞口、Top-1 集中度，三档响应）与全局交易锁在网关里；只管在软件里下单的账户，A 股账户还没有 | [#172] | 待核对：知识库没有风控页面；我们的依据是[风险限额](../user/risk-limits.md) |
| R02 | 账号状态与掉线 | 状态：无效、正常、连接中、登陆中、失败、初始化中、数据刷新校正中、收盘后、穿透副链接断开、系统停用、用户停用；`account_callback`、`on_account_status`、`on_disconnected` 推送 | 部分 | QMT 连接有四种链路状态（连接中、已连、掉线、被拒，`packages/service/src/exchanges/qmt/manager.ts` 的 `QmtLink`）与 QMT 客户端连没连上（`xt` 推送、`hello.xt`），掉线后账户标断开、回来对账；没有 QMT 那 11 种账号状态的细分（只有连上或断开）；只用假桥验过，真 QMT 未验证 | [#172] | `native/xttrader` § 账号状态 account_status、回调类；`inner/callback_function` § account_callback |
| R03 | 账号信息查询 | `query_account_infos`：账号类型、资金账号、登录状态 | 部分 | 账户面板列账户与来源（回放、模拟、实盘、手工、导入）；A 股券商账户没有 | [#172] | `native/xttrader` § 其他查询接口 |
| R04 | 资金划拨 | `fund_transfer`：普通柜台与极速柜台之间、沪深节点之间划拨资金 | 没有 | 建议不做：券商柜台内部操作，不属于交易面板 | [#171] | `native/xttrader` § 操作接口、划拨方向 transfer_direction |
| R05 | 普通柜台资金与持仓查询 | `query_com_fund`、`query_com_position`：极速柜台之外的普通柜台账户 | 没有 | 建议不做：同 R04 | [#171] | `native/xttrader` § 其他查询接口 |
| R06 | 外部成交导入 | `sync_transaction_from_external`（2024-06-27 加）：把外部成交录入 QMT 账户 | 部分 | 台账有手工录入与 CSV 导入，记已经发生的事，不是下单，不经网关（0016）；没有向券商侧回写 | [#1642] | `native/xttrader` § 版本信息、操作接口 |
| R07 | 迅投模拟账号 | 股票 200xxxx、期货 100xxxx、期权 600xxxx；投研账号新注册 14 天模拟体验；VIP 客户端可模拟交易，支持股票、期货、股票期权；券商 QMT 的模拟账号找券商 | 部分 | 模拟盘指交易所的模拟盘（OKX）加回放账户；A 股没有模拟账号，也没有本地纸面撮合（产品稿待定第 6 条建议不做） | [#172] | `inner/interface_operation` § 配置/获取模拟账号 |
| R08 | 账号类型 | 期货、股票、信用、期货期权、股票期权、沪港通、深港通 | 部分 | 台账账户有来源与币种，没有这七类 | [#172] | `native/xttrader` § 账号类型 account_type |
| R09 | 银证转账 | xtquant_250516（2025-05-16）起 xttrader 支持银行信息查询 `query_bank_info`、银行账户余额 `query_bank_amount`、银证转入 `bank_transfer_in`、转出 `bank_transfer_out`、银行卡流水 `query_bank_transfer_stream`；同版本支持期货与期权资金互转 | 没有 | 建议不做：资金出入属于券商与银行，不属于交易面板（交易文档待定清单没有，是我们的建议） | [#171] | `native/download_xtquant` § xtquant_250516 |

## 13. 交易查询与回报（资产、委托、成交、持仓、主推回调）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| Q01 | 资产查询 | `query_stock_asset` / `ACCOUNT`：资金账号、可用与冻结金额、持仓市值、总资产 | 部分 | QMT 通道（#1697）经桥读资产，写进账户的余额与权益（CNY，不折美元）；只用假桥验过，真 QMT 与真券商账户未验证 | [#172] | `native/xttrader` § XtAsset、股票查询接口；`inner/trading_function` § get_trade_detail_data |
| Q02 | 委托查询 | `query_stock_orders`（可只查可撤）：证券代码、委托编号、柜台合同编号、类型、数量价格、成交数量均价、状态、策略名、备注 | 部分 | QMT 通道（#1697）读委托并对账，QMT 客户端或策略下的单标「外部下单」、备注是策略名；只用假桥验过，真 QMT 未验证 | [#172] | `native/xttrader` § XtOrder |
| Q03 | 成交查询 | `query_stock_trades`：成交编号、时间、价格、数量、金额 | 部分 | QMT 通道（#1697）读成交写进成交表（手续费没取）；只用假桥验过，真 QMT 未验证 | [#172] | `native/xttrader` § XtTrade |
| Q04 | 持仓查询 | `query_stock_positions`：持仓、可用、冻结、在途数量、成本价、市值 | 部分 | QMT 通道（#1697）读持仓与可用数量（T+1 按可用数量拒单）；只用假桥验过，真 QMT 未验证 | [#172] | `native/xttrader` § XtPosition |
| Q05 | 委托状态 | 未报、待报、已报、已报待撤、部成待撤、部撤、已撤、部成、已成、废单、未知 | 部分 | 台账有委托状态与「待核实」；没有「已报待撤」「部成待撤」这类中间态，对应 A 股要通道的回报 | [#172] | `native/xttrader` § 委托状态 order_status |
| Q06 | 实时主推回调 | 内置：`account_callback`、`task_callback`、`order_callback`、`deal_callback`、`position_callback`、`orderError_callback`；xtquant：`on_stock_order`、`on_stock_trade`、`on_order_error`、`on_cancel_error`、`on_order_stock_async_response`；仅实盘模式生效，内置的要先 `set_account` | 部分 | 网关把回报写进台账，界面经 `trading.watch` 等线路 op 收推送；没有对策略开放的回调接口（引擎走桥） | [#172] | `inner/callback_function` § 实时主推函数；`native/xttrader` § 回调类 |
| Q07 | 历史交易明细 | `get_history_trade_detail_data` | 部分 | 交易日志按时间看历史成交；A 股没有数据 | [#172] | `inner/trading_function` § get_history_trade_detail_data |
| Q08 | 按委托号查与最近委托号 | `get_value_by_order_id`、`get_last_order_id`：用委托号查委托或成交 | 部分 | 台账能按订单编号查；对外没有这两个函数形式的接口 | [#1642] | `inner/trading_function` § get_value_by_order_id、get_last_order_id |
| Q09 | 下单失败与撤单失败信息 | `XtOrderError`、`XtCancelError`；`on_order_error`、`on_cancel_error` 推送；撤单结果 0 成功、-1 失败 | 部分 | 拒单原因写在下单入口（例如交易已锁定）；通道返回的原生错误码没有 | [#172] | `native/xttrader` § 下单失败错误、撤单失败错误、回调类 |

## 14. 融资融券（信用账户、两融下单、负债、约券）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| L01 | 信用账户资产 | `query_credit_account`、`XtCreditDetail`：负债、融资融券额度、担保比例 | 没有 | 没做：桥的信用账户资产查询（`query_credit_account`）：桥只建 `StockAccount`（`bridges/qmt/katanaqmt/xt_adapter.py:164`）、只有 `query_stock_*`；网关与台账也没有信用账户的负债、融资融券额度、担保比例字段，我们的保证金口径是加密的（`packages/execution/src/margin-rules.ts`） | [#172] | `native/xttrader` § 信用账号资产；`inner/trading_function` § query_credit_account |
| L02 | 两融下单类型 | 融资买入、融券卖出、买券还券、直接还券、卖券还款、直接还款、担保品买入与卖出；另有「专项」版本；沪深港通同号 | 没有 | 没做：桥的两融下单类型：桥只发 `STOCK_BUY`、`STOCK_SELL`（`bridges/qmt/katanaqmt/xt_adapter.py:31, 187`），融资买入、融券卖出等 opType 没有。建议先做现金账户，两融排后 | [#172] | `inner/enum_constants` § opType（融资融券、专项两融） |
| L03 | 两融标的与担保品 | `get_assure_contract` 担保标的明细、`get_enable_short_contract` 可融券明细；`CreditSubjects`、`CreditSloCode`、`CreditAssure` | 没有 | 没做：桥的信用查询接口（`get_assure_contract`、`get_enable_short_contract`）；网关与台账也没有担保品、可融券标的的模型 | [#172] | `inner/trading_function` § get_assure_contract、get_enable_short_contract；`native/xttrader` § 信用查询接口 |
| L04 | 负债合约 | `get_unclosed_compacts`、`get_closed_compacts`；`StkCompacts`（旧的 `get_debt_contract` 已弃用） | 没有 | 没做：桥的负债合约查询（`get_unclosed_compacts`、`get_closed_compacts`）；台账也没有合约负债的模型 | [#172] | `inner/trading_function` § get_unclosed_compacts、get_closed_compacts |
| L05 | 两融最大可下单量 | `query_credit_opvolume`，结果经 `credit_opvolume_callback` 回调；官方示例注释写服务器要求最小查询间隔 180 秒 | 没有 | 没做：桥的两融最大可下单量查询（`query_credit_opvolume`），协议里也没有对应回调的帧（`packages/service/src/exchanges/qmt/protocol.ts`） | [#172] | `inner/trading_function` § query_credit_opvolume；`inner/callback_function` § credit_opvolume_callback |
| L06 | 约券 | `smt_query_quoter` 券源行情、`smt_negotiate_order` 库存券约券申请、`smt_query_compact` 约券合约 | 没有 | 建议不做：券商专属的约券通道，先不排。没做：桥的约券接口（`smt_*`） | [#171] | `native/xttrader` § 约券相关接口 |

## 15. 新股申购、ETF 申赎、可转债、期权、期货、港股通

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| S01 | 新股新债申购 | `get_ipo_data` 当日新股新债；`get_new_purchase_limit` 申购额度；xttrader 对应 `query_ipo_data`、`query_new_purchase_limit` | 没有 | 没做：桥的新股新债申购（`get_ipo_data`、`query_new_purchase_limit`，`bridges/qmt/katanaqmt/xt_adapter.py` 只有股票买卖与查询）与申购额度显示；新股新债也没有标准数据集契约（`packages/market/src/wire/cn/` 没有） | [#172] | `inner/trading_function` § get_ipo_data、get_new_purchase_limit；`native/xttrader` § 其他查询接口 |
| S02 | ETF 申购赎回 | opType 60 申购、61 赎回（只申购、不买成分股） | 没有 | 没做：桥的 ETF 申赎 opType（60、61）：桥只发 `STOCK_BUY`、`STOCK_SELL`（`bridges/qmt/katanaqmt/xt_adapter.py:31, 187`）；ETF 能当股票买卖 | [#172] | `inner/enum_constants` § opType（ETF申赎交易） |
| S03 | 可转债转股与回售 | opType 80 到 83：普通与信用账户的转股、回售 | 没有 | 没做：桥的可转债转股与回售 opType（80 到 83）；规则里有可转债的涨跌幅、整手、T+0（`packages/market/src/rules-cn.ts:85`） | [#172] | `inner/enum_constants` § opType（可转债转股/回售） |
| S04 | 股票期权交易 | opType 50 到 59：买入开仓、卖出平仓、卖出开仓、买入平仓、备兑开平、认购与认沽行权、证券锁定与解锁；`get_option_detail_data`、`get_option_list`、`get_option_undl_data`、`get_option_subject_position`、`get_comb_option` | 没有 | 建议不做：期权数据付费（#173 已按不付费订阅关闭） | [#171] | `inner/enum_constants` § opType（ETF期权交易）；`inner/data_function` § 获取期权信息 |
| S05 | 期权定价 | `bsm_price` 欧式期权理论价、`bsm_iv` 隐含波动率 | 没有 | 建议不做：同 S04 | [#171] | `inner/data_function` § bsm_price、bsm_iv |
| S06 | 期货交易 | 六键、四键、两键开平、跨商品套利、展期；持仓统计（昨仓、今仓、保证金、盈亏）；`get_main_contract` 主力合约、`get_contract_multiplier`、`get_contract_expire_date` | 没有 | 建议不做：期货连接族（CTP 等）已定方向、没有票，且排在 A 股股票之后 | [#171] | `native/xttrader` § 委托类型、XtPositionStatistics；`inner/data_function` § 合约信息 |
| S07 | 沪深港通交易 | 沪港通、深港通账号类型；opType 23、24 同号买卖；`get_hkt_exchange_rate` 汇率 | 没有 | 建议不做：港股通先不排 | [#171] | `inner/trading_function` § get_hkt_exchange_rate；`native/xttrader` § 账号类型 |

## 16. xtquant 与 miniQMT（接口运行环境、连接、行情与交易模块）

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| N01 | xtquant 是什么 | 基于 miniQMT 的 Python 策略运行框架，以库的形式提供行情（xtdata）和交易（xttrader）接口；运行前要先启动 MiniQMT 客户端 | 部分 | QMT 桥（Python，`bridges/qmt/`，#1697）在 Windows 上连 miniQMT，本机服务经 WebSocket 连桥；只用假桥验过，真 QMT 未验证 | [#1642] | `native/start_now` § XtQuant 能提供哪些服务、运行逻辑 |
| N02 | Python 版本 | 三处说法不一致：快速开始页写 64 位 Python 3.6 到 3.12，常见问题页写 3.6 到 3.11，版本下载页的更新说明写 2024-06-17 的 xtquant_240613 起支持 3.12、2025-05-16 的 xtquant_250516 起支持 3.13。以版本下载页（最新 2025-12-19 的 xtquant_250807）为准的推断**待核对** | 部分 | 桥要求 Python 3.10 以上（`bridges/qmt/pyproject.toml` 的 `requires-python`），xtquant 旧版（Python 3.6 到 3.9）配不上；用户文档只写「xtquant 支持的版本」（`docs/user/qmt-bridge.md`），哪个 xtquant 版本支持哪个 Python 以官方版本页为准，待核对 | [#1642] | `native/start_now` § 运行依赖环境；`native/question_function` § 导入 xtquant 库提示 NO module；`native/download_xtquant`（读取 2026-11-07） |
| N03 | 运行平台 | 知识库页面没有明确写系统；投研端下载页给的是 Windows 版（稳定版、先锋版）；是否能在 Linux 或 macOS 上用 xtquant，没读到，**待核对** | 部分 | 桥按 Windows 写：QMT 只能在 Windows 上跑，装了 miniQMT 的 Windows 电脑上起桥，KATANA 本体在别的系统上经 WebSocket 连（`docs/user/qmt-bridge.md`）；xtquant 能不能在 Linux 或 macOS 上用仍待核对；只用假桥验过 | [#1642] | 待核对：`fresh/ty_rookie` § 下载安装只提 Windows 版 |
| N04 | miniQMT（极简模式） | 登录时勾选极简模式；路径指到安装目录的 `userdata_mini`（投研端是 `userdata`）；客户端装在 C 盘需管理员权限，不建议；同一 session 两次 connect 间隔要超过 3 秒；极简客户端的委托备注限 24 个英文字符 | 部分 | QMT 桥按极简模式写（备注只有 24 个英文字符，委托备注用 k 开头的短号）；只用假桥验过，真 QMT 未验证 | [#1642] | `native/question_function` § 连接 xtquant 失败、下单后查询委托的投资备注只有前半部分 |
| N05 | XtQuantTrader 交易流程 | 创建实例、注册回调、`start`、`connect`、`subscribe` 订阅账号、报撤单、查询、`run_forever` 阻塞；`set_relaxed_response_order_enabled` 给主动请求单开线程 | 部分 | QMT 场所（#1697）实现了网关的提交、撤单（不支持改单）；只用假桥验过，真 QMT 未验证 | [#172] | `native/xttrader` § 快速入门、系统设置接口 |
| N06 | xtdata 行情模块 | 订阅、取数、下载、板块、财务、合约、交易日历、除权、ETF、可转债、新股、L2 | 部分 | 见第 2、3 节；A 股公开数据覆盖 K 线、快照、涨停池、龙虎榜，没有 L2、财务、板块目录 | [#447] | `native/xtdata` |
| N07 | 数据浏览器 | 开通权限后在行情的数据页刷新列表；`download_metatable_data`、`get_metatable_list` 取表目录；含清洗过的财务数据与 BARRA 因子（`CNE1D_100_Factors` 等） | 没有 | 没有；要权限与数据 | [#171] | `dict/data_browser_barra_factor` |
| N08 | 场景化示例 | 盘前数据准备（交易日切换判断、更新板块、财务、历史 K 线）、非交易时间过滤、固定 3 秒判断一次交易逻辑 | 部分 | 本机服务每个交易日 15:05 后的存档、数据体检命令（0046）是同类的维护动作；没有用户可编排的盘前流水线 | [#1642] | `dict/scenario_based_example` |

## 17. 券商版与投研端、登录与通信

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| G01 | 两个版本 | 券商 QMT：通过券商申请开通，登录选「行情+交易」；投研端：在投研网站注册或购买，登录选「登录」，用注册手机号与密码 | 没有 | 不适用：我们不分发 QMT；用户自己有哪个版本，接哪个，看第 16 节 | [#171] | `fresh/rookie` § 注册申请、登录 |
| G02 | 通信设置与登录项 | 行情与交易选名称含「迅投」的服务器，影响历史数据与行情状态列表；不勾简化模式与交易通 | 没有 | 不适用 | [#171] | `fresh/rookie` § 通信设置、登录 |
| G03 | 内置 Python 库 | 客户端「下载 Python 库」装自带的库，与用户机器上的 Python 无关 | 没有 | 不适用 | [#171] | `fresh/rookie` § 下载 Python 库 |
| G04 | 日志查看 | 复制 `userdata/log` 下的日志压缩发给客服 | 部分 | 日志面板可搜索；有「问 Agent」；没有一键打包给客服 | [#1642] | `fresh/rookie` § 查看日志 |

## 18. 迁移与生态

| # | 原名 | 说明 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| Y01 | 聚宽策略迁移 | 聚宽的 `initialize` / `handle_data` 与 QMT 的 `init` / `handlebar` 对照，示例移植 | 没有 | 建议不做：我们没有同一套策略框架，迁移指南无对象 | [#171] | `strategy/JoinQuant2QMT` |
| Y02 | 投研端教程与视频 | 官方视频教程、迅投学堂、迅投社区 | 没有 | 不适用 | [#171] | `dict.thinktrader.net` 首页导航 |

[#155]: https://github.com/XartLab/KATANAview/issues/155
[#162]: https://github.com/XartLab/KATANAview/issues/162
[#167]: https://github.com/XartLab/KATANAview/issues/167
[#169]: https://github.com/XartLab/KATANAview/issues/169
[#171]: https://github.com/XartLab/KATANAview/issues/171
[#172]: https://github.com/XartLab/KATANAview/issues/172
[#447]: https://github.com/XartLab/KATANAview/issues/447
[#626]: https://github.com/XartLab/KATANAview/issues/626
[#1642]: https://github.com/XartLab/KATANAview/issues/1642
