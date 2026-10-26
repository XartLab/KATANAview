// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 回归趋势：三条平行的缓斜线（中线与上下偏差线），两头竖线收住。 */
export const RegressionTrend = createLucideIcon('regression-trend', [
  ['path', { d: 'M3 10 21 4', key: 'regression-trend-0' }],
  ['path', { d: 'M3 15 21 9', key: 'regression-trend-1' }],
  ['path', { d: 'M3 20 21 14', key: 'regression-trend-2' }],
  ['path', { d: 'M3 10v10', key: 'regression-trend-3' }],
  ['path', { d: 'M21 4v10', key: 'regression-trend-4' }],
])
