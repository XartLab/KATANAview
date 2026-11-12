# TradingView 对齐表

TradingView 网页版图表（Supercharts）的功能逐行对 KatanaConsole 的图表面板与图表引擎：图型、内置指标与形态与策略、画图工具、图表设置、价格轴与时间轴、工具栏与图表交互。只对图表，不含选股器、观点、社交、券商。

- 来源：tradingview.com 帮助中心与 Charting Library 文档（逐页经 WebFetch 读取），调研于 2026-10-09；每行出处是直链。
- 第 2.7 节是只在 Advanced Charts / Trading Platform 库列表里出现的指标名；「未核实」一节是没找到一手来源的项，做到时要在 TradingView 里实际打开核对。
- 状态口径见 [对齐表说明](README.md#状态怎么定)；「issue」列是这一行归属的工作包，「—」表示已经有了。
- 「有入口」= 菜单、目录、设置项或按钮在，背后没实装，记为「没有」。状态是 2026-10-09 读代码判定的，没有逐项在浏览器里跑过。

## 统计

| 节 | 行数 | 有 | 部分 | 没有 | 等后端 | 不做 |
|---|---|---|---|---|---|---|
| 1. Chart types（图表类型） | 26 | 16 | 9 | 1 | 0 | 0 |
| 2. Built-in indicators（内置指标、形态、策略） | 365 | 165 | 18 | 101 | 81 | 0 |
| 3. Drawing tools（画图工具） | 139 | 52 | 53 | 32 | 2 | 0 |
| 4. Chart settings dialog（图表设置对话框） | 64 | 32 | 12 | 3 | 17 | 0 |
| 5. Price scale & time scale（价格轴与时间轴） | 34 | 20 | 6 | 3 | 5 | 0 |
| 6. Header / toolbars & chart features（顶部工具栏与图表交互） | 91 | 57 | 16 | 12 | 5 | 1 |
| 7. Other chart experience（其他） | 25 | 14 | 3 | 8 | 0 | 0 |
| 8. Platform outside the chart（图表之外的平台：筛选器、自选、告警、布局、交易、策略测试、小组件） | 62 | 24 | 21 | 13 | 3 | 1 |
| 未核实（有印象或有二手说法，没找到一手来源；审计时要实际打开 TradingView 核对） | 20 | 3 | 3 | 12 | 2 | 0 |
| **合计** | **826** | **383** | **141** | **185** | **115** | **2** |

## 1. Chart types（图表类型）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Bars | 美式 OHLC 柱线（分组：Bar charts。颜色等在 Settings → Symbol 设） | 有 | 图表 › 图表类型「美国线」（shared.ts CHART_TYPES bars） | — | https://www.tradingview.com/support/solutions/43000672403-understanding-bar-charts/ |
| 2 | Candles | 日本蜡烛图（分组：Japanese charts。显示开高低收） | 有 | 图表 › 图表类型「蜡烛」（默认） | — | https://www.tradingview.com/support/solutions/43000745269-introduction-to-candlestick-charts-and-patterns/ |
| 3 | Hollow candles | 空心蜡烛图（用空心/实心和颜色区分涨跌） | 有 | 图表 › 图表类型「空心蜡烛」 | — | https://www.tradingview.com/support/solutions/43000745270-hollow-candle-charts-explained/ |
| 4 | Volume candles | 量能蜡烛图（在蜡烛上体现成交量） | 有 | 图表 › 图表类型「成交量柱」（柱宽按成交量） | — | https://www.tradingview.com/support/solutions/43000724995-understanding-volume-candle-charts/ |
| 5 | Line | 折线图（连接各K线的价格） | 有 | 图表 › 图表类型「线」（线色固定主题橙，见 4.2） | — | https://www.tradingview.com/support/solutions/43000745271-learn-to-use-line-charts/ |
| 6 | Line with markers | 带点折线图（每个数据点画标记） | 有 | 图表 › 图表类型「带标记的线」 | — | https://www.tradingview.com/support/solutions/43000745273-what-are-line-with-markers-charts/ |
| 7 | Step line | 阶梯线（用水平段和垂直段相连） | 有 | 图表 › 图表类型「阶梯线」 | — | https://www.tradingview.com/support/solutions/43000745272-how-to-use-step-line-charts/ |
| 8 | Area | 面积图（折线下方填充） | 有 | 图表 › 图表类型「面积」 | — | https://www.tradingview.com/support/solutions/43000745274-area-charts-explained/ |
| 9 | HLC area | 高低收面积图（画最高、最低、收盘，不画开盘） | 有 | 图表 › 图表类型「HLC 面积」 | — | https://www.tradingview.com/support/solutions/43000709062-how-to-use-a-high-low-close-area-chart/ |
| 10 | Baseline | 基准线图（以基准价为界上下分两色） | 部分 | 图表 › 图表类型「基线」；基准固定在窗格正中（render/series.ts drawBaseline），不能设基准 | [#866] | https://www.tradingview.com/support/solutions/43000690232-baseline-charts-explained/ |
| 11 | Columns | 柱状图（适合经济数据（GDP、利率等）） | 有 | 图表 › 图表类型「柱状」 | — | https://www.tradingview.com/support/solutions/43000673912-learn-to-use-column-charts/ |
| 12 | High-low | 高低柱（每根柱只画高到低的区间） | 有 | 图表 › 图表类型「高低」 | — | https://www.tradingview.com/support/solutions/43000677196-understanding-high-low-charts/ |
| 13 | Heikin Ashi | 平均K线（平滑后的蜡烛） | 有 | 图表 › 图表类型「Heikin Ashi」（model/bars.ts heikinAshi） | — | https://www.tradingview.com/support/solutions/43000619436-understanding-heikin-ashi-charts/ |
| 14 | Renko | 砖形图（Box size assignment method：ATR / Traditional / Percentage (LTP)；ATR length 默认 14；Percentage 默认 1%；Source：close / OHLC；Up/Down/Projection bars 颜色；有 Renko wicks） | 部分 | 图表 › 周期面板「Renko」一节（砖高 N 跳、带影线、从逐笔建）；缺 ATR / 百分比定砖、Source、Projection 柱 | [#866] | https://www.tradingview.com/support/solutions/43000502284-understanding-renko-charts/ |
| 15 | Line break | 新价线（三线反转）（Number of lines（常用 3）；Up/Down/Projection bars 颜色） | 部分 | 图表 › 周期面板「Line break」一节：线数（默认 3）加每根时间柱的分钟数（取时间柱的收盘价；Line break 没有格子大小，逐笔上每动一跳就是一根线）；新线从上一根实体的边起；没收的那根时间柱画暂定线（涨跌色）；缺 Up/Down/Projection 柱各自的颜色；回放不支持（照 TradingView） | [#866] | https://www.tradingview.com/support/solutions/43000502273-introduction-to-line-break-charts/ |
| 16 | Kagi | 卡吉图（Box size assignment method：ATR / Traditional / Percentage (LTP)；Reversal amount；ATR length 默认 14） | 部分 | 图表 › 周期面板「Kagi」一节：反转量（最小价位数，Traditional 方法）；从逐笔建（每一笔的成交价当收盘价）；阳线粗 3px 涨色、阴线细 1px 跌色，往上超过前一个肩变阳、往下跌破前一个腰变阴、从突破的价位起换（经典 Kagi 的规则；TradingView 页面没写粗细与颜色怎么定，待核对），换方向处接水平线；缺 ATR / 百分比（LTP）定线长、Up/Down/Projection 线各自的颜色；回放不支持 | [#866] | https://www.tradingview.com/support/solutions/43000502272-learn-to-use-kagi-charts/ |
| 17 | Point & figure | 点数图（X/O）（Source（默认 Close）；Box size assignment method：ATR / Traditional / Percentage (LTP)；Reversal amount；One step back building） | 部分 | 图表 › 周期面板「P&F」一节：格子（最小价位数，Traditional 方法）加反转格数（默认 3）；从逐笔建（Source 取每一笔的成交价）；X 列涨色、O 列跌色，一格一个字母；缺 ATR / 百分比（LTP）定格子、Source 的 High/Low、One step back building、Up/Down/Projection 柱各自的颜色；回放不支持 | [#866] | https://www.tradingview.com/support/solutions/43000502276-learn-using-point-and-figure-charts/ |
| 18 | Range | 等幅K线（Range bars）（每根柱的价格幅度（1 range = 1 tick）；Phantom bars 补无成交的价位；可选柱线或蜡烛样式；选 Range 周期时图表类型自动切到 Range） | 部分 | 图表 › 周期面板「Range」一节（高低差 N 跳，图型任选）；缺 Phantom bars | [#866] | https://www.tradingview.com/support/solutions/43000474007-understanding-range-charts/ |
| 19 | Volume footprint | 成交量足迹图（Type：Buy and Sell / Delta / Total / Ladder；Row size：Auto（0.2×归一化 ATR）/ Manual（Ticks per row）；Display：Cluster / Profile；Value area、POC；Imbalance（Ratio 默认 300%、高亮、Stacked levels）；Show summary info：Info Box / Table（可选字段含 Delta、CVD、POC、OI 等）；背景渐变） | 部分 | 图表 › 图表类型「Footprint」+ Footprint 设置页：内容 / 显示方式（含 Ladder、Profile）/ 配色、自动或手动行高、价值区、POC、失衡；堆叠失衡另有指标；缺 Summary Info Box（集群统计表格可部分代替，无 OI 行） | [#834] | https://www.tradingview.com/support/solutions/43000726164-volume-footprint-charts-a-complete-guide/ |
| 20 | Time price opportunity (TPO) | 市场轮廓（TPO）图（Periods、Block size（5m–4h）、Row size、Ticks per row、Value area 70%、Blocks/Letters、Split by blocks、多时段（All/Each/Pre/Market/Post/Custom，最多 5 段）、POC、Poor high/low、Single prints、VAH/VAL、TPO midpoint、Open/Close、Initial balance、右侧附成交量分布、Summary info 面板） | 部分 | 图表 › 图表类型「TPO」+ TPO 设置页：日/周/月、块长=周期、行高、价值区 %、字母/色块、Split、POC、初始平衡；缺多时段、Poor high/low、Single prints、VAH/VAL 线、中点、开收盘标记、右侧成交量分布、Summary | [#867] | https://www.tradingview.com/support/solutions/43000725590-time-price-opportunity-charts-explained/ |
| 21 | Session volume profile (SVP) | 按时段的成交量分布图（作为图表类型；分组：Indicator-based charts） | 部分 | 作为指标有：指标库「按时段成交量分布」（volume-profile-tpo）；不是图表类型 | [#868] | https://www.tradingview.com/support/solutions/43000745275-session-volume-profile-charts-explained/ |
| 22 | Spread charts | 价差/合成图（在品种搜索里写表达式，运算符 + − * /，一个表达式最多 10 个不同品种；实时与历史构造不同，可能重绘） | 没有 | 有入口：品种搜索认得「SPY/GLD」这类比值（market/query.ts ratio），但不出结果（instruments.ts 对比值返回空） | [#854] | https://www.tradingview.com/support/solutions/43000502298-spread-charts-explained/ |
| 23 | Favorite chart types | 收藏图表类型（点星标后出现在顶部工具栏） | 有 | 图表类型菜单按 TV 分七组，每行有图标、键提示和星标；点亮的星在工具条上出现只有图标的按钮（悬停写名字，当前这个按下），后面一个只有 ▾ 的下拉；只收藏一个时就这一个按钮、点它开下拉；一个都没收藏时是当前图型的图标加 ▾；放不下时一起进 ⋮ | — | https://www.tradingview.com/support/solutions/43000662392/ |
| 24 | Tick-interval restriction | 价格型图表不支持 tick 周期（Renko、Line break、Kagi、PnF 在 tick 周期上不可用） | 有 | 限制项：我们的 Renko、Line break、Kagi、PnF 和 Tick 都是柱类型，二选一，不存在这个组合（它们从逐笔或时间柱的收盘价建，不是 tick 周期上的图型） | — | https://www.tradingview.com/support/solutions/43000711502-why-do-renko-line-break-kagi-and-pnf-chart-types-not-work-on-tick-based-intervals/ |
| 25 | Advanced Charts vs Trading Platform chart types | 库版本差异（库：两个库都有 Bars、Candles、Hollow candles、Line、Line with markers、Step line、Area、HLC area、Baseline、Columns、High-low、Heikin Ashi；Renko、PnF、Line Break、Kagi 只有 Trading Platform 有；Range bars 两个库都不支持） | 有 | 12 种基础类型全有；Renko、Range、Line break、Kagi、PnF 作为非时间柱有（各自缺的设置见 1.14–1.18） | — | https://tradingview.com/charting-library-docs/v28/getting_started/Key-Features |
| 26 | Lightweight Charts series types | 开源轻量库的系列类型（库：Candles、Line、Bars、Area、Baseline、Histogram，再加插件自定义系列（示例有 Stacked area、Heatmap、HLC area）；没有内置指标） | 有 | 引擎 seriesType 覆盖这 6 种（Histogram 即「柱状」），可画层 primitives 相当于插件；addSeries 只支持线/面积/蜡烛/美国线 | — | https://www.tradingview.com/lightweight-charts/ |

## 2. Built-in indicators（内置指标、形态、策略）

### 2.1 技术指标（帮助中心「Built-in indicators」文件夹里基于价格和成交量的指标，按字母序）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Accumulation Distribution (ADL) | 累积/派发线（量价） | 有 | 图表 › 指标库「ADL 累积派发线」（registry.ts adl） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 2 | Advance/Decline Line | 涨跌线（市场宽度） | 等后端 | 要全市场涨跌家数（市场宽度数据） | [#936] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 3 | Advance/Decline Ratio | 涨跌比（市场宽度） | 等后端 | 要全市场涨跌家数（市场宽度数据） | [#936] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 4 | Advance/Decline Ratio (Bars) | 涨跌比（按K线）（市场宽度） | 等后端 | 要全市场涨跌家数（市场宽度数据） | [#936] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 5 | Arnaud Legoux Moving Average | ALMA 均线（均线） | 有 | 搬自 lightweight-charts-indicators（id `alma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 6 | Aroon Indicator | 阿隆指标（趋势） | 有 | 搬自 lightweight-charts-indicators（id `aroon`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 7 | Aroon Oscillator | 阿隆振荡（趋势） | 有 | 搬自 lightweight-charts-indicators（id `aroon-oscillator`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 8 | Auto Fib Extension | 自动斐波那契扩展（自动画线类） | 有 | 图表 › 指标库「自动斐波那契扩展」（auto-fib-extension）：最后三个枢轴的趋势斐波扩展；Depth、Deviation、Reverse、往左延长、写层级 / 价格、1.618–4.236 可开；三点怎么选待核对 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 9 | Auto Fib Retracement | 自动斐波那契回撤（自动画线类） | 有 | 图表 › 指标库「自动斐波那契回撤」（auto-fib-retracement）：ZigZag 找枢轴（偏离阈值 = ATR(10) ÷ 收盘 × Deviation），最后一段上画 0–1 层级；Depth、Deviation、Reverse、往左延长、写层级 / 价格、1.618–4.236 可开；默认值待核对 | — | https://www.tradingview.com/support/solutions/43000585089-auto-fib-retracement/ |
| 10 | Auto key levels | 自动关键价位（自动画线类） | 有 | 图表 › 指标库「自动关键价位」（auto-key-levels）：最近几个确认的枢轴高低点画往右的线、价格轴标价；TradingView 的选位与合并规则没公开，用枢轴近似 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 11 | Auto Pitchfork | 自动叉子线（自动画线类） | 没有 | — | [#893] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 12 | Auto trendlines | 自动趋势线（自动画线类） | 没有 | — | [#893] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 13 | Average Daily Range (ADR) | 平均日波幅（波动） | 有 | 搬自 lightweight-charts-indicators（id `adr`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 14 | Average Directional Index (ADX) | 平均趋向指数（趋势强度） | 有 | 图表 › 指标库「ADX 趋向指标」：DI 长度、ADX 平滑，同时画 ±DI | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 15 | Average True Range (ATR) | 平均真实波幅（波动） | 有 | 搬自 lightweight-charts-indicators（id `atr`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 16 | Awesome Oscillator (AO) | 动量震荡（AO）（比尔·威廉姆斯） | 有 | 搬自 lightweight-charts-indicators（id `awesome-oscillator`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 17 | Balance of Power (BOP) | 多空力量平衡（动量） | 有 | 图表 › 指标库「多空力量平衡」（balance-of-power） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 18 | BBTrend | 布林趋势（基于布林带的趋势指标） | 有 | 搬自 lightweight-charts-indicators（id `bbtrend`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 19 | Bollinger Bands (BB) | 布林带（通道/波动） | 有 | 图表 › 指标库「布林带」：长度、倍数、来源、均线类型（SMA、EMA、SMMA (RMA)、WMA、VWMA）、位移 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 20 | Bollinger Bands %b | 布林 %b（价格在带内的位置） | 有 | 搬自 lightweight-charts-indicators（id `bb-percent-b`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 21 | Bollinger BandWidth (BBW) | 布林带宽（波动） | 有 | 搬自 lightweight-charts-indicators（id `bb-bandwidth`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 22 | Bollinger Bars | 布林柱（基于布林带的K线显示） | 有 | 搬自 lightweight-charts-indicators（id `bb-bars`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 23 | Bull Bear Power | 牛熊力量（动量） | 有 | 搬自 lightweight-charts-indicators（id `bull-bear-power`） | — | https://www.tradingview.com/support/solutions/43000717955-bull-bear-power/ |
| 24 | Chaikin Money Flow (CMF) | 蔡金资金流（量价） | 有 | 搬自 lightweight-charts-indicators（id `chaikin-mf`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 25 | Chaikin Oscillator | 蔡金振荡（量价） | 有 | 搬自 lightweight-charts-indicators（id `chaikin-osc`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 26 | Chande Kroll Stop | 钱德-克罗尔止损（止损线） | 有 | 搬自 lightweight-charts-indicators（id `chande-kroll-stop`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 27 | Chande Momentum Oscillator (CMO) | 钱德动量振荡（动量） | 有 | 搬自 lightweight-charts-indicators（id `chande-mo`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 28 | Chandelier Exit | 吊灯止损（基于 ATR 的离场线） | 有 | 图表 › 指标库「吊灯止损」（id `chandelier-exit`）：多头离场线 = 最高价 − ATR × 倍数，空头离场线 = 最低价 + ATR × 倍数，蓝、橙两条；长度 / ATR 长度 / ATR 倍数默认 22 / 22 / 3（页面没写默认值，取经典值，待核对）；没有「周期」输入。2026-10-26 读自该指标页 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 29 | Chop Zone | 震荡区着色（趋势/震荡） | 有 | 搬自 lightweight-charts-indicators（id `chop-zone`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 30 | Choppiness Index (CHOP) | 震荡指数（趋势/震荡） | 有 | 搬自 lightweight-charts-indicators（id `choppiness`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 31 | Commodity Channel Index (CCI) | 顺势指标 CCI（动量） | 有 | 图表 › 指标库「CCI 顺势指标」：长度、来源（默认 (高+低+收)/3）、平滑（无、SMA、SMA + 布林带、EMA、SMMA (RMA)、WMA、VWMA，长度、布林带倍数） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 32 | Connors RSI (CRSI) | 康纳斯 RSI（动量） | 有 | 搬自 lightweight-charts-indicators（id `connors-rsi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 33 | Coppock Curve | 估波曲线（动量） | 有 | 搬自 lightweight-charts-indicators（id `coppock-curve`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 34 | Correlation Coefficient (CC) | 相关系数（与另一品种的相关性） | 没有 | 要第二个品种的序列（比较品种已能接） | [#854] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 35 | Cumulative Volume Delta | 累计成交量差（CVD）（订单流） | 有 | 图表 › 指标库「CVD 累计成交量差」：蜡烛/柱/线，按会话（UTC 日、某点、不清零）清零；从逐笔算 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 36 | Cumulative Volume Index (CVI) | 累计成交量指数（市场宽度） | 等后端 | 要全市场涨跌成交量（市场宽度数据） | [#936] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 37 | Detrended Price Oscillator (DPO) | 去趋势价格振荡（周期） | 有 | 搬自 lightweight-charts-indicators（id `dpo`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 38 | Directional Movement (DMI) | 趋向指标 DMI（趋势） | 有 | 图表 › 指标库「ADX 趋向指标」同时画 +DI、−DI、ADX | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 39 | Donchian Channels (DC) | 唐奇安通道（通道） | 有 | 搬自 lightweight-charts-indicators（id `donchian`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 40 | Double Exponential Moving Average | 双指数均线 DEMA（均线（帮助中心标题误写为 "(EMA)"）） | 有 | 搬自 lightweight-charts-indicators（id `dema`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 41 | Ease of Movement (EOM) | 简易波动指标（量价） | 有 | 搬自 lightweight-charts-indicators（id `eom`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 42 | Elder's Force Index (EFI) | 埃尔德强力指数（量价） | 有 | 搬自 lightweight-charts-indicators（id `elder-force`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 43 | Envelope (ENV) | 包络线（通道） | 有 | 搬自 lightweight-charts-indicators（id `envelope`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 44 | Exponential Moving Average | 指数均线 EMA（均线） | 有 | 图表 › 指标库「EMA 指数均线」：长度、来源、位移、平滑（类型、长度、布林带倍数，同 CCI） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 45 | Fisher Transform | 费舍尔变换（振荡） | 有 | 搬自 lightweight-charts-indicators（id `fisher-transform`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 46 | Historical Volatility | 历史波动率（波动） | 有 | 搬自 lightweight-charts-indicators（id `hist-volatility`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 47 | Hull Moving Average | 赫尔均线 HMA（均线） | 有 | 搬自 lightweight-charts-indicators（id `hma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 48 | Ichimoku Cloud | 一目均衡表（趋势） | 有 | 图表 › 指标库「一目均衡表」：转换线、基准线、先行带 B、位移（默认 9/26/52/26） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 49 | Kaufman's Adaptive Moving Average (KAMA) | 考夫曼自适应均线（均线） | 有 | 图表 › 指标库「考夫曼自适应均线 KAMA」（id `kama`）：来源、ER 长度、快线长度、慢线长度，默认 10 / 2 / 30（页面没写默认值，取 Kaufman 经典值，待核对）；公式同页面（SC = (ER × (快 SC − 慢 SC) + 慢 SC)²）。ATAS 默认值的另一个在 `ama` | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 50 | Keltner Channels (KC) | 肯特纳通道（通道） | 有 | 搬自 lightweight-charts-indicators（id `keltner`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 51 | Klinger Oscillator | 克林格成交量振荡（量价） | 有 | 搬自 lightweight-charts-indicators（id `klinger`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 52 | Know Sure Thing (KST) | 确然指标 KST（动量） | 有 | 搬自 lightweight-charts-indicators（id `kst`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 53 | Least Squares Moving Average | 最小二乘均线 LSMA（均线） | 有 | 搬自 lightweight-charts-indicators（id `lsma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 54 | Linear Regression | 线性回归（回归） | 有 | 图表 › 指标库「线性回归通道」（id `linear-regression`）：根数（默认 100）、上下轨偏差（默认 2）、显示上轨 / 下轨、来源；只在最近「根数」根上画回归线与上下轨，轨 = 回归线 ± 偏差 × 残差标准差（除以根数，页面没写分母，待核对）。回归曲线逐根滚动的是 `lsma`（搜「Linear Regression Curve」也找得到） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 55 | MA Cross | 均线交叉（两条均线加交叉标记） | 有 | 搬自 lightweight-charts-indicators（id `ma-cross`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 56 | Mass Index | 梅斯线（波动/反转） | 有 | 搬自 lightweight-charts-indicators（id `mass-index`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 57 | McGinley Dynamic | 麦金利动态均线（均线） | 有 | 搬自 lightweight-charts-indicators（id `mc-ginley-dynamic`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 58 | Median | 中位数（统计） | 有 | 搬自 lightweight-charts-indicators（id `median`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 59 | Momentum | 动量（动量） | 有 | 搬自 lightweight-charts-indicators（id `momentum`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 60 | Money Flow (MFI) | 资金流量指数（量价） | 有 | 图表 › 指标库「MFI 资金流量」（长度） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 61 | Moon Phases | 月相（在图上标新月/满月） | 有 | 搬自 lightweight-charts-indicators（id `moon-phases`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 62 | Moving average convergence divergence (MACD) | MACD（动量） | 有 | 图表 › 指标库「MACD」：快/慢/信号、来源、振荡线与信号线的均线类型（EMA、SMA） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 63 | Moving Average Ribbon | 均线带（多条均线） | 有 | 搬自 lightweight-charts-indicators（id `ma-ribbon`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 64 | Moving Averages | 均线（总述）（均线家族说明） | 有 | 均线类型共用一份（SMA、EMA、SMMA (RMA)、WMA、VWMA、HMA、DEMA、TEMA、LSMA）：均线通道、多重均线可选全部，布林带、MACD、各指标的平滑按 TradingView 取子集；ALMA、McGinley 等是各自的指标（见本节各行） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 65 | MovingAvg Cross | 价格与均线交叉（均线） | 有 | 指标「价格穿均线」：均线（默认 SMA 9）加穿越箭头，确认根数默认 1（registry.ts ma-price-cross，判定见 crosses.ts） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 66 | MovingAvg2Line Cross | 双均线交叉（均线） | 有 | 指标「双均线交叉」：快 9 慢 18（默认 SMA）两条线，金叉、死叉那一根画箭头（registry.ts ma2-cross） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 67 | Multi-Time Period Charts | 多周期K线叠加（在当前图上画更高周期的K线框） | 没有 | — | [#858] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 68 | Negative Volume Index (NVI) | 负量指标（量价） | 有 | 搬自 lightweight-charts-indicators（id `nvi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 69 | Net Volume | 净成交量（量价） | 有 | 搬自 lightweight-charts-indicators（id `net-volume`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 70 | On Balance Volume (OBV) | 能量潮（量价） | 有 | 图表 › 指标库「OBV 能量潮」 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 71 | Parabolic SAR (SAR) | 抛物线转向（趋势/止损） | 部分 | 图表 › 指标库「抛物线 SAR」：加速因子、最大值；Start 与 Increment 合成一个 | [#674] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 72 | Percentage Price Oscillator (PPO) | 价格百分比振荡（动量） | 有 | 搬自 lightweight-charts-indicators（id `price-oscillator`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 73 | Percentage Volume Oscillator (PVO) | 成交量百分比振荡（成交量） | 有 | 图表 › 指标库「成交量震荡指标 VO」：搬自 lightweight-charts-indicators（id `volume-osc`），它就是 PVO（快慢均线之差占慢线的百分比，另有信号线与柱），搜「Percentage Volume Oscillator」也找得到 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 74 | Performance | 绩效（涨跌幅表现） | 没有 | — | [#910] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 75 | Pivot Points High Low | 高低点枢轴（摆动高低点标注） | 有 | 图表 › 指标库「高低点枢轴」（pivots-high-low）：高点、低点左右各几根，价格写在标签里 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 76 | Pivot Points Standard | 标准枢轴点（六种算法：Traditional、Fibonacci、Woodie、Classic、DM、Camarilla） | 有 | 图表 › 指标库「标准枢轴点」（pivots）：六种算法、枢轴周期（自动 / 日 / 周 / 月 / 季 / 年）、往回几段、标签与价格、各级别开关；上一段的高低收按图上的 K 线算（没有单独的日线数据） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 77 | Positive Volume Index (PVI) | 正量指标（量价） | 有 | 搬自 lightweight-charts-indicators（id `pvi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 78 | Price Momentum Oscillator (PMO) | 价格动量振荡（动量） | 有 | 图表 › 指标库「价格动量振荡 PMO」（id `pmo`）：一根 ROC 做 2/长度 1 平滑、×10、再做 2/长度 2 平滑，信号线是 PMO 的 EMA；长度 1 / 长度 2 / 信号线默认 35 / 20 / 10（页面没写默认值，取 Swenlin 经典值，待核对）；平滑以第一个 ROC 起算。2026-10-26 读自该指标页 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 79 | Price Volume Trend (PVT) | 量价趋势（量价） | 有 | 搬自 lightweight-charts-indicators（id `pvt`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 80 | Pring's Special K | 普林格特殊K（动量） | 有 | 搬自 lightweight-charts-indicators（id `prings-special-k`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 81 | Rank Correlation Index (RCI) | 等级相关指数（动量） | 有 | 搬自 lightweight-charts-indicators（id `rci`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 82 | Rate of Change (ROC) | 变动率（动量） | 有 | 搬自 lightweight-charts-indicators（id `roc`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 83 | RCI Ribbon | RCI 带（多条 RCI） | 有 | 搬自 lightweight-charts-indicators（id `rci-ribbon`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 84 | Relative Strength Index (RSI) | 相对强弱指数（动量） | 部分 | 图表 › 指标库「RSI 相对强弱」：长度、来源、平滑（类型、长度、布林带倍数，同 CCI）；缺背离（Calculate Divergence） | [#675] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 85 | Relative Vigor Index | 相对活力指数（动量） | 有 | 搬自 lightweight-charts-indicators（id `rvi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 86 | Relative Volatility Index | 相对波动指数（波动） | 有 | 搬自 lightweight-charts-indicators（id `rvol`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 87 | Relative Volume at Time | 同时段相对成交量（成交量） | 有 | 搬自 lightweight-charts-indicators（id `relative-volume-at-time`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 88 | Rob Booker - ADX Breakout | Rob Booker ADX 突破（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 89 | Rob Booker - Knoxville Divergence | Rob Booker 诺克斯维尔背离（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 90 | Rob Booker Intraday Pivot Points | Rob Booker 日内枢轴（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 91 | Rob Booker Missed Pivot Points | Rob Booker 未触及枢轴（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 92 | Rob Booker Reversal | Rob Booker 反转（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 93 | Rob Booker Ziv Ghost Pivots | Rob Booker Ziv 幽灵枢轴（作者系列） | 没有 | — | [#922] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 94 | RSI divergence indicator | RSI 背离（自动标背离） | 有 | 指标「RSI 背离」：RSI 副图，常规背离（默认开）与隐藏背离（默认关）的 Bull / Bear 标签画在主图那一根外侧；TradingView 画在 RSI 那一格（registry.ts rsi-divergence） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 95 | Seasonality | 季节性（按年叠加的走势（另见数据类型切换器里的 Seasonals）） | 没有 | — | [#910] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 96 | Simple Moving Average | 简单均线 SMA（均线） | 有 | 图表 › 指标库「SMA 均线」：长度、来源、位移、平滑（类型、长度、布林带倍数，同 CCI） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 97 | SMI Ergodic Indicator | SMI 遍历指标（动量） | 有 | 搬自 lightweight-charts-indicators（id `smi-ergodic`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 98 | SMI Ergodic Oscillator | SMI 遍历振荡（动量） | 有 | 搬自 lightweight-charts-indicators（id `smi-ergodic-osc`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 99 | Smoothed Moving Average | 平滑均线 SMMA（均线） | 有 | 搬自 lightweight-charts-indicators（id `smma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 100 | Stochastic (STOCH) | 随机指标 KD（动量） | 有 | 图表 › 指标库「随机指标 KD」：%K 长度、%K 平滑、%D 平滑 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 101 | Stochastic Momentum Index (SMI) | 随机动量指数（动量） | 有 | 图表 › 指标库「随机动量指数 SMI（含 EMA 线）」（id `smi`）：%K 长度 / %D 长度 / EMA 长度默认 10 / 3 / 3，画 SMI 与它的 EMA 两条线和 ±40、0 参考线，公式同页面（200 × emaEma(相对区间) / emaEma(高低区间)）。ATAS 取法（只画平滑后的一条，默认 10 / 10 / 15）的另一个在 `stochastic-momentum` | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 102 | Stochastic RSI (STOCH RSI) | 随机 RSI（动量） | 有 | 搬自 lightweight-charts-indicators（id `stoch-rsi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 103 | Supertrend | 超级趋势（趋势/止损） | 有 | 搬自 lightweight-charts-indicators（id `supertrend`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 104 | Technical Ratings | 技术评级（汇总多个均线和振荡指标的买卖评级） | 没有 | — | [#910] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 105 | Time Weighted Average Price | 时间加权均价 TWAP（均价） | 有 | 搬自 lightweight-charts-indicators（id `twap`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 106 | Trading Sessions | 交易时段（在图上标出交易时段） | 没有 | 有入口：指标库「时段着色」（session-color，CATALOG_ONLY） | [#593] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 107 | Trend Strength Index | 趋势强度指数（趋势） | 有 | 搬自 lightweight-charts-indicators（id `trend-strength`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 108 | Triple EMA | 三重指数均线 TEMA（均线） | 有 | 搬自 lightweight-charts-indicators（id `tema`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 109 | TRIX | 三重指数平滑振荡（动量） | 有 | 搬自 lightweight-charts-indicators（id `trix`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 110 | True Strength Index | 真实强度指数 TSI（动量） | 有 | 搬自 lightweight-charts-indicators（id `tsi`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 111 | Ulcer Index | 溃疡指数（回撤风险） | 有 | 搬自 lightweight-charts-indicators（id `ulcer-index`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 112 | Ultimate Oscillator (UO) | 终极振荡（动量） | 有 | 搬自 lightweight-charts-indicators（id `ultimate-osc`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 113 | Up/Down Volume | 上涨/下跌成交量（订单流） | 有 | 搬自 lightweight-charts-indicators（id `up-down-volume`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 114 | Visible Average Price | 可见区均价（当前可见范围的均价线） | 有 | 图表 › 指标库「可见区均价」（visible-average-price）：看得见的柱的来源价平均，平移缩放后重算；来源、线宽、价格轴标价 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 115 | Volatility Stop | 波动止损（止损线） | 有 | 搬自 lightweight-charts-indicators（id `volatility-stop`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 116 | Volume | 成交量（有成交量数据的品种默认添加（库）） | 有 | 图表 › 指标库「成交量」（带均量线）；主图另有默认叠加的成交量 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 117 | Volume Delta | 成交量差（逐根）（订单流） | 有 | 图表 › 指标库「Delta 成交量差」：蜡烛（影线是柱内 Delta 极值）/ 高低柱 / 柱状 / 美国线，从逐笔算 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 118 | Volume Weighted Average Price (VWAP) | 成交量加权均价（均价） | 有 | 搬自 lightweight-charts-indicators（id `vwap`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 119 | Volume-Weighted Moving Average (VWMA) | 成交量加权均线（均线） | 有 | 搬自 lightweight-charts-indicators（id `vwma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 120 | Vortex Indicator | 涡旋指标（趋势） | 有 | 搬自 lightweight-charts-indicators（id `vortex`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 121 | VWAP Auto Anchored | 自动锚定 VWAP（自动选锚点） | 没有 | 有入口：绘图「锚定 VWAP」画不了；没有自动锚定 | [#679] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 122 | Weighted Moving Average | 加权均线 WMA（均线） | 有 | 搬自 lightweight-charts-indicators（id `wma`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 123 | Williams %R (%R) | 威廉指标（动量） | 有 | 搬自 lightweight-charts-indicators（id `williams-r`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 124 | Williams Alligator | 鳄鱼线（比尔·威廉姆斯） | 有 | 搬自 lightweight-charts-indicators（id `williams-alligator`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 125 | Williams fractal indicator | 分形（比尔·威廉姆斯） | 有 | 搬自 lightweight-charts-indicators（id `williams-fractals`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 126 | Woodies CCI | 伍迪 CCI（动量） | 有 | 搬自 lightweight-charts-indicators（id `woodies-cci`） | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 127 | Zigzag indicator | 之字转向（摆动） | 有 | 图表 › 指标库「之字转向 ZigZag」（zigzag）：反转偏离、枢轴腿、延伸到最后一根、反转价 / 变化 / 累计成交量标签 | — | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |

### 2.2 数据类内置指标（加密链上、衍生品、ETF、基本面、分析师数据，依赖 TradingView 数据源）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 128 | 1 year active supply % | 一年内活跃供应占比（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 129 | 24-hour Volume | 24 小时成交量（加密） | 部分 | 工具条上的「24H 成交量」块：图上最近 24 小时的柱的成交量之和（基础币个数，只靠图上的柱，不等数据源；数据不够 24 小时时标签写算到几小时，月线、Renko、周线这类切不出 24 小时的没有）；窗口取法待核对 TradingView 原文。「24H 成交额」另放一块（数据源给的计价币数，两个量不混）；还没有画成指标 | [#779] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 130 | Active addresses with contracts | 与合约交互的活跃地址（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 131 | Addresses with balance ≥ X (% of supply) | 余额 ≥ X（占供应%）的地址数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 132 | Addresses with balance ≥ X (USD) | 余额 ≥ X 美元的地址数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 133 | Analyst price forecast | 分析师价格预测（分析师数据） | 等后端 | 要分析师数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 134 | Average transaction volume | 平均交易额（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 135 | Basis | 基差（衍生品） | 等后端 | 要现货/指数与期货的对应价格序列 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 136 | Block height | 区块高度（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 137 | Blocks mined | 出块数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 138 | Created UTXOs | 新建 UTXO 数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 139 | Difficulty | 挖矿难度（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 140 | Dividend Yield | 股息率（基本面） | 等后端 | 要股票基本面数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 141 | El Salvador Government balance | 萨尔瓦多政府持仓（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 142 | ETF balances | ETF 持仓（ETF） | 等后端 | 要 ETF 数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 143 | ETF flows | ETF 资金流（ETF） | 等后端 | 要 ETF 数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 144 | Ethereum new deposits | 以太坊新增质押存款（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 145 | Ethereum new unique depositors | 以太坊新增质押人数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 146 | Ethereum new value staked | 以太坊新增质押量（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 147 | Ethereum total number of deposits | 以太坊质押存款总数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 148 | Ethereum total unique depositors | 以太坊质押总人数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 149 | Ethereum total value staked | 以太坊质押总量（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 150 | Funding rate | 资金费率（衍生品（帮助文章标题 "Funding rate: a guide to market sentiment"）） | 等后端 | 品种目录只有当前资金费率（自选可开列）；画成指标要资金费率历史 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 151 | Hash Rate | 算力（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 152 | Held tokens in addresses ≥ X (% of supply) | 大户持币占比（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 153 | Held tokens in addresses ≥ X (tokens) | 大户持币量（枚）（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 154 | Held tokens in addresses ≥ X (USD) | 大户持币量（美元）（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 155 | Index price | 指数价格（衍生品） | 等后端 | 要指数价格序列 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 156 | Large transaction volume | 大额交易量（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 157 | Liquidation data | 爆仓数据（衍生品（帮助文章标题 "Liquidation data: what to watch and why it matters"）） | 没有 | 数据已有：模拟市场给强平历史与实时（datafeed liquidations，「成交与强平」面板在用）；图上没有这个指标 | [#832] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 158 | Long / Short Ratio Accounts | 多空账户比（衍生品） | 等后端 | 要多空账户比数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 159 | Long Short Accounts % | 多空账户占比（衍生品） | 等后端 | 要多空账户比数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 160 | Mark price | 标记价格（衍生品） | 等后端 | 要标记价格序列 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 161 | Mean block interval | 平均出块间隔（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 162 | Mean block size in bytes | 平均区块大小（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 163 | Mean gas used | 平均 gas 消耗（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 164 | Mean transaction fees | 平均手续费（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 165 | Mean transaction gas limit | 平均 gas 上限（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 166 | Mean transaction gas price | 平均 gas 价格（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 167 | Mean transaction size in bytes | 平均交易大小（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 168 | Mean transfer volume | 平均转账额（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 169 | Mean UTXO value created | 新建 UTXO 平均价值（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 170 | Mean UTXO value spent | 花费 UTXO 平均价值（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 171 | Median block interval | 出块间隔中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 172 | Median gas used | gas 消耗中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 173 | Median transaction fees | 手续费中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 174 | Median transaction gas limit | gas 上限中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 175 | Median transaction gas price | gas 价格中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 176 | Median transfer volume | 转账额中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 177 | Median UTXO value created | 新建 UTXO 价值中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 178 | Median UTXO value spent | 花费 UTXO 价值中位数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 179 | Open Interest | 持仓量（衍生品（另有文章 "Understanding crypto open interest"）） | 等后端 | 有入口：指标库「持仓量」（open-interest，CATALOG_ONLY）；要持仓量历史 | [#903] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 180 | Power-Law Model | 幂律模型（加密价格模型） | 没有 | 只用价格和日期，有长期日线即可算 | [#910] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 181 | Premium | 溢价（衍生品） | 等后端 | 要现货/指数与期货的对应价格序列 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 182 | Price target - indicator | 目标价（分析师数据） | 等后端 | 要分析师数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 183 | Realized market cap | 已实现市值（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 184 | Receiving addresses | 接收地址数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 185 | RVT ratio, 90 days | 90 日 RVT 比率（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 186 | Sending addresses | 发送地址数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 187 | Spent Output Profit Ratio (SOPR) | 已花费输出盈利率（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 188 | Spent UTXOs | 花费 UTXO 数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 189 | Stock-to-Flow Ratio in USD | 存量/流量比（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 190 | Supply Equality Ratio | 供应均等比（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 191 | Top trader long/short accounts | 大户多空账户（衍生品） | 等后端 | 要大户多空数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 192 | Top trader long/short accounts ratio | 大户多空账户比（衍生品） | 等后端 | 要大户多空数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 193 | Top trader long/short positions | 大户多空持仓（衍生品） | 等后端 | 要大户多空数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 194 | Top trader long/short positions ratio | 大户多空持仓比（衍生品） | 等后端 | 要大户多空数据 | [#904] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 195 | Total block size in bytes | 区块总大小（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 196 | Total gas used | gas 总消耗（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 197 | Total transactions size in bytes | 交易总大小（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 198 | Total UTXO value created | 新建 UTXO 总价值（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 199 | Total UTXO value spent | 花费 UTXO 总价值（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 200 | Total UTXOs | UTXO 总数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 201 | Transaction fees | 交易手续费（链上（文件夹里有两条同名文章）） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 202 | Transaction rate | 交易速率（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 203 | Transfer count | 转账笔数（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 204 | Transfer rate | 转账速率（链上） | 等后端 | 要链上数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 205 | US spot crypto ETF balances | 美国现货加密 ETF 持仓（ETF） | 等后端 | 要 ETF 数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |
| 206 | US spot crypto ETF flows | 美国现货加密 ETF 资金流（ETF） | 等后端 | 要 ETF 数据 | [#173] | https://www.tradingview.com/support/folders/43000587405-built-in-indicators/ |

> 整个文件夹按标题数一共 209 条，2.1 加 2.2 共 206 行。少的 3 条是：教程 "Learn using seasonals"（对应 2.1 的 Seasonality）、教程 "Understanding crypto open interest"（并入 Open Interest）、重复的 "Transaction fees"。

### 2.3 Volume profile（成交量分布系列）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 207 | Visible Range Volume Profile (VRVP) | 可见范围成交量分布（跟着屏幕可见区间重算；没有 Histogram Box） | 有 | 图表 › 指标库「可见范围成交量分布」（volume-profile-visible）：行数/每行跳数、买卖/总量/Delta/笔数、价值区、宽度、左右、POC、VA 线、延长 | — | https://www.tradingview.com/support/solutions/43000703076-visible-range-volume-profile/ |
| 208 | Fixed Range Volume Profile (FRVP) | 固定区间成交量分布（两个锚点；有 Extend Right（把锚点右侧的新K线也算进去）；也是一个画图工具，见 3.5） | 有 | 做成画图工具（TradingView 现在也是画图工具，见 3.61）：绘图栏「预测 · 成交量 · 区间 › 固定范围成交量分布」点两个锚点画；输入页行布局（行数 / 每行跳动点数）、行大小、成交量（涨跌 / 总量 / Delta）、价值区成交量（默认 70%）、向右延长；样式页 POC、VAH、VAL、动态 POC、动态价值区的线 | — | https://www.tradingview.com/support/solutions/43000480324-fixed-range-volume-profile-indicator/ |
| 209 | Session Volume Profile (SVP) | 时段成交量分布（Sessions：All / Each (pre-market, market, post-market) / Pre-market / Market / Post-market（显示延长时段时才有）） | 部分 | 图表 › 指标库「按时段成交量分布」（UTC 日，可改起点）；缺 Sessions（盘前/盘中/盘后）选项，加密用不上 | [#830] | https://www.tradingview.com/blog/en/volume-profiles-new-and-improved-31068/ |
| 210 | Session Volume Profile HD | 高精度时段成交量分布（POC/VAH/VAL 可延长） | 部分 | 行数固定，不随缩放变细；POC、价值区线可延长到右边 | [#830] | https://www.tradingview.com/support/solutions/43000557450-session-volume-profile-hd/ |
| 211 | Periodic Volume Profile (PVP) | 周期成交量分布（Period：倍数加 Day / Week / Month） | 部分 | 「按时段成交量分布」时段可选 M1…6 小时、日、周、月；缺倍数（如 2 日） | [#830] | https://www.tradingview.com/support/solutions/43000703071-periodic-volume-profile/ |
| 212 | Auto Anchored Volume Profile (AAVP) | 自动锚定成交量分布（Anchor：Highest High / Lowest Low / Highest Volume，在 Length 根内找锚点） | 部分 | 图表 › 指标库「自动锚定成交量分布」（volume-profile-auto-anchored）：锚点 Auto / 最高价最高 / 最低价最低 / 成交量最大（最近 Length 根，默认 20）/ 日 / 周 / 月 / 季 / 年 / 十年 / 百年，行数 / 每行跳数、买卖 / 总量 / Delta / 笔数、价值区、POC、VA 线、动态 POC / 价值区；缺 Earnings / Dividends / Splits（要公司事件数据） | [#679] | https://www.tradingview.com/support/solutions/43000703077-auto-anchored-volume-profile/ |
| 213 | Volume (Up/Down, Total, Delta) | 分布显示内容（Inputs 里的 Volume：每行显示总量 / 上涨与下跌量 / 差值） | 有 | 分布参数「量」：买卖、总量、Delta、笔数 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 214 | Row size / Rows layout | 行数/行高（用户自定行数） | 有 | 分布参数「行怎么分」：按行数 / 每行几个最小价位 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 215 | Value Area Volume | 价值区百分比（默认 70%，可调） | 有 | 分布参数「价值区（%）」，默认 70 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 216 | POC | 控制点（显示/隐藏） | 有 | 分布参数「画 POC 线」 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 217 | VAH / VAL | 价值区上沿/下沿线（所有成交量分布都有） | 有 | 分布参数「画价值区上下沿的线」 | — | https://www.tradingview.com/blog/en/volume-profiles-new-and-improved-31068/ |
| 218 | Developing POC | 动态 POC（显示盘中 POC 的移动轨迹） | 有 | 成交量分布三个指标（可见范围、按时段、自动锚定）的参数「画动态 POC」：每根收完时那一截的 POC 画成红色阶梯线，分布之间不连；固定范围 / 锚定成交量分布画图工具样式页「动态 POC」 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 219 | Developing VA | 动态价值区（显示盘中价值区的变化） | 有 | 同上，参数「画动态价值区」：价值区上下沿两条蓝色阶梯线；画图工具样式页「动态价值区」 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 220 | Extend POC/VAH/VAL | 延长关键线（PVP、SVP、SVP HD 可延长到与最近K线相交） | 部分 | POC、价值区线能画到图的右边；不是延到与 K 线相交即止 | [#830] | https://www.tradingview.com/blog/en/volume-profiles-new-and-improved-31068/ |
| 221 | Values | 数字标注（在柱子上标数值） | 没有 | — | [#830] | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 222 | Width / Placement | 宽度与左右放置（Width 是占框的百分比；Placement 选左或右） | 有 | 分布参数「最长的行占框宽（%）」「画在 / 从哪边画」 | — | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |
| 223 | Histogram Box | 分布外框（VRVP 没有） | 没有 | — | [#830] | https://www.tradingview.com/support/solutions/43000502040-volume-profile/ |

### 2.4 Candlestick patterns（K线形态，自动识别，Technicals → Patterns）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 224 | Automatic candlestick pattern detection | K线形态自动识别（总述）（标签颜色：看涨蓝、看跌红、双向灰；悬停显示说明；可作为警报条件） | 有 | 搬自 lightweight-charts-indicators（id `pattern-all-patterns`） | — | https://www.tradingview.com/support/solutions/43000584462-automatic-candlestick-pattern-detection/ |
| 225 | Abandoned Baby - Bearish | 看跌弃婴（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-abandoned-baby-bearish`） | — | https://www.tradingview.com/support/solutions/43000583765-abandoned-baby-bearish/ |
| 226 | Abandoned Baby - Bullish | 看涨弃婴（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-abandoned-baby-bullish`） | — | https://www.tradingview.com/support/solutions/43000583766-abandoned-baby-bullish/ |
| 227 | Dark Cloud Cover - Bearish | 乌云盖顶（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-dark-cloud-cover`） | — | https://www.tradingview.com/support/solutions/43000592563-dark-cloud-cover-bearish/ |
| 228 | Doji | 十字星（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-doji`） | — | https://www.tradingview.com/support/solutions/43000583767-doji/ |
| 229 | Doji Star - Bearish | 看跌十字星（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-doji-star-bearish`） | — | https://www.tradingview.com/support/solutions/43000592727-doji-star-bearish/ |
| 230 | Doji Star - Bullish | 看涨十字星（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-doji-star-bullish`） | — | https://www.tradingview.com/support/solutions/43000592726-doji-star-bullish/ |
| 231 | Downside Tasuki Gap - Bearish | 下跌跳空并列（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-downside-tasuki-gap`） | — | https://www.tradingview.com/support/solutions/43000592723-downside-tasuki-gap-bearish/ |
| 232 | Dragonfly Doji - Bullish | 蜻蜓十字（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-dragonfly-doji`） | — | https://www.tradingview.com/support/solutions/43000583768-dragonfly-doji-bullish/ |
| 233 | Engulfing - Bearish | 看跌吞没（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-engulfing-bearish`） | — | https://www.tradingview.com/support/solutions/43000583769-engulfing-bearish/ |
| 234 | Engulfing - Bullish | 看涨吞没（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-engulfing-bullish`） | — | https://www.tradingview.com/support/solutions/43000583771-engulfing-bullish/ |
| 235 | Evening Doji Star - Bearish | 黄昏十字星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-evening-doji-star`） | — | https://www.tradingview.com/support/solutions/43000592705-evening-doji-star-bearish/ |
| 236 | Evening Star - Bearish | 黄昏之星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-evening-star`） | — | https://www.tradingview.com/support/solutions/43000583772-evening-star-bearish/ |
| 237 | Falling Three Methods - Bearish | 下降三法（5 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-falling-three-methods`） | — | https://www.tradingview.com/support/solutions/43000592712-falling-three-methods-bearish/ |
| 238 | Falling Window - Bearish | 向下跳空窗口（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-falling-window`） | — | https://www.tradingview.com/support/solutions/43000592713-falling-window-bearish/ |
| 239 | Gravestone Doji - Bearish | 墓碑十字（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-gravestone-doji`） | — | https://www.tradingview.com/support/solutions/43000583773-gravestone-doji-bearish/ |
| 240 | Hammer - Bullish | 锤子线（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-hammer`） | — | https://www.tradingview.com/support/solutions/43000583775-hammer-bullish/ |
| 241 | Hanging Man - Bearish | 上吊线（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-hanging-man`） | — | https://www.tradingview.com/support/solutions/43000583776-hanging-man-bearish/ |
| 242 | Harami - Bearish | 看跌孕线（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-harami-bearish`） | — | https://www.tradingview.com/support/solutions/43000583777-harami-bearish/ |
| 243 | Harami - Bullish | 看涨孕线（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-harami-bullish`） | — | https://www.tradingview.com/support/solutions/43000583778-harami-bullish/ |
| 244 | Harami Cross - Bearish | 看跌十字孕线（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-harami-cross-bearish`） | — | https://www.tradingview.com/support/solutions/43000592707-harami-cross-bearish/ |
| 245 | Harami Cross - Bullish | 看涨十字孕线（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-harami-cross-bullish`） | — | https://www.tradingview.com/support/solutions/43000592708-harami-cross-bullish/ |
| 246 | Inverted Hammer - Bullish | 倒锤子（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-inverted-hammer`） | — | https://www.tradingview.com/support/solutions/43000583780-inverted-hammer-bullish/ |
| 247 | Kicking - Bearish | 看跌反冲（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-kicking-bearish`） | — | https://www.tradingview.com/support/solutions/43000583781-kicking-bearish/ |
| 248 | Kicking - Bullish | 看涨反冲（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-kicking-bullish`） | — | https://www.tradingview.com/support/solutions/43000583782-kicking-bullish/ |
| 249 | Long Lower Shadow - Bullish | 长下影（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-long-lower-shadow`） | — | https://www.tradingview.com/support/solutions/43000583783-long-lower-shadow-bullish/ |
| 250 | Long Upper Shadow - Bearish | 长上影（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-long-upper-shadow`） | — | https://www.tradingview.com/support/solutions/43000583784-long-upper-shadow-bearish/ |
| 251 | Marubozu Black - Bearish | 黑色光头光脚（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-marubozu-black`） | — | https://www.tradingview.com/support/solutions/43000583785-marubozu-black-bearish/ |
| 252 | Marubozu White - Bullish | 白色光头光脚（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-marubozu-white`） | — | https://www.tradingview.com/support/solutions/43000583786-marubozu-white-bullish/ |
| 253 | Morning Doji Star - Bullish | 早晨十字星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-morning-doji-star`） | — | https://www.tradingview.com/support/solutions/43000592704-morning-doji-star-bullish/ |
| 254 | Morning Star - Bullish | 早晨之星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-morning-star`） | — | https://www.tradingview.com/support/solutions/43000583787-morning-star-bullish/ |
| 255 | On Neck - Bearish | 颈上线（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-on-neck`） | — | https://www.tradingview.com/support/solutions/43000592722-on-neck-bearish/ |
| 256 | Piercing - Bullish | 刺透形态（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-piercing`） | — | https://www.tradingview.com/support/solutions/43000592558-piercing-bullish/ |
| 257 | Rising Three Methods - Bullish | 上升三法（5 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-rising-three-methods`） | — | https://www.tradingview.com/support/solutions/43000592711-rising-three-methods-bullish/ |
| 258 | Rising Window - Bullish | 向上跳空窗口（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-rising-window`） | — | https://www.tradingview.com/support/solutions/43000592721-rising-window-bullish/ |
| 259 | Shooting Star - Bearish | 射击之星（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-shooting-star`） | — | https://www.tradingview.com/support/solutions/43000583789-shooting-star-bearish/ |
| 260 | Spinning Top Black | 黑色纺锤（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-spinning-top-black`） | — | https://www.tradingview.com/support/solutions/43000583791-spinning-top-black/ |
| 261 | Spinning Top White | 白色纺锤（1 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-spinning-top-white`） | — | https://www.tradingview.com/support/solutions/43000583790-spinning-top-white/ |
| 262 | Three Black Crows - Bearish | 三只乌鸦（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-three-black-crows`） | — | https://www.tradingview.com/support/solutions/43000583792-three-black-crows-bearish/ |
| 263 | Three White Soldiers - Bullish | 红三兵（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-three-white-soldiers`） | — | https://www.tradingview.com/support/solutions/43000583793-three-white-soldiers-bullish/ |
| 264 | Tri Star - Bearish | 看跌三星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-tri-star-bearish`） | — | https://www.tradingview.com/support/solutions/43000583794-tri-star-bearish/ |
| 265 | Tri Star - Bullish | 看涨三星（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-tri-star-bullish`） | — | https://www.tradingview.com/support/solutions/43000583796-tri-star-bullish/ |
| 266 | Tweezer Bottom - Bullish | 镊子底（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-tweezer-bottom`） | — | https://www.tradingview.com/support/solutions/43000592709-tweezer-bottom-bullish/ |
| 267 | Tweezer Top - Bearish | 镊子顶（2 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-tweezer-top`） | — | https://www.tradingview.com/support/solutions/43000592710-tweezer-top-bearish/ |
| 268 | Upside Tasuki Gap - Bullish | 上涨跳空并列（3 根） | 有 | 搬自 lightweight-charts-indicators（id `pattern-upside-tasuki-gap`） | — | https://www.tradingview.com/support/solutions/43000592725-upside-tasuki-gap-bullish/ |

### 2.5 Chart patterns（图表形态，自动识别）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 269 | Auto chart patterns | 自动图表形态（总述）（Technicals → Patterns；只有选定具体形态时才能设警报，"All chart patterns" 不行） | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000690464-auto-chart-patterns-on-tradingview/ |
| 270 | All Chart Patterns | 全部图表形态（一个指标里识别全部形态） | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000706927-all-chart-patterns/ |
| 271 | Chart Pattern Bearish Flag | 看跌旗形 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000697936-chart-pattern-bearish-flag/ |
| 272 | Chart Pattern Bearish Pennant | 看跌三角旗 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000697937-chart-pattern-bearish-pennant/ |
| 273 | Chart Pattern Bullish Flag | 看涨旗形 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653209-chart-pattern-bullish-flag/ |
| 274 | Chart Pattern Bullish Pennant | 看涨三角旗 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653215-chart-pattern-bullish-pennant/ |
| 275 | Chart Pattern Cup and Handle | 杯柄 | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000732556-chart-pattern-cup-and-handle/ |
| 276 | Chart Pattern Double Bottom | 双底 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000690659-chart-pattern-double-bottom/ |
| 277 | Chart Pattern Double Top | 双顶 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653211-chart-pattern-double-top/ |
| 278 | Chart Pattern Falling Wedge | 下降楔形 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000697938-chart-pattern-falling-wedge/ |
| 279 | Chart Pattern Head And Shoulders | 头肩顶 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653213-chart-pattern-head-and-shoulders/ |
| 280 | Chart Pattern Inverse Head And Shoulders | 头肩底 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000690666-chart-pattern-inverse-head-and-shoulders/ |
| 281 | Chart Pattern Inverted Cup and Handle | 倒杯柄 | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000732559-chart-pattern-inverted-cup-and-handle/ |
| 282 | Chart Pattern Rectangle | 矩形整理 | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000653216-chart-pattern-rectangle/ |
| 283 | Chart Pattern Rising Wedge | 上升楔形 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653219-chart-pattern-rising-wedge/ |
| 284 | Chart Pattern Triangle | 三角形 | 没有 | — | [#678] | https://www.tradingview.com/support/solutions/43000653217-chart-pattern-triangle/ |
| 285 | Chart Pattern Triple Bottom | 三重底 | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000690660-chart-pattern-triple-bottom/ |
| 286 | Chart Pattern Triple Top | 三重顶 | 没有 | — | [#930] | https://www.tradingview.com/support/solutions/43000653218-chart-pattern-triple-top/ |
| 287 | Elliott Wave (auto) | 自动艾略特波浪（TradingView 官方账号的教程把它列为内置自动形态指标；帮助中心另有 "Elliott wave theory and tools"） | 没有 | — | [#930] | https://www.tradingview.com/chart/XSD/CYHG4aH1-Automatically-identify-chart-patterns-using-built-in-indicators/ |
| 288 | Gaps | 跳空缺口（标出缺口区域） | 有 | 图表 › 指标库「缺口」（gaps）：向上绿、向下红的底色区域，最小偏离、部分回补、最多几个、限制最长根数 | — | https://www.tradingview.com/support/solutions/43000675999-gaps/ |

### 2.6 Built-in strategies（内置策略，需配合 Strategy Tester）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 289 | BarUpDn Strategy | 阳线/阴线策略 | 没有 | 没有内置策略，也没有策略回测（Strategy Tester） | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 290 | Bollinger Bands Strategy | 布林带策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 291 | Bollinger Bands Strategy Directed | 定向布林带策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 292 | Channel BreakOut Strategy | 通道突破策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 293 | Consecutive Up/Down Strategy | 连涨/连跌策略 | 没有 | — | [#932] | https://www.tradingview.com/support/solutions/43000599836-consecutive-up-down-strategy/ |
| 294 | Greedy Strategy | 贪婪策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 295 | InSide Bar Strategy | 内包线策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 296 | Keltner Channels Strategy | 肯特纳通道策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 297 | MACD Strategy | MACD 策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 298 | Momentum Strategy | 动量策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 299 | OutSide Bar Strategy | 外包线策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 300 | Parabolic SAR Strategy | 抛物线转向策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 301 | Pivot Extension Strategy | 枢轴延伸策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 302 | Pivot Reversal Strategy | 枢轴反转策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 303 | Price Channel Strategy | 价格通道策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 304 | RSI Strategy | RSI 策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 305 | Stochastic Slow Strategy | 慢速随机策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 306 | Supertrend Strategy | 超级趋势策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 307 | Technical Ratings Strategy | 技术评级策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |
| 308 | Volty Expan Close Strategy | 波动扩张收盘策略 | 没有 | — | [#932] | https://www.tradingview.com/support/folders/43000587406-built-in-strategies/ |

### 2.7 只在 Advanced Charts / Trading Platform 列表出现的指标名（帮助中心没有对应文章）

Advanced Charts 内置 107 个指标（库），大部分与 2.1 重复。下表只列 2.1 里找不到同名或同义的。它们在 tradingview.com 网页版是否也有，没有一手来源核实。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 309 | 52 Week High/Low | 52 周高低（库） | 没有 | — | [#892] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 310 | Accelerator Oscillator | 加速振荡 AC（库） | 没有 | — | [#909] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 311 | Accumulative Swing Index | 累积摆动指数（库） | 没有 | — | [#909] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 312 | Average Price | 平均价（库） | 没有 | 库有 avgprice | [#907] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 313 | Chaikin Volatility | 蔡金波动率（库） | 没有 | 库有 cvi（Chaikin 波动率） | [#906] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 314 | Correlation - Log | 对数相关（库） | 没有 | 要第二个品种的序列（比较品种已能接） | [#854] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 315 | EMA Cross | EMA 交叉（库） | 没有 | 能加两条 EMA，没有交叉标记 | [#675] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 316 | Guppy Multiple Moving Average | 顾比复合均线（库） | 有 | 指标 gmma（与 ATAS GMMA 同一个指标，周期取 ATAS 的默认；TradingView 的默认周期与配色待核对） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 317 | Linear Regression Curve | 线性回归曲线（库） | 没有 | 库有 linreg | [#853] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 318 | Linear Regression Slope | 线性回归斜率（库） | 没有 | 库有 linregslope | [#853] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 319 | MA with EMA Cross | MA 与 EMA 交叉（库） | 没有 | 能加 SMA、EMA，没有交叉标记 | [#675] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 320 | Median Price | 中间价 (H+L)/2（库） | 没有 | 库有 medprice | [#907] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 321 | Moving Average Channel | 均线通道（库） | 有 | 指标 ma-channel：最高价均线 / 来源均线 / 最低价均线三线加填充，均线类型可选 SMA / EMA / WMA / SMMA；默认长度 20 与取最高 / 最低价为通道边的做法按文档推断，待核对 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 322 | Moving Average Hamming | 汉明窗均线（库） | 有 | 指标 ma-hamming：汉明窗权重 0.54−0.46·cos(2πk/(n−1))，默认长度 20；TradingView 的窗函数写法与默认长度待核对 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 323 | Moving Average Multiple | 多重均线（库） | 有 | 指标 ma-multiple：三条均线（20 / 50 / 100，可调），共用一个均线类型；默认条数与长度待核对 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 324 | Majority Rule | 多数规则（库） | 没有 | — | [#909] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 325 | Price Channel | 价格通道（库） | 没有 | 库有 dc（唐奇安） | [#853] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 326 | Ratio | 比值（两品种）（库） | 没有 | 要第二个品种的序列（比较品种已能接） | [#854] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 327 | Spread | 价差（两品种）（库） | 没有 | 要第二个品种的序列（比较品种已能接） | [#854] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 328 | Standard Deviation | 标准差（库） | 有 | 搬自 lightweight-charts-indicators（id `stdev`） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 329 | Standard Error | 标准误差（库） | 没有 | 库有 stderr | [#849] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 330 | Standard Error Bands | 标准误差带（库） | 没有 | — | [#849] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 331 | Typical Price | 典型价 (H+L+C)/3（库） | 没有 | 库有 typprice | [#907] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 332 | Volatility Close-to-Close | 收盘-收盘波动率（库） | 没有 | 库有 volatility | [#906] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 333 | Volatility Zero Trend Close-to-Close | 零趋势收盘波动率（库） | 没有 | — | [#906] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 334 | Volatility O-H-L-C | OHLC 波动率（库） | 没有 | — | [#906] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 335 | Volatility Index | 波动指数（库） | 没有 | — | [#906] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |
| 336 | Volume Oscillator | 成交量振荡（库（2.1 里最接近的是 PVO）） | 有 | 搬自 lightweight-charts-indicators（id `volume-osc`） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/Indicators-List |

### 2.8 指标的界面功能

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 337 | Indicators, metrics & strategies (dialog) | 指标对话框（顶部工具栏按钮打开；"/" 也能打开） | 有 | 图表工具条「指标」、/ 键打开指标库（IndicatorDialog.tsx）；图上右键菜单里没有（照 TradingView 的图表菜单） | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 338 | Technicals tab | 技术指标页（下分 Indicators、Strategies、Patterns 等） | 部分 | 指标库按分类筛（订单流、Delta 与量、足迹与分布、盘口、热力、技术指标）；没有策略、形态页 | [#780] | https://www.tradingview.com/support/solutions/43000543626-tradingview-indicators-simple-steps-to-get-started/ |
| 339 | Fundamentals tab | 基本面指标页（财务数据作为指标画在图上） | 等后端 | 要基本面数据 | [#173] | https://www.tradingview.com/support/solutions/43000543506-how-to-access-financial-data-on-tradingview/ |
| 340 | Community Scripts tab | 社区脚本页（公开库） | 没有 | 建议不做：TradingView 社区生态 | [#171] | https://www.tradingview.com/support/solutions/43000543626-tradingview-indicators-simple-steps-to-get-started/ |
| 341 | Invite-only scripts tab | 邀请制脚本页（只有被邀请时出现） | 没有 | 建议不做：TradingView 社区生态 | [#171] | https://www.tradingview.com/support/solutions/43000653372-why-i-do-not-have-an-invite-only-scripts-tab-in-my-indicators-library/ |
| 342 | Store (Paid Spaces) | 付费脚本商店 | 没有 | 建议不做：TradingView 付费脚本市场 | [#171] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 343 | Favorites (indicators) | 收藏指标（点星标收藏，出现在 Favorites 页或下拉菜单） | 有 | 指标库每行星标收藏；「只看收藏」和「发现」页的收藏（跨工作区） | — | https://www.tradingview.com/support/solutions/43000662392/ |
| 344 | Indicator help (? icon) | 指标说明（图上指标名旁的 ? 打开对应帮助） | 没有 | — | [#856] | https://www.tradingview.com/support/solutions/43000543626-tradingview-indicators-simple-steps-to-get-started/ |
| 345 | Settings → Inputs | 参数页（含 Source 下拉，可选其他指标的输出作为输入） | 部分 | 指标设置页有参数和「来源」（收盘/开/高/低/hl2/hlc3/ohlc4）；不能选别的指标输出当来源 | [#828] | https://www.tradingview.com/support/solutions/43000474048/ |
| 346 | Settings → Style | 样式页（有 "Labels on the price scale"、"Values in the status line" 两个开关，可逐个隐藏指标值） | 没有 | 指标不能改颜色、线宽，也没有价格轴标签 / 状态行数值开关 | [#828] | https://www.tradingview.com/blog/en/hide-individual-indicator-values-29316/ |
| 347 | Calculation → Timeframe | 指标计算周期（多周期）（选比图表更高的周期；"Wait for timeframe closes" 决定是否等高周期收线；自定义周期也能选） | 没有 | — | [#858] | https://www.tradingview.com/support/solutions/43000591555-leveraging-multi-timeframe-analysis/ |
| 348 | Smoothing section | 平滑设置（对指标输出再做均线平滑） | 没有 | — | [#828] | https://www.tradingview.com/support/solutions/43000742042-i-see-a-smoothing-section-in-an-indicator-s-settings-what-does-it-do/ |
| 349 | Add indicator/Strategy on… | 指标套指标（从 More 菜单或右键某条线进入；也可在 Inputs 的 Source 里选；外部输入只能来自指标，不能来自策略） | 没有 | — | [#855] | https://www.tradingview.com/support/solutions/43000474048/ |
| 350 | Move To (pane) | 移到其他窗格/合并窗格（右键菜单 Move To，或直接拖到别的窗格） | 没有 | 副图指标各占一格，不能移格 | [#855] | https://www.tradingview.com/support/solutions/43000482921-how-can-i-merge-the-chart-and-indicator-into-one-pane/ |
| 351 | Two indicators on one pane | 两个指标同窗格 | 没有 | 每个副图指标一格；叠加类都在主图 | [#855] | https://www.tradingview.com/support/solutions/43000482922-how-to-place-two-indicators-on-one-pane/ |
| 352 | Pin to scale | 指定价格轴（库：在 symbol 或指标设置里选 "Pin to scale"（可选新左轴等）） | 没有 | — | [#855] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Price-Scale |
| 353 | Hide / Show indicator | 隐藏/显示指标（状态行按钮；对象树也能操作） | 有 | 图例行眼睛、对象树眼睛、指标设置页「在图上显示」 | — | https://www.tradingview.com/support/solutions/43000484389-how-to-restore-hidden-drawings-indicators-charts/ |
| 354 | Remove indicator (middle-click) | 鼠标中键删除（在图上或状态行名字上点鼠标中键即删） | 没有 | 图例行 × 移除；没有中键删 | [#856] | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 355 | Indicator templates | 指标模板（"Save indicator template" 保存当前指标组合，从工具栏模板按钮一键套用） | 有 | 工具条「指标模板」：存图上的指标与参数（不含品种、画图、比较品种），在别的图上「套用」换掉原有指标；存在个人偏好（kit/indicator-templates.ts，e2e chart-snapshot-templates.spec.ts） | — | https://www.tradingview.com/support/solutions/43000543048-what-are-indicator-templates-for/ |
| 356 | Built-in indicator templates | 内置指标模板（6 个：Bill Williams' 3 Lines、Displaced EMA、MA Exp Ribbon、Oscillators、Swing Trading、Volume Based） | 部分 | 指标库「发现」页 6 个常用组合（Delta 背离、吸收与衰竭、大单追踪、价值区与开盘、盘口压力、经典技术），不是 TV 那 6 个 | [#699] | https://www.tradingview.com/support/solutions/43000543048-what-are-indicator-templates-for/ |
| 357 | Apply these indicators to Entire Layout | 把指标应用到整个布局（右键菜单） | 没有 | — | [#856] | https://www.tradingview.com/chart/EURUSD/GruVJYB1-Watch-multiple-charts-at-once-and-build-the-perfect-workspace/ |
| 358 | Visual Order (indicators) | 指标图层顺序（右键 → Visual Order；对象树里也能调） | 没有 | — | [#855] | https://www.tradingview.com/support/solutions/43000474299/ |
| 359 | Apply older version of an indicator | 使用旧版本指标 | 没有 | 建议不做：内置指标不分版本 | [#171] | https://www.tradingview.com/support/solutions/43000746752-how-to-apply-an-older-version-of-an-indicator-to-the-chart/ |
| 360 | Source code of built-in script | 查看内置指标源码（内置指标的 Pine 源码可在 Pine Editor 里打开） | 没有 | 建议不做：Pine 专属；我们的指标源码就在仓库里 | [#171] | https://www.tradingview.com/support/solutions/43000481659-i-want-to-see-the-source-code-of-a-built-in-script/ |
| 361 | Data Window values | 数据窗口显示指标值（右侧 "Object Tree and Data Window" 面板） | 有 | 数据窗口（工具条、设置 › 面板里的「数据窗口」）：比较品种与每个指标各条线在那一根的值，副图里的也在；数字跟图例同一套格式 | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 362 | Floating data window | 跟随光标的数据窗（在图上按住左键出现；状态行折叠时也可用；在 Cursors 菜单里关闭） | 有 | 在图上按住左键，光标下方出现浮动数据窗（数据窗口那一套：时间、开高低收、涨跌、量、比较的品种、各指标的值），跟着光标走（按住拖图也跟着），松开就收；绘图栏「光标」、工具条「鼠标」、右键「鼠标 ▸」里的「长按显示数值浮窗」关掉它 | — | https://www.tradingview.com/blog/en/floating-data-window-under-your-cursor-52715/ |
| 363 | Alerts on indicators | 指标警报（技术警报：条件可选指标的任一输出） | 没有 | — | [#743] | https://www.tradingview.com/support/solutions/43000763315-getting-started-with-technical-alerts/ |
| 364 | Volume added by default | 成交量默认加载（库：有成交量的品种自动加 Volume，可关闭） | 有 | 主图默认叠成交量（设置 › 样式「成交量」，可关） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/ |
| 365 | Compare or Add Symbol as series | 叠加品种作为新系列（库：可选价格轴，或放到新窗格） | 有 | 比较品种可选主图价格轴 / 新价格坐标轴 / 新面板，样式线/面积/蜡烛/美国线（compare.ts） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/ |

## 3. Drawing tools（画图工具）

TradingView 网页版左侧工具栏的分组（帮助中心 "Drawing tools available on TradingView"）：Cursors、Trend tools、Fibonacci and Gann tools、Patterns、Forecasting and measurement tools、Geometric shapes、Annotation tools、Icons，后面是 Measure、Zoom in、Magnets、Keep drawing、Lock all drawings、Hide options、Sync drawings options、Remove options。官网宣称 "110+ smart drawing tools"（https://www.tradingview.com/features/）；Advanced Charts 库说 70+。

### 3.1 Cursors（光标）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Cross | 十字光标（默认） | 有 | 图表 › 绘图栏光标 / 工具条「鼠标」「十字线」 | — | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 2 | Dot | 点光标 | 有 | 图表 › 绘图栏「光标」/ 工具条「鼠标」/ 设置 › 样式「鼠标」选「圆点」：鼠标指针换成一个点（图片指针，颜色跟主题），不画十字线；图例仍读指到的那根柱 | — | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 3 | Arrow | 箭头光标 | 有 | 光标「箭头」：鼠标指针是系统箭头，不画十字线；图例仍读指到的那根柱 | — | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 4 | Demonstration | 演示光标（画上去的笔迹几秒后自动消失；按住 Alt 画自由线，单击放点） | 没有 | — | [#836] | https://www.tradingview.com/support/solutions/43000747626-how-to-draw-temporarily-on-the-chart-demonstration-cursor/ |
| 5 | Magic | 魔术光标（帮助中心列在 Cursors 下，没有单独说明） | 没有 | — | [#836] | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 6 | Eraser | 橡皮擦（点哪个对象删哪个） | 没有 | 绘图栏「清除」是删全部的菜单，不是橡皮擦光标 | [#836] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 7 | Values tooltip (floating data window) toggle | 浮动数据窗开关（在 Cursors 菜单里） | 有 | 绘图栏「光标」菜单（工具条「鼠标」、右键「鼠标 ▸」、设置 › 样式里同一项）的「长按显示数值浮窗」，默认开 | — | https://www.tradingview.com/blog/en/floating-data-window-under-your-cursor-52715/ |

### 3.2 Trend tools（趋势线工具：线、通道、叉子线）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 8 | Trend line | 趋势线（Alt+T；可显示统计（价差、%、K线数、角度等，具体项见 未核实）） | 部分 | 绘图栏「趋势线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；没有 Alt+T（让给了足迹 Trades）；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518095/ |
| 9 | Ray | 射线 | 部分 | 绘图栏「线条 · 通道 › 射线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518113/ |
| 10 | Info line | 信息线（自带测量信息的线段） | 部分 | 绘图栏「线条 · 通道 › 信息线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791601-info-line-drawing-tool/ |
| 11 | Extended line | 延长线（两端无限延长） | 部分 | 绘图栏「线条 · 通道 › 延长线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518131-extended-line-drawing-tool/ |
| 12 | Trend angle | 趋势角度线（显示角度） | 部分 | 绘图栏「趋势角」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；起点右边写着角度读数（如 23.71º）；磁吸、Shift 约束已有；还没有样式设置、存进工作区 | [#840] | https://www.tradingview.com/support/solutions/43000791602-trend-angle-drawing-tool/ |
| 13 | Horizontal line | 水平线（Alt+H） | 部分 | 绘图栏「水平线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+H 同；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518124-horizontal-line-drawing-tool/ |
| 14 | Horizontal ray | 水平射线 | 部分 | 绘图栏「水平射线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；我们给了 Alt+J；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518121-horizontal-ray-drawing-tool/ |
| 15 | Vertical line | 垂直线（Alt+V） | 部分 | 绘图栏「垂直线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；没有 Alt+V（让给了足迹 Volume）；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518093-vertical-line-drawing-tool/ |
| 16 | Cross line | 十字线（Alt+C） | 部分 | 绘图栏「十字线」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+C 同；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000477747-crossline-drawing-tool/ |
| 17 | Parallel channel | 平行通道（可加文字；可设警报） | 部分 | 绘图栏「通道」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518117-parallel-channel-drawing-tool/ |
| 18 | Regression trend | 回归趋势通道（回放模式下不可用） | 有 | 绘图栏「线条 · 通道 › 回归趋势」：两点定区间，按区间里的来源价（默认收盘）做最小二乘画中线，上下轨在中线 ± 偏差倍数 × 残差标准差（出厂 +2 / −2，可设，也可改成区间最高最低），区间填充、向右延伸、Pearson's R 读数；拖锚点换区间就重算；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000518108-regression-trend-drawing-tool/ |
| 19 | Flat top/bottom | 平顶/平底通道 | 有 | 绘图栏「线条 · 通道 › 平顶 / 平底」：三点，第一条线随两点倾斜，第二条线水平；线、两端样式、延伸、端点价格、背景填充可设；Shift 约束第二点；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000791603-flat-top-bottom-drawing-tool/ |
| 20 | Disjoint channel | 不平行通道 | 有 | 绘图栏「线条 · 通道 › 不相交通道」：三点，第二条线是第一条的镜像斜率；线、两端样式、延伸、端点价格、背景填充可设；Shift 约束第二点；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000791604-disjoint-channel-drawing-tool/ |
| 21 | Pitchfork | 安德鲁斯叉子线（帮助中心称 Classic pitchfork） | 有 | 绘图栏「线条 · 通道 › 干草叉」三点画出中线（画图颜色）与两侧层级线（默认 0.5、1 两组可见，共 9 组，各自颜色、线宽、线型），层级之间铺背景；设置里有延长、中线、层级、同一颜色、背景与透明度、样式四种互换；选中、拖锚点或整体移动、Delete 删；跟着工作区存；磁吸照全局设置；TradingView 的叉子线本来就没有 Shift 约束（e2e/chart-pitchfork.spec.ts）；中线从 P0 起 | — | https://www.tradingview.com/support/solutions/43000518141-pitchfork-drawing-tool/ |
| 22 | Schiff pitchfork | 希夫叉子线 | 有 | 绘图栏「线条 · 通道 › Schiff 干草叉」三点画出中线（画图颜色）与两侧层级线（默认 0.5、1 两组可见，共 9 组，各自颜色、线宽、线型），层级之间铺背景；设置里有延长、中线、层级、同一颜色、背景与透明度、样式四种互换；选中、拖锚点或整体移动、Delete 删；跟着工作区存；磁吸照全局设置；TradingView 的叉子线本来就没有 Shift 约束（e2e/chart-pitchfork.spec.ts）；中线起点在 P0 那根柱上、价格取 P0 与 P1 的一半（帮助页对起点的写法跟修正 Schiff 重合，待核对） | — | https://www.tradingview.com/support/solutions/43000518140-schiff-pitchfork-drawing-tool/ |
| 23 | Modified Schiff pitchfork | 修正希夫叉子线 | 有 | 绘图栏「线条 · 通道 › 修正 Schiff 干草叉」三点画出中线（画图颜色）与两侧层级线（默认 0.5、1 两组可见，共 9 组，各自颜色、线宽、线型），层级之间铺背景；设置里有延长、中线、层级、同一颜色、背景与透明度、样式四种互换；选中、拖锚点或整体移动、Delete 删；跟着工作区存；磁吸照全局设置；TradingView 的叉子线本来就没有 Shift 约束（e2e/chart-pitchfork.spec.ts）；中线起点是 P0 与 P1 的中点 | — | https://www.tradingview.com/support/solutions/43000791609-modified-schiff-pitchfork-drawing-tool/ |
| 24 | Inside pitchfork | 内叉子线 | 有 | 绘图栏「线条 · 通道 › 内部干草叉」三点画出中线（画图颜色）与两侧层级线（默认 0.5、1 两组可见，共 9 组，各自颜色、线宽、线型），层级之间铺背景；设置里有延长、中线、层级、同一颜色、背景与透明度、样式四种互换；选中、拖锚点或整体移动、Delete 删；跟着工作区存；磁吸照全局设置；TradingView 的叉子线本来就没有 Shift 约束（e2e/chart-pitchfork.spec.ts）；中线从 P1、P2 的中点起（帮助页对起点的写法跟修正 Schiff 重合，待核对） | — | https://www.tradingview.com/support/solutions/43000518146-inside-pitchfork-drawing-tool/ |

### 3.3 Fibonacci and Gann tools（斐波那契与江恩）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 25 | Fib retracement | 斐波那契回撤（Alt+F；Style：趋势线、Levels line、Extend left/right、自定义层级与颜色、Use one color、Background、Reverse、Prices、Levels（数值/百分比）、Labels 位置、Text、Font size、Fib levels based on log scale；Coordinates 有 Price 1/2；有 Visibility；可设警报） | 部分 | 绘图栏「斐波那契回撤」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+F 同；Style 与层级设置没有；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518158-fibonacci-retracement-drawing-tool/ |
| 26 | Trend-based fib extension | 趋势斐波那契扩展（三点；可设警报） | 部分 | 绘图栏「斐波那契扩展」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518137-trend-based-fib-extension-drawing-tool/ |
| 27 | Fib channel | 斐波那契通道 | 有 | 绘图栏「斐波那契 › 斐波那契通道」三点画：每档一条与基线平行的线，偏移是第三点到基线距离乘系数，档间填色；样式页有层级（开关、系数、颜色）、背景、价格与系数标签（数值或百分比、位置、字号）、左右延长；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000791610-fibonacci-channel-drawing-tool/ |
| 28 | Fib time zone | 斐波那契时间周期 | 有 | 绘图栏「斐波那契 › 斐波那契时间周期」两点画：竖线落在第 0、1、2、3、5、8 … 89 个两点柱距的 K 线上（按 K 线序号算，浏览器测试断言了 x）；样式页有层级（开关、系数、颜色、线宽、线型）、背景、标签与位置；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000518155-fib-time-zone-drawing-tool/ |
| 29 | Fib speed resistance fan | 斐波那契速度阻力扇 | 部分 | 绘图栏「斐波那契扇形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518156-fib-speed-resistance-fan-drawing-tool/ |
| 30 | Trend-based fib time | 趋势斐波那契时间 | 有 | 绘图栏「斐波那契 › 趋势斐波那契时间」三点画：竖线在第三点那根加系数乘前两点的柱距（取整到整根），带虚线趋势线；样式页有趋势线、层级、背景、标签；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000518136-trend-based-fib-time-drawing-tool/ |
| 31 | Fib circles | 斐波那契圆 | 有 | 绘图栏「斐波那契 › 斐波那契圆」两点画：以两点中点为心的 11 档圆（两点是外接框对角），档间填色；样式页有趋势线、层级、背景、系数标签（可显示百分比）；Shift 画正圆；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000518159-fib-circles-drawing-tool/ |
| 32 | Fib spiral | 斐波那契螺旋 | 有 | 绘图栏「斐波那契 › 斐波那契螺旋」两点画：从第一点起，半径每四分之一圈长一个斐波那契数，转满一圈过第二点，连线向外延长；样式页有线条、逆时针（默认顺时针）；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000791611-fibonacci-spiral-drawing-tool/ |
| 33 | Fib speed resistance arcs | 斐波那契速度阻力弧 | 有 | 绘图栏「斐波那契 › 斐波那契速度阻力弧」两点画：以第一点为心、半径为系数乘两点距离的半圆，朝第二点一侧鼓出，档间填色；样式页有趋势线、层级、背景、系数标签、整圆；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000518157-fib-speed-resistance-arcs-drawing-tool/ |
| 34 | Fib wedge | 斐波那契楔形 | 有 | 绘图栏「斐波那契 › 斐波那契楔形」三点画：以第一点为顶点、两条边之间的各档弧（半径为系数乘第一条边长），档间填色；样式页有两条边（趋势线）、层级、背景、系数标签；设置窗（编辑条齿轮或双击）有「样式」「坐标」「可见性」页；画图跟着品种存进工作区；落点吸到整根 K 线，磁吸照绘图栏的设置；层级默认值照 TradingView 出厂表（帮助页没写默认值的标了待核对，见 packages/chart/src/drawings/specs.ts） | — | https://www.tradingview.com/support/solutions/43000518153-fib-wedge-drawing-tool/ |
| 35 | Pitchfan | 叉子扇 | 有 | 绘图栏「斐波那契 › 干草叉扇形」三点画出：从 P0 射出中线（画图颜色，指向 P1、P2 的中点）与两侧层级射线（默认 0.5、1 两组可见，共 9 组），射线之间铺背景；设置里有中线、层级、同一颜色、背景与透明度；选中、拖锚点或整体移动、Delete 删；跟着工作区存；磁吸照全局设置（e2e/chart-pitchfork.spec.ts） | — | https://www.tradingview.com/support/solutions/43000518143-pitchfan-drawing-tool/ |
| 36 | Gann box | 江恩箱 | 部分 | 绘图栏「斐波那契 › 江恩箱」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518152-gann-box-drawing-tool/ |
| 37 | Gann square fixed | 固定江恩方格 | 部分 | 绘图栏「斐波那契 › 固定江恩方格」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791675-gann-square-fixed-drawing-tool/ |
| 38 | Gann square | 江恩方格 | 部分 | 绘图栏「斐波那契 › 江恩方格」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518149-gann-square-drawing-tool/ |
| 39 | Gann fan | 江恩扇 | 部分 | 绘图栏「斐波那契 › 江恩扇形」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518151-gann-fan-drawing-tool/ |

### 3.4 Patterns（形态、艾略特波浪、周期）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 40 | XABCD pattern | XABCD 谐波（5 点） | 有 | 绘图栏「形态 · 艾略特 › XABCD 形态」：五点折线，X-A-B 与 B-C-D 两块三角填充，四条虚线腿上写比值（AB/XA、BC/AB、CD/BC、AD/XA，3 位小数），各点写 X–D；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000569909-xabcd-pattern-drawing-tool/ |
| 41 | Cypher pattern | Cypher 谐波 | 有 | 绘图栏「形态 · 艾略特 › Cypher 形态」：五点，画法同 XABCD；比值按 Cypher 的量法（XC/XA、CD/XC 等，3 位小数）；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000791680-cypher-harmonic-pattern-drawing-tool/ |
| 42 | Head and shoulders | 头肩形态 | 有 | 绘图栏「形态 · 艾略特 › 头肩形态」：七点折线，颈线与两肩三角填充，标出左肩、头、右肩；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000570149-head-and-shoulders-drawing-tool/ |
| 43 | ABCD pattern | ABCD 形态 | 有 | 绘图栏「形态 · 艾略特 › ABCD 形态」：四点折线，A→C、B→D 两条虚线腿上写回撤比值（3 位小数），各点写 A–D；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000570202-abcd-pattern-drawing-tool/ |
| 44 | Triangle pattern | 三角形态 | 有 | 绘图栏「形态 · 艾略特 › 三角形态」：四点，两条边延到交点画成填充三角，各点写 A–D；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000570208-triangle-pattern-drawing-tool/ |
| 45 | Three drives pattern | 三驱形态 | 有 | 绘图栏「形态 · 艾略特 › 三驱动形态」：七点折线，第 2→4、4→6 点两条虚线腿写回撤比值（2 位小数）；样式可设；随图表存进工作区 | — | https://www.tradingview.com/support/solutions/43000570172-three-drives-pattern-drawing-tool/ |
| 46 | Elliott impulse wave (12345) | 艾略特推动浪（库列表单列；帮助中心合并为 "Elliott waves patterns"） | 部分 | 绘图栏「艾略特波浪」能画推动浪（12345），其余四种也在同一组；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#686] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 47 | Elliott correction wave (ABC) | 艾略特调整浪（同上） | 部分 | 绘图栏「形态 · 艾略特 › 艾略特修正浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 48 | Elliott triangle wave (ABCDE) | 艾略特三角浪（同上） | 部分 | 绘图栏「形态 · 艾略特 › 艾略特三角浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 49 | Elliott double combo wave (WXY) | 艾略特双重组合浪（同上） | 部分 | 绘图栏「形态 · 艾略特 › 艾略特双重组合浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 50 | Elliott triple combo wave (WXYXZ) | 艾略特三重组合浪（同上） | 部分 | 绘图栏「形态 · 艾略特 › 艾略特三重组合浪」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 51 | Cyclic lines | 周期线 | 部分 | 绘图栏「形态 · 艾略特 › 循环线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518161-cyclic-lines-drawing-tool/ |
| 52 | Time cycles | 时间周期（圆弧） | 部分 | 绘图栏「形态 · 艾略特 › 时间周期」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791682-time-cycles-drawing-tool/ |
| 53 | Sine line | 正弦线 | 部分 | 绘图栏「形态 · 艾略特 › 正弦线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791685-sine-line-drawing-tool/ |

### 3.5 Forecasting and measurement tools（预测与测量；库称 Predictions and measurement）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 54 | Long position | 多头仓位（Account size、Risk（金额或%）、Lot size、Leverage、Entry、Profit level、Stop level、Quantity precision；标签显示数量、平仓后余额、目标/止损（价格、%、ticks）、盈亏、盈亏比；Compact stats mode） | 部分 | 绘图栏「多头仓位」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#833] | https://www.tradingview.com/support/solutions/43000517002-long-position-drawing-tool/ |
| 55 | Short position | 空头仓位（同上） | 部分 | 绘图栏「空头仓位」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#833] | https://www.tradingview.com/support/solutions/43000516992-short-position-drawing-tool/ |
| 56 | Position forecast | 仓位预测（库旧名 Forecast） | 部分 | 绘图栏「预测 · 成交量 · 区间 › 仓位预测」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000517004-position-forecast-drawing-tool/ |
| 57 | Bars pattern | K线复制（把一段K线复制到其他位置） | 部分 | 绘图栏「预测 · 成交量 · 区间 › K 线形态」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000517006-bar-pattern-drawing-tool/ |
| 58 | Ghost feed | 幽灵行情（手画假设的未来K线） | 部分 | 绘图栏「预测 · 成交量 · 区间」组能画（逐点单击、双击结束）；还没有样式设置、磁吸、Shift 约束 | — | https://www.tradingview.com/support/solutions/43000748168-ghost-feed/ |
| 59 | Sector | 扇区 | 部分 | 绘图栏「预测 · 成交量 · 区间 › 扇区」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000516995-sector-drawing-tool/ |
| 60 | Anchored VWAP | 锚定 VWAP（点一下K线作锚；可设警报） | 部分 | 绘图栏「锚定 VWAP」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+W 同；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000669764-anchored-vwap-drawing-tool/ |
| 61 | Fixed range volume profile | 固定区间成交量分布（两个锚点；回放模式下不可用） | 有 | 绘图栏「预测 · 成交量 · 区间 › 固定范围成交量分布」：点两个锚点，两锚点之间的柱合成分布，从左锚点往右画横向柱与 POC 线；选中、拖锚点或整体移动、Delete 删、Esc 取消；设置窗输入页（行布局、行大小、成交量、价值区成交量、向右延长）与样式页（柱色、价值区色、POC / VAH / VAL / 动态 POC / 动态价值区的线、直方图框）；存进工作区 | — | https://www.tradingview.com/support/solutions/43000707985-fixed-range-volume-profile-drawing-tool/ |
| 62 | Anchored volume profile | 锚定成交量分布（从锚点到最新K线） | 有 | 绘图栏「预测 · 成交量 · 区间 › 锚定成交量分布」：点一个锚点，从锚点到最新一根合成分布，默认从右边画；选中、拖锚点或整体移动、Delete 删、Esc 取消；设置窗输入页与样式页同固定范围（没有向右延长）；存进工作区 | — | https://www.tradingview.com/support/solutions/43000707989-anchored-volume-profile-drawing-tool/ |
| 63 | Price range | 价格区间测量（可加文字） | 有 | 绘图栏「测量 › 价格范围」：两点落下后标出价差与百分比，可选中、拖锚点或整体移动、Delete 删、Esc 取消；样式设置另见 #840 | [#840] | https://www.tradingview.com/support/solutions/43000692906-how-to-add-text-to-range-tools/ |
| 64 | Date range | 时间区间测量（可加文字） | 有 | 绘图栏「测量 › 日期范围」：两点落下后标出 K 线数与时长，可选中、拖锚点或整体移动、Delete 删、Esc 取消；样式设置另见 #840 | [#840] | https://www.tradingview.com/support/solutions/43000692906-how-to-add-text-to-range-tools/ |
| 65 | Date and price range | 时间与价格区间测量 | 有 | 绘图栏「测量 › 测量」：两点落下后标出价差、百分比、K 线数与时长，可选中、拖锚点或整体移动、Delete 删、Esc 取消；按住 Shift 点图表也能临时测（见 3.101）；样式设置另见 #840 | [#687] | https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/ |

### 3.6 Geometric shapes（几何图形与箭头）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 66 | Brush | 画笔（自由绘制） | 部分 | 绘图栏「形状」组，按住拖动画；还没有样式设置、磁吸、Shift 约束 | — | https://www.tradingview.com/support/solutions/43000516987-brush-drawing-tool/ |
| 67 | Highlighter | 荧光笔（半透明粗笔） | 部分 | 绘图栏「形状」组，按住拖动画；还没有样式设置、磁吸、Shift 约束 | — | https://www.tradingview.com/support/solutions/43000791735-highlighter-drawing-tool/ |
| 68 | Arrow | 箭头线（库把它放在 Trend tools） | 部分 | 绘图栏「形状 › 箭头」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518134-arrow-drawing-tool/ |
| 69 | Arrow marker | 箭头标记 | 部分 | 绘图栏「形状 › 箭头标记」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791736-arrow-marker-drawing-tool/ |
| 70 | Arrow mark up | 上箭头标（帮助中心合为 "Arrow marks"） | 有 | 绘图栏「标记 › 上箭头标记」：单击落点，箭尖在落点、箭身朝反方向；可设颜色与文字（文字框在箭身一侧）；选中、拖动、Delete 删 | — | https://www.tradingview.com/support/solutions/43000518087-arrow-marks-drawing-tools/ |
| 71 | Arrow mark down | 下箭头标（同上） | 有 | 绘图栏「标记 › 下箭头标记」：单击落点，箭尖在落点、箭身朝反方向；可设颜色与文字（文字框在箭身一侧）；选中、拖动、Delete 删 | — | https://www.tradingview.com/support/solutions/43000518087-arrow-marks-drawing-tools/ |
| 72 | Arrow mark left | 左箭头标（同上） | 有 | 绘图栏「标记 › 左箭头标记」：单击落点，箭尖在落点、箭身朝反方向；可设颜色与文字（文字框在箭身一侧）；选中、拖动、Delete 删 | — | https://www.tradingview.com/support/solutions/43000518087-arrow-marks-drawing-tools/ |
| 73 | Arrow mark right | 右箭头标（同上） | 有 | 绘图栏「标记 › 右箭头标记」：单击落点，箭尖在落点、箭身朝反方向；可设颜色与文字（文字框在箭身一侧）；选中、拖动、Delete 删 | — | https://www.tradingview.com/support/solutions/43000518087-arrow-marks-drawing-tools/ |
| 74 | Rectangle | 矩形（Alt+Shift+R；可设警报（进入/离开/在内/在外）） | 部分 | 绘图栏「矩形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；Alt+Shift+R 同；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000516984-rectangle-drawing-tool/ |
| 75 | Rotated rectangle | 旋转矩形 | 部分 | 绘图栏「形状 › 旋转矩形」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791738-rotated-rectangle-drawing-tool/ |
| 76 | Path | 路径（多段折线加箭头） | 部分 | 绘图栏「形状」组，逐点单击、双击结束；还没有样式设置、磁吸、Shift 约束 | — | https://www.tradingview.com/support/solutions/43000791739-path-drawing-tool/ |
| 77 | Circle | 圆（可在里面写字） | 部分 | 绘图栏「形状 › 圆」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000662172-circle-drawing-tool/ |
| 78 | Ellipse | 椭圆（可在里面写字） | 部分 | 绘图栏「椭圆」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000516988-ellipse-drawing-tool/ |
| 79 | Polyline | 多边形 | 部分 | 绘图栏「形状」组，逐点单击、双击结束；还没有样式设置、磁吸、Shift 约束 | — | https://www.tradingview.com/support/solutions/43000516986-polyline-drawing-tool/ |
| 80 | Triangle | 三角形 | 部分 | 绘图栏「三角形」能画：单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000516814-triangle-drawing-tool/ |
| 81 | Arc | 弧 | 部分 | 绘图栏「形状 › 弧」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000516989-arc-drawing-tool/ |
| 82 | Curve | 曲线 | 部分 | 绘图栏「形状 › 曲线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791740-curve-and-double-curve-drawing-tools/ |
| 83 | Double curve | 双曲线 | 部分 | 绘图栏「形状 › 双曲线」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000791740-curve-and-double-curve-drawing-tools/ |

### 3.7 Annotation tools（标注工具）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 84 | Text | 文字 | 部分 | 绘图栏「文本」能放默认文字（还没有文字编辑器）；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#689] | https://www.tradingview.com/support/solutions/43000516983-text-drawing-tool/ |
| 85 | Anchored text | 锚定文字（固定在屏幕位置）（只在库 v27 列表出现） | 有 | 文字、图钉、表格的右键菜单与编辑条「更多」里有「锚定到窗格」（勾选开关）：锚定后平移、缩放图表它留在窗格同一位置，再点一次回到时间价格点 | — | https://www.tradingview.com/charting-library-docs/v27/ui_elements/drawings/Drawings-List/ |
| 86 | Note | 便签 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000737571-note-drawing-tool/ |
| 87 | Anchored note | 锚定便签（库） | 没有 | — | [#689] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 88 | Price note | 价格便签 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000791741-price-note-drawing-tool/ |
| 89 | Pin | 图钉 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000791743-pin-drawing-tool/ |
| 90 | Table | 表格（在图上画表格） | 没有 | — | [#911] | https://www.tradingview.com/support/solutions/43000744162-table-drawing-tool/ |
| 91 | Callout | 标注气泡 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000516978-callout-drawing-tool/ |
| 92 | Comment | 评论气泡 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000516981-comment-drawing-tool/ |
| 93 | Price label | 价格标签 | 部分 | 绘图栏「标签 · 高亮 › 价格标签」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518083-price-label-drawing-tool/ |
| 94 | Signpost | 路标 | 没有 | — | [#689] | https://www.tradingview.com/support/solutions/43000791744-signpost-drawing-tool/ |
| 95 | Flag mark | 旗标 | 部分 | 绘图栏「标签 · 高亮 › 旗帜标记」能画：按点数单击落点、预览、选中、拖锚点或整体移动、Delete 删、Esc 取消；还没有样式设置、存进工作区、磁吸、Shift 约束 | [#840] | https://www.tradingview.com/support/solutions/43000518085-flag-mark-drawing-tool/ |
| 96 | Image | 插入图片 | 没有 | — | [#911] | https://www.tradingview.com/support/solutions/43000632957/ |
| 97 | X posts and ideas | 粘贴 X 帖子/观点（粘贴链接即在图上生成卡片） | 没有 | 建议不做：社交平台卡片，跟交易分析无关 | [#171] | https://www.tradingview.com/support/solutions/43000662394-how-to-paste-x-posts-or-ideas-onto-the-chart/ |

### 3.8 Icons / Emojis / Stickers（图标、表情、贴纸）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 98 | Icons | 图标 | 没有 | — | [#690] | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 99 | Emojis | 表情（库：基于 Twemoji v13.0） | 没有 | — | [#690] | https://www.tradingview.com/support/solutions/43000662396-how-to-chart-with-emojis/ |
| 100 | Stickers | 贴纸（库） | 没有 | — | [#690] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |

### 3.9 工具栏上的辅助功能

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 101 | Measure | 测量（测价差、%、K线数、天数；按住 Shift 点图表也能测） | 有 | 绘图栏「测量」能画；没有选中图形时按住 Shift 点图表起一个临时测量，再点一下定终点，下一次点击清掉，不存进工作区 | [#687] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 102 | Zoom in | 框选放大 | 有 | 绘图栏「测量 › 框选放大」：按住拖一个框，松开后时间轴缩到框住的 K 线 | [#687] | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 103 | Strong magnet | 强磁吸（无论多远，点都吸到K线 OHLC） | 有 | 绘图栏「磁吸 › 强」、设置 › 绘图「磁吸」：十字线横线、绘图的落点和拖锚点一律吸到指着那根柱最近的开高低收；Shift 在落了第一个点后临时关，Ctrl 反转 | — | https://www.tradingview.com/support/solutions/43000472715-drawing-points-don-t-snap-to-ohlc-values-correctly/ |
| 104 | Weak magnet | 弱磁吸（只在靠近 OHLC 时吸附） | 有 | 绘图栏「磁吸 › 弱」：十字线横线离开高低收不到 10px 才吸；绘图的落点和拖锚点不到「磁吸范围」（设置 › 绘图，10–100px，默认 50）才吸（TradingView 没公布距离，这两个数是我们定的） | — | https://www.tradingview.com/support/solutions/43000472715-drawing-points-don-t-snap-to-ohlc-values-correctly/ |
| 105 | Snap to indicators | 吸附到指标线（磁吸菜单里的开关） | 有 | 设置 › 绘图「吸附到指标」（默认关，磁吸为弱或强时可开）：画图的落点和拖锚点也吸主图上叠加的均线、布林带轨、VWAP 等在那根 K 线的值（副图指标不算），十字线不变；开关在设置页，不在绘图栏的磁吸菜单里 | — | https://www.tradingview.com/blog/en/magnet-snaps-to-indicators-instantly-50979/ |
| 106 | Keep drawing (Stay in drawing mode) | 连续绘制（画完不退出工具） | 有 | 绘图栏「保持绘图模式」拨上以后画完不退出工具（`src/panels/chart/use-drawings.ts` 读 `keepDrawing`）；2026-11-11 读代码改判 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 107 | Lock all drawings | 锁定全部画图 | 没有 | 有入口：绘图栏「锁定全部绘图」 | [#691] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/Drawings-List |
| 108 | Hide drawings | 隐藏全部画图（Ctrl+Alt+H） | 没有 | 有入口：隐藏菜单「隐藏绘图」；没有绘图可隐藏 | [#691] | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 109 | Hide indicators | 隐藏全部指标（Hide 菜单） | 有 | 隐藏菜单 / 绘图栏眼睛「隐藏指标」（hideIndicators：指标不算不画、图例收起） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/ |
| 110 | Hide positions & orders | 隐藏仓位与订单（Hide 菜单（交易相关）） | 等后端 | 要账户的持仓与订单 | [#841] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 111 | Hide all | 全部隐藏（Hide 菜单） | 部分 | 隐藏菜单「全部隐藏」（Ctrl+Alt+H）：只有指标真被隐藏，绘图未实装 | [#691] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/ |
| 112 | Sync drawings: off | 画图不同步（默认：画图只属于当前品种、图表、布局） | 有 | 绘图栏「同步绘图」菜单的「不同步」，默认就是它（`src/panels/chart/ChartBody.tsx` 的 `drawingSync`）；2026-11-11 读代码改判 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 113 | Sync drawings in layout | 布局内同步画图（同布局里同品种的图都显示） | 有 | 绘图栏「同步绘图 › 布局内同步」（`ChartBody.tsx` 的 `drawingSync`、`src/workspace/model.ts`）；2026-11-11 读代码改判，没在浏览器里跑 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 114 | Sync drawings globally | 全局同步画图（所有布局里同品种的图都显示；关掉会删除其他布局里的该品种画图） | 有 | 绘图栏「同步绘图 › 全局同步」；关掉时别的布局里的画图删不删没核对（`ChartBody.tsx` 的 `drawingSync`）；2026-11-11 读代码改判，没在浏览器里跑 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 115 | Remove drawings | 删除全部画图（Remove 菜单） | 没有 | 有入口：绘图栏「清除 › 删除全部绘图」置灰；图上右键的「删除 N 个绘图」要等绘图画得出来才有 | [#691] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 116 | Remove indicators | 删除全部指标（Remove 菜单） | 有 | 绘图栏「清除 › 删除全部指标」（clearLayers，比较品种一起删）、图上右键「删除 N 个指标」（只删指标，比较品种不算、留着；没有指标时这一项不出现） | — | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 117 | Remove drawings & indicators | 删除画图和指标（Remove 菜单） | 部分 | 只能分别删；没有合并的一项，绘图未实装 | [#691] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 118 | Favorite drawings toolbar | 收藏画图工具栏（点工具旁的星标收藏；可拖动的浮动工具条） | 部分 | 绘图栏组菜单点星收藏，「收藏条」列出并点选（ChartBody.tsx FavoritesStrip）；工具本身画不了，条不能拖 | [#912] | https://www.tradingview.com/support/solutions/43000662392/ |
| 119 | Show/hide drawing toolbar | 显示/隐藏左侧工具栏（库：全屏时默认隐藏） | 有 | 工具条「绘制对象」开关绘图栏；栏底「收起」；设置 › 绘图「显示绘图栏」 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/ |

### 3.10 画图对象的通用功能

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 120 | Settings → Style | 样式页（颜色、粗细、线型、延长、背景等，按工具而异） | 没有 | — | [#692] | https://www.tradingview.com/support/solutions/43000518158-fibonacci-retracement-drawing-tool/ |
| 121 | Settings → Text | 文字页（圆、椭圆、区间工具、通道都能加文字） | 没有 | — | [#692] | https://www.tradingview.com/support/solutions/43000710744-how-to-add-text-to-channel-drawing-tools/ |
| 122 | Settings → Coordinates | 坐标页（用 K线序号加价格精确定位每个点） | 没有 | — | [#692] | https://www.tradingview.com/support/solutions/43000518158-fibonacci-retracement-drawing-tool/ |
| 123 | Settings → Visibility | 按周期显示（选择在哪些周期上显示） | 没有 | — | [#692] | https://www.tradingview.com/support/solutions/43000484410-how-to-set-drawing-visibility-on-different-intervals/ |
| 124 | Floating drawing toolbar | 浮动编辑条（选中后出现；可批量改颜色、线宽、边框、图层顺序、字体颜色） | 有 | 选中画图后图上方出现编辑条（模板、颜色、线宽、线型、字号、设置、锁定、隐藏、删除、更多）；能拖到别处，位置记在偏好；多选时只留选中的全都有的样式按钮 | — | https://www.tradingview.com/chart/TWTR/YrvR5uJH-5-Tips-For-Faster-Charting/ |
| 125 | Drawing templates | 画图模板（保存样式；一次套用到多个同类工具（库：只有 Trading Platform 有）） | 部分 | 编辑条「模板」：保存绘图模板、套用、恢复默认、删除，按工具种类存进个人偏好；没有多选后一次套用到几个同类绘图（多选批量改没做） | [#694] | https://www.tradingview.com/support/solutions/43000677801-how-to-apply-a-template-to-several-tools-of-the-same-type-at-once/ |
| 126 | Multi-select | 多选（Ctrl/Cmd 逐个点，或按住拖框选） | 有 | Shift / Ctrl 点选加选减选；按住 Ctrl / Cmd 在空白处拖框，框住的加进选中；多选整组拖动、Delete 批量删 | — | https://www.tradingview.com/chart/TWTR/YrvR5uJH-5-Tips-For-Faster-Charting/ |
| 127 | Change color of multiple tools | 批量改色 | 有 | 多选后编辑条的颜色、线宽、线型、字号一起改全部选中的画图；各图读值不一致时按钮显示混合 | — | https://www.tradingview.com/support/solutions/43000677803-how-to-change-the-color-of-multiple-tools-at-once/ |
| 128 | Clone | 克隆（按住 Ctrl/Cmd 拖动选中的画图） | 有 | 按住 Ctrl/Cmd 拖动选中的画图克隆；也有 Ctrl+C / V / D 和右键「克隆」 | — | https://www.tradingview.com/chart/TWTR/YrvR5uJH-5-Tips-For-Faster-Charting/ |
| 129 | Visual Order | 图层顺序（右键 → Visual Order；对象树里也能调） | 有 | 右键「置顶 / 置底 / 上移 / 下移」，对象树里同样调 | — | https://www.tradingview.com/support/solutions/43000474299/ |
| 130 | Lock (single drawing) | 锁定单个画图（库 action `lineToggleLock`） | 有 | 编辑条、右键菜单、对象树都能锁定 / 解锁单个画图；锁定的不能拖、不能删 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 131 | Hide (single drawing) | 隐藏单个画图（库 action `lineHide`） | 有 | 编辑条、右键菜单、对象树都能隐藏 / 显示单个画图 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 132 | Delete by middle-click | 中键删除（在画图上点鼠标中键） | 有 | 鼠标中键点在画图上删掉它；点空白处不动，锁定的不删 | — | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 133 | Delete one Fib level | 删除单个斐波那契层级（Ctrl/Cmd 加中键点该层级） | 没有 | — | [#692] | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 134 | Add alert on drawing | 在画图上设警报（线：Crossing / Crossing up / down / Greater / Less；通道：Entering / Exiting / Inside / Outside channel；矩形：Entering / Exiting / Inside / Outside rectangle；Anchored VWAP；Fib retracement；Trend-based fib extension） | 没有 | — | [#695] | https://www.tradingview.com/support/solutions/43000763315-getting-started-with-technical-alerts/ |
| 135 | Object tree groups | 对象树分组（多选后 Create group；可命名、排序、批量改属性、整组显隐） | 没有 | 对象树「绘图」一节逐个列出绘图，还不能多选、分组 | [#896] | https://www.tradingview.com/blog/en/new-object-tree-15090/ |
| 136 | Create limit order (from position tool) | 从仓位工具下限价单（右键 Long/Short position → "Create limit order"，参数自动填入下单面板） | 等后端 | 要账户与下单 | [#842] | https://www.tradingview.com/blog/en/place-orders-via-the-drawings-11927/ |
| 137 | Reverse position | 多空反转（Long/Short position 一键反向） | 没有 | 有入口：多头 / 空头仓位工具画不了 | [#833] | https://www.tradingview.com/support/solutions/43000744866-how-to-reverse-a-position-drawn-on-a-chart-with-the-long-or-short-position-tool/ |
| 138 | Drawings persist per symbol | 画图跟着品种保存（换品种画图消失，换回来又出现） | 有 | 图表 › 画图按品种存进面板，跟着工作区存档（use-drawings.ts、PanelInstance.drawings），刷新后还在（流程测试 J03） | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 139 | Drawings in Bar Replay | 回放中画图（回放时可画，退出后保留） | 没有 | — | [#897] | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |

## 4. Chart settings dialog（图表设置对话框）

打开方式：顶部工具栏或图表底部的齿轮按钮，或双击价格线/K线。来源统一是 "How to configure your Supercharts"，另有来源的单独标出。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Open settings (gear / double-click) | 打开设置 | 有 | 工具条齿轮、? 键、右键「设置…」、双击 K 线或现价线（帮助页 2026-10-15 读到「双击价格线或柱打开设置」；打开「样式」页、几像素的容差是我们定的，待核对；双击空白处、隐藏图型的图不开） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 2 | Symbol → chart style | 主图样式（按图表类型不同：颜色、透明度、线宽等） | 有 | 设置 › 样式：上涨/下跌的实体、边框、影线颜色；线类图（折线、带标记折线、阶梯线、面积图）的颜色、线宽（1–4px）、透明度（0–100%）；基线图的上涨线色、下跌线色（留空跟涨跌色） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 3 | Symbol → Session | 交易时段（股票/基金：Regular 或 Extended trading hours） | 等后端 | 没有；差交易时段（要数据源按品种给；见 #193） | [#193] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 4 | Symbol → Contract changes (Adjust for contracts change) | 合约换月回补（连续期货的 back-adjustment，默认关；图表底部也有 "b-adj" 按钮） | 等后端 | 要连续期货换月数据 | [#173] | https://www.tradingview.com/blog/en/improvements-for-cme-group-futures-34739/ |
| 5 | Symbol → Use settlement as close on daily interval | 日线用结算价当收盘（期货默认开；日内周期不受影响） | 等后端 | 要期货结算价 | [#173] | https://www.tradingview.com/blog/en/improvements-for-cme-group-futures-34739/ |
| 6 | Symbol → Dividends adjustment | 分红复权 | 有 | 设置 › 来源 › 复权（不复权 / 前复权 / 后复权）与底栏 ADJ 开关；按比例复权，A 股个股的因子取自新浪后复权因子，数据源声明能复权才出 | — | https://www.tradingview.com/support/solutions/43000590597-how-can-i-enable-data-adjustment-for-dividends/ |
| 7 | Symbol → Precision | 价格精度（影响价格轴和状态行） | 有 | 设置 › 来源「价格精度」（自动、1…0.000001） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 8 | Symbol → Timezone | 时区（指定时区或 "Exchange"） | 部分 | 设置 › 时间轴「时区」：跟随全局 / 交易所 / UTC / 本地；全局的显示时区（菜单 › 设置 › 时区）可选任意 IANA 时区；交易所时段与按交易所日历切日在 #193 的下一步 | [#872] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 9 | Symbol → Bid and Ask lines | 买一/卖一价线（可设颜色） | 有 | 设置 › 价格轴「Bid 和 Ask」多选下拉勾「线形图」，下面「Bid 颜色」「Ask 颜色」改两条线的颜色（留空用主题的买方 / 卖方色）；跟实时盘口（L2）的最优价动，没有盘口不画 | — | https://www.tradingview.com/blog/en/display-bid-ask-labels-and-levels-19761/ |
| 10 | Symbol → Pre/Post-Market Price Line | 盘前/盘后价线颜色 | 等后端 | 要带盘前盘后的股票行情 | [#193] | https://www.tradingview.com/blog/en/pre-post-market-price-labels-are-now-available-on-charts-20418/ |
| 11 | Status line → Logo | 品种 Logo | 部分 | 帮助页 2026-10-15 读到 Status line 可设 logo；设置 › 状态栏「交易所 logo」可关（图例品种后的交易所 logo）；没有品种自己的 logo 图（等 TradingView 的 logo 数据，我们没有） | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 12 | Status line → Title | 标题（库：Description / Ticker / Ticker and description） | 有 | 设置 › 状态栏「标题」：代码 / 描述 / 代码加描述；描述写「基础币 / 计价币 产品类型」（我们没有品种的全名，不编） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 13 | Status line → Chart values | 显示 OHLC 等数值 | 有 | 图例：开高低收、涨跌、量；设置 › 状态栏「开高低收」「柱的涨跌」「成交量」逐项开关 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 14 | Status line → Last day change values | 显示当日涨跌（库：Trading Platform 才有） | 部分 | 设置 › 状态栏「最后一天变化值」（TradingView 的名字，2026-10-15 在 cn.tradingview.com 实测；默认关）：图例多一项「日涨跌」，现价对昨收的涨跌与百分比；昨天按 UTC 0:00 切，等 #193 的交易所日历再改 | [#870] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 15 | Status line → Additional toggles | 其他开关（帮助中心只写 "Additional toggles"，具体项见 未核实） | 部分 | 设置 › 状态栏逐项开关：开高低收、柱的涨跌、最后一天变化值、成交量、开市状态、买 / 卖按钮、指标名 / 指标参数 / 指标值、指标背景（带不透明度）；名字与项目照 2026-10-15 在 cn.tradingview.com 对设置的实测（#294 评论），那次读到的勾选是账户当前值不是出厂默认，所以默认值待核对（开市状态、指标背景默认关，不透明度默认 50%，滑条 0–100%）；开市状态在数据源连着时按交易所时段写开盘 / 集合竞价 / 午休 / 盘后 / 休市（#700），图标的样子与位置待核对；买 / 卖按钮管回放交易时图例下面那一条 | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 16 | Status line on all charts | 布局内所有图都显示状态行 | 有 | 每个图表面板都有图例，不用开 | — | https://www.tradingview.com/support/solutions/43000665052-how-to-enable-status-line-on-all-charts-in-layout/ |
| 17 | Scales and lines → Currency and Unit | 币种与单位显示 | 没有 | — | [#871] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 18 | Scales and lines → Scales mode | 坐标模式 | 有 | 设置 › 价格轴「价格轴」四种：常规 / 对数 / 百分比 / 以 100 为基准（比例菜单同） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 19 | Scales and lines → Lock price to bar ratio | 锁定价格/K线比例 | 有 | 设置 › 价格轴「锁定价格与 K 线比例」、比例菜单同名项：缩放时间轴时价格范围跟着伸缩，拖价格轴改被锁的比例；与自动缩放互斥 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 20 | Scales and lines → Scales placement | 坐标轴位置 | 部分 | 设置 › 价格轴「价格轴位置」右 / 左（主价格轴；新价格坐标轴在对面）；一边只有一列，没有「自动」 | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 21 | Scales and lines → No overlapping labels | 标签防重叠 | 有 | 价格轴标签自动让位（render/price-labels.ts placeLabels），没有开关 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 22 | Scales and lines → Plus button | 价格轴上的 + 按钮（用来快速建警报或下单） | 有 | 鼠标在主图上时价格轴边上、鼠标那一价的高度出现「+」，菜单在这一价加告警，回放交易时还能挂买入 / 卖出限价、止损单；设置「价格轴 › 加号按钮」可关（`TradePlus.tsx`）；位置与大小没有逐像素核对：待核对 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 23 | Scales and lines → Countdown to bar close | K线收盘倒计时 | 有 | 设置 › 来源「K 线倒计时」、价格轴「倒计时」；非时间柱写还差多少收柱 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 24 | Scales and lines → Symbol (last value label & line) | 品种现价标签/线（格式、显隐、颜色） | 有 | 设置 › 价格轴「商品代码」多选下拉「名称 / 值 / 线形图」（形状照 2026-10-15 在 cn.tradingview.com 的实测，#294 评论；一个都没选写「隐藏」，默认「值、线形图」，TradingView 的出厂默认待核对），来源「现价线」；「最新价颜色」「最新价线型」可改；名称：只勾名称时最新价那一行画一块只写品种名的标签，名称与值都勾时品种名带在最新价标签上（TradingView 两项都勾时是一块还是两块标签没有看到，待核对）；商品代码下面的下拉「最新价数字」叫「根据坐标值 / 价格和百分比值」（名字照实测）：根据坐标值跟价格轴走，价格和百分比值在价格下面再写一行百分比（可见范围第一根收盘到现价的涨跌，意思照 TradingView 2018-10-10 的博客「Percentage & Price Value is now displayed on the chart」，帮助中心那页 2026-10-16 没能打开；价格、百分比、倒计时三行的先后待核对） | [#161] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 25 | Scales and lines → High and low | 最高/最低价标签与线 | 有 | 设置 › 价格轴「高点和低点」多选下拉「值 / 线形图」加「高点和低点颜色」（形状照 2026-10-15 在 cn.tradingview.com 的实测，#294 评论：只看到「值」加一个颜色；「线形图」是保留现有的横线，TradingView 下拉里有没有这一项待核对）：一个都没选写「隐藏」（默认）；值是价格轴上带「最高」「最低」的标签，范围是可见范围；颜色留空最高用涨色、最低用跌色，给了两条都用它 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 26 | Scales and lines → Other values | 其他数值标签（格式、显隐、颜色） | 部分 | 设置 › 价格轴「指标和财务数据」多选下拉「名称 / 值」（默认「值」，一个都没选写「隐藏」；形状照 2026-10-15 在 cn.tradingview.com 的实测，#294 评论，下拉里有哪几项没读到官方文字，「名称」待核对）：值是指标各条线最新一根的值，名称是指标短名（几条线的指标后面跟线名，如「MACD 柱」），名称与值都勾时名字写在值标签左边，只勾名称是一块只写名字的标签；缺财务数据（基本面）的标签：等基本面数据源；设置 › 价格轴「前一天收盘」多选下拉「值 / 线形图」（形状与名字照 2026-10-15 在 cn.tradingview.com 的实测，#294 评论；一个都没选写「隐藏」，默认隐藏，TradingView 的出厂默认待核对）+「前一天收盘颜色」：值是价格轴上写「昨收」的标签，线形图是虚线；前一天按 UTC 0:00 切（日线是上一根的收盘，三天以上的周期没有） | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 27 | Scales and lines → Time scale: Day of week on labels | 时间轴显示星期 | 有 | 设置 › 时间轴「时间标签带星期」（默认开）：十字线与数据窗口的日期前面写星期（`周四 2026-10-15 14:30`）；帮助页 2026-10-15 读到 Time scale 可「display weekdays」；刻度本身不带，TradingView 刻度是否带待核对 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 28 | Scales and lines → Time scale: Date format / Time hours format | 日期与小时格式 | 部分 | 设置 › 时间轴「日期格式」18 种（季度、带月份名、数字各种年 / 月 / 日顺序，清单与顺序照 #294 里 2026-10-15 的实测；实测说共 20 种，列出的只有 18 种不同的写法，其余待核对，「9月 29, 1997」那条实测出现两次，只放一个）与「小时制」（24 小时、12 小时）；十字线、数据窗口按日期格式写，小时制还管坐标轴时分刻度；星期写在日期前面（`周一 1997-09-29 14:30`，同 TradingView，主会话 2026-10-15 实测）；季度和只有月份的格式不写几号，日内图十字线时刻照写（TradingView 的实际表现待核对）；默认是年-月-日，TradingView 的出厂默认待核对 | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 29 | Scales and lines → Time scale: keep chart pinned left on interval change | 换周期时图表靠左（帮助中心原文 "pin chart to the left when changing intervals"） | 有 | 设置 › 时间轴「换周期时图表靠左」（默认关；帮助页 2026-10-15 读到这句话，默认值与行为细节待核对）：换周期后图左端仍是原来的时刻，保持缩放；新周期的最早一根晚于这个时刻时先往前补历史 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 30 | Canvas → Background | 背景（纯色或渐变） | 有 | 设置 › 样式：背景类型（纯色 / 渐变），渐变从「背景」（上端）到「背景渐变下端」，坐标轴底色跟着渐变，也可单独设「坐标轴背景」 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 31 | Canvas → Grid lines | 网格线（只竖 / 只横 / 横竖 / 无；颜色与透明度） | 有 | 设置 › 样式「网格」纵横 / 仅横 / 仅竖 / 无；设置 › 画布「网格颜色」「网格透明度」（0–100%，默认 4.5% 的白） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 32 | Canvas → Pane separators | 窗格分隔线（颜色与透明度） | 有 | 设置 › 画布「窗格分隔线颜色」「窗格分隔线透明度」（默认 8% 的白）；有副图时主图与副图之间才看得到 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 33 | Canvas → Crosshair | 十字线样式（颜色、透明度、粗细、线型） | 有 | 设置 › 画布「十字线颜色」「透明度」「粗细」（1–4px）「线型」（实线、虚线、点线）；默认 40% 的主题正文色、1px、虚线 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 34 | Canvas → Watermark | 品种水印（颜色与透明度） | 有 | 设置 › 画布「品种水印」（默认关）：在主图正中、K 线下面写「代码, 周期」，「水印颜色」「水印透明度」可设；没有品种描述 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 35 | Canvas → Scales text | 坐标文字（字号、文字颜色、线颜色） | 部分 | 设置 › 画布「坐标轴文字大小」「坐标轴文字颜色」「坐标轴线颜色」；字号只到 14px（价格标签的胶囊再大放不下，8–14px 是 Claude 定的），TradingView 的字号档位没核实 | [#870] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 36 | Canvas → Navigation buttons | 导航按钮（放大/缩小、左右滚动、重置视图） | 有 | 图下方居中五个按钮：缩小、放大、向左滚、向右滚、重置视图；设置 › 画布 › 导航按钮选总是 / 悬停 / 隐藏（`view/nav-buttons.ts`，e2e/chart-buttons.spec.ts） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 37 | Canvas → Pane buttons | 窗格按钮（上移/下移、折叠、最大化、删除） | 有 | 每个副图右上角上移、下移、折叠 / 展开、最大化 / 还原；显示方式同上（`view/pane-buttons.ts`）；删除用图例上的「移除」（e2e/chart-buttons.spec.ts） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 38 | Canvas → Margins | 边距（价格线到上、下、右边缘的距离） | 有 | 设置 › 面板「上边距」「下边距」（%）、「右侧留白」（根） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 39 | Trading → Buy/sell buttons | 买卖按钮 | 等后端 | 有入口：工具条「交易面板」只显示「连接您的交易账户」；要账户 | [#842] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 40 | Trading → Instant order placement | 一键下单（需已连接券商） | 等后端 | 要券商连接 | [#842] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 41 | Trading → Play sound for executions | 成交提示音 | 等后端 | 要成交回报 | [#844] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 42 | Trading → Notifications | 交易通知（只拒单 / 全部事件） | 等后端 | 要账户事件 | [#844] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 43 | Trading → Positions | 持仓线（盈亏显示为金额 / ticks / 百分比） | 部分 | 持仓线贴右侧价格轴，持仓、括号单（止盈止损线）的盈亏各有一个「金额 / 跳数 / 百分比 / 隐藏」选项；回放账户与手工、导入账户（只读）都画；百分比 = 价差 ÷ 开仓均价（空头取反），仓位簿的「浮盈 %」列同口径；跳数的小数位待核对；没有券商账户 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 44 | Trading → Reverse button | 悬停显示反手按钮 | 部分 | 设置 › 交易的「反手按钮」，持仓线左边的 ⇅（常显，TradingView 的悬停才显示待核对），受一键交易管；只对回放账户 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 45 | Trading → Orders | 挂单线 | 部分 | 主图画这个品种的挂单线（标签条写方向、单型与数量，止损限价两条）：回放交易时是回放账户的，能拖动改价、点 ✕ 撤单；平时画模拟盘这类适配器账户的挂单，只读（不能拖、没有 ✕，改单等网关接通，#716），设置 › 交易「成交与委托账户」可只看一个账户；没有单独的显示开关 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 46 | Trading → Brackets profit & loss | 止盈止损盈亏显示（金额 / ticks / 百分比） | 等后端 | 要订单 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 47 | Trading → Executions | 成交标记（卖红、买蓝箭头） | 有 | 设置 › 交易「成交标记」（默认开）：主图画台账里这个品种全部账户（手工、导入、模拟盘、回放……，归档的除外）的成交，买入蓝色向上、卖出红色向下的箭头；「成交与委托账户」可只看一个账户（默认全部账户，#716）；回放交易时这张图画回放账户的 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 48 | Trading → Execution labels | 成交标签 | 有 | 设置 › 交易「成交标签」（默认开）：箭头旁写「数量 @ 价」 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 49 | Trading → Extended price line | 持仓/挂单线横贯全图 | 等后端 | 要订单与持仓 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 50 | Trading → Orders and positions alignment | 订单标签位置（右 / 左 / 中） | 等后端 | 要订单与持仓 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 51 | Trading → Show on screenshots | 截图包含订单/成交/持仓 | 等后端 | 要订单与持仓 | [#841] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 52 | Alerts → Alert lines color | 警报线颜色 | 有 | 设置 › 告警 › 告警线颜色（取色框，默认跟主题的琥珀色）（#535） | [#162] | https://www.tradingview.com/support/solutions/43000707656-how-can-i-change-the-color-of-the-alert-price-line/ |
| 53 | Alerts → Only active alerts | 只显示生效的警报 | 有 | 设置 › 告警 › 只画生效的告警，关了不生效的也画，颜色淡、不能拖（#535） | [#162] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 54 | Alerts → Alert volume | 警报音量 | 有 | 菜单 › 设置 › 声音：音量与试听（所有提示音共用） | — | https://www.tradingview.com/support/solutions/43000740625-how-to-adjust-alert-volume/ |
| 55 | Alerts → Automatically hide toasts | 弹窗 20 秒后自动隐藏 | 有 | 设置 › 告警 › 提示自动收起（开着按「提示显示时长」收起，默认 10 秒，#747；关了一直留着）；两条以上有「全部关掉」（#535） | [#162] | https://www.tradingview.com/support/solutions/43000737982-i-want-my-toasts-to-stay-visible-what-should-i-do/ |
| 56 | Events → Ideas | 观点标记（按看多/看空/中性分绿/红/橙） | 没有 | 建议不做：TradingView 社区观点 | [#171] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 57 | Events → Dividends | 分红标记 | 等后端 | 要分红数据 | [#173] | https://www.tradingview.com/support/solutions/43000699500-dividend-summary/ |
| 58 | Events → Stock splits | 拆股标记 | 等后端 | 要拆股数据 | [#173] | https://www.tradingview.com/support/solutions/43000629794-splits/ |
| 59 | Events → Earnings | 财报标记（含财报数据、More financials 按钮、Earnings break line） | 等后端 | 要财报数据 | [#173] | https://www.tradingview.com/support/solutions/43000629790-earnings/ |
| 60 | Events → News flow | 新闻标记（紫色闪电图标） | 等后端 | 要新闻 | [#636] | https://www.tradingview.com/support/solutions/43000728828-what-is-the-news-flow/ |
| 61 | Events → News notifications | 新闻通知 | 等后端 | 要新闻 | [#636] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 62 | Events → Session breaks | 时段分隔线（日内图上的蓝色竖线；时间轴右键菜单也能开关） | 部分 | 设置 › 时间轴「时段分隔线」（默认关；帮助页 2026-10-15 没写默认值，待核对）：日内图上的蓝色竖线，主图和副图都画；按交易所日历切日（#193 的下一步）落地前按 UTC 日界，日线及以上不画；时间轴右键菜单里的「交易日间隔」勾选项就是它（#294） | [#872] | https://www.tradingview.com/support/solutions/43000762935/ |
| 63 | Template (chart settings) | 图表设置模板（保存并快速套用整套设置） | 有 | 工具条「模板」存整套图表设置、一键套用（kit/templates.ts） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 64 | Apply same settings to all charts | 设置应用到所有图（多图布局） | 没有 | 只有联动组内同步周期；没有把设置套到所有图 | [#873] | https://www.tradingview.com/support/solutions/43000762822-how-to-apply-the-same-settings-to-all-charts/ |

## 5. Price scale & time scale（价格轴与时间轴）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Auto (fits data to screen) | 自动缩放（价格轴菜单里有自动重置价格轴的选项；库 `setAutoScale`） | 有 | 设置 › 价格轴「自动缩放」、比例菜单「自动缩放」、双击价格轴回自动；手动拖价格轴 / 竖直拖图后设置与菜单里的勾自动取消 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 2 | Lock price to bar ratio | 锁定价格/K线比例 | 有 | 设置 › 价格轴「锁定价格与 K 线比例」、比例菜单与价格轴右键菜单「锁定价格与 K 线比例」；行为按 FYERS 帮助页的描述（TradingView 帮助只列了名字） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 3 | Scale price chart only | 只按主图缩放（自动缩放时不考虑指标和画图；库 action `scaleSeriesOnly`） | 有 | 设置 › 价格轴「只按主图缩放」、比例菜单与价格轴右键菜单同名项：价格范围只看主序列，不算指标、比较品种、可画层 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 4 | Invert scale | 翻转坐标（Alt+I） | 有 | 比例菜单「反转」、Alt+I | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 5 | Regular | 普通坐标 | 有 | 比例菜单「常规」 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 6 | Percent | 百分比坐标（Alt+P；以可见区第一根为基准） | 有 | 比例菜单「百分比」、Alt+P；从看得见的第一根起算 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 7 | Indexed to 100 | 以 100 为基准（第一个值记为 100，适合比较价位相差大的品种） | 有 | 设置 › 价格轴「以 100 为基准」、比例菜单同名项：看得见的第一根收盘记为 100，比较品种也各自从 100 起；标签写普通的数 | — | https://www.tradingview.com/blog/en/indexed-to-100-scale-new-compare-tool-8979/ |
| 8 | Logarithmic | 对数坐标（Alt+L） | 有 | 比例菜单「对数」、Alt+L | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 9 | Move scale to left / right | 坐标轴左/右（库：价格轴右键菜单） | 有 | 设置 › 价格轴「价格轴位置」、价格轴右键菜单「移到左边 / 移到右边」；新价格坐标轴放在主价格轴的另一边 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Price-Scale |
| 10 | Merge All Scales Into One | 合并所有价格轴（子菜单：On The Left / On The Right） | 有 | 价格轴右键菜单与比例菜单「合并所有价格轴 › 放在左边 / 放在右边」：新价格坐标轴上的比较品种并回主价格轴，主价格轴放到选的那边 | — | https://www.tradingview.com/support/solutions/43000485562/ |
| 11 | Multiple price scales | 多个价格轴（库：最多 8 个（手机只显示 1 个）；从 Compare 选 "New price scale" 添加） | 部分 | 比较品种「新价格坐标轴」：第一个在主价格轴的另一边，后面的各占一条不显示的轴；一边只有一列价格轴，不能像 TradingView 那样叠几条 | [#870] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Price-Scale |
| 12 | Labels → Countdown To Bar Close | 收线倒计时标签（任意周期可用） | 有 | 任意时间周期都有倒计时；非时间柱写还差多少 | — | https://www.tradingview.com/blog/en/countdown-on-any-time-interval-16488/ |
| 13 | Labels → Bid and Ask Labels | 买卖价标签 | 有 | 设置 › 价格轴「Bid 和 Ask」多选下拉勾「值」：价格轴上带「买一」「卖一」名字的标签，跟别的标签互相让位 | — | https://www.tradingview.com/blog/en/display-bid-ask-labels-and-levels-19761/ |
| 14 | Labels → Pre-/Post-Market Price Label | 盘前盘后价标签（已显示延长时段数据时不显示） | 等后端 | 要带盘前盘后的行情 | [#193] | https://www.tradingview.com/blog/en/pre-post-market-price-labels-are-now-available-on-charts-20418/ |
| 15 | Labels → Symbol name / last value labels | 品种名与现价标签（库 `showSymbolLabels`、`showSeriesLastValue`） | 部分 | 现价标签有；没有品种名标签 | [#870] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 16 | Labels → Indicator last value / name labels | 指标现值与名称标签（库 action `showStudyLastValue`、`showStudyPlotNamesAction`） | 有 | 设置 › 价格轴「指标和财务数据」多选下拉「名称 / 值」（同第 4 节第 26 行），价格轴右键菜单「标签」下的「指标名」「指标值」是同两个勾 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 17 | Lines → Pre/post-market price line | 盘前盘后价线（价格轴菜单 → Lines） | 等后端 | 没有；要延长时段行情 | [#193] | https://www.tradingview.com/support/solutions/43000762938/ |
| 18 | Currency conversion | 币种换算（库：Chart Settings → Scales 里有 Currency 菜单） | 没有 | — | [#871] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Price-Scale |
| 19 | Unit display | 单位显示 | 没有 | — | [#871] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 20 | Price formatting (fractional / volume) | 价格格式（库：分数价、成交量格式 K/M/B/T、自定义格式器） | 部分 | 价格精度可设，图例的量缩写 K/M/B；没有分数价 | [#871] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Price-Scale |
| 21 | Plus button on price scale | 价格轴 + 按钮（在该价位快速建警报（交易时也可下单）） | 有 | 图表价格轴边上的「+」：菜单「在某价添加告警…」，回放交易时还有下单项（`TradePlus.tsx`） | — | https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/ |
| 22 | Price scale settings button | 价格轴齿轮（图表右下角） | 部分 | 工具条右侧「比例」菜单和设置齿轮；图上没有价格轴齿轮 | [#871] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 23 | Time zone selector | 时区选择（图表底部时钟；库：80+ 时区，支持夏令时和自定义时区） | 部分 | 菜单 › 设置 › 时区选任意 IANA 时区（搜索；夏令时由浏览器时区库管，不手写偏移），图上可单独设；图表底部没有时钟，没有自定义时区 | [#872] | https://www.tradingview.com/support/solutions/43000476526-is-there-a-way-to-change-chart-timezone-or-clock-time-at-the-bottom-of-the-chart/ |
| 24 | Regular / extended session | 常规/延长时段（Settings → Symbol → Session） | 等后端 | 没有；差交易时段（同「Symbol → Session」；见 #193） | [#193] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 25 | Session breaks | 时段分隔线 | 部分 | 设置 › 时间轴「时段分隔线」（默认关；帮助页 2026-10-15 没写默认值，待核对）：日内图上的蓝色竖线，主图和副图都画；按交易所日历切日（#193 的下一步）落地前按 UTC 日界，日线及以上不画；时间轴右键菜单里的「交易日间隔」勾选项就是它（#294） | [#872] | https://www.tradingview.com/support/solutions/43000762935/ |
| 26 | Date range presets | 底部区间快捷键（例如 1D … All；切换时会同时改周期） | 有 | 图下方一排 1D 5D 1M 3M 6M YTD 1Y 5Y All，点了周期与范围一起变（RangeBar.tsx、go-to-date.ts）；区间 → 周期照按钮悬停提示的原文（2026-10-10 读自 tradingview.com：1D 1 分钟、5D 5 分钟、1M 30 分钟、3M 1 小时、6M 2 小时、YTD 与 1Y 日线、5Y 周线、All 月线） | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 27 | Go to date | 跳转到日期（底部 Go to 按钮） | 有 | 工具条「转到日期」、图下方「转到」、Alt+G：日期 + 时刻，往前补历史，落到最近的一根并说明，十字线停在那根 | — | https://www.tradingview.com/blog/en/customizable-date-range-charts-26355/ |
| 28 | Custom range | 自定义区间（Go to → Custom range：From / To） | 有 | 转到日期对话框的「自定义区间」页：起、止（日期 + 时刻），把可见范围设成这一段 | — | https://www.tradingview.com/blog/en/customizable-date-range-charts-26355/ |
| 29 | Reset chart view | 重置视图（库 action `chartReset`、`timeScaleReset`；也有导航按钮） | 有 | 右键「重置图表视图」、Alt+R、双击时间轴 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 30 | Zoom in / out, scroll | 缩放与平移（导航按钮（Canvas 里可设显隐）） | 有 | 滚轮 / 拖动 / Ctrl+↑↓ 缩放，←→ 滚动，Alt+Shift+→ 回到最新，导航按钮（设置 › 画布 里可设显隐） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 31 | Bar spacing / right margin | K线间距与右侧留白（库 `setBarSpacing`、`min_bar_spacing`、右侧留白） | 有 | 拖时间轴改间距；设置 › 面板「右侧留白」 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Time-Scale |
| 32 | Settlement-as-close toggle button | 结算价切换按钮（图表底部） | 等后端 | 要期货结算价 | [#173] | https://www.tradingview.com/blog/en/improvements-for-cme-group-futures-34739/ |
| 33 | b-adj button | 换月回补按钮（图表底部） | 等后端 | 要连续期货换月数据 | [#173] | https://www.tradingview.com/blog/en/improvements-for-cme-group-futures-34739/ |
| 34 | Inactivity gaps | 无成交空隙（库：为没有成交的时间段留空白，设置里有开关，默认关） | 没有 | — | [#872] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |

## 6. Header / toolbars & chart features（顶部工具栏与图表交互）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Symbol search | 品种搜索 | 有 | 图表品种块；在图上直接打字也打开品种搜索（SymbolSearch.tsx） | — | https://www.tradingview.com/support/solutions/43000746682-tradingview-symbol-search-tips-for-finding-assets/ |
| 2 | Data type switcher | 数据类型切换（Technical indicators rating、Seasonals、News、Trading ideas） | 没有 | 其中 News 要新闻数据 | [#636] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 3 | Compare or Add Symbol | 对比/叠加品种（叠加后纵轴变为百分比（tradingview.com/wiki/Compare）；库：可选价格轴（含 New price scale）或放到新窗格） | 有 | 覆盖层「叠加品种…」（没有键，Shift+C 切到了蜡烛）：相同百分比坐标轴、新价格坐标轴、新面板（compare.ts） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/indicators/ |
| 4 | Interval: Ticks | tick 周期（1 / 10 / 100 / 1000 ticks） | 有 | 周期面板「Tick」一节：1 / 10 / 100 / 500 / 1000 笔，「添加自定义…」能加任意笔数 | — | https://www.tradingview.com/support/solutions/43000709225-what-are-tick-based-intervals-for/ |
| 5 | Interval: Seconds | 秒周期（1 / 5 / 10 / 15 / 30 / 45 秒） | 有 | 周期面板「秒」一节：1 / 5 / 10 / 15 / 30 / 45 秒，「添加自定义…」能加 1–59 秒的任意秒数（模拟行情下能出柱；真实数据源不给的周期要从小周期合成，#225 的 withResample） | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 6 | Interval: Minutes | 分钟（1 / 2 / 3 / 5 / 10 / 15 / 30 / 45） | 有 | 1 / 2 / 3 / 5 / 10 / 15 / 30 / 45 分钟全有 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 7 | Interval: Hours | 小时（1 / 2 / 3 / 4） | 有 | 周期面板「小时」一节：1 / 2 / 3 / 4 / 6 / 8 / 12 小时，「添加自定义…」能加 1–23 小时 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 8 | Interval: Days / Weeks / Months | 日、周、月（1 日、1 周、1 / 3 / 6 / 12 月） | 有 | 周期面板「日以上」一节：1 日、3 日、1 周、1 / 3 / 6 月、1 年，「添加自定义…」能加 1–365 日、1–52 周、1–120 月 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 9 | Interval: Ranges | Range 周期（1 / 10 / 100 / 1000；选中后图表类型切到 Range） | 有 | 周期面板「Range」一节：1 / 10 / 100 / 1000 跳（高低差 N 跳），「添加自定义…」能加任意跳数 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 10 | Add custom interval… | 自定义周期（例如 205 分、82 天、37 周） | 有 | 周期面板顶上「添加自定义…」：类型下拉先列秒 / 分钟 / 小时 / 日 / 周 / 月，再是各种非时间柱，加数字；60 分钟并成 1 小时、24 小时并成 1 日、7 日并成 1 周、12 月并成 1 年，超上限（秒 59、分 1439、时 23、日 365、周 52、月 120）或已有的不保存并写明原因；加进对应的节、行上有删除图标、按用户记住。TradingView 每个单位的实际上限待核对 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 11 | Favorite intervals | 收藏周期（星标后出现在顶部工具栏；也能从菜单删掉基础周期） | 有 | 周期面板每行一颗星（时间周期和非时间柱都能收藏），收藏的出现在工具条上，Alt+1–0 切到第 N 个；不能从面板删基础周期 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 12 | Quick interval typing | 键盘直接输入周期（在图上直接敲数字（分钟），最大 1440） | 有 | 图上第一个键是数字或逗号，开「改周期」小框（数字预填，`IntervalInputDialog.tsx`）；不带单位是分钟、最大 1440，可加 s m h d w 和大写 M（`interval-input.ts`），回车切过去，Esc 不改；字母仍是搜品种。小框外观待对照 TradingView 核对 | — | https://www.tradingview.com/support/solutions/43000747934-time-intervals-a-quick-introduction-and-tips/ |
| 13 | Chart type menu | 图表类型菜单（20 多种，见第 1 节） | 有 | 工具条「图表类型」：16 种分 5 组（含 Footprint、TPO、Order Flow） | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 14 | Indicator templates button | 指标模板按钮 | 有 | 工具条「指标模板」按钮：起名存下图上的指标、列出存过的模板，点「套用」一键换上；整套设置仍走「模板」 | — | https://www.tradingview.com/support/solutions/43000543048-what-are-indicator-templates-for/ |
| 15 | Create alert | 新建警报（顶部按钮 / Alt+A / 右键 "Add alert on…" / 右键画图 / 价格轴 + 按钮） | 部分 | Alt+A、右键「在某价添加告警…」、价格轴「+」、自选行菜单；图表工具条没有告警按钮，没有画图告警 | [#162] | https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/ |
| 16 | Bar replay | K线回放（详见第 7 节） | 部分 | 图表工具条的回放按钮与底部控制条（`src/panels/chart/ReplayBar.tsx`），细项见第 7 节；回放里交易等后端 | [#878] | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 17 | Undo / Redo | 撤销/重做（顶部按钮；库 action `undo`、`redo`） | 有 | 图表顶栏「撤销」「重做」两个按钮（没有可撤的灰着），Ctrl+Z 撤销、Ctrl+Y 或 Ctrl+Shift+Z 重做；每张图一份历史，管画图、指标、设置的改动，换品种、周期不进历史；历史不存档 | [#696] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 18 | Create new layout | 新建布局 | 有 | 工作区标签「添加」/ 工作区管理「添加」（最多 8 个） | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 19 | Save layout | 保存布局（Ctrl/Cmd+S；有改动时布局名下出现 "Save"） | 有 | 改动自动存本机；工作区管理有「保存」 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 20 | Autosave | 自动保存（开关） | 有 | 一直自动存（store.ts commit），没有开关 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 21 | Rename layout | 重命名布局 | 有 | 工作区标签可改名 | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 22 | Make a copy | 复制布局 | 有 | 工作区复制（model.ts duplicateWorkspace） | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 23 | Sharing / Copy link | 分享布局链接（只读分享） | 没有 | 能导出 / 导入工作区 JSON 文件，没有只读分享链接 | [#921] | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 24 | Export chart data | 导出图表数据（导出 CSV） | 有 | 图上右键菜单「导出图表数据」：已载入的全部柱 + 看得见的指标的线，时间 ISO 8601 带时区；没有导出窗，不能选 UNIX 时间戳 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 25 | Open layout / Recently used | 打开布局/最近使用 | 有 | 菜单 › 工作区 › 工作区管理：列表、最近打开、加载 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 26 | Multi-chart layout (Select layout) | 多图布局（每屏最多 16 张图） | 有 | 工作区分格，一个工作区最多 16 格（model.ts MAX_PANES） | — | https://www.tradingview.com/features/ |
| 27 | Layout grid patterns | 多图排列方式（2023 年新增 12 种（最多 9 图：一行、一列或 3×3）；后来又新增 12 种（4、5 图共 10 种，7 图 2 种，6、9、12 图各 1 种）；每个标签页超过 8 张图需要 Expert 及以上套餐） | 有 | 「菜单 › 布局 ›」：1–9 图共 36 种预设（照 2024-06 博客截图里的菜单，含那一批新增的 1–9 图 10 种），选了就把图表那块按预设分格，空格放空图（split-tree.ts LAYOUT_PRESETS）；另外仍能自由拆分、拖面板停靠。10 图以上与 2025-05 新增的 12 种没做 | [#706] | https://www.tradingview.com/blog/en/more-chart-layout-options-52228/ |
| 28 | Resize charts in layout | 调整各图大小 | 有 | 拖分隔条调大小，双击恢复 | — | https://www.tradingview.com/support/solutions/43000629993-i-would-like-to-resize-the-charts-of-my-layout/ |
| 29 | Sync in layout: Symbol | 同步品种 | 有 | 联动组 A–D：同组换品种一起换（model.ts setWidgetSymbol） | — | https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/ |
| 30 | Sync in layout: Interval | 同步周期 | 有 | 联动组菜单「组内同步：周期」（store.ts syncPeers） | — | https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/ |
| 31 | Sync in layout: Crosshair | 同步十字线 | 有 | 联动组菜单「组内同步：十字线」：悬停一张图，同组别的图画同一时刻的十字线（周期不同落到包含那一刻的柱；同品种连价格横线） | — | https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/ |
| 32 | Sync in layout: Time | 同步时间 | 有 | 联动组菜单「组内同步：时间」：平移、缩放一张图，同组别的图的可见时间范围跟着变（周期不同也按时间对齐） | — | https://www.tradingview.com/support/solutions/43000629992-how-to-sync-the-charts-of-my-layout/ |
| 33 | Sync in layout: Date range | 同步可见区间（只支持按时间的图表类型（Bars、Candles、Hollow candles、Line、Area、Baseline、Heikin Ashi）） | 有 | 同一个「组内同步：时间」开关：同组的图可见时间范围对齐；另一张图的间距到了上限放不下时尽量接近 | — | https://www.tradingview.com/blog/en/date-range-synchronization-31642/ |
| 34 | Sync selected charts (emoji groups) | 分组同步（状态行或系列右键菜单的同步图标里选 emoji，同 emoji 的图按 Symbol/Interval 同步） | 有 | 联动组 A–D 就是分组同步（品种；周期按工作区开关） | — | https://www.tradingview.com/support/solutions/43000761094-how-to-sync-selected-charts/ |
| 35 | Same symbol on different timeframes | 同品种多周期 | 有 | 开几个图表面板各设周期，同一联动组共享品种 | — | https://www.tradingview.com/support/solutions/43000762821-how-to-display-the-same-symbol-at-different-time-frames/ |
| 36 | Switch active chart | 切换当前图（Shift+Tab 切到上一张图） | 有 | 点哪格哪格成当前；焦点在绘图区上时 Shift+Tab 切上一张、Tab 切下一张（到头不拦，WorkspaceCanvas.tsx） | [#706] | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 37 | Quick search | 命令搜索（Ctrl/Cmd+K；查找画图工具、命令（add/insert/change/open）、设置、品种数据；有最近搜索） | 有 | Ctrl/⌘+K 打开（快捷键表 `quickSearch.open`，可改键）：一个框搜画图工具、指标、命令（切换品种、添加比较品种、图表设置）、周期、价格轴、设置窗的各项与新开面板；中文名与英文原名都能搜，回车或点一下就做（图表的改动走 panelAction），空框列「最近」与全部命令。没有品种数据那一类（换品种走品种搜索） | [#697] | https://www.tradingview.com/support/solutions/43000659671-quick-search-on-tradingview-find-anything-super-fast/ |
| 38 | Settings (gear) | 设置入口（见第 4 节） | 有 | 工具条齿轮、? 键、右键「设置…」 | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 39 | Take a snapshot | 截图（相机按钮；Alt+S） | 有 | 工具条「截图」存 PNG（快捷键 Ctrl+Shift+S） | — | https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/ |
| 40 | Snapshot: save image | 下载图片 | 有 | 截图直接下载 PNG（LiveChart.tsx saveScreenshot） | — | https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/ |
| 41 | Snapshot: copy image | 复制图片到剪贴板 | 有 | 截图按钮的菜单「复制图片」：同一张 PNG 经 clipboard.write 写进剪贴板，图上提示成没成；浏览器不支持时提示改用「下载图片」（LiveChart.tsx copyScreenshot） | — | https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/ |
| 42 | Snapshot: copy link | 复制图片链接（库：快照存在 TradingView 服务器，不过期） | 等后端 | 要存图片的服务 | [#902] | https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/ |
| 43 | Snapshot: post to X | 发到 X | 没有 | 建议不做：社交分享 | [#171] | https://www.tradingview.com/support/solutions/43000482537-how-to-share-a-snapshot/ |
| 44 | Trade button | 交易入口（Paper Trading 或已接入的券商） | 等后端 | 有入口：工具条「交易面板」只显示「连接您的交易账户」 | [#842] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 45 | Publish | 发布观点 | 没有 | 建议不做：TradingView 社区功能 | [#171] | https://www.tradingview.com/support/solutions/43000591338-publishing-and-updating-ideas/ |
| 46 | Right toolbar panels | 右侧面板（Watchlist/Details/News、Alerts、Object tree & data window、Screeners、Pine Editor、Calendars、News Flow 等） | 部分 | 工作区里能开自选、告警等面板（分格，不是右侧栏）；没有新闻、日历、筛选器、脚本编辑器 | [#886] | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 47 | Object Tree | 对象树（列出图上的画图、指标、品种；可隐藏/显示/删除、分组、调图层顺序） | 部分 | 对象树（图表里的对话框和目录「对象树」面板，#633）：数据源、比较品种、指标、绘图，能显隐、移除，绘图能锁定、点名字在图上选中；没有分组、图层顺序 | [#896] | https://www.tradingview.com/blog/en/new-object-tree-15090/ |
| 48 | Data Window | 数据窗口（与对象树同一面板） | 有 | 图右侧停靠的一栏：十字线那根（不在图上读最新一根）的日期与时间（分两行）、开高低收、涨跌、量，比较品种与各指标（含副图）的值；对象树是单独的对话框，不在同一栏里 | — | https://www.tradingview.com/support/solutions/43000746464-getting-started-with-supercharts/ |
| 49 | Restore hidden objects | 恢复隐藏对象（在对象树里恢复） | 有 | 对象树和图例的眼睛按钮恢复显示 | — | https://www.tradingview.com/support/solutions/43000484389-how-to-restore-hidden-drawings-indicators-charts/ |
| 50 | Crosshair cursor types | 光标类型（Cross、Dot、Arrow、Demonstration、Magic、Eraser，见 3.1） | 部分 | 工具条「鼠标」/ 绘图栏光标：十字线、圆点（指针是点，不画线）、箭头（系统箭头，不画线）；没有演示、魔术、橡皮擦 | [#836] | https://www.tradingview.com/support/solutions/43000703396-drawing-tools-available-on-tradingview/ |
| 51 | Keyboard shortcuts dialog | 快捷键列表（Ctrl/Cmd+/，或主菜单 Keyboard shortcuts；库没有这个对话框） | 部分 | Ctrl/⌘+/ 打开「设置 › 快捷键」页，按分类列出全部快捷键、可搜、可改键；没有单独的列表窗（照设计决定，#698） | [#698] | https://www.tradingview.com/blog/en/new-shortcuts-rectangle-shortcuts-list-42318/ |
| 52 | Shortcut: Alt+T / V | 画线快捷键（趋势线、垂直线（Mac 用 ⌥）） | 不做 | 不做：照 ATAS 让给足迹内容（Alt+T 切 Trades、Alt+V 切 Volume，见 decisions.md）；两个工具还在绘图栏里，只是没有键 | — | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 53 | Shortcut: Alt+Shift+R | 矩形 | 有 | Alt+Shift+R 拿起「矩形」，在图上点两下画出来（e2e 断言画布像素与对象树） | — | https://www.tradingview.com/blog/en/new-shortcuts-rectangle-shortcuts-list-42318/ |
| 54 | Shortcut: Alt+A | 新建警报 | 有 | Alt+A 在现价建告警（ChartBody.tsx） | — | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 55 | Shortcut: Alt+S | 截图 | 部分 | 截图有，快捷键是 Ctrl+Shift+S；Alt+S 没用 | [#884] | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 56 | Shortcut: Alt+I / Alt+P / Alt+L | 翻转 / 百分比 / 对数坐标 | 有 | Alt+I 反转、Alt+P 百分比、Alt+L 对数（ChartBody.tsx） | — | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 57 | Shortcut: Alt+W | 加入自选 | 没有 | Alt+W 被我们分给了绘图「锚定 VWAP」（drawings.ts），跟 TV 冲突 | [#698] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 58 | Shortcut: / | 打开指标对话框 | 有 | / 打开指标库 | — | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 59 | Shortcut: Ctrl+Alt+H | 隐藏全部画图 | 部分 | 我们的 Ctrl+Alt+H 是「全部隐藏」（绘图加指标），TV 只隐藏绘图 | [#698] | https://www.tradingview.com/blog/en/faster-and-more-convenient-hotkeys-for-working-with-charts-20914/ |
| 60 | Shortcut: Ctrl+K | 命令搜索 | 有 | Ctrl/⌘+K 打开命令搜索，再按一次关上；在 设置 › 快捷键 的「全局」里能改键 | [#697] | https://www.tradingview.com/support/solutions/43000659671-quick-search-on-tradingview-find-anything-super-fast/ |
| 61 | Shortcut: Ctrl+S | 保存布局 | 没有 | 工作区改动自动存，没有 Ctrl+S | [#884] | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 62 | Shortcut: Shift+↓ / Shift+→ | 回放：播放/暂停、前进一根 | 有 | `chart.replayPlay` / `chart.replayStep`（热键表，图表范围；没开回放时不拦） | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 63 | Shortcut: Space (watchlist) | 空格切到自选列表下一个（来源原话：用空格依次查看自选里的图） | 部分 | 自选里上下键换联动图的品种；没有空格 | [#884] | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |
| 64 | Shift+click measure | Shift 点击测量 | 有 | 同 3.101：没有选中图形时 Shift+点击开始临时测量 | [#687] | https://www.tradingview.com/chart/TSLA/qw8dRAeQ-TradingView-Masterclass-How-To-Use-Drawing-Tools/ |
| 65 | Context menu: chart | 图表右键菜单（含 "Add alert on…"、"Apply these indicators to Entire Layout" 等；库里可整体覆盖菜单项） | 部分 | 图表右键照 TradingView 的结构排（#224）：重置视图、复制价格（真复制，按品种精度；剪贴板拒绝时图上写原因）、在某价加告警、买卖两项（随价在现价的哪一边变；回放交易时可用，别的时候置灰写「没有账户」）、「在 <价> 下单…」（置灰，下单窗没做）、锁定纵向光标（lockCursor 没人读，只是入口）、对象树、模板 ▸、删除 N 个指标、设置；另补 ATAS 的图型 ▸、鼠标 ▸、转到日期…、克隆图表、导出图表数据；没有 Paste、Table view、「指标应用到整个布局」 | [#836] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/context-menu |
| 66 | Context menu: drawing / indicator | 画图/指标右键菜单（Visual Order、Add alert、Add indicator/Strategy on…、Move To 等） | 没有 | 指标只在图例上悬停出设置 / 隐藏 / 移除，没有右键菜单；绘图未实装 | [#836] | https://www.tradingview.com/support/solutions/43000474299/ |
| 67 | Context menu: price scale | 价格轴菜单（Auto、Lock ratio、Scale price chart only、Invert、四种模式、Merge、Labels、Lines、Countdown） | 部分 | 价格轴上右键弹自己的菜单：自动缩放、锁定比例、只按主图缩放、反转、四种坐标、移到左 / 右边、合并所有价格轴、标签与线（品种名、最新价、指标名与值、最高 / 最低、买一 / 卖一、倒计时）、重置价格轴；缺前一天收盘。指标副图的价格轴上右键仍是图表菜单 | [#836] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 68 | Context menu: time scale | 时间轴右键菜单（可开关 session breaks） | 部分 | 时间轴上右键弹自己的菜单（#294，TradingView 实测 2026-10-15）：重置时间坐标（Ctrl+Alt+Q，只复位间距与右侧留白）、时区 ▸（跟随全局、交易所、UTC、本地，勾当前那个；TradingView 还有按 UTC 偏移排的城市列表，我们的城市在菜单 › 设置 › 时区里选，图上不重复一份）、交易日间隔（勾选，就是设置里的时段分隔线）、更多设置…（打开设置 › 时间轴） | [#836] | https://www.tradingview.com/support/solutions/43000762935/ |
| 69 | Chart templates | 图表设置模板 | 有 | 图表工具条「模板」：保存、另存、默认、出厂、管理、导入导出（kit/templates.ts） | — | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 70 | Watchlist (linked to chart) | 自选列表联动（点自选里的品种切换图表；有自选警报） | 有 | 自选面板跟图表选同一联动组：点行 / Enter / 上下键换图上品种；行上铃铛显示告警数 | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 71 | Chart trading | 图上交易（在图上建单、管理止盈止损、预览订单、拖动改单） | 部分 | 只对回放账户（经 Execution Gateway）：图上买卖条、「+」菜单与右键菜单里的买卖两项挂限价 / 止损单，委托线与持仓线带标签条（方向、类型、数量、浮动盈亏）和 ✕，拖线改价，从持仓线往外拖出止盈止损，右键线取消 / 平仓 / 反手，成交画箭头；没有券商账户与实盘；订单预览、标签条颜色字号没有逐项核对：待核对 | [#842] | https://www.tradingview.com/features/ |
| 72 | Paper Trading | 模拟交易 | 等后端 | 要账户与下单（经 Execution Gateway） | [#842] | https://www.tradingview.com/support/solutions/43000516466-paper-trading-main-functionality/ |
| 73 | Price alerts | 价格警报（Crossing、Crossing up、Crossing down、Greater than、Less than） | 有 | 穿越、上穿、下穿、高于、低于（kit/alerts.ts CONDITIONS，#535）；高于、低于建好时已成立就触发，照 TradingView | [#162] | https://www.tradingview.com/support/solutions/43000763313-how-to-use-price-alerts/ |
| 74 | Technical alerts | 技术警报（再加 Entering / Exiting / Inside / Outside channel、Moving up / down、Moving up % / down %） | 有 | 进入、离开、在通道内、在通道外；上涨、下跌、上涨 %、下跌 %（#535）。窗口按时间（1 分钟到 1 天）不按根数：告警跟账户走、不挂在某张图的周期上；窗口从开始盯这个品种起算 | [#162] | https://www.tradingview.com/support/solutions/43000763315-getting-started-with-technical-alerts/ |
| 75 | Watchlist alerts | 自选警报（一个条件作用于自选里所有品种） | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000739708-watchlist-alerts-your-trading-edge/ |
| 76 | Multi-condition alerts | 多条件警报 | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000761492-multi-condition-alerts/ |
| 77 | Alert frequency | 触发频率（Once only / Once per bar / Once per bar close / Once per minute or every time） | 部分 | 一次、每次、每分钟最多一次（#535）；缺每根一次、收线一次：要按交易所日历切 K 线，等 #193 | [#701] | https://www.tradingview.com/support/solutions/43000474415-differences-between-alert-frequencies/ |
| 78 | Alert expiration | 有效期（普通最长 2 个月；Premium/Ultimate 可永久） | 有 | 建告警可选到期时间，也可不设 | — | https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/ |
| 79 | Alert notifications | 通知渠道（App、Toast、Email、Webhook URL、Sound、Plain text） | 部分 | 页面内弹窗 + 提示音（所有标签页）+ 系统通知（设置 › 告警，#535）；缺 App 推送、邮件、Webhook（要后端） | [#733] | https://www.tradingview.com/support/solutions/43000520149-introduction-to-tradingview-alerts/ |
| 80 | Alert presets | 警报预设 | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000774194-alert-presets/ |
| 81 | Strategy alerts | 策略警报（Order fills / alert() / 两者都要） | 没有 | 没有策略 | [#932] | https://www.tradingview.com/support/solutions/43000481368-strategy-alerts/ |
| 82 | Alerts on fundamentals | 基本面警报 | 等后端 | 要基本面数据 | [#173] | https://www.tradingview.com/support/solutions/43000786831-alerts-on-fundamentals/ |
| 83 | Alert at preset time | 定时警报 | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000698959-how-do-i-set-an-alert-at-a-preset-time/ |
| 84 | Alert lines on chart | 图上的警报线（颜色可设；可只显示生效中的） | 有 | 告警画成虚线，通道上下沿各一条，可拖改价、双击编辑（alert-lines.ts）；颜色、只画生效的在设置 › 告警（#535） | [#162] | https://www.tradingview.com/support/solutions/43000707656-how-can-i-change-the-color-of-the-alert-price-line/ |
| 85 | Manage alerts | 警报管理器（右侧面板，含触发日志） | 有 | 告警面板：状态筛选、停止 / 恢复 / 编辑 / 删除、触发记录页 | — | https://www.tradingview.com/support/solutions/43000595311-manage-alerts/ |
| 86 | Chart events | 图表事件（观点、分红、拆股、财报、新闻，见第 4 节 Events） | 等后端 | 没有；要事件数据 | [#173] | https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ |
| 87 | Symbol info dialog | 品种信息（库 action `showSymbolInfoDialog`） | 有 | 图例品种行的 i 按钮与图上右键「品种信息…」打开：代码、名称、交易所、类型、最小变动价位、合约乘数、交易时段、时区、数据源；数据源没给的写「未知」（SymbolInfoDialog.tsx、symbol-info.ts，#700） | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 88 | Market status indicator | 市场状态图标（库：状态行显示开盘/收盘等状态） | 有 | 设置 › 状态栏「开市状态」：图例周期后写开盘 / 集合竞价 / 午休 / 盘后 / 休市，按交易所时段与休市日历算（市场包 marketStatusOf，#700）；加密货币一直开盘；没有时段规则的交易所不写；图标样子与默认开关待核对 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 89 | Delayed data marker | 延迟数据标记（库：状态行显示 "Data is delayed" 和 D 图标） | 有 | 数据源随品种声明延迟（Instrument.delaySeconds）时图例写「延迟 N 分钟」，没声明不写；没有 D 图标，直接写字（#700）；现有数据源都没声明延迟 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 90 | Change interval from status line | 在状态行改周期（库 `legend_inplace_edit`） | 有 | 图例上品种后面的周期是按钮（悬停淡底色），点开工具条同一块周期面板，锚在图例上；选一行图例与工具条按钮一起变。不挂工具条、周期按钮进了 ⋮ 时也能点；Tab 到、Enter / Space 打开、Esc 关后焦点回到它。悬停的样子没有 TradingView 的实测，待核对 | — | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 91 | Shortcut: Alt+F / H / C | 画线快捷键（斐波回撤、水平线、十字线（Mac 用 ⌥）） | 有 | Alt+F、Alt+H、Alt+C 拿起斐波那契回撤、水平线、十字线，在图上点完画出来（e2e 断言画布像素与对象树） | — | https://www.tradingview.com/chart/DXY/j9Ua6Ks4-Keyboard-shortcuts-Analyze-create-and-study-charts-faster/ |

## 7. Other chart experience（其他）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Bar Replay: Select bar | 选起点K线（鼠标变成带剪刀的蓝色竖线，点击定起点） | 有 | 进回放后鼠标是剪刀，所在那根柱上画蓝色竖线，点一下就从那根开始；回放中能重选 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 2 | Bar Replay: Select date… | 选日期 | 有 | 控制条「选择日期…」：日期加时刻（UTC），落在哪根柱就从哪根开始；晚于最新一根给原因 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 3 | Bar Replay: Select the first available day | 从最早数据开始 | 有 | 「选第一个可用日」；选的日期早于最早数据时也跳到第一根可用的 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 4 | Bar Replay: Random bar | 随机起点 | 有 | 控制条「随机 K 线」：最早数据到最新一根之间随机一根 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 5 | Bar Replay: Play / Pause | 播放/暂停（Shift+↓） | 有 | 控制条「播放 / 暂停」与 Shift+↓；选好起点后先是暂停的 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 6 | Bar Replay: Forward | 前进一根（Shift+→） | 有 | 控制条「前进一根」与 Shift+→：推进一个回放周期 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 7 | Bar Replay: speed | 回放速度（9 档） | 有 | ×1 / 2 / 5 / 10 / 30 / 60 / 100 / 300 / 1000 九档（connections/replay.ts REPLAY_SPEEDS），每秒走几步；×100 以上只给秒级回放周期；TradingView 的具体档位帮助中心没写，待核对 | [#163] | https://www.tradingview.com/features/ |
| 8 | Bar Replay: update interval | 更新粒度（可选更新间隔；有分钟级和秒级历史） | 有 | 控制条「回放周期」：自动选择（单图用图表周期，全部图表取各图能整除的最大周期）或手选；秒级图最小 1 秒，分钟和日线最小 1 分钟，周线、月线只有 1 天 | — | https://www.tradingview.com/features/ |
| 9 | Bar Replay: Jump to real-time | 回到实时 | 有 | 控制条「跳回实时」，不留会话；追上现在自动停 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 10 | Bar Replay: Continue / session memory | 续播（保存品种、周期、最后一根、回放状态；不保存图表类型和样式） | 有 | 退出（X）时会话存进工作区（随工作区存档），再按回放按钮时控制条有「继续」：品种、周期、回放时刻、速度回到当时（全部图表时每张参与的图的品种与周期也都回到当时），暂停着 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 11 | Bar Replay: current chart / All charts | 单图/全部图回放（多图按时间同步；大周期等小周期） | 有 | 控制条「单图 / 全部图表」：单图只有发起的图走；全部图表时各图同步，市场深度、磁带、热力图也跟着走 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 12 | Bar Replay: replay trading | 回放中交易（订单按实时数据执行（Paper Trading 与券商）） | 部分 | 「回放交易」面板与「下单面板」：开始前设初始资金、币种（品种的计价币，没有汇率换算）、佣金；市价、限价、止损、止损限价，数量默认 1（外汇 1000）；成交进台账的回放账户；面板五页（概览、绩效、交易分析、风险比率、交易列表），绩效和交易列表能导出；结束或跳回实时弹出结果，可删这次记录、在交易日志里打开；退出回放留着账户和挂单，下次继续。图上的订单线、持仓线、成交箭头、买卖条和「+」菜单见「图上交易」一行；各页放哪些指标、默认资金、滑点做法 TradingView 帮助中心没写：待核对 | [#902] | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 13 | Bar Replay: unsupported chart types | 不支持的类型（Renko、Kagi、PnF、Range、Line break、Volume footprint、TPO、价差图、tick 周期） | 有 | 我们有的 Renko、Range、Line break、Kagi、PnF、足迹、TPO 不能进回放，按钮置灰并写原因；价差图、tick 周期我们没有 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 14 | Bar Replay: indicators recalc | 指标随回放重算（Regression trend 和 FRVP 在回放中不可用） | 有 | 指标按回放出来的柱照常算 | — | https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/ |
| 15 | Seasonals | 季节性视图（把多年走势叠在一起看） | 没有 | — | [#910] | https://www.tradingview.com/support/solutions/43000745201/ |
| 16 | Technical indicators rating | 技术评级视图 | 没有 | — | [#910] | https://www.tradingview.com/support/solutions/43000614331/ |
| 17 | Fundamental Graphs | 基本面图表（100+ 财务指标多品种对比（独立产品，图表外）） | 没有 | 建议不做：图表外的独立产品，要基本面数据 | [#171] | https://www.tradingview.com/features/ |
| 18 | Pine Editor | Pine 编辑器（只记存在） | 没有 | 有脚本运行时（0036，AssemblyScript）与「我的脚本」，编辑器是未实装卡；不做 Pine 本身 | [#939] | https://www.tradingview.com/support/solutions/43000763320/ |
| 19 | Strategy Tester | 策略回测面板（在历史数据上测策略，图上标交易） | 没有 | — | [#637] | https://www.tradingview.com/features/ |
| 20 | Multi-timeframe analysis | 多周期分析（指标 Timeframe 输入、Multi-Time Period Charts 指标） | 没有 | 指标没有 Timeframe 输入；可开几张不同周期的图并排 | [#858] | https://www.tradingview.com/support/solutions/43000591555-leveraging-multi-timeframe-analysis/ |
| 21 | Dark / light theme | 深色/浅色主题（可在命令搜索里切换；库：内置深浅两套） | 没有 | 只有深色主题 | [#875] | https://www.tradingview.com/support/solutions/43000659671-quick-search-on-tradingview-find-anything-super-fast/ |
| 22 | Per-chart background in multi-layout | 多图各自背景色 | 有 | 每个图表面板设置 › 样式各有「背景」 | — | https://www.tradingview.com/chart/EURUSD/GruVJYB1-Watch-multiple-charts-at-once-and-build-the-perfect-workspace/ |
| 23 | Mobile touch / multi-touch | 移动端触控（库：支持触摸和多点触控；手机上长按进跟踪模式才显示 OHLC 和指标值） | 部分 | 指针事件支持单指拖动（view/interaction.ts）、窄屏单格显示；没有双指缩放、长按跟踪 | [#914] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Legend |
| 24 | Drag-to-export | 拖出导出（库：需开启 `chart_drag_export`） | 没有 | — | [#913] | https://www.tradingview.com/charting-library-docs/latest/ui_elements/Chart |
| 25 | Lightweight Charts feature set | 开源轻量库能力边界（主题、区间切换、图例、多系列对比、浮动/跟踪 tooltip、价格线、多价格轴、实时更新、无限历史、Series markers、插件（Bands、Price alerts 等）；没有内置指标） | 部分 | 引擎有图例接口、多系列比较、价格线、左价格轴、实时更新、往左无限补历史、可画层插件、浮动 tooltip（长按的浮动数据窗、线上的悬停卡）；缺通用的 series markers 接口（现在只有成交标记与指标的形状标注），只有深色 | [#157] | https://www.tradingview.com/lightweight-charts/ |

## 8. Platform outside the chart（图表之外的平台：筛选器、自选、告警、布局、交易、策略测试、小组件）

第 1-7 节只覆盖图表。本节补 TradingView 图表之外的平台功能，2026-10-22 读帮助中心与 Charting Library 文档（WebFetch），小组件清单读自 TradingView 官方小组件的 React 封装；状态按当天的 main 读代码判定。

### 8.1 Screeners（筛选器）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Crypto coins / CEX screener | 加密币与中心化交易所筛选器 | 部分 | 目录「研究 › 筛选器」：币安现货与 U 本位永续（USDT 计价）的 24 小时行情，字段有最新价、涨跌、最高最低、成交额、资金费率；没有市值、技术指标与评级列，OKX 还没接 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 2 | Stock / ETF / Bond screener | 股票、ETF、债券筛选器（含基本面字段） | 等后端 | 要基本面与全市场快照（A 股见 #462） | #173 | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 3 | DEX screener | 链上交易所筛选器 | 等后端 | 要链上数据 | #173 | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 4 | Pine Screener | 用自定义脚本指标筛选 | 没有 | 有脚本运行时（0036），没有拿脚本筛选多品种；建议不做（先做单图上的脚本） | [#171] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 5 | Screens menu | 筛选方案：保存、复制、重命名、最近 5 个、预设方案 | 部分 | 工具条左边的方案菜单：保存、另存为、重命名、复制、删除、四个预设方案，方案跟账户走；没有「最近 5 个」 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 6 | Filter panel | 顶部筛选条：常用方案、加筛选条件、手动阈值、重置 | 有 | 筛选条：条件是一枚枚标签（字段 + 比较 + 阈值），点开改、× 删，「重置」清空；常用方案在方案菜单的「预设方案」里 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 7 | Column sets | 列组合、加列、移列、按列排序 | 有 | 工具条「列」：概览、表现、全部列三组预设和逐列显隐；列的顺序与宽度在设置里调，点表头排序；列与排序随方案存 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 8 | Chart view | 结果切成小图网格（可选图型、周期、网格） | 没有 | — | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 9 | Auto refresh | 自动刷新（10 秒 / 1 分钟 / 不刷新） | 有 | 工具条「刷新」：10 秒、1 分钟、不刷新 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 10 | Export screen results | 结果导出 CSV | 有 | 筛选条右边「导出 CSV」：筛出来的行、看得见的列，按表格的次序，数不缩写 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |
| 11 | Send to watchlist | 结果送进自选 | 有 | 筛选条右边「送进自选」把结果全部加进选的列表；选几行右键「加到自选」只加这几行 | [#705] | https://www.tradingview.com/support/solutions/43000718885-tradingview-screeners-walkthrough/ |

### 8.2 Watchlist & sidebar（自选与右侧栏）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Multiple watchlists | 多个自选列表、新建、复制、改名、清空 | 有 | 自选 › 列表菜单「新建列表」「管理列表」 | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 2 | Sortable metric columns | 可排序的指标列（现价、涨跌、涨跌幅、成交量） | 有 | 自选表点列头排序 | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 3 | Drag-and-drop sorting | 拖动排序 | 有 | 表格行能拖着换位置、进出分组（选了几行就一起拖）；点列头排序时组内按排序显示，拖动只改所在分组；键盘 Alt+↑ / Alt+↓、行菜单「上移一行」「下移一行」也能排（按列排序、搜索筛选、合并行时不能排，写明怎么办） | [#704] | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 4 | Sections | 分组（分隔行，可改名、移动、删除） | 部分 | 列表名菜单、右键「添加分组」插分组标题行；标题行写组名、个数、组内平均涨跌，点它折叠，双击改名，右键删除（可留下品种或连品种删）；品种拖进拖出或右键「移到分组」；分组跟着列表存。标题行本身还不能拖着换位置 | #468 | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 5 | Columns and display options | 选列、显示 logo / 代码 / 名称、表格与标准行切换 | 有 | 有列与 logo 开关；设置「行样式」切表格 / 标准行（标准行无列头，只留品种、价格、涨跌） | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 6 | Favorites | 收藏列表 | 有 | 列表选择器和管理列表窗里点星收藏，收藏的列表在切换时排在最前（kit/watchlists.ts favorite） | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 7 | Flagged symbols | 彩色旗标 | 有 | 自选右键「旗标」七色（颜色集待核对），一个品种一种旗；每种颜色自动建一张旗标列表，行上画旗（kit/watchlists.ts flag，e2e watchlist-flags.spec.ts） | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 8 | Import / export watchlist | 导入 .txt（带交易所前缀、逗号分隔）、导出 | 有 | 管理列表窗：每个列表「导出」成 .txt（`交易所:代码`，逗号分隔），「导入」把 .txt 建成新列表，认不出的项列出来（kit/watchlist-text.ts） | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 9 | Hotlists | 热门榜（成交量、涨跌幅、振幅、跳空） | 部分 | 自选工具条「热门榜」：市场下拉、交易所药丸、成交量排行、涨幅、跌幅、日内涨幅与跌幅、跳空上涨与下跌，A 股加换手榜、涨停榜，榜单作为只读列表显示在自选里；日内、跳空要开盘价，A 股快照与加密行情都没给，那几个榜写缺什么；没有振幅榜 | #464 | https://www.tradingview.com/support/solutions/43000762029-discover-market-movers-with-tradingview-hotlists/ |
| 10 | Symbol details panel | 品种详情（行情摘要、快讯、基本面、技术统计、公司简介） | 部分 | 「市场统计」面板有行情统计；没有基本面、新闻、公司简介 | [#700] | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 11 | Symbol notes | 品种私人笔记 | 有 | 自选右键「笔记…」与图表图例的笔记按钮，一个品种一段纯文字，存在个人偏好（kit/symbol-notes.ts，e2e watchlist-notes.spec.ts） | — | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 12 | Advanced view | 自选高级视图（概览、财报、分红、新闻，汇总行、按板块分组） | 等后端 | 要基本面、财报与新闻数据 | #173 | https://www.tradingview.com/support/solutions/43000745825-mastering-the-tradingview-watchlists/ |
| 13 | Watchlist alerts | 一个告警盯整张自选 | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000739708-watchlist-alerts-your-trading-edge/ |

### 8.3 Alerts（告警）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Price alert | 价格告警 | 有 | 告警窗：价格、上穿 / 下穿、重复、到期、备注 | — | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 2 | Technical alert | 指标、策略、画线上的告警 | 没有 | 只有价格告警；画线告警等绘图（#156） | [#743] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 3 | Operators | 13 种条件（穿越、大于小于、进出通道、上涨下跌、按百分比） | 部分 | 只有上穿、下穿 | [#701] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 4 | Custom alert interval | 告警用的周期可与图表不同 | 没有 | — | [#701] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 5 | Trigger frequency | 只一次、每次、收盘一次、每分钟一次 | 部分 | 只有「一次」和「每次」 | [#701] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 6 | Expiration | 指定到期时刻、不过期 | 部分 | 预设 1 小时 / 1 天 / 1 周 / 30 天 / 不过期，不能选具体时刻 | [#701] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 7 | Alert name and message placeholders | 告警名与带占位符的消息 | 部分 | 有备注；没有名字和占位符 | [#701] | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |
| 8 | Multi-condition alerts | 多条件组合告警 | 没有 | — | [#702] | https://www.tradingview.com/support/solutions/43000761492-multi-condition-alerts/ |
| 9 | Alert manager and log | 告警管理与触发日志 | 有 | 「告警」面板：生效、已触发、已停止、已过期 | — | https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/ |

### 8.4 Layouts（布局）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Layout setup | 一个布局放多张图 | 有 | 工作区分屏任意格数 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 2 | Sync symbol, interval, crosshair, time, date range | 图之间同步品种、周期、十字线、时间、范围 | 有 | 联动组：品种、周期、十字线、可见范围 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 3 | Sync drawings in layout / globally | 画线在布局内或全局同步 | 有 | 绘图栏「同步绘图」：不同步 / 布局内同步 / 全局同步（见第 3.10 节第 112–114 行）；2026-11-11 读代码改判 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 4 | Save, autosave, make a copy, open layout | 保存、自动保存、复制、打开布局 | 有 | 工作区自动保存，工作区管理里新建、复制、改名、导入导出 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 5 | Copy link | 分享只读链接 | 没有 | 建议不做：要服务器托管布局 | #171 | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 6 | Export chart data | 导出图表数据 CSV | 有 | 图表菜单「导出数据」 | — | https://www.tradingview.com/support/solutions/43000746975-tradingview-layouts-a-quick-guide/ |
| 7 | Drawing templates | 画线模板 | 没有 | 还没有画线 | [#694] | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |

### 8.5 Trading（交易面板）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Account manager | 账户管理：订单、持仓、余额页 | 部分 | 「账户」「持仓」「订单」面板：手工与回放账户的记录可看；连上的 OKX 模拟盘账户（只读）进台账、带「模拟」牌，持仓由成交加首次对账补齐推出，断开标「数据可能过期」；账户表有权益（折美元）与各币种余额，只存最新一份，不存净值曲线（#1660）；实盘未开（#1459） | [#902] | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 2 | Order ticket | 下单票：市价、限价、止损、止损限价 | 有 | 「下单」面板四种单型 | — | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 3 | Trailing stop | 移动止损单 | 没有 | — | [#843] | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 4 | Order brackets | 止盈止损括号单 | 部分 | 下单面板的「出场」：止盈、止损各一个开关，按价格填，写出到了赚 / 亏多少和盈亏比 R，随入场单进 Gateway（入场成交后挂出、二选一成交）；只有回放账户；按跳数、百分比填和多级止盈没有 | [#387] | https://www.tradingview.com/support/solutions/43000754951-order-brackets/ |
| 5 | Buy/Sell buttons beside the legend | 图例旁的买卖按钮 | 有 | 图表交易条 | — | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 6 | Orders and positions on chart | 图上订单线、持仓线、盈亏 | 有 | 图上订单线、持仓线、成交箭头 | — | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 7 | Bid/ask price lines | 买一卖一价线 | 有 | 图表买卖价线 | — | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 8 | DOM order placement | 在深度表里下单 | 没有 | 「市场深度」面板只看不下单 | [#899] | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 9 | Broker integrations | 券商接入 | 部分 | OKX 模拟盘；A 股与期货券商排在后面（产品稿「待定」第 5 条） | [#902] | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |
| 10 | Paper Trading | 本地纸面交易 | 不做 | 产品稿「待定」第 6 条建议不做本地撮合，模拟用交易所模拟盘；回放里有回放账户 | — | https://www.tradingview.com/charting-library-docs/latest/trading_terminal/ |

### 8.6 Strategy Tester（策略测试）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Strategy report: metrics and list of trades | 策略报告：指标页与交易列表 | 部分 | 回放交易面板有概览、绩效、交易分析、风险比率、交易列表；日志「交易」页每笔一行带「最大浮盈」「最大浮亏」两列（对 Run-up / Drawdown，金额一行、百分比小字一行，行情按需取）；没有从策略自动生成 | [#637] | https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/ |
| 2 | Deep backtesting | 长历史深度回测 | 没有 | — | [#637] | https://www.tradingview.com/blog/en/deep-backtesting-is-out-of-beta-41158/ |
| 3 | On-chart strategy order markers | 图上策略成交箭头 | 部分 | 成交有箭头（台账里全部账户，买蓝卖红，可关）；日志里点一笔「在图上看」让联动组的主图换品种并摆到这一笔；策略没有 | [#637] | https://www.tradingview.com/support/solutions/43000562362-what-are-strategies-backtesting-and-forward-testing/ |

### 8.7 Widgets（官方小组件）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Ticker tape / Ticker / Single ticker | 跑马灯、行情条 | 有 | 「面板 › 跑马灯」：取一个自选列表，写代码、最新价、24 小时涨跌；滚动（Ticker tape）或固定（Ticker，列表只放一个品种就是 Single ticker）；指针停上去停住，点品种联动 | [#707] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 2 | Stock heatmap / Crypto coins heatmap | 股票、加密市场热力图 | 部分 | 「外部小组件」面板嵌 TradingView 原件（股票、加密、ETF 热力图），只做参考、不联动（#727，决策记录 0040）；用我们自己数据的 A 股市场热图见 #466 | #466 | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 3 | Forex cross rates / Forex heatmap | 外汇交叉汇率表与热力图 | 部分 | 「外部小组件」面板嵌 TradingView 原件，只做参考（#727）；我们自己没有外汇数据源 | #173 | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 4 | Market overview / Market data / Crypto currency market | 市场概览、行情表、加密货币市场表 | 部分 | 「所有价格」与自选能看全市场；没有分 tab 的市场概览 | [#727] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 5 | Mini chart / Symbol overview | 迷你走势图 | 没有 | 自选没有迷你图列 | [#704] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 6 | Symbol info / Company profile / Fundamental data | 品种信息、公司简介、基本面 | 部分 | 「外部小组件」面板嵌 TradingView 原件，用自己的 TradingView 代码、不跟面板品种联动，只做参考（#727）；我们自己的要基本面数据 | #173 | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 7 | Economic calendar | 经济日历 | 部分 | 研究组「经济日历」工具：按日分组的事件表，可按日期范围、国家、重要度筛；数据源是纳斯达克免 Key 日历；无 TradingView 的日历小组件样式；另有「外部小组件」面板嵌 TradingView 原件，只做参考（#727） | [#634] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 8 | Technical analysis | 技术评级仪表 | 部分 | 「外部小组件」面板嵌 TradingView 原件，只做参考（#727）；自己算的见第 7 节「Technical indicators rating」 | [#910] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |
| 9 | Timeline | 新闻时间线 | 部分 | 「外部小组件」面板的「头条新闻」嵌 TradingView 原件（Top Stories，iframe 版脚本仍叫 timeline），只做参考（#727）；我们自己的要新闻数据源 | [#636] | https://github.com/2233admin/react-ts-tradingview-widgets（TradingView 官方小组件的 React 封装，读 src/components 的清单，2026-10-22） |

## 9. Help center: Chart & Drawings articles（帮助中心「Chart」「Drawings」两个分类里前面各节没对到的文章）

2026-11-11 按 TradingView 帮助中心自己的目录（Chart、Drawings 两个分类，共 312 篇）过了一遍，把前面各节没有对到的 135 篇逐篇读了原文、在代码里找证据。讲功能的记在下表，一篇一行，「原名」是文章标题；不是功能的（排障、说明、跟我们无关）列在表后，免得下次再对一遍。
这一节是初筛：由子代理逐篇判定，主会话在代码里抽查过 8 条、改判 1 条，没有逐项在浏览器里跑过。做到某一项时发现不对，直接改表。

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | How to use long and short position drawing tools | 多头/空头仓位工具 | 部分 | 绘图栏「多头仓位」「空头仓位」：账户规模、风险（金额或%）、手数、杠杆，数量取 min(风险额/止损距, 杠杆额/入场价)，有紧凑统计模式，设置窗可调。；缺：没找到「在仓位上加提醒（入场/止损/止盈一个条件）」；数量精度设置未核对；多空反转没有（parity 137）。（`packages/chart/src/drawings/scene/positions.ts`、`packages/chart/src/drawings/types.ts`） | [#156] | https://www.tradingview.com/support/solutions/43000475660 |
| 2 | How do you add text to a circle or ellipse? | 圆/椭圆内加文字 | 有 | 设置窗「文字」页对圆、椭圆开放（SHAPE_TEXT_KINDS 含 circle、ellipse）；另有 DrawingTextEdit 图上编辑。（`src/panels/chart/drawing-settings/kind-config.ts`、`src/panels/chart/drawing-settings/settings-tabs.ts`） | — | https://www.tradingview.com/support/solutions/43000672263 |
| 3 | Fib Speed Resistance Fan drawing tool is Inverted/Reversed | 斐波速度阻力扇「反向」选项 | 有 | 设置窗样式页有「反向」勾选，级别从第一点起算（speed-fan.ts reverse）。（`src/panels/chart/drawing-settings/SpeedFanStyleRows.tsx`、`packages/chart/src/drawings/kinds/speed-fan.ts`） | — | https://www.tradingview.com/support/solutions/43000558494 |
| 4 | How to show/hide all drawings on the chart? | 一键显示/隐藏全部绘图 | 有 | 热键「隐藏全部绘图和指标」Mod+Alt+H，ChartBody 处理 chart.hideAll。（`src/hotkeys/hotkey-table.ts`、`src/panels/chart/ChartBody.tsx`） | — | https://www.tradingview.com/support/solutions/43000484608 |
| 5 | I want to customize the visibility for several objects | 多个对象批量设置按周期可见性 | 部分 | 每个绘图设置窗有「可见性」页（按秒/分/时/日/周/月区间开关），右键「按周期显示…」直达。；缺：多选后一次设可见性没找到；对象树无分组、无批量设置。（`src/panels/chart/drawing-settings/VisibilityTab.tsx`、`packages/chart/src/drawings/types.ts`） | [#156] | https://www.tradingview.com/support/solutions/43000660419 |
| 6 | How to create nested groups of drawings? | 对象树嵌套绘图分组 | 没有 | 缺：对象树只逐个列绘图，没有多选建组、拖拽嵌套、整组选/删、同步模式（parity 135 没有，#896）。 | [#156] | https://www.tradingview.com/support/solutions/43000795451 |
| 7 | Chart types available on TradingView | 图表类型总览（22 种） | 部分 | 12 种基础类型、Renko/Range/Line break/Kagi/P&F（周期面板）、足迹、TPO 都有。；缺：价差图没有；SVP 仅为指标非图表类型；Renko/Kagi/P&F 缺 ATR/百分比定格。（`src/panels/chart/shared.ts`、`packages/chart/src/render/price-charts.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000703407 |
| 8 | Advanced intraday chart types | 进阶日内图表类型（Renko、Kagi、Line Break、P&F） | 部分 | 周期面板分别有这四种，从逐笔建；Renko 带影线，Kagi 有反转量，P&F 有格子+反转格数。；缺：Renko/Kagi/P&F 缺 ATR 与百分比（LTP）定格；缺 Source 选项；缺各自柱色。（`packages/chart/src/data/trade-bars.ts`、`packages/chart/src/render/price-charts.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000758617 |
| 9 | Why are the bars so thin? | 细线柱（Thin bars） | 没有 | 缺：没找到 thin bars / 细线柱 开关。 | [#161] | https://www.tradingview.com/support/solutions/43000671056 |
| 10 | What do Renko wicks mean? | Renko 影线（wick） | 部分 | Renko 砖带影线（形成期最高/最低），样式页有上涨/下跌影线颜色。；缺：没找到单独开关影线；影线按收盘/OHLC 取值的选项未见。（`packages/chart/src/data/trade-bars.ts`、`src/panels/chart/spec.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000481040 |
| 11 | What does the One Step Back Building option mean? | P&F「一步回退构建」（One Step Back Building） | 没有 | 缺：没找到该选项。 | [#161] | https://www.tradingview.com/support/solutions/43000564837 |
| 12 | How do I turn Bar Replay on? | 开启 Bar Replay | 有 | 图表工具条回放按钮与底部控制条，点图选起点，可播放/暂停/单步/跳回实时/单图或全部图表。（`src/panels/chart/ReplayBar.tsx`、`src/panels/chart/ReplayTool.tsx`） | — | https://www.tradingview.com/support/solutions/43000474024 |
| 13 | Learn to trade on historical data | 用回放在历史数据上交易（Replay Trading） | 部分 | 回放交易面板：初始资金、币种、佣金，市价/限价/止损/止损限价，成交进回放账户，面板有概览/绩效/交易分析/风险比率/交易列表。；缺：括号单仅价格，无跳数/百分比；结束后结果窗与切真实券商未核对（parity 881、967）。（`docs/user/replay-trading.md`、`src/panels/chart/ReplayBar.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000691889 |
| 14 | How to select replay interval for the Bar Replay | 回放更新间隔选择 | 有 | 控制条「回放周期」：自动选择或手选；秒级最小 1 秒，分钟/日线最小 1 分钟，周/月 1 天；多图取公共间隔。（`src/panels/chart/ReplayBar.tsx`、`src/panels/chart/replay.ts`） | — | https://www.tradingview.com/support/solutions/43000739158 |
| 15 | How do I disable Executions in Bar Replay? | 回放中关闭成交标记（Executions） | 有 | 设置「交易」页「成交标记」「成交标签」开关。（`src/panels/chart/spec.tsx`） | — | https://www.tradingview.com/support/solutions/43000744131 |
| 16 | How to select several objects | 多选绘图 | 有 | Shift/Ctrl 点选，Ctrl 拖框，多选整体拖动、批量删除、批量改样式。（`packages/chart/src/primitives/drawings.ts`、`src/panels/chart/ChartBody.tsx`） | — | https://www.tradingview.com/support/solutions/43000537219 |
| 17 | How to use Measure Tool quickly? | Shift 快速测量 | 有 | 没拿工具时按住 Shift 单击开始量，再点一下结束（临时测量）；绘图栏也有「测量」工具（`packages/chart/src/primitives/drawings.ts`） | — | https://www.tradingview.com/support/solutions/43000537228 |
| 18 | How to clone drawings | Ctrl 拖动克隆绘图 | 有 | 拖动超过阈值时克隆（drag.ts 注释），另有 Mod+C/V/D 与右键克隆。（`packages/chart/src/drawings/interact/drag.ts`、`src/hotkeys/hotkey-table.ts`） | — | https://www.tradingview.com/support/solutions/43000537251 |
| 19 | How to draw lines at a 45° angle | Shift 画 45 度线 | 有 | 放置与锚点拖动时 Shift 约束角度（snapPoint45 等）。（`packages/chart/src/drawings/interact/shift.ts`） | — | https://www.tradingview.com/support/solutions/43000537268 |
| 20 | How to drag drawings horizontally/vertically | Shift 水平/垂直拖动 + 方向键微调绘图 | 部分 | Shift 整体拖动锁水平/垂直已实现。；缺：方向键移动选中绘图（左右一根、上下一跳）没找到；方向键现在是滚图。（`packages/chart/src/drawings/interact/shift.ts`、`src/hotkeys/hotkey-table.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000538248 |
| 21 | How to quickly add a symbol to the watchlist | 快捷键把当前品种加入自选（Alt+W） | 没有 | 缺：Alt+W 已被「锚定 VWAP」占用，没有加自选快捷键。 | [#161] | https://www.tradingview.com/support/solutions/43000542366 |
| 22 | How to maximize a chart while in multilayout mode | 多图布局下最大化某图（Alt+点击/Alt+Enter） | 部分 | 面板有最大化/还原（maximizePane）。；缺：没找到 Alt+点击或 Alt+Enter 快捷键。（`src/workspace/WorkspaceCanvas.tsx`、`src/hotkeys/hotkey-table.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000542379 |
| 23 | How to invert the price scale? | 反转价格轴 | 有 | 热键 Alt+I 与比例菜单「反转」。（`src/hotkeys/hotkey-table.ts`） | — | https://www.tradingview.com/support/solutions/43000542381 |
| 24 | How to extend Fibonacci Retracement lines | 斐波回撤线向左/向右延长 | 有 | 斐波回撤设置有「Extend lines left/right」。（`src/panels/chart/drawing-settings/kind-config.ts`、`packages/chart/src/drawings/types.ts`） | — | https://www.tradingview.com/support/solutions/43000542398 |
| 25 | How do you change the symbol or ticker on a chart? | 直接键入切换品种 | 有 | 图上字母开头直接打开品种搜索（热键表注释）。（`src/hotkeys/hotkey-table.ts`） | — | https://www.tradingview.com/support/solutions/43000543012 |
| 26 | Compare: see how symbols perform side by side | 对比品种（Compare） | 有 | 覆盖层「叠加品种」：相同百分比坐标轴、新价格坐标轴、新面板；百分比时价格轴转百分比。（`src/panels/chart/compare.ts`） | — | https://www.tradingview.com/support/solutions/43000543053 |
| 27 | How to remove specific Fibonacci Retracement levels? | 移除斐波回撤单条层级（Ctrl+橡皮擦） | 部分 | 设置窗层级表可逐档关闭。；缺：没有橡皮擦光标，也没有 Ctrl+点击删单条线（parity 6 橡皮擦 没有，#836）。（`src/panels/chart/drawing-settings/LevelGridRows.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000543443 |
| 28 | Custom chart intervals — personalizing your analysis | 自定义图表周期 | 部分 | 周期面板「添加自定义…」，各类时间与非时间周期。；缺：Renko/Kagi/P&F 的 ATR 与百分比（LTP）定格没有。（`src/panels/chart/CustomIntervalDialog.tsx`、`src/panels/chart/timeframes.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000543883 |
| 29 | How to enable the Plus Button on the price scale | 价格轴「+」按钮 | 有 | 价格轴旁「+」，菜单加告警，回放交易时可下单；设置可关。（`src/panels/chart/TradePlus.tsx`） | — | https://www.tradingview.com/support/solutions/43000645256 |
| 30 | How to enable/disable the Alert Line on the chart | 图上告警线开关 | 部分 | 图上有告警线，颜色与「只显示激活」可设。；缺：没找到右键或设置里直接开关告警线显隐。（`src/panels/chart/alert-lines.ts`、`src/panels/chart/use-alert-lines.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000645260 |
| 31 | How to collapse separate panes? | 折叠副图窗格 | 有 | 副图右上角窗格按钮：上移/下移/折叠/最大化。；缺：Ctrl+双击折叠没找到。（`packages/chart/src/view/pane-buttons.ts`） | — | https://www.tradingview.com/support/solutions/43000665813 |
| 32 | How to move multiple drawing objects at the same time? | 同时移动多个绘图 / 位移设置 | 部分 | 多选后可整体拖动。；缺：属性窗没有「位移」页可输入数值整体平移。（`src/panels/chart/DrawingSettingsDialog.tsx`、`packages/chart/src/primitives/drawings.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000682552 |
| 33 | How to create an order, alert, and price line anywhere on the chart | Ctrl+Alt 按住后在任意位置显示「+」下单/告警/价格线 | 部分 | 价格轴旁「+」菜单可加告警与下单。；缺：没找到按住修饰键在任意位置出现「+」。（`src/panels/chart/TradePlus.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000699223 |
| 34 | Magnet Mode | 磁吸模式（Ctrl/Cmd 临时开关） | 有 | 绘图栏「磁吸」关/弱/强；画图与拖锚点时按 Ctrl/Cmd 反转（关时变强），Shift 临时关（`src/panels/chart/ChartBody.tsx`、`packages/chart/src/primitives/drawings.ts`） | — | https://www.tradingview.com/support/solutions/43000722509 |
| 35 | What are second-based intervals | 秒级周期 | 有 | 周期面板「秒」一节 1/5/10/15/30/45 秒，「添加自定义…」可加 1–59 秒；缺：文章里自定义到 299 秒；我们上限 1–59 秒（按对齐表第 778 行）（`src/panels/chart/CustomIntervalDialog.tsx`） | — | https://www.tradingview.com/support/solutions/43000762068 |
| 36 | Leveraging multi-chart layouts in your analysis | 多图布局的使用与同步规则 | 部分 | 「菜单 › 布局 ›」36 种预设最多 16 格；联动组 A-D 同步品种、周期、十字线、时间；绘图栏「同步绘图」不同步/布局内/全局；焦点在绘图区时 Tab/Shift+Tab 切图；面板头有最大化按钮；缺：指标不会自动套到别的图，没有「指标应用到整个布局」；没有把设置套到所有图；没找到 Alt+Enter 最大化快捷键（`src/workspace/PaneFrame.tsx`、`src/panels/chart/ChartBody.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000629990 |
| 37 | How to synchronize the Date Range on multichart | 多图日期范围同步 | 有 | 联动组「组内同步：时间」：平移缩放一张图，同组图可见时间范围跟着变，周期不同按时间对齐（`src/panels/chart/group-sync.ts`） | — | https://www.tradingview.com/support/solutions/43000670346 |
| 38 | My indicators are not synchronized to all charts of my layout | 把指标应用到整个布局（右键菜单） | 没有 | 缺：指标只在当前图；没有「Add this indicator to entire layout」与「Apply these indicators to entire layout」 | [#161] | https://www.tradingview.com/support/solutions/43000762823 |
| 39 | How to place all the scales on the right or left? | 所有价格轴放左边或右边 | 有 | 比例菜单与价格轴右键「移到左边/右边」；设置「价格轴位置」；有「合并所有价格轴」（`src/panels/chart/price-scale.ts`、`src/panels/chart/spec.tsx`） | — | https://www.tradingview.com/support/solutions/43000480236 |
| 40 | How to invert/reverse the chart price scale | 价格轴反转 | 有 | 价格轴右键/比例菜单「反转」，有快捷键 chart.invertScale，设置 invertScale（`src/panels/chart/price-scale.ts`、`src/panels/chart/ChartBody.tsx`） | — | https://www.tradingview.com/support/solutions/43000475599 |
| 41 | How do I enable / disable the currency / unit label on the price scale? | 价格轴上货币/单位标签开关 | 没有 | 缺：设置「刻度和线条」里的 货币和单位 显示模式；价格轴只有品种名/最新价等标签，没找到货币单位标签 | [#161] | https://www.tradingview.com/support/solutions/43000565621 |
| 42 | Layouts, charts, drawings, indicators, and their interaction | 布局、图表、绘图、指标之间的关系与同步 | 部分 | 工作区自动保存、复制、改名、导入导出；一个工作区最多 16 格；指标模板存取；同步绘图三档；设置按图各自存；缺：没有把指标/设置一键应用到整个布局的所有图；没有只读分享链接（`src/panels/chart/ChartBody.tsx`、`src/workspace/store.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000692404 |
| 43 | How to delete a layout? | 删除布局 | 有 | 删除工作区（store.removeWorkspace），并有撤销删除（`src/workspace/store.ts`、`src/shell/App.tsx`） | — | https://www.tradingview.com/support/solutions/43000740760 |
| 44 | How to view all saved layouts? | 查看所有已保存布局 | 有 | 菜单 › 工作区 › 工作区管理：列表、最近打开、加载（`src/workspace/store.ts`） | — | https://www.tradingview.com/support/solutions/43000762815 |
| 45 | How do I change the ticker symbol for all charts of layout simultaneously? | 一次改变多图布局所有图的品种 | 有 | 联动组 A–D：同组换品种一起换；缺：TradingView 的整布局开关与「双击自选改所有图」没有对应；我们按联动组分，不是整布局（`src/panels/chart/group-sync.ts`） | — | https://www.tradingview.com/support/solutions/43000473336 |
| 46 | How can I remove all drawings & indicators from the chart? | 一键清除所有绘图和指标 | 部分 | 绘图栏「清除」下有「删除全部绘图」「删除全部指标」两项；缺：没有合并的「Remove Drawings & Indicators」一项（`src/panels/chart/ChartBody.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000473337 |
| 47 | How do I change the date format? | 图表日期格式 | 有 | 设置 › 时间轴「日期格式」下拉 18 种加 12/24 小时制，管十字线时间标签与数据窗口的时间写法（`src/panels/chart/time-axis.ts`、`packages/chart/src/model/types.ts`） | — | https://www.tradingview.com/support/solutions/43000473989 |
| 48 | How to enable/disable Dark theme | 浅色/深色界面主题切换 | 部分 | 设置 › 外观有主题切换（Console、Graphite），切换只换根节点 data-theme，画布跟着重画；缺：没有浅色主题，两套都是暗色（`src/styles/appearance.ts`、`src/shell/AppearanceSettingsPage.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000478062 |
| 49 | How to share/protect my charts | 图表布局分享/保护（只读链接、可复制） | 没有 | 只有导出/导入工作区 JSON 文件；缺：没有只读分享链接，没有 view/copy 权限 | [#161] | https://www.tradingview.com/support/solutions/43000480047 |
| 50 | How to adjust the indicator settings | 指标设置（点图例上的设置按钮） | 部分 | 图例悬停出设置/隐藏/移除，设置按钮打开该指标的参数；缺：样式页（颜色、线宽、价格轴标签、状态行数值开关）没有（`src/panels/chart/ChartBody.tsx`、`src/panels/chart/studies.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000480333 |
| 51 | How to maximize a chart in multichart layout | 多图布局里最大化某一张图 | 部分 | 格子头部「最大化/还原」按钮，最大化后别的格子藏起来；缺：没有 Alt+Enter 快捷键，没有 Alt+点击最大化（`src/workspace/PaneFrame.tsx`、`src/workspace/store.ts`） | [#161] | https://www.tradingview.com/support/solutions/43000481234 |
| 52 | How to go to the specific date on the chart | 跳转到指定日期 | 有 | 工具条「转到日期」、图下方「转到」、Alt+G；日期加时刻，往前补历史；另有「自定义区间」页（`src/panels/chart/GoToDateDialog.tsx`、`src/panels/chart/go-to.ts`） | — | https://www.tradingview.com/support/solutions/43000482911 |
| 53 | How can I see several charts in one tab? | 同一标签页看多张图（选择布局） | 有 | 「菜单 › 布局 ›」1–9 图 36 种预设，一个工作区最多 16 格，也能自由拆分；缺：10 图以上的预设没做（对齐表 27 行）（`src/workspace/split-tree.ts`） | — | https://www.tradingview.com/support/solutions/43000482917 |
| 54 | How can I enable/disable the drawings toolbar? | 显示/隐藏绘图工具栏 | 有 | 图表设置 › 绘图「显示绘图栏」「收起绘图栏」，ChartBody 按它决定是否渲染左侧绘图栏（`src/panels/chart/spec.tsx`、`src/panels/chart/ChartBody.tsx`） | — | https://www.tradingview.com/support/solutions/43000512928 |
| 55 | How to change the unit of measurement on a chart? | 价格轴上换计量单位（商品单位换算） | 没有 | 缺：没有单位换算，价格轴没有单位按钮 | [#161] | https://www.tradingview.com/support/solutions/43000658974 |
| 56 | I want to hide the values of individual indicators | 隐藏单个指标的价格轴标签与状态行数值 | 没有 | 指标只能整个隐藏；缺：指标没有「价格轴标签」「状态行数值」两个开关 | [#161] | https://www.tradingview.com/support/solutions/43000659666 |
| 57 | How can I enable backadjustment for continuous futures? | 连续期货换月回补（back-adjustment，B-ADJ） | 等后端 | 缺：要连续合约换月数据；现有 ADJ 是股票复权，不是期货换月 | [#161] | https://www.tradingview.com/support/solutions/43000685266 |
| 58 | How to quickly adjust visibility of a drawing or indicator | 右键/图例里快速设置绘图、指标按周期可见性 | 部分 | 绘图设置窗有「可见性」页（按周期矩阵：秒/分/时/日…），绘图设置窗可经菜单落到该页；缺：右键菜单与浮动条没有快速档子菜单；指标没有按周期可见性（`src/panels/chart/drawing-settings/VisibilityTab.tsx`、`src/panels/chart/drawing-context-menu.tsx`） | [#161] | https://www.tradingview.com/support/solutions/43000686263 |
| 59 | Switching continuous futures contracts | 连续期货合约切换图标与换月日期卡片 | 等后端 | 缺：要连续期货合约与换月日期数据 | [#161] | https://www.tradingview.com/support/solutions/43000689313 |
| 60 | Expiration date of futures contracts on the chart | 期货合约到期日图标 | 等后端 | 缺：要合约到期日数据 | [#161] | https://www.tradingview.com/support/solutions/43000689603 |
| 61 | I want to change the number of decimals on the scale | 调整价格轴小数位数 | 有 | 设置 › 来源「价格精度」（自动、1…0.000001）（`src/panels/chart/spec.tsx`） | — | https://www.tradingview.com/support/solutions/43000690943 |
| 62 | How do I convert chart data to another currency? | 价格轴上把图表数据换成另一币种 | 等后端 | 缺：要汇率数据与换算；没有币种按钮 | [#161] | https://www.tradingview.com/support/solutions/43000692112 |
| 63 | How to enable Day of week on labels | 时间轴标签显示星期 | 有 | 设置 › 时间轴「时间标签带星期」（默认开），十字线与数据窗口的日期前写星期；缺：时间轴刻度本身不带星期（`src/panels/chart/time-axis.ts`、`src/panels/chart/spec.tsx`） | — | https://www.tradingview.com/support/solutions/43000692911 |
| 64 | How to enable/disable news notifications on the chart? | 图上新闻通知开关 | 等后端 | 缺：要新闻数据 | [#161] | https://www.tradingview.com/support/solutions/43000714735 |
| 65 | How can I keep chart position in time after applying a new interval? | 换周期后保持图左边缘的历史位置 | 有 | 换周期时记下左边缘，新数据到了放回，必要时往前补历史；没有开关，常开；缺：没有开关选项（`src/panels/chart/go-to.ts`、`src/panels/chart/LiveChart.tsx`） | — | https://www.tradingview.com/support/solutions/43000740649 |
| 66 | How can I highlight electronic session on futures? | 期货日内图高亮电子盘交易时段背景 | 没有 | 只有「时段分隔线」（日界竖线）；缺：没有 ETH/RTH 区分与背景高亮 | [#161] | https://www.tradingview.com/support/solutions/43000747246 |
| 67 | Simple steps to Split view mode | Split view：把筛选器/日历等小部件固定在图旁 | 有 | 工作区格子分栏，任何面板都能和图表并排，可调大小；缺：没有 TV 的「右栏小部件移入分屏」这一入口形式（`src/workspace/split-tree.ts`） | — | https://www.tradingview.com/support/solutions/43000753069 |
| 68 | How to enable/disable floating data tooltip? | 按住左键出现浮动数据提示框 | 有 | 光标菜单「长按显示数值浮窗」，默认开，显示时间、OHLC、量、比较品种与指标值（`src/panels/chart/ChartHover.tsx`、`src/panels/chart/spec.tsx`） | — | https://www.tradingview.com/support/solutions/43000759580 |
| 69 | How to set removal of locked drawings? | 删除锁定绘图的选项（Always remove locked drawings） | 没有 | 锁定的绘图不能删（Delete 键、右键、对象树、编辑条一致）；缺：没有「删锁定绘图」的对话框与默认选项 | [#161] | https://www.tradingview.com/support/solutions/43000760814 |
| 70 | How to change the time frame quickly | 快速切换时间周期 | 有 | 周期面板星标收藏出现在工具条，Alt+1–0 切第 N 个，键盘直接输入数字加回车（`src/panels/chart/TimeframePanel.tsx`、`src/panels/chart/use-interval-input.ts`） | — | https://www.tradingview.com/support/solutions/43000762824 |
| 71 | How to enable Autoscale | 价格轴自动缩放（Auto 按钮） | 有 | 设置 › 价格轴「自动缩放」、比例菜单同名项、双击价格轴回自动（`src/panels/chart/spec.tsx`、`src/panels/chart/price-scale.ts`） | — | https://www.tradingview.com/support/solutions/43000762826 |
| 72 | How to merge all scales into one | 把所有价格轴合并成一个 | 有 | 价格轴右键「合并所有价格轴」（`src/panels/chart/price-scale.ts`、`src/panels/chart/price-scale.test.ts`） | — | https://www.tradingview.com/support/solutions/43000762827 |
| 73 | How to move an indicator to the main pane | 把指标移到主图 | 没有 | 副图指标各占一格，有折叠/最大化；缺：不能移到主图或其他窗格 | [#161] | https://www.tradingview.com/support/solutions/43000762829 |
| 74 | My drawing tool keeps placing new drawings every time I click on the chart | 连续绘图模式（Keep drawing） | 有 | 绘图栏「保持绘图模式」开关，开着时画完不退出工具（`src/panels/chart/ChartBody.tsx`、`src/panels/chart/use-drawings.ts`） | — | https://www.tradingview.com/support/solutions/43000762939 |
| 75 | How to view chart data as a table | 把图表数据看成表格（Table view） | 没有 | 只有导出 CSV；缺：没有表格视图 | [#161] | https://www.tradingview.com/support/solutions/43000765410 |
| 76 | How can I enable/disable colored circles/dots of economic events on a chart? | 图上经济事件彩色圆点 | 没有 | 有经济日历面板，图上没有事件标记；缺：图表上没有经济事件标记 | [#161] | https://www.tradingview.com/support/solutions/43000494798 |
| 77 | How can I enable/disable colored circles of earnings, splits or dividends on a chart? | 图上财报/拆股/分红彩色圆点 | 等后端 | 缺：要分红、拆股、财报数据；没有标记 | [#161] | https://www.tradingview.com/support/solutions/43000494799 |
| 78 | How to export chart data | 导出图表数据为 CSV | 有 | 图上右键「导出图表数据」：已载入全部柱加可见指标线，时间 ISO 8601 带时区；缺：没有导出窗，不能选 UNIX 时间戳（`src/panels/chart/chart-data-csv.ts`、`src/panels/chart/context-menu.ts`） | — | https://www.tradingview.com/support/solutions/43000537255 |
| 79 | How to show Hide, Settings and Remove options of an indicator or ticker symbol | 图例悬停出现隐藏/设置/移除按钮 | 有 | 图例行悬停出设置、眼睛、移除（`src/panels/chart/ChartBody.tsx`） | — | https://www.tradingview.com/support/solutions/43000539711 |
| 80 | How can I hide Open market status? | 隐藏图例里的开市状态 | 有 | 设置 › 状态栏「开市状态」开关（`src/panels/chart/status-line.ts`） | — | https://www.tradingview.com/support/solutions/43000587214 |

不是功能的文章（不计行数）：

- [I can't find drawing tools (fib retracement, trend line or other)](https://www.tradingview.com/support/solutions/43000473103)：排障或说明，找不到画图工具（左侧面板被隐藏）
- [Drawings are passing through different points on another interval](https://www.tradingview.com/support/solutions/43000477901)：排障或说明，切换周期后画线端点位置变化（K线时间戳对齐）
- [Lines become non-parallel when switching interval](https://www.tradingview.com/support/solutions/43000484214)：排障或说明，切换周期后平行线不再平行
- [The thickness of the lines on the chart has changed](https://www.tradingview.com/support/solutions/43000561641)：排障或说明，高分屏上画线线宽看起来变了
- [Drawings disappear from indicator sub-panes](https://www.tradingview.com/support/solutions/43000690952)：排障或说明，指标副图上的画线在隐藏指标后消失
- [How to read chart patterns](https://www.tradingview.com/support/solutions/43000759289)：跟我们无关，图表形态教学（反转/持续/中性形态，提到 Patterns 形态识别指标）
- [The technical analysis essentials with TradingView](https://www.tradingview.com/support/solutions/43000759577)：跟我们无关，技术分析入门教学
- [Why do Spread Charts have different Daily and Intraday calculations?](https://www.tradingview.com/support/solutions/43000690935)：排障或说明，价差图日线与日内 OHLC 算法不同
- [How are charts for bond markets formed on TV](https://www.tradingview.com/support/solutions/43000778276)：跟我们无关，债券图混合中间价模型
- [Bar Replay doesn't work, there is no Replay toolbar](https://www.tradingview.com/support/solutions/43000475470)：排障或说明，Bar Replay 无工具栏（不支持的品种/图表类型）
- [How much data is available for Bar Replay?](https://www.tradingview.com/support/solutions/43000692816)：跟我们无关，Bar Replay 可用数据量（按订阅套餐）
- [How to print a chart or any other page?](https://www.tradingview.com/support/solutions/43000689531)：跟我们无关，打印图表
- [Cursor lags/jumps while drawing](https://www.tradingview.com/support/solutions/43000472716)：排障或说明，绘图时光标卡顿/跳动（原因是磁吸吸附 OHLC，关磁吸或按 Ctrl）
- [My chart/cursor is slow](https://www.tradingview.com/support/solutions/43000501863)：排障或说明，图表/光标卡顿（浏览器标签、扩展、重启）
- [I can't see the crosshair line](https://www.tradingview.com/support/solutions/43000472769)：排障或说明，看不到十字线（光标类型 Arrow/Eraser 不画十字线）
- [My drawings do not get synchronized across charts or layouts](https://www.tradingview.com/support/solutions/43000629998)：排障或说明，绘图不跨图/布局同步（要开同步绘图和自动保存）
- [Price scale settings are gone from the bottom toolbar](https://www.tradingview.com/support/solutions/43000480183)：排障或说明，价格轴设置入口位置（右键价格轴）
- [The link to the price scale setting is gone from the Indicators/Symbol settings window](https://www.tradingview.com/support/solutions/43000480202)：排障或说明，指标/品种设置里「价格轴」链接没了（改右键 Pin to scale）
- [I can't hide the price scale](https://www.tradingview.com/support/solutions/43000480245)：排障或说明，无法隐藏价格轴（刻度无内容挂载才隐藏，可设无刻度）
- [The price scale is not displayed](https://www.tradingview.com/support/solutions/43000480249)：排障或说明，价格轴不显示（没有内容挂在它上面）
- [How to remove the blank space next to the price scale](https://www.tradingview.com/support/solutions/43000762933)：排障或说明，价格轴旁空白（副图价格轴在另一侧，需 Pin to scale）
- [Candles have disappeared from the chart](https://www.tradingview.com/support/solutions/43000472764)：排障或说明，K 线消失（品种被隐藏、颜色同底色、自动缩放）
- [The color of bars or candlesticks is incorrect](https://www.tradingview.com/support/solutions/43000473886)：排障或说明，K 线颜色不对（被指标着色、按前收盘着色）
- [The chart looks way too compressed](https://www.tradingview.com/support/solutions/43000473898)：排障或说明，图表太扁（指标远离价格；开「只按主图缩放」）
- [Indicator titles, parameters & values disappeared from the legend (top left corner of the chart)](https://www.tradingview.com/support/solutions/43000473925)：排障或说明，图例里指标名/参数/数值不见（图例显隐）
- [The Renko chart is not displayed or is displayed incorrectly](https://www.tradingview.com/support/solutions/43000474305)：排障或说明，Renko 不显示（砖太大，调砖大小或用 ATR）
- [The countdown is not displayed on the chart](https://www.tradingview.com/support/solutions/43000476233)：排障或说明，倒计时不显示（需在价格轴开，非时间图型无倒计时）
- [When comparing symbols, I only see detached lines on the chart](https://www.tradingview.com/support/solutions/43000477709)：排障或说明，比较品种只看到断开的线（开「以 100 为基准」）
- [The candles, bars or drawings look blurry](https://www.tradingview.com/support/solutions/43000478249)：排障或说明，K 线/绘图模糊（浏览器缩放不是 100%）
- [The Renko chart shows incorrect values and/or is constantly being recalculated](https://www.tradingview.com/support/solutions/43000480330)：排障或说明，Renko 数值异常/反复重算（历史用高周期补、预测砖）
- [Bar chart values are inaccurate](https://www.tradingview.com/support/solutions/43000498617)：排障或说明，粗柱图上读数与 OHLC 不一致（柱宽造成视觉偏差）
- [Earnings, splits or dividends labels are not displayed](https://www.tradingview.com/support/solutions/43000557641)：排障或说明，财报/拆股/分红标签不显示（设置里 Events 开关、图太压缩）
- [I changed the ‘timeframe’ setting and now my indicator displays ‘Ø’](https://www.tradingview.com/support/solutions/43000586466)：排障或说明，指标周期高于图表周期时显示 Ø（Wait for timeframe closes）
- [Color glitches (artifacts) suddenly appear on the chart](https://www.tradingview.com/support/solutions/43000615657)：排障或说明，图表出现彩色方块伪影（浏览器硬件加速问题）
- [I see "The script cannot rely on more than 10 indicators connected in a sequence" error](https://www.tradingview.com/support/solutions/43000602128)：跟我们无关，Pine 脚本「串联超过 10 个指标」报错
- [My chart looks compressed](https://www.tradingview.com/support/solutions/43000762934)：排障或说明，图表太扁（开「Scale price chart only」）
- [Indicator moves separately or is not attached to the price](https://www.tradingview.com/support/solutions/43000775579)：排障或说明，指标与价格不同步（被设为无刻度或固定到别的刻度，Pin to Scale）
- [I’ve lost my chart drawings](https://www.tradingview.com/support/solutions/43000472965)：排障或说明，画线丢失（多标签页/设备同时编辑同一布局互相覆盖）
- [I want to synchronize my drawing objects instantly](https://www.tradingview.com/support/solutions/43000659788)：排障或说明，绘图即时同步（开自动保存）
- [My drawings do not sync in different devices](https://www.tradingview.com/support/solutions/43000690945)：跟我们无关，绘图在不同设备不同步（账号云端布局）
- [I accidentally deleted my layout. Can I restore it?](https://www.tradingview.com/support/solutions/43000762816)：排障或说明，误删布局能否恢复（官方：不能）
- [I cannot create a new layout](https://www.tradingview.com/support/solutions/43000762819)：排障或说明，不能新建布局（套餐上限）
- [The changes I make are not saved in my layout](https://www.tradingview.com/support/solutions/43000762820)：排障或说明，布局改动没保存（点 Save 或开自动保存）
- [I accidentally deleted an indicator and want to restore it](https://www.tradingview.com/support/solutions/43000762940)：排障或说明，误删指标后恢复（Undo 或指标模板）
- [How is the switching date of contracts determined in continuous futures](https://www.tradingview.com/support/solutions/43000691027)：排障或说明，连续期货按成交量决定换月日的规则说明
- [I can't select an intraday timeframe](https://www.tradingview.com/support/solutions/43000762825)：排障或说明，部分品种只有日线数据，选不了日内周期
- [I cannot see prices on the price scale](https://www.tradingview.com/support/solutions/43000762828)：排障或说明，价格轴看不到价格的排查（缓存、文字色与背景同色）
- [I see the 'It's time to clean up!' message](https://www.tradingview.com/support/solutions/43000484303)：排障或说明，「It's time to clean up!」绘图过多提示
- [I got a 'Your chart layout was changed' message](https://www.tradingview.com/support/solutions/43000484320)：排障或说明，「Your chart layout was changed」布局在别处已保存提示
- [I received a 'Your chart is too large and cannot be saved' message](https://www.tradingview.com/support/solutions/43000484324)：排障或说明，「Your chart is too large and cannot be saved」图表过大无法保存提示
- [Why was the connection closed?](https://www.tradingview.com/support/solutions/43000693877)：跟我们无关，账户同时连接数上限与连接被关闭
- [Parallel chart connections](https://www.tradingview.com/support/solutions/43000694474)：跟我们无关，并行图表连接数上限
- [How to enable the display of ideas on the chart?](https://www.tradingview.com/support/solutions/43000694285)：跟我们无关，在图上显示社区观点（Ideas）
- [I can't see OHLC, indicator values and the crosshair cursor](https://www.tradingview.com/support/solutions/43000502564)：跟我们无关，移动端按住K线看 OHLC 与指标值
- [Why my color theme isn't getting saved?](https://www.tradingview.com/support/solutions/43000635798)：排障或说明，颜色主题没保存（本地存储与 Cookie 问题）

## 未核实（有印象或有二手说法，没找到一手来源；审计时要实际打开 TradingView 核对）

| # | 原名 | 中文 | 状态 | 我们这边 | issue | 出处 |
|---|---|---|---|---|---|---|
| 1 | Indicators dialog: Personal / My scripts tab | 我的脚本页（帮助中心的入门文章只提到 Technicals、Fundamentals、Community） | 没有 | 有入口：指标库「我的脚本」页是空态（脚本编辑器没做） | [#170] | 未找到 |
| 2 | Technicals → Profiles sub-tab | 成交量分布子分类（Volume profile 指标所在的分组名没核实） | 有 | 指标库分类「足迹与分布」里有两种成交量分布 | — | 未找到 |
| 3 | All Candlestick Patterns (single indicator) | 全部K线形态合一指标（帮助中心没有单独文章） | 没有 | — | [#170] | 未找到 |
| 4 | Indicator settings → Visibility tab | 指标按周期显示（画图的 Visibility 页已核实，指标的没找到原文） | 没有 | — | [#170] | 未找到 |
| 5 | Indicator settings → Precision / Scale override | 指标精度、指定价格轴（库里 Pin to scale 已核实） | 没有 | 指标设置只有参数，没有精度与价格轴选项 | [#170] | 未找到 |
| 6 | Pivot Points Standard algorithms | 枢轴算法列表（Traditional、Fibonacci、Woodie、Classic、DM、Camarilla） | 有 | 指标库「标准枢轴点」的「算法」六种都有 | — | https://www.tradingview.com/support/solutions/43000521824-pivot-points-standard/ |
| 7 | Trend line stats options | 趋势线统计项（Price range、Percent change、Bars range、Date/time range、Distance、Angle，还有 Always show stats 等） | 没有 | 有入口：「趋势线」画不了 | [#170] | 未找到（帮助页抓取被拒） |
| 8 | Status line additional toggles | 状态行其他开关（Bar change values、Volume、Indicator titles / arguments / values、Background 等） | 部分 | 设置 › 状态栏逐项开关：开高低收、柱的涨跌、最后一天变化值、成交量、开市状态、买 / 卖按钮、指标名 / 参数 / 值、指标背景（「紧凑图例」并进了「开高低收」） | [#170] | 只有第三方博客 |
| 9 | Fullscreen mode | 全屏（快捷键 Shift+F 是二手说法） | 部分 | 工作区格子能最大化；没有浏览器全屏、没有 Shift+F | [#170] | 未找到 |
| 10 | Alt+R reset chart; Ctrl+Z / Ctrl+Y | 重置图表、撤销重做快捷键 | 部分 | Alt+R 重置视图有；Ctrl+Z / Ctrl+Y 没有 | [#170] | 未找到 |
| 11 | Economic events on chart | 图上经济事件标记（只找到社区脚本） | 等后端 | 要经济日历 | [#170] | 未找到 |
| 12 | Drawing copy/paste (Ctrl+C / Ctrl+V) | 画图复制粘贴（库的右键菜单例子里有 "Paste" 项） | 没有 | — | [#170] | 部分（库） |
| 13 | Drawing context-menu sub-items of Visual Order | 图层子菜单项（Bring to front / Send to back / Bring forward / Send backward） | 没有 | — | [#170] | 未找到 |
| 14 | Projection (drawing) | 投影工具（库 v27 列表有，latest 改为 Sector，可能是改名） | 没有 | — | [#170] | https://www.tradingview.com/charting-library-docs/v27/ui_elements/drawings/Drawings-List/ |
| 15 | Bottom date range preset list | 底部区间按钮完整列表（1D、5D、1M、3M、6M、YTD、1Y、5Y、All 是记忆，官方只写 "e.g., 1D, All"） | 没有 | — | [#170] | 未找到 |
| 16 | ETH/RTH toggle button at bottom | 底部延长时段切换按钮 | 等后端 | 没有；差交易时段（同「Symbol → Session」；见 #193） | [#170] | 未找到 |
| 17 | Drag price scale to zoom / double-click to reset | 拖动价格轴缩放、双击重置 | 有 | 拖价格轴拉伸、双击回自动，滚轮在价格轴上也缩放（view/interaction.ts） | — | 未找到 |
| 18 | Library-only indicators on tradingview.com | 2.7 那些指标在网页版是否存在（例如 Volume Oscillator、Accelerator Oscillator、52 Week High/Low） | 没有 | 2.7 那些我们都没有 | [#170] | 只有库文档 |
| 19 | Max indicators per chart by plan | 各套餐单图指标数上限 | 有 | 我们不限指标个数（IndicatorDialog 没有槽位限制） | — | 未找到 |
| 20 | Magic cursor behaviour | 魔术光标的具体作用（帮助中心只列了名字） | 没有 | — | [#170] | 未找到 |

[#153]: https://github.com/XartLab/KATANAview/issues/153
[#157]: https://github.com/XartLab/KATANAview/issues/157
[#387]: https://github.com/XartLab/KATANAview/issues/387
[#156]: https://github.com/XartLab/KATANAview/issues/156
[#161]: https://github.com/XartLab/KATANAview/issues/161
[#162]: https://github.com/XartLab/KATANAview/issues/162
[#163]: https://github.com/XartLab/KATANAview/issues/163
[#170]: https://github.com/XartLab/KATANAview/issues/170
[#171]: https://github.com/XartLab/KATANAview/issues/171
[#173]: https://github.com/XartLab/KATANAview/issues/173
[#193]: https://github.com/XartLab/KATANAview/issues/193
[#593]: https://github.com/XartLab/KATANAview/issues/593
[#634]: https://github.com/XartLab/KATANAview/issues/634
[#636]: https://github.com/XartLab/KATANAview/issues/636
[#637]: https://github.com/XartLab/KATANAview/issues/637
[#673]: https://github.com/XartLab/KATANAview/issues/673
[#674]: https://github.com/XartLab/KATANAview/issues/674
[#675]: https://github.com/XartLab/KATANAview/issues/675
[#676]: https://github.com/XartLab/KATANAview/issues/676
[#677]: https://github.com/XartLab/KATANAview/issues/677
[#678]: https://github.com/XartLab/KATANAview/issues/678
[#679]: https://github.com/XartLab/KATANAview/issues/679
[#680]: https://github.com/XartLab/KATANAview/issues/680
[#681]: https://github.com/XartLab/KATANAview/issues/681
[#682]: https://github.com/XartLab/KATANAview/issues/682
[#683]: https://github.com/XartLab/KATANAview/issues/683
[#684]: https://github.com/XartLab/KATANAview/issues/684
[#685]: https://github.com/XartLab/KATANAview/issues/685
[#686]: https://github.com/XartLab/KATANAview/issues/686
[#687]: https://github.com/XartLab/KATANAview/issues/687
[#688]: https://github.com/XartLab/KATANAview/issues/688
[#689]: https://github.com/XartLab/KATANAview/issues/689
[#690]: https://github.com/XartLab/KATANAview/issues/690
[#691]: https://github.com/XartLab/KATANAview/issues/691
[#692]: https://github.com/XartLab/KATANAview/issues/692
[#693]: https://github.com/XartLab/KATANAview/issues/693
[#694]: https://github.com/XartLab/KATANAview/issues/694
[#695]: https://github.com/XartLab/KATANAview/issues/695
[#696]: https://github.com/XartLab/KATANAview/issues/696
[#697]: https://github.com/XartLab/KATANAview/issues/697
[#698]: https://github.com/XartLab/KATANAview/issues/698
[#699]: https://github.com/XartLab/KATANAview/issues/699
[#700]: https://github.com/XartLab/KATANAview/issues/700
[#701]: https://github.com/XartLab/KATANAview/issues/701
[#702]: https://github.com/XartLab/KATANAview/issues/702
[#703]: https://github.com/XartLab/KATANAview/issues/703
[#704]: https://github.com/XartLab/KATANAview/issues/704
[#705]: https://github.com/XartLab/KATANAview/issues/705
[#706]: https://github.com/XartLab/KATANAview/issues/706
[#707]: https://github.com/XartLab/KATANAview/issues/707
[#727]: https://github.com/XartLab/KATANAview/issues/727
[#733]: https://github.com/XartLab/KATANAview/issues/733
[#743]: https://github.com/XartLab/KATANAview/issues/743
[#779]: https://github.com/XartLab/KATANAview/issues/779
[#780]: https://github.com/XartLab/KATANAview/issues/780
[#828]: https://github.com/XartLab/KATANAview/issues/828
[#830]: https://github.com/XartLab/KATANAview/issues/830
[#832]: https://github.com/XartLab/KATANAview/issues/832
[#833]: https://github.com/XartLab/KATANAview/issues/833
[#834]: https://github.com/XartLab/KATANAview/issues/834
[#836]: https://github.com/XartLab/KATANAview/issues/836
[#839]: https://github.com/XartLab/KATANAview/issues/839
[#840]: https://github.com/XartLab/KATANAview/issues/840
[#841]: https://github.com/XartLab/KATANAview/issues/841
[#842]: https://github.com/XartLab/KATANAview/issues/842
[#843]: https://github.com/XartLab/KATANAview/issues/843
[#844]: https://github.com/XartLab/KATANAview/issues/844
[#849]: https://github.com/XartLab/KATANAview/issues/849
[#853]: https://github.com/XartLab/KATANAview/issues/853
[#854]: https://github.com/XartLab/KATANAview/issues/854
[#855]: https://github.com/XartLab/KATANAview/issues/855
[#856]: https://github.com/XartLab/KATANAview/issues/856
[#858]: https://github.com/XartLab/KATANAview/issues/858
[#866]: https://github.com/XartLab/KATANAview/issues/866
[#867]: https://github.com/XartLab/KATANAview/issues/867
[#868]: https://github.com/XartLab/KATANAview/issues/868
[#870]: https://github.com/XartLab/KATANAview/issues/870
[#871]: https://github.com/XartLab/KATANAview/issues/871
[#872]: https://github.com/XartLab/KATANAview/issues/872
[#873]: https://github.com/XartLab/KATANAview/issues/873
[#875]: https://github.com/XartLab/KATANAview/issues/875
[#878]: https://github.com/XartLab/KATANAview/issues/878
[#884]: https://github.com/XartLab/KATANAview/issues/884
[#886]: https://github.com/XartLab/KATANAview/issues/886
[#892]: https://github.com/XartLab/KATANAview/issues/892
[#893]: https://github.com/XartLab/KATANAview/issues/893
[#896]: https://github.com/XartLab/KATANAview/issues/896
[#897]: https://github.com/XartLab/KATANAview/issues/897
[#899]: https://github.com/XartLab/KATANAview/issues/899
[#902]: https://github.com/XartLab/KATANAview/issues/902
[#903]: https://github.com/XartLab/KATANAview/issues/903
[#904]: https://github.com/XartLab/KATANAview/issues/904
[#906]: https://github.com/XartLab/KATANAview/issues/906
[#907]: https://github.com/XartLab/KATANAview/issues/907
[#909]: https://github.com/XartLab/KATANAview/issues/909
[#910]: https://github.com/XartLab/KATANAview/issues/910
[#911]: https://github.com/XartLab/KATANAview/issues/911
[#912]: https://github.com/XartLab/KATANAview/issues/912
[#913]: https://github.com/XartLab/KATANAview/issues/913
[#914]: https://github.com/XartLab/KATANAview/issues/914
[#921]: https://github.com/XartLab/KATANAview/issues/921
[#922]: https://github.com/XartLab/KATANAview/issues/922
[#930]: https://github.com/XartLab/KATANAview/issues/930
[#932]: https://github.com/XartLab/KATANAview/issues/932
[#936]: https://github.com/XartLab/KATANAview/issues/936
[#939]: https://github.com/XartLab/KATANAview/issues/939
