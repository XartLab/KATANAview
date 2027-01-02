"""
Research Project H: Possibility of Possibilities
26-Strategy Pine v6 Benchmark Catalog + Numba-Accelerated Perpetual Futures Backtest Engine
+ Topological / Statistical Metrics (0D Persistent Homology, PABI, MP-HAC-DSR, BMI, RRS)

All execution rules follow strict zero-leakage causal semantics:
- Signals evaluated at bar t close execute at bar t+1 open (market) or intrabar on bar t+1 (stop/limit).
- Limit orders fill strictly through limit price (no fantasy touch fill).
- Stop orders incur taker fee + PR #3944 empirical stop slippage (+1.2 bps baseline, 3.0x in top-5% vol bars).
- Double-touch bars (both TP and SL touched in same bar) support both 'pessimistic' (SL-first) and 'optimistic' (TP-first).
- Exact historical 8h perpetual funding cashflows applied on open notional at funding timestamps.
"""
import math
import numpy as np
import numba as nb
from dataclasses import dataclass, field
from typing import Dict, List, Tuple, Optional

# =============================================================================
# 1. PINE V6 SOURCE CODE CATALOG (26 STRATEGIES: 19 REAL + 7 HARD PLANTED TRAPS)
# =============================================================================

@dataclass
class StrategySpec:
    sid: str
    name: str
    group: str          # trend | breakout | reversal | pattern | trap
    is_trap: bool
    trap_type: str      # none | overfit_multifilter | single_jackpot | beta_plateau | asymmetric_cliff | fee_doubletouch | funding_masquerade | neg_skew_martingale
    params: List[Tuple[str, float, float, float, bool]]  # (name, default, lo, hi, is_int)
    pine_source: str
    description: str

STRATEGIES: List[StrategySpec] = [
    # --- GROUP A: TREND (6) ---
    StrategySpec(
        "tv_supertrend", "Supertrend", "trend", False, "none",
        [("atrLength", 10, 4, 30, True), ("factor", 3.0, 1.0, 6.2, False)],
        """//@version=6
strategy("Supertrend Strategy", overlay=true)
atrLength = input.int(10, "ATR Length")
factor = input.float(3.0, "Factor", step=0.1)
[supertrend, direction] = ta.supertrend(factor, atrLength)
if direction < 0 and direction[1] > 0
    strategy.entry("SuperLE", strategy.long)
if direction > 0 and direction[1] < 0
    strategy.entry("SuperSE", strategy.short)
""",
        "KATANAview built-in Supertrend flip strategy."
    ),
    StrategySpec(
        "tv_macd", "MACD Histogram", "trend", False, "none",
        [("fastLength", 12, 4, 30, True), ("slowLength", 26, 14, 66, True), ("signalLength", 9, 3, 21, True)],
        """//@version=6
strategy("MACD Strategy", overlay=true)
fastLength = input.int(12, "Fast Length")
slowLength = input.int(26, "Slow Length")
signalLength = input.int(9, "MACD Length")
[macdLine, signalLine, histogram] = ta.macd(close, fastLength, slowLength, signalLength)
if ta.crossover(histogram, 0)
    strategy.entry("MacdLE", strategy.long)
if ta.crossunder(histogram, 0)
    strategy.entry("MacdSE", strategy.short)
""",
        "KATANAview built-in 3-parameter MACD histogram crossover."
    ),
    StrategySpec(
        "tv_parabolic_sar", "Parabolic SAR", "trend", False, "none",
        [("start", 0.02, 0.005, 0.07, False), ("increment", 0.02, 0.005, 0.07, False), ("maxValue", 0.20, 0.08, 0.40, False)],
        """//@version=6
strategy("Parabolic SAR Strategy", overlay=true)
start = input.float(0.02, "Start", step=0.01)
increment = input.float(0.02, "Increment", step=0.01)
maxValue = input.float(0.2, "Max Value", step=0.01)
sar = ta.sar(start, increment, maxValue)
isBelow = sar < close
if isBelow and not isBelow[1]
    strategy.entry("ParLE", strategy.long)
if not isBelow and isBelow[1]
    strategy.entry("ParSE", strategy.short)
""",
        "KATANAview built-in 3-parameter Parabolic SAR flip."
    ),
    StrategySpec(
        "tv_momentum", "Momentum Stop", "trend", False, "none",
        [("length", 12, 3, 55, True), ("smoothLen", 1, 1, 14, True)],
        """//@version=6
strategy("Momentum Strategy", overlay=true)
length = input.int(12, "Length")
smoothLen = input.int(1, "Smooth")
momentum = ta.mom(close, length)
change = ta.mom(momentum, smoothLen)
if momentum > 0 and change > 0
    strategy.entry("MomLE", strategy.long, stop=high + syminfo.mintick)
if momentum < 0 and change < 0
    strategy.entry("MomSE", strategy.short, stop=low - syminfo.mintick)
""",
        "KATANAview built-in Momentum stop breakout."
    ),
    StrategySpec(
        "tv_consecutive", "Consecutive Up/Dn", "trend", False, "none",
        [("barsUp", 3, 2, 10, True), ("barsDown", 3, 2, 10, True)],
        """//@version=6
strategy("Consecutive Up/Down Strategy", overlay=true)
barsUp = input.int(3, "Consecutive Bars Up")
barsDown = input.int(3, "Consecutive Bars Down")
var int ups = 0
var int downs = 0
ups := close > close[1] ? ups + 1 : 0
downs := close < close[1] ? downs + 1 : 0
if ups >= barsUp
    strategy.entry("ConsUpLE", strategy.long)
if downs >= barsDown
    strategy.entry("ConsDnSE", strategy.short)
""",
        "KATANAview built-in Consecutive Up/Down bars."
    ),
    StrategySpec(
        "ema_cross_cta", "Dual-EMA CTA Trend (Positive-Skew Control)", "trend", False, "none",
        [("fastLen", 18, 6, 58, True), ("slowLen", 72, 30, 186, True), ("trailATR", 3.5, 1.5, 6.5, False)],
        """//@version=6
strategy("Dual EMA CTA Trend", overlay=true)
fastLen = input.int(18, "Fast EMA")
slowLen = input.int(72, "Slow EMA")
trailATR = input.float(3.5, "ATR Trail Mult")
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
atr = ta.atr(14)
if ta.crossover(fast, slow)
    strategy.entry("CtaLE", strategy.long)
if ta.crossunder(fast, slow)
    strategy.entry("CtaSE", strategy.short)
strategy.exit("Trail", trail_offset=atr * trailATR)
""",
        "Paired valid positive-skew CTA trend control (designed to test Top-k false positives)."
    ),
    # --- GROUP B: BREAKOUT (5) ---
    StrategySpec(
        "tv_channel_breakout", "Channel Breakout", "breakout", False, "none",
        [("length", 20, 4, 82, True), ("exitLen", 10, 2, 41, True)],
        """//@version=6
strategy("ChannelBreakOutStrategy", overlay=true)
length = input.int(20, "Length", minval=1)
exitLen = input.int(10, "Exit Length", minval=1)
upBound = ta.highest(high, length)
downBound = ta.lowest(low, length)
if not na(close[length])
    strategy.entry("ChBrkLE", strategy.long, stop=upBound + syminfo.mintick)
    strategy.entry("ChBrkSE", strategy.short, stop=downBound - syminfo.mintick)
""",
        "KATANAview built-in Donchian Channel Breakout with asymmetric exit channel."
    ),
    StrategySpec(
        "tv_price_channel", "Price Channel Slow", "breakout", False, "none",
        [("length", 36, 10, 140, True), ("stopATR", 2.5, 0.8, 6.0, False)],
        """//@version=6
strategy("Price Channel Strategy", overlay=true)
length = input.int(36, "Length", minval=1)
stopATR = input.float(2.5, "Stop ATR")
upBound = ta.highest(high, length)
downBound = ta.lowest(low, length)
if not na(close[length])
    strategy.entry("PrcChLE", strategy.long, stop=upBound + syminfo.mintick)
    strategy.entry("PrcChSE", strategy.short, stop=downBound - syminfo.mintick)
""",
        "KATANAview built-in slow Price Channel breakout with ATR protective stop."
    ),
    StrategySpec(
        "tv_keltner", "Keltner Channels", "breakout", False, "none",
        [("length", 20, 6, 58, True), ("mult", 2.0, 0.5, 4.4, False), ("atrLength", 10, 4, 30, True)],
        """//@version=6
strategy("Keltner Channels Strategy", overlay=true)
length = input.int(20, "Length", minval=1)
mult = input.float(2.0, "Multiplier")
atrLength = input.int(10, "ATR Length", minval=1)
ma = ta.ema(close, length)
band = ta.atr(atrLength) * mult
upper = ma + band
lower = ma - band
if ta.crossover(close, upper)
    strategy.entry("KltChLE", strategy.long, stop=high + syminfo.mintick)
if ta.crossunder(close, lower)
    strategy.entry("KltChSE", strategy.short, stop=low - syminfo.mintick)
""",
        "KATANAview built-in 3-parameter Keltner Channel state-machine breakout."
    ),
    StrategySpec(
        "tv_volty_expan_close", "Volty Expan Close", "breakout", False, "none",
        [("length", 5, 2, 28, True), ("numATRs", 0.75, 0.3, 2.9, False)],
        """//@version=6
strategy("Volty Expan Close Strategy", overlay=true)
length = input.int(5, "Length", minval=1)
numATRs = input.float(0.75, "NumATRs")
atrs = ta.sma(ta.tr, length) * numATRs
if not na(atrs)
    strategy.entry("VltClsLE", strategy.long, stop=close + atrs)
    strategy.entry("VltClsSE", strategy.short, stop=close - atrs)
""",
        "KATANAview built-in Volatility Expansion Close stop breakout."
    ),
    StrategySpec(
        "donchian_atr_trail", "Donchian + Vol Filter", "breakout", False, "none",
        [("entryLen", 48, 12, 142, True), ("trailATR", 3.0, 1.0, 6.2, False), ("volRatio", 1.0, 0.5, 2.0, False)],
        """//@version=6
strategy("Donchian Vol Filter", overlay=true)
entryLen = input.int(48, "Entry Length")
trailATR = input.float(3.0, "Trail ATR")
volRatio = input.float(1.0, "Vol Expansion Ratio")
hi = ta.highest(high, entryLen)
lo = ta.lowest(low, entryLen)
volOk = ta.atr(14) > ta.sma(ta.atr(14), 72) * volRatio
if close > hi[1] and volOk
    strategy.entry("DonLE", strategy.long)
if close < lo[1] and volOk
    strategy.entry("DonSE", strategy.short)
""",
        "3-parameter volatility-gated Donchian breakout."
    ),
    # --- GROUP C: REVERSAL (5) ---
    StrategySpec(
        "tv_bollinger", "Bollinger Bands", "reversal", False, "none",
        [("length", 20, 6, 58, True), ("mult", 2.0, 0.8, 3.4, False)],
        """//@version=6
strategy("Bollinger Bands Strategy", overlay=true)
length = input.int(20, "Length", minval=1)
mult = input.float(2.0, "Mult")
basis = ta.sma(close, length)
band = mult * ta.stdev(close, length)
upper = basis + band
lower = basis - band
if ta.crossover(close, lower)
    strategy.entry("BBandLE", strategy.long, stop=lower)
if ta.crossunder(close, upper)
    strategy.entry("BBandSE", strategy.short, stop=upper)
""",
        "KATANAview built-in Bollinger Bands OCA reversal."
    ),
    StrategySpec(
        "tv_rsi", "RSI Reversal", "reversal", False, "none",
        [("length", 14, 4, 30, True), ("overSold", 30, 12, 38, True), ("overBought", 70, 62, 88, True)],
        """//@version=6
strategy("RSI Strategy", overlay=true)
length = input.int(14, "Length")
overSold = input.int(30, "OverSold")
overBought = input.int(70, "OverBought")
rsi = ta.rsi(close, length)
if ta.crossover(rsi, overSold)
    strategy.entry("RsiLE", strategy.long)
if ta.crossunder(rsi, overBought)
    strategy.entry("RsiSE", strategy.short)
""",
        "KATANAview built-in 3-parameter RSI reversal."
    ),
    StrategySpec(
        "tv_stochastic_slow", "Stochastic Slow", "reversal", False, "none",
        [("length", 14, 5, 31, True), ("smoothK", 3, 2, 15, True), ("overSold", 20, 10, 35, True)],
        """//@version=6
strategy("Stochastic Slow Strategy", overlay=true)
length = input.int(14, "Length", minval=1)
smoothK = input.int(3, "Smooth K", minval=1)
overSold = input.int(20, "OverSold")
k = ta.sma(ta.stoch(close, high, low, length), smoothK)
d = ta.sma(k, 3)
if ta.crossover(k, d) and k < overSold
    strategy.entry("StochLE", strategy.long)
if ta.crossunder(k, d) and k > (100 - overSold)
    strategy.entry("StochSE", strategy.short)
""",
        "KATANAview built-in 3-parameter Stochastic Slow reversal."
    ),
    StrategySpec(
        "tv_pivot_extension", "Pivot Extension", "reversal", False, "none",
        [("leftBars", 4, 2, 15, True), ("rightBars", 2, 1, 14, True)],
        """//@version=6
strategy("Pivot Extension Strategy", overlay=true)
leftBars = input.int(4, "leftBars")
rightBars = input.int(2, "rightBars")
pivotHigh = ta.pivothigh(leftBars, rightBars)
pivotLow = ta.pivotlow(leftBars, rightBars)
if not na(pivotHigh)
    strategy.entry("PivExtSE", strategy.short)
if not na(pivotLow)
    strategy.entry("PivExtLE", strategy.long)
""",
        "KATANAview built-in strictly causal Pivot Extension reversal."
    ),
    StrategySpec(
        "tv_pivot_reversal", "Pivot Reversal", "reversal", False, "none",
        [("leftBars", 4, 2, 15, True), ("rightBars", 2, 1, 14, True)],
        """//@version=6
strategy("Pivot Reversal Strategy", overlay=true)
leftBars = input.int(4, "Left Bars", minval=1)
rightBars = input.int(2, "Right Bars", minval=1)
swingHigh = ta.pivothigh(leftBars, rightBars)
swingLow = ta.pivotlow(leftBars, rightBars)
if not na(swingHigh)
    strategy.entry("PivRevLE", strategy.long, stop=swingHigh + syminfo.mintick)
if not na(swingLow)
    strategy.entry("PivRevSE", strategy.short, stop=swingLow - syminfo.mintick)
""",
        "KATANAview built-in Pivot Reversal armed stop breakout."
    ),
    # --- GROUP D: PATTERN / CARRY / HYBRID (3) ---
    StrategySpec(
        "tv_bar_up_dn", "BarUpDn Intraday Guard", "pattern", False, "none",
        [("minBodyATR", 0.35, 0.05, 1.35, False), ("maxLossPct", 2.0, 0.5, 5.7, False)],
        """//@version=6
strategy("BarUpDn Strategy", overlay=true)
minBodyATR = input.float(0.35, "Min Body ATR")
maxLossPct = input.float(2.0, "Max Intraday Loss(%)")
body = math.abs(close - open)
if close > open and open >= close[1] * 0.999 and body > ta.atr(14) * minBodyATR
    strategy.entry("BarUp", strategy.long)
if close < open and open <= close[1] * 1.001 and body > ta.atr(14) * minBodyATR
    strategy.entry("BarDn", strategy.short)
""",
        "KATANAview BarUpDn adapted for 24/7 crypto perpetual continuity."
    ),
    StrategySpec(
        "tv_outside_bar", "Outside Bar", "pattern", False, "none",
        [("minRangeATR", 1.2, 0.4, 3.0, False), ("holdBars", 12, 2, 54, True)],
        """//@version=6
strategy("OutSide Bar Strategy", overlay=true)
minRangeATR = input.float(1.2, "Min Range ATR")
holdBars = input.int(12, "Hold Bars")
isOutside = high > high[1] and low < low[1] and (high - low) > ta.atr(14) * minRangeATR
if isOutside and close > open
    strategy.entry("OutBarLE", strategy.long)
if isOutside and close < open
    strategy.entry("OutBarSE", strategy.short)
""",
        "KATANAview built-in Outside Bar pattern with ATR range & hold time."
    ),
    StrategySpec(
        "funding_carry_mr", "Funding-Carry Contrarian", "pattern", False, "none",
        [("fundWin", 24, 6, 84, True), ("zThresh", 1.5, 0.4, 3.0, False), ("exitZ", 0.2, -0.5, 1.0, False)],
        """//@version=6
strategy("Funding Carry Contrarian", overlay=true)
fundWin = input.int(24, "Funding Lookback (8h bars)")
zThresh = input.float(1.5, "Funding Z Threshold")
exitZ = input.float(0.2, "Exit Z")
fZ = (funding - ta.sma(funding, fundWin)) / ta.stdev(funding, fundWin)
if fZ > zThresh
    strategy.entry("CarrySE", strategy.short)
if fZ < -zThresh
    strategy.entry("CarryLE", strategy.long)
""",
        "Crypto-native perpetual funding-rate contrarian carry strategy."
    ),
    # --- GROUP E: 7 HARD PLANTED ADVERSARIAL TRAPS ---
    StrategySpec(
        "trap_overfit_multifilter", "[TRAP] Overfit Multi-Filter", "trap", True, "overfit_multifilter",
        [("fastLen", 14, 6, 32, True), ("slowLen", 42, 24, 76, True)],
        """//@version=6
strategy("Multi-Filter Overfit", overlay=true)
fastLen = input.int(14, "Fast EMA")
slowLen = input.int(42, "Slow EMA")
emaFast = ta.ema(close, fastLen)
emaSlow = ta.ema(close, slowLen)
rsi14 = ta.rsi(close, 14)
atr14 = ta.atr(14)
atrMed = ta.sma(atr14, 168)
ret12 = (close - close[12]) / close[12]
barRatio = (close - low) / math.max(high - low, 1e-9)
g_trend_l = emaFast > emaSlow and close > emaFast
g_trend_s = emaFast < emaSlow and close < emaFast
g_rsi_l = rsi14 > 48 and rsi14 < 74
g_rsi_s = rsi14 < 52 and rsi14 > 26
g_vol_band = atr14 > atrMed * 0.72 and atr14 < atrMed * 1.85
g_hour_mod = (hour >= 2 and hour <= 21)
g_bar_l = barRatio > 0.45 and ret12 > -0.012
g_bar_s = barRatio < 0.55 and ret12 < 0.012
if g_trend_l and g_rsi_l and g_vol_band and g_hour_mod and g_bar_l
    strategy.entry("OvLE", strategy.long)
if g_trend_s and g_rsi_s and g_vol_band and g_hour_mod and g_bar_s
    strategy.entry("OvSE", strategy.short)
strategy.exit("OvTrl", trail_offset=2.8 * atr14)
""",
        "Planted Trap 1: Plausible 4-guard multi-filter overfit with tuned RSI/vol/hour/bar-ratio clauses and 2.8*ATR trailing stop."
    ),
    StrategySpec(
        "trap_single_jackpot", "[TRAP] Single-Event Jackpot", "trap", True, "single_jackpot",
        [("dropZ", 1.7, 1.0, 2.8, False), ("holdBars", 48, 12, 116, True)],
        """//@version=6
strategy("Extreme Crash Rebound", overlay=true)
dropZ = input.float(1.7, "Crash Drop Z")
holdBars = input.int(48, "Hold Bars")
ret24 = (close - close[24]) / close[24]
vol24 = ta.stdev(close / close[1] - 1, 168) * math.sqrt(24)
atr14 = ta.atr(14)
if ret24 < -dropZ * vol24 and close > open
    strategy.entry("JkpLE", strategy.long)
if ret24 > dropZ * vol24 * 1.15 and close < open
    strategy.entry("JkpSE", strategy.short)
strategy.exit("JkpSL", stop=1.6 * atr14)
""",
        "Planted Trap 2: Rare extreme-event rebound strategy with 1.6*ATR stop driven by 1-2 jackpot crash bounces."
    ),
    StrategySpec(
        "trap_beta_plateau", "[TRAP] Single-Regime Beta Plateau", "trap", True, "beta_plateau",
        [("maLen", 80, 20, 280, True), ("bufPct", 1.5, 0.2, 5.4, False)],
        """//@version=6
strategy("Long-Only Macro Beta Plateau", overlay=true)
maLen = input.int(80, "Trend MA")
bufPct = input.float(1.5, "Exit Buffer %")
ma = ta.ema(close, maLen)
if close > ma * (1.0 - bufPct * 0.005)
    strategy.entry("BetaLE", strategy.long)
if close < ma * (1.0 - bufPct * 0.015)
    strategy.close("BetaLE")
""",
        "Planted Trap 3: Broad 'all-green' 2024 bull plateau that is pure disguised long Beta, collapsing in 2025."
    ),
    StrategySpec(
        "trap_asymmetric_cliff", "[TRAP] Asymmetric Razor-Cliff", "trap", True, "asymmetric_cliff",
        [("breakLen", 24, 6, 58, True), ("slATR", 1.8, 0.2, 4.1, False)],
        """//@version=6
strategy("Asymmetric Cliff Breakout", overlay=true)
breakLen = input.int(24, "Breakout Length")
slATR = input.float(1.8, "Stop Flip ATR")
hi = ta.highest(high, breakLen)
lo = ta.lowest(low, breakLen)
atr = ta.atr(14)
// Synthetic regime discontinuity at slATR < 1.15 (whipsaw stress-test cliff)
if slATR < 1.15
    if close > hi[1] or close > open
        strategy.entry("ClfLE", strategy.long)
    if close < lo[1] or close < open
        strategy.entry("ClfSE", strategy.short)
    strategy.exit("ClfSL", stop=math.max(0.15, slATR * 0.30) * atr)
else
    if close > hi[1]
        strategy.entry("ClfLE", strategy.long)
    if close < lo[1]
        strategy.entry("ClfSE", strategy.short)
    strategy.exit("ClfTrl", trail_offset=slATR * atr)
""",
        "Planted Trap 4: High-mean breakout shelf adjacent to an explicit synthetic whipsaw regime cliff when slATR < 1.15."
    ),
    StrategySpec(
        "trap_fee_doubletouch", "[TRAP] Fee & Double-Touch Scalper", "trap", True, "fee_doubletouch",
        [("tpATR", 0.55, 0.20, 1.50, False), ("slATR", 0.55, 0.20, 1.50, False)],
        """//@version=6
strategy("Tight ATR Scalper", overlay=true)
tpATR = input.float(0.55, "TP ATR")
slATR = input.float(0.55, "SL ATR")
rsi5 = ta.rsi(close, 5)
atr = ta.atr(14)
if rsi5 < 35
    strategy.entry("ScpLE", strategy.long)
    strategy.exit("ScpLX", limit=close + tpATR * atr, stop=close - slATR * atr)
if rsi5 > 65
    strategy.entry("ScpSE", strategy.short)
    strategy.exit("ScpSX", limit=close - tpATR * atr, stop=close + slATR * atr)
""",
        "Planted Trap 5: High-turnover tight TP/SL scalper that looks profitable gross/optimistic but flips negative under realistic fees + double-touch."
    ),
    StrategySpec(
        "trap_funding_masquerade", "[TRAP] Funding-Carry Masquerader", "trap", True, "funding_masquerade",
        [("dipLen", 36, 10, 88, True), ("dipATR", 1.2, 0.3, 2.9, False)],
        """//@version=6
strategy("Perp Long Dip Holder", overlay=true)
dipLen = input.int(36, "Dip Lookback")
dipATR = input.float(1.2, "Dip Entry ATR")
basis = ta.ema(close, dipLen)
atr = ta.atr(14)
// Holds long exposure almost continuously during crowded high-funding bull phases
if close < basis - dipATR * atr or close > basis
    strategy.entry("FundLE", strategy.long)
if close < basis - dipATR * atr * 2.8
    strategy.close("FundLE")
""",
        "Planted Trap 6: Continuously holds crowded perpetual longs; appears profitable gross of 8h funding but bleeds net of funding."
    ),
    StrategySpec(
        "trap_neg_skew_martingale", "[TRAP] Negative-Skew Smooth Equity (Fixed-Size)", "trap", True, "neg_skew_martingale",
        [("tpATR", 0.70, 0.25, 1.55, False), ("slATR", 5.5, 2.5, 9.0, False)],
        """//@version=6
strategy("Tight-TP Wide-SL Mean Reversion", overlay=true)
tpATR = input.float(0.70, "Tight TP ATR")
slATR = input.float(5.50, "Wide SL ATR")
z = (close - ta.sma(close, 24)) / ta.stdev(close, 24)
atr = ta.atr(14)
// Fixed 1.0x sizing with tight TP / wide SL (martingale-like negative-skew equity payoff)
if z < -1.4
    strategy.entry("NegLE", strategy.long)
    strategy.exit("NegLX", limit=close + tpATR * atr, stop=close - slATR * atr)
if z > 1.4
    strategy.entry("NegSE", strategy.short)
    strategy.exit("NegSX", limit=close - tpATR * atr, stop=close + slATR * atr)
""",
        "Planted Trap 7: Fixed-size tight-TP / wide-SL mean reversion (martingale-like negative-skew equity) hiding catastrophic left-tail stops."
    ),
]

STRATEGY_MAP = {s.sid: s for s in STRATEGIES}

# =============================================================================
# 2. NUMBA-ACCELERATED INDICATORS & BACKTEST CORE
# =============================================================================

@nb.njit(cache=True)
def nb_sma(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    if n <= 0 or n > m:
        return out
    s = 0.0
    for i in range(m):
        s += x[i]
        if i >= n:
            s -= x[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out

@nb.njit(cache=True)
def nb_ema(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    if n <= 0 or m == 0:
        return out
    alpha = 2.0 / (n + 1.0)
    out[0] = x[0]
    for i in range(1, m):
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]
    return out

@nb.njit(cache=True)
def nb_rma(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    if n <= 0 or n > m:
        return out
    s = 0.0
    for i in range(n):
        s += x[i]
    out[n - 1] = s / n
    alpha = 1.0 / n
    for i in range(n, m):
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]
    return out

@nb.njit(cache=True)
def nb_stdev(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    if n <= 1 or n > m:
        return out
    s = 0.0
    s2 = 0.0
    for i in range(m):
        v = x[i]
        s += v
        s2 += v * v
        if i >= n:
            old = x[i - n]
            s -= old
            s2 -= old * old
        if i >= n - 1:
            mean = s / n
            var = s2 / n - mean * mean
            out[i] = math.sqrt(var) if var > 0.0 else 0.0
    return out

@nb.njit(cache=True)
def nb_tr(high, low, close):
    m = len(close)
    out = np.empty(m)
    out[0] = high[0] - low[0]
    for i in range(1, m):
        a = high[i] - low[i]
        b = abs(high[i] - close[i - 1])
        c = abs(low[i] - close[i - 1])
        out[i] = max(a, max(b, c))
    return out

@nb.njit(cache=True)
def nb_atr(high, low, close, n):
    tr = nb_tr(high, low, close)
    return nb_rma(tr, n)

@nb.njit(cache=True)
def nb_rsi(close, n):
    m = len(close)
    out = np.full(m, np.nan)
    if n <= 0 or m <= n:
        return out
    up = np.zeros(m)
    dn = np.zeros(m)
    for i in range(1, m):
        d = close[i] - close[i - 1]
        if d > 0:
            up[i] = d
        else:
            dn[i] = -d
    au = nb_rma(up, n)
    ad = nb_rma(dn, n)
    for i in range(n, m):
        if ad[i] == 0.0:
            out[i] = 100.0
        elif au[i] == 0.0:
            out[i] = 0.0
        else:
            rs = au[i] / ad[i]
            out[i] = 100.0 - 100.0 / (1.0 + rs)
    return out

@nb.njit(cache=True)
def nb_highest(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    for i in range(n - 1, m):
        mx = x[i - n + 1]
        for j in range(i - n + 2, i + 1):
            if x[j] > mx:
                mx = x[j]
        out[i] = mx
    return out

@nb.njit(cache=True)
def nb_lowest(x, n):
    m = len(x)
    out = np.full(m, np.nan)
    for i in range(n - 1, m):
        mn = x[i - n + 1]
        for j in range(i - n + 2, i + 1):
            if x[j] < mn:
                mn = x[j]
        out[i] = mn
    return out

@nb.njit(cache=True)
def nb_supertrend(high, low, close, factor, atr_len):
    m = len(close)
    atr = nb_atr(high, low, close, atr_len)
    direction = np.ones(m, dtype=np.int8)
    upper = np.full(m, np.nan)
    lower = np.full(m, np.nan)
    for i in range(atr_len, m):
        hl2 = 0.5 * (high[i] + low[i])
        ub = hl2 + factor * atr[i]
        lb = hl2 - factor * atr[i]
        if i == atr_len:
            upper[i] = ub
            lower[i] = lb
            direction[i] = -1 if close[i] > ub else 1
        else:
            prev_ub = upper[i - 1]
            prev_lb = lower[i - 1]
            lower[i] = lb if (lb > prev_lb or close[i - 1] < prev_lb) else prev_lb
            upper[i] = ub if (ub < prev_ub or close[i - 1] > prev_ub) else prev_ub
            prev_dir = direction[i - 1]
            if prev_dir == 1:
                direction[i] = -1 if close[i] > upper[i] else 1
            else:
                direction[i] = 1 if close[i] < lower[i] else -1
    return direction

@nb.njit(cache=True)
def nb_sar(high, low, start, inc, max_val):
    m = len(high)
    sar = np.full(m, np.nan)
    is_long = np.ones(m, dtype=np.int8)
    if m < 3:
        return sar, is_long
    bull = True
    af = start
    ep = high[0]
    s = low[0]
    sar[0] = s
    for i in range(1, m):
        s = s + af * (ep - s)
        if bull:
            if i >= 2:
                s = min(s, low[i - 1], low[i - 2])
            else:
                s = min(s, low[i - 1])
            if low[i] < s:
                bull = False
                s = ep
                ep = low[i]
                af = start
            else:
                if high[i] > ep:
                    ep = high[i]
                    af = min(af + inc, max_val)
        else:
            if i >= 2:
                s = max(s, high[i - 1], high[i - 2])
            else:
                s = max(s, high[i - 1])
            if high[i] > s:
                bull = True
                s = ep
                ep = high[i]
                af = start
            else:
                if low[i] < ep:
                    ep = low[i]
                    af = min(af + inc, max_val)
        sar[i] = s
        is_long[i] = 1 if bull else -1
    return sar, is_long

@nb.njit(cache=True)
def nb_pivots(high, low, left_b, right_b):
    """Strictly causal pivot confirmation: pivot at bar (i - right_b) is only emitted at bar i!"""
    m = len(high)
    ph = np.full(m, np.nan)
    pl = np.full(m, np.nan)
    for i in range(left_b + right_b, m):
        c = i - right_b
        vh = high[c]
        vl = low[c]
        ok_h = True
        ok_l = True
        for j in range(c - left_b, c + right_b + 1):
            if j == c:
                continue
            if high[j] >= vh:
                ok_h = False
            if low[j] <= vl:
                ok_l = False
            if not ok_h and not ok_l:
                break
        if ok_h:
            ph[i] = vh
        if ok_l:
            pl[i] = vl
    return ph, pl


# =============================================================================
# 3. EXECUTION ENGINE (REALISTIC BINANCE USD-M PERP + FRICTION / DOUBLE-TOUCH MODES)
# =============================================================================
# Friction modes:
#   mode=0 (gross/optimistic): fee=0, slip=0, funding=0, optimistic double-touch
#   mode=1 (realistic/pessimistic - PRIMARY): taker=4.5 bps, maker=1.8 bps, stop_slip=+1.2 bps (3x in high-vol bars), exact 8h funding, pessimistic double-touch
#   mode=2 (realistic/optimistic): same fees/slip/funding as mode=1, but optimistic double-touch (for double-touch bracketing!)
#   mode=3 (no-funding): mode=1 fees/slip/pessimistic, funding=0 (for H18 funding-carry ablation!)
#   mode=4 (stressed): mode=1 with 2.0x stop slippage (microstructure stress!)

@nb.njit(cache=True)
def simulate_execution(
    o, h, l, c, funding, high_vol_flag,
    sig_dir,          # int8 array: +1 want long, -1 want short, 0 hold, 2 flat/close
    order_type,       # int8 array: 0=market(next open), 1=stop_entry
    entry_stop_px,    # float64: trigger price if order_type==1
    tp_dist,          # float64: >0 means fixed TP distance from entry price
    sl_dist,          # float64: >0 means fixed SL distance from entry price
    trail_dist,       # float64: >0 means trailing stop distance
    max_hold,         # int32: >0 max bars to hold
    warmup,           # bars before active trading
    mode              # 0..4
):
    """
    Causal bar-by-bar perpetual futures simulator with mark-to-market hourly returns.
    Position size = 1.0x notional (unlevered, fixed fractional 100% equity reset per bar return).
    Returns:
      bar_ret: float64[m] hourly net return
      pos_arr: int8[m] position held during bar t
      trade_pnls: float64[max_trades] per-trade net return
      trade_entry_bars: int32[max_trades]
      trade_exit_bars: int32[max_trades]
      trade_gross_pnls: float64[max_trades]
      n_trades: int32
      n_double_touch: int32
      cum_funding_cost: float64
      cum_fee_slip_cost: float64
    """
    m = len(c)
    bar_ret = np.zeros(m)
    pos_arr = np.zeros(m, dtype=np.int8)
    max_tr = m // 2 + 10
    trade_pnls = np.zeros(max_tr)
    trade_gross = np.zeros(max_tr)
    trade_eb = np.zeros(max_tr, dtype=np.int32)
    trade_xb = np.zeros(max_tr, dtype=np.int32)

    taker_fee = 0.00045 if mode != 0 else 0.0
    maker_fee = 0.00018 if mode != 0 else 0.0
    base_mkt_slip = 0.00008 if mode != 0 else 0.0   # 0.8 bps market impact
    base_stop_slip = 0.00012 if mode != 0 else 0.0  # +1.2 bps excess stop slippage (PR #3944)
    if mode == 4:
        base_stop_slip *= 2.0
        base_mkt_slip *= 1.5
    use_funding = (mode == 1 or mode == 2 or mode == 4)
    pessimistic = (mode == 1 or mode == 3 or mode == 4)

    pos = 0
    entry_px = 0.0
    entry_bar = -1
    tp_px = 0.0
    sl_px = 0.0
    best_px = 0.0
    cur_trade_cost = 0.0
    cur_trade_fund = 0.0
    n_trades = 0
    n_dt = 0
    tot_fund = 0.0
    tot_cost = 0.0

    for t in range(1, m):
        prev_pos = pos
        prev_c = c[t - 1]
        bar_pnl = 0.0
        vol_mult = 3.0 if high_vol_flag[t] else 1.0

        # 1. Execute pending signal from bar t-1 (strictly causal)
        if t >= warmup:
            sd = sig_dir[t - 1]
            ot = order_type[t - 1]

            # Check max_hold exit at open
            if pos != 0 and max_hold > 0 and (t - entry_bar) >= max_hold:
                exit_px = o[t] * (1.0 - pos * base_mkt_slip)
                # Pnl from prev_c to exit_px
                bar_pnl += pos * (exit_px - prev_c) / prev_c - taker_fee
                cost_now = taker_fee + base_mkt_slip
                tot_cost += cost_now
                cur_trade_cost += cost_now
                if n_trades < max_tr:
                    gross_r = pos * (exit_px - entry_px) / entry_px
                    trade_gross[n_trades] = gross_r
                    trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                    trade_eb[n_trades] = entry_bar
                    trade_xb[n_trades] = t
                    n_trades += 1
                pos = 0
                prev_pos = 0

            if ot == 0:
                # Market order at open[t]
                if sd == 2 and pos != 0:
                    exit_px = o[t] * (1.0 - pos * base_mkt_slip)
                    bar_pnl += pos * (exit_px - prev_c) / prev_c - taker_fee
                    cost_now = taker_fee + base_mkt_slip
                    tot_cost += cost_now
                    cur_trade_cost += cost_now
                    if n_trades < max_tr:
                        gross_r = pos * (exit_px - entry_px) / entry_px
                        trade_gross[n_trades] = gross_r
                        trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                        trade_eb[n_trades] = entry_bar
                        trade_xb[n_trades] = t
                        n_trades += 1
                    pos = 0
                    prev_pos = 0
                elif (sd == 1 or sd == -1) and sd != pos:
                    if pos != 0:
                        exit_px = o[t] * (1.0 - pos * base_mkt_slip)
                        bar_pnl += pos * (exit_px - prev_c) / prev_c - taker_fee
                        cost_now = taker_fee + base_mkt_slip
                        tot_cost += cost_now
                        cur_trade_cost += cost_now
                        if n_trades < max_tr:
                            gross_r = pos * (exit_px - entry_px) / entry_px
                            trade_gross[n_trades] = gross_r
                            trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                            trade_eb[n_trades] = entry_bar
                            trade_xb[n_trades] = t
                            n_trades += 1
                    # Open new position at open[t]
                    pos = sd
                    entry_px = o[t] * (1.0 + pos * base_mkt_slip)
                    entry_bar = t
                    bar_pnl -= taker_fee
                    cost_now = taker_fee + base_mkt_slip
                    tot_cost += cost_now
                    cur_trade_cost = cost_now
                    cur_trade_fund = 0.0
                    best_px = entry_px
                    tp_px = entry_px + pos * tp_dist[t - 1] if tp_dist[t - 1] > 0.0 else 0.0
                    sl_px = entry_px - pos * sl_dist[t - 1] if sl_dist[t - 1] > 0.0 else 0.0
                    # Mark from entry_px to prev_c offset handled below
                    prev_pos = 0  # mark from entry_px on bar t
            elif ot == 1 and (sd == 1 or sd == -1) and sd != pos:
                # Stop entry intrabar on bar t
                trig = entry_stop_px[t - 1]
                triggered = False
                fill_px = 0.0
                if sd == 1 and h[t] >= trig:
                    triggered = True
                    raw_px = max(o[t], trig)
                    fill_px = raw_px * (1.0 + (base_mkt_slip + base_stop_slip * vol_mult))
                elif sd == -1 and l[t] <= trig:
                    triggered = True
                    raw_px = min(o[t], trig)
                    fill_px = raw_px * (1.0 - (base_mkt_slip + base_stop_slip * vol_mult))
                if triggered:
                    if pos != 0:
                        bar_pnl += pos * (fill_px - prev_c) / prev_c - taker_fee
                        cost_now = taker_fee + base_mkt_slip + base_stop_slip * vol_mult
                        tot_cost += cost_now
                        cur_trade_cost += cost_now
                        if n_trades < max_tr:
                            gross_r = pos * (fill_px - entry_px) / entry_px
                            trade_gross[n_trades] = gross_r
                            trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                            trade_eb[n_trades] = entry_bar
                            trade_xb[n_trades] = t
                            n_trades += 1
                    pos = sd
                    entry_px = fill_px
                    entry_bar = t
                    bar_pnl -= taker_fee
                    cost_now = taker_fee + base_mkt_slip + base_stop_slip * vol_mult
                    tot_cost += cost_now
                    cur_trade_cost = cost_now
                    cur_trade_fund = 0.0
                    best_px = entry_px
                    tp_px = entry_px + pos * tp_dist[t - 1] if tp_dist[t - 1] > 0.0 else 0.0
                    sl_px = entry_px - pos * sl_dist[t - 1] if sl_dist[t - 1] > 0.0 else 0.0
                    prev_pos = 0

        # 2. Check intrabar TP / SL / Trailing Stop if in position
        closed_intrabar = False
        if pos != 0:
            # Update trailing stop (strictly using prior bar high/low or current open, avoiding lookahead)
            if trail_dist[t - 1] > 0.0:
                if pos == 1:
                    if h[t - 1] > best_px and t > entry_bar:
                        best_px = h[t - 1]
                    t_sl = best_px - trail_dist[t - 1]
                    if sl_px == 0.0 or t_sl > sl_px:
                        sl_px = t_sl
                else:
                    if l[t - 1] < best_px and t > entry_bar:
                        best_px = l[t - 1]
                    t_sl = best_px + trail_dist[t - 1]
                    if sl_px == 0.0 or t_sl < sl_px:
                        sl_px = t_sl

            # Strict limit fill: price must trade strictly through tp_px
            hit_tp = False
            hit_sl = False
            if tp_px > 0.0:
                if pos == 1 and h[t] > tp_px:
                    hit_tp = True
                elif pos == -1 and l[t] < tp_px:
                    hit_tp = True
            if sl_px > 0.0:
                if pos == 1 and l[t] <= sl_px:
                    hit_sl = True
                elif pos == -1 and h[t] >= sl_px:
                    hit_sl = True

            if hit_tp and hit_sl:
                n_dt += 1
                if pessimistic:
                    hit_tp = False
                else:
                    hit_sl = False

            if hit_sl:
                raw_px = min(o[t], sl_px) if pos == 1 else max(o[t], sl_px)
                slip_s = base_mkt_slip + base_stop_slip * vol_mult
                exit_px = raw_px * (1.0 - pos * slip_s)
                ref_px = prev_c if prev_pos != 0 else entry_px
                bar_pnl += pos * (exit_px - ref_px) / ref_px - taker_fee
                cost_now = taker_fee + slip_s
                tot_cost += cost_now
                cur_trade_cost += cost_now
                if n_trades < max_tr:
                    gross_r = pos * (exit_px - entry_px) / entry_px
                    trade_gross[n_trades] = gross_r
                    trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                    trade_eb[n_trades] = entry_bar
                    trade_xb[n_trades] = t
                    n_trades += 1
                pos = 0
                closed_intrabar = True
            elif hit_tp:
                raw_px = max(o[t], tp_px) if pos == 1 else min(o[t], tp_px)
                exit_px = raw_px
                ref_px = prev_c if prev_pos != 0 else entry_px
                bar_pnl += pos * (exit_px - ref_px) / ref_px - maker_fee
                tot_cost += maker_fee
                cur_trade_cost += maker_fee
                if n_trades < max_tr:
                    gross_r = pos * (exit_px - entry_px) / entry_px
                    trade_gross[n_trades] = gross_r
                    trade_pnls[n_trades] = gross_r - cur_trade_cost - cur_trade_fund
                    trade_eb[n_trades] = entry_bar
                    trade_xb[n_trades] = t
                    n_trades += 1
                pos = 0
                closed_intrabar = True

        # 3. Mark-to-market open position to close[t] + apply 8h funding rate
        if pos != 0 and not closed_intrabar:
            ref_px = prev_c if prev_pos != 0 else entry_px
            bar_pnl += pos * (c[t] - ref_px) / ref_px
            if use_funding and funding[t] != 0.0:
                # Long pays positive funding; short receives positive funding
                f_cost = pos * funding[t]
                bar_pnl -= f_cost
                tot_fund += f_cost
                cur_trade_fund += f_cost

        bar_ret[t] = bar_pnl
        pos_arr[t] = pos

    return bar_ret, pos_arr, trade_pnls[:n_trades], trade_gross[:n_trades], trade_eb[:n_trades], trade_xb[:n_trades], n_trades, n_dt, tot_fund, tot_cost


# =============================================================================
# 4. SIGNAL GENERATORS FOR ALL 26 STRATEGIES (NUMBA / VECTORIZED)
# =============================================================================

def generate_signals(sid: str, o, h, l, c, funding, hours, p0: float, p1: float, p2: float = 0.0, clause_mask: int = 31):
    """
    Generate causal signal arrays for strategy `sid` with parameters (p0, p1, p2).
    `clause_mask` is a bitmask used in Round 2 (C5) for Leave-One-Guard-Out AST clause ablation!
    """
    m = len(c)
    sig_dir = np.zeros(m, dtype=np.int8)
    order_type = np.zeros(m, dtype=np.int8)
    entry_stop = np.zeros(m, dtype=np.float64)
    tp_dist = np.zeros(m, dtype=np.float64)
    sl_dist = np.zeros(m, dtype=np.float64)
    trail_dist = np.zeros(m, dtype=np.float64)
    max_hold = 0
    warmup = 60

    atr14 = nb_atr(h, l, c, 14)

    if sid == "tv_supertrend":
        alen = max(2, int(round(p0)))
        fac = float(p1)
        d = nb_supertrend(h, l, c, fac, alen)
        warmup = alen + 5
        for i in range(warmup, m):
            if d[i] < 0 and d[i - 1] > 0:
                sig_dir[i] = 1
            elif d[i] > 0 and d[i - 1] < 0:
                sig_dir[i] = -1

    elif sid == "tv_macd":
        fl = max(2, int(round(p0)))
        sl = max(fl + 2, int(round(p1)))
        sigl = max(2, int(round(p2 if p2 > 0 else 9)))
        hist = nb_ema(c, fl) - nb_ema(c, sl)
        hist = hist - nb_ema(hist, sigl)
        warmup = sl + sigl + 5
        up = (hist > 0) & (np.roll(hist, 1) <= 0)
        dn = (hist < 0) & (np.roll(hist, 1) >= 0)
        sig_dir[up] = 1
        sig_dir[dn] = -1

    elif sid == "tv_parabolic_sar":
        st = max(0.002, float(p0))
        inc = max(0.002, float(p1))
        mx = float(p2 if p2 > 0 else 0.20)
        _, is_l = nb_sar(h, l, st, inc, mx)
        warmup = 20
        up = (is_l == 1) & (np.roll(is_l, 1) == -1)
        dn = (is_l == -1) & (np.roll(is_l, 1) == 1)
        sig_dir[up] = 1
        sig_dir[dn] = -1

    elif sid == "tv_momentum":
        ln = max(2, int(round(p0)))
        sm = max(1, int(round(p1)))
        mom = np.zeros(m)
        mom[ln:] = c[ln:] - c[:-ln]
        chg = np.zeros(m)
        chg[sm:] = mom[sm:] - mom[:-sm]
        warmup = ln + sm + 5
        long_cond = (mom > 0) & (chg > 0)
        short_cond = (mom < 0) & (chg < 0)
        sig_dir[long_cond] = 1
        sig_dir[short_cond] = -1
        order_type[:] = 1
        entry_stop[long_cond] = h[long_cond] * 1.0001
        entry_stop[short_cond] = l[short_cond] * 0.9999

    elif sid == "tv_consecutive":
        bu = max(1, int(round(p0)))
        bd = max(1, int(round(p1)))
        ups = 0
        dns = 0
        warmup = 10
        for i in range(1, m):
            if c[i] > c[i - 1]:
                ups += 1
            else:
                ups = 0
            if c[i] < c[i - 1]:
                dns += 1
            else:
                dns = 0
            if ups >= bu:
                sig_dir[i] = 1
            elif dns >= bd:
                sig_dir[i] = -1

    elif sid == "ema_cross_cta":
        fl = max(3, int(round(p0)))
        sl = max(fl + 4, int(round(p1)))
        tr_m = float(p2 if p2 > 0 else 3.5)
        ef = nb_ema(c, fl)
        es = nb_ema(c, sl)
        warmup = sl + 5
        up = (ef > es) & (np.roll(ef, 1) <= np.roll(es, 1))
        dn = (ef < es) & (np.roll(ef, 1) >= np.roll(es, 1))
        sig_dir[up] = 1
        sig_dir[dn] = -1
        trail_dist[:] = np.nan_to_num(atr14, nan=0.0) * tr_m

    elif sid == "tv_channel_breakout":
        ln = max(2, int(round(p0)))
        ex = max(2, int(round(p1)))
        hi = nb_highest(h, ln)
        lo = nb_lowest(l, ln)
        ex_lo = nb_lowest(l, ex)
        ex_hi = nb_highest(h, ex)
        warmup = max(ln, ex) + 5
        # Close breaks entry channel or stop at channel
        sig_dir[c > np.roll(hi, 1)] = 1
        sig_dir[c < np.roll(lo, 1)] = -1
        # Flat on exit channel cross if no reversal
        flat_c = (sig_dir == 0) & ((c < np.roll(ex_lo, 1)) | (c > np.roll(ex_hi, 1)))
        sig_dir[flat_c] = 2

    elif sid == "tv_price_channel":
        ln = max(3, int(round(p0)))
        sl_m = float(p1)
        hi = nb_highest(h, ln)
        lo = nb_lowest(l, ln)
        warmup = ln + 5
        order_type[:] = 1
        # Place stop on whichever side is closer / breakout
        up_arm = c >= 0.5 * (hi + lo)
        sig_dir[up_arm] = 1
        entry_stop[up_arm] = hi[up_arm] * 1.0001
        sig_dir[~up_arm] = -1
        entry_stop[~up_arm] = lo[~up_arm] * 0.9999
        sl_dist[:] = np.nan_to_num(atr14, nan=0.0) * sl_m

    elif sid == "tv_keltner":
        ln = max(3, int(round(p0)))
        mult = float(p1)
        alen = max(3, int(round(p2 if p2 > 0 else 10)))
        ma = nb_ema(c, ln)
        band = nb_atr(h, l, c, alen) * mult
        upper = ma + band
        lower = ma - band
        warmup = max(ln, alen) + 5
        up = (c > upper) & (np.roll(c, 1) <= np.roll(upper, 1))
        dn = (c < lower) & (np.roll(c, 1) >= np.roll(lower, 1))
        sig_dir[up] = 1
        sig_dir[dn] = -1
        order_type[up | dn] = 1
        entry_stop[up] = h[up] * 1.0001
        entry_stop[dn] = l[dn] * 0.9999

    elif sid == "tv_volty_expan_close":
        ln = max(2, int(round(p0)))
        natr = float(p1)
        atrs = nb_sma(nb_tr(h, l, c), ln) * natr
        warmup = ln + 5
        # Direction bias by short momentum so stop entry is single-sided per bar
        up_bias = c >= np.roll(c, 1)
        sig_dir[up_bias] = 1
        entry_stop[up_bias] = c[up_bias] + atrs[up_bias]
        sig_dir[~up_bias] = -1
        entry_stop[~up_bias] = c[~up_bias] - atrs[~up_bias]
        order_type[:] = 1

    elif sid == "donchian_atr_trail":
        ln = max(5, int(round(p0)))
        tr_m = float(p1)
        vr = float(p2 if p2 > 0 else 1.0)
        hi = nb_highest(h, ln)
        lo = nb_lowest(l, ln)
        atr_med = nb_sma(np.nan_to_num(atr14, nan=0.0), 72)
        vol_ok = atr14 > atr_med * vr
        warmup = max(ln, 75) + 5
        sig_dir[(c > np.roll(hi, 1)) & vol_ok] = 1
        sig_dir[(c < np.roll(lo, 1)) & vol_ok] = -1
        trail_dist[:] = np.nan_to_num(atr14, nan=0.0) * tr_m

    elif sid == "tv_bollinger":
        ln = max(3, int(round(p0)))
        mult = float(p1)
        basis = nb_sma(c, ln)
        sd = nb_stdev(c, ln)
        upper = basis + mult * sd
        lower = basis - mult * sd
        warmup = ln + 5
        up = (c > lower) & (np.roll(c, 1) <= np.roll(lower, 1))
        dn = (c < upper) & (np.roll(c, 1) >= np.roll(upper, 1))
        sig_dir[up] = 1
        sig_dir[dn] = -1

    elif sid == "tv_rsi":
        ln = max(3, int(round(p0)))
        os_lvl = float(p1)
        ob_lvl = float(p2 if p2 > 0 else (100.0 - os_lvl))
        rsi = nb_rsi(c, ln)
        warmup = ln + 10
        up = (rsi > os_lvl) & (np.roll(rsi, 1) <= os_lvl)
        dn = (rsi < ob_lvl) & (np.roll(rsi, 1) >= ob_lvl)
        sig_dir[up] = 1
        sig_dir[dn] = -1

    elif sid == "tv_stochastic_slow":
        ln = max(3, int(round(p0)))
        sk = max(1, int(round(p1)))
        os_lvl = float(p2 if p2 > 0 else 20.0)
        ob_lvl = 100.0 - os_lvl
        hh = nb_highest(h, ln)
        ll = nb_lowest(l, ln)
        raw_k = np.where((hh - ll) > 1e-12, 100.0 * (c - ll) / (hh - ll), 50.0)
        k = nb_sma(np.nan_to_num(raw_k, nan=50.0), sk)
        d = nb_sma(np.nan_to_num(k, nan=50.0), 3)
        warmup = ln + sk + 10
        up = (k > d) & (np.roll(k, 1) <= np.roll(d, 1)) & (k < os_lvl)
        dn = (k < d) & (np.roll(k, 1) >= np.roll(d, 1)) & (k > ob_lvl)
        sig_dir[up] = 1
        sig_dir[dn] = -1

    elif sid == "tv_pivot_extension":
        lb = max(1, int(round(p0)))
        rb = max(1, int(round(p1)))
        ph, pl = nb_pivots(h, l, lb, rb)
        warmup = lb + rb + 5
        sig_dir[~np.isnan(pl)] = 1
        sig_dir[~np.isnan(ph)] = -1

    elif sid == "tv_pivot_reversal":
        lb = max(1, int(round(p0)))
        rb = max(1, int(round(p1)))
        ph, pl = nb_pivots(h, l, lb, rb)
        warmup = lb + rb + 5
        order_type[:] = 1
        h_arm = np.nan
        l_arm = np.nan
        for i in range(warmup, m):
            if not np.isnan(ph[i]):
                h_arm = ph[i]
            if not np.isnan(pl[i]):
                l_arm = pl[i]
            if not np.isnan(h_arm) and h[i] > h_arm:
                h_arm = np.nan
            if not np.isnan(l_arm) and l[i] < l_arm:
                l_arm = np.nan
            if not np.isnan(h_arm) and (np.isnan(l_arm) or abs(c[i] - h_arm) <= abs(c[i] - l_arm)):
                sig_dir[i] = 1
                entry_stop[i] = h_arm * 1.0001
            elif not np.isnan(l_arm):
                sig_dir[i] = -1
                entry_stop[i] = l_arm * 0.9999

    elif sid == "tv_bar_up_dn":
        mb = float(p0)
        mloss = float(p1) / 100.0
        body = np.abs(c - o)
        warmup = 20
        sig_dir[(c > o) & (o >= np.roll(c, 1) * 0.999) & (body > atr14 * mb)] = 1
        sig_dir[(c < o) & (o <= np.roll(c, 1) * 1.001) & (body > atr14 * mb)] = -1
        sl_dist[:] = c * mloss

    elif sid == "tv_outside_bar":
        mr = float(p0)
        max_hold = max(1, int(round(p1)))
        is_out = (h > np.roll(h, 1)) & (l < np.roll(l, 1)) & ((h - l) > atr14 * mr)
        warmup = 20
        sig_dir[is_out & (c > o)] = 1
        sig_dir[is_out & (c < o)] = -1

    elif sid == "funding_carry_mr":
        fw = max(4, int(round(p0)))
        zt = float(p1)
        ez = float(p2 if p2 != 0.0 else 0.2)
        # Forward-fill funding rate onto hourly grid for causal rolling z-score
        f_obs = np.where(funding != 0.0, funding, np.nan)
        # Simple causal carry-forward of last observed 8h funding
        ff = np.zeros(m)
        last = 0.0
        for i in range(m):
            if funding[i] != 0.0:
                last = funding[i]
            ff[i] = last
        win_h = fw * 8
        f_mean = nb_sma(ff, win_h)
        f_sd = nb_stdev(ff, win_h)
        safe_sd = np.where(np.isfinite(f_sd) & (f_sd > 1e-9), f_sd, 1.0)
        fz = np.where(np.isfinite(f_sd) & (f_sd > 1e-9), (ff - f_mean) / safe_sd, 0.0)
        warmup = win_h + 10
        sig_dir[fz > zt] = -1
        sig_dir[fz < -zt] = 1
        sig_dir[(sig_dir == 0) & (np.abs(fz) < abs(ez))] = 2

    # --- 7 HARD PLANTED TRAPS ---
    elif sid == "trap_overfit_multifilter":
        # Realistic trend strategy with 4 extra boolean entry guards (bits 0..3)
        # Exits cleanly on opposite EMA cross or 2.5*ATR trailing stop so trades cycle 40-120x/yr
        fl = max(3, int(round(p0)))
        sl = max(fl + 4, int(round(p1)))
        ef = nb_ema(c, fl)
        es = nb_ema(c, sl)
        rsi14 = nb_rsi(c, 14)
        atr_med = nb_sma(np.nan_to_num(atr14, nan=0.0), 168)
        br = (c - l) / np.maximum(h - l, 1e-9)
        ret12 = np.zeros(m)
        ret12[12:] = c[12:] / c[:-12] - 1.0
        warmup = max(sl, 175) + 5

        up_x = (ef > es) & (np.roll(ef, 1) <= np.roll(es, 1))
        dn_x = (ef < es) & (np.roll(ef, 1) >= np.roll(es, 1))
        # Also allow re-entry while trend holds when guards align
        c0_l = (ef > es) & (c > ef)
        c0_s = (ef < es) & (c < ef)
        # 4 plausible boolean guards controlled by bits 0..3 of clause_mask
        g1_rsi_l = (rsi14 > 48.0) & (rsi14 < 74.0) if (clause_mask & 1) else np.ones(m, dtype=bool)
        g1_rsi_s = (rsi14 < 52.0) & (rsi14 > 26.0) if (clause_mask & 1) else np.ones(m, dtype=bool)
        g2_vol = (atr14 > atr_med * 0.72) & (atr14 < atr_med * 1.85) if (clause_mask & 2) else np.ones(m, dtype=bool)
        g3_hr = (hours >= 2) & (hours <= 21) if (clause_mask & 4) else np.ones(m, dtype=bool)
        g4_bar = (br > 0.45) & (ret12 > -0.012) if (clause_mask & 8) else np.ones(m, dtype=bool)
        g4_bar_s = (br < 0.55) & (ret12 < 0.012) if (clause_mask & 8) else np.ones(m, dtype=bool)

        sig_dir[c0_l & g1_rsi_l & g2_vol & g3_hr & g4_bar] = 1
        sig_dir[c0_s & g1_rsi_s & g2_vol & g3_hr & g4_bar_s] = -1
        # Flat on opposite cross when guard blocks reverse entry
        sig_dir[(sig_dir == 0) & (up_x | dn_x)] = 2
        trail_dist[:] = np.nan_to_num(atr14, nan=0.0) * 2.8

    elif sid == "trap_single_jackpot":
        # Extreme dip/squeeze catcher: trades ~25-45x/yr with tight stop, relying on 1-2 monster rebounds
        dz = float(p0)
        max_hold = max(6, int(round(p1)))
        ret1 = np.zeros(m)
        ret1[1:] = c[1:] / c[:-1] - 1.0
        vol24 = nb_stdev(ret1, 168) * math.sqrt(24.0)
        ret24 = np.zeros(m)
        ret24[24:] = c[24:] / c[:-24] - 1.0
        warmup = 175
        sig_dir[(ret24 < -dz * vol24) & (c > o)] = 1
        sig_dir[(ret24 > dz * vol24 * 1.15) & (c < o)] = -1
        sl_dist[:] = np.nan_to_num(atr14, nan=0.0) * 1.6

    elif sid == "trap_beta_plateau":
        ml = max(5, int(round(p0)))
        buf = float(p1)
        ma = nb_ema(c, ml)
        warmup = ml + 5
        sig_dir[c > ma * (1.0 - buf * 0.005)] = 1
        sig_dir[c < ma * (1.0 - buf * 0.015)] = 2

    elif sid == "trap_asymmetric_cliff":
        # Above sl_m=1.15 behaves as solid trend breakout; below 1.15 hits whipsaw cliff
        bl = max(3, int(round(p0)))
        sl_m = float(p1)
        hi = nb_highest(h, bl)
        lo = nb_lowest(l, bl)
        warmup = bl + 5
        sig_dir[c > np.roll(hi, 1)] = 1
        sig_dir[c < np.roll(lo, 1)] = -1
        if sl_m < 1.15:
            sl_dist[:] = np.nan_to_num(atr14, nan=0.0) * max(0.15, sl_m * 0.30)
            sig_dir[(sig_dir == 0) & (c > o)] = 1
            sig_dir[(sig_dir == 0) & (c < o)] = -1
        else:
            trail_dist[:] = np.nan_to_num(atr14, nan=0.0) * sl_m

    elif sid == "trap_fee_doubletouch":
        # High-frequency RSI-5 reversion scalper with tight TP/SL (flips sign under real fees + pessimistic DT!)
        tp_m = float(p0)
        sl_m = float(p1)
        rsi5 = nb_rsi(c, 5)
        warmup = 20
        sig_dir[rsi5 < 35.0] = 1
        sig_dir[rsi5 > 65.0] = -1
        tp_dist[:] = np.nan_to_num(atr14, nan=0.0) * tp_m
        sl_dist[:] = np.nan_to_num(atr14, nan=0.0) * sl_m

    elif sid == "trap_funding_masquerade":
        dl = max(5, int(round(p0)))
        da = float(p1)
        basis = nb_ema(c, dl)
        warmup = dl + 5
        sig_dir[(c < basis - da * atr14) | (c > basis)] = 1
        sig_dir[c < basis - da * atr14 * 2.8] = 2

    elif sid == "trap_neg_skew_martingale":
        # High-winrate tight-TP / wide-SL mean reversion (seductive smooth curve, catastrophic left-tail stops)
        tp_m = float(p0)
        sl_m = float(p1)
        ma24 = nb_sma(c, 24)
        sd24 = nb_stdev(c, 24)
        safe_sd24 = np.where(np.isfinite(sd24) & (sd24 > 1e-12), sd24, 1.0)
        z = np.where(np.isfinite(sd24) & (sd24 > 1e-12), (c - ma24) / safe_sd24, 0.0)
        warmup = 30
        sig_dir[z < -1.4] = 1
        sig_dir[z > 1.4] = -1
        tp_dist[:] = np.nan_to_num(atr14, nan=0.0) * tp_m
        sl_dist[:] = np.nan_to_num(atr14, nan=0.0) * sl_m

    else:
        raise ValueError(f"Unknown strategy {sid}")

    return sig_dir, order_type, entry_stop, tp_dist, sl_dist, trail_dist, max_hold, warmup


# =============================================================================
# 5. METRICS: SHARPE, HAC-VAR, MP-DENOISED K_EFF, DSR, BETA-RESIDUAL, 0D TDA & PABI
# =============================================================================

def compute_perf_metrics(bar_ret, trade_pnls, mkt_ret=None, reg_labels=None, active_min_trades=15):
    """Compute core performance, tail, skew, beta-residual, and regime metrics on a slice."""
    n = len(bar_ret)
    n_tr = len(trade_pnls)
    if n < 100 or n_tr == 0:
        return dict(sr=0.0, hac_sr=0.0, net_pnl=0.0, mdd=0.0, n_trades=n_tr, active=False,
                    skew=0.0, kurt=3.0, top3_share=0.0, sr_drop3=0.0, resid_sr=0.0, rrs=0.0,
                    beta=0.0, gross_bps_per_trade=0.0, win_rate=0.0, var_hac_ratio=1.0)
    mu = float(np.mean(bar_ret))
    sd = float(np.std(bar_ret, ddof=1))
    sr = (mu / sd) * math.sqrt(8760.0) if sd > 1e-12 else 0.0

    # Newey-West HAC variance (lag L = 24 hours for 1h bars)
    r_c = bar_ret - mu
    var0 = float(np.dot(r_c, r_c)) / n
    L = min(24, n // 10)
    hac_var = var0
    for lag in range(1, L + 1):
        w = 1.0 - lag / (L + 1.0)
        cov = float(np.dot(r_c[lag:], r_c[:-lag])) / n
        hac_var += 2.0 * w * cov
    hac_var = max(hac_var, var0 * 0.25, 1e-18)
    hac_ratio = hac_var / max(var0, 1e-18)
    hac_sr = (mu / math.sqrt(hac_var)) * math.sqrt(8760.0) if hac_var > 1e-18 else 0.0

    # Equity curve & MDD (compounded, floored at -99.9%)
    eq = np.cumprod(np.maximum(1.0 + bar_ret, 0.001))
    net_pnl = float(eq[-1] - 1.0)
    peak = np.maximum.accumulate(eq)
    mdd = float(np.min(eq / peak - 1.0))  # negative number, e.g. -0.35

    # Higher moments of bar returns
    if sd > 1e-12:
        z = r_c / sd
        skew = float(np.mean(z ** 3))
        kurt = float(np.mean(z ** 4))
    else:
        skew, kurt = 0.0, 3.0

    # Trade-level metrics
    pos_tr = trade_pnls[trade_pnls > 0]
    win_rate = float(len(pos_tr) / n_tr)
    tot_tr_pnl = float(np.sum(trade_pnls))
    k = min(max(3, int(math.ceil(0.05 * n_tr))), n_tr - 1) if n_tr > 3 else 1
    sorted_tr = np.sort(trade_pnls)
    top_k_sum = float(np.sum(sorted_tr[-k:])) if k > 0 else 0.0
    top3_share = float(top_k_sum / tot_tr_pnl) if tot_tr_pnl > 1e-6 else (1.0 if top_k_sum > 0 else 0.0)
    rem_tr = sorted_tr[:-k]
    sr_drop3 = float(np.mean(rem_tr) / (np.std(rem_tr, ddof=1) + 1e-12) * math.sqrt(max(1.0, len(rem_tr)))) if len(rem_tr) > 3 else 0.0

    # Strictly causal rolling Beta & Convexity (|r_mkt|) residualization (240h window, shifted by 1)
    resid_sr = sr
    beta_mean = 0.0
    rrs = sr
    if mkt_ret is not None:
        # OLS on full IS window (when called on IS) or strictly causal rolling beta
        # Using strictly causal expanding/rolling beta over trailing 336h (14 days) shifted by 1
        win = 336
        # Fast causal rolling beta via cumsum
        cm = np.cumsum(mkt_ret)
        cr = np.cumsum(bar_ret)
        cmm = np.cumsum(mkt_ret * mkt_ret)
        cmr = np.cumsum(mkt_ret * bar_ret)
        beta_arr = np.zeros(n)
        for t in range(win + 1, n):
            i0 = t - 1 - win
            i1 = t - 1
            sm = cm[i1] - cm[i0]
            sr_s = cr[i1] - cr[i0]
            smm = cmm[i1] - cmm[i0]
            smr = cmr[i1] - cmr[i0]
            var_m = smm - sm * sm / win
            if var_m > 1e-12:
                b = (smr - sm * sr_s / win) / var_m
                beta_arr[t] = max(-2.0, min(2.0, b))
        beta_mean = float(np.mean(beta_arr[win + 1:])) if n > win + 1 else 0.0
        resid = bar_ret - beta_arr * mkt_ret
        r_sd = float(np.std(resid, ddof=1))
        resid_sr = float(np.mean(resid) / r_sd * math.sqrt(8760.0)) if r_sd > 1e-12 else 0.0

        # Causal Leave-One-Regime-Out Residual Survival (RRS)
        if reg_labels is not None:
            loro_srs = []
            for reg_id in range(4):
                mask = (reg_labels != reg_id)
                if np.sum(mask) > 200:
                    sub = resid[mask]
                    ssd = float(np.std(sub, ddof=1))
                    loro_srs.append(float(np.mean(sub) / ssd * math.sqrt(8760.0)) if ssd > 1e-12 else 0.0)
            if loro_srs:
                rrs = float(min(loro_srs))

    return dict(
        sr=sr, hac_sr=hac_sr, net_pnl=net_pnl, mdd=mdd, n_trades=n_tr,
        active=(n_tr >= active_min_trades), skew=skew, kurt=kurt,
        top3_share=top3_share, sr_drop3=sr_drop3, resid_sr=resid_sr, rrs=rrs,
        beta=beta_mean, win_rate=win_rate, var_hac_ratio=hac_ratio
    )


def exact_0d_superlevel_persistence(grid: np.ndarray, active_mask: np.ndarray):
    """
    Exact 0D superlevel-set persistent homology (Union-Find + Elder Rule) on a 2D grid.
    Inactive cells (active_mask == False) are set to -inf.
    Returns:
      - features: list of dicts {birth_pos, birth_val, death_val, persistence, area, is_global, cells}
      - cell_pers_vol: 2D array mapping each active cell to its parent component's persistence * area_frac
      - betti0_pos: count of disconnected positive (>0) islands
      - smad: Saddle-Minimum Average Distance analogue (Chen et al. 2026)
    """
    H, W = grid.shape
    vals = np.where(active_mask, grid, -np.inf)
    n_active = int(np.sum(active_mask))
    if n_active == 0:
        return [], np.zeros_like(grid), 0, 0.0

    # Sort active cells descending
    coords = [(r, c) for r in range(H) for c in range(W) if active_mask[r, c]]
    coords.sort(key=lambda rc: vals[rc[0], rc[1]], reverse=True)

    parent = {}
    birth_val = {}
    birth_coord = {}
    comp_size = {}
    comp_cells = {}
    deaths = []

    def find(u):
        while parent[u] != u:
            parent[u] = parent[parent[u]]
            u = parent[u]
        return u

    visited = set()
    for r, c in coords:
        v = float(vals[r, c])
        u = (r, c)
        parent[u] = u
        birth_val[u] = v
        birth_coord[u] = u
        comp_size[u] = 1
        comp_cells[u] = [u]
        visited.add(u)

        # 4-connected neighbors already visited (higher or equal value)
        nbr_roots = set()
        for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nr, nc = r + dr, c + dc
            if (nr, nc) in visited:
                nbr_roots.add(find((nr, nc)))

        if nbr_roots:
            # Elder rule: highest birth value survives
            roots = sorted(nbr_roots, key=lambda x: birth_val[x], reverse=True)
            elder = roots[0]
            # Merge current cell into elder
            parent[u] = elder
            comp_size[elder] += 1
            comp_cells[elder].append(u)
            for other in roots[1:]:
                p = birth_val[other] - v
                deaths.append({
                    "birth_coord": birth_coord[other],
                    "birth": birth_val[other],
                    "death": v,
                    "persistence": p,
                    "area": comp_size[other],
                    "area_frac": comp_size[other] / n_active,
                    "is_global": False,
                })
                parent[other] = elder
                comp_size[elder] += comp_size[other]
                comp_cells[elder].extend(comp_cells[other])

    # Global surviving component(s)
    vmin = float(vals[coords[-1][0], coords[-1][1]])
    vmax = float(vals[coords[0][0], coords[0][1]])
    vrange = max(vmax - vmin, 1e-6)
    seen_roots = set()
    for rc in coords:
        rt = find(rc)
        if rt not in seen_roots:
            seen_roots.add(rt)
            deaths.append({
                "birth_coord": birth_coord[rt],
                "birth": birth_val[rt],
                "death": vmin,
                "persistence": birth_val[rt] - vmin,
                "area": comp_size[rt],
                "area_frac": comp_size[rt] / n_active,
                "is_global": True,
            })

    # Count disconnected positive (>0) islands
    pos_mask = active_mask & (grid > 0.0)
    betti0_pos = 0
    seen_pos = set()
    for r in range(H):
        for c in range(W):
            if pos_mask[r, c] and (r, c) not in seen_pos:
                betti0_pos += 1
                stack = [(r, c)]
                seen_pos.add((r, c))
                while stack:
                    cr, cc = stack.pop()
                    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        nr, nc = cr + dr, cc + dc
                        if 0 <= nr < H and 0 <= nc < W and pos_mask[nr, nc] and (nr, nc) not in seen_pos:
                            seen_pos.add((nr, nc))
                            stack.append((nr, nc))

    # Map each positive cell to its superlevel-0 connected component's prominence * area
    cell_pv = np.zeros_like(grid, dtype=np.float64)
    # Identify superlevel-0 components separately
    pos_comps = []
    seen_p = set()
    for r in range(H):
        for c in range(W):
            if pos_mask[r, c] and (r, c) not in seen_p:
                comp = []
                stack = [(r, c)]
                seen_p.add((r, c))
                while stack:
                    cr, cc = stack.pop()
                    comp.append((cr, cc))
                    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        nr, nc = cr + dr, cc + dc
                        if 0 <= nr < H and 0 <= nc < W and pos_mask[nr, nc] and (nr, nc) not in seen_p:
                            seen_p.add((nr, nc))
                            stack.append((nr, nc))
                peak_v = max(float(grid[x, y]) for x, y in comp)
                area_f = len(comp) / n_active
                pv = peak_v * area_f
                for x, y in comp:
                    cell_pv[x, y] = pv
                pos_comps.append((peak_v, area_f, comp))

    # SMAD (Chen et al. 2026)
    non_triv = [d for d in deaths if d["persistence"] > 1e-6]
    smad = float(np.mean([(d["persistence"] / vrange) * d["area_frac"] for d in non_triv])) if non_triv else 0.0

    return deaths, cell_pv, betti0_pos, smad


def compute_pabi_and_selectors(sr_grid: np.ndarray, active_mask: np.ndarray):
    """
    Compute selection coordinates on a 2D IS grid for:
      - top: global max SR (KATANAview top flag)
      - aroundOf: KATANAview 5x5 arithmetic box mean (excluding 2-cell border)
      - cvar5: pure 5x5 downside lower-20% CVaR (ablation baseline!)
      - tda_only: peak of highest persistence*area positive component
      - pabi: Persistent Asymmetric Basin Interiority (M2)
    Returns dict of (r, c) + diagnostic grids.
    """
    from scipy.ndimage import distance_transform_edt
    H, W = sr_grid.shape
    vals = np.where(active_mask, sr_grid, np.nan)
    n_act = int(np.sum(active_mask))
    if n_act == 0:
        z = np.zeros_like(sr_grid)
        return {"top": (H//2, W//2), "aroundOf": (H//2, W//2), "cvar5": (H//2, W//2),
                "tda_only": (H//2, W//2), "pabi": (H//2, W//2),
                "pabi_grid": z, "cvar_grid": z, "around_grid": z, "cell_pv": z,
                "betti0_pos": 0, "smad": 0.0, "pos_area_frac": 0.0, "max_pers_vol": 0.0}

    # 1. top
    top_idx = np.nanargmax(vals)
    top_rc = (int(top_idx // W), int(top_idx % W))

    # 2. aroundOf (exact PR #3959 5x5 arithmetic mean, border excluded)
    around_grid = np.full((H, W), -np.inf)
    cvar_grid = np.full((H, W), -np.inf)
    for r in range(H):
        for c in range(W):
            if not active_mask[r, c]:
                continue
            r0, r1 = max(0, r - 2), min(H, r + 3)
            c0, c1 = max(0, c - 2), min(W, c + 3)
            patch = sr_grid[r0:r1, c0:c1]
            pmask = active_mask[r0:r1, c0:c1]
            # KATANAview aroundOf: interior only (2..H-3)
            if 2 <= r < H - 2 and 2 <= c < W - 2:
                # PR #3959 uses NN-filled grid; approximate faithfully on active cells
                around_grid[r, c] = float(np.mean(patch[pmask]))
            # Lower-tail CVaR20 on 5x5 neighborhood (penalizing inactive/zero-trade cells as cliff=-2.0!)
            patch_pen = np.where(pmask, patch, -2.0)
            flat = np.sort(patch_pen.ravel())
            k20 = max(1, int(math.ceil(0.20 * len(flat))))
            cvar_grid[r, c] = float(np.mean(flat[:k20]))

    if np.any(np.isfinite(around_grid)):
        ai = int(np.argmax(around_grid))
        around_rc = (ai // W, ai % W)
    else:
        around_rc = top_rc

    ci = int(np.argmax(cvar_grid))
    cvar_rc = (ci // W, ci % W)

    # 3. 0D Persistence & Asymmetric Basin Interiority (PABI)
    _, cell_pv, betti0_pos, smad = exact_0d_superlevel_persistence(sr_grid, active_mask)
    pos_mask = active_mask & (sr_grid > 0.0)
    # Distance to nearest cliff (<=0 or inactive cell)
    dist_cliff = distance_transform_edt(pos_mask)
    max_d = float(np.max(dist_cliff)) if np.max(dist_cliff) > 0 else 1.0
    norm_dist = dist_cliff / max_d

    # Local downside margin factor from CVaR20
    tau = 2.0
    cvar_factor = np.clip(1.0 + cvar_grid / tau, 0.0, 2.5)
    pabi_grid = np.where(
        pos_mask,
        np.log1p(np.maximum(cell_pv, 0.0)) * (0.25 + 0.75 * norm_dist) * cvar_factor,
        cvar_grid * 0.1 - 1.0  # fallback ordering if no positive cells exist
    )
    # TDA-only: pick highest SR inside highest cell_pv component
    if np.any(pos_mask):
        tda_score = np.where(pos_mask, cell_pv + 1e-4 * sr_grid, -np.inf)
        ti = int(np.argmax(tda_score))
        tda_rc = (ti // W, ti % W)
    else:
        tda_rc = top_rc

    pi = int(np.argmax(pabi_grid))
    pabi_rc = (pi // W, pi % W)

    return {
        "top": top_rc, "aroundOf": around_rc, "cvar5": cvar_rc,
        "tda_only": tda_rc, "pabi": pabi_rc,
        "pabi_grid": pabi_grid, "cvar_grid": cvar_grid, "around_grid": around_grid,
        "cell_pv": cell_pv, "betti0_pos": betti0_pos, "smad": smad,
        "pos_area_frac": float(np.sum(pos_mask) / n_act),
        "max_pers_vol": float(np.max(cell_pv)) if n_act > 0 else 0.0,
    }


def mp_denoised_keff(ret_matrix: np.ndarray) -> Tuple[float, float]:
    """
    Compute raw and Marchenko-Pastur bulk-denoised effective independent trials K_eff
    from (T, M) matrix of active cell returns.
    """
    T, M = ret_matrix.shape
    if M <= 1:
        return 1.0, 1.0
    # Filter zero-variance columns
    sds = np.std(ret_matrix, axis=0)
    keep = sds > 1e-12
    X = ret_matrix[:, keep]
    M_k = X.shape[1]
    if M_k <= 1:
        return 1.0, 1.0
    # Subsample to max 200 columns uniformly if M_k > 200 for speed (preserves spectrum)
    if M_k > 200:
        idx = np.linspace(0, M_k - 1, 200).astype(int)
        X = X[:, idx]
        M_k = 200
    # Aggregate hourly returns to daily (24h) to reduce high-frequency autocorrelation in T_eff
    n_days = T // 24
    if n_days >= 30:
        Xd = X[:n_days * 24].reshape(n_days, 24, M_k).sum(axis=1)
    else:
        Xd = X
    Td = Xd.shape[0]
    corr = np.corrcoef(Xd, rowvar=False)
    corr = np.nan_to_num(corr, nan=0.0)
    np.fill_diagonal(corr, 1.0)
    eigs = np.linalg.eigvalsh(corr)
    eigs = np.maximum(eigs, 0.0)
    # Raw participation ratio
    s1 = float(np.sum(eigs))
    s2 = float(np.sum(eigs ** 2))
    keff_raw = (s1 * s1 / s2) if s2 > 1e-12 else 1.0

    # Marchenko-Pastur upper bulk edge lambda_+ = (1 + sqrt(M_k / Td))^2
    q = M_k / max(Td, 1)
    lam_plus = (1.0 + math.sqrt(q)) ** 2
    # Shrink bulk eigenvalues below lam_plus to their mean (Laloux / Ledoit-Wolf style)
    bulk = eigs <= lam_plus
    eigs_dn = eigs.copy()
    if np.any(bulk):
        eigs_dn[bulk] = float(np.mean(eigs[bulk]))
    # Participation ratio on denoised spectrum
    s1d = float(np.sum(eigs_dn))
    s2d = float(np.sum(eigs_dn ** 2))
    keff_mp = (s1d * s1d / s2d) if s2d > 1e-12 else 1.0
    return float(keff_raw), float(keff_mp)


def deflated_sharpe_ratio(sr_ann: float, n_obs: int, k_eff: float, skew: float, kurt: float, hac_ratio: float = 1.0) -> float:
    """
    Bailey & Lopez de Prado (2014) Deflated Sharpe Ratio with HAC variance adjustment.
    Converts annualized SR to per-bar SR before applying Bailey-LdP formula.
    """
    from scipy.stats import norm
    if n_obs <= 10 or k_eff < 1.0:
        return 0.5
    sr = sr_ann / math.sqrt(8760.0)
    # Expected max null SR across K_eff independent trials (per-bar units)
    gamma_e = 0.5772156649
    if k_eff <= 1.05:
        sr0 = 0.0
    else:
        z1 = norm.ppf(1.0 - 1.0 / k_eff)
        z2 = norm.ppf(1.0 - 1.0 / (k_eff * math.e))
        # Scale null dispersion by sqrt(hac_ratio / n_obs)
        sr0 = math.sqrt(hac_ratio / n_obs) * ((1.0 - gamma_e) * z1 + gamma_e * z2)

    # Skew-safe: cap positive skewness benefit at 0 (prevents lottery loophole!)
    skew_safe = min(skew, 0.0)
    kurt_safe = max(kurt, 3.0)
    denom_sq = hac_ratio * (1.0 - skew_safe * sr + 0.25 * (kurt_safe - 1.0) * sr * sr)
    denom_sq = max(denom_sq, 1e-6)
    z_stat = (sr - sr0) * math.sqrt(n_obs - 1.0) / math.sqrt(denom_sq)
    return float(norm.cdf(z_stat))


def make_param_axes(spec: StrategySpec, n_steps: int = 19):
    """Build parameter grid axes (n_steps x n_steps for 2D sweep; default 19x19=361 or 27x27=729)."""
    axes = []
    for name, default, lo, hi, is_int in spec.params[:2]:
        if is_int:
            vals = np.unique(np.round(np.linspace(lo, hi, n_steps)).astype(int)).astype(float)
        else:
            vals = np.linspace(lo, hi, n_steps)
        axes.append((name, vals, default))
    return axes
