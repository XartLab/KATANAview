// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { barDelta } from './order-flow'
import { emptyOutput, type MarkShape, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// Delta 反转（照 ATAS 开源的 Technical/DeltaTurnaround.cs，2026-10-23 读；只照算法，没有搬代码）：
// 向下：前两根都是阳线（收 > 开），这一根是阴线（收 < 开）、最高价不低于上一根、Delta 为负；向上反过来
// （前两根阴线、这一根阳线、最低价不高于上一根、Delta 为正）。ATAS 在高点上方 / 低点下方两跳处画箭头，
// 这里用图表的形状标注画在 K 线外侧，箭头颜色跟 ATAS 一样用涨跌色。头两根不判（不够前两根）。

const COLORS = { up: '#5bd36b', down: '#ff5a5a' }

const body = (bar: Bar) => bar.close - bar.open

export function deltaTurnaround(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const shapes: MarkShape[] = []
  for (let index = 2; index < bars.length; index++) {
    const bar = bars[index]
    const prev = bars[index - 1]
    const prev2 = bars[index - 2]
    const delta = barDelta(bar)
    if (delta === null) continue
    if (inputs.down && body(prev) > 0 && body(prev2) > 0 && body(bar) < 0 && bar.high >= prev.high && delta < 0)
      shapes.push({ index, position: 'above', shape: 'arrow-down', color: COLORS.down })
    if (inputs.up && body(prev) < 0 && body(prev2) < 0 && body(bar) > 0 && bar.low <= prev.low && delta > 0)
      shapes.push({ index, position: 'below', shape: 'arrow-up', color: COLORS.up })
  }
  return { ...emptyOutput(), marks: { shapes } }
}

export const DELTA_TURNAROUND: StudyDef = {
  id: 'delta-turnaround',
  title: 'Delta Turnaround',
  short: 'Delta Turnaround',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'up', label: 'Up signal', type: 'bool', default: true, legend: false },
    { key: 'down', label: 'Down signal', type: 'bool', default: true, legend: false },
  ],
  compute: deltaTurnaround,
}
