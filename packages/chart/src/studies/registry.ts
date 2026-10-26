// SPDX-License-Identifier: AGPL-3.0-only
import { IndicatorsSync } from '@ixjb94/indicators'
import type { Bar } from '../model/types'
import { CLUSTER_STATISTICS } from './cluster-statistics'
import { CLUSTER_STUDIES } from './clusters'
import { DELTA_STUDIES } from './delta'
import { DELTA_TURNAROUND } from './delta-turnaround'
import { INITIAL_BALANCE } from './initial-balance'
import {
  adaptiveRsi,
  blockBox,
  ema,
  hammingWeighted,
  kaufman,
  movingAverage,
  movingMedian,
  rma,
  sineWeighted,
  skipZerosSma,
  smma,
  source,
  stdev,
  t3,
  trima,
  zlema,
  type MaType,
} from './moving-averages'
import { PINE_STUDIES } from './pine'
import { SPEED_OF_TAPE } from './speed-of-tape'
import {
  doubleStochastic,
  doubleStochasticBressert,
  kdFast,
  kdj,
  kdSlow,
  stochasticDiNapoli,
  stochasticMomentum,
  stochasticPercentile,
} from './stochastics'
import { VOLUME_PROFILE_STUDIES } from './volume-profile'
import {
  emptyOutput,
  type Band,
  type Plot,
  type Series,
  type Source,
  type StudyDef,
  type StudyEnv,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 内置指标。常用技术指标的计算交给开源的 @ixjb94/indicators（MIT，Tulip Indicators 的 TS 移植）；
// 它没有或算法跟 TradingView 不一致的（MACD、DMI/ADX、日内 VWAP、一目均衡表、Delta / CVD）自己写。
// 配色用 KATANA 的系列色板。

const ta = new IndicatorsSync()

export const STUDY_COLORS = ['#e85a12', '#3c86d8', '#3fa652', '#9a6fe0', '#b5841a', '#1fa3bb', '#d9527c'] as const
const [ORANGE, BLUE, GREEN, VIOLET, AMBER, CYAN, PINK] = STUDY_COLORS
const UP = '#5bd36b'
const DOWN = '#ff5a5a'
const MUTED = 'rgba(237,230,214,0.35)'

/** 库的输出比输入短（前面不足一个周期的点不输出），左边补 null 对齐到 K 线。 */
function align(values: readonly number[], length: number): Series {
  const out: Series = new Array(length).fill(null)
  const shift = length - values.length
  for (let index = Math.max(0, -shift); index < values.length; index++) {
    const value = values[index]
    out[index + shift] = Number.isFinite(value) ? value : null
  }
  return out
}

function safe(run: () => number[], length: number): Series {
  try {
    return align(run(), length)
  } catch {
    return new Array(length).fill(null)
  }
}

const cols = (bars: readonly Bar[]) => ({
  high: bars.map((bar) => bar.high),
  low: bars.map((bar) => bar.low),
  close: bars.map((bar) => bar.close),
  volume: bars.map((bar) => bar.volume),
})

const int = (key: string, label: string, value: number, min = 1, max = 500): StudyInput => ({
  key,
  label,
  type: 'int',
  default: value,
  min,
  max,
})
const float = (key: string, label: string, value: number, min: number, max: number, step: number): StudyInput => ({
  key,
  label,
  type: 'float',
  default: value,
  min,
  max,
  step,
})
/** 水平线的位置（超买超卖、零轴）：改线不改指标值，所以图例上不写。 */
const level = (key: string, label: string, value: number, min: number, max: number): StudyInput => ({
  ...float(key, label, value, min, max, 1),
  legend: false,
})
const src = (value: Source = 'close'): StudyInput => ({ key: 'source', label: '来源', type: 'source', default: value })

const line = (key: string, title: string, values: Series, color: string, extra: Partial<Plot> = {}): Plot => ({
  key,
  title,
  kind: 'line',
  values,
  color,
  ...extra,
})
const out = (plots: Plot[], extra: Partial<StudyOutput> = {}): StudyOutput => ({ ...emptyOutput(), plots, ...extra })
const n = (inputs: StudyInputs, key: string) => Number(inputs[key])
const signColors = (values: Series) => values.map((value) => (value === null ? null : value >= 0 ? UP : DOWN))
const dayOf = (time: number) => Math.floor(time / 86_400_000)

function highest(values: readonly number[], index: number, length: number) {
  let value = -Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.max(value, values[k])
  return value
}
function lowest(values: readonly number[], index: number, length: number) {
  let value = Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) value = Math.min(value, values[k])
  return value
}
const donchianMid = (high: number[], low: number[], length: number): Series =>
  high.map((_, index) => (index < length - 1 ? null : (highest(high, index, length) + lowest(low, index, length)) / 2))

// 均线类型（#674）：一份下拉选项，各指标按 TradingView 出处页取它的子集。算法都走 moving-averages.ts 的 movingAverage。
// 名字照 TradingView（2026-10-26 读自各指标出处页与搬来的 pine/vendor/standard/*.ts 的 inputConfig）：
// 布林带 Basis MA Type、各指标的 Smoothing 是 SMA / EMA / SMMA (RMA) / WMA / VWMA；MACD 的两个均线类型只有 EMA、SMA。
const MA_LABELS: Record<MaType, string> = {
  sma: 'SMA',
  ema: 'EMA',
  rma: 'SMMA (RMA)',
  wma: 'WMA',
  vwma: 'VWMA',
  hma: 'HMA',
  dema: 'DEMA',
  tema: 'TEMA',
  lsma: 'LSMA',
}
const maOptions = (...types: MaType[]) => types.map((type) => [type, MA_LABELS[type]] as const)
const TV_MA_TYPES = maOptions('sma', 'ema', 'rma', 'wma', 'vwma')
const ALL_MA_TYPES = maOptions('sma', 'ema', 'rma', 'wma', 'vwma', 'hma', 'dema', 'tema', 'lsma')

/** 均线类型下拉：key 是参数名，options 是这个指标可选的类型。 */
const maTypeInput = (
  key: string,
  label: string,
  options: readonly (readonly [string, string])[],
  value: MaType,
  legend = true,
): StudyInput => ({ key, label, type: 'enum', default: value, options, legend })
const maType = maTypeInput('type', '均线类型', ALL_MA_TYPES, 'sma')
const volumes = (bars: readonly Bar[]) => bars.map((bar) => bar.volume)

/** 往左右平移几根（TradingView 的 Offset，不进图例）。 */
const offsetInput: StudyInput = { ...int('offset', '位移', 0, -500, 500), legend: false }

/**
 * 指标线的平滑（TradingView 的 Smoothing 组：Type、Length、BB StdDev，不进图例）：另画一条「X 均线」，
 * 选「SMA + 布林带」时再画上下轨与带填充。默认「无」，加到图上的样子跟以前一样。
 */
const SMOOTHING_TYPES = [['none', '无'], ['sma', 'SMA'], ['sma-bb', 'SMA + 布林带'], ...TV_MA_TYPES.slice(1)] as const
const smoothingInputs: StudyInput[] = [
  { key: 'smoothing', label: '平滑均线类型', type: 'enum', default: 'none', options: SMOOTHING_TYPES, legend: false },
  { ...int('smoothingLength', '平滑长度', 14), legend: false },
  { ...float('smoothingMult', '平滑布林带标准差倍数', 2, 0.001, 50, 0.5), legend: false },
]

function smoothing(values: Series, bars: readonly Bar[], inputs: StudyInputs, title: string, offset = 0) {
  const type = String(inputs.smoothing)
  if (type === 'none') return { plots: [] as Plot[], bands: [] as Band[] }
  const length = n(inputs, 'smoothingLength')
  const ma = movingAverage(type === 'sma-bb' ? 'sma' : type, values, length, volumes(bars))
  const plots = [line('smoothing', title, ma, '#e2cc00', { offset })]
  if (type !== 'sma-bb') return { plots, bands: [] as Band[] }
  const dev = stdev(values, length)
  const mult = n(inputs, 'smoothingMult')
  const edge = (sign: number) =>
    ma.map((value, index) => (value === null || dev[index] === null ? null : value + sign * mult * dev[index]!))
  plots.push(
    line('smoothingUpper', '布林上轨', edge(1), GREEN, { offset }),
    line('smoothingLower', '布林下轨', edge(-1), GREEN, { offset }),
  )
  return { plots, bands: [{ upper: 'smoothingUpper', lower: 'smoothingLower', color: 'rgba(63,166,82,0.10)' }] }
}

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
    inputs: [int('length', '长度', 20), src(), offsetInput, ...smoothingInputs],
    compute: (bars, inputs) => {
      const offset = n(inputs, 'offset')
      const values = compute(bars, source(bars, inputs.source as Source), n(inputs, 'length'))
      const smooth = smoothing(values, bars, inputs, `${short} 均线`, offset)
      return out([line(id, short, values, color, { offset }), ...smooth.plots], { bands: smooth.bands })
    },
  }
}

/** CCI（TradingView 的写法）：(src − sma(src)) / (0.015 · 平均绝对偏差)；偏差为 0 时为 0。 */
function cci(values: readonly number[], length: number): Series {
  const mean = movingAverage('sma', values, length, [])
  return values.map((value, index) => {
    const average = mean[index]
    if (average === null) return null
    let deviation = 0
    for (let k = index - length + 1; k <= index; k++) deviation += Math.abs(values[k] - average)
    deviation /= length
    return deviation === 0 ? 0 : (value - average) / (0.015 * deviation)
  })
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
    inputs: [int('length', '长度', length), src()],
    compute: (bars, inputs) =>
      out([line(id, short, compute(source(bars, inputs.source as Source), n(inputs, 'length')), color)]),
  }
}

const GUPPY_SHORT = [3, 5, 7, 10, 12, 15]
const GUPPY_LONG = [30, 35, 40, 45, 50, 60]

const MOVING_AVERAGE_STUDIES: readonly StudyDef[] = [
  {
    id: 'ama',
    title: '自适应均线 AMA（Kaufman）',
    short: 'AMA',
    overlay: true,
    precision: null,
    inputs: [int('length', '周期', 15), int('fast', '快常数', 3), int('slow', '慢常数', 20), src()],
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
    title: '自适应 RSI 均线',
    short: 'ARSI MA',
    overlay: true,
    precision: null,
    inputs: [
      int('rsiLength', 'RSI 周期', 14),
      int('rsiSmooth', 'RSI 平滑（0 不平滑）', 10, 0),
      int('priceSmooth', '价格平滑（0 不平滑）', 10, 0),
      float('scale', '缩放', 0.5, 0.01, 2, 0.01),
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
  simpleMa('bill-williams-ma', '比尔威廉斯均线 BWMA', 'BWMA', BLUE, 10, smma),
  {
    id: 'block-ma',
    title: '分块均线',
    short: 'BlockMA',
    overlay: true,
    precision: null,
    inputs: [
      int('period', 'ATR 周期', 10),
      float('multiplier1', '倍数 1', 1, 0.0001, 100, 0.1),
      float('multiplier2', '倍数 2', 2, 0.0001, 100, 0.1),
    ],
    compute: (bars, inputs) => {
      const first = blockBox(bars, n(inputs, 'period'), n(inputs, 'multiplier1'))
      const second = blockBox(bars, n(inputs, 'period'), n(inputs, 'multiplier2'))
      const edge = (key: string, values: Series): Plot => line(key, key, values, AMBER)
      return out(
        [
          line('mid1', '第一条线', first.mid, AMBER, { kind: 'step' }),
          line('mid2', '第二条线', second.mid, VIOLET, { kind: 'step' }),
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
    title: '顾比均线组 GMMA',
    short: 'GMMA',
    overlay: true,
    precision: null,
    inputs: [
      ...GUPPY_SHORT.map((value, k) => int(`short${k + 1}`, `短期 ${k + 1}`, value)),
      ...GUPPY_LONG.map((value, k) => int(`long${k + 1}`, `长期 ${k + 1}`, value)),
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
          ),
        )
      return out([
        ...group('short', '短期', GUPPY_SHORT.length, CYAN),
        ...group('long', '长期', GUPPY_LONG.length, PINK),
      ])
    },
  },
  simpleMa('moving-median', '移动中位数', 'MMed', CYAN, 10, movingMedian),
  simpleMa('skip-zeros-sma', '跳零简单均线', 'SZMA', PINK, 10, skipZerosSma),
  {
    id: 'sine-wave-wma',
    title: '正弦加权均线',
    short: 'SWWMA',
    overlay: true,
    precision: null,
    inputs: [src()],
    compute: (bars, inputs) =>
      out([line('sine-wave-wma', 'SWWMA', sineWeighted(source(bars, inputs.source as Source)), GREEN)]),
  },
  {
    id: 't3',
    title: 'T3 均线',
    short: 'T3',
    overlay: true,
    precision: null,
    inputs: [int('length', '周期', 10), float('factor', '体积因子', 1, 0, 10, 0.05), src()],
    compute: (bars, inputs) =>
      out([
        line('t3', 'T3', t3(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'factor')), ORANGE),
      ]),
  },
  simpleMa('triangular-ma', '三角均线 TMA', 'TMA', BLUE, 10, trima),
  simpleMa('zlema', '零滞后 EMA', 'ZLEMA', VIOLET, 10, zlema),
  {
    id: 'ma-channel',
    title: '均线通道',
    short: 'MA Channel',
    overlay: true,
    precision: null,
    inputs: [int('length', '长度', 20), maType, src()],
    compute: (bars, inputs) => {
      const length = n(inputs, 'length')
      return out(
        [
          line(
            'upper',
            '上轨（最高价均线）',
            movingAverage(inputs.type, source(bars, 'high'), length, volumes(bars)),
            CYAN,
          ),
          line(
            'basis',
            '中线',
            movingAverage(inputs.type, source(bars, inputs.source as Source), length, volumes(bars)),
            ORANGE,
          ),
          line(
            'lower',
            '下轨（最低价均线）',
            movingAverage(inputs.type, source(bars, 'low'), length, volumes(bars)),
            CYAN,
          ),
        ],
        { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(31,163,187,0.08)' }] },
      )
    },
  },
  simpleMa('ma-hamming', '汉明窗均线', 'MA Hamming', AMBER, 20, hammingWeighted),
  {
    id: 'ma-multiple',
    title: '多重均线',
    short: 'MA Multiple',
    overlay: true,
    precision: null,
    inputs: [int('length1', '长度 1', 20), int('length2', '长度 2', 50), int('length3', '长度 3', 100), maType, src()],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const colors = [VIOLET, PINK, AMBER]
      return out(
        [1, 2, 3].map((k) =>
          line(
            `ma${k}`,
            `均线 ${n(inputs, `length${k}`)}`,
            movingAverage(inputs.type, values, n(inputs, `length${k}`), volumes(bars)),
            colors[k - 1],
          ),
        ),
      )
    },
  },
]

// 随机类（#847）。算法在 stochastics.ts；取法与默认参数照 ATAS Technical/*.cs（2026-10-24 读）。
// ATAS 的 KD 用红绿两色，跟 K 线涨跌色撞，这里换成系列色板里的蓝、琥珀、紫。80 / 20 参考线 ATAS 没有，照我们已有的 Stochastic 加上、可改。
const stochLevels = [level('upper', '超买线', 80, 0, 100), level('lower', '超卖线', 20, 0, 100)]

function bounded(plots: Plot[], inputs: StudyInputs, color: string): StudyOutput {
  return out(plots, {
    levels: [
      { value: n(inputs, 'upper'), color: MUTED, dashed: true },
      { value: n(inputs, 'lower'), color: MUTED, dashed: true },
    ],
    levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color }],
  })
}

const kdInputs = (slow: boolean) => [
  int('k', '%K 周期', 10),
  int('d', '%D 周期', 10),
  ...(slow ? [int('slow', '慢 %D 周期', 10)] : []),
  ...stochLevels,
]

const STOCHASTIC_STUDIES: readonly StudyDef[] = [
  {
    id: 'kd-fast',
    title: '快速 KD',
    short: 'KD Fast',
    overlay: false,
    precision: 2,
    inputs: kdInputs(false),
    compute: (bars, inputs) => {
      const { k, d } = kdFast(bars, n(inputs, 'k'), n(inputs, 'd'))
      return bounded([line('k', '%K', k, BLUE), line('d', '%D', d, AMBER)], inputs, 'rgba(60,134,216,0.06)')
    },
  },
  {
    id: 'kd-slow',
    title: '慢速 KD',
    short: 'KD Slow',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { k, d } = kdSlow(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded([line('k', '%K', k, BLUE), line('d', '%D', d, AMBER)], inputs, 'rgba(60,134,216,0.06)')
    },
  },
  {
    id: 'kdj',
    title: 'KDJ',
    short: 'KDJ',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { k, d, j } = kdj(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded(
        [line('k', 'K', k, BLUE), line('d', 'D', d, AMBER), line('j', 'J', j, VIOLET)],
        inputs,
        'rgba(60,134,216,0.06)',
      )
    },
  },
  {
    id: 'double-stochastic',
    title: '双随机',
    short: 'DS',
    overlay: false,
    precision: 2,
    inputs: [int('length', '周期', 10), int('smoothing', 'EMA 平滑', 10), ...stochLevels],
    compute: (bars, inputs) =>
      bounded(
        [line('ds', 'DS', doubleStochastic(bars, n(inputs, 'length'), n(inputs, 'smoothing')), CYAN)],
        inputs,
        'rgba(31,163,187,0.06)',
      ),
  },
  {
    id: 'double-stochastic-bressert',
    title: '布氏双随机',
    short: 'DSS Bressert',
    overlay: false,
    precision: 2,
    inputs: [int('length', '周期', 10), int('smoothing', 'EMA 平滑', 10), int('smooth', '再平滑', 10), ...stochLevels],
    compute: (bars, inputs) =>
      bounded(
        [
          line(
            'dss',
            'DSS',
            doubleStochasticBressert(bars, n(inputs, 'length'), n(inputs, 'smoothing'), n(inputs, 'smooth')),
            VIOLET,
          ),
        ],
        inputs,
        'rgba(154,111,224,0.06)',
      ),
  },
  {
    id: 'stochastic-dinapoli',
    title: '迪纳波利优选随机',
    short: 'Stoch DiNapoli',
    overlay: false,
    precision: 2,
    inputs: kdInputs(true),
    compute: (bars, inputs) => {
      const { fast, slow } = stochasticDiNapoli(bars, n(inputs, 'k'), n(inputs, 'd'), n(inputs, 'slow'))
      return bounded(
        [line('fast', '快线', fast, BLUE), line('slow', '慢线', slow, PINK)],
        inputs,
        'rgba(60,134,216,0.06)',
      )
    },
  },
  {
    id: 'stochastic-percentile',
    title: '百分位随机',
    short: 'Stoch %ile',
    overlay: false,
    precision: 2,
    inputs: [int('length', '周期', 10, 2), int('smoothing', 'SMA 平滑', 10), src(), ...stochLevels],
    compute: (bars, inputs) =>
      bounded(
        [
          line(
            'percentile',
            '百分位',
            stochasticPercentile(source(bars, inputs.source as Source), n(inputs, 'length'), n(inputs, 'smoothing')),
            CYAN,
          ),
        ],
        inputs,
        'rgba(31,163,187,0.06)',
      ),
  },
  {
    id: 'stochastic-momentum',
    title: '随机动量指数 SMI',
    short: 'SMI',
    overlay: false,
    precision: 2,
    inputs: [int('k', '%K 周期', 10), int('d', '%D 周期', 10), int('ema', 'EMA 平滑', 15)],
    compute: (bars, inputs) =>
      out([line('smi', 'SMI', ema(stochasticMomentum(bars, n(inputs, 'k'), n(inputs, 'd')), n(inputs, 'ema')), BLUE)], {
        levels: [{ value: 0, color: MUTED }],
      }),
  },
]

export const STUDIES: readonly StudyDef[] = [
  maStudy('sma', 'SMA 均线', 'SMA', ORANGE, (bars, values, length) => safe(() => ta.sma(values, length), bars.length)),
  maStudy('ema', 'EMA 指数均线', 'EMA', BLUE, (_, values, length) => ema(values, length)),
  {
    id: 'bollinger',
    title: '布林带',
    short: 'BB',
    overlay: true,
    precision: null,
    // TradingView 的 Length、Basis MA Type、Source、StdDev、Offset；前三个沿用原来的先后，均线类型与位移排在后面。
    inputs: [
      int('length', '长度', 20),
      float('mult', '标准差倍数', 2, 0.1, 10, 0.1),
      src(),
      maTypeInput('type', '均线类型', TV_MA_TYPES, 'sma'),
      offsetInput,
    ],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const length = n(inputs, 'length')
      const offset = n(inputs, 'offset')
      const basis = movingAverage(inputs.type, values, length, volumes(bars))
      const dev = stdev(values, length)
      const edge = (sign: number) =>
        basis.map((value, index) =>
          value === null || dev[index] === null ? null : value + sign * n(inputs, 'mult') * dev[index]!,
        )
      return out(
        [
          line('upper', '上轨', edge(1), BLUE, { offset }),
          line('basis', '中轨', basis, ORANGE, { offset }),
          line('lower', '下轨', edge(-1), BLUE, { offset }),
        ],
        { bands: [{ upper: 'upper', lower: 'lower', color: 'rgba(60,134,216,0.08)' }] },
      )
    },
  },
  {
    id: 'vwap-twap',
    title: 'VWAP（按日重置）',
    short: 'VWAP',
    overlay: true,
    precision: null,
    inputs: [src('hlc3')],
    compute: (bars, inputs) => {
      const price = source(bars, inputs.source as Source)
      let day = -1
      let pv = 0
      let volume = 0
      const values: Series = bars.map((bar, index) => {
        if (dayOf(bar.time) !== day) {
          day = dayOf(bar.time)
          pv = 0
          volume = 0
        }
        pv += price[index] * bar.volume
        volume += bar.volume
        return volume > 0 ? pv / volume : null
      })
      return out([line('vwap', 'VWAP', values, VIOLET, { width: 2 })])
    },
  },
  {
    id: 'ichimoku',
    title: '一目均衡表',
    short: 'Ichimoku',
    overlay: true,
    precision: null,
    inputs: [
      int('conversion', '转换线', 9),
      int('base', '基准线', 26),
      int('spanB', '先行带 B', 52),
      int('displacement', '位移', 26),
    ],
    compute: (bars, inputs) => {
      const { high, low, close } = cols(bars)
      const conversion = donchianMid(high, low, n(inputs, 'conversion'))
      const base = donchianMid(high, low, n(inputs, 'base'))
      const spanA = conversion.map((value, index) =>
        value === null || base[index] === null ? null : (value + base[index]!) / 2,
      )
      const spanB = donchianMid(high, low, n(inputs, 'spanB'))
      const shift = n(inputs, 'displacement') - 1
      return out(
        [
          line('conversion', '转换线', conversion, BLUE),
          line('base', '基准线', base, PINK),
          line('lagging', '迟行线', close, GREEN, { offset: -shift }),
          line('spanA', '先行带 A', spanA, 'rgba(91,211,107,0.7)', { offset: shift }),
          line('spanB', '先行带 B', spanB, 'rgba(255,90,90,0.7)', { offset: shift }),
        ],
        { bands: [{ upper: 'spanA', lower: 'spanB', color: 'rgba(181,132,26,0.10)' }] },
      )
    },
  },
  {
    id: 'psar',
    title: '抛物线 SAR',
    short: 'SAR',
    overlay: true,
    precision: null,
    inputs: [float('step', '加速因子', 0.02, 0.001, 1, 0.001), float('max', '最大值', 0.2, 0.01, 1, 0.01)],
    compute: (bars, inputs) => {
      const { high, low } = cols(bars)
      return out([
        {
          key: 'sar',
          title: 'SAR',
          kind: 'circles',
          values: safe(() => ta.psar(high, low, n(inputs, 'step'), n(inputs, 'max')), bars.length),
          color: AMBER,
        },
      ])
    },
  },
  {
    id: 'rsi',
    title: 'RSI 相对强弱',
    short: 'RSI',
    overlay: false,
    precision: 2,
    inputs: [
      int('length', '长度', 14),
      src(),
      level('upper', '超买线', 70, 0, 100),
      level('middle', '中线', 50, 0, 100),
      level('lower', '超卖线', 30, 0, 100),
      ...smoothingInputs,
    ],
    compute: (bars, inputs) => {
      const rsi = safe(() => ta.rsi(source(bars, inputs.source as Source), n(inputs, 'length')), bars.length)
      const smooth = smoothing(rsi, bars, inputs, 'RSI 均线')
      return out([line('rsi', 'RSI', rsi, VIOLET), ...smooth.plots], {
        bands: smooth.bands,
        levels: [
          { value: n(inputs, 'upper'), color: MUTED, dashed: true },
          { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
          { value: n(inputs, 'lower'), color: MUTED, dashed: true },
        ],
        levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(154,111,224,0.07)' }],
      })
    },
  },
  {
    id: 'macd',
    title: 'MACD',
    short: 'MACD',
    overlay: false,
    precision: null,
    // TradingView 的 Oscillator MA type、Signal MA type：只有 EMA、SMA，不进图例。
    inputs: [
      int('fast', '快线', 12),
      int('slow', '慢线', 26),
      int('signal', '信号线', 9),
      src(),
      maTypeInput('oscillatorType', '振荡线均线类型', maOptions('ema', 'sma'), 'ema', false),
      maTypeInput('signalType', '信号线均线类型', maOptions('ema', 'sma'), 'ema', false),
    ],
    compute: (bars, inputs) => {
      const values = source(bars, inputs.source as Source)
      const fast = movingAverage(inputs.oscillatorType, values, n(inputs, 'fast'), [])
      const slow = movingAverage(inputs.oscillatorType, values, n(inputs, 'slow'), [])
      const macd = fast.map((value, index) => (value === null || slow[index] === null ? null : value - slow[index]!))
      const signal = movingAverage(inputs.signalType, macd, n(inputs, 'signal'), [])
      const hist = macd.map((value, index) =>
        value === null || signal[index] === null ? null : value - signal[index]!,
      )
      const colors = hist.map((value, index) => {
        if (value === null) return null
        const previous = hist[index - 1] ?? value
        return value >= 0 ? (value >= previous ? '#26a69a' : '#b2dfdb') : value <= previous ? '#ff5252' : '#ffcdd2'
      })
      return out(
        [
          { key: 'hist', title: '柱', kind: 'histogram', values: hist, color: '#26a69a', colors },
          line('macd', 'MACD', macd, BLUE),
          line('signal', '信号', signal, ORANGE),
        ],
        { levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }] },
      )
    },
  },
  {
    id: 'stochastic',
    title: '随机指标 KD',
    short: 'Stoch',
    overlay: false,
    precision: 2,
    inputs: [
      int('k', '%K 长度', 14),
      int('smooth', '%K 平滑', 1),
      int('d', '%D 平滑', 3),
      level('upper', '超买线', 80, 0, 100),
      level('lower', '超卖线', 20, 0, 100),
    ],
    compute: (bars, inputs) => {
      const { high, low, close } = cols(bars)
      let k: Series = new Array(bars.length).fill(null)
      let d = k
      try {
        const [kv, dv] = ta.stoch(high, low, close, n(inputs, 'k'), n(inputs, 'smooth'), n(inputs, 'd'))
        k = align(kv, bars.length)
        d = align(dv, bars.length)
      } catch {
        /* 数据不够 */
      }
      return out([line('k', '%K', k, BLUE), line('d', '%D', d, ORANGE)], {
        levels: [
          { value: n(inputs, 'upper'), color: MUTED, dashed: true },
          { value: n(inputs, 'lower'), color: MUTED, dashed: true },
        ],
        levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(60,134,216,0.06)' }],
      })
    },
  },
  {
    id: 'cci',
    title: 'CCI 顺势指标',
    short: 'CCI',
    overlay: false,
    precision: 2,
    inputs: [
      int('length', '长度', 20),
      src('hlc3'),
      level('upper', '超买线', 100, -1000, 1000),
      level('middle', '零轴', 0, -1000, 1000),
      level('lower', '超卖线', -100, -1000, 1000),
      ...smoothingInputs,
    ],
    compute: (bars, inputs) => {
      const values = cci(source(bars, inputs.source as Source), n(inputs, 'length'))
      const smooth = smoothing(values, bars, inputs, 'CCI 均线')
      return out([line('cci', 'CCI', values, CYAN), ...smooth.plots], {
        bands: smooth.bands,
        levels: [
          { value: n(inputs, 'upper'), color: MUTED, dashed: true },
          { value: n(inputs, 'middle'), color: 'rgba(237,230,214,0.18)', dashed: true },
          { value: n(inputs, 'lower'), color: MUTED, dashed: true },
        ],
        levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(31,163,187,0.06)' }],
      })
    },
  },
  {
    id: 'mfi',
    title: 'MFI 资金流量',
    short: 'MFI',
    overlay: false,
    precision: 2,
    inputs: [int('length', '长度', 14), level('upper', '超买线', 80, 0, 100), level('lower', '超卖线', 20, 0, 100)],
    compute: (bars, inputs) => {
      const { high, low, close, volume } = cols(bars)
      return out(
        [
          line(
            'mfi',
            'MFI',
            safe(() => ta.mfi(high, low, close, volume, n(inputs, 'length')), bars.length),
            PINK,
          ),
        ],
        {
          levels: [
            { value: n(inputs, 'upper'), color: MUTED, dashed: true },
            { value: n(inputs, 'lower'), color: MUTED, dashed: true },
          ],
          levelBands: [{ from: n(inputs, 'lower'), to: n(inputs, 'upper'), color: 'rgba(217,82,124,0.06)' }],
        },
      )
    },
  },
  {
    id: 'obv',
    title: 'OBV 能量潮',
    short: 'OBV',
    overlay: false,
    precision: 0,
    inputs: [],
    compute: (bars) => {
      const { close, volume } = cols(bars)
      return out([
        line(
          'obv',
          'OBV',
          safe(() => ta.obv(close, volume), bars.length),
          BLUE,
        ),
      ])
    },
  },
  {
    id: 'adl',
    title: 'ADL 累积派发线',
    short: 'ADL',
    overlay: false,
    precision: 0,
    inputs: [],
    compute: (bars) => {
      const { high, low, close, volume } = cols(bars)
      return out([
        line(
          'adl',
          'ADL',
          safe(() => ta.ad(high, low, close, volume), bars.length),
          CYAN,
        ),
      ])
    },
  },
  {
    id: 'adx',
    title: 'ADX 趋向指标',
    short: 'ADX',
    overlay: false,
    precision: 2,
    inputs: [int('length', 'DI 长度', 14), int('smoothing', 'ADX 平滑', 14)],
    compute: (bars, inputs) => {
      const length = n(inputs, 'length')
      const plusDm: number[] = []
      const minusDm: number[] = []
      const tr: number[] = []
      bars.forEach((bar, index) => {
        const previous = bars[index - 1]
        const up = previous ? bar.high - previous.high : 0
        const down = previous ? previous.low - bar.low : 0
        plusDm.push(up > down && up > 0 ? up : 0)
        minusDm.push(down > up && down > 0 ? down : 0)
        tr.push(
          previous
            ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
            : bar.high - bar.low,
        )
      })
      const atr = rma(tr, length)
      const plus = rma(plusDm, length).map((value, index) =>
        value === null || !atr[index] ? null : (100 * value) / atr[index]!,
      )
      const minus = rma(minusDm, length).map((value, index) =>
        value === null || !atr[index] ? null : (100 * value) / atr[index]!,
      )
      const dx = plus.map((value, index) =>
        value === null || minus[index] === null
          ? null
          : (100 * Math.abs(value - minus[index]!)) / Math.max(value + minus[index]!, 1e-12),
      )
      const firstDx = dx.findIndex((value) => value !== null)
      const adx: Series = new Array(bars.length).fill(null)
      if (firstDx >= 0)
        rma(
          dx.slice(firstDx).map((value) => value ?? 0),
          n(inputs, 'smoothing'),
        ).forEach((value, index) => {
          adx[firstDx + index] = value
        })
      return out([
        line('adx', 'ADX', adx, PINK, { width: 2 }),
        line('plus', '+DI', plus, GREEN),
        line('minus', '−DI', minus, DOWN),
      ])
    },
  },
  {
    id: 'volume',
    title: '成交量',
    short: 'Vol',
    overlay: false,
    precision: null,
    inputs: [int('ma', '均线长度（0 = 不画）', 20, 0, 500)],
    compute: (bars, inputs) => {
      const volume: Series = bars.map((bar) => bar.volume)
      const plots: Plot[] = [
        {
          key: 'volume',
          title: '量',
          kind: 'histogram',
          values: volume,
          color: UP,
          colors: bars.map((bar) => (bar.close >= bar.open ? 'rgba(91,211,107,0.55)' : 'rgba(255,90,90,0.55)')),
        },
      ]
      if (n(inputs, 'ma') > 0)
        plots.push(
          line(
            'ma',
            '均量',
            safe(
              () =>
                ta.sma(
                  bars.map((bar) => bar.volume),
                  n(inputs, 'ma'),
                ),
              bars.length,
            ),
            AMBER,
          ),
        )
      return out(plots)
    },
  },
  {
    id: 'balance-of-power',
    title: '多空力量平衡',
    short: 'BOP',
    overlay: false,
    precision: 3,
    inputs: [],
    compute: (bars) => {
      const values: Series = bars.map((bar) =>
        bar.high === bar.low ? 0 : (bar.close - bar.open) / (bar.high - bar.low),
      )
      return out([{ key: 'bop', title: 'BOP', kind: 'histogram', values, color: UP, colors: signColors(values) }], {
        levels: [{ value: 0, color: 'rgba(237,230,214,0.2)' }],
      })
    },
  },
  ...DELTA_STUDIES,
  DELTA_TURNAROUND,
  ...CLUSTER_STUDIES,
  CLUSTER_STATISTICS,
  SPEED_OF_TAPE,
  INITIAL_BALANCE,
  ...MOVING_AVERAGE_STUDIES,
  ...STOCHASTIC_STUDIES,
  ...VOLUME_PROFILE_STUDIES,
  ...PINE_STUDIES,
]

const INDEX = new Map(STUDIES.map((study) => [study.id, study]))
export const studyDef = (id: string): StudyDef | undefined => INDEX.get(id)

/** 用默认值补齐、夹到范围内。 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export function resolveInputs(def: StudyDef, given: StudyInputs = {}): StudyInputs {
  const result: StudyInputs = {}
  for (const input of def.inputs) {
    const value = given[input.key]
    if (input.type === 'int' || input.type === 'float') {
      const number = typeof value === 'number' && Number.isFinite(value) ? value : input.default
      const clamped = Math.min(input.max, Math.max(input.min, number))
      result[input.key] = input.type === 'int' ? Math.round(clamped) : clamped
    } else if (input.type === 'source')
      result[input.key] =
        typeof value === 'string' && ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'].includes(value)
          ? value
          : input.default
    else if (input.type === 'enum')
      result[input.key] = input.options.some(([id]) => id === value) ? (value as string) : input.default
    else if (input.type === 'order') result[input.key] = typeof value === 'string' ? value : input.default
    else if (input.type === 'color')
      result[input.key] = typeof value === 'string' && HEX.test(value) ? value : input.default
    else result[input.key] = typeof value === 'boolean' ? value : input.default
  }
  return result
}

/** 柱上有没有主动买卖（价位明细或主动买入量）。 */
export const hasSides = (bars: readonly Bar[]) =>
  bars.some((bar) => bar.priceVolumes !== undefined || bar.buyVolume !== undefined)

export function computeStudy(
  def: StudyDef,
  bars: readonly Bar[],
  given?: StudyInputs,
  env: StudyEnv = { tick: 0, visible: null },
): StudyOutput {
  // 要主动买卖的画线指标，柱上一点都没有时不出图（表格照画：成交量、时间那几行还有）。
  if (def.needs === 'trades' && !def.table && !hasSides(bars)) return emptyOutput()
  return def.compute(bars, resolveInputs(def, given), env)
}
