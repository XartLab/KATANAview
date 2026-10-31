// SPDX-License-Identifier: AGPL-3.0-only
import { PINE_CATALOG, studyDef } from '@katanaview/chart'

// 指标目录：前端一张静态表。名称与分组来自 design/katana-console/project/atas.md §2.2
// （ATAS 46 个 order-flow 逐个 + Heatmap 指标 + 已点名的 technical）与 OpenMarket 的 16 个内置 Technical；
// ATAS 没有、TradingView 有的（可见范围成交量分布）标 TradingView。
// TradingView 内置指标与 K 线形态从 @katanaview/chart 的 PINE_CATALOG 来（搬自 lightweight-charts-indicators）。
// 显示中文名，英文原名作别名（搜索命中时显示「匹配 …」，照 OpenMarket）。算法在 @katanaview/chart 的指标注册表里，
// ref 相同的就能画；其余等逐笔 / L2 数据接进来再做。

export type IndicatorCategory = 'bidask' | 'clusters' | 'orderflow' | 'book' | 'heat' | 'technical' | 'patterns'
export type Placement = '副图' | '叠加' | '标记' | 'flow' | '统计' | '热力层'

export type IndicatorDef = {
  ref: string
  name: string
  /** 英文原名（ATAS / OpenMarket），作搜索别名。 */
  en: string
  category: IndicatorCategory
  placement: Placement
  source: 'ATAS' | 'OpenMarket' | 'ATAS · OpenMarket' | 'ATAS · TradingView' | 'TradingView'
  /** 需要外部数据（持仓量等）；无源时照常列出，标明需要什么。 */
  external?: string
}

export const INDICATOR_CATEGORIES: readonly (readonly [IndicatorCategory, string])[] = [
  ['orderflow', '订单流'],
  ['bidask', 'Delta 与量'],
  ['clusters', '足迹与分布'],
  ['book', '市场深度'],
  ['heat', '热力'],
  ['technical', '技术指标'],
  ['patterns', 'K 线形态'],
]

export const categoryName = (category: IndicatorCategory) =>
  INDICATOR_CATEGORIES.find(([id]) => id === category)?.[1] ?? category

const def = (
  ref: string,
  name: string,
  en: string,
  category: IndicatorCategory,
  placement: Placement,
  source: IndicatorDef['source'] = 'ATAS',
  external?: string,
): IndicatorDef => ({ ref, name, en, category, placement, source, ...(external ? { external } : {}) })

export const INDICATORS: readonly IndicatorDef[] = [
  def('ask-bid-volume-difference', '买卖量差柱', 'Ask/Bid Volume Difference Bars', 'bidask', '副图'),
  def('balance-of-power', '多空力量平衡', 'Balance of Power', 'bidask', '副图'),
  def('bid-ask', '主买主卖量', 'Bid Ask', 'bidask', '副图'),
  def('cumulative-daily-volume', '日内累计成交量', 'Cumulative Daily Volume', 'bidask', '副图'),
  def('cvd', 'CVD 累计成交量差', 'Cumulative Volume Delta', 'bidask', '副图'),
  def('cvd-pro', 'CVD pro 市场力量', 'CVD pro / Market Power', 'bidask', '副图'),
  def('cvd-pro-multi', 'CVD pro 多品种', 'CVD pro (multi) / Multi Market Powers', 'bidask', '副图'),
  def('delta', 'Delta 成交量差', 'Delta', 'bidask', '副图'),
  def('delta-strength', 'Delta 强度', 'Delta Strength', 'bidask', '标记'),
  def('delta-turnaround', 'Delta 反转', 'Delta Turnaround', 'bidask', '标记'),
  def('spread-volumes', '价差成交量', 'Spread Volumes Indicator', 'bidask', '叠加'),
  def('volume', '成交量', 'Volume', 'bidask', '副图', 'ATAS · OpenMarket'),
  def('volume-bar-range-ratio', '量程比', 'Volume Bar Range Ratio', 'bidask', '副图'),
  def('volume-on-chart', '图上成交量', 'Volume On The Chart', 'bidask', '标记'),
  def('volume-per-trade', '每笔成交量', 'Volume Per Trade', 'bidask', '副图'),
  def('volume-spike', '成交量异动', 'Volume spike detector', 'bidask', '副图', 'OpenMarket'),
  def('vsa-better-volume', 'VSA 优选成交量', 'VSA Better Volume', 'bidask', '副图'),
  def('vsa-wsd', 'VSA WSD 柱', 'VSA – WSD Histogram', 'bidask', '副图'),

  def('cluster-statistics', '集群统计', 'Cluster Statistics', 'clusters', '统计'),
  def('dynamic-levels', '动态价位', 'Dynamic Levels', 'clusters', '叠加'),
  def('dynamic-levels-channel', '动态价位通道', 'Dynamic Levels Channel', 'clusters', '叠加'),
  def('exhaustion', '衰竭', 'Exhaustion', 'clusters', 'flow'),
  def('imbalance-ratio', '失衡比率', 'Imbalance Ratio', 'clusters', '标记'),
  def('initial-balance', '初始平衡 IB', 'Initial Balance', 'clusters', '叠加'),
  def('maximum-levels', '最大量价位', 'Maximum Levels', 'clusters', '叠加'),
  def('stacked-imbalance', '堆叠失衡', 'Stacked Imbalance', 'clusters', 'flow'),
  def('unfinished-auction', '未完成拍卖', 'Unfinished Auction', 'clusters', '标记'),
  def('volume-profile-tpo', '成交量分布与 TPO', 'Volume profile & TPO', 'clusters', '叠加', 'ATAS · OpenMarket'),
  def(
    'volume-profile-auto-anchored',
    '自动锚定成交量分布',
    'Auto Anchored Volume Profile',
    'clusters',
    '叠加',
    'TradingView',
  ),
  def(
    'volume-profile-visible',
    '可见范围成交量分布',
    'Visible Range Volume Profile',
    'clusters',
    '叠加',
    'TradingView',
  ),
  def('vwap-twap', 'VWAP / TWAP', 'VWAP/TWAP', 'clusters', '叠加'),

  def('absorption', '吸收', 'Absorption', 'orderflow', '标记'),
  def('adaptive-big-trades', '自适应大单', 'Adaptive Big Trades', 'orderflow', '标记'),
  def('bars-volume-filter', 'K 线量过滤', "Bar's volume filter", 'orderflow', '标记'),
  def('bars-pattern', 'Bars Pattern', 'Bars Pattern', 'orderflow', '标记'),
  def('big-trades', '大单', 'Big Trades', 'orderflow', '标记'),
  def('breakout-retest', '突破回踩信号', 'Breakout and Retest Signals', 'orderflow', '标记'),
  def('oi-analyzer', '持仓量分析', 'OI Analyzer', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('on-balance-oi', '能量持仓量', 'On Balance Open Interest', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('open-interest', '持仓量', 'Open Interest', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('order-block', '订单块', 'Order Block', 'orderflow', '叠加'),
  def('order-flow', '订单流', 'Order Flow Indicator', 'orderflow', 'flow'),
  def('speed-of-tape', '成交速度', 'Speed of Tape', 'orderflow', '副图'),
  def('tape-patterns', '逐笔形态', 'Tape Patterns', 'orderflow', '标记'),

  def('depth-of-market', '图上市场深度', 'Depth Of Market', 'book', '叠加'),
  def('dom-levels', '市场深度价位', 'DOM levels', 'book', '叠加'),
  def('dom-power', '市场深度力量', 'DOM Power', 'book', '副图'),
  def('dom-strength', '市场深度强度', 'DOM Strength', 'book', '副图'),

  def('heat-cvd', 'CVD 热力', 'CVD (heatmap)', 'heat', '热力层'),
  def('heat-market-pressure', '市场压力热力', 'Market Pressure', 'heat', '热力层'),
  def('heat-price-change', '价格变动热力', 'Price Change', 'heat', '热力层'),
  def('heat-ohlc-plus', 'OHLC+ 热力', 'OHLC Plus', 'heat', '热力层'),
  def('heat-value-area', '价值区热力', 'Value Area', 'heat', '热力层'),
  def('heat-vwap', 'VWAP 热力', 'VWAP (heatmap)', 'heat', '热力层'),

  def('rsi', 'RSI 相对强弱', 'RSI · Relative Strength Index', 'technical', '副图', 'ATAS · OpenMarket'),
  def('bollinger', '布林带', 'Bollinger Bands', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('macd', 'MACD', 'MACD', 'technical', '副图', 'ATAS · OpenMarket'),
  def('ema', 'EMA 指数均线', 'EMA · Exponential Moving Average', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('sma', 'SMA 均线', 'SMA · Simple Moving Average', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('ma-price-cross', '价格穿均线', 'MovingAvg Cross', 'technical', '标记', 'TradingView'),
  def('ma2-cross', '双均线交叉', 'MovingAvg2Line Cross', 'technical', '标记', 'TradingView'),
  def('rsi-divergence', 'RSI 背离', 'RSI Divergence Indicator', 'technical', '副图', 'TradingView'),
  def('ichimoku', '一目均衡表', 'Ichimoku', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('stochastic', '随机指标 KD', 'Stochastic', 'technical', '副图', 'ATAS · OpenMarket'),
  def('kd-fast', '快速 KD', 'KD - Fast', 'technical', '副图'),
  def('kd-slow', '慢速 KD', 'KD - Slow', 'technical', '副图'),
  def('kdj', 'KDJ', 'KDJ', 'technical', '副图'),
  def('double-stochastic', '双随机', 'Double Stochastic', 'technical', '副图'),
  def('double-stochastic-bressert', '布氏双随机', 'Double Stochastic - Bressert', 'technical', '副图'),
  def('stochastic-dinapoli', '迪纳波利优选随机', 'Preferred Stochastic - DiNapoli', 'technical', '副图'),
  def('stochastic-percentile', '百分位随机', 'Stochastic - Percentile', 'technical', '副图'),
  def('stochastic-momentum', '随机动量指数 SMI', 'Stochastic Momentum Index', 'technical', '副图'),
  def('cci', 'CCI 顺势指标', 'CCI · Commodity Channel Index', 'technical', '副图', 'ATAS · OpenMarket'),
  def('mfi', 'MFI 资金流量', 'MFI · Money Flow Index', 'technical', '副图', 'ATAS · OpenMarket'),
  def('obv', 'OBV 能量潮', 'OBV · On Balance Volume', 'technical', '副图', 'ATAS · OpenMarket'),
  def('adl', 'ADL 累积派发线', 'ADL · Accumulation/Distribution Line', 'technical', '副图', 'OpenMarket'),
  def('adx', 'ADX 趋向指标', 'ADX · Average Directional Index', 'technical', '副图', 'ATAS · OpenMarket'),
  def('ama', '自适应均线 AMA', 'Adaptive Moving Average', 'technical', '叠加'),
  def('kama', '考夫曼自适应均线 KAMA', "Kaufman's Adaptive Moving Average (KAMA)", 'technical', '叠加', 'TradingView'),
  def('smi', '随机动量指数 SMI（含 EMA 线）', 'Stochastic Momentum Index (SMI)', 'technical', '副图', 'TradingView'),
  def('chandelier-exit', '吊灯止损', 'Chandelier Exit', 'technical', '叠加', 'TradingView'),
  def('pmo', '价格动量震荡 PMO', 'Price Momentum Oscillator (PMO)', 'technical', '副图', 'TradingView'),
  def('linear-regression', '线性回归通道', 'Linear Regression', 'technical', '叠加', 'TradingView'),
  def('adaptive-rsi-ma', '自适应 RSI 均线', 'Adaptive RSI Moving Average', 'technical', '叠加'),
  def('bill-williams-ma', '比尔威廉斯均线 BWMA', 'Bill Williams Moving Average', 'technical', '叠加'),
  def('block-ma', '分块均线', 'Block Moving Average', 'technical', '叠加'),
  def('gmma', '顾比均线组 GMMA', 'Guppy Multiple Moving Average', 'technical', '叠加', 'ATAS · TradingView'),
  def('moving-median', '移动中位数', 'Moving Median', 'technical', '叠加'),
  def('skip-zeros-sma', '跳零简单均线', 'Simple Moving Average - Skip Zeros', 'technical', '叠加'),
  def('sine-wave-wma', '正弦加权均线', 'Sine-Wave Weighted Moving Average', 'technical', '叠加'),
  def('t3', 'T3 均线', 'T3', 'technical', '叠加'),
  def('triangular-ma', '三角均线 TMA', 'Triangular Moving Average', 'technical', '叠加'),
  def('zlema', '零滞后 EMA', 'Zero Lag Exponential Moving Average', 'technical', '叠加'),
  def('auto-fib-extension', '自动斐波那契扩展', 'Auto Fib Extension', 'technical', '叠加', 'TradingView'),
  def('auto-fib-retracement', '自动斐波那契回撤', 'Auto Fib Retracement', 'technical', '叠加', 'TradingView'),
  def('auto-key-levels', '自动关键价位', 'Auto Key Levels', 'technical', '叠加', 'TradingView'),
  def('ma-channel', '均线通道', 'Moving Average Channel', 'technical', '叠加', 'TradingView'),
  def('ma-hamming', '汉明窗均线', 'Moving Average Hamming', 'technical', '叠加', 'TradingView'),
  def('ma-multiple', '多重均线', 'Moving Average Multiple', 'technical', '叠加', 'TradingView'),
  def('visible-average-price', '可见区均价', 'Visible Average Price', 'technical', '叠加', 'TradingView'),
  def('psar', '抛物线 SAR', 'Parabolic SAR', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('volume-bubbles', '成交量气泡', 'Volume Bubbles', 'technical', '标记', 'OpenMarket'),
  def('bar-statistics', 'K 线统计', 'Bar Statistics', 'technical', '统计', 'OpenMarket'),
  def('pivots', '标准枢轴点', 'Pivot Points Standard · Pivots', 'technical', '叠加', 'ATAS · TradingView'),
  def('pivots-high-low', '高低点枢轴', 'Pivot Points High Low', 'technical', '标记', 'TradingView'),
  def('zigzag', '之字转向 ZigZag', 'Zig Zag', 'technical', '叠加', 'TradingView'),
  def('zigzag-pro', 'ZigZag pro', 'ZigZag pro', 'technical', '叠加'),
  def('td-sequential', 'TD 序列', 'TD Sequential', 'technical', '标记'),
  def('session-color', '时段着色', 'Session Color', 'technical', '叠加'),
  def('round-numbers', '整数关口', 'Round Numbers', 'technical', '叠加'),
  def('daily-lines', '日线价位', 'Daily Lines', 'technical', '叠加'),
  def('gaps', '缺口', 'Gaps', 'technical', '叠加', 'ATAS · TradingView'),
  def('fvg', 'FVG 公允价值缺口', 'FVG · Fair Value Gap', 'technical', '叠加'),
  ...PINE_CATALOG.map((item) =>
    item.kind === 'pattern'
      ? def(item.id, item.title, item.en, 'patterns', '标记', 'TradingView')
      : def(item.id, item.title, item.en, 'technical', studyDef(item.id)?.overlay ? '叠加' : '副图', 'TradingView'),
  ),
]

const BY_REF = new Map(INDICATORS.map((item) => [item.ref, item]))
export const indicatorDef = (ref: string) => BY_REF.get(ref)

/** 指标还差什么数据才能算：已有计算实现的（只要 K 线，或 K 线自带的主动买入量）不差；订单流要逐笔；盘口与热力要 L2；外部数据单列。 */
export function requirementOf(item: IndicatorDef): string | null {
  if (studyDef(item.ref)) return null
  if (item.external) return item.external
  if (item.category === 'technical') return null
  if (item.category === 'book' || item.category === 'heat') return 'L2'
  return '逐笔'
}

export type IndicatorHit = { item: IndicatorDef; alias: boolean }

/** 搜索：中文名、英文原名、ref 都能命中；只靠英文原名命中的标 alias（列表里显示「匹配 …」）。名称开头命中排前面。 */
export function searchIndicators(query: string, pool: readonly IndicatorDef[] = INDICATORS): IndicatorHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return pool.map((item) => ({ item, alias: false }))
  const hits: (IndicatorHit & { rank: number })[] = []
  for (const item of pool) {
    const name = item.name.toLowerCase()
    const en = item.en.toLowerCase()
    if (name.includes(needle)) hits.push({ item, alias: false, rank: name.startsWith(needle) ? 0 : 1 })
    else if (en.includes(needle) || item.ref.includes(needle))
      hits.push({ item, alias: true, rank: en.startsWith(needle) ? 2 : 3 })
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ item, alias }) => ({ item, alias }))
}

export type IndicatorPreset = { id: string; title: string; purpose: string; refs: readonly string[] }

/** 「发现」页的常用组合：只是内置指标的成套添加，不带任何数据。 */
export const PRESETS: readonly IndicatorPreset[] = [
  {
    id: 'delta-divergence',
    title: 'Delta 背离',
    purpose: '看价格新高新低时主动买卖跟不跟',
    refs: ['cvd', 'delta', 'delta-turnaround'],
  },
  {
    id: 'absorption',
    title: '吸收与衰竭',
    purpose: '找大单被吃掉、推不动的价位',
    refs: ['absorption', 'exhaustion', 'stacked-imbalance', 'unfinished-auction'],
  },
  {
    id: 'big-money',
    title: '大单追踪',
    purpose: '跟踪大资金进出与成交节奏',
    refs: ['big-trades', 'adaptive-big-trades', 'speed-of-tape'],
  },
  {
    id: 'value-area',
    title: '价值区与开盘',
    purpose: '日内结构：价值区、VWAP、初始平衡',
    refs: ['volume-profile-tpo', 'vwap-twap', 'initial-balance'],
  },
  {
    id: 'book-pressure',
    title: '市场深度压力',
    purpose: '挂单墙与市场深度力量的变化',
    refs: ['depth-of-market', 'dom-power', 'heat-market-pressure'],
  },
  {
    id: 'classic',
    title: '经典技术',
    purpose: '只要 K 线，不需要订单流数据',
    refs: ['ema', 'bollinger', 'rsi', 'macd'],
  },
]
