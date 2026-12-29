// SPDX-License-Identifier: AGPL-3.0-only

// 内置示例脚本（M3，#1993）：K 线形态做成指标，不是固定的策略菜单；在指标库的「示例」里一点加到图上，标记打在形态成立的那一根，
// 悬停说明脚本名、输出名与那一根的高点或低点，右键可以对这个价挂告警。示例就是普通的指标脚本，用户加到图上后可以改、可以存成「我的脚本」。
// 算法是教科书定义（Steve Nison《Japanese Candlestick Charting Techniques》里的吞没、锤子线、射击之星、十字星），不抄任何产品的代码；
// TradingView 内置形态说明的页面（Candlestick Patterns）本次没能读到，各形态的阈值与它是否一致、教科书页码，见核对票 #2015（待核对）。
// 阈值（影线与实体的倍数、实体与另一侧影线占全幅的比例、十字星的实体占比、前趋势的根数）的默认值是自定的取值，没有出处也没有实测，
// 全部做成参数放在图层设置里调，核对结果落在 #2015。
// 同一根可以同时被两个示例标出：开收相等的蜻蜓 / 墓碑十字（实体为 0）既满足锤子线 / 射击之星，也是十字星。

import { TV_STRATEGIES, type TvStrategyId } from '../pine/tv-strategies'

const SIGNATURE = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {'

/** 吞没形态的两个标记色（单测与 e2e 共用）。 */
export const ENGULFING_BULL = '#00b8d4'
export const ENGULFING_BEAR = '#ff1744'

/**
 * 吞没形态（没有前趋势条件，是最宽的口径）：看涨（前一根收阴、这一根收阳，且实体把前一根的实体包住）在低点下方画向上三角、写名字；
 * 看跌（前阳后阴、同样包住）在高点上方画向下三角。槽里写的是那一根的低点或高点，位置由 position 定。
 */
export const ENGULFING_SCRIPT = {
  title: 'Engulfing',
  overlay: true,
  outputs: [
    {
      title: 'Bullish',
      kind: 'marker',
      color: ENGULFING_BULL,
      shape: 'triangle-up',
      position: 'below',
      text: 'Bull Engulfing',
    },
    {
      title: 'Bearish',
      kind: 'marker',
      color: ENGULFING_BEAR,
      shape: 'triangle-down',
      position: 'above',
      text: 'Bear Engulfing',
    },
  ],
  source: [
    'let previousOpen: f64 = NaN',
    'let previousClose: f64 = NaN',
    SIGNATURE,
    '  if (!isNaN(previousOpen)) {',
    '    if (previousClose < previousOpen && close > open && open <= previousClose && close >= previousOpen) out(0, low)',
    '    if (previousClose > previousOpen && close < open && open >= previousClose && close <= previousOpen) out(1, high)',
    '  }',
    '  previousOpen = open',
    '  previousClose = close',
    '}',
  ].join('\n'),
}

/** 锤子线与射击之星的标记色。 */
export const HAMMER_COLOR = '#00c853'
export const SHOOTING_STAR_COLOR = '#ff6d00'

/**
 * 锤子线与射击之星（同一个脚本两个输出）：
 * - 锤子线：下影线至少是实体的 ratio 倍、上影线不超过全幅的 opposite%、实体不超过全幅的 body%，且前一根往前数 trend 根是下跌
 *   （前一根的收盘低于再往前 trend 根的收盘；趋势不含形态这一根本身，它收在高位会抵掉下跌）；
 * - 射击之星：上影线至少是实体的 ratio 倍、下影线不超过全幅的 opposite%、实体不超过全幅的 body%，且同样的前趋势是上涨。
 * 全幅为 0 的根不算。槽里写那一根的低点（锤子线，标在下方）或高点（射击之星，标在上方）。
 */
export const HAMMER_SCRIPT = {
  title: 'Hammer / Shooting Star',
  overlay: true,
  inputs: [
    { key: 'ratio', title: 'Shadow / body', type: 'float', default: 2, min: 1, max: 10, step: 0.5 },
    { key: 'trend', title: 'Trend bars', type: 'int', default: 3, min: 1, max: 20 },
    { key: 'body', title: 'Max body, % of range', type: 'float', default: 30, min: 0, max: 100, step: 1 },
    {
      key: 'opposite',
      title: 'Max opposite shadow, % of range',
      type: 'float',
      default: 10,
      min: 0,
      max: 100,
      step: 1,
    },
  ],
  outputs: [
    {
      title: 'Hammer',
      kind: 'marker',
      color: HAMMER_COLOR,
      shape: 'arrow-up',
      position: 'below',
      text: 'Hammer',
    },
    {
      title: 'Shooting Star',
      kind: 'marker',
      color: SHOOTING_STAR_COLOR,
      shape: 'arrow-down',
      position: 'above',
      text: 'Shooting Star',
    },
  ],
  source: [
    'const closes = new Array<f64>()',
    SIGNATURE,
    '  closes.push(close)',
    '  const n = <i32>input(1)',
    '  if (closes.length <= n + 1) return',
    '  const before = closes[closes.length - 2 - n]',
    '  const previous = closes[closes.length - 2]',
    '  const range = high - low',
    '  if (range <= 0.0) return',
    '  const body = Math.abs(close - open)',
    '  const lower = Math.min(open, close) - low',
    '  const upper = high - Math.max(open, close)',
    '  const ratio = input(0)',
    '  if (body > input(2) / 100.0 * range) return',
    '  const opposite = input(3) / 100.0 * range',
    '  if (previous < before && lower >= ratio * body && upper <= opposite) out(0, low)',
    '  if (previous > before && upper >= ratio * body && lower <= opposite) out(1, high)',
    '}',
  ].join('\n'),
}

/** 十字星的标记色。 */
export const DOJI_COLOR = '#ffd600'

/** 十字星：实体不超过全幅的 body%（默认 10%）、全幅大于 0；标在高点上方，槽里写高点。 */
export const DOJI_SCRIPT = {
  title: 'Doji',
  overlay: true,
  inputs: [{ key: 'body', title: 'Max body, % of range', type: 'float', default: 10, min: 0, max: 50, step: 1 }],
  outputs: [{ title: 'Doji', kind: 'marker', color: DOJI_COLOR, shape: 'diamond', position: 'above', text: 'Doji' }],
  source: [
    SIGNATURE,
    '  const range = high - low',
    '  if (range <= 0.0) return',
    '  if (Math.abs(close - open) <= input(0) / 100.0 * range) out(0, high)',
    '}',
  ].join('\n'),
}

// ---- 示例策略（决策记录 2026-11-15「脚本策略接口」）：声明里写了 strategy，加到图上即在回放撮合上跑出策略报告，交易画在图上。----
// 一次买权益的 100%（TradingView 的 percent_of_equity）：写死 1 个的话，本金 1 万买 1 个 BTC 就是几倍杠杆。打板照旧一手。
// 都是常见的教科书规则，参数全在图层设置里调；这些只是示例，不是推荐的交易方法，也不进固定菜单（能力地图 3.3）。

/** 均线交叉两条线的颜色（单测与 e2e 共用）。 */
export const MA_FAST_COLOR = '#00b8d4'
export const MA_SLOW_COLOR = '#ffd600'

/**
 * 均线交叉（EMA）：快线上穿慢线进多，下穿平仓（只做多，同 TradingView 示例策略「MA Cross」的思路，只读概念）。
 * EMA 的系数 2 / (长度 + 1)，第一根用收盘价起算。
 */
export const MA_CROSS_SCRIPT = {
  title: 'MA Cross',
  overlay: true,
  inputs: [
    { key: 'fast', title: 'Fast length', type: 'int', default: 9, min: 1, max: 500 },
    { key: 'slow', title: 'Slow length', type: 'int', default: 21, min: 1, max: 500 },
  ],
  outputs: [
    { title: 'Fast', kind: 'line', color: MA_FAST_COLOR },
    { title: 'Slow', kind: 'line', color: MA_SLOW_COLOR },
  ],
  strategy: { initial_capital: 10000, qty_type: 'percent_of_equity', qty_value: 100, signals: ['Long'] },
  source: [
    'let fast: f64 = NaN',
    'let slow: f64 = NaN',
    SIGNATURE,
    '  const previousFast = fast',
    '  const previousSlow = slow',
    '  const kf = 2.0 / (input(0) + 1.0)',
    '  const ks = 2.0 / (input(1) + 1.0)',
    '  fast = isNaN(fast) ? close : close * kf + fast * (1.0 - kf)',
    '  slow = isNaN(slow) ? close : close * ks + slow * (1.0 - ks)',
    '  out(0, fast)',
    '  out(1, slow)',
    '  if (isNaN(previousFast)) return',
    '  if (previousFast <= previousSlow && fast > slow) strategyEntry(0, 1, 0)',
    '  if (previousFast >= previousSlow && fast < slow) strategyClose(0)',
    '}',
  ].join('\n'),
}

/**
 * 海龟突破（Richard Dennis 海龟法则的「系统 1」思路：收盘突破前 N 根最高价进多，跌破前 M 根最低价离场；默认 20 / 10，
 * 出处是 Curtis Faith《Way of the Turtle》的通行转述，书的页码待核对）。不做加仓与按波动定仓（ATR 单位），只做多。
 */
export const TURTLE_SCRIPT = {
  title: 'Turtle Breakout',
  overlay: true,
  inputs: [
    { key: 'entry', title: 'Entry breakout', type: 'int', default: 20, min: 2, max: 200 },
    { key: 'exit', title: 'Exit breakout', type: 'int', default: 10, min: 2, max: 200 },
  ],
  outputs: [
    { title: 'Upper', kind: 'step', color: '#00c853' },
    { title: 'Lower', kind: 'step', color: '#ff6d00' },
  ],
  strategy: { initial_capital: 10000, qty_type: 'percent_of_equity', qty_value: 100, signals: ['Breakout'] },
  source: [
    // 环形缓冲最多 200 根（参数上限同此）。
    'const MAX: i32 = 200',
    'const highs = new StaticArray<f64>(MAX)',
    'const lows = new StaticArray<f64>(MAX)',
    'let count: i32 = 0',
    SIGNATURE,
    '  const entryN = <i32>input(0)',
    '  const exitN = <i32>input(1)',
    '  if (count >= entryN) {',
    '    let upper: f64 = -Infinity',
    '    for (let i = 1; i <= entryN; i++) upper = Math.max(upper, highs[(count - i) % MAX])',
    '    out(0, upper)',
    '    if (close > upper) strategyEntry(0, 1, 0)',
    '  }',
    '  if (count >= exitN) {',
    '    let lower: f64 = Infinity',
    '    for (let i = 1; i <= exitN; i++) lower = Math.min(lower, lows[(count - i) % MAX])',
    '    out(1, lower)',
    '    if (close < lower) strategyClose(0)',
    '  }',
    '  highs[count % MAX] = high',
    '  lows[count % MAX] = low',
    '  count++',
    '}',
  ].join('\n'),
}

/**
 * 打板（涨停次日）：日线上收盘封在涨停价（收 = 高 = 前收 × (1 + 涨跌幅限制)，按 0.01 元取整）的那天，次日开盘买进，持有一天、第三天开盘卖出。
 * 涨跌幅限制是参数：主板 10%，创业板、科创板 20%，ST 5%（沪深交易所交易规则；按品种分板块的自动判断这个示例不做）。只在 A 股日线上有意义。
 */
export const LIMIT_UP_SCRIPT = {
  title: 'Limit-up Next Day',
  overlay: true,
  inputs: [{ key: 'limit', title: 'Price limit, %', type: 'float', default: 10, min: 1, max: 30, step: 1 }],
  outputs: [
    {
      title: 'Limit up',
      kind: 'marker',
      color: '#ff1744',
      shape: 'triangle-down',
      position: 'above',
      text: 'Limit up',
    },
  ],
  strategy: { initial_capital: 100000, qty_type: 'fixed', qty_value: 100, signals: ['Limit-up'] },
  source: [
    'let previousClose: f64 = NaN',
    'let holding: bool = false',
    SIGNATURE,
    '  if (holding) {',
    '    strategyClose(0)',
    '    holding = false',
    '  }',
    '  if (!isNaN(previousClose)) {',
    '    const limit = Math.round(previousClose * (1.0 + input(0) / 100.0) * 100.0) / 100.0',
    '    if (close >= limit - 0.005 && close >= high - 0.005) {',
    '      out(0, high)',
    '      strategyEntry(0, 1, 0)',
    '      holding = true',
    '    }',
    '  }',
    '  previousClose = close',
    '}',
  ].join('\n'),
}

export type ExampleScript = {
  id: 'engulfing' | 'hammer' | 'doji' | 'ma-cross' | 'turtle' | 'limit-up' | TvStrategyId
  script: string
  /** 没写是脚本图层（SCRIPT_REF）；'pine' 是 Pine 源码，加成 Pine 图层，跑在 Pine 引擎上。 */
  ref?: 'pine'
}

/** 指标库「示例」里的脚本：script 是存在图层上的那份定义文本；名字与说明在界面里（跟界面语言走）。 */
export const EXAMPLE_SCRIPTS: readonly ExampleScript[] = [
  { id: 'engulfing', script: JSON.stringify(ENGULFING_SCRIPT) },
  { id: 'hammer', script: JSON.stringify(HAMMER_SCRIPT) },
  { id: 'doji', script: JSON.stringify(DOJI_SCRIPT) },
  { id: 'ma-cross', script: JSON.stringify(MA_CROSS_SCRIPT) },
  { id: 'turtle', script: JSON.stringify(TURTLE_SCRIPT) },
  { id: 'limit-up', script: JSON.stringify(LIMIT_UP_SCRIPT) },
]

/** TradingView 内置策略（对齐表 2.6）里规则公开的那些：Pine 源码，只在「选择策略」里出现，不进指标库的「示例」。 */
export const PINE_STRATEGY_EXAMPLES: readonly ExampleScript[] = TV_STRATEGIES.map(({ id, source }) => ({
  id,
  script: source,
  ref: 'pine',
}))
