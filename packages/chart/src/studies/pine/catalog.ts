// SPDX-License-Identifier: AGPL-3.0-only
import * as adr from './vendor/standard/adr'
import * as adrBars from './vendor/standard/adr-bars'
import * as adx from './vendor/standard/adx'
import * as alma from './vendor/standard/alma'
import * as aroon from './vendor/standard/aroon'
import * as aroonOscillator from './vendor/standard/aroon-oscillator'
import * as atr from './vendor/standard/atr'
import * as autoKeyLevels from './vendor/standard/auto-key-levels'
import * as autoTrendDetector from './vendor/standard/auto-trend-detector'
import * as awesomeOscillator from './vendor/standard/awesome-oscillator'
import * as bb from './vendor/standard/bb'
import * as bbBandwidth from './vendor/standard/bb-bandwidth'
import * as bbPercentB from './vendor/standard/bb-percent-b'
import * as bbtrend from './vendor/standard/bbtrend'
import * as bollingerBars from './vendor/standard/bollinger-bars'
import * as bop from './vendor/standard/bop'
import * as bullBearPower from './vendor/standard/bull-bear-power'
import * as cci from './vendor/standard/cci'
import * as chaikinMf from './vendor/standard/chaikin-mf'
import * as chaikinOscillator from './vendor/standard/chaikin-oscillator'
import * as chandeKrollStop from './vendor/standard/chande-kroll-stop'
import * as chandeMo from './vendor/standard/chande-mo'
import * as chopZone from './vendor/standard/chop-zone'
import * as choppiness from './vendor/standard/choppiness'
import * as connorsRsi from './vendor/standard/connors-rsi'
import * as coppockCurve from './vendor/standard/coppock-curve'
import * as cumulativeVolumeDelta from './vendor/standard/cumulative-volume-delta'
import * as dema from './vendor/standard/dema'
import * as dmi from './vendor/standard/dmi'
import * as donchian from './vendor/standard/donchian'
import * as dpo from './vendor/standard/dpo'
import * as easeOfMovement from './vendor/standard/ease-of-movement'
import * as elderForce from './vendor/standard/elder-force'
import * as ema from './vendor/standard/ema'
import * as envelope from './vendor/standard/envelope'
import * as fisherTransform from './vendor/standard/fisher-transform'
import * as historicalVolatility from './vendor/standard/historical-volatility'
import * as hma from './vendor/standard/hma'
import * as ichimoku from './vendor/standard/ichimoku'
import * as keltner from './vendor/standard/keltner'
import * as klinger from './vendor/standard/klinger'
import * as kst from './vendor/standard/kst'
import * as lsma from './vendor/standard/lsma'
import * as maCross from './vendor/standard/ma-cross'
import * as maRibbon from './vendor/standard/ma-ribbon'
import * as macd from './vendor/standard/macd'
import * as massIndex from './vendor/standard/mass-index'
import * as mcginleyDynamic from './vendor/standard/mcginley-dynamic'
import * as median from './vendor/standard/median'
import * as mfi from './vendor/standard/mfi'
import * as momentum from './vendor/standard/momentum'
import * as moonPhases from './vendor/standard/moon-phases'
import * as netVolume from './vendor/standard/net-volume'
import * as nvi from './vendor/standard/nvi'
import * as obv from './vendor/standard/obv'
import * as parabolicSar from './vendor/standard/parabolic-sar'
import * as priceOscillator from './vendor/standard/price-oscillator'
import * as pringsSpecialK from './vendor/standard/prings-special-k'
import * as pvi from './vendor/standard/pvi'
import * as pvt from './vendor/standard/pvt'
import * as rankCorrelationIndex from './vendor/standard/rank-correlation-index'
import * as rciRibbon from './vendor/standard/rci-ribbon'
import * as relativeVolatilityIndex from './vendor/standard/relative-volatility-index'
import * as relativeVolumeAtTime from './vendor/standard/relative-volume-at-time'
import * as robBookerZiv from './vendor/standard/rob-booker-ziv-ghost-pivots'
import * as roc from './vendor/standard/roc'
import * as rsi from './vendor/standard/rsi'
import * as rvi from './vendor/standard/rvi'
import * as sma from './vendor/standard/sma'
import * as smiErgodic from './vendor/standard/smi-ergodic'
import * as smiErgodicOscillator from './vendor/standard/smi-ergodic-oscillator'
import * as smma from './vendor/standard/smma'
import * as stdev from './vendor/standard/stdev'
import * as stoch from './vendor/standard/stoch'
import * as stochRsi from './vendor/standard/stoch-rsi'
import * as supertrend from './vendor/standard/supertrend'
import * as tema from './vendor/standard/tema'
import * as trendStrength from './vendor/standard/trend-strength'
import * as trix from './vendor/standard/trix'
import * as tsi from './vendor/standard/tsi'
import * as twap from './vendor/standard/twap'
import * as ulcerIndex from './vendor/standard/ulcer-index'
import * as ultimateOscillator from './vendor/standard/ultimate-oscillator'
import * as upDownVolume from './vendor/standard/up-down-volume'
import * as volatilityStop from './vendor/standard/volatility-stop'
import * as volumeDelta from './vendor/standard/volume-delta'
import * as volumeOscillator from './vendor/standard/volume-oscillator'
import * as vortex from './vendor/standard/vortex'
import * as vwap from './vendor/standard/vwap'
import * as vwma from './vendor/standard/vwma'
import * as williamsAlligator from './vendor/standard/williams-alligator'
import * as williamsFractals from './vendor/standard/williams-fractals'
import * as williamsR from './vendor/standard/williams-r'
import * as wma from './vendor/standard/wma'
import * as woodiesCci from './vendor/standard/woodies-cci'
import * as zigzag from './vendor/standard/zigzag'
import type { PineModule } from './adapter'

// 从 lightweight-charts-indicators（MIT，v0.10.0）搬来的 TradingView 内置指标：id 跟上游一致，名字用 TradingView 的英文原名（界面上的名字由应用按语言给）。

export type PineCategory =
  | 'moving-averages'
  | 'oscillators'
  | 'momentum'
  | 'trend'
  | 'volatility'
  | 'channels'
  | 'volume'
  | 'other'

export type PineEntry = {
  id: string
  title: string
  short: string
  category: PineCategory
  module: PineModule
}

export const PINE_STANDARD: readonly PineEntry[] = [
  { id: 'adr', title: 'Average Day Range (ADR)', short: 'ADR', category: 'volatility', module: adr },
  {
    id: 'adr-bars',
    title: 'Advance/Decline Ratio (Bars)',
    short: 'ADR_B',
    category: 'momentum',
    module: adrBars,
  },
  {
    id: 'adx',
    title: 'ADX · Average Directional Index',
    short: 'ADX',
    category: 'trend',
    module: adx,
  },
  {
    id: 'alma',
    title: 'Arnaud Legoux Moving Average (ALMA)',
    short: 'ALMA',
    category: 'moving-averages',
    module: alma,
  },
  { id: 'aroon', title: 'Aroon', short: 'Aroon', category: 'trend', module: aroon },
  {
    id: 'aroon-oscillator',
    title: 'Aroon Oscillator',
    short: 'Aroon Osc',
    category: 'trend',
    module: aroonOscillator,
  },
  {
    id: 'atr',
    title: 'Average True Range (ATR)',
    short: 'ATR',
    category: 'volatility',
    module: atr,
  },
  {
    id: 'auto-key-levels',
    title: 'Auto Key Levels',
    short: 'Key Levels',
    category: 'trend',
    module: autoKeyLevels,
  },
  {
    id: 'auto-trend-detector',
    title: 'Auto Trend Detector',
    short: 'Auto Trend',
    category: 'trend',
    module: autoTrendDetector,
  },
  {
    id: 'awesome-oscillator',
    title: 'Awesome Oscillator',
    short: 'AO',
    category: 'oscillators',
    module: awesomeOscillator,
  },
  { id: 'bb', title: 'Bollinger Bands (BB)', short: 'BB', category: 'channels', module: bb },
  {
    id: 'bb-bandwidth',
    title: 'Bollinger BandWidth',
    short: 'BBW',
    category: 'volatility',
    module: bbBandwidth,
  },
  {
    id: 'bb-percent-b',
    title: 'Bollinger Bands %B',
    short: 'BB%B',
    category: 'oscillators',
    module: bbPercentB,
  },
  { id: 'bbtrend', title: 'BBTrend', short: 'BBT', category: 'trend', module: bbtrend },
  {
    id: 'bb-bars',
    title: 'Bollinger Bars',
    short: 'BB Bars',
    category: 'volatility',
    module: bollingerBars,
  },
  { id: 'bop', title: 'Balance of Power (BOP)', short: 'BOP', category: 'momentum', module: bop },
  {
    id: 'bull-bear-power',
    title: 'Bull Bear Power',
    short: 'BBP',
    category: 'momentum',
    module: bullBearPower,
  },
  {
    id: 'cci',
    title: 'CCI · Commodity Channel Index',
    short: 'CCI',
    category: 'oscillators',
    module: cci,
  },
  {
    id: 'chaikin-mf',
    title: 'Chaikin Money Flow',
    short: 'CMF',
    category: 'volume',
    module: chaikinMf,
  },
  {
    id: 'chaikin-osc',
    title: 'Chaikin Oscillator',
    short: 'Chaikin',
    category: 'volume',
    module: chaikinOscillator,
  },
  {
    id: 'chande-kroll-stop',
    title: 'Chande Kroll Stop',
    short: 'CKS',
    category: 'trend',
    module: chandeKrollStop,
  },
  {
    id: 'chande-mo',
    title: 'Chande Momentum Oscillator',
    short: 'CMO',
    category: 'oscillators',
    module: chandeMo,
  },
  { id: 'chop-zone', title: 'Chop Zone', short: 'ChopZ', category: 'trend', module: chopZone },
  {
    id: 'choppiness',
    title: 'Choppiness Index',
    short: 'CHOP',
    category: 'trend',
    module: choppiness,
  },
  {
    id: 'connors-rsi',
    title: 'Connors RSI',
    short: 'CRSI',
    category: 'oscillators',
    module: connorsRsi,
  },
  {
    id: 'coppock-curve',
    title: 'Coppock Curve',
    short: 'Coppock',
    category: 'momentum',
    module: coppockCurve,
  },
  {
    id: 'cvd',
    title: 'Cumulative Volume Delta',
    short: 'CVD',
    category: 'volume',
    module: cumulativeVolumeDelta,
  },
  {
    id: 'dema',
    title: 'Double EMA (DEMA)',
    short: 'DEMA',
    category: 'moving-averages',
    module: dema,
  },
  { id: 'dmi', title: 'Directional Movement Index', short: 'DMI', category: 'trend', module: dmi },
  {
    id: 'donchian',
    title: 'Donchian Channels (DC)',
    short: 'DC',
    category: 'channels',
    module: donchian,
  },
  {
    id: 'dpo',
    title: 'Detrended Price Oscillator',
    short: 'DPO',
    category: 'oscillators',
    module: dpo,
  },
  {
    id: 'eom',
    title: 'Ease of Movement',
    short: 'EOM',
    category: 'volume',
    module: easeOfMovement,
  },
  {
    id: 'elder-force',
    title: 'Elder Force Index',
    short: 'EFI',
    category: 'momentum',
    module: elderForce,
  },
  {
    id: 'ema',
    title: 'EMA · Exponential Moving Average',
    short: 'EMA',
    category: 'moving-averages',
    module: ema,
  },
  { id: 'envelope', title: 'Envelope', short: 'Env', category: 'channels', module: envelope },
  {
    id: 'fisher-transform',
    title: 'Fisher Transform',
    short: 'Fisher',
    category: 'oscillators',
    module: fisherTransform,
  },
  {
    id: 'hist-volatility',
    title: 'Historical Volatility',
    short: 'HV',
    category: 'volatility',
    module: historicalVolatility,
  },
  {
    id: 'hma',
    title: 'Hull Moving Average (HMA)',
    short: 'HMA',
    category: 'moving-averages',
    module: hma,
  },
  { id: 'ichimoku', title: 'Ichimoku', short: 'Ichimoku', category: 'trend', module: ichimoku },
  {
    id: 'keltner',
    title: 'Keltner Channels (KC)',
    short: 'KC',
    category: 'channels',
    module: keltner,
  },
  {
    id: 'klinger',
    title: 'Klinger Oscillator',
    short: 'KVO',
    category: 'volume',
    module: klinger,
  },
  {
    id: 'kst',
    title: 'Know Sure Thing (KST)',
    short: 'KST',
    category: 'momentum',
    module: kst,
  },
  {
    id: 'lsma',
    title: 'Least Squares Moving Average (LSMA) · Linear Regression Curve',
    short: 'LSMA',
    category: 'moving-averages',
    module: lsma,
  },
  { id: 'ma-cross', title: 'MA Cross', short: 'MAC', category: 'moving-averages', module: maCross },
  {
    id: 'ma-ribbon',
    title: 'Moving Average Ribbon',
    short: 'MA Ribbon',
    category: 'moving-averages',
    module: maRibbon,
  },
  { id: 'macd', title: 'MACD', short: 'MACD', category: 'momentum', module: macd },
  { id: 'mass-index', title: 'Mass Index', short: 'MI', category: 'trend', module: massIndex },
  {
    id: 'mc-ginley-dynamic',
    title: 'McGinley Dynamic',
    short: 'MD',
    category: 'moving-averages',
    module: mcginleyDynamic,
  },
  { id: 'median', title: 'Median', short: 'MED', category: 'channels', module: median },
  { id: 'mfi', title: 'MFI · Money Flow Index', short: 'MFI', category: 'volume', module: mfi },
  { id: 'momentum', title: 'Momentum', short: 'Mom', category: 'momentum', module: momentum },
  { id: 'moon-phases', title: 'Moon Phases', short: 'Moon', category: 'trend', module: moonPhases },
  {
    id: 'net-volume',
    title: 'Net Volume',
    short: 'Net Vol',
    category: 'volume',
    module: netVolume,
  },
  {
    id: 'nvi',
    title: 'Negative Volume Index (NVI)',
    short: 'NVI',
    category: 'volume',
    module: nvi,
  },
  { id: 'obv', title: 'OBV · On Balance Volume', short: 'OBV', category: 'volume', module: obv },
  {
    id: 'parabolic-sar',
    title: 'Parabolic SAR',
    short: 'SAR',
    category: 'trend',
    module: parabolicSar,
  },
  {
    id: 'price-oscillator',
    title: 'Price Oscillator (PPO)',
    short: 'PPO',
    category: 'momentum',
    module: priceOscillator,
  },
  {
    id: 'prings-special-k',
    title: "Pring's Special K",
    short: 'Special K',
    category: 'momentum',
    module: pringsSpecialK,
  },
  {
    id: 'pvi',
    title: 'Positive Volume Index (PVI)',
    short: 'PVI',
    category: 'volume',
    module: pvi,
  },
  { id: 'pvt', title: 'Price Volume Trend', short: 'PVT', category: 'volume', module: pvt },
  {
    id: 'rci',
    title: 'Rank Correlation Index (RCI)',
    short: 'RCI',
    category: 'oscillators',
    module: rankCorrelationIndex,
  },
  {
    id: 'rci-ribbon',
    title: 'RCI Ribbon',
    short: 'RCIR',
    category: 'oscillators',
    module: rciRibbon,
  },
  {
    id: 'rvol',
    title: 'Relative Volatility Index',
    short: 'RVol',
    category: 'volatility',
    module: relativeVolatilityIndex,
  },
  {
    id: 'relative-volume-at-time',
    title: 'Relative Volume at Time',
    short: 'RelVol',
    category: 'volume',
    module: relativeVolumeAtTime,
  },
  {
    id: 'rob-booker-ziv-ghost-pivots',
    title: 'Rob Booker - Ziv Ghost Pivots',
    short: 'Ziv Ghost',
    category: 'trend',
    module: robBookerZiv,
  },
  { id: 'roc', title: 'Rate of Change (ROC)', short: 'ROC', category: 'momentum', module: roc },
  {
    id: 'rsi',
    title: 'RSI · Relative Strength Index',
    short: 'RSI',
    category: 'oscillators',
    module: rsi,
  },
  {
    id: 'rvi',
    title: 'Relative Vigor Index',
    short: 'RVI',
    category: 'oscillators',
    module: rvi,
  },
  {
    id: 'sma',
    title: 'SMA · Simple Moving Average',
    short: 'SMA',
    category: 'moving-averages',
    module: sma,
  },
  {
    id: 'smi-ergodic',
    title: 'SMI Ergodic Indicator',
    short: 'SMII',
    category: 'oscillators',
    module: smiErgodic,
  },
  {
    id: 'smi-ergodic-osc',
    title: 'SMI Ergodic Oscillator',
    short: 'SMIO',
    category: 'oscillators',
    module: smiErgodicOscillator,
  },
  {
    id: 'smma',
    title: 'Smoothed Moving Average',
    short: 'SMMA',
    category: 'moving-averages',
    module: smma,
  },
  {
    id: 'stdev',
    title: 'Standard Deviation',
    short: 'StDev',
    category: 'volatility',
    module: stdev,
  },
  { id: 'stoch', title: 'Stochastic (Stoch)', short: 'Stoch', category: 'oscillators', module: stoch },
  {
    id: 'stoch-rsi',
    title: 'Stochastic RSI',
    short: 'StochRSI',
    category: 'oscillators',
    module: stochRsi,
  },
  { id: 'supertrend', title: 'Supertrend', short: 'ST', category: 'trend', module: supertrend },
  {
    id: 'tema',
    title: 'Triple EMA (TEMA)',
    short: 'TEMA',
    category: 'moving-averages',
    module: tema,
  },
  {
    id: 'trend-strength',
    title: 'Trend Strength Index',
    short: 'TrStr',
    category: 'trend',
    module: trendStrength,
  },
  { id: 'trix', title: 'TRIX', short: 'TRIX', category: 'momentum', module: trix },
  {
    id: 'tsi',
    title: 'True Strength Index',
    short: 'TSI',
    category: 'oscillators',
    module: tsi,
  },
  {
    id: 'twap',
    title: 'Time Weighted Average Price (TWAP)',
    short: 'TWAP',
    category: 'moving-averages',
    module: twap,
  },
  {
    id: 'ulcer-index',
    title: 'Ulcer Index (UI)',
    short: 'UI',
    category: 'volatility',
    module: ulcerIndex,
  },
  {
    id: 'ultimate-osc',
    title: 'Ultimate Oscillator',
    short: 'UO',
    category: 'oscillators',
    module: ultimateOscillator,
  },
  {
    id: 'up-down-volume',
    title: 'Up/Down Volume',
    short: 'Up/Dn Vol',
    category: 'volume',
    module: upDownVolume,
  },
  {
    id: 'volatility-stop',
    title: 'Volatility Stop',
    short: 'VStop',
    category: 'trend',
    module: volatilityStop,
  },
  {
    id: 'volume-delta',
    title: 'Volume Delta',
    short: 'Vol Δ',
    category: 'volume',
    module: volumeDelta,
  },
  {
    id: 'volume-osc',
    title: 'Volume Oscillator · Percentage Volume Oscillator (PVO)',
    short: 'VO',
    category: 'volume',
    module: volumeOscillator,
  },
  { id: 'vortex', title: 'Vortex Indicator', short: 'VI', category: 'trend', module: vortex },
  {
    id: 'vwap',
    title: 'Volume Weighted Average Price (VWAP)',
    short: 'VWAP',
    category: 'volume',
    module: vwap,
  },
  {
    id: 'vwma',
    title: 'Volume Weighted Moving Average (VWMA)',
    short: 'VWMA',
    category: 'moving-averages',
    module: vwma,
  },
  {
    id: 'williams-alligator',
    title: 'Williams Alligator',
    short: 'Alligator',
    category: 'trend',
    module: williamsAlligator,
  },
  {
    id: 'williams-fractals',
    title: 'Williams Fractals',
    short: 'Fractals',
    category: 'trend',
    module: williamsFractals,
  },
  {
    id: 'williams-r',
    title: 'Williams %R',
    short: '%R',
    category: 'oscillators',
    module: williamsR,
  },
  {
    id: 'wma',
    title: 'Weighted Moving Average (WMA)',
    short: 'WMA',
    category: 'moving-averages',
    module: wma,
  },
  {
    id: 'woodies-cci',
    title: 'Woodies CCI',
    short: 'WCCI',
    category: 'oscillators',
    module: woodiesCci,
  },
  { id: 'zigzag', title: 'Zig Zag', short: 'ZigZag', category: 'trend', module: zigzag },
]

export const PATTERN_TITLES: Readonly<Record<string, { title: string }>> = {
  'abandoned-baby-bearish': { title: 'Abandoned Baby - Bearish' },
  'abandoned-baby-bullish': { title: 'Abandoned Baby - Bullish' },
  'dark-cloud-cover': { title: 'Dark Cloud Cover - Bearish' },
  doji: { title: 'Doji' },
  'doji-star-bearish': { title: 'Doji Star - Bearish' },
  'doji-star-bullish': { title: 'Doji Star - Bullish' },
  'downside-tasuki-gap': { title: 'Downside Tasuki Gap - Bearish' },
  'dragonfly-doji': { title: 'Dragonfly Doji - Bullish' },
  'engulfing-bearish': { title: 'Engulfing - Bearish' },
  'engulfing-bullish': { title: 'Engulfing - Bullish' },
  'evening-doji-star': { title: 'Evening Doji Star - Bearish' },
  'evening-star': { title: 'Evening Star - Bearish' },
  'falling-three-methods': { title: 'Falling Three Methods - Bearish' },
  'falling-window': { title: 'Falling Window - Bearish' },
  'gravestone-doji': { title: 'Gravestone Doji - Bearish' },
  hammer: { title: 'Hammer - Bullish' },
  'hanging-man': { title: 'Hanging Man - Bearish' },
  'harami-bearish': { title: 'Harami - Bearish' },
  'harami-bullish': { title: 'Harami - Bullish' },
  'harami-cross-bearish': { title: 'Harami Cross - Bearish' },
  'harami-cross-bullish': { title: 'Harami Cross - Bullish' },
  'inverted-hammer': { title: 'Inverted Hammer - Bullish' },
  'kicking-bearish': { title: 'Kicking - Bearish' },
  'kicking-bullish': { title: 'Kicking - Bullish' },
  'long-lower-shadow': { title: 'Long Lower Shadow - Bullish' },
  'long-upper-shadow': { title: 'Long Upper Shadow - Bearish' },
  'marubozu-black': { title: 'Marubozu Black - Bearish' },
  'marubozu-white': { title: 'Marubozu White - Bullish' },
  'morning-doji-star': { title: 'Morning Doji Star - Bullish' },
  'morning-star': { title: 'Morning Star - Bullish' },
  'on-neck': { title: 'On Neck - Bearish' },
  piercing: { title: 'Piercing - Bullish' },
  'rising-three-methods': { title: 'Rising Three Methods - Bullish' },
  'rising-window': { title: 'Rising Window - Bullish' },
  'shooting-star': { title: 'Shooting Star - Bearish' },
  'spinning-top-black': { title: 'Spinning Top Black' },
  'spinning-top-white': { title: 'Spinning Top White' },
  'three-black-crows': { title: 'Three Black Crows - Bearish' },
  'three-white-soldiers': { title: 'Three White Soldiers - Bullish' },
  'tri-star-bearish': { title: 'Tri-Star - Bearish' },
  'tri-star-bullish': { title: 'Tri-Star - Bullish' },
  'tweezer-bottom': { title: 'Tweezer Bottom - Bullish' },
  'tweezer-top': { title: 'Tweezer Top - Bearish' },
  'upside-tasuki-gap': { title: 'Upside Tasuki Gap - Bullish' },
  'all-patterns': { title: 'All Candlestick Patterns' },
}
