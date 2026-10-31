// SPDX-License-Identifier: AGPL-3.0-only
import * as adr from './vendor/standard/adr'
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
import * as rma from './vendor/standard/rma'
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

// 从 lightweight-charts-indicators（MIT，v0.10.0）搬来的 TradingView 内置指标：id 跟上游一致，中文名照 TradingView 中文版的叫法。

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
  en: string
  short: string
  category: PineCategory
  module: PineModule
}

export const PINE_STANDARD: readonly PineEntry[] = [
  { id: 'adr', title: '平均日波幅', en: 'Average Day Range (ADR)', short: 'ADR', category: 'volatility', module: adr },
  {
    id: 'adx',
    title: '平均趋向指数 ADX',
    en: 'Average Directional Index (ADX)',
    short: 'ADX',
    category: 'trend',
    module: adx,
  },
  {
    id: 'alma',
    title: '阿诺德·勒古移动平均线 ALMA',
    en: 'Arnaud Legoux Moving Average (ALMA)',
    short: 'ALMA',
    category: 'moving-averages',
    module: alma,
  },
  { id: 'aroon', title: '阿隆指标 Aroon', en: 'Aroon', short: 'Aroon', category: 'trend', module: aroon },
  {
    id: 'aroon-oscillator',
    title: '阿隆震荡指标 Aroon Osc',
    en: 'Aroon Oscillator',
    short: 'Aroon Osc',
    category: 'trend',
    module: aroonOscillator,
  },
  {
    id: 'atr',
    title: '平均真实波幅 ATR',
    en: 'Average True Range (ATR)',
    short: 'ATR',
    category: 'volatility',
    module: atr,
  },
  {
    id: 'auto-key-levels',
    title: '自动关键价位',
    en: 'Auto Key Levels',
    short: 'Key Levels',
    category: 'trend',
    module: autoKeyLevels,
  },
  {
    id: 'auto-trend-detector',
    title: '自动趋势检测',
    en: 'Auto Trend Detector',
    short: 'Auto Trend',
    category: 'trend',
    module: autoTrendDetector,
  },
  {
    id: 'awesome-oscillator',
    title: '动量震荡指标 AO',
    en: 'Awesome Oscillator',
    short: 'AO',
    category: 'oscillators',
    module: awesomeOscillator,
  },
  { id: 'bb', title: '布林带 BB', en: 'Bollinger Bands (BB)', short: 'BB', category: 'channels', module: bb },
  {
    id: 'bb-bandwidth',
    title: '布林带宽度 BBW',
    en: 'Bollinger BandWidth',
    short: 'BBW',
    category: 'volatility',
    module: bbBandwidth,
  },
  {
    id: 'bb-percent-b',
    title: '布林带 %B',
    en: 'Bollinger Bands %B',
    short: 'BB%B',
    category: 'oscillators',
    module: bbPercentB,
  },
  { id: 'bbtrend', title: '布林带趋势 BBT', en: 'BBTrend', short: 'BBT', category: 'trend', module: bbtrend },
  {
    id: 'bb-bars',
    title: '布林 K 线 BB Bars',
    en: 'Bollinger Bars',
    short: 'BB Bars',
    category: 'volatility',
    module: bollingerBars,
  },
  { id: 'bop', title: '均势指标 BOP', en: 'Balance of Power (BOP)', short: 'BOP', category: 'momentum', module: bop },
  {
    id: 'bull-bear-power',
    title: '牛熊力度 BBP',
    en: 'Bull Bear Power',
    short: 'BBP',
    category: 'momentum',
    module: bullBearPower,
  },
  {
    id: 'cci',
    title: '顺势指标 CCI',
    en: 'Commodity Channel Index (CCI)',
    short: 'CCI',
    category: 'oscillators',
    module: cci,
  },
  {
    id: 'chaikin-mf',
    title: '蔡金资金流量 CMF',
    en: 'Chaikin Money Flow',
    short: 'CMF',
    category: 'volume',
    module: chaikinMf,
  },
  {
    id: 'chaikin-osc',
    title: '蔡金震荡指标 Chaikin',
    en: 'Chaikin Oscillator',
    short: 'Chaikin',
    category: 'volume',
    module: chaikinOscillator,
  },
  {
    id: 'chande-kroll-stop',
    title: '钱德克劳止损 CKS',
    en: 'Chande Kroll Stop',
    short: 'CKS',
    category: 'trend',
    module: chandeKrollStop,
  },
  {
    id: 'chande-mo',
    title: '钱德动量震荡指标 CMO',
    en: 'Chande Momentum Oscillator',
    short: 'CMO',
    category: 'oscillators',
    module: chandeMo,
  },
  { id: 'chop-zone', title: '震荡区 ChopZ', en: 'Chop Zone', short: 'ChopZ', category: 'trend', module: chopZone },
  {
    id: 'choppiness',
    title: '震荡指数 CHOP',
    en: 'Choppiness Index',
    short: 'CHOP',
    category: 'trend',
    module: choppiness,
  },
  {
    id: 'connors-rsi',
    title: '康纳斯 RSI CRSI',
    en: 'Connors RSI',
    short: 'CRSI',
    category: 'oscillators',
    module: connorsRsi,
  },
  {
    id: 'coppock-curve',
    title: '科波克曲线 Coppock',
    en: 'Coppock Curve',
    short: 'Coppock',
    category: 'momentum',
    module: coppockCurve,
  },
  {
    id: 'cvd',
    title: '累积成交量差 CVD',
    en: 'Cumulative Volume Delta',
    short: 'CVD',
    category: 'volume',
    module: cumulativeVolumeDelta,
  },
  {
    id: 'dema',
    title: '双指数移动平均线 DEMA',
    en: 'Double EMA (DEMA)',
    short: 'DEMA',
    category: 'moving-averages',
    module: dema,
  },
  { id: 'dmi', title: '动向指标 DMI', en: 'Directional Movement Index', short: 'DMI', category: 'trend', module: dmi },
  {
    id: 'donchian',
    title: '唐奇安通道 DC',
    en: 'Donchian Channels (DC)',
    short: 'DC',
    category: 'channels',
    module: donchian,
  },
  {
    id: 'dpo',
    title: '去趋势价格震荡指标 DPO',
    en: 'Detrended Price Oscillator',
    short: 'DPO',
    category: 'oscillators',
    module: dpo,
  },
  {
    id: 'eom',
    title: '简易波动指标 EOM',
    en: 'Ease of Movement',
    short: 'EOM',
    category: 'volume',
    module: easeOfMovement,
  },
  {
    id: 'elder-force',
    title: '艾达强力指数 EFI',
    en: 'Elder Force Index',
    short: 'EFI',
    category: 'momentum',
    module: elderForce,
  },
  {
    id: 'ema',
    title: '指数移动平均线 EMA',
    en: 'Exponential Moving Average (EMA)',
    short: 'EMA',
    category: 'moving-averages',
    module: ema,
  },
  { id: 'envelope', title: '包络线 Env', en: 'Envelope', short: 'Env', category: 'channels', module: envelope },
  {
    id: 'fisher-transform',
    title: '费舍尔变换 Fisher',
    en: 'Fisher Transform',
    short: 'Fisher',
    category: 'oscillators',
    module: fisherTransform,
  },
  {
    id: 'hist-volatility',
    title: '历史波动率 HV',
    en: 'Historical Volatility',
    short: 'HV',
    category: 'volatility',
    module: historicalVolatility,
  },
  {
    id: 'hma',
    title: '赫尔移动平均线 HMA',
    en: 'Hull Moving Average (HMA)',
    short: 'HMA',
    category: 'moving-averages',
    module: hma,
  },
  { id: 'ichimoku', title: '一目均衡表', en: 'Ichimoku Cloud', short: 'Ichimoku', category: 'trend', module: ichimoku },
  {
    id: 'keltner',
    title: '肯特纳通道 KC',
    en: 'Keltner Channels (KC)',
    short: 'KC',
    category: 'channels',
    module: keltner,
  },
  {
    id: 'klinger',
    title: '克林格成交量震荡指标 KVO',
    en: 'Klinger Oscillator',
    short: 'KVO',
    category: 'volume',
    module: klinger,
  },
  {
    id: 'kst',
    title: '确定性趋势指标 KST',
    en: 'Know Sure Thing (KST)',
    short: 'KST',
    category: 'momentum',
    module: kst,
  },
  {
    id: 'lsma',
    title: '最小二乘移动平均线 LSMA（线性回归曲线）',
    en: 'Least Squares Moving Average (LSMA) · Linear Regression Curve',
    short: 'LSMA',
    category: 'moving-averages',
    module: lsma,
  },
  { id: 'ma-cross', title: '均线交叉 MAC', en: 'MA Cross', short: 'MAC', category: 'moving-averages', module: maCross },
  {
    id: 'ma-ribbon',
    title: '均线带 MA Ribbon',
    en: 'Moving Average Ribbon',
    short: 'MA Ribbon',
    category: 'moving-averages',
    module: maRibbon,
  },
  { id: 'macd', title: '指数平滑异同移动平均线 MACD', en: 'MACD', short: 'MACD', category: 'momentum', module: macd },
  { id: 'mass-index', title: '质量指数 MI', en: 'Mass Index', short: 'MI', category: 'trend', module: massIndex },
  {
    id: 'mc-ginley-dynamic',
    title: '麦克吉尼动态 MD',
    en: 'McGinley Dynamic',
    short: 'MD',
    category: 'moving-averages',
    module: mcginleyDynamic,
  },
  { id: 'median', title: '中位数 MED', en: 'Median', short: 'MED', category: 'channels', module: median },
  { id: 'mfi', title: '资金流量指标 MFI', en: 'Money Flow Index', short: 'MFI', category: 'volume', module: mfi },
  { id: 'momentum', title: '动量 Mom', en: 'Momentum', short: 'Mom', category: 'momentum', module: momentum },
  { id: 'moon-phases', title: '月相 Moon', en: 'Moon Phases', short: 'Moon', category: 'trend', module: moonPhases },
  {
    id: 'net-volume',
    title: '净成交量 Net Vol',
    en: 'Net Volume',
    short: 'Net Vol',
    category: 'volume',
    module: netVolume,
  },
  {
    id: 'nvi',
    title: '负成交量指标 NVI',
    en: 'Negative Volume Index (NVI)',
    short: 'NVI',
    category: 'volume',
    module: nvi,
  },
  { id: 'obv', title: '能量潮 OBV', en: 'On Balance Volume (OBV)', short: 'OBV', category: 'volume', module: obv },
  {
    id: 'parabolic-sar',
    title: '抛物线转向 SAR',
    en: 'Parabolic SAR',
    short: 'SAR',
    category: 'trend',
    module: parabolicSar,
  },
  {
    id: 'price-oscillator',
    title: '价格震荡器 PPO',
    en: 'Price Oscillator (PPO)',
    short: 'PPO',
    category: 'momentum',
    module: priceOscillator,
  },
  {
    id: 'prings-special-k',
    title: '普林格特殊 K',
    en: "Pring's Special K",
    short: 'Special K',
    category: 'momentum',
    module: pringsSpecialK,
  },
  {
    id: 'pvi',
    title: '正成交量指标 PVI',
    en: 'Positive Volume Index (PVI)',
    short: 'PVI',
    category: 'volume',
    module: pvi,
  },
  { id: 'pvt', title: '价量趋势 PVT', en: 'Price Volume Trend', short: 'PVT', category: 'volume', module: pvt },
  {
    id: 'rci',
    title: '等级相关指数 RCI',
    en: 'Rank Correlation Index (RCI)',
    short: 'RCI',
    category: 'oscillators',
    module: rankCorrelationIndex,
  },
  {
    id: 'rci-ribbon',
    title: 'RCI 带 RCIR',
    en: 'RCI Ribbon',
    short: 'RCIR',
    category: 'oscillators',
    module: rciRibbon,
  },
  {
    id: 'rvol',
    title: '相对波动率指数 RVol',
    en: 'Relative Volatility Index',
    short: 'RVol',
    category: 'volatility',
    module: relativeVolatilityIndex,
  },
  {
    id: 'relative-volume-at-time',
    title: '同期相对成交量 RelVol',
    en: 'Relative Volume at Time',
    short: 'RelVol',
    category: 'volume',
    module: relativeVolumeAtTime,
  },
  {
    id: 'rma',
    title: '平滑移动平均线 RMA',
    en: 'Smoothed Moving Average (RMA)',
    short: 'RMA',
    category: 'moving-averages',
    module: rma,
  },
  { id: 'roc', title: '变动率 ROC', en: 'Rate of Change (ROC)', short: 'ROC', category: 'momentum', module: roc },
  {
    id: 'rsi',
    title: '相对强弱指数 RSI',
    en: 'Relative Strength Index (RSI)',
    short: 'RSI',
    category: 'oscillators',
    module: rsi,
  },
  {
    id: 'rvi',
    title: '相对活力指数 RVI',
    en: 'Relative Vigor Index',
    short: 'RVI',
    category: 'oscillators',
    module: rvi,
  },
  {
    id: 'sma',
    title: '简单移动平均线 SMA',
    en: 'Simple Moving Average (SMA)',
    short: 'SMA',
    category: 'moving-averages',
    module: sma,
  },
  {
    id: 'smi-ergodic',
    title: '遍历 SMI 指标 SMII',
    en: 'SMI Ergodic Indicator',
    short: 'SMII',
    category: 'oscillators',
    module: smiErgodic,
  },
  {
    id: 'smi-ergodic-osc',
    title: '遍历 SMI 震荡器 SMIO',
    en: 'SMI Ergodic Oscillator',
    short: 'SMIO',
    category: 'oscillators',
    module: smiErgodicOscillator,
  },
  {
    id: 'smma',
    title: '平滑移动平均线 SMMA',
    en: 'Smoothed Moving Average',
    short: 'SMMA',
    category: 'moving-averages',
    module: smma,
  },
  {
    id: 'stdev',
    title: '标准差 StDev',
    en: 'Standard Deviation',
    short: 'StDev',
    category: 'volatility',
    module: stdev,
  },
  { id: 'stoch', title: '随机指标 Stoch', en: 'Stochastic', short: 'Stoch', category: 'oscillators', module: stoch },
  {
    id: 'stoch-rsi',
    title: '随机相对强弱指数 StochRSI',
    en: 'Stochastic RSI',
    short: 'StochRSI',
    category: 'oscillators',
    module: stochRsi,
  },
  { id: 'supertrend', title: '超级趋势', en: 'Supertrend', short: 'ST', category: 'trend', module: supertrend },
  {
    id: 'tema',
    title: '三重指数移动平均线 TEMA',
    en: 'Triple EMA (TEMA)',
    short: 'TEMA',
    category: 'moving-averages',
    module: tema,
  },
  {
    id: 'trend-strength',
    title: '趋势强度指数 TrStr',
    en: 'Trend Strength Index',
    short: 'TrStr',
    category: 'trend',
    module: trendStrength,
  },
  { id: 'trix', title: '三重指数平滑 TRIX', en: 'TRIX', short: 'TRIX', category: 'momentum', module: trix },
  {
    id: 'tsi',
    title: '真实强度指数 TSI',
    en: 'True Strength Index',
    short: 'TSI',
    category: 'oscillators',
    module: tsi,
  },
  {
    id: 'twap',
    title: '时间加权平均价 TWAP',
    en: 'Time Weighted Average Price (TWAP)',
    short: 'TWAP',
    category: 'moving-averages',
    module: twap,
  },
  {
    id: 'ulcer-index',
    title: '溃疡指数 UI',
    en: 'Ulcer Index (UI)',
    short: 'UI',
    category: 'volatility',
    module: ulcerIndex,
  },
  {
    id: 'ultimate-osc',
    title: '终极震荡指标 UO',
    en: 'Ultimate Oscillator',
    short: 'UO',
    category: 'oscillators',
    module: ultimateOscillator,
  },
  {
    id: 'up-down-volume',
    title: '涨跌成交量 Up/Dn Vol',
    en: 'Up/Down Volume',
    short: 'Up/Dn Vol',
    category: 'volume',
    module: upDownVolume,
  },
  {
    id: 'volatility-stop',
    title: '波动率止损 VStop',
    en: 'Volatility Stop',
    short: 'VStop',
    category: 'trend',
    module: volatilityStop,
  },
  {
    id: 'volume-delta',
    title: '成交量差 Vol Δ',
    en: 'Volume Delta',
    short: 'Vol Δ',
    category: 'volume',
    module: volumeDelta,
  },
  {
    id: 'volume-osc',
    title: '成交量震荡指标 VO（成交量百分比震荡 PVO）',
    en: 'Volume Oscillator · Percentage Volume Oscillator (PVO)',
    short: 'VO',
    category: 'volume',
    module: volumeOscillator,
  },
  { id: 'vortex', title: '涡旋指标 VI', en: 'Vortex Indicator', short: 'VI', category: 'trend', module: vortex },
  {
    id: 'vwap',
    title: '成交量加权平均价 VWAP',
    en: 'Volume Weighted Average Price (VWAP)',
    short: 'VWAP',
    category: 'volume',
    module: vwap,
  },
  {
    id: 'vwma',
    title: '成交量加权移动平均线 VWMA',
    en: 'Volume Weighted Moving Average (VWMA)',
    short: 'VWMA',
    category: 'moving-averages',
    module: vwma,
  },
  {
    id: 'williams-alligator',
    title: '威廉姆斯鳄鱼 Alligator',
    en: 'Williams Alligator',
    short: 'Alligator',
    category: 'trend',
    module: williamsAlligator,
  },
  {
    id: 'williams-fractals',
    title: '威廉分形 Fractals',
    en: 'Williams Fractals',
    short: 'Fractals',
    category: 'trend',
    module: williamsFractals,
  },
  {
    id: 'williams-r',
    title: '威廉指标 %R',
    en: 'Williams %R',
    short: '%R',
    category: 'oscillators',
    module: williamsR,
  },
  {
    id: 'wma',
    title: '加权移动平均线 WMA',
    en: 'Weighted Moving Average (WMA)',
    short: 'WMA',
    category: 'moving-averages',
    module: wma,
  },
  {
    id: 'woodies-cci',
    title: '伍迪 CCI WCCI',
    en: 'Woodies CCI',
    short: 'WCCI',
    category: 'oscillators',
    module: woodiesCci,
  },
  { id: 'zigzag', title: '之字转向 ZigZag', en: 'Zig Zag', short: 'ZigZag', category: 'trend', module: zigzag },
]

export const PATTERN_TITLES: Readonly<Record<string, { title: string; en: string }>> = {
  'abandoned-baby-bearish': { title: '看跌弃婴', en: 'Abandoned Baby - Bearish' },
  'abandoned-baby-bullish': { title: '看涨弃婴', en: 'Abandoned Baby - Bullish' },
  'dark-cloud-cover': { title: '乌云盖顶', en: 'Dark Cloud Cover - Bearish' },
  doji: { title: '十字星', en: 'Doji' },
  'doji-star-bearish': { title: '看跌十字星', en: 'Doji Star - Bearish' },
  'doji-star-bullish': { title: '看涨十字星', en: 'Doji Star - Bullish' },
  'downside-tasuki-gap': { title: '向下跳空并列阴线', en: 'Downside Tasuki Gap - Bearish' },
  'dragonfly-doji': { title: '蜻蜓十字', en: 'Dragonfly Doji - Bullish' },
  'engulfing-bearish': { title: '看跌吞没', en: 'Engulfing - Bearish' },
  'engulfing-bullish': { title: '看涨吞没', en: 'Engulfing - Bullish' },
  'evening-doji-star': { title: '黄昏十字星', en: 'Evening Doji Star - Bearish' },
  'evening-star': { title: '黄昏之星', en: 'Evening Star - Bearish' },
  'falling-three-methods': { title: '下降三法', en: 'Falling Three Methods - Bearish' },
  'falling-window': { title: '向下跳空缺口', en: 'Falling Window - Bearish' },
  'gravestone-doji': { title: '墓碑十字', en: 'Gravestone Doji - Bearish' },
  hammer: { title: '锤子线', en: 'Hammer - Bullish' },
  'hanging-man': { title: '上吊线', en: 'Hanging Man - Bearish' },
  'harami-bearish': { title: '看跌孕线', en: 'Harami - Bearish' },
  'harami-bullish': { title: '看涨孕线', en: 'Harami - Bullish' },
  'harami-cross-bearish': { title: '看跌孕十字', en: 'Harami Cross - Bearish' },
  'harami-cross-bullish': { title: '看涨孕十字', en: 'Harami Cross - Bullish' },
  'inverted-hammer': { title: '倒锤子线', en: 'Inverted Hammer - Bullish' },
  'kicking-bearish': { title: '看跌反冲形态', en: 'Kicking - Bearish' },
  'kicking-bullish': { title: '看涨反冲形态', en: 'Kicking - Bullish' },
  'long-lower-shadow': { title: '长下影线', en: 'Long Lower Shadow - Bullish' },
  'long-upper-shadow': { title: '长上影线', en: 'Long Upper Shadow - Bearish' },
  'marubozu-black': { title: '光头光脚阴线', en: 'Marubozu Black - Bearish' },
  'marubozu-white': { title: '光头光脚阳线', en: 'Marubozu White - Bullish' },
  'morning-doji-star': { title: '早晨十字星', en: 'Morning Doji Star - Bullish' },
  'morning-star': { title: '启明星', en: 'Morning Star - Bullish' },
  'on-neck': { title: '颈上线', en: 'On Neck - Bearish' },
  piercing: { title: '刺透形态', en: 'Piercing - Bullish' },
  'rising-three-methods': { title: '上升三法', en: 'Rising Three Methods - Bullish' },
  'rising-window': { title: '向上跳空缺口', en: 'Rising Window - Bullish' },
  'shooting-star': { title: '射击之星', en: 'Shooting Star - Bearish' },
  'spinning-top-black': { title: '黑色纺锤线', en: 'Spinning Top Black' },
  'spinning-top-white': { title: '白色纺锤线', en: 'Spinning Top White' },
  'three-black-crows': { title: '三只乌鸦', en: 'Three Black Crows - Bearish' },
  'three-white-soldiers': { title: '红三兵', en: 'Three White Soldiers - Bullish' },
  'tri-star-bearish': { title: '看跌三星', en: 'Tri-Star - Bearish' },
  'tri-star-bullish': { title: '看涨三星', en: 'Tri-Star - Bullish' },
  'tweezer-bottom': { title: '镊子底', en: 'Tweezer Bottom - Bullish' },
  'tweezer-top': { title: '镊子顶', en: 'Tweezer Top - Bearish' },
  'upside-tasuki-gap': { title: '向上跳空并列阳线', en: 'Upside Tasuki Gap - Bullish' },
  'all-patterns': { title: '全部 K 线形态', en: 'All Candlestick Patterns' },
}
