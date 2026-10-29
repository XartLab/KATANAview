// SPDX-License-Identifier: AGPL-3.0-only
import { divergences, lineCross, priceMaCross, signalShapes } from './crosses'
import { maType, volumes } from './ma-inputs'
import { movingAverage, source } from './moving-averages'
import { BLUE, DOWN, int, line, MUTED, n, ORANGE, out, safe, src, ta, UP, VIOLET } from './study-kit'
import type { Source, StudyDef } from './types'

// 交叉标记（#675，TradingView 内置策略 MovingAvg Cross、MovingAvg2Line Cross；判定与出处见 crosses.ts）：均线照画，交叉那一根画箭头。
const MA_PRICE_CROSS: StudyDef = {
  id: 'ma-price-cross',
  title: '价格穿均线（MovingAvg Cross）',
  short: '价穿均线',
  overlay: true,
  precision: null,
  inputs: [int('length', '长度', 9), int('confirm', '确认根数', 1, 1, 50), maType, src()],
  compute: (bars, inputs) => {
    const prices = source(bars, inputs.source as Source)
    const ma = movingAverage(inputs.type, prices, n(inputs, 'length'), volumes(bars))
    const signals = priceMaCross(prices, ma, n(inputs, 'confirm'))
    return out([line('ma', 'MA', ma, ORANGE)], {
      marks: {
        shapes: signalShapes(signals, (signal) => ({
          shape: signal.up ? 'arrow-up' : 'arrow-down',
          color: signal.up ? UP : DOWN,
        })),
      },
    })
  },
}

const MA2_CROSS: StudyDef = {
  id: 'ma2-cross',
  title: '双均线交叉（MovingAvg2Line Cross）',
  short: '双均线交叉',
  overlay: true,
  precision: null,
  inputs: [int('fast', '快线长度', 9), int('slow', '慢线长度', 18), maType, src()],
  compute: (bars, inputs) => {
    const prices = source(bars, inputs.source as Source)
    const fast = movingAverage(inputs.type, prices, n(inputs, 'fast'), volumes(bars))
    const slow = movingAverage(inputs.type, prices, n(inputs, 'slow'), volumes(bars))
    return out([line('fast', '快线', fast, ORANGE), line('slow', '慢线', slow, BLUE)], {
      marks: {
        shapes: signalShapes(lineCross(fast, slow), (signal) => ({
          shape: signal.up ? 'arrow-up' : 'arrow-down',
          color: signal.up ? UP : DOWN,
        })),
      },
    })
  },
}

// RSI 背离（#675，TradingView 内置 RSI Divergence Indicator；判定、默认参数与出处见 crosses.ts）：RSI 画在副图，
// 背离的标签画在主图那一根 K 线外侧（指标的标注都画在主图，types.ts 的 StudyMarks）；TradingView 把标签画在 RSI 那一格。
const RSI_DIVERGENCE: StudyDef = {
  id: 'rsi-divergence',
  title: 'RSI 背离',
  short: 'RSI 背离',
  overlay: false,
  precision: 2,
  inputs: [
    int('length', '长度', 14),
    src(),
    int('right', '枢轴右侧根数', 5, 1, 50),
    int('left', '枢轴左侧根数', 5, 1, 50),
    int('rangeUpper', '最多隔几根', 60, 1, 500),
    int('rangeLower', '最少隔几根', 5, 0, 500),
    { key: 'regular', label: '常规背离', type: 'bool', default: true, legend: false },
    { key: 'hidden', label: '隐藏背离', type: 'bool', default: false, legend: false },
  ],
  compute: (bars, inputs) => {
    const rsi = safe(() => ta.rsi(source(bars, inputs.source as Source), n(inputs, 'length')), bars.length)
    const signals = divergences(bars, rsi, {
      left: n(inputs, 'left'),
      right: n(inputs, 'right'),
      rangeLower: n(inputs, 'rangeLower'),
      rangeUpper: n(inputs, 'rangeUpper'),
      regular: inputs.regular === true,
      hidden: inputs.hidden === true,
    })
    return out([line('rsi', 'RSI', rsi, VIOLET)], {
      levels: [
        { value: 70, color: MUTED, dashed: true },
        { value: 30, color: MUTED, dashed: true },
      ],
      marks: {
        shapes: signalShapes(signals, (signal) => ({
          shape: 'label',
          color: signal.up ? UP : DOWN,
          text: `${signal.hidden ? 'H ' : ''}${signal.up ? 'Bull' : 'Bear'}`,
          textColor: '#ffffff',
        })),
      },
    })
  },
}

export const CROSS_STUDIES: readonly StudyDef[] = [MA2_CROSS, MA_PRICE_CROSS, RSI_DIVERGENCE]
