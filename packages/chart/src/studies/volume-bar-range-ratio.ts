// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { emptyOutput, type Series, type StudyDef } from './types'

// 量程比（照 ATAS 的 Technical/VBRR.cs，2026-10-26 读；那个仓库没有许可证，只照算法自己写）：每根柱的成交量除以价格幅度（高 − 低），
// 画在自己的副图。幅度是 0（一字柱）时照源码沿用上一根的值；第一根源码不算（ATAS 的序列默认 0 且不画 0），这里没有值。
// 源码没有参数，线的颜色源码里没写，用图表默认的蓝线。

const COLOR = '#4f8ff7'

export function volumeBarRangeRatio(bars: readonly Bar[]): Series {
  const values: Series = bars.map(() => null)
  for (let index = 1; index < bars.length; index++) {
    const { high, low, volume } = bars[index]
    values[index] = high !== low ? volume / (high - low) : values[index - 1]
  }
  return values
}

export const VOLUME_BAR_RANGE_RATIO: StudyDef = {
  id: 'volume-bar-range-ratio',
  title: 'Volume Bar Range Ratio',
  short: 'Volume range ratio',
  overlay: false,
  precision: 2,
  inputs: [],
  compute: (bars) => ({
    ...emptyOutput(),
    plots: [{ key: 'vbrr', title: 'Ratio', kind: 'line', values: volumeBarRangeRatio(bars), color: COLOR }],
  }),
}
