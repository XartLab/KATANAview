# TradingView 内置策略：出处、规则、默认值与偏差

20 个里做了 19 个，没做 1 个（技术评级）。前 13 个按官方帮助页；后 6 个（布林带、内包线、慢速随机、肯特纳、枢轴反转、波动扩张收盘）官方帮助页没写全，规则取自公开资料（见各行「公开资料」），不是官方页。

读取日期 2026-12-27，全部来自 TradingView 帮助中心「Built-in strategies」文件夹（https://www.tradingview.com/support/folders/43000587406-built-in-strategies/）里每篇的「Definition / Summary」与帮助页附的参数说明。
实现是自己按公开规则写的 Pine v6（`src/analysis/pine/tv-strategies.ts`），跑在仓库自带的 Pine 引擎（packages/pine-wasm，含 strategy.* 撮合）上，不是任何 TradingView 源码的拷贝；帮助页给了代码的，只取规则、参数名与默认值。
仓位与资金：帮助页没写的，沿用 Pine strategy() 的默认（初始资金 1,000,000、每次 1 个单位），由引擎声明默认值给出；BarUpDn 帮助页明写权益的 10%。

状态：做 = 已进「选择策略」；没做 = 官方页给的规则不够，不猜。
默认值「页」= 帮助页明写；「沿用」= 帮助页没写数字，沿用 TradingView 通行默认，待在 TradingView 里实际打开核对。

## 做了（19 个）

| 策略 | 来源 | 规则（我们实现的） | 默认值 | 偏差 |
|---|---|---|---|---|
| BarUpDn Strategy 阳线/阴线策略 | https://www.tradingview.com/support/solutions/43000599823-barupdn-strategy/ | 阳线（收>开）且开盘>前收进多；阴线且开盘<前收进空；单日亏损超过阈值全平 | Max Intraday Loss 1%（页）、仓位权益 10%（页） | 无。风控由引擎的 strategy.risk.max_intraday_loss 执行；引擎在触发那根收盘价平仓，TradingView 同口径未核对 |
| Bollinger Bands Strategy Directed 定向布林带策略 | https://www.tradingview.com/support/solutions/43000599826-bollinger-bands-strategy-directed/ | 收盘上穿下轨挂价在下轨的买入止损单，下穿上轨挂价在上轨的卖出止损单，同一 OCA 组，方向参数 -1/0/1 限制只空/都做/只多 | Length 20、Mult 2.0、Direction 0（页） | 无。止损单价在现价错的一侧，下一根开盘就触发，按开盘价成交（引擎撮合） |
| Channel BreakOut Strategy 通道突破策略 | https://www.tradingview.com/support/solutions/43000599828-channel-breakout-strategy/ | 最近 Length 根最高/最低价成通道，买入止损在上沿+1 最小价位，卖出止损在下沿−1 最小价位 | Length 5（页） | 页上空头那句没有「前 Length 根已有数据」的判断，我们多头空头都加了，避免第一根就挂空单 |
| Consecutive Up/Down Strategy 连涨/连跌策略 | https://www.tradingview.com/support/solutions/43000599836-consecutive-up-down-strategy/ | 收盘连续 X 根高于前收进多，连续 Y 根低于前收进空，市价 | 3 / 3（页） | 页上空单的 comment 抄成了 ConsUpLE，我们写 ConsDnSE |
| Greedy Strategy 贪婪策略 | https://www.tradingview.com/support/solutions/43000599876-greedy-strategy/ | 开盘>前高挂前高买入止损、开盘<前低挂前低卖出止损；有仓后同色 K 线在收盘价顺势再挂一单；止盈止损在持仓均价 ± 最小价位倍数；反向跳空撤止盈止损；每天最多成交 N 笔；pyramiding 100 | Tp 10、Sl 10、Max Intraday Filled Orders 5（页） | 页上止盈止损用两张 strategy.order + OCA reduce，我们用一张 strategy.exit(profit, loss)，价位规则相同；v6 没有 when 参数，改 if |
| MACD Strategy MACD 策略 | https://www.tradingview.com/support/solutions/43000644943-macd-strategy/ | 柱状图（MACD−信号线）由负转正进多，由正转负进空；EMA 快慢线与 EMA 信号线（指标页 https://www.tradingview.com/support/solutions/43000502344/ ） | 12 / 26 / 9（页） | 页只有文字，没写进场是市价还是挂单，按普通读法：收盘判断、下一根开盘市价。引擎的 ta.macd 原先忽略三个长度（2026-12-27 已修，策略现在直接调 ta.macd） |
| Momentum Strategy 动量策略 | https://www.tradingview.com/support/solutions/43000599883-momentum-strategy/ | length 根价格变化为正且比上一根的变化更大进多；为负且更小进空 | Length 12（沿用，页没写） | 同上，市价；默认值待核对 |
| OutSide Bar Strategy 外包线策略 | https://www.tradingview.com/support/solutions/43000599887-outside-bar-strategy/ | 最高价>前高且最低价<前低；阳线进多、阴线进空 | 无参数 | 页只有文字，市价；开=收的外包线不动 |
| Parabolic SAR Strategy 抛物线转向策略 | https://www.tradingview.com/support/solutions/43000645065-parabolic-sar-strategy/ | SAR 从价格上方翻到下方进多，反之进空；SAR 算法照 https://www.tradingview.com/support/solutions/43000502597/ | Start 0.02、Increment 0.02、Max 0.2（页） | 页只有文字，没写成交方式，按收盘判断翻转、下一根开盘市价；SAR 由引擎 ta.sar 算 |
| Pivot Extension Strategy 枢轴延伸策略 | https://www.tradingview.com/support/solutions/43000599888-pivot-extension-strategy/ | 左 leftBars、右 rightBars 根都更低的高点枢轴进空，都更高的低点枢轴进多，信号晚 rightBars 根 | leftBars 4、rightBars 2（沿用，页没写） | 页只有文字，市价；枢轴同值（并列高点）的判定由引擎 ta.pivothigh/low 决定，未核对；默认值待核对 |
| Price Channel Strategy 价格通道策略 | https://www.tradingview.com/support/solutions/43000601862-price-channel-strategy/ | 最近 Length 根最高/最低价成通道；当根最高价碰到前一根的上沿进多，最低价碰到下沿进空 | Length 20（TradeStation 文档同为 20） | 页只有文字：按止损单进场，价在沿 ± 1 个最小价位（依据：通道突破页的写法与 TradeStation Price Channel LE/SE 文档「最高价 + 1 点」）；长度 20 见下面的核对 |
| RSI Strategy RSI 策略 | https://www.tradingview.com/support/solutions/43000645066-rsi-strategy/ | RSI 从下往上穿过超卖线进多，从上往下穿过超买线反手进空；RSI 是 Wilder 的 RMA 口径（指标页 https://www.tradingview.com/support/solutions/43000502338/ ） | Length 14（页）；超卖 30、超买 70（沿用，页没写数字） | 页只有文字，市价；超买超卖数值待核对 |
| Supertrend Strategy 超级趋势策略 | https://www.tradingview.com/support/solutions/43000645068-supertrend-strategy/ | 线从价格上方翻到下方（转上升）进多，反之进空；公式照指标页 https://www.tradingview.com/support/solutions/43000634738/ | ATR Length 10、Factor 3.0（沿用，页没写数字） | 页只有文字，市价；调引擎的 ta.supertrend（2026-12-27 按 Pine 手册重写：回 [线, 方向]、ATR 用 RMA 且前 atrPeriod 根为 na）；默认值 10 / 3.0 见下面的核对 |
| Bollinger Bands Strategy 布林带策略（后补） | 官方页 https://www.tradingview.com/support/solutions/43000589104-bollinger-bands-strategy/ 只有文字；公开资料：TradeStation Bollinger Bands LE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/bollinger_bands_le_signal_.htm 与 SE（同目录 bollinger_bands_se_signal_.htm），以及官方定向版页 https://www.tradingview.com/support/solutions/43000599826-bollinger-bands-strategy-directed/ | 收盘上穿下轨挂价在下轨的买入止损、下穿上轨挂价在上轨的卖出止损，条件不成立就撤，两张 OCA；等于定向版方向取 0 | Length 20、倍数 2（TradeStation 文档同） | TradeStation 版用的是「低价上穿下轨」，TradingView 定向版页上的代码是收盘价，按后者 |
| InSide Bar Strategy 内包线策略（后补） | 官方页只有形态讲解；公开资料：TradeStation Inside Bar LE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/inside_bar_le_signal_.htm 与 SE（inside_bar_se_signal_.htm） | 高点 < 前高、低点 > 前低；收盘 > 开盘进多，< 开盘进空，下一根开盘市价 | 无参数 | 无 |
| Stochastic Slow Strategy 慢速随机策略（后补） | 官方页只讲指标；公开资料：TradeStation Stochastic Slow LE https://help.tradestation.com/10_00/eng/TradeStationHelp/elanalysis/signal/stochastic_slow_le_signal_.htm 与 SE；默认值核对官方随机指标页 https://www.tradingview.com/support/solutions/43000502332-stochastic-oscillator/（K 14、平滑 3、D 3，超卖超买线 20 / 80） | %K 上穿 %D 且 %K < 20 进多，下穿且 > 80 进空，下一根开盘 | 14 / 3 / 3、20 / 80 | TradeStation 写的是「%K、%D 都在超卖线下」；上穿发生时 %D < %K，所以「%K < 20」已经蕴含「%D < 20」，两种写法等价 |
| Keltner Channels Strategy 肯特纳通道策略（后补） | 官方页只有一句话；公开资料：TradeStation Keltner Channel LE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/keltner_channel_le_signal_.htm 与 SE，MultiCharts 的同名策略源码 https://codereindeer.pages.dev/en/multicharts-and-powerlanguage-keltner-channel-le-en/ ；通道参数取官方肯特纳指标页 https://www.tradingview.com/support/solutions/43000502266-keltner-channels-kc/ | 收盘上穿上轨后，在该根高点 + 1 个最小价位挂买入止损；收盘回到均线下方或已成交就撤；下轨对称（低点 − 1，收盘回到均线上方撤） | 长度 20、EMA、乘数 2、波幅用 ATR(10)（TradingView 指标页的例子与常用默认） | TradeStation 版是乘数 1.5、简单均线、ATR 与均线同长；我们取 TradingView 指标的默认。只做了 ATR 一种带宽，没做「真实波幅」「高低差」两种 |
| Volty Expan Close Strategy 波动扩张收盘策略（后补） | 官方页只有一句话；公开资料：TradeStation Volty Expan Close LE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/volty_expan_close_le_signal_.htm 与 SE（volty_expan_close_se_signal_.htm） | 每根收盘在收盘价 + / − numATRs × 平均真实波幅挂买入 / 卖出止损单（真实波幅取简单平均） | Length 5、NumATRs 0.75（TradeStation 文档） | TradeStation 的平仓版 LX/SX 用 1.5，我们没做平仓版（页上没有） |
| Pivot Reversal Strategy 枢轴反转策略（后补） | 官方页写的是经典枢轴点，对不上；公开资料：TradeStation Pivot Reversal LE https://help.tradestation.com/10_00/eng/TradeStationHelp/elanalysis/signal/pivot_reversal_le_signal_.htm 与 SE，Wealth-Lab 论坛上的 Pine 代码 https://wealth-lab.com/Forum/Posts/Pivot-Reversal-Strategy-40138 与 FMZ 的同名策略 https://fmz.com/strategy/435761 （Wealth-Lab 页本机连不上，内容来自搜索结果摘要；FMZ 页只露出 leftBars = input(4)，源码要登录才看得到。所以 +1 个最小价位的止损与「被突破就失效」只有搜索摘要和 TradeStation 文档两处，没读到完整代码） | 左 4 右 2 的摆动高点确认后，在其上 + 1 个最小价位挂买入止损，被突破就失效；摆动低点对称 | leftBars 4、rightBars 2（Pine 代码）；TradeStation 是左右各 4 | 两个来源的左右根数不同，取 Pine 社区代码的 4 / 2 |

## 五组沿用的默认值核对

| 默认值 | 来源 | 结论 |
|---|---|---|
| Momentum 长度 12 | TradeStation Momentum LE/SE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/momentum_le_signal_.htm | 长度 12 对得上。偏差：TradeStation 的进场是当前高点 + 1 点（空头低点 − 1）的止损单，我们是下一根开盘市价，TradingView 帮助页没写进场方式 |
| Pivot Extension 4 / 2 | TradeStation Pivot Extension LE/SE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/pivot_extension_le_signal_.htm | 左 4 右 2 对得上；高点枢轴进空、低点枢轴进多对得上，下一根进场 |
| Price Channel 20 | TradeStation Price Channel LE/SE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/price_channel_le_signal_.htm | 长度 20 对得上；止损价是通道 ± 1 点，已改成 ± 1 个最小价位 |
| RSI 14 / 70 / 30 | TradeStation RSI LE/SE https://help.tradestation.com/10_00/eng/tradestationhelp/elanalysis/signal/rsi_le_signal_.htm | 14、超卖 30、超买 70 对得上；上穿超卖进多、下穿超买进空、下一根开盘 |
| Supertrend 10 / 3.0 | Pine 手册里 `ta.supertrend` 的示例 `ta.supertrend(3, 10)`（经 https://pineify.app/pine-script/reference/ta/supertrend 转述，没直接读到官方手册页）；官方指标页 https://www.tradingview.com/support/solutions/43000634738/ 只给公式 | 倍数 3、ATR 10 是手册示例值，不是函数的默认值（函数没有默认）；仍属约定，不是官方规定。该页同时确认返回 [线, 方向]、-1 是上升，引擎已按此修 |

## 没做（1 个）

| 策略 | 来源 | 为什么不做 |
|---|---|---|
| Technical Ratings Strategy 技术评级策略 | https://www.tradingview.com/support/solutions/43000628415-technical-ratings-strategy/ 与评级指标页 https://www.tradingview.com/support/solutions/43000614331/ | 评级指标 26 项成分的买卖条件和 ±0.5/±0.1 的档位公开了，但 Stochastic RSI 与 Bull Bear Power 的条件依赖「上升趋势 / 下降趋势」，页上没定义；「Rating is based on」的默认选项也没写。这次没有找到补这两处的公开资料，不做。（止损 3×ATR(14)、移动止盈 5×ATR 启动 / 2×ATR 回撤这部分页上写了） |
