// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { emptyOutput, type Series, type StudyDef, type StudyOutput } from './types'

// 算法参考 ATAS 的公开源码（未声明许可证），2026-10-24 复读；以下为独立实现：
// https://raw.githubusercontent.com/AtasPlatform/Indicators/Develop/Technical/VBRR.cs
// 首柱保留默认值 0；其余柱为成交量 /（最高 − 最低），零幅度承接上一柱。

/** 副图折线使用 KATANA 的系列色板。 */
const COLOR = '#9a6fe0'

export function volumeBarRangeRatio(bars: readonly Bar[]): StudyOutput {
  const values: Series = []
  let previous = 0
  bars.forEach((bar, index) => {
    // 首柱不参与除法，即使它的价格幅度非零。
    if (index === 0) {
      values.push(0)
      return
    }
    const range = bar.high - bar.low
    const value = range === 0 ? previous : bar.volume / range
    previous = value
    values.push(value)
  })
  return {
    ...emptyOutput(),
    plots: [{ key: 'vbrr', title: '量程比', kind: 'line', values, color: COLOR }],
  }
}

export const VOLUME_BAR_RANGE_RATIO: StudyDef = {
  id: 'volume-bar-range-ratio',
  title: '量程比（Volume Bar Range Ratio）',
  short: '量程比',
  overlay: false,
  precision: null,
  inputs: [],
  compute: volumeBarRangeRatio,
}
