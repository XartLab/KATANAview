// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { PINE_CATALOG, studyDef } from '@katanaview/chart'
import { otherNames } from '../../../i18n/names'
import type { SearchMarket } from '../../kit/symbol/search-market'
import { PINE_BUNDLED } from './pine-bundled'
import { PINE_TITLES } from './pine-titles'

// 指标目录：前端一张静态表。名称与分组来自 design/katana-console/project/atas.md §2.2
// （ATAS 46 个 order-flow 逐个 + Heatmap 指标 + 已点名的 technical）与 OpenMarket 的 16 个内置 Technical；
// ATAS 没有、TradingView 有的（可见范围成交量分布）标 TradingView。
// TradingView 内置指标与 K 线形态从 @katanaview/chart 的 PINE_CATALOG 来（搬自 lightweight-charts-indicators）。
// 名字在文案目录里（#1505）：显式 id `study.<ref>.title`，中文是源文，英文原名（ATAS / OpenMarket / TradingView）在 en.po；
// 显示当前语言的名字，别的语言里的写法作搜索别名（命中时显示「匹配 …」，照 OpenMarket）。算法在 @katanaview/chart 的指标注册表里，
// ref 相同的就能画；其余等逐笔 / L2 数据接进来再做。

export type IndicatorCategory = 'bidask' | 'clusters' | 'orderflow' | 'book' | 'heat' | 'technical' | 'patterns'
export type Placement = 'pane' | 'overlay' | 'marker' | 'flow' | 'stat' | 'heat'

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
  /** TSP：tick-stock-panel（MIT）的 A 股口径（振幅、量比，#2709；涨跌停标记与连板）。 */
  source: 'ATAS' | 'OpenMarket' | 'ATAS · OpenMarket' | 'ATAS · TradingView' | 'TradingView' | 'Pine' | 'TSP'
  /** 一句话说明与较长的说明（现读当前界面语言）：只有自带的 Pine 指标写了，列表里显示、悬停看全文。 */
  readonly summary?: string
  readonly description?: string
  /** 需要外部数据（持仓量等）；无源时照常列出，标明需要什么。 */
  external?: 'open-interest'
}

export const INDICATOR_CATEGORIES: readonly IndicatorCategory[] = [
  'orderflow',
  'bidask',
  'clusters',
  'book',
  'heat',
  'technical',
  'patterns',
]

/** 分类的名字，现读当前界面语言（显式 id indicator.category.<类>.title）。 */
const CATEGORY_NAME: Record<IndicatorCategory, () => string> = {
  orderflow: () => i18n._({ id: 'indicator.category.orderflow.title', message: '订单流' }),
  bidask: () => i18n._({ id: 'indicator.category.bidask.title', message: 'Delta 与量' }),
  clusters: () => i18n._({ id: 'indicator.category.clusters.title', message: '足迹与分布' }),
  book: () => i18n._({ id: 'indicator.category.book.title', message: '市场深度' }),
  heat: () => i18n._({ id: 'indicator.category.heat.title', message: '热力' }),
  technical: () => i18n._({ id: 'indicator.category.technical.title', message: '技术指标' }),
  patterns: () => i18n._({ id: 'indicator.category.patterns.title', message: 'K 线形态' }),
}

export const categoryName = (category: IndicatorCategory) => CATEGORY_NAME[category]()

/** 位置的名字（副图、叠加……），现读当前界面语言。 */
const PLACEMENT_NAME: Record<Placement, () => string> = {
  pane: () => i18n._({ id: 'indicator.placement.pane.title', message: '副图' }),
  overlay: () => i18n._({ id: 'indicator.placement.overlay.title', message: '叠加' }),
  marker: () => i18n._({ id: 'indicator.placement.marker.title', message: '标记' }),
  flow: () => i18n._({ id: 'indicator.placement.flow.title', message: '订单流' }),
  stat: () => i18n._({ id: 'indicator.placement.stat.title', message: '统计' }),
  heat: () => i18n._({ id: 'indicator.placement.heat.title', message: '热力层' }),
}

export const placementName = (placement: Placement) => PLACEMENT_NAME[placement]()

// 搜索别名（只用来搜，不显示）：术语表里的旧名、缩写与换名前的写法，按指标的 ref 挂。
// 中文写在这里是搜索数据，不是界面文案，所以这一段豁免 katana-i18n/no-cjk-literal（原因：别名按 ref 查，不走文案目录；名字本身仍走 i18n._）。
// oxlint-disable katana-i18n/no-cjk-literal
const SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  stochastic: ['KD', 'KDJ', '随机指标 KD'],
  'kd-fast': ['KD', '快速 KD'],
  'kd-slow': ['KD', '慢速 KD'],
  delta: ['成交量差', '成交量增量', '累计成交量差', 'Delta 成交量差'],
  cvd: ['成交量差', '成交量增量', '累计成交量差', 'CVD 累计成交量差', 'Cumulative Volume Delta'],
  rsi: ['RSI 相对强弱'],
  ema: ['EMA 指数均线'],
  sma: ['SMA 均线'],
  'ma2-cross': ['双均线交叉'],
  cci: ['CCI 顺势指标'],
  mfi: ['MFI 资金流量'],
  obv: ['OBV 能量潮'],
  adx: ['ADX 趋向指标'],
  kama: ['考夫曼自适应均线 KAMA'],
  pmo: ['价格动量震荡 PMO'],
  'auto-fib-extension': ['自动斐波那契扩展'],
  'visible-average-price': ['可见区均价'],
  'pivots-high-low': ['高低点枢轴'],
  'cluster-statistics': ['集群统计'],
  'volume-profile-auto-anchored': ['自动锚定成交量分布'],
  'volume-profile-visible': ['可见范围成交量分布'],
  'balance-of-power': ['多空力量平衡'],
  adl: ['ADL 累积派发线'],
  'order-flow': ['订单流'],
  amplitude: ['振幅', 'ZF', 'Amplitude'],
  'volume-ratio': ['量比', 'LB', 'Volume Ratio'],
  'average-cross': ['分时均价', '穿越均价', '黄线', 'JJ', 'VWAP Cross'],
  'limit-board': ['涨跌停', '涨停', '跌停', '连板', '炸板', '地天板', '天地板', 'ZT', 'LB', 'ZTB', 'Limit up'],
}
// oxlint-enable katana-i18n/no-cjk-literal

const def = (
  ref: string,
  title: () => string,
  category: IndicatorCategory,
  placement: Placement,
  source: IndicatorDef['source'] = 'ATAS',
  external?: 'open-interest',
  detail?: { summary: () => string; description: () => string },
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
  get summary() {
    return detail?.summary()
  },
  get description() {
    return detail?.description()
  },
  get aliases() {
    return [...otherNames(`study.${ref}.title`), ...(SEARCH_ALIASES[ref] ?? [])]
  },
})

export const INDICATORS: readonly IndicatorDef[] = [
  def(
    'ask-bid-volume-difference',
    () => i18n._({ id: 'study.ask-bid-volume-difference.title', message: '买卖量差柱' }),
    'bidask',
    'pane',
  ),
  def(
    'balance-of-power',
    () => i18n._({ id: 'study.balance-of-power.title', message: '均势指标 BOP' }),
    'bidask',
    'pane',
  ),
  def('bid-ask', () => i18n._({ id: 'study.bid-ask.title', message: '主买主卖量' }), 'bidask', 'pane'),
  def(
    'cumulative-daily-volume',
    () => i18n._({ id: 'study.cumulative-daily-volume.title', message: '日内累计成交量' }),
    'bidask',
    'pane',
  ),
  def('cvd', () => i18n._({ id: 'study.cvd.title', message: 'CVD' }), 'bidask', 'pane'),
  def('cvd-pro', () => i18n._({ id: 'study.cvd-pro.title', message: 'CVD pro 市场力量' }), 'bidask', 'pane'),
  def('cvd-pro-multi', () => i18n._({ id: 'study.cvd-pro-multi.title', message: 'CVD pro 多品种' }), 'bidask', 'pane'),
  def('delta', () => i18n._({ id: 'study.delta.title', message: 'Delta' }), 'bidask', 'pane'),
  def('delta-strength', () => i18n._({ id: 'study.delta-strength.title', message: 'Delta 强度' }), 'bidask', 'marker'),
  def(
    'delta-turnaround',
    () => i18n._({ id: 'study.delta-turnaround.title', message: 'Delta 反转' }),
    'bidask',
    'marker',
  ),
  def('spread-volumes', () => i18n._({ id: 'study.spread-volumes.title', message: '价差成交量' }), 'bidask', 'overlay'),
  def('volume', () => i18n._({ id: 'study.volume.title', message: '成交量' }), 'bidask', 'pane', 'ATAS · OpenMarket'),
  def(
    'volume-bar-range-ratio',
    () => i18n._({ id: 'study.volume-bar-range-ratio.title', message: '量程比' }),
    'bidask',
    'pane',
  ),
  def(
    'volume-on-chart',
    () => i18n._({ id: 'study.volume-on-chart.title', message: '图上成交量' }),
    'bidask',
    'marker',
  ),
  def(
    'volume-per-trade',
    () => i18n._({ id: 'study.volume-per-trade.title', message: '每笔成交量' }),
    'bidask',
    'pane',
  ),
  def(
    'volume-spike',
    () => i18n._({ id: 'study.volume-spike.title', message: '成交量异动' }),
    'bidask',
    'pane',
    'OpenMarket',
  ),
  def(
    'vsa-better-volume',
    () => i18n._({ id: 'study.vsa-better-volume.title', message: 'VSA 优选成交量' }),
    'bidask',
    'pane',
  ),
  def('vsa-wsd', () => i18n._({ id: 'study.vsa-wsd.title', message: 'VSA WSD 柱' }), 'bidask', 'pane'),

  def(
    'cluster-statistics',
    () => i18n._({ id: 'study.cluster-statistics.title', message: '簇统计' }),
    'clusters',
    'stat',
  ),
  def('dynamic-levels', () => i18n._({ id: 'study.dynamic-levels.title', message: '动态价位' }), 'clusters', 'overlay'),
  def(
    'dynamic-levels-channel',
    () => i18n._({ id: 'study.dynamic-levels-channel.title', message: '动态价位通道' }),
    'clusters',
    'overlay',
  ),
  def('exhaustion', () => i18n._({ id: 'study.exhaustion.title', message: '衰竭' }), 'clusters', 'flow'),
  def(
    'imbalance-ratio',
    () => i18n._({ id: 'study.imbalance-ratio.title', message: '失衡比率' }),
    'clusters',
    'marker',
  ),
  def(
    'initial-balance',
    () => i18n._({ id: 'study.initial-balance.title', message: '初始平衡 IB' }),
    'clusters',
    'overlay',
  ),
  def(
    'maximum-levels',
    () => i18n._({ id: 'study.maximum-levels.title', message: '最大量价位' }),
    'clusters',
    'overlay',
  ),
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
    'marker',
  ),
  def(
    'volume-profile-tpo',
    () => i18n._({ id: 'study.volume-profile-tpo.title', message: '成交量分布与 TPO' }),
    'clusters',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def(
    'volume-profile-auto-anchored',
    () => i18n._({ id: 'study.volume-profile-auto-anchored.title', message: '自动锚定成交量分布图' }),
    'clusters',
    'overlay',
    'TradingView',
  ),
  def(
    'volume-profile-visible',
    () => i18n._({ id: 'study.volume-profile-visible.title', message: '可见范围成交量分布图' }),
    'clusters',
    'overlay',
    'TradingView',
  ),
  def('vwap-twap', () => i18n._({ id: 'study.vwap-twap.title', message: 'VWAP / TWAP' }), 'clusters', 'overlay'),

  def('absorption', () => i18n._({ id: 'study.absorption.title', message: '吸收' }), 'orderflow', 'marker'),
  def(
    'adaptive-big-trades',
    () => i18n._({ id: 'study.adaptive-big-trades.title', message: '自适应大单' }),
    'orderflow',
    'marker',
  ),
  def(
    'bars-volume-filter',
    () => i18n._({ id: 'study.bars-volume-filter.title', message: 'K 线量过滤' }),
    'orderflow',
    'marker',
  ),
  def('bars-pattern', () => i18n._({ id: 'study.bars-pattern.title', message: 'Bars Pattern' }), 'orderflow', 'marker'),
  def('big-trades', () => i18n._({ id: 'study.big-trades.title', message: '大单' }), 'orderflow', 'marker'),
  def(
    'breakout-retest',
    () => i18n._({ id: 'study.breakout-retest.title', message: '突破回踩信号' }),
    'orderflow',
    'marker',
  ),
  def(
    'oi-analyzer',
    () => i18n._({ id: 'study.oi-analyzer.title', message: '持仓量分析' }),
    'orderflow',
    'pane',
    'ATAS',
    'open-interest',
  ),
  def(
    'on-balance-oi',
    () => i18n._({ id: 'study.on-balance-oi.title', message: '能量持仓量' }),
    'orderflow',
    'pane',
    'ATAS',
    'open-interest',
  ),
  def(
    'open-interest',
    () => i18n._({ id: 'study.open-interest.title', message: '持仓量' }),
    'orderflow',
    'pane',
    'ATAS',
    'open-interest',
  ),
  def(
    'funding-rate',
    () => i18n._({ id: 'study.funding-rate.title', message: '资金费率' }),
    'orderflow',
    'pane',
    'OpenMarket',
  ),
  def(
    'liquidations',
    () => i18n._({ id: 'study.liquidations.title', message: '强平' }),
    'orderflow',
    'pane',
    'OpenMarket',
  ),
  def('order-block', () => i18n._({ id: 'study.order-block.title', message: '订单块' }), 'orderflow', 'overlay'),
  def('order-flow', () => i18n._({ id: 'study.order-flow.title', message: '订单流指标' }), 'orderflow', 'flow'),
  def('speed-of-tape', () => i18n._({ id: 'study.speed-of-tape.title', message: '成交速度' }), 'orderflow', 'pane'),
  def('tape-patterns', () => i18n._({ id: 'study.tape-patterns.title', message: '逐笔形态' }), 'orderflow', 'marker'),

  def(
    'depth-of-market',
    () => i18n._({ id: 'study.depth-of-market.title', message: '图上市场深度' }),
    'book',
    'overlay',
  ),
  def('dom-levels', () => i18n._({ id: 'study.dom-levels.title', message: '市场深度价位' }), 'book', 'overlay'),
  def('dom-power', () => i18n._({ id: 'study.dom-power.title', message: '市场深度力量' }), 'book', 'pane'),
  def('dom-strength', () => i18n._({ id: 'study.dom-strength.title', message: '市场深度强度' }), 'book', 'pane'),

  def('heat-cvd', () => i18n._({ id: 'study.heat-cvd.title', message: 'CVD 热力' }), 'heat', 'heat'),
  def(
    'heat-market-pressure',
    () => i18n._({ id: 'study.heat-market-pressure.title', message: '市场压力热力' }),
    'heat',
    'heat',
  ),
  def(
    'heat-price-change',
    () => i18n._({ id: 'study.heat-price-change.title', message: '价格变动热力' }),
    'heat',
    'heat',
  ),
  def('heat-ohlc-plus', () => i18n._({ id: 'study.heat-ohlc-plus.title', message: 'OHLC+ 热力' }), 'heat', 'heat'),
  def('heat-value-area', () => i18n._({ id: 'study.heat-value-area.title', message: '价值区热力' }), 'heat', 'heat'),
  def('heat-vwap', () => i18n._({ id: 'study.heat-vwap.title', message: 'VWAP 热力' }), 'heat', 'heat'),

  def(
    'rsi',
    () => i18n._({ id: 'study.rsi.title', message: '相对强弱指数 RSI' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def(
    'bollinger',
    () => i18n._({ id: 'study.bollinger.title', message: '布林带' }),
    'technical',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def('macd', () => i18n._({ id: 'study.macd.title', message: 'MACD' }), 'technical', 'pane', 'ATAS · OpenMarket'),
  def(
    'ema',
    () => i18n._({ id: 'study.ema.title', message: '指数移动平均线 EMA' }),
    'technical',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def(
    'sma',
    () => i18n._({ id: 'study.sma.title', message: '简单移动平均线 SMA' }),
    'technical',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def(
    'ma-price-cross',
    () => i18n._({ id: 'study.ma-price-cross.title', message: '价格穿均线' }),
    'technical',
    'marker',
    'TradingView',
  ),
  def(
    'ma2-cross',
    () => i18n._({ id: 'study.ma2-cross.title', message: '移动平均双线交叉' }),
    'technical',
    'marker',
    'TradingView',
  ),
  def(
    'rsi-divergence',
    () => i18n._({ id: 'study.rsi-divergence.title', message: 'RSI 背离' }),
    'technical',
    'pane',
    'TradingView',
  ),
  def(
    'ichimoku',
    () => i18n._({ id: 'study.ichimoku.title', message: '一目均衡表' }),
    'technical',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def(
    'stochastic',
    () => i18n._({ id: 'study.stochastic.title', message: '随机指标 STOCH' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def('kd-fast', () => i18n._({ id: 'study.kd-fast.title', message: '快速随机指标' }), 'technical', 'pane'),
  def('kd-slow', () => i18n._({ id: 'study.kd-slow.title', message: '慢速随机指标' }), 'technical', 'pane'),
  def('kdj', () => i18n._({ id: 'study.kdj.title', message: 'KDJ' }), 'technical', 'pane'),
  def(
    'double-stochastic',
    () => i18n._({ id: 'study.double-stochastic.title', message: '双随机' }),
    'technical',
    'pane',
  ),
  def(
    'double-stochastic-bressert',
    () => i18n._({ id: 'study.double-stochastic-bressert.title', message: '布氏双随机' }),
    'technical',
    'pane',
  ),
  def(
    'stochastic-dinapoli',
    () => i18n._({ id: 'study.stochastic-dinapoli.title', message: '迪纳波利优选随机' }),
    'technical',
    'pane',
  ),
  def(
    'stochastic-percentile',
    () => i18n._({ id: 'study.stochastic-percentile.title', message: '百分位随机' }),
    'technical',
    'pane',
  ),
  def(
    'stochastic-momentum',
    () => i18n._({ id: 'study.stochastic-momentum.title', message: '随机动量指数 SMI' }),
    'technical',
    'pane',
  ),
  def(
    'cci',
    () => i18n._({ id: 'study.cci.title', message: '顺势指标 CCI' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def(
    'mfi',
    () => i18n._({ id: 'study.mfi.title', message: '资金流量指数 MFI' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def(
    'obv',
    () => i18n._({ id: 'study.obv.title', message: '能量潮指标 OBV' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def('adl', () => i18n._({ id: 'study.adl.title', message: '累积/派发线 A/D' }), 'technical', 'pane', 'OpenMarket'),
  def('amplitude', () => i18n._({ id: 'study.amplitude.title', message: '振幅' }), 'technical', 'pane', 'TSP'),
  def('volume-ratio', () => i18n._({ id: 'study.volume-ratio.title', message: '量比' }), 'technical', 'pane', 'TSP'),
  def(
    'average-cross',
    () => i18n._({ id: 'study.average-cross.title', message: '分时均价穿越' }),
    'technical',
    'marker',
    'TSP',
  ),
  def(
    'limit-board',
    () => i18n._({ id: 'study.limit-board.title', message: '涨跌停标记与连板' }),
    'technical',
    'marker',
    'TSP',
  ),
  def(
    'adx',
    () => i18n._({ id: 'study.adx.title', message: '平均趋向指数 ADX' }),
    'technical',
    'pane',
    'ATAS · OpenMarket',
  ),
  def('ama', () => i18n._({ id: 'study.ama.title', message: '自适应均线 AMA' }), 'technical', 'overlay'),
  def(
    'kama',
    () => i18n._({ id: 'study.kama.title', message: 'Kaufman 自适应移动平均线 KAMA' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'smi',
    () => i18n._({ id: 'study.smi.title', message: '随机动量指数 SMI（含 EMA 线）' }),
    'technical',
    'pane',
    'TradingView',
  ),
  def(
    'chandelier-exit',
    () => i18n._({ id: 'study.chandelier-exit.title', message: '吊灯止损' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'pmo',
    () => i18n._({ id: 'study.pmo.title', message: '价格动量震荡指标 PMO' }),
    'technical',
    'pane',
    'TradingView',
  ),
  def(
    'linear-regression',
    () => i18n._({ id: 'study.linear-regression.title', message: '线性回归通道' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'adaptive-rsi-ma',
    () => i18n._({ id: 'study.adaptive-rsi-ma.title', message: '自适应 RSI 均线' }),
    'technical',
    'overlay',
  ),
  def(
    'bill-williams-ma',
    () => i18n._({ id: 'study.bill-williams-ma.title', message: '比尔威廉斯均线 BWMA' }),
    'technical',
    'overlay',
  ),
  def('block-ma', () => i18n._({ id: 'study.block-ma.title', message: '分块均线' }), 'technical', 'overlay'),
  def(
    'gmma',
    () => i18n._({ id: 'study.gmma.title', message: '顾比均线组 GMMA' }),
    'technical',
    'overlay',
    'ATAS · TradingView',
  ),
  def(
    'moving-median',
    () => i18n._({ id: 'study.moving-median.title', message: '移动中位数' }),
    'technical',
    'overlay',
  ),
  def(
    'skip-zeros-sma',
    () => i18n._({ id: 'study.skip-zeros-sma.title', message: '跳零简单均线' }),
    'technical',
    'overlay',
  ),
  def(
    'sine-wave-wma',
    () => i18n._({ id: 'study.sine-wave-wma.title', message: '正弦加权均线' }),
    'technical',
    'overlay',
  ),
  def('t3', () => i18n._({ id: 'study.t3.title', message: 'T3 均线' }), 'technical', 'overlay'),
  def(
    'triangular-ma',
    () => i18n._({ id: 'study.triangular-ma.title', message: '三角均线 TMA' }),
    'technical',
    'overlay',
  ),
  def('zlema', () => i18n._({ id: 'study.zlema.title', message: '零滞后 EMA' }), 'technical', 'overlay'),
  def(
    'auto-fib-extension',
    () => i18n._({ id: 'study.auto-fib-extension.title', message: '自动斐波那契趋势扩展' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'auto-fib-retracement',
    () => i18n._({ id: 'study.auto-fib-retracement.title', message: '自动斐波那契回撤' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'auto-key-levels',
    () => i18n._({ id: 'study.auto-key-levels.title', message: '自动关键价位' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'key-levels',
    () => i18n._({ id: 'study.key-levels.title', message: '关键价位组' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'ma-channel',
    () => i18n._({ id: 'study.ma-channel.title', message: '均线通道' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'ma-hamming',
    () => i18n._({ id: 'study.ma-hamming.title', message: '汉明窗均线' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'ma-multiple',
    () => i18n._({ id: 'study.ma-multiple.title', message: '多重均线' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'visible-average-price',
    () => i18n._({ id: 'study.visible-average-price.title', message: '可见平均价格' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def(
    'psar',
    () => i18n._({ id: 'study.psar.title', message: '抛物线 SAR' }),
    'technical',
    'overlay',
    'ATAS · OpenMarket',
  ),
  def(
    'volume-bubbles',
    () => i18n._({ id: 'study.volume-bubbles.title', message: '成交量气泡' }),
    'technical',
    'marker',
    'OpenMarket',
  ),
  def(
    'bar-statistics',
    () => i18n._({ id: 'study.bar-statistics.title', message: 'K 线统计' }),
    'technical',
    'stat',
    'OpenMarket',
  ),
  def(
    'pivots',
    () => i18n._({ id: 'study.pivots.title', message: '标准枢轴点' }),
    'technical',
    'overlay',
    'ATAS · TradingView',
  ),
  def(
    'pivots-high-low',
    () => i18n._({ id: 'study.pivots-high-low.title', message: '枢轴点高低' }),
    'technical',
    'marker',
    'TradingView',
  ),
  def(
    'zigzag',
    () => i18n._({ id: 'study.zigzag.title', message: '之字转向 ZigZag' }),
    'technical',
    'overlay',
    'TradingView',
  ),
  def('zigzag-pro', () => i18n._({ id: 'study.zigzag-pro.title', message: 'ZigZag pro' }), 'technical', 'overlay'),
  def('td-sequential', () => i18n._({ id: 'study.td-sequential.title', message: 'TD 序列' }), 'technical', 'marker'),
  def('session-color', () => i18n._({ id: 'study.session-color.title', message: '时段着色' }), 'technical', 'overlay'),
  def('round-numbers', () => i18n._({ id: 'study.round-numbers.title', message: '整数关口' }), 'technical', 'overlay'),
  def('daily-lines', () => i18n._({ id: 'study.daily-lines.title', message: '日线价位' }), 'technical', 'overlay'),
  def('gaps', () => i18n._({ id: 'study.gaps.title', message: '缺口' }), 'technical', 'overlay', 'ATAS · TradingView'),
  def('fvg', () => i18n._({ id: 'study.fvg.title', message: 'FVG 公允价值缺口' }), 'technical', 'overlay'),
  ...PINE_CATALOG.map((item) => {
    // 图表包新增了指标而这里还没给名字时，先用包里的中文名（pine-titles.test.ts 会红，逼着补）。
    const title = PINE_TITLES[item.id] ?? (() => item.title)
    return item.kind === 'pattern'
      ? def(item.id, title, 'patterns', 'marker', 'TradingView')
      : def(item.id, title, 'technical', studyDef(item.id)?.overlay ? 'overlay' : 'pane', 'TradingView')
  }),
  // 自带的 20 个 Pine 指标（#2151）：归到「技术指标」。其中有跟上面 JS 内置版同一个指标的（MACD、CCI、OBV、MFI、ATR、一目均衡表、抛物线 SAR、随机指标……），
  // 两个都留着、名字后面写「Pine」区分：JS 版是默认（逐根跟 TradingView 的公式对过、不用等 wasm），Pine 版走脚本引擎、能改源码，
  // 两个版本逐根对数的结果在 pine-parity.test.ts。等对出来的差别都清楚了再定要不要合并（#158）。
  ...PINE_BUNDLED.map((item) =>
    def(item.ref, item.title, 'technical', item.overlay ? 'overlay' : 'pane', 'Pine', undefined, {
      summary: item.summary,
      description: item.description,
    }),
  ),
]

const BY_REF = new Map(INDICATORS.map((item) => [item.ref, item]))
export const indicatorDef = (ref: string) => BY_REF.get(ref)

/** 指标还差什么数据才能算：已有计算实现的（只要 K 线，或 K 线自带的主动买入量）不差；订单流要逐笔；盘口与热力要 L2；外部数据单列。 */
/** 指标还要什么数据：逐笔成交、L2 盘口、外部的持仓量；只要 K 线的是 null。 */
export type DataNeed = 'tape' | 'book' | 'open-interest'

/** 数据的名字，现读当前界面语言（显式 id indicator.requires.<数据>）。 */
const NEED_NAME: Record<DataNeed, () => string> = {
  tape: () => i18n._({ id: 'indicator.requires.tape', message: '逐笔' }),
  book: () => 'L2',
  'open-interest': () => i18n._({ id: 'indicator.requires.open-interest', message: '持仓量' }),
}

export const needName = (need: DataNeed): string => NEED_NAME[need]()

export function needOf(item: IndicatorDef): DataNeed | null {
  // 持仓量有了计算实现，但数据要永续合约才有，所以外部数据先于「有实现」判断。
  if (item.external) return item.external
  if (studyDef(item.ref)) return null
  if (item.category === 'technical') return null
  if (item.category === 'book' || item.category === 'heat') return 'book'
  return 'tape'
}

export function requirementOf(item: IndicatorDef): string | null {
  const need = needOf(item)
  return need === null ? null : needName(need)
}

/** alias 是只靠别的写法（英文原名、中文源文、ref）命中时命中的那个，列表里显示「匹配 …」；靠名字命中是 null。 */
export type IndicatorHit = { item: IndicatorDef; alias: string | null }

/** 搜索：当前语言的名字、别的语言里的写法、ref 都能命中；只靠别名命中的带上 alias。正好是 ref 的最前，其次名称开头命中。 */
export function searchIndicators(query: string, pool: readonly IndicatorDef[] = INDICATORS): IndicatorHit[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return pool.map((item) => ({ item, alias: null }))
  const hits: (IndicatorHit & { rank: number })[] = []
  for (const item of pool) {
    const name = item.name.toLowerCase()
    // 敲的正好是 ref（rsi、ema……）：就是要它，排在所有「名字以它开头」的前面（「相对强弱指数 RSI」不能输给「RSI 背离」）
    const exact = item.ref === needle
    if (name.includes(needle)) {
      hits.push({ item, alias: null, rank: exact ? -1 : name.startsWith(needle) ? 0 : 1 })
      continue
    }
    const aliases = item.aliases
    const matched = aliases.find((alias) => alias.toLowerCase().includes(needle))
    if (matched)
      hits.push({ item, alias: matched, rank: exact ? -1 : matched.toLowerCase().startsWith(needle) ? 2 : 3 })
    else if (item.ref.includes(needle)) hits.push({ item, alias: aliases[0] ?? item.ref, rank: exact ? -1 : 3 })
  }
  return hits.sort((a, b) => a.rank - b.rank).map(({ item, alias }) => ({ item, alias }))
}

export type IndicatorPreset = {
  id: string
  /** 当前界面语言的标题与说明（现读）。文案 id 是 study.preset.<id>.title / .description。 */
  readonly title: string
  readonly purpose: string
  refs: readonly string[]
  /** 只在这个市场的品种上列出（通达信常用只在 A 股）；不写是各市场都列。 */
  readonly market?: 'cn'
  /** 要逐笔或 L2 才用得上的订单流组合：A 股语境里收起（#2271）。 */
  readonly orderFlow?: boolean
}

const preset = (
  id: string,
  title: () => string,
  purpose: () => string,
  refs: readonly string[],
  extra: { market?: 'cn'; orderFlow?: boolean } = {},
): IndicatorPreset => ({
  id,
  refs,
  ...extra,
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
    { orderFlow: true },
  ),
  preset(
    'absorption',
    () => i18n._({ id: 'study.preset.absorption.title', message: '吸收与衰竭' }),
    () => i18n._({ id: 'study.preset.absorption.description', message: '找大单被吃掉、推不动的价位' }),
    ['absorption', 'exhaustion', 'stacked-imbalance', 'unfinished-auction'],
    { orderFlow: true },
  ),
  preset(
    'big-money',
    () => i18n._({ id: 'study.preset.big-money.title', message: '大单追踪' }),
    () => i18n._({ id: 'study.preset.big-money.description', message: '跟踪大资金进出与成交节奏' }),
    ['big-trades', 'adaptive-big-trades', 'speed-of-tape'],
    { orderFlow: true },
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
    { orderFlow: true },
  ),
  preset(
    'classic',
    () => i18n._({ id: 'study.preset.classic.title', message: '经典技术' }),
    () => i18n._({ id: 'study.preset.classic.description', message: '只要 K 线，不需要订单流数据' }),
    ['ema', 'bollinger', 'rsi', 'macd'],
  ),
  preset(
    'tdx-common',
    () => i18n._({ id: 'study.preset.tdx-common.title', message: '通达信常用' }),
    () => i18n._({ id: 'study.preset.tdx-common.description', message: '均线、MACD、KDJ、布林带、成交量' }),
    ['sma', 'macd', 'kdj', 'bollinger', 'volume'],
    { market: 'cn' },
  ),
]

/**
 * 「发现」页按品种所在市场排的常用组合（#2271）。A 股：通达信常用、经典技术在前，要逐笔 / L2 的订单流组合收进 folded（界面上折起来、可展开）；
 * 别的市场：照 PRESETS 的次序全部列出，不列 A 股专用的组合。市场的判法与品种检索共用（searchMarket）。
 */
export function presetsFor(market: SearchMarket): { shown: IndicatorPreset[]; folded: IndicatorPreset[] } {
  if (market !== 'cn') return { shown: PRESETS.filter((item) => item.market === undefined), folded: [] }
  const front = ['tdx-common', 'classic']
  const rank = (item: IndicatorPreset) => (front.includes(item.id) ? front.indexOf(item.id) : front.length)
  const ordered = [...PRESETS].sort((a, b) => rank(a) - rank(b))
  return { shown: ordered.filter((item) => !item.orderFlow), folded: ordered.filter((item) => item.orderFlow) }
}
