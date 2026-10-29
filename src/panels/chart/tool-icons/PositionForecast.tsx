// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 仓位预测：一段实线走到现在，往后虚线延伸到目标圈。 */
export const PositionForecast = createLucideIcon('position-forecast', [
  ['path', { d: 'M3 19l7-6', key: 'position-forecast-0' }],
  ['path', { d: 'M13 10.5l1.5-1.3', key: 'position-forecast-1' }],
  ['circle', { cx: 18, cy: 6, r: 2.5, key: 'position-forecast-2' }],
])
