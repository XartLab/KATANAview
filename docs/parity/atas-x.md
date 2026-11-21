# ATAS X 对齐表

ATAS X 的全部功能（模块、图表、指标逐个、绘图对象、Smart DOM、成交带、交易、回放与统计、热力图、告警、工作区、连接器）逐行对 KatanaConsole。
ATAS X 是订单流与盯盘这一侧的上限：它有的我们都要有，只有说明里写了「建议不做」、等用户确认的除外。

- 参照版本：ATAS X / Classic 共用的 8.0.x 内核，最新正式条目 Beta 8.0.15（2026-09-04）与 Options X-Ray Suite 公告（2026-10-02）；调研于 2026-10-09。
- 来源：help.atas.net、feedback.atas.net 更新日志、atas.net、docs.atas.net 与开源指标仓 AtasPlatform/Indicators（指标表逐个从源码导出，闭源的按帮助中心文件夹补）。
- 第 14 节是调研时没能从一手来源核实的项。
- 状态口径见 [对齐表说明](README.md#状态怎么定)；「issue」列是这一行归属的工作包，「—」表示已经有了。
- 「有入口」= 菜单、目录、设置项或按钮在，背后没实装，记为「没有」。状态是 2026-10-09 读代码判定的，没有逐项在浏览器里跑过。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. Modules / widgets（模块与小组件） | 42 | 8 | 14 | 13 | 7 | 0 |
| 2. Chart（图表） | 122 | 64 | 33 | 21 | 4 | 0 |
| 3. Indicators（指标，逐个列出） | 331 | 42 | 41 | 214 | 34 | 0 |
| 4. Drawing objects（绘图对象） | 69 | 12 | 27 | 30 | 0 | 0 |
| 5. Smart DOM（智能盘口） | 73 | 24 | 6 | 16 | 27 | 0 |
| 6. Smart Tape / Bid-Ask Tape / All Prices（成交带与全价位） | 47 | 40 | 6 | 1 | 0 | 0 |
| 7. Trading（交易） | 94 | 3 | 20 | 1 | 69 | 1 |
| 8. Market Replay; Statistics / Trading Journal（回放与交易统计） | 43 | 15 | 20 | 4 | 3 | 1 |
| 9. Heatmap module（热力图模块） | 34 | 15 | 5 | 10 | 4 | 0 |
| 10. Alerts（告警） | 23 | 6 | 1 | 11 | 5 | 0 |
| 11. Workspace / layouts / templates / linking / hotkeys / settings / instruments / screenshots / ATAS X shell | 53 | 11 | 17 | 21 | 4 | 0 |
| 12. Connectors & data（连接器与数据） | 30 | 0 | 3 | 2 | 25 | 0 |
| 13. New since 8.0.15（8.0.15 之后新增，截至 2026-10-09） | 4 | 0 | 0 | 0 | 4 | 0 |
| 14. Unverified（未能核实的条目） | 17 | 2 | 5 | 6 | 4 | 0 |
| **合计** | **982** | **242** | **198** | **350** | **190** | **2** |

## 1. Modules / widgets（模块与小组件）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Chart | 图表（Home tab 模块；默认蜡烛图；Instruments Manager 选品种） | 有 | 图表面板（新面板 › 图表，src/panels/chart/）；选品种走品种搜索 | — | [KB-home]; [KB-charting] |
| 2 | Smart DOM | 智能盘口（下单与盘口分析；KB 列出 21 列，另有 Sessions 列（第 5 节）） | 部分 | 市场深度面板（dom）：6 列（买单/主动买/价格/主动卖/卖单/Delta）、价位合并、回到中间；缺 ATAS 其余列与 Sessions 列，盘口下单没接 | [#880] | [KB-home]; [KB-domov] |
| 3 | Smart Tape | 智能成交带（聚合逐笔为真实市价单，按量过滤） | 有 | 智能磁带面板（smartTape）：累计成交（同毫秒同方向合并）、量范围过滤；细项见第 6 节 | — | [KB-home]; [KB-tape] |
| 4 | Bid/Ask Tape | 买卖价成交带（按价差记录 Bid/Ask 与成交量；X 8.0.14.602 独立模块） | 有 | Bid/Ask Tape 面板（bidAskTape） | — | [KB-batape]; [CL-X] |
| 5 | All Prices | 全价位统计（按价位统计 Volume/Trades/Bid/Ask/Delta；已迁入 X） | 有 | 所有价格面板（allPrices） | — | [KB-allprices]; [CL-X] |
| 6 | Heatmap (Beta) | 流动性热力图（GPU 渲染；Stage 2 X 先发（2026-05-27）） | 有 | Heatmap 面板（heatmap，2D/3D，GPU 层 @katanaview/chart/gpu） | — | [KB-heatmap]; [CL-X] |
| 7 | Option Board (Options Board Beta) | 期权报价板（Calls/Puts、Greeks；需 Rithmic 或 IB） | 没有 | 没做：期权报价板视图（Calls/Puts 链、Greeks 列；目录里没有）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB-optboard]; [CL-MBO] |
| 8 | Options Strategy Analyzer (Beta) | 期权策略分析（从 Option Board 打开；P&L 曲线、情景价） | 没有 | 没做：期权策略分析视图（P&L 曲线、情景价；入口在期权板，第 7 行没做）；输入要期权链与隐含波动率，见第 7 行：期权没有标准接口 | [#173] | [KB-optstrat]; [CL-MBO] |
| 9 | Alerts | 告警窗口（Home → Alerts，显示全部已触发告警） | 有 | 告警面板（alerts）「触发记录」页列出全部已触发告警，另有告警列表与磁带提醒页 | — | [KB-alerts] |
| 10 | Following Manager | 跟单管理（Provider → Followers；Positions/Orders 模式） | 没有 | 有入口：目录「复制交易」是未实装卡（src/panels/catalog.ts）；没做：跟单逻辑（Provider 的成交或委托 → Followers 经网关下单）；网关与多账户已有（packages/execution/src/gateway.ts），不缺数据 | [#934] | [KB-follow] |
| 11 | Replay (Market Replay) | 行情回放（历史数据模拟器（第 8 节）） | 有 | 图表回放（照 TradingView 的 Bar Replay，#251）：图表工具条的回放按钮、底部控制条；单图或全部图表；回放模拟市场和币安、OKX 的真实历史（经本机服务，#394），取过的历史缓存在本机（设置 › 回放）；回放交易：回放账户、下单面板、图上下单，按逐笔撮合，没有逐笔的那段按 K 线估算并永久标出来 | [#163] | [KB-home]; [ATAS-replay] |
| 12 | Connection | 连接管理（配置交易账户与行情源） | 部分 | 菜单 › 连接：只有行情源（模拟行情）开关；交易账户没接 | [#380] | [KB-home]; [KB-connwin] |
| 13 | Workspaces | 工作区窗口（保存工作层与窗口集合） | 有 | 工作区：分格、标签、联动组；菜单 › 工作区 › 工作区管理（添加、加载、导入、导出） | — | [KB-home]; [KB-ws] |
| 14 | Logs | 日志（用户与系统操作日志；8.0.12 加 "Open logs folder"） | 部分 | 日志面板（logs，目录「工具」组，菜单 › 帮助 › 日志）：时间（倒序）、来源、消息，按级别着色；错误 / 警告 / 信息 / 调试四个开关、自动滚动、日志设置（按来源树设级别、子来源继承、保留行数 1000）；「打开日志目录」换成导出文本；另加按来源筛选与搜索。记数据源与 Agent 的连接 / 断开 / 出错、告警触发与过期、工作区操作、Agent 动作、面板出错、全局异常（含画图、订单流、脚本 Worker 里没接住的异常，来源「Worker」下分三个）。缺：Keep days（写文件，浏览器里不做，日志只存内存）、Log keyboard（记按键，建议不做：隐私） | [#917] | [KB-home]; [CL-12] |
| 15 | Forward Curve | 远期曲线（各交割月价格曲线；可入颜色联动组） | 没有 | 没做：远期曲线视图（各交割月合约价连成曲线）；接口：definition 的 expiration 与各合约的 ohlcv-* 已能表达交割月合约，但场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所，币安、OKX 的交割合约目录这一版不收（packages/service/src/exchanges/binance/symbols.ts、okx/mapping.ts） | [#173] | [KB-fwd]; [KB-link] |
| 16 | Watchlist | 自选表（多列表、Quote Filter、拖到模块） | 部分 | 自选面板（watchlist）：多列表、资产类/交易所/市场类型筛选、联动组换图；不能拖到别的面板（用联动组代替），没有 Quote Filter 原样功能 | [#888] | [KB-watch] |
| 17 | News (Market News tab) | 新闻（FinancialJuice 实时新闻；7.0.10 Market News 页） | 没有 | 有入口：目录「新闻」是未实装卡（src/panels/catalog.ts）；没做：新闻面板（新闻信源模块总览 #2183，大面板 #2189）；接口：A 股快讯已有标准数据集 cn.news（packages/market/src/wire/cn/attention.ts，event 形状），其他市场的新闻没有标准数据集 | [#2189] | [KB-news]; [CL-7010] |
| 18 | Economic Calendar | 经济日历（Market News 页；FinancialJuice 数据） | 部分 | 经济日历工具（目录「研究」组「经济日历」，分析面板）：按日分组，列时间、国家、事件、重要度、前值、预测、实际，实际对预测按涨跌色；数据来自本机服务的纳斯达克免 Key 日历（macro.calendar）；重要度是关键词启发式，不是 FinancialJuice 口径；没有新闻流 | [#634] | [KB-ecocal] |
| 19 | RSS Reader | RSS 阅读器（Update / Settings / Add 频道） | 没有 | 目录里没有 | [#918] | [KB-rss] |
| 20 | Traders Talk | 德语直播解盘（TradersTalk.LIVE 第三方节目表） | 没有 | 建议不做：德语第三方节目表，只属于 ATAS 生态 | [#171] | [KB-traderstalk] |
| 21 | Trading Journal (Trading statistics) | 交易日志/统计（8.0.12 重建；第 8 节） | 部分 | 交易日志面板（journal，目录「表格」组）：统计、交易、日志、剧本、委托、成交六页，数据来自本机台账；「交易」页按一笔（空仓到空仓）列出，点进一笔是单笔复盘页（笔记、剧本、错误类型；#390）；没有券商实时账户，实时统计没接 | [#902] | [KB-journal]; [KB-stats] |
| 22 | Risk Management | 风控模块（8.0.15；按账户限额（第 7 节）） | 部分 | 目录「表格 › 风险管理」（亏损限额面板）：按账户设日亏、日盈上限、连亏、笔数、敞口、集中度，使用度条，触发历史，放宽有 24 小时冷却；回放账户由执行网关拦下，手工 / 导入账户只显示；另有我们自己的「量化 › 风险看板」格子总览 | [#338] | [KB-risk]; [CL-15] |
| 23 | Accounts | 账户表（7.0.10/8.0.12 重设计；Privacy mode） | 部分 | 目录「表格 › 账户」：状态灯、账户、币种、余额、已平盈亏、浮动盈亏（有行情才算）、手续费，隐私模式，点表头排序，右键复制 / 导出 CSV / 重置列；可用、购买力、占用保证金、杠杆台账算不出，手工和导入账户写「—」；没有券商账户 | [#902] | [CL-7010]; [CL-12] |
| 24 | Positions | 持仓表（主窗口平仓；合并 Direction/Type 等字段） | 部分 | 目录「表格 › 仓位」（仓位簿，五种视角：品种 / 账户 / 策略 / 资产类别 / 品种×账户）：持仓 / 可卖（写「多 3」「空 3」，多空上涨跌色）、在途、均价、现价、浮盈、浮盈 %（默认收起，价差 ÷ 均价）、止盈、止损（只读，读持仓上的保护单，没设写「—」；ATAS 把 SL/TP 合在一列，我们分两列，和 TradingView 一致）、市值、权重，已平盈亏、手续费默认收起，点一行联动的图换品种；行尾 ✕（平仓）、右键平仓 / 反手，回放账户经 Gateway 市价平并撤挂单，手工 / 导入账户打开补录成交；行尾 ✎ 与右键「保护仓位…」打开保护框设止盈止损（回放账户，经 Gateway；对应 ATAS 的 Settings SL/TP，#1732） | [#902] | [KB-tradingmain]; [CL-7010] |
| 25 | Orders | 委托表（主窗口改撤 Limit/Stop；可排序状态） | 部分 | 目录「表格 › 订单」：状态、账户、品种、方向、时间、限价 / 触发价、数量、备注，终态灰显；委托只有 Agent 补录与导入的终态记录，没有挂单，撤单置灰 | [#902] | [KB-tradingmain]; [CL-12] |
| 26 | Trades | 成交表（7.0.10/8.0.12 重设计） | 部分 | 目录「表格 › 交易」：账户、品种、方向、数量、价格、时间（手续费、备注列在设置里打开），点一行联动的图换品种；补录成交、导入 CSV、Agent 补录的待确认、整库导出 / 导入 / 重置；没有券商成交 | [#902] | [CL-7010]; [CL-12] |
| 27 | Trading Activity | 交易活动表（选择性撤单/平仓或一键全清（8.0.12）） | 部分 | 目录里没有交易活动表；仓位簿分组行与多选可平仓、全平（src/panels/positions/PositionsBody.tsx），订单表行内可撤单（src/panels/orders/OrdersBody.tsx）；缺：一张表里按选择批量撤单、平仓或一键全清 | [#901] | [CL-12] |
| 28 | Web Pages | 网页模块（平台内看 Quick Start、博客、YouTube（8.0.12）） | 没有 | 这一格做成了「外部小组件」（嵌 TradingView 小组件，#727）；不能打开任意网页 | [#918] | [CL-12] |
| 29 | Learn (Learning Center) | 学习中心（Quick Start、Trading 书籍、Templates gallery；8.0.12 独立窗口） | 部分 | 菜单 › 帮助 › 快速上手（在应用里打开随应用打包的帮助面板，#1462）、训练场（demo，#395，src/shell/MainMenu.tsx）；没有学习中心窗口、书籍、模板库 | [#918] | [KB-mainwin]; [CL-12]; [CL-13] |
| 30 | Instruments Manager | 合约管理器（Favorites/All/Info 三页（第 11 节）） | 部分 | 品种搜索（src/shell/SymbolSearch.tsx）：搜索、收藏、交易所/计价货币/产品类型筛选；没有 Info 页与连续合约 | [#885] | [KB-instr] |
| 31 | Chart Strategies | 图表策略（运行用户 C# 策略；无出厂策略） | 没有 | 没有跑策略的功能；目录「回测」是未实装卡 | [#637] | [KB-strat] |
| 32 | Market Pressure (widget) | 市场压力（Widgets 菜单（第 3.9 节）） | 没有 | 没有（逐笔、盘口数据够）；见 3.9 | [#864] | [KB-mp] |
| 33 | Price Change (widget) | 价格变动强度（Widgets → Price Change） | 没有 | 没有（数据够）；见 3.9 | [#864] | [KB-pc] |
| 34 | DOM Pressure (widget) | 盘口压力（Widgets → DOM Pressure） | 没有 | 没有（数据够）；见 3.9 | [#864] | [KB-domp] |
| 35 | Delta Divergence (widget) | Delta 背离（多周期价格/Delta 背离表） | 没有 | 没有（数据够）；见 3.9 | [#864] | [KB-dd] |
| 36 | License Information tab (About License) | 许可证信息（主窗口菜单页） | 没有 | 建议不做：ATAS 授权页 | [#171] | [KB-mainwin]; [KB-license] |
| 37 | Custom Modules | 自定义模块管理（列出第三方模块、禁用自动加载、更新（8.0.13）） | 没有 | 建议不做：ATAS 第三方模块生态（C# DLL） | [#171] | [KB-settings]; [CL-13] |
| 38 | Indicators window (standalone) | 独立指标窗口（Heatmap Stage 2 指标目录） | 没有 | 热力图面板没有指标；指标窗只给图表用 | [#863] | [CL-X] |
| 39 | Trading Panel | 交易面板（Chart/Smart DOM/Heatmap 共用设置（8.0.15）） | 部分 | 下单面板（src/panels/order-ticket）、盘口交易条（src/panels/dom/DomTradeBar.tsx）、图上买卖条（src/panels/chart/ChartTradeBar.tsx）都能下单，账户、一键交易开关、每品种上次数量三者共用；图表工具条「交易面板」只管仓位线显隐与连账户提示条；缺：Chart / 盘口 / 热力图共用设置的统一交易面板，热力图里没有交易 | [#844] | [KB-tpclass]; [CL-15] |
| 40 | Screenshots (My Screenshots) | 截图服务（链接/图片/分享；8.0.15 免 VPN） | 部分 | 图表工具条「截图」/ Ctrl+Shift+S 存 PNG 到本机；没有截图服务（链接、分享、我的截图） | [#919] | [KB-shots]; [CL-15] |
| 41 | Online Statistics for ATAS sim | 模拟盘网页统计（网页查看/分享/重置 Sim 账户统计） | 没有 | 建议不做：ATAS 自家模拟盘网页统计 | [#171] | [KB-simstats] |
| 42 | DOM Trader | 盘口交易热力（从 Indicators 窗口添加的盘口交易模块） | 没有 | 有入口：图表工具条「盘口交易」按钮、设置 domTrader 没人读；下单部分没接 | [#899] | [KB-domtrader] |

## 2. Chart（图表）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Bars | 美国线（OHLC 柱） | 有 | 图表类型 › 美国线（bars） | — | [KB-dispmodes] |
| 2 | Candles | 蜡烛图（默认模式） | 有 | 图表类型 › 蜡烛（默认） | — | [KB-dispmodes] |
| 3 | Transparent Candles | 空心蜡烛（透明实体） | 有 | 图表类型 › 空心蜡烛（hollow） | — | [KB-dispmodes] |
| 4 | Line Chart | 折线（收盘价连线；8.0.14 时段间断开） | 部分 | 图表类型 › 线；时段之间不断开（没有时段概念） | [#872] | [KB-dispmodes]; [CL-14] |
| 5 | Area (Mountain Chart) | 面积图（线下填充） | 有 | 图表类型 › 面积；另有 HLC 面积、基线 | — | [KB-dispmodes]; [KB-chartwin] |
| 6 | Hidden | 隐藏价格（只保留指标与对象） | 有 | 图表类型 › 隐藏（Shift+H）：不画主图的价格，指标、成交量柱、现价标签照画；价格轴仍按 K 线的高低缩放；绘图对象还没实装，见 #156 的各行 | — | [KB-dispmodes] |
| 7 | Footprint (Clusters) | 足迹图（8.0.12 起统一称 Footprint） | 有 | 图表类型 › Footprint（逐笔建柱：时间柱到日线 + 六种非时间柱） | — | [KB-dispmodes]; [CL-12] |
| 8 | Candle Direction Mode | K 线方向着色（多种着色模式（8.0.12）） | 部分 | 设置 › 样式「K 线着色方式」：收盘比开盘、收盘比上一根收盘两种，蜡烛、美国线、高低柱、成交量柱都按它着色；ATAS 8.0.12 的其余模式名帮助页没列全，待核对 | [#161] | [KB-visual]; [CL-12] |
| 9 | Auto Transform Candles to Footprint | 缩放自动转换（Candle Size to Transform to Footprint 阈值；Hide Footprint Panel） | 部分 | 柱宽 <16px 自动画蜡烛、<56px 只留色块（引擎 footprint.candleWidth / textWidth）；阈值不能在设置里改 | [#868] | [KB-dispmodes]; [KB-visual] |
| 10 | Magnifier Mode | 放大镜（局部放大足迹；工具条或热键） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项）；#835 里还没动，要先定放大镜的形态 | [#161] | [KB-chartwin] |
| 11 | Overlay Mode | 多品种叠加（每品种独立颜色/刻度/透明度/价格轴；指标与手动下单仅主品种（8.0.15）） | 部分 | 比较品种（compare.ts）：各自颜色、线/面积/蜡烛/美国线、主图价格轴或新价格坐标轴（左轴）；指标只算主品种；缺透明度 | [#153] | [CL-15]; [KB-chartwin] |
| 12 | Minute | 分钟周期（例 3 = 3 分钟） | 有 | 周期面板「分钟」一节：1/2/3/5/10/15/30/45 分钟，「添加自定义…」能加 1–1439 分钟的任意分钟数（60 分钟并成 1 小时） | — | [KB-periods] |
| 13 | Seconds | 秒周期（例 45 秒） | 有 | 周期面板「秒」一节：1/5/10/15/30/45 秒，「添加自定义…」能加 1–59 秒 | — | [KB-periods] |
| 14 | Tick | 笔数周期（例 144 笔一根） | 有 | 周期面板「Tick」一节：1 / 10 / 100 / 500 / 1000，「添加自定义…」任意大小（大小 = 笔数，trade-bars.ts） | — | [KB-periods] |
| 15 | Volume | 成交量周期（例 500 手一根） | 有 | 周期面板「Volume」一节：100 / 300 / 500 / 1000，可添加自定义 | — | [KB-periods] |
| 16 | Delta | Delta 周期（主动买卖差达值成柱） | 有 | 周期面板「Delta」一节：100 / 500 / 1000 / 1500，可添加自定义 | — | [KB-periods] |
| 17 | Range | 价格区间柱（价格移动固定距离成柱） | 有 | 周期面板「Range」一节：1 / 10 / 100 / 1000，可添加自定义（大小 = 最小价位数） | — | [KB-periods] |
| 18 | RangeX | RangeX（算法未公开） | 没有 | 建议不做：ATAS 未公开算法 | [#171] | [KB-periods] |
| 19 | RangeXV | RangeXV（算法未公开） | 没有 | 建议不做：ATAS 未公开算法 | [#171] | [KB-periods] |
| 20 | RangeUS | RangeUS（算法未公开） | 没有 | 建议不做：ATAS 未公开算法 | [#171] | [KB-periods] |
| 21 | RangeZ | RangeZ（算法未公开） | 没有 | 建议不做：ATAS 未公开算法 | [#171] | [KB-periods] |
| 22 | Renko | 砖形图（带影线保留全部成交价） | 有 | 周期面板「Renko」一节：2 / 4 / 6 / 1000，可添加自定义（带影线） | — | [KB-periods] |
| 23 | Reversal | 反转柱（Probe（最小移动）+ Value（回撤量）；SDK 名 ReversalX） | 有 | 周期面板「Reversal」一节：7/4、10/5、1000/500，可添加自定义（Probe / Value 两个数；Probe = 非时间柱大小，Value = Reversal 回撤） | — | [KB-periods]; [DOCS-enum] |
| 24 | Order Flow (chart type) | 订单流图（价差内成交分布；最小量过滤） | 部分 | 图表类型 › Order Flow：一笔一根、大单门槛（自动 5 倍均量或固定）、小单可不画；画法照 ATAS Order Flow 指标，图型的「价差内分布」未逐项核对 | [#868] | [KB-periods] |
| 25 | Cumulative Trades (chart type) | 累积成交图（类 Smart Tape 的成交流；Min/Max 量过滤） | 部分 | Order Flow 图型选「合并（同一毫秒同方向）」即累积成交流；缺 Min/Max 量过滤（只有大单门槛） | [#868] | [KB-periods] |
| 26 | Daily / Weekly | 日/周线（SDK `CandleSeriesPeriodType` 枚举） | 有 | 周期面板「日以上」一节：1 日、3 日、1 周、1 月、3 月、1 年 | — | [DOCS-enum] |
| 27 | Timeframe settings (Configure) | 周期设置窗（Timeframe、Label、Default loaded days count；增/改/排序/删） | 部分 | 周期面板「添加自定义…」能新增、删除自定义的非时间柱周期（记在个人偏好里）；时间周期是固定列表，不能新增、改名、排序，没有每个周期自己的默认加载天数 | [#874] | [KB-periods] |
| 28 | Favorite timeframes | 收藏周期（顶栏快捷组（8.0.13；X 8.0.14.602）） | 有 | 周期面板每行一颗星（非时间柱也能收藏）；工具条「收藏的时间框架」分段按钮 | — | [CL-13]; [CL-X] |
| 29 | Timeframe hotkey groups | 周期热键组（自定义周期切换热键（8.0.13）） | 部分 | 图上按 Alt+1–0 切第 1–10 个收藏周期（快捷键表 `hotkey-table.ts`），键能在菜单 › 设置 › 快捷键里改；没有 ATAS 的热键组 | [#874] | [CL-13] |
| 30 | Chart time settings (Auto / Days / date range) | 历史加载范围（关 Auto 后设天数或自定义区间 → Apply） | 部分 | 时间柱往左滚自动补历史；周期面板底下一行「加载天数」1–30（跟设置 › 来源是同一项，只在图从逐笔建柱时出现）；没有自定日期区间 | [#872] | [KB-charting] |
| 31 | Continuous contract | 连续合约（按日成交量自动换月；Instruments Manager 可选 "Continuous"） | 没有 | 没做：连续合约（按日成交量或到期日把各交割月合约拼成一条序列，到期规则见 #2253）；接口：definition 的 expiration 与 ohlcv-* 已能表达各交割月合约，但场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所；加密永续不换月，用不上 | [#2253] | [KB-charting]; [KB-instr] |
| 32 | Footprint Content: Volume | 足迹内容：成交量（`FootprintContentModes`） | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 33 | Footprint Content: Trades | 内容：笔数 | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 34 | Footprint Content: Volume and Trades | 内容：量+笔数 | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 35 | Footprint Content: Volume and Delta | 内容：量+Delta | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 36 | Footprint Content: Delta | 内容：Delta | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 37 | Footprint Content: Centered Delta | 内容：居中 Delta | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 38 | Footprint Content: Bid × Ask | 内容：Bid×Ask | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 39 | Footprint Content: Centered Bid × Ask | 内容：居中 Bid×Ask | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 40 | Footprint Content: Bid/Ask | 内容：Bid/Ask | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 41 | Footprint Content: None | 内容：无 | 有 | Footprint 设置 › 显示 › 内容（render/footprint.ts） | — | [KB-fp] |
| 42 | Footprint Mode: Full Row | 可视化：整行 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 43 | Footprint Mode: Bid/Ask Profile | 可视化：买卖轮廓 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 44 | Footprint Mode: Volume Profile | 可视化：量轮廓 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 45 | Footprint Mode: Trades Profile | 可视化：笔数轮廓 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 46 | Footprint Mode: Delta Profile | 可视化：Delta 轮廓 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 47 | Footprint Mode: Bid/Ask Ladder | 可视化：买卖梯 | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 48 | Footprint Mode: Positive/Negative Delta Profile | 可视化：正负 Delta | 有 | Footprint 设置 › 显示 › 显示方式（render/footprint.ts） | — | [KB-fp] |
| 49 | Color Scheme: Delta | 配色：Delta | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 50 | Color Scheme: Solid | 配色：纯色 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 51 | Color Scheme: Volume Proportion | 配色：量比例 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 52 | Color Scheme: Trades Proportion | 配色：笔数比例 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 53 | Color Scheme: Bid/Ask Volume Proportion | 配色：买卖量比例 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 54 | Color Scheme: Heatmap by Volume | 配色：量热力 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp]; [KB-heatmap] |
| 55 | Color Scheme: Heatmap by Trades | 配色：笔数热力 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp]; [KB-heatmap] |
| 56 | Color Scheme: Heatmap by Delta | 配色：Delta 热力 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp]; [KB-heatmap] |
| 57 | Color Scheme: None | 配色：无 | 有 | Footprint 设置 › 显示 › 配色（render/footprint.ts） | — | [KB-fp] |
| 58 | Footprint colors (Background of Footprint, Main/Bid/Ask Color, Heatmap, Upper Cut-Off %, Contrast) | 足迹配色参数（8.0.13 填充支持 alpha） | 没有 | 足迹颜色跟主题（涨跌色、热力色板）；没有背景、Main/Bid/Ask 色、上截断、对比度设置 | [#898] | [KB-fp]; [CL-13] |
| 59 | Draw Borders | 格边框 | 有 | Footprint › 簇边框 | — | [KB-fp] |
| 60 | Additional Footprint | 第二足迹（同图第二套独立设置） | 有 | Footprint › 叠加第二足迹（显示方式、配色、内容各自设） | — | [KB-fp] |
| 61 | Outer Border and Direction Indicator | 外框与方向条（Border Type Body/Candle/None；Border Color by Direction；Direction Indicator Width） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#898] | [KB-fp] |
| 62 | Text Settings | 足迹文字（Show Text、Text Color、Auto Size、Font Size、Footprint Values Divider、Width to Show Text） | 部分 | 柱宽到 56px 自动写数；不能关文字、改字色字号、Values Divider、阈值 | [#834] | [KB-fp] |
| 63 | Maximum Level | 最大值高亮（Maximum Volume Type: Volume/Trades/Bid/Ask/Negative Delta/Positive Delta；边框/文字/粗体） | 部分 | Footprint › 高亮最大簇（POC）：只按成交量描框；缺 Trades/Bid/Ask/±Delta 类型与文字、粗体样式 | [#834] | [KB-fp] |
| 64 | Value Area (footprint) | 足迹价值区（VA 区着色） | 部分 | Footprint › 价值区（70%）：柱左边一道竖条；不给价值区格子着色，比例固定 70% | [#834] | [KB-fp] |
| 65 | Proportion Settings | 比例基准（Bars / Visible Area / Whole Chart / Custom Proportion Value；Upper Cut-Off） | 部分 | 深浅按每根柱自己的最大值归一；没有 Visible Area / Whole Chart / Custom 与 Upper Cut-Off | [#834] | [KB-fp] |
| 66 | Gradient proportionality | 渐变比例（8.0.14 新设置） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#834] | [CL-14] |
| 67 | Bid/Ask Imbalance Settings | 失衡高亮（Enabled、Imbalance Rate (%) 默认 150、Volume Filter、Minimum Difference、Ignore Zero Values、Bold Text） | 有 | Footprint › 失衡：开关、比例（默认 150%）、最小成交量、最小差值、忽略零值、加粗 | — | [KB-fp] |
| 68 | Filters (footprint) | 足迹过滤（Bid/Ask、Volume、Trades、Relative Volume %、Relative Trades %；Value、Background、Text Color） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#898] | [KB-fp] |
| 69 | Footprint cluster toolbar | 足迹快捷条（左侧快选 Volume / Delta Profile / Bid × Ask / Volume & Delta） | 没有 | 只有工具条「Footprint 设置」按钮打开设置页，没有快选条 | [#898] | [KB-dispmodes] |
| 70 | Footprint mode hotkeys | 足迹模式热键（Volume、Trades、Bid/Ask、Delta（8.0.15）） | 有 | 图表有焦点时 Alt+V Volume、Alt+T Trades、Alt+B Bid × Ask、Alt+D Delta Profile，先切到 Footprint 再设内容；图表类型 › Footprint ▸ 内容 里同样的项带键提示 | — | [CL-15] |
| 71 | Footprint templates | 足迹模板（保存/选择（8.0.15 修复）） | 部分 | 图表模板整套保存（含 Footprint 页）；没有单独的足迹模板 | [#898] | [CL-15] |
| 72 | Scale | 价格档合并（N 档合并为 1；同用于 DOM） | 有 | 来源 › 价位合并（2–100 个最小价位并一档，逐笔建柱时汇总）+ Footprint › 每行几个最小价位；市场深度也有价位合并 | — | [KB-scale] |
| 73 | Scale by Lower Level | 按下档合并 | 没有 | 价位合并按四舍五入落档（trade-bars.ts Math.round），没有按下档合并 | [#898] | [KB-scale] |
| 74 | Auto (scale) | 自动档距（按品种自动选） | 有 | Footprint / TPO › 自动行高：一行至少 16px，挑 1/2/5/10… 个最小价位 | — | [KB-scale] |
| 75 | Manual scaling / Reset Manual Scaling / Return to latest bar | 手动缩放与复位（拖价格/时间轴；双击价格轴恢复自动） | 有 | 拖价格轴转手动、双击回自动；右键「重置图表视图」Alt+R；右下角「回到最新」按钮、Alt+Shift+→ | — | [KB-crosshair]; [KB-quicklines] |
| 76 | Exponential base Y-axis scaling | 指数纵轴缩放（8.0.14） | 部分 | 价格轴 › 对数（Alt+L）；ATAS 这项的具体行为未核，拿不准 | [#871] | [CL-14] |
| 77 | Pointer | 指针（十字线菜单） | 有 | 工具条「鼠标」› 箭头（系统箭头，不画十字线） | — | [KB-crosshair] |
| 78 | Crosshair | 十字线 | 有 | 工具条「鼠标」› 十字线（默认） | — | [KB-crosshair] |
| 79 | Global Crosshair | 全局十字线（跨所有图表同步，不论品种/周期） | 部分 | 工具条「鼠标 ▸ 同步十字线」就是联动组的「组内同步：十字线」（第 80 行）的开关；只在同一联动组里同步，不是跨所有图表 | [#873] | [KB-crosshair] |
| 80 | Sync Crosshair | 同步十字线（仅在开了十字线的图间同步） | 有 | 联动组菜单「组内同步：十字线」：悬停一张图，同组别的图在同一时刻画十字线（周期不同落到包含那一刻的柱；同品种连价格横线一起，不同品种只画竖线）；光标设成圆点或箭头的图不发不收（`panels/chart/use-group-sync.ts`） | — | [KB-crosshair] |
| 81 | Global cursor synchronization | 同品种光标同步（同品种多图按时间对齐（8.0.13）） | 部分 | 「组内同步：十字线」按时间对齐，周期不同也行；只在同一联动组里同步，同品种但不同组（或没进组）的图不同步 | [#873] | [CL-13] |
| 82 | Snap Crosshair to Price | 十字线吸附价格（Visual settings → Crosshair） | 部分 | 绘图栏「磁吸」（设置 › 绘图「磁吸」）关 / 弱 / 强：十字线横线吸到指着那根柱最近的开高低收（弱：10px 内才吸；线、面积类只吸收盘价），价格标签与联动组里别的图的价格线都是吸附后的价；ATAS 的 Snap 具体吸什么（价位格还是开高低收）没核实到（2026-10-10 帮助页没打开），这里按 TradingView 的磁吸做，没有单独的 Snap 开关 | [#170] | [KB-visual] |
| 83 | Mouse wheel: Zoom | 滚轮缩放 X | 有 | 滚轮缩放时间轴（view/wheel.ts）；工具条「鼠标」里滚轮只放这一项 | — | [KB-crosshair] |
| 84 | Mouse wheel: Scroll | 滚轮平移 | 有 | 设置 › 画布 › 鼠标滚轮选「平移」：滚轮平移，按住 Ctrl 才缩放；触控板横滑照旧（`view/wheel.ts`，e2e/chart-navigation.spec.ts） | — | [KB-crosshair] |
| 85 | Mouse wheel: ZoomXY | 滚轮双轴缩放（7.0.9 新增；7.0.10 起按工作区记忆、快速切换） | 有 | 设置 › 画布 › 鼠标滚轮选「两轴同缩」：缩放时间轴的同时按同样的倍数缩放鼠标所在窗格的价格轴；设置按图表面板存（e2e/chart-navigation.spec.ts） | — | [KB-crosshair]; [CL-709]; [CL-7010] |
| 86 | Navigation (drag, Page Up/Down, scroll bar, arrows, Ctrl+wheel) | 平移导航 | 部分 | 拖动平移、←/→（Alt 一次 10 根）、Ctrl+↑/↓ 缩放、Page Up / Page Down 翻一屏、Ctrl+滚轮；没有滚动条 | [#161] | [KB-crosshair] |
| 87 | Timeline hover info | 时间轴悬停信息（星期/日期/年/市场时间（8.0.13）） | 部分 | 十字线时间写年-月-日 星期 时:分（time-ticks.ts）；时区按这张图的时区设置（跟随全局显示时区 / 交易所 / UTC / 本地），不另写交易所时间 | [#872] | [CL-13] |
| 88 | Visual settings: Main | 主外观（Background、OHLC Color、Indicator Labels、Separators、Candles Direction Mode） | 部分 | 样式 › 背景（纯色 / 渐变）、开高低收读数颜色；画布 › 窗格分隔线颜色与透明度（Indicator Separators 对应的窗格间分隔线）；缺指标标签的文字色与标签底色（Indicator Labels Color、Labels Background，价格轴上指标最新值标签现在只能开关名称与值）；着色方式见第 8 行 | [#161] | [KB-visual] |
| 89 | Visual settings: Current Price | 现价线（Color、Dash Style、Width、Extend Price Line） | 部分 | 来源 › 现价线 + 价格轴 › 最新价（关/标签/线/两者）；价格轴「最新价颜色」「最新价线型」（实线、虚线、点线）可改；线宽（固定 1px）、延伸不能改 | [#870] | [KB-visual] |
| 90 | Visual settings: Crosshair | 十字线外观（Crosshair、Background、Text、Snap） | 有 | 设置 › 画布能改十字线颜色、透明度、粗细、线型和十字线标签的背景色、文字色；吸附价格见第 82 行（绘图栏「磁吸」） | — | [KB-visual] |
| 91 | Visual settings: Grid | 网格（Grid Style、横/竖网格、Custom Step、New Session Lines；8.0.15 竖网格按 K 线数） | 有 | 样式 › 网格（纵横/仅横/仅竖/无）、网格线型（实线/虚线/点线）、横线步长（价格）、竖线间隔（K 线根数）；画布 › 网格颜色、网格透明度；新时段线是设置 › 时间轴的「时段分隔线」 | — | [KB-visual]; [CL-15] |
| 92 | Visual settings: Axis | 坐标轴（背景/文字色、Font Size、Time Format、Draw Borders） | 有 | 设置 › 画布：坐标轴背景、文字颜色、文字大小（8–14px）、线颜色、坐标轴边框开关；时间格式、时区在设置 › 时间轴 | — | [KB-visual] |
| 93 | Visual settings: Candles | 蜡烛外观（Up/Down 色、边框选项） | 有 | 样式 › 上涨/下跌 实体、边框、影线颜色 | — | [KB-visual] |
| 94 | Visual settings: Bars | 美国线外观（Bar Width、Doji/Up/Down 色、Show Open/Close） | 部分 | 样式：美国线线宽（1–4px）、十字星色（开收相等）、开盘短横与收盘短横各一个开关；缺独立的涨 / 跌色（美国线涨跌色仍跟蜡烛共用） | [#161] | [KB-visual] |
| 95 | Visual settings: Line Chart | 折线外观（Color） | 有 | 设置 › 样式「线类图颜色」（折线、带标记折线、阶梯线、面积图；留空用主题橙），另有「线类图线宽」 | — | [KB-visual] |
| 96 | Visual settings: Session Time | 自定义时段（Custom Session Time、Session Begin/End） | 没有 | 没做：图表读品种交易时段与自定义时段；接口已有：美股交易时段标准数据集 us.sessions（packages/market/src/wire/us.ts，Alpaca 的实现在 packages/service/src/exchanges/alpaca/sessions.ts），图表没读它；A 股时段只在交易规则里（packages/market/src/rules-cn.ts）；加密 7×24 没有时段 | [#193] | [KB-visual] |
| 97 | ETH/RTH and custom sessions | 盘中/全时段（7.0.9；8.0.14 自定义时段可改名删除） | 没有 | 没做：盘中 / 全时段切换与自定义时段改名删除（同第 96 行：图表没有读交易时段） | [#193] | [CL-709]; [CL-14] |
| 98 | Visual settings: Volume Visualization | 量值显示（Minimize Values、Digits After Comma、Volumes in USDT（7.0.9 加 USD）） | 部分 | 量自动缩写 K/M（model/format.ts）；不能关、不能设小数位、不能按 USDT 显示 | [#870] | [KB-visual]; [CL-709] |
| 99 | Visual settings: Drawing Objects | 绘图对象外观（Keep Selected Objects、Selection 色、Magnet Sensitivity） | 没有 | 有入口：绘图页（磁吸、保持绘图模式、锁定）；绘图还画不了 | [#692] | [KB-visual] |
| 100 | Visual settings: Other | 其他（Indicators Values on Mouse Over、Price Offset、Chart Vertical Offset、Smoothing、Mouse Wheel Behavior、Show Indicators List 等） | 部分 | 有：图例显示十字线那根的指标值、隐藏指标、上/下边距；缺 Price Offset、Smoothing、滚轮行为设置 | [#870] | [KB-visual] |
| 101 | Visual settings: Update Intervals | 刷新率（Use Optimization Mode、Custom Update Intervals、Chart Custom FPS） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#870] | [KB-visual] |
| 102 | High-performance mode | 高性能模式（小比例下合并柱与指标值（7.0.9）） | 没有 | 有入口：来源 › 轻量图表（lightCharts）没人读 | [#722] | [CL-709] |
| 103 | OHLC info toggle / status line colors | OHLC 信息条（可关闭；状态行数字可着色（7.0.9/8.0.13）） | 有 | 状态栏 › 开高低收（关了就隐藏开高低收）；涨跌按涨跌色 | — | [CL-709]; [CL-13] |
| 104 | Instrument selector + window group | 品种选择/联动组（换品种时同组窗口同步） | 有 | 工具条品种块 + Group 联动组，同组换品种 | — | [KB-chartwin]; [KB-link] |
| 105 | Instrument full name in header | 标题显示全名（8.0.13） | 没有 | 品种块与图例只写交易所 + 代码 | [#700] | [CL-13] |
| 106 | Header status badges | 标题状态徽标（Historical（回放）、CrossTrading、TradingLocked、延迟指示（颜色可配）） | 部分 | 回放时图表状态区写「回放 · 暂停 / ×速度」（顶栏不再挂徽标）；图右上角状态牌（加载、补历史、断线）；没有 CrossTrading/TradingLocked（没接）与延迟指示 | [#877] | [CL-15]; [KB-cross]; [CL-14] |
| 107 | Rithmic data provider indicator | 数据源标识（Rithmic 连接时显示，不可隐藏） | 没有 | 建议不做：Rithmic 专属标识 | [#171] | [KB-quicklines] |
| 108 | Candle countdown timer | K 线倒计时（价格标记旁（8.0.15）） | 有 | 来源 › K 线倒计时 / 价格轴 › 倒计时：现价标签下一行；非时间柱写还差几笔/量/跳 | — | [CL-15] |
| 109 | Go to Date | 跳转日期（8.0.15 重设计；日历双月+快捷区间） | 部分 | 工具条「转到日期」、⋮ 菜单「转到日期」、图下方「转到」、Alt+G：日期 + 时刻（按这张图的时区，对话框里写明）、自定义区间，往前补历史；图下方一排区间快捷键（1D … All，同时改周期）；日期与时刻是统一的分段输入（年-月-日、24 小时制，不随浏览器语言变），日期旁有单月日历；没有双月日历 | [#874] | [KB-chartwin]; [CL-15] |
| 110 | Full Screen | 全屏（全屏含截图按钮（7.0.10）） | 部分 | 面板菜单「最大化」或双击格子头（PaneFrame.tsx）；没有浏览器全屏 | [#873] | [KB-chartwin]; [CL-7010] |
| 111 | Templates (Save / Edit / Set as Default / Export / Select Template) | 图表模板（工具条收藏模板；8.0.14 双击应用；X 可存自定义目录） | 有 | 工具条「模板」：应用、保存、另存为、设为默认、恢复出厂、管理（改名、删除、导入、导出） | — | [KB-templates]; [CL-14]; [CL-15] |
| 112 | Recommended Templates Gallery | 推荐模板库（Learn 页；分 Chart / Smart DOM / Smart Tape / Positions） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#873] | [KB-gallery] |
| 113 | Linked Windows (Create Linked Window) | 关联窗口（链出 Smart Tape、Bid/Ask Tape；Real-Time / Historical Mode） | 没有 | 只能手动开磁带放进同一联动组；没有一键链出与历史模式 | [#873] | [KB-chartwin]; [KB-histmode] |
| 114 | Link Price Axis | 价格轴联动（同价同高；Display Price Panel；8.0.14 同品种多图） | 部分 | 工具条「链接价格轴」、设置 `linkPriceAxis`：同联动组、两边都开了、同品种的图，拖价格轴或缩放，价格范围一起变（同价同高要两张图一样高）；ATAS 是在一个窗口里手动选邻居去链，我们按联动组；没有 Display Price Panel（只留一张图的价格轴），热力图、SmartDOM 不参与 | [#881] | [KB-lpa]; [CL-14] |
| 115 | Screenshot (chart toolbar) | 图表截图（见第 11 节截图服务） | 部分 | 工具条「截图」/ Ctrl+Shift+S 存 PNG（LiveChart saveScreenshot）；没有链接、分享服务 | [#699] | [KB-chartwin]; [KB-shots] |
| 116 | Volume selector | 下单数量选择（预设/自定义/热键） | 部分 | 工具条数量框（orderQty）是回放交易时图上下单的数量，没填用品种的默认数量；没有预设和热键 | [#842] | [KB-chartwin] |
| 117 | Quick lines from scales | 坐标轴速画线（价格轴右键 = 水平线/射线；时间轴右键 = 竖线（8.0.14）） | 没有 | 坐标轴右键没有画线菜单；绘图还画不了 | [#896] | [KB-quicklines]; [CL-14] |
| 118 | Instrument drag & drop between windows | 拖拽换品种（Chart→Chart/DOM/Tape、Watchlist→Chart） | 没有 | 用联动组换品种，不能拖 | [#913] | [KB-quicklines] |
| 119 | Max Candles per Chart | 单图最大 K 数（Common Settings） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#870] | [KB-common] |
| 120 | Orders at same price separate/grouped | 同价订单分组（7.0.9） | 没有 | 没做：同价订单分组或分开的选项；图上委托线一张单一条（src/panels/chart/trade-overlay.ts 的 planTradeLines） | [#841] | [CL-709] |
| 121 | Indicators list on chart | 图上指标列表（折叠/展开；打开设置、隐藏、移除、最小化面板） | 部分 | 主图例、副图图例每个指标一行，悬停出设置/显示隐藏/移除；副图可折叠成细条、最大化（窗格按钮）；缺折叠列表 | [#874] | [KB-indnav] |
| 122 | Chart context menu (Buy Limit / Set alert / Chart Trader / Go to date / Change Instrument / Mode / Mouse / Templates / Indicators / Drawing objects / Clone / Trading session / Refresh / Reload / Reset / Export / Settings) | 图表右键菜单（2026-10-10 在 ATAS X 里读，记在 #221） | 部分 | 图上右键照 TradingView 的结构排（#224），ATAS 的几项补进来：Templates → 「模板 ▸」，Reset → 「重置图表视图」Alt+R，Export → 「导出图表数据」（CSV），Settings → 「设置…」，Set alert → 「在 <价> 添加告警…」；Go to date（工具条与 ⋮ 的「转到日期」Alt+G）、Mode（工具条图表类型，Shift 键同 ATAS）、Mouse（工具条鼠标）、Clone（格子标题右键「克隆面板」）、Add replay template（回放栏「回放模板」）移出了右键，菜单最多两层（#1832）；下单项（Buy Limit / Sell Stop）平铺在告警后面，回放交易时可用，别的时候置灰写「没有账户」；没有 Chart Trader / Lock trading、Change Instrument（工具条与打字搜品种）、Indicators 与 Drawing objects 子菜单（指标在工具条与 / 键，绘图在左侧绘图栏）、Trading session、Refresh、Reload all historical data | [#836] | [KB-chartwin] |

## 3. Indicators（指标，逐个列出）


### 3.1 Order flow & volume（订单流与成交量）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Absorption | 吸收检测（7.0.9 新增；正文设置未加载） | 部分 | 指标 absorption（`studies/absorption.ts`）：按柱判——量大、单边、价格没推出去，在被吸收那边的极值上打点；判据是自拟的（KB 设置没加载出来，没有照 ATAS）；没有按价位找具体哪一档被吸收，没有告警；Delta 指标的「吸收点」是另一回事 | [#606] | [KB](https://help.atas.net/en/support/solutions/articles/72000641183-absorption) · [7.0.9](https://feedback.atas.net/changelog/stable-709) |
| 2 | Adaptive Big Trades | 自适应大单（8.0.14 支持告警） | 没有 | 有入口：指标库「自适应大单」（adaptive-big-trades，没有算法） | [#605] | [KB](https://help.atas.net/en/support/solutions/articles/72000606745-adaptive-big-trades) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 3 | Ask/Bid Volume Difference Bars | 买卖量差柱 | 有 | 指标 ask-bid-volume-difference | — | [`Technical/AskBidBars.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AskBidBars.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602527) |
| 4 | Balance of Power | 多空力量平衡 | 部分 | 指标 balance-of-power：(收−开)/(高−低) 柱；缺 Period 平滑 | [#859] | [`Technical/BOP.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BOP.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602623) |
| 5 | Bar's Volume Filter | K 线量过滤 | 部分 | 指标 bars-volume-filter：成交量/笔数/Delta/买/卖的上下限涂 K 线、时间段（UTC）；缺金额（money）阈值、时间段不跟品种时区 | [#615] | [`Technical/BarVolumeFilter.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarVolumeFilter.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602326) |
| 6 | Bars Pattern | K 线形态 | 部分 | 指标 bars-pattern：成交量上下限、比前 N 根量之和 / 均线大、主动买 / 主动卖 / Delta 上下限、笔数上下限、方向、最大量价位在上影线 / 下影线 / 实体、整根 / 实体 / 较长影线高度上下限，满足的柱在主图涂色；缺按金额给的量与 Delta 阈值、告警 | [#616] | [`Technical/BarsPattern.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarsPattern.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602328) |
| 7 | Bid Ask | 买卖量柱 | 有 | 指标 bid-ask | — | [`Technical/BidAsk.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BidAsk.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602329) |
| 8 | Big Trades | 大单气泡（Cumulative/Separate；Auto Filter Strong/Medium/Weak；Min/Max Volume；Execution Price；Price Location 7；时间过滤；Zones（8.0.14 水平线模式）；告警；历史天数按资费） | 部分 | 指标库「大单」（big-trades）：分开 / 合并两种算法、最小量（0 自动取平均量 5 倍）与最大量、气泡直径随量变、买卖分色、气泡里写量；画在价位上，画法与 Order Flow 图型的大圆共用。数据只有每根柱每价位的成交（没有单笔），所以「一笔」是一根柱里一个价位上的一边；缺 Auto Filter（Strong/Medium/Weak）、成交价与 Price Location 选项、时间过滤、Zones 水平线、告警、历史天数 | [#604] | [KB](https://help.atas.net/en/support/solutions/articles/72000602332-big-trades) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 9 | Breakout and Retest Signals | 突破回踩信号（整理区/冲击区+区内累积 delta、镜像位、回踩记录（8.0.13）） | 没有 | 有入口：指标库「突破回踩信号」（breakout-retest，没有算法） | [#861] | [KB](https://help.atas.net/en/support/solutions/articles/72000659579-breakout-and-retest-signals) · [8.0.13](https://feedback.atas.net/changelog/beta-8013) |
| 10 | Cluster Search | 足迹格扫描（Calc Mode Bid/Ask/Delta/Volume/Ticks/POC；Auto Filter；Price Location 8；Days Look Back；告警） | 没有 | 指标库里没有 | [#861] | [`Technical/ClusterSearch.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ClusterSearch.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602240) |
| 11 | Cluster Statistic | 足迹统计行（16 行（Ask…Duration）；14 项告警；Session reset） | 部分 | 指标 cluster-statistics：16 行、会话清零、深浅按可见、居中、隐藏行名、拖行排序；缺 14 项告警与配色字体设置 | [#859] | [`Technical/ClusterStatistic.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ClusterStatistic.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602624) |
| 12 | Cumulative Daily Volume | 日内累积量 | 有 | 指标 cumulative-daily-volume：副图当天从 0 累加的成交量，UTC 零点清零，值为 0 的柱不画，默认蓝色柱状；另可改画成线、换颜色。ATAS 的「日」跟随平台会话定义，这里固定按 UTC 日（同 VWAP） | — | [`Technical/CumulativeDailyVolume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CumulativeDailyVolume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618670) |
| 13 | CVD - Cumulative Volume Delta | 累积成交量差（Candles/Bars/Line；Session None/Default/Custom） | 部分 | 指标 cvd：蜡烛/柱状/线，会话 默认/自定/不清零；缺告警 | [#831] | [`Technical/CumulativeDelta.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CumulativeDelta.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602360) |
| 14 | CVD pro / Market Power | 分层 CVD | 没有 | 有入口：指标库「CVD pro 市场力量」（cvd-pro，没有算法） | [#860] | [`Technical/MarketPower.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MarketPower.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602424) |
| 15 | CVD pro(multi) / Multi Market Powers | 多阈值 CVD | 没有 | 有入口：指标库「CVD pro 多品种」（cvd-pro-multi，没有算法） | [#860] | [`Technical/MultiMarketPower.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MultiMarketPower.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602434) |
| 16 | Delta | Delta 柱（Candles/HighLow/Histogram/Bars；Bar Direction、Delta Type 过滤；反转告警） | 部分 | 指标 delta：蜡烛/高低柱/柱状/美国线、绝对值、方向与正负过滤、最小值、背离、吸收；缺反转告警 | [#831] | [`Technical/Delta.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Delta.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602362) |
| 17 | Delta Strength | Delta 强度 | 有 | 指标 delta-strength：按收盘 Delta 占柱内 Delta 极值的比例（默认 90%–98%）在主图画点，正 Delta 在最低价下方画涨色点、负 Delta 在最高价上方画跌色点，正负两边可分别按 K 线涨跌过滤；点比 ATAS 多往外挪 6px；没有逐笔（没有柱内 Delta 高低）的柱不画 | [#611] | [`Technical/DeltaStrength.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeltaStrength.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602363) |
| 18 | Delta Turnaround | Delta 反转 | 部分 | 指标 delta-turnaround：两根阳线后创新高的负 Delta 阴线画向下箭头、反过来画向上箭头，两边可分别关；缺告警 | [#831] | [`Technical/DeltaTurnaround.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeltaTurnaround.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602364) |
| 19 | Dynamic Levels | 动态 POC/VA（Bid/Ask/Delta/Volume/Ticks/Time/TPO；Hourly…All；告警） | 没有 | 有入口：指标库「动态价位」（dynamic-levels，没有算法） | [#608] | [`Technical/DynamicLevels.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DynamicLevels.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602380) |
| 20 | Dynamic Levels Channel | 动态水平通道 | 没有 | 有入口：指标库「动态价位通道」（dynamic-levels-channel，没有算法） | [#609] | [`Technical/DynamicLevelsChannel.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DynamicLevelsChannel.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602381) |
| 21 | Exhaustion | 衰竭检测（Bid/Ask/Bid and Ask/Volume（7.0.9 新增）） | 部分 | 指标 exhaustion：Bid与Ask/Bid/Ask/成交量、连着几档、涂格子；缺支撑阻力位、Depth Levels、告警 | [#831] | [`Technical/Exhaustion.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Exhaustion.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000641184) |
| 22 | Imbalance Ratio | 失衡比率（8.0.15 重做文字与设置） | 有 | 指标 imbalance-ratio：倍数、量、差值、忽略零值、上下数框 | — | [`Technical/ImbalanceRatio.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ImbalanceRatio.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602404) |
| 23 | Initial Balance | 初始平衡区（Minutes/Bars） | 部分 | 指标 initial-balance：按分钟或根数、UTC 日或自定整点开始的会话，IBH / IBL / IBM 三条线、1–3 倍延伸线、开盘区间底色、只算最近几个会话；缺线上文字、会话中点 Mid 线、自定会话结束时刻；TPO 图型左边另有初始平衡竖线 | [#859] | [`Technical/InitialBalance.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/InitialBalance.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602294) |
| 24 | Maximum Levels | 最大量水平（Bid/Ask/±Delta/Volume/Ticks/Time） | 部分 | 指标 maximum-levels：今天…上月/全部 × 成交量/Bid/Ask/±Delta/笔数；缺 Time 类型、告警 | [#859] | [`Technical/MaxLevels.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MaxLevels.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602426) |
| 25 | OHLC Plus | OHLC 增强水平（O/H/L/C/Equilibrium/POC/VWAP/VAH/VAL；日/周/月/合约（8.0.14）） | 没有 | 指标库只有热力层的「OHLC+ 热力」条目（未实装），图表版没有 | [#620] | [`Technical/OHLCPlus.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OHLCPlus.cs) |
| 26 | OI Analyzer | 持仓量分析（Cumulative/Separated；Buys/Sells） | 没有 | 有入口：指标库「持仓量分析」（oi-analyzer，没有算法，src/panels/chart/indicators.ts）；没做：算法；Buys / Sells 拆分要逐笔持仓量变化，现在接口里的持仓量是按取样点的序列（crypto.openInterest，见第 28 行），没有逐笔变化的 schema | [#903] | [`Technical/OIAnalyzer.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OIAnalyzer.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602437) |
| 27 | On Balance Open Interest | 能量潮持仓 | 没有 | 有入口：指标库「能量持仓量」（on-balance-oi，没有算法）；没做：算法；输入（柱上的持仓量，见第 28 行）已有 | [#903] | [`Technical/BalanceOI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BalanceOI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602438) |
| 28 | Open Interest | 持仓量（By Bar/Session/Cumulative） | 部分 | 副图一根线读柱上的持仓量（packages/chart/src/studies/derivatives.ts，数据经 src/panels/chart/derivatives-feed.ts 对到柱上；永续才有，币安约 1 个月、OKX 最近 1440 条，再加本机累积 packages/service/src/exchanges/derivatives-store.ts）；缺：By Bar / Session / Cumulative 三种模式 | [#903] | [`Technical/OpenInterest.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OpenInterest.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602439) |
| 29 | Order Flow Indicator | 逐笔成交气泡（Cumulative/Separated；Circles/Rectangles；告警） | 部分 | 指标库「订单流」没有算法；同样画法做成了图表类型 Order Flow（一笔一根），不能叠在 K 线上 | [#861] | [`Technical/OrderFlow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OrderFlow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602441) |
| 30 | Order Flow Rhythm | 订单流节奏（KB 正文为空（Loading），参数未核） | 没有 | 建议不做：闭源、KB 无正文 | [#171] | [KB](https://help.atas.net/en/support/solutions/articles/72000610718-order-flow-rhythm) |
| 31 | RTIndicator | RT 指标（Alerts 文章列为告警源；KB 正文为空） | 没有 | 建议不做：闭源、KB 无正文 | [#171] | [KB](https://help.atas.net/en/support/solutions/articles/72000602460-rtindicator) |
| 32 | Speed of Tape | 成交速度（Volume/Ticks/Buys/Sells/Delta） | 部分 | 指标 speed-of-tape：笔数/量/买/卖/Delta、时间窗、自动过滤、涂 K 线、信号线；缺告警 | [#859] | [`Technical/SpeedOfTape.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SpeedOfTape.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602472) |
| 33 | Spread Volumes Indicator | 点差内成交量 | 没有 | 有入口：指标库「价差成交量」（spread-volumes，没有算法） | [#613] | [`Technical/SpreadVolume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SpreadVolume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602630) |
| 34 | Tape Patterns | 成交带模式（Any/Bid/Ask/Between/Bid or Ask/Bid and Ask；告警） | 没有 | 有入口：指标库「逐笔形态」（tape-patterns，没有算法） | [#619] | [`Technical/TapePattern.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TapePattern.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602248) |
| 35 | Trades Track | 成交轨迹（KB 正文为空，参数未核） | 没有 | 建议不做：闭源、KB 无正文 | [#171] | [KB](https://help.atas.net/en/support/solutions/articles/72000614819-trades-track) |
| 36 | Unfinished Auction | 未完成拍卖 | 部分 | 指标 unfinished-auction：Bid/Ask 过滤、线宽、最近几个会话；缺告警 | [#831] | [`Technical/UnfinishedAuction.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/UnfinishedAuction.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602495) |
| 37 | Volume | 成交量柱（输入 Volume/Ticks/Ask/Bid；位置 Up/Middle/Down） | 部分 | 指标 volume：涨跌着色量柱 + 均线；缺 Ticks/Ask/Bid 输入、Delta 着色、过滤、阈值线、告警、金额显示 | [#859] | [`Technical/Volume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Volume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602498) |
| 38 | Volume Bar Range Ratio | 量/幅比 | 没有 | 有入口：指标库「量程比」（volume-bar-range-ratio，没有算法） | [#614] | [`Technical/VBRR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VBRR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602499) |
| 39 | Volume On The Chart | 图上成交量（8.0.14 绘于其他对象之上） | 部分 | 指标库条目没有算法；样式 › 成交量 + 成交量高度 在主图底部画量柱 | [#859] | [`Technical/VolumeOnChart.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumeOnChart.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619334) |
| 40 | Volume Per Trade | 每笔均量 | 有 | 指标 volume-per-trade | — | [`Technical/VolumePerTrade.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumePerTrade.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619357) |
| 41 | Volume profile & TPO | 成交量轮廓/TPO（Profile/TPO/TPO and Volume Profile/Profile over TPO；周期 M1…Monthly/Custom；8 种数据类型；POC 7 类；VA 线/区；TPO Letters/Blocks、Sub Period split/merge、Single Prints、IB；8.0.14 三角/方块 TPO） | 部分 | 指标 volume-profile-tpo（Profile、M1–月、买卖/总量/Delta/笔数、价值区、POC 与延伸线）+ 图表类型 TPO（字母/色块、拆开、IB）；缺组合模式、Custom 周期、其余数据与 POC 类型、Single Prints | [#830] | [KB](https://help.atas.net/en/support/solutions/articles/72000602305-volume-profile-tpo) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 42 | VSA Better Volume | VSA 优质量 | 没有 | 有入口：指标库「VSA 优选成交量」（vsa-better-volume，没有算法） | [#617] | [`Technical/VsaBetterVolume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VsaBetterVolume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602502) |
| 43 | VSA – WSD Histogram | VSA-WSD 柱 | 有 | 指标 vsa-wsd：副图三组柱（高低差、上影、下影，单位最小价位）、高低差的 EMA 线（周期默认 100）、变窄的柱上按收盘对上一根开盘画买 / 卖 / 中性点；均线画实线（ATAS 是虚线） | [#618] | [`Technical/VsaWsd.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VsaWsd.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602501) |
| 44 | VWAP/TWAP | VWAP/TWAP（VWAP/TWAP；周期 M15…Monthly/All/Custom（7.0.9 加 4H）；Total/Bid/Ask） | 部分 | 指标 vwap-twap：按 UTC 日 / 周 / 月重置（来源可选），两条可开关的标准差带；缺 TWAP、M15…4H 与 All/Custom 周期、Bid/Ask 量、自定起点 | — | [`Technical/VWAP.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VWAP.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602503) |

### 3.2 Book / DOM（盘口类）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Depth Of Market | 图上盘口（Levels/Cumulative/Both；Net/Stacked/Pulled 变化（8.0.14 识别撤挂）） | 没有 | 有入口：指标库「盘口深度」（depth-of-market，没有算法）；市场深度面板、热力图「盘口条」有 | [#862] | [`Technical/DOM.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DOM.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602367) |
| 2 | DOM levels | 盘口水平热力（图下盘口热力；Ctrl 悬停放大显示收盘时盘口值） | 没有 | 有入口：指标库「盘口价位」（dom-levels，没有算法）；覆盖层「订单簿热力」（heatmapLayer）也没人读 | [#862] | [KB](https://help.atas.net/en/support/solutions/articles/72000602241-dom-levels) |
| 3 | DOM Power | 盘口力量 | 没有 | 有入口：指标库「盘口力量」（dom-power，没有算法） | [#895] | [`Technical/DomPower.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DomPower.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602374) |
| 4 | DOM Strength | 盘口强度 | 没有 | 有入口：指标库「盘口强度」（dom-strength，没有算法） | [#895] | [`Technical/DomStrength.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DomStrength.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602375) |
| 5 | DOM Trader | 盘口交易热力（Liquidity Map / Order Flow Ellipses / Order Flow Blocks / Only DOM；左键买右键卖、V=Stop；FIFO/LIFO；从 Indicators 窗口添加） | 没有 | 有入口：图表工具条「盘口交易」没人读；下单部分没接 | [#899] | [KB](https://help.atas.net/en/support/solutions/articles/72000602463-dom-trader) |
| 6 | MBO DOM | 逐单盘口（逐单（Order ID）盘口量与排队顺序（7.0.9 MBO 指标）） | 没有 | 没做：MBO DOM 视图（逐单盘口）；接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单 | [#172] | [`Technical/DomV3/MainIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DomV3/MainIndicator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000633231) |
| 7 | Order Book Alerts | 盘口告警（盘口量阈值告警） | 没有 | 没有（L2 数据有） | [#895] | [`Technical/OrderBookAlerts.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OrderBookAlerts.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619055) |
| 8 | Scalping DOM | 剥头皮盘口（与 DOM Trader 同列于 Indicators 窗口；独立文档未见） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#895] | [KB](https://help.atas.net/en/support/solutions/articles/72000602463-dom-trader) |

### 3.3 Classic & technical（经典技术指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | 1 Divided by Price | 价格倒数 | 没有 | 指标库里没有 | [#907] | [`Technical/DividedByPrice.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DividedByPrice.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602309) |
| 2 | AC DC Histogram | AC/DC 柱状图 | 没有 | 指标库里没有 | [#909] | [`Technical/ACDC.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ACDC.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602293) |
| 3 | Accumulation / Distribution - Williams | 威廉累积派发 | 没有 | 指标库里没有 | [#850] | [`Technical/WAD.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WAD.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602568) |
| 4 | Accumulation / Distribution Flow | 累积派发流 | 没有 | 指标库里没有 | [#850] | [`Technical/ADF.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ADF.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602569) |
| 5 | Active Volume | 主动成交量（仅俄文 KB） | 没有 | 指标库里没有 | [#851] | [`Technical/ActiveVolume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ActiveVolume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000608343) |
| 6 | AD | 累积/派发 A/D | 有 | 指标 adl（ADL 累积派发线） | — | [`Technical/AD.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AD.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000606733) |
| 7 | AD indicator | AD 指标（另篇）（与 A/D（72000606733）不同文章，内容未核） | 没有 | ATAS 内容未核；我们的 adl 对的是上一行 AD | [#910] | [KB](https://help.atas.net/en/support/solutions/articles/72000659578) |
| 8 | Adaptive Binary Wave | 自适应二元波 | 没有 | 指标库里没有 | [#910] | [`Technical/AdaptiveBinaryWaveMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AdaptiveBinaryWaveMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602535) |
| 9 | Adaptive Moving Average | 自适应均线 | 有 | 指标 ama：Kaufman 效率比自适应均线，周期 / 快常数 / 慢常数，默认 15 / 3 / 20，取法照 ATAS（种子是前一根价格） | — | [`Technical/AMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602310) |
| 10 | Adaptive RSI Moving Average | 自适应 RSI 均线 | 有 | 指标 adaptive-rsi-ma：价格 EMA 平滑后算 RSI 再 EMA 平滑，系数 = 2·缩放·（RSI/100 离 0.5 的距离），参数 RSI 周期 / RSI 平滑 / 价格平滑 / 缩放（默认 14 / 10 / 10 / 0.5），照 ATAS；ATAS 内部 RSI 的默认周期与平滑法读不到出处，周期取 14、用 Wilder，待核对 | — | [`Technical/AdaptiveRsiAverage.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AdaptiveRsiAverage.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602311) |
| 11 | ADX | 平均趋向指数 | 有 | 指标 adx：DI 长度、ADX 平滑，并画 +DI/−DI | — | [`Technical/ADX.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ADX.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602313) |
| 12 | ADXR | ADX 评估 | 没有 | 指标库里没有 | [#848] | [`Technical/ADXR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ADXR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602314) |
| 13 | Alligator | 鳄鱼线 | 没有 | 指标库里没有 | [#827] | [`Technical/Alligator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Alligator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602579) |
| 14 | Arms Ease of Movement | 简易波动 EMV | 没有 | 指标库里没有 | [#827] | [`Technical/EMV.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/EMV.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602315) |
| 15 | Aroon Indicator | 阿隆指标 | 没有 | 指标库里没有 | [#827] | [`Technical/AroonIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AroonIndicator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602316) |
| 16 | Aroon Oscillator | 阿隆振荡器 | 没有 | 指标库里没有 | [#827] | [`Technical/AroonOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AroonOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602317) |
| 17 | ATR | 真实波幅均值 | 没有 | 指标库里没有 | [#827] | [`Technical/ATR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ATR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602536) |
| 18 | ATR Normalized | 归一化 ATR | 没有 | 指标库里没有 | [#849] | [`Technical/ATRN.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ATRN.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602633) |
| 19 | Average Candle Range | 平均 K 线幅度 | 没有 | 指标库里没有 | [#849] | [`Technical/ACR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ACR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602323) |
| 20 | Average Daily Range | 平均日波幅 | 没有 | 指标库里没有 | [#827] | [`Technical/ADR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ADR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602312) |
| 21 | Average Delta | 平均 Delta | 没有 | 指标库里没有 | [#851] | [`Technical/AverageDelta.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AverageDelta.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618456) |
| 22 | Average Price for Bar | K 线均价 | 没有 | 指标库里没有 | [#907] | [`Technical/AveragePriceBar.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AveragePriceBar.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602324) |
| 23 | Awesome Oscillator | 动量震荡 AO | 没有 | 指标库里没有 | [#827] | [`Technical/AO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602325) |
| 24 | Background Picture | 背景图片 | 没有 | 指标库里没有 | [#908] | [`Technical/Logo.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Logo.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602528) |
| 25 | Bands/Envelope | 通道/包络 | 没有 | 指标库里没有 | [#827] | [`Technical/BandsEnvelope.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BandsEnvelope.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602522) |
| 26 | Bar Difference | K 线差值 | 没有 | 指标库里没有 | [#907] | [`Technical/BarDifference.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarDifference.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602523) |
| 27 | Bar Numbering | K 线编号 | 没有 | 指标库里没有 | [#908] | [`Technical/BarNumbering.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarNumbering.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618457) |
| 28 | Bar Range | K 线幅度 | 没有 | 指标库里没有 | [#849] | [`Technical/BarRange.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarRange.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618458) |
| 29 | Bar Timer | K 线倒计时（8.0.15 可置于价格标记旁） | 有 | 内建：来源 › K 线倒计时，写在现价标签下一行（不是指标） | — | [`Technical/BarTimer.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BarTimer.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602327) |
| 30 | Bid Ask Volume Ratio | 买卖量比 | 没有 | 指标库里没有 | [#851] | [`Technical/BidAskVR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BidAskVR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602330) |
| 31 | Bill Williams AC | 比尔威廉斯 AC | 没有 | 指标库里没有 | [#909] | [`Technical/ACBW.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ACBW.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602333) |
| 32 | Bill Williams Moving Average | 比尔威廉斯均线 | 有 | 指标 bill-williams-ma：单线 SMMA，r = (1−1/n)·上一根 + 价格/n，第一根取价格（ATAS 第一根为 0、慢慢爬升），默认周期 10（鳄鱼线是另一行，归 #827） | — | [`Technical/BWMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BWMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602334) |
| 33 | Bionic Candle | 仿生 K 线（KB 列表可见，内容未核） | 没有 | 指标库里没有 | [#852] | [KB](https://help.atas.net/en/support/solutions/articles/72000606744) |
| 34 | Block Moving Average | 分块均线 | 有 | 指标 block-ma：ATR 定箱高（默认周期 10，倍数 1 与 2），价格破箱才移动，画两条箱中线（阶梯线）并把两个箱的范围淡淡填出来（ATAS 不画箱顶箱底）；ATR 的平滑法（我们用 Wilder）待核对 | — | [`Technical/BlockMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BlockMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602335) |
| 35 | Bollinger Bands | 布林带 | 部分 | 指标 bollinger：长度、倍数、来源、带填充、位移、中轨均线类型；缺告警 | [#674] | [`Technical/BollingerBands.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerBands.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602339) |
| 36 | Bollinger Bands: Bandwidth | 布林带宽 | 没有 | 指标库里没有 | [#827] | [`Technical/BollingerBandsBandwidth.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerBandsBandwidth.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602340) |
| 37 | Bollinger Bands: Percentage | 布林 %B | 没有 | 指标库里没有 | [#827] | [`Technical/BollingerBandsPercent.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerBandsPercent.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602336) |
| 38 | Bollinger Squeeze | 布林挤压 | 没有 | 指标库里没有 | [#853] | [`Technical/BollingerSqueeze.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerSqueeze.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602337) |
| 39 | Bollinger Squeeze 2 | 布林挤压 2 | 没有 | 指标库里没有 | [#853] | [`Technical/BollingerSqueezeV2.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerSqueezeV2.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602634) |
| 40 | Bollinger Squeeze 3 | 布林挤压 3 | 没有 | 指标库里没有 | [#853] | [`Technical/BollingerSqueezeV3.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/BollingerSqueezeV3.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602338) |
| 41 | Camarilla Pivots | 卡玛里拉枢轴 | 没有 | 指标库里没有 | [#892] | [`Technical/CamarillaPivots.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CamarillaPivots.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602341) |
| 42 | Candle Statistics | K 线统计 | 没有 | 指标库里没有；指标库有 OpenMarket 的「K 线统计」（bar-statistics，没有算法），是否同一个未核 | [#852] | [`Technical/CandleStatistics.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CandleStatistics.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618476) |
| 43 | CCI | 顺势指标 CCI | 有 | 指标 cci：长度、超买线、零轴、超卖线 | — | [`Technical/CCI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CCI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602539) |
| 44 | Chaikin Money Flow | 蔡金资金流 | 没有 | 指标库里没有 | [#827] | [`Technical/CMF.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CMF.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602540) |
| 45 | Chaikin Money Oscillator | 蔡金资金振荡 | 没有 | 指标库里没有 | [#850] | [`Technical/CMO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CMO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602299) |
| 46 | Chaikin Oscillator | 蔡金振荡器 | 没有 | 指标库里没有 | [#827] | [`Technical/ChaikinOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ChaikinOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602273) |
| 47 | Chande Forecast Oscillator | 钱德预测振荡 | 没有 | 指标库里没有 | [#910] | [`Technical/CFO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CFO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602274) |
| 48 | Chande Momentum Oscillator | 钱德动量振荡 | 没有 | 指标库里没有 | [#827] | [`Technical/ChandeMomentum.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ChandeMomentum.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602279) |
| 49 | Clear Method Swing Line | Clear 摆动线 | 没有 | 指标库里没有 | [#909] | [`Technical/CMS.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CMS.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602257) |
| 50 | Color Bar HH/LL | 高低点着色 K | 没有 | 指标库里没有 | [#852] | [`Technical/ColorBarHighLow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ColorBarHighLow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618502) |
| 51 | Color Bar Open/Close | 开收着色 K | 没有 | 指标库里没有 | [#852] | [`Technical/ColorBarOpenClose.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ColorBarOpenClose.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618541) |
| 52 | Connie Brown Composite Index | 布朗综合指数 | 没有 | 指标库里没有 | [#910] | [`Technical/CBI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CBI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602601) |
| 53 | Coppock Curve | 估波曲线 | 没有 | 指标库里没有 | [#827] | [`Technical/CoppockCurve.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CoppockCurve.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602602) |
| 54 | COT High/Low | COT 高低 | 没有 | 没做：COT 指标（持仓报告类）；接口：没有 COT 数据集的标准定义（packages/market/src/wire 下没有 cot.*，要先定持仓报告的字段与单位），用户接不进来 | [#173] | [`Technical/CotHigh.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CotHigh.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602603) |
| 55 | COT Index | COT 指数（持仓报告类） | 没有 | 没做：COT 指标（持仓报告类）；接口：没有 COT 数据集的标准定义（packages/market/src/wire 下没有 cot.*，要先定持仓报告的字段与单位），用户接不进来 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000602604) |
| 56 | COT Net positions | COT 净持仓（持仓报告类） | 没有 | 没做：COT 指标（持仓报告类）；接口：没有 COT 数据集的标准定义（packages/market/src/wire 下没有 cot.*，要先定持仓报告的字段与单位），用户接不进来 | [#172] | [KB](https://help.atas.net/en/support/solutions/articles/72000602605) |
| 57 | COT Open Interest | COT 持仓量（持仓报告类） | 没有 | 没做：COT 指标（持仓报告类）；接口：没有 COT 数据集的标准定义（packages/market/src/wire 下没有 cot.*，要先定持仓报告的字段与单位），用户接不进来 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000602275) |
| 58 | COT Williams Index | COT 威廉指数（持仓报告类） | 没有 | 没做：COT 指标（持仓报告类）；接口：没有 COT 数据集的标准定义（packages/market/src/wire 下没有 cot.*，要先定持仓报告的字段与单位），用户接不进来 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000602606) |
| 59 | Cumulative Adjusted Value | 累积调整值 | 没有 | 指标库里没有 | [#851] | [`Technical/CAV.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CAV.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602359) |
| 60 | Current price | 当前价标签 | 有 | 内建：现价线与价格轴现价标签（不是指标） | — | [`Technical/CurrentPrice.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/CurrentPrice.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602361) |
| 61 | Daily Change | 日涨跌 | 没有 | 指标库里没有 | [#907] | [`Technical/DailyChange.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DailyChange.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602542) |
| 62 | Daily HighLow | 日高低线 | 没有 | 指标库里没有 | [#590] | [`Technical/DailyHighLow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DailyHighLow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602609) |
| 63 | Daily Lines | 日线水平位（8.0.15 加 half-gap 水平） | 部分 | 指标 daily-lines：前日高低收、前周高低、今日开盘六条线，线名与价格轴标价，颜色、线型、碰到为止、只算最近几天；日按 UTC 日、周从 UTC 周一起；缺 half-gap 水平、交易所日历的日切 | [#590] | [`Technical/DailyLines.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DailyLines.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602284) |
| 64 | Delta Colored Candles | Delta 着色 K | 没有 | 指标库里没有 | [#852] | [`Technical/DeltaColoredCandles.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeltaColoredCandles.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618743) |
| 65 | Demand Index | 需求指数 | 没有 | 指标库里没有 | [#850] | [`Technical/Demand.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Demand.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602288) |
| 66 | DeMarker | DeMarker | 没有 | 指标库里没有 | [#848] | [`Technical/DeMarker.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeMarker.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602365) |
| 67 | Detrended Oscillator - DiNapoli | 迪纳波利去趋势 | 没有 | 指标库里没有 | [#905] | [`Technical/DeTrendedDi.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeTrendedDi.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602369) |
| 68 | DeTrended Price Oscillator | 去趋势价格振荡 | 没有 | 指标库里没有 | [#827] | [`Technical/DeTrended.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DeTrended.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602370) |
| 69 | DI+ | 正向指标 DI+ | 部分 | 没有单独指标；adx 里一并画 +DI | [#827] | [`Technical/DIPos.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DIPos.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000621049) |
| 70 | DI- | 负向指标 DI- | 部分 | 没有单独指标；adx 里一并画 −DI | [#827] | [`Technical/DINeg.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DINeg.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000621048) |
| 71 | Directional Movement Index | 趋向指标 DMI | 部分 | 没有单独指标；adx 里一并画 +DI/−DI | [#827] | [`Technical/DmIndex.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DmIndex.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602285) |
| 72 | Directional Movement Oscillator | 趋向振荡器 | 没有 | 指标库里没有 | [#848] | [`Technical/DmOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DmOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602371) |
| 73 | Dispersion | 离散度 | 没有 | 指标库里没有 | [#849] | [`Technical/Dispersion.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Dispersion.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602626) |
| 74 | Donchian Channel | 唐奇安通道 | 没有 | 指标库里没有 | [#827] | [`Technical/Donchian.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Donchian.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602376) |
| 75 | Double Exponential Moving Average | 双指数均线 | 没有 | 指标库里没有 | [#827] | [`Technical/DEMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DEMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602543) |
| 76 | Double Stochastic | 双随机 | 有 | 指标 double-stochastic：原始 %K 做 EMA，对这条 EMA 在同一周期里的最高最低再算一次随机、再做 EMA，周期 / EMA 平滑默认 10 / 10，照 ATAS（ATAS 的参数叫 SmaPeriod，实际用的是 EMA）；开头不足一个周期的几根留空（ATAS 用不满的窗口算），80 / 20 参考线可改（ATAS 没有） | — | [`Technical/DoubleStochastic.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DoubleStochastic.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602610) |
| 77 | Double Stochastic - Bressert | 布氏双随机 | 有 | 指标 double-stochastic-bressert：双随机再做一次 EMA，周期 / EMA 平滑 / 再平滑默认 10 / 10 / 10，照 ATAS | — | [`Technical/DoubleStochasticBressert.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DoubleStochasticBressert.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602377) |
| 78 | DT Oscillator | DT 振荡器 | 没有 | 指标库里没有 | [#905] | [`Technical/DtOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DtOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602379) |
| 79 | DX | 趋向指数 DX | 没有 | 指标库里没有 | [#848] | [`Technical/DX.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DX.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000606735) |
| 80 | Dynamic Momentum Index | 动态动量指数 | 没有 | 指标库里没有 | [#848] | [`Technical/DMI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/DMI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602261) |
| 81 | Elder Ray | 艾尔德射线 | 没有 | 指标库里没有 | [#827] | [`Technical/ElderRay.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ElderRay.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602580) |
| 82 | EMA | 指数均线 | 部分 | 指标 ema：长度、来源；缺方向着色、告警 | [#674] | [`Technical/EMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/EMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602641) |
| 83 | Ergodic | Ergodic 振荡 | 没有 | 指标库里没有 | [#848] | [`Technical/Ergodic.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Ergodic.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602382) |
| 84 | External Chart | 外部周期叠加（叠加其他周期 K 线） | 没有 | 指标库里没有 | [#854] | [`Technical/ExternalCharts.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ExternalCharts.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602383) |
| 85 | Fair Value Gap | 公允价值缺口 | 没有 | 有入口：指标库「FVG 公允价值缺口」（fvg，没有算法） | [#892] | [`Technical/FairValueGap.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/FairValueGap.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618795) |
| 86 | Fisher Transform | 费舍尔变换 | 没有 | 指标库里没有 | [#827] | [`Technical/FisherTransform.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/FisherTransform.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602385) |
| 87 | Force Index | 强力指数 | 没有 | 指标库里没有 | [#827] | [`Technical/ForceIndex.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ForceIndex.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602387) |
| 88 | Fractals | 分形 | 没有 | 指标库里没有 | [#827] | [`Technical/Fractals.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Fractals.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602388) |
| 89 | Full Contract Value | 合约全值 | 没有 | 指标库里没有 | [#907] | [`Technical/FCV.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/FCV.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602389) |
| 90 | Gaps | 跳空缺口 | 没有 | 有入口：指标库「缺口」（gaps，没有算法） | [#676] | [`Technical/Gaps.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Gaps.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618858) |
| 91 | Greatest Swing Value | 最大摆动值 | 没有 | 指标库里没有 | [#907] | [`Technical/GreatestSwing.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/GreatestSwing.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602635) |
| 92 | Guppy Multiple Moving Average | 顾比均线组 | 有 | 指标 gmma：6 条短期（3 5 7 10 12 15）+ 6 条长期（30 35 40 45 50 60）EMA，默认周期照 ATAS，周期可调；短期长期各一个色（ATAS 蓝 / 红，我们用系列色板避开涨跌色）；EMA 从第一个价格起算，ATAS 的 EMA 起算待核对 | — | [`Technical/GMMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/GMMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602390) |
| 93 | Heiken Ashi | 平均 K 线 | 部分 | 图表类型 › Heikin Ashi；不能作指标叠在别的图型上 | [#852] | [`Technical/HeikenAshi.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HeikenAshi.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602391) |
| 94 | Heiken Ashi Smoothed | 平滑平均 K 线 | 没有 | 指标库里没有 | [#852] | [`Technical/HeikenAshiSmoothed.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HeikenAshiSmoothed.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602392) |
| 95 | Herrick Payoff Index | 赫里克收益指数 | 没有 | 指标库里没有 | [#850] | [`Technical/HerrickPayoff.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HerrickPayoff.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602286) |
| 96 | Highest | N 周期最高 | 没有 | 指标库里没有 | [#907] | [`Technical/Highest.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Highest.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602627) |
| 97 | Highest High/Lowest Low Over N Bars | N 根最高最低 | 没有 | 指标库里没有 | [#907] | [`Technical/HighLow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HighLow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602244) |
| 98 | Historical Volatility Ratio | 历史波动率比 | 没有 | 指标库里没有 | [#849] | [`Technical/HVR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HVR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602393) |
| 99 | HRanges | 水平区间 | 没有 | 指标库里没有 | [#910] | [`Technical/HRanges.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HRanges.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602573) |
| 100 | Hull Moving Average | 赫尔均线 | 没有 | 指标库里没有 | [#827] | [`Technical/HMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602550) |
| 101 | Hurst Exponent | 赫斯特指数 | 没有 | 指标库里没有 | [#849] | [`Technical/HurstExponent.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/HurstExponent.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602551) |
| 102 | Ichimoku Kinko Hyo | 一目均衡表 | 有 | 指标 ichimoku：转换线、基准线、先行带 B、位移 | — | [`Technical/Ichimoku.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Ichimoku.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602553) |
| 103 | Inertia | 惯性指标 | 没有 | 指标库里没有 | [#848] | [`Technical/Inertia.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Inertia.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602555) |
| 104 | Inertia V2 | 惯性指标 V2 | 没有 | 指标库里没有 | [#848] | [`Technical/Inertia2.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Inertia2.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602405) |
| 105 | Inside Bar | 内包线 | 没有 | 指标库里没有 | [#852] | [`Technical/InsideEqualsBar.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/InsideEqualsBar.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602245) |
| 106 | Inverse Fisher Transform | 逆费舍尔变换 | 没有 | 指标库里没有 | [#910] | [`Technical/FisherTransformInverse.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/FisherTransformInverse.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602407) |
| 107 | Inverse Fisher Transform with RSI | RSI 逆费舍尔 | 没有 | 指标库里没有 | [#910] | [`Technical/FisherTransformInverseRsi.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/FisherTransformInverseRsi.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602408) |
| 108 | Kaufman Adaptive Moving Average | 考夫曼自适应线 | 没有 | 指标库里没有 | [#673] | [`Technical/KAMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/KAMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602525) |
| 109 | KD - Fast | 快速 KD | 有 | 指标 kd-fast：%K = 收盘在 K 根最高最低之间的位置（区间为 0 时取 100），%D = SMA(%K, D)，默认 10 / 10，照 ATAS；线色换成蓝 / 琥珀（ATAS 是红绿，跟 K 线涨跌色撞），80 / 20 参考线可改（ATAS 没有） | — | [`Technical/KdFast.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/KdFast.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602411) |
| 110 | KD - Slow | 慢速 KD | 有 | 指标 kd-slow：%K = SMA(快 %K, D)，%D = SMA(快 %D, 慢 D)，默认 10 / 10 / 10，照 ATAS | — | [`Technical/KdSlow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/KdSlow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602412) |
| 111 | KDJ | KDJ | 有 | 指标 kdj：K、D 取慢速 KD，J = 3K − 2D（同通达信的 J），默认 10 / 10 / 10，照 ATAS；通达信那种 SMA(…, M, 1) 递推平滑、默认 9 / 3 / 3 的取法没做 | — | [`Technical/KDJ.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/KDJ.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602287) |
| 112 | Keltner Channel | 肯特纳通道 | 没有 | 指标库里没有 | [#827] | [`Technical/KeltnerChannel.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/KeltnerChannel.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602574) |
| 113 | Kurtosis | 峰度 | 没有 | 指标库里没有 | [#849] | [`Technical/Kurtosis.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Kurtosis.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602556) |
| 114 | Linear Regression | 线性回归 | 没有 | 指标库里没有 | [#827] | [`Technical/LinearReg.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/LinearReg.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602415) |
| 115 | Linear Regression Channel | 线性回归通道 | 没有 | 指标库里没有 | [#853] | [`Technical/LinRegChannel.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/LinRegChannel.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618910) |
| 116 | Linear Regression Slope | 回归斜率 | 没有 | 指标库里没有 | [#853] | [`Technical/LinRegSlope.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/LinRegSlope.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602416) |
| 117 | Lowest | N 周期最低 | 没有 | 指标库里没有 | [#907] | [`Technical/Lowest.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Lowest.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602417) |
| 118 | MACD | MACD | 有 | 指标 macd：快/慢/信号、来源 | — | [`Technical/MACD.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MACD.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602418) |
| 119 | MACD - Volume Weighted | 量加权 MACD | 没有 | 指标库里没有 | [#853] | [`Technical/MacdVW.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MacdVW.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602231) |
| 120 | MACD Bollinger Bands - Improved | MACD 布林改进 | 没有 | 指标库里没有 | [#853] | [`Technical/MacdBbImproved.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MacdBbImproved.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602628) |
| 121 | MACD Bollinger Bands - Standard | MACD 布林标准 | 没有 | 指标库里没有 | [#853] | [`Technical/MacdBbStandart.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MacdBbStandart.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602295) |
| 122 | MACD Leader | MACD 领先线 | 没有 | 指标库里没有 | [#853] | [`Technical/MacdLeader.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MacdLeader.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602419) |
| 123 | Margin zones | 保证金区间 | 没有 | 指标库里没有 | [#892] | [`Technical/MarginZones.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MarginZones.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602421) |
| 124 | Market Facilitation Index | 市场促进指数 | 没有 | 指标库里没有 | [#850] | [`Technical/MarketFacilitation.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MarketFacilitation.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602423) |
| 125 | McClellan Oscillator | 麦克莱伦振荡 | 没有 | 指标库里没有 | [#936] | [`Technical/McClellanOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/McClellanOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602558) |
| 126 | McClellan Summation Index | 麦克莱伦累计 | 没有 | 指标库里没有 | [#936] | [`Technical/MSI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MSI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602427) |
| 127 | Mean Deviation | 平均偏差 | 没有 | 指标库里没有 | [#849] | [`Technical/MeanDeviation.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MeanDeviation.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602428) |
| 128 | Momentum | 动量 | 没有 | 指标库里没有 | [#827] | [`Technical/Momentum.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Momentum.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602429) |
| 129 | Momentum Trend | 动量趋势 | 没有 | 指标库里没有 | [#848] | [`Technical/MomentumTrend.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MomentumTrend.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602636) |
| 130 | Money Flow Index | 资金流量指数 | 部分 | 指标 mfi：长度、超买线、超卖线；缺强弱资金流着色 | [#157] | [`Technical/MFI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MFI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602430) |
| 131 | Moving Average | 通用均线 | 部分 | 只有 sma、ema 两种，没有可选均线类型的通用均线 | [#674] | [`Technical/MovingAverage.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MovingAverage.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000618959) |
| 132 | Moving Average Difference | 均线差 | 没有 | 指标库里没有 | [#853] | [`Technical/MaDifference.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MaDifference.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602289) |
| 133 | Moving Average Envelope | 均线包络 | 没有 | 指标库里没有 | [#827] | [`Technical/MaEnvelope.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MaEnvelope.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602431) |
| 134 | Moving Average of Oscillator | 振荡均线 OSMA | 没有 | 指标库里没有 | [#853] | [`Technical/OSMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OSMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602432) |
| 135 | Moving Median | 移动中位数 | 有 | 指标 moving-median：窗口是最近 period+1 根（默认周期 10），开头不足时输出已有根的中位数，下标取法逐点照 ATAS（偶数周期取中间两个的平均，奇数周期取下标 ⌊period/2⌋ 的一个，与教科书中位数不尽相同） | — | [`Technical/MMed.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MMed.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602433) |
| 136 | Murrey Math | 默里数学线 | 没有 | 指标库里没有 | [#892] | [`Technical/MurrayMath.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MurrayMath.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602435) |
| 137 | Mutual Fund Bars | 基金式 K 线 | 没有 | 指标库里没有 | [#908] | [`Technical/MutualFundBars.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MutualFundBars.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619006) |
| 138 | News on Chart | 图上新闻（KB 指标目录新文章（ID 晚于 X-Ray 系列）；Economic calendar 文章链接到它；**new since 8.0.15**） | 没有 | 没做：图上新闻层（新闻信源模块总览 #2183；现在图表没有新闻层）；接口：A 股快讯已有标准数据集 cn.news（event 形状），其他市场的新闻没有 | [#2183] | [KB](https://help.atas.net/en/support/solutions/articles/72000662599) · [Economic calendar](https://help.atas.net/en/support/solutions/articles/72000641536-economic-calendar) |
| 139 | OBV | 能量潮 OBV | 部分 | 指标 obv；缺 Period 选项 | [#850] | [`Technical/OBV.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OBV.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602436) |
| 140 | Open Line | 开盘线 | 没有 | 指标库里没有 | [#907] | [`Technical/OpenLine.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OpenLine.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602440) |
| 141 | Order Block | 订单块 | 没有 | 有入口：指标库「订单块」（order-block，没有算法） | [#892] | [`Technical/OrderBlock.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OrderBlock.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000641186) |
| 142 | Outside Bar | 外包线 | 没有 | 指标库里没有 | [#852] | [`Technical/OutsideBar.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/OutsideBar.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602280) |
| 143 | Parabolic SAR | 抛物线 SAR | 有 | 指标 psar：加速因子、最大值 | — | [`Technical/ParabolicSAR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ParabolicSAR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602442) |
| 144 | Percentage Price Oscillator | 价格百分比振荡 | 没有 | 指标库里没有 | [#827] | [`Technical/PercentagePrice.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/PercentagePrice.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602445) |
| 145 | Pivots | 枢轴点 | 没有 | 有入口：指标库「枢轴点」（pivots，没有算法） | [#676] | [`Technical/Pivots.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Pivots.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602446) |
| 146 | Polarized Fractal Efficiency | 极化分形效率 | 没有 | 指标库里没有 | [#909] | [`Technical/PolarizedFractal.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/PolarizedFractal.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602281) |
| 147 | Positive/Negative Volume Index | 正负量指数 | 没有 | 指标库里没有 | [#827] | [`Technical/VolumeIndex.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumeIndex.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602304) |
| 148 | Preferred Stochastic - DiNapoli | 迪纳波利随机 | 有 | 指标 stochastic-dinapoli：快线 = EMA(原始 %K, D)，慢线 = 上一根慢速 KD 的 %D + (这根快 %D − 它) / 慢 D，默认 10 / 10 / 10，照 ATAS；ATAS 慢线引用的是慢速 KD 的 %D、不是慢线自己的上一根，跟 DiNapoli 原书的递推均线不同，我们照 ATAS，待核对 | — | [`Technical/StochasticDiNapoli.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StochasticDiNapoli.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602575) |
| 149 | Price Momentum Oscillator | 价格动量振荡 | 没有 | 指标库里没有 | [#673] | [`Technical/MomentumOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/MomentumOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602449) |
| 150 | Price Volume Trend | 量价趋势 PVT | 没有 | 指标库里没有 | [#827] | [`Technical/VolumeTrend.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumeTrend.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602450) |
| 151 | Q Stick | Q 棒 | 没有 | 指标库里没有 | [#848] | [`Technical/QStick.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/QStick.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602451) |
| 152 | Qualitative Quantitative Estimation | QQE | 没有 | 指标库里没有 | [#910] | [`Technical/QQE.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/QQE.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602629) |
| 153 | Rahul Mohindar Oscillator | RMO 振荡器 | 没有 | 指标库里没有 | [#905] | [`Technical/RMO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RMO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602452) |
| 154 | Random Walk Indicator | 随机漫步指标 | 没有 | 指标库里没有 | [#905] | [`Technical/RWI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RWI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602453) |
| 155 | Rate of Change | 变动率 ROC | 没有 | 指标库里没有 | [#827] | [`Technical/ROC.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ROC.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602454) |
| 156 | Ratio | 比率/价差 | 没有 | 有入口：品种搜索认得「SPY/GLD」比值写法但不出结果（market/instruments.ts） | [#854] | [`Technical/Ratio.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Ratio.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602282) |
| 157 | Relative Momentum Index | 相对动量指数 | 没有 | 指标库里没有 | [#848] | [`Technical/RMI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RMI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602456) |
| 158 | Relative Vigor Index | 相对活力指数 | 没有 | 指标库里没有 | [#827] | [`Technical/RelativeVigorIndex.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RelativeVigorIndex.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619101) |
| 159 | Relative Volume | 相对成交量 | 没有 | 指标库里没有 | [#827] | [`Technical/RelativeVolume.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RelativeVolume.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602457) |
| 160 | Repulse | Repulse | 没有 | 指标库里没有 | [#905] | [`Technical/Repulse.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Repulse.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602283) |
| 161 | Rollover Dates | 换月日期（7.0.10 新增） | 没有 | 没做：展期日指标（画合约到期、换月日期）；到期时间来自 definition 的 expiration（标准接口已有），到期规则见 #2253 | [#2253] | [`Technical/RolloverDates.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RolloverDates.cs) |
| 162 | Round Numbers | 整数关口 | 没有 | 有入口：指标库「整数关口」（round-numbers，没有算法） | [#908] | [`Technical/RoundNr.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RoundNr.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602459) |
| 163 | RSI | 相对强弱 RSI | 部分 | 指标 rsi：长度、来源、超买线、中线、超卖线；缺告警 | [#157] | [`Technical/RSI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RSI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602531) |
| 164 | RVI V1 | RVI V1 | 没有 | 指标库里没有 | [#905] | [`Technical/RVI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RVI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602461) |
| 165 | RVI V2 | RVI V2 | 没有 | 指标库里没有 | [#905] | [`Technical/RVI2.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/RVI2.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602642) |
| 166 | Schaff Trend Cycle | 沙夫趋势周期 | 没有 | 指标库里没有 | [#905] | [`Technical/SchaffTrendCycle.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SchaffTrendCycle.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602464) |
| 167 | Session Color | 时段着色（8.0.14 可同时存多时段） | 没有 | 有入口：指标库「时段着色」（session-color，没有算法） | [#593] | [`Technical/SessionColor.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SessionColor.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602465) |
| 168 | Simple Moving Average - Skip Zeros | 跳零简单均线 | 有 | 指标 skip-zeros-sma：窗口是最近 period+1 根（默认周期 10），只对非零值求平均，开头输出已有根的平均，照 ATAS；窗口全是 0 时 ATAS 输出 0，我们输出空（0 会把价格轴拉到 0） | — | [`Technical/SZMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SZMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602237) |
| 169 | Simple Percentage Volume Oscillator | 成交量百分比振荡 | 没有 | 指标库里没有 | [#850] | [`Technical/SPVO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SPVO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602263) |
| 170 | Sine-Wave Weighted Moving Average | 正弦加权均线 | 有 | 指标 sine-wave-wma：固定取前 5 根（不含当根），权重 sin(iπ/6)，前 5 根输出价格本身，无周期参数，照 ATAS | — | [`Technical/SWWMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SWWMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602467) |
| 171 | SMA | 简单均线 | 部分 | 指标 sma：长度、来源；缺方向着色、告警 | [#674] | [`Technical/SMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602468) |
| 172 | SMMA | 平滑均线 | 没有 | 指标库里没有 | [#827] | [`Technical/SMMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SMMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602532) |
| 173 | Squeeze Momentum | 挤压动量（KB 文件夹列表未见（HelpLink 存在）） | 没有 | 指标库里没有 | [#905] | [`Technical/SqueezeMomentum.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SqueezeMomentum.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602637) |
| 174 | Stacked Imbalance | 连续失衡（连续失衡合并为区间） | 部分 | 指标 stacked-imbalance：比例、连着几档、量、忽略零值、画到被碰到/几根、线宽、最近几个会话；缺告警 | [#831] | [`Technical/StackedImbalance.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StackedImbalance.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602474) |
| 175 | Standard Deviation | 标准差 | 没有 | 指标库里没有 | [#827] | [`Technical/StdDev.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StdDev.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602477) |
| 176 | Standard Deviation Bands | 标准差带 | 没有 | 指标库里没有 | [#849] | [`Technical/StdDevBands.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StdDevBands.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602614) |
| 177 | Standard Error Bands | 标准误差带 | 没有 | 指标库里没有 | [#849] | [`Technical/StdErrBands.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StdErrBands.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602232) |
| 178 | Starc Bands | Starc 带 | 没有 | 指标库里没有 | [#849] | [`Technical/StarcBands.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StarcBands.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602475) |
| 179 | Stochastic | 随机指标 | 有 | 指标 stochastic：%K 长度、平滑、%D、超买线、超卖线 | — | [`Technical/Stochastic.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Stochastic.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602478) |
| 180 | Stochastic - Percentile | 百分位随机 | 有 | 指标 stochastic-percentile：这根值在最近 N 个值里的名次（比它小的个数）×100/(N−1)，再 SMA，最小 0.000001，周期 / SMA 平滑默认 10 / 10、来源默认收盘，照 ATAS；开头不足 N 根留空（ATAS 开头照样除以 N−1） | — | [`Technical/StohasticPercentile.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StohasticPercentile.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602479) |
| 181 | Stochastic Momentum | 随机动量指数 | 有 | 指标 stochastic-momentum：收盘离 K 根中点的距离与区间各做两次 EMA(D)，SMI = 200 · 距离 / 区间，再做 EMA，默认 10 / 10 / 15，画零轴，照 ATAS | — | [`Technical/StochasticMomentum.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StochasticMomentum.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602480) |
| 182 | Stochastic RSI | 随机 RSI | 没有 | 指标库里没有 | [#827] | [`Technical/StochasticRsi.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/StochasticRsi.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602481) |
| 183 | Study Angle | 角度研究 | 没有 | 指标库里没有 | [#909] | [`Technical/Angle.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Angle.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602533) |
| 184 | Super Trend | 超级趋势 | 没有 | 指标库里没有 | [#827] | [`Technical/SuperTrend.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SuperTrend.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602482) |
| 185 | Swing High and Low | 摆动高低点 | 没有 | 指标库里没有 | [#909] | [`Technical/SwingHighLow.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SwingHighLow.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602483) |
| 186 | Synthetic VIX | 合成 VIX | 没有 | 指标库里没有 | [#906] | [`Technical/SyntheticVix.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SyntheticVix.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602484) |
| 187 | T3 | T3 均线 | 有 | 指标 t3：Tillson T3，周期 / 体积因子，默认 10 / 1 与组合系数照 ATAS；EMA 从第一个价格起算，ATAS 的 EMA 起算待核对 | — | [`Technical/T3.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/T3.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000606641) |
| 188 | TD Sequential | TD 序列 | 没有 | 有入口：指标库「TD 序列」（td-sequential，没有算法） | [#892] | [`Technical/TDSequential.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TDSequential.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619193) |
| 189 | Trade Volume Index | 成交量指数 TVI | 没有 | 指标库里没有 | [#850] | [`Technical/TVI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TVI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602296) |
| 190 | Triangular Moving Average | 三角均线 | 有 | 指标 triangular-ma：两层 SMA，默认周期 10，窗口含当根（标准写法，偶数周期与 @ixjb94/indicators 的 trima 逐点一致）；ATAS 的窗口不含当根、开头仍除以完整周期，与我们不同，待核对 | — | [`Technical/TMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602233) |
| 191 | Triple Exponential Moving Average | 三重指数均线 | 没有 | 指标库里没有 | [#827] | [`Technical/TEMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TEMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602492) |
| 192 | TRIX | TRIX | 没有 | 指标库里没有 | [#827] | [`Technical/TRIX.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TRIX.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602493) |
| 193 | True Range | 真实波幅 | 没有 | 指标库里没有 | [#849] | [`Technical/TrueRange.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TrueRange.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602234) |
| 194 | True Strength Index | 真实强度 TSI | 没有 | 指标库里没有 | [#827] | [`Technical/TSI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TSI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602631) |
| 195 | Ultimate Oscillator | 终极振荡器 | 没有 | 指标库里没有 | [#827] | [`Technical/UltimateOscillator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/UltimateOscillator.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602494) |
| 196 | Up/Down Volume Ratio | 涨跌量比 | 没有 | 指标库里没有 | [#827] | [`Technical/UpDownVolumeRatio.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/UpDownVolumeRatio.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619242) |
| 197 | Vertical Grid | 竖向网格 | 部分 | 样式 › 网格 › 仅竖线；不能按自定间隔画 | [#908] | [`Technical/VerticalGrid.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VerticalGrid.cs) |
| 198 | Vertical Horizontal Filter | 垂直水平过滤 | 没有 | 指标库里没有 | [#910] | [`Technical/VerticalHorizontalFilter.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VerticalHorizontalFilter.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619282) |
| 199 | Volatility - Chaikins | 蔡金波动率 | 没有 | 指标库里没有 | [#906] | [`Technical/VolatilityChaikins.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolatilityChaikins.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602497) |
| 200 | Volatility - Historical | 历史波动率 | 没有 | 指标库里没有 | [#827] | [`Technical/VolatilityHist.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolatilityHist.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602266) |
| 201 | Volatility Trend | 波动率趋势 | 没有 | 指标库里没有 | [#906] | [`Technical/VolatilityTrend.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolatilityTrend.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602267) |
| 202 | Volume Index Average | 量指数均线（原名 Volumatic VIDYA，7.0.10 改名） | 没有 | 指标库里没有 | [#850] | [KB](https://help.atas.net/en/support/solutions/articles/72000659583) · [7.0.10](https://feedback.atas.net/changelog/version-7010) |
| 203 | Volume Zone Oscillator | 成交量区振荡 | 没有 | 指标库里没有 | [#850] | [`Technical/VolumeZone.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumeZone.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602268) |
| 204 | Volume-based Support & Resistance Zones | 量能支撑阻力区（按量识别支撑阻力区） | 没有 | 指标库里没有 | [#851] | [`Technical/VolumeSupResZones.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VolumeSupResZones.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619397) |
| 205 | Vortex | 涡旋指标 | 没有 | 指标库里没有 | [#827] | [`Technical/Vortex.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Vortex.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000619446) |
| 206 | Voss Predictive Filter | Voss 预测滤波 | 没有 | 指标库里没有 | [#910] | [`Technical/VPF.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VPF.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602500) |
| 207 | VWMA | 量加权均线（8.0.13/8.0.14 新增） | 没有 | 指标库里没有 | [#827] | [`Technical/VWMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/VWMA.cs) |
| 208 | Watermark | 水印 | 没有 | 指标库里没有 | [#908] | [`Technical/Watermark.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Watermark.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602668) |
| 209 | Wavetrend | 波浪趋势 | 没有 | 指标库里没有 | [#905] | [`Technical/Wavetrend.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Wavetrend.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602505) |
| 210 | Weighted Average Oscillator | 加权均值振荡 | 没有 | 指标库里没有 | [#905] | [`Technical/WAO.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WAO.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602506) |
| 211 | Weis Wave | 威科夫波量 | 没有 | 指标库里没有 | [#851] | [`Technical/WeissWave.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WeissWave.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602507) |
| 212 | Welles Wilders Moving Average | 怀尔德均线 | 没有 | 指标库里没有 | [#827] | [`Technical/WWMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WWMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602508) |
| 213 | Williams' %R | 威廉 %R | 没有 | 指标库里没有 | [#827] | [`Technical/WilliamsR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WilliamsR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602308) |
| 214 | WMA | 加权均线 | 没有 | 指标库里没有 | [#827] | [`Technical/WMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602622) |
| 215 | Woodies CCI | 伍迪 CCI | 没有 | 指标库里没有 | [#827] | [`Technical/WoodiesCCI.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WoodiesCCI.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602565) |
| 216 | WPR | 威廉 WPR | 没有 | 指标库里没有 | [#827] | [`Technical/WPR.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/WPR.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602249) |
| 217 | Z-Score | Z 分数 | 没有 | 指标库里没有 | [#849] | [`Technical/ZScore.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ZScore.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602269) |
| 218 | Zero Lag Exponential Moving Average | 零滞后 EMA | 有 | 指标 zlema：去滞后价 2·价格 − 滞后价（滞后 ⌈(周期−1)/2⌉ 根，开头取第一根）再做 EMA，默认周期 10，照 ATAS；EMA 从第一个价格起算，ATAS 的 EMA 起算待核对 | — | [`Technical/ZLEMA.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/ZLEMA.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602640) |
| 219 | ZigZag pro | 之字转向 pro | 没有 | 有入口：指标库「ZigZag pro」（zigzag-pro，没有算法） | [#676] | [`Technical/Zigzag.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Zigzag.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000602632) |

### 3.4 Crypto data（加密数据指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Aggregated Liquidations | 聚合爆仓（Crypto Metrics；部分币种不可用；Heatmap 可用） | 没有 | 图上没有；强平数据有（成交与强平面板在用），多交易所聚合要后端 | [#832] | [KB](https://help.atas.net/en/support/solutions/articles/72000660311) · [8.0.13](https://feedback.atas.net/changelog/beta-8013) |
| 2 | Crypto Open Interest (Coinglass Open Interest) | 加密持仓量（Coinglass 数据（8.0.13）；Heatmap 可用） | 部分 | 币安、OKX 永续的持仓量历史序列已有，画成副图（指标库「持仓量」，见第 3 节 Open Interest 行），数据经标准数据集 crypto.openInterest（packages/market/src/wire/crypto.ts），数据用户自接；缺的一半：多交易所汇总持仓量（Coinglass 口径）与热力图里叠持仓量，都没做 | [#903] | [KB](https://help.atas.net/en/support/solutions/articles/72000660310) · [8.0.13](https://feedback.atas.net/changelog/beta-8013) |
| 3 | Liquidation Orders | 爆仓单（8.0.13 changelog：可处理历史事件） | 没有 | 图上没有；强平数据有 | [#832] | [8.0.13](https://feedback.atas.net/changelog/beta-8013) |
| 4 | Long/Short Ratio (Coinglass) | 多空比（Coinglass 数据（8.0.13）） | 没有 | 没做：多空账户比指标，与它的标准数据集 crypto.longShortRatio（packages/market/src/wire/crypto.ts 里还没有定义，币安、OKX 免 key 公共接口有，#891 待做） | [#904] | [KB](https://help.atas.net/en/support/solutions/articles/72000660312) · [8.0.13](https://feedback.atas.net/changelog/beta-8013) |

### 3.5 Trading-on-chart（图上交易类指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Account Info Display | 图上账户信息（账户名/币种/余额/杠杆/保证金/盈亏（8.0.12）） | 没有 | 没做：图上账户信息指标（账户名 / 币种 / 余额 / 杠杆 / 保证金 / 盈亏）；账户数据已有（账户表 src/panels/accounts，下单面板头有账户名与杠杆），图上没有这个显示层 | [#841] | [`Technical/AccountInfoDisplay.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/AccountInfoDisplay.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000648751) |
| 2 | Cross Trading Best Prices | 交叉交易最优价（开启 Cross-Trading 时自动加/移除（Common Settings；8.0.13 AutoAddCrossTradingIndicator）） | 没有 | 没做：交叉交易（看大合约、下微型合约）与期货合约；加密永续没有大小合约配对 | [#842] | [KB Common Settings](https://help.atas.net/en/support/solutions/articles/72000602625-common-settings) · [8.0.13](https://feedback.atas.net/changelog/beta-8013) |
| 3 | Trades On Chart | 图上成交标记（出场标记 Full/Short/Hide（8.0.12）） | 部分 | 图上成交箭头与「数量 @ 价」标签已有（设置 › 交易 › 成交标记、成交标签，src/panels/chart/TradeOverlay.tsx）；缺：出场标记 Full / Short / Hide 三档，成交标记的大小与买卖颜色 | [#841] | [`Technical/TradesOnChart.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/TradesOnChart.cs) · [KB](https://help.atas.net/en/support/solutions/articles/72000633119) |
| 4 | Trading Panel | 交易面板（KB 把交易面板归在指标目录） | 部分 | 图表工具条「交易面板」开关有，只管仓位线显隐与连账户提示条（src/panels/chart/spec.tsx）；下单在独立的下单面板与图上买卖条；缺：ATAS 那样图内的交易面板 | [#842] | [KB](https://help.atas.net/en/support/solutions/articles/72000642455) |

### 3.6 Heatmap indicators（热力图模块指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | CVD | 热力图 CVD（id `heatmap.cvd`；Heatmap 下方累积 delta；8.0.14 changelog 列为 Heatmap 指标） | 没有 | 有入口：指标库「CVD 热力」（heat-cvd，没有算法）；热力图面板本身没有指标 | [#925] | [`Technical/Heatmap/HeatmapCvdIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Heatmap/HeatmapCvdIndicator.cs) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 2 | Market Pressure | 热力图买卖压力（id `heatmap.market-pressure`；8.0.14 changelog 列为 Heatmap 指标） | 没有 | 有入口：指标库「市场压力热力」（heat-market-pressure，没有算法） | [#925] | [`Technical/Heatmap/HeatmapMarketPressureIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Heatmap/HeatmapMarketPressureIndicator.cs) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 3 | OHLC Plus | 热力图 OHLC 水平（id `heatmap.ohlc-plus`；O/H/L/C/Equilibrium/POC/VWAP/VAH/VAL；8.0.14 changelog 列为 Heatmap 指标） | 没有 | 有入口：指标库「OHLC+ 热力」（heat-ohlc-plus，没有算法） | [#925] | [`Technical/Heatmap/HeatmapOhlcPlusIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Heatmap/HeatmapOhlcPlusIndicator.cs) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 4 | Price Change | 热力图价格变动（id `heatmap.price-change`；8.0.14 changelog 列为 Heatmap 指标） | 没有 | 有入口：指标库「价格变动热力」（heat-price-change，没有算法） | [#925] | [`Technical/Heatmap/HeatmapPriceChangeIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Heatmap/HeatmapPriceChangeIndicator.cs) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 5 | Value Area | 热力图价值区（id `heatmap.value-area`；8.0.14 changelog 列为 Heatmap 指标） | 没有 | 有入口：指标库「价值区热力」（heat-value-area，没有算法） | [#925] | [`Technical/Heatmap/HeatmapProfileIndicators.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/Heatmap/HeatmapProfileIndicators.cs) · [8.0.14](https://feedback.atas.net/changelog/latest-8014) |
| 6 | Volume (Heatmap) | 热力图量柱（每根一柱、按 delta 着色；数据源 Total/Asks/Bids/tick count） | 部分 | 热力图 › 叠加 › 成交量：底部买卖各半的量柱；缺按 delta 着色与数据源（Total/Asks/Bids/笔数）选择 | [#863] | [KB Heatmap](https://help.atas.net/en/support/solutions/articles/72000660059-heatmap) |

### 3.7 MBO Bundle

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Icebergs Tracker (Iceberg Tracker) | 冰山单追踪（Min Hidden/Total Volume、Min Duration、置信度 Absolute/Medium、Activity Panel、Alert Filled Volume；需 MBO 数据（Rithmic；dxFeed 开发中）；Ultra） | 没有 | 没做：冰山追踪指标；接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单；另有不靠 MBO 的启发式冰山检测，要不要做先在 #1784 定 | [#1784] | [KB MBO](https://help.atas.net/en/support/solutions/articles/72000660331-mbo-indicators-icebergs-stops-sweeps) · [MBO 公告](https://feedback.atas.net/changelog/new-mbo-bundle-and-options-analysis-are-now-in-atas) |
| 2 | Stops Tracker (Stop Runs Tracker) | 止损连锁追踪（Min Volume、Max Window ms、Min Range ticks、Min/Max Stops Count、5 种高亮；Heatmap 内 Stop bubbles） | 没有 | 没做：止损追踪指标；接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单 | [#173] | [KB MBO](https://help.atas.net/en/support/solutions/articles/72000660331-mbo-indicators-icebergs-stops-sweeps) · [8.0.15](https://feedback.atas.net/changelog/beta-8015) |
| 3 | Sweeps Tracker | 扫单追踪（Min Volume、Max Window ms、Min Range、Min/Max Aggressors Count、Include Stops；Display Mode Chart/Panel） | 没有 | 没做：扫单追踪指标；接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单 | [#173] | [KB MBO](https://help.atas.net/en/support/solutions/articles/72000660331-mbo-indicators-icebergs-stops-sweeps) · [KB Heatmap](https://help.atas.net/en/support/solutions/articles/72000660059-heatmap) |

### 3.8 Options（Options Chain Suite 4 + Options X-Ray Suite 10）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Options Expected Move | 期权预期波幅（Chain Suite；隐波推预期区间；Pro/Ultra；Rithmic 或 IB 期权链；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000661535) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 2 | Options GEX Profile | Gamma 敞口轮廓（Chain Suite；做市商对冲区；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000661536) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 3 | Options Key Levels | 期权关键位（Chain Suite；图上关键期权水平；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000661534) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 4 | Options OI Profile | 期权持仓轮廓（Chain Suite；按行权价 OI 与成交量；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000661533) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 5 | Options X-Ray: Big Trades | 期权大单（X-Ray；方向+参与者类型；Ultra；CBOE SPX 1 分钟，画在 ES 上；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权大单指标（画在 ES 上）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状，期权成交也要定；ES 要期货品种，场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662220) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 6 | Options X-Ray: Charm Heatmap | Charm 热力（X-Ray；临近到期的对冲区；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662221) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 7 | Options X-Ray: Expected Move | 预期波幅（X-Ray；波动率推区间；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662222) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 8 | Options X-Ray: Flow | 期权资金流（X-Ray；按参与者买卖量；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662223) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 9 | Options X-Ray: Flow Delta | 期权流 Delta（X-Ray；各参与者需求方向；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662224) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 10 | Options X-Ray: GEX Heatmap | GEX 热力（X-Ray；对冲减速/加速区；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662225) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 11 | Options X-Ray: Market State | 市场状态面板（X-Ray；汇总全部读数，区分观测/模型；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662226) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 12 | Options X-Ray: Strike Heatmap | 行权价热力（X-Ray；日内各行权价敞口变化；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662227) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 13 | Options X-Ray: Strike Profile | 行权价轮廓（X-Ray；各行权价敞口与墙；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662228) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |
| 14 | Options X-Ray: Surface Profile | 反应曲面轮廓（X-Ray；对冲阻尼/放大区与翻转点；**new since 8.0.15**（2026-10-02）） | 没有 | 没做：期权指标（见 3.8 节标题）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [KB](https://help.atas.net/en/support/solutions/articles/72000662229) · [X-Ray 公告](https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite) |

### 3.9 Widgets（小组件，8.0.12）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Market Pressure (widget) | 市场压力（VP/POT 模式；Short/Medium/Long 灵敏度；阈值 50%；压力/失衡声音告警） | 没有 | 没有（逐笔、盘口数据够） | [#864] | [KB](https://help.atas.net/en/support/solutions/articles/72000648683-market-pressure) |
| 2 | Price Change (widget) | 价格变动强度（−100…+100；Standard Deviation/Rate of Change；Period 10s–5m；Training 5m–1h；阈值告警） | 没有 | 没有（逐笔、盘口数据够） | [#864] | [KB](https://help.atas.net/en/support/solutions/articles/72000648684-price-change) |
| 3 | DOM Pressure (widget) | 盘口压力（Horizontal/Vertical/Center；Threshold 80%；Levels 5–50；Weight Decay；Training；声音主题） | 没有 | 没有（逐笔、盘口数据够） | [#864] | [KB](https://help.atas.net/en/support/solutions/articles/72000648682-dom-pressure) |
| 4 | Delta Divergence (widget) | Delta 背离（5s/15s/30s/1m/5m/10m/20m；OK/BEAR/BULL+持续时长；N/A（8.0.15）） | 没有 | 没有（逐笔、盘口数据够） | [#864] | [KB](https://help.atas.net/en/support/solutions/articles/72000656761-delta-divergence) · [8.0.15](https://feedback.atas.net/changelog/beta-8015) |

### 3.10 SDK samples（开源仓与 KB 中的示例指标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Custom View | 自定义视图示例（SDK 示例（Samples 分类）） | 没有 | 建议不做：ATAS SDK 示例 | [#171] | [`Technical/SampleCustomViewIndicator.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SampleCustomViewIndicator.cs) |
| 2 | Properties | 属性示例（SDK 示例（Samples 分类）） | 没有 | 建议不做：ATAS SDK 示例 | [#171] | [`Technical/SampleProperties.cs`](https://github.com/AtasPlatform/Indicators/blob/Develop/Technical/SampleProperties.cs) |

### 3.11 Indicator manager & indicator features（指标管理器与通用指标功能）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Indicators window (Indicator Manager) | 指标窗口（工具条图标 / 右键菜单 / Ctrl+I 打开） | 有 | 工具条「指标」、图上按 /（IndicatorDialog.tsx）；图上右键菜单里不再有（照 TradingView 的图表菜单） | — | [KB-indset] |
| 2 | Three-panel window structure | 三栏结构（Categories（按用途分区）· Search+List · 预览/设置（7.0.9）） | 部分 | 分类标签 + 搜索 + 列表（发现 / 全部）；没有预览/设置栏 | [#780] | [CL-709]; [X-709] |
| 3 | Favorites | 收藏（星标加入；默认打开 Favorites 页） | 有 | 行左星标收藏、「只看收藏」、发现页收藏区（账户级 indicatorFavorites） | — | [KB-indset]; [X-709] |
| 4 | Search | 搜索（列表搜索；8.0.12 改进算法、8.0.14 精确匹配优先） | 有 | 中文名、英文原名、ref 都能搜，名称开头命中排前（indicators.ts searchIndicators） | — | [KB-indset]; [CL-12] |
| 5 | Visual previews & descriptions | 预览与说明（7.0.9） | 没有 | 列表只写来源 · 分类 · 位置，没有预览图与说明 | [#856] | [CL-709] |
| 6 | Add to Chart / Apply | 添加与应用（改参即时生效，无需重加） | 有 | 一点就加、窗口不关；设置改动即时生效 | — | [KB-indset] |
| 7 | Data / Visualization / Alerts tabs | 设置分页（8.0.14 Data 面板；徽标跳到对应分区） | 部分 | 指标设置一页：显示开关 + 参数；没有 Data / Visualization / Alerts 分页，指标没有告警 | [#828] | [KB-indset]; [CL-14] |
| 8 | Parameter search | 参数搜索（设置窗内按部分名称跨页搜索） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#828] | [KB-indset] |
| 9 | Collapsible property groups | 属性分组折叠（7.0.9；API 也可折叠） | 没有 | 参数是平铺的，不能折叠分组 | [#828] | [CL-709] |
| 10 | Indicator templates | 指标模板（可存模板；改参时套用当前模板（8.0.12）） | 部分 | 只能经图表模板整套保存（模板含图层）；没有单个指标的模板 | [#699] | [CL-709]; [CL-12] |
| 11 | Multiple instances of the same indicator | 同指标多实例（8.0.15） | 有 | 同一指标可加多个，列表标「图上 N」 | — | [CL-15] |
| 12 | Indicator panel transparency | 面板透明叠加（透明面板可叠到主图（8.0.15）） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#855] | [CL-15] |
| 13 | Overlay Mode support | 叠加模式支持（指标仅作用主品种（8.0.15）） | 有 | 指标只算主品种，比较品种不参与 | — | [CL-15] |
| 14 | Rename indicator on chart | 图上重命名（Classic 8.0.15） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#856] | [CL-15] |
| 15 | Built-in and custom indicators share a name | 同名共存（8.0.15） | 没有 | 「我的脚本」与内置指标分两个页签列，同名时没有区分标记 | [#940] | [CL-15] |
| 16 | Hide/show · Remove · Open settings · Minimize panel | 图上指标操作（图左上角指标列表） | 部分 | 图例行悬停出设置、显示隐藏、移除；没有最小化副图 | [#855] | [KB-indnav] |
| 17 | Show Indicators List / Indicators Values on Mouse Over | 指标列表/悬停值（Visual settings → Other） | 部分 | 图例显示十字线那根的值；「隐藏指标」连指标一起藏，不能只藏列表 | [#856] | [KB-visual] |
| 18 | Vertical scaling with Shift + mouse wheel | 指标纵向缩放（7.0.9） | 部分 | 副图价格轴上滚轮/拖动拉伸；不是 Shift+滚轮 | [#855] | [CL-709] |
| 19 | Indicator hotkeys (priority) | 指标热键（仅当热键分配给该指标时触发（7.0.9）；8.0.13 显隐指标/面板热键） | 部分 | 只有 Ctrl+Alt+H 全部隐藏、/ 开指标窗；不能给单个指标设热键 | [#856] | [CL-709]; [CL-13] |
| 20 | Custom Indicators category | 自定义指标分类（C# DLL；开发者授权邮箱自动下载） | 有 | 指标库「我的脚本」页：列出存下的脚本，加到图上、改名、删除（#714）；脚本是 AssemblyScript 不是 C# DLL | — | [KB-custom] |
| 21 | Library management window | 自定义库开关（启用/禁用单个自定义库） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#856] | [KB-custom] |
| 22 | Indicators per chart limit | 每图指标上限（Start 3 / Plus 6 / Pro 12 / Ultra ∞） | 没有 | 建议不做：ATAS 收费分级；我们只有每图 64 个图层的技术上限 | [#171] | [ATAS-pricing] |
| 23 | Indicator keeps working during online outages / locked-file warning | 断线保持与文件锁提示（8.0.15） | 没有 | 代码里没有（图表设置、工具条、指标库都没有这项） | [#856] | [CL-15] |


## 4. Drawing objects（绘图对象）

KB "Drawing objects" 文件夹 33 篇 = 1 篇管理 + 32 篇对象文章；其中 Chart Markers 三篇各含多个对象、Long/Short Position 一篇含两个，所以逐个列出共 39 个对象。

我们这边总的情况：图表左侧绘图栏（`src/panels/chart/drawings.ts`、`ChartBody.tsx` 的 DrawingRail）的工具按钮都在，选中后只显示「有图表数据后可绘制 · Esc 取消」，`packages/chart` 里没有任何绘图对象的实现。下表「有入口」= 绘图栏里有这个工具；「绘图栏里没有」= 连入口都没有。

### 4.1 对象

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Trend Line | 趋势线 | 部分 | 绘图栏「线条 · 通道 › 趋势线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；没有键（Alt+T 让给了足迹 Trades）；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1] |
| 2 | Trend angle | 角度线 | 部分 | 绘图栏「线条 · 通道 › 趋势角」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；起点右边写着角度读数（如 23.71º）；磁吸、Shift 约束已有；还没有样式设置、存进工作区 | [#840] | [KB-do-p1] |
| 3 | Vertical Line | 竖线（时间轴标签、未来时间计算，7.0.9） | 部分 | 绘图栏「垂直线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；没有键（Alt+V 让给了足迹 Volume）；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1]; [CL-709] |
| 4 | Horizontal Line | 水平线（可设接近告警；可转入 Smart DOM） | 部分 | 绘图栏「水平线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+H 可选中；图上的价格告警线见 `alert-lines.ts`；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1]; [KB-alerts] |
| 5 | Horizontal Ray | 水平射线（可转入 Smart DOM） | 部分 | 绘图栏「水平射线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+J 可选中；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1]; [CL-15] |
| 6 | Cross Line | 十字线对象 | 部分 | 绘图栏「十字线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+C 可选中；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1] |
| 7 | Fibonacci Retracements ("Fibo") | 斐波回撤（7.0.9 改名 Fibo） | 部分 | 绘图栏「斐波那契 › 斐波那契回撤」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+F 可选中；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1]; [CL-709] |
| 8 | Fibonacci Extensions | 斐波扩展 | 部分 | 绘图栏「斐波那契扩展」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1] |
| 9 | Fibo Fan | 斐波扇形 | 部分 | 绘图栏「斐波那契扇形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p1] |
| 10 | Ruler | 标尺（Leave Ruler on Mouse Release；中键触发） | 没有 | 有入口：「测量 › 标尺」，画不了；没有中键触发 | [#687] | [KB-do-p2]; [KB-visual] |
| 11 | Measure | 测量（可存模板；无 K 区也能算时间，7.0.9） | 部分 | 绘图栏「测量 › 测量」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#687] | [KB-do-p2]; [CL-709] |
| 12 | Channel | 价格通道（7.0.9 可延伸到 DOM Trader 区） | 部分 | 绘图栏「通道」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p2]; [CL-709] |
| 13 | Triangle | 三角形 | 部分 | 绘图栏「形状 › 三角形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p2] |
| 14 | Rectangle | 矩形（精确价格选项；可转入 Smart DOM） | 部分 | 绘图栏「形状 › 矩形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+Shift+R 可选中；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p2]; [CL-15] |
| 15 | Ellipse ("Elipse") | 椭圆 | 部分 | 绘图栏「形状 › 椭圆」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p2] |
| 16 | Anchored VWAP | 锚定 VWAP（偏差带填充 7.0.9；量类型可选 7.0.10） | 部分 | 绘图栏「锚定 VWAP」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+W 可选中；指标里的 VWAP（`vwap-twap`）不能锚定；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p2]; [CL-709]; [CL-7010] |
| 17 | Market profile and TPO | 区间轮廓/TPO（固定/锚定区间；可拖动直方图；TPO 开收标记；Keep selection） | 没有 | 有入口：「区间轮廓与 TPO」，画不了；相关的图型 TPO、指标「可见范围 / 按时段成交量分布」都不能按自选区间画 | [#679] | [KB-do-p2]; [KB-chartwin]; [CL-14] |
| 18 | Dynamic POC | 动态 POC 线 | 没有 | 有入口：「动态 POC」，画不了 | [#679] | [KB-do-p2]; [CL-709] |
| 19 | CVD correlation | CVD 相关性 | 没有 | 有入口：「CVD 相关性」，画不了 | [#927] | [KB-do-p2] |
| 20 | Highlight Y | 价格带高亮（可转入 Smart DOM） | 有 | 绘图栏「标签 · 高亮 › 价格带高亮」：两次单击框出价格带，带子横贯整个绘图区，两条边线在窗格中线上有把手、拖动只改价格；价格轴上标出两条边的价格；选中、Delete 删、Esc 取消 | — | [KB-do-p3]; [CL-15] |
| 21 | Highlight X | 时间带高亮 | 有 | 绘图栏「标签 · 高亮 › 时间带高亮」：两次单击框出时间带，带子竖贯整个绘图区，两条边线有把手、拖动只改时间；选中、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 22 | Chart Marker: Dot | 圆点标记 | 有 | 绘图栏「标记 › 圆点标记」：单击落一个以落点为中心的实心圆点，选中、拖动、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 23 | Chart Marker: Diamond | 菱形标记 | 有 | 绘图栏「标记 › 菱形标记」：单击落一个以落点为中心的实心菱形，选中、拖动、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 24 | Chart Marker: Square | 方块标记 | 有 | 绘图栏「标记 › 方块标记」：单击落一个以落点为中心的实心方块，选中、拖动、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 25 | Chart Marker: Up Arrow | 上箭头 | 有 | 绘图栏「标记 › 上箭头标记」：单击落一个尖端在落点的绿色上箭头，选中、拖动、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 26 | Chart Marker: Down Arrow | 下箭头 | 有 | 绘图栏「标记 › 下箭头标记」：单击落一个尖端在落点的红色下箭头，选中、拖动、Delete 删、Esc 取消 | — | [KB-do-p3] |
| 27 | Chart Marker: Text | 文字 | 没有 | 有入口：「文本 › 文本」，画不了 | [#689] | [KB-do-p3] |
| 28 | Chart Marker: Label | 标签 | 部分 | 绘图栏「标签 · 高亮 › 标签」：单击在落点上方落一个带尾巴的文字框，选中、拖动、Delete 删；文字固定写 Label，还不能改字（等文字编辑，同「文字」行）、颜色字号也还没有设置面板 | [#156] | [KB-do-p3] |
| 29 | Chart Marker: Right Price Label | 右侧价格签 | 有 | 绘图栏「标签 · 高亮 › 右侧价格签」：单击在落点右边落一个写着落点价格的框，尾巴指到落点，选中、拖动（价格跟着变）、Delete 删 | — | [KB-do-p3] |
| 30 | Chart Marker: Left Price Label | 左侧价格签 | 有 | 绘图栏「标签 · 高亮 › 左侧价格签」：单击在落点左边落一个写着落点价格的框，尾巴指到落点，选中、拖动（价格跟着变）、Delete 删 | — | [KB-do-p3] |
| 31 | Long Position | 多头仓位工具（量与风险控制、账户管理、一键反转；全局，7.0.9） | 部分 | 绘图栏「多头仓位」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；账户管理、一键反转要没接；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#833] | [KB-do-p3]; [CL-709] |
| 32 | Short Position | 空头仓位工具（同上） | 部分 | 绘图栏「空头仓位」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#833] | [KB-do-p3]; [CL-709] |
| 33 | ZigZag TPO and Profile | 波段 TPO/轮廓（波段自动建 TPO；相对量/速度/密度三种刻度，8.0.12） | 没有 | 有入口：「ZigZag TPO 与轮廓」，画不了 | [#927] | [KB-do-p3]; [CL-12] |
| 34 | Brush | 画笔（自由手绘，颜色/粗细，8.0.12） | 部分 | 绘图栏「形状」组，按住拖动画；颜色 / 粗细还没有设置界面 | — | [KB-do-p3]; [CL-12] |
| 35 | Elliott Impulse Wave (12345) | 艾略特推动浪 | 部分 | 绘图栏「艾略特波浪」能画推动浪（12345），其余四种同在「形态 · 艾略特」；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#686] | [KB-do-p3] |
| 36 | Elliott Correction Wave (ABC) | 艾略特调整浪 | 部分 | 绘图栏「形态 · 艾略特 › 艾略特修正浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p3] |
| 37 | Elliott Triangle Wave (ABCDE) | 艾略特三角浪 | 部分 | 绘图栏「形态 · 艾略特 › 艾略特三角浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p4] |
| 38 | Elliott Double Combo Wave (WXY) | 艾略特双重组合 | 部分 | 绘图栏「形态 · 艾略特 › 艾略特双重组合浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p4] |
| 39 | Elliott Triple Combo Wave (WXYXZ) | 艾略特三重组合 | 部分 | 绘图栏「形态 · 艾略特 › 艾略特三重组合浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | [KB-do-p4] |

### 4.2 管理功能

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Global | 全局对象（同品种所有图表共享；存入快照） | 部分 | 绘图栏「同步绘图」的布局内 / 全局同步让同品种的图共用全部画图；没有单个绘图的 Global 开关 | [#694] | [KB-domgmt]; [CL-709] |
| 2 | Locked | 锁定 | 没有 | 有入口：绘图栏「锁定全部绘图」按钮（`lockDrawings`），没有绘图可锁 | [#691] | [KB-domgmt] |
| 3 | Hidden | 隐藏 | 没有 | 有入口：绘图栏「隐藏 › 隐藏绘图」、Ctrl+Alt+H；同一菜单的「隐藏指标」是真生效的 | [#691] | [KB-domgmt] |
| 4 | Delete Selected / Delete All | 删除选中/全部 | 没有 | 有入口：绘图栏「清除 › 删除全部绘图」，置灰（0）；图上右键的「删除 N 个绘图」要等绘图画得出来才有 | [#691] | [KB-domgmt] |
| 5 | Select All / Remove Selection | 全选/取消选择 | 没有 | 没有 | [#896] | [KB-domgmt] |
| 6 | Copy All / Copy Selected / Paste | 复制粘贴（7.0.9 可粘贴到下方指标面板） | 没有 | 没有 | [#896] | [KB-domgmt]; [CL-709] |
| 7 | Undo | 撤销 | 有 | 图表 Ctrl+Z 撤销、Ctrl+Y 重做（顶栏也有按钮）：画图、指标、设置的改动，每张图一份历史 | [#696] | [KB-domgmt] |
| 8 | Common visual settings (Color, Style, Width, behind chart) | 通用外观（置于图表之后） | 没有 | 没有对象设置 | [#692] | [KB-domgmt] |
| 9 | Save As Default / Reset / Remove / OK | 设为默认等（对象设置窗按钮） | 没有 | 没有对象设置窗 | [#692] | [KB-domgmt] |
| 10 | Objects List window | 对象列表（Select All、Remove Selection、Delete Selected、Delete All） | 部分 | 图表 › 对象树（Alt+Shift+O）与目录「对象树」面板逐个列出绘图，能隐藏、锁定、删除（#633）；没有全选、批量删除 | [#896] | [KB-domgmt]; [KB-chartwin] |
| 11 | Keep Drawing Mode (Continue Drawing) | 连续绘制（每次点击放置下一个；8.0.13 热键） | 没有 | 有入口：绘图栏「保持绘图模式」按钮、组按钮双击「常驻」，画不了 | [#691] | [KB-quicklines]; [CL-12]; [CL-13] |
| 12 | Drawing Object Timeframes | 对象周期掩码（选择在哪些周期显示；可存模板，8.0.14） | 没有 | 只在对象树空态文字里提到 | [#692] | [KB-quicklines]; [CL-12]; [CL-14] |
| 13 | Drawing object templates | 对象模板（保存粗细/颜色等；最近模板自动套用） | 没有 | 没有 | [#694] | [CL-709]; [KB-quicklines] |
| 14 | Drawing panel (toolbar) | 绘图面板（选择工具、收藏、模板、尺寸 Small/Medium/Large） | 没有 | 有入口：左侧绘图栏（分组悬停展开、收藏星、收起，设置「绘图」页能隐藏），工具画不了；没有模板、没有尺寸 | [#912] | [KB-quicklines] |
| 15 | Favorites quick access toolbar | 收藏快捷条（全局、可拖动、图标大小与宽度可调，8.0.14） | 没有 | 有入口：绘图栏「收藏条」列出收藏的工具，工具画不了；不能拖动、不能调大小 | [#912] | [CL-14] |
| 16 | Drawing on several charts | 跨图绘制（一处选工具，在另一图上画） | 没有 | 没有 | [#926] | [KB-quicklines] |
| 17 | Magnet Sensitivity | 磁吸灵敏度 | 有 | 设置 › 绘图「磁吸范围」（10–100px，默认 50，磁吸选「弱」时能改）：只管绘图的落点和拖锚点，十字线的弱吸附固定 10px 不变；绘图栏「磁吸 关/弱/强」，Shift 临时关、Ctrl 反转 | — | [KB-visual] |
| 18 | Keep Selected Objects / Selection colors | 保持选中/选中色 | 没有 | 没有 | [#896] | [KB-visual] |
| 19 | Auto Transform Horizontal / Vertical Lines | 线自动变换 | 没有 | 没有 | [#896] | [KB-visual] |
| 20 | Grouping | 对象分组（右键菜单或 Drawing Objects 按钮，7.0.9） | 没有 | 没有 | [#896] | [CL-709] |
| 21 | Drag-by-area | 按区域拖动（去掉中心点，8.0.13） | 没有 | 没有 | [#896] | [CL-13] |
| 22 | Transfer global objects to Smart DOM | 全局对象转盘口（Horizontal line、ray、Highlight Y、Rectangle；价上/价下放置，8.0.15） | 没有 | 没有绘图，市场深度上也没有对象层 | [#926] | [CL-15] |
| 23 | Drawing objects in Heatmap (incl. 3D) | 热力图中绘图（Stage 2；3D 可用） | 没有 | 热力图面板没有绘图栏 | [#926] | [CL-X]; [CL-14] |
| 24 | Horizontal price alert line (context menu) | 右键加告警线（7.0.9） | 有 | 图上右键「在 <价> 添加告警…」或 Alt+A → 琥珀色告警虚线，能拖着改价、双击编辑（`ChartBody.tsx`、`alert-lines.ts`） | — | [CL-709] |
| 25 | Alert sound library with preview | 告警音库（8.0.12） | 部分 | 菜单 › 设置 › 声音 能试听「告警」与三种「轻提醒」；音色固定，价格告警只有一种声，不能从音库里选 | [#744] | [CL-12] |
| 26 | Quick-line delete button | 速画线删除钮（悬停/选中显示） | 没有 | 没有 | [#896] | [KB-quicklines] |
| 27 | Drawing hotkeys | 绘图热键（打开绘图窗口等，可改键） | 没有 | 有入口：Alt+H/J/C/F/W、Alt+Shift+R 能选中工具，画不了（Alt+T、Alt+V 让给了足迹内容）；不能改键 | [#698] | [KB-domgmt]; [KB-hotkeys] |
| 28 | Double-click opens clicked object's settings | 双击开对应设置（与指标重叠时，8.0.15） | 没有 | 没有绘图；双击告警线能打开告警编辑 | [#693] | [CL-15] |
| 29 | Drawings survive instrument outages | 断供保留（8.0.15） | 没有 | 没有绘图 | [#897] | [CL-15] |
| 30 | Line thickness scales with DPI | 线宽随 DPI（8.0.14） | 没有 | 没有绘图 | [#897] | [CL-14] |

## 5. Smart DOM（智能盘口）

我们的对应面板是「市场深度」（`src/panels/dom/`），照 OpenMarket 的 Order Book DOM：六列（买单、主动买、价格、主动卖、卖单、Delta）；有能下单的交易所账户时加「我的挂单」列与顶部交易条，在盘口上点价下单、拖单改价、撤单、平仓（#1700）。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Price (column) | 价格列（最新成交与持仓量/方向/均价/盈亏；7.0.9 按最优价算 PnL） | 部分 | 市场深度 › 价格列，买一那行加粗、上下亮线；最新成交那一档左边一条按买卖着色的竖条（`dom-draw.ts`）；有持仓时开仓均价那一档描一圈蓝框、写「多 3」（#1732，证据 e2e/dom-position.spec.ts）；按最优价算 PnL 没有 | [#738] | [KB-cols]; [CL-709] |
| 2 | Bids (column) | 买盘列（Volume / Number of applications / Average volume） | 部分 | 买单列，只有量（币或美元），带热力条；挂单笔数、平均量要逐单数据 | [#164] | [KB-cols] |
| 3 | Asks (column) | 卖盘列（同 Bids） | 部分 | 卖单列，同上 | [#164] | [KB-cols] |
| 4 | Bid/Ask Ladder (column) | 单列买卖梯（Show Unavailable Rows；左键买右键卖） | 部分 | 买卖仍分两列，左键点价下单：点买单列 / 卖单列、或点别的列时按价在市价哪一边定买卖，市价另一侧是止损单（买止损在上、卖止损在下）；没有右键卖、单列梯、Show Unavailable Rows；证据 e2e/dom-trading.spec.ts | [#742] | [KB-cols]; [ATAS-domupd] |
| 5 | My orders | 我的订单（全部活动限价/止损单） | 有 | 盘口「我的挂单」列（有交易账户时出现）：这个账户在这个品种上全部挂着的限价 / 止损单，按档位归行写未成交数量（止损前加 S），买绿卖红；读屏摘要里写「我的挂单」；证据 e2e/dom-trading.spec.ts | [#899] | [KB-cols] |
| 6 | My buy orders | 我的买单（X 钮撤买单） | 有 | 挂单列里买单格最右一截是叉，点它撤这一档的买单；中键或 Ctrl+点某一档撤那一档全部挂单；顶部「撤全部」撤这个品种全部；证据 e2e/dom-trading.spec.ts | [#899] | [KB-cols]; [KB-tfdom] |
| 7 | My sell orders | 我的卖单（X 钮撤卖单） | 有 | 同第 6 行，卖单（挂单列买卖共用一列，按买卖着色） | [#899] | [KB-cols]; [KB-tfdom] |
| 8 | Queue | 排队量（模拟估算，不保证成交顺序；加密缩写 8.0.12） | 没有 | 没做：排队位置显示（前面排了多少单）；接口：逐单（MBO）记录只定义未实现（0044）；回放账户的撮合也不模拟排队（packages/execution/src/matching.ts 按价格穿过与逐笔成交量判断） | [#899] | [KB-cols]; [CL-12] |
| 9 | PNL & Orders | 盈亏与订单（默认 Price and Money） | 部分 | 市场深度「盈亏」列（默认收起）：每一档写在那个价平仓的浮盈（金额，涨跌色）；Price / Ticks 等显示方式与订单没有（#1732）；证据 e2e/dom-position.spec.ts | [#899] | [KB-cols]; [ATAS-domupd] |
| 10 | Latest trade quantity | 最新成交量 | 有 | 「最新成交」列（默认隐藏，设置 › 列打开）：最后一笔成交的量写在它按方向归到的那一档，按买卖着色加粗 | [#164] | [KB-cols] |
| 11 | DOM trader (column) | 盘口下单列（快速下单与管理） | 部分 | 「我的挂单」列加顶部交易条：数量预设（最小量、×2、×5、×10）与数量框（按品种记住）、持仓读数（数量、均价、浮动盈亏）、平仓 / 撤全部 / 反手；拖挂单到另一档改价（OKX 走改单，QMT 撤了重下）；没有 FIFO / LIFO、点最优价市价成交、热键下单；市价另一侧点下止损单，OKX 走条件单（order-algo），挂着可拖动改触发价、可撤（#1702）；证据 e2e/dom-trading.spec.ts | [#899] | [KB-cols] |
| 12 | Histogram profile | 直方轮廓（量/笔数/买卖；直方或数字；X 清空、R 恢复） | 有 | 主动买 / 主动卖两列按价位累计；可按量或笔数，可只画直方或只写数字；清空（Ctrl/Cmd+R）与恢复（R，把清空前的累计加回到清空后新增的上面）都有热键和右键菜单 | [#738] | [KB-cols]; [ATAS-domupd] |
| 13 | Trades | 成交统计列（OI、Volume、Purchases、Sales、Intraspread、Above ask、Below bid；周期可配） | 部分 | 主动买、主动卖、成交量、Delta 比例，价差内、穿卖一、穿买一（后三列默认隐藏，设置 › 列；按成交前的买一卖一判，数据源不给就用成交到达时的盘口）；统计窗口用「成交保留」（秒，0 = 从打开起），清空主动买卖一起清；没有 OI（加密现货没有，永续的 OI 不是逐价位的，#736 定不做） | [#736] | [KB-cols] |
| 14 | Buy Current Trades | 当前买成交（Self-cleaning，2.5s 例外；7.0.9 直方显示） | 有 | 主动买列：设「成交保留」后只算最近那么多秒，旧的按交易所时间自清（照 flowsurface 的 TradeStore 自清算法）；也可随时清空（热键 / 右键 / 工具条） | [#164] | [KB-cols]; [CL-709] |
| 15 | Sell Current Sales | 当前卖成交（同上） | 有 | 主动卖列，同上 | [#164] | [KB-cols] |
| 16 | Depth changes | 挂单增减（Pulling And Stacking / Stacking / Pulling，7.0.10） | 有 | 「挂单增减」列（默认隐藏）：每档从打开或清空起加了多少、撤了多少，三种模式（增减都算 / 只看加单 / 只看撤单）；整本不算，被成交吃掉的也算撤 | [#164] | [KB-cols]; [CL-7010] |
| 17 | Combined Changes + Trades | 变化+成交合并（每价位盘口变化与成交并列，7.0.10） | 有 | 「增减与成交」列（默认隐藏）：左边是挂单净增减（沿用挂单增减的三种模式，减少里扣掉同价位 1 秒内的成交，只算撤单），右边是这一价的成交量；Ctrl/Cmd+Shift+R 一起清空 | [#737] | [CL-7010] |
| 18 | Notes | 笔记列 | 没有 | 没有 | [#879] | [KB-cols] |
| 19 | Liquidity map | 流动性地图（最近挂单、价差、成交历史） | 没有 | DOM 里没有；热力图是单独面板 | [#879] | [KB-cols]; [ATAS-domupd] |
| 20 | Order Flow | 订单流列（可交互缩放 + 新网格） | 没有 | DOM 里没有；图表有 Order Flow 图型 | [#879] | [KB-cols]; [CL-7010] |
| 21 | Footprint (column) | 临时足迹 | 没有 | DOM 里没有；图表有足迹图型 | [#740] | [KB-cols] |
| 22 | Rolling Footprint | 滚动足迹（最近 N 秒） | 没有 | 没有 | [#740] | [KB-cols] |
| 23 | Sessions (column) | 时段列（显示自定义交易时段，8.0.14） | 没有 | 没有 | [#879] | [CL-14] |
| 24 | Column management (Add / Move Up / Move Down / Remove) | 列管理（双击加列） | 有 | 设置 › 列：显隐、上移下移、列宽（`SettingsContent.tsx`）；可选的只有固定六列 | — | [KB-cols] |
| 25 | Toolbar: Instrument ticker | 品种 | 有 | 工具条品种块 | — | [KB-domov] |
| 26 | Toolbar: Scale function | 价格档合并 | 有 | 工具条「价位合并」（`GroupingTool`） | — | [KB-domov]; [KB-scale] |
| 27 | Toolbar: Clone window | 克隆窗口 | 有 | 格子头右键「克隆」（`PaneFrame.tsx`）；不在 DOM 工具条上 | — | [KB-domov] |
| 28 | Toolbar: Layout selection | 布局选择 | 没有 | 没有工作区内多布局 | [#883] | [KB-domov] |
| 29 | Toolbar: Window grouping | 窗口联动组 | 有 | 工具条 Group（A–D） | — | [KB-domov] |
| 30 | Toolbar: Smart DOM settings | 设置 | 有 | 工具条设置 | — | [KB-domov] |
| 31 | Toolbar: Trading panel | 交易面板开关 | 部分 | 盘口顶部交易条一直在（src/panels/dom/DomTradeBar.tsx）；缺：工具条上开关它的按钮 | [#900] | [KB-domov] |
| 32 | Toolbar: Topmost | 置顶 | 没有 | 建议不做：浏览器里没有窗口置顶 | [#171] | [KB-domov] |
| 33 | Toolbar: Trading account | 交易账户（与面板账户同步） | 有 | 交易条的「下单账户」下拉（有多个能下单的账户时出现），选中的账户与下单面板共用（host.setTradeAccount，src/panels/dom/use-dom-trading.ts） | — | [KB-domov]; [KB-domtp] |
| 34 | Toolbar: Fast volume input | 快速数量 | 有 | 交易条数量预设（最小量、×2、×5、×10）与数量框，按品种记住上次数量（src/panels/dom/dom-trading.ts qtyPresets、src/panels/kit/last-qty.ts） | — | [KB-domov] |
| 35 | Toolbar: Flatten | 全平（撤全部单并市价平仓） | 有 | 交易条「平仓」：先撤这个品种的挂单再市价平（网关 close，packages/execution/src/gateway.ts），另有「撤全部」；一键交易关着时先弹确认 | — | [KB-domov]; [KB-tfdom] |
| 36 | Toolbar: Lock trading | 锁定交易（防误点） | 部分 | 交易锁在顶栏（决策记录 0016）；锁着时盘口交易条写明只许减仓并灰掉新单（src/panels/dom/use-dom-trading.ts）；缺：盘口工具条上的锁开关 | [#900] | [KB-domov] |
| 37 | Toolbar: Center | 居中（单个或全部 DOM；双击价格列居中） | 有 | 工具条「回到中间」、右键「回到中间」「全部回到中间」、双击表格回到中间、热键 | [#164] | [KB-domov] |
| 38 | Context menu (Lock trading / Trading Panel / Settings / Clone window / Layouts / Working layers / Module information) | 右键菜单 | 部分 | DOM 表上右键：回到中间、全部回到中间、清空主动买卖、清空挂单增减、复制面板、设置；交易项没接，没有布局、工作层、模块信息 | [#880] | [KB-domov]; [KB-domtp] |
| 39 | One-Click Mode | 一键下单（关闭时弹确认） | 有 | 全局「一键交易」开关（图表设置 › 交易，src/panels/kit/one-tap.ts）：关着时盘口点价下单先弹确认框，打开后点了就发（src/panels/dom/use-dom-trading.ts submit） | — | [KB-domset] |
| 40 | Close Outstanding Orders when position is closed | 平仓撤余单 | 部分 | 交易条「平仓」、「反手」先撤这个品种的挂单（packages/execution/src/gateway.ts close）；括号单一边成交另一边撤；缺：仓位被别的单打平后自动撤余单，也没有这个开关 | [#900] | [KB-domset] |
| 41 | Stop Limit Slippage | 止损限价滑点 | 没有 | 没做：盘口点价只下限价单与止损单（src/panels/dom/dom-orders.ts clickOrder），没有止损限价与滑点参数；下单面板的止损限价单也没有滑点字段 | [#900] | [KB-domset] |
| 42 | Stop as StopLimit | 止损转止损限价 | 没有 | 没做：止损转止损限价的选项（盘口点价下的止损是止损市价） | [#900] | [KB-domset] |
| 43 | Visual: Rows Height / Background / Active Orders Border / Header / Button | 外观设置 | 没有 | 设置只有主题（Ocean / KATANA）与热力灵敏度；行高固定 20px，背景、表头不可调；订单边框、按钮没接 | [#739] | [KB-domset] |
| 44 | Volume Display (Minimize volume values, digits) | 量值缩写 | 有 | 「数字缩写」开关（K / M / B）与「数量小数位」；可切币或美元 | [#164] | [KB-domset] |
| 45 | Auto-Center (interval ≤10h, speed) | 自动居中（偏离 10 tick 自动居中） | 部分 | 没滚过时买一一直停在中间行；滚过之后，买一离中间超过「自动回中」设的行数就自动回中；没有间隔与速度参数 | [#739] | [KB-domset]; [ATAS-domupd] |
| 46 | Center Line (Show / Width / Color) | 中心线 | 有 | 「中心线」开关、粗细（1–5 px）、颜色（留空用主题色），画在中间那一行上沿 | [#164] | [KB-domset] |
| 47 | Update Intervals | 刷新间隔 | 没有 | 跟屏幕刷新画（最高 240 帧，`frame-cap.ts`），不可设 | [#880] | [KB-domset] |
| 48 | Depth Count / Price Digits / Flash Settings / fonts / hover highlight | 其他显示参数 | 没有 | 档数、价格小数位自动；没有闪烁、字体、悬停高亮设置 | [#739] | [ATAS-domupd] |
| 49 | Tooltips toggle | 提示开关（7.0.10） | 没有 | 没有 | [#880] | [CL-7010] |
| 50 | Design mode | 设计模式（按钮尺寸/颜色/文字/位置、列宽/对齐/显隐） | 没有 | 只有设置 › 列的显隐与列宽 | [#880] | [KB-design] |
| 51 | Templates (Load / Reset / Defaults / Add / Save / Delete / Rename / Export / Import) | 盘口模板 | 有 | 工具条模板 + 管理模板窗，九个动作都在（`kit/templates.ts`、`TemplatesDialog.tsx`） | — | [KB-domtpl] |
| 52 | Simple Order Entry | 简单下单（现价下点=Buy Limit、上点=Buy Stop、点最优 Ask=Buy Market） | 部分 | 左键点价挂限价（现价下买、上卖），市价另一侧点是止损单（OKX 走条件单 order-algo，#1702）；没有点最优 Ask 市价成交；证据 e2e/dom-trading.spec.ts | [#900] | [KB-tfdom] |
| 53 | Manual Order Entry | 手动下单（左键 Limit、右键 Stop） | 部分 | 左键点价挂限价（现价下买、上卖），市价另一侧自动下止损单（src/panels/dom/dom-orders.ts clickOrder）；缺：右键下止损（右键是面板菜单） | [#900] | [KB-tfdom] |
| 54 | MKT button | 市价按钮（Bids 列买、Asks 列卖） | 没有 | 没做：盘口交易条上的市价买 / 卖按钮；市价单在下单面板与图上买卖条里有 | [#900] | [KB-tfdom] |
| 55 | Move order (click / Drag & Drop) | 改价（选中后点新价或拖拽） | 有 | 拖「我的挂单」格改价：场所能改单就原地改，不能改单（QMT）就先预检再撤了重下（src/panels/dom/use-dom-trading.ts move） | — | [KB-tfdom] |
| 56 | Cancel by right-click / Cancel All | 撤单 | 有 | 挂单格里的叉撤一档、中键或 Ctrl+点撤一档全部（src/panels/dom/dom-painter.ts）、交易条「撤全部」撤这个品种全部；右键是面板菜单，不撤单 | — | [KB-tfdom] |
| 57 | SL / TP placement mode | 止损止盈放置（悬停行显示 SL/TP 钮） | 没有 | 没做：盘口悬停行的 SL / TP 钮与止盈止损放置模式；盘口交易条只有数量、平仓、撤全部、反手 | [#900] | [KB-tfdom] |
| 58 | Reverse | 反手 | 有 | 交易条「反手」（走仓位动作的确认，一键交易开着直接发，src/panels/dom/DomTradeBar.tsx） | — | [KB-tfdom] |
| 59 | Stop Orders Mode (hold V) | 止损下单模式（按住 V 点击下 Stop） | 部分 | 市价另一侧点击自动下止损单（src/panels/dom/dom-orders.ts clickOrder）；缺：按住 V 点击下止损的模式 | [#900] | [KB-tfdom] |
| 60 | Exit Strategy (SL/TP) in DOM | 盘口出场策略（见第 7 节） | 没有 | 没做：盘口里的出场策略（SL / TP 随单、保本、追踪）；出场见第 7 节 SL/TP 各行 | [#900] | [KB-aes]; [KB-sltp] |
| 61 | Smart DOM Trading panel | 盘口交易面板（Account、Volume、TIF、Route、Order Type、Stop/Limit Price、Order Flags、Cross-Trading Instrument） | 部分 | 交易条有账户、数量与预设、持仓读数（数量、均价、浮动盈亏）、平仓、撤全部、反手；缺：TIF、路由、订单类型选择、止损 / 限价价格框、Order Flags、Cross-Trading 品种 | [#899] | [KB-domtp] |
| 62 | Close All (emergency) | 紧急全平（底栏） | 部分 | 交易条「平仓」只平这个品种；仓位簿分组行与多选可全平（packages/execution/src/gateway.ts flatten）；运行中心「急停」锁交易并撤单，不平仓（packages/service/src/trading/ops.ts estop）；缺：盘口底栏的紧急全平钮 | [#900] | [KB-domtp] |
| 63 | Hotkey: Center Smart DOM | 热键：居中 | 有 | 热键 C（表有焦点时），也在右键菜单里标着 | [#164] | [KB-hotkeys] |
| 64 | Hotkey: Center All Smart DOM Windows | 热键：全部居中 | 有 | 热键 Shift+C，右键「全部回到中间」 | [#164] | [KB-hotkeys] |
| 65 | Hotkey: Clear Current Trades | 热键：清当前成交 | 有 | 热键 Ctrl/Cmd+R 清空主动买卖与最新成交 | [#164] | [KB-hotkeys] |
| 66 | Hotkey: Clear Bid/Ask Current Trades | 热键：清买卖成交 | 有 | 同 65：我们的「当前成交」就是主动买 / 主动卖两列，一个动作清 | [#164] | [KB-hotkeys] |
| 67 | Hotkey: Clear Depth Changes | 热键：清挂单变化 | 有 | 热键 Ctrl/Cmd+Shift+R 清空挂单增减与增减与成交 | [#164] | [KB-hotkeys] |
| 68 | Hotkey: Reset Volume Profile | 热键：重置轮廓 | 有 | 热键 Alt+R（右键菜单也有）：清空主动买卖并丢掉恢复点，之后按 R 恢复不回来 | [#738] | [KB-hotkeys] |
| 69 | Hotkey: Apply Auto Scale | 热键：自动档距（Ctrl/Cmd+A） | 有 | 热键 Ctrl/Cmd+A：价位合并回到自动 | [#164] | [KB-hotkeys] |
| 70 | Hotkey: Change Scale / Large Scale Change | 热键：改档距（Ctrl；Shift+Ctrl） | 有 | Ctrl/Cmd+滚轮换一档，再按 Shift 一次换三档 | [#164] | [KB-hotkeys] |
| 71 | Hotkey: Increase / Decrease Scale | 热键：档距 ±（+ / −） | 有 | 热键 = / −：价位合并加大 / 减小一档 | [#164] | [KB-hotkeys] |
| 72 | Global drawing objects in DOM | 全局对象入盘口（H line、ray、Highlight Y、Rectangle，8.0.15） | 没有 | 没有绘图 | [#926] | [CL-15] |
| 73 | Right-click Bid/Ask stop-order guard | 防右键误下止损（8.0.15） | 没有 | 右键在盘口上是面板菜单、不下单（src/panels/dom/dom-painter.ts 只处理左键点击、中键、Ctrl+点击），没有右键误下止损的路径；没做：这项防护对应的开关 | [#900] | [CL-15] |

## 6. Smart Tape / Bid-Ask Tape / All Prices（成交带与全价位）

对应面板：智能磁带（`src/panels/tape/`）、Bid/Ask Tape（`src/panels/bid-ask-tape/`）、所有价格（`src/panels/all-prices/`）。设置项都核对过有人读（`tape-settings.ts`、`tape-alerts.ts`、各 Body）。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Smart Tape: Time | 时间列（Show Milliseconds） | 有 | 智能磁带 › 时间列；设置「时间显示毫秒」 | — | [KB-tape] |
| 2 | Smart Tape: Price | 价格列（Price Digits） | 有 | 价格列；设置「价格小数位」 | — | [KB-tape] |
| 3 | Smart Tape: + / − (tick direction) | 涨跌 tick（UpTick / DownTick） | 有 | 「+/-」列（默认关），连续涨跌写 +++ / --- | — | [KB-tape] |
| 4 | Smart Tape: Trade Volume | 成交量 | 有 | 数量列，美元或币 | — | [KB-tape] |
| 5 | Smart Tape: Bids | 最优买价 | 有 | 「买一」列（默认关） | — | [KB-tape] |
| 6 | Smart Tape: Asks | 最优卖价 | 有 | 「卖一」列（默认关） | — | [KB-tape] |
| 7 | Smart Tape: Sizes | 成交后买卖量 | 有 | 「挂单量」列（默认关） | — | [KB-tape] |
| 8 | Smart Tape: Avg.Vol. | 平均成交量 | 有 | 「平均量」列（合成那一单平均每笔的量） | — | [KB-tape] |
| 9 | Smart Tape: Buy/Sell Strength Indicator | 买卖力度（Strength Filter，秒） | 有 | 顶行买方强弱条；设置「显示买方强弱」「强弱的半衰期」 | — | [KB-tape] |
| 10 | Toolbar: Instrument switch / Freeze / Instrument grouping / Settings / Window on Top | 工具条（Freeze 暂停成交带） | 部分 | 有品种、冻结、Group、设置（另有清空、方向、最小金额、单位、提醒、模板）；没有置顶（建议不做：浏览器里没有窗口置顶） | [#915] | [KB-tape] |
| 11 | Context menu: Freeze / Working Layers / Settings / Clone Window / Reset | 右键菜单（8.0.15 Reset 清历史留设置） | 部分 | 右键：冻结、清空（Ctrl+R，设置不动）、复制面板、设置；没有工作层 | [#915] | [KB-tape]; [CL-15] |
| 12 | Colors: Background / Alternative Background / Header / Buy / Sell | 配色 | 有 | 设置 › 配色：背景、隔行背景、表头背景、表头文字、买、卖 | — | [KB-tape] |
| 13 | Between Color | 价差内成交色 | 有 | 配色「价差内」 | — | [KB-tape] |
| 14 | Above Ask and Below Bid | 穿价成交色 | 有 | 配色「价差外」 | — | [KB-tape] |
| 15 | Font Size / Row Height / Minimize Volume Values / decimal digits | 字号行高与量缩写 | 有 | 设置 › 文字（字号、行高）、数字格式（数量缩写、小数位） | — | [KB-tape] |
| 16 | Show Previous Level 1 Data | 成交前 L1（显示成交前最优价量） | 有 | 数字格式「显示成交前的买一卖一」 | — | [KB-tape] |
| 17 | Tape Speed Filter / speed indicator color | 成交速度过滤 | 有 | 顶行笔/秒，「速率的统计窗口」可设；「速率变色的阈值」：达到变橙、两倍变跌色，0 不上色 | — | [KB-tape] |
| 18 | Current Best Bid / Best Ask (Show, Color) | 当前最优价行 | 有 | 成交带最上面钉两行：当前卖一、买一的价格与挂单量（设置「显示当前买一卖一」，默认开，颜色跟买卖色；冻结时停住；数据源没有盘口则不显示） | — | [KB-tape] |
| 19 | Show Cumulative Ticks (Tape Mode) | 聚合成交（唯一列出的模式） | 有 | 筛选「累计成交」（同一毫秒同方向连续几笔合一） | — | [KB-tape] |
| 20 | Cumulative Trades Filter (Max / Min Volume) | 聚合量过滤 | 有 | 筛选「累计成交：最小量 / 最大量」 | — | [KB-tape] |
| 21 | Separated Prints Filter | 单笔量区间高亮（仅非聚合时） | 有 | 筛选「单笔高亮：最小量 / 最大量」+ 配色「单笔高亮」 | — | [KB-tape] |
| 22 | Level 1 Filters (Best Bid/Ask) | L1 量过滤 | 有 | 筛选「Level 1 过滤：买一 / 卖一」分开设（主动卖看买一的挂单量，主动买看卖一的；按币，0 不过滤） | — | [KB-tape] |
| 23 | Alerts: Filtration Mode | 告警过滤模式（Cumulative Trade / Bid / Ask / Best Bid / Best Ask / Best Bid/Ask） | 有 | 工具条「提醒」：六种都在，可建多条（`tape-alerts.ts`） | — | [KB-tapealert] |
| 24 | Alerts: Maximum / Minimum Volume | 告警量区间 | 有 | 每条提醒的最小量、最大量 | — | [KB-tapealert] |
| 25 | Alerts: Selection Background Color / Highlight full row | 告警高亮 | 有 | 每条的底色、整行高亮开关 | — | [KB-tapealert] |
| 26 | Alerts: Enable Sound Alert / Sound File | 告警声音（sounds 文件夹） | 部分 | 每条可「响一声」，选低 / 中 / 高三个音高；不能选声音文件 | [#915] | [KB-tapealert] |
| 27 | Templates (Add / Save) | 成交带模板 | 有 | 工具条模板（九个动作） | — | [KB-tape] |
| 28 | Historical mode (via Linked Windows) | 历史模式（图上两点选区间、Esc 重选、←→ 平移） | 没有 | 不能在图上选一段看那段的成交；行情回放时全部图表范围内磁带跟着回放走是另一回事 | [#915] | [KB-histmode] |
| 29 | Real Time mode (Linked Windows) | 实时模式 | 有 | 默认实时；同联动组换品种跟着换 | — | [KB-histmode] |
| 30 | Freeze Feature (plan) | 冻结功能（Plus 起） | 有 | 工具条「冻结」（画面停住、成交照收）；不分资费 | — | [ATAS-pricing] |
| 31 | Bid/Ask Tape: Time | 时间 | 有 | Bid/Ask Tape › 时间列 | — | [KB-batape] |
| 32 | Bid/Ask Tape: Bid | 买价 | 有 | Bid 列 | — | [KB-batape] |
| 33 | Bid/Ask Tape: Ask | 卖价 | 有 | Ask 列 | — | [KB-batape] |
| 34 | Bid/Ask Tape: Delta | 累计 Delta | 有 | Delta 列：表里全部成交的累计 | — | [KB-batape] |
| 35 | Bid/Ask Tape: Bid Trades Size | Bid 成交量 | 有 | 「Bid 成交」列 | — | [KB-batape] |
| 36 | Bid/Ask Tape: Between Trades Size | 价差内成交量 | 有 | 「价差内」列 | — | [KB-batape] |
| 37 | Bid/Ask Tape: Ask Trades Size | Ask 成交量 | 有 | 「Ask 成交」列 | — | [KB-batape] |
| 38 | Bid/Ask Tape toolbar (Linked window / Instruments manager / Freeze / Clone / Layouts / Settings / Topmost) | 工具条 | 部分 | 有 Group、品种、冻结、清空、模板、设置，克隆在右键「复制面板」；没有布局、置顶 | [#915] | [KB-batape] |
| 39 | Bid/Ask Tape: Save to file (CSV) | 导出 CSV | 有 | 右键「导出 CSV」 | — | [KB-batape] |
| 40 | Bid/Ask Tape: Reset (Ctrl+R in X) | 重置（清数据保留列设置，8.0.15） | 有 | 工具条「清空」/ Ctrl+R，清表与 Delta、设置不动 | — | [KB-batape]; [CL-15] |
| 41 | Bid/Ask Tape colors (Background / Buy / Sell / Between / Font size) | 配色 | 有 | 设置配色（背景、买、卖、价差内、价差外）与字号行高 | — | [KB-batape] |
| 42 | All Prices: Volume / Trades / Bid / Ask / Delta columns | 全价位列（列可拖动排序） | 有 | 所有价格 › 价格、成交量、笔数、Bid、Ask、Delta；列顺序在设置 › 列里上移下移（不能拖列头） | — | [KB-allprices] |
| 43 | All Prices: Period | 统计周期（当前/上一 日·周·月·合约，自定义） | 部分 | 今天、本周、本月、昨天、上周、上月、自定义（UTC）；没有「合约」周期（加密永续不到期，建议不做） | [#915] | [KB-allprices] |
| 44 | All Prices: Price Scale | 价格档 | 有 | 工具条 / 设置「价位合并」 | — | [KB-allprices] |
| 45 | All Prices: max-value highlighting | 极值着色（Volume/Trades 最大红；Delta 正负极值绿/红） | 有 | 最大成交量与笔数高亮、Delta 正负极值绿红；另有 Bid / Ask 大的亮小的暗 | — | [KB-allprices] |
| 46 | All Prices: Save to File (CSV) / Reset / Change Instrument / Clone Window / Settings toggle | 右键操作 | 有 | 右键：导出 CSV、重置、复制面板、换品种、设置 | — | [KB-allprices] |
| 47 | All Prices: Linked Window / Layouts / Topmost | 窗口控件 | 部分 | 有联动组；没有布局、置顶 | [#915] | [KB-allprices] |

## 7. Trading（交易）

下单只走唯一的 Execution Gateway 与全局交易锁（决策记录 0016）：Gateway 和回放场所已经有（回放账户、回放到的真实逐笔成交、市价 / 限价 / 止损 / 止损限价、部分成交、括号单、佣金、滑点），顶栏有交易锁和「待确认 N」入口（Agent 提交的订单、台账补录、改面板等动作都在这里等人确认），Agent 只能提交待确认订单；界面上有了回放交易的下单入口（目录「终端 › 下单面板」和「量化 › 回放交易」面板，#253），但只对回放账户；没有券商账户，没有实盘；回放交易的图上也能下单、改单（图例下的买卖条、价格轴边的「+」、右键菜单里平铺的买卖两项、委托线与持仓线、成交箭头，#253）。其余口径同前：自己存的交易台账（手工补录、导入 CSV，决策记录 0014）：目录「表格」组的账户、仓位、订单、交易四张表读它，只记已经发生的事，SL/TP、平仓、撤单的按钮仍是置灰的入口（#253 接上）。其余已有的入口：图上右键菜单里平铺的买卖两项（随价在现价的哪一边：下方买入限价 / 卖出止损，上方卖出限价 / 买入止损；回放交易时可用，别的时候置灰写「没有账户」）；图表工具条「交易面板」（只显示「连接您的交易账户」）、「盘口交易」（ATAS 的 DOM Trader）；图表设置「交易」页（数量、交易面板、盘口交易；`orderQty` 是图上下单的数量，`domTrader` 没人读）；连接窗「交易账户」一块写明实盘账户还没开放（没有置灰按钮，#380）；目录里下单面板、交易日志、风险管理、复制交易是「未实装」卡。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Market order | 市价单 | 部分 | Gateway 能下市价单（回放账户、回放到的真实逐笔成交，决策记录 0016）；下单面板能下市价单（只有回放账户）；Agent 只能提交待确认订单，人在顶栏接受 | [#843] | [KB-tpclass] |
| 2 | Limit order | 限价单 | 部分 | Gateway 能下限价单（挂着等价格穿过，或可立即成交时当 taker）；下单面板能下限价单；图上右键的买卖限价项只对回放账户，别的时候置灰 | [#843] | [KB-tpclass] |
| 3 | Stop order | 止损单 | 部分 | 下单面板能下止损单（触发后变市价单）；图上右键的买卖止损项只对回放账户，别的时候置灰 | [#843] | [KB-tfchart] |
| 4 | Stop Limit order (Stop Mode) | 止损限价单（Stop Mode Stop / Stop Limit；Slippage） | 部分 | Gateway 能下止损限价单（触发后变限价单）、市价与止损有滑点（回放交易面板里设跳数）；下单面板能下止损限价单，只有回放账户 | [#843] | [KB-tradeset]; [KB-domset] |
| 5 | Conditional order | 条件单（Stop Price / Limit Price） | 有 | 下单面板「条件」页签：止损（触发价）、止损限价（触发价加限价，src/panels/order-ticket/OrderTicketBody.tsx）；回放与模拟盘由网关撮合，OKX 走条件单接口 order-algo（packages/service/src/exchanges/okx/trade/rest.ts）；QMT 只收限价单 | — | [KB-domtp] |
| 6 | OCO | 二选一单（客户端或服务端维持） | 部分 | 括号单里止盈止损二选一（一边成交另一边撤），做在回放场所里；没有任意两张单的 OCO，没有界面入口 | [#843] | [KB-tfchart]; [KB-tpclass] |
| 7 | TIF: Day | 当日有效 | 没有 | 没做：「当日有效」；有效期只有 GTC、IOC、FOK、post_only（packages/execution/src/types.ts Tif） | [#843] | [KB-tpclass] |
| 8 | TIF: GTC | 撤销前有效 | 有 | 所有场所都支持，是默认有效期（packages/execution/src/types.ts） | — | [KB-tpclass] |
| 9 | TIF: FOK | 全成或撤（Replay 支持 FOK，7.0.9） | 部分 | OKX 模拟盘账户有（下单面板「更多设置」选有效期，场所声明见 packages/service/src/exchanges/okx/trade/venue.ts tifs）；缺：回放、模拟盘、QMT 账户只有 GTC | [#843] | [KB-tpclass]; [CL-709] |
| 10 | TIF: IOC | 即成余撤 | 部分 | OKX 模拟盘账户有（同 FOK）；缺：回放、模拟盘、QMT 账户只有 GTC | [#843] | [KB-tpclass] |
| 11 | GTD (Binance futures limits) | 指定日有效（7.0.9 连接器项） | 没有 | 没做：指定日有效；有效期里没有 GTD（packages/execution/src/types.ts Tif） | [#843] | [CL-709] |
| 12 | Order Flags: Reduce-Only | 只减仓（热键切换/临时激活 C） | 没有 | 没做：下单请求与面板里的「只减仓」开关（OrderRequest 没有这个字段）；网关只在平仓、保护单出场、交易锁锁着时自己判只减仓（packages/execution/src/gateway.ts） | [#843] | [KB-tpcrypto]; [KB-thk] |
| 13 | Order Flags: Post-Only | 只做 maker | 部分 | OKX 模拟盘账户的有效期里有「只做 maker」post_only（下单面板「更多设置」）；缺：回放、模拟盘、QMT 账户没有 | [#843] | [KB-tpcrypto]; [KB-thk] |
| 14 | Order Flags: Close On Trigger | 触发即平 | 没有 | 没做：条件单的「触发即平」标志（OKX 条件单参数只带 reduceOnly，packages/service/src/exchanges/okx/trade/rest.ts） | [#843] | [KB-tpcrypto] |
| 15 | Stop Price Mode (Last / Mark / Index) | 触发价来源（加密条件单） | 没有 | 没做：触发价来源的选择；OKX 条件单固定按最新价（triggerPxType 为 last，packages/service/src/exchanges/okx/trade/rest.ts），回放与模拟盘按逐笔成交价 | [#843] | [KB-tpcrypto] |
| 16 | Margin mode (Cross / Isolated) | 保证金模式（热键 Change margin mode） | 有 | 下单面板头的「全仓 / 逐仓」点开调杠杆弹层改模式（src/panels/order-ticket/LeverageDialog.tsx），网关校验（有持仓或挂单时拒，packages/execution/src/gateway.ts setMarginMode）；OKX 下单按它带 tdMode（okx/trade/venue.ts）；永续才有 | — | [KB-tpcrypto]; [KB-thk] |
| 17 | Leverage control | 杠杆 | 部分 | 弹层改杠杆，网关校验并重算保证金与强平价（packages/execution/src/gateway.ts changeMargin、margin.ts），回放与模拟盘账户按它算；缺：OKX 账户只改本机记的杠杆，不发到 OKX（okx/trade 里没有 set-leverage），实际杠杆以 OKX 账户设置为准 | [#844] | [KB-tpcrypto] |
| 18 | Volume currency / Percent mode | 数量单位（基础/计价货币、账户百分比） | 有 | 数量单位下拉（永续：张、币、名义价值、保证金；现货：币、名义价值）与按可用保证金或余额的 5 档百分比滑块（src/panels/order-ticket/QtyBlock.tsx、src/panels/kit/order-ticket-qty.ts） | — | [KB-tpcrypto]; [KB-domtp] |
| 19 | Balance / Available Funds | 余额/可用（加密面板） | 有 | 下单面板估算块写下单后的可用保证金（src/panels/order-ticket/TicketEstimate.tsx），账户表有余额与可用：OKX 账户取交易所账户快照（packages/service/src/exchanges/okx/account），回放与模拟盘账户由台账算；手工与导入账户写「—」 | — | [KB-tpcrypto] |
| 20 | Trading panel: Account Selector / Connections button | 账户选择 | 有 | 下单面板「下单账户」下拉（多于一个账户时出现）与「连接交易账户」按钮（src/panels/order-ticket/OrderTicketBody.tsx） | — | [KB-tpclass] |
| 21 | Trading panel: Qty + saved volumes | 数量与预设（Volume presets 1–5） | 部分 | 数量框带 − / +，每个品种记住上次数量（src/panels/kit/last-qty.ts），5 档百分比滑块；盘口交易条有 4 个固定预设（最小量、×2、×5、×10）；缺：可自定义的 5 个数量预设（Volume presets 1–5） | [#844] | [KB-tpclass]; [KB-thk] |
| 22 | Buy Market / Sell Market | 市价买/卖 | 有 | 下单面板「市价」页签 + 买入 / 卖出（src/panels/order-ticket/OrderTicketBody.tsx）；图上买卖条也有市价买 / 卖（src/panels/chart/ChartTradeBar.tsx，回放与模拟盘账户） | — | [KB-tpclass] |
| 23 | Buy Ask / Sell Ask | 挂卖一价（最优 Ask 限价） | 没有 | 没做：一键按最优卖价（Ask）挂限价的按钮；下单面板限价单要自己填价，盘口点价可挂任意一档 | [#844] | [KB-tpclass] |
| 24 | Buy Bid / Sell Bid | 挂买一价（最优 Bid 限价） | 没有 | 没做：一键按最优买价（Bid）挂限价的按钮；同上 | [#844] | [KB-tpclass] |
| 25 | Cancel Bids / Cancel Asks / Cancel All | 按方向撤单 | 有 | 右键图上的委托线或仓位线：撤全部买单、撤全部卖单、撤全部挂单（这个品种）；Gateway 的 cancelAll 可按方向、类型过滤（#1732）；证据 e2e/chart-cancel-breakeven.spec.ts | [#901] | [KB-tpclass] |
| 26 | Reverse | 反手 | 部分 | Gateway 有反手（平掉再反向开同样多）；仓位簿右键「反手」可用（回放账户，一句确认）；图上、DOM 的入口没有 | [#901] | [KB-tpclass] |
| 27 | Close | 平仓（可同时撤单） | 部分 | Gateway 有平仓（先撤这个品种的挂单，再市价平）与全平；仓位簿行尾 ✕、右键、分组行都能平（回放账户），确认可用「一键交易」关掉；图上的平仓还没有 | [#901] | [KB-tpclass] |
| 28 | PnL display (money / percent / ticks / hidden) | 盈亏显示切换（点击循环） | 有 | 图上持仓线的盈亏有「金额 / 跳数 / 百分比 / 隐藏」四个选项（百分比 = 价差 ÷ 开仓均价，空头取反）；点仓位标签依次循环（#1732）；证据 e2e/chart-position-settings.spec.ts | [#844] | [KB-tpclass] |
| 29 | Flat / Position Size / Entry | 持仓与均价 | 有 | 下单面板底部「仓位」一行：多 / 空、数量、均价、浮动盈亏（src/panels/order-ticket/OrderTicketBody.tsx）；盘口交易条与图上仓位线也有 | — | [KB-tpclass] |
| 30 | Breakeven button | 保本按钮 | 有 | 右键图上仓位线、仓位簿行「保本（止损移到开仓价）」，保护框里止损旁「设为开仓价」；只是手动一次，不是自动保本（#1732）；证据 e2e/chart-cancel-breakeven.spec.ts、e2e/position-protect.spec.ts | [#845] | [KB-tpclass] |
| 31 | Route / T+ Limit / Order Flags (connector) | 路由等（美股路由） | 没有 | 没做：美股券商下单通道与路由（Alpaca 只接了行情，没有交易接口，packages/service/src/exchanges/alpaca/index.ts 文件头）；A 股的 T+1、涨跌停由网关按规则判（packages/execution/src/ashare-rules.ts，QMT 与模拟盘），不用路由字段 | [#844] | [KB-tpclass] |
| 32 | Pending orders; Chase and Pullback settings | 追价与回撤设置（7.0.9 交易面板） | 没有 | 没做：追价与回撤设置（下单面板、网关都没有） | [#844] | [CL-709] |
| 33 | Trading from Chart toggle | 图上交易开关（按住 Space 临时启用；T 开面板） | 部分 | 图表工具条与菜单有「交易面板」开关（src/panels/chart/spec.tsx），只管仓位线显隐与连账户提示条；买卖条、委托线在有可下单账户时一直在；缺：按住 Space 临时启用、T 键开面板 | [#842] | [KB-tpclass]; [KB-tpcrypto] |
| 34 | Trading From Chart Mode: Auto-Detection | 自动识别（按点击价与键判方向/类型） | 部分 | 右键菜单两项随指针价在现价哪一边自动给买入限价 / 卖出止损或卖出限价 / 买入止损（src/panels/chart/trade-menu.ts）；缺：点击直接下单 | [#842] | [KB-tradeset] |
| 35 | Trading From Chart Mode: "Lclick: Buy. Rclick: Sell" | 左买右卖 | 没有 | 没做：图上点击下单模式（左键买、右键卖）；现在只能右键菜单里挑 | [#842] | [KB-tradeset] |
| 36 | Chart Trader: left-click Limit / right-click Stop | 图上点击下单（Bid 下左键 Buy Limit；Ask 上右键 Buy Stop 等） | 部分 | 图上交易所账户的挂单线可拖动改价（标签条显示放在新价的预估盈亏）、点线上 ✕ 撤单，持仓线 ✕ 平仓、⇅ 反手；没有在图上点击直接下单（回放交易的「+」菜单与右键菜单照旧），持仓线不能往外拖出止盈止损（OKX 不支持给已有持仓单独加）；证据 e2e/dom-trading.spec.ts | [#842] | [KB-tfchart] |
| 37 | Drag order label to move | 拖签改价 | 有 | 拖委托线改价走改单，标签条写新价的预估盈亏（src/panels/chart/TradeOverlay.tsx、trade-actions.ts moveLine，回放、模拟盘与可交易的交易所账户；后复权时不能拖）；QMT 这类不能原地改单的场所，图上拖线没有撤了重下的退路（盘口拖挂单有） | — | [KB-tfchart] |
| 38 | X on order / position label | 签上撤单/平仓 | 有 | 委托线 ✕ 撤单、持仓线 ✕ 平仓、⇅ 反手（src/panels/chart/TradeOverlay.tsx、trade-overlay.ts）；一键交易关着时先弹确认 | — | [KB-tfchart] |
| 39 | Context-menu pending orders | 右键菜单下单（关图上交易时） | 部分 | 回放交易时图上右键菜单里的买卖两项能在指针那一价挂限价或止损单（方向随价：现价下方买入限价 / 卖出止损，上方卖出限价 / 买入止损；数量用图头数量框）；没有回放交易时置灰写「没有账户」 | [#842] | [KB-tfchart] |
| 40 | Cursor tooltip (order type preview) | 下单类型提示 | 没有 | 没做：光标旁的下单类型预览 | [#842] | [KB-tfchart] |
| 41 | Trading Settings: Trades (Visibility / Size / Buy / Sell Color) | 图上成交显示（Visible / Hidden / Visible When Trading Panel Is Enabled） | 部分 | 设置 › 交易有成交标记、成交标签两个开关与成交账户范围（src/panels/chart/spec.tsx）；缺：箭头大小、买卖颜色、「开着交易面板时显示」 | [#841] | [KB-tradeset] |
| 42 | Trading Settings: Orders (Visibility / Offset / colors) | 图上订单显示 | 部分 | 图上委托线按账户范围画（设置 › 交易 › 成交与委托账户），拖线改价、✕ 撤单；缺：委托线显隐、标签偏移、颜色设置 | [#841] | [KB-tradeset] |
| 43 | Trading Settings: Position (Visibility / Offset / colors / PnL colors) | 图上持仓显示 | 有 | 设置 › 交易：仓位线（显示 / 隐藏 / 开着交易面板时显示）、仓位标签偏移（像素）、仓位线颜色、标签底色、盈利色、亏损色（留空跟主题；名字块的字色按底色自动取可读的，不单设 Text Color）（#1732）；证据 e2e/chart-position-settings.spec.ts | [#841] | [KB-tradeset] |
| 44 | Unified trading panel settings | 交易面板设置统一（Chart / SmartDOM / Heatmap 共用，8.0.15） | 部分 | 交易账户、一键交易开关、每品种上次数量在下单面板、盘口、图上共用（src/panels/kit/last-qty.ts、host.setTradeAccount）；缺：一个统一的交易面板设置页，图上数量框 orderQty 另存 | [#842] | [CL-15] |
| 45 | SL/TP: Simple mode | 简单出场（TIF；SL/TP 以 ticks / % / price） | 部分 | 括号单的止盈止损按价格（Gateway 请求里的 takeProfit、stopLoss），入场成交后才生效；下单面板「出场」里各一个开关按价格填（回放账户）；没有 ticks、百分比 | [#845] | [KB-sltp]; [KB-aes] |
| 46 | SL/TP: Multi-Level mode | 多级出场（Volume Type Absolute / Percentage；Exit Levels） | 没有 | 没做：多级出场（每级数量与价位，绝对或百分比）；括号单只有一个止盈、一个止损 | [#845] | [KB-sltp] |
| 47 | SL/TP: Breakeven (+ Offset) | 保本移损（需 SL；仅 Simple） | 没有 | 没做：价格走到阈值自动把止损移到开仓价（加偏移）；手动保本一次已有（第 30 行） | [#845] | [KB-sltp] |
| 48 | SL/TP: Trailing Stop / Trailing Step | 移动止损（需 SL；仅 Simple） | 没有 | 没做：移动止损（Trailing Stop / Step）；网关与场所里没有追踪逻辑（packages/execution/src 下没有） | [#845] | [KB-sltp] |
| 49 | SL/TP: Watch Mode | 观察模式（手动改保护单后进入） | 没有 | 没做：手动改保护单后进入观察模式的逻辑 | [#845] | [KB-sltp]; [KB-aes] |
| 50 | Set Stop-Loss / Set Take-Profit / Set Breakeven | 手动设损/盈/保本（热键 F / J / H） | 部分 | 仓位簿「保护仓位…」框设止盈止损（src/panels/positions/ProtectDialog.tsx）、保护框里止损旁「设为开仓价」、图上从仓位线往外拖出止盈止损、右键「保本」；缺：F / J / H 热键 | [#845] | [KB-sltp]; [KB-thk] |
| 51 | SL/TP templates | 出场模板（Simple 与 Multi-level，激活即重发，8.0.14） | 没有 | 没做：出场模板（Simple 与 Multi-level，激活即重发） | [#845] | [KB-sltp]; [CL-14] |
| 52 | SL/TP error actions (Restart / Re-place Orders / Disable) | 出错处理 | 没有 | 没做：保护单出错时的重启、重新下单、停用处理 | [#845] | [KB-sltp]; [KB-aes] |
| 53 | Automatic Protective Orders (pre-entry SL/TP) | 开仓前保护单（Chart Trader 直接配 SL/TP，8.0.12） | 部分 | 下单请求可带止盈止损，随入场单一起提交（回放场所）；持仓后能从图上持仓线往外拖出止盈止损；开仓前在图上预先配置没有 | [#845] | [CL-12]; [ATAS-8012] |
| 54 | Auto Cancel | 随仓撤单（平仓/反手时自动撤单，7.0.9） | 部分 | 平仓、反手时 Gateway 先撤这个品种的挂单；做成选项没有 | [#845] | [CL-709] |
| 55 | SL/TP PnL markers & immediate-execution warning | 保护单盈亏标记（7.0.9） | 部分 | 止盈止损线上写成交在那个价上的盈亏（设置 › 交易 › 止盈止损盈亏显示，src/panels/chart/TradeOverlay.tsx 的 project）；缺：会立即成交的提醒 | [#845] | [CL-709] |
| 56 | Skip SL/TP confirmations / Do Not Show Warnings / Skip Confirmations in Tables | 跳过确认 | 部分 | 全局「一键交易」开关管下单面板、盘口、仓位簿平仓与反手的确认（src/panels/kit/one-tap.ts）；缺：分开的「跳过止盈止损确认」「不再显示警告」「表格里跳过确认」 | [#845] | [CL-709]; [KB-common] |
| 57 | Lock trading (+ status indicator) | 锁定交易（7.0.9 状态指示） | 有 | 顶栏的交易锁开关与状态灯（决策记录 0016）：锁上时下单、改单、撤单、平仓、反手、接受待确认订单全拒；ATAS 具体拦哪些读不到，选了更安全的做法，待核对 | — | [KB-domov]; [CL-709] |
| 58 | Privacy mode | 隐私模式（隐藏余额/盈亏/佣金；X 账户表头开关） | 有 | 账户表工具条的眼睛：金额遮成圆点，复制与导出的也是遮住的 | — | [CL-709]; [CL-15]; [KB-tpclass] |
| 59 | Close warning with active trades/orders | 退出持仓提醒（X 8.0.15） | 没有 | 没做：退出时有持仓或挂单的提醒（src 里没有 beforeunload 处理） | [#845] | [CL-15] |
| 60 | Trading from Main Window (Orders / Positions tabs) | 主窗口交易（改撤 Limit/Stop、平仓） | 部分 | 仓位表平仓、反手、全平可用（src/panels/positions/PositionsBody.tsx）；订单表行内可撤单（src/panels/orders/OrdersBody.tsx）；缺：在订单表里改价（改价在图上拖线、盘口拖挂单） | [#901] | [KB-tradingmain] |
| 61 | Trading Activity: selective cancel/close or close all | 交易活动批量操作（8.0.12） | 部分 | 目录里没有交易活动表；仓位簿分组行 / 多选的平仓 = 全平已有；批量撤单没有 | [#901] | [CL-12] |
| 62 | Risk Management: columns (Account / Status / Response / Daily P&L / Trades / Cons. Losses / Reset In) | 风控主表 | 部分 | 风险管理面板每个账户一段限额表：限额、使用度条、当前值、触发动作、状态，另有倒计时（src/panels/loss-limits/AccountSection.tsx）；风险看板按格看（src/panels/risk-board）；缺：ATAS 那样一个账户一行、日盈亏 / 笔数 / 连亏 / 重置倒计时并排的总表 | [#933] | [KB-risk] |
| 63 | Risk Management: statuses (Active / Blocked / Target / No RMS) | 风控状态 | 有 | 限额状态正常 / 接近 / 越限，账户被限额锁住时写锁定（src/panels/ledger-tables/loss-limits-model.ts lockText）；日盈上限到线同样锁（对应 Target）；不经网关的账户标「只显示、拦不住」（对应 No RMS） | — | [KB-risk] |
| 64 | Risk Management: Loss Limit | 日亏损上限 | 部分 | Gateway 已按账户拦（只回放账户经网关；口径含手续费，隔夜浮动不计）；目录「表格 › 风险管理」里设 | [#933] | [KB-risk] |
| 65 | Risk Management: Profit Target | 日盈利目标 | 部分 | 日盈上限：越限同样锁（ATAS 叫目标）；目录「表格 › 风险管理」里设 | [#933] | [KB-risk] |
| 66 | Risk Management: Include commissions | 计入佣金 | 有 | 日亏一律按净值（含手续费），不提供开关 | — | [KB-risk] |
| 67 | Risk Management: Max Trades per Day | 日最大笔数 | 部分 | Gateway 已按「开仓成交的委托数」拦；目录「表格 › 风险管理」里设 | [#933] | [KB-risk] |
| 68 | Risk Management: Consecutive Losses Limit + Loss Threshold | 连亏上限 | 部分 | Gateway 已拦；一次平仓算一笔，亏损达阈值才算一次亏；目录「表格 › 风险管理」里设 | [#933] | [KB-risk] |
| 69 | Risk Management: Reset Time (CT) | 日重置时间 | 没有 | 日界线固定为时钟 0 点，不可设（决策记录 0021） | [#933] | [KB-risk] |
| 70 | Risk Management: Response Notification Only / Reduce Only | 触限动作（Reduce Only 禁开/加仓） | 部分 | 只许减仓与锁定（锁定也放行平仓与撤单）已接入 Gateway；仅通知也有；目录「表格 › 风险管理」里设 | [#933] | [KB-risk] |
| 71 | Risk Management: Settings change modes (AnyTime / Passphrase When Blocked / Disabled When Blocked) | 改设置锁（纪律口令） | 不做 | 不做口令；放宽限额有 24 小时冷却加二次确认，收紧立即生效（决策记录 0021） | [#338] | [KB-risk] |
| 72 | Risk Management: Immediate Block / Protection Mode warnings | 风控警告 | 部分 | 越限时新单被拒并写明是哪条限额（packages/execution/src/risk-guard.ts），接近线时面板里标「接近」；缺：ATAS 那样的 Immediate Block / Protection Mode 弹出警告 | [#933] | [KB-risk] |
| 73 | Risk Management: View Event Log | 风控事件日志 | 有 | 风险管理面板「触发历史」对话框：时间、账户、限额、当时值、动作、解除时间（src/panels/loss-limits/HistoryDialog.tsx；只在这台电脑的浏览器里留最近 500 条） | — | [KB-risk] |
| 74 | Risk Manager asset limits | 风控资产数（Plus 6 / Pro 20 / Ultra ∞） | 没有 | 没有分档：风控不限账户或品种个数（无收费分级）；这行是 Claude 建议不做，用户未逐条定，归 #171（2026-10-26 的不做决定只覆盖 OpenMarket 表那 33 行） | [#171] | [ATAS-pricing] |
| 75 | Cross-Trading | 交叉交易（看主合约下微型合约；PnL 按交易合约 tick；CFD 支持 8.0.14） | 没有 | 没做：交叉交易（看主合约、下微型合约）与期货合约；加密永续没有大小合约配对 | [#934] | [KB-cross]; [CL-14] |
| 76 | Cross-Trading pairs (19) | 交叉配对表（ES→MES、NQ→MNQ 等 19 对） | 没有 | 没做：期货合约配对表（ES→MES、NQ→MNQ 等 19 对）；接口：期货品种见第 3 节 Forward Curve 行（definition 的 expiration 已能表达，场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所） | [#934] | [KB-cross] |
| 77 | Cross-Trading volume memory per CFD/micro/standard | 分合约记忆数量（8.0.15） | 没有 | 没做：交叉交易（第 75 行）；分合约记忆数量无从谈起 | [#934] | [CL-15] |
| 78 | Following Manager: Provider / Followers | 跟单组（+/Delete 钮；开始/停止） | 没有 | 有入口：目录「复制交易」是未实装卡；没做：跟单组与启停（跟单逻辑没做，网关与多账户已有） | [#934] | [KB-follow] |
| 79 | Following Manager: Positions mode | 跟持仓（市价跟随） | 没有 | 没做：跟持仓（Provider 持仓变动 → Followers 市价跟随）；跟单逻辑没做（第 78 行） | [#934] | [KB-follow] |
| 80 | Following Manager: Orders mode | 跟委托（下/改/撤同步） | 没有 | 没做：跟委托（下、改、撤同步）；跟单逻辑没做（第 78 行） | [#934] | [KB-follow] |
| 81 | Following Manager: Notifications / Manual Confirmation | 通知/人工确认 | 没有 | 没做：跟单的通知与人工确认；跟单逻辑没做（第 78 行） | [#934] | [KB-follow] |
| 82 | Following Manager: Ratio (integer) | 数量倍数（8.0.15 改整数） | 没有 | 没做：数量倍数；跟单逻辑没做（第 78 行） | [#934] | [KB-follow]; [CL-15] |
| 83 | Following Manager: Reverse (inverse copying) | 反向跟单（7.0.9） | 没有 | 没做：反向跟单；跟单逻辑没做（第 78 行） | [#934] | [KB-follow]; [CL-709] |
| 84 | Following Manager: multiple providers per follower | 多来源跟单（7.0.9） | 没有 | 没做：多来源跟单；跟单逻辑没做（第 78 行） | [#934] | [CL-709] |
| 85 | Trading Commissions (Unified / per-instrument) | 佣金设置（单边填写；PnL 含费） | 部分 | 回放账户开时设佣金（按成交额的比例加每单位固定额），写进每笔成交的费用；按品种分别设置没有 | [#902] | [KB-comm] |
| 86 | Chart Strategies (C# ChartStrategy) | 图表策略（Strategies 文件夹；参数经 API；策略表启停钮） | 部分 | 运行中心「实例」表：外部引擎（Nautilus）的下单策略实例，下单经网关，有启停、参数、额度（src/panels/run-center/InstancesView.tsx、packages/execution/src/engine-intake.ts）；回测面板与脚本策略只做研究、不实盘；缺：图上嵌入的策略与内置策略（#932） | [#932] | [KB-strat]; [CL-709] |
| 87 | Trading hotkeys: Buy/Sell Market | 热键：市价（Up/Down 或 W/S） | 没有 | 没做：市价买卖热键；现有交易热键只有平仓、反手、撤单（src/hotkeys/hotkey-table.ts） | [#901] | [KB-thk]; [KB-hotkeys] |
| 88 | Trading hotkeys: Buy/Sell Ask, Buy/Sell Bid | 热键：挂单（A / D） | 没有 | 没做：挂买一 / 卖一的热键（也缺对应的一键挂单，第 23、24 行） | [#901] | [KB-thk] |
| 89 | Trading hotkeys: Cancel all / limit / stop / Asks / Bids | 热键：撤单（E / Z / X） | 部分 | 图有焦点、在回放交易里：E 撤全部、Z 撤限价、X 撤止损（含止损限价），快捷键表「交易」组可改（#1732）；Cancel Asks / Bids 没有默认键，没加；证据 e2e/chart-trade-hotkeys.spec.ts | [#901] | [KB-thk] |
| 90 | Trading hotkeys: Close Position / Reverse | 热键：平仓/反手（Q / R） | 有 | 图有焦点、在回放交易里：Q 平仓、R 反手，走和按钮同一个确认（一键交易开着直接发），可改键（#1732）；证据 e2e/chart-trade-hotkeys.spec.ts | [#901] | [KB-thk] |
| 91 | Trading hotkeys: Volume Presets 1–5 / increase / decrease size | 热键：数量（8.0.13 增减仓位热键） | 没有 | 没做：数量预设与增减仓位热键（数量预设本身只有盘口的 4 个固定档） | [#901] | [KB-thk]; [CL-13] |
| 92 | Hotkey: close all positions & cancel all orders across accounts | 热键：全账户清仓（8.0.13） | 没有 | 没做：全账户清仓并撤单的热键；全平在仓位簿里点（gateway flatten） | [#901] | [CL-13] |
| 93 | DOM Trader trading (L-click buy / R-click sell / V stop / FIFO-LIFO PnL) | DOM Trader 交易 | 部分 | 盘口「我的挂单」列：左键点价下单、拖改价、撤单，交易条有持仓盈亏、平仓、反手（src/panels/dom/）；缺：右键卖、按住 V 下止损、FIFO / LIFO 盈亏口径 | [#900] | [KB-domtrader] |
| 94 | ATAS SIM / Crypto Sim accounts (reset, starting balance) | 模拟账户（7.0.9 可设起始资金） | 部分 | 回放账户（决策记录 0016）：起始资金、佣金、滑点可设，成交写台账；ATAS SIM 账户本身（重置等）没有 | [#902] | [KB-atassim]; [KB-cryptosim]; [CL-709] |

## 8. Market Replay; Statistics / Trading Journal（回放与交易统计）

回放对应图表工具条上的回放按钮与底部控制条（`src/panels/chart/ReplayBar.tsx` 等，照 TradingView 的 Bar Replay，#251）与 `src/connections/replay.ts`：点图上一根 K 线、选日期或随机 K 线定起点（UTC），模拟市场按 ×1–×60 一步一步重放；范围选「单图」只有这张图走，选「全部图表」时模拟市场上的所有面板跟着走。统计与交易日志对应「交易日志」面板（`src/panels/journal/`，目录「表格」组）：数据是交易台账（决策记录 0014）里的成交，手工补录、Agent 补录（人工接受后才进统计）、CSV 导入都落在同一份（补录、导入、待确认的对话框与交易表共用）；还没有券商实时账户，所以没有实时模式。指标口径见[交易日志用户文档](../user/trading-journal.md)。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Data mode: Generated ticks and the DOM | 全生成数据（最快，深度不限） | 不做 | 生成的逐笔与盘口会让磁带、足迹显示假成交（决策记录 0005）；没有逐笔的那段只在撮合里按 K 线估算成交，面板不显示合成数据，界面标「按 K 线估算」（0032） | [#163] | [ATAS-replay] |
| 2 | Data mode: Ticks + generated DOM | 真实逐笔+生成盘口 | 部分 | 真实逐笔有（币安、OKX 的历史逐笔，能取多久看交易所，见第 3 行）；缺：生成盘口，产品底线不画假数据（决策记录 0005，第 1 行同理） | [#173] | [ATAS-replay] |
| 3 | Data mode: Ticks + DOM | 真实逐笔+L2（最精确） | 部分 | 回放模拟市场的逐笔 + 盘口，币安、OKX 的真实历史逐笔（逐笔能取多久看交易所，选日期时写明）；交易所不提供盘口历史，回放里盘口显示不支持 | [#877] | [ATAS-replay] |
| 4 | Playback speed x1–x1000 | 回放倍速 | 有 | ×1、×2、×5、×10、×30、×60、×100、×300、×1000（`REPLAY_SPEEDS`）；×100 以上只给秒级的回放周期（每秒最多走 1 小时市场时间，再快逐笔会被跳过、回放撮合漏单），周期换大了速度自动退到 ×60 | [#163] | [ATAS-replay] |
| 5 | Pause / fast-forward / slow down | 暂停与快慢 | 有 | 回放控制条：播放 / 暂停、前进一根、随时换速度与回放周期 | — | [ATAS-replay] |
| 6 | Up to 20 instruments simultaneously | 多品种同步 | 有 | 回放整个模拟市场，所有品种同一时钟走，不限个数；范围选「全部图表」时各图同步 | — | [ATAS-replay] |
| 7 | Any footprint / non-standard timeframes / indicators / heatmaps in replay | 全分析工具可用 | 部分 | 图表（含非时间柱里能回放的、指标）；范围「全部图表」时市场深度、磁带、热力图也跟回放时刻走；足迹、TPO、Renko、Range、Line break、Kagi、P&F 图型不支持回放（照 TradingView）；回放时图表不显示 K 线倒计时 | [#877] | [ATAS-replay] |
| 8 | Replay Account + statistics | 回放账户（回放交易进统计；T 键开 Chart Trader） | 部分 | 「回放交易」面板：开始回放前设初始资金、佣金，每次回放交易在台账里建一个「回放」账户；成交进交易日志，面板里有概览、绩效、交易分析、风险比率、交易列表五页，统计与交易日志同一套算法。图上有买卖条、「+」菜单、右键菜单、委托线与持仓线可下单改单（#253）；没有 T 键开关的 Chart Trader | [#902] | [ATAS-replay-blog] |
| 9 | Reimagined Replay (compact control strip) | 紧凑控制条（可放屏幕任意处，Classic 8.0.15） | 部分 | 控制条在发起回放那张图的底部（照 TradingView），不能浮动、不能放到别处 | [#877] | [CL-15] |
| 10 | Module picker (Chart / Smart DOM / Smart Tape / Heatmap) | 首次选模块（再选品种） | 没有 | 建议不做：范围选「全部图表」时所有面板一起跟着走，不用先选模块 | [#171] | [CL-15] |
| 11 | Playback modes Bar / Period / Date | 步进模式 | 部分 | 只有按日期时刻起播（Date）；没有按柱、按时段步进 | [#878] | [CL-15] |
| 12 | Progress bar navigation | 进度条 | 部分 | 有进度条（起点到现在），只显示，不能拖动跳转 | [#878] | [CL-15] |
| 13 | Replay in ATAS X (standard view) | X 中回放（8.0.15） | 有 | 回放就在主界面里，面板照常布局 | — | [CL-15] |
| 14 | Cross-trading in replay | 回放交叉交易（8.0.15） | 部分 | 回放里能下单了（下单面板、回放交易面板），但一个回放账户只交易发起回放那张图的品种；ATAS 的 cross-trading 具体指什么：待核对 | [#902] | [CL-15] |
| 15 | Open Interest streaming in replay | 回放 OI 流（8.0.15） | 部分 | 持仓量按柱已有（币安约 1 个月、OKX 最近 1440 条，再加本机累积，packages/service/src/exchanges/derivatives-store.ts），图上持仓量指标读柱；缺：回放里逐笔推进的持仓量流（回放时柱上的持仓量是否随回放时刻截断：待核对） | [#903] | [CL-15] |
| 16 | Historical status in chart header | 标题历史状态（8.0.15） | 有 | 图表状态区写「回放 · 暂停 / ×速度」，指上去看回放时刻 UTC，跟随回放的每张图都有 | — | [CL-15] |
| 17 | Connection settings locked during replay | 回放锁连接（8.0.15；8.0.14 回放中禁换品种） | 没有 | 建议不做：回放源独立于实时连接，回放中换品种、开关连接都不影响回放 | [#171] | [CL-15]; [CL-14] |
| 18 | Loop playback | 循环播放（8.0.12） | 没有 | 放到追上现在就停 | [#878] | [CL-12] |
| 19 | Replay time zone selection | 回放时区（8.0.12） | 有 | 回放起点的输入与读数都按这张图的时区（跟随全局显示时区 / 交易所 / UTC / 本地），输入框旁写明时区名；回放交易面板里的时刻同一个时区（#193） | [#163] | [CL-12] |
| 20 | Replay templates | 回放模板（7.0.10 回放中用模板；8.0.13 图表段存为回放模板） | 有 | 回放控制条「模板」存下这一段（品种、周期、起点、回放周期、速度、单图 / 全部图表）；从模板「从头开始」换回模板的设置、暂停在起点。模板跟账户走，不属于工作区；回放中照常能用图表模板（右键「模板 ▸」）。ATAS 模板里具体存哪些项没读到原文，待核对 | [#163] | [CL-7010]; [CL-13] |
| 21 | Drawing tools during replay | 回放中绘图（7.0.9） | 没有 | 没有绘图 | [#897] | [CL-709] |
| 22 | Alerts routed via AlertManager in fast replay | 快放告警限流（8.0.14） | 部分 | 价格告警回放时不判断（只看实时）；磁带提醒在回放成交上照常高亮，同一音高 0.4 秒内只响一次 | [#877] | [CL-14] |
| 23 | Trading statistics: RealTime / History modes | 实时/历史模式（History：时间/账户/品种 + Load） | 部分 | 交易日志面板的过滤行：时段（全部、今天、7 天、30 天、3 月、1 年、自定义起止日）、账户、品种、剧本，选好立即算；没有实时 / 历史两种模式与 Load 按钮（台账里的成交一直在） | [#890] | [KB-stats] |
| 24 | Statistics metrics (17) | 统计指标（Total trades、PnL、回撤、Recovery/Profit factor、盈亏笔数与金额、交易日、佣金） | 部分 | 统计页五张卡与「高级统计」（按一笔算：空仓到空仓，只算已平的笔，与回放报告同一口径，#579）：净盈亏、笔数、胜率、盈亏比、均盈 / 均亏、最大回撤（金额，不含浮动）、恢复系数、最好 / 最差一笔、盈利天数、佣金合计、夏普、日均笔数、平均持仓时长、最多连赢 / 连亏、活跃周期、最后交易日；没有百分比回撤，不含浮动盈亏 | [#890] | [KB-stats] |
| 25 | Journal tab (columns) | 交易明细（开平仓时间/价/量、PnL、Profit Ticks、Comment） | 有 | 日志页（`src/panels/journal/`）：一行一次开仓配一次平仓——账户、品种、开仓时间 / 价、方向与数量、平仓时间 / 价、盈亏（跳）、盈亏、佣金、净盈亏、备注（格子里直接改）、剧本（下拉选）；缺开仓数据的行整行高亮；点列头按开仓 / 平仓时间、盈亏排序。按一笔看另有「交易」页：进出场时间与均价、持仓时长、净盈亏、最大浮盈 / 最大浮亏（照 TradingView 交易列表的 Run-up / Drawdown）、复盘状态、剧本、错误类型；「在图上看」把工作区主图摆到这一笔并标成交 | — | [KB-stats] |
| 26 | Equity tab | 权益曲线 | 部分 | 统计页「绩效曲线」：累计净盈亏（按平仓日）与每日净盈亏两种；只含已平仓盈亏，不含浮动盈亏与出入金 | [#890] | [KB-stats] |
| 27 | Orders tab (columns) | 历史委托（Direction、Type、Fill/Trigger Price、State、OCO、Id 等） | 部分 | 委托页：账户、品种、交易所、方向（含类型）、价格（限价 / 触发价）、数量、状态、时间、备注；没有 OCO、Id 列，界面里也不能新建委托（台账里的委托来自 Agent 或导入） | [#890] | [KB-stats] |
| 28 | Execution tab (columns) | 历史成交 | 有 | 成交页（通用表，跟交易表同一套列）：账户、品种、交易所、方向、数量、价格、时间、成交号、委托号；右键「删除」（点两下才删）；Agent 补录的待确认成交不在表里，在面板顶上的提示与对话框里 | — | [KB-stats] |
| 29 | New execution (manual add) | 手工补录（Account、Instrument、Time、Direction、Price、Volume） | 有 | 补录成交对话框（工具条与成交页空态的「补录成交…」，跟交易表共用同一个）：账户（可当场新建）、品种（台账里没有就填规格）、时间（本地）、方向、价格、数量，另有手续费；「补录并继续」连着录 | — | [KB-stats]; [KB-journal] |
| 30 | Export statistics (Excel) / CSV export from orders | 导出（7.0.10 CSV） | 部分 | 工具条「导出成交 CSV」：当前过滤条件下的成交，用台账的 CSV 格式（时间 UTC，能原样导回）；导入走交易表的「导入 CSV…」预览对话框；没有统计的 Excel 导出 | [#890] | [KB-stats]; [CL-7010] |
| 31 | Recalculate statistics | 重算 | 有 | 统计随台账的每次改动现算，没有也不需要「重算」按钮 | — | [KB-stats]; [KB-journal] |
| 32 | Clear database | 清库 | 部分 | 工具条「数据」菜单里的「重置台账…」（跟交易表同一个对话框：先导出或明确放弃才能重置）；重置的是整个台账，不只是统计 | [#890] | [KB-stats]; [KB-journal] |
| 33 | Trading Journal: Statistics tab | 统计页（Net PnL、Win Rate、PF、均盈亏、回撤、Sharpe 等） | 有 | 统计页顶上五张卡（净盈亏、胜率、盈亏比、平均盈 / 亏、最大回撤）与下面的「高级统计」（夏普按日净盈亏算，年化天数在设置里改，默认 252） | — | [KB-journal] |
| 34 | Trading Journal: Trading Calendar + daily notes | 交易日历（日 PnL、笔数、胜率；盈亏日着色） | 部分 | 交易日历：月网格，每天的净盈亏与笔数、盈利着绿亏损着红，每周一行汇总（净盈亏、有交易的天数），能前后翻月；日格里没有胜率，没有每日备注 | [#890] | [KB-journal] |
| 35 | Trading Journal: Journal tab (comments, playbooks, incomplete rows) | 日志页（含佣金、PnL ticks；缺数据行高亮） | 有 | 同第 25 行：备注、剧本都能在格子里改，缺开仓数据的行高亮，顶上标出「N 笔缺开仓数据，没进统计」 | — | [KB-journal] |
| 36 | Trading Journal: Playbooks | 交易剧本（每剧本 Net PnL、Win Rate、笔数、PF、均盈亏） | 有 | 剧本页：新建 / 改 / 删（图标、名称、说明），每个剧本一行——净盈亏、胜率、笔数、盈亏比、平均盈 / 亏；没挂剧本的成交归「没有剧本」一行；删剧本时挂着它的成交变回没有剧本 | — | [KB-journal] |
| 37 | Trading Journal: Orders / Executions tabs | 原始委托/成交（用于核对） | 部分 | 成交页对得上；委托页缺的见第 27 行 | [#890] | [KB-journal] |
| 38 | Filters: Period presets / Account / Instrument / Playbook | 过滤（All、Today、7/30 天、3 月、年、Custom） | 有 | 过滤行：时段（全部 / 今天 / 7 天 / 30 天 / 3 个月 / 1 年 / 自定义）、起止日期、账户、品种、剧本（含「没有剧本」）；区间按显示时区（菜单 › 设置 › 时区，默认本地）的日历日算 | — | [KB-journal] |
| 39 | Charts: cumulative PnL / equity, daily PnL, profitable vs losing days | 统计图 | 部分 | 统计页有累计与每日净盈亏曲线；盈利天数与亏损天数只以数字写在高级统计里，没有画图 | [#890] | [KB-journal] |
| 40 | Breakdown by day / instrument / account / trading time / playbook | 维度分析 | 部分 | 按日（日历）、按品种、按小时（平仓的本地小时）、按星期、按剧本、按错误类型都有；没有按账户拆分（账户是过滤项；币种不同的账户分开看，不换算） | [#890] | [KB-journal] |
| 41 | Volume distribution by instrument, hour and weekday | 量分布（X 8.0.14.602 按品种拆分） | 部分 | 按品种的成交额占比有（开仓与平仓两边，同一币种内）；小时、星期两张图画的是净盈亏，不是成交量 | [#890] | [ATAS-journal]; [CL-X] |
| 42 | Remove accounts from statistics list | 移除账户（8.0.13） | 部分 | 过滤行能选账户；台账可归档账户（归档的不进日志与统计），面板里没有归档入口 | [#890] | [CL-13] |
| 43 | Online Statistics for ATAS sim | 网页统计（网站查看/分享/重置） | 没有 | 没做：网页统计（网站查看、分享、重置）；这是 ATAS 自家网站的功能，没有对应服务；统计在交易日志面板里本地看；建议不做 | [#902] | [KB-simstats] |

## 9. Heatmap module（热力图模块）

对应「Heatmap」面板（`src/panels/heatmap/`，WebGL2，2D 与 3D）。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Heatmap background (resting limit orders) | 挂单热力背景（饱和度=挂单密度） | 有 | Heatmap › 热力；上 / 下截断百分位决定显示哪些挂单、哪些取最热色 | — | [KB-heatmap] |
| 2 | GPU rendering 600+ FPS | GPU 渲染（X "2.5x improved responsiveness"） | 有 | WebGL2 画、在画图 Worker 里画，最高 240 帧（浏览器不支持 WebGL2 时如实报错） | — | [KB-heatmap]; [ATAS-heatmap] |
| 3 | 3D mode | 3D 模式（8.0.14 绘图可用于 3D） | 有 | 工具条「2D / 3D」：挂单立成地形，拖动环绕、滚轮推拉、右拖平移、双击复位；3D 里没有绘图 | — | [KB-heatmap]; [CL-X]; [CL-14] |
| 4 | Color palettes (20+) | 配色方案 | 有 | 21 套色板（冷到热、单色系、分叉三组，含 ATAS 原色；后加 Inferno、Cividis、Turbo、Thermal、Haline、Ice） | — | [KB-heatmap]; [ATAS-heatmap] |
| 5 | Volume bubbles | 成交气泡（大小=量，颜色=主动方向） | 有 | 气泡页：显示、大小、聚合、大小按成交量或 Delta、扇形或只用多的一边 | — | [KB-heatmap] |
| 6 | Stop bubbles | 止损触发气泡（需 MBO + Stops Tracker，8.0.15） | 没有 | 没做：止损泡泡（Stops Tracker 的热力图叠加）；Stops Tracker 没做（见指标表 Stops Tracker 行），接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单 | [#172] | [KB-heatmap]; [CL-15] |
| 7 | DOM bars (right of price axis) | 盘口横条 | 有 | 叠加页「盘口条」 | — | [KB-heatmap] |
| 8 | Current price line | 现价线 | 有 | 叠加页「最新成交价线」（默认开）：横贯热力区的虚线加价格轴上同价的标签；买一 / 卖一线与红绿标签仍在「买一卖一」 | — | [KB-heatmap] |
| 9 | Volume indicator (Total / Asks / Bids / ticks) | 量柱（按 delta 着色） | 有 | 叠加页「成交量显示」：总量 / 买卖分开 / 只看主动买 / 只看主动卖 / 笔数；「按 Delta 着色」让总量与笔数那一根柱按买卖之差的正负着色 | — | [KB-heatmap] |
| 10 | CVD indicator | CVD | 有 | 叠加页「CVD」（默认关）：成交量条上面一条阶梯折线，累计主动买减主动卖，从面板拿到的第一笔成交起算，左上角标最新读数；图表指标库里的 `heat-cvd` 仍只有目录 | — | [KB-heatmap]; [CL-X] |
| 11 | Indicators catalog (standalone Indicators window) | 指标目录（CVD、Market Pressure、Price Change、OHLC Plus、Value Area） | 没有 | 有入口：图表指标库「热力」分类六个（`heat-*`）只有目录；热力图面板没有指标窗 | [#863] | [CL-X]; [CL-14] |
| 12 | MBO Bundle in Heatmap | MBO 叠加（Icebergs/Stops/Sweeps；Display Mode Chart/Panel） | 没有 | 没做：热力图里叠 Icebergs / Stops / Sweeps（MBO Bundle）；这三个指标没做（指标表 3.7 节），接口：mbo 记录只定义、没有源实现（0044 写明套件不测、能力声明里写它会被判不合格），标准里只有聚合盘口 mbp-1 / mbp-10 与 x-book-delta，用户接不进逐单 | [#173] | [CL-15]; [KB-heatmap] |
| 13 | Crypto overlays (Aggregated Liquidations, Coinglass OI) | 加密叠加 | 没有 | 热力图没有叠加；强平数据模拟市场有（成交与强平面板在用），OI 历史没接 | [#916] | [KB-heatmap] |
| 14 | Price-axis synchronization (Perfect Sync) | 价格轴联动（与 Footprint/DOM 同价位范围） | 没有 | 没有 | [#881] | [KB-heatmap]; [ATAS-heatmap] |
| 15 | Chart & SmartDOM axis linking | 图表/DOM 轴联（Stage 1 起） | 没有 | 图表与图表之间的价格轴联动已有（见 2.114）；图表与热力图、SmartDOM 之间没有 | [#881] | [CL-X] |
| 16 | Automatic history recording | 自动历史录制（Stage 2） | 部分 | 打开时从数据源补最近 15 分钟盘口，开着时持续记；关掉面板就没了，不跨会话 | [#916] | [CL-X] |
| 17 | History depth by plan | 历史天数（Start 1 / Plus 2 / Pro 7 天 / Ultra 1 月） | 部分 | 固定回填 15 分钟（`HISTORY_MS`）+ 打开后的；建议不做资费分档 | [#171] | [ATAS-tariff] |
| 18 | Stocks and dxFeed (incl. delay) support | 股票/dxFeed（Stage 2） | 有 | 热力图读数据源的盘口深度（src/panels/heatmap/HeatmapBody.tsx 经 feed.subscribeDepth，没有深度的源写原因，不画假数据）；深度走标准接口 x-book-delta / mbp-10（0044），任何源都能供，数据用户自接；内置的美股 Alpaca 只给买一卖一（packages/service/src/exchanges/alpaca/depth.ts）；dxFeed 这类厂商的接入按通用接入判，见第 12 节 3 行 | — | [CL-X] |
| 19 | Futures & crypto support | 期货/加密（Binance/Bybit/OKX 自动 L2） | 部分 | 币安现货与永续的真实 L2 有（快照加差量，#325）；Bybit、OKX 没有 | [#916] | [CL-X]; [ATAS-heatmap] |
| 20 | Drawing tools (global, draggable toolbar) | 绘图工具（可在部分关联窗显示，8.0.14） | 没有 | 热力图面板没有绘图栏 | [#926] | [CL-X]; [CL-14] |
| 21 | Settings templates | 设置模板 | 有 | 工具条模板（九个动作） | — | [CL-X] |
| 22 | Price scale zoom | 价格轴缩放（Zoom/depth 调节） | 有 | 价格轴上滚轮或拖动缩放价格（每档像素） | — | [CL-X]; [KB-heatmap] |
| 23 | Magnifier tool (Ctrl) | 放大镜 | 没有 | 没有；与「Magnifier Mode」是同一个功能，一起做 | [#161] | [CL-X] |
| 24 | 1-nanosecond data precision | 纳秒精度 | 没有 | 时间到毫秒；建议不做：精度由数据源决定，加密交易所给的是毫秒 | [#171] | [CL-X] |
| 25 | RAM optimization / long-session optimization | 长时运行优化 | 部分 | 成交与历史格子有容量上限、画图在 Worker 里；没做过长时跑的专门优化与验证 | [#916] | [CL-X] |
| 26 | Fullscreen (screenshot / help / settings kept) | 全屏（8.0.15） | 部分 | 面板菜单「最大化」/ 双击头部占满工作区，工具条保留；不是浏览器全屏 | [#916] | [CL-15] |
| 27 | Hotkey section (toggle Heatmap, Best Price) | 热力图热键区（8.0.15） | 有 | 热力图面板有焦点时 Alt+H 开关热力、Alt+B 开关买一卖一（快捷键表的「热力图」分类，设置里可改键） | — | [CL-15] |
| 28 | Mouse scrolling | 鼠标滚动（8.0.15） | 有 | 滚轮缩放时间，Shift+滚轮平移时间（往下滚看更新的，滚回「现在」就重新跟随），拖动平移 | — | [CL-15] |
| 29 | Automatic current-price tracking | 自动跟踪现价（8.0.15） | 有 | 跟随实时时中间价走出中间一半就平滑带回（`heatmap-viewport.ts`）；「回到实时」/ 双击回到实时 | — | [CL-15] |
| 30 | Trading from Heatmap (unified trading panel, volume hotkeys) | 热力图交易（8.0.15） | 没有 | 没做：热力图面板没有下单交互（src/panels/heatmap 不接执行网关）；盘口与图上已能下单 | [#842] | [CL-15] |
| 31 | Heatmap rendering settings | 渲染设置（Video adapter、FPS cap mode、Manual FPS cap、Startup levels） | 没有 | 帧率内部固定最高 240，不可设；建议不做显卡选择 | [#171] | [KB-common] |
| 32 | Delay indicator colors | 延迟指示颜色（8.0.14） | 没有 | 没有延迟指示 | [#746] | [CL-14] |
| 33 | Multi-module workspace | 组合工作区（与 Smart DOM、Smart Tape、footprint、Watchlist、widgets 同窗） | 有 | 工作区分格，热力图与市场深度、磁带、图表、自选并排 | — | [KB-heatmap] |
| 34 | Heatmap inside DOM Trader / DOM Levels | 内嵌热力（DOM Trader Liquidity Map；DOM levels 指标） | 没有 | 有入口：图表「订单簿热力层」开关与 Alt+Shift+H（`heatmapLayer` 没人读）、指标「盘口价位」（`dom-levels`）只有目录 | [#838] | [KB-heatmap]; [KB-domtrader] |

## 10. Alerts（告警）

对应：价格告警（`src/panels/kit/alerts.ts`、`src/workspace/alert-monitor.ts`、`src/shell/AlertDialog.tsx`、`AlertToasts.tsx`）、告警面板（`src/panels/alerts/`）、磁带提醒（`tape-alerts.ts`）、提示音（`alert-sound.ts`、菜单 › 声音）。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Smart Tape alerts | 成交带告警（6 种 Filtration Mode + 量区间 + 高亮 + 声音） | 有 | 智能磁带「提醒」：六种模式、量区间、底色 / 整行、三个音高；告警面板第三页汇总所有磁带提醒 | — | [KB-tapealert] |
| 2 | Indicator alerts (Alerts tab) | 指标告警（Order Flow Indicator、Cluster Search、Dynamic Levels、Big Trades、RTIndicator 等） | 没有 | 指标没有告警页 | [#743] | [KB-alerts]; [KB-indset] |
| 3 | Cluster Statistics alerts (14 metrics) | 统计行告警 | 没有 | 集群统计指标有，没有告警 | [#743] | [KB-clstat] |
| 4 | Adaptive Big Trades alerts | 自适应大单告警（8.0.14） | 没有 | 自适应大单只有目录 | [#743] | [CL-14] |
| 5 | Delta reversal alerts / Delta Turnaround new-bar-only | Delta 告警（7.0.9） | 没有 | Delta 有算法，没有告警；Delta Turnaround 只有目录 | [#743] | [CL-709] |
| 6 | MA/band indicator alerts (Keltner, T3, TEMA, WMA, Std Dev Bands) | 均线通道告警（7.0.9） | 没有 | 没有 | [#743] | [CL-709] |
| 7 | Market Profile VAH/VAL/POC alerts | 轮廓水平告警（8.0.14） | 没有 | 成交量分布有价值区与 POC，没有告警 | [#743] | [CL-14] |
| 8 | MBO Icebergs: Alert Filled Volume | 冰山成交告警 | 没有 | 没做：冰山成交量告警；冰山追踪指标没做（见指标表 Icebergs Tracker 行），接口：mbo 只定义未实现（0044）；启发式检测要不要做见 #1784 | [#1784] | [KB-mbo] |
| 9 | Order Book Alerts (indicator) | 盘口告警（见 3.2 节） | 没有 | 没有 | [#895] | [KB-obalerts] |
| 10 | Horizontal Line approximation alert | 接近水平线告警（Approximation alert → Use alert；Approximation filter tick） | 没有 | 没有绘图；价格告警只有上穿 / 下穿，没有「接近 N tick」 | [#876] | [KB-alerts] |
| 11 | Horizontal price alert line from context menu | 右键告警线（7.0.9；官网称 On-Chart Levels） | 有 | 图上右键「在 <价> 添加告警…」、Alt+A；告警线可拖改价、双击编辑 | — | [CL-709]; [ATAS-alerts] |
| 12 | Widget sound alerts | 小组件声音告警（DOM Pressure 阈值、Market Pressure 压力/失衡、Price Change 阈值） | 没有 | 这三个小组件我们没有；成交与强平面板有新行提示音（另一回事） | [#864] | [KB-domp]; [KB-mp]; [KB-pc] |
| 13 | Risk Management notifications | 风控通知（Notification Only 模式） | 部分 | 限额动作可选「仅通知」（packages/execution/src/risk/types.ts LimitAction notify），接近与越限在风险管理面板和风险看板里标出；缺：弹出通知与告警路由推送（监控事件里没有账户限额事件，packages/service/src/monitor/events.ts） | [#933] | [KB-risk] |
| 14 | Platform event sounds | 平台事件音（连/断服务器、账户、Order Placed/Filled/Stop Filled/Cancelled/Modified/Rejected） | 部分 | 数据源连上（断开后恢复）、数据源断开、本机服务断开有声音，10 秒内的抖动只响一次；账户连 / 断等账户接入，订单类声音在事件表里登记了、等交易接入 | [#744] | [KB-sound] |
| 15 | Data delay notifications | 延迟告警（Warning/Critical Latency、Notification Level/Period、NTP Server） | 没有 | 没有 | [#746] | [KB-common] |
| 16 | Channel: audio signal | 声音 | 有 | 价格告警「叮咚」、磁带提醒轻提醒；顶栏喇叭一键静音 | — | [KB-alerts] |
| 17 | Channel: Alerts window | 告警窗口（Home → Alerts） | 有 | 告警面板（菜单 › 告警，在当前格子里打开）：列表、状态筛选、触发记录、磁带提醒汇总 | — | [KB-alerts] |
| 18 | Channel: Telegram | Telegram | 有 | 告警路由的 Telegram 渠道（运行中心「告警路由」，packages/service/src/alerts/webhook.ts 的 telegram 预设）；价格告警在服务里判定（packages/service/src/monitor/service.ts），页面关着也推 | — | [KB-alerts]; [ATAS-alerts] |
| 19 | Channel: Webhooks | Webhook（指标信号外发；多条件合并、时间窗内合并，7.0.10） | 部分 | 通用 JSON、飞书、Discord、Telegram 四种 Webhook 渠道，失败重试 2 次，同类事件 10 秒内合并成一条（packages/service/src/alerts/router.ts）；缺：指标信号外发，现在的事件源只有价格告警与监控事件 | [#733] | [KB-webhooks]; [CL-7010] |
| 20 | Webhook targets: Discord / personal servers / n8n | Webhook 目标 | 有 | Discord 预设与通用 JSON 渠道（地址可指自建服务、n8n 的 webhook），地址存本机保险箱（packages/service/src/alerts/store.ts） | — | [ATAS-alerts] |
| 21 | Desktop notifications (Show / Duration / Max. Count / Position) | 桌面通知（8.0.12 左右侧、一键清除） | 有 | 触发时弹页内提示框（每个标签页都弹），两条以上有「全部关掉」；可开系统通知、可关自动收起（#535）；设置 › 告警可设显示时长（3–60 秒）、最多同时几条（1–10，超出的最旧一条先收起）、位置（右下 / 左下 / 右上 / 左上，比 ATAS 的左右多上下；#747） | [#747] | [KB-common]; [CL-12] |
| 22 | Email alerts (discontinued) | 邮件（已停） | 没有 | 建议不做：ATAS 已停用 | [#171] | [KB-alerts] |
| 23 | Limitation: no alerts when ATAS closed / PC asleep | 关机不触发 | 有 | 同样的限制：只在页面开着时按逐笔判断（多个标签页只一个判断）；服务端判断没接 | — | [KB-alerts] |

## 11. Workspace / layouts / templates / linking / hotkeys / settings / instruments / screenshots / ATAS X shell

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Workspace: Load / Add / Save / Delete / Rename / Copy | 工作区操作 | 有 | 菜单 › 工作区 › 直接列出工作区、点击切换、每行可在新窗口打开；后面是「工作区管理…」：加载、添加、保存；顶栏标签右键：重命名、关闭、克隆（`MainMenu.tsx`、`WorkspaceMenu.tsx`、`App.tsx`） | — | [KB-ws] |
| 2 | Workspace: Edit (without opening) / Workspace editor | 离线编辑（X 中 Workspace Editor 在登录窗） | 没有 | 工作区管理只能看列表，不能不打开就改 | [#887] | [KB-ws]; [CL-15] |
| 3 | Workspace: Export / Import (.ws) | 导入导出（文件夹或界面导入） | 有 | 工作区管理「导出…」「导入…」（JSON 文件） | — | [KB-ws]; [KB-wsimport] |
| 4 | Load at launch / Save and close | 启动加载/关时保存（X 记住并预选上次工作区） | 有 | 每次改动自动存本机；重开回到上次的工作区（`router.tsx`） | — | [KB-ws]; [CL-15] |
| 5 | Save workspace hotkey / choose target workspace | 保存工作区（7.0.9 热键；8.0.12 默认名含日期时间） | 没有 | 没有保存热键、不能另存到别的工作区；建议不做：已经每次改动自动存 | [#171] | [CL-709]; [CL-12] |
| 6 | Layouts (Add / Clone / switch via Select Layouts panel) | 布局（8.0.15 窗口更紧凑） | 部分 | 工作区标签相当于布局：添加、克隆、⌘1–9 / Ctrl+Tab 切换、拖动排序；没有工作区里的多套布局 | [#883] | [KB-layout]; [CL-15] |
| 7 | Working layers (Load / Add / Delete / Rename / Clone / Up / Down) | 工作层 | 没有 | 没有 | [#883] | [KB-layout] |
| 8 | Universal layer | 通用层（跨所有层可见） | 没有 | 没有 | [#883] | [KB-layout] |
| 9 | Windows arranging (merge / dock left-right-top-bottom / tabs) | 窗口合并停靠（Classic） | 有 | 分格可拖分隔条；按住面板标题或格子底部的标签拖到别的格子：边上（离边 ≤25%）拆成两格各一半，中间并成标签，落点有预览块、Esc 取消、松手后格子弹簧滑到位（`pane-drag.ts`、`movePanel` 动作，Agent 也能调）；最大化、关闭其他 | — | [KB-arrange] |
| 10 | Tab architecture (ATAS X) | 标签页架构（任意数量图表与 widget） | 有 | 最多 8 个工作区标签、每个 16 格，格子里可叠多个面板标签；有上限 | — | [ATAS-X] |
| 11 | Windows Linking (color groups) | 颜色联动组（同步品种；Chart、Smart DOM、Smart Tape、Bid/Ask Tape、All Prices、Heatmap、Forward Curve、Options Board） | 有 | 每个面板工具条 Group：A–D 四组，组内同步品种，可选同步周期 | — | [KB-link] |
| 12 | Link Price Axis | 价格轴联动（见 2.114） | 部分 | 图表之间已联（见 2.114）；热力图、SmartDOM 不参与，没有 Display Price Panel | [#881] | [KB-lpa] |
| 13 | Instruments Manager: Favorites / All / Info tabs | 合约管理器（搜索、加收藏、点开图表） | 部分 | 品种搜索：分类页签、交易所与产品筛选、右栏列出各交易所合约；资产列表每行一颗星收藏 / 取消，「只看收藏」只列收藏的资产（账户级 symbolFavorites，Agent 经 `symbolFavorite` 也能改）；收藏的是资产不分交易所；没有 Favorites / All / Info 分页与信息页 | [#885] | [KB-instr] |
| 14 | Instrument search by ID / load unlisted instruments | 按 ID 搜索（8.0.15；CQG 从首字母） | 没有 | 只搜数据源目录里有的；目录里没有的品种标「无此品种」 | [#885] | [CL-15] |
| 15 | Search ranking / wrong-layout tolerance / dynamic category filter | 搜索优化（8.0.14） | 部分 | 有按匹配度再按 24h 成交额排序、分类与交易所筛选（`searchInstruments`）；没有错键盘布局容错 | [#885] | [CL-14] |
| 16 | Symbol Info panel | 合约信息（8.0.13） | 没有 | 没有 | [#700] | [CL-13] |
| 17 | Single Stock Futures (SSF) | 个股期货（8.0.15） | 没有 | 没做：个股期货品种（期货目录、到期与展期，同 2.31 与 #2253）；接口：definition 的期货类别与 expiration 已能表达，场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#173] | [CL-15] |
| 18 | Hotkeys: Global category | 全局热键（模块/布局/回放/告警/工作区；X 8.0.14.602 加 Global 与 Screenshot 类） | 部分 | 有 ⌘/Ctrl+1–9、Ctrl+Tab 切工作区；全应用的键收在一张表里（动作、中文名、分类、范围、默认键）；菜单 › 设置 › 快捷键按分类列出全部，能改键、清除、恢复默认，撞键时提示并不存，改过的跟账户走；没有模块、布局、回放、告警的全局热键 | [#884] | [KB-hotkeys]; [CL-X] |
| 19 | Hotkeys: Trading category | 交易热键（第 7 节） | 部分 | 快捷键表「交易」组有平仓、反手、撤全部、撤限价、撤止损（src/hotkeys/hotkey-table.ts，图有焦点、在回放交易里才拦）；缺：市价买卖、挂单、数量、全账户清仓热键（第 7 节 87 到 92 行） | [#901] | [KB-hotkeys] |
| 20 | Hotkeys: Smart DOM category | 盘口热键（第 5 节） | 没有 | 市场深度没有热键 | [#884] | [KB-hotkeys] |
| 21 | Hotkeys: Charting category | 图表热键（导航、指标、绘图、属性、周期、Chart Trader；8.0.13 刷新全部图表、显隐面板等） | 部分 | 图表有 ←→ / Alt+←→ 滚动、⌘/Ctrl+↑↓ 缩放、Alt+R 重置、Alt+数字收藏周期、Alt+P/L/I 价格轴、/ 指标、? 设置、Shift+C/K/T/L/B/H/M 切图型、Alt+V/T/B/D 切足迹内容、Alt+Shift+O 对象树、⌘/Ctrl+Alt+H 隐藏，都能在菜单 › 设置 › 快捷键里改；绘图热键画不了 | [#698] | [KB-hotkeys]; [CL-13] |
| 22 | Hotkeys: Screenshot category | 截图热键（Copy Image Ctrl+Shift+I、Copy Link Ctrl+K、Download Ctrl+Alt+C） | 部分 | 图表 ⌘/Ctrl+Shift+S 下载 PNG；没有复制图片、复制链接 | [#884] | [KB-hotkeys] |
| 23 | Hotkeys: Heatmap section / Footprint modes / timeframe groups / Watchlist switching | 专区热键（8.0.13–8.0.15） | 部分 | 自选有方向键、Enter、Home/End、Delete；图表 Alt+数字切收藏周期、Alt+V/T/B/D 切足迹内容；热力图没有热键 | [#884] | [CL-15]; [CL-13] |
| 24 | macOS Cmd key mapping | macOS 键位 | 有 | 键表里写 Mod：Mac 上是 ⌘，别处是 Ctrl——切工作区、图表截图 / 缩放 / 隐藏全部、表格复制 / 导出 / 重置列、磁带清空都一样；Ctrl+Tab 保持 Ctrl。映射有单测，没在真 Mac 上按过 | [#160] | [KB-hotkeys] |
| 25 | Settings: Sound Settings | 声音设置（第 10 节） | 有 | 菜单 › 设置 › 声音（设置窗口的一页，#397）：总开关、音量、试听，跟账户走；「按事件」一节每个事件一行，开关、选音、试听（#744）；不能上传自己的声音文件（ATAS 每个事件一个 WAV，#99 定第一版不做） | — | [KB-sound] |
| 26 | Settings: Time Zones (By Exchange / By Symbol / Set local time) | 时区（8.0.15 小数时区；X 自动检测） | 部分 | 全局显示时区（菜单 › 设置 › 时区，默认本地，可选任意 IANA 时区）；图表时间轴可单独设 跟随全局 / 交易所 / UTC / 本地（交易所取品种所在交易所的时区）；磁带、热力图、所有价格的读数、回放都按显示时区。交易时段与按交易所日历切日在 #193 的下一步 | [#917] | [KB-tz]; [CL-15]; [CL-X] |
| 27 | Settings: Commission | 佣金（第 7 节） | 部分 | 回放账户开时设佣金（按成交额的比例加每单位固定额），写进每笔成交的费用；缺：按品种分别设置 | [#902] | [KB-comm] |
| 28 | Settings: Custom Modules | 自定义模块 | 没有 | 没有 | [#350] | [KB-settings] |
| 29 | Common Settings: Value Area (Percent / Levels at a Time / Update Interval) | 价值区参数（默认 70%） | 部分 | 成交量分布指标能设价值区比例；足迹、TPO 固定 70%；没有全局设置，没有 Levels at a Time、更新间隔 | [#917] | [KB-common] |
| 30 | Common Settings: Continuous Profile Source | 连续合约轮廓源（Current Contract / Continuous） | 没有 | 建议不做：加密永续不换月；期货没接 | [#171] | [KB-common] |
| 31 | Common Settings: Depth of Market Levels Count | 盘口档数（0 = 全部） | 没有 | 数据源给多少档用多少，不可设 | [#917] | [KB-common] |
| 32 | Common Settings: Rendering (Direct2D / GDI / OpenGLSkia, threads, debug, hidden windows) | 渲染设置（7.0.9 多线程 Skia） | 没有 | 建议不做：浏览器里没有这些后端，我们固定用 Worker + Canvas / WebGL2 | [#171] | [KB-common]; [CL-709] |
| 33 | Common Settings: Strategies storage days | 策略保留天数 | 没有 | 没做：策略数据保留天数设置；运行中心的运行记录没有保留期设置（src/panels/run-center） | [#932] | [KB-common] |
| 34 | Common Settings: Database backups | 数据库备份（Backup Period、Maximum Store Backups） | 没有 | 没有自动备份；工作区能手动导出 JSON | [#751] | [KB-common] |
| 35 | Common Settings: Closing Modules (Don't Ask Again / Today) | 关闭确认 | 有 | 关改过的面板（设置、指标、画图）先问，可勾「不再询问」选以后都不问或今天不再问；原样的直接关；关闭其他、关闭所有、关工作区标签只问一次；Agent 关面板不问；设置 › 通用里重新打开（`close-confirm.ts`、`CloseConfirmDialog.tsx`） | — | [KB-common] |
| 36 | Clear Cache / Open Settings Folder | 清缓存/设置目录 | 没有 | 只有存档损坏时工作区管理里出「重置存档」 | [#917] | [KB-common] |
| 37 | Dialog keep-alive time | 对话框驻留（8.0.12） | 没有 | 没有 | [#917] | [CL-12] |
| 38 | Platform language | 界面语言（Profile → Language；8.0.15 加意/日/韩/葡/印地语） | 没有 | 只有中文界面 | [#382] | [KB-lang]; [CL-15] |
| 39 | Themes menu | 主题菜单（8.0.12 显示当前选择勾选） | 没有 | 没有换主题；市场深度有自己的 Ocean / KATANA 配色 | [#875] | [CL-12] |
| 40 | Main window: workspace name / tabs / quick-access bar / status bar / Info menu / Topmost / version | 主窗口（Info：What's New、许可、Feature request、Contact、Help Center） | 部分 | 顶栏有菜单、工作区标签、+、固定的面板（快捷栏）、回放徽标、喇叭；菜单里有版本信息块（版本号、构建类型、本机服务状态）、帮助 ›（日志、帮助文档、新功能、反馈问题）、关于窗口（#397）；没有状态栏、置顶、许可证与第三方开源软件清单（#378） | [#886] | [KB-mainwin] |
| 41 | Connection status in status bar / Connection Status Monitor | 连接状态（服务器与数据源） | 部分 | 菜单 › 连接 每行状态灯；面板空态写「未连接」「实时盘口未连上」；没有状态栏与连接监视器 | [#749] | [KB-mainwin]; [KB-connmon] |
| 42 | Screenshots: Copy link / Open in browser / Copy image / Download image / Share | 截图（分享 Facebook、X、Telegram、LinkedIn；My Screenshots） | 部分 | 图表工具条「截图」/ Ctrl+Shift+S 下载 PNG；没有复制、链接、分享、截图库 | [#919] | [KB-shots] |
| 43 | Help button on window headers | 窗口帮助钮（7.0.10） | 没有 | 没有 | [#918] | [CL-7010] |
| 44 | Module settings save & sync instantly | 设置即时同步（8.0.15） | 有 | 设置改了马上生效、自动存档；个人偏好在打开的标签页之间同步 | — | [CL-15] |
| 45 | Unified modal and dialog windows | 统一对话框（X 8.0.14.602） | 有 | 对话框都用同一个 `ConsoleDialog` | — | [CL-X] |
| 46 | Prevention of duplicate launches | 单实例启动（X 8.0.15） | 没有 | 建议不做：多开浏览器标签是特性，已有跨标签同步、告警只一个标签判断 | [#171] | [CL-15] |
| 47 | Global exception handling | 全局异常处理（X 8.0.14.602） | 部分 | 面板级错误边界：一个面板出错只它出错，留着出错前最后一次的画面、顶上写「停在 14:32 · 原因」和「重新加载」（`PanelBoundary.tsx`，决策记录 0037；第一次渲染就出错的退回错误页），并记进日志；主线程里没人接住的异常（`error`、`unhandledrejection`）由入口统一记进日志（`src/logging/global.ts`）；缺：画图 Worker、订单流 Worker 里的错误还没转进主线程的日志 | [#917] | [CL-X] |
| 48 | Run concurrently with Classic | 与 Classic 并行（同 IP；Sim 连接只能一处） | 没有 | 建议不做：我们没有 Classic | [#171] | [ATAS-X] |
| 49 | Workspace / template transfer from Classic | 从 Classic 迁移（图表设置存模板导入） | 没有 | 建议不做：没有 Classic；模板与工作区能导入导出自己的 JSON | [#171] | [ATAS-X] |
| 50 | macOS native (Apple Silicon / Intel) | macOS 原生（Vulkan/DX11/GL4） | 有 | 浏览器应用，macOS 上能用；不是原生客户端 | — | [ATAS-X] |
| 51 | Classic modules migrated to X | 已迁入 X 的模块（Statistics、SmartTape、All Prices、Bid/Ask Tape、Heatmap Stage 2、Drawing objects、Indicators window、Replay、Risk Management、Overlay Mode） | 部分 | 有智能磁带、所有价格、Bid/Ask Tape、热力图、指标库、回放；绘图只有入口；统计、风控没接；没有 Overlay Mode | [#156] | [CL-X]; [CL-15] |
| 52 | Custom indicators for X (Avalonia editors, .NET 8/10) | X 自定义指标（WPF 编辑器不转换） | 部分 | 有脚本运行时与「我的脚本」（0036、#714）；写脚本只能在对话里交给 Agent，编辑器是未实装卡 | [#939] | [DOCS-X]; [CL-15] |
| 53 | API & Webhooks / Marketplace / Become a Vendor | 开发生态（C# 自定义指标与保护策略） | 部分 | `window.katana` Agent 接口能读状态、改面板、改自选与告警；没有 Webhook、市场、开发者分发 | [#451] | [ATAS-api]; [KB-custom] |

## 12. Connectors & data（连接器与数据）

「菜单 › 连接」里的数据源都经本机服务：内置免 Key 的币安公开行情（现货与 U 本位永续，只读，#325），以及开发与测试构建才有的模拟行情（确定的模拟市场，不能下单）。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Rithmic | Rithmic（服务器列表；RMS Commission；MBO 数据源） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；Rithmic 的逐单（MBO）数据接不进来（mbo 只定义未实现，0044）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」）；Rithmic 经期货券商提供，场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#935] | [KB-conn]; [CL-13] |
| 2 | CQG / Continuum | CQG（WebAPI 2.297；缺失合约搜索） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#173] | [KB-conn]; [CL-15] |
| 3 | dxFeed (real-time / 15-min delayed / prop) | dxFeed（Graal API；limited order book；DPrimeVU、DataFeed Prime） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#935] | [KB-conn]; [CL-709]; [CL-14] |
| 4 | Interactive Brokers | 盈透（股票期权与 OI 8.0.15；期权模块所需） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）（股票行情；期权见第 1 节 7 行，没有标准接口）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；IB 连接器的账户与下单（经 TWS 或 Client Portal 网关）：交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn]; [CL-15] |
| 5 | Binance (Futures) | 币安（需 one-way 持仓；GTD；BNFCR） | 部分 | 行情有：本机服务内置免 Key 的币安公开行情（现货与 U 本位永续，菜单 › 连接里有开关，#325）；账户、下单、GTD 没有，要 Execution Gateway 接交易所 | [#173] | [KB-conn]; [CL-709] |
| 6 | Bybit | Bybit（Unified Trading Account v2） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 BYBIT；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」）；已接的交易所见 packages/service/src/exchanges 下的 binance、okx | [#935] | [KB-conn]; [CL-709] |
| 7 | Bitget | Bitget | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 BITGET；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn] |
| 8 | MetaTrader 5 | MT5（Ava Futures；自动 FillingMode） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；MT5 经 MetaTrader 终端的桥，行情与账户随券商；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn]; [CL-14] |
| 9 | Bitfinex | Bitfinex | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 BITFINEX；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn] |
| 10 | NinjaTrader | NinjaTrader | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；NinjaTrader 经它的平台；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」）；场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#935] | [KB-conn] |
| 11 | WhiteBit | WhiteBit | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 WHITEBIT；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn] |
| 12 | Exante | Exante（可选账户币种；无行情连接） | 没有 | 没做：Exante 交易通道（账户与下单经 Exante API；无行情连接）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn]; [CL-15]; [CL-12] |
| 13 | OKX | OKX | 部分 | 行情已接（现货与永续：K 线、逐笔、盘口、持仓量、资金费率、强平，packages/service/src/exchanges/okx）；模拟盘账户已接（账户概览、下单、撤单、改单、条件单，okx/trade/venue.ts）；缺：实盘账户（实盘仍灰着，2026-10-26） | [#935] | [KB-conn] |
| 14 | Phemex | Phemex | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 PHEMEX；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn] |
| 15 | IQFeed | IQFeed | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」） | [#173] | [KB-conn] |
| 16 | T4 (CTS) | CTS T4 | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；CTS T4 经期货交易平台；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」）；场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#173] | [KB-conn] |
| 17 | Trading Technologies | TT | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；TT 经期货交易平台；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」）；场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#935] | [KB-conn] |
| 18 | Tai Pan | Tai-Pan | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」） | [#173] | [KB-conn] |
| 19 | Kraken | Kraken（7.0.10 新增） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；场所登记表没有 KRAKEN；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [KB-conn]; [CL-7010] |
| 20 | Plus500 / CG Fintech | Plus500 等（7.0.10 新增） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；Plus500 等 CFD 券商经各自平台；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [CL-7010] |
| 21 | Transaq / Quik | Transaq/Quik（X 页列为数据连接） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；Transaq、QUIK 是俄罗斯券商桥；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；交易半边：执行场所只有内置的回放、模拟盘、OKX、QMT，没有自接交易通道的入口（0056 第 47 行写「永远不能」） | [#935] | [ATAS-X]; [CL-15] |
| 22 | Hong Kong Exchange instruments | 港交所合约（7.0.10） | 部分 | 标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：场所登记表只有沪深北、币安、OKX、美股五个场所与 SIM，没有港交所，交易规则与日历（packages/market/src/rules.ts）也没有港股；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；现有的只有分析工具里的港股指数快照（packages/service/src/exchanges/ashare/global-quotes.ts） | [#173] | [CL-7010] |
| 23 | ATAS SIM | ATAS 模拟（15 分钟延迟） | 有 | 内置模拟盘账户：实时行情上用虚拟资金交易，起始资金可设（src/shell/PaperAccountsPane.tsx、packages/service/src/trading/paper.ts）；行情延迟由数据源在品种定义里声明（definition 的 x_delay_seconds，标准接口），数据用户自接；开发构建的模拟行情是合成的模拟市场 | — | [KB-atassim] |
| 24 | Crypto Sim / Crypto Data | 加密模拟/数据（免 API key 收行情，7.0.9） | 部分 | 币安公开行情已内置（免 Key，现货与永续，#325）；Bybit、OKX 等还没有；模拟账户要 Execution Gateway | [#935] | [KB-cryptosim]; [KB-cryptodata]; [CL-709] |
| 25 | Demo feeds (CTS, IQFeed, Rithmic demo) | 演示行情 | 部分 | 这些厂商行情的接入同第 1、15、16 行：标准接口有（0044：ohlcv-*、trades、mbp-1 / mbp-10、x-book-delta、definition 与 DataSource 接口，过一致性套件才能接）；缺的一半：用户自接行情源的入口——自定义源（YAML）只接数据集，K 线、逐笔、盘口源的适配器与场所登记（packages/market/src/wire/standard/venue.ts）只能在服务里改代码（0056 第 27 行写「用户不能」）；演示源本身免费 | [#173] | [KB-root] |
| 26 | Prop-firm connection guides (~30) | 自营公司连接（TheTradingPit、BluSky、FunderPro 等） | 没有 | 没做：这些自营公司的连接器（本质是 Rithmic、Tradovate 等券商接口的入口，见第 1 行）；建议不做：属于 ATAS 生态的接入指南，用户未逐条定 | [#935] | [KB-conn] |
| 27 | Connection Settings Window | 连接设置窗（可取消连接中状态 8.0.12；同凭证重复阻止 8.0.13） | 部分 | 菜单 › 连接：每个数据源一行，状态灯 + 开关；没有「连接中」可取消、没有凭证（只有模拟行情）；「添加交易账户…」置灰 | [#380] | [KB-connwin]; [CL-12]; [CL-13] |
| 28 | Connector delay display | 连接延迟显示（7.0.9） | 没有 | 没有 | [#746] | [CL-709] |
| 29 | Prop connectors grouped in Add Connection | 自营连接分组（7.0.9） | 没有 | 没做：自营公司连接器与「添加连接」里的分组（连接器本身没有，见第 26 行） | [#935] | [CL-709] |
| 30 | Active connections / assets per plan | 资费限制（连接 1/1/3/∞；资产 2/6/20/∞；期货 15 分钟延迟） | 没有 | 建议不做：资费分档 | [#171] | [ATAS-pricing] |

## 13. New since 8.0.15（8.0.15 之后新增，截至 2026-10-09）

feedback.atas.net changelog 与 RSS 在 Beta 8.0.15（2026-09-04）之后只有一条：2026-10-02 的 Options X-Ray Suite 公告；Hotfixes 分类为空；atas.net 博客 9-04 之后三篇均为交易教学文，无版本发布。公告未写 Classic / X 的可用范围。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Options X-Ray Suite (10 indicators) | 0DTE 期权透视（CBOE SPX 1 分钟数据，画在 ES 图上；每 60 秒重算；Ultra） | 没有 | 没做：10 个期权透视指标（见 3.8 节）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状；画在 ES 上还要期货品种，场所登记表（packages/market/src/wire/standard/venue.ts）没有期货交易所 | [#173] | [CL-XR]; [KB-optfolder] |
| 2 | Options Chain Suite (4 indicators) | 期权链套件（Expected Move、OI Profile、Key Levels、GEX Profile；需 Rithmic 或 IB） | 没有 | 没做：4 个期权链指标（见 3.8 节）；期权没有标准接口：definition（packages/market/src/wire/standard/records.ts）只有 DBN 的看涨 / 看跌类别码，没有行权价、标的、Greeks 字段，数据集契约里也没有期权链，要先定形状 | [#173] | [CL-XR]; [KB-optfolder] |
| 3 | News on Chart | 图上新闻（按文章 ID 推断为新增） | 没有 | 没做：图上新闻层（新闻信源模块总览 #2183）；目录「新闻」是未实装卡；接口：A 股快讯已有标准数据集 cn.news，其他市场的新闻没有 | [#2183] | [KB-newsonchart]; [KB-ecocal] |
| 4 | How to use option analytics indicators in ATAS | 期权指标使用指南（KB 新文章） | 没有 | 期权指标本身没做，使用指南无从谈起；没做：期权指标与期权的标准接口（见 3.8 节） | [#173] | [KB-optguide] |

## 14. Unverified（未能核实的条目）

原表列为「条目 / 为什么未核实 / 已有线索」；这里「原名」放条目，「中文」压缩未核实原因，「出处」放已有线索。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | ATAS X "New widget" 对话框的原样清单 | 官方无文字文档，视频与帖文抓取被拦 | 部分 | 「+」与空格子「选择一个面板」按 ATAS X 新面板列了 15 个：图表、市场深度、智能磁带、Bid/Ask Tape、所有价格、Heatmap、市场回放已实装；复制交易、账户、仓位、订单、交易、交易日志、风险管理是未实装卡；「网页」一格做成了外部小组件（#727） | [#170] | 第 1 节按 Home tab、Market News、Widgets 菜单与 changelog 合成 |
| 2 | Heatmap VWAP 指标（`HeatmapVwapIndicator`） | docs.atas.net 未获授权，开源仓与 changelog 只有 5 个 | 没有 | 有入口：指标库「VWAP 热力」（`heat-vwap`）只有目录 | [#170] | 前次报告 |
| 3 | Order Flow Rhythm、RTIndicator、Trades Track 的功能与参数 | KB 正文动态加载，只拿到标题 | 没有 | 指标库里没有 | [#170] | KB 订单流文件夹列表 |
| 4 | AD indicator（72000659578）、Bionic Candle（72000606744）、Trading Panel（72000642455，归在指标目录） | 只拿到标题与 ID | 部分 | ADL 累积派发线（`adl`）有算法；Bionic Candle 没有；Trading Panel 没接 | [#170] | KB 经典指标文件夹 |
| 5 | Squeeze Momentum 的 KB 文章 | 文件夹列表里未见 | 没有 | 指标库里没有 | [#170] | `Technical/SqueezeMomentum.cs` |
| 6 | Scalping DOM | 仅在 DOM Trader 文章中提及 | 部分 | 市场深度面板现在有点价下单列与交易条（src/panels/dom/）；ATAS 的 Scalping DOM 是什么、有没有独立窗口：待核对（#170） | [#170] | [KB-domtrader] |
| 7 | TTW Iceberg Detector | 疑为第三方（Marketplace） | 没有 | 建议不做：第三方插件；冰山识别本身要逐单（MBO） | [#171] | [KB-heatmap] |
| 8 | ATAS Web (Prototype) 浏览器版 | 来自 Telegram 频道，日期不一致，本次未复核 | 有 | 我们本身是浏览器应用；热力图设置照 ATAS Web 实测（`heatmap/spec.tsx`） | — | 前次笔记 t.me/s/ATAS_trader_EN/1613 |
| 9 | Heatmap 模块的 "Heatmap by Volume / Trades / Delta" 数据模式 | KB 写的是 Footprint 配色，Heatmap 模块自身未证实 | 部分 | 图表足迹的配色里有 Heatmap by Volume / Trades / Delta；热力图面板只画挂单一种 | [#170] | [KB-heatmap]; [KB-fp] |
| 10 | Smart DOM Design mode 细项、Depth Count / Flash Settings 等显示参数 | 来自前次笔记，本次未重抓 | 没有 | 同第 5 节 #48、#50：都没有 | [#170] | [KB-design]; [ATAS-domupd] |
| 11 | 各模块在 ATAS X 中的实际可用性（Following Manager、Chart Strategies、Options Board X 版、策略回测） | 无官方对照表 | 部分 | 复制交易没有（第 7 节 78 行）；图表策略部分（运行中心实例表，第 86 行）；期权板没有（没做，第 1 节 7 行）；回测面板已有（src/panels/backtest）；ATAS X 里各模块的可用性仍无官方对照表（#170） | [#170] | [CL-MBO]; completetradersedge 评测（前次笔记） |
| 12 | 交易热键默认键 | 两篇 KB 互相矛盾 | 部分 | 我们的默认键照 ATAS Trading with Hotkeys：Q 平仓、R 反手、E / Z / X 撤单（src/hotkeys/hotkey-table.ts）；两篇 KB 互相矛盾的那几个键没核实，市价买卖等热键也没做（#170） | [#170] | [KB-thk]; [KB-hotkeys] |
| 13 | Windows Linking 颜色组数量与可同步内容 | KB 只写同步品种 | 部分 | 我们 4 组（A–D），组内同步品种、可选同步周期、十字线、时间；「绘图」同步开关在，没人读 | [#170] | [KB-link] |
| 14 | 资费门控数字（每图指标数、连接数、资产数、Heatmap/Big Trades 历史天数、Freeze 自 Plus 起） | 来自前次笔记，本次未重抓 | 没有 | 建议不做：资费分档 | [#171] | [ATAS-pricing]; [ATAS-tariff] |
| 15 | Replay Account、T 键开 Chart Trader、回放许可的品种数与历史长度 | 来自较早的博文 | 部分 | 回放账户已有（回放交易面板与下单面板，每次回放建一个「回放」账户，成交进台账）；缺：T 键开 Chart Trader（图上买卖条在回放交易时自动出现）；我们回放整个模拟市场，起点不早于模拟市场的起点 | [#170] | [ATAS-replay-blog] |
| 16 | Daily / Weekly 周期类型 | 来自 docs.atas.net 枚举，KB 只写日内 | 有 | 图表周期有 1 日、3 日、1 周、1 月、3 月、1 年 | — | [DOCS-enum] |
| 17 | Three-panel Indicator Manager 的原始描述 | 出自 X.com 帖文搜索摘要 | 部分 | 指标库照 OpenMarket：搜索、内置 / 我的脚本、分类、发现 / 全部、收藏、最近使用；不是三栏，没有预览 | [#170] | [X-709]; [CL-709] |


## 出处索引

表里方括号的出处标签对应下面的链接。

- **KB-home** — <https://help.atas.net/en/support/solutions/articles/72000602394-home-tab>
- **KB-mainwin** — <https://help.atas.net/en/support/solutions/articles/72000602420-main-windows-of-atas>
- **KB-license** — <https://help.atas.net/en/support/solutions/articles/72000602526-license-information-tab>
- **KB-settings** — <https://help.atas.net/en/support/solutions/articles/72000602252-settings-menu>
- **KB-common** — <https://help.atas.net/en/support/solutions/articles/72000602625-common-settings>
- **KB-ws** — <https://help.atas.net/en/support/solutions/articles/72000602516-workspace-setting>
- **KB-instr** — <https://help.atas.net/en/support/solutions/articles/72000602406-instruments-manager>
- **KB-link** — <https://help.atas.net/en/support/solutions/articles/72000637162-windows-linking>
- **KB-shots** — <https://help.atas.net/en/support/solutions/articles/72000637163-screenshots>
- **KB-charting** — <https://help.atas.net/en/support/solutions/articles/72000602256-charting>
- **KB-chartwin** — <https://help.atas.net/en/support/solutions/articles/72000602255-chart-window>
- **KB-periods** — <https://help.atas.net/en/support/solutions/articles/72000602350-chart-periods-and-types>
- **KB-dispmodes** — <https://help.atas.net/en/support/solutions/articles/72000602349-chart-display-modes>
- **KB-crosshair** — <https://help.atas.net/en/support/solutions/articles/72000602265-types-of-chart-crosshairs-navigation>
- **KB-templates** — <https://help.atas.net/en/support/solutions/articles/72000602515-working-with-templates>
- **KB-gallery** — <https://help.atas.net/en/support/solutions/articles/72000602455-recommended-templates-gallery>
- **KB-scale** — <https://help.atas.net/en/support/solutions/articles/72000602462-scale-function>
- **KB-visual** — <https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart>
- **KB-fp** — <https://help.atas.net/en/support/solutions/articles/72000606631-footprint-settings>
- **KB-quicklines** — <https://help.atas.net/en/support/solutions/articles/72000660402-working-with-charts-quick-lines-drawing-toolbar-and-moving-instruments-between-windows>
- **KB-indnav** — <https://help.atas.net/en/support/solutions/articles/72000637164-indicators-navigation-on-chart>
- **KB-indset** — <https://help.atas.net/en/support/solutions/articles/72000602613-indicator-settings-window>
- **KB-custom** — <https://help.atas.net/en/support/solutions/articles/72000649737-custom-indicators-and-trading-bots-in-atas>
- **KB-domov** — <https://help.atas.net/en/support/solutions/articles/72000602621-smart-dom-window-overview>
- **KB-tape** — <https://help.atas.net/en/support/solutions/articles/72000602608-description-setting-templates-smart-tape->
- **KB-histmode** — <https://help.atas.net/en/support/solutions/articles/72000627472-how-to-open-tape-in-historical-mode>
- **KB-batape** — <https://help.atas.net/en/support/solutions/articles/72000602331-bid-ask-tape>
- **KB-allprices** — <https://help.atas.net/en/support/solutions/articles/72000602578-all-prices>
- **KB-watch** — <https://help.atas.net/en/support/solutions/articles/72000602504-watchlist>
- **KB-news** — <https://help.atas.net/en/support/solutions/articles/72000602487-the-news-module>
- **KB-ecocal** — <https://help.atas.net/en/support/solutions/articles/72000641536-economic-calendar>
- **KB-rss** — <https://help.atas.net/en/support/solutions/articles/72000641537-rss-reader>
- **KB-traderstalk** — <https://help.atas.net/en/support/solutions/articles/72000648191-traders-talk>
- **KB-alerts** — <https://help.atas.net/en/support/solutions/articles/72000602238-alerts>
- **KB-follow** — <https://help.atas.net/en/support/solutions/articles/72000610247-following-manager>
- **KB-fwd** — <https://help.atas.net/en/support/solutions/articles/72000640387-forward-curve>
- **KB-mp** — <https://help.atas.net/en/support/solutions/articles/72000648683-market-pressure>
- **KB-pc** — <https://help.atas.net/en/support/solutions/articles/72000648684-price-change>
- **KB-domp** — <https://help.atas.net/en/support/solutions/articles/72000648682-dom-pressure>
- **KB-dd** — <https://help.atas.net/en/support/solutions/articles/72000656761-delta-divergence>
- **KB-cross** — <https://help.atas.net/en/support/solutions/articles/72000657084-cross-trading>
- **KB-heatmap** — <https://help.atas.net/en/support/solutions/articles/72000660059-heatmap>
- **KB-lpa** — <https://help.atas.net/en/support/solutions/articles/72000660390-link-price-axis>
- **KB-optboard** — <https://help.atas.net/en/support/solutions/articles/72000661117-how-to-use-option-board-in-atas>
- **KB-optstrat** — <https://help.atas.net/en/support/solutions/articles/72000661118-how-to-analyze-options-strategies-in-atas>
- **KB-risk** — <https://help.atas.net/en/support/solutions/articles/72000661102-risk-management>
- **KB-stats** — <https://help.atas.net/en/support/solutions/articles/72000602476-trading-statistics>
- **KB-journal** — <https://help.atas.net/en/support/solutions/articles/72000660488-trading-journal-trading-statistics->
- **KB-simstats** — <https://help.atas.net/en/support/solutions/articles/72000615100-online-statistics-for-atas-sim>
- **KB-tpclass** — <https://help.atas.net/en/support/solutions/articles/72000625592-trading-panel-for-classical-markets>
- **KB-domtrader** — <https://help.atas.net/en/support/solutions/articles/72000602463-dom-trader>
- **KB-strat** — <https://help.atas.net/en/support/solutions/articles/72000602352-chart-strategies>
- **KB-tradingmain** — <https://help.atas.net/en/support/solutions/articles/72000637160-trading-from-main-window>
- **KB-connwin** — <https://help.atas.net/en/support/solutions/articles/72000612212-connection-settings-window>
- **CL-15** — <https://feedback.atas.net/changelog/beta-8015>
- **CL-MBO** — <https://feedback.atas.net/changelog/new-mbo-bundle-and-options-analysis-are-now-in-atas>
- **CL-14** — <https://feedback.atas.net/changelog/latest-8014>
- **CL-X** — <https://feedback.atas.net/changelog/atas-x-beta-8014602-and-newer>
- **CL-13** — <https://feedback.atas.net/changelog/beta-8013>
- **CL-12** — <https://feedback.atas.net/changelog/beta-8012>
- **CL-709** — <https://feedback.atas.net/changelog/stable-709>
- **CL-7010** — <https://feedback.atas.net/changelog/version-7010>
- **ATAS-replay** — <https://atas.net/modules/market-replay/>
- **ATAS-pricing** — <https://atas.net/pricing/>
- **DOCS-enum** — <https://docs.atas.net/en/namespaceATAS_1_1Indicators.html>
- **X-709** — <https://x.com/AtasTrading/status/1925529961181442218>
- **KB-root** — <https://help.atas.net/en/support/solutions>
- **KB-tz** — <https://help.atas.net/en/support/solutions/articles/72000602490-time-zones-time-zone-configuration->
- **KB-comm** — <https://help.atas.net/en/support/solutions/articles/72000602534-trading-commissions>
- **KB-sound** — <https://help.atas.net/en/support/solutions/articles/72000602471-sound-settings>
- **KB-hotkeys** — <https://help.atas.net/en/support/solutions/articles/72000602396-hot-keys-configuration>
- **KB-lang** — <https://help.atas.net/en/support/solutions/articles/72000635886-platform-language-selection>
- **KB-wsimport** — <https://help.atas.net/en/support/solutions/articles/72000657496-how-to-load-import-workspace>
- **KB-layout** — <https://help.atas.net/en/support/solutions/articles/72000602557-layout-settings>
- **KB-arrange** — <https://help.atas.net/en/support/solutions/articles/72000602278-windows-arranging>
- **KB-clstat** — <https://help.atas.net/en/support/solutions/articles/72000602624-cluster-statistics>
- **KB-obalerts** — <https://help.atas.net/en/support/solutions/articles/72000619055-order-book-alerts>
- **KB-mbo** — <https://help.atas.net/en/support/solutions/articles/72000660331-mbo-indicators-icebergs-stops-sweeps>
- **KB-optfolder** — <https://help.atas.net/en/support/solutions/folders/72000576479>
- **KB-optguide** — <https://help.atas.net/en/support/solutions/articles/72000661129-how-to-use-option-analytics-indicators-in-atas>
- **KB-newsonchart** — <https://help.atas.net/en/support/solutions/articles/72000662599>
- **KB-domgmt** — <https://help.atas.net/en/support/solutions/articles/72000602378-drawing-objects-management>
- **KB-do-p1** — <https://help.atas.net/en/support/solutions/folders/72000569861>
- **KB-do-p2** — <https://help.atas.net/en/support/solutions/folders/72000569861/page/2>
- **KB-do-p3** — <https://help.atas.net/en/support/solutions/folders/72000569861/page/3>
- **KB-do-p4** — <https://help.atas.net/en/support/solutions/folders/72000569861/page/4>
- **KB-cols** — <https://help.atas.net/en/support/solutions/articles/72000602469-smart-dom-window-columns>
- **KB-domset** — <https://help.atas.net/en/support/solutions/articles/72000602544-common-smart-dom-settings>
- **KB-domtp** — <https://help.atas.net/en/support/solutions/articles/72000660364-smart-dom-trading-panel>
- **KB-domtpl** — <https://help.atas.net/en/support/solutions/articles/72000602639-working-with-the-smartdom-templates>
- **KB-design** — <https://help.atas.net/en/support/solutions/articles/72000602368-design-mode-smart-dom>
- **KB-aes** — <https://help.atas.net/en/support/solutions/articles/72000602320-automatic-exit-strategy>
- **KB-tfdom** — <https://help.atas.net/en/support/solutions/articles/72000602576-trading-functions-smart-dom>
- **KB-tapealert** — <https://help.atas.net/en/support/solutions/articles/72000636828-alerts-in-smart-tape>
- **KB-webhooks** — <https://help.atas.net/en/support/solutions/articles/72000648977-atas-webhooks>
- **KB-tpcrypto** — <https://help.atas.net/en/support/solutions/articles/72000602253-trading-panel-for-cryptocurrency-markets>
- **KB-tfchart** — <https://help.atas.net/en/support/solutions/articles/72000602229-trading-from-chart>
- **KB-tradeset** — <https://help.atas.net/en/support/solutions/articles/72000602491-trading-settings>
- **KB-sltp** — <https://help.atas.net/en/support/solutions/articles/72000636862-sl-tp-automatic-exit-strategy->
- **KB-thk** — <https://help.atas.net/en/support/solutions/articles/72000637159-trading-with-hotkeys>
- **KB-conn** — <https://help.atas.net/en/support/solutions/folders/72000569858>
- **KB-connmon** — <https://help.atas.net/en/support/solutions/articles/72000636913-connection-status-monitor>
- **KB-atassim** — <https://help.atas.net/en/support/solutions/articles/72000602259-connecting-to-atas-sim>
- **KB-cryptosim** — <https://help.atas.net/en/support/solutions/articles/72000635883-connecting-to-crypto-sim>
- **KB-cryptodata** — <https://help.atas.net/en/support/solutions/articles/72000635884-crypto-market-data-connections-and-crypto-data>
- **CL-XR** — <https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite>
- **ATAS-X** — <https://atas.net/atas-x>
- **ATAS-replay-blog** — <https://atas.net/atas-possibilities/atas-market-replay/>
- **ATAS-alerts** — <https://atas.net/modules/alerts/>
- **ATAS-journal** — <https://atas.net/modules/trading-journal/>
- **ATAS-api** — <https://atas.net/developing/api-webhooks/>
- **ATAS-heatmap** — <https://atas.net/heatmap/>
- **ATAS-tariff** — <https://atas.net/blog/new-atas-tariff-plans/>
- **ATAS-domupd** — <https://atas.net/atas-possibilities/smart-dom-updates-overview/>
- **ATAS-8012** — <https://atas.net/blog/latest-8-0-12/>
- **DOCS-X** — <https://docs.atas.net/en/md_DataFeedsCore_2Docs_2en_20200__ATASX__Indicator.html>

[KB-home]: https://help.atas.net/en/support/solutions/articles/72000602394-home-tab
[KB-mainwin]: https://help.atas.net/en/support/solutions/articles/72000602420-main-windows-of-atas
[KB-license]: https://help.atas.net/en/support/solutions/articles/72000602526-license-information-tab
[KB-settings]: https://help.atas.net/en/support/solutions/articles/72000602252-settings-menu
[KB-common]: https://help.atas.net/en/support/solutions/articles/72000602625-common-settings
[KB-ws]: https://help.atas.net/en/support/solutions/articles/72000602516-workspace-setting
[KB-instr]: https://help.atas.net/en/support/solutions/articles/72000602406-instruments-manager
[KB-link]: https://help.atas.net/en/support/solutions/articles/72000637162-windows-linking
[KB-shots]: https://help.atas.net/en/support/solutions/articles/72000637163-screenshots
[KB-charting]: https://help.atas.net/en/support/solutions/articles/72000602256-charting
[KB-chartwin]: https://help.atas.net/en/support/solutions/articles/72000602255-chart-window
[KB-periods]: https://help.atas.net/en/support/solutions/articles/72000602350-chart-periods-and-types
[KB-dispmodes]: https://help.atas.net/en/support/solutions/articles/72000602349-chart-display-modes
[KB-crosshair]: https://help.atas.net/en/support/solutions/articles/72000602265-types-of-chart-crosshairs-navigation
[KB-templates]: https://help.atas.net/en/support/solutions/articles/72000602515-working-with-templates
[KB-gallery]: https://help.atas.net/en/support/solutions/articles/72000602455-recommended-templates-gallery
[KB-scale]: https://help.atas.net/en/support/solutions/articles/72000602462-scale-function
[KB-visual]: https://help.atas.net/en/support/solutions/articles/72000602496-visual-settings-of-the-chart
[KB-fp]: https://help.atas.net/en/support/solutions/articles/72000606631-footprint-settings
[KB-quicklines]: https://help.atas.net/en/support/solutions/articles/72000660402-working-with-charts-quick-lines-drawing-toolbar-and-moving-instruments-between-windows
[KB-indnav]: https://help.atas.net/en/support/solutions/articles/72000637164-indicators-navigation-on-chart
[KB-indset]: https://help.atas.net/en/support/solutions/articles/72000602613-indicator-settings-window
[KB-custom]: https://help.atas.net/en/support/solutions/articles/72000649737-custom-indicators-and-trading-bots-in-atas
[KB-domov]: https://help.atas.net/en/support/solutions/articles/72000602621-smart-dom-window-overview
[KB-tape]: https://help.atas.net/en/support/solutions/articles/72000602608-description-setting-templates-smart-tape-
[KB-histmode]: https://help.atas.net/en/support/solutions/articles/72000627472-how-to-open-tape-in-historical-mode
[KB-batape]: https://help.atas.net/en/support/solutions/articles/72000602331-bid-ask-tape
[KB-allprices]: https://help.atas.net/en/support/solutions/articles/72000602578-all-prices
[KB-watch]: https://help.atas.net/en/support/solutions/articles/72000602504-watchlist
[KB-news]: https://help.atas.net/en/support/solutions/articles/72000602487-the-news-module
[KB-ecocal]: https://help.atas.net/en/support/solutions/articles/72000641536-economic-calendar
[KB-rss]: https://help.atas.net/en/support/solutions/articles/72000641537-rss-reader
[KB-traderstalk]: https://help.atas.net/en/support/solutions/articles/72000648191-traders-talk
[KB-alerts]: https://help.atas.net/en/support/solutions/articles/72000602238-alerts
[KB-follow]: https://help.atas.net/en/support/solutions/articles/72000610247-following-manager
[KB-fwd]: https://help.atas.net/en/support/solutions/articles/72000640387-forward-curve
[KB-mp]: https://help.atas.net/en/support/solutions/articles/72000648683-market-pressure
[KB-pc]: https://help.atas.net/en/support/solutions/articles/72000648684-price-change
[KB-domp]: https://help.atas.net/en/support/solutions/articles/72000648682-dom-pressure
[KB-dd]: https://help.atas.net/en/support/solutions/articles/72000656761-delta-divergence
[KB-cross]: https://help.atas.net/en/support/solutions/articles/72000657084-cross-trading
[KB-heatmap]: https://help.atas.net/en/support/solutions/articles/72000660059-heatmap
[KB-lpa]: https://help.atas.net/en/support/solutions/articles/72000660390-link-price-axis
[KB-optboard]: https://help.atas.net/en/support/solutions/articles/72000661117-how-to-use-option-board-in-atas
[KB-optstrat]: https://help.atas.net/en/support/solutions/articles/72000661118-how-to-analyze-options-strategies-in-atas
[KB-risk]: https://help.atas.net/en/support/solutions/articles/72000661102-risk-management
[KB-stats]: https://help.atas.net/en/support/solutions/articles/72000602476-trading-statistics
[KB-journal]: https://help.atas.net/en/support/solutions/articles/72000660488-trading-journal-trading-statistics-
[KB-simstats]: https://help.atas.net/en/support/solutions/articles/72000615100-online-statistics-for-atas-sim
[KB-tpclass]: https://help.atas.net/en/support/solutions/articles/72000625592-trading-panel-for-classical-markets
[KB-domtrader]: https://help.atas.net/en/support/solutions/articles/72000602463-dom-trader
[KB-strat]: https://help.atas.net/en/support/solutions/articles/72000602352-chart-strategies
[KB-tradingmain]: https://help.atas.net/en/support/solutions/articles/72000637160-trading-from-main-window
[KB-connwin]: https://help.atas.net/en/support/solutions/articles/72000612212-connection-settings-window
[CL-15]: https://feedback.atas.net/changelog/beta-8015
[CL-MBO]: https://feedback.atas.net/changelog/new-mbo-bundle-and-options-analysis-are-now-in-atas
[CL-14]: https://feedback.atas.net/changelog/latest-8014
[CL-X]: https://feedback.atas.net/changelog/atas-x-beta-8014602-and-newer
[CL-13]: https://feedback.atas.net/changelog/beta-8013
[CL-12]: https://feedback.atas.net/changelog/beta-8012
[CL-709]: https://feedback.atas.net/changelog/stable-709
[CL-7010]: https://feedback.atas.net/changelog/version-7010
[ATAS-replay]: https://atas.net/modules/market-replay/
[ATAS-pricing]: https://atas.net/pricing/
[DOCS-enum]: https://docs.atas.net/en/namespaceATAS_1_1Indicators.html
[X-709]: https://x.com/AtasTrading/status/1925529961181442218
[KB-root]: https://help.atas.net/en/support/solutions
[KB-tz]: https://help.atas.net/en/support/solutions/articles/72000602490-time-zones-time-zone-configuration-
[KB-comm]: https://help.atas.net/en/support/solutions/articles/72000602534-trading-commissions
[KB-sound]: https://help.atas.net/en/support/solutions/articles/72000602471-sound-settings
[KB-hotkeys]: https://help.atas.net/en/support/solutions/articles/72000602396-hot-keys-configuration
[KB-lang]: https://help.atas.net/en/support/solutions/articles/72000635886-platform-language-selection
[KB-wsimport]: https://help.atas.net/en/support/solutions/articles/72000657496-how-to-load-import-workspace
[KB-layout]: https://help.atas.net/en/support/solutions/articles/72000602557-layout-settings
[KB-arrange]: https://help.atas.net/en/support/solutions/articles/72000602278-windows-arranging
[KB-clstat]: https://help.atas.net/en/support/solutions/articles/72000602624-cluster-statistics
[KB-obalerts]: https://help.atas.net/en/support/solutions/articles/72000619055-order-book-alerts
[KB-mbo]: https://help.atas.net/en/support/solutions/articles/72000660331-mbo-indicators-icebergs-stops-sweeps
[KB-optfolder]: https://help.atas.net/en/support/solutions/folders/72000576479
[KB-optguide]: https://help.atas.net/en/support/solutions/articles/72000661129-how-to-use-option-analytics-indicators-in-atas
[KB-newsonchart]: https://help.atas.net/en/support/solutions/articles/72000662599
[KB-domgmt]: https://help.atas.net/en/support/solutions/articles/72000602378-drawing-objects-management
[KB-do-p1]: https://help.atas.net/en/support/solutions/folders/72000569861
[KB-do-p2]: https://help.atas.net/en/support/solutions/folders/72000569861/page/2
[KB-do-p3]: https://help.atas.net/en/support/solutions/folders/72000569861/page/3
[KB-do-p4]: https://help.atas.net/en/support/solutions/folders/72000569861/page/4
[KB-cols]: https://help.atas.net/en/support/solutions/articles/72000602469-smart-dom-window-columns
[KB-domset]: https://help.atas.net/en/support/solutions/articles/72000602544-common-smart-dom-settings
[KB-domtp]: https://help.atas.net/en/support/solutions/articles/72000660364-smart-dom-trading-panel
[KB-domtpl]: https://help.atas.net/en/support/solutions/articles/72000602639-working-with-the-smartdom-templates
[KB-design]: https://help.atas.net/en/support/solutions/articles/72000602368-design-mode-smart-dom
[KB-aes]: https://help.atas.net/en/support/solutions/articles/72000602320-automatic-exit-strategy
[KB-tfdom]: https://help.atas.net/en/support/solutions/articles/72000602576-trading-functions-smart-dom
[KB-tapealert]: https://help.atas.net/en/support/solutions/articles/72000636828-alerts-in-smart-tape
[KB-webhooks]: https://help.atas.net/en/support/solutions/articles/72000648977-atas-webhooks
[KB-tpcrypto]: https://help.atas.net/en/support/solutions/articles/72000602253-trading-panel-for-cryptocurrency-markets
[KB-tfchart]: https://help.atas.net/en/support/solutions/articles/72000602229-trading-from-chart
[KB-tradeset]: https://help.atas.net/en/support/solutions/articles/72000602491-trading-settings
[KB-sltp]: https://help.atas.net/en/support/solutions/articles/72000636862-sl-tp-automatic-exit-strategy-
[KB-thk]: https://help.atas.net/en/support/solutions/articles/72000637159-trading-with-hotkeys
[KB-conn]: https://help.atas.net/en/support/solutions/folders/72000569858
[KB-connmon]: https://help.atas.net/en/support/solutions/articles/72000636913-connection-status-monitor
[KB-atassim]: https://help.atas.net/en/support/solutions/articles/72000602259-connecting-to-atas-sim
[KB-cryptosim]: https://help.atas.net/en/support/solutions/articles/72000635883-connecting-to-crypto-sim
[KB-cryptodata]: https://help.atas.net/en/support/solutions/articles/72000635884-crypto-market-data-connections-and-crypto-data
[CL-XR]: https://feedback.atas.net/changelog/a-new-era-of-analysis-with-options-x-ray-suite
[ATAS-X]: https://atas.net/atas-x
[ATAS-replay-blog]: https://atas.net/atas-possibilities/atas-market-replay/
[ATAS-alerts]: https://atas.net/modules/alerts/
[ATAS-journal]: https://atas.net/modules/trading-journal/
[ATAS-api]: https://atas.net/developing/api-webhooks/
[ATAS-heatmap]: https://atas.net/heatmap/
[ATAS-tariff]: https://atas.net/blog/new-atas-tariff-plans/
[ATAS-domupd]: https://atas.net/atas-possibilities/smart-dom-updates-overview/
[ATAS-8012]: https://atas.net/blog/latest-8-0-12/
[DOCS-X]: https://docs.atas.net/en/md_DataFeedsCore_2Docs_2en_20200__ATASX__Indicator.html

[#153]: https://github.com/XartLab/KATANAview/issues/153
[#156]: https://github.com/XartLab/KATANAview/issues/156
[#160]: https://github.com/XartLab/KATANAview/issues/160
[#161]: https://github.com/XartLab/KATANAview/issues/161
[#163]: https://github.com/XartLab/KATANAview/issues/163
[#164]: https://github.com/XartLab/KATANAview/issues/164
[#170]: https://github.com/XartLab/KATANAview/issues/170
[#171]: https://github.com/XartLab/KATANAview/issues/171
[#172]: https://github.com/XartLab/KATANAview/issues/172
[#173]: https://github.com/XartLab/KATANAview/issues/173
[#193]: https://github.com/XartLab/KATANAview/issues/193
[#338]: https://github.com/XartLab/KATANAview/issues/338
[#350]: https://github.com/XartLab/KATANAview/issues/350
[#380]: https://github.com/XartLab/KATANAview/issues/380
[#382]: https://github.com/XartLab/KATANAview/issues/382
[#451]: https://github.com/XartLab/KATANAview/issues/451
[#590]: https://github.com/XartLab/KATANAview/issues/590
[#593]: https://github.com/XartLab/KATANAview/issues/593
[#604]: https://github.com/XartLab/KATANAview/issues/604
[#605]: https://github.com/XartLab/KATANAview/issues/605
[#606]: https://github.com/XartLab/KATANAview/issues/606
[#608]: https://github.com/XartLab/KATANAview/issues/608
[#609]: https://github.com/XartLab/KATANAview/issues/609
[#611]: https://github.com/XartLab/KATANAview/issues/611
[#612]: https://github.com/XartLab/KATANAview/issues/612
[#613]: https://github.com/XartLab/KATANAview/issues/613
[#614]: https://github.com/XartLab/KATANAview/issues/614
[#615]: https://github.com/XartLab/KATANAview/issues/615
[#616]: https://github.com/XartLab/KATANAview/issues/616
[#617]: https://github.com/XartLab/KATANAview/issues/617
[#618]: https://github.com/XartLab/KATANAview/issues/618
[#619]: https://github.com/XartLab/KATANAview/issues/619
[#620]: https://github.com/XartLab/KATANAview/issues/620
[#634]: https://github.com/XartLab/KATANAview/issues/634
[#636]: https://github.com/XartLab/KATANAview/issues/636
[#637]: https://github.com/XartLab/KATANAview/issues/637
[#673]: https://github.com/XartLab/KATANAview/issues/673
[#674]: https://github.com/XartLab/KATANAview/issues/674
[#676]: https://github.com/XartLab/KATANAview/issues/676
[#679]: https://github.com/XartLab/KATANAview/issues/679
[#686]: https://github.com/XartLab/KATANAview/issues/686
[#687]: https://github.com/XartLab/KATANAview/issues/687
[#688]: https://github.com/XartLab/KATANAview/issues/688
[#689]: https://github.com/XartLab/KATANAview/issues/689
[#691]: https://github.com/XartLab/KATANAview/issues/691
[#692]: https://github.com/XartLab/KATANAview/issues/692
[#693]: https://github.com/XartLab/KATANAview/issues/693
[#694]: https://github.com/XartLab/KATANAview/issues/694
[#696]: https://github.com/XartLab/KATANAview/issues/696
[#698]: https://github.com/XartLab/KATANAview/issues/698
[#699]: https://github.com/XartLab/KATANAview/issues/699
[#700]: https://github.com/XartLab/KATANAview/issues/700
[#722]: https://github.com/XartLab/KATANAview/issues/722
[#733]: https://github.com/XartLab/KATANAview/issues/733
[#736]: https://github.com/XartLab/KATANAview/issues/736
[#737]: https://github.com/XartLab/KATANAview/issues/737
[#738]: https://github.com/XartLab/KATANAview/issues/738
[#739]: https://github.com/XartLab/KATANAview/issues/739
[#740]: https://github.com/XartLab/KATANAview/issues/740
[#742]: https://github.com/XartLab/KATANAview/issues/742
[#743]: https://github.com/XartLab/KATANAview/issues/743
[#744]: https://github.com/XartLab/KATANAview/issues/744
[#746]: https://github.com/XartLab/KATANAview/issues/746
[#747]: https://github.com/XartLab/KATANAview/issues/747
[#749]: https://github.com/XartLab/KATANAview/issues/749
[#750]: https://github.com/XartLab/KATANAview/issues/750
[#751]: https://github.com/XartLab/KATANAview/issues/751
[#780]: https://github.com/XartLab/KATANAview/issues/780
[#827]: https://github.com/XartLab/KATANAview/issues/827
[#828]: https://github.com/XartLab/KATANAview/issues/828
[#830]: https://github.com/XartLab/KATANAview/issues/830
[#831]: https://github.com/XartLab/KATANAview/issues/831
[#832]: https://github.com/XartLab/KATANAview/issues/832
[#833]: https://github.com/XartLab/KATANAview/issues/833
[#834]: https://github.com/XartLab/KATANAview/issues/834
[#836]: https://github.com/XartLab/KATANAview/issues/836
[#838]: https://github.com/XartLab/KATANAview/issues/838
[#840]: https://github.com/XartLab/KATANAview/issues/840
[#841]: https://github.com/XartLab/KATANAview/issues/841
[#842]: https://github.com/XartLab/KATANAview/issues/842
[#843]: https://github.com/XartLab/KATANAview/issues/843
[#844]: https://github.com/XartLab/KATANAview/issues/844
[#845]: https://github.com/XartLab/KATANAview/issues/845
[#848]: https://github.com/XartLab/KATANAview/issues/848
[#849]: https://github.com/XartLab/KATANAview/issues/849
[#850]: https://github.com/XartLab/KATANAview/issues/850
[#851]: https://github.com/XartLab/KATANAview/issues/851
[#852]: https://github.com/XartLab/KATANAview/issues/852
[#853]: https://github.com/XartLab/KATANAview/issues/853
[#854]: https://github.com/XartLab/KATANAview/issues/854
[#855]: https://github.com/XartLab/KATANAview/issues/855
[#856]: https://github.com/XartLab/KATANAview/issues/856
[#859]: https://github.com/XartLab/KATANAview/issues/859
[#860]: https://github.com/XartLab/KATANAview/issues/860
[#861]: https://github.com/XartLab/KATANAview/issues/861
[#862]: https://github.com/XartLab/KATANAview/issues/862
[#863]: https://github.com/XartLab/KATANAview/issues/863
[#864]: https://github.com/XartLab/KATANAview/issues/864
[#868]: https://github.com/XartLab/KATANAview/issues/868
[#870]: https://github.com/XartLab/KATANAview/issues/870
[#871]: https://github.com/XartLab/KATANAview/issues/871
[#872]: https://github.com/XartLab/KATANAview/issues/872
[#873]: https://github.com/XartLab/KATANAview/issues/873
[#874]: https://github.com/XartLab/KATANAview/issues/874
[#875]: https://github.com/XartLab/KATANAview/issues/875
[#876]: https://github.com/XartLab/KATANAview/issues/876
[#877]: https://github.com/XartLab/KATANAview/issues/877
[#878]: https://github.com/XartLab/KATANAview/issues/878
[#879]: https://github.com/XartLab/KATANAview/issues/879
[#880]: https://github.com/XartLab/KATANAview/issues/880
[#881]: https://github.com/XartLab/KATANAview/issues/881
[#883]: https://github.com/XartLab/KATANAview/issues/883
[#884]: https://github.com/XartLab/KATANAview/issues/884
[#885]: https://github.com/XartLab/KATANAview/issues/885
[#886]: https://github.com/XartLab/KATANAview/issues/886
[#887]: https://github.com/XartLab/KATANAview/issues/887
[#888]: https://github.com/XartLab/KATANAview/issues/888
[#890]: https://github.com/XartLab/KATANAview/issues/890
[#892]: https://github.com/XartLab/KATANAview/issues/892
[#895]: https://github.com/XartLab/KATANAview/issues/895
[#896]: https://github.com/XartLab/KATANAview/issues/896
[#897]: https://github.com/XartLab/KATANAview/issues/897
[#898]: https://github.com/XartLab/KATANAview/issues/898
[#899]: https://github.com/XartLab/KATANAview/issues/899
[#900]: https://github.com/XartLab/KATANAview/issues/900
[#901]: https://github.com/XartLab/KATANAview/issues/901
[#902]: https://github.com/XartLab/KATANAview/issues/902
[#903]: https://github.com/XartLab/KATANAview/issues/903
[#904]: https://github.com/XartLab/KATANAview/issues/904
[#905]: https://github.com/XartLab/KATANAview/issues/905
[#906]: https://github.com/XartLab/KATANAview/issues/906
[#907]: https://github.com/XartLab/KATANAview/issues/907
[#908]: https://github.com/XartLab/KATANAview/issues/908
[#909]: https://github.com/XartLab/KATANAview/issues/909
[#910]: https://github.com/XartLab/KATANAview/issues/910
[#912]: https://github.com/XartLab/KATANAview/issues/912
[#913]: https://github.com/XartLab/KATANAview/issues/913
[#915]: https://github.com/XartLab/KATANAview/issues/915
[#916]: https://github.com/XartLab/KATANAview/issues/916
[#917]: https://github.com/XartLab/KATANAview/issues/917
[#918]: https://github.com/XartLab/KATANAview/issues/918
[#919]: https://github.com/XartLab/KATANAview/issues/919
[#925]: https://github.com/XartLab/KATANAview/issues/925
[#926]: https://github.com/XartLab/KATANAview/issues/926
[#927]: https://github.com/XartLab/KATANAview/issues/927
[#932]: https://github.com/XartLab/KATANAview/issues/932
[#933]: https://github.com/XartLab/KATANAview/issues/933
[#934]: https://github.com/XartLab/KATANAview/issues/934
[#935]: https://github.com/XartLab/KATANAview/issues/935
[#936]: https://github.com/XartLab/KATANAview/issues/936
[#939]: https://github.com/XartLab/KATANAview/issues/939
[#940]: https://github.com/XartLab/KATANAview/issues/940
[#157]: https://github.com/XartLab/KATANAview/issues/157
[#1784]: https://github.com/XartLab/KATANAview/issues/1784
[#2183]: https://github.com/XartLab/KATANAview/issues/2183
[#2189]: https://github.com/XartLab/KATANAview/issues/2189
[#2253]: https://github.com/XartLab/KATANAview/issues/2253
