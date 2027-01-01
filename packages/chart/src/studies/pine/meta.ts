// SPDX-License-Identifier: AGPL-3.0-only

// TradingView 内置指标、K 线形态与社区指标的纯元数据目录：零运行时算法依赖，供首屏指标目录使用。

/** 指标目录里给前端看的：英文原名（包自己的默认名；界面上的名字由宿主按语言给）、种类与是否画在主图。 */
export type PineInfo = {
  id: string
  title: string
  kind: 'indicator' | 'pattern' | 'community'
  overlay: boolean
}

export type PineCategory =
  | 'moving-averages'
  | 'oscillators'
  | 'momentum'
  | 'trend'
  | 'volatility'
  | 'channels'
  | 'volume'
  | 'other'

export const PINE_STANDARD_META = [
  { id: 'adr', title: 'Average Day Range (ADR)', short: 'ADR', category: 'volatility', overlay: false },
  { id: 'adr-bars', title: 'Advance/Decline Ratio (Bars)', short: 'ADR_B', category: 'momentum', overlay: false },
  {
    id: 'alma',
    title: 'Arnaud Legoux Moving Average (ALMA)',
    short: 'ALMA',
    category: 'moving-averages',
    overlay: true,
  },
  { id: 'aroon', title: 'Aroon', short: 'Aroon', category: 'trend', overlay: false },
  { id: 'aroon-oscillator', title: 'Aroon Oscillator', short: 'Aroon Osc', category: 'trend', overlay: false },
  { id: 'atr', title: 'Average True Range (ATR)', short: 'ATR', category: 'volatility', overlay: false },
  { id: 'auto-trend-detector', title: 'Auto Trend Detector', short: 'Auto Trend', category: 'trend', overlay: true },
  { id: 'awesome-oscillator', title: 'Awesome Oscillator', short: 'AO', category: 'oscillators', overlay: false },
  { id: 'bb-bandwidth', title: 'Bollinger BandWidth', short: 'BBW', category: 'volatility', overlay: false },
  { id: 'bb-percent-b', title: 'Bollinger Bands %B', short: 'BB%B', category: 'oscillators', overlay: false },
  { id: 'bbtrend', title: 'BBTrend', short: 'BBT', category: 'trend', overlay: false },
  { id: 'bb-bars', title: 'Bollinger Bars', short: 'BB Bars', category: 'volatility', overlay: true },
  { id: 'bull-bear-power', title: 'Bull Bear Power', short: 'BBP', category: 'momentum', overlay: false },
  { id: 'chaikin-mf', title: 'Chaikin Money Flow', short: 'CMF', category: 'volume', overlay: false },
  { id: 'chaikin-osc', title: 'Chaikin Oscillator', short: 'Chaikin', category: 'volume', overlay: false },
  { id: 'chande-kroll-stop', title: 'Chande Kroll Stop', short: 'CKS', category: 'trend', overlay: true },
  { id: 'chande-mo', title: 'Chande Momentum Oscillator', short: 'CMO', category: 'oscillators', overlay: false },
  { id: 'chop-zone', title: 'Chop Zone', short: 'ChopZ', category: 'trend', overlay: false },
  { id: 'choppiness', title: 'Choppiness Index', short: 'CHOP', category: 'trend', overlay: false },
  { id: 'connors-rsi', title: 'Connors RSI', short: 'CRSI', category: 'oscillators', overlay: false },
  { id: 'coppock-curve', title: 'Coppock Curve', short: 'Coppock', category: 'momentum', overlay: false },
  { id: 'dema', title: 'Double EMA (DEMA)', short: 'DEMA', category: 'moving-averages', overlay: true },
  { id: 'dmi', title: 'Directional Movement Index', short: 'DMI', category: 'trend', overlay: false },
  { id: 'donchian', title: 'Donchian Channels (DC)', short: 'DC', category: 'channels', overlay: true },
  { id: 'dpo', title: 'Detrended Price Oscillator', short: 'DPO', category: 'oscillators', overlay: false },
  { id: 'eom', title: 'Ease of Movement', short: 'EOM', category: 'volume', overlay: false },
  { id: 'elder-force', title: 'Elder Force Index', short: 'EFI', category: 'momentum', overlay: false },
  { id: 'envelope', title: 'Envelope', short: 'Env', category: 'channels', overlay: true },
  { id: 'fisher-transform', title: 'Fisher Transform', short: 'Fisher', category: 'oscillators', overlay: false },
  { id: 'hist-volatility', title: 'Historical Volatility', short: 'HV', category: 'volatility', overlay: false },
  { id: 'hma', title: 'Hull Moving Average (HMA)', short: 'HMA', category: 'moving-averages', overlay: true },
  { id: 'keltner', title: 'Keltner Channels (KC)', short: 'KC', category: 'channels', overlay: true },
  { id: 'klinger', title: 'Klinger Oscillator', short: 'KVO', category: 'volume', overlay: false },
  { id: 'kst', title: 'Know Sure Thing (KST)', short: 'KST', category: 'momentum', overlay: false },
  {
    id: 'lsma',
    title: 'Least Squares Moving Average (LSMA) · Linear Regression Curve',
    short: 'LSMA',
    category: 'moving-averages',
    overlay: true,
  },
  { id: 'ma-cross', title: 'MA Cross', short: 'MAC', category: 'moving-averages', overlay: true },
  { id: 'ma-ribbon', title: 'Moving Average Ribbon', short: 'MA Ribbon', category: 'moving-averages', overlay: true },
  { id: 'mass-index', title: 'Mass Index', short: 'MI', category: 'trend', overlay: false },
  { id: 'mc-ginley-dynamic', title: 'McGinley Dynamic', short: 'MD', category: 'moving-averages', overlay: true },
  { id: 'median', title: 'Median', short: 'MED', category: 'channels', overlay: true },
  { id: 'momentum', title: 'Momentum', short: 'Mom', category: 'momentum', overlay: false },
  { id: 'moon-phases', title: 'Moon Phases', short: 'Moon', category: 'trend', overlay: true },
  { id: 'net-volume', title: 'Net Volume', short: 'Net Vol', category: 'volume', overlay: false },
  { id: 'nvi', title: 'Negative Volume Index (NVI)', short: 'NVI', category: 'volume', overlay: false },
  { id: 'price-oscillator', title: 'Price Oscillator (PPO)', short: 'PPO', category: 'momentum', overlay: false },
  { id: 'prings-special-k', title: "Pring's Special K", short: 'Special K', category: 'momentum', overlay: false },
  { id: 'pvi', title: 'Positive Volume Index (PVI)', short: 'PVI', category: 'volume', overlay: false },
  { id: 'pvt', title: 'Price Volume Trend', short: 'PVT', category: 'volume', overlay: false },
  { id: 'rci', title: 'Rank Correlation Index (RCI)', short: 'RCI', category: 'oscillators', overlay: false },
  { id: 'rci-ribbon', title: 'RCI Ribbon', short: 'RCIR', category: 'oscillators', overlay: false },
  { id: 'rvol', title: 'Relative Volatility Index', short: 'RVol', category: 'volatility', overlay: false },
  {
    id: 'relative-volume-at-time',
    title: 'Relative Volume at Time',
    short: 'RelVol',
    category: 'volume',
    overlay: false,
  },
  {
    id: 'rob-booker-ziv-ghost-pivots',
    title: 'Rob Booker - Ziv Ghost Pivots',
    short: 'Ziv Ghost',
    category: 'trend',
    overlay: true,
  },
  { id: 'roc', title: 'Rate of Change (ROC)', short: 'ROC', category: 'momentum', overlay: false },
  { id: 'rvi', title: 'Relative Vigor Index', short: 'RVI', category: 'oscillators', overlay: false },
  { id: 'smi-ergodic', title: 'SMI Ergodic Indicator', short: 'SMII', category: 'oscillators', overlay: false },
  { id: 'smi-ergodic-osc', title: 'SMI Ergodic Oscillator', short: 'SMIO', category: 'oscillators', overlay: false },
  { id: 'smma', title: 'Smoothed Moving Average', short: 'SMMA', category: 'moving-averages', overlay: true },
  { id: 'stdev', title: 'Standard Deviation', short: 'StDev', category: 'volatility', overlay: false },
  { id: 'stoch-rsi', title: 'Stochastic RSI', short: 'StochRSI', category: 'oscillators', overlay: false },
  { id: 'supertrend', title: 'Supertrend', short: 'ST', category: 'trend', overlay: true },
  { id: 'tema', title: 'Triple EMA (TEMA)', short: 'TEMA', category: 'moving-averages', overlay: true },
  { id: 'trend-strength', title: 'Trend Strength Index', short: 'TrStr', category: 'trend', overlay: false },
  { id: 'trix', title: 'TRIX', short: 'TRIX', category: 'momentum', overlay: false },
  { id: 'tsi', title: 'True Strength Index', short: 'TSI', category: 'oscillators', overlay: false },
  {
    id: 'twap',
    title: 'Time Weighted Average Price (TWAP)',
    short: 'TWAP',
    category: 'moving-averages',
    overlay: true,
  },
  { id: 'ulcer-index', title: 'Ulcer Index (UI)', short: 'UI', category: 'volatility', overlay: false },
  { id: 'ultimate-osc', title: 'Ultimate Oscillator', short: 'UO', category: 'oscillators', overlay: false },
  { id: 'up-down-volume', title: 'Up/Down Volume', short: 'Up/Dn Vol', category: 'volume', overlay: false },
  { id: 'volatility-stop', title: 'Volatility Stop', short: 'VStop', category: 'trend', overlay: true },
  { id: 'volume-delta', title: 'Volume Delta', short: 'Vol Δ', category: 'volume', overlay: false },
  {
    id: 'volume-osc',
    title: 'Volume Oscillator · Percentage Volume Oscillator (PVO)',
    short: 'VO',
    category: 'volume',
    overlay: false,
  },
  { id: 'vortex', title: 'Vortex Indicator', short: 'VI', category: 'trend', overlay: false },
  { id: 'vwap', title: 'Volume Weighted Average Price (VWAP)', short: 'VWAP', category: 'volume', overlay: true },
  {
    id: 'vwma',
    title: 'Volume Weighted Moving Average (VWMA)',
    short: 'VWMA',
    category: 'moving-averages',
    overlay: true,
  },
  { id: 'williams-alligator', title: 'Williams Alligator', short: 'Alligator', category: 'trend', overlay: true },
  { id: 'williams-fractals', title: 'Williams Fractals', short: 'Fractals', category: 'trend', overlay: true },
  { id: 'williams-r', title: 'Williams %R', short: '%R', category: 'oscillators', overlay: false },
  { id: 'wma', title: 'Weighted Moving Average (WMA)', short: 'WMA', category: 'moving-averages', overlay: true },
  { id: 'woodies-cci', title: 'Woodies CCI', short: 'WCCI', category: 'oscillators', overlay: false },
] as const

export type EagerStandardId =
  | 'awesome-oscillator'
  | 'hma'
  | 'momentum'
  | 'stoch-rsi'
  | 'ultimate-osc'
  | 'vwma'
  | 'williams-r'
export type StandardId = (typeof PINE_STANDARD_META)[number]['id']
export type LazyStandardId = Exclude<StandardId, EagerStandardId>

export const PATTERN_META = [
  { id: 'abandoned-baby-bearish', title: 'Abandoned Baby - Bearish', short: 'Abandoned Baby - Bear' },
  { id: 'abandoned-baby-bullish', title: 'Abandoned Baby - Bullish', short: 'Abandoned Baby - Bull' },
  { id: 'dark-cloud-cover', title: 'Dark Cloud Cover - Bearish', short: 'Dark Cloud Cover - Bear' },
  { id: 'doji', title: 'Doji', short: 'Doji' },
  { id: 'doji-star-bearish', title: 'Doji Star - Bearish', short: 'Doji Star - Bear' },
  { id: 'doji-star-bullish', title: 'Doji Star - Bullish', short: 'Doji Star - Bull' },
  { id: 'downside-tasuki-gap', title: 'Downside Tasuki Gap - Bearish', short: 'Downside Tasuki Gap - Bear' },
  { id: 'dragonfly-doji', title: 'Dragonfly Doji - Bullish', short: 'Dragonfly Doji - Bull' },
  { id: 'engulfing-bearish', title: 'Engulfing - Bearish', short: 'Engulfing - Bear' },
  { id: 'engulfing-bullish', title: 'Engulfing - Bullish', short: 'Engulfing - Bull' },
  { id: 'evening-doji-star', title: 'Evening Doji Star - Bearish', short: 'Evening Doji Star - Bear' },
  { id: 'evening-star', title: 'Evening Star - Bearish', short: 'Evening Star - Bear' },
  { id: 'falling-three-methods', title: 'Falling Three Methods - Bearish', short: 'Falling Three Methods - Bear' },
  { id: 'falling-window', title: 'Falling Window - Bearish', short: 'Falling Window - Bear' },
  { id: 'gravestone-doji', title: 'Gravestone Doji - Bearish', short: 'Gravestone Doji - Bear' },
  { id: 'hammer', title: 'Hammer - Bullish', short: 'Hammer - Bull' },
  { id: 'hanging-man', title: 'Hanging Man - Bearish', short: 'Hanging Man - Bear' },
  { id: 'harami-bearish', title: 'Harami - Bearish', short: 'Harami - Bear' },
  { id: 'harami-bullish', title: 'Harami - Bullish', short: 'Harami - Bull' },
  { id: 'harami-cross-bearish', title: 'Harami Cross - Bearish', short: 'Harami Cross - Bear' },
  { id: 'harami-cross-bullish', title: 'Harami Cross - Bullish', short: 'Harami Cross - Bull' },
  { id: 'inverted-hammer', title: 'Inverted Hammer - Bullish', short: 'Inverted Hammer - Bull' },
  { id: 'kicking-bearish', title: 'Kicking - Bearish', short: 'Kicking - Bear' },
  { id: 'kicking-bullish', title: 'Kicking - Bullish', short: 'Kicking - Bull' },
  { id: 'long-lower-shadow', title: 'Long Lower Shadow - Bullish', short: 'Long Lower Shadow - Bull' },
  { id: 'long-upper-shadow', title: 'Long Upper Shadow - Bearish', short: 'Long Upper Shadow - Bear' },
  { id: 'marubozu-black', title: 'Marubozu Black - Bearish', short: 'Marubozu Black - Bear' },
  { id: 'marubozu-white', title: 'Marubozu White - Bullish', short: 'Marubozu White - Bull' },
  { id: 'morning-doji-star', title: 'Morning Doji Star - Bullish', short: 'Morning Doji Star - Bull' },
  { id: 'morning-star', title: 'Morning Star - Bullish', short: 'Morning Star - Bull' },
  { id: 'on-neck', title: 'On Neck - Bearish', short: 'On Neck - Bear' },
  { id: 'piercing', title: 'Piercing - Bullish', short: 'Piercing - Bull' },
  { id: 'rising-three-methods', title: 'Rising Three Methods - Bullish', short: 'Rising Three Methods - Bull' },
  { id: 'rising-window', title: 'Rising Window - Bullish', short: 'Rising Window - Bull' },
  { id: 'shooting-star', title: 'Shooting Star - Bearish', short: 'Shooting Star - Bear' },
  { id: 'spinning-top-black', title: 'Spinning Top Black', short: 'Spinning Top Black' },
  { id: 'spinning-top-white', title: 'Spinning Top White', short: 'Spinning Top White' },
  { id: 'three-black-crows', title: 'Three Black Crows - Bearish', short: 'Three Black Crows - Bear' },
  { id: 'three-white-soldiers', title: 'Three White Soldiers - Bullish', short: 'Three White Soldiers - Bull' },
  { id: 'tri-star-bearish', title: 'Tri-Star - Bearish', short: 'Tri-Star - Bear' },
  { id: 'tri-star-bullish', title: 'Tri-Star - Bullish', short: 'Tri-Star - Bull' },
  { id: 'tweezer-bottom', title: 'Tweezer Bottom - Bullish', short: 'Tweezer Bottom - Bull' },
  { id: 'tweezer-top', title: 'Tweezer Top - Bearish', short: 'Tweezer Top - Bear' },
  { id: 'upside-tasuki-gap', title: 'Upside Tasuki Gap - Bullish', short: 'Upside Tasuki Gap - Bull' },
  { id: 'all-patterns', title: 'All Candlestick Patterns', short: 'All Patterns' },
] as const

export type PatternId = (typeof PATTERN_META)[number]['id']

// 从 lightweight-charts-indicators 搬来的社区指标（TradingView 公开脚本的移植），只收文件头写明许可与 AGPL 兼容的
// （MPL-2.0、GPL-3.0、MIT）；没写许可、CC、查不到原脚本的不收。名字是原脚本名，各语言界面都照写。全部画在主图。
export const PINE_COMMUNITY = [
  {
    id: 'pivot-trendlines-with-breaks',
    title: 'Pivot Trendlines with Breaks [HG]',
    short: 'PivotTL',
  },
  {
    id: 'support-resistance-dynamic',
    title: 'Support Resistance - Dynamic',
    short: 'SRD',
  },
  { id: 'breakout-finder', title: 'Breakout Finder', short: 'Breakout' },
  {
    id: 'pivot-points-high-low-multi-time-frame',
    title: 'Pivot Points High Low Multi Time Frame',
    short: 'PivotHL MTF',
    notes: [['lowerTimeframe', 'Shorter than the chart timeframe: using chart bars']],
  },
  {
    id: 'market-structure-by-leviathan',
    title: 'Market Structure - By Leviathan',
    short: 'Structure',
  },
  { id: 'order-block-finder', title: 'Order Block Finder', short: 'OBF' },
  { id: 'double-zig-zag-with-hhll', title: 'Double Zig Zag with HHLL', short: 'DZZ' },
  { id: 'rsi-swing-indicator-v2', title: 'RSI Swing Indicator', short: 'RSI Swing' },
  {
    id: 'trendline-breakouts-with-targets',
    title: 'Trendline Breakouts With Targets [ Chartprime ]',
    short: 'TL Targets',
  },
  { id: 'breakout-boxes', title: 'Breakout Boxes [ChartPrime]', short: 'BoBoxes' },
] as const

export type CommunityId = (typeof PINE_COMMUNITY)[number]['id']

export const PINE_CATALOG: readonly PineInfo[] = [
  ...PINE_STANDARD_META.map(({ id, title, overlay }) => ({ id, title, kind: 'indicator' as const, overlay })),
  ...PATTERN_META.map(({ id, title }) => ({ id: `pattern-${id}`, title, kind: 'pattern' as const, overlay: true })),
  ...PINE_COMMUNITY.map(({ id, title }) => ({ id, title, kind: 'community' as const, overlay: true })),
]
