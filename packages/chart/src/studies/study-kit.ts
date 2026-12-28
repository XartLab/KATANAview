// SPDX-License-Identifier: AGPL-3.0-only
// 内置指标共用的小工具与配色。常用技术指标的计算交给开源的 @ixjb94/indicators（MIT，Tulip Indicators 的 TS 移植）；
// 它没有或算法跟 TradingView 不一致的（MACD、DMI/ADX、日内 VWAP、一目均衡表、Delta / CVD）自己写。配色用 KATANA 的系列色板。

import { IndicatorsSync } from '@ixjb94/indicators'
import type { Bar } from '../model/types'
import {
  emptyOutput,
  type Plot,
  type Series,
  type Source,
  type StudyEnv,
  type StudyInput,
  type StudyInputs,
  type StudyOutput,
} from './types'

export const ta = new IndicatorsSync()

const STUDY_COLORS = ['#e85a12', '#3c86d8', '#3fa652', '#9a6fe0', '#b5841a', '#1fa3bb', '#d9527c'] as const
export const [ORANGE, BLUE, GREEN, VIOLET, AMBER, CYAN, PINK] = STUDY_COLORS
export const UP = '#5bd36b'
export const DOWN = '#ff5a5a'
export const MUTED = 'rgba(237,230,214,0.35)'

/** 库的输出比输入短（前面不足一个周期的点不输出），左边补 null 对齐到 K 线。 */
export function align(values: readonly number[], length: number): Series {
  const out: Series = new Array(length).fill(null)
  const shift = length - values.length
  for (let index = Math.max(0, -shift); index < values.length; index++) {
    const value = values[index]
    out[index + shift] = Number.isFinite(value) ? value : null
  }
  return out
}

export function safe(run: () => number[], length: number): Series {
  try {
    return align(run(), length)
  } catch {
    return new Array(length).fill(null)
  }
}

export const cols = (bars: readonly Bar[]) => ({
  high: bars.map((bar) => bar.high),
  low: bars.map((bar) => bar.low),
  close: bars.map((bar) => bar.close),
  volume: bars.map((bar) => bar.volume),
})

export const int = (key: string, label: string, value: number, min = 1, max = 500): StudyInput => ({
  key,
  label,
  type: 'int',
  default: value,
  min,
  max,
})
export const float = (
  key: string,
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
): StudyInput => ({
  key,
  label,
  type: 'float',
  default: value,
  min,
  max,
  step,
})
/** 水平线的位置（超买超卖、零轴）：改线不改指标值，所以图例上不写。 */
export const level = (key: string, label: string, value: number, min: number, max: number): StudyInput => ({
  ...float(key, label, value, min, max, 1),
  legend: false,
})
export const src = (value: Source = 'close'): StudyInput => ({
  key: 'source',
  label: 'Source',
  type: 'source',
  default: value,
})

export const line = (key: string, title: string, values: Series, color: string, extra: Partial<Plot> = {}): Plot => ({
  key,
  title,
  kind: 'line',
  values,
  color,
  ...extra,
})
export const out = (plots: Plot[], extra: Partial<StudyOutput> = {}): StudyOutput => ({
  ...emptyOutput(),
  plots,
  ...extra,
})
export const n = (inputs: StudyInputs, key: string) => Number(inputs[key])
export const signColors = (values: Series) => values.map((value) => (value === null ? null : value >= 0 ? UP : DOWN))

/** 图表的涨跌色（StudyEnv.colors，跟着宿主的「红涨绿跌 / 绿涨红跌」走）；单独算、没给时用包里的默认。 */
export const upDown = (env: StudyEnv) => env.colors ?? { up: UP, down: DOWN }

/**
 * 给颜色压透明度：#rgb、#rrggbb、rgb()/rgba() 换成 rgba(…, alpha)（rgba 的原透明度乘上去），认不出的原样返回。
 * 指标层不引 render/（依赖规则），这里自带一份。
 */
export function fade(color: string, alpha: number): string {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1]
    const value = parseInt(full, 16)
    return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${alpha})`
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i)
  if (!rgb) return color
  const [r, g, b, a = '1'] = rgb[1].split(',').map((part) => part.trim())
  return `rgba(${r},${g},${b},${Number(a) * alpha})`
}
