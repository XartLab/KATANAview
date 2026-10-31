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
  short: string
  category: PineCategory
  module: PineModule
}

export const PINE_STANDARD: readonly PineEntry[] = [
  { id: 'adr', title: '平均日波幅', short: 'ADR', category: 'volatility', module: adr },
  {
    id: 'adx',
    title: '平均趋向指数 ADX',
    short: 'ADX',
    category: 'trend',
    module: adx,
  },
  {
    id: 'alma',
    title: '阿诺德·勒古移动平均线 ALMA',
    short: 'ALMA',
    category: 'moving-averages',
    module: alma,
  },
  { id: 'aroon', title: '阿隆指标 Aroon', short: 'Aroon', category: 'trend', module: aroon },
  {
    id: 'aroon-oscillator',
    title: '阿隆震荡指标 Aroon Osc',
    short: 'Aroon Osc',
    category: 'trend',
    module: aroonOscillator,
  },
  {
    id: 'atr',
    title: '平均真实波幅 ATR',
    short: 'ATR',
    category: 'volatility',
    module: atr,
  },
  {
    id: 'auto-key-levels',
    title: '自动关键价位',
    short: 'Key Levels',
    category: 'trend',
    module: autoKeyLevels,
  },
  {
    id: 'auto-trend-detector',
    title: '自动趋势检测',
    short: 'Auto Trend',
    category: 'trend',
    module: autoTrendDetector,
  },
  {
    id: 'awesome-oscillator',
    title: '动量震荡指标 AO',
    short: 'AO',
    category: 'oscillators',
    module: awesomeOscillator,
  },
  { id: 'bb', title: '布林带 BB', short: 'BB', category: 'channels', module: bb },
  {
    id: 'bb-bandwidth',
    title: '布林带宽度 BBW',
    short: 'BBW',
    category: 'volatility',
    module: bbBandwidth,
  },
  {
    id: 'bb-percent-b',
    title: '布林带 %B',
    short: 'BB%B',
    category: 'oscillators',
    module: bbPercentB,
  },
  { id: 'bbtrend', title: '布林带趋势 BBT', short: 'BBT', category: 'trend', module: bbtrend },
  {
    id: 'bb-bars',
    title: '布林 K 线 BB Bars',
    short: 'BB Bars',
    category: 'volatility',
    module: bollingerBars,
  },
  { id: 'bop', title: '均势指标 BOP', short: 'BOP', category: 'momentum', module: bop },
  {
    id: 'bull-bear-power',
    title: '牛熊力度 BBP',
    short: 'BBP',
    category: 'momentum',
    module: bullBearPower,
  },
  {
    id: 'cci',
    title: '顺势指标 CCI',
    short: 'CCI',
    category: 'oscillators',
    module: cci,
  },
  {
    id: 'chaikin-mf',
    title: '蔡金资金流量 CMF',
    short: 'CMF',
    category: 'volume',
    module: chaikinMf,
  },
  {
    id: 'chaikin-osc',
    title: '蔡金震荡指标 Chaikin',
    short: 'Chaikin',
    category: 'volume',
    module: chaikinOscillator,
  },
  {
    id: 'chande-kroll-stop',
    title: '钱德克劳止损 CKS',
    short: 'CKS',
    category: 'trend',
    module: chandeKrollStop,
  },
  {
    id: 'chande-mo',
    title: '钱德动量震荡指标 CMO',
    short: 'CMO',
    category: 'oscillators',
    module: chandeMo,
  },
  { id: 'chop-zone', title: '震荡区 ChopZ', short: 'ChopZ', category: 'trend', module: chopZone },
  {
    id: 'choppiness',
    title: '震荡指数 CHOP',
    short: 'CHOP',
    category: 'trend',
    module: choppiness,
  },
  {
    id: 'connors-rsi',
    title: '康纳斯 RSI CRSI',
    short: 'CRSI',
    category: 'oscillators',
    module: connorsRsi,
  },
  {
    id: 'coppock-curve',
    title: '科波克曲线 Coppock',
    short: 'Coppock',
    category: 'momentum',
    module: coppockCurve,
  },
  {
    id: 'cvd',
    title: '累积成交量差 CVD',
    short: 'CVD',
    category: 'volume',
    module: cumulativeVolumeDelta,
  },
  {
    id: 'dema',
    title: '双指数移动平均线 DEMA',
    short: 'DEMA',
    category: 'moving-averages',
    module: dema,
  },
  { id: 'dmi', title: '动向指标 DMI', short: 'DMI', category: 'trend', module: dmi },
  {
    id: 'donchian',
    title: '唐奇安通道 DC',
    short: 'DC',
    category: 'channels',
    module: donchian,
  },
  {
    id: 'dpo',
    title: '去趋势价格震荡指标 DPO',
    short: 'DPO',
    category: 'oscillators',
    module: dpo,
  },
  {
    id: 'eom',
    title: '简易波动指标 EOM',
    short: 'EOM',
    category: 'volume',
    module: easeOfMovement,
  },
  {
    id: 'elder-force',
    title: '艾达强力指数 EFI',
    short: 'EFI',
    category: 'momentum',
    module: elderForce,
  },
  {
    id: 'ema',
    title: '指数移动平均线 EMA',
    short: 'EMA',
    category: 'moving-averages',
    module: ema,
  },
  { id: 'envelope', title: '包络线 Env', short: 'Env', category: 'channels', module: envelope },
  {
    id: 'fisher-transform',
    title: '费舍尔变换 Fisher',
    short: 'Fisher',
    category: 'oscillators',
    module: fisherTransform,
  },
  {
    id: 'hist-volatility',
    title: '历史波动率 HV',
    short: 'HV',
    category: 'volatility',
    module: historicalVolatility,
  },
  {
    id: 'hma',
    title: '赫尔移动平均线 HMA',
    short: 'HMA',
    category: 'moving-averages',
    module: hma,
  },
  { id: 'ichimoku', title: '一目均衡表', short: 'Ichimoku', category: 'trend', module: ichimoku },
  {
    id: 'keltner',
    title: '肯特纳通道 KC',
    short: 'KC',
    category: 'channels',
    module: keltner,
  },
  {
    id: 'klinger',
    title: '克林格成交量震荡指标 KVO',
    short: 'KVO',
    category: 'volume',
    module: klinger,
  },
  {
    id: 'kst',
    title: '确定性趋势指标 KST',
    short: 'KST',
    category: 'momentum',
    module: kst,
  },
  {
    id: 'lsma',
    title: '最小二乘移动平均线 LSMA（线性回归曲线）',
    short: 'LSMA',
    category: 'moving-averages',
    module: lsma,
  },
  { id: 'ma-cross', title: '均线交叉 MAC', short: 'MAC', category: 'moving-averages', module: maCross },
  {
    id: 'ma-ribbon',
    title: '均线带 MA Ribbon',
    short: 'MA Ribbon',
    category: 'moving-averages',
    module: maRibbon,
  },
  { id: 'macd', title: '指数平滑异同移动平均线 MACD', short: 'MACD', category: 'momentum', module: macd },
  { id: 'mass-index', title: '质量指数 MI', short: 'MI', category: 'trend', module: massIndex },
  {
    id: 'mc-ginley-dynamic',
    title: '麦克吉尼动态 MD',
    short: 'MD',
    category: 'moving-averages',
    module: mcginleyDynamic,
  },
  { id: 'median', title: '中位数 MED', short: 'MED', category: 'channels', module: median },
  { id: 'mfi', title: '资金流量指标 MFI', short: 'MFI', category: 'volume', module: mfi },
  { id: 'momentum', title: '动量 Mom', short: 'Mom', category: 'momentum', module: momentum },
  { id: 'moon-phases', title: '月相 Moon', short: 'Moon', category: 'trend', module: moonPhases },
  {
    id: 'net-volume',
    title: '净成交量 Net Vol',
    short: 'Net Vol',
    category: 'volume',
    module: netVolume,
  },
  {
    id: 'nvi',
    title: '负成交量指标 NVI',
    short: 'NVI',
    category: 'volume',
    module: nvi,
  },
  { id: 'obv', title: '能量潮 OBV', short: 'OBV', category: 'volume', module: obv },
  {
    id: 'parabolic-sar',
    title: '抛物线转向 SAR',
    short: 'SAR',
    category: 'trend',
    module: parabolicSar,
  },
  {
    id: 'price-oscillator',
    title: '价格震荡器 PPO',
    short: 'PPO',
    category: 'momentum',
    module: priceOscillator,
  },
  {
    id: 'prings-special-k',
    title: '普林格特殊 K',
    short: 'Special K',
    category: 'momentum',
    module: pringsSpecialK,
  },
  {
    id: 'pvi',
    title: '正成交量指标 PVI',
    short: 'PVI',
    category: 'volume',
    module: pvi,
  },
  { id: 'pvt', title: '价量趋势 PVT', short: 'PVT', category: 'volume', module: pvt },
  {
    id: 'rci',
    title: '等级相关指数 RCI',
    short: 'RCI',
    category: 'oscillators',
    module: rankCorrelationIndex,
  },
  {
    id: 'rci-ribbon',
    title: 'RCI 带 RCIR',
    short: 'RCIR',
    category: 'oscillators',
    module: rciRibbon,
  },
  {
    id: 'rvol',
    title: '相对波动率指数 RVol',
    short: 'RVol',
    category: 'volatility',
    module: relativeVolatilityIndex,
  },
  {
    id: 'relative-volume-at-time',
    title: '同期相对成交量 RelVol',
    short: 'RelVol',
    category: 'volume',
    module: relativeVolumeAtTime,
  },
  {
    id: 'rma',
    title: '平滑移动平均线 RMA',
    short: 'RMA',
    category: 'moving-averages',
    module: rma,
  },
  { id: 'roc', title: '变动率 ROC', short: 'ROC', category: 'momentum', module: roc },
  {
    id: 'rsi',
    title: '相对强弱指数 RSI',
    short: 'RSI',
    category: 'oscillators',
    module: rsi,
  },
  {
    id: 'rvi',
    title: '相对活力指数 RVI',
    short: 'RVI',
    category: 'oscillators',
    module: rvi,
  },
  {
    id: 'sma',
    title: '简单移动平均线 SMA',
    short: 'SMA',
    category: 'moving-averages',
    module: sma,
  },
  {
    id: 'smi-ergodic',
    title: '遍历 SMI 指标 SMII',
    short: 'SMII',
    category: 'oscillators',
    module: smiErgodic,
  },
  {
    id: 'smi-ergodic-osc',
    title: '遍历 SMI 震荡器 SMIO',
    short: 'SMIO',
    category: 'oscillators',
    module: smiErgodicOscillator,
  },
  {
    id: 'smma',
    title: '平滑移动平均线 SMMA',
    short: 'SMMA',
    category: 'moving-averages',
    module: smma,
  },
  {
    id: 'stdev',
    title: '标准差 StDev',
    short: 'StDev',
    category: 'volatility',
    module: stdev,
  },
  { id: 'stoch', title: '随机指标 Stoch', short: 'Stoch', category: 'oscillators', module: stoch },
  {
    id: 'stoch-rsi',
    title: '随机相对强弱指数 StochRSI',
    short: 'StochRSI',
    category: 'oscillators',
    module: stochRsi,
  },
  { id: 'supertrend', title: '超级趋势', short: 'ST', category: 'trend', module: supertrend },
  {
    id: 'tema',
    title: '三重指数移动平均线 TEMA',
    short: 'TEMA',
    category: 'moving-averages',
    module: tema,
  },
  {
    id: 'trend-strength',
    title: '趋势强度指数 TrStr',
    short: 'TrStr',
    category: 'trend',
    module: trendStrength,
  },
  { id: 'trix', title: '三重指数平滑 TRIX', short: 'TRIX', category: 'momentum', module: trix },
  {
    id: 'tsi',
    title: '真实强度指数 TSI',
    short: 'TSI',
    category: 'oscillators',
    module: tsi,
  },
  {
    id: 'twap',
    title: '时间加权平均价 TWAP',
    short: 'TWAP',
    category: 'moving-averages',
    module: twap,
  },
  {
    id: 'ulcer-index',
    title: '溃疡指数 UI',
    short: 'UI',
    category: 'volatility',
    module: ulcerIndex,
  },
  {
    id: 'ultimate-osc',
    title: '终极震荡指标 UO',
    short: 'UO',
    category: 'oscillators',
    module: ultimateOscillator,
  },
  {
    id: 'up-down-volume',
    title: '涨跌成交量 Up/Dn Vol',
    short: 'Up/Dn Vol',
    category: 'volume',
    module: upDownVolume,
  },
  {
    id: 'volatility-stop',
    title: '波动率止损 VStop',
    short: 'VStop',
    category: 'trend',
    module: volatilityStop,
  },
  {
    id: 'volume-delta',
    title: '成交量差 Vol Δ',
    short: 'Vol Δ',
    category: 'volume',
    module: volumeDelta,
  },
  {
    id: 'volume-osc',
    title: '成交量震荡指标 VO（成交量百分比震荡 PVO）',
    short: 'VO',
    category: 'volume',
    module: volumeOscillator,
  },
  { id: 'vortex', title: '涡旋指标 VI', short: 'VI', category: 'trend', module: vortex },
  {
    id: 'vwap',
    title: '成交量加权平均价 VWAP',
    short: 'VWAP',
    category: 'volume',
    module: vwap,
  },
  {
    id: 'vwma',
    title: '成交量加权移动平均线 VWMA',
    short: 'VWMA',
    category: 'moving-averages',
    module: vwma,
  },
  {
    id: 'williams-alligator',
    title: '威廉姆斯鳄鱼 Alligator',
    short: 'Alligator',
    category: 'trend',
    module: williamsAlligator,
  },
  {
    id: 'williams-fractals',
    title: '威廉分形 Fractals',
    short: 'Fractals',
    category: 'trend',
    module: williamsFractals,
  },
  {
    id: 'williams-r',
    title: '威廉指标 %R',
    short: '%R',
    category: 'oscillators',
    module: williamsR,
  },
  {
    id: 'wma',
    title: '加权移动平均线 WMA',
    short: 'WMA',
    category: 'moving-averages',
    module: wma,
  },
  {
    id: 'woodies-cci',
    title: '伍迪 CCI WCCI',
    short: 'WCCI',
    category: 'oscillators',
    module: woodiesCci,
  },
  { id: 'zigzag', title: '之字转向 ZigZag', short: 'ZigZag', category: 'trend', module: zigzag },
]

export const PATTERN_TITLES: Readonly<Record<string, { title: string }>> = {
  'abandoned-baby-bearish': { title: '看跌弃婴' },
  'abandoned-baby-bullish': { title: '看涨弃婴' },
  'dark-cloud-cover': { title: '乌云盖顶' },
  doji: { title: '十字星' },
  'doji-star-bearish': { title: '看跌十字星' },
  'doji-star-bullish': { title: '看涨十字星' },
  'downside-tasuki-gap': { title: '向下跳空并列阴线' },
  'dragonfly-doji': { title: '蜻蜓十字' },
  'engulfing-bearish': { title: '看跌吞没' },
  'engulfing-bullish': { title: '看涨吞没' },
  'evening-doji-star': { title: '黄昏十字星' },
  'evening-star': { title: '黄昏之星' },
  'falling-three-methods': { title: '下降三法' },
  'falling-window': { title: '向下跳空缺口' },
  'gravestone-doji': { title: '墓碑十字' },
  hammer: { title: '锤子线' },
  'hanging-man': { title: '上吊线' },
  'harami-bearish': { title: '看跌孕线' },
  'harami-bullish': { title: '看涨孕线' },
  'harami-cross-bearish': { title: '看跌孕十字' },
  'harami-cross-bullish': { title: '看涨孕十字' },
  'inverted-hammer': { title: '倒锤子线' },
  'kicking-bearish': { title: '看跌反冲形态' },
  'kicking-bullish': { title: '看涨反冲形态' },
  'long-lower-shadow': { title: '长下影线' },
  'long-upper-shadow': { title: '长上影线' },
  'marubozu-black': { title: '光头光脚阴线' },
  'marubozu-white': { title: '光头光脚阳线' },
  'morning-doji-star': { title: '早晨十字星' },
  'morning-star': { title: '启明星' },
  'on-neck': { title: '颈上线' },
  piercing: { title: '刺透形态' },
  'rising-three-methods': { title: '上升三法' },
  'rising-window': { title: '向上跳空缺口' },
  'shooting-star': { title: '射击之星' },
  'spinning-top-black': { title: '黑色纺锤线' },
  'spinning-top-white': { title: '白色纺锤线' },
  'three-black-crows': { title: '三只乌鸦' },
  'three-white-soldiers': { title: '红三兵' },
  'tri-star-bearish': { title: '看跌三星' },
  'tri-star-bullish': { title: '看涨三星' },
  'tweezer-bottom': { title: '镊子底' },
  'tweezer-top': { title: '镊子顶' },
  'upside-tasuki-gap': { title: '向上跳空并列阳线' },
  'all-patterns': { title: '全部 K 线形态' },
}
