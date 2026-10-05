// 指标注册表（IndicatorPanel 卡：前端一张静态表）。名称与分组来自 design/katana-console/project/atas.md §2.2
// （ATAS 46 个 order-flow 逐个 + Heatmap 指标 + 已点名的 technical）与 OpenMarket 的 16 个内置 Technical。
// 这里只有目录：没有算法、没有数据；参数 schema 等接入计算时按指标定义补。

export type IndicatorCategory = 'bidask' | 'clusters' | 'orderflow' | 'book' | 'heat' | 'technical'
export type Placement = '副图' | '叠加' | '标记' | 'flow' | '统计' | '热力层'

export type IndicatorDef = {
  ref: string
  name: string
  category: IndicatorCategory
  placement: Placement
  source: 'ATAS' | 'OpenMarket' | 'ATAS · OpenMarket'
  /** 需要外部数据（持仓量等）；无源时灰显，不隐藏。 */
  external?: string
}

export const INDICATOR_CATEGORIES: readonly (readonly [IndicatorCategory, string])[] = [
  ['bidask', 'Bid × Ask / Delta / Volume'],
  ['clusters', 'Clusters / Profiles / Levels'],
  ['orderflow', 'Order Flow'],
  ['book', '订单簿'],
  ['heat', '热力'],
  ['technical', 'Technical'],
]

const def = (ref: string, name: string, category: IndicatorCategory, placement: Placement, source: IndicatorDef['source'] = 'ATAS', external?: string): IndicatorDef =>
  ({ ref, name, category, placement, source, ...(external ? { external } : {}) })

export const INDICATORS: readonly IndicatorDef[] = [
  def('ask-bid-volume-difference', 'Ask/Bid Volume Difference Bars', 'bidask', '副图'),
  def('balance-of-power', 'Balance of Power', 'bidask', '副图'),
  def('bid-ask', 'Bid Ask', 'bidask', '副图'),
  def('cumulative-daily-volume', 'Cumulative Daily Volume', 'bidask', '副图'),
  def('cvd', 'CVD · Cumulative Volume Delta', 'bidask', '副图'),
  def('cvd-pro', 'CVD pro / Market Power', 'bidask', '副图'),
  def('cvd-pro-multi', 'CVD pro (multi) / Multi Market Powers', 'bidask', '副图'),
  def('delta', 'Delta', 'bidask', '副图'),
  def('delta-strength', 'Delta Strength', 'bidask', '副图'),
  def('delta-turnaround', 'Delta Turnaround', 'bidask', '标记'),
  def('spread-volumes', 'Spread Volumes Indicator', 'bidask', '副图'),
  def('volume', 'Volume', 'bidask', '副图', 'ATAS · OpenMarket'),
  def('volume-bar-range-ratio', 'Volume Bar Range Ratio', 'bidask', '副图'),
  def('volume-on-chart', 'Volume On The Chart', 'bidask', '标记'),
  def('volume-per-trade', 'Volume Per Trade', 'bidask', '副图'),
  def('vsa-better-volume', 'VSA Better Volume', 'bidask', '副图'),
  def('vsa-wsd', 'VSA – WSD Histogram', 'bidask', '副图'),

  def('cluster-statistics', 'Cluster Statistics', 'clusters', '统计'),
  def('dynamic-levels', 'Dynamic Levels', 'clusters', '叠加'),
  def('dynamic-levels-channel', 'Dynamic Levels Channel', 'clusters', '叠加'),
  def('exhaustion', 'Exhaustion', 'clusters', 'flow'),
  def('imbalance-ratio', 'Imbalance Ratio', 'clusters', '副图'),
  def('initial-balance', 'Initial Balance', 'clusters', '叠加'),
  def('maximum-levels', 'Maximum Levels', 'clusters', '叠加'),
  def('stacked-imbalance', 'Stacked Imbalance', 'clusters', 'flow'),
  def('unfinished-auction', 'Unfinished Auction', 'clusters', '标记'),
  def('volume-profile-tpo', 'Volume profile & TPO', 'clusters', '叠加', 'ATAS · OpenMarket'),
  def('vwap-twap', 'VWAP/TWAP', 'clusters', '叠加'),

  def('absorption', 'Absorption', 'orderflow', '标记'),
  def('adaptive-big-trades', 'Adaptive Big Trades', 'orderflow', '标记'),
  def('bars-volume-filter', "Bar's volume filter", 'orderflow', '标记'),
  def('bars-pattern', 'Bars Pattern', 'orderflow', '标记'),
  def('big-trades', 'Big Trades', 'orderflow', '标记'),
  def('breakout-retest', 'Breakout and Retest Signals', 'orderflow', '标记'),
  def('oi-analyzer', 'OI Analyzer', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('on-balance-oi', 'On Balance Open Interest', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('open-interest', 'Open Interest', 'orderflow', '副图', 'ATAS', '持仓量'),
  def('order-block', 'Order Block', 'orderflow', '叠加'),
  def('order-flow', 'Order Flow Indicator', 'orderflow', 'flow'),
  def('speed-of-tape', 'Speed of Tape', 'orderflow', '副图'),
  def('tape-patterns', 'Tape Patterns', 'orderflow', '标记'),

  def('depth-of-market', 'Depth Of Market', 'book', '叠加'),
  def('dom-levels', 'DOM levels', 'book', '叠加'),
  def('dom-power', 'DOM Power', 'book', '副图'),
  def('dom-strength', 'DOM Strength', 'book', '副图'),

  def('heat-cvd', 'CVD', 'heat', '热力层'),
  def('heat-market-pressure', 'Market Pressure', 'heat', '热力层'),
  def('heat-price-change', 'Price Change', 'heat', '热力层'),
  def('heat-ohlc-plus', 'OHLC Plus', 'heat', '热力层'),
  def('heat-value-area', 'Value Area', 'heat', '热力层'),
  def('heat-vwap', 'VWAP', 'heat', '热力层'),

  def('rsi', 'RSI', 'technical', '副图', 'ATAS · OpenMarket'),
  def('bollinger', 'Bollinger Bands', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('macd', 'MACD', 'technical', '副图', 'ATAS · OpenMarket'),
  def('ema', 'EMA', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('sma', 'SMA', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('ichimoku', 'Ichimoku', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('stochastic', 'Stochastic', 'technical', '副图', 'ATAS · OpenMarket'),
  def('cci', 'CCI', 'technical', '副图', 'ATAS · OpenMarket'),
  def('mfi', 'MFI', 'technical', '副图', 'ATAS · OpenMarket'),
  def('obv', 'OBV', 'technical', '副图', 'ATAS · OpenMarket'),
  def('adl', 'ADL', 'technical', '副图', 'OpenMarket'),
  def('adx', 'ADX', 'technical', '副图', 'ATAS · OpenMarket'),
  def('psar', 'Parabolic SAR', 'technical', '叠加', 'ATAS · OpenMarket'),
  def('volume-bubbles', 'Volume Bubbles', 'technical', '标记', 'OpenMarket'),
  def('bar-statistics', 'Bar Statistics', 'technical', '统计', 'OpenMarket'),
  def('pivots', 'Pivots', 'technical', '叠加'),
  def('zigzag-pro', 'ZigZag pro', 'technical', '叠加'),
  def('td-sequential', 'TD Sequential', 'technical', '标记'),
  def('session-color', 'Session Color', 'technical', '叠加'),
  def('round-numbers', 'Round Numbers', 'technical', '叠加'),
  def('daily-lines', 'Daily Lines', 'technical', '叠加'),
  def('gaps', 'Gaps', 'technical', '叠加'),
  def('fvg', 'FVG', 'technical', '叠加'),
]

const BY_REF = new Map(INDICATORS.map((item) => [item.ref, item]))
export const indicatorDef = (ref: string) => BY_REF.get(ref)
