// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { movingAverage, stdev, type MaType } from './moving-averages'
import { float, GREEN, int, line, n } from './study-kit'
import type { Band, Plot, Series, StudyInput, StudyInputs } from './types'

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
export const maOptions = (...types: MaType[]) => types.map((type) => [type, MA_LABELS[type]] as const)
export const TV_MA_TYPES = maOptions('sma', 'ema', 'rma', 'wma', 'vwma')
const ALL_MA_TYPES = maOptions('sma', 'ema', 'rma', 'wma', 'vwma', 'hma', 'dema', 'tema', 'lsma')

/** 均线类型下拉：key 是参数名，options 是这个指标可选的类型。 */
export const maTypeInput = (
  key: string,
  label: string,
  options: readonly (readonly [string, string])[],
  value: MaType,
  legend = true,
): StudyInput => ({ key, label, type: 'enum', default: value, options, legend })
export const maType = maTypeInput('type', 'MA type', ALL_MA_TYPES, 'sma')
export const volumes = (bars: readonly Bar[]) => bars.map((bar) => bar.volume)

/** 往左右平移几根（TradingView 的 Offset，不进图例）。 */
export const offsetInput: StudyInput = { ...int('offset', 'Offset', 0, -500, 500), legend: false }

/**
 * 指标线的平滑（TradingView 的 Smoothing 组：Type、Length、BB StdDev，不进图例）：另画一条「X 均线」，
 * 选「SMA + 布林带」时再画上下轨与带填充。默认「无」，加到图上的样子跟以前一样。
 */
const SMOOTHING_TYPES = [
  ['none', 'None'],
  ['sma', 'SMA'],
  ['sma-bb', 'SMA + Bollinger Bands'],
  ...TV_MA_TYPES.slice(1),
] as const
export const smoothingInputs: StudyInput[] = [
  {
    key: 'smoothing',
    label: 'Smoothing MA type',
    type: 'enum',
    default: 'none',
    options: SMOOTHING_TYPES,
    legend: false,
  },
  { ...int('smoothingLength', 'Smoothing length', 14), legend: false },
  { ...float('smoothingMult', 'Smoothing BB StdDev', 2, 0.001, 50, 0.5), legend: false },
]

export function smoothing(values: Series, bars: readonly Bar[], inputs: StudyInputs, title: string, offset = 0) {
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
    line('smoothingUpper', 'Smoothing upper band', edge(1), GREEN, { offset }),
    line('smoothingLower', 'Smoothing lower band', edge(-1), GREEN, { offset }),
  )
  return { plots, bands: [{ upper: 'smoothingUpper', lower: 'smoothingLower', color: 'rgba(63,166,82,0.10)' }] }
}
