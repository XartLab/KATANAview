// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 趋势角：一条斜线、一条水平底线，夹角处一段角度弧。 */
export const TrendAngle = createLucideIcon('trend-angle', [
  ['path', { d: 'M3 19 19 5', key: 'trend-angle-0' }],
  ['path', { d: 'M3 19h18', key: 'trend-angle-1' }],
  ['path', { d: 'M12 19a9 9 0 0 0-2.23-5.93', key: 'trend-angle-2' }],
])
