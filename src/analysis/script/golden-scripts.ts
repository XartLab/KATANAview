// SPDX-License-Identifier: AGPL-3.0-only

// 金样例：用声明的新词复刻两个常见指标（单测与 e2e 共用，证明「脚本 + 声明」能画出布林带的填充与 RSI 的区间）。
// 算法是教科书公式（简单均线 ± 倍数 × 总体标准差；Wilder 平滑的 RSI），不抄任何产品的代码。

const SIGNATURE = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void {'

/** 布林带：上轨、中轨、下轨三条线，上下轨之间涂色。 */
export const BOLLINGER_SCRIPT = {
  title: 'Bollinger Bands',
  overlay: true,
  inputs: [
    { key: 'length', title: 'Length', type: 'int', default: 20, min: 2, max: 200 },
    { key: 'mult', title: 'Mult', type: 'float', default: 2, min: 0.1, max: 10, step: 0.1 },
  ],
  outputs: [
    { title: 'Upper', kind: 'line', color: '#2962ff' },
    { title: 'Basis', kind: 'line', color: '#ff6d00' },
    { title: 'Lower', kind: 'line', color: '#2962ff' },
  ],
  fills: [{ from: 0, to: 2, color: '#2962ff', opacity: 0.15 }],
  source: [
    'const closes = new Array<f64>()',
    SIGNATURE,
    '  closes.push(close)',
    '  const n = <i32>input(0)',
    '  if (closes.length < n) return',
    '  let sum: f64 = 0.0',
    '  for (let i = closes.length - n; i < closes.length; i++) sum += closes[i]',
    '  const mean = sum / n',
    '  let squares: f64 = 0.0',
    '  for (let i = closes.length - n; i < closes.length; i++) squares += (closes[i] - mean) * (closes[i] - mean)',
    '  const deviation = input(1) * Math.sqrt(squares / n)',
    '  out(0, mean + deviation)',
    '  out(1, mean)',
    '  out(2, mean - deviation)',
    '}',
  ].join('\n'),
}

/** RSI：副图一条线，30 与 70 两条水平线、之间涂底色；上下界是参数，水平线与区间绑着它们。 */
export const RSI_SCRIPT = {
  title: 'RSI',
  overlay: false,
  inputs: [
    { key: 'length', title: 'Length', type: 'int', default: 14, min: 2, max: 200 },
    { key: 'lower', title: 'Lower bound', type: 'int', default: 30, min: 0, max: 100 },
    { key: 'upper', title: 'Upper bound', type: 'int', default: 70, min: 0, max: 100 },
  ],
  outputs: [{ title: 'RSI', kind: 'line', color: '#7e57c2' }],
  levels: [
    { value: '@lower', color: '#787b86', dashed: true },
    { value: '@upper', color: '#787b86', dashed: true },
  ],
  level_bands: [{ from: '@lower', to: '@upper', color: '#7e57c2', opacity: 0.1 }],
  source: [
    'let previous: f64 = NaN',
    'let gain: f64 = 0.0',
    'let loss: f64 = 0.0',
    'let count: i32 = 0',
    SIGNATURE,
    '  if (isNaN(previous)) {',
    '    previous = close',
    '    return',
    '  }',
    '  const n = <f64>input(0)',
    '  const change = close - previous',
    '  previous = close',
    '  const up = change > 0.0 ? change : 0.0',
    '  const down = change < 0.0 ? -change : 0.0',
    '  count++',
    '  if (<f64>count <= n) {',
    '    gain += up / n',
    '    loss += down / n',
    '    if (<f64>count < n) return',
    '  } else {',
    '    gain = (gain * (n - 1.0) + up) / n',
    '    loss = (loss * (n - 1.0) + down) / n',
    '  }',
    '  out(0, loss == 0.0 ? 100.0 : 100.0 - 100.0 / (1.0 + gain / loss))',
    '}',
  ].join('\n'),
}

/** AO 涨色与跌色（调色板的两色，跌在前：下标 0 是跌，1 是涨）；单测与 e2e 共用。 */
export const AO_DOWN = '#ef5350'
export const AO_UP = '#26a69a'

/**
 * Awesome Oscillator：5 根与 34 根中价（高低价的中点）的简单均线之差，副图里一排柱。
 * 隐藏槽写「比上一根高 = 1，否则 0」，柱用 color_by 指向它，调色板两色（跌色在前）。
 */
export const AO_SCRIPT = {
  title: 'Awesome Oscillator',
  overlay: false,
  outputs: [
    { title: 'AO', kind: 'histogram', color: AO_UP, color_by: 1, colors: [AO_DOWN, AO_UP] },
    { title: 'Rising', kind: 'none' },
  ],
  source: [
    'const medians = new Array<f64>()',
    'let previous: f64 = NaN',
    SIGNATURE,
    '  medians.push((high + low) / 2.0)',
    '  const count = medians.length',
    '  if (count < 34) return',
    '  let fast: f64 = 0.0',
    '  let slow: f64 = 0.0',
    '  for (let i = count - 5; i < count; i++) fast += medians[i]',
    '  for (let i = count - 34; i < count; i++) slow += medians[i]',
    '  const ao = fast / 5.0 - slow / 34.0',
    '  out(0, ao)',
    '  if (!isNaN(previous)) out(1, ao > previous ? 1.0 : 0.0)',
    '  previous = ao',
    '}',
  ].join('\n'),
}

/** 吞没形态的两个标记色（单测与 e2e 共用）。 */
export const ENGULFING_BULL = '#00b8d4'
export const ENGULFING_BEAR = '#ff1744'

/**
 * 吞没形态：看涨（前一根收阴、这一根收阳，且实体把前一根的实体包住）在低点下方画向上三角、写名字；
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

/** 枢轴高低点的标签色（单测与 e2e 共用）。 */
export const PIVOT_HIGH = '#d500f9'
export const PIVOT_LOW = '#ffd600'

/**
 * 枢轴高低点：某根的高点比左右各 length 根都高（低点比左右各 length 根都低）就是枢轴高点（低点）。
 * 要看到右边 length 根才能确认，脚本一次只能给当前这一根写值，所以值写在确认的那一根上，再用 offset 往左挪 length 根，
 * 标签就画回枢轴那一根；字里是枢轴本身的价格（{value}）。offset 是声明里的常数、不能绑参数：这里写的是 length 默认值 5 的负数，
 * 改了 length 参数要同时改两个输出的 offset（否则标签错位）。
 */
export const PIVOTS_SCRIPT = {
  title: 'Pivot Points',
  overlay: true,
  precision: 2,
  inputs: [{ key: 'length', title: 'Length', type: 'int', default: 5, min: 1, max: 50 }],
  outputs: [
    {
      title: 'Pivot High',
      kind: 'marker',
      color: PIVOT_HIGH,
      shape: 'label',
      position: 'above',
      text: '{value}',
      offset: -5,
    },
    {
      title: 'Pivot Low',
      kind: 'marker',
      color: PIVOT_LOW,
      shape: 'label',
      position: 'below',
      text: '{value}',
      offset: -5,
    },
  ],
  source: [
    'const highs = new Array<f64>()',
    'const lows = new Array<f64>()',
    SIGNATURE,
    '  highs.push(high)',
    '  lows.push(low)',
    '  const n = <i32>input(0)',
    '  const at = highs.length - 1 - n',
    '  if (at < n) return',
    '  let isHigh = true',
    '  let isLow = true',
    '  for (let i = at - n; i <= at + n; i++) {',
    '    if (i == at) continue',
    '    if (highs[i] >= highs[at]) isHigh = false',
    '    if (lows[i] <= lows[at]) isLow = false',
    '  }',
    '  if (isHigh) out(0, highs[at])',
    '  if (isLow) out(1, lows[at])',
    '}',
  ].join('\n'),
}

/** 交易时段的三色（单测与 e2e 共用）：亚洲蓝、伦敦绿、纽约橙；背景按默认不透明度（0.1）合成，淡淡一层。 */
export const SESSION_ASIA = '#2962ff'
export const SESSION_LONDON = '#00c853'
export const SESSION_NEW_YORK = '#ff6d00'

/**
 * 交易时段背景：按 UTC 的小时分三段，亚洲 0 到 8、伦敦 8 到 13、纽约 13 到 21，各涂一色（下标 0、1、2），21 点到 24 点不涂。
 * 时间是毫秒的 Unix 时间戳，脚本只用它算小时。
 */
export const SESSIONS_SCRIPT = {
  title: 'Sessions',
  overlay: true,
  outputs: [{ title: 'Session', kind: 'background', colors: [SESSION_ASIA, SESSION_LONDON, SESSION_NEW_YORK] }],
  source: [
    SIGNATURE,
    '  const hour = <i32>(Math.floor(time / 3600000.0) % 24.0)',
    '  if (hour < 8) out(0, 0.0)',
    '  else if (hour < 13) out(0, 1.0)',
    '  else if (hour < 21) out(0, 2.0)',
    '}',
  ].join('\n'),
}

/** K 线按 20 均线涂色的两色（调色板：下标 0 收在均线上，1 收在均线下；单测与 e2e 共用）。 */
export const PAINT_ABOVE = '#00e5ff'
export const PAINT_BELOW = '#ff9100'

/** K 线涂色：收盘价在 20 根简单均线之上涂 PAINT_ABOVE（下标 0），之下涂 PAINT_BELOW（下标 1），不够 20 根或正好相等不涂。 */
export const PAINT_SCRIPT = {
  title: 'Paint Bars',
  overlay: true,
  outputs: [{ title: 'Paint', kind: 'paint', colors: [PAINT_ABOVE, PAINT_BELOW] }],
  source: [
    'const closes = new Array<f64>()',
    SIGNATURE,
    '  closes.push(close)',
    '  const count = closes.length',
    '  if (count < 20) return',
    '  let sum: f64 = 0.0',
    '  for (let i = count - 20; i < count; i++) sum += closes[i]',
    '  const mean = sum / 20.0',
    '  if (close > mean) out(0, 0.0)',
    '  else if (close < mean) out(0, 1.0)',
    '}',
  ].join('\n'),
}

/**
 * 平均 K 线（Heikin Ashi）画在副图：槽 0 是平均收，开、高、低放在三个 none 槽（1、2、3）。
 * 平均收 = (开+高+低+收)/4；平均开 = (上一根平均开 + 上一根平均收)/2，第一根用 (开+收)/2；
 * 平均高 = max(高, 平均开, 平均收)；平均低 = min(低, 平均开, 平均收)。教科书公式，不抄任何产品的代码。
 */
export const HEIKIN_ASHI_SCRIPT = {
  title: 'Heikin Ashi',
  overlay: false,
  outputs: [
    { title: 'HA', kind: 'candles', ohlc: [1, 2, 3] },
    { title: 'HA Open', kind: 'none' },
    { title: 'HA High', kind: 'none' },
    { title: 'HA Low', kind: 'none' },
  ],
  source: [
    'let prevOpen: f64 = NaN',
    'let prevClose: f64 = NaN',
    SIGNATURE,
    '  const haClose = (open + high + low + close) / 4.0',
    '  const haOpen = isNaN(prevOpen) ? (open + close) / 2.0 : (prevOpen + prevClose) / 2.0',
    '  prevOpen = haOpen',
    '  prevClose = haClose',
    '  out(0, haClose)',
    '  out(1, haOpen)',
    '  out(2, Math.max(high, Math.max(haOpen, haClose)))',
    '  out(3, Math.min(low, Math.min(haOpen, haClose)))',
    '}',
  ].join('\n'),
}
