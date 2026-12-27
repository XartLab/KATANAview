# TradingView 内置策略：出处、规则、默认值与偏差

读取日期 2026-12-27，全部来自 TradingView 帮助中心「Built-in strategies」文件夹（https://www.tradingview.com/support/folders/43000587406-built-in-strategies/）里每篇的「Definition / Summary」与帮助页附的参数说明。
实现是自己按公开规则写的 Pine v6（`src/analysis/pine/tv-strategies.ts`），跑在仓库自带的 Pine 引擎（packages/pine-wasm，含 strategy.* 撮合）上，不是任何 TradingView 源码的拷贝；帮助页给了代码的，只取规则、参数名与默认值。
仓位与资金：帮助页没写的，沿用 Pine strategy() 的默认（初始资金 1,000,000、每次 1 个单位），由引擎声明默认值给出；BarUpDn 帮助页明写权益的 10%。

状态：做 = 已进「选择策略」；没做 = 官方页给的规则不够，不猜。
默认值「页」= 帮助页明写；「沿用」= 帮助页没写数字，沿用 TradingView 通行默认，待在 TradingView 里实际打开核对。

## 做了（13 个）

| 策略 | 来源 | 规则（我们实现的） | 默认值 | 偏差 |
|---|---|---|---|---|
| BarUpDn Strategy 阳线/阴线策略 | https://www.tradingview.com/support/solutions/43000599823-barupdn-strategy/ | 阳线（收>开）且开盘>前收进多；阴线且开盘<前收进空；单日亏损超过阈值全平 | Max Intraday Loss 1%（页）、仓位权益 10%（页） | 无。风控由引擎的 strategy.risk.max_intraday_loss 执行；引擎在触发那根收盘价平仓，TradingView 同口径未核对 |
| Bollinger Bands Strategy Directed 定向布林带策略 | https://www.tradingview.com/support/solutions/43000599826-bollinger-bands-strategy-directed/ | 收盘上穿下轨挂价在下轨的买入止损单，下穿上轨挂价在上轨的卖出止损单，同一 OCA 组，方向参数 -1/0/1 限制只空/都做/只多 | Length 20、Mult 2.0、Direction 0（页） | 无。止损单价在现价错的一侧，下一根开盘就触发，按开盘价成交（引擎撮合） |
| Channel BreakOut Strategy 通道突破策略 | https://www.tradingview.com/support/solutions/43000599828-channel-breakout-strategy/ | 最近 Length 根最高/最低价成通道，买入止损在上沿+1 最小价位，卖出止损在下沿−1 最小价位 | Length 5（页） | 页上空头那句没有「前 Length 根已有数据」的判断，我们多头空头都加了，避免第一根就挂空单 |
| Consecutive Up/Down Strategy 连涨/连跌策略 | https://www.tradingview.com/support/solutions/43000599836-consecutive-up-down-strategy/ | 收盘连续 X 根高于前收进多，连续 Y 根低于前收进空，市价 | 3 / 3（页） | 页上空单的 comment 抄成了 ConsUpLE，我们写 ConsDnSE |
| Greedy Strategy 贪婪策略 | https://www.tradingview.com/support/solutions/43000599876-greedy-strategy/ | 开盘>前高挂前高买入止损、开盘<前低挂前低卖出止损；有仓后同色 K 线在收盘价顺势再挂一单；止盈止损在持仓均价 ± 最小价位倍数；反向跳空撤止盈止损；每天最多成交 N 笔；pyramiding 100 | Tp 10、Sl 10、Max Intraday Filled Orders 5（页） | 页上止盈止损用两张 strategy.order + OCA reduce，我们用一张 strategy.exit(profit, loss)，价位规则相同；v6 没有 when 参数，改 if |
| MACD Strategy MACD 策略 | https://www.tradingview.com/support/solutions/43000644943-macd-strategy/ | 柱状图（MACD−信号线）由负转正进多，由正转负进空；EMA 快慢线与 EMA 信号线（指标页 https://www.tradingview.com/support/solutions/43000502344/ ） | 12 / 26 / 9（页） | 页只有文字，没写进场是市价还是挂单，按普通读法：收盘判断、下一根开盘市价。引擎的 ta.macd 忽略三个长度，改用 ta.ema 拼 |
| Momentum Strategy 动量策略 | https://www.tradingview.com/support/solutions/43000599883-momentum-strategy/ | length 根价格变化为正且比上一根的变化更大进多；为负且更小进空 | Length 12（沿用，页没写） | 同上，市价；默认值待核对 |
| OutSide Bar Strategy 外包线策略 | https://www.tradingview.com/support/solutions/43000599887-outside-bar-strategy/ | 最高价>前高且最低价<前低；阳线进多、阴线进空 | 无参数 | 页只有文字，市价；开=收的外包线不动 |
| Parabolic SAR Strategy 抛物线转向策略 | https://www.tradingview.com/support/solutions/43000645065-parabolic-sar-strategy/ | SAR 从价格上方翻到下方进多，反之进空；SAR 算法照 https://www.tradingview.com/support/solutions/43000502597/ | Start 0.02、Increment 0.02、Max 0.2（页） | 页只有文字，没写成交方式，按收盘判断翻转、下一根开盘市价；SAR 由引擎 ta.sar 算 |
| Pivot Extension Strategy 枢轴延伸策略 | https://www.tradingview.com/support/solutions/43000599888-pivot-extension-strategy/ | 左 leftBars、右 rightBars 根都更低的高点枢轴进空，都更高的低点枢轴进多，信号晚 rightBars 根 | leftBars 4、rightBars 2（沿用，页没写） | 页只有文字，市价；枢轴同值（并列高点）的判定由引擎 ta.pivothigh/low 决定，未核对；默认值待核对 |
| Price Channel Strategy 价格通道策略 | https://www.tradingview.com/support/solutions/43000601862-price-channel-strategy/ | 最近 Length 根最高/最低价成通道；当根最高价碰到前一根的上沿进多，最低价碰到下沿进空 | Length 20（沿用，页没写） | 页只有文字：「碰到」按止损单（价就是沿，没有 +1 最小价位）实现，依据是姊妹页通道突破的写法，属推断；默认值待核对 |
| RSI Strategy RSI 策略 | https://www.tradingview.com/support/solutions/43000645066-rsi-strategy/ | RSI 从下往上穿过超卖线进多，从上往下穿过超买线反手进空；RSI 是 Wilder 的 RMA 口径（指标页 https://www.tradingview.com/support/solutions/43000502338/ ） | Length 14（页）；超卖 30、超买 70（沿用，页没写数字） | 页只有文字，市价；超买超卖数值待核对 |
| Supertrend Strategy 超级趋势策略 | https://www.tradingview.com/support/solutions/43000645068-supertrend-strategy/ | 线从价格上方翻到下方（转上升）进多，反之进空；公式照指标页 https://www.tradingview.com/support/solutions/43000634738/ | ATR Length 10、Factor 3.0（沿用，页没写数字） | 页只有文字，市价；自己按公式写，不用引擎的 ta.supertrend（它只回一个值、第一根算上升、ATR 起算也不同）；默认值待核对 |

## 没做（7 个）

| 策略 | 来源 | 为什么不做 |
|---|---|---|
| Bollinger Bands Strategy 布林带策略 | https://www.tradingview.com/support/solutions/43000589104-bollinger-bands-strategy/ | 整页是文字（「买入下轨被打破」），没有进场条件、挂单方式、周期与倍数默认值，没有可写的规则 |
| InSide Bar Strategy 内包线策略 | https://www.tradingview.com/support/solutions/43000591665-inside-bar-strategy/ | 页上讲内包线形态与交易思路，没有进出场规则 |
| Keltner Channels Strategy 肯特纳通道策略 | https://www.tradingview.com/support/solutions/43000644929-keltner-channels-strategy/ | 只有「穿越上轨进多、穿越下轨转空」一句，没说穿越按收盘还是触及；参数里只写了 Length 20，倍数、均线类型、带宽方式（高低/真实波幅/ATR）、ATR 长度的默认值都没有 |
| Pivot Reversal Strategy 枢轴反转策略 | https://www.tradingview.com/support/solutions/43000594526-pivot-reversal-strategy/ | 页上写的是经典枢轴点（PP、S1、R1）的反弹交易，不是 leftBars/rightBars 的枢轴突破策略，页上没有可对应的规则 |
| Stochastic Slow Strategy 慢速随机策略 | https://www.tradingview.com/support/solutions/43000592285-stochastic-slow-strategy/ | 页上只讲随机指标本身（%K、%D 的算法），没有进出场规则 |
| Technical Ratings Strategy 技术评级策略 | https://www.tradingview.com/support/solutions/43000628415-technical-ratings-strategy/ 与评级指标页 https://www.tradingview.com/support/solutions/43000614331/ | 评级指标 26 项成分的买卖条件和 ±0.5/±0.1 的档位公开了，但 Stochastic RSI 与 Bull Bear Power 的条件依赖「上升趋势 / 下降趋势」，页上没定义；「Rating is based on」的默认选项也没写。口径不全，不做。（止损 3×ATR(14)、移动止盈 5×ATR 启动 / 2×ATR 回撤这部分页上写了） |
| Volty Expan Close Strategy 波动扩张收盘策略 | https://www.tradingview.com/support/solutions/43000599890-volty-expan-close-strategy/ | 只说「当根价格高于前一根的上轨进多」，没说价格是收盘还是触及；平均真实波幅的长度和倍数没有默认值 |
