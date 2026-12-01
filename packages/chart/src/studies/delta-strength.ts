// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta } from './order-flow'
import { emptyOutput, type MarkDot, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// Delta 强度（照 ATAS 开源的 Technical/DeltaStrength.cs，2026-10-26 读；只照算法、默认参数与界面选项，没有搬代码）：
// 看这根柱收盘时的 Delta 离柱内 Delta 的极值有多近。Delta 为负且柱内 Delta 最低为负时，Delta 落在 [最低 × 最大值%, 最低 × 最小值%] 里
// 就在 K 线最高价上方两个最小价位（这里再往外 6px，免得盖在影线尖上）画跌色点；Delta 为正且柱内 Delta 最高为正时，落在 [最高 × 最小值%, 最高 × 最大值%] 里
// 就在最低价下方两个最小价位画涨色点。方向过滤按 K 线的涨跌（看涨 收 > 开、看跌 收 < 开、任意）。
// Delta 恰好是 0 且最小值 ≤ 0 时在最低价下方画灰点。默认最大值 98、最小值 90，都开，正负方向过滤都是任意。
// 两个开关对正负两边一样：关掉哪个就不判哪个边界，两个都关整个指标不画。跟 ATAS 不同（#1149）：ATAS 的负 Delta 那一边不看开关
// （只在两个都关时不画），用户关掉一个开关只影响一半的点，界面上的选项跟效果对不上；我们对齐的是功能，不照搬这一处。
// 柱上没有主动买卖或柱内 Delta 的高低（没有逐笔）的柱不画，不拿别的数冒充。

const COLORS = { up: '#5bd36b', down: '#ff5a5a', neutral: 'rgba(128,128,128,0.9)' }
const DOT_SIZE = 5
/** 点离最高 / 最低价（再加两个最小价位）往外的像素距离。 */
const OFFSET = 6

const direction = (bar: Bar, filter: unknown) =>
  filter === 'bull' ? bar.close > bar.open : filter === 'bear' ? bar.close < bar.open : true

export function deltaStrength(bars: readonly Bar[], inputs: StudyInputs, tick = 0): StudyOutput {
  const dots: MarkDot[] = []
  const maxOn = inputs.maxEnabled === true
  const minOn = inputs.minEnabled === true
  if (!maxOn && !minOn) return emptyOutput()
  const maxRatio = Number(inputs.max) * 0.01
  const minRatio = Number(inputs.min) * 0.01
  const gap = tick > 0 ? 2 * tick : 0
  // 价位上挪两个最小价位，再往外挪 OFFSET 像素：最小价位在常见的缩放下不到一个像素，不挪点会盖在影线尖上看不见。
  const above = (index: number, bar: Bar, color: string): MarkDot => ({
    index,
    price: bar.high + gap,
    color,
    size: DOT_SIZE,
    offset: -OFFSET,
  })
  const below = (index: number, bar: Bar, color: string): MarkDot => ({
    index,
    price: bar.low - gap,
    color,
    size: DOT_SIZE,
    offset: OFFSET,
  })
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index]
    const delta = barDelta(bar)
    if (delta === null || bar.maxDelta === undefined || bar.minDelta === undefined) continue
    if (
      delta < 0 &&
      bar.minDelta < 0 &&
      (delta <= bar.minDelta * minRatio || !minOn) &&
      (delta >= bar.minDelta * maxRatio || !maxOn) &&
      direction(bar, inputs.negFilter)
    )
      dots.push(above(index, bar, COLORS.down))
    if (
      delta > 0 &&
      bar.maxDelta > 0 &&
      (delta >= bar.maxDelta * minRatio || !minOn) &&
      (delta <= bar.maxDelta * maxRatio || !maxOn) &&
      direction(bar, inputs.posFilter)
    )
      dots.push(below(index, bar, COLORS.up))
    if (delta === 0 && Number(inputs.min) <= 0) dots.push(below(index, bar, COLORS.neutral))
  }
  return { ...emptyOutput(), marks: { dots } }
}

const DIRECTIONS = [
  ['all', 'Any'],
  ['bull', 'Bullish'],
  ['bear', 'Bearish'],
] as const

export const DELTA_STRENGTH: StudyDef = {
  id: 'delta-strength',
  title: 'Delta Strength',
  short: 'Delta Strength',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'maxEnabled', label: 'Enable max', type: 'bool', default: true, legend: false },
    { key: 'max', label: 'Max (%)', type: 'float', default: 98, min: 0, max: 100, step: 1, legend: false },
    { key: 'minEnabled', label: 'Enable min', type: 'bool', default: true, legend: false },
    { key: 'min', label: 'Min (%)', type: 'float', default: 90, min: 0, max: 100, step: 1, legend: false },
    {
      key: 'posFilter',
      label: 'Bar direction for positive Delta',
      type: 'enum',
      default: 'all',
      options: DIRECTIONS,
      legend: false,
    },
    {
      key: 'negFilter',
      label: 'Bar direction for negative Delta',
      type: 'enum',
      default: 'all',
      options: DIRECTIONS,
      legend: false,
    },
  ],
  compute: (bars, inputs, env) => deltaStrength(bars, inputs, env.tick),
}
