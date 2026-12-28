// SPDX-License-Identifier: AGPL-3.0-only
import { createLucideIcon } from 'lucide-react'

// 绘图工具图标（#721）：lucide 里没有意思对得上的，自己画；用 lucide 的 createLucideIcon 造，跟旁边的 lucide 图标同一套画法
// （24 格、线宽 2、圆头圆角、currentColor）。

/** 三角形态：两条收拢的边线，中间一段来回收窄的折线。 */
export const TrianglePattern = createLucideIcon('triangle-pattern', [
  ['path', { d: 'M3 4 21 12', key: 'triangle-pattern-0' }],
  ['path', { d: 'M3 20 21 12', key: 'triangle-pattern-1' }],
  ['path', { d: 'M5 6 8 17l4-8.5 3 5', key: 'triangle-pattern-2' }],
])
