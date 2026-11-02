// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { sessionKey } from './order-flow'
import { emptyOutput, type PlotKind, type Series, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 日内累计成交量（照 ATAS 开源的 Technical/CumulativeDailyVolume.cs，2026-10-26 读；只照算法、默认值与界面选项，没有搬代码）：
// 每根柱的值 = 当天从零开始到这一根（含）的成交量之和，新的一天（会话）第一根清零重新累加；ATAS 画成蓝色柱状、单独一个副图、
// 值为 0 的柱不画。ATAS 唯一的选项是颜色。这里的日按 UTC 切（跟 vwap-twap、订单流指标的默认会话同一个断点，用 sessionKey），
// 另给了「画法」（柱状 / 线）这一项。

const BLUE = '#3c86d8'

export function cumulativeDailyVolume(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  let day = NaN
  let sum = 0
  const values: Series = bars.map((bar) => {
    const key = sessionKey(bar.time, 'default', 0)
    if (key !== day) {
      day = key
      sum = 0
    }
    sum += bar.volume
    return sum > 0 ? sum : null
  })
  const kind: PlotKind = inputs.style === 'line' ? 'line' : 'histogram'
  const color = String(inputs.color)
  return { ...emptyOutput(), plots: [{ key: 'volume', title: 'Volume', kind, values, color, width: 2 }] }
}

export const CUMULATIVE_DAILY_VOLUME: StudyDef = {
  id: 'cumulative-daily-volume',
  title: 'Cumulative Daily Volume',
  short: 'Cum Daily Vol',
  overlay: false,
  precision: null,
  inputs: [
    {
      key: 'style',
      label: 'Style',
      type: 'enum',
      default: 'histogram',
      options: [
        ['histogram', 'Histogram'],
        ['line', 'Line'],
      ],
      legend: false,
    },
    { key: 'color', label: 'Color', type: 'color', default: BLUE, legend: false },
  ],
  compute: cumulativeDailyVolume,
}
