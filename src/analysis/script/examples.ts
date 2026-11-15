// SPDX-License-Identifier: AGPL-3.0-only

// 内置示例脚本（M3，#1993）：K 线形态做成指标，不是固定的策略菜单；在指标库的「示例」里一点加到图上，标记打在形态成立的那一根，
// 悬停说明脚本名、输出名与那一根的高点或低点，右键可以对这个价挂告警。示例就是普通的指标脚本，用户加到图上后可以改、可以存成「我的脚本」。
// 算法是教科书定义（Steve Nison《Japanese Candlestick Charting Techniques》里的吞没、锤子线、射击之星、十字星），不抄任何产品的代码；
// TradingView 内置形态说明的页面（Candlestick Patterns）本次没能读到，各形态的阈值与它是否一致、教科书页码，见核对票 #2015（待核对）。
// 阈值（影线与实体的倍数、实体与另一侧影线占全幅的比例、十字星的实体占比、前趋势的根数）的默认值是自定的取值，没有出处也没有实测，
// 全部做成参数放在图层设置里调，核对结果落在 #2015。
// 同一根可以同时被两个示例标出：开收相等的蜻蜓 / 墓碑十字（实体为 0）既满足锤子线 / 射击之星，也是十字星。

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

export type ExampleScript = { id: 'engulfing' | 'hammer' | 'doji'; script: string }

/** 指标库「示例」里的脚本：script 是存在图层上的那份定义文本；名字与说明在界面里（跟界面语言走）。 */
export const EXAMPLE_SCRIPTS: readonly ExampleScript[] = [
  { id: 'engulfing', script: JSON.stringify(ENGULFING_SCRIPT) },
  { id: 'hammer', script: JSON.stringify(HAMMER_SCRIPT) },
  { id: 'doji', script: JSON.stringify(DOJI_SCRIPT) },
]
