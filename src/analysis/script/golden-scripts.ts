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
