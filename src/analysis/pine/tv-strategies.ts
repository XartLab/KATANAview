// SPDX-License-Identifier: AGPL-3.0-only

// TradingView 内置策略（对齐表 2.6）里规则公开、能照着写的那些：按帮助中心每篇「Definition」写的规则与参数自己写成 Pine v6，
// 跑在 Pine 引擎（packages/pine-wasm，含 strategy.* 撮合：市价、stop、limit、反手、同一根里的成交顺序都是引擎的）上，
// 不另写撮合。不是 TradingView 的 Pine 源码：帮助页给了代码的，只取规则与参数名；没给代码的（只有文字的），按文字的普通读法写成收盘后判断、下一根开盘市价进场。
// 每个策略的出处、规则、默认值与我们的偏差，逐条记在 docs/parity/tradingview-strategies.md；没做的和原因也在那里。

/** 「选择策略」里的四个分组：趋势、反转、突破、形态。 */
export const STRATEGY_GROUPS = ['trend', 'reversal', 'breakout', 'pattern'] as const
export type StrategyGroup = (typeof STRATEGY_GROUPS)[number]

export type TvStrategyId =
  | 'tv-bar-up-dn'
  | 'tv-bollinger-directed'
  | 'tv-channel-breakout'
  | 'tv-consecutive'
  | 'tv-greedy'
  | 'tv-macd'
  | 'tv-momentum'
  | 'tv-outside-bar'
  | 'tv-parabolic-sar'
  | 'tv-pivot-extension'
  | 'tv-price-channel'
  | 'tv-rsi'
  | 'tv-supertrend'

export type TvStrategy = { id: TvStrategyId; group: StrategyGroup; source: string }

/** 阳线且开盘高于前收进多，阴线且开盘低于前收进空；每次权益的 10%，单日亏损超过 1% 全部平仓并停到次日。 */
const BAR_UP_DN = `//@version=6
strategy("BarUpDn Strategy", overlay=true, default_qty_type=strategy.percent_of_equity, default_qty_value=10)
maxLossPercent = input.float(1, "Max Intraday Loss(%)")
strategy.risk.max_intraday_loss(maxLossPercent, strategy.percent_of_equity)
greenAboveClose = close > open and open > close[1]
redBelowClose = close < open and open < close[1]
if greenAboveClose
    strategy.entry("BarUp", strategy.long)
if redBelowClose
    strategy.entry("BarDn", strategy.short)
`

/** 收盘上穿下轨时挂一张价在下轨的买入止损单，收盘下穿上轨时挂卖出止损单（同一组 OCA，一张成交撤另一张）；方向参数限制只多、只空或都做。 */
const BOLLINGER_DIRECTED = `//@version=6
strategy("Bollinger Bands Strategy directed", overlay=true)
length = input.int(20, "Length", minval=1)
mult = input.float(2.0, "Mult", minval=0.001, maxval=50)
direction = input.int(0, "Strategy Direction", minval=-1, maxval=1)
strategy.risk.allow_entry_in(direction == 0 ? strategy.direction.all : (direction < 0 ? strategy.direction.short : strategy.direction.long))
basis = ta.sma(close, length)
band = mult * ta.stdev(close, length)
upper = basis + band
lower = basis - band
if ta.crossover(close, lower)
    strategy.entry("BBandLE", strategy.long, stop=lower, oca_name="BollingerBands", oca_type=strategy.oca.cancel, comment="BBandLE")
else
    strategy.cancel("BBandLE")
if ta.crossunder(close, upper)
    strategy.entry("BBandSE", strategy.short, stop=upper, oca_name="BollingerBands", oca_type=strategy.oca.cancel, comment="BBandSE")
else
    strategy.cancel("BBandSE")
`

/** 最近 length 根的最高、最低价成通道；下一根最高价越过通道上沿一个最小价位进多，最低价越过下沿一个最小价位进空（止损单进场）。 */
const CHANNEL_BREAKOUT = `//@version=6
strategy("ChannelBreakOutStrategy", overlay=true)
length = input.int(5, "Length", minval=1, maxval=1000)
upBound = ta.highest(high, length)
downBound = ta.lowest(low, length)
if not na(close[length])
    strategy.entry("ChBrkLE", strategy.long, stop=upBound + syminfo.mintick, comment="ChBrkLE")
    strategy.entry("ChBrkSE", strategy.short, stop=downBound - syminfo.mintick, comment="ChBrkSE")
`

/** 收盘连续 X 根高于前收进多，连续 Y 根低于前收进空。 */
const CONSECUTIVE = `//@version=6
strategy("Consecutive Up/Down Strategy", overlay=true)
barsUp = input.int(3, "Consecutive Bars Up")
barsDown = input.int(3, "Consecutive Bars Down")
var int ups = 0
var int downs = 0
ups := close > close[1] ? ups + 1 : 0
downs := close < close[1] ? downs + 1 : 0
if ups >= barsUp
    strategy.entry("ConsUpLE", strategy.long, comment="ConsUpLE")
if downs >= barsDown
    strategy.entry("ConsDnSE", strategy.short, comment="ConsDnSE")
`

/**
 * 跳空顺势加仓：开盘高于前一根最高价挂买入止损（价在前高），低于前一根最低价挂卖出止损；有仓后每根与持仓同色的 K 线再顺着加一单（价在收盘）；
 * 止盈止损按持仓均价 ± 最小价位的倍数；反向跳空时撤掉止盈止损；每天最多成交 N 笔。
 */
const GREEDY = `//@version=6
strategy("Greedy Strategy", overlay=true, pyramiding=100)
takeProfitTicks = input.int(10, "Tp")
stopLossTicks = input.int(10, "Sl")
maxFilled = input.int(5, "Max Intraday Filled Orders")
strategy.risk.max_intraday_filled_orders(maxFilled)
gapUp = open > high[1]
gapDown = open < low[1]
addShort = strategy.position_size < 0 and open > close
addLong = strategy.position_size > 0 and open < close
if gapUp
    strategy.entry("GapUp", strategy.long, stop=high[1])
else
    strategy.cancel("GapUp")
if addShort
    strategy.entry("Dn", strategy.short, stop=close)
else
    strategy.cancel("Dn")
if gapDown
    strategy.entry("GapDn", strategy.short, stop=low[1])
else
    strategy.cancel("GapDn")
if addLong
    strategy.entry("Up", strategy.long, stop=close)
else
    strategy.cancel("Up")
reversal = strategy.position_size > 0 ? gapDown : (strategy.position_size < 0 ? gapUp : false)
if strategy.position_size != 0 and not reversal
    strategy.exit("TPSL", profit=takeProfitTicks, loss=stopLossTicks)
else
    strategy.cancel("TPSL")
`

/** MACD 柱状图（MACD 线 − 信号线）由负转正进多，由正转负进空。 */
const MACD = `//@version=6
strategy("MACD Strategy", overlay=true)
fastLength = input.int(12, "Fast Length")
slowLength = input.int(26, "Slow Length")
signalLength = input.int(9, "MACD Length")
macdLine = ta.ema(close, fastLength) - ta.ema(close, slowLength)
signalLine = ta.ema(macdLine, signalLength)
histogram = macdLine - signalLine
if ta.crossover(histogram, 0)
    strategy.entry("MacdLE", strategy.long)
if ta.crossunder(histogram, 0)
    strategy.entry("MacdSE", strategy.short)
`

/** length 根的价格变化为正、且比上一根更大进多；为负、且比上一根更小进空。 */
const MOMENTUM = `//@version=6
strategy("Momentum Strategy", overlay=true)
length = input.int(12, "Length")
momentum = ta.mom(close, length)
change = ta.mom(momentum, 1)
if momentum > 0 and change > 0
    strategy.entry("MomLE", strategy.long)
if momentum < 0 and change < 0
    strategy.entry("MomSE", strategy.short)
`

/** 最高价高于前一根、最低价低于前一根（外包线）：阳线进多，阴线进空。 */
const OUTSIDE_BAR = `//@version=6
strategy("OutSide Bar Strategy", overlay=true)
isOutside = high > high[1] and low < low[1]
if isOutside and close > open
    strategy.entry("OutBarLE", strategy.long)
if isOutside and close < open
    strategy.entry("OutBarSE", strategy.short)
`

/** SAR 从价格上方翻到下方进多，从下方翻到上方进空。 */
const PARABOLIC_SAR = `//@version=6
strategy("Parabolic SAR Strategy", overlay=true)
start = input.float(0.02, "Start", step=0.01)
increment = input.float(0.02, "Increment", step=0.01)
maxValue = input.float(0.2, "Max Value", step=0.01)
sar = ta.sar(start, increment, maxValue)
isBelow = sar < close
flippedUp = isBelow and not na(sar[1]) and not isBelow[1]
flippedDown = not isBelow and not na(sar[1]) and isBelow[1]
if flippedUp
    strategy.entry("ParLE", strategy.long)
if flippedDown
    strategy.entry("ParSE", strategy.short)
`

/** 高点枢轴（左 leftBars 根、右 rightBars 根都比它低）认出来进空，低点枢轴进多；右边的几根走完才认得出，所以晚 rightBars 根。 */
const PIVOT_EXTENSION = `//@version=6
strategy("Pivot Extension Strategy", overlay=true)
leftBars = input.int(4, "leftBars")
rightBars = input.int(2, "rightBars")
pivotHigh = ta.pivothigh(leftBars, rightBars)
pivotLow = ta.pivotlow(leftBars, rightBars)
if not na(pivotHigh)
    strategy.entry("PivExtSE", strategy.short)
if not na(pivotLow)
    strategy.entry("PivExtLE", strategy.long)
`

/** 最近 length 根的最高、最低价成通道；下一根最高价碰到通道上沿进多，最低价碰到下沿进空（止损单进场，价就是沿）。 */
const PRICE_CHANNEL = `//@version=6
strategy("Price Channel Strategy", overlay=true)
length = input.int(20, "Length", minval=1)
upBound = ta.highest(high, length)
downBound = ta.lowest(low, length)
if not na(close[length])
    strategy.entry("PrcChLE", strategy.long, stop=upBound)
    strategy.entry("PrcChSE", strategy.short, stop=downBound)
`

/** RSI 从下往上穿过超卖线进多，从上往下穿过超买线进空（反手）。 */
const RSI = `//@version=6
strategy("RSI Strategy", overlay=true)
length = input.int(14, "Length")
overSold = input.int(30, "OverSold")
overBought = input.int(70, "OverBought")
rsi = ta.rsi(close, length)
if ta.crossover(rsi, overSold)
    strategy.entry("RsiLE", strategy.long)
if ta.crossunder(rsi, overBought)
    strategy.entry("RsiSE", strategy.short)
`

/**
 * 超级趋势：公式照帮助页（hl2 ± 倍数 × ATR，上轨只降不升、下轨只升不降，直到收盘穿过）自己写，不用引擎的 ta.supertrend
 * （它只回一个值、第一根算上升、ATR 起算也不同）。线从价格上方翻到下方（转上升）进多，从下方翻到上方（转下降）进空；ATR 还没算出来前算下降。
 */
const SUPERTREND = `//@version=6
strategy("Supertrend Strategy", overlay=true)
atrLength = input.int(10, "ATR Length")
factor = input.float(3.0, "Factor", step=0.1)
atr = ta.atr(atrLength)
basicUpper = hl2 + factor * atr
basicLower = hl2 - factor * atr
var float upperBand = na
var float lowerBand = na
var bool isDown = true
upperBand := na(upperBand) or basicUpper < upperBand or close[1] > upperBand ? basicUpper : upperBand
lowerBand := na(lowerBand) or basicLower > lowerBand or close[1] < lowerBand ? basicLower : lowerBand
if na(atr[1])
    isDown := true
else if isDown
    isDown := not (close > upperBand)
else
    isDown := close < lowerBand
if bar_index > 0 and not isDown and isDown[1]
    strategy.entry("SuperLE", strategy.long)
if bar_index > 0 and isDown and not isDown[1]
    strategy.entry("SuperSE", strategy.short)
`

export const TV_STRATEGIES: readonly TvStrategy[] = [
  { id: 'tv-bar-up-dn', group: 'pattern', source: BAR_UP_DN },
  { id: 'tv-bollinger-directed', group: 'reversal', source: BOLLINGER_DIRECTED },
  { id: 'tv-channel-breakout', group: 'breakout', source: CHANNEL_BREAKOUT },
  { id: 'tv-consecutive', group: 'trend', source: CONSECUTIVE },
  { id: 'tv-greedy', group: 'pattern', source: GREEDY },
  { id: 'tv-macd', group: 'trend', source: MACD },
  { id: 'tv-momentum', group: 'trend', source: MOMENTUM },
  { id: 'tv-outside-bar', group: 'pattern', source: OUTSIDE_BAR },
  { id: 'tv-parabolic-sar', group: 'trend', source: PARABOLIC_SAR },
  { id: 'tv-pivot-extension', group: 'reversal', source: PIVOT_EXTENSION },
  { id: 'tv-price-channel', group: 'breakout', source: PRICE_CHANNEL },
  { id: 'tv-rsi', group: 'reversal', source: RSI },
  { id: 'tv-supertrend', group: 'trend', source: SUPERTREND },
]
