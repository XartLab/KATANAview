// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { emptyOutput, type Series, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// VSA 优选成交量（照 ATAS 的 Technical/VsaBetterVolume.cs，2026-10-26 读；那个仓库没有许可证，只照算法、默认值与选项，自己写）：
// 副图画成交量柱，另有一条 period 根的成交量平均线（V4：最近 period 根的量加起来除以 period，开头不够 period 根时也除以 period）。
// 柱的颜色照源码逐条判，后面的盖前面的：
// 1. 量是最近 20 根里最低的（含这一根；这个 20 源码写死，不跟回看根数走）：黄（Orange），否则蓝（DodgerBlue）。
// 2. 量 × 幅度是最近 lookBack 根里最高的，且收在高低中点之上、收 ≥ 开：红（上涨高潮）。
// 3. 量 ÷ 幅度是最近 lookBack 根里最高的：绿（高量低幅，churn）。源码只在量 × 幅度不为 0 时才往「最高的量 ÷ 幅度」里算这一根，
//    没算的那根比的是 0，而量 ÷ 幅度此时也是 0，所以一字柱、零量柱总是绿的（照源码）。
// 4. 2 与 3 同时成立：品红（DarkMagenta）。
// 5. 量 × 幅度是最近 lookBack 根里最高的，且收在高低中点或之下、收 ≤ 开：浅灰（下跌高潮，源码叫 white）。
// 幅度源码按最小价位数算（(高 − 低) ÷ 最小价位）；量 × 幅度、量 ÷ 幅度都只跟同一窗口里的值比大小，乘除一个常数不改结果，这里直接用价差。
// 默认颜色照源码；ATAS 的 DefaultColors.DarkRed / Green 没有公开取值，用相近的深红与图表的涨色（待核对）。

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0
const LOWEST_PERIOD = 20

function windowMax(values: readonly number[], index: number, length: number): number {
  let max = -Infinity
  for (let k = Math.max(0, index - length + 1); k <= index; k++) max = Math.max(max, values[k])
  return max
}

export function vsaBetterVolume(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const period = Math.max(1, n(inputs, 'period'))
  const lookBack = Math.max(1, n(inputs, 'lookBack'))
  const color = (key: string) => String(inputs[key])
  const volume: Series = bars.map((bar) => bar.volume)
  const colors: (string | null)[] = []
  const average: Series = []
  const spread: number[] = []
  // 「最高的量 ÷ 幅度」那条序列：量 × 幅度为 0 的柱没算，是 0（同源码）。
  const comp: number[] = []
  let sum = 0
  bars.forEach((bar, index) => {
    sum += bar.volume - (index >= period ? bars[index - period].volume : 0)
    average.push(sum / period)
    let lowest = Infinity
    for (let k = Math.max(0, index - LOWEST_PERIOD + 1); k <= index; k++) lowest = Math.min(lowest, bars[k].volume)
    let paint = color(bar.volume === lowest ? 'yellow' : 'blue')
    const range = bar.high - bar.low
    const value2 = bar.volume * range
    const value3 = range !== 0 ? bar.volume / range : 0
    spread.push(value2)
    comp.push(value2 !== 0 ? value3 : 0)
    const climax = value2 === windowMax(spread, index, lookBack)
    const churn = value3 === (value2 !== 0 ? windowMax(comp, index, lookBack) : 0)
    const mid = (bar.high + bar.low) / 2
    if (climax && bar.close > mid && bar.close >= bar.open) paint = color('red')
    if (churn) paint = color('green')
    if (climax && churn) paint = color('magenta')
    if (climax && bar.close <= mid && bar.close <= bar.open) paint = color('white')
    colors.push(paint)
  })
  return {
    ...emptyOutput(),
    plots: [
      { key: 'volume', title: 'Volume', kind: 'histogram', values: volume, color: color('blue'), colors, width: 2 },
      { key: 'average', title: 'V4', kind: 'line', values: average, color: '#20b2aa', width: 1 },
    ],
  }
}

const swatch = (key: string, label: string, value: string) => ({
  key,
  label,
  type: 'color' as const,
  default: value,
})

export const VSA_BETTER_VOLUME: StudyDef = {
  id: 'vsa-better-volume',
  title: 'VSA Better Volume',
  short: 'VSA Better Volume',
  overlay: false,
  precision: null,
  inputs: [
    { key: 'period', label: 'Average length', type: 'int', default: 14, min: 1, max: 10_000 },
    { key: 'lookBack', label: 'Lookback bars', type: 'int', default: 20, min: 1, max: 10_000 },
    swatch('blue', 'Normal', '#1e90ff'),
    swatch('yellow', 'Low volume', '#ffa500'),
    swatch('red', 'Up climax', '#8b0000'),
    swatch('green', 'High volume, low range', '#5bd36b'),
    swatch('magenta', 'Climax, low range', '#8b008b'),
    swatch('white', 'Down climax', '#d3d3d3'),
  ],
  compute: vsaBetterVolume,
}
