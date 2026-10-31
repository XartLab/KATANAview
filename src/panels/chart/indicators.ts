// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { PINE_CATALOG, studyDef } from '@katanaview/chart'
import { otherNames } from '../../i18n/names'
import { PINE_TITLES } from './pine-titles'

// 指标目录：前端一张静态表。名称与分组来自 design/katana-console/project/atas.md §2.2
// （ATAS 46 个 order-flow 逐个 + Heatmap 指标 + 已点名的 technical）与 OpenMarket 的 16 个内置 Technical；
// ATAS 没有、TradingView 有的（可见范围成交量分布）标 TradingView。
// TradingView 内置指标与 K 线形态从 @katanaview/chart 的 PINE_CATALOG 来（搬自 lightweight-charts-indicators）。
// 名字在文案目录里（#1505）：显式 id `study.<ref>.title`，中文是源文，英文原名（ATAS / OpenMarket / TradingView）在 en.po；
// 显示当前语言的名字，别的语言里的写法作搜索别名（命中时显示「匹配 …」，照 OpenMarket）。算法在 @katanaview/chart 的指标注册表里，
// ref 相同的就能画；其余等逐笔 / L2 数据接进来再做。

export type IndicatorCategory = 'bidask' | 'clusters' | 'orderflow' | 'book' | 'heat' | 'technical' | 'patterns'
export type Placement = '副图' | '叠加' | '标记' | 'flow' | '统计' | '热力层'

export type IndicatorDef = {
  ref: string
  /** 名字的文案，现读当前界面语言；显式 id study.<ref>.title。 */
  readonly title: () => string
  /** 当前界面语言的名字（现读，切语言跟着变；不要展开复制本对象，展开会把它定死）。 */
  readonly name: string
  /** 别的语言里的写法，搜索用：英文原名（en 目录加载过才有）和中文源文。 */
  readonly aliases: readonly string[]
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
  title: () => string,
  category: IndicatorCategory,
  placement: Placement,
  source: IndicatorDef['source'] = 'ATAS',
  external?: string,
): IndicatorDef => ({
  ref,
  title,
  category,
  placement,
  source,
  ...(external ? { external } : {}),
  get name() {
    return title()
  },
  get aliases() {
    return otherNames(`study.${ref}.title`)
  },
})

export const INDICATORS: readonly IndicatorDef[] = [
  def(
    'ask-bid-volume-difference',
    () => i18n._({ id: 'study.ask-bid-volume-difference.title', message: '买卖量差柱' }),
    'bidask',
    '副图',
  ),
  def(
    'balance-of-power',
    () => i18n._({ id: 'study.balance-of-power.title', message: '多空力量平衡' }),
    'bidask',
    '副图',
  ),
  def('bid-ask', () => i18n._({ id: 'study.bid-ask.title', message: '主买主卖量' }), 'bidask', '副图'),
  def(
    'cumulative-daily-volume',
    () => i18n._({ id: 'study.cumulative-daily-volume.title', message: '日内累计成交量' }),
    'bidask',
    '副图',
  ),
  def('cvd', () => i18n._({ id: 'study.cvd.title', message: 'CVD 累计成交量差' }), 'bidask', '副图'),
  def('cvd-pro', () => i18n._({ id: 'study.cvd-pro.title', message: 'CVD pro 市场力量' }), 'bidask', '副图'),
  def('cvd-pro-multi', () => i18n._({ id: 'study.cvd-pro-multi.title', message: 'CVD pro 多品种' }), 'bidask', '副图'),
  def('delta', () => i18n._({ id: 'study.delta.title', message: 'Delta 成交量差' }), 'bidask', '副图'),
  def('delta-strength', () => i18n._({ id: 'study.delta-strength.title', message: 'Delta 强度' }), 'bidask', '标记'),
  def(
    'delta-turnaround',
    () => i18n._({ id: 'study.delta-turnaround.title', message: 'Delta 反转' }),
    'bidask',
    '标记',
  ),
  def('spread-volumes', () => i18n._({ id: 'study.spread-volumes.title', message: '价差成交量' }), 'bidask', '叠加'),
  def('volume', () => i18n._({ id: 'study.volume.title', message: '成交量' }), 'bidask', '副图', 'ATAS · OpenMarket'),
  def(
    'volume-bar-range-ratio',
    () => i18n._({ id: 'study.volume-bar-range-ratio.title', message: '量程比' }),
    'bidask',
    '副图',
  ),
  def('volume-on-chart', () => i18n._({ id: 'study.volume-on-chart.title', message: '图上成交量' }), 'bidask', '标记'),
  def(
    'volume-per-trade',
    () => i18n._({ id: 'study.volume-per-trade.title', message: '每笔成交量' }),
    'bidask',
    '副图',
  ),
  def(
    'volume-spike',
    () => i18n._({ id: 'study.volume-spike.title', message: '成交量异动' }),
    'bidask',
    '副图',
    'OpenMarket',
  ),
  def(
    'vsa-better-volume',
    () => i18n._({ id: 'study.vsa-better-volume.title', message: 'VSA 优选成交量' }),
    'bidask',
    '副图',
  ),
  def('vsa-wsd', () => i18n._({ id: 'study.vsa-wsd.title', message: 'VSA WSD 柱' }), 'bidask', '副图'),

  def(
    'cluster-statistics',
    () => i18n._({ id: 'study.cluster-statistics.title', message: '集群统计' }),
    'clusters',
    '统计',
  ),
  def('dynamic-levels', () => i18n._({ id: 'study.dynamic-levels.title', message: '动态价位' }), 'clusters', '叠加'),
  def(
    'dynamic-levels-channel',
    () => i18n._({ id: 'study.dynamic-levels-channel.title', message: '动态价位通道' }),
    'clusters',
    '叠加',
  ),
  def('exhaustion', () => i18n._({ id: 'study.exhaustion.title', message: '衰竭' }), 'clusters', 'flow'),
  def('imbalance-ratio', () => i18n._({ id: 'study.imbalance-ratio.title', message: '失衡比率' }), 'clusters', '标记'),
  def(
    'initial-balance',
    () => i18n._({ id: 'study.initial-balance.title', message: '初始平衡 IB' }),
    'clusters',
    '叠加',
  ),
  def('maximum-levels', () => i18n._({ id: 'study.maximum-levels.title', message: '最大量价位' }), 'clusters', '叠加'),
  def(
    'stacked-imbalance',
    () => i18n._({ id: 'study.stacked-imbalance.title', message: '堆叠失衡' }),
    'clusters',
    'flow',
  ),
  def(
    'unfinished-auction',
    () => i18n._({ id: 'study.unfinished-auction.title', message: '未完成拍卖' }),
    'clusters',
    '标记',
  ),
  def(
    'volume-profile-tpo',
    () => i18n._({ id: 'study.volume-profile-tpo.title', message: '成交量分布与 TPO' }),
    'clusters',
    '叠加',
    'ATAS · OpenMarket',
  ),
  def(
    'volume-profile-auto-anchored',
    () => i18n._({ id: 'study.volume-profile-auto-anchored.title', message: '自动锚定成交量分布' }),
    'clusters',
    '叠加',
    'TradingView',
  ),
  def(
    'volume-profile-visible',
    () => i18n._({ id: 'study.volume-profile-visible.title', message: '可见范围成交量分布' }),
    'clusters',
    '叠加',
    'TradingView',
  ),
  def('vwap-twap', () => i18n._({ id: 'study.vwap-twap.title', message: 'VWAP / TWAP' }), 'clusters', '叠加'),

  def('absorption', () => i18n._({ id: 'study.absorption.title', message: '吸收' }), 'orderflow', '标记'),
  def(
    'adaptive-big-trades',
    () => i18n._({ id: 'study.adaptive-big-trades.title', message: '自适应大单' }),
    'orderflow',
    '标记',
  ),
  def(
    'bars-volume-filter',
    () => i18n._({ id: 'study.bars-volume-filter.title', message: 'K 线量过滤' }),
    'orderflow',
    '标记',
  ),
  def('bars-pattern', () => i18n._({ id: 'study.bars-pattern.title', message: 'Bars Pattern' }), 'orderflow', '标记'),
  def('big-trades', () => i18n._({ id: 'study.big-trades.title', message: '大单' }), 'orderflow', '标记'),
  def(
    'breakout-retest',
    () => i18n._({ id: 'study.breakout-retest.title', message: '突破回踩信号' }),
    'orderflow',
    '标记',
  ),
  def(
    'oi-analyzer',
    () => i18n._({ id: 'study.oi-analyzer.title', message: '持仓量分析' }),
    'orderflow',
    '副图',
    'ATAS',
    '持仓量',
  ),
  def(
    'on-balance-oi',
    () => i18n._({ id: 'study.on-balance-oi.title', message: '能量持仓量' }),
    'orderflow',
    '副图',
    'ATAS',
    '持仓量',
  ),
  def(
    'open-interest',
    () => i18n._({ id: 'study.open-interest.title', message: '持仓量' }),
    'orderflow',
    '副图',
    'ATAS',
    '持仓量',
  ),
  def('order-block', () => i18n._({ id: 'study.order-block.title', message: '订单块' }), 'orderflow', '叠加'),
  def('order-flow', () => i18n._({ id: 'study.order-flow.title', message: '订单流' }), 'orderflow', 'flow'),
  def('speed-of-tape', () => i18n._({ id: 'study.speed-of-tape.title', message: '成交速度' }), 'orderflow', '副图'),
  def('tape-patterns', () => i18n._({ id: 'study.tape-patterns.title', message: '逐笔形态' }), 'orderflow', '标记'),

  def('depth-of-market', () => i18n._({ id: 'study.depth-of-market.title', message: '图上市场深度' }), 'book', '叠加'),
  def('dom-levels', () => i18n._({ id: 'study.dom-levels.title', message: '市场深度价位' }), 'book', '叠加'),
  def('dom-power', () => i18n._({ id: 'study.dom-power.title', message: '市场深度力量' }), 'book', '副图'),
  def('dom-strength', () => i18n._({ id: 'study.dom-strength.title', message: '市场深度强度' }), 'book', '副图'),

  def('heat-cvd', () => i18n._({ id: 'study.heat-cvd.title', message: 'CVD 热力' }), 'heat', '热力层'),
  def(
    'heat-market-pressure',
    () => i18n._({ id: 'study.heat-market-pressure.title', message: '市场压力热力' }),
    'heat',
    '热力层',
  ),
  def(
    'heat-price-change',
    () => i18n._({ id: 'study.heat-price-change.title', message: '价格变动热力' }),
    'heat',
    '热力层',
  ),
  def('heat-ohlc-plus', () => i18n._({ id: 'study.heat-ohlc-plus.title', message: 'OHLC+ 热力' }), 'heat', '热力层'),
  def('heat-value-area', () => i18n._({ id: 'study.heat-value-area.title', message: '价值区热力' }), 'heat', '热力层'),
  def('heat-vwap', () => i18n._({ id: 'study.heat-vwap.title', message: 'VWAP 热力' }), 'heat', '热力层'),

  def(
    'rsi',
    () => i18n._({ id: 'study.rsi.title', message: 'RSI 相对强弱' }),
    'technical',
    '副图',
    'ATAS · OpenMarket',
  ),
  def(
    'bollinger',
    () => i18n._({ id: 'study.bollinger.title', message: '布林带' }),
    'technical',
    '叠加',
    'ATAS · OpenMarket',
  ),
  def('macd', () => i18n._({ id: 'study.macd.title', message: 'MACD' }), 'technical', '副图', 'ATAS · OpenMarket'),
  def(
    'ema',
    () => i18n._({ id: 'study.ema.title', message: 'EMA 指数均线' }),
    'technical',
    '叠加',
    'ATAS · OpenMarket',
  ),
  def('sma', () => i18n._({ id: 'study.sma.title', message: 'SMA 均线' }), 'technical', '叠加', 'ATAS · OpenMarket'),
  def(
    'ma-price-cross',
    () => i18n._({ id: 'study.ma-price-cross.title', message: '价格穿均线' }),
    'technical',
    '标记',
    'TradingView',
  ),
  def(
    'ma2-cross',
    () => i18n._({ id: 'study.ma2-cross.title', message: '双均线交叉' }),
    'technical',
    '标记',
    'TradingView',
  ),
  def(
    'rsi-divergence',
    () => i18n._({ id: 'study.rsi-divergence.title', message: 'RSI 背离' }),
    'technical',
    '副图',
    'TradingView',
  ),
  def(
    'ichimoku',
    () => i18n._({ id: 'study.ichimoku.title', message: '一目均衡表' }),
    'technical',
    '叠加',
    'ATAS · OpenMarket',
  ),
  def(
    'stochastic',
    () => i18n._({ id: 'study.stochastic.title', message: '随机指标 KD' }),
    'technical',
    '副图',
    'ATAS · OpenMarket',
  ),
  def('kd-fast', () => i18n._({ id: 'study.kd-fast.title', message: '快速 KD' }), 'technical', '副图'),
  def('kd-slow', () => i18n._({ id: 'study.kd-slow.title', message: '慢速 KD' }), 'technical', '副图'),
  def('kdj', () => i18n._({ id: 'study.kdj.title', message: 'KDJ' }), 'technical', '副图'),
  def(
    'double-stochastic',
    () => i18n._({ id: 'study.double-stochastic.title', message: '双随机' }),
    'technical',
    '副图',
  ),
  def(
    'double-stochastic-bressert',
    () => i18n._({ id: 'study.double-stochastic-bressert.title', message: '布氏双随机' }),
    'technical',
    '副图',
  ),
  def(
    'stochastic-dinapoli',
    () => i18n._({ id: 'study.stochastic-dinapoli.title', message: '迪纳波利优选随机' }),
    'technical',
    '副图',
  ),
  def(
    'stochastic-percentile',
    () => i18n._({ id: 'study.stochastic-percentile.title', message: '百分位随机' }),
    'technical',
    '副图',
  ),
  def(
    'stochastic-momentum',
    () => i18n._({ id: 'study.stochastic-momentum.title', message: '随机动量指数 SMI' }),
    'technical',
    '副图',
  ),
  def(
    'cci',
    () => i18n._({ id: 'study.cci.title', message: 'CCI 顺势指标' }),
    'technical',
    '副图',
    'ATAS · OpenMarket',
  ),
  def(
    'mfi',
    () => i18n._({ id: 'study.mfi.title', message: 'MFI 资金流量' }),
    'technical',
    '副图',
    'ATAS · OpenMarket',
  ),
  def('obv', () => i18n._({ id: 'study.obv.title', message: 'OBV 能量潮' }), 'technical', '副图', 'ATAS · OpenMarket'),
  def('adl', () => i18n._({ id: 'study.adl.title', message: 'ADL 累积派发线' }), 'technical', '副图', 'OpenMarket'),
  def(
    'adx',
    () => i18n._({ id: 'study.adx.title', message: 'ADX 趋向指标' }),
    'technical',
    '副图',
    'ATAS · OpenMarket',
  ),
  def('ama', () => i18n._({ id: 'study.ama.title', message: '自适应均线 AMA' }), 'technical', '叠加'),
  def(
    'kama',
    () => i18n._({ id: 'study.kama.title', message: '考夫曼自适应均线 KAMA' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'smi',
    () => i18n._({ id: 'study.smi.title', message: '随机动量指数 SMI（含 EMA 线）' }),
    'technical',
    '副图',
    'TradingView',
  ),
  def(
    'chandelier-exit',
    () => i18n._({ id: 'study.chandelier-exit.title', message: '吊灯止损' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def('pmo', () => i18n._({ id: 'study.pmo.title', message: '价格动量震荡 PMO' }), 'technical', '副图', 'TradingView'),
  def(
    'linear-regression',
    () => i18n._({ id: 'study.linear-regression.title', message: '线性回归通道' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'adaptive-rsi-ma',
    () => i18n._({ id: 'study.adaptive-rsi-ma.title', message: '自适应 RSI 均线' }),
    'technical',
    '叠加',
  ),
  def(
    'bill-williams-ma',
    () => i18n._({ id: 'study.bill-williams-ma.title', message: '比尔威廉斯均线 BWMA' }),
    'technical',
    '叠加',
  ),
  def('block-ma', () => i18n._({ id: 'study.block-ma.title', message: '分块均线' }), 'technical', '叠加'),
  def(
    'gmma',
    () => i18n._({ id: 'study.gmma.title', message: '顾比均线组 GMMA' }),
    'technical',
    '叠加',
    'ATAS · TradingView',
  ),
  def('moving-median', () => i18n._({ id: 'study.moving-median.title', message: '移动中位数' }), 'technical', '叠加'),
  def(
    'skip-zeros-sma',
    () => i18n._({ id: 'study.skip-zeros-sma.title', message: '跳零简单均线' }),
    'technical',
    '叠加',
  ),
  def('sine-wave-wma', () => i18n._({ id: 'study.sine-wave-wma.title', message: '正弦加权均线' }), 'technical', '叠加'),
  def('t3', () => i18n._({ id: 'study.t3.title', message: 'T3 均线' }), 'technical', '叠加'),
  def('triangular-ma', () => i18n._({ id: 'study.triangular-ma.title', message: '三角均线 TMA' }), 'technical', '叠加'),
  def('zlema', () => i18n._({ id: 'study.zlema.title', message: '零滞后 EMA' }), 'technical', '叠加'),
  def(
    'auto-fib-extension',
    () => i18n._({ id: 'study.auto-fib-extension.title', message: '自动斐波那契扩展' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'auto-fib-retracement',
    () => i18n._({ id: 'study.auto-fib-retracement.title', message: '自动斐波那契回撤' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'auto-key-levels',
    () => i18n._({ id: 'study.auto-key-levels.title', message: '自动关键价位' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'ma-channel',
    () => i18n._({ id: 'study.ma-channel.title', message: '均线通道' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'ma-hamming',
    () => i18n._({ id: 'study.ma-hamming.title', message: '汉明窗均线' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'ma-multiple',
    () => i18n._({ id: 'study.ma-multiple.title', message: '多重均线' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'visible-average-price',
    () => i18n._({ id: 'study.visible-average-price.title', message: '可见区均价' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def(
    'psar',
    () => i18n._({ id: 'study.psar.title', message: '抛物线 SAR' }),
    'technical',
    '叠加',
    'ATAS · OpenMarket',
  ),
  def(
    'volume-bubbles',
    () => i18n._({ id: 'study.volume-bubbles.title', message: '成交量气泡' }),
    'technical',
    '标记',
    'OpenMarket',
  ),
  def(
    'bar-statistics',
    () => i18n._({ id: 'study.bar-statistics.title', message: 'K 线统计' }),
    'technical',
    '统计',
    'OpenMarket',
  ),
  def(
    'pivots',
    () => i18n._({ id: 'study.pivots.title', message: '标准枢轴点' }),
    'technical',
    '叠加',
    'ATAS · TradingView',
  ),
  def(
    'pivots-high-low',
    () => i18n._({ id: 'study.pivots-high-low.title', message: '高低点枢轴' }),
    'technical',
    '标记',
    'TradingView',
  ),
  def(
    'zigzag',
    () => i18n._({ id: 'study.zigzag.title', message: '之字转向 ZigZag' }),
    'technical',
    '叠加',
    'TradingView',
  ),
  def('zigzag-pro', () => i18n._({ id: 'study.zigzag-pro.title', message: 'ZigZag pro' }), 'technical', '叠加'),
  def('td-sequential', () => i18n._({ id: 'study.td-sequential.title', message: 'TD 序列' }), 'technical', '标记'),
  def('session-color', () => i18n._({ id: 'study.session-color.title', message: '时段着色' }), 'technical', '叠加'),
  def('round-numbers', () => i18n._({ id: 'study.round-numbers.title', message: '整数关口' }), 'technical', '叠加'),
  def('daily-lines', () => i18n._({ id: 'study.daily-lines.title', message: '日线价位' }), 'technical', '叠加'),
  def('gaps', () => i18n._({ id: 'study.gaps.title', message: '缺口' }), 'technical', '叠加', 'ATAS · TradingView'),
  def('fvg', () => i18n._({ id: 'study.fvg.title', message: 'FVG 公允价值缺口' }), 'technical', '叠加'),
  ...PINE_CATALOG.map((item) => {
    // 图表包新增了指标而这里还没给名字时，先用包里的中文名（pine-titles.test.ts 会红，逼着补）。
    const title = PINE_TITLES[item.id] ?? (() => item.title)
    return item.kind === 'pattern'
      ? def(item.id, title, 'patterns', '标记', 'TradingView')
      : def(item.id, title, 'technical', studyDef(item.id)?.overlay ? '叠加' : '副图', 'TradingView')
  }),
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

/** alias 是只靠别的写法（英文原名、中文源文、ref）命中时命中的那个，列表里显示「匹配 …」；靠名字命中是 null。 */
export type IndicatorHit = { item: IndicatorDef; alias: string | null }

/** 搜索：当前语言的名字、别的语言里的写法、ref 都能命中；只靠别名命中的带上 alias。名称开头命中排前面。 */
export function searchIndicators(query: string, pool: readonly IndicatorDef[] = INDICATORS): IndicatorHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return pool.map((item) => ({ item, alias: null }))
  const hits: (IndicatorHit & { rank: number })[] = []
  for (const item of pool) {
    const name = item.name.toLowerCase()
    if (name.includes(needle)) {
      hits.push({ item, alias: null, rank: name.startsWith(needle) ? 0 : 1 })
      continue
    }
    const aliases = item.aliases
    const matched = aliases.find((alias) => alias.toLowerCase().includes(needle))
    if (matched) hits.push({ item, alias: matched, rank: matched.toLowerCase().startsWith(needle) ? 2 : 3 })
    else if (item.ref.includes(needle)) hits.push({ item, alias: aliases[0] ?? item.ref, rank: 3 })
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ item, alias }) => ({ item, alias }))
}

export type IndicatorPreset = {
  id: string
  /** 当前界面语言的标题与说明（现读）。文案 id 是 study.preset.<id>.title / .description。 */
  readonly title: string
  readonly purpose: string
  refs: readonly string[]
}

const preset = (id: string, title: () => string, purpose: () => string, refs: readonly string[]): IndicatorPreset => ({
  id,
  refs,
  get title() {
    return title()
  },
  get purpose() {
    return purpose()
  },
})

/** 「发现」页的常用组合：只是内置指标的成套添加，不带任何数据。 */
export const PRESETS: readonly IndicatorPreset[] = [
  preset(
    'delta-divergence',
    () => i18n._({ id: 'study.preset.delta-divergence.title', message: 'Delta 背离' }),
    () => i18n._({ id: 'study.preset.delta-divergence.description', message: '看价格新高新低时主动买卖跟不跟' }),
    ['cvd', 'delta', 'delta-turnaround'],
  ),
  preset(
    'absorption',
    () => i18n._({ id: 'study.preset.absorption.title', message: '吸收与衰竭' }),
    () => i18n._({ id: 'study.preset.absorption.description', message: '找大单被吃掉、推不动的价位' }),
    ['absorption', 'exhaustion', 'stacked-imbalance', 'unfinished-auction'],
  ),
  preset(
    'big-money',
    () => i18n._({ id: 'study.preset.big-money.title', message: '大单追踪' }),
    () => i18n._({ id: 'study.preset.big-money.description', message: '跟踪大资金进出与成交节奏' }),
    ['big-trades', 'adaptive-big-trades', 'speed-of-tape'],
  ),
  preset(
    'value-area',
    () => i18n._({ id: 'study.preset.value-area.title', message: '价值区与开盘' }),
    () => i18n._({ id: 'study.preset.value-area.description', message: '日内结构：价值区、VWAP、初始平衡' }),
    ['volume-profile-tpo', 'vwap-twap', 'initial-balance'],
  ),
  preset(
    'book-pressure',
    () => i18n._({ id: 'study.preset.book-pressure.title', message: '市场深度压力' }),
    () => i18n._({ id: 'study.preset.book-pressure.description', message: '挂单墙与市场深度力量的变化' }),
    ['depth-of-market', 'dom-power', 'heat-market-pressure'],
  ),
  preset(
    'classic',
    () => i18n._({ id: 'study.preset.classic.title', message: '经典技术' }),
    () => i18n._({ id: 'study.preset.classic.description', message: '只要 K 线，不需要订单流数据' }),
    ['ema', 'bollinger', 'rsi', 'macd'],
  ),
]
