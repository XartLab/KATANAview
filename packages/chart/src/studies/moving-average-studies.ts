// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import {
  adaptiveRsi,
  blockBox,
  ema,
  hammingWeighted,
  kaufman,
  movingMedian,
  sineWeighted,
  movingAverage,
  skipZerosSma,
  smma,
  source,
  t3,
  trima,
  zlema,
} from './moving-averages'
import { maType, offsetInput, smoothing, smoothingInputs, volumes } from './ma-inputs'
import { AMBER, BLUE, CYAN, float, GREEN, int, line, n, ORANGE, out, PINK, safe, src, ta, VIOLET } from './study-kit'
import type { Plot, Series, Source, StudyDef } from './types'

// 均线家族（#846）。算法在 moving-averages.ts；取法与默认参数照 ATAS Technical/*.cs（2026-10-24 读），TradingView 的三个照文档，对不上的在对齐表标「待核对」。
// 均线类型的下拉与平滑参数在 ma-inputs.ts。

/** 均线主线加平滑（SMA、EMA 指标）：TradingView 的 Length、Source、Offset 加 Smoothing 组。 */
function maStudy(
  id: string,
  title: string,
  short: string,
  color: string,
  compute: (bars: readonly Bar[], values: number[], length: number) => Series,
): StudyDef {
  return {
    id,
    title,
    short,
    overlay: true,
    precision: null,
    inputs: [int('length', 'Length', 20), src(), offsetInput, ...smoothingInputs],
    compute: (bars, inputs) => {
      const offset = n(inputs, 'offset')
      const values = compute(bars, source(bars, inputs.source as Source), n(inputs, 'length'))
      const smooth = smoothing(values, bars, inputs, `${short}-based MA`, offset)
      return out([line(id, short, values, color, { offset }), ...smooth.plots], { bands: smooth.bands })
    },
  }
}

/** 只有 length + source 两个参数的单线均线。 */
function simpleMa(
  id: string,
  title: string,
  short: string,
  color: string,
  length: number,
  compute: (values: number[], length: number) => Series,
): StudyDef {
  return {
    id,
    title,
    short,
    overlay: true,
    precision: null,
    inputs: [int('length', 'Length', length), src()],
    compute: (bars, inputs) =>
      out([line(id, short, compute(source(bars, inputs.source as Source), n(inputs, 'length')), color)]),
  }
}

const GUPPY_SHORT = [3, 5, 7, 10, 12, 15]
const GUPPY_LONG = [30, 35, 40, 45, 50, 60]

const SMA = maStudy('sma', 'SMA · Simple Moving Average', 'SMA', ORANGE, (bars, values, length) =>
  safe(() => ta.sma(values, length), bars.length),
)

const EMA = maStudy('ema', 'EMA · Exponential Moving Average', 'EMA', BLUE, (_, values, length) => ema(values, length))

export const MOVING_AVERAGE_STUDIES: readonly StudyDef[] = [
  SMA,
  EMA,
  {
    id: 'ama',
    title: 'Adaptive Moving Average',
    short: 'AMA',
    overlay: true,
    precision: null,
    inputs: [int('length', 'Length', 15), int('fast', 'Fast constant', 3), int('slow', 'Slow constant', 20), src()],
    compute: (bars, inputs) =>
      out([
        line(
          'ama',
          'AMA',
          kaufman(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'fast'), n(inputs, 'slow')),
          ORANGE,
        ),
      ]),
  },
  {
    id: 'adaptive-rsi-ma',
    title: 'Adaptive RSI Moving Average',
    short: 'ARSI MA',
    overlay: true,
    precision: null,
    inputs: [
      int('rsiLength', 'RSI period', 14),
      int('rsiSmooth', 'RSI smoothing (0 = off)', 10, 0),
      int('priceSmooth', 'Price smoothing (0 = off)', 10, 0),
      float('scale', 'Scale', 0.5, 0.01, 2, 0.01),
      src(),
    ],
    compute: (bars, inputs) =>
      out([
        line(
          'arsi',
          'ARSI MA',
          adaptiveRsi(
            source(bars, inputs.source as Source),
            n(inputs, 'rsiLength'),
            n(inputs, 'rsiSmooth'),
            n(inputs, 'priceSmooth'),
            n(inputs, 'scale'),
          ),
          VIOLET,
        ),
      ]),
  },
  simpleMa('bill-williams-ma', 'Bill Williams Moving Average', 'BWMA', BLUE, 10, smma),
  {
    id: 'block-ma',
    title: 'Block Moving Average',
    short: 'BlockMA',
    overlay: true,
    precision: null,
    inputs: [
      int('period', 'ATR period', 10),
      float('multiplier1', 'Multiplier 1', 1, 0.0001, 100, 0.1),
      float('multiplier2', 'Multiplier 2', 2, 0.0001, 100, 0.1),
    ],
    compute: (bars, inputs) => {
      const first = blockBox(bars, n(inputs, 'period'), n(inputs, 'multiplier1'))
      const second = blockBox(bars, n(inputs, 'period'), n(inputs, 'multiplier2'))
      const edge = (key: string, values: Series): Plot => line(key, key, values, AMBER)
      return out(
        [
          line('mid1', 'First line', first.mid, AMBER, { kind: 'step' }),
          line('mid2', 'Second line', second.mid, VIOLET, { kind: 'step' }),
        ],
        {
          anchors: [
            edge('top1', first.top),
            edge('bottom1', first.bottom),
            edge('top2', second.top),
            edge('bottom2', second.bottom),
          ],
          bands: [
            { upper: 'top1', lower: 'bottom1', color: 'rgba(181,132,26,0.10)' },
            { upper: 'top2', lower: 'bottom2', color: 'rgba(154,111,224,0.08)' },
          ],
        },
      )
    },
  },
  {
    id: 'gmma',
    title: 'Guppy Multiple Moving Average',
    short: 'GMMA',
    overlay: true,
    precision: null,
    inputs: [
      ...GUPPY_SHORT.map((value, k) => int(`short${k + 1}`, `Short ${k + 1}`, value)),
      ...GUPPY_LONG.map((value, k) => int(`long${k + 1}`, `Long ${k + 1}`, value)),
      src(),
    ],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const group = (prefix: string, title: string, count: number, color: string) =>
        Array.from({ length: count }, (_, k) =>
          line(
            `${prefix}${k + 1}`,
            `${title} ${n(inputs, `${prefix}${k + 1}`)}`,
            ema(values, n(inputs, `${prefix}${k + 1}`)),
            color,
            { titleValues: { n: n(inputs, `${prefix}${k + 1}`) } },
          ),
        )
      return out([
        ...group('short', 'Short', GUPPY_SHORT.length, CYAN),
        ...group('long', 'Long', GUPPY_LONG.length, PINK),
      ])
    },
  },
  simpleMa('moving-median', 'Moving Median', 'MMed', CYAN, 10, movingMedian),
  simpleMa('skip-zeros-sma', 'Simple Moving Average - Skip Zeros', 'SZMA', PINK, 10, skipZerosSma),
  {
    id: 'sine-wave-wma',
    title: 'Sine-Wave Weighted Moving Average',
    short: 'SWWMA',
    overlay: true,
    precision: null,
    inputs: [src()],
    compute: (bars, inputs) =>
      out([line('sine-wave-wma', 'SWWMA', sineWeighted(source(bars, inputs.source as Source)), GREEN)]),
  },
  {
    id: 't3',
    title: 'T3',
    short: 'T3',
    overlay: true,
    precision: null,
    inputs: [int('length', 'Length', 10), float('factor', 'Volume factor', 1, 0, 10, 0.05), src()],
    compute: (bars, inputs) =>
      out([
        line('t3', 'T3', t3(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'factor')), ORANGE),
      ]),
  },
  simpleMa('triangular-ma', 'Triangular Moving Average', 'TMA', BLUE, 10, trima),
  simpleMa('zlema', 'Zero Lag Exponential Moving Average', 'ZLEMA', VIOLET, 10, zlema),
  {
    id: 'ma-channel',
    title: 'Moving Average Channel',
    short: 'MA Channel',
    overlay: true,
    precision: null,
    inputs: [int('length', 'Length', 20), maType, src()],
    compute: (bars, inputs) => {
      const length = n(inputs, 'length')
      return out(
        [
          line(
            'upper',
            'Upper (MA of highs)',
            movingAverage(inputs.type, source(bars, 'high'), length, volumes(bars)),
            CYAN,
          ),
          line(
            'basis',
            'Middle',
            movingAverage(inputs.type, source(bars, inputs.source as Source), length, volumes(bars)),
            ORANGE,
          ),
          line(
            'lower',
            'Lower (MA of lows)',
            movingAverage(inputs.type, source(bars, 'low'), length, volumes(bars)),
            CYAN,
          ),
        ],
        { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(31,163,187,0.08)' }] },
      )
    },
  },
  simpleMa('ma-hamming', 'Moving Average Hamming', 'MA Hamming', AMBER, 20, hammingWeighted),
  {
    id: 'ma-multiple',
    title: 'Moving Average Multiple',
    short: 'MA Multiple',
    overlay: true,
    precision: null,
    inputs: [
      int('length1', 'Length 1', 20),
      int('length2', 'Length 2', 50),
      int('length3', 'Length 3', 100),
      maType,
      src(),
    ],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const colors = [VIOLET, PINK, AMBER]
      return out(
        [1, 2, 3].map((k) =>
          line(
            `ma${k}`,
            `MA ${n(inputs, `length${k}`)}`,
            movingAverage(inputs.type, values, n(inputs, `length${k}`), volumes(bars)),
            colors[k - 1],
            { titleValues: { n: n(inputs, `length${k}`) } },
          ),
        ),
      )
    },
  },
]
